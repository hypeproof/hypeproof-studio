#!/usr/bin/env bash
# JY dev review: one command from PR number to Dev app window.
# Usage: bash scripts/review-pr.sh <PR-number-or-branch> [--provider claude|codex|service] [--vault <path>]
#                                   [--profile <id>] [--cohort <id>] [--no-app]
#                                   [--chalk-ref <branch> | --chalk-pr <N>] [--with-chalk | --no-chalk]
# Wraps studio-dev.py; never touches production values.
# --vault <path>   explicit path to the curriculum_wiki vault for Chalk knowledge import.
#                  Falls back to CHALK_VAULT_PATH env var, then auto-detects sibling repo paths.
# --profile <id>   override the default review profile (default: the Service's neutral adult website
#                  template, chosen by scripts/review-pr-profiles.mjs; no customer ID).
#                  A role name selects a neutral template instead of an ID: `adult` (the default) or
#                  `kids` (minor rules; instructor surfaces only, no learner seats; #5395).
# --cohort <id>    override the default review cohort (default: derived from --profile's file).
#                  If --profile is given without --cohort the cohort is read from that profile file.
# --no-app         stop before launching the Dev app (step 5); keep the local server running.
# --chalk-ref <b>  build the Dev app's Chalk extension from origin/<b> of the sibling hypeproof-chalk
#                  checkout (default: origin/main). Built in a temporary worktree, removed on exit.
# --chalk-pr <N>   the same, from pull request N of hypeproof-chalk.
# --no-chalk       do not install Chalk into the Dev app. --with-chalk: a missing checkout fails.
#                  Use for automated pre-flight checks (set_inputs → save_plan flow) without a GUI.
# --ops            (needs --student-session) review instructor ops surfaces: the instructor token carries
#                  classroom operations scopes, the local .dev.vars enables classroom operations and lesson
#                  bindings, and a class run with two synthetic seats is configured on the review session
#                  (#5355). Local only. The migrations newer than schema.sql are applied with or without it.
# --instructor-can-open-classes [days]
#                  (needs --ops) the instructor token also carries can_open_classes with an end date `days` from now
#                  (1..90, default 7) and lives at least that long, so the reviewer can open a class (#5499).
# --seed-ended-class
#                  (needs --instructor-can-open-classes) print the command that ends a class the reviewer opened, in
#                  the local D1 only, so the "class has ended" refusal can be seen (#5499).
set -Eeuo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
PROVIDER="service"
INPUT="${1:-}"
WRANGLER_PORT=8787
VAULT_PATH_ARG=""
KB_SQL=""
REVIEW_PROFILE_ARG=""
REVIEW_COHORT_ARG=""
NO_APP=0
AFTER_SCRIPT=""
CHALK_REF_ARG=""
CHALK_PR_ARG=""
CHALK_FLAG=""
CHALK_WT=""
DEV_APP_PID=""
STUDENT_SESSION=0
OPS=0
CAN_OPEN_DAYS=""
SEED_ENDED_CLASS=0

if [[ -z "$INPUT" ]]; then
  echo "Usage: bash scripts/review-pr.sh <PR-number-or-branch> [--provider claude|codex|service] [--vault <path>] [--profile <id>] [--cohort <id>] [--no-app] [--student-session] [--ops [--instructor-can-open-classes [days] [--seed-ended-class]]] [--chalk-ref <branch> | --chalk-pr <N>] [--with-chalk | --no-chalk]" >&2
  exit 1
fi
shift
while [[ $# -gt 0 ]]; do
  case "$1" in
    --provider) PROVIDER="$2"; shift 2 ;;
    --vault) VAULT_PATH_ARG="$2"; shift 2 ;;
    --profile) REVIEW_PROFILE_ARG="$2"; shift 2 ;;
    --cohort) REVIEW_COHORT_ARG="$2"; shift 2 ;;
    --no-app) NO_APP=1; shift ;;
    --after) AFTER_SCRIPT="$2"; shift 2 ;;
    --student-session) STUDENT_SESSION=1; shift ;;
    --ops) OPS=1; shift ;;
    --instructor-can-open-classes)
      if [[ $# -ge 2 && "$2" =~ ^[0-9]+$ ]]; then CAN_OPEN_DAYS="$2"; shift 2; else CAN_OPEN_DAYS=7; shift; fi ;;
    --seed-ended-class) SEED_ENDED_CLASS=1; shift ;;
    --chalk-ref) CHALK_REF_ARG="$2"; shift 2 ;;
    --chalk-pr)
      [[ "$2" =~ ^[0-9]+$ ]] || { echo "--chalk-pr needs a PR number: $2" >&2; exit 1; }
      CHALK_PR_ARG="$2"; shift 2 ;;
    --with-chalk) CHALK_FLAG="--with-chalk"; shift ;;
    --no-chalk) CHALK_FLAG="--no-chalk"; shift ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

if [[ "$OPS" -eq 1 ]] && [[ "$STUDENT_SESSION" -ne 1 ]]; then
  echo "ERROR: --ops needs --student-session: the class run is configured on the review session." >&2
  exit 1
fi
if [[ -n "$CAN_OPEN_DAYS" ]] && [[ "$OPS" -eq 0 ]]; then
  echo "ERROR: --instructor-can-open-classes needs --ops: it extends the --ops instructor token." >&2
  exit 1
fi
if [[ -n "$CAN_OPEN_DAYS" ]] && { [[ "$CAN_OPEN_DAYS" -lt 1 ]] || [[ "$CAN_OPEN_DAYS" -gt 90 ]]; }; then
  echo "ERROR: --instructor-can-open-classes days must be 1..90 (got $CAN_OPEN_DAYS)." >&2
  exit 1
fi
if [[ "$SEED_ENDED_CLASS" -eq 1 ]] && [[ -z "$CAN_OPEN_DAYS" ]]; then
  echo "ERROR: --seed-ended-class needs --instructor-can-open-classes: only an instructor-opened class can be ended." >&2
  exit 1
fi

# ── Pre-flight checks (before any network calls) ──────────────────────────────
if lsof -iTCP:"$WRANGLER_PORT" -sTCP:LISTEN -t >/dev/null 2>&1; then
  HOLDER="$(lsof -iTCP:$WRANGLER_PORT -sTCP:LISTEN -Fp 2>/dev/null | grep -m1 '^p' | sed 's/^p//')"
  echo "ERROR: port $WRANGLER_PORT already in use by PID $HOLDER ($(ps -p "$HOLDER" -o comm= 2>/dev/null || echo unknown))" >&2
  echo "Kill it first or close the other session." >&2
  exit 1
