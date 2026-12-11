#!/usr/bin/env bash
# HP Studio app icon (2026-12-11 logo) for every platform build.
#
# Copies the committed icons in assets/app-icon/ into the VSCodium resource tree.
# icons/build_icons.sh skips any icon that already exists, so running this BEFORE it makes the
# build ship these files instead of icons rendered from the old brand SVG:
#   darwin/code.icns   <- hp-studio.icns (824 px rounded tile on a 1024 canvas, Apple macOS grid)
#   win32/code.ico     <- win32-code.ico (full-bleed master, 256..16 px)
#   linux/code.png     <- linux-code.png (full-bleed master, 1024 px)
#   server/*           <- server-code-{192,512}.png, server-favicon.ico
# A macOS repack reuses a cached base app, so scripts/stamp-mac-icon.sh also replaces the
# icon inside the bundle on both Mac paths.
#
# Idempotent. Usage: bash scripts/install-app-icon.sh
#   HPS_ICON_RESOURCES  target resource dir (default vscodium-base/src/stable/resources; tests)
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$REPO_ROOT/assets/app-icon"
RES="${HPS_ICON_RESOURCES:-$REPO_ROOT/vscodium-base/src/stable/resources}"

declare -a MAP=(
  "hp-studio.icns:darwin/code.icns"
  "win32-code.ico:win32/code.ico"
  "linux-code.png:linux/code.png"
  "server-code-192.png:server/code-192.png"
  "server-code-512.png:server/code-512.png"
  "server-favicon.ico:server/favicon.ico"
)
for pair in "${MAP[@]}"; do
  src="$SRC/${pair%%:*}"
  dst="$RES/${pair##*:}"
  [[ -f "$src" ]] || { echo "ERROR: missing $src" >&2; exit 1; }
  mkdir -p "$(dirname "$dst")"
  cp -f "$src" "$dst"
  echo "  installed ${pair##*:}"
done
# build_icons.sh derives the rpm .xpm from linux/code.png only when the .xpm is missing.
rm -f "$RES/linux/rpm/code.xpm"
