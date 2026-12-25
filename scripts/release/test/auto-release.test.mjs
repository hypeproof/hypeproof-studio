// Controls for the automatic release gates and the hps-auto-release/1 authority. No GitHub or git calls.
//   node --test scripts/release/test/auto-release.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {AUTO_SCHEMA, DEPS_SCHEMA, KIT_SCHEMA, REQUIRED_GATES, autoAuthority, depsEvidence, holds, kitEvidence} from '../auto-release-record.mjs';
import {autoGates, blockerTitle, loadPolicy, machineStall, recordBody, splitBlockers} from '../auto-release.mjs';
import {decide} from '../publish-gate.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const policy = loadPolicy();
const CAND = 'c'.repeat(40);
const HEAD = 'h'.repeat(40).replace(/h/g, 'a');
const HEAD_DATE = '2026-11-16T02:00:00Z';
const SCEN = policy.blackboxKit.requiredScenarios;
const block = obj => '```json\n' + JSON.stringify(obj) + '\n```';
const at = (min) => `2026-11-16T0${2 + Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}:00Z`;

function kitComment(over = {}, user = 'hypeproof-agent[bot]', minute = 10) {
  return {user, created_at: at(minute), url: 'https://x/kit', minimized: false,
    body: block({schema: KIT_SCHEMA, candidate: CAND, service: 's'.repeat(40), lab: 'l'.repeat(40),
      scenarios: Object.fromEntries(SCEN.map(s => [s, 'PASS'])), ...over})};
}
const depsComment = (verdict = 'PASS', user = 'hypeproof-agent[bot]') => ({user, created_at: at(11), url: 'https://x/deps', minimized: false,
  body: block({schema: DEPS_SCHEMA, candidate: CAND, verdict, registry_digest: 'abc123def456aa'})});

function facts(over = {}) {
  const {promotion: promo, ...rest} = over;
  const comments = over.comments ?? [kitComment(), depsComment()];
  const pr = {number: 4254, head: HEAD, headDate: HEAD_DATE, headRef: 'release/v2026.1116.0', labels: ['release'], reviews: [], comments};
  return {
    enabled: true, candidate: CAND, rcTag: 'v2026.1116.0-rc.1',
    promotion: {pr, mergeState: 'CLEAN', p0: [], ...(promo ?? {})},
    structural: {allow: true, rcTag: 'v2026.1116.0-rc.1'},
    acceptance: {receipts: [{platform: 'darwin-arm64', status: 'PASS', sourceSha: CAND}, {platform: 'win32-x64', status: 'PASS', sourceSha: CAND}]},
    platforms: ['darwin-arm64', 'win32-x64'],
    macReceipt: {notarization: {status: 'Accepted', submission_id: 'id-1'}},
    blockers: {allow: true, blockers: [], reasons: []},
    live: 'proceed', comments, casebookCases: [],
    ...rest,
  };
}
const status = (v, id) => v.gates.find(g => g.id === id).status;

test('every gate PASS on the exact candidate gives PASS (positive control)', () => {
  const v = autoGates(facts(), policy);
  assert.equal(v.verdict, 'PASS', JSON.stringify(v.gates));
  assert.deepEqual(v.gates.map(g => g.id).sort(), [...REQUIRED_GATES].sort());
});

test('the kill switch off does nothing', () => {
  assert.equal(autoGates(facts({enabled: false}), policy).verdict, 'OFF');
});

test('each failing gate stops the release (FAIL)', () => {
  const cases = [
    ['acceptance', facts({acceptance: {receipts: [{platform: 'darwin-arm64', status: 'FAIL', sourceSha: CAND}]}})],
    ['notarization', facts({macReceipt: {notarization: {status: 'Invalid'}}})],
    ['blockers', facts({blockers: {allow: false, blockers: [{url: 'u'}], reasons: ['open release-blocker: u']}})],
    ['blackbox-kit', facts({comments: [kitComment({scenarios: {...Object.fromEntries(SCEN.map(s => [s, 'PASS'])), s3: 'FAIL'}}), depsComment()]})],
    ['release-deps', facts({comments: [kitComment(), depsComment('FAIL')]})],
    ['holds', facts({comments: [kitComment(), depsComment(), {user: 'TJ-kr', created_at: at(5), body: 'Heads-up before approving: #4204 is missing', url: 'https://x/warn', minimized: false}]})],
    ['release-pr', facts({structural: {allow: false, reasons: ['#4254: head commit changes a.js, not only releases/v.md']}})],
    ['required-ci', facts({promotion: {mergeState: 'DIRTY'}})],
  ];
  for (const [id, f] of cases) {
    const v = autoGates(f, policy);
    assert.equal(v.verdict, 'FAIL', id);
    assert.equal(status(v, id), 'FAIL', id);
  }
});

