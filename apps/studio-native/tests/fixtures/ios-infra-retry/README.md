# Failed nightly UI shards (ios-infra-retry.py fixtures)

Real output of failed shards, read by `test_ios_infra_retry.py`.

| Folder | Source | What happened |
|---|---|---|
| `runner-launch-49715168513-shard-3` | run 49715168513 attempt 1, job 153147430147 | The test runner did not launch (Mach error -308, (ipc/mig) server died). No test ran. |
| `devicepair-boot-49715168513-shard-5` | run 49715168513 attempt 1, job 153147430119 | `simctl bootstatus` crashed: `Invalid parameter not satisfying: devicePair`. No result bundle. |
| `devicepair-warmup-probe-49635483285` | probe run 49635483285 attempt 1, job 152867839763 | The same simctl crash, at warm-up (`simctl launch`). No result bundle. |
| `timeout-then-terminate-49715168513-shard-1` | run 49715168513 attempt 1, job 153147430069 | A test ran 188 s against its 3-minute allowance; the next test's launch then logged "Failed to terminate", and that test passed after xcodebuild restarted. The result bundle's only failure is the timeout. |
| `assertion-49696373911-shard-4` | run 49696373911 attempt 1, job 153084824972 | `XCTAssertTrue failed` (negative control). |
| `coresimulator-405-48497776328-shard-2` | run 48497776328 attempt 1, job 148988765241 | `CoreSimulator.SimError, code=405` at warm-up: an error with no known signature (negative control). |

- `shard-output.txt` is the output of the shard step (`ios-verify.sh shard <i>`) from the job log, with
  GitHub's timestamp prefix removed. That is what `ios-infra-retry.sh run` captures. The two long logs
  (shard 1 and the assertion) keep only the lines with the step names, the Test Suite and Test Case
  lines, errors, the restart line, the time-allowance line, the xcodebuild summary and the cleanup lines.
- `xcresult-summary.json` and `xcresult-tests.json` are `xcrun xcresulttool get test-results summary` and
  `... tests` of the shard's uploaded `Studio.xcresult`, unchanged. They were exported with Xcode 27.3;
  CI runs Xcode 27.2. The classifier reads only `failedTests`, `passedTests`, `skippedTests`,
  `testFailures[].testName`/`failureText` and the `testNodes` tree (`nodeType`, `name`,
  `nodeIdentifier`, `result`).
