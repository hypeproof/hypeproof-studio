#!/usr/bin/env bash
# Phase 3 decision gate + post-build branding integrity (#98).
#
# Closes the REQ-J1·J2·J3·J4 row of epic #89 (docs/studio-requirements.md):
#   REQ-J1 — App display name == "HypeProof Studio" (check 1)
#   REQ-J2 — CFBundleIdentifier == "ai.hypeproof.studio" (check 2)
#   REQ-J3 — Data folder exists after first launch (check 7)
#   REQ-J4 — No "VSCodium"/"codium" leakage in Resources/ outside legal
#            attribution (check 5)
#
# Run after every `bash scripts/run-build.sh`. Non-zero exit blocks release.
#
# Usage:
#   bash scripts/verify-branding.sh [path-to.app]
# Default: vscodium-base/VSCode-darwin-arm64/HypeProof Studio.app

set -uo pipefail

APP="${1:-vscodium-base/VSCode-darwin-arm64/HypeProof Studio.app}"

if [[ ! -d "$APP" ]]; then
  echo "ERROR: $APP not found. Did the build succeed?" >&2
  echo "Look for the actual produced bundle:" >&2
  ls -1 vscodium-base/VSCode-darwin-arm64/ 2>/dev/null | sed 's/^/  /' >&2
  exit 2
fi

# Canonicalize to an absolute path: `defaults read` silently returns nothing
# for a relative plist path, which made checks 1–3 read empty in CI where the
# script runs from the repo root (#355, first surfaced by the v0.1.17 gate).
APP="$(cd "$APP" && pwd)"

PASS=0; FAIL=0
# Every failed item, repeated in the final summary line, so the reason a build
# stopped is the last thing in the log (#3553: earlier step output misled the
# rc.2 diagnosis toward signing).
FAILED_ITEMS=()

ok()   { printf "  \033[32m✓\033[0m %s\n" "$1"; PASS=$((PASS+1)); }
bad()  { printf "  \033[31m✗\033[0m %s\n" "$1"; FAIL=$((FAIL+1)); FAILED_ITEMS+=("$1"); }
warn() { printf "  \033[33m!\033[0m %s\n" "$1"; }

echo "Verifying $APP"
echo

# 1. Display name. Read Info.plist instead of Spotlight metadata: mdls is null
# for uninstalled build-dir apps and in CI, which made this gate unsatisfiable.
DISP=$(defaults read "$APP/Contents/Info" CFBundleDisplayName 2>/dev/null || true)
[[ -n "$DISP" ]] || DISP=$(defaults read "$APP/Contents/Info" CFBundleName 2>/dev/null || true)
if [[ "$DISP" == "HypeProof Studio" ]]; then
  ok "Display name: $DISP"
else
  bad "Display name: $DISP (expected HypeProof Studio)"
fi

# 2. Bundle identifier
BID=$(defaults read "$APP/Contents/Info" CFBundleIdentifier 2>/dev/null || true)
if [[ "$BID" == "ai.hypeproof.studio" ]]; then
  ok "Bundle ID: $BID"
else
  bad "Bundle ID: $BID (expected ai.hypeproof.studio)"
fi

# 3. Bundle name
BNAME=$(defaults read "$APP/Contents/Info" CFBundleName 2>/dev/null || true)
if [[ "$BNAME" == "HypeProof Studio" ]]; then
  ok "Bundle name: $BNAME"
else
  bad "Bundle name: $BNAME"
fi

# 4. URL protocol handler
URLS=$(defaults read "$APP/Contents/Info" CFBundleURLTypes 2>/dev/null | grep -i "hypeproof-studio" || true)
if [[ -n "$URLS" ]]; then
  ok "URL protocol registered: hypeproof-studio"
else
  warn "URL protocol 'hypeproof-studio' not found in Info.plist"
fi

# 5. Residual strings (excluding license/attribution)
#
# Scope: USER-VISIBLE branding surfaces only (nls bundles, HTML, product.json,
# icons…). The rule (path exclusions, benign-context triage, #356 toast
# warn) lives in scripts/check-residual-branding.sh so studio-pr-ci runs the
# SAME rule on the shipped extension files of every PR (#3553). The upstream
# `author: "VSCodium"` in Resources/app/package.json is excluded here (#355).
echo
echo "Scanning Resources/ for residual 'codium'/'VSCodium' (excluding licenses)..."
bash "$(dirname "${BASH_SOURCE[0]}")/check-residual-branding.sh" \
  --exclude-file "$APP/Contents/Resources/app/package.json" "$APP/Contents/Resources"
