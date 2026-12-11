// Release-past-fail controls. No GitHub calls.
//   node --test scripts/release/test/release-past-fail.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import {plan, execute} from '../release-past-fail.mjs';
import {casebookEvidence, OVERRIDE_OWNER, p0CaseIds} from '../publish-gate.mjs';
import {HOLD, CLEAR} from '../validate-blackbox-run.mjs';

const HEAD = 'b'.repeat(40), CAND = 'a'.repeat(40), SERVICE = 'c'.repeat(40), LAB = 'd'.repeat(40);
const REPO = 'hypeproof/hypeproof-studio';
const URL = `https://github.com/${REPO}/pull/42#issuecomment-123`;
const KIT_URL = `https://github.com/${REPO}/pull/42#issuecomment-122`;
const ISSUE_URLS = ['https://github.com/hypeproof/hypeproof-service/issues/7', `https://github.com/${REPO}/issues/8`];
const block = value => '```json\n' + JSON.stringify(value) + '\n```';
export function fixture() {
  const decision = {user: OVERRIDE_OWNER, created_at: '2026-12-11T11:00:00Z', url: URL,
    body: block({schema: 'hps-release-decision/1', decision: 'release-past-fail', pr: 42, head: HEAD, reason: 'Environment failure reproduced separately; release this candidate.', close_issues: ISSUE_URLS})};
  return {repo: REPO, decisionUrl: URL, identity: OVERRIDE_OWNER, candidate: CAND,
    pr: {number: 42, head: HEAD, headDate: '2026-12-11T10:00:00Z', headRef: 'release/v2026.1211.0', reviews: [], comments: [decision,
      {user: 'kit[bot]', created_at: '2026-12-11T10:30:00Z', url: KIT_URL,
        body: block({schema: 'hps-blackbox-kit/1', blocker_issues: ISSUE_URLS, candidate: CAND, service: SERVICE, lab: LAB, scenarios: {s2: 'FAIL', s16: 'FAIL'}})}]},
    writers: [], reporters: ['kit[bot]'], cases: [{id: 'BB-001', priority: 'P0'}, {id: 'BB-005', priority: 'P0'}],
    repro: {schema: 'hps-kit-repro/1', kit: KIT_URL, candidate: CAND, service: SERVICE, lab: LAB, scenarios: {s2: 'PASS', s16: 'PASS'}, not_rerun: {}, logs: ['fixture://repro.log']},
    blockers: [{repo: 'hypeproof/hypeproof-service', number: 7, state: 'open', labels: ['release-blocker'], title: 'Kit failed', body: CAND},
      {repo: REPO, number: 8, state: 'open', labels: ['release-blocker'], title: 'Auto-release stopped: v2026.1211.0 (blackbox-kit, casebook)'}]};
}
function runComment(result) {
  return {user: OVERRIDE_OWNER, association: 'MEMBER', created_at: '2026-12-11T10:45:00Z', body: block({schema: 'hps-blackbox-run/1', pr: 42, head_sha: HEAD,
    rc_tag: 'v2026.1211.0-rc.1', tester: {kind: 'human', name: 'tester'}, started_at: '2026-12-11T10:00:00Z', finished_at: '2026-12-11T10:40:00Z',
    cases: [{id: 'BB-001', priority: 'P0', result, attempts: 2, screenshot: 'fixture://screen', note: 'Observed result'}], p0_verdict: result === 'FAIL' ? HOLD : CLEAR})};
}
test('valid decision plans five ordered actions and a gate-accepted exact override', () => {
  const f = fixture(), p = plan(f);
  assert.deepEqual(p.actions.map(a => a.kind), ['service-blockers', 'approval', 'override', 'auto-stop', 'dispatch']);
  const override = p.actions[2];
  const gate = casebookEvidence({...f.pr, p0: p0CaseIds(f.cases), comments: [...f.pr.comments, {...f.pr.comments[0], body: override.body}]});
  assert.equal(gate.ok, true); assert.equal(gate.path, 'override');
  assert.deepEqual(gate.summary.override.waived_not_run, ['BB-001', 'BB-005']);
  assert.match(override.body, /s16=PASS/);
});
const refusals = {
  'no decision': [f => { f.decisionUrl = ''; }, /no decision/],
  'missing decision': [f => { f.pr.comments.shift(); }, /decision.*missing/],
  'older decision': [f => { f.pr.comments[0].created_at = f.pr.headDate; }, /after.*head/],
  'non-allowed author': [f => { f.pr.comments[0].user = 'outsider'; }, /author/],
  'another head': [f => { f.pr.comments[0].body = f.pr.comments[0].body.replace(HEAD, CAND); }, /head/],
  'another PR': [f => { f.pr.comments[0].body = f.pr.comments[0].body.replace('"pr":42', '"pr":43'); }, /PR/],
  'malformed block': [f => { f.pr.comments[0].body = '```json\n{broken}\n```'; }, /malformed/],
  'different repro SHA': [f => { f.repro.service = HEAD; }, /repro service/],
  'uncovered FAIL': [f => { delete f.repro.scenarios.s2; }, /s2/],
  'P0 FAIL': [f => { f.pr.comments.push(runComment('FAIL')); }, /P0 FAIL/],
  'no FAIL kit record': [f => { f.pr.comments.pop(); }, /no FAIL kit record/],
};
for (const [name, [change, message]] of Object.entries(refusals)) test(`refuses ${name}`, () => {
  const f = fixture(); change(f); assert.throws(() => plan(f), message);
});
test('another identity cannot approve or dispatch', () => {
  const f = fixture(); f.identity = 'agent[bot]'; const p = plan(f);
  assert.equal(p.actions[1].skip, true); assert.equal(p.actions[4].skip, true);
  assert.ok(p.lines.includes(`approval needed by ${OVERRIDE_OWNER} at ${HEAD}`));
});
test('dry run invokes no gh layer', () => {
  const calls = []; execute(plan(fixture()), {gh: args => calls.push(args), say: () => {}});
  assert.deepEqual(calls, []);
});
test('BLOCKED and NOT_RUN are computed separately; PASS is never waived', () => {
  for (const status of ['BLOCKED', 'PASS']) {
    const f = fixture(); f.pr.comments.push(runComment(status));
    const p = plan(f);
    assert.deepEqual(p.waives, {blocked: status === 'BLOCKED' ? ['BB-001'] : [], not_run: ['BB-005']});
  }
});
test('latest matching kit wins; short prefixes and a spoofed bot cannot authorize', () => {
  const f = fixture(); f.repro.candidate = CAND.slice(0, 8); assert.equal(plan(f).actions.length, 5);
  f.repro.candidate = CAND.slice(0, 7); assert.throws(() => plan(f), /repro candidate/);
  const spoof = fixture(); spoof.pr.comments[1].user = 'outsider'; assert.throws(() => plan(spoof), /no FAIL kit record/);
  const newer = fixture(); newer.pr.comments.push({...newer.pr.comments[1], created_at: '2026-12-11T12:00:00Z', body: newer.pr.comments[1].body.replaceAll('FAIL', 'PASS')});
  assert.throws(() => plan(newer), /no FAIL kit record/);
});
test('apply pins approval to head, preserves order, and stops on first failure', () => {
  const calls = [], lines = [], p = plan(fixture());
  assert.throws(() => execute(p, {apply: true, say: s => lines.push(s), gh: args => {
    calls.push(args); if (calls.length === 3) throw new Error('simulated failure');
  }}), /simulated failure/);
  assert.equal(calls.length, 3);
  assert.ok(calls[1].includes(`commit_id=${HEAD}`));
  assert.match(lines.join('\n'), /Done: service-blockers/);
  assert.match(lines.join('\n'), /Done: approval/);
});
test('unrelated blockers and version prefixes are never closed', () => {
  const f = fixture(); f.blockers[0].number = 70; f.blockers[0].body = CAND; f.blockers[1].number = 80; f.blockers[1].title = 'Auto-release stopped: v2026.1211.01';
  const p = plan(f); assert.equal(p.actions[0].skip, true); assert.equal(p.actions[3].skip, true);
});
test('an approving writer may decide, but a withdrawn or stale approval cannot', () => {
  const f = fixture(); f.pr.comments[0].user = f.identity = 'writer'; f.writers = ['writer'];
  f.pr.reviews = [{user: 'writer', state: 'APPROVED', commit: HEAD}];
  assert.equal(plan(f).sameIdentity, true);
  f.pr.reviews[0].commit = CAND; assert.throws(() => plan(f), /author/);
  f.pr.reviews[0].commit = HEAD; f.pr.reviews.push({user: 'writer', state: 'CHANGES_REQUESTED', commit: HEAD});
  assert.throws(() => plan(f), /author/);
});
test('apply completes exactly five mutations and another identity performs none', () => {
  const calls = [];
  execute(plan(fixture()), {apply: true, gh: args => calls.push(args), say: () => {}});
  assert.equal(calls.length, 5);
  assert.deepEqual(calls.map(c => c.slice(0, 2)), [['issue', 'close'], ['api', '--method'], ['pr', 'comment'], ['issue', 'close'], ['workflow', 'run']]);
  assert.deepEqual(calls[4].slice(-2), ['-f', 'pr=42']);
  const other = fixture(); other.identity = 'agent';
  assert.throws(() => execute(plan(other), {apply: true, gh: () => assert.fail('must not mutate'), say: () => {}}), /approval needed/);
});

