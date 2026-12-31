#!/usr/bin/env bash
# Shell safety tests for scripts/review-pr.sh.
# Run: bash scripts/test/review-pr-shell.test.sh
# Uses /bin/bash (macOS 3.2) to match production execution environment.
set -euo pipefail

PASS=0; FAIL=0; WARN=0
SCRIPT="$(cd "$(dirname "$0")/../.." && pwd)/scripts/review-pr.sh"

ok()   { echo "PASS: $1"; PASS=$((PASS+1)); }
fail() { echo "FAIL: $1"; FAIL=$((FAIL+1)); }
warn() { echo "WARN: $1"; WARN=$((WARN+1)); }

# 1. Syntax check with /bin/bash (macOS 3.2 compatible)
if /bin/bash -n "$SCRIPT" 2>/dev/null; then
  ok "syntax (/bin/bash -n)"
else
  fail "syntax (/bin/bash -n)"
fi

# 2. Secret generation: openssl rand exits 0 and produces 20 hex chars under pipefail
SECRET_OUT="$(/bin/bash -c 'set -euo pipefail; X=$(openssl rand -hex 10); echo "$X"' 2>&1)"
SECRET_RC=$?
if [[ $SECRET_RC -eq 0 ]] && [[ ${#SECRET_OUT} -eq 20 ]] && [[ "$SECRET_OUT" =~ ^[0-9a-f]{20}$ ]]; then
  ok "openssl rand -hex 10: exits 0, produces 20 hex chars"
else
  fail "openssl rand -hex 10: rc=$SECRET_RC out='$SECRET_OUT'"
fi

# 3. Regression guard: original tr|head SIGPIPE pattern
# Under pipefail this should fail (exit != 0). If it doesn't, the bug wasn't
# present on this bash version — the fix is still correct and valid.
if /bin/bash -c 'set -euo pipefail; X=$(LC_ALL=C tr -dc a-f0-9 </dev/urandom | head -c 20); echo "$X"' 2>/dev/null; then
  warn "tr|head did NOT fail under pipefail on this bash/OS — original bug not reproducible here (fix still valid)"
else
  ok "regression guard: tr|head fails under pipefail (original bug confirmed; fixed by openssl rand)"
fi

# 4. ERR trap fires on failure
ERR_OUT="$(/bin/bash -c 'set -Eeuo pipefail; trap '"'"'echo "ERR at $LINENO: $BASH_COMMAND"'"'"' ERR; false' 2>&1 || true)"
if echo "$ERR_OUT" | grep -q "ERR at"; then
  ok "ERR trap fires on failure with set -E"
else
  fail "ERR trap did not fire (got: '$ERR_OUT')"
fi

# 5. set -E is present in the script
if grep -q '^set -Eeuo pipefail' "$SCRIPT"; then
  ok "set -Eeuo pipefail found in script"
else
  fail "set -Eeuo pipefail not found in script"
fi

# 6. ERR trap declaration present
if grep -q "trap.*FAILED at line.*ERR" "$SCRIPT"; then
  ok "ERR trap declaration found in script"
else
  fail "ERR trap declaration not found in script"
fi

# 7. No tr|head SIGPIPE pattern in script
if grep -qE "tr -dc.*\| head -c" "$SCRIPT"; then
  fail "tr|head SIGPIPE pattern still present in script"
else
  ok "no tr|head SIGPIPE pattern in script"
fi

# 8. Migration loop absent
if grep -q "for mig in.*migrations" "$SCRIPT"; then
  fail "migration loop still present in script"
else
  ok "migration loop absent from script"
fi

# 9. trap includes INT TERM for foreground Ctrl+C
if grep -q "trap cleanup EXIT INT TERM" "$SCRIPT"; then
  ok "trap cleanup EXIT INT TERM found"
else
  fail "trap cleanup EXIT INT TERM not found (SIGINT cleanup fix missing)"
fi

# 10. cleanup has double-run guard
if grep -q "_CLEANUP_DONE" "$SCRIPT"; then
  ok "_CLEANUP_DONE guard found in cleanup"
else
  fail "_CLEANUP_DONE guard not found"
fi

# 11. issuer token must not be written to local-participant-token.txt (TOKEN_KEY student slot)
# Verifies the chalk-po condition 2 fix: the 4 lines that wrote issuer token to the student
# slot were removed. A redirect (>) or printf to local-participant-token.txt means regression.
if grep -qE '>.*local-participant-token\.txt|printf.*TOKEN.*local-participant-token' "$SCRIPT"; then
  fail "issuer token write to local-participant-token.txt found (TOKEN_KEY violation)"
else
  ok "no issuer token write to local-participant-token.txt"
fi

# 12. TOKEN_JSON must only be output through the redact filter (sed '***'), never raw
# Verifies the extraction-failure redaction fix: the sed redact line must be present,
# confirming TOKEN_JSON is never printed in plaintext.
if grep -q '\bTOKEN_JSON\b.*sed.*\*\*\*' "$SCRIPT"; then
  ok "TOKEN_JSON redact pattern (sed '***') present in script"
else
  fail "TOKEN_JSON redact pattern not found — token may be printed in plaintext on failure"
fi

# 13. No '수업 참여' (old student-join UI step removed in #1295)
if grep -q '수업 참여' "$SCRIPT"; then
  fail "old '수업 참여' instruction found in script (must be removed)"
else
  ok "no '수업 참여' instruction in script"
fi

# 14. No 'Paste the token' (old manual-paste instruction removed in #1295)
if grep -q 'Paste the token' "$SCRIPT"; then
  fail "old 'Paste the token' instruction found in script (must be removed)"
else
  ok "no 'Paste the token' instruction in script"
fi

# 15. No pbcopy (clipboard copy removed in #1295; token injected via file)
if grep -q 'pbcopy' "$SCRIPT"; then
  fail "pbcopy still present in script (must be removed)"
else
  ok "no pbcopy in script"
fi

# 16. History clear — positive contrast: hypeproofChat.history% rows are deleted
# Uses a temporary SQLite DB that mimics the workspaceStorage state.vscdb schema.
_TMP_DB="$(mktemp /tmp/review-pr-test-state.XXXXXX.vscdb)"
sqlite3 "$_TMP_DB" "CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value TEXT);" 2>/dev/null
sqlite3 "$_TMP_DB" "INSERT INTO ItemTable VALUES ('hypeproofChat.history', 'data1');" 2>/dev/null
sqlite3 "$_TMP_DB" "INSERT INTO ItemTable VALUES ('hypeproofChat.history:bucket1', 'data2');" 2>/dev/null
sqlite3 "$_TMP_DB" "INSERT INTO ItemTable VALUES ('other.key', 'data3');" 2>/dev/null
sqlite3 "$_TMP_DB" "DELETE FROM ItemTable WHERE key LIKE 'hypeproofChat.history%';" 2>/dev/null
_HIST_COUNT="$(sqlite3 "$_TMP_DB" "SELECT COUNT(*) FROM ItemTable WHERE key LIKE 'hypeproofChat.history%';" 2>/dev/null || echo 1)"
if [[ "$_HIST_COUNT" -eq 0 ]]; then
  ok "sqlite3 positive contrast: hypeproofChat.history% rows deleted"
else
  fail "sqlite3 positive contrast: hypeproofChat.history% rows not deleted (count=$_HIST_COUNT)"
fi

# 17. History clear — negative contrast: non-history rows are preserved
_OTHER_COUNT="$(sqlite3 "$_TMP_DB" "SELECT COUNT(*) FROM ItemTable WHERE key = 'other.key';" 2>/dev/null || echo 0)"
if [[ "$_OTHER_COUNT" -eq 1 ]]; then
  ok "sqlite3 negative contrast: other.key row preserved after history delete"
else
  fail "sqlite3 negative contrast: other.key row missing (count=$_OTHER_COUNT)"
fi
rm -f "$_TMP_DB"

# 18. --profile / --cohort args present in script
if grep -q '\-\-profile' "$SCRIPT" && grep -q '\-\-cohort' "$SCRIPT"; then
  ok "--profile / --cohort args declared in script"
else
  fail "--profile / --cohort args not found in script"
fi

# 19. --no-app arg present in script
if grep -q '\-\-no-app' "$SCRIPT"; then
  ok "--no-app arg declared in script"
else
  fail "--no-app arg not found in script"
fi

# 20. --after arg present in script
if grep -q '\-\-after' "$SCRIPT"; then
  ok "--after arg declared in script"
else
  fail "--after arg not found in script"
fi

# 21. Default profile hardcoded (not from grep on all *.ts)
# Old pattern: grep -h -m1 ... worker/src/profiles/*.ts (multiline)
# New pattern: DEFAULT_PROFILE from one registry lookup (scripts/review-pr-profiles.mjs, #5394)
if grep -q 'DEFAULT_PROFILE="$(review_profile adult profile)"' "$SCRIPT" && grep -q 'DEFAULT_COHORT="$(review_profile adult cohort)"' "$SCRIPT"; then
  ok "DEFAULT_PROFILE comes from one registry lookup (not grep on all *.ts)"
else
  fail "DEFAULT_PROFILE registry lookup not found"
fi

# 22. Old multiline grep pattern removed (grep -h -m1 on all *.ts)
if grep -qE 'grep.*-m1.*profiles/\*\.ts' "$SCRIPT"; then
  fail "old grep -m1 profiles/*.ts pattern still present (multiline PROFILE_ID bug)"
else
  ok "old grep -m1 profiles/*.ts pattern absent"
fi

# 23. Line-count validation for PROFILE_ID present
if grep -q 'PROFILE_LINE_COUNT' "$SCRIPT"; then
  ok "PROFILE_LINE_COUNT validation present"
else
  fail "PROFILE_LINE_COUNT validation not found"
fi

# 24. Line-count validation for COHORT_ID present
if grep -q 'COHORT_LINE_COUNT' "$SCRIPT"; then
  ok "COHORT_LINE_COUNT validation present"
else
  fail "COHORT_LINE_COUNT validation not found"
fi

# 25. Draft PUT failure exits with exit 1 (no WARNING fallback)
if grep -q 'authoring draft PUT failed' "$SCRIPT"; then
  ok "draft PUT failure exits with error message (no WARNING fallback)"
else
  fail "draft PUT failure error message not found"
fi

# 26. REVIEW_SERVER_URL exported for --after script
if grep -q 'export REVIEW_SERVER_URL' "$SCRIPT"; then
  ok "REVIEW_SERVER_URL exported for --after script"
else
  fail "REVIEW_SERVER_URL not exported"
fi

# 27. REVIEW_ISSUER_TOKEN_FILE (file path, not value) exported for --after script
if grep -q 'export REVIEW_ISSUER_TOKEN_FILE' "$SCRIPT"; then
  ok "REVIEW_ISSUER_TOKEN_FILE (file path) exported for --after script"
else
  fail "REVIEW_ISSUER_TOKEN_FILE not exported"
fi

# 28. Token value itself NOT exported (only file path)
if grep -qE '^export REVIEW_TOKEN=' "$SCRIPT" || grep -qE '^export ISSUER_TOKEN=' "$SCRIPT"; then
  fail "token value exported directly (security violation — only file path should be exported)"
else
  ok "token value not directly exported (only file path via REVIEW_ISSUER_TOKEN_FILE)"
fi

# 29. --no-app: PROFILE_ID validation code present before NO_APP branch
# Both validations must appear before step 5 (the NO_APP conditional)
PROFILE_VAL_LINE="$(grep -n 'PROFILE_LINE_COUNT' "$SCRIPT" | head -1 | cut -d: -f1)"
NO_APP_LINE="$(grep -n 'NO_APP.*-eq.*1' "$SCRIPT" | head -1 | cut -d: -f1)"
if [[ -n "$PROFILE_VAL_LINE" ]] && [[ -n "$NO_APP_LINE" ]] && \
   [[ "$PROFILE_VAL_LINE" -lt "$NO_APP_LINE" ]]; then
  ok "PROFILE_ID validation runs before --no-app branch (same path regardless of --no-app)"
else
  fail "PROFILE_ID validation not found before --no-app branch"
fi

# 30. Static isolation: NO_APP and AFTER_SCRIPT only appear in arg-parse and [5/6]+ sections.
#
# Verified ranges in the current script:
#   Arg-parse section:   lines 23-41  (variable declarations + while-case block)
#   Steps [1]–[4.5]:     lines 42-393 (worktree through authoring draft)
#   [5/6] branch start:  line 394     (if [[ "$NO_APP" -eq 1 ]])
#
# Assertion: NO_APP and AFTER_SCRIPT MUST NOT appear in the [1]–[4.5] body.
# We detect the boundaries dynamically so the test stays valid after minor edits.

# Find last line of arg-parse (the 'done' that closes the while-case loop).
ARGPARSE_END="$(grep -En '^done$|^done ' "$SCRIPT" | head -1 | cut -d: -f1)"
# Find first [5/6] section (NO_APP branch or Dev-app header).
STEP5_START="$(grep -En 'NO_APP.*-eq.*1' "$SCRIPT" | head -1 | cut -d: -f1)"

if [[ -z "$ARGPARSE_END" ]] || [[ -z "$STEP5_START" ]]; then
  fail "static isolation: could not locate argparse-end or step-5 start (ARGPARSE_END='$ARGPARSE_END' STEP5_START='$STEP5_START')"
else
  # Lines that fall strictly between arg-parse and step-5 and contain NO_APP or AFTER_SCRIPT.
  BODY_START=$(( ARGPARSE_END + 1 ))
  BODY_END=$(( STEP5_START - 1 ))
  # Use awk to extract and search the [1]–[4.5] body.
  LEAK_LINES="$(awk -v s="$BODY_START" -v e="$BODY_END" \
    'NR>=s && NR<=e && /\bNO_APP\b|\bAFTER_SCRIPT\b/ {print NR": "$0}' "$SCRIPT")"
  if [[ -z "$LEAK_LINES" ]]; then
    ok "static isolation: NO_APP/AFTER_SCRIPT absent from [1]–[4.5] body (lines ${BODY_START}–${BODY_END})"
  else
    fail "static isolation: NO_APP/AFTER_SCRIPT found in [1]–[4.5] body — fix these lines:"$'\n'"$LEAK_LINES"
  fi
fi

# 31. Cleanup kills Dev app by recorded DEV_APP_PID, not by pkill name.
if grep -q 'DEV_APP_PID' "$SCRIPT" && grep -qE 'kill.*DEV_APP_PID' "$SCRIPT"; then
  if grep -qE 'pkill.*HypeProof Studio Dev' "$SCRIPT"; then
    fail "cleanup: pkill by name still present alongside DEV_APP_PID (should use PID only)"
  else
    ok "cleanup: Dev app terminated via recorded DEV_APP_PID (not pkill by name)"
  fi
else
  fail "cleanup: DEV_APP_PID recording or kill-by-PID not found in script"
fi

# 32. HPS_REVIEW_CDP_PORT absent → --cdp-port not passed unconditionally.
# Every line containing --cdp-port must also contain HPS_REVIEW_CDP_PORT on the same line
# (i.e., it must be inside the ${HPS_REVIEW_CDP_PORT:+...} conditional expansion).
CDP_LINES_ALL="$(grep -n -- '--cdp-port' "$SCRIPT" 2>/dev/null || true)"
CDP_LINES_UNCONDITIONAL="$(grep -n -- '--cdp-port' "$SCRIPT" 2>/dev/null | grep -v 'HPS_REVIEW_CDP_PORT' || true)"
if [[ -z "$CDP_LINES_ALL" ]]; then
  fail "CDP port: --cdp-port not found in script (gating code missing)"
elif [[ -n "$CDP_LINES_UNCONDITIONAL" ]]; then
  fail "CDP port: --cdp-port appears outside HPS_REVIEW_CDP_PORT conditional:"$'\n'"$CDP_LINES_UNCONDITIONAL"
else
  ok "CDP port: --cdp-port gated on HPS_REVIEW_CDP_PORT (absent env → not passed)"
fi

# 33. cleanup: quit request by the path of the copy, 15 s wait loop, no SIGKILL (#1487).
# Pattern: request_dev_app_quit <copy path> → SIGTERM to launcher PID → 15 s wait on dev_app_pids (state path) → warn if surviving.
# SIGKILL (kill -9) is forbidden and must be absent.
CLEANUP_BODY="$(awk '/^cleanup\(\)/{found=1} found{print} found && /^\}/{exit}' "$SCRIPT")"
if echo "$CLEANUP_BODY" | grep -qF 'request_dev_app_quit "$STATE_DIR_REAL/HypeProof Studio Dev.app"' && \
   ! echo "$CLEANUP_BODY" | grep -qE 'app id|ai\.hypeproof' && \
   echo "$CLEANUP_BODY" | grep -q 'sleep 1' && \
   echo "$CLEANUP_BODY" | grep -qE 'dev_app_pids.*STATE_DIR_REAL'; then
  if echo "$CLEANUP_BODY" | grep -q 'kill -9'; then
    fail "cleanup: SIGKILL (kill -9) present — forbidden (SIGKILL 금지)"
  else
    ok "cleanup: quit request by copy path + 15 s wait + no SIGKILL"
  fi
else
  fail "cleanup: quit by copy path / wait pattern missing, or a bundle identifier is used"
fi

# 34. studio-dev.py _clear_stale_ipc_socket: function defined and called.
DEV_PY="$(dirname "$SCRIPT")/studio-dev.py"
if [[ -f "$DEV_PY" ]]; then
  if grep -q '_clear_stale_ipc_socket' "$DEV_PY"; then
    if grep -q '_clear_stale_ipc_socket(state' "$DEV_PY"; then
      ok "studio-dev.py: _clear_stale_ipc_socket defined and called in launch()"
    else
      fail "studio-dev.py: _clear_stale_ipc_socket defined but not called in launch()"
    fi
  else
    fail "studio-dev.py: _clear_stale_ipc_socket not found"
  fi
else
  warn "studio-dev.py not found at $DEV_PY — skipping socket cleanup check"
fi

# 35. studio-dev.py socket cleanup: live-PID guard present.
if [[ -f "$DEV_PY" ]]; then
  if grep -q 'os.kill(locked_pid, 0)' "$DEV_PY" && grep -q 'ProcessLookupError' "$DEV_PY"; then
    ok "studio-dev.py: live-PID safety guard present in _clear_stale_ipc_socket"
  else
    fail "studio-dev.py: live-PID guard (os.kill + ProcessLookupError) missing"
  fi
fi

# 36. review-pr.sh: 거짓 Ready guard (15 s survival check) present.
if grep -q 'Waiting 15 s to verify Dev app survival' "$SCRIPT" && \
   grep -qE 'sleep 15' "$SCRIPT" && \
   grep -qE 'exit 1' "$SCRIPT"; then
  ok "review-pr.sh: 거짓 Ready guard (15 s survival + exit 1 on death) present"
else
  fail "review-pr.sh: 거짓 Ready guard missing (need 15 s sleep + exit 1 path)"
fi

# 37. --student-session arg declared in script
if grep -q '\-\-student-session' "$SCRIPT"; then
  ok "--student-session arg declared in script"
else
  fail "--student-session arg not found in script"
fi

# 38. --can-start-session flag on issuer token issuance
if grep -q '\-\-can-start-session' "$SCRIPT"; then
  ok "--can-start-session present on issue-issuer-token invocation"
else
  fail "--can-start-session not found in script"
fi

# 39. cleanup includes student-token.txt removal
if grep -q 'student-token\.txt' "$SCRIPT"; then
  ok "student-token.txt referenced in cleanup"
else
  fail "student-token.txt not found in script (cleanup target missing)"
fi

# 40. student-token value never echoed to stdout/stderr
# printf to a file (> file) is allowed; echo/printf to stdout is not.
# We accept printf that redirects to a file (contains '>') but reject bare echo/printf.
_STUDENT_LOG_LINES="$(grep -nE 'echo.*_STUDENT_TOKEN|printf.*_STUDENT_TOKEN' "$SCRIPT" | grep -v '>' || true)"
if [[ -n "$_STUDENT_LOG_LINES" ]]; then
  fail "student token value echoed to stdout/stderr (security violation): $_STUDENT_LOG_LINES"
else
  ok "student token value not echoed to stdout/stderr (only written to file)"
fi

# 41. session/open curl uses 127.0.0.1 (not localhost or 0.0.0.0)
CURL_SESSION_LINE="$(grep 'session/open' "$SCRIPT" || true)"
if echo "$CURL_SESSION_LINE" | grep -q '127\.0\.0\.1'; then
  ok "session/open curl uses 127.0.0.1 (not localhost)"
else
  fail "session/open curl does not use 127.0.0.1"
fi

# 42. session/open response written to tmp file, not logged directly
# Verify the response body goes to a temp file variable, not stdout.
if grep -q '_STUDENT_RESP_TMP' "$SCRIPT"; then
  ok "session/open response captured in tmp file (not logged directly)"
else
  fail "_STUDENT_RESP_TMP not found — response body may be logged"
fi

# 43. --student-session absent → student-token.txt not created (static check)
# When STUDENT_SESSION=0, the open block is gated on [[ "$STUDENT_SESSION" -eq 1 ]].
if grep -q 'STUDENT_SESSION.*-eq.*1' "$SCRIPT"; then
  ok "student session block gated on STUDENT_SESSION=1 (absent flag → no file)"
else
  fail "STUDENT_SESSION guard not found (student-token.txt may be created unconditionally)"
fi

# 44. --can-start-session must not appear directly in TOKEN_JSON line (must go via _ISSUE_ARGS array)
# When STUDENT_SESSION=0 the array stays empty and the flag is never passed to issue-issuer-token.ts.
# Static check: no line that contains both TOKEN_JSON and issue-issuer-token also contains --can-start-session.
_CAN_TOKEN_DIRECT="$(grep -n -- '--can-start-session' "$SCRIPT" | grep -v '_ISSUE_ARGS' || true)"
if [[ -z "$_CAN_TOKEN_DIRECT" ]]; then
  ok "44: --can-start-session only via _ISSUE_ARGS array (not hardcoded in TOKEN_JSON line)"
else
  fail "44: --can-start-session still hardcoded outside _ISSUE_ARGS array:"$'\n'"$_CAN_TOKEN_DIRECT"
fi

# 45. Bearer token must not appear as an inline -H curl arg (ps exposure check).
# Allowed:  printf 'Authorization: Bearer ...' > tmpfile  then  -H @file
# Forbidden: -H "Authorization: Bearer ..." directly in the curl invocation.
# Detection: any line that contains BOTH -H and "Authorization: Bearer" in quotes.
_BEARER_ARGV_LINES="$(grep -n -- '-H.*"Authorization: Bearer\|-H.*Authorization: Bearer"' "$SCRIPT" 2>/dev/null || true)"
if [[ -z "$_BEARER_ARGV_LINES" ]]; then
  ok "45: no '-H Authorization: Bearer' inline in curl argv (token passed via -H @file)"
else
  fail "45: Bearer token passed inline via -H curl arg (ps exposure):"$'\n'"$_BEARER_ARGV_LINES"
fi

# ── activity-bindings 정리 ────────────────────────────────────────────────────

# 46. Dev 폴더 아래 binding 파일이 지워지고 개수가 출력된다.
{
  FAKE_STATE="$(mktemp -d)/HypeProof Studio Development/abc123"
  mkdir -p "$FAKE_STATE/user-data/User/globalStorage/hypeproof.hypeproof-chat/activity-bindings"
  touch "$FAKE_STATE/user-data/User/globalStorage/hypeproof.hypeproof-chat/activity-bindings/aabbcc.json"
  touch "$FAKE_STATE/user-data/User/globalStorage/hypeproof.hypeproof-chat/activity-bindings/ddeeff.json"

  # Run the relevant snippet from review-pr.sh in /bin/bash
  OUT="$(/bin/bash -c '
    set -euo pipefail
    BINDINGS_DIR="'"$FAKE_STATE"'/user-data/User/globalStorage/hypeproof.hypeproof-chat/activity-bindings"
    BINDINGS_DELETED=0
    STATE_DIR_REAL="$(realpath "'"$FAKE_STATE"'" 2>/dev/null || true)"
    if [[ -n "$STATE_DIR_REAL" ]] && echo "$STATE_DIR_REAL" | grep -q "HypeProof Studio Development/" && [[ -d "$BINDINGS_DIR" ]]; then
      while IFS= read -r -d "" f; do
        rm -f "$f"
        BINDINGS_DELETED=$((BINDINGS_DELETED + 1))
      done < <(find "$BINDINGS_DIR" -maxdepth 1 -type f -print0 2>/dev/null)
    fi
    [[ $BINDINGS_DELETED -gt 0 ]] && echo "이전 검수 폴더 연결 ${BINDINGS_DELETED}건 비움" || echo "지울 폴더 연결 없음"
  ' 2>&1)"
  REMAINING="$(find "$FAKE_STATE/user-data/User/globalStorage/hypeproof.hypeproof-chat/activity-bindings" -type f | wc -l | tr -d ' ')"
  if echo "$OUT" | grep -q "2건 비움" && [[ "$REMAINING" -eq 0 ]]; then
    ok "46: Dev 폴더 아래 binding 파일 2건 삭제, 출력 확인"
  else
    fail "46: binding 삭제 실패 (out='$OUT', remaining=$REMAINING)"
  fi
  rm -rf "${FAKE_STATE%%HypeProof*}"
}

# 47. STATE_DIR 경로가 Development 밖이면 파일을 지우지 않는다.
{
  FAKE_OUTSIDE="$(mktemp -d)/Other Folder/abc123"
  mkdir -p "$FAKE_OUTSIDE/user-data/User/globalStorage/hypeproof.hypeproof-chat/activity-bindings"
  touch "$FAKE_OUTSIDE/user-data/User/globalStorage/hypeproof.hypeproof-chat/activity-bindings/safe.json"

  OUT="$(/bin/bash -c '
    set -euo pipefail
    BINDINGS_DIR="'"$FAKE_OUTSIDE"'/user-data/User/globalStorage/hypeproof.hypeproof-chat/activity-bindings"
    BINDINGS_DELETED=0
    STATE_DIR_REAL="$(realpath "'"$FAKE_OUTSIDE"'" 2>/dev/null || true)"
    if [[ -n "$STATE_DIR_REAL" ]] && echo "$STATE_DIR_REAL" | grep -q "HypeProof Studio Development/" && [[ -d "$BINDINGS_DIR" ]]; then
      while IFS= read -r -d "" f; do
        rm -f "$f"
        BINDINGS_DELETED=$((BINDINGS_DELETED + 1))
      done < <(find "$BINDINGS_DIR" -maxdepth 1 -type f -print0 2>/dev/null)
    fi
    [[ $BINDINGS_DELETED -gt 0 ]] && echo "이전 검수 폴더 연결 ${BINDINGS_DELETED}건 비움" || echo "지울 폴더 연결 없음"
  ' 2>&1)"
  REMAINING="$(find "$FAKE_OUTSIDE/user-data/User/globalStorage/hypeproof.hypeproof-chat/activity-bindings" -type f | wc -l | tr -d ' ')"
  if echo "$OUT" | grep -q "지울 폴더 연결 없음" && [[ "$REMAINING" -eq 1 ]]; then
    ok "47: Development 밖 경로는 파일을 건드리지 않는다"
  else
    fail "47: Development 밖인데 파일을 삭제했거나 출력이 잘못됨 (out='$OUT', remaining=$REMAINING)"
  fi
  rm -rf "${FAKE_OUTSIDE%%Other*}"
}

# 48. binding 폴더가 없거나 파일이 없으면 0건 출력, 오류 없음.
{
  FAKE_EMPTY="$(mktemp -d)/HypeProof Studio Development/zzz999"
  mkdir -p "$FAKE_EMPTY/user-data/User/globalStorage/hypeproof.hypeproof-chat/activity-bindings"

  OUT="$(/bin/bash -c '
    set -euo pipefail
    BINDINGS_DIR="'"$FAKE_EMPTY"'/user-data/User/globalStorage/hypeproof.hypeproof-chat/activity-bindings"
    BINDINGS_DELETED=0
    STATE_DIR_REAL="$(realpath "'"$FAKE_EMPTY"'" 2>/dev/null || true)"
    if [[ -n "$STATE_DIR_REAL" ]] && echo "$STATE_DIR_REAL" | grep -q "HypeProof Studio Development/" && [[ -d "$BINDINGS_DIR" ]]; then
      while IFS= read -r -d "" f; do
        rm -f "$f"
        BINDINGS_DELETED=$((BINDINGS_DELETED + 1))
      done < <(find "$BINDINGS_DIR" -maxdepth 1 -type f -print0 2>/dev/null)
    fi
    [[ $BINDINGS_DELETED -gt 0 ]] && echo "이전 검수 폴더 연결 ${BINDINGS_DELETED}건 비움" || echo "지울 폴더 연결 없음"
  ' 2>&1)"
  RC=$?
  if [[ $RC -eq 0 ]] && echo "$OUT" | grep -q "지울 폴더 연결 없음"; then
    ok "48: 빈 폴더 0건, 오류 없음"
  else
    fail "48: 빈 폴더 케이스 실패 (rc=$RC, out='$OUT')"
  fi
  rm -rf "${FAKE_EMPTY%%HypeProof*}"
}

# ── workspaceStorage 통째 삭제 (#1487 Step 1.5 redesign) ─────────────────────

# 49. Dev 폴더 아래 workspaceStorage 하위 폴더가 삭제되고 개수가 출력된다.
{
  _WS_BASE="$(mktemp -d)/HypeProof Studio Development/abc123"
  mkdir -p "$_WS_BASE/user-data/User/workspaceStorage/ws-a" \
            "$_WS_BASE/user-data/User/workspaceStorage/ws-b"
  echo '{}' > "$_WS_BASE/user-data/User/workspaceStorage/ws-a/state.vscdb"

  OUT="$(/bin/bash -c '
    set -euo pipefail
    STATE_DIR_REAL="$(realpath "'"$_WS_BASE"'" 2>/dev/null || true)"
    WS_DELETED=0
    if [[ -n "$STATE_DIR_REAL" ]] && echo "$STATE_DIR_REAL" | grep -q "HypeProof Studio Development/"; then
      WS_DIR="$STATE_DIR_REAL/user-data/User/workspaceStorage"
      if [[ -d "$WS_DIR" ]]; then
        while IFS= read -r -d "" sub; do
          rm -rf "$sub"
          WS_DELETED=$(( WS_DELETED + 1 ))
        done < <(find "$WS_DIR" -mindepth 1 -maxdepth 1 -type d -print0 2>/dev/null)
      fi
    fi
    echo "workspaceStorage 폴더 비움: ${WS_DELETED}개"
  ' 2>&1)"
  REMAINING="$(find "$_WS_BASE/user-data/User/workspaceStorage" -mindepth 1 -maxdepth 1 -type d | wc -l | tr -d ' ')"
  if echo "$OUT" | grep -q "2개" && [[ "$REMAINING" -eq 0 ]]; then
    ok "49: workspaceStorage 하위 폴더 2개 삭제, 출력 확인"
  else
    fail "49: workspaceStorage 삭제 실패 (out='$OUT', remaining=$REMAINING)"
  fi
  rm -rf "${_WS_BASE%%HypeProof*}"
}

# 50. Development 밖 경로는 workspaceStorage를 건드리지 않는다.
{
  _WS_OUTSIDE="$(mktemp -d)/Other Folder/abc123"
  mkdir -p "$_WS_OUTSIDE/user-data/User/workspaceStorage/ws-danger"

  OUT="$(/bin/bash -c '
    set -euo pipefail
    STATE_DIR_REAL="$(realpath "'"$_WS_OUTSIDE"'" 2>/dev/null || true)"
    WS_DELETED=0
    if [[ -n "$STATE_DIR_REAL" ]] && echo "$STATE_DIR_REAL" | grep -q "HypeProof Studio Development/"; then
      WS_DIR="$STATE_DIR_REAL/user-data/User/workspaceStorage"
      if [[ -d "$WS_DIR" ]]; then
        while IFS= read -r -d "" sub; do
          rm -rf "$sub"
          WS_DELETED=$(( WS_DELETED + 1 ))
        done < <(find "$WS_DIR" -mindepth 1 -maxdepth 1 -type d -print0 2>/dev/null)
      fi
    fi
    echo "workspaceStorage 폴더 비움: ${WS_DELETED}개"
  ' 2>&1)"
  REMAINING="$(find "$_WS_OUTSIDE/user-data/User/workspaceStorage" -mindepth 1 -maxdepth 1 -type d | wc -l | tr -d ' ')"
  if echo "$OUT" | grep -q "0개" && [[ "$REMAINING" -eq 1 ]]; then
    ok "50: Development 밖 workspaceStorage 건드리지 않음"
  else
    fail "50: Development 밖인데 삭제 발생 (out='$OUT', remaining=$REMAINING)"
  fi
  rm -rf "${_WS_OUTSIDE%%Other*}"
}

# 51. chalk/review-* 폴더가 삭제되고 비-review 폴더는 살아남는다.
{
  _CK_BASE="$(mktemp -d)/HypeProof Studio Development/abc123"
  mkdir -p "$_CK_BASE/workspace/chalk/review-aaa" \
            "$_CK_BASE/workspace/chalk/review-bbb" \
            "$_CK_BASE/workspace/chalk/kids-workshop"
  echo "data" > "$_CK_BASE/workspace/chalk/kids-workshop/lesson.html"

  OUT="$(/bin/bash -c '
    set -euo pipefail
    STATE_DIR_REAL="$(realpath "'"$_CK_BASE"'" 2>/dev/null || true)"
    REVIEW_DELETED=0
    if [[ -n "$STATE_DIR_REAL" ]] && echo "$STATE_DIR_REAL" | grep -q "HypeProof Studio Development/"; then
      CHALK_DIR="$STATE_DIR_REAL/workspace/chalk"
      if [[ -d "$CHALK_DIR" ]]; then
        while IFS= read -r -d "" rf; do
          rm -rf "$rf"
          REVIEW_DELETED=$(( REVIEW_DELETED + 1 ))
        done < <(find "$CHALK_DIR" -mindepth 1 -maxdepth 1 -type d -name "review-*" -print0 2>/dev/null)
      fi
    fi
    echo "chalk/review-* 폴더 비움: ${REVIEW_DELETED}개"
  ' 2>&1)"
  REV_REMAINING="$(find "$_CK_BASE/workspace/chalk" -mindepth 1 -maxdepth 1 -type d -name "review-*" | wc -l | tr -d ' ')"
  NON_REV_REMAINING="$(find "$_CK_BASE/workspace/chalk" -mindepth 1 -maxdepth 1 -type d -name "kids-workshop" | wc -l | tr -d ' ')"
  if echo "$OUT" | grep -q "2개" && [[ "$REV_REMAINING" -eq 0 ]] && [[ "$NON_REV_REMAINING" -eq 1 ]]; then
    ok "51: review-* 2개 삭제, kids-workshop 폴더 생존"
  else
    fail "51: chalk 정리 실패 (out='$OUT', review=$REV_REMAINING, non-review=$NON_REV_REMAINING)"
  fi
  rm -rf "${_CK_BASE%%HypeProof*}"
}

# 52. Step 1.5 신규 출력 패턴이 스크립트에 있다.
if grep -q 'workspaceStorage 폴더 비움' "$SCRIPT" && \
   grep -q 'chalk/review-\* 폴더 비움' "$SCRIPT"; then
  ok "52: 신규 출력 패턴 (workspaceStorage/chalk/review-*) 스크립트에 존재"
else
  fail "52: 신규 출력 패턴 누락 (Step 1.5 미적용 가능성)"
fi

# 53. 구 sqlite 삭제 패턴이 스크립트에 없다.
if grep -qE "DELETE FROM ItemTable WHERE key LIKE 'hypeproofChat" "$SCRIPT"; then
  fail "53: 구 sqlite DELETE 패턴 잔존 (Step 1.5 교체 미완)"
else
  ok "53: 구 sqlite DELETE 패턴 없음 (교체 완료)"
fi

# 54. STATE_HASH가 빈 문자열이면 아무것도 삭제하지 않는다.
# realpath "" → "." (현재 디렉터리), "HypeProof Studio Development/" 포함 안 됨 → guard 통과 못함.
{
  _EMPTY_BASE="$(mktemp -d)"
  mkdir -p "$_EMPTY_BASE/user-data/User/workspaceStorage/ws-safe"

  OUT="$(/bin/bash -c '
    set -euo pipefail
    STATE_DIR_REAL="$(realpath "" 2>/dev/null || true)"
    WS_DELETED=0
    if [[ -n "$STATE_DIR_REAL" ]] && echo "$STATE_DIR_REAL" | grep -q "HypeProof Studio Development/"; then
      WS_DIR="$STATE_DIR_REAL/user-data/User/workspaceStorage"
      if [[ -d "$WS_DIR" ]]; then
        while IFS= read -r -d "" sub; do
          rm -rf "$sub"
          WS_DELETED=$(( WS_DELETED + 1 ))
        done < <(find "$WS_DIR" -mindepth 1 -maxdepth 1 -type d -print0 2>/dev/null)
      fi
    fi
    echo "WS_DELETED=$WS_DELETED"
  ' 2>&1)"
  REMAINING="$(find "$_EMPTY_BASE/user-data/User/workspaceStorage" -mindepth 1 -maxdepth 1 -type d | wc -l | tr -d ' ')"
  if echo "$OUT" | grep -q "WS_DELETED=0" && [[ "$REMAINING" -eq 1 ]]; then
    ok "54: STATE_HASH 빈 경우 guard 통과 안 해 아무것도 삭제 안 됨"
  else
    fail "54: STATE_HASH 빈 경우 삭제 발생 (out='$OUT', remaining=$REMAINING)"
  fi
  rm -rf "$_EMPTY_BASE"
}

# 55–60. Instructor token step (#3060): the issuer runs from any working directory,
# its failure is shown with secrets redacted, and no bare testkit import remains.
TOKEN_HELPER="$(cd "$(dirname "$0")/../.." && pwd)/scripts/review-pr-issue-token.sh"
TK_TMP="$(mktemp -d)"
TK_SECRET="dev-local-$(openssl rand -hex 10)"
mkdir -p "$TK_TMP/pkg/test/harness" "$TK_TMP/pkg/scripts" "$TK_TMP/noloader/scripts" "$TK_TMP/elsewhere"
printf 'export {};\n' > "$TK_TMP/pkg/test/harness/loader.mjs"
cat > "$TK_TMP/pkg/scripts/issue-issuer-token.ts" <<'TS'
const secret = process.env.HPS_SIGNING_SECRET ?? '';
if (secret.length < 16) { console.error('secret missing'); process.exit(2); }
if (process.env.FIXTURE_FAIL === '1') {
  console.error('boom secret=' + secret + ' eyJhbGciOiJIUzI1NiJ9.payloadpart.sig');
  process.exit(3);
}
console.log(JSON.stringify({ type: 'issuer-token', token: 'fixture-token-value-000000' }));
TS
cp "$TK_TMP/pkg/scripts/issue-issuer-token.ts" "$TK_TMP/noloader/scripts/"

# 55. From a directory without the package, the token is written to the file and nothing is printed.
RC=0
OUT="$(cd "$TK_TMP/elsewhere" && HPS_SIGNING_SECRET="$TK_SECRET" bash "$TOKEN_HELPER" "$TK_TMP/pkg" "$TK_TMP/ok.json" "$TK_TMP/ok.err" --instructor t --cohorts c --profiles p --max-hours 4 --days 1 2>&1)" || RC=$?
if [[ $RC -eq 0 && -z "$OUT" ]] && grep -q 'fixture-token-value-000000' "$TK_TMP/ok.json"; then
  ok "55: token step works from a directory without testkit; token only in the json file"
else
  fail "55: token step from a foreign cwd (rc=$RC, printed=${#OUT} bytes)"
fi

# 56. A failing issuer prints redacted stderr and exits 1; the secret and JWT never appear.
RC=0
OUT="$(cd "$TK_TMP/elsewhere" && FIXTURE_FAIL=1 HPS_SIGNING_SECRET="$TK_SECRET" bash "$TOKEN_HELPER" "$TK_TMP/pkg" "$TK_TMP/fail.json" "$TK_TMP/fail.err" --instructor t --cohorts c --profiles p 2>&1)" || RC=$?
if [[ $RC -eq 1 ]] && grep -q -F 'instructor token issue failed' <<<"$OUT" && grep -q -F 'boom' <<<"$OUT" \
   && grep -q -F '<redacted>' <<<"$OUT" && ! grep -q -F "$TK_SECRET" <<<"$OUT" && ! grep -q 'eyJhbGci' <<<"$OUT"; then
  ok "56: failing issuer shows its error with secret and JWT redacted, exit 1"
else
  fail "56: failure not shown or secret leaked (rc=$RC)"
fi

# 57. A missing loader is reported, not swallowed inside command substitution.
RC=0
OUT="$(cd "$TK_TMP/elsewhere" && HPS_SIGNING_SECRET="$TK_SECRET" bash "$TOKEN_HELPER" "$TK_TMP/noloader" "$TK_TMP/nl.json" "$TK_TMP/nl.err" --instructor t --cohorts c --profiles p 2>&1)" || RC=$?
if [[ $RC -eq 1 ]] && grep -q -F 'instructor token issue failed' <<<"$OUT" && grep -q -E 'ERR_MODULE_NOT_FOUND|Cannot find' <<<"$OUT"; then
  ok "57: missing loader is shown with the redacted error and exit 1"
else
  fail "57: missing loader not reported (rc=$RC)"
fi

# 58. review-pr.sh routes the token step through the helper and keeps stdout free of the token.
if grep -q 'review-pr-issue-token.sh' "$SCRIPT" && grep -q 'rm -f "\$TOKEN_JSON_TMP" "\$TOKEN_ERR_TMP"' "$SCRIPT"; then
  ok "58: review-pr.sh uses the token helper and removes its temp files"
else
  fail "58: token helper or temp-file cleanup missing from review-pr.sh"
fi

# 59. No bare testkit import remains: every 'node --import @hypeproof/' is cd-wrapped.
BARE="$(grep -n 'node --import @hypeproof/' "$SCRIPT" | grep -v 'cd "\$WORKTREE_DIR" && node --import' || true)"
if [[ -z "$BARE" ]]; then
  ok "59: no bare @hypeproof/service-testkit import in review-pr.sh"
else
  fail "59: bare testkit import remains: $BARE"
fi

# 60. Syntax of the token helper under macOS /bin/bash.
if /bin/bash -n "$TOKEN_HELPER" 2>/dev/null; then
  ok "60: review-pr-issue-token.sh syntax (/bin/bash -n)"
else
  fail "60: review-pr-issue-token.sh syntax error"
fi
rm -rf "$TK_TMP"

# 55–66. Review Dev state cleanup (#3465): only this review's state folder goes.
CLEAN_LIB="$(cd "$(dirname "$0")/../.." && pwd)/scripts/review-pr-state-cleanup.sh"
CL_TMP="$(mktemp -d)"
CL_WT="$CL_TMP/studio-review-branch"; mkdir -p "$CL_WT"
CL_REAL_WT="$(cd "$CL_WT" && pwd -P)"
CL_HASH="abc123def456"
CL_DEV="$CL_TMP/Library/Application Support/HypeProof Studio Development"
CL_STATE="$CL_DEV/$CL_HASH"
mkdir -p "$CL_STATE/user-data" && printf '{"format":"x","repo":"%s"}' "$CL_REAL_WT" > "$CL_STATE/owner.json"
echo "app copy" > "$CL_STATE/app.bin"
CL_MAIN="$CL_DEV/0f0f0f0f0f0f"; mkdir -p "$CL_MAIN" && printf '{"format":"x","repo":"/Users/someone/main-checkout"}' > "$CL_MAIN/owner.json"
run_cleanup() { ( STATE_HASH="$1"; STATE_DIR_REAL="$2"; WORKTREE_DIR="$CL_WT"; source "$CLEAN_LIB"; remove_review_state ); }

# 61. This review's own state folder is removed.
run_cleanup "$CL_HASH" "$CL_STATE"
if [[ ! -e "$CL_STATE" ]]; then ok "61: this review's Dev state folder is removed after the app quit"; else fail "61: state folder survived"; fi

# 62. Another checkout's state folder (different hash) is kept.
if [[ -f "$CL_MAIN/owner.json" ]]; then ok "62: another checkout's state folder is untouched"; else fail "62: other state folder removed"; fi

# 63. A path outside 'HypeProof Studio Development/' is never removed.
mkdir -p "$CL_TMP/elsewhere/$CL_HASH" && printf '{"format":"x","repo":"%s"}' "$CL_REAL_WT" > "$CL_TMP/elsewhere/$CL_HASH/owner.json"
run_cleanup "$CL_HASH" "$CL_TMP/elsewhere/$CL_HASH"
if [[ -f "$CL_TMP/elsewhere/$CL_HASH/owner.json" ]]; then ok "63: folder outside the Dev state root is kept"; else fail "63: folder outside the Dev state root removed"; fi

# 64. A folder whose owner.json names another repo is kept.
mkdir -p "$CL_DEV/111111111111" && printf '{"format":"x","repo":"/Users/someone/other"}' > "$CL_DEV/111111111111/owner.json"
run_cleanup "111111111111" "$CL_DEV/111111111111"
if [[ -f "$CL_DEV/111111111111/owner.json" ]]; then ok "64: state owned by another repo is kept"; else fail "64: foreign-owned state removed"; fi

# 65. A failed removal only warns and still returns 0.
mkdir -p "$CL_DEV/222222222222/user-data" && printf '{"format":"x","repo":"%s"}' "$CL_REAL_WT" > "$CL_DEV/222222222222/owner.json"
if [[ "$(id -u)" -eq 0 ]]; then
  warn "65: skipped as root (chmod cannot block removal)"
else
  chmod 555 "$CL_DEV"
  RC=0; OUT="$(run_cleanup 222222222222 "$CL_DEV/222222222222" 2>&1)" || RC=$?
  chmod 755 "$CL_DEV"
  if [[ $RC -eq 0 ]] && grep -q 'WARNING: could not remove' <<<"$OUT"; then
    ok "65: failed removal prints a warning and returns 0"
  else
    fail "65: failed removal (rc=$RC, out='$OUT')"
  fi
fi

# 66. review-pr.sh calls the cleanup before it removes the worktree, and sources the helper.
CALL_LINE="$(grep -n '^  remove_review_state$' "$SCRIPT" | cut -d: -f1 | head -1)"
WT_LINE="$(grep -n 'worktree remove "\$WORKTREE_DIR"' "$SCRIPT" | cut -d: -f1 | head -1)"
if [[ -n "$CALL_LINE" && -n "$WT_LINE" && "$CALL_LINE" -lt "$WT_LINE" ]] && grep -q 'source "\$REPO/scripts/review-pr-state-cleanup.sh"' "$SCRIPT"; then
  ok "66: review-pr.sh sources the helper and cleans state before the worktree is removed"
else
  fail "66: cleanup wiring wrong (call=$CALL_LINE worktree=$WT_LINE)"
fi
# 66b. The Dev coach's CLI config folder (#3640) inside this review's state folder goes with the state folder.
CL_CFG_HASH="cfg999888777"
CL_CFG_STATE="$CL_DEV/$CL_CFG_HASH"
CL_CFG_DIR="$CL_CFG_STATE/user-data/User/globalStorage/hypeproof.hypeproof-chat/claude-config"
mkdir -p "$CL_CFG_DIR/seat-abc" && echo "cli state" > "$CL_CFG_DIR/seat-abc/state.json"
printf '{"format":"x","repo":"%s"}' "$CL_REAL_WT" > "$CL_CFG_STATE/owner.json"
run_cleanup "$CL_CFG_HASH" "$CL_CFG_STATE"
if [[ ! -e "$CL_CFG_DIR" && ! -e "$CL_CFG_STATE" ]]; then ok "66b: the Dev claude-config folder under the review state folder is removed with it"; else fail "66b: claude-config folder survived the cleanup"; fi

chmod -R u+w "$CL_TMP" 2>/dev/null || true
rm -rf "$CL_TMP"

# 67–71. Running-app check uses the state path, not the applicationName (#3465 follow-up).
PS_TMP="$(mktemp -d)"
PS_DEV="$PS_TMP/Library/Application Support/HypeProof Studio Development"
PS_WT="$PS_TMP/studio-review-branch"; mkdir -p "$PS_WT"; PS_REAL_WT="$(cd "$PS_WT" && pwd -P)"
mk_state() { mkdir -p "$1/user-data" && printf '{"format":"x","repo":"%s"}' "$PS_REAL_WT" > "$1/owner.json"; }
ps_cleanup() { ( STATE_HASH="$1"; STATE_DIR_REAL="$2"; WORKTREE_DIR="$PS_WT"; source "$CLEAN_LIB"; remove_review_state ); }
PS_PIDS=()
cleanup_ps_fixtures() {
  local pid
  if (( ${#PS_PIDS[@]} )); then
    jobs -pr >"$PS_TMP/live-jobs"
    for pid in "${PS_PIDS[@]}"; do
      if grep -qx "$pid" "$PS_TMP/live-jobs"; then kill "$pid" 2>/dev/null || true; fi
      wait "$pid" 2>/dev/null || true
    done
  fi
  rm -rf "$PS_TMP"
}
trap cleanup_ps_fixtures EXIT

# 67. A live process whose command line names this state folder keeps it.
PS_LIVE="$PS_DEV/fedcba987654"; mk_state "$PS_LIVE"
bash -c 'exec -a "$0" sleep 30' "$PS_LIVE/user-data/fixture-app" & PS_PIDS+=($!)
sleep 1
ps_cleanup "fedcba987654" "$PS_LIVE"
if [[ -f "$PS_LIVE/owner.json" ]]; then ok "67: state folder of a running Dev app (path in its command line) is kept"; else fail "67: running app's state folder removed"; fi

# 68. A process naming another hash's folder does not keep this state.
PS_OTHER="$PS_DEV/a1a1a1a1a1a1"; mk_state "$PS_OTHER"
PS_TARGET="$PS_DEV/b2b2b2b2b2b2"; mk_state "$PS_TARGET"
bash -c 'exec -a "$0" sleep 30' "$PS_OTHER/user-data/fixture-app" & PS_PIDS+=($!)
sleep 1
ps_cleanup "b2b2b2b2b2b2" "$PS_TARGET"
if [[ ! -e "$PS_TARGET" && -f "$PS_OTHER/owner.json" ]]; then ok "68: a process of another checkout does not block removal; its folder is untouched"; else fail "68: other-hash process affected removal"; fi

# 69. A sibling folder whose name starts with this state's name does not match.
PS_BASE="$PS_DEV/c3c3c3c3c3c3"; mk_state "$PS_BASE"
PS_SIB="${PS_BASE}2"; mk_state "$PS_SIB"
bash -c 'exec -a "$0" sleep 30' "$PS_SIB/user-data/fixture-app" & PS_PIDS+=($!)
sleep 1
ps_cleanup "c3c3c3c3c3c3" "$PS_BASE"
if [[ ! -e "$PS_BASE" && -f "$PS_SIB/owner.json" ]]; then ok "69: sibling folder with a longer name does not match the state path"; else fail "69: prefix match blocked or wrongly kept"; fi

# 70. An empty path matches nothing (it would otherwise match every process).
PS_EMPTY_OUT="$( ( source "$CLEAN_LIB"; dev_app_pids "" ) )"
if [[ -z "$PS_EMPTY_OUT" ]]; then ok "70: empty state path matches no process"; else fail "70: empty path matched processes"; fi

# 70b. The quit request names the exact copy, also with spaces in the path; an empty path asks nobody.
QR_BIN="$PS_TMP/quit-bin"; mkdir -p "$QR_BIN"
printf '#!/bin/sh\nprintf "%%s\\n" "$@" >> "$QR_LOG"\ncat >> "$QR_LOG"\n' > "$QR_BIN/osascript"; chmod +x "$QR_BIN/osascript"
QR_APP="$PS_DEV/d4d4d4d4d4d4/HypeProof Studio Dev.app"
( export QR_LOG="$PS_TMP/quit.log" PATH="$QR_BIN:$PATH"; source "$CLEAN_LIB"; request_dev_app_quit "$QR_APP" )
( export QR_LOG="$PS_TMP/quit-empty.log" PATH="$QR_BIN:$PATH"; source "$CLEAN_LIB"; request_dev_app_quit "" )
if grep -qxF "$QR_APP" "$PS_TMP/quit.log" && ! grep -q 'ai\.hypeproof' "$PS_TMP/quit.log" && [[ ! -e "$PS_TMP/quit-empty.log" ]]; then
  ok "70b: the quit request names the copy by its path; an empty path sends none"
else
  fail "70b: quit request does not name the copy by its path, or an empty path sent one"
fi

# 71. review-pr.sh no longer looks for the applicationName; both places use dev_app_pids.
if ! grep -q 'pgrep -f "hypeproof-studio-dev-' "$SCRIPT" && [[ "$(grep -c 'dev_app_pids' "$SCRIPT")" -ge 3 ]]; then
  ok "71: review-pr.sh wait loop and warning use the state-path check"
else
  fail "71: applicationName pgrep still used or state-path check missing"
fi

# 77. Chalk flags reach studio-dev.py only as flags; no shell string splicing.
if grep -q '\${CHALK_FLAG:+\$CHALK_FLAG}' "$SCRIPT" && grep -q -- '--chalk-ref) CHALK_REF_ARG' "$SCRIPT" && grep -q -- '--with-chalk) CHALK_FLAG' "$SCRIPT" && grep -q -- '--no-chalk) CHALK_FLAG' "$SCRIPT"; then
  ok "77: --chalk-ref/--chalk-pr/--with-chalk/--no-chalk parsed and passed to studio-dev run"
else
  fail "77: Chalk flags missing from parser or studio-dev run"
fi

# 78. npm ci for Chalk runs only in the temporary worktree, never in the user's checkout.
if grep -q 'npm ci --prefer-offline --silent 2>&1)' "$SCRIPT" && grep -q '(cd "\$CHALK_WT" && npm ci' "$SCRIPT" && ! grep -q '(cd "\$CHALK_SRC" && npm' "$SCRIPT"; then
  ok "78: Chalk npm ci runs only inside the temporary worktree"
else
  fail "78: Chalk npm ci could touch the user's Chalk checkout"
fi

# 79. Cleanup removes the Chalk worktree before the studio worktree.
CW_LINE="$(grep -n 'worktree remove "\$CHALK_WT"' "$SCRIPT" | head -1 | cut -d: -f1 || true)"
SW_LINE="$(grep -n 'worktree remove "\$WORKTREE_DIR"' "$SCRIPT" | head -1 | cut -d: -f1 || true)"
if [[ -n "$CW_LINE" && -n "$SW_LINE" && "$CW_LINE" -lt "$SW_LINE" ]]; then
  ok "79: cleanup removes the Chalk worktree before the studio worktree"
else
  fail "79: Chalk worktree removal missing or out of order (chalk=$CW_LINE studio=$SW_LINE)"
fi

# 80. --chalk-pr rejects a non-numeric value before any network call.
CP_OUT="$(bash "$SCRIPT" 1 --chalk-pr abc 2>&1 || true)"
if [[ "$CP_OUT" == *"--chalk-pr needs a PR number"* ]]; then
  ok "80: --chalk-pr rejects non-numeric input"
else
  fail "80: --chalk-pr accepted non-numeric input: $CP_OUT"
fi

# 81. A failed Dev run shows its last 40 lines, not only a line number.
DF_LIB="$(cd "$(dirname "$SCRIPT")" && pwd)/review-pr-dev-failure.sh"
DF_IN="$(seq 1 60 | sed 's/^/line /')"
DF_OUT="$( (source "$DF_LIB"; print_dev_app_failure 3 "$DF_IN" "") 2>&1 )"
if [[ "$DF_OUT" == *"line 60"* && "$DF_OUT" == *"line 21"* && "$DF_OUT" != *"line 20"* && "$DF_OUT" == *"exit 3"* ]]; then
  ok "81: failed Dev run prints its last 40 lines with the exit status"
else
  fail "81: tail or exit status missing (out='$(echo "$DF_OUT" | head -3)')"
fi

# 82. Secret literal, JWT, dev-local value and token JSON are redacted before printing.
DF_SECRET="dev-local-0123456789abcdef0123"
DF_IN2="$(printf '%s\n' "HPS_SIGNING_SECRET=$DF_SECRET" "secret=$DF_SECRET" "jwt eyJhbGciOi.payload.sig" '{"token": "tok-live-XYZ123"}' "plain line")"
DF_OUT2="$( (source "$DF_LIB"; print_dev_app_failure 1 "$DF_IN2" "$DF_SECRET") 2>&1 )"
if [[ "$DF_OUT2" != *"0123456789abcdef"* && "$DF_OUT2" != *"eyJhbGciOi"* && "$DF_OUT2" != *"tok-live-XYZ123"* && "$DF_OUT2" == *"plain line"* && "$DF_OUT2" == *"<redacted"* ]]; then
  ok "82: secret, JWT, dev-local and token values are redacted; plain lines stay"
else
  fail "82: a secret-like value was printed (out='$DF_OUT2')"
fi

# 83. review-pr.sh keeps the exit status of studio-dev.py and prints the failure before exiting.
if grep -q '|| DEV_APP_RC=\$?' "$SCRIPT" && grep -q 'print_dev_app_failure "\$DEV_APP_RC" "\$DEV_APP_RAW" "\$LOCAL_SECRET"' "$SCRIPT" && grep -q 'exit "\$DEV_APP_RC"' "$SCRIPT"; then
  ok "83: review-pr.sh captures the studio-dev.py exit status and prints the failure"
else
  fail "83: studio-dev.py failure path not wired in review-pr.sh"
fi

# 85. review-pr.sh runs the Dev app with --inmemory-secrets (no macOS keychain prompt).
# Check the studio-dev.py run call itself: the flag must sit between "run" and the closing "2>&1".
RUN_BLOCK="$(awk '/studio-dev\.py" run \\/{f=1} f{print} f&&/2>&1\)"/{exit}' "$SCRIPT")"
if [[ -n "$RUN_BLOCK" ]] && grep -q -- 'SECRET_FLAGS\[@\]' <<<"$RUN_BLOCK"; then
  ok "85: review-pr.sh studio-dev.py run call takes its secret flags from SECRET_FLAGS"
else
  fail "85: studio-dev.py run call in review-pr.sh does not use SECRET_FLAGS"
fi

# 85a-85c. Evaluate the flag choice itself (#3569 default is in memory). Only the value 1 drops the flag.
FLAG_BLOCK="$(awk '/HPS_REVIEW_PERSIST_SECRETS:-/{f=1} f{print} f&&/^  fi$/{exit}' "$SCRIPT")"
persist_flags() { # $1 = the value, or __unset__
  local cmd='set -euo pipefail; '"$FLAG_BLOCK"'; printf "%s\n" "${SECRET_FLAGS[@]+${SECRET_FLAGS[@]}}"'
  if [[ "$1" == "__unset__" ]]; then env -u HPS_REVIEW_PERSIST_SECRETS /bin/bash -c "$cmd" 2>&1
  else env HPS_REVIEW_PERSIST_SECRETS="$1" /bin/bash -c "$cmd" 2>&1; fi
}
if [[ "$(persist_flags __unset__)" == *"--inmemory-secrets"* ]]; then
  ok "85a: unset HPS_REVIEW_PERSIST_SECRETS keeps --inmemory-secrets"
else
  fail "85a: unset HPS_REVIEW_PERSIST_SECRETS does not keep --inmemory-secrets"
fi
ALL_KEEP=1
for v in 0 "" yes true; do
  [[ "$(persist_flags "$v")" == *"--inmemory-secrets"* ]] || ALL_KEEP=0
done
if [[ "$ALL_KEEP" == 1 ]]; then
  ok "85b: values other than 1 keep --inmemory-secrets"
else
  fail "85b: a value other than 1 dropped --inmemory-secrets"
fi
OPT_OUT="$(persist_flags 1)"
if [[ "$OPT_OUT" != *"--inmemory-secrets"* ]] && [[ "$OPT_OUT" == *"NOTE: HPS_REVIEW_PERSIST_SECRETS=1 keeps the Dev app secrets on disk"* ]] && [[ "$OPT_OUT" == *"login keychain password"* ]] && [[ "$OPT_OUT" == *"Allow once; do not delete the HypeProof Studio Safe Storage item."* ]]; then
  ok "85c: HPS_REVIEW_PERSIST_SECRETS=1 drops --inmemory-secrets and prints one English keychain line"
else
  fail "85c: opt-in does not drop the flag or the keychain NOTE is missing"
fi

# 86. review-pr.sh passes --no-workspace-trust to the Dev app run (the review Dev copy only).
RUN_BLOCK_TRUST="$(awk '/studio-dev\.py" run \\/{f=1} f{print} f&&/2>&1\)"/{exit}' "$SCRIPT")"
if [[ -n "$RUN_BLOCK_TRUST" ]] && grep -q -- '--no-workspace-trust' <<<"$RUN_BLOCK_TRUST"; then
  ok "86: review-pr.sh studio-dev.py run call passes --no-workspace-trust"
else
  fail "86: studio-dev.py run call in review-pr.sh lacks --no-workspace-trust"
fi

# 84. review-pr.sh sources the failure helper from the main checkout, like the state helper.
if grep -q 'source "\$REPO/scripts/review-pr-dev-failure.sh"' "$SCRIPT"; then
  ok "84: review-pr.sh sources review-pr-dev-failure.sh from the main checkout"
else
  fail "84: failure helper is not sourced"
fi

cleanup_ps_fixtures
trap - EXIT

# 72–76. Review state removal (#3467 follow-up): the state folder is resolved at cleanup time,
# and every silent skip prints a NOTE. Temporary HOME only; the real state folder is never touched.
RS_LIB="$(cd "$(dirname "$0")/../.." && pwd)/scripts/review-pr-state-cleanup.sh"
RS_TMP="$(mktemp -d)"
RS_HASH="ab12cd34ef56"
rs_wt() { local w="$RS_TMP/studio-review-$1"; mkdir -p "$w/scripts"; (cd "$w" && pwd -P); }
rs_root() { echo "$RS_TMP/home/Library/Application Support/HypeProof Studio Development"; }
mkdir -p "$(rs_root)"

# 72. Normal: the state folder appears after step 1.5 (resolved empty there), cleanup resolves it, removal succeeds.
RS_WT="$(rs_wt normal)"
# Step 1.5 result on macOS: realpath returns nothing for a missing folder (the bug).
# Set it directly, so this test does not depend on GNU vs BSD realpath behavior.
RS_OUT="$(
  export HOME="$RS_TMP/home"
  STATE_HASH="$RS_HASH"; WORKTREE_DIR="$RS_WT"
  STATE_DIR="$HOME/Library/Application Support/HypeProof Studio Development/$RS_HASH"
  STATE_DIR_REAL=""
  mkdir -p "$STATE_DIR/user-data" && printf '{"format":"x","repo":"%s"}' "$RS_WT" > "$STATE_DIR/owner.json"
  source "$RS_LIB"
  refresh_state_dir_real
  remove_review_state 2>&1
)" || RS_OUT="subshell failed (rc=$?)"
if [[ ! -e "$RS_TMP/home/Library/Application Support/HypeProof Studio Development/$RS_HASH" ]] && grep -q "Removed the Dev state folder" <<<"$RS_OUT"; then
  ok "72: state folder created after step 1.5 is resolved at cleanup and removed"
else
  fail "72: state folder not removed after the late resolve (out='$RS_OUT')"
fi

# 73. No folder at cleanup: a NOTE says so, exit 0, and a sibling folder is untouched.
RS_WT="$(rs_wt absent)"
mkdir -p "$(rs_root)/0f0f0f0f0f0f/user-data"
RS_RC=0
RS_OUT="$(
  export HOME="$RS_TMP/home"
  STATE_HASH="$RS_HASH"; WORKTREE_DIR="$RS_WT"
  STATE_DIR="$HOME/Library/Application Support/HypeProof Studio Development/$RS_HASH"
  source "$RS_LIB"
  refresh_state_dir_real
  remove_review_state 2>&1
)" || RS_RC=$?
if [[ $RS_RC -eq 0 ]] && grep -q "NOTE: state removal skipped: no Dev state folder" <<<"$RS_OUT" && [[ -d "$(rs_root)/0f0f0f0f0f0f" ]]; then
  ok "73: missing folder prints a NOTE, exits 0, and leaves a sibling folder alone"
else
  fail "73: missing folder not reported (rc=$RS_RC, out='$RS_OUT')"
fi

# 74. owner.json names another repo: the folder is kept and the NOTE says why.
RS_WT="$(rs_wt owner)"
RS_OWN="$(rs_root)/$RS_HASH"; mkdir -p "$RS_OWN/user-data" && printf '{"format":"x","repo":"/Users/someone/other"}' > "$RS_OWN/owner.json"
RS_OUT="$(
  export HOME="$RS_TMP/home"
  STATE_HASH="$RS_HASH"; WORKTREE_DIR="$RS_WT"
  STATE_DIR="$HOME/Library/Application Support/HypeProof Studio Development/$RS_HASH"
  source "$RS_LIB"
  refresh_state_dir_real
  remove_review_state 2>&1
)" || RS_OUT="subshell failed (rc=$?)"
if [[ -f "$RS_OWN/owner.json" ]] && grep -q "owner.json does not name this review worktree" <<<"$RS_OUT"; then
  ok "74: folder owned by another repo is kept with a NOTE"
else
  fail "74: foreign-owned folder handled wrongly (out='$RS_OUT')"
fi
rm -rf "$RS_OWN"

# 75. A folder outside the Dev state root is kept with a NOTE (guard unchanged).
RS_WT="$(rs_wt outside)"
RS_ODD="$RS_TMP/elsewhere/$RS_HASH"; mkdir -p "$RS_ODD" && printf '{"format":"x","repo":"%s"}' "$RS_WT" > "$RS_ODD/owner.json"
RS_OUT="$(
  STATE_HASH="$RS_HASH"; WORKTREE_DIR="$RS_WT"; STATE_DIR_REAL="$RS_ODD"
  source "$RS_LIB"
  remove_review_state 2>&1
)" || RS_OUT="subshell failed (rc=$?)"
if [[ -f "$RS_ODD/owner.json" ]] && grep -q "outside the Dev state root" <<<"$RS_OUT"; then
  ok "75: folder outside the Dev state root is kept with a NOTE"