case $? in
  0) ok "No residual branding in Resources/" ;;
  1) bad "Residual 'codium' found (files and context listed above)" ;;
  *) bad "Residual branding scan could not run (check-residual-branding.sh usage error)" ;;
esac

# 6. product.json baked into the app
PJSON=$(find "$APP/Contents/Resources" -name "product.json" 2>/dev/null | head -1)
if [[ -n "$PJSON" ]]; then
  NS=$(jq -r '.nameShort' "$PJSON")
  NL=$(jq -r '.nameLong' "$PJSON")
  AN=$(jq -r '.applicationName' "$PJSON")
  DBI=$(jq -r '.darwinBundleIdentifier' "$PJSON")
  TUNNEL_APP=$(jq -r '.tunnelApplicationName // ""' "$PJSON")
  WIN_SHELL=$(jq -r '.win32ShellNameShort // ""' "$PJSON")
  WIN_TUNNEL_SERVICE=$(jq -r '.win32TunnelServiceMutex // ""' "$PJSON")
  WIN_TUNNEL=$(jq -r '.win32TunnelMutex // ""' "$PJSON")
  LINUX_ICON=$(jq -r '.linuxIconName // ""' "$PJSON")
  if [[ "$NS" == "HypeProof Studio" && "$AN" == "hypeproof-studio" && "$DBI" == "ai.hypeproof.studio" \
        && "$TUNNEL_APP" == "hypeproof-studio-tunnel" && "$WIN_SHELL" == "HypeProof Studio" \
        && "$WIN_TUNNEL_SERVICE" == "hypeproof-studio-tunnelservice" \
        && "$WIN_TUNNEL" == "hypeproof-studio-tunnel" && "$LINUX_ICON" == "hypeproof-studio" ]]; then
    ok "product.json: nameShort=$NS, applicationName=$AN, darwinBundleId=$DBI, tunnel=$TUNNEL_APP, linuxIcon=$LINUX_ICON"
  else
    bad "product.json mismatch: nameShort=$NS, nameLong=$NL, applicationName=$AN, darwinBundleId=$DBI, tunnelApplicationName=$TUNNEL_APP, win32ShellNameShort=$WIN_SHELL, win32TunnelServiceMutex=$WIN_TUNNEL_SERVICE, win32TunnelMutex=$WIN_TUNNEL, linuxIconName=$LINUX_ICON"
  fi

  # 6b. Version must be present + non-placeholder, and the bundled extension's
  # version must match it. An empty/placeholder version makes the in-app updater
  # loop forever (#206), so this is a release gate, not a nicety.
  PVER=$(jq -r '.version // ""' "$PJSON")
  PCOMMIT=$(jq -r '.commit // ""' "$PJSON")
  EXT_PKG=$(find "$APP/Contents/Resources/app" -maxdepth 4 -path "*hypeproof-chat/package.json" 2>/dev/null | head -1)
  EXT_VER=$([[ -n "$EXT_PKG" ]] && jq -r '.version // ""' "$EXT_PKG" || echo "")
  if [[ -z "$PVER" ]]; then
    bad "product.json.version is EMPTY — build did not inject a version (#206)"
  elif [[ "$PCOMMIT" == "adc83b19e793491b1c6ea0fd8b46cd9f32e592fc" ]]; then
    bad "product.json.commit is the placeholder (version metadata not injected) (#206)"
  elif [[ -n "$EXT_VER" && "$EXT_VER" != "$PVER" ]]; then
    bad "version mismatch: product.json=$PVER but bundled extension=$EXT_VER (updater will misfire) (#206)"
  else
    ok "version: product.json=$PVER, bundled extension=${EXT_VER:-<none>}, commit=${PCOMMIT:0:10}"
  fi
  # #361 — CFBundleShortVersionString is stamped separately (pre-sign step)
  # now that vscode/package.json .version is no longer overwritten. Assert it
  # matches the product version so a dropped/misordered stamp fails the gate
  # instead of shipping the raw VS Code version in Finder/Get Info.
  SHORTVER=$(defaults read "$APP/Contents/Info" CFBundleShortVersionString 2>/dev/null || echo "")
  if [[ -n "$PVER" && "$SHORTVER" == "$PVER" ]]; then
    ok "Info.plist CFBundleShortVersionString=$SHORTVER matches product version"
  else
    bad "Info.plist CFBundleShortVersionString='$SHORTVER' != product.json.version='$PVER' (#361 stamp missing/misordered)"
  fi
  # 6d. #3221 — macOS folder prompts carry Studio's Korean reason.
  if python3 "$(dirname "${BASH_SOURCE[0]}")/stamp-mac-usage.py" --check "$APP/Contents/Info.plist" >/dev/null; then
    ok "Info.plist: Korean privacy usage descriptions present"
  else
    bad "Info.plist: privacy usage descriptions missing or stale (#3221 stamp-mac-usage.py did not run)"
  fi
  # 6c. #3212 — no upstream release notes. With .releaseNotesUrl present, Studio opens
  # VS Code's release notes (code.visualstudio.com/updates) after every update.
  RNURL=$(jq -r '.releaseNotesUrl // ""' "$PJSON")
  if [[ -z "$RNURL" ]]; then
    ok "product.json: no releaseNotesUrl (no VS Code release notes after update)"
  else
    bad "product.json.releaseNotesUrl is set ($RNURL): Studio would open VS Code's release notes after an update (#3212)"
  fi
  # 6e. REQ-I25 — no upstream feedback or help links.
  LINKS=$(jq -r '[to_entries[] | select(.key | test("^(reportIssueUrl|requestFeatureUrl|documentationUrl|introductoryVideosUrl|tipsAndTricksUrl|keyboardShortcutsUrl(Mac|Win|Linux))$")) | .key] | join(", ")' "$PJSON")
  if [[ -z "$LINKS" ]]; then
    ok "product.json: no upstream feedback or help links"
  else
    bad "product.json still has upstream feedback or help links: $LINKS (REQ-I25)"
  fi
