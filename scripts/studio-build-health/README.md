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

## S4 session readiness

The existing canary script uses the release binary's `wait-profile` subcommand
when its inputs are current. On a fresh checkout it uses `readiness.py` with
the existing Python and curl prerequisites. Both paths pass the profile header
to curl on stdin. They share one 20-second monotonic budget for readiness,
including the one-second pauses. Each probe gets up to five seconds or the
time left, whichever is shorter. Only a completed HTTP 200 before the deadline
starts the SDK test. The shell owns opening and closing the session.

Run the offline checks after building the helper above.

```sh
python3 -B scripts/studio-build-health/test_readiness.py -v
```

The tests use temporary scripts and a synthetic issuer. Each slow scenario
takes about 20 seconds. The native case is skipped until the helper is built.
These checks don't exercise the live service or the SDK itself.

## Studio Dev SDK receipt

After the release build above, run `node --test scripts/studio-build-health/vendor.test.mjs`.
The tests use generated packages and exercise both the native and source-only CLI.
To inspect a staging tree directly, run
`scripts/studio-build-health/target/release/studio-build-health vendor-manifest /absolute/path/to/vendor`.

Node still resolves the dependency closure, checks its lock and imports the staged
modules. The optional Rust helper reads each file in 64 KiB chunks and hashes the
same JSON rows, in per-directory JavaScript order. Fresh source checkouts use
a streaming Node reader. Both reject symlinks, non-regular entries and files
above 50 MiB. A rejected native check stops preparation. Rebuild the helper
after updating the checkout. Building ring requires the platform C toolchain.

## SDK seed archives

The release seed CLI calls the same optional helper for native SDK tarballs.
Run `node --test scripts/studio-build-health/seed.test.mjs` after building.
The `seed-manifest` operation records size, SHA-256 and SHA-512 in one
64 KiB streaming pass. The separate `seed-check` operation reopens the file
and computes size and SHA-256. The Node-only path uses the same chunk size.
Use regular staged tarballs. Both paths reject symbolic links to a tarball
and refuse to report a digest if the file grows or shrinks during reading.
The CLI itself may be started through a versioned installation symlink.

## Shipped branding checks

Both the PR extension job and the Mac app check call the same entry point.

```sh
bash scripts/check-residual-branding.sh extensions/hypeproof-chat/dist
node --test scripts/test/residual-branding.test.mjs
```

Build the release helper as above to use Rust. A fresh checkout uses the existing
Node 22 prerequisite when the helper is missing, linked or stale. A failed
native scan is final. Both scanners use the adjacent byte patterns from
`branding.json` to classify each occurrence of the legacy product name.
Keep each ASCII context within 50 bytes on either side of the token.
A warning for the known reload toast is local to that occurrence.

The scanner reads bounded blocks, skips nested symlinks, and applies legal
attribution exclusions to filenames. Text bundles are scanned even when they
contain NUL. Exit 0 allows warnings, 1 identifies residual branding and 2
reports a usage or input error.
