#!/usr/bin/env bash
# Build and verify the Google Play bundle (signed AAB) of HP Studio for Android.
#
#   android-release.sh --version-code N                 # sign with the upload key from the environment
#   android-release.sh --version-code N --throwaway-key  # CI check: sign with a key made for this run only
#
# Upload key (never in git): HPS_UPLOAD_KEYSTORE (path), HPS_UPLOAD_KEYSTORE_PASSWORD,
# HPS_UPLOAD_KEY_ALIAS, HPS_UPLOAD_KEY_PASSWORD. HPS_UPLOAD_CERT_SHA256, when set, is the
# certificate the bundle must carry. BUNDLETOOL is the bundletool jar.
# Output: evidence/android-release/ with the AAB, the verification log and release.json.
set -euo pipefail
native_root="$(cd "$(dirname "$0")/.." && pwd)"
out="$native_root/evidence/android-release"
version_code=""
throwaway=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --version-code) version_code="${2:-}"; shift 2 ;;
    --throwaway-key) throwaway=1; shift ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done
if [[ ! "$version_code" =~ ^[1-9][0-9]{0,9}$ ]]; then echo 'Pass --version-code N (a positive integer).' >&2; exit 2; fi
if [[ -z "${BUNDLETOOL:-}" || ! -s "$BUNDLETOOL" ]]; then echo 'Set BUNDLETOOL to the bundletool jar.' >&2; exit 2; fi
if [[ -e "$out" ]]; then echo "Refusing to reuse $out; remove it first." >&2; exit 2; fi
mkdir -p "$out"

scratch="$(mktemp -d)"
cleanup() { rm -rf "$scratch"; }
trap cleanup EXIT
if [[ "$throwaway" == 1 ]]; then
  # A key made for this run only, so CI proves the signing path without the real upload key.
  export HPS_UPLOAD_KEYSTORE="$scratch/throwaway.p12" HPS_UPLOAD_KEY_ALIAS=throwaway
  HPS_UPLOAD_KEYSTORE_PASSWORD="$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')"
  export HPS_UPLOAD_KEYSTORE_PASSWORD HPS_UPLOAD_KEY_PASSWORD="$HPS_UPLOAD_KEYSTORE_PASSWORD"
  keytool -genkeypair -storetype PKCS12 -keystore "$HPS_UPLOAD_KEYSTORE" -storepass:env HPS_UPLOAD_KEYSTORE_PASSWORD \
    -alias "$HPS_UPLOAD_KEY_ALIAS" -keyalg RSA -keysize 2048 -validity 2 -dname 'CN=HP Studio CI throwaway' > /dev/null 2>&1
  unset HPS_UPLOAD_CERT_SHA256
fi
for name in HPS_UPLOAD_KEYSTORE HPS_UPLOAD_KEYSTORE_PASSWORD HPS_UPLOAD_KEY_ALIAS HPS_UPLOAD_KEY_PASSWORD; do
  if [[ -z "${!name:-}" ]]; then echo "$name is not set; the bundle would be unsigned." >&2; exit 2; fi
done
if [[ ! -s "$HPS_UPLOAD_KEYSTORE" ]]; then echo 'HPS_UPLOAD_KEYSTORE does not name a file.' >&2; exit 2; fi

cd "$native_root/android"
gradle --no-daemon --max-workers=2 --console=plain -PhpsVersionCode="$version_code" :app:bundleRelease > "$out/build.log" 2>&1
cp app/build/outputs/bundle/release/app-release.aab "$out/hp-studio-$version_code.aab"
args=(--aab "$out/hp-studio-$version_code.aab" --bundletool "$BUNDLETOOL" --version-code "$version_code"
      --keystore "$HPS_UPLOAD_KEYSTORE" --work "$scratch" --output "$out/release.json")
if [[ -n "${HPS_UPLOAD_CERT_SHA256:-}" ]]; then args+=(--cert-sha256 "$HPS_UPLOAD_CERT_SHA256"); fi
if [[ "$throwaway" == 1 ]]; then args+=(--throwaway-key); fi
python3 "$native_root/scripts/android-release-verify.py" "${args[@]}" 2>&1 | tee "$out/verify.log"
