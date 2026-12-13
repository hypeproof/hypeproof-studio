# Mac App Store signing (MAS v1)

The Mac App Store edition is the same `ai.hypeproof.studio` app with Electron's mas runtime,
under App Sandbox. MAS v1 is proxy only, with no purchases or unlock codes (Jay, 2026-12-11).
The signer stamps `LSApplicationCategoryType=public.app-category.education` in the
main bundle before the first signature, in both development and App Store modes,
to match the Education category selected for the store record.
The direct Developer ID download and its updater are unchanged: see
[macos-developer-id.md](./macos-developer-id.md). This page covers only the signer. A passing
mocked test does not establish an Apple-signed build, App Review acceptance or a sandboxed launch.

## Prepare the distribution gates

Before packaging the MAS edition, run the existing product override step with
`HPS_DISTRIBUTION=mas`. It writes `"hpsDistribution": "mas"` into the target
`product.json`; the extension reads that stamp during activation. Selecting
`direct` or leaving the variable unset removes an earlier MAS stamp when reusing
the same build tree. Any other build value is rejected.

The stamped edition uses the proxy runtime and refuses local agents, SDK seeding,
CLI runners, self-update, purchases, unlock codes, pass activation and curriculum
publication. Account identity, entitlement reads and sign-out remain available.
The refusal also covers login/handoff completion, cached or restored pass tokens
and saved-purchase recovery; saved orders remain intact. A free download does not
create an entitlement or increase the existing Service limits.

Run `npm run test:mas-distribution` in `extensions/hypeproof-chat` for the configured
stamp and gate controls. Account/purchase smoke tests cover the host and API
boundaries separately. These source tests do not establish the signed bundle's
packaged extension identity, sandbox runtime behavior or App Store acceptance.
The build must package the matching extension source before signing.

## What `scripts/release/macos-sign-mas.py release` does

1. Requires explicit SHA-1s, the Team ID, an isolated keychain and a provisioning profile.
   - App: **Apple Distribution**. Installer: **3rd Party Mac Developer Installer** or
     **Mac Installer Distribution**.
   - Developer ID, self-signed, Apple Development and another team's identities fail closed.
2. Requires the exact `product.json` stamp `"hpsDistribution": "mas"` in both
   development and App Store modes, before any tool call or bundle mutation. The
   build must stamp it through `HPS_DISTRIBUTION=mas` and include the corresponding
   extension gates; the signer never relabels a direct build. This stamp check alone
   does not prove the packaged extension's version or runtime behavior.
   Refuses a bundle that is not mas-ready: `product.json` with `extensionsGallery`,
   any `Squirrel.framework`, or any entry in `Resources/app/bin` (ordinary CLI,
   tunnel, hidden/renamed launcher or symlink). That directory must be absent or
   empty and must not itself be a symlink. Both signing modes refuse these before
   any tool call or bundle mutation. The mas build removes these;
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

## Verify protected CI inputs

The manual `Desktop MAS signing input probe` workflow (`studio-mas-inputs.yml`) runs
only from `main` in the existing `apple-native-preview` environment. It performs
no application build, signing, upload, TestFlight assignment or review submission.
It does not modify the existing native TestFlight workflow or environment rules.

It checks both expected private-key identities in a unique temporary keychain,
then reads Desktop profile `LK82D7U3G4` through the existing ASC identity. It checks
the exact provision profile hash, Desktop bundle/team, store distribution kind,
expiry and Distribution certificate binding. The profile is fetched into the
private temporary directory; no additional profile secret is needed.

Only `mas-input-probe.json` is retained, containing result booleans, public source
and run identifiers, and cleanup results. Private certificates, keys, passwords,
tokens and raw API responses are not printed or uploaded. The private directory
and its keychain are removed in `finally`, including when input checks fail.
A renewed profile or certificate intentionally fails the pinned checks until a
reviewed change updates the expected public identifiers and hashes.

A passing input receipt proves only CI access and consistency of these inputs.
MAS package signing, sandbox runtime acceptance and store upload remain separate
gates. Run the workflow once after its independently reviewed main merge, then
inspect the actual receipt and both cleanup booleans before marking inputs ready.


## Initial store listing settings (2026-12-12)

Under Jay's G5 delegation, the store owner selected the following settings for
HP Studio Desktop (`ai.hypeproof.studio`, App Store Connect app `6845836417`):

- Free download, with South Korea (`KOR`) as the pricing base territory.
- Initial availability in South Korea only; do not automatically add new territories.
- Keep `AFTER_APPROVAL`, the existing release policy selected by Jay.
- Keep the existing proxy-only, no-purchases/no-unlock-code MAS scope. A free
  download does not promise unlimited AI use; existing Service access limits apply.

This supports the Korean-first initial offering without adding a payment flow.
These settings configure the draft store record. They do not submit the app,
prove signed sandbox runtime acceptance, or publish a release. Expanding territory
availability is a separate future product choice.

Content-rights ownership, the correct copyright holder and the accuracy/publication
of privacy declarations require factual evidence. Product-choice delegation does
not establish those facts. Actual signing-input verification, signed-app acceptance
and the App Store review gates remain required. Tracked by #4744.


## Korean draft listing text (2026-12-13)

Under G5-STORE-2 (#4760), complete the previously empty Korean description,
keywords and subtitle in the editable Desktop store record. The copy describes
the existing goal/request/result workflow, asking questions, inspecting files
and reviewing the result. It states the internet requirement, existing
account/class Service limits, and the absence of pass purchases or code
activation in the MAS edition. It makes no unlimited-use, local-agent,
learning-effectiveness or current-availability claim.

The subtitle describes an AI-assisted space for making and checking work;
keywords cover goals, questions, projects, drafts, files, review, learning and
work records. This is draft listing preparation, not publication or signed
MAS acceptance. Verify these descriptions against the actual signed package
before submission. The price, territories and release policy remain as above.

The read-only submission check still separately requires a build, screenshots,
an accurate age-rating questionnaire, content-rights and copyright facts, and
privacy publication evidence. These listing fields do not satisfy those gates.

API readback on 2026-12-13 matched all three fields exactly; the missing-copy
checks cleared. The draft still has five blocking readiness findings: content
rights, build, screenshots, age-rating answers and copyright. No submission or
release was performed. Retained copy SHA256: `f859d212d0e5428a0851179bb4b56a147de08d4ec3716ea9e804ddf5b8a8a8a7`.
