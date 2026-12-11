# Build pipeline rules

Loaded explicitly when build/CI work is in scope. Top-level [/CLAUDE.md](../../CLAUDE.md) has the hard rules.

## Approval policy

A full `build.sh` run is 1–2 hours and writes 10–20 GB. **Always confirm with the user before kicking it off.** Acceptable shortcuts:

- Re-running only `prepare_vscode.sh` after a patch/env tweak (fast, idempotent IF run via `scripts/run-build.sh` — see below).
- Re-running only `icons/build_icons.sh` after an SVG swap.

Both are safe to run without re-confirming each time inside the same task.

## Canonical entry point

Always launch builds via `scripts/run-build.sh <logfile>`. It:
1. Sources nvm (Node 22), cargo, `hypeproof-studio.env`
2. Runs `scripts/check-env.sh` before the long build, so missing fresh-machine dependencies fail fast
3. Restores `patches/00-update-disable.patch.yet` from git (the rename in `prepare_vscode.sh:148-150` is one-shot)
4. `git reset --hard && git clean -fdx` inside `vscodium-base/vscode/` to wipe any previously-applied patches + injected extension
5. Execs `bash build.sh` with logging

Skipping these resets makes the second build fail on `git apply` (patches already applied) or `mv .yet .patch` (.yet already renamed).

## Fresh macOS build prerequisites

Run `bash scripts/check-env.sh` before a first build. A clean machine needs:

```bash
brew install nvm jq gnu-sed libicns icoutils imagemagick librsvg python@3.11
nvm install 22.22.1
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
xcode-select --install
```

Required tools checked by `scripts/check-env.sh`: Node `22.22.1`, `python3.11`,
`cargo`/`rustc`, Xcode CLI tools, Homebrew, `jq`, `gsed`, `icns2png`,
`icotool`, ImageMagick `composite`, and `rsvg-convert`.

## How HypeProof Studio overrides reach the build

`build.sh` line 11 sources `prepare_vscode.sh`. We added a HypeProof hook **at the end** of `prepare_vscode.sh` (look for `--- HypeProof Studio overrides ---`) that does, in this order:

