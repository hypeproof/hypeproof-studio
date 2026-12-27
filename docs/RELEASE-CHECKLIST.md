# Studio Release Checklist

Use this checklist on release day. The rules and the reasons are in
[docs/dev/06-release-process.md](dev/06-release-process.md).

The previous checklist for v0.1.0 is archived in
[docs/archive/release/RELEASE-CHECKLIST-v0.1.0.md](archive/release/RELEASE-CHECKLIST-v0.1.0.md).

## 1. Before the cut

- [ ] Make sure that no class is live. The release workflows stop for a live session.
- [ ] Make sure that no issue labeled `release-blocker` is open in `hypeproof-studio`, `hypeproof-service` or
      `hypeprooflab`. release-cut (create) and release-promote list them and stop
      (`scripts/release/release-blockers.mjs`). Raise one with Harness `scripts/release/flag-blocker.sh`; close it when
      fixed. Never remove the label to pass the gate.
- [ ] Never merge a release PR by hand or by an agent. Only the release pipeline (`hypeproof-org-lab-bot` in
      release-auto or release-promote) merges it.

## Automatic release

When the repository variable `RELEASE_AUTO` is `on`, `release-auto.yml` promotes the open release PR's rc to stable
with no approval, but only when every gate in `scripts/release/auto-release.mjs` passes on that exact candidate:

- required CI
- acceptance on every configured platform
- notarization
- no `release-blocker` issue
- the black-box kit record (`hps-blackbox-kit/1`)
- the casebook P0 run
- no unhidden comment
- the release-deps record (`hps-release-deps/1`)
- no live class

A failed gate comments on the release PR, opens a `release-blocker` issue and posts to #alerts. Missing evidence
waits for the next hourly run. Hide a handled comment as Resolved, or it holds the release.

Nobody posts the kit and release-deps records by hand. The Harness evidence runner
(`scripts/release/evidence_runner.py`, a systemd user timer on the worker every 30 minutes) posts both as
`hypeproof-agent[bot]` when exactly one release PR is open and its head has no current record. It restarts the black-box
replica from Service and Lab `main` for every run, runs s16 on the second Mac, and posts nothing for a run that did not
finish. After three failed attempts on one head it opens a `release-blocker` issue in `hypeproof-service` and posts to
#alerts; it closes that issue itself once both records are posted.
Off switch: `gh variable set RELEASE_AUTO --body off --repo hypeproof/hypeproof-studio`. The publish gate reads it
too. With the variable off, the steps below (approval) apply unchanged.

**When the release is not automatic, the whole team is asked.** This happens when a gate failed, when evidence is
still missing six hours after the head commit, or when the switch is off. The pipeline then:
- posts an `hps-release-ask/1` comment on the release PR that @mentions all eight members, so GitHub emails each one;
- requests reviews from the release approvers (`releaseApprovers` in `config/release-auto.json`; canon: Harness
  `policy/authority.yaml`, area `studio-desktop-release`).

Harness `scripts/notify/stakeholders.py` relays the same ask to #team (one card mentioning everyone), by Discord DM,
by email when enabled, and to the approval inbox.

Only a release approver's review on the current head counts:
- Approve releases.
- Request changes holds.
- The first such answer wins, and a new head voids older answers.

**After publication** the pipeline checks that `releases/download/<tag>/sdk-seed.json` answers 200 and that every
tarball it lists is on the release. Then it posts "출시됨 vX" for the whole team (`hps-release-published/1`).
A failed check opens a `release-blocker` issue and posts to #alerts.
- [ ] Make sure that the PRs for this release are merged into `main`. Later merges go to
      the next release. A Chalk pin PR (`config/chalk-release.json` with `"ship": true`) must be merged before the rc tag is cut, because the build reads the pin at the release commit.
- [ ] Select the release manager for this week. The release manager is a member with
      write access.

## 2. Release cut

1. Open the Actions tab of `hypeproof/hypeproof-studio`.
2. Select the `release-cut` workflow.
3. Click **Run workflow**. Set `mode` to `create`.
4. Check scoped credentials before the cut. S3 requires `HPS_ACCEPTANCE_ISSUER` (missing as of 2026-10-16); S4 requires `HPS_CANARY_ISSUER`. Both are issuer tokens that live 60 days unless minted with another `--days`; `release-credential-expiry.yml` reads their expiry dates every morning and, from 7 days before, comments on one renewal issue and posts to #alerts each day until they are renewed. Provision missing credentials and rerun. Only an explicitly approved exception may set `accept_not_run`. The release PR then shows
   the `NOT_RUN` checks.