else
  fail "75: outside-root folder handled wrongly (out='$RS_OUT')"
fi

# 76. review-pr.sh resolves the folder inside cleanup, before the wait loop and the removal.
RS_REFRESH="$(grep -n '^  refresh_state_dir_real$' "$SCRIPT" | cut -d: -f1 | head -1 || true)"
RS_WAIT="$(grep -n 'dev_app_pids "\$STATE_DIR_REAL"' "$SCRIPT" | head -1 | cut -d: -f1 || true)"
RS_REMOVE="$(grep -n '^  remove_review_state$' "$SCRIPT" | cut -d: -f1 | head -1 || true)"
if [[ -n "$RS_REFRESH" && -n "$RS_WAIT" && -n "$RS_REMOVE" && "$RS_REFRESH" -lt "$RS_WAIT" && "$RS_WAIT" -lt "$RS_REMOVE" ]]; then
  ok "76: cleanup resolves the state folder before the wait loop and the removal"
else
  fail "76: resolve placement wrong (refresh=$RS_REFRESH wait=$RS_WAIT remove=$RS_REMOVE)"
fi
rm -rf "$RS_TMP"

# 87–91. --ops (#5355): opt-in only, refused without a session, token step routed, every use guarded.
# 87. --ops without --student-session stops after argument parsing, before the port check or any work.
RC=0
OUT="$(HYPEPROOF_API_URL= bash "$SCRIPT" 1 --ops 2>&1)" || RC=$?
if [[ $RC -eq 1 ]] && grep -q -F -- '--ops needs --student-session' <<<"$OUT" && ! grep -q 'already in use\|=== \[' <<<"$OUT"; then
  ok "87: --ops without --student-session exits 1 before any step"