fi

if [[ "${HYPEPROOF_API_URL:-}" == *"hypeproof-ai.xyz"* ]] || \
   [[ "${CF_WORKERS_URL:-}" == *"hypeproof-ai.xyz"* ]]; then
  echo "ERROR: production URL detected in environment. Refusing to start." >&2
  exit 1
fi

# ── Resolve branch from PR number ─────────────────────────────────────────────
FETCH_REF=""      # what to git fetch (branch name or "main" for merged commit)
CHECKOUT_REF=""   # what to checkout (origin/<branch> or bare commit sha)
if [[ "$INPUT" =~ ^[0-9]+$ ]]; then
  PR_JSON="$(gh pr view "$INPUT" --repo hypeproof/hypeproof-studio --json state,headRefName,mergeCommit)"
  PR_STATE="$(python3 -c "import sys,json; print(json.loads(sys.stdin.read())['state'])" <<< "$PR_JSON")"
  if [[ "$PR_STATE" == "MERGED" ]]; then
    BRANCH="$(python3 -c "import sys,json; print(json.loads(sys.stdin.read())['mergeCommit']['oid'])" <<< "$PR_JSON")"
    FETCH_REF="main"
    CHECKOUT_REF="$BRANCH"
    echo "PR #$INPUT → MERGED, commit: $BRANCH"
  elif [[ "$PR_STATE" == "OPEN" ]]; then
    BRANCH="$(python3 -c "import sys,json; print(json.loads(sys.stdin.read())['headRefName'])" <<< "$PR_JSON")"
    FETCH_REF="$BRANCH"
    CHECKOUT_REF="origin/$BRANCH"
    echo "PR #$INPUT → branch: $BRANCH"
  else
    echo "ERROR: PR #$INPUT is CLOSED (unmerged). Cannot review a closed PR." >&2
    exit 1
  fi
else
  BRANCH="$INPUT"
  FETCH_REF="$BRANCH"
  CHECKOUT_REF="origin/$BRANCH"
fi

SAFE_BRANCH="${BRANCH//\//-}"
TMP_BASE="${TMPDIR:-/tmp}"; TMP_BASE="${TMP_BASE%/}"
WORKTREE_DIR="$TMP_BASE/studio-review-${SAFE_BRANCH}"

# Persist stdout+stderr to a log file outside the worktree (survives cleanup).
# Token values are never echoed to stdout — only "Token issued." / clipboard path.
LOG_FILE="${TMP_BASE}/review-pr-${SAFE_BRANCH}-$(date +%Y%m%d-%H%M%S).log"
echo "Log: $LOG_FILE"
exec > >(tee -a "$LOG_FILE") 2>&1

# macOS BSD date does not support %N; use python3 for millisecond timestamps.
ms() { python3 -c 'import time;print(int(time.time()*1000))'; }

# shellcheck source=review-pr-state-cleanup.sh
source "$REPO/scripts/review-pr-state-cleanup.sh"
source "$REPO/scripts/owned-service.sh"
# shellcheck source=review-pr-dev-failure.sh
source "$REPO/scripts/review-pr-dev-failure.sh"
_CLEANUP_DONE=0
cleanup() {
  [[ $_CLEANUP_DONE -eq 1 ]] && return; _CLEANUP_DONE=1
  echo ""
  echo "=== Cleanup ==="
  # Studio dev creates the state folder after step 1.5; resolve it now so the wait and removal see it.
  refresh_state_dir_real
  service_stop
  # Close Dev app: ask the copy in this review's state folder to quit, then wait up to 15 s.
  # The launcher PID (start_new_session=True) may already be gone; rely on the copy's path.
  if [[ -n "${STATE_HASH:-}" ]]; then
    if [[ -n "$STATE_DIR_REAL" ]]; then
      echo "Requesting quit: $STATE_DIR_REAL/HypeProof Studio Dev.app"
      request_dev_app_quit "$STATE_DIR_REAL/HypeProof Studio Dev.app"
    fi
    # Also send SIGTERM to the launcher PID as a secondary signal (harmless if gone).
    [[ -n "${DEV_APP_PID:-}" ]] && kill "${DEV_APP_PID}" 2>/dev/null || true
    _QUIT_WAITED=0
    while [[ $_QUIT_WAITED -lt 15 ]]; do
      sleep 1
      _QUIT_WAITED=$(( _QUIT_WAITED + 1 ))
      # App is gone when no process of this state folder remains.
      if [[ -z "$(dev_app_pids "$STATE_DIR_REAL")" ]]; then
        break
      fi
    done
    if [[ -n "$(dev_app_pids "$STATE_DIR_REAL")" ]]; then
      echo "WARNING: Dev app did not exit after 15 s. Remaining PIDs:"
      dev_app_pids "$STATE_DIR_REAL" || true
    fi
  elif [[ -n "${DEV_APP_PID:-}" ]] && kill -0 "$DEV_APP_PID" 2>/dev/null; then
    echo "Closing Dev app (PID $DEV_APP_PID, no STATE_HASH)..."
    kill "$DEV_APP_PID" 2>/dev/null || true
  fi
  remove_review_state
  [[ -n "${KB_SQL:-}" ]] && rm -f "$KB_SQL" 2>/dev/null || true
  [[ -n "${HPS_DEV_ISSUER_TOKEN_FILE:-}" ]] && rm -f "$HPS_DEV_ISSUER_TOKEN_FILE" 2>/dev/null || true
  [[ -n "${TOKEN_JSON_TMP:-}" ]] && rm -f "$TOKEN_JSON_TMP" 2>/dev/null || true
  [[ -n "${TOKEN_ERR_TMP:-}" ]] && rm -f "$TOKEN_ERR_TMP" 2>/dev/null || true
  # Student token file (--student-session): cleanup target, never survives the session.
  rm -f "${WORKTREE_DIR}/student-token.txt" 2>/dev/null || true
  if [[ -n "${CHALK_WT:-}" && -d "$CHALK_WT" ]]; then
    echo "Removing Chalk worktree $CHALK_WT..."
    git -C "${CHALK_SRC:-$REPO}" worktree remove "$CHALK_WT" --force 2>/dev/null || true
  fi
  if [[ -d "$WORKTREE_DIR" ]]; then
    echo "Removing worktree $WORKTREE_DIR..."
    git -C "$REPO" worktree remove "$WORKTREE_DIR" --force 2>/dev/null || true
  fi
  echo "Done."
}
trap cleanup EXIT INT TERM
trap 'echo "FAILED at line $LINENO: $BASH_COMMAND" >&2' ERR