test('SHA-only historical blockers are not automatically closed', () => {
  const f = fixture();
  const decision = JSON.parse(f.pr.comments[0].body.slice(8, -4)); delete decision.close_issues;
  f.pr.comments[0].body = block(decision);
  f.blockers[0].title = `Black-box FAIL: s2 (service ${SERVICE.slice(0, 8)}, lab ${LAB.slice(0, 8)})`;
  f.blockers[0].body = 'The black-box kit failed on the worker.';
  assert.equal(plan(f).actions[0].skip, true);
  assert.equal(plan(f).actions[3].skip, true);
});

// Independent review G3: shared revisions and a stale not-rerun note are not recovery evidence.
test('G3 leaves unrelated blockers open even when they quote the same candidate or deployment SHAs', () => {
  const f = fixture();
  f.blockers.push({...f.blockers[0], number: 9, title: 'Independent data loss', body: CAND});
  f.blockers.push({...f.blockers[0], number: 10, title: 'Independent auth failure', body: `${SERVICE} ${LAB}`});
  assert.deepEqual(plan(f).actions[0].targets.map(i => i.number), [7]);
});
test('G3 refuses an observed repro FAIL even with a stale not_rerun explanation', () => {
  const f = fixture(); f.repro.scenarios.s2 = 'FAIL'; f.repro.not_rerun.s2 = 'runner unavailable';
  assert.throws(() => plan(f), /repro|not_rerun/);
});
test('G3 requires a real rerun PASS for every failed kit scenario', () => {
  const f = fixture(); delete f.repro.scenarios.s2; f.repro.not_rerun.s2 = 'runner unavailable';
  assert.throws(() => plan(f), /s2/);
});