else
  fail "87: --ops guard (rc=$RC)"
fi

# 88. Every OPS reference in review-pr.sh is the default, the flag, or a guard. No unguarded --ops work.
OPS_REFS="$(grep -n 'OPS' "$SCRIPT" | grep -v 'HPS_CLASSROOM_OPS\|^[0-9]*:#' || true)"
OPS_BAD="$(grep -v -E 'OPS=0$|--ops\) OPS=1; shift ;;|if \[\[ "\$OPS" -eq 1 \]\]|\[\[ "\$OPS" -eq 0 \]\]' <<<"$OPS_REFS" || true)"
if [[ -n "$OPS_REFS" && -z "$OPS_BAD" ]]; then
  ok "88: every OPS use in review-pr.sh is the default, the flag or a guard"
else
  fail "88: unguarded OPS use: $OPS_BAD"
fi

# 89. HPS_CLASSROOM_OPS, HPS_LESSON_BINDINGS, the ops class run and --review-ops appear only inside an --ops block.
# The migrations and their record are not --ops work any more (#5497, test 89b).
OPS_GUARD_OK="$(python3 - "$SCRIPT" <<'PY'
import re, sys
lines = open(sys.argv[1], encoding="utf-8").read().splitlines()
needles = ['HPS_CLASSROOM_OPS="enabled"', 'HPS_LESSON_BINDINGS="enforce"', 'review-pr-ops.mjs" setup', '_ISSUE_ARGS+=(--review-ops)']
# Stack of open if-blocks: True when the block is an --ops guard.
stack, found, ok = [], set(), True
for line in lines:
    code = line.strip()
    if re.match(r'^if\b', code):
        stack.append('"$OPS" -eq 1' in code)
    for n in needles:
        if n in line:
            found.add(n)
            ok = ok and any(stack)
    if re.match(r'^fi\b', code) and stack:
        stack.pop()
