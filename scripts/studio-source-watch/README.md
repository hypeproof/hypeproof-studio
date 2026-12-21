# Studio development source watcher

From a trusted checkout in a shared build slot, run
`make -f scripts/rust-tools.mk verify install` or build just this helper with
`cargo build --locked --release --manifest-path scripts/studio-source-watch/Cargo.toml`.
Start the watcher through `python3 scripts/studio-dev.py watch` as usual.

One watcher owns each state directory until it exits. Normal build operations
still use the separate build lock. File events under the two source trees and
for the two package manifests and Vite config wake the launcher. Every 60 seconds
a regular scan covers missed events. The launcher checks the current snapshot
before building. Helpers exit when the parent closes the input pipe. A missing
or outdated helper or a backend failure restores one-second polling.

Run `cargo test --release --locked --manifest-path scripts/studio-source-watch/Cargo.toml`
and `python3 scripts/test-studio-dev.py WatchTests`. The native test needs a
release binary. The fixtures create no desktop application.
