#!/usr/bin/env bash
# Apply HypeProof Studio product.json overrides AFTER prepare_vscode.sh has run.
# Idempotent — safe to re-run.
#
# Usage (from repo root):
#   source ./hypeproof-studio.env
#   cd vscodium-base
#   bash prepare_vscode.sh
#   bash ../scripts/apply-product-overrides.sh
#   bash build.sh

set -euo pipefail

# Resolve target product.json (created by prepare_vscode.sh inside vscodium-base/vscode/)
PRODUCT_JSON="${PRODUCT_JSON:-vscode/product.json}"

if [[ ! -f "$PRODUCT_JSON" ]]; then
  echo "ERROR: $PRODUCT_JSON not found. Run prepare_vscode.sh first." >&2
  exit 1
fi

# All HPS_* env vars must be set (loaded from hypeproof-studio.env)
: "${HPS_NAME_SHORT:?source hypeproof-studio.env first}"
: "${HPS_NAME_LONG:?}"
: "${HPS_APPLICATION_NAME:?}"
: "${HPS_DATA_FOLDER_NAME:?}"
: "${HPS_DARWIN_BUNDLE_ID:?}"
: "${HPS_URL_PROTOCOL:?}"
: "${HPS_WIN32_DIR_NAME:?}"
: "${HPS_WIN32_NAME_VERSION:?}"
: "${HPS_WIN32_MUTEX_NAME:?}"
: "${HPS_WIN32_APP_USER_MODEL_ID:?}"
: "${HPS_WIN32_REG_VALUE_NAME:?}"

echo "Applying HypeProof Studio overrides to $PRODUCT_JSON"

# Resolve the release version (single source of truth — see resolve-version.sh).
# This must reach product.json (.version) AND the VS Code source package.json
# (drives Info.plist CFBundleShortVersionString + the About screen). Without it
# builds shipped an empty version, which made the in-app updater treat every
# install as out-of-date forever (#206).
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HPS_RESOLVED_VERSION="$(bash "$SCRIPT_DIR/resolve-version.sh")"
echo "  version = $HPS_RESOLVED_VERSION"
# NOTE: do NOT stamp .commit/.date here. VSCodium's build sets product.json.commit
# from $BUILD_SOURCEVERSION AFTER this hook runs, clobbering anything we write.
# A real commit is injected by exporting BUILD_SOURCEVERSION before build.sh
# (run-build.sh defaults it to the repo HEAD) — see resolve-version.sh / #206.