print(1 if ok and found == set(needles) else 0)
PY
)"
if [[ $OPS_GUARD_OK -eq 1 ]]; then
  ok "89: ops-only lines sit inside if [[ \$OPS -eq 1 ]] blocks"
else
  fail "89: an ops-only line is outside its --ops block"
fi

# 89b. #5497 — the migrations newer than schema.sql (the testkit's CLASSROOM_MIGRATIONS_AFTER_SCHEMA, read through
# review-pr-ops.mjs, never listed here) and their record (#5402) are applied with or without --ops: every migration
# step comes after schema.sql and sits outside every --ops block. And --ops changes only the local .dev.vars, the
# instructor token arguments and the class run: every other line inside an `if [[ "$OPS" -eq 1 ]]` block is a
# comment, an echo, an exit or a nested if/fi.
MIG_GUARD_OK="$(python3 - "$SCRIPT" <<'MIGPY'
import re, sys
lines = open(sys.argv[1], encoding="utf-8").read().splitlines()
mig = ['ledger-sql create', 'ledger-sql select', 'pending "$WORKER_DIR" "$_MIG_APPLIED_JSON"', 'ledger-sql record "$_NAME"', '_mig_d1 --file "$_MIGRATION"']
allowed = re.compile(r'^(#|echo\b|exit 1$|fi$|_ISSUE_ARGS\+=\(--review-ops\)$|node --import "\$WORKER_DIR/test/harness/loader\.mjs" --experimental-strip-types --no-warnings \\$|"\$REPO/scripts/review-pr-ops\.mjs" setup |"\$ISSUER_TOKEN_FILE" )')
stack, found, inside, bad = [], set(), [], []
schema_at = first_mig = None
for i, line in enumerate(lines):
    code = line.strip()
    is_if = re.match(r'^if\b', code) is not None
    if is_if:
        stack.append('"$OPS" -eq 1' in code)
    if schema_at is None and '--file schema.sql' in line:
        schema_at = i
    for n in mig:
        if n in line:
            found.add(n)
            first_mig = i if first_mig is None else first_mig
            if any(stack):
                inside.append(n)
    if any(stack) and not is_if and not allowed.match(code):
        bad.append(code[:80])
    if re.match(r'^fi\b', code) and stack:
        stack.pop()