1. Run `scripts/apply-product-overrides.sh` → patches `vscode/product.json` with HPS values (nameShort, applicationName, bundle id, urlProtocol, dataFolderName, win32 keys) **and the release version** (`.version`/`.commit`/`.date`, plus `vscode/package.json` `.version` which drives Info.plist `CFBundleShortVersionString`). Version comes from `scripts/resolve-version.sh` — single source of truth: `$HPS_VERSION` (CI sets it from the git tag) → extension `package.json` fallback. An empty version made the in-app updater loop forever (#206), so `verify-branding.sh` now fails the build if `product.json.version` is empty/placeholder or disagrees with the bundled extension.
2. Copy pre-built `extensions/hypeproof-chat/` (dist + webview-ui/dist + media + package.json) into `vscode/extensions/hypeproof-chat/`
3. Leave `product.json.builtInExtensions` untouched. Listing the extension there triggers marketplace/GitHub download during build; a folder under `extensions/` is bundled automatically.

**Prerequisite**: `extensions/hypeproof-chat/dist/extension.js` and `extensions/hypeproof-chat/webview-ui/dist/index.html` must exist before the build starts. Run `npm run build` inside `extensions/hypeproof-chat/` (or `scripts/inject-builtin-extensions.sh` which does both build + inject) before any `scripts/run-build.sh` invocation that wants the extension included.

## Required env vars (must be in `hypeproof-studio.env`)

Discovered during Phase 1: missing any of these causes silent or confusing failures.

| Var | Why |
|---|---|
| `VSCODE_QUALITY=stable` | `get_repo.sh` and `prepare_vscode.sh` both branch on this. Empty → wrong API URL |
| `CI_BUILD=no` | Skip the git safe.directory tweak that's only valid in GH Actions |
| `OS_NAME=osx` | Picks the Mac code path in `prepare_vscode.sh` Linux/Win-specific sed blocks |
| `VSCODE_ARCH=arm64` | Mac dev target |
| `SHOULD_BUILD=yes` | Otherwise the build is a no-op |
| `SHOULD_BUILD_REH=no` | Skip remote-extension-host build (saves ~15 min) |
| `DISABLE_UPDATE=yes` | Disables in-app updater (we don't ship an update server for v0.1) |

## Icon generation flow

`vscodium-base/icons/build_icons.sh` does two things:
1. For Mac: rasterizes our `icons/stable/codium_*.svg` files into `src/stable/resources/darwin/code.icns`
2. For Linux/Win/server: **downloads VSCodium-flavored icons** from `raw.githubusercontent.com/VSCodium/icons` via wget unless the target files already exist

**Current state:** the fork (`jayleekr/vscodium@hps/main`) ships **pre-generated HypeProof-branded platform icons committed under `src/stable/resources/{darwin,win32,linux,server}/`** (`code.icns`, `code.ico`, `code.png`, `favicon.ico` — the "HP" logo, committed in the brand-assets commit). So `build_icons.sh`'s existence checks short-circuit both the darwin rasterize and the Linux/Win/server download paths, and **neither `build-mac.yml` nor `build-windows.yml` runs `generate-platform-icons.sh`** — branding is already correct from the committed icons. This is why CI needs no `rsvg-convert`/ImageMagick for icons.

**HP Studio app icon (2026-12-11, REQ-J6):** `stamp-mac-app.sh` calls `scripts/stamp-mac-icon.sh`, so both Mac paths (full build and repack of an older cached base) ship `assets/app-icon/hp-studio.icns`. `scripts/install-app-icon.sh` copies `assets/app-icon/` over the committed fork icons before `build_icons.sh` in `build-all.sh`; `build-windows.yml` does not call it yet, so Windows still ships the old icon. To change the app icon, replace the files in `assets/app-icon/`; do not edit the fork copies.

`scripts/generate-platform-icons.sh` is now a **refresh tool**: run it (after `install-brand-assets.sh`, before `build_icons.sh`) only when the brand SVG changes and you need to regenerate + re-commit the platform rasters. It requires `rsvg-convert` (librsvg) + ImageMagick locally. It is no longer a required build step.

## Common failure modes (from real Phase 1 run)

| Symptom | Root cause | Fix |
|---|---|---|
| `prepare_src.sh: line 11: checksum: command not found` | `~/.npmrc` has `prefix=` that breaks nvm globals | Cosmetic. Source archives still build. Ignore for local builds |
| `mv: ../patches/00-update-disable.patch.yet: No such file or directory` | Second build with stale rename | `run-build.sh` restores from git |
| `error: patch failed: build/gulpfile.vscode.ts` | Patches already applied to `vscode/` | `run-build.sh` resets via `git clean -fdx` |
| `nvm: command not found` or `N/A: version "v22.22.1"` | Missing nvm or exact Node pin | `brew install nvm && nvm install 22.22.1` |
| `cargo: command not found` / `rustc: command not found` | Missing Rust toolchain | `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \| sh` |
| `icns2png could not be found` | Missing libicns | `brew install libicns` |
| `icotool could not be found` | Missing icoutils | `brew install icoutils` |
| `composite could not be found` | Missing ImageMagick | `brew install imagemagick` |
| `rsvg-convert could not be found` | Missing librsvg | `brew install librsvg` |
| Build silently uses VSCodium icons | `build_icons.sh` skipped regeneration because files exist | Delete `src/stable/resources/*/code.{icns,png,ico}` before re-running |
| `Request https://api.github.com/repos/.../releases/tags/v0.1.0 failed with status code: 404` during `bundle-marketplace-extensions-build` | Extension listed in `product.json.builtInExtensions` triggers a marketplace/GH download. The download target doesn't exist (no release yet) | Don't list bundled extensions in `builtInExtensions`. Place them in `vscode/extensions/` only — VSCodium picks them up automatically as built-ins (same as `git`, `npm`, etc.) |
| `npm error ELSPROBLEMS / missing: <pkg>, required by hypeproof-chat` during `vscode-min-prepack` (#349, killed the v0.1.17 tag builds) | The injected extension ships pre-built with NO `node_modules`, but its `package.json` declared a runtime `dependencies` entry — `npm list --production` then fails on the copy | Runtime deps of hypeproof-chat must live in `devDependencies`; the packaged build loads them from `dist/vendor` (#343). Never add a `dependencies` entry to the extension |

## Per-release Mac installer

Every published release carries `install-mac.sh` and `HypeProof-<tag>-Test-Kit.zip`,
rendered by `scripts/release/install-kit.mjs` in `verify-unified-release.yml` from
`scripts/release/templates/`. Edit the templates, not a generated copy. The installer must
keep reusing `scripts/seed-sdk-binary.sh` for the SDK seed; never inline seeding. Details:
`docs/dev/fast-mac-release.md` "Per-release Mac installer and Test Kit".

Windows releases also carry `update-windows.cmd` (template `update-windows.cmd`, pinned to the
tag and the accepted `HypeProof.StudioUserSetup-x64-*.exe` SHA-256). Notes carry both commands
between `hps-install-mac:v1` / `hps-install-windows:v1` markers; the publish step runs
`install-kit.mjs check` and refuses a release whose platforms lack them.

## Restarting a stuck/failed build

```bash
pkill -f "bash build.sh"
sleep 2
pkill -9 -f "bash build.sh" || true
bash scripts/run-build.sh logs/build-$(date +%Y%m%d-%H%M%S).log
```

`run-build.sh`'s reset step makes restart idempotent.

## Post-build verification (mandatory)

After every successful `run-build.sh`, run `bash scripts/verify-branding.sh`.
Non-zero exit blocks release. Covers epic #89 REQ-J1·J2·J3·J4: display name,
bundle id, data folder, and "VSCodium/codium" leakage outside legal
attribution. The script is also the canonical answer to "is this build
ready to publish?" — never `gh release create` from a build that didn't
pass it.

In CI this runs as the "Verify branding + vendored SDK" step in
`build-mac.yml` with `REQUIRE_SDK_VENDOR=1` (added with #349; there is no
`SKIP_DATA_FOLDER` knob — the data-folder check is warn-only and safe
without a launch).

### Vendored Agent SDK JS assertion (SDK-coach builds)

`verify-branding.sh` also asserts that the vendored Agent SDK JS actually
shipped inside the built app (#282 W4b, added after the #343 review). A packaged
build loads `sdk.mjs` through a variable-specifier dynamic import that esbuild
never bundles, so `sdkCoach.loadSdk()` falls back to
`dist/vendor/node_modules` (see `sdkCoachHelpers.ts`
`VENDORED_SDK_ENTRY_SUBPATH`, written by `scripts/inject-builtin-extensions.sh`).
If that vendor tree is missing, the SDK import throws and the coach **silently**
degrades to the proxy-only runtime — a non-canonical, proxy-only ship even on an
SDK release. The check makes that a hard failure. It asserts:

1. `Contents/Resources/app/extensions/hypeproof-chat/dist/vendor/node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs` exists, and
2. no `claude-agent-sdk-<platform>` (229 MB native binary) package leaked into the shipped vendor tree — those reach students via the W4a seed (`scripts/seed-sdk-binary.sh`), never the app bundle.

**Trigger** (so pre-SDK / pure-vanilla builds never false-fail):

- `REQUIRE_SDK_VENDOR=1` → always assert (explicit CI/release gate for the SDK build).
- Otherwise auto-detect: assert only when the **bundled** extension's
  `package.json` declares the `@anthropic-ai/claude-agent-sdk` dependency —
  in `dependencies` OR `devDependencies` (i.e. this build is an SDK-coach
  build). A vanilla build (no `hypeproof-chat`) or a pre-SDK extension (no
  such dep) is skipped with an informational note.

`build-mac.yml` sets `REQUIRE_SDK_VENDOR=1` on its verify step (#349) so a
build that forgot to vendor the SDK fails the gate rather than shipping
proxy-only.

**Dep placement rule (#349)**: the SDK must stay in the extension's
`devDependencies`, never `dependencies` — the injected copy has no
`node_modules`, and a declared prod dep makes `vscode-min-prepack`'s
`npm list --production` hard-fail the whole build (see failure-mode table).

## Phase-aware behavior

- **Phase 0–1**: vanilla build first. Do not introduce branding overrides yet.
- **Phase 2+**: `hypeproof-studio.env` must be sourced before any `prepare_*` or `build.sh` call.
- **Phase 5**: bundling `hypeproof-chat` as built-in needs the extension folder injected into VS Code source during `prepare_vscode.sh`. Do not add a `product.json.builtInExtensions` entry.

## Studio-owned core patches (`scripts/patches/core/`)

A VS Code core change that ships with a Studio change (for example the quit guard,
REQ-STUDIO-QUIT-GUARD) lives here instead of in the fork, so it is reviewed in the same PR.
`scripts/stage-core-patches.sh` copies each `*.patch` to `vscodium-base/patches/user/99-*`;
`run-build.sh` and both build workflows call it before `prepare_vscode.sh`. The patch is
generated: edit `scripts/patches/core/src/` or the hooks in `build_quit_guard_patch.py`, then
`python3 scripts/patches/core/build_quit_guard_patch.py vscodium-base/vscode`.

## Adding a new patch

1. Make the change against the unpacked `vscode/` tree.
2. `cd vscode && git diff > ../patches/NN-<topic>.patch` (NN = next free prefix).
3. Verify it applies cleanly: `cd vscode && git apply --check ../patches/NN-<topic>.patch`.
4. Document the patch's purpose in a one-line header comment inside the file.

## Fast Mac repack (CI release path, 2026-10-19)

`build-mac.yml` skips the 1–2 h VS Code build when the base is unchanged and only
rebuilds `extensions/hypeproof-chat`. Details and operator commands:
[docs/dev/fast-mac-release.md](../../docs/dev/fast-mac-release.md).

- **Base key** = `scripts/mac-base-key.sh`: git objects of the `vscodium-base` pin,
  `hypeproof-studio.env.example`, `apply-product-overrides.sh`, `install-brand-assets.sh`,
  `run-build.sh`, `stage-core-patches.sh`, `scripts/patches/core/`, `assets/brand/`, plus
  `MAC_BASE_EPOCH`. **Bump `MAC_BASE_EPOCH`** when a
  `build-mac.yml` change alters the base (runner, Node pin, env block, brew deps). Add a
  path to `INPUTS` when a new file starts shaping the base app.
- **Base source**: Actions cache (unsigned full-build output, saved by the full path) →
  else a published release with the same key (downloaded, signature stripped) → else full.
  Cache entries saved on a tag are visible to that tag only; seed from `main` with
  `full_build=true`.
- **Shared, not duplicated**: `repack-mac.sh` reuses `inject-builtin-extensions.sh`
  (`VSCODE_TREE` pointed at the app) and `stamp-mac-app.sh`; sign, verify-branding,
  package and upload are the same workflow steps for both paths.
- **Checksums**: product.json `checksums` cover only `out/vs/**` core files, never
  built-in extensions; `check-mac-checksums.mjs` (verify-branding check 12) proves it per build.
- **Not rewritten**: `CFBundleVersion` and product.json `.date` are base properties; the
  full path never changes them per release either.
- **Notarization**: none exists in either path today (ad-hoc or self-signed only).
- `full_build=true` on dispatch forces the full path.

## Release platforms (Mac only since 2026-10-19)

`config/release-platforms.json` decides which builders release-cut dispatches and which
packages acceptance, publish and mirror require (read at the release's own commit; absent
→ both). `build-windows.yml` is dispatch-only: no `v*` tag trigger.

## Submodule (`vscodium-base`) bump policy

`vscodium-base` is a submodule → `jayleekr/vscodium` `@hps/main`. **Policy: pin + deliberate bump.** The main repo does NOT auto-follow fork HEAD.

Bump the pointer (its own reviewed commit in the main repo) **only when**:
1. An upstream VSCodium sync has been merged into fork `hps/main` **and a build passed**, or
2. A brand/icon/patch/`prepare_vscode.sh`-hook change in the fork is required by a main-repo change.

Rules:
- Day-to-day work (`worker/`, `extensions/`, profiles, scripts) lives in the **main repo** and never bumps the submodule. Most commits leave the pointer untouched — that is expected, not a mistake.
- A bump is a standalone commit: `chore: bump vscodium-base → <short-sha> (<why>)`. Never fold a bump into an unrelated feature commit.
- Never `git add vscodium-base` reflexively. Stage it only when intentionally bumping.
- Reproducibility is the point: builds are 1–2 h; a silent pointer move would change everyone's build.
- Phase 6 (not built): automate step 1 — cron merges upstream into the fork, opens a **PR** in this repo bumping the pointer; a human + a green build gate before merge. The placeholder `upstream-sync.yml` was removed on 2026-12-03.

## CI (Phase 6)

Windows build runs in GitHub Actions only. Local Windows reproduction is out of scope. The workflow file is `.github/workflows/build-windows.yml`; since 2026-10-19 it runs only on `workflow_dispatch` (see "Release platforms" above).

## Bundled Korean shell (CGP-SHELL-R-006)

`hps-korean-shell.patch` selects packaged `out/nls.messages.ko.json` independent
of the OS and user language packs. `scripts/patches/core/korean/install.mjs`
generates it from the build's own NLS keys/messages and vendored translations.
`stamp-mac-app.sh` (full and repack) and Windows packaging run it before signing
or archive creation. Missing native translations fail packaging. The entire
`core/` tree is already in the Mac base key, so changing translations or the
startup patch invalidates reuse of older shell bases. Development with
`VSCODE_DEV` retains the upstream loader; this does not claim localized dev-shell
source runs. No release or full shell build is performed by the row's unit tests.
