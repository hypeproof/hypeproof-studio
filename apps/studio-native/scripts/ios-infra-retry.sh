#!/bin/bash
# The nightly UI shard job only (studio-native-mobile-nightly.yml). The PR and main gate runs
# ios-verify.sh directly and never retries.
#   run <shard>       run ios-verify.sh shard <shard>; its whole output goes to evidence/shard-output.log
#                     and its exit code, which covers the tests, the attachment export and the signature
#                     check, to evidence/shard-exit.txt.
#   classify <shard>  after a failed first run: read that output, the simulator step rows and the result
#                     bundle with the xcresulttool exit codes (ios-infra-retry.py). On a simulator
#                     infrastructure failure, move the first run's evidence to evidence/infra-retry-1/ and
#                     leave evidence/infra-retry.json, so the one retry writes a fresh result bundle and
#                     the merge reads only the retry.
set -euo pipefail
command=${1:-}
shard=${2:-}
usage() { echo "usage: ios-infra-retry.sh run|classify <shard>" >&2; exit 2; }
[[ "$shard" =~ ^[1-9]$ ]] || usage
cd "$(dirname "$0")/.."
mkdir -p evidence
case "$command" in
  run)
    status=0
    bash scripts/ios-verify.sh shard "$shard" 2>&1 | tee evidence/shard-output.log || status=$?
    printf '%s\n' "$status" > evidence/shard-exit.txt
    exit "$status"
    ;;
  classify)
    work=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/infra-retry.XXXXXX")
    first_exit=$(tr -dc '0-9' 2> /dev/null < evidence/shard-exit.txt || true)
    bundle=()
    if [ -e evidence/Studio.xcresult ]; then
      bundle=(--bundle --summary "$work/summary.json" --tests "$work/tests.json")
      for document in summary tests; do
        code=0
        xcrun xcresulttool get test-results "$document" --path evidence/Studio.xcresult > "$work/$document.json" 2> "$work/$document.err" || code=$?
        if [ "$code" -ne 0 ]; then echo "::warning::xcresulttool get test-results $document failed (exit $code): $(head -c 300 "$work/$document.err")"; fi
        bundle+=("--$document-exit" "$code")
      done
    fi
    python3 scripts/ios-infra-retry.py classify --shard "$shard" --exit "${first_exit:-125}" --log evidence/shard-output.log \
      --steps evidence/simulator-steps.jsonl ${bundle[@]+"${bundle[@]}"} --record "$work/infra-retry.json"
    if [ -f "$work/infra-retry.json" ]; then
      mkdir -p evidence/infra-retry-1
      for path in evidence/*; do
        case "${path#evidence/}" in
          ios-ui-shard-plan.json | infra-retry-1) ;;
          *) mv "$path" evidence/infra-retry-1/ ;;
        esac
      done
      # The documents the verdict read stay with the first run's evidence.
      for document in summary tests; do
        if [ -s "$work/$document.json" ]; then cp "$work/$document.json" "evidence/infra-retry-1/xcresult-$document.json"; fi
      done
      mv "$work/infra-retry.json" evidence/infra-retry.json
    fi
    rm -rf "$work"
    ;;
  *) usage ;;
esac
