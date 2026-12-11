# Mac App Store signing (MAS v1)

The Mac App Store edition is the same `ai.hypeproof.studio` app with Electron's mas runtime,
under App Sandbox. MAS v1 is proxy only, with no purchases or unlock codes (Jay, 2026-12-11).
The signer stamps `LSApplicationCategoryType=public.app-category.education` in the
main bundle before the first signature, in both development and App Store modes,
to match the Education category selected for the store record.
The direct Developer ID download and its updater are unchanged: see
[macos-developer-id.md](./macos-developer-id.md). This page covers only the signer. A passing
mocked test does not establish an Apple-signed build, App Review acceptance or a sandboxed launch.

## What `scripts/release/macos-sign-mas.py release` does

1. Requires explicit SHA-1s, the Team ID, an isolated keychain and a provisioning profile.
   - App: **Apple Distribution**. Installer: **3rd Party Mac Developer Installer** or
     **Mac Installer Distribution**.
   - Developer ID, self-signed, Apple Development and another team's identities fail closed.
2. Refuses a bundle that is not mas-ready: `product.json` with `extensionsGallery`,
   any `Squirrel.framework`, or `Resources/app/bin/*tunnel*`. The mas build removes these;
   the signer only checks.
3. Decodes the profile (`security cms -D`) and requires the team, the
   `<team>.ai.hypeproof.studio` application identifier, a future expiry and an App Store
   profile (no device list).
4. Stamps `ElectronTeamID` into `Info.plist` and embeds the profile as
   `Contents/embedded.provisionprofile`, both before the first signature.
5. Signs every Mach-O inside-out with the macos-sign.py object list (never `--deep`):
   - main app: `macos-entitlements/mas/app.plist` plus the team-bound
     `com.apple.application-identifier`, `com.apple.developer.team-identifier` and
     `com.apple.security.application-groups`;
   - helper apps and other Mach-O executables: `mas/inherit.plist`;
   - frameworks, dylibs and `.node` modules: no entitlements.
6. Verifies each object's Team ID and authority, and that **every executable** carries
   `com.apple.security.app-sandbox`; then `codesign --verify --deep --strict`.
7. `productbuild --component <app> /Applications --sign <installer>` and
   `pkgutil --check-signature`.
8. Writes the immutable receipt `HypeProof-Studio-mas-arm64.signing.json`
   (`hps-macos-mas-signing/v1`). `release_eligible` is always false until an App Store
   upload lane exists.

`--development` signs with **Apple Development** and a macOS App Development profile that lists
the test Mac, builds no package, and still writes a receipt (`mode: development`). Use it for a
signed launch test on a registered Mac.

## Entitlements

| File | Keys | Reason |
|---|---|---|
| `mas/app.plist` | app-sandbox, network.client, network.server, files.user-selected.read-write, files.bookmarks.app-scope, device.audio-input, cs.allow-jit | Configuration the W1 sandbox spike ran with (workbench, chat, sign-in, folder pick). |
| `mas/inherit.plist` | app-sandbox, inherit, cs.allow-jit | Helpers inherit the app's sandbox. |

Camera and Apple events from the direct build's `app.plist` are left out. The Developer ID
policy files in `macos-entitlements/*.plist` are not read by this signer, and the Developer ID
signer does not read `mas/`.

## Tests

`python3 scripts/release/test/test_macos_sign.py` runs both signers' controls with mocked
Apple tools (the pr-ci step runs this file). `test_macos_sign_mas.py` can also run alone.