# ── Step 1: worktree ──────────────────────────────────────────────────────────
echo ""
echo "=== [1/6] Worktree ==="
if [[ -d "$WORKTREE_DIR" ]]; then
  echo "Reusing existing worktree at $WORKTREE_DIR"
  git -C "$REPO" fetch origin "$FETCH_REF" --quiet
  git -C "$WORKTREE_DIR" checkout --detach "$CHECKOUT_REF" 2>&1
  echo "Updated to: $(git -C "$WORKTREE_DIR" rev-parse HEAD)"
else
  T1=$(ms)
  git -C "$REPO" fetch origin "$FETCH_REF" --quiet
  git -C "$REPO" worktree add "$WORKTREE_DIR" "$CHECKOUT_REF" 2>&1
  T1_END=$(ms)
  echo "Worktree ready in $(( T1_END - T1 ))ms"
  echo "Building: $(git -C "$WORKTREE_DIR" rev-parse HEAD)"
fi

# ── Step 1.5: clear previous state ───────────────────────────────────────────
# Wipes workspaceStorage (editor tabs/layout + all workspaceState JSON including
# hypeproofChat.history/draft — instructor and student) and previous chalk/review-*
# work folders. globalStorage (secrets, coach state) is never touched.
#
# Root cause (ac7a7745 investigation):
#   workspaceState is serialised into a single JSON value under
#   key='hypeproof.hypeproof-chat' inside state.vscdb — the previous
#   DELETE WHERE key LIKE 'hypeproofChat.history%' never matched it (0 rows).
#   Wiping the whole workspaceStorage directory is the reliable fix.
#
# chalk/review-* are per-review work folders created by the coach tool
# resolveCoachCwd() (chalk-courses.ts) inside the Dev workspace folder:
#   studio-dev.py:53 (STATE_DIR = base_dir / hash) and
#   studio-dev.py:210–213 (workspace = STATE_DIR / 'workspace').
# They contain only generated review outputs — safe to delete.
#
# State path mirrors studio-dev.py:53+210 (resolve().parents[1] + sha256[:12]).
echo ""
echo "=== [1.5/6] Clear previous state ==="
STATE_HASH="$(python3 - "$WORKTREE_DIR/scripts/studio-dev.py" <<'PY'
import sys, hashlib, pathlib
repo = pathlib.Path(sys.argv[1]).resolve().parents[1]
print(hashlib.sha256(str(repo).encode()).hexdigest()[:12])
PY
)"
STATE_DIR="$HOME/Library/Application Support/HypeProof Studio Development/$STATE_HASH"
# Empty here when the folder does not exist yet; cleanup resolves it again (refresh_state_dir_real).
STATE_DIR_REAL="$(realpath "$STATE_DIR" 2>/dev/null || true)"

WS_DELETED=0
REVIEW_DELETED=0
BINDINGS_DELETED=0

# Safety: only operate inside the Dev state folder.
# Use STATE_DIR_REAL for both the guard and all derived paths so a symlink in
# the middle cannot redirect deletions outside the checked boundary.
if [[ -n "$STATE_DIR_REAL" ]] && echo "$STATE_DIR_REAL" | grep -q "HypeProof Studio Development/"; then

  # 1. Wipe workspaceStorage (editor tabs + all workspaceState JSON blobs).
  #    Does NOT touch globalStorage (secrets, issuer token, coach state).
  WS_DIR="$STATE_DIR_REAL/user-data/User/workspaceStorage"
  if [[ -d "$WS_DIR" ]]; then
    while IFS= read -r -d '' sub; do
      rm -rf "$sub"
      WS_DELETED=$(( WS_DELETED + 1 ))
    done < <(find "$WS_DIR" -mindepth 1 -maxdepth 1 -type d -print0 2>/dev/null)
  fi

  # 2. Remove chalk/review-* work folders (live inside Dev workspace, not user home).
  #    studio-dev.py:210 sets workspace = STATE_DIR / 'workspace'; chalk sub-folder
  #    is created by resolveCoachCwd() (chalk-courses.ts).
  CHALK_DIR="$STATE_DIR_REAL/workspace/chalk"
  if [[ -d "$CHALK_DIR" ]]; then
    while IFS= read -r -d '' rf; do
      rm -rf "$rf"
      REVIEW_DELETED=$(( REVIEW_DELETED + 1 ))
    done < <(find "$CHALK_DIR" -mindepth 1 -maxdepth 1 -type d -name "review-*" -print0 2>/dev/null)
  fi

  # 3. Remove activity-binding files (folder links from previous sessions).
  BINDINGS_DIR="$STATE_DIR_REAL/user-data/User/globalStorage/hypeproof.hypeproof-chat/activity-bindings"
  if [[ -d "$BINDINGS_DIR" ]]; then
    while IFS= read -r -d '' f; do
      rm -f "$f"
      BINDINGS_DELETED=$(( BINDINGS_DELETED + 1 ))
    done < <(find "$BINDINGS_DIR" -maxdepth 1 -type f -print0 2>/dev/null)
  fi
fi

echo "workspaceStorage 폴더 비움: ${WS_DELETED}개"
echo "chalk/review-* 폴더 비움: ${REVIEW_DELETED}개"
[[ $BINDINGS_DELETED -gt 0 ]] && echo "이전 검수 폴더 연결 ${BINDINGS_DELETED}건 비움" || echo "지울 폴더 연결 없음"

# ── Step 2: extension deps ────────────────────────────────────────────────────
echo ""
echo "=== [2/6] npm ci ==="
T2=$(ms)
node "$WORKTREE_DIR/scripts/bootstrap-service-packages.mjs"
(cd "$WORKTREE_DIR/extensions/hypeproof-chat" && npm ci --prefer-offline --silent 2>&1)
(cd "$WORKTREE_DIR/extensions/hypeproof-chat/webview-ui" && npm ci --prefer-offline --silent 2>&1)
T2_END=$(ms)
echo "npm ci done in $(( T2_END - T2 ))ms"

# ── Step 3: local server ──────────────────────────────────────────────────────
echo ""
echo "=== [3/6] Local server (port $WRANGLER_PORT) ==="

