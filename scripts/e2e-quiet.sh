#!/usr/bin/env bash
# Stable entry point. The Rust runner owns lock detection and its child group.
set -eu
root="$(cd "$(dirname "$0")/.." && pwd -P)"
crate="$root/scripts/studio-quiet"
runner="$crate/target/release/studio-quiet"
for input in "$crate/Cargo.toml" "$crate/Cargo.lock" "$crate/src/main.rs"; do
  if [[ ! -x "$runner" || -L "$runner" || ! -f "$input" || "$input" -nt "$runner" ]]; then
    echo "Build the Studio quiet runner first with cargo build --manifest-path scripts/studio-quiet/Cargo.toml --release --locked" >&2
    exit 2
  fi
done
exec "$runner" "$root/e2e" "$@"