ok = found == set(mig) and not inside and not bad and schema_at is not None and first_mig is not None and schema_at < first_mig
print("1" if ok else f"0 found={len(found)}/{len(mig)} inside={inside} other_ops_work={bad[:3]} order={schema_at}<{first_mig}")
MIGPY
)"
if [[ "$MIG_GUARD_OK" == "1" ]]; then
  ok "89b: migrations run after schema.sql outside every --ops block; --ops blocks only touch .dev.vars, the token and the class run"
else
  fail "89b: $MIG_GUARD_OK"
fi

# 90. The token helper: without --review-ops it runs the testkit CLI with the same arguments; with it, the
# Studio ops script gets the worker dir first and never sees --review-ops. Nothing is printed either way.
OP_TMP="$(mktemp -d)"
mkdir -p "$OP_TMP/bin" "$OP_TMP/pkg/test/harness" "$OP_TMP/pkg/scripts"
cp "$TOKEN_HELPER" "$OP_TMP/bin/review-pr-issue-token.sh"
printf 'export {};\n' > "$OP_TMP/pkg/test/harness/loader.mjs"
cat > "$OP_TMP/pkg/scripts/issue-issuer-token.ts" <<'TS'
require('node:fs').writeFileSync(process.env.ARGS_OUT, JSON.stringify(['testkit', ...process.argv.slice(2)]));
console.log(JSON.stringify({ type: 'issuer-token', token: 'fixture-token-value-000000' }));
TS
cat > "$OP_TMP/bin/review-pr-ops-issuer.mjs" <<'JS'
import { writeFileSync } from 'node:fs';
writeFileSync(process.env.ARGS_OUT, JSON.stringify(['ops', ...process.argv.slice(2)]));
console.log(JSON.stringify({ type: 'issuer-token', token: 'fixture-token-value-000000' }));
JS
RC1=0; RC2=0
OUT1="$(ARGS_OUT="$OP_TMP/a1" HPS_SIGNING_SECRET="$TK_SECRET" bash "$OP_TMP/bin/review-pr-issue-token.sh" "$OP_TMP/pkg" "$OP_TMP/1.json" "$OP_TMP/1.err" --instructor t --cohorts c --profiles p --max-hours 4 --days 1 2>&1)" || RC1=$?
OUT2="$(ARGS_OUT="$OP_TMP/a2" HPS_SIGNING_SECRET="$TK_SECRET" bash "$OP_TMP/bin/review-pr-issue-token.sh" "$OP_TMP/pkg" "$OP_TMP/2.json" "$OP_TMP/2.err" --instructor t --cohorts c --profiles p --max-hours 4 --days 1 --review-ops 2>&1)" || RC2=$?
A1="$(cat "$OP_TMP/a1" 2>/dev/null || true)"; A2="$(cat "$OP_TMP/a2" 2>/dev/null || true)"
if [[ $RC1 -eq 0 && $RC2 -eq 0 && -z "$OUT1$OUT2" ]] \
   && [[ "$A1" == '["testkit","--instructor","t","--cohorts","c","--profiles","p","--max-hours","4","--days","1"]' ]] \
   && [[ "$A2" == "[\"ops\",\"$OP_TMP/pkg\",\"--instructor\",\"t\",\"--cohorts\",\"c\",\"--profiles\",\"p\",\"--max-hours\",\"4\",\"--days\",\"1\"]" ]] \
   && grep -q 'fixture-token-value' "$OP_TMP/2.json"; then
  ok "90: token helper keeps the default call and routes --review-ops to the Studio ops issuer"
