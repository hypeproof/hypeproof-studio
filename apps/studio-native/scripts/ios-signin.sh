#!/bin/bash
# CI job ios-signin: the two live sign-in cases on their own simulator, against the build job's
# products. testSystemBrowserOpensLiveSignInPageAndCancelReturnsToApp proves the browser hops;
# testReviewAccountSignsInThroughLabAndLoadsAccount signs in the single App Review account
# (TEST_RUNNER_HP_REVIEW_EMAIL / TEST_RUNNER_HP_REVIEW_PASSWORD, repository secrets) and proves the
# authenticated hops. The result bundle is never uploaded: XCTest records typed text in it. The log
# is written only after the account email and password are replaced, and is the only test output kept.
# Writes ../evidence/signin-test.log and ../evidence/signin-test-exit.txt; never fails the job on a
# test failure (the TestFlight gate reads the record collect-signin-journey.py writes from them).
set -uo pipefail
cd "$(dirname "$0")/../ios"
mkdir -p ../evidence
sdk=$(xcrun --sdk iphonesimulator --show-sdk-version)
xctestruns=(DerivedData/Build/Products/*.xctestrun)
[ "${#xctestruns[@]}" -eq 1 ] && [ -f "${xctestruns[0]}" ] || { echo "Expected one .xctestrun from build-for-testing" >&2; exit 2; }
selection=$(xcrun simctl list runtimes --json | python3 ../scripts/select-ios-simulator.py "$sdk")
read -r device_type runtime <<< "$selection"
device=$(xcrun simctl create "HP-Studio-signin-${GITHUB_RUN_ID:-local}" "$device_type" "$runtime")
results=$(mktemp -d)
cleanup() { xcrun simctl shutdown "$device" > /dev/null 2>&1 || true; xcrun simctl delete "$device" > /dev/null 2>&1 || true; rm -rf "$results"; }
trap cleanup EXIT
xcrun simctl boot "$device"
xcrun simctl bootstatus "$device" -b > /dev/null
test_status=0
xcodebuild -xctestrun "${xctestruns[0]}" -destination "platform=iOS Simulator,id=$device" -resultBundlePath "$results/signin.xcresult" \
  -parallel-testing-enabled NO -destination-timeout 60 -test-timeouts-enabled YES -default-test-execution-time-allowance 240 -maximum-test-execution-time-allowance 300 \
  -only-testing:HPStudioUITests/StudioSignInBoundaryTests/testSystemBrowserOpensLiveSignInPageAndCancelReturnsToApp \
  -only-testing:HPStudioUITests/StudioReviewAccountSignInTests/testReviewAccountSignsInThroughLabAndLoadsAccount \
  test-without-building > "$results/raw.log" 2>&1 || test_status=$?
python3 - "$results/raw.log" ../evidence/signin-test.log <<'PY'
import os, sys
text = open(sys.argv[1], errors='replace').read()
for name in ('TEST_RUNNER_HP_REVIEW_PASSWORD', 'TEST_RUNNER_HP_REVIEW_EMAIL'):
    value = os.environ.get(name, '')
    if value:
        text = text.replace(value, '[redacted]')
open(sys.argv[2], 'w').write(text)
PY
printf '%s\n' "$test_status" > ../evidence/signin-test-exit.txt
grep -E "^Test Case|\*\* TEST" ../evidence/signin-test.log || true
exit 0