else
  bad "product.json not found inside .app"
fi

# 7. Data folder check (only meaningful after launch — informational)
DATA_DIR="$HOME/Library/Application Support/HypeProof Studio"
if [[ -d "$DATA_DIR" ]]; then
  ok "Data folder exists: $DATA_DIR (app has been launched at least once)"
else
  warn "Data folder not yet created — launch the app once, then re-run this check"
fi

# 8. hypeproof-chat extension bundled?
echo
echo "Checking hypeproof-chat is bundled..."
EXT_DIR=$(find "$APP/Contents/Resources/app" -maxdepth 3 -name "hypeproof-chat" -type d 2>/dev/null | head -1)
if [[ -n "$EXT_DIR" ]]; then
  ok "Extension directory present: $EXT_DIR"
  if [[ -f "$EXT_DIR/dist/extension.js" ]]; then
    ok "Extension bundle present (dist/extension.js)"
  else
    bad "Extension dir present but dist/extension.js MISSING"
  fi
  if [[ -f "$EXT_DIR/webview-ui/dist/index.html" ]]; then
    ok "Webview UI present"
  else
    bad "Webview UI MISSING"
  fi
else
  bad "hypeproof-chat extension NOT bundled into the .app"
fi

# 8b. Vendored Agent SDK JS shipped? (#282 W4b · #343 review)
# A PACKAGED build loads the Agent SDK via a variable-specifier dynamic import
# that esbuild never bundles; sdkCoach.loadSdk() therefore falls back to the
# vendored copy under dist/vendor/node_modules (see
# extensions/hypeproof-chat/src/sdkCoachHelpers.ts VENDORED_SDK_ENTRY_SUBPATH,
# written by scripts/inject-builtin-extensions.sh). If that vendor tree is
# absent the SDK import throws and the coach SILENTLY degrades to the proxy-only
# runtime — even on an SDK release. That silent proxy-only ship is the release
# defect #343 caught, so this is a hard gate for SDK-coach builds.
#
# Trigger (so pre-SDK / pure-vanilla builds never false-fail):
#   * REQUIRE_SDK_VENDOR=1        → always assert (explicit CI/release gate)
#   * else auto-detect: assert only when the bundled extension's package.json
#     declares the "@anthropic-ai/claude-agent-sdk" dependency (i.e. this build
#     is an SDK-coach build). A vanilla build (no hypeproof-chat) or a pre-SDK
#     extension (no such dep) is SKIPPED with an informational note.
echo
echo "Checking vendored Agent SDK JS (SDK-coach builds only)..."
SDK_DEP=""
if [[ -n "$EXT_DIR" && -f "$EXT_DIR/package.json" ]]; then
  # devDependencies, not dependencies: the packaged extension loads the SDK from
  # dist/vendor (#343), so a prod-dep declaration would make vscode-min-prepack's
  # `npm list --production` fail on the node_modules-less injected copy (#349).
  SDK_DEP=$(jq -r '(.dependencies["@anthropic-ai/claude-agent-sdk"] // .devDependencies["@anthropic-ai/claude-agent-sdk"]) // ""' "$EXT_DIR/package.json" 2>/dev/null || echo "")