else
  fail "90: token helper routing (rc=$RC1/$RC2 a1=$A1 a2=$A2)"
fi
rm -rf "$OP_TMP"

# 91. The ops helpers never print a token: their only outputs are file paths and the one summary line.
OPS_HELPER="$(cd "$(dirname "$0")/../.." && pwd)/scripts/review-pr-ops.mjs"
if grep -q 'console.log(summaryLine(result))' "$OPS_HELPER" && ! grep -n 'console.log(.*token' "$OPS_HELPER" | grep -v summaryLine >/dev/null; then
  ok "91: review-pr-ops.mjs prints only migration paths and the summary line"
else
  fail "91: review-pr-ops.mjs may print a token"
fi

# 92. #5378: an issuer that exits 0 without a token must stop the review in the helper, with an error and
# without printing what it wrote. Both modes: empty output (the old symlink no-op) and JSON with no token.
NT_TMP="$(mktemp -d)"
mkdir -p "$NT_TMP/bin" "$NT_TMP/pkg/test/harness" "$NT_TMP/pkg/scripts"
cp "$TOKEN_HELPER" "$NT_TMP/bin/review-pr-issue-token.sh"
printf 'export {};\n' > "$NT_TMP/pkg/test/harness/loader.mjs"
printf '// exits 0 and prints nothing\n' > "$NT_TMP/bin/review-pr-ops-issuer.mjs"
printf 'console.log(JSON.stringify({ type: "issuer-token", jti: "fixture-jti-value-000000" }));\n' > "$NT_TMP/pkg/scripts/issue-issuer-token.ts"
RC1=0; RC2=0
OUT1="$(HPS_SIGNING_SECRET="$TK_SECRET" bash "$NT_TMP/bin/review-pr-issue-token.sh" "$NT_TMP/pkg" "$NT_TMP/1.json" "$NT_TMP/1.err" --instructor t --cohorts c --profiles p --max-hours 4 --days 1 --review-ops 2>&1)" || RC1=$?
OUT2="$(HPS_SIGNING_SECRET="$TK_SECRET" bash "$NT_TMP/bin/review-pr-issue-token.sh" "$NT_TMP/pkg" "$NT_TMP/2.json" "$NT_TMP/2.err" --instructor t --cohorts c --profiles p --max-hours 4 --days 1 2>&1)" || RC2=$?
if [[ $RC1 -eq 1 && $RC2 -eq 1 ]] \
   && grep -q 'wrote no token JSON' <<<"$OUT1" && grep -q 'wrote no token JSON' <<<"$OUT2" \
   && ! grep -q 'fixture-jti-value' <<<"$OUT2"; then
  ok "92: token helper fails when the issuer exits 0 without a token (empty output and tokenless JSON)"
