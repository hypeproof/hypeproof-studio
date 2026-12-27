# Isolated Studio development (macOS arm64 and Windows)

This opt-in tool builds the current checkout's chat extension and webview into a
separate copy of the installed app. It does not change install/update/release CI,
production Service, lessons, or `/Applications/HypeProof Studio.app`.

## First run

Prerequisites: official Studio installed, Python 3.10+, and Node/npm compatible
with the checked-in lockfiles. macOS requires arm64 and `codesign`; Windows uses
the installed Windows shell. No full VSCodium rebuild or new release download.

```sh
npm --prefix extensions/hypeproof-chat ci
npm --prefix extensions/hypeproof-chat/webview-ui ci
python3 scripts/studio-dev.py --provider claude run
```

After dependencies are installed, double-click `scripts/Studio Dev.command`.
The default state directory is outside the repo under
`~/Library/Application Support/HypeProof Studio Development/<checkout hash>`.
Its `user-data`, `extensions`, `workspace`, logs and app backups are separate.
Use the launcher; opening the `.app` directly in Finder uses a different default
profile and does not receive the launcher's settings or isolated token path.
The Dev app's version is the extension `package.json` value, so the signed-out start
page's free start is refused as an unsupported version; review free start in a release
or rc build. Every `run` prints a `NOTE:` line about this (#4957).

### Windows

Install and log in to the selected Claude Code or Codex CLI, then run in PowerShell:

```powershell
npm --prefix extensions/hypeproof-chat ci
npm --prefix extensions/hypeproof-chat/webview-ui ci
python scripts/studio-dev.py --provider codex run
# Or: python scripts/studio-dev.py --provider claude run
```

`scripts/Studio Dev.ps1` is the Windows entry point and defaults to Codex.
Use `-Provider claude` to select Claude Code. The launcher
finds an installed shell under `%LOCALAPPDATA%\Programs\HypeProof Studio` or
`Programs\VSCodium`; `--base-app` accepts another installed/unpacked shell directory.
The default owned state is `%LOCALAPPDATA%\HypeProofStudioDev\<checkout hash>`.
Its app copy, settings, workspace, logs and backups are separate from the release.
Windows uses a native `claude.exe` or `codex.exe`; native npm installations are
resolved without executing `.cmd`/`.ps1` shims. `--cli-executable` selects another
installed native executable. CLI login remains owned by that CLI.

Windows shell binaries and their names are preserved. Development identity and
update settings apply only to the copy. This is extension/webview development,
not a local Windows shell build, installer, signing or release validation.

`--base-app '/path/to/HypeProof Studio.app'` selects a compatible installed base.
`--state-dir '/absolute/empty-directory'` overrides the owned development state.
Non-owned, overlapping and symlink state directories are rejected. Previous app
copies are retained; no automatic deletion or forced termination is performed.
The installed base is hashed before/after preparation. A development copy is
ad-hoc signed on macOS; neither platform produces a release distributable.

## Edit, build, apply

```sh
python3 scripts/studio-dev.py watch
```

Watch builds source changes but does not interrupt a running app. Save your
work, quit **only the development app**, and run the launcher again to apply.
This is rebuild/relaunch, not full hot reload. Build failure leaves the current
app untouched. Signing and installed-app checks happen before replacement.
Configuration has a purple DEV title with branch and Service mode.

The shell/helper names must be preserved. Renaming `package.json.name` or
`CFBundleName` without rebuilding Helpers causes Electron's
`Unable to find helper app` fatal error. Only development identity/display
metadata is changed. The current lockfile-verified SDK and its JavaScript runtime
dependencies are copied into the owned candidate and imported before preparation
completes. Their file hashes are recorded in the receipt. The native SDK binary
still requires the existing version-matched verified seed. Other unbundled runtime
dependency mismatches against the base app are refused; pure JavaScript dependencies
proven fully included by esbuild can be used with an older shell.

## Local subscriptions

This is an explicit developer-only exception to the production runtime credential
contract (REQ-M13), not a change to classroom authentication. It extends
ST-REQ-COACH-RUNTIME and ST-TEST-GPT-PRACTICE.

The development launcher defaults to the installed, logged-in **Codex** CLI on
Windows and **Claude Code** CLI on macOS. Use `--provider codex` for the local
Codex ChatGPT login, `--provider claude` for Claude Code, or `--provider service`
for the existing Service-funded runtime. Missing CLI/login fails before a build;
there is no silent fallback to another provider or API billing.

```sh
python3 scripts/studio-dev.py --provider claude run
python3 scripts/studio-dev.py --provider codex run
python3 scripts/studio-dev.py --provider service --service live run
```

This replaces the model connection, not the classroom Service. Local mode still
uses a valid local lesson/token from the existing Service setup. A participation
code authenticates the local class; it is never sent to Claude Code or Codex.
The chosen CLI owns its credentials and subscription limits. No OAuth files are
read/copied and no provider API key is needed for this model path.

The existing chat shows the development provider/model. File tools (Read, Write,
Edit) use one Studio host implementation with the resolved lesson profile's
capability gates and the existing approval UI. Both providers can create and
modify actual workspace files. An adult email-automation profile also exposes the
same managed conversation, Google connection, private Sheets, preview/send and
cohort skill tools as the SDK path. The host keeps capability checks and human
approvals; the active model deadline pauses while a host question awaits its
answer. Local Claude calls these through its authenticated Studio MCP server.
Attachments, model switching during a turn, and production funding parity remain
outside this adapter. No claim of full release-runtime equivalence is made.

For Google Desktop OAuth in the isolated Dev app, first set the public client ID
through the authorized profile or `hypeproofChat.automationGoogleClientId`, and turn
on `hypeproofChat.googleOperatorSetup` (default off; the command exists only in the
Dev app). Open Command Palette → **운영자: Google Desktop OAuth 설정** and enter that client's
secret in the native masked input. The host stores it in SecretStorage under a
client-ID-specific key and injects it only into Google token exchange. Never put
it in settings, profile JSON, chat, command arguments or shared skills. Cancelling
the input preserves the prior value; saving invalidates the current automation
operation, so start a fresh coach request afterward. Google browser consent has a
ten-minute limit and remains outside the active model execution budget.

This operator command is registered and visible only in **HypeProof Studio Dev**.
For a student installation with no key entry, use the explicit application
packaging step below. Neither developer setup nor synthetic packaging proves
release readiness.

The override requires BOTH the Dev app identity and launcher environment, and
refuses a remote Service URL. Official app behavior and production model pins
remain unchanged. Claude uses its documented CLI/MCP connection, with built-in
tools and unrelated hooks/MCP disabled. Codex uses App Server dynamic tools;
built-in tools are disabled and its own working directory is disposable.
Codex models that require Code Mode need the matching `codex-code-mode-host`
included in their CLI distribution. The adapter enables that transport for
dynamic Studio tools while continuing to reject built-in tool requests.

Implementation: `src/localRuntime/` owns the shared lifecycle/tool policy and
small provider adapters. The old `scripts/lib/codex-local-client.mjs` entry point
re-exports the shared client so rehearsal scripts do not fork its logic.

## Local vs live

Default `local` points to `http://127.0.0.1:8787/v1`. It does **not** start a server,
create a lesson, issue a token, or promise an AI response. Use the existing local
Service setup separately. For an isolated local token, deliberately place it in
`<state>/local-participant-token.txt` with mode 600; the launcher overrides the
legacy shared `/tmp/hps-token.txt` import path. No production credentials are copied.
The Dev app ignores the global `~/.hps-test-state.json` seed, and the launcher
removes inherited `HPS_TEST_*` variables. A different app's test account cannot
override this copy's local participant; an explicit test file in its own user-data
directory remains available for isolated fixtures.

With a development Worker already running at `127.0.0.1:8787`, use `--setup-local`
to prepare the existing adult developer-practice activity and a signed participant
code through the Service's admin API:

```powershell
python scripts/studio-dev.py --provider codex --setup-local run
```

The Worker must report `env: dev` and have its local `HPS_ADMIN_PASSWORD` configured
in `worker/.dev.vars` (or the launcher environment). The flag appends a developer
seat, preserves a compatible active session and refuses to replace another profile.
It validates the issued code with `/v1/profile`, stores it only in the owned state,
and lets the app import it. No code or admin password is printed or sent to the AI
CLI. The flag does not start/replace Wrangler, initialize D1, or operate on production.
Initialize a fresh local database from `worker/schema.sql` using Wrangler's local
D1 command and the same `--persist-to` directory as the running development Worker.
An existing valid local code can still be placed in `local-participant-token.txt`.

`--inmemory-secrets` launches the copy with `--use-inmemory-secretstorage`: secrets live
only for that process, and macOS never asks for the login keychain password (the ad-hoc
signed copy would otherwise ask before it reads the shared "Safe Storage" item). The
participant code is imported again from `local-participant-token.txt` at every launch.
`scripts/cr-dev-kit.sh` (the Curriculum Runtime dev kit) launches with it.
The in-memory store lives in the window process, so a window reload empties it. If the
first sign-in opens a folder (an account with an admin grant opens its activity folder), the
window reloads and the account session is lost: sign in once more. The folder is then already
open, so the second sign-in stays. The launcher prints a `NOTE:` line about this (#4954).

`--provider service --service live` explicitly points to production API. Enter your own valid
participation code in the development app. This preserves the installed app and
its data, but real API requests consume real allowance and are recorded by the
Service. It is not an offline simulation. Existing permissions remain unchanged.

## Scope and validation

Developer tooling only; no new learner behavior or asset outcome is claimed.
Requirements: preserve official installation/data, never silently overwrite a
running app, preserve work across relaunch, and distinguish process launch from
actual UI/AI acceptance. This supports existing isolated candidate practice in
[unified release and migration](unified-release-and-migration.md), without changing
its release gates or treating local acceptance as release readiness.

```sh
python3 scripts/test-studio-dev.py
```

Tests cover path/state ownership, Helper identity regression, process inspection,
settings preservation, official-payload change detection, running-app refusal and
early launch failure, the in-memory secret storage flag only when asked, and stale
JavaScript shadowing TypeScript source. Webview
type checks use `noEmit`; keep generated JavaScript outside `src`. If preparation
reports a shadowed source, move the generated companion out before rebuilding.
Actual native evidence is recorded separately in the PR.
Neither a unit-test pass nor a three-second running process proves AI/tool use.

`--no-workspace-trust` (used by `review-pr.sh`) sets `security.workspace.trust.enabled` to false in the Dev copy's settings only; without it the key is removed. With it, the copy does not ask the trust question for any folder it opens. The launcher owns this key: a value set by hand in the Dev copy's settings is removed on the next run without the option. The official app and user settings are not changed.

Windows checks also cover native CLI paths, isolated app identity, byte-range build
locks, production refusal during local setup, and descendant termination on cancel.
Actual Windows model/file-tool evidence belongs in a separate execution record.
Mac regression tests do not constitute a new Mac native-app acceptance run.

## 팀원이 쓰는 순서

1. 이 PR의 브랜치를 별도 폴더에 체크아웃한다. 공식 앱은 설치된 상태로 둔다.
2. 위 First run의 두 `npm ci`를 실행한다. 사용할 Claude Code 또는 Codex CLI에 본인 계정으로 로그인한다.
3. 로컬 수업 Service와 유효한 참여 코드를 준비한다. 이미 서버가 있다면 그대로 사용한다. `scripts/dev-stack.sh`는 기존 로컬 수업·참여 코드 준비 스크립트지만 포트가 사용 중이면 기존 서버를 유지하고 새 실행을 중단한다. 새로 시작하려면 먼저 `cargo build --locked --release --manifest-path scripts/studio-quiet/Cargo.toml`로 실행기를 빌드한다. 작업을 마치면 해당 실행이 출력한 종료 명령을 사용한다. 이 실행기는 수업 서버를 자동 구성하지 않는다.
4. `python3 scripts/studio-dev.py --state-dir "$HOME/Studio-Dev-Local" --provider claude run`으로 시작한다. Codex는 `--provider codex`로 바꾼다. 해당 경로는 이 실행기 전용으로 새로 선택한다.
5. 개발 앱에서 **로컬 서버가 발급한** 참여 코드를 입력한다. 자동 연결이 필요하면 그 코드를 지정한 state 폴더의 `local-participant-token.txt`에 본인이 저장하고 파일 권한을 600으로 설정한다. 코드는 공유하거나 커밋하지 않는다.
6. 파일 생성이 허용된 수업에서 작은 텍스트 파일 생성·읽기·수정을 확인한다. 앱 시작 성공과 모델/파일 동작 성공은 별개다.
7. 소스 수정 후 개발 앱만 종료하고 같은 실행 명령으로 다시 빌드한다. 실행 중인 앱을 강제로 바꾸지 않는다.

Local subscription mode needs no model API key. Local Service signing/admin setup
and participant authorization are still required; a production code is not
automatically compatible with a local Service. macOS arm64 and Windows support
extension/webview source development here, not a release installer distribution.

## 실험을 공식 Studio에 반영하는 절차

개발 실행 기능과 교육 제품 실험은 별도 변경으로 관리한다. 아래는 이 개발 흐름에서 따를 PR 분리 기준이며 기존 리뷰·릴리스 규칙을 대체하지 않는다.

- 개발 기반 PR: 앱 격리, 로컬 모델 연결, 빌드·실행 및 개발 가이드만 포함한다. 현재 실험한 학생 UI, 강의 내용, 평가 모델, 게임 결과물은 포함하지 않는다.
- 제품 실험: 각 가설별 브랜치/작업 폴더에서 실습한다. 실행기가 현재 체크아웃을 빌드하므로 변경이 섞인 전체 폴더를 공식 브랜치에 복사하지 않는다.
- 승격 후보: 최신 main에서 별도 브랜치를 만들고 필요한 소스 변경만 선택한다. 사용자 문제, 공통 제품 동작, 확인 기준과 실패 사례를 요구사항·테스트로 연결한다. 게임은 시험 사례로 두고 전용 UI나 규칙을 공통 계층에 넣지 않는다.
- 검증: 앱/Service/강의 버전과 모델 연결 경로를 기록한다. 결정적인 상태·권한·저장은 자동 테스트로, 모델 응답과 사용자 흐름은 실제 실행으로 확인한다. 로컬 구독에서 성공한 것을 공식 모델 연결의 성공으로 간주하지 않는다.
- 리뷰: 저장소 hype-pr 절차로 별도 PR을 올린다. 실험용 프롬프트와 UI는 개발 실행기 PR에 편승시키지 않는다. 리뷰를 거쳐 머지한 뒤 기존 공식 릴리스 절차로 배포한다. 개발 실행 자체가 자동 머지나 배포를 유발하지 않는다.
- 제외: 참여 코드, 로그인 자격, .dev.vars, 사용자 데이터, 빌드 앱, 생성 작업물, 개인 실행 로그는 커밋하지 않는다.


## Optional Desktop OAuth application packaging

Default builds contain no Google client identity. A release operator may explicitly
include a **Desktop app** client in an external staged application before signing
and archiving it. Students then consent to Google in their browser; they never
enter a key. The Service must still grant email automation and resolve the matching
public client ID. This step does not grant runtime capabilities or publish an app.

Google describes installed clients as unable to keep secrets: an embedded Desktop
client secret is extractable application identity, **not a confidential server
credential**. Do not use a Web application client, service-account key or any user
access/refresh token. See Google's [installed-app overview](https://developers.google.com/identity/protocols/oauth2#installed)
and [native OAuth flow](https://developers.google.com/identity/protocols/oauth2/native-app).
The existing PKCE, system-browser consent, loopback state validation and per-user
SecretStorage remain the authorization boundary.

Run on a POSIX operator host, using absolute paths outside the source repository:

```sh
node scripts/package-google-desktop-client.mjs \
  --credential-file /protected/operator/google-desktop.json \
  --extension-dir /external/staging/Studio/resources/app/extensions/hypeproof-chat
```

The input is the Google-downloaded `installed` JSON in a private directory (0700),
with a private file (0600), owned by the current operator or root. The destination
must already be the staged `hypeproof` extension, named `hypeproof-chat`, owned by
the operator or root and not writable by group/others. The tool refuses repository
paths, symlinks, existing output, Web clients, unexpected fields and personal tokens;
errors and success output contain no input values or paths. It creates only
`oauth/google-desktop-client.json` with schema, client ID and Desktop client secret.
The resource is intentionally portable/readable as application identity; its
contents must not be copied into settings, logs, models, recipes or Git.

For a local Dev copy, select its exact extension directory under
`HypeProof Studio Dev.app/Contents/Resources/app/extensions/hypeproof-chat` instead.
Use an owned, stopped copy; package after Dev preparation (which can replace the
extension), then re-sign the modified app using the existing Dev/release procedure
before launch. Do not alter the running or official app. For Windows, package the
staged extension on the POSIX operator host before placing it in the portable or
installer payload; Windows uses the installed application's filesystem protection,
not POSIX mode checks. The packaging tool itself does not run on Windows.

At runtime, only this installed extension resource is read and its client ID must
match the authorized resolved client. A Dev SecretStorage override takes precedence.
A mismatched or malformed resource fails closed; there is no workspace/env fallback.
Real credential inclusion, signing, distribution, clean Windows installation and
student OAuth acceptance are separate release steps, **not run by the synthetic
packaging tests**. Google consent-screen verification and Workspace restrictions
still apply. Replacing the Desktop client requires a new explicit staged package
and corresponding Service client-ID configuration.
