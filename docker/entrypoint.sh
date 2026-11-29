#!/bin/sh
set -e

# yt-dlp lives in a venv under the volume-mounted data dir (not baked into
# the image) so that "Update yt-dlp" in Settings, and the version it lands
# on, both survive container recreation instead of reverting to whatever was
# installed at image build time. Bootstrap it on first run — a later restart
# with the same volume just reuses what's already there.
#
# A venv is tied to the Python that built it (pyvenv.cfg, lib/pythonX.Y/
# site-packages). When an image upgrade changes the interpreter's major.minor
# the old venv keeps its bin/yt-dlp but can no longer import anything, so the
# guard below rebuilds it (needs network once). A venv that already matches
# the image's Python is never touched: a normal restart needs no network.
VENV_DIR="${VENV_DIR:-/app/data/ytdlp-venv}"

# curl_cffi enables yt-dlp's browser-impersonation mode, required by some
# extractors (e.g. Dailymotion) to get past anti-bot checks. yt-dlp's
# impersonation module (yt_dlp/networking/_curlcffi.py) accepts only a window
# of curl_cffi versions and silently reports every impersonate target as
# unavailable (no error) outside
# it. The window is the check in that file: `curl_cffi == 0.5.10 or
# 0.10 <= version < 0.18`. Checked 2026-11-29 against yt-dlp 2026.11.23 with
# `yt-dlp --list-impersonate-targets` on curl_cffi 0.9.0 (unavailable), 0.10.0,
# 0.15.0, 0.16.3 and 0.17.0 (all list targets). Re-check when bumping yt-dlp.
CURL_CFFI_SPEC="curl_cffi>=0.10,<0.18"

log() { echo "entrypoint: $*"; }

# major.minor of the image's interpreter, e.g. "3.14".
image_pyver() {
    python3 -c 'import sys; print("%d.%d" % sys.version_info[:2])'
}

# major.minor the venv was built with, from pyvenv.cfg ("version = 3.12.16"
# from the venv module, "version_info = 3.12.16.final.0" from virtualenv).
venv_pyver() {
    sed -n 's/^version\(_info\)\{0,1\} *= *\([0-9][0-9]*\.[0-9][0-9]*\).*/\2/p' \
        "$1/pyvenv.cfg" 2>/dev/null | head -n 1
}

# venv_check DIR: succeeds when DIR holds a usable yt-dlp venv for this image.
# Sets CHECK_REASON (why not) or CHECK_INFO (what it found) for the log line.
venv_check() {
    CHECK_REASON=""
    CHECK_INFO=""
    if [ ! -x "$1/bin/yt-dlp" ]; then
        CHECK_REASON="no bin/yt-dlp"
        return 1
    fi
    _have="$(venv_pyver "$1")"
    _want="$(image_pyver)"
    if [ -z "$_have" ]; then
        CHECK_REASON="cannot read its Python version from pyvenv.cfg"
        return 1
    fi
    if [ "$_have" != "$_want" ]; then
        CHECK_REASON="built with Python $_have, image has Python $_want"
        return 1
    fi
    if ! _ver="$("$1/bin/yt-dlp" --version 2>&1)"; then
        CHECK_REASON="yt-dlp --version fails ($(echo "$_ver" | tail -n 1))"
        return 1
    fi
    CHECK_INFO="python $_have, yt-dlp $_ver"
    return 0
}

# install_venv DIR: create the venv in DIR (already exists, may be a mount
# point) and install pip, yt-dlp and curl_cffi. Fails if any step fails.
install_venv() {
    python3 -m venv "$1" &&
        "$1/bin/pip" install --no-cache-dir --upgrade pip yt-dlp &&
        "$1/bin/pip" install --no-cache-dir "$CURL_CFFI_SPEC" &&
        "$1/bin/yt-dlp" --version >/dev/null
}

# move_contents SRC DST: move every entry (dotfiles and dangling links
# included) of SRC into DST, skipping DST itself.
move_contents() {
    for _f in "$1"/* "$1"/.[!.]* "$1"/..?*; do
        if [ -e "$_f" ] || [ -L "$_f" ]; then
            [ "$_f" = "$2" ] && continue
            mv "$_f" "$2/" || return 1
        fi
    done
    return 0
}

# rebuild_venv DIR: replace the venv in DIR, keeping the old one until the new
# one works. The venv can't be built next to DIR and renamed into place: DIR is
# normally a mount point (can't be renamed or removed) and a venv's scripts
# hold absolute shebangs, so it must be built at its final path. Instead the
# old contents are renamed into DIR/.old (same filesystem, instant), the new
# venv is built in DIR, and .old is deleted on success or put back on failure.
rebuild_venv() {
    _old="$1/.old"
    rm -rf "$_old"
    mkdir -p "$1" "$_old" || return 1
    move_contents "$1" "$_old" || return 1
    if install_venv "$1"; then
        rm -rf "$_old"
        return 0
    fi
    # Failed: drop the half-built venv, restore the old contents.
    for _f in "$1"/* "$1"/.[!.]* "$1"/..?*; do
        if [ "$_f" != "$_old" ] && { [ -e "$_f" ] || [ -L "$_f" ]; }; then
            rm -rf "$_f"
        fi
    done
    move_contents "$_old" "$1" && rmdir "$_old"
    return 1
}

# ensure_venv: make sure $VENV_DIR has a working yt-dlp venv for this image.
# Returns non-zero only when a first install fails (nothing to fall back on).
ensure_venv() {
    if venv_check "$VENV_DIR"; then
        log "yt-dlp venv in $VENV_DIR is ok ($CHECK_INFO), leaving it as is"
        return 0
    fi
    _reason="$CHECK_REASON"
    _had_old=0
    [ -x "$VENV_DIR/bin/yt-dlp" ] && _had_old=1
    if [ "$_had_old" = 1 ]; then
        log "yt-dlp venv in $VENV_DIR is unusable ($_reason), rebuilding it (needs network, resets yt-dlp to the latest version)..."
    else
        log "no yt-dlp found in $VENV_DIR, installing..."
    fi
    if rebuild_venv "$VENV_DIR"; then
        log "yt-dlp venv in $VENV_DIR installed for Python $(image_pyver) ($("$VENV_DIR/bin/yt-dlp" --version))"
        return 0
    fi
    if [ "$_had_old" = 1 ]; then
        log "WARNING: rebuilding the yt-dlp venv failed (offline?); kept the old one and starting Packrat anyway. yt-dlp will fail until the next restart with network access."
        return 0
    fi
    log "ERROR: installing yt-dlp into $VENV_DIR failed; cannot start."
    return 1
}

# Sourced by entrypoint.test.sh with ENTRYPOINT_LIB=1 to test the functions.
if [ -z "${ENTRYPOINT_LIB:-}" ]; then
    ensure_venv || exit 1
    exec /app/packrat
fi