5. Wait for the run to finish. Read the job summary.

The cut's candidate is the newest `main` commit whose own CI has finished (`scripts/release/settle-candidate.mjs`), not
`main`'s head while its post-merge legs still run, which smoke reports as NOT_RUN. A failed commit is not skipped.
`--candidate <sha>` takes a commit as given. A new release PR closes the older open release PRs it supersedes, so one
release PR stays open; a PR whose `v` tag already exists is being published and is left alone.

- [ ] If smoke failed: open the smoke failure issue. Find the cause with the authors in the
      range. Merge a fix. Then run the release cut again.
- [ ] If smoke passed: record the rc tag, the two build runs and the release PR link.

## 3. rc build

The rc builds take one to two hours for each OS. They run the automatic E2E on macOS and
Windows. Then they publish the rc as a prerelease.

- [ ] Make sure that `verify-unified-release` passed for the rc tag.
- [ ] Install the rc build with the one-liner at the top of the prerelease notes. It
      installs beside the main App, in `~/Applications/HypeProof-RC-<version>/` with its own
      profile, and checks the zip's SHA-256 and the product version:

      ```bash
      curl -fsSL https://github.com/hypeproof/hypeproof-studio/releases/download/<rc tag>/install-mac.sh | bash
      ```

- [ ] Testers who want double-click files get `HypeProof-<rc tag>-Test-Kit.zip` from the
      same page. A browser download of a Mac zip is quarantined; the one-liner is not.
- [ ] Windows testers run the PowerShell line from the notes (or double-click
      `update-windows.cmd` on the rc page). It replaces the installed App:

      ```powershell
      irm https://github.com/hypeproof/hypeproof-studio/releases/download/<rc tag>/update-windows.cmd -OutFile "$env:TEMP\hps-update.cmd"; & "$env:TEMP\hps-update.cmd"
      ```

Installed Apps do not update to a prerelease. Install the rc build by hand.

## 4. Release manager check

Do these steps on the rc build.

1. Read section 3 of the release PR (dependency and deploy changes). Confirm what each PR
   needs before the release goes out.
2. Do each check in section 4 (feature checklist). Follow the `how to check` line.
3. Mark each item: `checked`, `could not check — <reason>`, or `problem → #<issue>`.
4. If an item has no `how to check` line, ask the author or read the linked issue.
5. Tick the boxes in the release PR.

- [ ] If you found a problem that blocks the release: do not approve. Open an issue. Merge
      a fix. Run the release cut again. It creates the next rc and updates the release PR.

### Chalk instructor checks (rc build with a Chalk pin that ships)

Do these steps when `config/chalk-release.json` has `"ship": true` at the release commit. They
need the rc App screen and two instructor turns, so no smoke script runs them. The two turns
use the instructor's own Claude subscription. They use no company model cost.

- [ ] Set `hypeproofChat.instructorSubscription` to `true`. Run "HypeProof: 강사 모드 열기".
      Make sure that the panel band shows "연결: 내 Claude 구독".
- [ ] Pick a model from the list (`opus`) and send one turn. Make sure that no notice line
      appears and that the band shows `opus` after the turn (the band shows the model that
      ran the turn). The model field is a list. There is no field to type a model id.
- [ ] Check a model outside the list. Set `hypeproofChat.instructorSubscription` to `false`, so
      that the band shows "연결: 서버". Type `haiku` in the "model-id 직접 입력 후 Enter" field
      and press Enter. Do not reload the window, because a reload clears the picked model.
      Set the setting back to `true` and run "HypeProof: 강사 모드 열기" again. Send one turn. Make sure that one notice line says
      "선택한 모델(haiku)을 쓸 수 없어 기본 모델(sonnet)로 답했습니다. 패널 위 모델 목록에서 모델을 고르세요."
      and that the band shows `sonnet` after the turn. The default model is set in
      `extensions/hypeproof-chat/src/localRuntime/releaseInstructorRuntime.ts`. If the band
      still shows "서버", stop. Mark the item `could not check — <reason>`.
- [ ] Record the cost: two turns on the instructor subscription, no company model cost. Mark
      each item as in this section: `checked`, `could not check — <reason>`, or
      `problem → #<issue>`.
- [ ] When you are done, set `hypeproofChat.instructorSubscription` back to its value before
      the check.

