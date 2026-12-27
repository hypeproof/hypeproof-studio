// Controls for release promotion (#3172). Pure decisions plus the workflow wiring; no GitHub calls.
//   node --test scripts/release/test/promote.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync, spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {acceptanceSource, branchVersion, completionMatches, promotionDecision, recordedRcTag, uploadPlan} from '../promote.mjs';
import {buildTagMessage, expectedAppVersion, resolveBuildContract} from '../build-contract.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const V = 'v2026.1029.0', RC = `${V}-rc.2`;
const CAND = 'a'.repeat(40), HEAD = 'b'.repeat(40), OTHER = 'c'.repeat(40);
const digest = c => `sha256:${c.repeat(64)}`;
const rcAssets = [
  {name: 'HypeProof-Studio-darwin-arm64.zip', digest: digest('1')},
  {name: 'HypeProof.StudioSetup-x64-1.116.07246.exe', digest: digest('2')},
  {name: 'unified-acceptance.json', digest: digest('3')},
  {name: 'install-mac.sh', digest: digest('4')},
  {name: `HypeProof-${RC}-Test-Kit.zip`, digest: digest('5')},
  {name: 'claude-agent-sdk-darwin-arm64-0.3.299.tgz', digest: digest('6')},
];
// The release casebook (#3429): the candidate's P0 cases and the release PR's comments since the head.
const P0 = ['BB-001', 'BB-005'];
const HEAD_DATE = '2026-10-29T10:00:00Z';
const comment = (user, body, at = '2026-10-29T11:00:00Z', association = 'MEMBER') => ({user, association, created_at: at, body, url: 'u'});
// No run at the head, so the override lists every P0 case as not run (hps-release-override/1).
const WAIVER = ['```json', JSON.stringify({schema: 'hps-release-override/1', waives: {blocked: [], not_run: P0}}), '```'].join('\n');
const OVERRIDE = comment('jayleekr', `Release manager override: P0 run by hand on the pre-tester Mac; results in the thread\n\n${WAIVER}`);
const good = () => ({
  pr: {number: 3159, state: 'open', merged: false, labels: ['release'], base: 'main', headRef: `release/${V}`, head: HEAD,
    headDate: HEAD_DATE, comments: [OVERRIDE], reviews: [{user: 'minhan', state: 'APPROVED', commit: HEAD}]},
  p0: P0,
  commit: {sha: HEAD, parents: [CAND], message: `release: record ${RC}`, files: [`releases/${V}.md`]},
  rcTags: [{name: `${V}-rc.1`, sha: OTHER}, {name: RC, sha: CAND}],
  writers: new Set(['minhan']), vTagSha: '',
  rcRelease: {isDraft: false, assets: rcAssets}, mergeState: 'CLEAN',
});
const with_ = (patch) => { const f = good(); for (const [k, v] of Object.entries(patch)) f[k] = typeof v === 'function' ? v(f[k]) : v; return f; };

test('branch and record parsing', () => {
  assert.equal(branchVersion(`release/${V}`), V);
  for (const ref of ['release/v2026.1029', `release/${V}-rc.1`, `hotfix/${V}`, `release/${V}/x`, '']) assert.equal(branchVersion(ref), null);
  assert.equal(recordedRcTag(`release: record ${RC}\n\nbody`, V), RC);
  assert.equal(recordedRcTag(`release: record v2026.1028.0-rc.1`, V), null, 'another version');
  assert.equal(recordedRcTag(`release: record ${V}-rc.0`, V), null);
  assert.equal(recordedRcTag(`chore: record ${RC}`, V), null);
});

test('positive control: a writer approval on the head of a release-record commit promotes the recorded rc', () => {
  const v = promotionDecision(good());
  assert.equal(v.allow, true, v.reasons.join('\n'));
  assert.deepEqual([v.version, v.rcTag, v.candidate], [V, RC, CAND]);
  // App packages and the receipts only: per-tag files (installer, Test Kit, SDK seed) are regenerated for the v tag.
  assert.deepEqual(v.assets, ['HypeProof-Studio-darwin-arm64.zip', 'HypeProof.StudioSetup-x64-1.116.07246.exe', 'unified-acceptance.json']);
  // A rerun after the merge, with the v tag already on the rc commit, still passes.
  assert.equal(promotionDecision(with_({pr: pr => ({...pr, state: 'closed', merged: true}), vTagSha: CAND})).allow, true);
});

