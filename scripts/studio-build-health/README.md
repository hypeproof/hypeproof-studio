# Studio build and process helpers

In a trusted checkout, under the shared build quota, from the repository root:

```sh
cargo test --release --locked --manifest-path scripts/studio-build-health/Cargo.toml
cargo build --release --locked --manifest-path scripts/studio-build-health/Cargo.toml
node --test scripts/studio-build-health/entry.test.mjs
node --experimental-strip-types extensions/hypeproof-chat/test/mas-sandbox-watch.smoke.mjs
```

Use Node 22.22.1 for the scripts. The release helper is optional. On macOS,
the existing run-build.sh holds the checkout lock on file descriptor 9. Exit
75 means another build holds it. A missing build uses the required Python 3.11.
Do not remove the lock file while a build may be active. The observer reports
an ended process only for a missing PID or zombie. Errors stop the observation.

The extension patcher uses the helper on platforms where it has been built
and otherwise keeps its Node path. Both paths enforce an unambiguous source
shape, a positive safe integer and repeatable application. A changed pinned
limit requires pristine upstream input. No build or install runs on import.
