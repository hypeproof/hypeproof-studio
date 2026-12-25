# Studio browser CI lifetime

The Linux runner and its local Docker engine share a bind-mounted lock file per invocation. The host holds an exclusive lock while the Docker client runs. The in-container supervisor rejects an expired lock before opening a test and checks every 250 ms while it runs. When the host process or attached client dies, the supervisor terminates the command and exits. Docker's init exits with it, tearing down the private PID namespace. The runner does not enumerate containers or stop other jobs.

The runner needs Linux, Rust 1.89 or newer, local Docker and a local filesystem with advisory locks. The executable and lease are read-only mounts. No Docker socket is exposed to the browser. A hard host kill can leave an empty, unlocked file in the disposable runner temp directory. The next run creates its own lease. A remote Docker daemon or a host that suspends both processes is outside this contract.

Use the existing Linux-only entry point in a disposable GitHub job. Prepare builds the Rust executable offline and pulls the pinned image. The integration test runs one short synthetic Node command, kills only its own runner and checks for late writes from the command and its detached child.

```sh
bash scripts/run-playwright-ci.sh prepare
cargo test --release --offline --locked --manifest-path scripts/studio-browser-guard/Cargo.toml --target-dir "$RUNNER_TEMP/studio-browser-guard" -- --include-ignored
bash scripts/run-playwright-ci.sh run node --version
```

On macOS or Linux without Docker, run the same Cargo test command without the target directory or the include-ignored flag. The local tests use a fake client and private temporary files.
