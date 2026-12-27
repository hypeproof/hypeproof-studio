# CI evidence upload budget

Invoke after evidence producers finish. The native command takes one or more
paths. It includes hidden files, ignores absent outputs and deduplicates
normalized absolute paths. Limits are 10,000 regular files and 128 MiB including
per-entry overhead. A symlink, special file, unreadable directory or exceeded
limit blocks upload with exit 1. No payload is deleted, changed or truncated.
The Python import API remains available for custom test limits.

Run from the repository root in a build slot when resource coordination is active.

```sh
cargo test --manifest-path scripts/studio-artifact-budget/Cargo.toml --release --locked
cargo build --manifest-path scripts/studio-artifact-budget/Cargo.toml --release --locked
scripts/studio-artifact-budget/target/release/studio-artifact-budget e2e/test-results
```

On macOS or Linux, `scripts/check-artifact-budget.py` selects the local release binary
when built and current. A fresh checkout or a newer source or manifest keeps
the Python implementation in use. A native rejection never triggers a retry
in Python. Use the default Cargo target directory for automatic selection.
Only build and run trusted checkouts. No compilation happens during a check.

## Checkout setup

In a trusted checkout with current stable Rust, run
`make -f scripts/rust-tools.mk verify install` from the repository root in one
build slot. This tests the locked dependencies and installs release executables
only in this checkout. Set CARGO_NET_OFFLINE=true with a warm Cargo cache.
No login service or global binary is installed. Rebuild after changing inputs.
