#!/usr/bin/env bash
# Replace the app icon inside a built macOS bundle with the HP Studio icon
# (assets/app-icon/hp-studio.icns). Called by scripts/stamp-mac-app.sh, which runs on the
# full build and on the repack, before signing, so a repack of a cached base ships the new icon
# without a base rebuild.
#
# The target is the bundle's CFBundleIconFile (".icns" added when missing). Idempotent.
# Usage: bash scripts/stamp-mac-icon.sh path/to/App.app
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ICON="$REPO_ROOT/assets/app-icon/hp-studio.icns"
APP="${1:?usage: stamp-mac-icon.sh App.app}"
PLIST="$APP/Contents/Info.plist"
[[ -f "$ICON" ]] || { echo "::error::missing $ICON"; exit 1; }
[[ -f "$PLIST" ]] || { echo "::error::Info.plist not found at $PLIST"; exit 1; }

name="$(python3 -c 'import plistlib,sys; print(plistlib.load(open(sys.argv[1],"rb")).get("CFBundleIconFile",""))' "$PLIST")"
[[ -n "$name" ]] || { echo "::error::Info.plist has no CFBundleIconFile"; exit 1; }
[[ "$name" == *.icns ]] || name="$name.icns"
[[ "$name" != */* ]] || { echo "::error::CFBundleIconFile is a path: $name"; exit 1; }
target="$APP/Contents/Resources/$name"
cp -f "$ICON" "$target"
chmod 644 "$target"
echo "Stamped app icon → Contents/Resources/$name (pre-sign)"
