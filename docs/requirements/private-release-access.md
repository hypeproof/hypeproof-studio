# Private organization release access

Owner decision: 2026-10-10, hypeproof/hypeproof-harness#287; implementation #1584.
The source and release repositories remain private on GitHub Free. Installers
and update checks are available to members with repository read access.
People outside the organization install from a class kit (PRA-08, #1617).

## Requirements

| ID | Acceptance |
|---|---|
| PRA-01 | Resolve release metadata and assets with the member GitHub CLI login or explicit GH_TOKEN/GITHUB_TOKEN. The updater and app-only installers also accept HPS_RELEASE_TOKEN. Never embed or persist shared credentials. |
| PRA-02 | Authenticate only the exact organization release API. Updater asset redirects receive no Authorization header and must target a known GitHub asset host. |
| PRA-03 | Preserve updater byte count, SHA-256, timeout, partial-file cleanup and existing-file guards. Missing credentials/digest and denied API access fail explicitly. |
| PRA-04 | Private source and SDK seed scripts use the member GitHub CLI login; custom script mirrors receive no repository credential. |
| PRA-05 | Windows/macOS bootstrap scripts require GitHub CLI and verify SHA-256 before installing. Preserve platform restrictions. |
| PRA-06 | The requirement workflow supplies a Contents-read credential to the private Harness checkout without widening its normal workflow token. |
| PRA-07 | Service development packages and deployment source remain private. Authenticate immutable release acquisition with existing Contents-read access, verify SHA-256 before installing, and stage artifacts only in ignored local/CI cache. No Service package tarball or source snapshot is committed to Studio or copied into Studio releases. Bundled packages preserve canonical implementation bytes and existing authorization behavior. |
| PRA-08 | A person outside the organization installs from a class kit: the release's archive, `install.sh` or `install.ps1` and SDK seeder in one folder with `kit-info.txt` and `SHA256SUMS` (`install.sh --kit`, `install.ps1 -KitDir`). Every kit file is checked against `SHA256SUMS` before use; kit mode makes no GitHub call and asks for no login; dependency installs, app copy, SDK seed and doctor are the member steps. A kit comes from `scripts/make-class-kit.sh` (instructor hand-off) or from the Lab site's participation-code install, which checks the code with the Service and assembles the kit from release assets. `mirror-release` attaches the tag's installers and seeders to every release for that purpose. `SHA256SUMS` detects damage; it does not authenticate who handed the folder over. |
| PRA-09 | Releases can be macOS only (`config/release-platforms.json`). Where a Windows install asks for the latest release (`install-win.ps1`, `install.ps1`, `make-class-kit.sh` without `--version`), it uses `/releases/latest` when that release has the Windows installer, and otherwise the newest published release (no drafts, no prereleases, by `created_at`) that has it. A pinned version installs exactly that release and fails when it has no Windows installer. No release with a Windows installer is a clear error, never a silent success. macOS keeps resolving to the latest release. |
| PRA-11 | The macOS installer (`install.sh` on darwin) fails closed on a missing SDK seed, as `install.ps1` does: when the seeder cannot be obtained, exits non-zero, or leaves no `claude.verified.json`, the doctor exits non-zero with a Korean stop message naming the stage (fetch, run with exit code, or marker) and the recovery command (the kit's own `install.sh --kit` in kit mode, the member one-liner otherwise). Members and class kits behave the same. On Linux, where `install.sh` installs no Studio app and the doctor has no SDK check, a missing seed stays a warning and no installer text says the install will stop. No installer text promises that Studio repairs the SDK on first launch while the app has no in-app fetch. |
| PRA-12 | The Windows installer (`install.ps1`) accepts Git Bash in any install scope as the POSIX shell: Program Files, `%LOCALAPPDATA%\Programs\Git` (winget user scope, which the installer requests first) or the Git root of the `git.exe` on PATH. A user-scope Git therefore never reaches the WSL install offer. WSL counts only when `wsl -l -q` exits 0 and lists a distribution; the inbox `wsl.exe` stub alone does not pass the doctor. `C:\Windows\System32\bash.exe` (the WSL launcher) is never treated as Git Bash. Trial diagnosis I11. |
| PRA-13 | Learner-facing installer copy is Korean on both installers (`install.sh`, `install.ps1`): every question a learner answers (Homebrew consent, nvm fallback, WSL fallback) with its answer hint, every step header, and the doctor verdict and final line. Tool names may stay inside a Korean sentence; package-manager output and diagnostic/log lines are not translated. A static check rejects any `confirm`/`Confirm-Or`/`Read-Host`/step-header literal without Hangul. Because the questions are Korean, both installers read a Korean or Korean-IME answer the way the learner meant it: an explicit no (`아니요`, `ㄴ`, `ㅜ` for n, `n`/`no`) is no, an explicit yes (`네`, `예`, `ㅇ`, `ㅛ` for y, `y`/`yes`) or Enter on a default-yes question is yes, and an answer that is not understood is asked again and, after three tries, taken as no. When Korean stands nowhere in the person's own language list (on Windows also not as a keyboard), both installers and `seed-sdk-binary.sh` speak English; a computer that does not say gets Korean, and `HPS_LANG=ko` or `en` decides when it is set. Every Korean message has its English text beside it. |
| PRA-14 | The macOS installer (`install.sh`) serves a person who only uses the app. PATH edits go to the account's login shell from the account database (`dscl` on macOS, `getent` on Linux, `$SHELL` only as a fallback), not to the shell running the script: zsh gets `${ZDOTDIR:-~}/.zprofile` (a line an older installer left in `~/.zshrc` is not duplicated), bash keeps `~/.bash_profile` on macOS and `~/.bashrc` on Linux. The kit step header is neutral (`설치 파일 확인`, no class wording), happy-path status lines and the seeder's progress lines are Korean, and Homebrew runs with `HOMEBREW_NO_AUTO_UPDATE=1` and `HOMEBREW_NO_ENV_HINTS=1`. At the end an interactive install opens Studio with `open -a` and says `Studio를 열었습니다. 시작 화면에서 바로 시작하세요.`; an unattended run, CI, the `HPS_APPS_DIR` test seam and `HPS_NO_OPEN=1` (the Lab one-liner, which opens the app itself) never open it. A new terminal is mentioned only when this run changed a PATH file, and as optional. |
| PRA-15 | The per-release Mac installer (`scripts/release/templates/install-mac.sh`, the release one-liner and the Test Kit) sends one anonymous, count-only install outcome at the end of a run (CONV-INSTALL-R-003, CONV-DEC-08): `POST https://api.hypeproof-ai.xyz/v1/install/events` with `content-type: application/json` and a body of exactly `{"result","step","os","app_version"}` (at most 256 bytes). `result` is `ok` with `step` `done`, or `fail` with the step that was running (`preflight`, `dependencies`, `download`, `verify`, `extract`, `place`, `other`); `os` is `macos`; `app_version` is the baked version without `v`, or `unknown`. No id, path, hostname or error text. At most one request per run, whether the run ends in `fail()`, an unexpected exit or success; `--help` sends nothing. A failed SDK seed is still `ok` (the app is installed). `HPS_NO_INSTALL_PING=1` sends nothing. The request has a 2 s connect and 3 s total timeout, no retry (`curl -q`, so a `~/.curlrc` cannot add one), ignores every status and never changes the exit code. The VS Code telemetry setting stays off. `HPS_INSTALL_PING_URL` takes a base URL or the full endpoint, as the Lab open install does. |

| PRA-16 | The advertised Windows per-release updater verifies the App installer, matching win32-x64 SDK archive and canonical PowerShell seeder against release-pinned SHA-256 values before executing any of them. It reports success only after both App setup and SDK seeding succeed. Missing or corrupt assets and setup/seeding failures return a nonzero status. It preserves user data, does not kill unrelated processes, and cleans only its own unique temporary directory. Release composition requires and publishes the seeder from the candidate source SHA and exactly one matching Windows SDK archive. Prepared runner caches are not evidence of clean user installation. |

## Validation

PRA-16 controls: `scripts/release/test/install-kit.test.mjs` verifies generation,
digest binding and release composition. `scripts/release/test/windows-delivery.smoke.mjs`
runs generated PowerShell on Windows with synthetic setup/SDK fixtures: success,
each corrupted asset, missing SDK, setup failure, seeder failure and an open App.
This is installer control-flow evidence, not native installed-App acceptance.
BB-026 requires the actual advertised route on a clean Windows profile; BB-038
requires a previous-release upgrade with preserved work and a new first answer.

The update checker, transport, orchestration, runtime and installer smoke suites
exercise success and negative controls. Transport controls cover foreign origins,
foreign redirects, stripped CDN credentials, corrupt/truncated bytes and timeouts.
The Windows workflow runs the installer fixture on PowerShell 5.1 with successful
login, denied API access, bad digest and unsafe filename scenarios.

A live authenticated release download with SHA-256 verification is distinct from
launching a rebuilt app. Source merge and installer publication do not claim that
existing release binaries contain the new updater. A new release must be built
and pass the existing release gates before the updated app is distributed.

PRA-07 controls: `npm run test:private-service-packages`, preserved App/Service
measurement checks, and Chalk instructor authorization checks. The bootstrap
uses `config/service-packages.json` and the existing `HYPEPROOF_READ_TOKEN`;
missing access or changed bytes block acquisition. A successful staged local
install is separate from authenticated remote CI access and runtime publication.

PRA-11 controls: `scripts/test-installer-sdk-seed.sh` (no network: on macOS a seeder
stubbed to fail, to be unavailable and to succeed without a marker, each for a member
and/or a kit, must stop the doctor with the stage and recovery command; a seeder that
writes the marker must pass with exit 0. On Linux a failed or marker-less seed must
leave the doctor at exit 0 with no stop message and no "the install will stop" warning).

PRA-13 controls: `scripts/test-check-installer-korean.py` (English prompts, headers,
answer hints and doctor verdicts written the way the installers write them are rejected;
Korean ones with tool names pass; the shipped installers pass with at least their known
number of literals, so an extractor that matches nothing fails),
`scripts/check-installer-korean.py` on the shipped installers (also: a Korean message without English beside it fails),
`scripts/test-installer-language.sh` (which computer gets which language, both installers),
`scripts/test-installer-kit.sh` (a whole kit install in English has no Korean in it), and
`scripts/test-installer-answers.sh` (the shipped answer parsers of both installers:
every Korean, IME-jamo and English "no" is read as no and a not-understood answer is
never read as yes; every "yes" and Enter on a default-yes question is read as yes).

PRA-14 controls: `scripts/test-installer-rc.sh` (negative control: the old `$SHELL`-only
rule picks `~/.bash_profile` for a zsh account run under `SHELL=/bin/bash`; the current
rule picks `~/.zprofile` for that account, `~/.bash_profile` for a bash account whatever
`$SHELL` says, falls back to `$SHELL` without an account record, honours `ZDOTDIR`, writes
one PATH line per directory and none when `~/.zshrc` already holds it; the closing step
calls a stub `open -a` only for an interactive run and never for unattended, CI, test-seam,
`HPS_NO_OPEN=1` or a missing app, and mentions a new terminal only after a PATH change) and
`scripts/test-installer-kit.sh` (the kit install output has no class wording and none of the
English status lines it used to print, and a stub `open` is never called).

PRA-15 controls: `scripts/release/test/install-kit.test.mjs` with a local stub for the
Service route (macOS): a successful install sends exactly one `ok`/`done` request with only
the four fields; wrong SHA-256, a missing asset, an Intel Mac and an unknown option each send
exactly one `fail` with `verify`, `download`, `preflight`, `preflight`; `--help` sends none;
`HPS_NO_INSTALL_PING=1` sends none on success or failure, with a positive control that the
same stub receives the ping without it; a stub answering 404, 500, never answering, or not
listening leaves the exit codes at 0 and 1; a base URL reaches the same endpoint, and a
retrying `~/.curlrc` against a 500 still yields one request. Existing install runs set `HPS_NO_INSTALL_PING=1`
so tests never reach production.

PRA-08 controls: `scripts/test-installer-kit.sh` (macOS: kit built and installed
without GitHub, damaged kits refused) and `scripts/tests/install-kit-fixture.ps1`
(Windows PowerShell 5.1 job: kit functions, a failed setup refused, the seeder's
output kept off the return value, old optional tools reported). The Lab
participation-code bootstrap is covered on the Lab side.

PRA-09 controls: `scripts/tests/install-win-fixture.ps1` and
`scripts/tests/bootstrap-win-private-fixture.ps1` with the shared release answers in
`scripts/tests/win-release-set.ps1` (Windows PowerShell 5.1 job): latest has Windows
(the release list is never read), latest is macOS only (falls back past a newer draft
and prerelease, in `created_at` order), the fallback reads a second page, a pin, a
missing pin; negative controls for no Windows release anywhere and a pinned macOS-only
release. `scripts/test-installer-kit.sh` section 5 covers the kit builder with the
script's own jq filter. The Lab download and participation-code kit are covered on
the Lab side.

PRA-12 controls: `scripts/tests/install-posix-shell.Tests.ps1` (Pester 5, mocked
paths, functions loaded from `install.ps1` itself): machine-scope and user-scope
Git, a custom Git root from PATH and a WSL distro pass; no Git with only the
`wsl.exe` stub fails the doctor and still reaches the WSL offer; the System32 WSL
launcher is not Git Bash. Against the previous implementation the user-scope and
stub cases fail, which is the negative control. Whether winget's user-scope
`Git.Git` actually lands in `%LOCALAPPDATA%\Programs\Git` is observed only by the
manual `winget-git-user-scope` job in `private-installers.yml` on a Windows runner.