test('negative controls: every way the approval, the branch or the rc can be wrong is refused', () => {
  const cases = {
    'not a release branch': {pr: pr => ({...pr, headRef: 'feat/x'})},
    'base not main': {pr: pr => ({...pr, base: 'hotfix/v2026.1028.0'})},
    'no release label': {pr: pr => ({...pr, labels: []})},
    'closed unmerged': {pr: pr => ({...pr, state: 'closed'})},
    'stale approval (earlier candidate)': {pr: pr => ({...pr, reviews: [{user: 'minhan', state: 'APPROVED', commit: OTHER}]})},
    'non-writer approval': {pr: pr => ({...pr, reviews: [{user: 'outsider', state: 'APPROVED', commit: HEAD}]})},
    'approval withdrawn': {pr: pr => ({...pr, reviews: [{user: 'minhan', state: 'APPROVED', commit: HEAD}, {user: 'minhan', state: 'CHANGES_REQUESTED', commit: HEAD}]})},
    'extra file on the release branch': {commit: c => ({...c, files: [`releases/${V}.md`, 'scripts/release/promote.mjs']})},
    'merge commit head': {commit: c => ({...c, parents: [CAND, OTHER]})},
    'head lookup mismatch': {commit: c => ({...c, sha: OTHER})},
    'no rc recorded': {commit: c => ({...c, message: 'release: notes'})},
    'recorded rc missing': {rcTags: [{name: `${V}-rc.1`, sha: OTHER}]},
    'rc on another commit': {rcTags: [{name: RC, sha: OTHER}]},
    'v tag elsewhere': {vTagSha: OTHER},
    'rc not uploaded': {rcRelease: null},
    'rc still draft (not accepted)': {rcRelease: r => ({...r, isDraft: true})},
    'rc without receipts': {rcRelease: r => ({...r, assets: r.assets.filter(a => a.name !== 'unified-acceptance.json')})},
    'rc without packages': {rcRelease: r => ({...r, assets: r.assets.filter(a => a.name === 'unified-acceptance.json')})},
    'required check (extension / smoke) pending or failed': {mergeState: 'BLOCKED'},
    'merge state unread': {mergeState: ''},
    'merge state still unknown': {mergeState: 'UNKNOWN'},
    'conflicting release branch': {mergeState: 'DIRTY'},
    // #3513: the casebook gate of #3429 applies at promotion too, not only at publication.
    'casebook P0 list not read': {p0: undefined},
    'casebook neither run nor overridden': {pr: pr => ({...pr, comments: []})},
    'override without the waived-case list': {pr: pr => ({...pr, comments: [comment('jayleekr', 'Release manager override: P0 run by hand on the pre-tester Mac; results in the thread')]})},
    'override without a reason': {pr: pr => ({...pr, comments: [comment('jayleekr', `Release manager override\n\n${WAIVER}`)]})},
    'override by a non-approving writer': {pr: pr => ({...pr, comments: [comment('otherwriter', OVERRIDE.body)]})},
    'override older than the head commit': {pr: pr => ({...pr, comments: [{...OVERRIDE, created_at: '2026-10-29T09:00:00Z'}]})},
  };
  for (const [name, patch] of Object.entries(cases)) {
    const v = promotionDecision(with_(patch));
    assert.equal(v.allow, false, name);
    assert.ok(v.reasons.length, `${name}: a refusal names its reason`);
  }
});