else
  fail "92: token helper accepted an issuer run with no token (rc=$RC1/$RC2)"
fi
rm -rf "$NT_TMP"

# 93. #5394: the default review profile is a neutral execution template chosen by this checkout's selector, run
# with the PR worktree's pinned Service package; no customer-profile role is used for the default, and the
# instructor ID names no person.
if grep -q 'review_profile() { node --import "$WORKER_DIR/test/harness/loader.mjs" .* "$REPO/scripts/review-pr-profiles.mjs" "$WORKER_DIR"' "$SCRIPT" \
   && ! grep -qE 'service_profile (kids-lower|kids-cohort|kids-upper|copyclone|search-teaser|pilot-cohort)' "$SCRIPT" \
   && grep -q -- '--instructor "review-instructor-\$\$"' "$SCRIPT"; then
  ok "93: default review profile comes from the neutral-template selector; neutral instructor ID"
else
  fail "93: default review profile or instructor ID is not the neutral one"
fi

# 94. #5395: `--profile kids|adult` is a role name. Run the script's own role block with stub lookups: a role gives the
# profile and (unless --cohort is given) the cohort; any other value is left as a profile ID.
ROLE_BLOCK="$(awk '/^# --profile kids\|adult \(#5395\)/{f=1} f{print} f&&/^fi$/{exit}' "$SCRIPT")"
run_role() { bash -c 'set -Eeuo pipefail; node() { printf "kids\nadult\n"; }; review_profile() { echo "$1-$2"; }; WORKER_DIR=w; REPO=r; REVIEW_PROFILE_ARG="$1"; REVIEW_COHORT_ARG="$2"; '"$ROLE_BLOCK"'
echo "R=$REVIEW_PROFILE_ARG|$REVIEW_COHORT_ARG"' _ "$1" "$2" 2>&1 | grep '^R='; }
if [[ -n "$ROLE_BLOCK" ]] \
   && [[ "$(run_role adult '')" == "R=adult-profile|adult-cohort" ]] \
   && [[ "$(run_role kids '')" == "R=kids-profile|kids-cohort" ]] \
   && [[ "$(run_role adult c-given)" == "R=adult-profile|c-given" ]] \
   && [[ "$(run_role some-profile-id '')" == "R=some-profile-id|" ]] \
   && [[ "$(run_role adul '')" == "R=adul|" ]] \
   && [[ "$(run_role '' '')" == "R=|" ]]; then
  ok "94: --profile accepts the review role names kids and adult; other values stay profile IDs"
else
  fail "94: --profile role handling (adult='$(run_role adult '')' id='$(run_role some-profile-id '')')"
fi

# 95. #5499 — the class-opening options are checked before any network call or worktree: each needs its parent option,
# and days must be 1..90. Every case exits 1 with its own message and never reaches the port check.
run_opt() { /bin/bash "$SCRIPT" some-branch "$@" 2>&1 >/dev/null; echo "rc=$?"; }
O1="$(run_opt --student-session --instructor-can-open-classes 3)"
O2="$(run_opt --student-session --ops --instructor-can-open-classes 0)"
O3="$(run_opt --student-session --ops --instructor-can-open-classes 91)"
O4="$(run_opt --student-session --ops --seed-ended-class)"
if [[ "$O1" == *"--instructor-can-open-classes needs --ops"*"rc=1" ]] \
   && [[ "$O2" == *"days must be 1..90 (got 0)"*"rc=1" ]] \
   && [[ "$O3" == *"days must be 1..90 (got 91)"*"rc=1" ]] \
   && [[ "$O4" == *"--seed-ended-class needs --instructor-can-open-classes"*"rc=1" ]] \
   && [[ "$O1$O2$O3$O4" != *"port "* ]]; then
  ok "95: class-opening options need --ops / --instructor-can-open-classes and days 1..90, checked before the port"
else
  fail "95: class-opening option checks: [$O1] [$O2] [$O3] [$O4]"
fi

# 96. #5499 — the review instructor token, through the real token helper and the real Studio ops issuer, against a
# stand-in Service package whose issueIssuer echoes what it was asked to sign. Without the option: no can_open_classes
# claim and the one-day token. With --can-open-classes-days 3: can_open_classes true, an end date about three days
# from now that is not after the token expiry, and a three-day token. Nothing is printed either way.
CO_TMP="$(mktemp -d)"
mkdir -p "$CO_TMP/pkg/test/harness" "$CO_TMP/pkg/src/lib"
printf 'export {};\n' > "$CO_TMP/pkg/test/harness/loader.mjs"
printf "export const OPS_ALL = ['observe'];\n" > "$CO_TMP/pkg/test/harness/classroom-ops.mjs"
printf "export const OPS_CAPABILITIES = ['observe', 'distribute', 'lesson_settings'];\n" > "$CO_TMP/pkg/src/lib/classroom-ops.ts"
cat > "$CO_TMP/pkg/src/lib/tokens.ts" <<'TS'
export async function issueIssuer(params: Record<string, unknown>, hours: number, _secret: string) {
  const exp = Math.floor(Date.now() / 1000) + hours * 3600;
  return { token: Buffer.from(JSON.stringify({ ...params, exp })).toString('base64url'), jti: 'fixture-jti' };
}
TS
CO_ARGS=(--instructor t --cohorts c --profiles p --max-hours 4 --days 1 --can-start-session --max-session-hours 3 --review-ops)
CO_RC1=0; CO_RC2=0
CO_OUT1="$(HPS_SIGNING_SECRET="$TK_SECRET" bash "$TOKEN_HELPER" "$CO_TMP/pkg" "$CO_TMP/1.json" "$CO_TMP/1.err" "${CO_ARGS[@]}" 2>&1)" || CO_RC1=$?
CO_OUT2="$(HPS_SIGNING_SECRET="$TK_SECRET" bash "$TOKEN_HELPER" "$CO_TMP/pkg" "$CO_TMP/2.json" "$CO_TMP/2.err" "${CO_ARGS[@]}" --can-open-classes-days 3 2>&1)" || CO_RC2=$?
CO_CHECK="$(python3 - "$CO_TMP/1.json" "$CO_TMP/2.json" <<'COPY'
import base64, json, sys, time
def claims(path):
    tok = json.load(open(path))["token"]
    return json.loads(base64.urlsafe_b64decode(tok + "=" * (-len(tok) % 4)))
now = time.time()
a, b = claims(sys.argv[1]), claims(sys.argv[2])
errs = []
if "can_open_classes" in a or "can_open_classes_until" in a: errs.append("claim present without the option")
if not (0 < a["exp"] - now <= 86400 + 60): errs.append("default token is not one day")
if b.get("can_open_classes") is not True: errs.append("no can_open_classes with the option")
until = time.mktime(time.strptime(b.get("can_open_classes_until", "1970-01-01T00:00:00.000Z")[:19], "%Y-%m-%dT%H:%M:%S")) - time.timezone
if not (3 * 86400 - 120 < until - now <= 3 * 86400 + 60): errs.append(f"end date not about three days ahead ({until - now:.0f}s)")
if until > b["exp"]: errs.append("end date after the token expiry")
if not (3 * 86400 - 120 < b["exp"] - now <= 3 * 86400 + 60): errs.append("token does not live three days")
print("ok" if not errs else "; ".join(errs))
COPY
)"
if [[ $CO_RC1 -eq 0 && $CO_RC2 -eq 0 && -z "$CO_OUT1$CO_OUT2" && "$CO_CHECK" == "ok" ]]; then
  ok "96: token has no can_open_classes claim without the option, and the claim with an end date inside the token life with it"