function editRecord(comment, change) {
  const value = JSON.parse(comment.body.slice(8, -4)); change(value); comment.body = block(value);
}
test('closure requires both exact owner authorization and trusted kit issue identity', () => {
  const f = fixture();
  editRecord(f.pr.comments[0], d => { d.close_issues = [ISSUE_URLS[0]]; });
  assert.deepEqual(plan(f).actions[0].targets.map(i => i.number), [7]);
  assert.equal(plan(f).actions[3].skip, true);
  editRecord(f.pr.comments[1], k => { delete k.blocker_issues; });
  assert.throws(() => plan(f), /kit blocker_issues/);
});
test('even an explicitly requested issue cannot close solely because it mentions the kit URL', () => {
  const f = fixture(), unrelated = 'https://github.com/hypeproof/hypeproof-service/issues/9';
  f.blockers.push({...f.blockers[0], number: 9, body: KIT_URL});
  editRecord(f.pr.comments[0], d => { d.close_issues.push(unrelated); });
  assert.throws(() => plan(f), /kit blocker_issues/);
});
test('malformed, duplicate, foreign and prefix-like issue identities are refused', () => {
  for (const values of [[...ISSUE_URLS, ISSUE_URLS[0]], [ISSUE_URLS[0] + '?other=1'],
    ['https://github.com/other/repo/issues/7'], [7], {}]) {
    const f = fixture();
    editRecord(f.pr.comments[0], d => { d.close_issues = values; });
    assert.throws(() => plan(f), /issue|closure/);
  }
});
test('repro must name the exact selected trusted kit comment', () => {
  for (const kit of [undefined, KIT_URL + '0', URL]) {
    const f = fixture(); f.repro.kit = kit;
    assert.throws(() => plan(f), /exact kit record/);
  }
});
test('contradictory PASS notes and every unresolved failed scenario are refused before mutations', () => {
  for (const result of ['PASS', 'FAIL', 'BLOCKED', 'NOT_RUN', undefined]) {
    const f = fixture();
    if (result === undefined) delete f.repro.scenarios.s2; else f.repro.scenarios.s2 = result;
    f.repro.not_rerun.s2 = 'runner unavailable';
    const calls = [];
    assert.throws(() => execute(plan(f), {apply: true, gh: c => calls.push(c), say: () => {}}), /s2/);
    assert.deepEqual(calls, []);
  }
});
test('a failed extra repro case cannot be hidden behind passing original failures', () => {
  const f = fixture(); f.repro.scenarios.new_regression = 'FAIL';
  assert.throws(() => plan(f), /new_regression.*FAIL/);
});
test('a kit-listed issue without the blocker label or with another version is refused', () => {
  const f = fixture(); f.blockers[0].labels = [];
  assert.throws(() => plan(f), /not this kit/);
  const other = fixture(); other.blockers[1].title = 'Auto-release stopped: v2026.1211.01';
  assert.throws(() => plan(other), /not this kit/);
});
