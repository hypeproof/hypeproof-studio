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

When a source tree is missing at startup, the helper watches its parent and
checks just the two source directory identities once per second. The normal
60-second signal still reaches the launcher. Restoring a source tree refreshes
the subscriptions in the same process. On Unix, replacing a directory between
two notifications is detected by its device and inode. Package manifests and
the Vite configuration are still required by the launcher.

If Linux runs out of inotify capacity, the Rust helper scans metadata once a
second. It signals a change immediately after a scan detects one. On an idle
tree it also requests the regular 60-second check so that the launcher sees
progress before its 65-second timeout. The launcher compares the source
snapshot before building, so a quiet check alone does not start a build.

Run `cargo test --release --locked --manifest-path scripts/studio-source-watch/Cargo.toml`
and `python3 scripts/test-studio-dev.py WatchTests`. The native test needs a
release binary. The fixtures create no desktop application.
