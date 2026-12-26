# Sourced by scripts/review-pr.sh. Removes the Dev state folder that this review
# created for its temporary worktree, and nothing else.

# Prints the PIDs whose command line names this state folder. The Dev app is started
# with --user-data-dir=<state>/user-data (studio-dev.py launch), and its executable lives
# under <state>; applicationName (hypeproof-studio-dev-<id>) is not in the arguments.
# Fixed-string match on "<state>/" with ENVIRON, so the path never appears in awk's own
# arguments and a sibling folder such as "<state>2" does not match.
dev_app_pids() {
  [[ -n "$1" ]] || return 0
  ps -axww -o pid= -o args= 2>/dev/null \
    | STATE_PATH="$1/" awk -v self="$$" 'index($0, ENVIRON["STATE_PATH"]) > 0 { if ($1 != self) print $1 }'
}

# Asks the Dev copy at this exact .app path to quit, like Cmd-Q. Copies of other worktrees
# may have the same bundle identifier, so the identifier is never used to find it.
# A copy that is not running is not started. Always returns 0; the caller waits and checks.
request_dev_app_quit() {
  [[ -n "$1" ]] && command -v osascript >/dev/null 2>&1 || return 0
  osascript -l JavaScript - "$1" >/dev/null 2>&1 <<'JXA' || true
ObjC.import('AppKit');
function run(argv) {
  const wanted = ObjC.unwrap($(argv[0]).stringByResolvingSymlinksInPath);
  for (const app of ObjC.unwrap($.NSWorkspace.sharedWorkspace.runningApplications)) {
    if (app.bundleURL.isNil()) continue;
    if (ObjC.unwrap(app.bundleURL.path.stringByResolvingSymlinksInPath) === wanted) app.terminate;
  }
}
JXA
  return 0
}

# Resolves STATE_DIR_REAL again from STATE_DIR. review-pr.sh step 1.5 resolves it before
# studio-dev.py creates the folder, when realpath still returns nothing.
# Only an existing folder counts: GNU realpath also resolves a missing last component
# when its parent exists, so the result must be checked the same way on both platforms.
refresh_state_dir_real() {
  local resolved=""
  [[ -d "${STATE_DIR:-}" ]] && resolved="$(realpath "$STATE_DIR" 2>/dev/null || true)"
  STATE_DIR_REAL="$resolved"
}

# Skips the removal with a NOTE on stderr. The exit status stays 0.
state_removal_skipped() {
  echo "NOTE: state removal skipped: $1" >&2
  return 0
}

# Expects STATE_HASH,
# STATE_DIR_REAL and WORKTREE_DIR from review-pr.sh. Always returns 0: a failed
# removal is a warning, never a change of the review's exit status.
remove_review_state() {
  local owner real_wt
  [[ -n "${STATE_HASH:-}" && -n "${WORKTREE_DIR:-}" ]] || { state_removal_skipped "review variables are not set"; return 0; }
  [[ -n "${STATE_DIR_REAL:-}" ]] || { state_removal_skipped "no Dev state folder was created for this review"; return 0; }
  [[ "$(basename "$STATE_DIR_REAL")" == "$STATE_HASH" ]] || { state_removal_skipped "folder name does not match this review's hash ($STATE_DIR_REAL)"; return 0; }
  [[ "$STATE_DIR_REAL" == *"/HypeProof Studio Development/"* ]] || { state_removal_skipped "folder is outside the Dev state root ($STATE_DIR_REAL)"; return 0; }
  [[ -d "$STATE_DIR_REAL" && ! -L "$STATE_DIR_REAL" ]] || { state_removal_skipped "not a folder, or a symbolic link ($STATE_DIR_REAL)"; return 0; }
  if [[ -n "$(dev_app_pids "$STATE_DIR_REAL")" ]]; then
    echo "NOTE: keeping $STATE_DIR_REAL: the Dev app is still running." >&2
    return 0
  fi
  real_wt="$(cd "$WORKTREE_DIR" 2>/dev/null && pwd -P)" || { state_removal_skipped "the review worktree is gone"; return 0; }
  owner="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1], encoding="utf-8")).get("repo", ""))' "$STATE_DIR_REAL/owner.json" 2>/dev/null)" || owner=""
  if [[ -z "$owner" || "$owner" != "$real_wt" ]]; then
    echo "NOTE: keeping $STATE_DIR_REAL: owner.json does not name this review worktree." >&2
    return 0
  fi
  if rm -rf "$STATE_DIR_REAL" 2>/dev/null && [[ ! -e "$STATE_DIR_REAL" ]]; then
    echo "Removed the Dev state folder of this review worktree."
  else
    echo "WARNING: could not remove the Dev state folder $STATE_DIR_REAL" >&2
  fi
  return 0
}
