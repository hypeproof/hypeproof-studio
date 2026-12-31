---
title: Studio Release Process
product: studio
doc_type: release
status: canonical
owner: core
version: 0.1.5
last_reviewed: 2026-12-30
audience: release managers, developers
source_paths:
  - scripts/release/release-cut.mjs
  - scripts/release/create.mjs
  - scripts/release/promote.mjs
  - scripts/release/build-contract.mjs
  - .github/workflows/release-promote.yml
  - scripts/release/version.mjs
  - scripts/release/smoke/smoke.mjs
  - .github/workflows/release-cut.yml
  - .github/workflows/verify-unified-release.yml
  - .github/workflows/build-mac.yml
  - scripts/resolve-version.sh
  - config/pr-body-contract.json
  - docs/RELEASE-CHECKLIST.md
  - release.json
  - chalk/release.json
quality_gates:
  - version-documented
  - rollback-documented
  - source-paths-exist
---

# Studio Release Process

This document gives the rules for a Studio App release. It covers the App only.
Service, Chalk and Module deployments are separate and are not in this document.

The step-by-step procedure for release day is in
[docs/RELEASE-CHECKLIST.md](../RELEASE-CHECKLIST.md).

The previous process (before 2026-10-15) is archived in
[docs/archive/release/](../archive/release/06-release-process-2026-06.md).

## Rules

The team agreed on these rules (hypeproof/hackathon-2026-10-refactoring#12, 2026-10-12
to 2026-10-15).

1. Release the App once a week.
2. Each release starts from a release cut: a fixed candidate commit, smoke, an rc build
   and a release PR.
3. A member checks the rc build against the release PR checklist. This member is the
   release manager for that week. The team selects this member. The system does not.
4. One approval from a member with write access releases the App.
5. A stable `v` tag that has no approved release PR is not published. It stays a draft.
6. A hotfix does not need the release manager check or the approval. It needs a PR, CI
   and smoke.
7. Write release PRs and all PR bodies in English.

The day and the cutoff time of the weekly release are not decided yet. Decide them before
the release cut runs on a schedule.

## Status

Not all parts of this process exist yet. This table shows the state on 2026-10-29.

| Part | State | Reference |
|---|---|---|
| Release cut: range, smoke, release PR body (dry-run) | In `main` | #1608, #1609 |
| Release cut: rc tag, rc builds, release PR (`mode=create`) | In `main`, not run on Actions yet | #1687, #1689 |
| Release check section in PRs and issues | In `main`, enforced on PR bodies by CI (`process / release-check`) | #1680, #1682, #3568 |
| `hype-pr` checks the Release check section | In `main`, enforced in Studio (`release_check.enforced: true`) | hypeproof-harness#324 |
| Hotfix rules in `hype-pr` and the hotfix issue form | In `main` | hypeproof-harness#326, #1686 |
| Publish gate (rule 5) | In `main` (merged 2026-10-18) | #1683, #1684 |
| Approval workflow: approval → `v` tag, promotion without a rebuild, merge, publish | Merged with #3172, not run on Actions yet | #3170, #3172 |
| Smoke credentials | S4 available; S3 missing as observed 2026-10-16 | #1704 |

The approval workflow (`release-promote.yml`) only promotes an rc cut with final-version
bytes, that is an rc cut after #3172 merged. See [Promotion](#promotion).

## Flow

1. The release cut fixes the candidate commit. The candidate is `origin/main` at that time.
   Later merges go to the next release.
2. The release cut calculates the range: all commits after the last stable `v` tag.
3. Smoke runs against the production Service (checks S1, S3, S4 and S5).
4. If smoke fails, the release cut opens an issue and stops. It does not create a tag or a PR.
   If an issue for the same version is already open, it comments on that issue instead.
5. If smoke passes, the release cut creates the rc tag and starts the rc builds. It also opens
   the release PR. Then it closes the open smoke-failure issues of this version or a lower one,
   each with a comment that links the release PR. A failed close is a warning in the step summary,
   not a failed release.
