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