test('missing evidence waits instead of failing', () => {
  const cases = [
    ['blackbox-kit', facts({comments: [depsComment()]})],
    ['release-deps', facts({comments: [kitComment()]})],
    ['acceptance', facts({acceptance: null})],
    ['notarization', facts({macReceipt: null})],
    ['freeze', facts({live: 'blocked'})],
    ['freeze', facts({live: ''})],
    ['required-ci', facts({promotion: {mergeState: 'BLOCKED'}})],
    ['blockers', facts({blockers: {allow: false, blockers: [], reasons: ['cannot read']}})],
  ];
  for (const [id, f] of cases) {
    const v = autoGates(f, policy);
    assert.equal(v.verdict, 'WAIT', id);
    assert.equal(status(v, id), 'WAIT', id);
  }
});

test('evidence from an untrusted reporter, another candidate or before the head commit does not count', () => {
  const pr = {number: 1, head: HEAD, headDate: HEAD_DATE};
  assert.equal(kitEvidence({pr: {...pr, comments: [kitComment({}, 'someone')]}, candidate: CAND, reporters: policy.evidenceReporters, required: SCEN}).status, 'WAIT');
  assert.equal(kitEvidence({pr: {...pr, comments: [kitComment({candidate: 'd'.repeat(40)})]}, candidate: CAND, reporters: policy.evidenceReporters, required: SCEN}).status, 'WAIT');
  const early = {...kitComment(), created_at: '2026-11-16T01:00:00Z'};
  assert.equal(kitEvidence({pr: {...pr, comments: [early]}, candidate: CAND, reporters: policy.evidenceReporters, required: SCEN}).status, 'WAIT');
  // a scenario added to the required list (e.g. concept conformance) waits until the kit reports it
  assert.equal(kitEvidence({pr: {...pr, comments: [kitComment()]}, candidate: CAND, reporters: policy.evidenceReporters, required: [...SCEN, 's99']}).status, 'WAIT');
  assert.equal(depsEvidence({pr: {...pr, comments: [depsComment('PASS', 'someone')]}, candidate: CAND, reporters: policy.evidenceReporters}).status, 'WAIT');
});

// #4883: the kit gained s18 on 2026-11-18 and the required list stayed at s1..s17 for a month. A posted s18 FAIL
// was still caught, but a record without s18 passed. The gate now holds the kit and the list to the same set.
test('the kit gate holds the reported scenarios and the required list to the same set (#4883)', () => {
  const pr = {number: 1, head: HEAD, headDate: HEAD_DATE};
  const kit = (scenarios, required = SCEN) => kitEvidence({pr: {...pr, comments: [kitComment({scenarios})]}, candidate: CAND, reporters: policy.evidenceReporters, required});
  const all = Object.fromEntries(SCEN.map(s => [s, 'PASS']));
  assert.ok(SCEN.includes('s18'), 'the policy requires s18, the opening question');
  // positive control: exactly the required scenarios, all PASS
  assert.deepEqual(kit(all).status, 'PASS');
  assert.match(kit(all).detail, new RegExp(`^black-box kit ${SCEN.length} scenario\\(s\\) PASS`));
  // the kit ran a scenario the policy does not require: FAIL, naming the config to update
  const extra = kit({...all, s19: 'PASS'});
  assert.equal(extra.status, 'FAIL');
  assert.match(extra.detail, /^black-box kit ran s19, which release-auto does not require: add it to config\/release-auto\.json/);
  assert.match(kit({...all, s19: 'PASS', s20: 'PASS'}).detail, /^black-box kit ran s19, s20, which release-auto does not require: add them to/);
  // a scenario outside the required list that is not PASS is reported as the kit FAIL it is
  for (const v of ['FAIL', 'BLOCKED']) {
    const r = kit({...all, s19: v});
    assert.equal(r.status, 'FAIL', v);
    assert.match(r.detail, /^black-box kit FAIL: s19 /, v);
  }
  // a record without s18 waits for the kit instead of passing
  const {s18, ...no18} = all;
  assert.equal(kit(no18).status, 'WAIT');
  assert.match(kit(no18).detail, /lacks s18/);
  // the same through the whole gate set: the release stops on the kit gate alone
  const v = autoGates(facts({comments: [kitComment({scenarios: {...all, s19: 'PASS'}}), depsComment()]}), policy);
  assert.equal(v.verdict, 'FAIL');
  assert.deepEqual(v.gates.filter(g => g.status !== 'PASS').map(g => [g.id, g.status]), [['blackbox-kit', 'FAIL']]);
});