else
  fail "96: class-opening claim (rc=$CO_RC1/$CO_RC2 out='$CO_OUT1$CO_OUT2' check=$CO_CHECK)"
fi
rm -rf "$CO_TMP"

# 97. #5499 — the --can-open-classes-days argument is added only inside its own `if [[ -n "$CAN_OPEN_DAYS" ]]` block.
if python3 - "$SCRIPT" <<'COPY'
import re, sys
lines = open(sys.argv[1], encoding="utf-8").read().splitlines()
hits = [i for i, l in enumerate(lines) if "--can-open-classes-days" in l and not l.strip().startswith("#")]
ok = len(hits) == 1
if ok:
    i = hits[0]
    opener = next((lines[j].strip() for j in range(i - 1, -1, -1) if re.match(r"^if\b", lines[j].strip())), "")
    ok = opener == 'if [[ -n "$CAN_OPEN_DAYS" ]]; then'
sys.exit(0 if ok else 1)
COPY
then
  ok "97: --can-open-classes-days is passed to the token helper only when the option is set"
else
  fail "97: --can-open-classes-days is passed outside its option block"
fi

# 98. #5499 — review-pr-end-class.sh touches only the local D1. Static: its one wrangler call has --local, and the
# script never names --remote or a production host outside the refusal. Then, with a stand-in npx that records its
# arguments: it refuses a review without the --seed-ended-class marker, a bad class id and a production URL without
# calling npx; with the marker it calls exactly `wrangler d1 execute hypeproof-studio --local --json --command <SQL>`,
# whose SQL sets only ends_at of that one class; it fails when no row changed.
END_HELPER="$(cd "$(dirname "$0")/../.." && pwd)/scripts/review-pr-end-class.sh"
EC_STATIC=1
[[ "$(grep -v '^[[:space:]]*#' "$END_HELPER" | grep -c 'wrangler d1 execute')" == "1" ]] || EC_STATIC=0
grep -v '^[[:space:]]*#' "$END_HELPER" | grep 'wrangler d1 execute' | grep -q -- '--local' || EC_STATIC=0
grep -q -- '--remote' "$END_HELPER" && EC_STATIC=0
[[ "$(grep -v '^[[:space:]]*#' "$END_HELPER" | grep -c 'hypeproof-ai.xyz')" == "1" ]] || EC_STATIC=0
EC_TMP="$(mktemp -d)"
mkdir -p "$EC_TMP/bin" "$EC_TMP/review/scripts" "$EC_TMP/review/pkg"
: > "$EC_TMP/review/pkg/wrangler.toml"
printf 'console.log(process.argv[1].replace(/scripts\\/service-tooling\\.mjs$/, "pkg"));\n' > "$EC_TMP/review/scripts/service-tooling.mjs"
cat > "$EC_TMP/bin/npx" <<'NPX'
#!/usr/bin/env bash
printf '%s\n' "$@" > "$EC_ARGS_OUT"
printf '%s' "$PWD" > "$EC_ARGS_OUT.cwd"
if [[ "${EC_ROWS:-1}" == "1" ]]; then echo '[{"results":[{"class_cohort":"x"}],"success":true}]'; else echo '[{"results":[],"success":true}]'; fi
NPX
chmod +x "$EC_TMP/bin/npx"
ec_run() { PATH="$EC_TMP/bin:$PATH" EC_ARGS_OUT="$EC_TMP/args" bash "$END_HELPER" "$@" >/dev/null 2>&1; echo $?; }
rm -f "$EC_TMP/args"; R_NOMARK="$(ec_run "$EC_TMP/review" class-2026-12-30-ab12)"; [[ -f "$EC_TMP/args" ]] && R_NOMARK="$R_NOMARK+npx"
: > "$EC_TMP/review/.seed-ended-class"
rm -f "$EC_TMP/args"; R_BADID="$(ec_run "$EC_TMP/review" "x'; DROP TABLE y;--")"; [[ -f "$EC_TMP/args" ]] && R_BADID="$R_BADID+npx"
rm -f "$EC_TMP/args"; R_PROD="$(HYPEPROOF_API_URL=https://api.hypeproof-ai.xyz ec_run "$EC_TMP/review" class-2026-12-30-ab12)"; [[ -f "$EC_TMP/args" ]] && R_PROD="$R_PROD+npx"
rm -f "$EC_TMP/args"; R_OK="$(ec_run "$EC_TMP/review" class-2026-12-30-ab12)"
EC_ARGV="$(head -6 "$EC_TMP/args" 2>/dev/null | tr '\n' ' ')"; EC_SQL="$(sed -n 8p "$EC_TMP/args" 2>/dev/null)"; EC_CWD="$(cat "$EC_TMP/args.cwd" 2>/dev/null)"
R_NONE="$(EC_ROWS=0 ec_run "$EC_TMP/review" class-2026-12-30-ab12)"
if [[ $EC_STATIC -eq 1 && "$R_NOMARK" == "1" && "$R_BADID" == "1" && "$R_PROD" == "1" && "$R_OK" == "0" && "$R_NONE" == "1" ]] \
   && [[ "$EC_ARGV" == "wrangler d1 execute hypeproof-studio --local --json " && "$(sed -n 7p "$EC_TMP/args")" == "--command" && "$(wc -l < "$EC_TMP/args" | tr -d ' ')" == "8" ]] \
   && [[ "$EC_CWD" == "$EC_TMP/review/pkg" ]] \
   && [[ "$EC_SQL" =~ ^UPDATE\ authoring_openings\ SET\ ends_at=[0-9]+\ WHERE\ class_cohort=\'class-2026-12-30-ab12\'\ AND\ revoked=0\ AND\ starts_at\<[0-9]+\ RETURNING\ class_cohort$ ]]; then
  ok "98: end-class runs only wrangler --local in the review's package and sets only ends_at of the named class"
else
  fail "98: end-class (static=$EC_STATIC nomark=$R_NOMARK badid=$R_BADID prod=$R_PROD ok=$R_OK none=$R_NONE argv='$EC_ARGV' cwd='$EC_CWD' sql='$EC_SQL')"
fi
rm -rf "$EC_TMP"

echo ""
echo "Results: $PASS passed, $FAIL failed, $WARN warnings"
[[ $FAIL -eq 0 ]]
