#!/bin/sh
# Tests for the yt-dlp venv guard in entrypoint.sh. Plain POSIX sh, no network:
# python3 and pip are stubs on PATH, venvs are fake directories.
#   sh docker/entrypoint.test.sh
set -u

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(mktemp -d)"
trap 'rm -rf "$ROOT"' EXIT
FAILS=0

# Stubs. FAKE_PYVER = image Python; FAKE_PIP_FAIL=1 makes every pip call fail.
mkdir -p "$ROOT/stubs"
cat > "$ROOT/stubs/python3" <<'STUB'
#!/bin/sh
case "$1" in
    -c) echo "$FAKE_PYVER" ;;
    -m) # python3 -m venv DIR
        mkdir -p "$3/bin"
        echo "version = $FAKE_PYVER.1" > "$3/pyvenv.cfg"
        printf '#!/bin/sh\n[ "$FAKE_PIP_FAIL" = 1 ] && exit 1\necho "$@" >> "$(dirname "$0")/../pip.log"\nprintf "#!/bin/sh\necho 2026.11.29\n" > "$(dirname "$0")/yt-dlp"\nchmod +x "$(dirname "$0")/yt-dlp"\n' > "$3/bin/pip"
        chmod +x "$3/bin/pip" ;;
esac
STUB
chmod +x "$ROOT/stubs/python3"

# old_venv DIR PYVER YTDLP_OK: a fake existing venv with marker files.
old_venv() {
    mkdir -p "$1/bin"
    echo "version = $2.4" > "$1/pyvenv.cfg"
    echo old > "$1/old-marker"
    echo old > "$1/.old-hidden"
    if [ "$3" = ok ]; then
        printf '#!/bin/sh\necho 2026.1.1\n' > "$1/bin/yt-dlp"
    else
        printf '#!/bin/sh\necho "ModuleNotFoundError: No module named yt_dlp" >&2\nexit 1\n' > "$1/bin/yt-dlp"
    fi
    chmod +x "$1/bin/yt-dlp"
}

# run_guard DIR IMAGE_PYVER PIP_FAIL: run ensure_venv, output in $OUT, status in $RC.
# $SPEC is the YTDLP_CURL_CFFI_SPEC the image would provide (empty = unset).
SPEC="curl_cffi>=0.10,<0.18"
run_guard() {
    OUT="$(PATH="$ROOT/stubs:$PATH" FAKE_PYVER="$2" FAKE_PIP_FAIL="$3" YTDLP_CURL_CFFI_SPEC="$SPEC" \
        ENTRYPOINT_LIB=1 VENV_DIR="$1" sh -c ". '$HERE/entrypoint.sh'; ensure_venv" 2>&1)"
    RC=$?
}

check() { # check NAME CONDITION...
    _n="$1"; shift
    if "$@"; then echo "ok   - $_n"; else echo "FAIL - $_n"; FAILS=$((FAILS + 1)); fi
}
has_out() { printf '%s\n' "$OUT" | grep -q "$1"; }
no_file() { [ ! -e "$1" ]; }
is_file() { [ -e "$1" ]; }
no_curl() { ! grep -q curl_cffi "$1"; }
cfg_is() { grep -q "^version = $2" "$1/pyvenv.cfg"; }

echo "# no venv (first install)"
V="$ROOT/t1"; mkdir -p "$V"
run_guard "$V" 3.14 0
check "exit 0" [ "$RC" = 0 ]
check "logs install" has_out '^entrypoint: no yt-dlp found'
check "venv created for 3.14" cfg_is "$V" 3.14
check "yt-dlp present" is_file "$V/bin/yt-dlp"
check "no .old left" no_file "$V/.old"

echo "# healthy venv, same version"
V="$ROOT/t2"; old_venv "$V" 3.14 ok
run_guard "$V" 3.14 0
check "exit 0" [ "$RC" = 0 ]
check "logs ok" has_out '^entrypoint: yt-dlp venv .* is ok'
check "untouched (marker)" is_file "$V/old-marker"
check "no pip call" no_file "$V/pip.log"

echo "# version mismatch (3.12 venv, 3.14 image)"
V="$ROOT/t3"; old_venv "$V" 3.12 ok
run_guard "$V" 3.14 0
check "exit 0" [ "$RC" = 0 ]
check "logs reason" has_out 'built with Python 3.12, image has Python 3.14'
check "rebuilt for 3.14" cfg_is "$V" 3.14
check "old contents gone" no_file "$V/old-marker"
check "no .old left" no_file "$V/.old"
check "pip ran" is_file "$V/pip.log"

echo "# same version but yt-dlp fails"
V="$ROOT/t4"; old_venv "$V" 3.14 broken
run_guard "$V" 3.14 0
check "exit 0" [ "$RC" = 0 ]
check "logs reason" has_out 'yt-dlp --version fails'
check "rebuilt" is_file "$V/pip.log"
check "old contents gone" no_file "$V/old-marker"

echo "# rebuild fails, old venv present"
V="$ROOT/t5"; old_venv "$V" 3.12 ok
run_guard "$V" 3.14 1
check "exit 0 (still starts)" [ "$RC" = 0 ]
check "logs warning" has_out '^entrypoint: WARNING'
check "old venv restored" cfg_is "$V" 3.12
check "old marker back" is_file "$V/old-marker"
check "old dotfile back" is_file "$V/.old-hidden"
check "old yt-dlp back" is_file "$V/bin/yt-dlp"
check "no .old left" no_file "$V/.old"
check "no half-built pip" no_file "$V/bin/pip"

echo "# rebuild fails on first install"
V="$ROOT/t6"; mkdir -p "$V"
run_guard "$V" 3.14 1
check "exit 1" [ "$RC" = 1 ]
check "logs error" has_out '^entrypoint: ERROR'
check "no yt-dlp left" no_file "$V/bin/yt-dlp"

echo "# stale .old from an interrupted rebuild is discarded"
V="$ROOT/t7"; old_venv "$V" 3.12 ok; mkdir -p "$V/.old"; echo junk > "$V/.old/junk"
run_guard "$V" 3.14 0
check "exit 0" [ "$RC" = 0 ]
check "rebuilt" cfg_is "$V" 3.14
check "no .old left" no_file "$V/.old"

echo "# curl_cffi requirement comes from YTDLP_CURL_CFFI_SPEC"
V="$ROOT/t8"; mkdir -p "$V"
run_guard "$V" 3.14 0
check "exit 0" [ "$RC" = 0 ]
check "curl_cffi installed with the shared spec" grep -qFx -- "install --no-cache-dir $SPEC" "$V/pip.log"
check "yt-dlp installed first" grep -q -- "--upgrade pip yt-dlp" "$V/pip.log"

echo "# no YTDLP_CURL_CFFI_SPEC: curl_cffi step skipped, rebuild still works"
V="$ROOT/t9"; mkdir -p "$V"
SPEC="" run_guard "$V" 3.14 0
check "exit 0" [ "$RC" = 0 ]
check "yt-dlp present" is_file "$V/bin/yt-dlp"
check "no curl_cffi install" no_curl "$V/pip.log"

echo
if [ "$FAILS" = 0 ]; then echo "all passed"; else echo "$FAILS failed"; exit 1; fi