test('holds: a hidden comment, machinery comments and evidence records do not hold; a change request does', () => {
  const warn = {user: 'TJ-kr', body: 'please wait', url: 'u', minimized: false};
  assert.equal(holds({comments: [warn]}, policy.machinery).open.length, 1);
  assert.equal(holds({comments: [{...warn, minimized: true}]}, policy.machinery).open.length, 0);
  assert.equal(holds({comments: [{...warn, user: 'hypeproof-org-lab-bot[bot]'}]}, policy.machinery).open.length, 0);
  assert.equal(holds({comments: [kitComment()]}, policy.machinery).open.length, 0);
  assert.deepEqual(holds({reviews: [{user: 'a', state: 'CHANGES_REQUESTED'}]}, policy.machinery).changes, ['a']);
  assert.deepEqual(holds({reviews: [{user: 'a', state: 'CHANGES_REQUESTED'}, {user: 'a', state: 'APPROVED'}]}, policy.machinery).changes, []);
});

test('holds: only people hold a release; the release and agent machinery never do (#4304)', () => {
  const note = user => ({user, body: 'Cause of the Windows failure: ... (diagnosis)', url: `https://x/${user}`, minimized: false});
  // the bug: three hypeproof-agent[bot] diagnosis comments on #4304 held rc.3
  for (const bot of ['hypeproof-agent[bot]', 'hypeproof-org-lab-bot[bot]', 'github-actions[bot]']) {
    assert.ok(policy.machinery.includes(bot), bot);
    assert.equal(holds({comments: [note(bot)]}, policy.machinery).open.length, 0, `${bot} comment`);
    assert.deepEqual(holds({reviews: [{user: bot, state: 'CHANGES_REQUESTED'}]}, policy.machinery).changes, [], `${bot} review`);
  }
  // negative controls: a person still holds, by comment or change request, also next to machinery comments,
  // and another bot that is not release machinery is not exempt
  assert.equal(holds({comments: [note('hypeproof-agent[bot]'), note('jayleekr')]}, policy.machinery).open.map(c => c.user).join(), 'jayleekr');
  assert.deepEqual(holds({reviews: [{user: 'hypeproof-agent[bot]', state: 'CHANGES_REQUESTED'}, {user: 'TJ-kr', state: 'CHANGES_REQUESTED'}]}, policy.machinery).changes, ['TJ-kr']);
  assert.equal(holds({comments: [note('dependabot[bot]')]}, policy.machinery).open.length, 1);
  const f = facts({comments: [kitComment(), depsComment(), note('hypeproof-agent[bot]')]});
  assert.equal(status(autoGates(f, policy), 'holds'), 'PASS');
});