Learner-conditions rehearsal (Chalk, same window). Do these steps after the subscription
checks above. They need the rc App screen, so no smoke script runs them. Never show, copy or
paste the rehearsal code during these steps. Use a synthetic learner ID.

- [ ] Step 0, prepare: make one practice course and freeze a version. If its starter field is
      empty, the App refuses the freeze and cannot fill it. Fill "시작 예제·자료" in the web
      authoring screen and save first.
- [ ] Step 1, enter: in the course list, press "학생 조건으로 리허설", then pick the version and
      the learner ID. The code box is drawn at the end of the list, so scroll down. Do not leave
      the list tab until the box is visible: leaving it removes the box, and opening it again
      makes another code. If the notification has gone, open it again with "알림: 알림 표시".
      Press "이 창에서 학생 조건으로 들어가기". Make sure that the window reopens under learner
      conditions with the "리허설 중" band and "끝내고 돌아가기".
- [ ] Step 2, return after a report: send the rehearsal report. At "리허설 보고를 보냈습니다.
      강사로 돌아갈까요?" press "돌아가기". Make sure that the instructor seat, the original
      folder and Chalk instructor mode come back.
- [ ] Step 3, return without a report: enter again. Press "끝내고 돌아가기" without a report. At
      "리허설 보고를 보내지 않았습니다. 그래도 강사로 돌아갈까요?" press "돌아가기". Make sure that
      the result is the same as step 2.
- [ ] Step 4, restart: enter again, quit the App and start it again. Make sure that it asks
      "리허설 중에 앱이 닫혔습니다. 리허설을 이어갈까요, 끝내고 강사로 돌아갈까요?". Press "끝내고
      돌아가기". Make sure that the result is the same as step 2.
- [ ] Record the cost: zero or one learner turn, no company model cost. Mark each item as in
      this section: `checked`, `could not check — <reason>`, or `problem → #<issue>`.

## 5. Approval and publication

1. Approve the release PR. Use an account with write access.
2. Make sure that the approval is on the latest commit of the release PR.

Until the approval workflow exists, also do these steps:

3. Push the `v` tag on the rc commit. Replace the version and the rc number:

   ```bash
   git fetch origin --tags
   git tag v2026.1013.0 'v2026.1013.0-rc.1^{}'
   git push origin v2026.1013.0
   ```

4. Wait for the `v` tag builds and `verify-unified-release`. The publish gate checks the
   approval. Then the release becomes public and the mirror updates.
5. Merge the release PR.

- [ ] If the release stayed a draft: read the publish gate result in the job summary. Fix
      the cause. Run `verify-unified-release` again for the tag.

## 6. After publication

Record these items separately for the personal trial path and the classroom path.
The reason for each item is in
[Trial and classroom delivery](dev/06-release-process.md#trial-and-classroom-delivery).

- [ ] The public App tag, the asset digest and the source commit.
- [ ] After the restart: the executable path, the App version and commit, and the bundled
      extension version.
- [ ] The Service `/v1/health` version and the profile, from the authenticated API.
- [ ] The Module pin, or the compiled Service prompt revision.
- [ ] On macOS, both shortcuts open `/Applications/HypeProof Studio.app`.
- [ ] If one path is old or not tested, report the delivery as incomplete. Name the path and
      the action.

## 7. Endpoint or configuration change

When a default that the App ships changes (for example the Service host), all distributed
builds are old. Do a full release, and also do these steps:

- [ ] Find the groups of users first. Send one message for each group, not one message for all.
  - Users of an old build need the new build.
  - Users of the current build already have the new default. Do not send them a settings change.
  - Users without a token get 401 or 403 for every URL. Tell them how to get a token.
- [ ] Before you send a message, follow its steps on a clean installation. If you cannot
      reproduce the failure that it fixes, the message is wrong.
- [ ] On the new build, tell users to remove an old `hypeproofChat.proxyUrl` setting.
      An old setting hides the new default.

## 8. Hotfix

Use the [hotfix process](dev/06-release-process.md#hotfix). Skip sections 3 to 5 of this
checklist. Do sections 6 and 7.

- [ ] The hotfix PR goes into `hotfix/<last v tag>` and has the `hotfix` label.
- [ ] CI and smoke passed.
- [ ] The tag is the next version number of the day.
- [ ] The forward-port PR to `main` is open.

## 9. Rollback

Use the [rollback process](dev/06-release-process.md#rollback).

- [ ] Change the broken release to a draft or a prerelease in the main repository and in the
      public mirror.
- [ ] Revert the cause on `main`.
- [ ] Release the fix as a hotfix.