# .dev.vars: always generate a fresh local-only signing secret
(cd "$WORKTREE_DIR" && npm ci --prefer-offline --silent)
WORKER_DIR="$(node "$WORKTREE_DIR/scripts/service-tooling.mjs")"
if [[ -z "$WORKER_DIR" || ! -d "$WORKER_DIR" ]]; then
  echo "ERROR: service-tooling.mjs returned no Service package directory (got '$WORKER_DIR'). Check that @hypeproof/service-testkit is installed." >&2
  exit 1
fi
DEV_VARS="$WORKER_DIR/.dev.vars"

# Generate a random 20-char hex secret (never production value).
# openssl rand has no pipe: avoids SIGPIPE from tr|head under set -o pipefail.
LOCAL_SECRET="dev-local-$(openssl rand -hex 10)"

cat > "$DEV_VARS" << EOF
HPS_SIGNING_SECRET="$LOCAL_SECRET"
ENVIRONMENT="dev"
LLM_PROVIDER="anthropic"
EOF
echo "Created $DEV_VARS with local random signing secret."
if [[ "$OPS" -eq 1 ]]; then
  echo 'HPS_CLASSROOM_OPS="enabled"' >> "$DEV_VARS"
  # Lesson settings are refused (503 lesson_bindings_not_enforced) unless the Service enforces bindings (#5380).
  echo 'HPS_LESSON_BINDINGS="enforce"' >> "$DEV_VARS"
  echo "--ops: classroom operations and lesson bindings enabled in the local .dev.vars."
fi

# Worker deps


# Init D1 (idempotent: schema uses CREATE TABLE IF NOT EXISTS)
echo "Initialising local D1..."
(cd "$WORKER_DIR" && npx wrangler d1 execute hypeproof-studio --local --file schema.sql 2>&1 | grep -v "^$\|Reading\|Executing" || true)
# schema.sql is not the whole schema: it stops before the migrations that the testkit lists in
# CLASSROOM_MIGRATIONS_AFTER_SCHEMA (test/harness/classroom-ops.mjs). The Service applies that list after schema.sql
# on every test database, with or without classroom operations, so apply it here too, with or without --ops.
# The list is read from the pinned testkit, never written here. Without it a plain --student-session review
# fails the rehearsal turn (chalk_turns has no tools_offered_json column, migration 0113; #5497).
# The local D1 keeps a record of the ones applied here, and only unrecorded ones are applied, so a re-run on the
# same D1 succeeds even for a migration that cannot be applied twice (ALTER TABLE ... ADD COLUMN; #5402).
_MIG_NODE=(node --import "$WORKER_DIR/test/harness/loader.mjs" --experimental-strip-types --no-warnings "$REPO/scripts/review-pr-ops.mjs")
_mig_d1() { (cd "$WORKER_DIR" && npx wrangler d1 execute hypeproof-studio --local "$@"); }
if ! _mig_d1 --command "$("${_MIG_NODE[@]}" ledger-sql create)" >/dev/null 2>&1; then
  echo "ERROR: migrations: could not create the migration record in the local D1" >&2
  exit 1
fi
_MIG_APPLIED_JSON="$(mktemp "$WORKTREE_DIR/.mig-record-XXXXXX")"
if ! _mig_d1 --json --command "$("${_MIG_NODE[@]}" ledger-sql select)" >"$_MIG_APPLIED_JSON" 2>/dev/null; then
  echo "ERROR: migrations: could not read the migration record from the local D1" >&2
  exit 1
fi
PENDING_MIGRATIONS="$("${_MIG_NODE[@]}" pending "$WORKER_DIR" "$_MIG_APPLIED_JSON")"
rm -f "$_MIG_APPLIED_JSON"
[[ -n "$PENDING_MIGRATIONS" ]] || echo "migrations: already applied to this local D1"
while IFS= read -r _MIGRATION; do
  [[ -n "$_MIGRATION" ]] || continue
  _NAME="$(basename "$_MIGRATION" .sql)"
  if ! _mig_d1 --file "$_MIGRATION" >/dev/null 2>&1; then
    echo "ERROR: migrations: classroom migration failed: ${_NAME}.sql (not recorded)" >&2
    exit 1
  fi
  if ! _mig_d1 --command "$("${_MIG_NODE[@]}" ledger-sql record "$_NAME")" >/dev/null 2>&1; then
    echo "ERROR: migrations: classroom migration ${_NAME}.sql applied but could not be recorded" >&2
    exit 1
  fi
  echo "migrations: applied ${_NAME}.sql"
done <<< "$PENDING_MIGRATIONS"

# ── Step 3.5: Chalk knowledge import ─────────────────────────────────────────
IMPORT_SCRIPT="$WORKTREE_DIR/scripts/chalk-knowledge-import/index.ts"
if [[ -f "$IMPORT_SCRIPT" ]]; then
  echo ""
  echo "=== [3.5] Chalk knowledge import ==="

  # Resolve vault path: arg > env > auto-detect
  VAULT=""
  if [[ -n "$VAULT_PATH_ARG" ]]; then
    VAULT="$VAULT_PATH_ARG"
  elif [[ -n "${CHALK_VAULT_PATH:-}" ]]; then
    VAULT="$CHALK_VAULT_PATH"
  else
    # Auto-detect: sibling repo candidates
    REPO_PARENT="$(dirname "$REPO")"
    for candidate in \
      "$REPO_PARENT/hypeproof_kids_edu/kids_edu_vault/curriculum_wiki" \
      "$HOME/Git/hypeproof_kids_edu/kids_edu_vault/curriculum_wiki" \
      "$HOME/Git/HypeProof/hypeproof_kids_edu/kids_edu_vault/curriculum_wiki"; do
      if [[ -f "$candidate/rules/curriculum-schema.md" ]]; then
        VAULT="$candidate"
        break
      fi
    done
  fi

  if [[ -z "$VAULT" ]] || [[ ! -f "$VAULT/rules/curriculum-schema.md" ]]; then
    echo "WARNING: 볼트를 찾지 못했습니다 — 모형 추천·brief 는 409로 응답합니다." >&2
    echo "  (--vault <path> 또는 CHALK_VAULT_PATH 로 경로를 지정하세요)" >&2
  else
    KB_SQL="$(mktemp /tmp/chalk-kb-XXXXXX.sql)"
    echo "볼트: $VAULT"
    if node --import "$WORKER_DIR/test/harness/loader.mjs" --experimental-strip-types "$IMPORT_SCRIPT" \
        --vault-path "$VAULT" \
        --version 1 \
        --note "review-pr auto-import" \
        --created-by "review-pr.sh" \
        --out "$KB_SQL" 2>&1; then
      # Extract vault commit and doc count from the SQL comment header
      VAULT_COMMIT="$(grep -m1 'source_commit:' "$KB_SQL" | sed 's/.*source_commit: *//' | tr -d ' ')"
      DOC_COUNT="$(grep -m1 'doc_count:' "$KB_SQL" | sed 's/.*doc_count: *//' | tr -d ' ')"
      echo "적재 중... (commit: ${VAULT_COMMIT:-unknown}, docs: ${DOC_COUNT:-?})"
      LOAD_RC=0
      LOAD_OUT="$(cd "$WORKER_DIR" && npx wrangler d1 execute hypeproof-studio --local --file "$KB_SQL" 2>&1)" || LOAD_RC=$?
      echo "$LOAD_OUT" | grep -v "^$\|Reading\|Executing" || true
      if [[ $LOAD_RC -ne 0 ]]; then
        echo "WARNING: D1 적재 실패 (wrangler exit $LOAD_RC). 모형 추천·brief는 409로 응답합니다." >&2
      else
        COUNT_RC=0
        COUNT_OUT="$(cd "$WORKER_DIR" && npx wrangler d1 execute hypeproof-studio --local \
          --command "SELECT COUNT(*) FROM chalk_knowledge_docs WHERE version=1" \
          --json 2>/dev/null)" || COUNT_RC=$?
        if [[ $COUNT_RC -ne 0 ]]; then
          LOADED_COUNT="?"
        else
          LOADED_COUNT="$(python3 -c "