test('the record the pipeline writes is the authority the publish gate accepts', () => {
  const f = facts();
  const v = autoGates(f, policy);
  const body = recordBody({pr: f.promotion.pr, candidate: CAND, rcTag: f.rcTag, version: 'v2026.1116.0', gates: v.gates, runUrl: 'https://run'});
  const record = {user: 'hypeproof-org-lab-bot[bot]', created_at: at(30), body, url: 'https://x/rec'};
  const pr = {number: 4254, head: HEAD, headDate: HEAD_DATE, comments: [record]};
  assert.equal(autoAuthority({pr, candidate: CAND, pipeline: policy.pipeline}).ok, true);
  // negative controls: another author, another head, another candidate, a gate not PASS
  assert.equal(autoAuthority({pr: {...pr, comments: [{...record, user: 'hypeproof-agent[bot]'}]}, candidate: CAND, pipeline: policy.pipeline}).ok, false);
  assert.equal(autoAuthority({pr: {...pr, head: 'b'.repeat(40)}, candidate: CAND, pipeline: policy.pipeline}).ok, false);
  assert.equal(autoAuthority({pr, candidate: 'd'.repeat(40), pipeline: policy.pipeline}).ok, false);
  const partial = body.replace('"status": "PASS"', '"status": "WAIT"');
  assert.equal(autoAuthority({pr: {...pr, comments: [{...record, body: partial}]}, candidate: CAND, pipeline: policy.pipeline}).ok, false);
});

test('publish gate: the auto route needs RELEASE_AUTO on and a valid record; approval still works', () => {
  const v = autoGates(facts(), policy);
  const body = recordBody({pr: facts().promotion.pr, candidate: CAND, rcTag: 'v2026.1116.0-rc.1', version: 'v2026.1116.0', gates: v.gates, runUrl: 'r'});
  const releasePr = {number: 4254, labels: ['release'], head: HEAD, headDate: HEAD_DATE, reviews: [],
    comments: [{user: 'hypeproof-org-lab-bot[bot]', association: 'NONE', created_at: at(30), body, url: 'u'}]};
  const base = {tag: 'v2026.1116.0', tagSha: CAND, rcTags: [{name: 'v2026.1116.0-rc.1', sha: CAND}], releasePrs: [releasePr], p0: [],
    autoCasebook: {cases: [], receipts: [], platforms: [], reporters: policy.evidenceReporters}};
  const on = decide({...base, auto: {enabled: true, pipeline: policy.pipeline}});
  assert.equal(on.allow, true, on.reasons.join('; '));
  assert.equal(on.route, 'auto');
  const off = decide({...base, auto: {enabled: false, pipeline: policy.pipeline}});
  assert.equal(off.allow, false);
  assert.match(off.reasons.join('; '), /automatic release is off/);
  assert.equal(decide({...base, releasePrs: [{...releasePr, comments: []}], auto: {enabled: true, pipeline: policy.pipeline}}).allow, false);
  const approved = decide({...base, writers: new Set(['jayleekr']), releasePrs: [{...releasePr, comments: [], reviews: [{user: 'jayleekr', state: 'APPROVED', commit: HEAD}]}]});
  assert.equal(approved.route, 'approval');
});

test('policy, workflow and blocker title', () => {
  assert.deepEqual(policy.pipeline, ['hypeproof-org-lab-bot[bot]']);
  assert.ok(!policy.evidenceReporters.some(r => policy.pipeline.includes(r)), 'evidence reporters must not hold the pipeline authority');
  const wf = fs.readFileSync(path.join(here, '..', '..', '..', '.github', 'workflows', 'release-auto.yml'), 'utf8');
  assert.doesNotMatch(wf, /if: vars\.RELEASE_AUTO == 'on'/, 'the job runs with the switch off too, to ask the team');
  assert.match(wf, /RELEASE_AUTO: \$\{\{ vars\.RELEASE_AUTO \}\}/);
  assert.match(wf, /LIVE_DECISION: \$\{\{ steps\.live\.outputs\.decision \}\}/);
  for (const name of ['verify-unified-release.yml', 'release-promote.yml']) {
    assert.match(fs.readFileSync(path.join(here, '..', '..', '..', '.github', 'workflows', name), 'utf8'), /RELEASE_AUTO: \$\{\{ vars\.RELEASE_AUTO \}\}/, name);
  }
  // Evidence posted by the runner starts a run at once; the hourly schedule alone left v2026.1206.0 waiting for hours.
  assert.match(wf, /\n  issue_comment:\n    types: \[created\]\n/);
  assert.match(wf, /github\.event\.comment\.user\.login == 'hypeproof-agent\[bot\]'/);
  assert.match(wf, /contains\(github\.event\.comment\.body, 'hps-blackbox-kit\/1'\)/);
  assert.match(wf, /contains\(github\.event\.issue\.labels\.\*\.name, 'release'\)/);
  const t = blockerTitle('v2026.1116.0', [{id: 'holds', status: 'FAIL'}, {id: 'freeze', status: 'WAIT'}]);
  assert.equal(t, 'Auto-release stopped: v2026.1116.0 (holds)');
});