fi
if [[ "${REQUIRE_SDK_VENDOR:-0}" == "1" || -n "$SDK_DEP" ]]; then
  if [[ "${REQUIRE_SDK_VENDOR:-0}" == "1" ]]; then
    SDK_TRIGGER="REQUIRE_SDK_VENDOR=1"
  else
    SDK_TRIGGER="extension declares @anthropic-ai/claude-agent-sdk"
  fi
  if [[ -z "$EXT_DIR" ]]; then
    bad "SDK vendor required ($SDK_TRIGGER) but hypeproof-chat is not bundled — cannot ship the SDK coach"
  else
    VENDOR_SDK_ENTRY="$EXT_DIR/dist/vendor/node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs"
    if [[ -f "$VENDOR_SDK_ENTRY" ]]; then
      ok "Vendored SDK entrypoint shipped (dist/vendor/.../claude-agent-sdk/sdk.mjs) [$SDK_TRIGGER]"
    else
      bad "Vendored SDK entrypoint MISSING at $VENDOR_SDK_ENTRY — packaged build will SILENTLY fall back to the proxy-only coach (#343) [$SDK_TRIGGER]"
    fi
    # The 229 MB per-platform native binary packages (claude-agent-sdk-<platform>)
    # must NEVER land in the shipped bundle — they reach students via the W4a seed
    # (scripts/seed-sdk-binary.sh); bundling them clobbers Anthropic's Developer-ID
    # signature. `find` (not a shell glob) so an empty match is safe under zsh too.
    # The release also publishes those packages as public seed assets
    # (claude-agent-sdk-<platform>-<version>.tgz, studio-public-sdk-seed); a
    # copy of one inside the extension is the same leak in another form.
    LEAKED_BIN=$( {
      find "$EXT_DIR/dist/vendor/node_modules/@anthropic-ai" -maxdepth 1 -type d -name 'claude-agent-sdk-*' 2>/dev/null
      find "$EXT_DIR" -type f -name 'claude-agent-sdk-*.tgz' 2>/dev/null
    } || true)
    if [[ -z "$LEAKED_BIN" ]]; then
      ok "No per-platform SDK binary package or native seed in the shipped extension"
    else
      bad "Per-platform SDK binary package(s) or native seed(s) inside the shipped extension (must be seeded, not bundled):"
      echo "$LEAKED_BIN" | sed 's/^/      /'
    fi
  fi
else
  warn "No SDK-coach vendor expected (bundled extension has no @anthropic-ai/claude-agent-sdk dep; set REQUIRE_SDK_VENDOR=1 to force) — skipping"
fi

# 8c. Pinned Chalk extension (config/chalk-release.json, C-4). ship=false: the app
# carries no Chalk. ship=true: the installed copy equals the verified vsix and the pinned version.
echo
echo "Checking the pinned Chalk extension..."
if CHALK_OUT="$(bash "$(dirname "${BASH_SOURCE[0]}")/check-chalk-release-installed.sh" "$APP" 2>&1)"; then
  ok "Pinned Chalk extension matches config/chalk-release.json"
else
  bad "Pinned Chalk extension check failed: ${CHALK_OUT}"
fi

# 9. builtInExtensions list should NOT contain us. hypeproof-chat ships by
# being copied into Resources/app/extensions; listing it in product.json makes
# VSCodium try a marketplace/GitHub download during build, which 404s.
if [[ -n "$PJSON" ]]; then
  BUILT_IN_HIT=$(jq -r '.builtInExtensions[]?.name // empty' "$PJSON" | grep -c "hypeproof" || true)
  if [[ "$BUILT_IN_HIT" -eq 0 ]]; then
    ok "Not listed in product.json.builtInExtensions (bundled via extensions/)"
  else
    bad "Unexpected product.json.builtInExtensions entry for hypeproof-chat"
  fi
