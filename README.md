<p align="center">
  <img src=".github/assets/logo.svg" alt="HypeProof Studio" width="120" height="120">
</p>

<h1 align="center">HypeProof Studio</h1>

<p align="center">
  A VSCodium fork with a built-in AI coach — an IDE that teaches the human skills of working with AI models
</p>

<p align="center">
  <img alt="Platform" src="https://img.shields.io/badge/platform-macOS%20arm64%20%7C%20Windows%20x64-black">
  <img alt="Based on" src="https://img.shields.io/badge/based%20on-VSCodium-2F80ED">
  <img alt="License" src="https://img.shields.io/badge/license-MIT-green">
</p>

<p align="center">
  <img src=".github/assets/hero.png" alt="HypeProof Studio — the coach greets a young learner with starter ideas" width="860">
</p>

<p align="center">
  <a href="./METAPLAN.md">Build plan</a> ·
  <a href="./docs/seven-assets.md">7 AI Native Assets</a> ·
  <a href="./skills/README.md">Agent skills</a> ·
  <a href="./docs/INSTALL.md">Install (workshop)</a> ·
  <a href="./docs/COHORT-AUTHORING.md">Authoring cohorts</a> ·
  <a href="./DEV-GUIDE.md">Dev guide</a>
</p>

---

## What it is