import sys, json
try:
    rows = json.loads(sys.stdin.read())
    print(rows[0]['results'][0].get('COUNT(*)', '?'))
except Exception:
    print('?')
" <<< "$COUNT_OUT")"
        fi
        if [[ -n "${DOC_COUNT:-}" ]] && [[ "${LOADED_COUNT:-?}" == "$DOC_COUNT" ]]; then
          echo "지식 적재 완료 — vault commit: ${VAULT_COMMIT:-unknown}, docs: ${DOC_COUNT}"
        else
          echo "WARNING: 적재된 문서 수 불일치 — 기대 ${DOC_COUNT:-?}, 실제 ${LOADED_COUNT:-?}. 추천·brief가 409일 수 있습니다." >&2
        fi
      fi
      rm -f "$KB_SQL"; KB_SQL=""
    else
      echo "WARNING: 지식 가져오기 실패 (어휘 검사 오류 가능). 계속 진행합니다." >&2
      rm -f "$KB_SQL"; KB_SQL=""
    fi
  fi
fi

T3=$(ms)
service_start "$REPO" "$WORKER_DIR" "$WRANGLER_PORT" temporary
service_ready "$WRANGLER_PORT" 30 /healthz /
T3_END=$(ms)
echo "Server ready in $(( T3_END - T3 ))ms"

# ── Step 4: instructor token ──────────────────────────────────────────────────
echo ""
echo "=== [4/6] Instructor token ==="

# Default review profile and cohort. Override with --profile / --cohort.
# Reading all *.ts files with grep -m1 emits one line per file; instead we
# read only the specific profile file so the value is always exactly one line.
# The default is a neutral execution template, not a customer profile: the cohort and profile appear on screen
# and in every capture (#5394). The selector comes from this checkout ($REPO), like the other review helpers.
review_profile() { node --import "$WORKER_DIR/test/harness/loader.mjs" --experimental-strip-types --no-warnings "$REPO/scripts/review-pr-profiles.mjs" "$WORKER_DIR" "$1" "$2"; }
# Default role `adult` (testkit 0.1.17): a children's template no longer seats a learner in its own cohort, so the
# kids role cannot run the student side of a review; it stays available as `--profile kids`.
DEFAULT_PROFILE="$(review_profile adult profile)"
DEFAULT_COHORT="$(review_profile adult cohort)"
# --profile kids|adult (#5395): a review role name instead of a profile ID. The role gives the profile and, unless
# --cohort is given, its cohort; both are neutral execution templates.
REVIEW_ROLE_NAMES="$(node --import "$WORKER_DIR/test/harness/loader.mjs" --experimental-strip-types --no-warnings "$REPO/scripts/review-pr-profiles.mjs" "$WORKER_DIR" roles)"
if [[ -n "$REVIEW_PROFILE_ARG" ]] && grep -qxF -- "$REVIEW_PROFILE_ARG" <<<"$REVIEW_ROLE_NAMES"; then
  REVIEW_ROLE="$REVIEW_PROFILE_ARG"
  REVIEW_PROFILE_ARG="$(review_profile "$REVIEW_ROLE" profile)"
  [[ -n "$REVIEW_COHORT_ARG" ]] || REVIEW_COHORT_ARG="$(review_profile "$REVIEW_ROLE" cohort)"
  echo "Review role: $REVIEW_ROLE"
fi

if [[ -n "$REVIEW_PROFILE_ARG" ]]; then
  PROFILE_ID="$REVIEW_PROFILE_ARG"
  # Resolve cohort: explicit arg wins; otherwise find the profile file and read it.
  if [[ -n "$REVIEW_COHORT_ARG" ]]; then
    COHORT_ID="$REVIEW_COHORT_ARG"
  else
    # Search for a profile file whose id: line matches the given profile.
    PROFILE_FILE="$(grep -rl "id: ['\"]${REVIEW_PROFILE_ARG}['\"]" "$WORKER_DIR/src/profiles/" 2>/dev/null | head -1)"
    if [[ -z "$PROFILE_FILE" ]]; then
      echo "ERROR: profile '${REVIEW_PROFILE_ARG}' not found in worker/src/profiles/*.ts" >&2
      exit 1
    fi
    COHORT_ID="$(grep -m1 "cohort_id:" "$PROFILE_FILE" | sed "s/.*cohort_id: ['\"]//;s/['\"].*//" | tr -d ' ')"
  fi
elif [[ -n "$REVIEW_COHORT_ARG" ]]; then
  PROFILE_ID="$DEFAULT_PROFILE"
  COHORT_ID="$REVIEW_COHORT_ARG"
else
  PROFILE_ID="$DEFAULT_PROFILE"
  COHORT_ID="$DEFAULT_COHORT"
fi