test('post-publish finds the new stable release behind a first page of drafts', async () => {
  const {latestStableRelease} = await import('../auto-release.mjs');
  const now = Date.parse('2026-11-18T11:00:00Z');
  const drafts = Array.from({length: 20}, (_, i) => ({tag_name: `v2026.11${String(i).padStart(2, '0')}.0-rc.1`, draft: true, prerelease: true, published_at: null}));
  const list = [...drafts,
    {tag_name: 'v2026.1118.0-rc.1', draft: false, prerelease: true, published_at: '2026-11-18T08:47:40Z'},
    {tag_name: 'measurement-v0.3.1', draft: false, prerelease: false, published_at: '2026-11-18T10:50:00Z'},
    {tag_name: 'v2026.1118.0', draft: false, prerelease: false, published_at: '2026-11-18T10:37:35Z'},
    {tag_name: 'v2026.1115.0', draft: false, prerelease: false, published_at: '2026-11-14T23:48:50Z'}];
  assert.equal(latestStableRelease(list, now)?.tag_name, 'v2026.1118.0');
  // negative controls: only the first page (the old lookup), and a stable release older than 72 h
  assert.equal(latestStableRelease(list.slice(0, 20), now), null);
  assert.equal(latestStableRelease(list, Date.parse('2026-11-22T11:00:00Z')), null);
});

// v2026.1206.0 (studio#4619): the evidence runner broke, opened its own release-blocker, and release-auto turned
// that into a FAIL, filed its own stop issue, and pinged eight people for a machine fault. Then its own stop
// issue kept the blockers gate red after the cause was closed.
const runnerIssue = {url: 'https://x/service/637', title: 'Release evidence runner failed: v2026.1206.0-rc.1', author: {login: 'app/hypeproof-agent'}};
const ownStop = {url: 'https://x/studio/4620', title: 'Auto-release stopped: v2026.1206.0 (blockers)', author: {login: 'app/github-actions'}};
const productIssue = {url: 'https://x/studio/9', title: 'Login loops on Windows', author: {login: 'TJ-kr'}};
const blocking = (...issues) => ({allow: false, blockers: issues, reasons: issues.map(i => `open release-blocker: ${i.url} — ${i.title}`)});

test('the evidence runner failing is a machine stall: the gate waits and nobody is asked yet', () => {
  const v = autoGates(facts({blockers: blocking(runnerIssue), comments: []}), policy);
  assert.equal(v.verdict, 'WAIT', JSON.stringify(v.gates));
  assert.equal(status(v, 'blockers'), 'WAIT');
  assert.equal(machineStall(v.gates), true);
});

test("the pipeline's own stop record does not block the next run (no self-lock)", () => {
  const v = autoGates(facts({blockers: blocking(ownStop)}), policy);
  assert.equal(v.verdict, 'PASS', JSON.stringify(v.gates));
  assert.match(v.gates.find(g => g.id === 'blockers').detail, /own stop record/);
});

test('a product blocker still fails, even next to machine issues', () => {
  const v = autoGates(facts({blockers: blocking(runnerIssue, ownStop, productIssue)}), policy);
  assert.equal(v.verdict, 'FAIL');
  assert.equal(machineStall(v.gates), false);
});

test('a machine title from a person, or a person-looking title from the runner, counts as a product blocker', () => {
  const forged = {...runnerIssue, author: {login: 'someone'}};
  const forgedStop = {...ownStop, author: {login: 'someone'}};
  const split = splitBlockers([forged, forgedStop, {...productIssue, author: {login: 'app/hypeproof-agent'}}]);
  assert.equal(split.own.length + split.machine.length, 0);
  assert.equal(split.product.length, 3);
});

test('a stall that includes a non-runner gate is not a machine stall', () => {
  const v = autoGates(facts({blockers: blocking(runnerIssue), comments: [], live: 'blocked'}), policy);
  assert.equal(v.verdict, 'WAIT');
  assert.equal(machineStall(v.gates), false);
  assert.equal(machineStall(autoGates(facts(), policy).gates), false);
});
