#!/usr/bin/env bash
# Mint the review instructor token with the Service package's issuer CLI.
# Called by scripts/review-pr.sh step 4. Works from any working directory: the
# loader and the issuer script are absolute paths under <worker-dir>.
#
#   HPS_SIGNING_SECRET=… review-pr-issue-token.sh <worker-dir> <json-out> <err-out> <issuer args…>
#
# The token JSON goes only to <json-out>; nothing is printed on success.
# stderr goes to <err-out>. On failure it is printed with secrets redacted and
# the script exits 1.
set -Eeuo pipefail

if [[ $# -lt 3 ]]; then
  echo "usage: review-pr-issue-token.sh <worker-dir> <json-out> <err-out> <issuer args...>" >&2
  exit 2
fi
WORKER_DIR="$1"; JSON_OUT="$2"; ERR_OUT="$3"; shift 3

# --review-ops (review-pr.sh --ops, #5355): the testkit issuer CLI has no ops option, so the Studio
# script mints the same token with classroom operations scopes. It is not passed on to either script.
ISSUER_SCRIPT="$WORKER_DIR/scripts/issue-issuer-token.ts"
ISSUER_ARGS=()
for _ARG in "$@"; do
  if [[ "$_ARG" == "--review-ops" ]]; then
    ISSUER_SCRIPT="$(cd "$(dirname "$0")" && pwd)/review-pr-ops-issuer.mjs"
  else
    ISSUER_ARGS+=("$_ARG")
  fi
done

set +e
if [[ "$ISSUER_SCRIPT" == "$WORKER_DIR/scripts/issue-issuer-token.ts" ]]; then
  node --import "$WORKER_DIR/test/harness/loader.mjs" --experimental-strip-types \
    "$ISSUER_SCRIPT" ${ISSUER_ARGS[@]+"${ISSUER_ARGS[@]}"} >"$JSON_OUT" 2>"$ERR_OUT"
else
  node --import "$WORKER_DIR/test/harness/loader.mjs" --experimental-strip-types --no-warnings \
    "$ISSUER_SCRIPT" "$WORKER_DIR" ${ISSUER_ARGS[@]+"${ISSUER_ARGS[@]}"} >"$JSON_OUT" 2>"$ERR_OUT"
fi
RC=$?
set -e

if [[ $RC -ne 0 ]]; then
  echo "ERROR: instructor token issue failed (exit $RC). Redacted stderr follows:" >&2
  python3 - "$ERR_OUT" <<'PY' >&2
import os, re, sys
text = open(sys.argv[1], encoding="utf-8", errors="replace").read()
secret = os.environ.get("HPS_SIGNING_SECRET", "")
if secret:
    text = text.replace(secret, "<redacted>")
text = re.sub(r"HPS_SIGNING_SECRET=\S+", "HPS_SIGNING_SECRET=<redacted>", text)
text = re.sub(r"eyJ[A-Za-z0-9_.\-]{8,}", "<redacted-jwt>", text)
text = re.sub(r"dev-local-[0-9a-f]+", "dev-local-<redacted>", text)
text = re.sub(r'("token"\s*:\s*")[^"]+', r"\1<redacted>", text)
sys.stdout.write(text[-8000:])
PY
  exit 1
fi

# An issuer that exits 0 without a token (#5378: the ops script once skipped its entry point under a
# symlinked path) must stop the review here, not at a later 401. Only the field's presence is checked;
# the value is not printed.
if ! python3 - "$JSON_OUT" <<'PY'
import json, sys
try:
    data = json.load(open(sys.argv[1], encoding="utf-8"))
except Exception:
    sys.exit(1)
sys.exit(0 if isinstance(data, dict) and isinstance(data.get("token"), str) and data["token"] else 1)
PY
then
  echo "ERROR: instructor token issue exited 0 but wrote no token JSON ($(wc -c <"$JSON_OUT" | tr -d ' ') bytes)." >&2
  exit 1
fi
