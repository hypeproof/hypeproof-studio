# Quiet Studio test runner

Build once from the repository root under the local build quota.

~~~sh
cargo build --locked --release --manifest-path scripts/studio-quiet/Cargo.toml
cargo test --locked --release --manifest-path scripts/studio-quiet/Cargo.toml
bash scripts/e2e-quiet.sh --probe
~~~

The probe checks that the macOS console API is available and exits without launching an app. The shell entry point requires a current release binary. A missing build, invalid configuration or failed session probe exits 2. No compilation runs in the background.

The lock gate waits for a locked screen and aborts on unlock with exit 3. The idle gate needs a prepared background copy and exits 75 on renewed input or screen lock. POLL and IDLE_MIN must be positive integers. The command runs in e2e with quiet mode enabled. SIGINT, SIGHUP and SIGTERM cancel the run. Cleanup addresses the suite's own process group while the leader PID is reserved. Detached processes require their own lifecycle management. No application is selected for termination by its name or path.

## Checkout setup

In a trusted checkout with current stable Rust, run
`make -f scripts/rust-tools.mk verify install` from the repository root in one
build slot. This tests the locked dependencies and installs release executables
only in this checkout. Set CARGO_NET_OFFLINE=true with a warm Cargo cache.
No login service or global binary is installed. Rebuild after changing inputs.

## Local Service ownership

Build the same release executable before starting a local Service through
`dev-stack.sh`, `review-pr.sh` or `preview-profile.sh`. An existing preview
Service needs no supervisor. It stays with its original owner.

The launchers source `scripts/owned-service.sh`. The supervisor runs only
the local Wrangler command in a private process group. A per-user port lock
coordinates Studio launchers, and an occupied IPv4 loopback port refuses a new
start. A different program could still bind the port between the probe and
Wrangler. A successful health probe only establishes readiness.

Each start creates a private folder under
`~/.local/state/hypeproof-studio/services/`. Its service.log survives cleanup.
Review and preview stay attached to their launch shell. Only dev-stack retains
its Service after successful setup. Use the exact stop command printed by that
run. A failed setup requests cleanup before returning. No other server or app
is selected for termination.

For synthetic checks run `python3 scripts/test/owned-service.py -v` after
building the release executable. The fixture shadows npm in a temporary home.
It does not launch a real Service or a desktop application.

## Headless extension smokes

The shared extension test helper uses this checkout's current release binary
on macOS and Linux. Node opens a private pipe to `studio-quiet --headless-session`
and passes a browser executable and headless flags. The runner creates a private
profile, starts a separate process group and prints the DevTools port once.
Closing the pipe, losing the caller or cancelling the runner ends that session.
It waits up to five seconds for the browser to exit before stopping remaining
group members, then removes the profile it created. A process leaving the group
is outside that guarantee. A hard kill of the runner itself can leave files or
processes behind.

The smoke helper allows a second cold start after a 30 second startup timeout.
A stale, missing or linked build selects Node before launch. That path waits for
browser exit on normal close and setup errors. For every other end of the caller
(a thrown error, `process.exit`, a kill) a small shell process waits on a pipe the
caller holds, ends that one browser and removes its profile. Windows has no such
shell: there only the normal close cleans up. The helper never retries a failed
native launch in Node.

Run the Cargo checks above and then from the repository root run
`node extensions/hypeproof-chat/test/headless-session.smoke.mjs`.
The latter also runs without a compiled runner. For a real browser check,
install the extension and webview test dependencies and set
`FOCUS_REQUIRE_BROWSER=1` when running the existing download line smoke.

Each child gets its own temporary root so that Chromium's singleton socket
and profile are removed together. On Linux, when the temporary parent exceeds
37 bytes, the helper creates a private root in /tmp to fit the socket path.
Cleanup rechecks directory identity and retries a fresh walk on late writes.
