#!/usr/bin/env bash
# End one class in a review-pr.sh run's LOCAL D1, so the Dev app can show the "class has ended" refusal (#5499).
#
#   bash scripts/review-pr-end-class.sh <review-worktree> <class-id>
#
# review-pr.sh --seed-ended-class prints this command with <review-worktree> filled in. Open a class in the Dev app
# first, then pass its id (class-…). Only ends_at of that one class changes, to one second ago. A revoked class or one
# that has not started yet is left alone.
#
# Local only. The command runs `wrangler d1 execute --local` in the review's own Service package and nothing else. It
# refuses a review that did not opt in with --seed-ended-class, and it refuses to run when a production URL is set.
set -Eeuo pipefail

if [[ $# -ne 2 ]]; then
  echo "usage: review-pr-end-class.sh <review-worktree> <class-id>" >&2
  exit 2
fi
REVIEW_DIR="$1"; CLASS_ID="$2"
HERE="$(cd "$(dirname "$0")" && pwd)"

if [[ "${HYPEPROOF_API_URL:-}" == *"hypeproof-ai.xyz"* ]] || [[ "${CF_WORKERS_URL:-}" == *"hypeproof-ai.xyz"* ]]; then
  echo "ERROR: production URL detected in environment. Refusing to run." >&2
  exit 1
fi
if [[ ! -f "$REVIEW_DIR/.seed-ended-class" ]]; then
  echo "ERROR: $REVIEW_DIR is not a review-pr.sh run started with --seed-ended-class." >&2
  exit 1
fi
if ! [[ "$CLASS_ID" =~ ^class-[A-Za-z0-9_-]{1,120}$ ]]; then
  echo "ERROR: not a class id: $CLASS_ID" >&2
  exit 1
fi
WORKER_DIR="$(node "$REVIEW_DIR/scripts/service-tooling.mjs")"
if [[ ! -f "$WORKER_DIR/wrangler.toml" ]]; then
  echo "ERROR: no Service package under $REVIEW_DIR" >&2
  exit 1
fi

SQL="$(node "$HERE/review-pr-ops.mjs" end-class-sql "$CLASS_ID")"
OUT="$(mktemp "$REVIEW_DIR/.end-class-XXXXXX")"
trap 'rm -f "$OUT"' EXIT
if ! (cd "$WORKER_DIR" && npx wrangler d1 execute hypeproof-studio --local --json --command "$SQL") >"$OUT" 2>/dev/null; then
  echo "ERROR: the local D1 update failed" >&2
  exit 1
fi
COUNT="$(node "$HERE/review-pr-ops.mjs" ended-count "$OUT")"
if [[ "$COUNT" != "1" ]]; then
  echo "ERROR: no open class $CLASS_ID was ended (it does not exist, is revoked, or has not started yet)." >&2
  exit 1
fi
echo "Ended $CLASS_ID in the local D1 (ends_at set to one second ago)."