# Validate exactly one line each (guards against accidental multiline values).
PROFILE_LINE_COUNT="$(echo "$PROFILE_ID" | wc -l | tr -d ' ')"
COHORT_LINE_COUNT="$(echo "$COHORT_ID" | wc -l | tr -d ' ')"
if [[ "$PROFILE_LINE_COUNT" -ne 1 || -z "$PROFILE_ID" ]]; then
  echo "ERROR: PROFILE_ID is not exactly one non-empty line (got ${PROFILE_LINE_COUNT} lines): $(echo "$PROFILE_ID" | head -3)" >&2
  exit 1
fi
if [[ "$COHORT_LINE_COUNT" -ne 1 || -z "$COHORT_ID" ]]; then
  echo "ERROR: COHORT_ID is not exactly one non-empty line (got ${COHORT_LINE_COUNT} lines): $(echo "$COHORT_ID" | head -3)" >&2
  exit 1
fi
echo "Profile: $PROFILE_ID  Cohort: $COHORT_ID"

_ISSUE_ARGS=()
if [[ "${STUDENT_SESSION:-0}" -eq 1 ]]; then
  _ISSUE_ARGS+=(--can-start-session --max-session-hours 3)
fi
if [[ "$OPS" -eq 1 ]]; then
  _ISSUE_ARGS+=(--review-ops)
fi
if [[ -n "$CAN_OPEN_DAYS" ]]; then
  # Read only by the Studio ops issuer (--review-ops above); the checks before step 1 make sure --ops is set.
  _ISSUE_ARGS+=(--can-open-classes-days "$CAN_OPEN_DAYS")
fi
TOKEN_JSON_TMP="$(umask 077; mktemp "$WORKTREE_DIR/.issuer-token-XXXXXX")"
TOKEN_ERR_TMP="$(umask 077; mktemp "$WORKTREE_DIR/.issuer-token-err-XXXXXX")"
# The helper comes from this checkout ($REPO), not the PR worktree: older PR branches lack it.
if ! HPS_SIGNING_SECRET="$LOCAL_SECRET" bash "$REPO/scripts/review-pr-issue-token.sh" \
  "$WORKER_DIR" "$TOKEN_JSON_TMP" "$TOKEN_ERR_TMP" \
  --instructor "review-instructor-$$" \
  --cohorts "$COHORT_ID" \
  --profiles "$PROFILE_ID" \
  --max-hours 4 --days 1 \
  ${_ISSUE_ARGS[@]+"${_ISSUE_ARGS[@]}"}; then
  exit 1
fi
TOKEN_JSON="$(cat "$TOKEN_JSON_TMP")"
rm -f "$TOKEN_JSON_TMP" "$TOKEN_ERR_TMP"

TOKEN="$(echo "$TOKEN_JSON" | python3 -c "import sys,re; m=re.search(r'\"token\":\s*\"([^\"]+)\"', sys.stdin.read()); print(m.group(1) if m else '')" 2>/dev/null)"
if [[ -z "$TOKEN" ]]; then
  echo "WARNING: Token extraction failed. Redacted output:" >&2
  echo "$TOKEN_JSON" | sed -E 's/("token":[[:space:]]*")[^"]+/\1***/' >&2
else
  echo "Token issued."
  if [[ -n "$CAN_OPEN_DAYS" ]]; then
    # Only the end date is read back; the token value is never printed.
    _CAN_OPEN_UNTIL="$(echo "$TOKEN_JSON" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d.get("can_open_classes_until","") if d.get("can_open_classes") is True else "")' 2>/dev/null || true)"
    if [[ -z "$_CAN_OPEN_UNTIL" ]]; then
      echo "ERROR: --instructor-can-open-classes: the instructor token has no class-opening permission." >&2
      exit 1
    fi
    echo "Instructor may open classes until ${_CAN_OPEN_UNTIL} (${CAN_OPEN_DAYS} days)."
  fi
  # Write token to file for HPS_DEV_ISSUER_TOKEN_FILE auto-seed in Dev app.
  # Cleanup trap removes the file. Never print the token value in logs.
  ISSUER_TOKEN_FILE="$WORKTREE_DIR/issuer-token.txt"
  (umask 077; printf '%s' "$TOKEN" > "$ISSUER_TOKEN_FILE")
  export HPS_DEV_ISSUER_TOKEN_FILE="$ISSUER_TOKEN_FILE"
  echo "Instructor token written to worktree (auto-injected into Dev app)."
fi

# ── Step 4.5: authoring draft ─────────────────────────────────────────────────
# Creates a minimal authoring draft so chalk_set_inputs (which requires an existing draft)
# does not return 404 during review. Writes only to 127.0.0.1 (local D1).
echo ""
echo "=== [4.5/6] Authoring draft ==="
DRAFT_COURSE="review-$(python3 -c 'import time; print(int(time.time()))')"
DRAFT_REQUEST_ID="$(openssl rand -hex 16)"
DRAFT_BODY_FILE="$(mktemp "$WORKTREE_DIR/.draft-body-XXXXXX.json")"
chmod 600 "$DRAFT_BODY_FILE"
DRAFT_CONTENT='{"schema":"hps-session-design/1","title":"review draft","audience":"","duration_minutes":60,"objective":"","prerequisites":"","starter":"","steps":[]}'
printf '{"expected_revision":0,"request_id":"%s","profile_id":"%s","content":%s}' \
  "$DRAFT_REQUEST_ID" "$PROFILE_ID" "$DRAFT_CONTENT" > "$DRAFT_BODY_FILE"
DRAFT_RESP_FILE="$(mktemp "$WORKTREE_DIR/.draft-resp-XXXXXX.json")"
DRAFT_HTTP_STATUS=""
DRAFT_HTTP_STATUS="$(printf 'Authorization: Bearer %s\n' "$TOKEN" | \
  curl -s -X PUT -H @- -H 'Content-Type: application/json' \
  --data-binary @"$DRAFT_BODY_FILE" \
  -w "%{http_code}" -o "$DRAFT_RESP_FILE" \
  "http://127.0.0.1:${WRANGLER_PORT}/admin/cohorts/${COHORT_ID}/authoring/${DRAFT_COURSE}" \
  2>&1)" || true
rm -f "$DRAFT_BODY_FILE"
if ! [[ "$DRAFT_HTTP_STATUS" =~ ^2 ]]; then
  echo "ERROR: authoring draft PUT failed (HTTP ${DRAFT_HTTP_STATUS})" >&2
  echo "  cohort=${COHORT_ID}  course=${DRAFT_COURSE}" >&2
  echo "  response body: $(cat "$DRAFT_RESP_FILE" 2>/dev/null | head -5)" >&2
  rm -f "$DRAFT_RESP_FILE"
  exit 1
