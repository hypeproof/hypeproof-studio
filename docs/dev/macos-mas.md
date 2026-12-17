# Mac App Store signing (MAS v1)

The Mac App Store edition is the same `ai.hypeproof.studio` app with Electron's mas runtime,
under App Sandbox. MAS v1 is proxy only, with no purchases or unlock codes (Jay, 2026-12-11).
The signer stamps `LSApplicationCategoryType=public.app-category.education` in the
main bundle before the first signature, in both development and App Store modes,
to match the Education category selected for the store record.
The direct Developer ID download and its updater are unchanged: see
[macos-developer-id.md](./macos-developer-id.md). A passing
mocked test does not establish an Apple-signed build, App Review acceptance or a sandboxed launch.

## How the store package is made

`studio-mas-build.yml` (`tag` + `upload`) packages one **published** release.
`verify-unified-release.yml` starts it with `upload=true` right after it publishes a stable
release that has a Mac package, also when the mirror or the announcement could not be started.
An rc never starts it. If the start itself fails, the release stays published and the job shows a
warning: run the workflow by hand with that tag. A manual run also repeats a build, or checks a
release with `upload` off.
It does not rebuild VS Code or the extension: the direct download and the store edition
come from the same source commit.

| Step | What | Where |
|---|---|---|
| 1. Source | Download the release's notarized app and check it against its signing receipt (`macos-signing-receipt.mjs`). | `prepare` job |
| 2. Prepare | `mas-prepare.py` swaps in Electron's mas runtime and removes what MAS v1 does not ship. | `prepare` job |
| 3. Sandbox start | `mas-sandbox-smoke.mjs` signs ad hoc with the MAS entitlements, starts the app on the clean runner and requires the workbench and the chat panel. Against a stand-in Service on the runner (`mas-stand-in-service.mjs`, no production seat, no AI cost) it then starts free the way a new person does: the age question, a folder in the real open panel, a message, the AI consent, and a page saved in that folder. It quits, starts the app again, reads and writes the folder from the extension host, gets a second page, and asks for a terminal. Keeps screenshots, three App Store screenshots at 2880 x 1800 in `store-screenshots/` (the start page, the first saved page, the next day: the window drawn at 1440 x 900 points on a 2x screen, so they are of the package that is uploaded, and a missing one fails the step like any picture), the error notifications, the crash reports and the sandbox denials. `mas-sandbox-watch.mjs` watches all three starts until the process of the app has ended, so an error, a question or a terminal that closes again, or that a reload or a quit takes away, counts too. Every result goes through `mas-sandbox-gate.mjs`: see [What could not be checked](#what-could-not-be-checked). With `upload` set, an error notification, a crash report, a question about the empty folder just picked, a folder that is not stored or is lost after the relaunch, or a terminal fails the step; a free start that does not end in a saved page always fails it. | `prepare` job |
| 4. Sign | `macos-sign-mas.py` with Apple Distribution, from the bytes of step 2. | `store` job, main only, `apple-native-preview` |
| 5. Apple | `altool --validate-app`; then `--upload-app` only when `upload` is set. An rc can be validated, never uploaded. `mas-store-lane.py` takes Apple's banner as the verdict: exit 0, `VERIFY SUCCEEDED` or `UPLOAD SUCCEEDED`, no `FAILED` banner, and for an upload the `Delivery UUID`, which the receipt keeps (`delivery_uuid`). A stray `ERROR:` line in a run Apple accepted does not count: run 49998390680 printed one about a resume file and still delivered. | `store` job |

A release must be newer than #4704 (IPC socket patch) and #4712 (MAS feature gates); the
first one is v2026.1213.0. `mas-prepare.py` refuses an older app.

None of these steps is App Review acceptance. After an upload, Apple's processing, the
TestFlight acceptance on a Mac (sign-in, one AI turn that writes to a chosen folder) and the
submission are still separate.

### What could not be checked

`mas-sandbox-gate.mjs` lists the checks and is the only code that gives a result. Three rules:

1. **Could not look = fail.** A check passes only when the thing was observed in time and the observation says so.
   An error, no answer in time, an empty answer and a check that was not made show as `unknown` or `not made` in
   `smoke.json`, and fail the step with and without `upload`.
2. **Seen once = stays.** What speaks against a check, and every gap in the watch, is written down at that moment.
   The gate has no function that takes it back, and a later good look does not count against it.
3. **Watched until the exit.** What must not show (`WATCHED`) is watched in each of the three starts until the
   process of the app has ended. Only its exit code or signal ends a watch. `FINAL` checks are made after the last exit.
   No time is allowed in which nobody looks, apart from the known limits below. The app stops each new window and
   webview before its first line, and it goes on when the watch is in it. The connection to the app may end only when all its windows have closed and
   its process has ended, or is being ended by macOS. Everything else is a gap, however short: a window that was open
   before the watch, a page that was not watched from its first line, any other window of the app, because nobody knows
   what an error looks like in it, and a connection that ends earlier. One window of the web is not a window of the app:
   Studio opens the saved page for a moment in VS Code's browser, for its small picture. It counts as that only at one
   address per start, where Studio's server on this Mac gives `index.html` from the picked folder with nothing changed
   but its live-reload script, at the place where the server puts it.

"There is none" needs a proof that the look was possible:

| Check | Proof |
|---|---|
| No error notification | Each page reports what it shows, from its first line. VS Code numbers its windows from 1 on, so the number of the last one says whether a window came and went before the watch. Before each quit the check makes the app show one error, and the watch must see it. Then it opens VS Code's list of notifications, where an error is also when several came at once. The watch goes on while the app quits. |
| No question about the folder | The same watch runs in every chat page. It writes the question down first and then answers it, to see the rest. It must have seen the message box of the chat in both starts with a folder. The app can take the question away by itself, so a chat page that was not watched from its first line is a gap too. |
| No terminal | The watch looks for one all the time. In the third start the keys of New Terminal (Ctrl+Shift+\`, and no other key with them) must reach the window, and VS Code's own list of terminals is read then and before each quit. |
| The app ended by itself | `Cmd+Q` ended it in each start, with exit code 0. An app that had to be stopped with a signal fails. |
| The page after the relaunch | The second page was not there before the second message, and exactly one message and no second seat were asked for. |
| No crash report | The check crashes a `sleep` after the app has ended, and macOS must write a report for that one. It looks 60 seconds after the last exit, because the first report of the app took 24 seconds, and once more at the end. That last list decides, and the reports in it are kept; a list that cannot be made, also because the folder is gone again, fails. |
| No folder before the pick | macOS refused with `EPERM`. Another error is not the sandbox. No seat was asked for before the key that picks the folder. |
| No message before the consent | The question with its agree button was on screen, no message came before the key that agrees, and one came after it. |

Known limits, accepted on 2026-12-15 because a false pass here only uploads a build and App Review submission stays
manual (follow-up #4816):

- A window that the app stops reporting, and that closes before it answers the check once more, is not a gap.
- A window or webview that opens and closes before the app reports it, and that has no window number, leaves no trace.
- An error that VS Code puts only into the list of notifications of a window that reloads or closes before the quit is
  missed. The list is read only in the windows that are open at the quit.
- A short page whose watch was not acknowledged before it closed is not a gap.
- The picture of the saved page is accepted at its one address even when DevTools reports a fragment (`#…`) apart from it.
- A live-reload script of another shape, at the place where Studio's server puts it, is accepted in that page.
- The app's own code could report what the check looks for. The check is for an honest app, not one that forges.

To add a check, put its name into `CHECKS` and its faults into `mas-sandbox-gate.smoke.mjs`; that test fails
without them. A check for something that must not be there also goes into `WATCHED` or `FINAL`.

### What `mas-prepare.py` changes

- Electron Framework, the main executable and the four helpers become the mas runtime pinned
  in `config/mas-runtime.json` (same Electron version as the app, checked by SHA-256). Bump the
  pin together with the VS Code base; a version mismatch stops the step.
- Removed: `Squirrel`, `ReactiveObjC` and `Mantle` (self-updater), `Resources/app/bin`, the
  Agent SDK under `hypeproof-chat/dist/vendor`, and the built-in extensions that start a
  user-installed program, open a tunnel or sign in elsewhere (`REMOVED_EXTENSIONS`: Git and
  GitHub, npm/gulp/grunt/jake, the debuggers, tunnel forwarding, Microsoft sign-in, terminal
  suggestions). Chalk is left out too: class authoring runs a local agent, and stays in the
  direct download.
- `product.json`: no `extensionsGallery`, no tunnel keys, and `"hpsDistribution": "mas"`.
- `Info.plist`: `CFBundleVersion` is the workflow run number and attempt, so each upload is
  higher. Korean purpose strings replace Electron's generic ones. `ITSAppUsesNonExemptEncryption`
  is false, the same answer as the iOS app: HTTPS and system cryptography only.
- App icon: App Store Connect refuses a Mac app without an asset catalog that holds its icon
  (error 90546, studio-mas-build 49998390680). Apple's `altool --validate-app` did not catch it;
  the refusal came only while App Store Connect processed the upload. The step therefore needs
  macOS with Xcode. The source is the reviewed macOS master of the HP Studio mark,
  `docs/brand/hp-studio/hp-studio-app-icon-macos-1024.png` (`--app-icon` overrides it), and not the
  release's `.icns`: that file keeps its 256 to 1024 px images as JPEG 2000, which macOS 27 cannot
  decode (`iconutil` drops them and `sips` refuses them). So the store edition shows the new mark,
  like the iOS app, while the direct download keeps its icon until its own full build moves to the
  mark. `sips` draws every macOS slot (16 to 512 at 1x and 2x) from the master, and `actool` compiles
  them into `Contents/Resources/Assets.car` and `AppIcon.icns`. As in an Xcode build,
  `CFBundleIconFile` and `CFBundleIconName` both become `AppIcon`. `actool` exits 0 for an incomplete
  set, so the step reads the catalog back with `assetutil --info` and refuses one that lacks any of
  the ten renditions, up to 1024 px (512@2x). The receipt keeps both files' SHA-256, the master's
  SHA-256, the renditions and the two keys before the change (`asset_catalog`). The catalog is
  built before the app is touched, so a refusal leaves the app unchanged.
- Permissions: every file gets `a+r` and every directory `a+rx`, and the receipt lists each path it
  widened (`permissions_widened`). The package installs as root, so a file only its owner can
  read is unreadable to the user, and Apple refuses the package (error 90255; the extension's
  `package.json` was 0600 because `inject-builtin-extensions.sh` stamped it through `mktemp`).
  Others alone are not enough: widened to 0604, the root:wheel install left the group without
  read, and Apple refused it again (studio-mas-build 49960051602).
  No write bit is added, and setuid, setgid and sticky bits are left alone. The step ends by
  checking the whole app again, so the tree is verified before the sandbox smoke signs it and
  before the store signer.
- Before it reads or writes anything in the app, it walks the whole app without following a link.
  It refuses a symlink that is absolute or leaves the app, a symlink at or above a path it writes
  (`WRITTEN`), and a directory it cannot list: such a directory would hide its children from
  every check. Files it writes are opened with `O_NOFOLLOW`, and modes are never changed through
  a link.

The extension reads the stamp during activation. The stamped edition uses the proxy runtime and
refuses local agents, SDK seeding, CLI runners, self-update, purchases, unlock codes, pass
activation and curriculum publication. Account identity, entitlement reads and sign-out remain
available. The refusal also covers login/handoff completion, cached or restored pass tokens and
saved-purchase recovery; saved orders remain intact. A free download does not create an
entitlement or increase the existing Service limits. `npm run test:mas-distribution` in
`extensions/hypeproof-chat` covers these gates.

A full source build can stamp the same key with `HPS_DISTRIBUTION=mas` in
`scripts/apply-product-overrides.sh`; `direct` or unset removes it, any other value is rejected.

### VS Code core under App Sandbox

`scripts/patches/core/hps-mas-sandbox.patch` (REQ-STUDIO-MAS-CORE) changes the store edition
only. The direct download runs the same code and keeps VS Code's behavior.

- The login shell is not started to read its variables. Before the patch every start showed
  "Unable to resolve your shell environment".
- A folder picked in the open panel stays usable after a relaunch. The main process keeps the
  panel's security-scoped bookmark in `hpsFolderAccess.json` in the user data folder and starts
  access before the first window opens. The extension host and its child processes get the same
  access.
- No terminal. Its view, menu and commands are off, and so are "Open in Integrated Terminal" in the
  file list and Cmd+Shift+C. The extension host reports at every start that it can run processes;
  the patch ignores that report, and refuses to create a terminal.
- No extension install. An extension that did not come with the app stays off.

The patch is part of the Mac base key, so it ships with the next full base build. A release made
before that still shows the notification, and `upload` refuses it.

Known limits: a folder opened by drag and drop or from Finder, and a file saved outside an opened
folder, must be opened again after a relaunch. Task commands stay in the command palette, and
running a shell task ends in an error.

### How a person gets AI answers in the store edition

The store edition takes no participation code, pass or purchase, so the free start is its only way
into AI use (REQ-STUDIO-MAS-FREE-START).

1. The person answers the age question, which starts the free use. Later starts use the free start
   button.
2. The open panel asks for the work folder. Under App Sandbox the served `~/HypeProofTrial` is a
   hidden folder inside the app's container, and the panel also gives the app its access to the
   folder. Closing the panel claims nothing.
3. The free seat is claimed and the chat opens in that folder. A folder picked while it is empty,
   and still the same and empty when the entry ends, is the seat's own, so Studio does not ask again
   what the AI may do there. This counts only once it is stored; a refused save asks. A choice
   already stored for the folder is never replaced. A folder that has files asks once, without the
   sentences about programs and about another activity's folder.
   The folder is used again every day without asking. The daily refill never opens the panel by itself.
4. Every coach request goes to `POST /v1/chat/completions` with `x-hps-distribution: mas`. The
   Service answers a free seat on that route only with this header. Every other seat that needs the
   agent SDK is still refused there.

**Before the app is submitted**, the Service that reads this header (hypeproof-service#683) must be
deployed. Without it every message of the store edition ends in "지금은 이 앱에서 AI 답변을 받을 수 없어요".
Check it with one real message from the packaged app, not with the header alone.

Known limits: the Service accepts at most 200,000 bytes in one request of a free seat, so a pasted
picture of more than about 140 KB is refused with "붙여넣은 이미지가 너무 커요". When the Service closes
the free start (`invite_required`), the store edition has no way into AI use.

## What `scripts/release/macos-sign-mas.py release` does

1. Requires explicit SHA-1s, the Team ID, an isolated keychain and a provisioning profile.
   - App: **Apple Distribution**. Installer: **3rd Party Mac Developer Installer** or
     **Mac Installer Distribution**.
   - Developer ID, self-signed, Apple Development and another team's identities fail closed.
2. Requires the exact `product.json` stamp `"hpsDistribution": "mas"` in both
   development and App Store modes, before any tool call or bundle mutation. The
   app must already carry it together with the matching extension gates; the signer
   never relabels a direct build. This stamp check alone
   does not prove the packaged extension's version or runtime behavior.
   Refuses a bundle that is not mas-ready: `product.json` with `extensionsGallery`,
   any `Squirrel.framework`, or any entry in `Resources/app/bin` (ordinary CLI,
   tunnel, hidden/renamed launcher or symlink). That directory must be absent or
   empty and must not itself be a symlink. Both signing modes refuse these before
   any tool call or bundle mutation. `mas-prepare.py` removes these;
   the signer only checks. First of all, before it reads anything in the app, it
   walks the app without following a link. It refuses a directory it cannot list, a
   symlink that is absolute or leaves the app, a symlink at the `Info.plist` or
   profile it writes, and a file not every user can read (`a+r`) or a directory not every
   user can list (`a+rx`) (Apple 90255). It runs that walk again after signing, before
   `productbuild`.
3. Decodes the profile (`security cms -D`) and requires the team, the
   `<team>.ai.hypeproof.studio` application identifier, a future expiry and an App Store
   profile (no device list).
4. Stamps `ElectronTeamID` into `Info.plist` and embeds the profile as
   `Contents/embedded.provisionprofile` (mode 0644), both before the first signature.
   Steps 4 to 7 run under umask 022 (`install_umask`), whatever the caller's umask. The store
   lane sets 077 for its key files. Under it, codesign wrote every `_CodeSignature` file 0600,
   and studio-mas-build 49948415598 stopped at the after-signing check. The caller's umask is
   restored in a `finally`.
5. Signs every Mach-O inside-out with the macos-sign.py object list (never `--deep`):
   - main app: `macos-entitlements/mas/app.plist` plus the team-bound
     `com.apple.application-identifier`, `com.apple.developer.team-identifier` and
     `com.apple.security.application-groups`;
   - helper apps and other Mach-O executables: `mas/inherit.plist`;
   - frameworks, dylibs and `.node` modules: no entitlements;
   - a bundle's main executable (`Contents/MacOS/<CFBundleExecutable>`, or the bundle's name
     when that key is absent, as in the Electron helpers) is never signed alone. codesign
     stores the bundle's signature in that file, so its bundle signs it and it carries the
     bundle's file. Every `.app`/`.xpc`/`.appex` in the package, found by walking it rather than
     from the Mach-O list, must have a main executable that is a regular Mach-O file at that path;
     otherwise the signer refuses before signing.
6. Verifies each object's Team ID and authority, that **every executable** carries
   `com.apple.security.app-sandbox`, and that each object's entitlements read back exactly as
   the file its signature carries; then `codesign --verify --deep --strict`.
   `scripts/release/test/test_macos_sign_mas_codesign.py` runs that sign and check path with
   the real `codesign` and an ad-hoc identity on a tiny app. The prepare job runs it on macOS
   before any store signing.
7. `productbuild --component <app> /Applications --sign <installer>` and
   `pkgutil --check-signature`. Then `check_package` reads what the package itself records
   (`pkgutil --expand`, then `lsbom -p mugf` on the one Bom of each component the
   `Distribution` lists). Every row must hold an octal mode, a numeric uid and gid and a
   nonempty path, and the paths must be exactly `.` plus every path of the signed app.
   It refuses any entry without `a+r` (`a+rx` for a directory). The payload root `.` is
   exempt only at mode exactly 0, which is how productbuild records it. The receipt stores
   the row count as `package_entries_readable`. A permission defect fails here, on the
   artifact Apple receives, instead of at Apple validation.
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
Apple tools, plus the `mas-prepare.py` and `mas-store-lane.py` controls (the pr-ci step
runs this file). The three `test_mas*`/`test_macos_sign_mas.py` files can also run alone.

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
