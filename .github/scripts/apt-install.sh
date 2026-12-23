#!/usr/bin/env bash
# Installs apt packages on a CI runner without letting a slow or stalled mirror hang the job.
#
# Usage: .github/scripts/apt-install.sh <package>...
#
# There are up to 3 attempts, each in two phases:
#   1. Download: `apt-get update` + `apt-get install --download-only`, hard-limited to 300 s.
#      It doesn't touch dpkg, so killing it is harmless and the next attempt resumes the partial
#      files. A healthy run takes under a minute and fetches about 80 MB for the desktop
#      dependencies (package lists and packages), so one attempt covers a mirror down to about
#      0.3 MB/s.
#   2. Install: `apt-get install --no-download` from the local cache. It has NO time limit of its
#      own, because killing dpkg mid-unpack can leave a half-configured system; the step's
#      timeout-minutes is the backstop. Once the download has succeeded it is not repeated.
#
# `timeout` runs inside the root shell and its whole process group is killed, so nothing of a
# stopped attempt stays behind (a `timeout` around `sudo` only kills `sudo` and leaves apt-get
# running with the locks). Before each attempt the script waits up to 30 s for the apt/dpkg
# locks to be free; a longer wait on an unrelated dpkg lock holder (e.g. unattended-upgrades) is
# left to apt (DPkg::Lock::Timeout=300, in both phases; in the download phase that wait counts
# against the 300 s limit).
#
# Worst case, three stalled downloads: 3 x (30 + 300 + 10) s + 2 x 10 s pause = 17 min. A step
# that runs this needs timeout-minutes: 25 (that, plus one 300 s lock wait and the install).
#
# Output is never hidden, and the script fails (non-zero) when every attempt fails.
#
# The APT_* variables below exist to test this script against a stub; CI sets none of them.
set -euo pipefail

if [ "$#" -eq 0 ]; then
  echo "usage: $0 <package>..." >&2
  exit 2
fi

apt_get=${APT_GET:-apt-get}
download_limit=${APT_DOWNLOAD_LIMIT:-300}
kill_after=${APT_KILL_AFTER:-10}
pause_seconds=${APT_PAUSE:-10}
lock_wait=${APT_LOCK_WAIT:-30}
lock_files=${APT_LOCK_FILES:-/var/lib/dpkg/lock-frontend /var/lib/dpkg/lock /var/lib/apt/lists/lock /var/cache/apt/archives/lock}
attempts=3
opts=(-o Acquire::Retries=3 -o DPkg::Lock::Timeout=300)

# sudo resets the environment and PATH, so everything the root shell needs is passed explicitly.
as_root=()
if [ "$(id -u)" -ne 0 ]; then
  as_root=(sudo)
fi
as_root+=(env DEBIAN_FRONTEND=noninteractive)

# Phase 1. `timeout` makes itself the leader of a new process group and signals all of it; the
# final `kill` sweeps up any member that outlived it (e.g. one that ignored the SIGTERM).
download() {
  "${as_root[@]}" bash -c '
    limit=$1 kill_after=$2
    shift 2
    timeout -k "$kill_after" "$limit" bash -c '\''
      set -e
      apt_get=$1
      shift
      opts=(-o Acquire::Retries=3 -o DPkg::Lock::Timeout=300)
      "$apt_get" "${opts[@]}" update
      "$apt_get" "${opts[@]}" install --download-only -y --no-install-recommends "$@"
    '\'' _ "$@" &
    group=$!
    status=0
    wait "$group" || status=$?
    if [ "$status" -ne 0 ]; then
      kill -KILL -- "-$group" 2>/dev/null || true
    fi
    exit "$status"
  ' _ "$download_limit" "$kill_after" "$apt_get" "$@"
}

# Phase 2.
install_from_cache() {
  "${as_root[@]}" "$apt_get" "${opts[@]}" install --no-download -y --no-install-recommends "$@"
}

# Waits up to $lock_wait seconds until no process holds an apt/dpkg lock file open.
# Returns 1 if one still does.
wait_for_locks() {
  if ! command -v fuser >/dev/null; then
    echo "fuser is not available, not checking the apt locks"
    return 0
  fi
  local files waited=0
  read -ra files <<<"$lock_files"
  while "${as_root[@]}" fuser "${files[@]}" >/dev/null 2>&1; do
    if [ "$waited" -ge "$lock_wait" ]; then
      echo "apt/dpkg locks are still held after ${waited}s:"
      "${as_root[@]}" fuser -v "${files[@]}" 2>&1 || true
      return 1
    fi
    if [ "$waited" -eq 0 ]; then
      echo "waiting for the apt/dpkg locks to be released"
    fi
    sleep 1
    waited=$((waited + 1))
  done
  if [ "$waited" -gt 0 ]; then
    echo "apt/dpkg locks released after ${waited}s"
  fi
}

downloaded=false
locks_note=""
for attempt in $(seq 1 "$attempts"); do
  echo "::group::apt install attempt $attempt/$attempts"
  if wait_for_locks; then
    locks_note=""
  else
    locks_note=" (the apt/dpkg locks were still held before attempt $attempt, see above)"
  fi

  status=0
  phase=download
  if [ "$downloaded" = false ]; then
    started=$SECONDS
    download "$@" || status=$?
    if [ "$status" -eq 0 ]; then
      downloaded=true
      echo "apt download finished in $((SECONDS - started))s"
    fi
  fi
  if [ "$downloaded" = true ]; then
    phase=install
    install_from_cache "$@" || status=$?
  fi
  echo "::endgroup::"

  if [ "$status" -eq 0 ]; then
    exit 0
  fi
  # 124: stopped by the SIGTERM; 137: needed the SIGKILL. Only the download has a time limit.
  if [ "$phase" = download ] && { [ "$status" -eq 124 ] || [ "$status" -eq 137 ]; }; then
    echo "::warning::apt attempt $attempt/$attempts stalled: the download was stopped after ${download_limit}s (slow mirror or a held lock)"
  else
    echo "::warning::apt attempt $attempt/$attempts: the $phase failed with exit code $status"
  fi
  if [ "$attempt" -lt "$attempts" ]; then
    sleep "$pause_seconds"
  fi
done

echo "::error::apt install failed after $attempts attempts$locks_note" >&2
exit 1