fi
rm -f "$DRAFT_RESP_FILE"
echo "Draft created: cohort=${COHORT_ID} course=${DRAFT_COURSE}"

# ── Step 4.6: class run for ops surfaces (--ops only) ─────────────────────────
# Opens the review session here instead of after the Dev app launch, because the run is configured on it.
if [[ "$OPS" -eq 1 ]]; then
  echo ""
  echo "=== [4.6/6] Class run (--ops) ==="
  if [[ -z "${ISSUER_TOKEN_FILE:-}" ]]; then
    echo "ERROR: --ops: no instructor token file; the class run cannot be configured." >&2
    exit 1
  fi
  node --import "$WORKER_DIR/test/harness/loader.mjs" --experimental-strip-types --no-warnings \
    "$REPO/scripts/review-pr-ops.mjs" setup "$WORKER_DIR" "http://127.0.0.1:${WRANGLER_PORT}" \
    "$ISSUER_TOKEN_FILE" "$COHORT_ID" "$PROFILE_ID" "${WORKTREE_DIR}/student-token.txt"
  if [[ -s "${WORKTREE_DIR}/student-token.txt" ]]; then
    echo "[+] Student token written to ${WORKTREE_DIR}/student-token.txt"
  fi
fi

if [[ "$SEED_ENDED_CLASS" -eq 1 ]]; then
  # The marker lets scripts/review-pr-end-class.sh touch this review's local D1 and no other (#5499).
  : > "$WORKTREE_DIR/.seed-ended-class"
  echo ""
  echo "Seed (--seed-ended-class): open a class in the Dev app, then end it in the local D1 with:"
  echo "  bash \"$REPO/scripts/review-pr-end-class.sh\" \"$WORKTREE_DIR\" <class-id>"
fi

# ── Step 5: Dev app (skipped when --no-app) ───────────────────────────────────
if [[ "$NO_APP" -eq 1 ]]; then
  echo ""
  echo "=== [5/6] Dev app — skipped (--no-app) ==="
  echo "Local server running at http://127.0.0.1:${WRANGLER_PORT}"
  echo "Draft: cohort=${COHORT_ID} course=${DRAFT_COURSE}"
  if [[ -n "${AFTER_SCRIPT:-}" ]]; then
    echo "Running --after script: ${AFTER_SCRIPT}"
    # Export context for the after-script. Token value is not exported; only the file path.
    export REVIEW_SERVER_URL="http://127.0.0.1:${WRANGLER_PORT}"
    export REVIEW_COHORT="${COHORT_ID}"
    export REVIEW_COURSE="${DRAFT_COURSE}"
    export REVIEW_ISSUER_TOKEN_FILE="${ISSUER_TOKEN_FILE:-}"
    bash "${AFTER_SCRIPT}"
    echo "=== [6/6] After-script done. Cleaning up. ==="
  else
    echo "=== [6/6] Ready (--no-app, no --after). Press Ctrl+C to stop server and clean up. ==="
    # Keep server alive in foreground; cleanup trap fires on INT/TERM/EXIT.
    wait "$SERVER_PID" 2>/dev/null || true
  fi
else
  echo ""
  echo "=== [5/6] Dev app ==="

  # Chalk for the Dev app: a temporary worktree of the sibling hypeproof-chalk
  # checkout, packed with npm run vsix. The user's Chalk working tree and node_modules
  # stay untouched; only the remote-tracking ref is fetched.
  CHALK_SIBLING="$(dirname "$(git -C "$REPO" rev-parse --path-format=absolute --git-common-dir)")/../hypeproof-chalk"
  CHALK_SRC=""
  if [[ "$CHALK_FLAG" != "--no-chalk" ]]; then
    CHALK_SRC="$(cd "${HPS_CHALK_CHECKOUT:-$CHALK_SIBLING}" 2>/dev/null && pwd -P || true)"
    if [[ -n "$CHALK_SRC" ]] && ! git -C "$CHALK_SRC" remote get-url origin 2>/dev/null | grep -Eq '[:/]hypeproof/hypeproof-chalk(\.git)?/?$'; then
      CHALK_SRC=""
    fi
    if [[ -z "$CHALK_SRC" && ( -n "$CHALK_REF_ARG" || -n "$CHALK_PR_ARG" ) ]]; then
      echo "ERROR: --chalk-ref and --chalk-pr need a hypeproof-chalk checkout beside this repo or HPS_CHALK_CHECKOUT." >&2
      exit 1
    fi
  fi
  if [[ -n "$CHALK_SRC" ]]; then
    if [[ -n "$CHALK_PR_ARG" ]]; then CHALK_SPEC="pull/$CHALK_PR_ARG/head"; else CHALK_SPEC="${CHALK_REF_ARG:-main}"; fi
    git -C "$CHALK_SRC" fetch origin "$CHALK_SPEC" --quiet
    CHALK_SHA="$(git -C "$CHALK_SRC" rev-parse FETCH_HEAD)"
    CHALK_WT="$TMP_BASE/chalk-review-${SAFE_BRANCH}"
    if [[ -d "$CHALK_WT" ]]; then
      git -C "$CHALK_WT" checkout --detach "$CHALK_SHA" 2>&1
    else
      git -C "$CHALK_SRC" worktree add --detach "$CHALK_WT" "$CHALK_SHA" 2>&1
    fi
    (cd "$CHALK_WT" && npm ci --prefer-offline --silent 2>&1)
    export HPS_CHALK_CHECKOUT="$CHALK_WT"
    echo "Chalk: $CHALK_SPEC at $CHALK_SHA (worktree $CHALK_WT)"
  elif [[ "$CHALK_FLAG" == "--no-chalk" ]]; then
    echo "Chalk: off (--no-chalk)"
  elif [[ "$CHALK_FLAG" == "--with-chalk" ]]; then
    echo "ERROR: Chalk checkout not found; --with-chalk makes the Dev build fail."
  else
    echo "NOTE: Chalk checkout not found; Dev app runs without the Chalk extension."
  fi

  # Note: instructor (issuer) token is seeded only via HPS_DEV_ISSUER_TOKEN_FILE above.
  # Never write it to local-participant-token.txt (TOKEN_KEY student slot).

  # #3569 keeps the Dev app's secrets in memory. HPS_REVIEW_PERSIST_SECRETS=1 keeps them on disk instead.
  # The Dev copy reads the release app's "HypeProof Studio Safe Storage" key (same app name), so it adds no item.
  # Only the value 1 changes anything; every other value keeps the flag.
  if [[ "${HPS_REVIEW_PERSIST_SECRETS:-}" == "1" ]]; then
    SECRET_FLAGS=()
    echo "NOTE: HPS_REVIEW_PERSIST_SECRETS=1 keeps the Dev app secrets on disk. macOS may ask for the login keychain password; a person types it, never the agent. Allow once; do not delete the HypeProof Studio Safe Storage item."
  else
    SECRET_FLAGS=(--inmemory-secrets)
  fi

  T5=$(ms)
  DEV_APP_RC=0
  DEV_APP_RAW="$(python3 "$WORKTREE_DIR/scripts/studio-dev.py" run \
    --provider "$PROVIDER" \
    --service local \
    ${SECRET_FLAGS[@]+"${SECRET_FLAGS[@]}"} \
    --no-workspace-trust \
    ${CHALK_FLAG:+$CHALK_FLAG} \
    ${HPS_REVIEW_CDP_PORT:+--cdp-port "$HPS_REVIEW_CDP_PORT"} 2>&1)" || DEV_APP_RC=$?
  if [[ "$DEV_APP_RC" -ne 0 ]]; then
    print_dev_app_failure "$DEV_APP_RC" "$DEV_APP_RAW" "$LOCAL_SECRET"
    exit "$DEV_APP_RC"
  fi
  echo "$DEV_APP_RAW"
  DEV_APP_PID="$(echo "$DEV_APP_RAW" | grep -oE 'Development process started: [0-9]+' | grep -oE '[0-9]+$' || true)"
  T5_END=$(ms)
  echo "studio-dev.py run done in $(( T5_END - T5 ))ms (dev app PID: ${DEV_APP_PID:-unknown})"
  DEV_APP_LOG="$HOME/Library/Application Support/HypeProof Studio Development/$(python3 -c "