6. The rc builds run on every platform in `config/release-platforms.json` (macOS and
   Windows since 2026-10-20). They embed the final version (`vX.Y.Z`, not `-rc.N`), see
   [Version](#version). The automatic E2E runs on the rc packages. Then the rc is published
   as a prerelease. The Mac build reuses the previous base app when the base is unchanged.
7. The release manager installs the rc build and does the checks in the release PR.
8. A member with write access approves the release PR.
9. `release-promote.yml` puts the `v` tag on the rc commit and copies the rc's accepted
   packages and acceptance receipts to the `v` draft, byte for byte. Nothing is built again.
10. It merges the release PR and starts `verify-unified-release.yml` for the `v` tag. That run
    reuses the rc's acceptance when the bytes and the public Service did not change.
11. The publish gate checks the approval. Then the release becomes public.

## Version

The git tag gives the version. CI sets `HPS_VERSION` from the tag. An rc tag that
`release-cut` creates is annotated with `hps-release-candidate/1` (source commit, rc tag,
final version). For such a tag, `scripts/release/build-contract.mjs` sets `HPS_VERSION` to the
final version, so the rc App already reports `X.Y.Z` and its packages can become the `v`
release unchanged. An rc tag without the annotation (cut before #3172) keeps its rc version.
`build-contract.mjs app-version <tag>` prints the version a tag's packages must carry;
`verify-unified-release.yml` checks the packages against it.
`scripts/resolve-version.sh` writes it into `product.json`, `Info.plist` and the bundled
`hypeproof-chat` extension. For untagged local builds, the version comes from
`extensions/hypeproof-chat/package.json`.

### Format

Use `v<year>.<month×100+day>.<n>`. `scripts/release/version.mjs` calculates it.

| Release | Tag |
|---|---|
| First release on 2026-10-13 | `v2026.1013.0` |
| Second release on 2026-10-13 | `v2026.1013.1` |
| First release on 2026-01-05 | `v2026.105.0` |
| First candidate for `v2026.1013.0` | `v2026.1013.0-rc.1` |

Do not change this format without a reason that covers all of these limits:

- Do not write a leading zero (`0105`). The updater in installed Apps (`isUpdateVersion`)
  rejects it. Installed Apps then never update to that release.
- Do not add a fourth number (`v2026.10.13.1`) or an underscore. `resolve-version.sh`
  rejects them and the build fails.
- Do not count releases of one day with `-` or `+` (`v2026.1013.0-2`). The updater ignores
  the part after `-` and `+` when it compares versions. It sees the same version and does
  not update.

A tag with `-` (for example `-rc.1`) is a prerelease. The updater does not install
prereleases.

## Release dependency check

`release.json` (Studio) and `chalk/release.json` (Chalk) declare the Service contracts that
each product needs. The check itself is the Harness engine, not code in this repository:
`scripts/release-deps/` in `hypeproof/hypeproof-harness` (see its README). It answers
whether every live release, plus the candidate, has a live provider for each requirement.

- Studio requires `studio-api` at the line of `@hypeproof/service-contracts` pinned in
  `extensions/hypeproof-chat/package.json`. That is the package bundled into the App. The
  root `package.json` is test tooling and is not shipped.
- Chalk requires `chalk-admin` at the line pinned in `chalk/package.json`.
- The App sends its version without the `v` in `x-hps-client-version`. Tag `v2026.1017.0`
  is reported as `2026.1017.0`. See [Version](#version).
- When you change one of these pins, keep it in `config/service-packages.json`.
  `scripts/release/test/release-manifest.test.mjs` fails otherwise.

## Release check in PRs

Every PR body has a `## Release check` section. The release cut copies it into the release
PR checklist. Write three lines:

```text
Release manager check: yes|no — <reason>
How to verify: <where> → <what to click or run> → <expected result>
Smoke: <yes|no> — <reason>
Smoke check: <scripts/release/smoke/checks/sN-*.mjs or #issue, only for yes>
```

- Write `Release manager check` on the first line.
- Answer `yes` when a user can see or meet the changed behavior in the rc App.
- Answer `no` when the PR changes release tooling, CI, vendored tooling, or docs only.
  A `no` answer puts the PR in the automatic group regardless of its title type. A PR that
  changes a Service pin, a migration, wrangler config or a build, deploy, release or store
  workflow is still listed under "Dependency and deploy changes", without a box to tick.
  The reason is shown in the release PR to explain why no check is needed.
- `How to verify` is required only when the answer is `yes`. The release manager reads it.
- Write all three parts of `How to verify`. The release manager must be able to do it
  without the author.
- Answer `Smoke: yes` when the PR adds a dependency on another repository or a server
  (Service, Chalk). Otherwise answer `no`.
- Read the linked issue and the diff before you write the section.
- If the issue says that smoke is needed and the PR says no, add a line
  `Smoke differs from issue: <reason>`.
- The rule applies to PRs opened after it is enforced. Earlier PRs are not changed.

`hype-pr` checks the section when it creates a PR. CI checks it on every PR body edit:
the check `process / release-check` (`scripts/release/release-check-gate.py`, #3568). Both read
`config/pr-body-contract.json`. Its exemptions are logged, not silent: dependabot PRs, release bot
PRs on `release/*`, and the harness sync PR `chore/harness-sync`.

Issue bodies are not checked. An issue is written before the code, so the smoke answer
in an issue is only an estimate.

## Smoke

Smoke is a short check in code against the production Service and Chalk. It does not
open the App. Each check gives `PASS`, `FAIL` or `NOT_RUN`. The worst result is the
result of the smoke.

| Check | What it checks | Needs |
|---|---|---|
| S1 | Service `/v1/health` is ok and has a version | — |
| S3 | A token reaches its cohort | `HPS_ACCEPTANCE_ISSUER`, scoped only to `synthetic-release-acceptance` |
| S4 | Chat API through `scripts/run-sdk-contract.sh` | `HPS_CANARY_ISSUER` |
| S5 | CI check-runs on the candidate commit, and the latest completed iOS nightly run on `main` | — |

S2 (Chalk `/health`) and S6 (Chalk Lab tokens) were removed: the web Chalk (`chalk.hypeproof-ai.xyz`) will be retired soon, and the `chalk/` code is planned to move to its own repository with its own release smoke. The Studio App does not call Chalk.

The runner executes checks in this order:

1. S1, S5 — read-only. These checks do not open a session.
2. S3, S4 — these checks open a live session.

If S1 or S5 is `FAIL`, the runner marks S3 and S4 as `NOT_RUN` and does not open a session.

- `NOT_RUN` means that the check could not run. It is not a pass.
- A smoke credential must have the smallest scope. For S4, use an issuer token for the
  `canary-internal` cohort and the `canary-sdk-contract` profile only. Never use a token
  that can reach a real cohort.
- To add a check, add one file in `scripts/release/smoke/checks/`.

## Release cut

The `release-cut` workflow runs every day at 17:00 KST (08:00 UTC). Its `gate` job
(`scripts/release/daily-gate.mjs`) skips the scheduled run when no app path changed since the last
stable `v` tag, when the live-class freeze does not answer `proceed`, or when the repository
variable `RELEASE_CUT_DAILY` is `off`; otherwise it cuts with `create` (`dry-run` when the variable
is `dry-run`). After a cut that stopped on smoke, three second tries (21:37, 05:37 and 11:37 KST) run the same gate and
the same checks again; without a stopped cut they skip. No scheduled cut runs within 6 hours of an rc tag. Pause the schedule with
`gh variable set RELEASE_CUT_DAILY --body off --repo hypeproof/hypeproof-studio`; delete the variable
to resume. The release PR also carries the black-box cases selected for this candidate; the process
is in the [release casebook](../operations/release-casebook/README.md).

You can also run it from the Actions tab. A manual run has two modes.

| Mode | What it does | Permissions |
|---|---|---|
| `dry-run` (default) | Calculates the range, runs smoke and writes the release PR body as an artifact | Read |
| `create` | Also creates the rc tag, the rc builds, branch `release/<version>` and the release PR, or the smoke failure issue | Write, in a separate job |

The run has two jobs. The `cut` job runs in both modes and has read permissions only. The
`create` job runs only in `create` mode, after `cut` passes. A `create` run shows both jobs.

- `since` is for a trial only. It moves the baseline back in time. `create` refuses it.
- `accept_not_run` lets `create` continue when a smoke check is `NOT_RUN`. The release PR
  shows the `NOT_RUN` result. Use it only while a credential is missing.
- A second cut on the same day creates the next rc of the same version. It moves the release
  branch and updates the release PR. Approvals given before that are for the old candidate.
- The release cut calculates the range from commits, never from dates. A date search
  dropped 22 of 217 PRs because the tag time (KST) and the search time (UTC) differ.

## Approval

1. Open the release PR. Install the rc with the one-liner at the top and do the checks on it,
   including the black-box cases in section 4 that an agent pre-test comment did not already pass.
2. Mark each item as checked, as not possible with a reason, or as a problem with an issue
   number. Any P0 black-box case FAIL means no approval
   ([judgement rules](../operations/release-casebook/README.md#판정-규칙)).
3. Approve the release PR with an account that has write access.

Do not push the `v` tag and do not merge the release PR by hand. The approval starts
[promotion](#promotion). A hand-pushed `v` tag starts the tag builds and creates a `v` draft
with other bytes; promotion then refuses that draft.

Make sure that the approval is on the latest commit of the release PR. A later rc moves
the release branch, and an approval of an earlier candidate does not count.

## Promotion

This part merged with #3172. It has not run on Actions yet.

Builds are the largest cost of a release (macOS 0.08 USD per minute; an rc build takes
30–57 minutes, a Windows build 38 minutes). Promotion makes the `v` release from the rc's
packages, so an approval starts no build on any OS.

`release-promote.yml` runs when a review that approves a PR with the `release` label and a
`release/v*` branch is submitted. It runs `scripts/release/promote.mjs` from the default branch:

1. **Check.** The approval is from a member with write access, on the PR's current head (the
   same rule as the publish gate). The head is one commit on the rc commit that changes only
   `releases/<version>.md` and records `<version>-rc.N`. That rc tag is on the rc commit. The
   rc release is published (its acceptance passed). Its packages carry `<version>` and match
   its acceptance receipts (`scripts/check-unified-release.mjs`).
2. **Tag.** `<version>` on the rc commit, pushed with the workflow token. A push with that
   token starts no workflow, so `build-mac.yml` and `build-windows.yml` do not run.
3. **Draft.** The `<version>` draft gets the rc's App packages and `unified-acceptance.json`.
   Per-tag files (Mac installer, Test Kit, Agent SDK seed) are made again by the publish job.
4. **Merge.** The release PR is squash-merged, only at the approved head.
5. **Publish.** `verify-unified-release.yml` runs for `<version>`. Its candidate job reuses the
   rc's acceptance when the draft's receipts are the published rc's receipts, still match the
   bytes, and the public Service version did not change. Otherwise acceptance runs again on the
   same bytes. Then the live-class freeze and the publish gate run, and the release becomes
   public and is mirrored.

Every step can run again. If the rc was still in acceptance at approval time, or a step failed,
run `gh workflow run release-promote.yml -f pr=<number>`. Promotion refuses, and does nothing,
when:

- the rc was cut before #3172 and its packages carry `-rc.N`. Cut a new rc with
  `release-cut` (`mode=create`); promotion never rebuilds;
- the `v` tag exists on another commit, or the `v` draft holds packages with other bytes (for
  example from a hand-pushed tag). Delete that draft, then run it again.

## Publish gate

This part merged in pull request #1684 on 2026-10-18.

Pushing a tag cannot be prevented: the repository plan (GitHub Free, private) has no tag
protection. The gate is in `verify-unified-release.yml`, right before the release becomes
public. A stable `v` tag passes in one of two ways:

- **Approval:** a `release` PR from `release/<tag>` has an approval from a member with write
  access, on the PR's current commit. An `<tag>-rc.N` tag is on the same commit as the tag.
- **Hotfix:** every commit since the last public App release came from a PR with the
  `hotfix` label into a `hotfix/*` branch.

If neither is true, the release stays a draft. A lookup error also keeps it a draft.
`mirror-release.yml` does not copy a draft to the public mirror.

## Hotfix

Use a hotfix only for an urgent fix to a released version.

1. Create the branch `hotfix/<last v tag>` from the last `v` tag. If that branch exists,
   use it. All hotfixes for one tag go on one branch. If the last version was withdrawn (see
   [Rollback](#rollback)), use the last `v` tag that is still public and not a prerelease. The
   publish gate counts from that version: from the withdrawn tag, all commits between the two
   count as hotfix commits, and the gate refuses the release.
2. Open an issue with the hotfix form. It needs the failure, the impact, the cause PR and
   the affected tag.
3. Open a PR from a `fix/...` branch into the hotfix branch. `hype-pr` adds the `hotfix`
   label. The Release check needs the `Smoke` line. `How to verify` is not needed.
4. Merge the PR after CI passes. Run smoke.
5. Tag the end of the hotfix branch with the next version number of the day.
6. Bring the same fix to `main` with
   `hype-pr create ... --base main --forward-of <hotfix PR>`. This PR has the label
   `hotfix-forward` and the line `Forward-port of #<hotfix PR>`.

Do not make a hotfix on `main`. `main` contains PRs that are not approved for release.

A merge into a hotfix branch does not close the issue. GitHub closes issues only for merges
into the default branch. The issue closes when the forward-port PR merges. An open hotfix
issue therefore shows a fix that is not on `main` yet. This GitHub behavior is from its
documentation and is not tested here yet.

## In-App Updates

Studio checks for a newer stable release 30 seconds after activation and every 4 hours after
that. A user with member access gets it from `hypeproof/hypeproof-studio-releases`. Everybody
else gets it from the public release of `hypeproof/hypeproof-studio`, while the Service offers
the free start.

With the setting `hypeproofChat.autoUpdate` on (the default), Studio downloads the release in
the background. It installs it when the user quits, or when Studio has not been used for 30
minutes. It downloads and installs nothing while a class seat is the current one. With the
setting off, only the banner and the update commands install a release. A release that was
downloaded before the setting was switched off is still installed at the next quit. If the user
dismisses a version, its banner does not show for seven days. Service and Module deployments do
not use this path.

The updater supports macOS arm64 and Windows x64. Release assets must carry the GitHub
SHA-256 digest and the expected byte size. A failed check does not prove that the installed
version is current. A failed download must not reach the installer. See REQ-I1 through
REQ-I13 and issue #730.

Verification commands:

```bash
cd extensions/hypeproof-chat
npm test
npm run typecheck
npm run build:extension
cd webview-ui && npm run build
cd ../../../e2e
node update-check/run.mjs
```

The last command copies the installed macOS App into a temporary directory. It injects the
built extension and checks the update command against the public release API. It never
installs an update. `verify-unified-release.yml` runs it on macOS against each candidate App with
`HPS_UPDATE_CHECK_SHIPPED=1` (nothing injected), as a blocking step. The runner's own tokens are
stripped from the App. The public read carries the job token only through the acceptance-only path:
the step sets `HPS_UPDATE_CHECK_TOKEN` (the job's `github.token`), and `run.mjs` adds
`HPS_UPDATE_CHECK_ACCEPTANCE=1`. `updateTransport.ts` `acceptanceCheckToken` honours the token only when
both are set (the flag exactly `1`), and only for the public latest-release read, never for the mirror or an
asset download. A normal launch sets neither, so users' public reads stay anonymous (D19).
`test/update-acceptance-token.smoke.mjs` proves it is ignored otherwise. Without it, a hosted runner's
shared IP exhausts the 60/h anonymous budget. A rate-limited answer still fails the step, with
the App's own words.
That proves the shipped updater runs and reads the public release; it is not previous stable -> rc, which
cannot be offered before publication (the updater reads only the latest published stable release), so
BB-022 and BB-028 stay manual. Windows is not covered. Platform CI runs the macOS swap and rollback fixtures and the Windows
PowerShell wrapper with a mocked installer. These do not replace a real upgrade and restart
of the packaged App on each OS.

A merge does not update installed Apps. A new App release and its public mirror are
necessary. Some older Apps with a broken updater need one manual reinstall (REQ-I10).

## Trial and classroom delivery

Personal trial and classroom sessions use one App artifact and one stable update channel.
A participation code selects the Service profile and the access limits. It does not select
a different App build. Publish each App release once to `hypeproof-studio-releases`. Then
verify both entry paths against that artifact. A successful mirror makes an update
available. It does not replace a running App and does not prove that the user restarted.

On macOS, the ordinary shortcut and the personal-trial shortcut must both open
`/Applications/HypeProof Studio.app`. A trial can keep separate user-data, extensions and
workspace directories. Its shortcut must not open an App under `releases/v*/`. Keep those
directories when you update. Label isolated App or Service copies for development as local
rehearsals. They do not prove that a public release reached the user.

For each release report, record these items separately for trial and for classroom:

- The public App tag, the asset digest and the source commit.
- After the restart: the executable path, the product version and commit, and the bundled
  extension version. An old process stays old even when a newer file is on disk.
- The Service endpoint and its `/v1/health` version. Confirm the profile with the existing
  authenticated API. Do not log the token.
- The Module version or pin. If there is no pin, record the compiled Service prompt revision.

A Service deployment reaches both profiles that use that Service. A local gateway continues
to serve its own code. App, Service and Module deployments stay separate. Do not rebuild the
App for a Service-only change. Do not report a localhost result as a public deployment.
Use the existing App updater for download, backup and restart. Do not add a trial updater.

If one entry path is old or not tested, report the delivery as incomplete. Name the missing
path and the action. See NAT-01/12 and the
[native trial laptop checks](../testing/studio-native-trial-laptop.md).

## Managed candidate drafts (#1758)

This opt-in build handoff stops at draft assets. It does not activate the daily
release engine, collect installed-App acceptance, approve a candidate or promote a
channel. The ordinary release flow above remains the default. Its Mac dispatch
now defaults to the workflow ref instead of silently checking out `main`.

After checking the actual account's public standard-runner eligibility and remaining
artifact/storage allowance, select `mode=create`, `managed_draft=true` in the existing
`release-cut` workflow. Its `create.mjs --managed-draft` path reuses version planning,
tags and release PRs. Both existing OS workflows receive the full candidate SHA as
`ref` and `candidate_sha`. Before any remote mutation, the candidate must contain the
exact reviewed `build-contract.mjs`, its artifact-identity helper and both builder
workflows. An older candidate is refused because its workflow code could ignore the
new inputs. No new provider, runner tier, service or model credential is introduced.

The annotated `vX.Y.Z-rc.N` tag stores `hps-managed-draft/1` with the candidate SHA,
that publication tag and final `vX.Y.Z` version. Both workflows check actual checkout,
workflow SHA and peeled tag SHA before build preparation. The annotation is
authoritative for managed mode: tag pushes and retries with missing or false inputs
still stop before automatic acceptance. Partial/malformed markers fail closed.
Conflicting version/ref inputs are rejected; inputs enter the shell through environment
variables, never interpolated shell source. The final version reaches the existing
pre-sign/pre-package stamping path; no post-sign version rewrite is added.

The managed draft contains the original packages and `draft-build-<platform>.json`.
That inventory binds source SHA, annotated tag object, final embedded App/extension
version, package name, byte size and SHA256. Windows requires the portable ZIP and
both User/System installers. Mac identity is read from the new ZIP's extracted App;
Windows identity is read from the portable smoke's extracted App. Before uploading,
the workflow compares the inventory again and checks the remote tag object and peeled
commit. It refuses published releases and never uses upload `--clobber`.

The inventory's `acceptance: NOT_RUN` and `promotion: NOT_AUTHORIZED` are deliberate.
An extracted App identity plus package hashes does not prove installer payload equality,
installed-App behavior, N-1→N update, signing/notarization, public Service behavior,
model budget, release-manager approval or same-byte channel promotion. It is not a
signed verifier receipt or a remote authorization boundary. Those require the release
engine's later evidence and publisher adapters. Do not manually start the existing
model-backed acceptance workflow for this draft: its current tag-version contract
expects the RC suffix and this managed handoff does not reserve model spend.

Use the release-cut workflow's `GITHUB_TOKEN` path for this handoff. Local/PAT tag pushes
can start a push build in addition to an explicit dispatch; this change does not promise
exactly-once builds, resumable dispatch or a measured zero-cost run. The durable tag
marker keeps both paths draft-only, but build deduplication and account quota reservations
belong to the subsequent engine adapter. Unknown quota or possible incremental spend
means do not start an operational build. Rebuilding a stable tag is not same-byte
promotion and remains outside this slice.

Offline controls (no GitHub CLI/API, OS build or model call):

```bash
node --test scripts/release/test/build-contract.test.mjs scripts/release/test/create.test.mjs scripts/release/test/release-cut.test.mjs
python3 scripts/check-workflow-shells.py
python3 scripts/docs-harness/check.py --min-score 95
```

Actual Mac/Windows build, install/update, manager approval, quota observation and
publication are **NOT_RUN** for this implementation. Standard-runner selection alone
is not proof that an account has no incremental charge.

## Rollback

If a public release is broken:

1. Open an issue with the label `release-blocker` in `hypeproof/hypeproof-studio`. It stops
   the next automatic release, which can contain the same fault.
2. Mark the broken version as a prerelease, first in `hypeproof/hypeproof-studio`, then in the
   mirror `hypeproof/hypeproof-studio-releases`:

   ```bash
   gh release edit <v tag> --repo hypeproof/hypeproof-studio --prerelease
   gh release edit <v tag> --repo hypeproof/hypeproof-studio-releases --prerelease
   ```

   Do not change it to a draft. `verify-unified-release.yml` publishes a draft when it runs
   again for this tag, and `mirror-release.yml` stops at a draft. Do not delete the release or
   the tag.
3. Check that both places give the version before:

   ```bash
   gh api repos/hypeproof/hypeproof-studio/releases/latest --jq .tag_name
   gh api repos/hypeproof/hypeproof-studio-releases/releases/latest --jq .tag_name
   ```

   All releases in the mirror have the same creation date, and GitHub uses that date to choose
   the latest one. So the mirror can give a wrong version. Then set the last public version there:

   ```bash
   gh release edit <last public v tag> --repo <the place that is wrong> --latest
   ```

   Read both places again.
4. Revert the cause on `main` with a PR.
5. Release the fix with a higher version number: through the [hotfix](#hotfix) process from the
   last version that is still public, or with the next normal release. Close the
   `release-blocker` issue when the fix is in. The normal release waits for that.

A withdrawal stops new downloads. A computer that has already downloaded the broken version
can still install it at the next quit. A Studio version that contains #5471 removes that download
at its next check (30 seconds after the start, then every 4 hours). A computer that already runs
the broken version keeps it until the fix arrives.

Do not use `--latest` to bring users back to an older version: the updater installs only a higher
one. Use it only in step 3, after the broken version is marked as a prerelease.

Keep the previous release artifact until the new release completes at least one workshop
or rehearsal. If the Service contract changed, the rollback must also keep token and
profile compatibility. If the App changed preview or storage behavior, the rollback must
keep the member's local `~/HypeProofGames` directory. Do not delete generated work.

This rollback process is a recommendation. The team has not confirmed it yet.

### S3 and S5 failure handling

S3 requires an issuer scoped only to the synthetic acceptance cohort/profile, with
`can_start_session`, `max_session_hours >= 1`, and `max_hours >= 1`. It opens a fresh
synthetic classroom seat for one hour, checks its served profile and activity binding,
and closes the session and confirms token revocation in `finally`. It sends no model
requests. It refuses an existing live session (`force: false`); rerun after that session
finishes. A cleanup failure is FAIL. There is no administrator-credential fallback.
The check remains NOT_RUN until the scoped secret is provisioned and does not prove
App installation or classroom rehearsal.

S5 selects the latest run/attempt for each workflow ID and job name. A superseded
failure in the same job is retained in GitHub history but does not fail the new result.
Different workflows with the same job name, missing jobs in newer runs, and external
checks remain independent. The selected pending run remains NOT_RUN; a selected
failure remains FAIL. Only the current release-cut run itself is omitted.

S5 also reads the latest completed run of `studio-native-mobile-nightly.yml` on `main`,
scheduled or dispatched, whatever commit it ran on (#4838). The iOS nightly set was red every day from
2026-12-09 and nobody saw it: the candidates it never ran on had nothing red on them. The
nightly's verdict joins the candidate's: a red nightly, or none completed on `main` within
36 h, is a FAIL, even while the candidate's own CI is still running. The cut then stops and
files its smoke-failure issue, which names the nightly run. A green nightly never turns a
running candidate into a PASS. S5 lists the last 50 completed runs on `main` and takes the one
that finished last (`updated_at`), because the list is ordered by creation and a rerun of an
older run can finish after a newer one. It reads them fresh on every check, so the settle step
and the final smoke run each see the current state: one GitHub call per check, at most 9 per
cut. A red scheduled nightly also posts once to #alerts and comments on (or opens) its one
failure issue (`apps/studio-native/scripts/nightly-failure-issue.py`). The post counts only
when Discord returns a message id; otherwise the nightly's `report` job fails after the issue
is written. One post per run ID: a pending marker is written on the issue before the post, and
a confirmed post replaces it with its message id. A rerun reads the markers on every failure
issue, open or closed, and does not post again when one confirms the run. A post that may have
arrived (no answer, or an HTTP 5xx), or a pending marker left behind, fails the job; a rerun
posts again and says it may repeat. An issue or comment listing that fills ten pages was not
read to the end: the job fails and posts nothing, because a receipt past it would be missed.
A run whose macOS jobs never got a runner tested nothing (#4844). Each attempt must prove it on
its own: at least one macOS job was cancelled with an empty runner name and an empty step list, as
GitHub lists such a job (a missing or null field is not evidence), no macOS job got a runner, and
the only other failure is the `iOS nightly set` merge job, which then had nothing to merge. One
attempt that does not prove it keeps the whole run red: a full rerun that got no runner, after an
attempt whose tests or merge failed, does not hide that failure, and that run's #alerts post is
made or retried. The `report` job writes nothing for a no-runner run: no issue, no comment, no
#alerts post, only a warning in its log. S5 counts a no-runner run neither red nor green: it
leaves the run out and judges the one that finished before it, so a run of capacity misses ends
as a stale nightly after 36 h. The same rule leaves a no-runner nightly run out of the
candidate's own check-runs. S5 reads jobs (every attempt) only of runs that are not green, at
most 3 for the nightly on `main` and 3 for nightly runs on the candidate per check.
Once a day at 09:47 KST, `studio-native-nightly-stale.yml` asks S5's own question without a cut
(#4868): `scripts/release/nightly-stale.mjs` reads the same runs and jobs with S5's functions,
and when no run S5 would judge ended within 36 h, or S5 finds no run that got a runner,
`apps/studio-native/scripts/nightly-stale-alert.py` posts that to #alerts with S5's own detail.
A red run within 36 h is not stale: the nightly's own failure post covers it. The check keeps no
state. Only the first attempt of the scheduled run on `main` posts, so #alerts hears at most once
a day; a dispatched run or a rerun prints what it would post. The post counts only with a Discord
message id. A failed or uncertain post fails the run and is not retried, because the next day's
run asks again. A run list it cannot read fails the run before the alert step.
The `nightly` job of `release-mac-rerun.yml` heals a night without Macs by itself. Every four hours
`scripts/release/nightly-rerun.mjs` looks at the newest nightly on `main`. When a macOS job of its
latest attempt never got a runner and no job that ran is red in any attempt, it uses GitHub's
"Re-run failed jobs": finished shards are kept, the missing ones ask again. It waits 3 h after an
attempt, makes at most 4 attempts, and does nothing while a nightly runs or within 24 h of a green
one. A test that ran and failed is never repeated, and S5's rule for the nightly is unchanged. The repository
variable `RELEASE_MAC_RERUN=off` stops it.
After a fix, a `workflow_dispatch` run of the nightly on `main` counts as the latest run, so
the cut does not wait for the next night; a dispatched run never posts to #alerts.
