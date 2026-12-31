# Failed nightly UI shards (ios-infra-retry.py fixtures)

Real output of failed shards, read by `test_ios_infra_retry.py`.

| Folder | Source | What happened |
|---|---|---|
| `runner-launch-49715168513-shard-3` | run 49715168513 attempt 1, job 153147430147 | The test runner did not launch (Mach error -308, (ipc/mig) server died). No test ran. |
| `runner-stalled-52222391500-shard-6` | run 52222391500 attempt 1, job 161492808919 | The test runner launched and stalled in XCTest's own preparation (`XCTWaiter(StallHandling)`), five minutes after "Running tests...". No test ran. Retried. Its log is the artifact's `shard-output.log`, unchanged. |
| `devicepair-boot-49715168513-shard-5` | run 49715168513 attempt 1, job 153147430119 | `simctl bootstatus` crashed: `Invalid parameter not satisfying: devicePair`. No result bundle. Retried. |
| `devicepair-warmup-probe-49635483285` | probe run 49635483285 attempt 1, job 152867839763 | The same simctl crash, at warm-up (`simctl launch`), after the boot step passed. No result bundle. Not retried: only a failed boot step counts (negative control). |
| `timeout-then-terminate-49715168513-shard-1` | run 49715168513 attempt 1, job 153147430069 | A test ran 188 s against its 3-minute allowance; the next test's launch then logged "Failed to terminate", and that test passed after xcodebuild restarted. The result bundle's only failure is the timeout. Not retried (negative control). |
| `assertion-49696373911-shard-4` | run 49696373911 attempt 1, job 153084824972 | `XCTAssertTrue failed` (negative control). |
| `terminate-own-51861215049-shard-6` | run 51861215049 attempt 1, job "iOS UI nightly shard 6" | The test's own `app.terminate()` could not stop the app: "Failed to terminate ...:24200: Failed to terminate ...:0" after 85 s. No assertion failed. `simctl spawn ... launchctl list` did not return within 30 s either. Retried. |
| `terminate-own-49724908988-shard-4` | run 49724908988 attempt 1, job "iOS UI nightly shard 4" | The same failure in another test. Retried. |
| `terminate-in-launch-49939483814-shard-2` | run 49939483814 attempt 1, job "iOS UI nightly shard 2" | The same message, but from the terminate inside `app.launch()` (indented under the `Launch` step). Retried since 2026-12-31. |
| `terminate-in-launch-52870079941-shard-4` | run 52870079941 attempt 1, job "iOS UI nightly shard 4" | The same, after the app's main thread stood still for 22 s; the stall report comes between the terminate step and the error. Shards 2 and 6 of the same run failed the same way in other tests. Retried. |
| `coresimulator-405-48497776328-shard-2` | run 48497776328 attempt 1, job 148988765241 | `CoreSimulator.SimError, code=405` at warm-up: an error with no known signature (negative control). |

- `shard-output.txt` is the output of the shard step (`ios-verify.sh shard <i>`) from the job log, with
  GitHub's timestamp prefix removed. That is what `ios-infra-retry.sh run` captures. The two long logs
  (shard 1 and the assertion) keep only the lines with the step names, the Test Suite and Test Case
  lines, errors, the restart line, the time-allowance line, the xcodebuild summary and the cleanup lines.
  The four `terminate-*` logs keep the same lines and every line of the failed case, with the indentation
  that tells the test's own step from a step inside another one. They come from the artifact's
  `shard-output.log`; shard 4 of run 49724908988 is older than that file, so its log is `simulator-test.log`.
- `xcresult-summary.json` and `xcresult-tests.json` are `xcrun xcresulttool get test-results summary` and
  `... tests` of the shard's uploaded `Studio.xcresult`, unchanged. They were exported with Xcode 27.3;
  CI runs Xcode 27.2. The classifier reads only `failedTests`, `passedTests`, `skippedTests`,
  `testFailures[].testName`/`failureText` and the `testNodes` tree (`nodeType`, `name`,
  `nodeIdentifier`, `result`).
- `simulator-steps.jsonl` holds the shard's timed simulator steps (`ios-sim-observe.py time`), which the
  `simctl-devicepair` rule reads. Shard 5's two rows are its artifact's rows, unchanged; the bootstatus row's
  `output_tail` is that command's output from the step log (lines 4-30), which `time` keeps since this
  change. The probe's artifact holds its attempt 2 only, so its three rows are rebuilt from the step log:
  boot and bootstatus passed ("Device already booted"), and `simctl launch` crashed with the output shown
  (`exit -6`, the SIGABRT exit that shard 5 recorded for the same crash).