test('#3513: the casebook evidence the publish gate needs reaches it from promotion', () => {
  const v = promotionDecision(good());
  assert.match(v.reasons.join('\n'), /casebook: release manager override by jayleekr/);
  // The approving writer may override too, and an empty P0 list needs neither run nor override.
  assert.equal(promotionDecision(with_({pr: pr => ({...pr, comments: [comment('minhan', OVERRIDE.body)]})})).allow, true);
  assert.equal(promotionDecision(with_({p0: [], pr: pr => ({...pr, comments: []})})).allow, true);
  const refused = promotionDecision(with_({pr: pr => ({...pr, comments: []})}));
  assert.match(refused.reasons.join('\n'), /casebook not run at the head: no hps-blackbox-run\/1 PASS for P0 BB-001, BB-005/);
  assert.doesNotMatch(refused.reasons.join('\n'), /^hotfix:/m, 'promotion names only the approval route');
  assert.match(promotionDecision(with_({p0: undefined})).reasons.join('\n'), /casebook P0 list was not read/);
});

test('#3512: a release PR whose required checks are not green is refused before the v tag', () => {
  const mergeReason = facts => promotionDecision(facts).reasons.find(r => /required check|would not accept the merge/.test(r));
  const blocked = promotionDecision(with_({mergeState: 'BLOCKED'}));
  assert.equal(blocked.allow, false);
  assert.match(blocked.reasons[0], /required check on the release PR head is not green yet \(extension \/ smoke/);
  for (const state of ['', 'UNKNOWN', 'DIRTY', 'DRAFT']) assert.match(mergeReason(with_({mergeState: state})), /would not accept the merge/, state);
  // A failing check main does not require leaves the merge to GitHub, as do CLEAN and HAS_HOOKS.
  for (const state of ['CLEAN', 'UNSTABLE', 'HAS_HOOKS']) assert.equal(mergeReason(with_({mergeState: state})), undefined, state);
  // After the merge the state no longer matters, so a rerun still finishes the release.
  assert.equal(mergeReason(with_({pr: pr => ({...pr, state: 'closed', merged: true}), vTagSha: CAND, mergeState: ''})), undefined);
});

test('upload plan: missing files upload, same bytes skip, other bytes or foreign packages refuse', () => {
  const wanted = [{name: 'a.zip', sha256: '1'.repeat(64)}, {name: 'unified-acceptance.json', sha256: '3'.repeat(64)}];
  assert.deepEqual(uploadPlan([], wanted), {upload: ['a.zip', 'unified-acceptance.json'], problems: []});
  assert.deepEqual(uploadPlan([{name: 'a.zip', digest: digest('1')}, {name: 'install-mac.sh', digest: digest('9')}], wanted),
    {upload: ['unified-acceptance.json'], problems: []});
  // 2026-10-29: the hand-pushed v2026.1029.0 draft holds a 4-min repack, not the rc's zip.
  assert.equal(uploadPlan([{name: 'a.zip', digest: digest('7')}], wanted).problems.length, 1);
  assert.equal(uploadPlan([{name: 'a.zip', digest: null}], wanted).problems.length, 1, 'an unknown digest is not a match');
  assert.equal(uploadPlan([{name: 'HypeProof.StudioSetup-x64-9.exe', digest: digest('8')}], wanted).problems.length, 1);
});

test('acceptance reuse: only the receipt of a published rc at the same commit', () => {
  const hash = '3'.repeat(64);
  const rc = {tag: RC, sha: CAND, isDraft: false, assets: [{name: 'unified-acceptance.json', digest: `sha256:${hash}`}]};
  assert.equal(acceptanceSource({tag: V, tagSha: CAND, acceptanceSha256: hash, rcReleases: [rc]}).reuse, true);
  for (const [name, input] of Object.entries({
    'rc tag': {tag: RC},
    'no receipt on the draft': {acceptanceSha256: ''},
    'different receipt bytes': {acceptanceSha256: '4'.repeat(64)},
    'rc still draft': {rcReleases: [{...rc, isDraft: true}]},
    'rc on another commit': {rcReleases: [{...rc, sha: OTHER}]},
    'rc of another version': {rcReleases: [{...rc, tag: 'v2026.1028.0-rc.1'}]},
  })) assert.equal(acceptanceSource({tag: V, tagSha: CAND, acceptanceSha256: hash, rcReleases: [rc], ...input}).reuse, false, name);
});

test('release-cut rcs carry final-version bytes; older rcs keep their rc version', () => {
  const plan = {candidate: CAND, version: V, rcTag: RC};
  const message = buildTagMessage(plan);
  assert.match(message, /^hps-release-candidate\/1\n/);
  assert.equal(expectedAppVersion(RC, message), '2026.1029.0');
  assert.equal(expectedAppVersion(RC, `${V} candidate (release-cut)`), '2026.1029.0-rc.2', 'an rc cut before #3172');
  assert.equal(expectedAppVersion(V, ''), '2026.1029.0');
  assert.equal(expectedAppVersion(RC, buildTagMessage(plan, {managedDraft: true})), '2026.1029.0');
  const request = {eventName: 'workflow_dispatch', githubRef: `refs/tags/${RC}`, githubSha: CAND, head: CAND, tagCommit: CAND,
    tagObject: OTHER, tagMessage: message, inputs: {ref: CAND}};
  const contract = resolveBuildContract(request);
  assert.equal(contract.releaseVersion, '2026.1029.0');
  assert.equal(contract.managedDraft, false);
  assert.equal(contract.autoAcceptance, true, 'the rc is still accepted and published as a prerelease');
  // A marker for another commit, another tag or a malformed one fails before any build step.
  for (const tagMessage of [buildTagMessage({...plan, candidate: OTHER}), buildTagMessage({...plan, rcTag: `${V}-rc.3`}),
    'hps-release-candidate/1', 'hps-release-candidate/1\n{}', 'HPS-RELEASE-CANDIDATE/2\n{}']) {
    assert.throws(() => resolveBuildContract({...request, tagMessage}), /Build contract:/, tagMessage);
  }
  assert.throws(() => expectedAppVersion('main', ''), /Build contract:/);
});

function workflow(name) {
  return JSON.parse(execFileSync('python3', ['-c', 'import json,sys,yaml; print(json.dumps(yaml.safe_load(open(sys.argv[1]))))',
    `${root}.github/workflows/${name}`], {encoding: 'utf8'}));
}

test('release-promote runs main\'s code on an approval and never on another review', () => {
  const doc = workflow('release-promote.yml'), job = doc.jobs.promote;
  assert.deepEqual(doc[true].pull_request_review.types, ['submitted']);
  assert.match(job.if, /github\.event\.review\.state == 'approved'/);
  assert.match(job.if, /contains\(github\.event\.pull_request\.labels\.\*\.name, 'release'\)/);
  assert.equal(job.steps[0].with.ref, '${{ github.event.repository.default_branch }}');
  for (const step of job.steps) assert.doesNotMatch(step.run ?? '', /\$\{\{/, 'values enter the shell through env');
  const promote = job.steps.find(s => s.name === 'Promote the approved rc');
  assert.equal(promote.env.GH_TOKEN, '${{ github.token }}', 'the workflow token: its tag push starts no build');
});

test('verify-unified-release: a promoted release skips acceptance only on reusable receipts and still passes the gate', () => {
  const doc = workflow('verify-unified-release.yml');
  const text = fs.readFileSync(`${root}.github/workflows/verify-unified-release.yml`, 'utf8');
  assert.doesNotMatch(text, /TAG#v/, 'the expected App version comes from build-contract.mjs app-version');
  assert.match(doc.jobs.acceptance.if, /needs\.candidate\.outputs\.accepted != 'true'/);
  assert.match(doc.jobs.publish.if, /needs\.acceptance\.result == 'skipped' && needs\.candidate\.outputs\.accepted == 'true'/);
  assert.match(doc.jobs.publish.if, /needs\.candidate\.result == 'success'/);
  const names = doc.jobs.publish.steps.map(s => s.name);
  for (const name of ['Confirm the public Service still matches acceptance', 'Live-session freeze immediately before publication',
    'Publish gate — approved release PR or hotfix']) assert.ok(names.includes(name), name);
});

test('REQ-STUDIO-MAS-PACKAGE: only a published stable release starts its Mac App Store build, from main with the clean-start gate', () => {
  const verify = workflow('verify-unified-release.yml');
  const steps = verify.jobs.publish.steps;
  assert.equal(steps.filter(s => /studio-mas-build\.yml --repo/.test(s.run ?? '')).length, 1, 'one start per release');
  const step = steps.find(s => /studio-mas-build\.yml --repo/.test(s.run ?? ''));
  assert.equal(step.if, "${{ !cancelled() && steps.publish.outputs.public == 'true' && !contains(inputs.tag, '-') }}");
  assert.equal(step['continue-on-error'], true, 'the release is already public');
  // What the start hands over must be what the store workflow takes, and an upload needs a clean sandbox start.
  const mas = workflow('studio-mas-build.yml');
  assert.deepEqual(Object.keys((mas.on ?? mas.true).workflow_dispatch.inputs), ['tag', 'upload']);
  assert.match(mas.jobs.prepare.steps.find(s => s.name === 'Start it under App Sandbox').run, /"\$UPLOAD" == true \]\]; then args\+=\(--require-clean\)/);
  // A push or a merge starts neither the publication nor the store upload.
  for (const w of [verify, mas]) assert.deepEqual(Object.keys(w.on ?? w.true), ['workflow_dispatch']);
});

// Runs the publish step and the Mac App Store step the way the job does, with a stand-in `gh` that
// records each call and fails the one that matches `fail`.
function publishTail({tag = 'v2026.1214.0', fail = '', macPackage = true} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hps-publish-tail-'));
  try {
    const at = name => path.join(dir, name);
    fs.mkdirSync(at('bin')); fs.mkdirSync(at('dist'));
    if (macPackage) fs.writeFileSync(at('dist/HypeProof-Studio-darwin-arm64.zip'), '');
    fs.writeFileSync(at('bin/gh'), `#!/bin/bash
echo "$*" >> "${at('calls')}"
if [[ -n "$FAIL" && "$*" == *"$FAIL"* ]]; then exit 1; fi
if [[ "$*" == *isDraft* ]]; then echo true; fi
`, {mode: 0o755});
    fs.writeFileSync(at('bin/node'), '#!/bin/bash\nexit 0\n', {mode: 0o755});
    fs.writeFileSync(at('output'), ''); fs.writeFileSync(at('calls'), '');
    const run = step => spawnSync('bash', ['-e', '-c', step.run], {cwd: dir, encoding: 'utf8', env: {
      PATH: `${at('bin')}:/usr/bin:/bin`, FAIL: fail, TAG: tag, SOURCE_SHA: 'a'.repeat(40), GITHUB_REPOSITORY: 'hypeproof/hypeproof-studio', GITHUB_OUTPUT: at('output')}});
    const steps = workflow('verify-unified-release.yml').jobs.publish.steps;
    const publish = steps.findIndex(s => s.id === 'publish');
    const store = steps.findIndex(s => /studio-mas-build\.yml --repo/.test(s.run ?? ''));
    assert.equal(store, publish + 1);
    const published = run(steps[publish]);
    // GitHub keeps what a failed step wrote to GITHUB_OUTPUT, and adds success() to a condition that has no status function.
    const condition = steps[store].if;
    const status = /\b(always|cancelled|failure|success)\(\)/.test(condition) || published.status === 0;
    const isPublic = /^public=true$/m.test(fs.readFileSync(at('output'), 'utf8'));
    const starts = status && (!condition.includes('steps.publish.outputs.public') || isPublic) && !tag.includes('-');
    const started = starts ? run(steps[store]) : null;
    const calls = fs.readFileSync(at('calls'), 'utf8').split('\n');
    return {published: published.status, started: started?.status, output: started?.stdout ?? '',
      store: calls.filter(c => c.includes('studio-mas-build.yml')), public: calls.some(c => c.includes('--draft=false'))};
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
}

test('REQ-STUDIO-MAS-PACKAGE: the store build starts once the release is public, whatever later dispatch fails', () => {
  const start = 'workflow run studio-mas-build.yml --repo hypeproof/hypeproof-studio --ref main -f tag=v2026.1214.0 -f upload=true';
  const good = publishTail();
  assert.deepEqual([good.published, good.started, good.store], [0, 0, [start]]);
  // #4771 review: the step above fails after the release is public, and the job cannot be rerun for a public release.
  for (const fail of ['mirror-release.yml', 'notify-release-published.yml']) {
    const tail = publishTail({fail});
    assert.notEqual(tail.published, 0, fail);
    assert.equal(tail.public, true, fail);
    assert.deepEqual([tail.started, tail.store], [0, [start]], fail);
  }
});

test('REQ-STUDIO-MAS-PACKAGE: no store build for a refused publication, an rc or a release without a Mac package', () => {
  for (const fail of ['isDraft', 'release upload', '--draft=false']) {
    const tail = publishTail({fail});
    assert.notEqual(tail.published, 0, fail);
    assert.deepEqual(tail.store, [], fail);
  }
  assert.deepEqual(publishTail({tag: 'v2026.1214.0-rc.1'}).store, []);
  const noMac = publishTail({macPackage: false});
  assert.deepEqual([noMac.started, noMac.store], [0, []]);
  assert.match(noMac.output, /no Mac package/);
  const refused = publishTail({fail: 'studio-mas-build.yml'});
  assert.notEqual(refused.started, 0);
  assert.match(refused.output, /::warning::.*run studio-mas-build\.yml with tag v2026\.1214\.0/);
});

test('#3513: studio-pr-ci runs every release control, so a change that breaks one fails its PR', () => {
  const text = fs.readFileSync(`${root}.github/workflows/pr-ci.yml`, 'utf8');
  const files = fs.readdirSync(`${root}scripts/release/test`).filter(f => f.endsWith('.test.mjs'));
  const missing = files.filter(f => !text.includes(`scripts/release/test/${f}`));
  assert.deepEqual(missing, [], 'add these to a `node --test` line in .github/workflows/pr-ci.yml');
  // release-promote's own Controls step runs these two before it touches a tag.
  assert.match(fs.readFileSync(`${root}.github/workflows/release-promote.yml`, 'utf8'), /node --test scripts\/release\/test\/promote\.test\.mjs scripts\/release\/test\/publish-gate\.test\.mjs/);
});


test('completion wakes only the current same-repository release identity and never supplies approval', () => {
  const repo = 'hypeproof/hypeproof-studio';
  const facts = good();
  const ci = {workflow_run: {name: 'studio-pr-ci', conclusion: 'success', event: 'pull_request',
    head_repository: {full_name: repo}, head_sha: HEAD, head_branch: facts.pr.headRef}};
  const acceptance = {workflow_run: {...ci.workflow_run, name: 'Verify and publish Unified Studio',
    event: 'workflow_dispatch', head_sha: CAND}};
  assert.equal(completionMatches(ci, facts, repo), true);
  assert.equal(completionMatches(acceptance, facts, repo), true);
  for (const patch of [{conclusion: 'failure'}, {head_sha: OTHER}, {head_branch: 'unrelated'},
    {head_repository: {full_name: 'outside/fork'}}, {event: 'push'}, {name: 'other workflow'}]) {
    assert.equal(completionMatches({workflow_run: {...ci.workflow_run, ...patch}}, facts, repo), false);
  }
  assert.equal(completionMatches(acceptance, {...facts, commit: {...facts.commit, parents: [OTHER]}}, repo), false);
  assert.equal(completionMatches(ci, {...facts, pr: {...facts.pr, state: 'closed'}}, repo), false);
  const unapproved = {...facts, pr: {...facts.pr, reviews: []}};
  assert.equal(completionMatches(ci, unapproved, repo), true);
  assert.equal(promotionDecision(unapproved).allow, false);
  assert.equal(promotionDecision({...facts, mergeState: 'BLOCKED'}).allow, false);
  const doc = workflow('release-promote.yml');
  assert.deepEqual(doc[true].workflow_run.workflows, ['studio-pr-ci', 'Verify and publish Unified Studio']);
  assert.equal(doc.concurrency.group, 'release-promote');
  assert.equal(workflow('release-auto.yml').concurrency.group, doc.concurrency.group,
    'automatic authority and approved completion must not race the same tag or draft');
  assert.match(doc.jobs.promote.steps.find(s => s.name === 'Promote the approved rc').run, /promote.mjs resume/);
});