import hashlib, sys
from pathlib import Path
print(hashlib.sha256(str(Path(sys.argv[1]).resolve()).encode()).hexdigest()[:12])
" "$WORKTREE_DIR")/app.log"

  # ── Step 6: instructions ────────────────────────────────────────────────────
  echo ""
  echo "=== [6/6] Ready ==="
  echo "HypeProof Studio Dev is running."
  echo ""
  echo "In the app:"
  echo "  1. Click the HypeProof chat icon in the sidebar"
  echo "  2. 강사 모드 띠(Instructor 배너)가 표시되는지 확인 — 토큰 붙여 넣기 불필요"
  echo "  3. chalk_set_inputs 호출 시 로그에 찍힌 강의 ID(${DRAFT_COURSE})를 course 인자로 사용"
  echo ""
  echo "When done reviewing, press Ctrl+C to clean up."

  # ── Student session (--student-session only) ─────────────────────────────────
  if [[ "$STUDENT_SESSION" -eq 1 ]] && [[ "$OPS" -eq 0 ]] && [[ -n "${ISSUER_TOKEN_FILE:-}" ]]; then
    echo ""
    echo "[+] Opening student session..."
    _STUDENT_RESP_TMP="$(mktemp "$WORKTREE_DIR/.student-resp-XXXXXX.json")"
    chmod 600 "$_STUDENT_RESP_TMP"
    _AUTH_HEADER_TMP="$(mktemp "$WORKTREE_DIR/.auth-hdr-XXXXXX")"
    chmod 600 "$_AUTH_HEADER_TMP"
    printf 'Authorization: Bearer %s\n' "$(cat "$ISSUER_TOKEN_FILE")" > "$_AUTH_HEADER_TMP"
    _STUDENT_HTTP_STATUS=""
    _STUDENT_HTTP_STATUS="$(curl -s -X POST \
      "http://127.0.0.1:${WRANGLER_PORT}/admin/cohorts/${COHORT_ID}/session/open" \
      -H @"$_AUTH_HEADER_TMP" \
      -H "Content-Type: application/json" \
      -d "{\"profile_id\":\"${PROFILE_ID}\",\"user\":\"review-student-$$\",\"token_hours\":3,\"session_hours\":3}" \
      -w "%{http_code}" -o "$_STUDENT_RESP_TMP" 2>&1)" || true
    rm -f "$_AUTH_HEADER_TMP"
    echo "[+] session/open HTTP ${_STUDENT_HTTP_STATUS}"
    _STUDENT_TOKEN="$(python3 -c "
import sys, json
try:
    d = json.load(open(sys.argv[1]))
    print(d.get('token', ''))
except Exception:
    print('')
" "$_STUDENT_RESP_TMP" 2>/dev/null)"
    rm -f "$_STUDENT_RESP_TMP"
    if [[ -n "$_STUDENT_TOKEN" ]]; then
      (umask 077; printf '%s' "$_STUDENT_TOKEN" > "${WORKTREE_DIR}/student-token.txt")
      chmod 0600 "${WORKTREE_DIR}/student-token.txt"
      echo "[+] Student token written to ${WORKTREE_DIR}/student-token.txt"
    else
      echo "[!] Failed to extract student token (HTTP ${_STUDENT_HTTP_STATUS})" >&2
    fi
    unset _STUDENT_TOKEN
  fi

  # ── 거짓 Ready guard: 15 s survival + initialization log check ──────────────
  if [[ -n "${DEV_APP_PID:-}" ]]; then
    echo "Waiting 15 s to verify Dev app survival..."
    sleep 15
    if ! kill -0 "$DEV_APP_PID" 2>/dev/null; then
      echo "ERROR: Dev app (PID $DEV_APP_PID) exited within 15 s of launch." >&2
      if [[ -f "$DEV_APP_LOG" ]]; then
        echo "--- app.log (last 20 lines) ---" >&2
        tail -n 20 "$DEV_APP_LOG" >&2
      fi
      exit 1
    fi
    if [[ -f "$DEV_APP_LOG" ]] && ! grep -q "update#setState" "$DEV_APP_LOG"; then
      echo "WARNING: 'update#setState disabled' not yet in app.log; app may still be initializing." >&2
    fi
    echo "Dev app alive after 15 s (PID $DEV_APP_PID)."
  fi

  # Wait for the wrangler dev background job (cleanup runs on exit/INT/TERM).
  # || true: prevents a non-zero exit from wrangler from triggering the ERR trap
  # here — the trap was already sent before cleanup; this is normal shutdown.
  wait "$SERVER_PID" 2>/dev/null || true
fi
