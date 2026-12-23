#!/usr/bin/env bash
# Residual "codium"/"VSCodium" scan (REQ-J4), the one rule both gates run:
#   - scripts/verify-branding.sh check 5, on the built .app's Contents/Resources (build-mac)
#   - studio-pr-ci "extension / shipped branding", on the files the bundled hypeproof-chat
#     extension ships (dist/, webview-ui/dist/, media/, package.json) — so a PR that puts
#     "codium" into a shipped file fails on the PR, not on the next release tag (#3553:
#     #3484's `vscodium-base` method comment survived esbuild and broke v2026.1105.0-rc.2).
#
# Usage:
#   bash scripts/check-residual-branding.sh [--exclude-file PATH]... ROOT...
# ROOT is a directory (scanned recursively) or a file. --exclude-file drops one exact path.
# Exit: 0 clean (warnings allowed), 1 residual branding found, 2 usage error.
#
# Excluded paths hold internal strings that legitimately contain "codium" and
# cannot/need not be rebranded (#355; all present in shipped v0.1.16 too):
#   - node_modules/        third-party internals: axios minified JS has a
#                          coincidental match; @vscode/fs-copyfile is a native
#                          binary with embedded strings
#   - dist/vendor/         vendored Agent SDK JS (editor-detection strings)
#   - policies/            upstream-generated MDM policy templates
#   - license/notice/attribution/third-party/credits files (legal attribution)
#   - Resources/app/package.json (upstream `author: "VSCodium"`; passed by the
#     caller with --exclude-file). Rebranding of the last two is tracked in #355.

set -uo pipefail

INPUTS=("$@")
ROOTS=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --exclude-file)
      [[ $# -ge 2 ]] || { echo "check-residual-branding: --exclude-file needs a path" >&2; exit 2; }
      shift 2 ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    *) ROOTS+=("$1"); shift ;;
  esac
done
[[ ${#ROOTS[@]} -gt 0 ]] || { echo "check-residual-branding: no ROOT given" >&2; exit 2; }
for r in "${ROOTS[@]}"; do
  [[ -e "$r" ]] || { echo "check-residual-branding: $r does not exist" >&2; exit 2; }
done

# A clean CI checkout has Node 22. Use the installed Rust scanner only
# when it covers the current rules and source. Never retry a failed scan.
crate="$(cd "$(dirname "${BASH_SOURCE[0]}")/studio-build-health" && pwd -P)" || exit 2
binary="$crate/target/release/studio-build-health"
if [[ -f "$binary" && -x "$binary" && ! -L "$binary" && ! -L "$crate/target" && ! -L "$crate/target/release" ]]; then
  for src in src/main.rs src/branding.rs branding.json Cargo.toml Cargo.lock; do
    if [[ ! -f "$crate/$src" || -L "$crate/$src" || ! "$binary" -nt "$crate/$src" ]]; then
      binary=""
      break
    fi
  done
  if [[ -n "$binary" ]]; then exec "$binary" branding "${INPUTS[@]}"; fi
fi
exec node "$crate/branding.mjs" "${INPUTS[@]}"