HypeProof Studio is a desktop IDE — a [VSCodium](https://vscodium.com) fork — built
to teach the **7 AI Native Assets**: the human capabilities a person needs when building
with AI models. The product is not the editor; it is the **coach** living in the
chat panel. Every UX decision (welcome flow, suggestion chips, the "think again"
button, manual-approve modals) serves one or more of those assets.

Product philosophy is fixed in [docs/seven-assets.md](./docs/seven-assets.md) —
the single source of truth. `docs/essence-v0.1.md` is deprecated history.

## Features

| | |
|---|---|
| **A coach, not an autocomplete** — the learner names their coach and builds with it conversationally. | <img src=".github/assets/coach-naming.png" alt="Coach naming ritual" width="380"> |
| **Guided suggestion chips** — good vs. weak prompts are shown side by side so the learner *feels* the difference, not just hears it. | <img src=".github/assets/conversation.png" alt="A real conversation with follow-up chips" width="380"> |
| **"Think again" expansion** — short inputs get rolled back into the learner so they practice Intent clarity. | <img src=".github/assets/roll-input.png" alt="Roll-input expansion banner" width="380"> |
| **Per-cohort profiles** — each workshop session is one profile file: system prompt, model policy, UX copy. Adding a cohort is one file, zero code. | See [docs/COHORT-AUTHORING.md](./docs/COHORT-AUTHORING.md) |

## Roadmap: curriculum-connected classroom operation

**In development, not a released feature.** One instructor should be able to
configure a curriculum, see each learner's progress and help requests, and run
bounded remote actions with per-learner results. The three categories and their
distinct purposes are in the [existing roadmap](docs/plan/learning-agent-experience-epics.md#one-instructor-classroom).
After integrated acceptance, present this as **one main Features entry** with
curriculum authoring, live classroom communication and remote intervention as its
three capabilities. Keep incomplete capabilities in the roadmap; a merged PR or
local demo alone does not promote the whole entry to shipped.

## Architecture

```
HypeProof Studio.app  ──►  hypeproof-chat extension  ──►  HypeProof Worker  ──►  Anthropic
   (VSCodium fork)          (React webview panel)        (Cloudflare, OpenAI-      (Claude)
                                                          compatible, per-cohort
                                                          profiles, token auth)
```

The webview never calls a model directly — all calls go through the Worker, which
injects the cohort's system prompt and enforces the session window.

## Platform support

| Platform | Status | Notes |
|---|---|---|
| macOS arm64 | ✅ Primary | Built and tested locally |
| Windows x64 | ✅ Released | Built in GitHub Actions only (`build-windows.yml`); published with each `v*` release |
| Linux | ⬜ Not targeted | VSCodium base supports it; not a goal for v0.1 |

## Install

> This repository is private, so the installer is fetched with the GitHub CLI.
> First accept the `hypeproof` organization invitation, install `gh`, and run
> `gh auth login --hostname github.com` with the invited account. Class
> participants and invited Studio users without a GitHub invitation install at
> https://hypeproof-ai.xyz/studio/install instead, with their participation code
> or the install code from their Studio invite page. Full guide: [docs/INSTALL.md](./docs/INSTALL.md).

<details>
<summary>macOS</summary>

```bash
gh api repos/hypeproof/hypeproof-studio/contents/scripts/install.sh -H "Accept: application/vnd.github.raw" > /tmp/hps-bootstrap.sh && bash /tmp/hps-bootstrap.sh
```
</details>

<details>
<summary>Windows</summary>

```powershell
gh api repos/hypeproof/hypeproof-studio/contents/scripts/install.ps1 -H "Accept: application/vnd.github.raw" | Out-File "$env:TEMP/hps-bootstrap.ps1" -Encoding utf8; if ($LASTEXITCODE -eq 0) { powershell -NoProfile -ExecutionPolicy Bypass -File "$env:TEMP/hps-bootstrap.ps1"; "exit code: $LASTEXITCODE" } else { Write-Error "GitHub 로그인과 조직 초대 수락을 확인하세요." }
```
</details>

These are the two commands the member install page serves: `ONELINER_MAC` and
`ONELINER_WIN` in `web/src/lib/studio-install.ts` of `hypeproof/hypeprooflab`.
Change them there and here together.

Once installed, Studio updates itself in place — it checks GitHub Releases on
launch and applies the new build the next time you reopen the app. Found a bug
in the running Studio? Open the Command Palette → **HypeProof Chat: 문제
신고하기** to send it (with cohort + request ID) straight to the maintainers.

## Quickstart (contributors)

Needs Node 22.22.1 (the version `scripts/setup.sh` and `scripts/check-env.sh`
check for) and `gh auth login` with an account that can read
`hypeproof/hypeproof-service`.

```bash
git clone --recursive git@github.com:hypeproof/hypeproof-studio.git
cd hypeproof-studio
node scripts/bootstrap-service-packages.mjs  # authenticated gh access to private Service
npm ci
cp hypeproof-studio.env.example hypeproof-studio.env   # fill in secrets
cargo build --locked --release --manifest-path scripts/studio-quiet/Cargo.toml
bash scripts/dev-stack.sh                              # wrangler dev + roster + token
cd e2e && npm install && npm test                      # 13 e2e tests against the built app
```

Service development packages remain private. Bootstrap downloads the immutable
release assets pinned in `config/service-packages.json`, verifies SHA256, and stages
them only in ignored `.private-service-cache/`. Run bootstrap before installing any
consumer package. CI uses the existing `HYPEPROOF_READ_TOKEN` with Service contents
read access; missing access or mismatched bytes fail closed. Package source and
tarballs must not be committed to Studio or copied into its releases.

`npm run bootstrap:service` runs the same script. If you skip it, `npm ci` ends
in `npm error code ENOENT` on a `.private-service-cache/*.tgz` path and does not
mention the bootstrap. The cache belongs to one checkout, so a new clone or
worktree needs its own bootstrap.

Worker dev runs at `http://localhost:8787` (admin UI at `/`). Cloned without
`--recursive`? Run `git submodule update --init`.

## Build from source (macOS arm64)

A full build is **1–2 hours** and writes **10–20 GB**. Do not run it casually.

```bash
cd vscodium-base
source ../hypeproof-studio.env        # APP_NAME, BINARY_NAME, … (overrides utils.sh)
bash get_repo.sh && bash prepare_src.sh && bash prepare_vscode.sh
bash ../scripts/run-build.sh ../logs/build-$(date +%Y%m%d-%H%M%S).log
```

Output: `vscodium-base/VSCode-darwin-arm64/HypeProof Studio.app`. Full procedure
and failure modes: [.claude/rules/build-pipeline.md](.claude/rules/build-pipeline.md).

## Repo layout

| Path | What |
|---|---|
| `vscodium-base/` | **Submodule** → [`jayleekr/vscodium`](https://github.com/jayleekr/vscodium) `@hps/main`. Pointer is pinned — bump deliberately only ([policy](.claude/rules/build-pipeline.md)). Never edit upstream files; add a patch under `vscodium-base/patches/`. |
| `extensions/hypeproof-chat/` | The chat-panel extension (React webview). Bundled as a built-in extension by `scripts/inject-builtin-extensions.sh`. |
| `chalk/` | Chalk instructor surface, a separate Cloudflare Worker at `chalk.hypeproof-ai.xyz` (registered in `products.yaml`, layer `c`). |
| `proxy-poc/` | Python proxy from early iteration (superseded by the Worker). |
| `scripts/` | Build wrappers — `run-build.sh`, `dev-stack.sh`, `generate-platform-icons.sh`, `verify-branding.sh`. |
| `skills/` | Public Agent Skills and [current measurement guidance](./skills/README.md); HAIN7 is retained for historical replay only. |
| `e2e/` | Playwright suite driving the built `.app`. |
| `docs/` | INSTALL, COHORT-AUTHORING, 7 AI Native Assets, release guides. |
| `METAPLAN.md` | Phased build plan — the source of truth. Cross-reference by §N. |

There is no `worker/` directory here any more. The Worker behind
`api.hypeproof-ai.xyz` moved to `hypeproof/hypeproof-service` (private) in #1587.
Studio's tests and dev scripts use it through the pinned
`@hypeproof/service-testkit` package that the Quickstart bootstrap downloads.

## Upstream sync model

`VSCodium/vscodium` → `jayleekr/vscodium` (fork; `hps/main` carries brand patches)
→ submodule pointer bump in this repo (deliberate, reviewed) → tagged release.
Releases are automated (`build-mac.yml`, `build-windows.yml`, `mirror-release.yml`). Upstream sync is still manual; there is no upstream-sync workflow.

## Contributing

Most contributions start as a noticing while using the Studio. The full
contributor guide is **[DEV-GUIDE.md](./DEV-GUIDE.md)** — bilingual (KR/EN),
built to be run by Claude Code (*"follow DEV-GUIDE.md"*) through pre-built
harness. [CONTRIBUTING.md](./CONTRIBUTING.md) is the quick map; the team is in
[CONTRIBUTORS.md](./CONTRIBUTORS.md).

## License

MIT, inherited from VSCodium ([`vscodium-base/LICENSE`](./vscodium-base/LICENSE)).
A root `LICENSE` will be added before public release. VSCodium and VS Code are
MIT-licensed; attribution to both **must remain** in the About dialog — do not
strip it. Brand assets under `assets/brand/` and `.github/assets/` are
project-specific and not covered by the upstream license.