fi

# 10. Icon is HPS (Mac .icns). Info.plist names the app's icon file. Beside it lie about 28 icons for file types,
# so the file is never searched for or guessed. plistlib, because PlistBuddy exists on macOS only.
ICON_FILE=$(python3 - "$APP/Contents/Info.plist" 2>/dev/null <<'PY'
import plistlib, sys
with open(sys.argv[1], "rb") as f:
    name = plistlib.load(f).get("CFBundleIconFile")
if not isinstance(name, str) or not name.strip() or "/" in name:
    sys.exit(1)
print(name if name.endswith(".icns") else name + ".icns")
PY
) || ICON_FILE=""
ICNS="$APP/Contents/Resources/$ICON_FILE"
SCRIPTS="$(dirname "${BASH_SOURCE[0]}")"
if [[ -z "$ICON_FILE" ]]; then
  bad "App icon unknown: Info.plist cannot be read or names no CFBundleIconFile"
elif [[ -f "$ICNS" ]]; then
  if cmp -s "$ICNS" "$SCRIPTS/../assets/brand/hp-studio-app.icns"; then ok "App icon is assets/brand/hp-studio-app.icns"
  else bad "App icon is not assets/brand/hp-studio-app.icns"; fi
  if ICON_STATE=$(python3 "$SCRIPTS/check-icns.py" "$ICNS"); then ok "App icon: $ICON_STATE"
  else bad "App icon cannot be shown by macOS: $ICON_STATE"; fi
else
  bad "App icon file missing: Contents/Resources/$ICON_FILE (CFBundleIconFile)"
fi

# 11. Webview inline-script CSP hash (#898). `pre/index.html` carries the SHA-256
# of its own inline script inside its own CSP meta tag. Patch the script, forget
# the hash, and Chromium refuses to execute it: the webview shell never builds its
# content iframe and the chat and start pages come up BLANK with nothing in the UI
# saying why.
#
# This is not hypothetical. Build run 34616771276 shipped exactly that — the build
# SUCCEEDED, this very script passed, the artifact was produced, and the blank
# screen only surfaced in device acceptance. A green gate meant nothing about
# whether the app starts.
echo
echo "11. Webview inline-script CSP hash"
CSP_CHECK="$(dirname "$0")/check-webview-csp-hash.py"
if [[ -f "$CSP_CHECK" ]]; then
  if python3 "$CSP_CHECK" --app "$APP" >/dev/null 2>&1; then
    ok "Webview CSP hash matches its inline script"
  else
    # Re-run visibly so the operator sees both hashes and the fix.
    python3 "$CSP_CHECK" --app "$APP" || true
    bad "Webview inline-script CSP hash mismatch — the app would start with blank webviews"
  fi
else
  warn "check-webview-csp-hash.py not found next to this script — CSP hash NOT verified"
fi

# 12. product.json core-file checksums. VS Code recomputes them at runtime and
# shows "Your installation appears to be corrupt" on a mismatch. Built-in
# extensions are not covered, so the repack fast path (scripts/repack-mac.sh)
# cannot break them; this check keeps that a measurement on both paths.
echo
echo "12. product.json core-file checksums"
SUM_CHECK="$(dirname "$0")/check-mac-checksums.mjs"
if [[ -f "$SUM_CHECK" ]]; then
  if SUM_OUT="$(node "$SUM_CHECK" "$APP" 2>&1)"; then
    ok "$SUM_OUT"
  else
    echo "$SUM_OUT" | sed 's/^/      /'
    bad "product.json checksums do not match the shipped core files (integrity warning at launch)"
  fi
else
  warn "check-mac-checksums.mjs not found next to this script — checksums NOT verified"
fi

echo
echo "Result: $PASS passed, $FAIL failed"
if (( FAIL > 0 )); then
  echo "verify-branding FAILED items:"
  for item in "${FAILED_ITEMS[@]}"; do echo "  - $item"; done
  # One annotation on the run summary page naming what failed (not the step before it).
  if [[ "${GITHUB_ACTIONS:-}" == "true" ]]; then
    SUMMARY="$(printf '%s; ' "${FAILED_ITEMS[@]}")"
    echo "::error title=verify-branding.sh failed ($FAIL item(s))::${SUMMARY%; }"
  fi
fi
exit $(( FAIL > 0 ? 1 : 0 ))