# linkProtectionTrustedDomains: the one-click publish opens https://github.com/login/device (the
# sign-in code page) and the published https://<login>.github.io/<repo>/ address. VSCodium trusts
# only open-vsx.org, so each open first asked "Do you want HypeProof Studio to open the external
# website?" in English (measured 2026-10-13 in the hands-on E2E, a participant-facing stop).
#
# del(...) (REQ-I25): the editor's upstream feedback and help links. prepare_vscode.sh sets them, so
# leaving them out here is not enough. Without an address the editor registers neither the menu nor the
# command-list entry; Studio has its own report form. The licence entry stays.
tmp=$(mktemp)
jq \
  --arg version             "$HPS_RESOLVED_VERSION" \
  --arg nameShort           "$HPS_NAME_SHORT" \
  --arg nameLong            "$HPS_NAME_LONG" \
  --arg applicationName     "$HPS_APPLICATION_NAME" \
  --arg dataFolderName      "$HPS_DATA_FOLDER_NAME" \
  --arg darwinBundleId      "$HPS_DARWIN_BUNDLE_ID" \
  --arg urlProtocol         "$HPS_URL_PROTOCOL" \
  --arg win32DirName        "$HPS_WIN32_DIR_NAME" \
  --arg win32NameVersion    "$HPS_WIN32_NAME_VERSION" \
  --arg win32MutexName      "$HPS_WIN32_MUTEX_NAME" \
  --arg win32AppUserModelId "$HPS_WIN32_APP_USER_MODEL_ID" \
  --arg win32RegValueName   "$HPS_WIN32_REG_VALUE_NAME" \
  '.version               = $version
   | .nameShort           = $nameShort
   | .nameLong             = $nameLong
   | .applicationName      = $applicationName
   | .dataFolderName       = $dataFolderName
   | .darwinBundleIdentifier = $darwinBundleId
   | .urlProtocol          = $urlProtocol
   | .win32DirName         = $win32DirName
   | .win32NameVersion     = $win32NameVersion
   | .win32MutexName       = $win32MutexName
   | .win32AppUserModelId  = $win32AppUserModelId
   | .win32RegValueName    = $win32RegValueName
   | .tunnelApplicationName = ($applicationName + "-tunnel")
   | .win32ShellNameShort  = $nameShort
   | .win32TunnelServiceMutex = ($applicationName + "-tunnelservice")
   | .win32TunnelMutex     = ($applicationName + "-tunnel")
   | .linuxIconName        = $applicationName
   | .licenseUrl           = "https://github.com/hypeproof/hypeproof-studio/blob/main/LICENSE"
   | del(.reportIssueUrl, .requestFeatureUrl, .documentationUrl, .introductoryVideosUrl, .tipsAndTricksUrl, .keyboardShortcutsUrlMac, .keyboardShortcutsUrlWin, .keyboardShortcutsUrlLinux)
   | .serverApplicationName = ($applicationName + "-server")
   | .serverDataFolderName  = ($dataFolderName + "-server")
   | .extensionEnabledApiProposals = ((.extensionEnabledApiProposals // {}) + {"hypeproof.hypeproof-chat": ["browser"]})
   | .linkProtectionTrustedDomains = (((.linkProtectionTrustedDomains // []) + ["https://github.com", "https://*.github.io"]) | unique)
  ' "$PRODUCT_JSON" > "$tmp"

mv "$tmp" "$PRODUCT_JSON"

# REQ-STUDIO-MAS-DISTRIBUTION: a Mac App Store build is stamped `hpsDistribution: "mas"`; the
# hypeproof-chat extension reads it (src/distribution.ts) and closes the surfaces MAS v1 does not
# ship. Direct builds remove the stamp, including when reusing a prior MAS product.json.
case "${HPS_DISTRIBUTION:-direct}" in
  direct)
    tmp=$(mktemp)
    jq 'del(.hpsDistribution)' "$PRODUCT_JSON" > "$tmp"
    mv "$tmp" "$PRODUCT_JSON"
    ;;
  mas)
    tmp=$(mktemp)
    jq '.hpsDistribution = "mas"' "$PRODUCT_JSON" > "$tmp"
    mv "$tmp" "$PRODUCT_JSON"
    echo "  distribution = mas"
    ;;
  *)
    echo "ERROR: HPS_DISTRIBUTION must be direct or mas (got '${HPS_DISTRIBUTION}')." >&2
    exit 1
    ;;
esac

# NOTE (#361): We deliberately do NOT stamp vscode/package.json .version here.
# That same field is the source of the runtime `vscode.version` API. Stamping it
# to the product version (0.1.x) made vscode.version return 0.1.x instead of the
# real VS Code engine version (1.116.x), so built-in extensions that semver-gate
# on it break — json-language-features fails to activate and JSON editing dies.
#
# CFBundleShortVersionString (the macOS surface this stamp was originally for) is
# now set directly on the built .app's Info.plist in the packaging step of
# .github/workflows/build-mac.yml, which keeps the product version (0.1.x)
# visible in Finder/Get Info WITHOUT corrupting vscode.version.
#
# product.json.version (0.1.x) is still stamped above — it drives the in-app
# updater and the #206 empty-version gate (verify-branding.sh), and is what the
# About screen shows as the product version.

echo "Done. Verify with:"
echo "  jq '.version, .commit, .nameShort, .applicationName, .darwinBundleIdentifier, .tunnelApplicationName, .linuxIconName, .linkProtectionTrustedDomains' $PRODUCT_JSON"
