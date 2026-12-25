#!/usr/bin/env bash
# Sourced by both build launchers. Hold fd 9 from the first setup step
# through verification. An inner run-build re-locks that same description.
reserve_studio_checkout() {
  local mode="$1" git_dir lease crate guard interpreter status=0
  git_dir="$(git rev-parse --absolute-git-dir)" || return 2
  lease="$git_dir/studio-build.lock"
  if [[ -L "$lease" || ( -e "$lease" && ! -f "$lease" ) ]]; then
    echo "Invalid Studio checkout lock." >&2
    return 2
  fi
  if [[ "$mode" == direct && -n "${HPS_BUILD_PARENT:-}" ]]; then
    [[ "$HPS_BUILD_PARENT" == "$PPID" ]] || return 2
  else
    exec 9>>"$lease" || return 2
  fi
  unset HPS_BUILD_PARENT
  crate="$REPO_ROOT/scripts/studio-build-health"
  guard="$crate/target/release/studio-build-health"
  if [[ -x "$guard" && ! -L "$guard" && -f "$crate/Cargo.toml" && -f "$crate/Cargo.lock" &&
        -f "$crate/src/main.rs" && "$guard" -nt "$crate/Cargo.toml" && "$guard" -nt "$crate/Cargo.lock" &&
        "$guard" -nt "$crate/src/main.rs" ]]; then
    "$guard" reserve-path "$lease" || status=$?
  else
    interpreter="$(command -v python3.11 || command -v python3)" || return 2
    "$interpreter" -c 'import fcntl, os, stat, sys
try:
    info = os.fstat(9)
    if not stat.S_ISREG(info.st_mode) or not os.path.samestat(info, os.lstat(sys.argv[1])):
        sys.exit(2)
    fcntl.flock(9, fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError:
    sys.exit(75)
except OSError:
    sys.exit(2)' "$lease" || status=$?
  fi
  if (( status != 0 )); then
    echo "[build] Cannot reserve checkout (75 means another build is running)." >&2
  fi
  return "$status"
}
