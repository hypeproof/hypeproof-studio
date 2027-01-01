// Controls for the release-cut dry-run (#1608). No GitHub or production calls.
//   node --test scripts/release/test/release-cut.test.mjs
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {classify, howToCheck, managerCheckOf, parseTitle, render, smokeOf} from '../checklist.mjs';
import s1 from '../smoke/checks/s1-service-health.mjs';
import s3 from '../smoke/checks/s3-cohort-token.mjs';
import s4 from '../smoke/checks/s4-chat-api.mjs';
import s5, {candidateNoRunner, combine, judge, RELEASE_MACHINERY, judgeNightly, latestNightly, latestNightlyWithRunner, NIGHTLY_JOB_READS, NIGHTLY_LIST, NIGHTLY_MAC_LABEL, NIGHTLY_MAX_AGE_H, NIGHTLY_MERGE_JOB, NIGHTLY_WORKFLOWS,
  jobsReadable, nightlyStale, noRunner, readNightly, readNightlyJobs} from '../smoke/checks/s5-candidate-ci.mjs';
import {main as nightlyRerun, otherFault, plan as planNightly, SUMMARY_JOBS as NIGHTLY_SUMMARY_JOBS} from '../nightly-rerun.mjs';
import {run as staleRun, staleVerdicts} from '../nightly-stale.mjs';
import {runSmokeChecks} from '../smoke/smoke.mjs';
import {commitChangesWorkflows, commitsAfter, settleCandidate, settledCandidate, settleFloor} from '../settle-candidate.mjs';

const pr = (number, title, files = [], extra = {}) => ({
  number, title, body: '', author: {login: 'dev'},
  files: {nodes: files.map(path => ({path}))}, closingIssuesReferences: {nodes: []}, ...extra,
});

test('parseTitle reads type and scope; a non-conventional title is "other"', () => {
  assert.deepEqual(parseTitle('feat(start): buy a pass (REQ-L12)'), {type: 'feat', scope: 'start', text: 'buy a pass (REQ-L12)'});
  assert.deepEqual(parseTitle('refactor: split worker'), {type: 'refactor', scope: '', text: 'split worker'});
  assert.equal(parseTitle('Update README').type, 'other');
});

test('howToCheck: the untouched template placeholder is not a check', () => {
  // negative control: the PR template's own placeholder line
  assert.equal(howToCheck('- [ ] manual: <!-- what you clicked through -->'), null);
  assert.equal(howToCheck(''), null);
  // positive controls
  assert.equal(howToCheck('- [x] manual: opened the start page, pressed 이용권으로 시작하기'), 'opened the start page, pressed 이용권으로 시작하기');
  assert.equal(howToCheck('## What\nx\n\n## Release check\nOpen Chalk, create a track plan\n\n## Tested\n- y'), 'Open Chalk, create a track plan');
});

test('classify: dependency/deploy wins over feature; ci/build scopes are automatic', () => {
  const {groups, authors} = classify([
    pr(1, 'feat(start): buy a pass'),
    pr(2, 'chore(deploy): pin the Service', ['.github/workflows/deploy-worker.yml']),
    pr(3, 'feat(chalk): ops plan', ['worker/migrations/0040-x.sql']),
    pr(4, 'fix(ci): run macOS after merge'),
    pr(5, 'chore(deps): bump qs', ['package-lock.json'], {author: {login: 'app/dependabot'}}),
    pr(6, 'fix(updates): restore access', ['extensions/hypeproof-chat/src/updateChecker.ts']),
  ]);
  assert.deepEqual(groups.dependency.map(p => p.number), [2, 3]);
  assert.deepEqual(groups.features.map(p => p.number), [1, 6]);
  assert.deepEqual(groups.automatic.map(p => p.number), [4, 5]);
  assert.deepEqual(authors, ['dev']);
});

test('render folds features by scope and marks a missing author check', () => {
  const {groups} = classify([pr(1, 'feat(start): buy a pass'), pr(2, 'feat(start): pass list')]);
  const {features, dependency, automatic} = render({groups});
  assert.match(features, /<b>start<\/b> — 2/);
  assert.match(features, /how to check: _not given by the author_/);
  assert.equal(dependency, 'None.');
  assert.equal(automatic, 'None.');
});

const TEMPLATE = `## Release check

How to verify: <where> → <what to click or run> → <expected result>
Smoke: <yes|no> — <reason>
Smoke check: <scripts/release/smoke/checks/sN-*.mjs, or #follow-up-issue; only when the answer is yes>

<!--
Answer yes for Smoke when this adds a dependency on another repository or a server.
-->

## Checklist
- [ ] x`;

const FILLED = `## Release check

How to verify: Service → POST /v1/chat/completions → returns a streaming response
Smoke: yes — calls the Service API for the plan
Smoke check: scripts/release/smoke/checks/s1-service-health.mjs

## Checklist`;

test('howToCheck: the Release check first line drops its label; the unfilled template is not a check', () => {
  assert.equal(howToCheck(FILLED), 'Service → POST /v1/chat/completions → returns a streaming response');
  assert.equal(howToCheck(TEMPLATE), null);
});

// #3538: with manager_check the section starts with "Release manager check:", so the first line is
// not the check. The How to verify field is read wherever it sits in the section.
test('howToCheck: reads the How to verify field after a Release manager check line (#3538 shape)', () => {
  const body3538 = `## Release check

Release manager check: yes — a user sees the new banner in the rc App
How to verify: Open a task → click the banner → the banner text appears
Smoke: no — UI copy only

## Checklist
- [ ] x`;
  assert.equal(howToCheck(body3538), 'Open a task → click the banner → the banner text appears');
  // negative control: the manager line alone is not the check, and a placeholder field is not read as one
  const placeholder = body3538.replace('Open a task → click the banner → the banner text appears', '<where> → <what> → <result>');
  assert.equal(howToCheck(placeholder), null);
  // a "no" answer without How to verify returns nothing from the manager line either
  assert.equal(howToCheck('## Release check\n\nRelease manager check: no — CI only\nSmoke: no — no dependency\n'), null);
});

test('smokeOf: reads the answer, reason and check; null for the unfilled template', () => {
  assert.deepEqual(smokeOf(FILLED), {answer: 'yes', reason: 'calls the Service API for the plan',
    check: 'scripts/release/smoke/checks/s1-service-health.mjs'});
  assert.deepEqual(smokeOf('## Release check\nHow to verify: a → b → c\nSmoke: no — UI copy only, nothing external\n'),
    {answer: 'no', reason: 'UI copy only, nothing external', check: null});
  assert.equal(smokeOf(TEMPLATE), null);
  assert.equal(smokeOf(''), null);
});

test('render shows the linked issue and the smoke decision for features and dependency PRs', () => {
  const closes = {closingIssuesReferences: {nodes: [{number: 77}]}};
  const {groups} = classify([
    pr(1, 'feat(service): health', [], {body: FILLED, ...closes}),
    pr(2, 'feat(start): copy'),
    pr(3, 'chore(deploy): pin', ['.github/workflows/deploy-worker.yml'], {body: FILLED, ...closes}),
  ]);
  const {features, dependency} = render({groups});
  assert.match(features, /#1 feat\(service\): health — @dev · closes #77/);
  assert.match(features, /smoke: yes — calls the Service API for the plan \(check: scripts\/release\/smoke\/checks\/s1-service-health\.mjs\)/);
  assert.match(features, /#2 feat\(start\): copy — @dev · _no linked issue_/);
  assert.match(features, /smoke: _not given by the author_/);
  assert.match(dependency, /#3 chore\(deploy\): pin — @dev · closes #77/);
  assert.match(dependency, /how to check: Service → POST \/v1\/chat\/completions/);
  assert.match(dependency, /smoke: yes —/);
});

async function withHealth(body, fn) {
  const server = http.createServer((_, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    return await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.close();
  }
}

test('S1 passes a healthy versioned Service and fails the rest', async () => {
  const ok = await withHealth({ok: true, service: 'api', version: 'w1.0.0', env: 'production'}, url => s1.run({serviceUrl: url}));
  assert.equal(ok.result, 'PASS');
  assert.equal(ok.version, 'w1.0.0');
  assert.equal((await withHealth({ok: false, version: 'w1'}, url => s1.run({serviceUrl: url}))).result, 'FAIL');
  assert.equal((await withHealth({ok: true, version: 'unknown'}, url => s1.run({serviceUrl: url}))).result, 'FAIL');
});

test('S5 leaves out the release-cut run itself, and only that run', () => {
  const run = (name, status, conclusion, id) => ({name, status, conclusion, url: `https://github.com/o/r/actions/runs/${id}/job/1`});
  const done = run('build', 'completed', 'success', 100);
  const self = run('cut', 'in_progress', '', 200);
  // the bug: our own job counted as still running
  assert.equal(judge([done, self], undefined).result, 'NOT_RUN');
  assert.equal(judge([done, self], '200').result, 'PASS');
  // negative control: another run still in progress keeps NOT_RUN
  assert.equal(judge([done, self, run('macos', 'in_progress', '', 300)], '200').result, 'NOT_RUN');
  assert.equal(judge([run('test', 'completed', 'failure', 100), self], '200').result, 'FAIL');
  // a run id that is a prefix of another run id does not match it
  assert.equal(judge([done, run('lint', 'in_progress', '', 2001)], '200').result, 'NOT_RUN');
});

test('S5 leaves out GitHub dynamic runs such as Dependabot updates', () => {
  const run = (name, conclusion, id, event) => ({name, status: 'completed', conclusion, event, url: `https://github.com/o/r/actions/runs/${id}/job/1`});
  const ci = run('studio-pr-ci', 'success', 100, 'push');
  // 2026-10-29: three failed Dependabot updates on main's head stopped the cut
  assert.equal(judge([ci, run('Dependabot', 'failure', 300, 'dynamic'), run('Dependabot', 'failure', 301, 'dynamic')]).result, 'PASS');
  // negative control: a failed push run with the same name still fails
  assert.equal(judge([ci, run('Dependabot', 'failure', 302, 'push')]).result, 'FAIL');
  assert.equal(judge([run('Dependabot', 'success', 303, 'dynamic')]).result, 'NOT_RUN');
});

test('S5 leaves out the release machinery own workflows (release-auto stopped rc.4, #4315)', () => {
  const run = (workflowPath, name, conclusion, id, status = 'completed') => ({id, workflowId: id, runNumber: 1, runAttempt: 1, name, status, conclusion,
    event: 'schedule', workflowPath, url: `https://github.com/o/r/actions/runs/${id}/job/1`});
  const ci = run('.github/workflows/studio-pr-ci.yml', 'extension / smoke', 'success', 100);
  // the bug: the scheduled release-auto run on main's head stopped on an older release PR and failed the cut
  assert.equal(judge([ci, run('.github/workflows/release-auto.yml', 'auto', 'failure', 200)]).result, 'PASS');
  for (const file of ['release-promote.yml', 'release-cut.yml', 'verify-unified-release.yml']) {
    assert.equal(judge([ci, run(`.github/workflows/${file}`, 'job', 'failure', 300)]).result, 'PASS', file);
    assert.equal(judge([ci, run(`.github/workflows/${file}`, 'job', '', 301, 'in_progress')]).result, 'PASS', `${file} running`);
  }
  assert.equal(judge([ci, run('.github/workflows/release-auto.yml@refs/heads/main', 'auto', 'failure', 202)]).result, 'PASS');
  // negative controls: candidate CI still blocks, also when its job is named like a release job, and the
  // match is by exact workflow file under .github/workflows, never by name or by a look-alike path
  assert.equal(judge([ci, run('.github/workflows/studio-pr-ci.yml', 'auto', 'failure', 400)]).result, 'FAIL');
  assert.equal(judge([ci, run('.github/workflows/build-windows.yml', 'release', 'failure', 401)]).result, 'FAIL');
  assert.equal(judge([ci, run('.github/workflows/release-auto.yml.bak', 'auto', 'failure', 402)]).result, 'FAIL');
  assert.equal(judge([ci, run('.github/workflows/pre-release-auto.yml', 'auto', 'failure', 403)]).result, 'FAIL');
  assert.equal(judge([ci, run('elsewhere/release-auto.yml', 'auto', 'failure', 404)]).result, 'FAIL');
  assert.equal(judge([ci, run(undefined, 'auto', 'failure', 405)]).result, 'FAIL');
  // only machinery left: nothing tested the candidate
  assert.equal(judge([run('.github/workflows/release-auto.yml', 'auto', 'success', 500)]).result, 'NOT_RUN');
});

test('S5 leaves out the iPhone upload and its daily start, not the phone tests', () => {
  const run = (file, conclusion, id) => ({id, workflowId: id, runNumber: 1, runAttempt: 1, name: 'job', status: 'completed', conclusion,
    event: 'schedule', workflowPath: `.github/workflows/${file}`, url: `https://github.com/o/r/actions/runs/${id}/job/1`});
  const ci = run('studio-pr-ci.yml', 'success', 100);
  for (const file of ['studio-testflight-daily.yml', 'studio-apple-testflight.yml']) {
    assert.ok(fs.existsSync(new URL(`../../../.github/workflows/${file}`, import.meta.url)));
    for (const bad of ['failure', 'cancelled']) assert.equal(judge([ci, run(file, bad, 200)]).result, 'PASS');
  }
  for (const file of ['studio-native-mobile.yml', 'studio-native-mobile-nightly.yml']) {
    assert.ok(fs.existsSync(new URL(`../../../.github/workflows/${file}`, import.meta.url)));
    assert.equal(judge([ci, run(file, 'failure', 201)]).result, 'FAIL');
  }
});

test('S5 leaves out the nightly staleness alert: a failed #alerts post on main\'s head never stops a cut (review g172)', () => {
  const run = (workflowPath, name, conclusion, id, event = 'schedule') => ({id, workflowId: id, runNumber: 1, runAttempt: 1, name,
    status: 'completed', conclusion, event, workflowPath, url: `https://github.com/o/r/actions/runs/${id}/job/1`});
  const ci = run('.github/workflows/studio-pr-ci.yml', 'extension / smoke', 'success', 100, 'push');
  const alertJob = 'Tell #alerts when the iOS nightly has not run tests';
  assert.equal(judge([ci, run('.github/workflows/studio-native-nightly-stale.yml', alertJob, 'failure', 200)]).result, 'PASS');
  assert.equal(judge([ci, run('.github/workflows/studio-native-nightly-stale.yml', alertJob, 'failure', 201, 'workflow_dispatch')]).result, 'PASS');
  assert.ok(RELEASE_MACHINERY.has('studio-native-nightly-stale.yml'));
  // the job name is the workflow's own, and the workflow exists under that file name
  const text = fs.readFileSync(new URL('../../../.github/workflows/studio-native-nightly-stale.yml', import.meta.url), 'utf8');
  assert.ok(text.includes(`    name: ${alertJob}\n`));
  // negative controls: the nightly itself still counts, and so does a look-alike file
  assert.equal(judge([ci, run('.github/workflows/studio-native-mobile-nightly.yml', 'iOS nightly set', 'failure', 300)]).result, 'FAIL');
  assert.equal(judge([ci, run('.github/workflows/studio-native-nightly-stale.yml.bak', alertJob, 'failure', 301)]).result, 'FAIL');
  assert.equal(judge([ci, run('elsewhere/studio-native-nightly-stale.yml', alertJob, 'failure', 302)]).result, 'FAIL');
});

test('S3 and S4 are NOT_RUN without their scoped credential, even with the admin password', async () => {
  const env = {HPS_ADMIN_PASSWORD: 'x'};
  assert.equal((await s3.run({env})).result, 'NOT_RUN');
  assert.equal((await s4.run({env, studioDir: '.', serviceUrl: 'http://127.0.0.1:1'})).result, 'NOT_RUN');
});

test('S5 supersedes only the same workflow/job, using run order, not completion order', () => {
  const run = (workflowId, runNumber, conclusion, extra = {}) => ({id: runNumber, workflowId, runNumber,
    runAttempt: 1, name: 'deploy', status: 'completed', conclusion, url: `https://github.com/o/r/actions/runs/${runNumber}/job/1`, ...extra});
  const old = run(1, 10, 'failure'), current = run(1, 11, 'success');
  assert.equal(judge([current, old]).result, 'PASS');
  assert.equal(judge([old, current]).result, 'PASS');
  assert.equal(judge([old, {...current, status: 'in_progress', conclusion: ''}]).result, 'NOT_RUN');
  assert.equal(judge([old, current, run(2, 9, 'failure')]).result, 'FAIL');
  assert.equal(judge([current, run(1, 9, 'failure', {name: 'macOS'})]).result, 'FAIL');
  assert.equal(judge([current, run(undefined, 9, 'failure')]).result, 'FAIL');
  assert.equal(judge([current, {...current, id: 12, runAttempt: 2, conclusion: 'failure'}]).result, 'FAIL');
  // without the workflow id, leaving out only the current run keeps the older run of that job
  assert.equal(judge([old, current], '11').result, 'FAIL');
});

// #4838: the iOS nightly set was red every day from 12-09 and nobody saw it, because a candidate the nightly never ran
// on had nothing red on it. S5 also reads the latest completed nightly run on main, whatever commit it ran on.
const NOW = Date.parse('2026-12-16T00:00:00Z');
const nightlyRun = (conclusion, hoursAgo, headSha = 'abcdef1234567890') => ({
  url: 'https://github.com/hypeproof/hypeproof-studio/actions/runs/77', conclusion, headSha,
  updatedAt: new Date(NOW - hoursAgo * 3600 * 1000).toISOString(),
});

test('S5 nightly: green within 36 h passes; red, stale, missing or unreadable fails', () => {
  assert.deepEqual(NIGHTLY_WORKFLOWS, ['studio-native-mobile-nightly.yml']);
  assert.equal(NIGHTLY_MAX_AGE_H, 36);
  const w = 'studio-native-mobile-nightly.yml';
  // positive controls
  assert.equal(judgeNightly(w, nightlyRun('success', 3), NOW).result, 'PASS');
  assert.equal(judgeNightly(w, nightlyRun('success', 36), NOW).result, 'PASS', 'exactly 36 h is still within');
  assert.equal(judgeNightly(w, nightlyRun('success', -0.1), NOW).detail, `${w} green on main 0 h ago`);
  // negative controls
  const red = judgeNightly(w, nightlyRun('failure', 3), NOW);
  assert.equal(red.result, 'FAIL');
  assert.match(red.detail, /red on main \(failure\).*actions\/runs\/77 \(abcdef12\)/);
  for (const c of ['cancelled', 'timed_out', 'startup_failure', 'skipped', null]) {
    assert.equal(judgeNightly(w, nightlyRun(c, 3), NOW).result, 'FAIL', String(c));
  }
  const stale = judgeNightly(w, nightlyRun('success', 36.5), NOW);
  assert.equal(stale.result, 'FAIL', 'a green run older than 36 h is a stale nightly');
  assert.match(stale.detail, /no run on main completed within 36 h; the latest ended 37 h ago/);
  assert.match(judgeNightly(w, null, NOW).detail, /no completed run on main/);
  assert.equal(judgeNightly(w, null, NOW).result, 'FAIL');
  assert.equal(judgeNightly(w, {...nightlyRun('success', 1), updatedAt: 'yesterday'}, NOW).result, 'FAIL');
  assert.equal(judgeNightly(w, {...nightlyRun('success', 1), updatedAt: undefined}, NOW).result, 'FAIL');
});

test('S5 nightly: the run that finished last decides, not the first listed (review g148)', () => {
  const w = 'studio-native-mobile-nightly.yml';
  // A rerun of an older scheduled run finished red after a newer dispatched run finished green; the list puts the newer
  // run first because it was created later.
  const greenNewer = {...nightlyRun('success', 5), url: 'https://x/runs/20', headSha: 'b'.repeat(40)};
  const redRerun = {...nightlyRun('failure', 1), url: 'https://x/runs/10', headSha: 'a'.repeat(40)};
  assert.equal(latestNightly([greenNewer, redRerun]), redRerun);
  assert.equal(judgeNightly(w, latestNightly([greenNewer, redRerun]), NOW).result, 'FAIL');
  assert.match(judgeNightly(w, latestNightly([greenNewer, redRerun]), NOW).detail, /runs\/10/);
  // positive control: the green rerun is the last to finish
  const greenRerun = {...redRerun, conclusion: 'success'};
  const redOlder = {...nightlyRun('failure', 9), url: 'https://x/runs/30'};
  assert.equal(judgeNightly(w, latestNightly([redOlder, greenRerun]), NOW).result, 'PASS');
  // nothing to choose from, or a row whose end time cannot be read: the last run cannot be established
  assert.equal(latestNightly([]), null);
  assert.equal(latestNightly(undefined), null);
  const unknown = judgeNightly(w, latestNightly([greenNewer, {...redRerun, updatedAt: null}]), NOW);
  assert.equal(unknown.result, 'FAIL');
  assert.match(unknown.detail, /cannot tell which run on main finished last; no readable end time: https:\/\/x\/runs\/10/);
  assert.equal(NIGHTLY_LIST, 50);
});

// #4844: run 49659202758 (attempt 1) never got a macOS runner. Its jobs as GitHub listed them (NO_RUNNER_RAW, the fields
// the jq keeps), and in readNightlyJobs' shape, with the step count.
const NO_RUNNER_RAW = [
  {name: 'iOS build (nightly set)', labels: ['xcode-27'], status: 'completed', conclusion: 'cancelled', runner_name: '', run_attempt: 1, steps: []},
  {name: 'iOS nightly set', labels: ['ubuntu-24.04'], status: 'completed', conclusion: 'failure', runner_name: 'GitHub Actions 1000093502', run_attempt: 1, steps: Array(8).fill({})},
  {name: 'iOS UI nightly shard ${{ matrix.shard }}', labels: ['xcode-27'], status: 'completed', conclusion: 'skipped', runner_name: null, run_attempt: 1, steps: []},
  {name: 'Record a nightly failure', labels: ['ubuntu-24.04'], status: 'completed', conclusion: 'success', runner_name: 'GitHub Actions 1000093503', run_attempt: 1, steps: Array(5).fill({})},
];
const NO_RUNNER_JOBS = NO_RUNNER_RAW.map(j => ({...j, steps: j.steps.length}));

test('S5 nightly: a run that never got a macOS runner counts neither red nor green (#4844)', () => {
  const w = 'studio-native-mobile-nightly.yml';
  assert.equal(noRunner(NO_RUNNER_JOBS), true);
  // negative controls: a macOS job that got a runner, a job still waiting, a red Linux job alone, nothing listed
  const build = NO_RUNNER_JOBS[0];
  const shardFailed = {name: 'iOS UI nightly shard 4', labels: ['xcode-27'], status: 'completed', conclusion: 'failure', runner_name: 'mac-1', run_attempt: 1, steps: 9};
  assert.equal(noRunner([...NO_RUNNER_JOBS, shardFailed]), false, 'a red test next to a job without a runner is red');
  assert.equal(noRunner([{...build, runner_name: 'mac-1', steps: 4}]), false, 'cancelled after it started (a timeout) is red');
  assert.equal(noRunner([{...build, steps: 1}]), false);
  assert.equal(noRunner([{...build, runner_name: 'mac-1'}]), false, 'a runner took it');
  assert.equal(noRunner([{...build, steps: undefined}]), false);
  // review g168: only the fields as GitHub lists them for a job no runner took count; missing or null is not evidence
  assert.equal(noRunner([{...build, steps: null}]), false, 'no step list is not an empty one');
  assert.equal(noRunner([{...build, runner_name: null}]), false, 'a null runner name is not an empty one');
  assert.equal(noRunner([{...build, runner_name: undefined}]), false);
  assert.equal(noRunner([{...build, status: 'queued', conclusion: null}]), false);
  assert.equal(noRunner([{...build, conclusion: 'success', runner_name: 'mac-1', steps: 9}]), false);
  assert.equal(noRunner([NO_RUNNER_JOBS[1]]), false, 'a red Linux job alone is not a missing macOS runner');
  assert.equal(noRunner([]), false);
  assert.equal(noRunner(null), false);

  const capacity = {...nightlyRun('failure', 1), id: 3, url: 'https://x/runs/3'};
  const green = {...nightlyRun('success', 20), id: 2, url: 'https://x/runs/2'};
  const red = {...green, conclusion: 'failure'};
  const reads = [];
  const jobsOf = run => { reads.push(run.id); return run.id === 3 ? NO_RUNNER_JOBS : [shardFailed]; };
  const pass = judgeNightly(w, latestNightlyWithRunner([green, capacity], jobsOf), NOW);
  assert.equal(pass.result, 'PASS', 'not red: the green run before it decides');
  assert.match(pass.detail, /green on main 20 h ago; 1 later run got no runner \(capacity\) and count neither way: https:\/\/x\/runs\/3$/);
  assert.deepEqual(reads, [3], 'jobs are read only for a run that is not green');
  const fail = judgeNightly(w, latestNightlyWithRunner([red, capacity], jobsOf), NOW);
  assert.equal(fail.result, 'FAIL');
  assert.match(fail.detail, /red on main \(failure\): https:\/\/x\/runs\/2 .*runs\/3/);
  // not green either: it does not refresh the 36 h window
  const old = {...green, updatedAt: new Date(NOW - 40 * 3600e3).toISOString()};
  const stale = judgeNightly(w, latestNightlyWithRunner([old, capacity], jobsOf), NOW);
  assert.equal(stale.result, 'FAIL');
  assert.match(stale.detail, /no run on main completed within 36 h.*runs\/3/);
  const only = judgeNightly(w, latestNightlyWithRunner([capacity], jobsOf), NOW);
  assert.equal(only.result, 'FAIL');
  assert.match(only.detail, /no completed run on main got a runner; 1 had none \(capacity\): https:\/\/x\/runs\/3/);
  // jobs that cannot be read: the run counts as it concluded
  assert.equal(judgeNightly(w, latestNightlyWithRunner([green, capacity], () => { throw Error('HTTP 502'); }), NOW).result, 'FAIL');
  assert.equal(judgeNightly(w, latestNightlyWithRunner([green, capacity], () => null), NOW).result, 'FAIL');
  // at most NIGHTLY_JOB_READS runs are read
  assert.equal(NIGHTLY_JOB_READS, 3);
  const many = [1, 2, 3, 4].map(n => ({...nightlyRun('failure', n), id: 10 + n, url: `https://x/runs/${10 + n}`}));
  const counted = [];
  const capped = judgeNightly(w, latestNightlyWithRunner([green, ...many], run => { counted.push(run.id); return NO_RUNNER_JOBS; }), NOW);
  assert.equal(capped.result, 'FAIL');
  assert.deepEqual(counted, [11, 12, 13]);
  assert.match(capped.detail, /the latest 3 completed runs on main that were not green got no runner \(capacity\); S5 reads no further/);
  // the result of latestNightly passes through unchanged when there is nothing to choose or no end time to read
  assert.equal(latestNightlyWithRunner([], jobsOf), null);
  assert.ok(latestNightlyWithRunner([{...capacity, updatedAt: null}], jobsOf).unreadable);
});

// review g170: every attempt must prove "no runner" on its own. Attempt 1: every macOS job passed and only the Linux
// merge failed (missing evidence, ios-collect.sh); attempt 2, a full rerun, got no runner.
const attempt = (jobs, n) => jobs.map(j => ({...j, run_attempt: n}));
const MAC_OK = (name, n = 1) => ({name, labels: ['xcode-27'], status: 'completed', conclusion: 'success', runner_name: 'mac-1', run_attempt: n, steps: 8});
const G170_JOBS = [
  MAC_OK('iOS build (nightly set)'), MAC_OK('iOS UI nightly shard 1'), MAC_OK('iOS UI nightly shard 2'),
  {name: 'iOS nightly set', labels: ['ubuntu-24.04'], status: 'completed', conclusion: 'failure', runner_name: 'GitHub Actions 1', run_attempt: 1, steps: 8},
  {name: 'Record a nightly failure', labels: ['ubuntu-24.04'], status: 'completed', conclusion: 'success', runner_name: 'GitHub Actions 2', run_attempt: 1, steps: 5},
  ...attempt(NO_RUNNER_JOBS, 2),
];

test('S5 nightly: each attempt proves "no runner" on its own, or the run stays red (review g170)', () => {
  assert.equal(noRunner(G170_JOBS), false, 'a red merge in attempt 1 is not hidden by a no-runner attempt 2');
  assert.equal(noRunner([...NO_RUNNER_JOBS, ...attempt(NO_RUNNER_JOBS, 2)]), true, 'two attempts, neither got a runner');
  assert.equal(noRunner(attempt(NO_RUNNER_JOBS, 3)), true, 'the attempt number itself does not matter');
  const macSkipped = NO_RUNNER_JOBS.map(j => j.labels.includes('xcode-27') ? {...j, conclusion: 'skipped', runner_name: null} : j);
  assert.equal(noRunner([...macSkipped, ...attempt(NO_RUNNER_JOBS, 2)]), false,
    'an attempt with no macOS job that never started proves nothing, even when another attempt does');
  assert.equal(noRunner(NO_RUNNER_JOBS.map(({run_attempt, ...j}) => j)), false, 'no job carries an attempt number');
  // within one attempt
  const build = NO_RUNNER_JOBS[0];
  const partial = [MAC_OK('iOS build (nightly set)'), MAC_OK('iOS UI nightly shard 1'),
    {...build, name: 'iOS UI nightly shard 2'}, NO_RUNNER_JOBS[1]];
  assert.equal(noRunner(partial), false, 'one shard never started but others ran: the merge failure is not proven a consequence');
  const lint = {name: 'lint', labels: ['ubuntu-24.04'], status: 'completed', conclusion: 'failure', runner_name: 'GitHub Actions 3', run_attempt: 1, steps: 4};
  assert.equal(noRunner([...NO_RUNNER_JOBS, lint]), false, 'a Linux failure other than the merge is not a consequence');
  assert.equal(noRunner([...NO_RUNNER_JOBS, {...NO_RUNNER_JOBS[3], conclusion: 'failure'}]), false, 'a failed report job is not a consequence');
  assert.equal(noRunner([{...NO_RUNNER_JOBS[3], status: 'in_progress', conclusion: null}, ...NO_RUNNER_JOBS.slice(0, 3)]), true,
    'a job still running is not a failure');
  // a job without a numeric attempt proves nothing
  assert.equal(noRunner([...NO_RUNNER_JOBS.slice(1), {...build, run_attempt: undefined}]), false);
  assert.equal(noRunner([...NO_RUNNER_JOBS.slice(1), {...build, run_attempt: '1'}]), false);
  assert.equal(noRunner([...NO_RUNNER_JOBS.slice(1), {...build, run_attempt: null}]), false);
  // S5: the g170 run is red and is not passed over for the older green one
  const w = 'studio-native-mobile-nightly.yml';
  const green = {...nightlyRun('success', 20), id: 2, url: 'https://x/runs/2'};
  const g170 = {...nightlyRun('failure', 1), id: 9, url: 'https://x/runs/9'};
  const verdict = judgeNightly(w, latestNightlyWithRunner([green, g170], () => G170_JOBS), NOW);
  assert.equal(verdict.result, 'FAIL');
  assert.match(verdict.detail, /red on main \(failure\): https:\/\/x\/runs\/9 /);
});

test('S5 nightly: the merge job named in S5 is the nightly workflow\'s Linux merge job (review g170)', () => {
  const text = fs.readFileSync(new URL('../../../.github/workflows/studio-native-mobile-nightly.yml', import.meta.url), 'utf8');
  const ios = text.match(/^  ios:\n    name: (.+)\n(?:    .*\n)*?    runs-on: (\S+)$/m);
  assert.ok(ios, 'the ios job');
  assert.deepEqual([ios[1], ios[2].startsWith('ubuntu-')], [NIGHTLY_MERGE_JOB, true]);
});

test('S5 nightly: the macOS label is the one the nightly workflow runs its macOS jobs on (#4844)', () => {
  const text = fs.readFileSync(new URL('../../../.github/workflows/studio-native-mobile-nightly.yml', import.meta.url), 'utf8');
  const labels = [...text.matchAll(/^    runs-on: (\S+)$/gm)].map(m => m[1]);
  assert.equal(labels.length, 4);
  assert.deepEqual([...new Set(labels.filter(l => !l.startsWith('ubuntu-')))], [NIGHTLY_MAC_LABEL]);
});

test('S5 nightly: a red nightly fails a candidate whose own CI passed, and one whose CI still runs', () => {
  const passed = {result: 'PASS', detail: '12 check-runs passed (3 macOS)'};
  const running = {result: 'NOT_RUN', detail: '2 running'};
  const failed = {result: 'FAIL', detail: 'lint: failure'};
  const green = {result: 'PASS', detail: 'nightly green on main 3 h ago'};
  const red = {result: 'FAIL', detail: 'nightly is red on main'};
  assert.deepEqual(combine(passed, [green]), {result: 'PASS', detail: '12 check-runs passed (3 macOS); nightly green on main 3 h ago'});
  assert.deepEqual(combine(passed, [red]), red);
  assert.deepEqual(combine(running, [red]), red);
  assert.deepEqual(combine(failed, [red]), {result: 'FAIL', detail: 'lint: failure; nightly is red on main'});
  assert.deepEqual(combine(running, [green]), running, 'a green nightly does not turn a running candidate into a PASS');
  assert.deepEqual(combine(failed, [green]), {result: 'FAIL', detail: 'lint: failure'});
});

test('S5 nightly: the settled candidate stops at the head when the nightly is red, and is not walked past', async () => {
  const commits = ['c3', 'c2', 'c1'];
  const own = {c3: {result: 'NOT_RUN', detail: '1 running'}, c2: {result: 'PASS', detail: 'ok'}, c1: {result: 'PASS', detail: 'ok'}};
  const red = {result: 'FAIL', detail: 'nightly is red on main'};
  const r = await settleCandidate({commits, judge: async sha => combine(own[sha], [red])});
  assert.equal(r.sha, 'c3');
  assert.deepEqual(r.verdict, red);
  const green = await settleCandidate({commits, judge: async sha => combine(own[sha], [{result: 'PASS', detail: 'g'}])});
  assert.equal(green.sha, 'c2', 'positive control: a green nightly leaves the settling as before');
});

function fakeGh(t, answers) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 's5-gh-'));
  const log = path.join(dir, 'calls');
  fs.writeFileSync(path.join(dir, 'answers.json'), JSON.stringify(answers));
  fs.writeFileSync(path.join(dir, 'gh'), `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + '\\n');
const answers = JSON.parse(fs.readFileSync(${JSON.stringify(path.join(dir, 'answers.json'))}, 'utf8'));
const key = Object.keys(answers).find(k => args.some(a => a.includes(k)));
if (key === undefined) { process.stderr.write('no answer'); process.exit(1); }
// A job read keeps only the fields its --jq selects, as gh does (a missing field becomes null).
const pick = (args[args.indexOf('--jq') + 1] ?? '').match(/\\.jobs\\[\\] \\| \\{([^}]*)\\}/);
const answer = pick ? JSON.parse(answers[key]) : null;
if (Array.isArray(answer?.jobs)) {
  const keys = pick[1].split(',').map(k => k.trim());
  answer.jobs = answer.jobs.map(j => Object.fromEntries(keys.map(k => [k, j[k] ?? null])));
  process.stdout.write(JSON.stringify(answer));
} else process.stdout.write(answers[key]);
`, {mode: 0o755});
  const before = process.env.PATH;
  process.env.PATH = `${dir}${path.delimiter}${before}`;
  t.after(() => { process.env.PATH = before; fs.rmSync(dir, {recursive: true, force: true}); });
  return () => fs.readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line));
}

test('S5 run: the candidate CI and the nightly on main are one verdict; the nightly is read fresh every time (g148)', async t => {
  const sha = 'f'.repeat(40);
  const calls = fakeGh(t, {
    [`commits/${sha}/check-runs`]: `1\tbuild\tcompleted\tsuccess\thttps://github.com/r/r/actions/runs/111/job/1\n`,
    'actions/runs/111': JSON.stringify({head_sha: sha, workflow_id: 5, run_number: 9, run_attempt: 1, event: 'push', path: '.github/workflows/studio-pr-ci.yml'}),
    'actions/runs/49659202758/jobs': JSON.stringify({total: 4, jobs: NO_RUNNER_RAW}),
    'actions/runs/5/jobs': JSON.stringify({total: 101, jobs: NO_RUNNER_RAW}),
    'actions/workflows/s5-test-red.yml/runs': JSON.stringify([
      {url: 'https://x/runs/3', conclusion: 'success', updatedAt: new Date(NOW - 5 * 3600e3).toISOString(), headSha: 'c'.repeat(40)},
      {url: 'https://x/runs/2', conclusion: 'failure', updatedAt: new Date(NOW - 3600e3).toISOString(), headSha: 'a'.repeat(40)},
    ]),
  });
  const reads = [];
  const fail = await s5.run({repo: 'r/r', sha, env: {}, now: NOW, nightly: (repo, workflow) => { reads.push(workflow); return [nightlyRun('failure', 2)]; }});
  assert.equal(fail.result, 'FAIL');
  assert.match(fail.detail, /studio-native-mobile-nightly\.yml is red on main/);
  assert.deepEqual(reads, NIGHTLY_WORKFLOWS);
  const pass = await s5.run({repo: 'r/r', sha, env: {}, now: NOW, nightly: () => [nightlyRun('success', 2)]});
  assert.equal(pass.result, 'PASS', 'positive control: the same candidate with a green nightly');
  const missing = await s5.run({repo: 'r/r', sha, env: {}, now: NOW, nightly: () => []});
  assert.equal(missing.result, 'FAIL');
  // #4844: the latest run got no runner, so the green one before it decides; its jobs are read through gh
  const capacityRun = {...nightlyRun('failure', 1), id: 49659202758, url: 'https://x/runs/49659202758'};
  const skipped = await s5.run({repo: 'r/r', sha, env: {}, now: NOW, nightly: () => [nightlyRun('success', 20), capacityRun]});
  assert.equal(skipped.result, 'PASS');
  assert.match(skipped.detail, /got no runner \(capacity\)/);
  const jobReads = calls().filter(args => args.some(a => a.includes('/jobs?')));
  assert.equal(jobReads.length, 1, 'a red run without an ID is not read; the one with an ID is read once');
  assert.match(jobReads[0][1], /^repos\/r\/r\/actions\/runs\/49659202758\/jobs\?filter=all&per_page=100$/);
  assert.deepEqual(readNightlyJobs('r/r', {id: 49659202758}), NO_RUNNER_JOBS);
  assert.equal(readNightlyJobs('r/r', {id: 5}), null, 'jobs that do not fit one page are not read as complete');
  assert.equal(readNightlyJobs('r/r', {url: 'no id'}), null);
  // readNightly: every completed run listed on main, read again on every call (no process cache)
  const first = readNightly('r/r', 's5-test-red.yml');
  assert.equal(first.length, 2);
  assert.equal(latestNightly(first).url, 'https://x/runs/2', 'the run listed second finished last');
  readNightly('r/r', 's5-test-red.yml');
  const nightlyReads = calls().filter(args => args.some(a => a.includes('actions/workflows/')));
  assert.equal(nightlyReads.length, 2);
  assert.match(nightlyReads[0][1], /^repos\/r\/r\/actions\/workflows\/s5-test-red\.yml\/runs\?branch=main&status=completed&per_page=50$/);
});

test('S5 nightly: a step list GitHub did not give is never read as empty (review g168 false green)', async t => {
  // The latest nightly is red, and its cancelled macOS build has no step list (or null): nothing shows that no step ran,
  // so it is not left out for the older green run.
  const build = NO_RUNNER_RAW[0];
  const {steps: _gone, ...noSteps} = build;
  fakeGh(t, {
    'actions/runs/71/jobs': JSON.stringify({total: 1, jobs: [noSteps]}),
    'actions/runs/72/jobs': JSON.stringify({total: 1, jobs: [{...build, steps: null}]}),
    'actions/runs/73/jobs': JSON.stringify({total: 1, jobs: [{...build, runner_name: null}]}),
    'actions/runs/74/jobs': JSON.stringify({total: 1, jobs: [build]}),
  });
  assert.deepEqual(readNightlyJobs('r/r', {id: 71}), [{...noSteps, steps: null}]);
  assert.deepEqual(readNightlyJobs('r/r', {id: 72}), [{...build, steps: null}]);
  const w = 'studio-native-mobile-nightly.yml';
  const green = {...nightlyRun('success', 20), id: 2, url: 'https://x/runs/2'};
  for (const id of [71, 72, 73]) {
    const red = {...nightlyRun('failure', 1), id, url: `https://x/runs/${id}`};
    const verdict = judgeNightly(w, latestNightlyWithRunner([green, red], run => readNightlyJobs('r/r', run)), NOW);
    assert.equal(verdict.result, 'FAIL', `run ${id}`);
    assert.match(verdict.detail, new RegExp(`red on main \\(failure\\): https://x/runs/${id} `));
  }
  // positive control: the same build as GitHub lists it for a job no runner took
  const capacity = {...nightlyRun('failure', 1), id: 74, url: 'https://x/runs/74'};
  assert.equal(judgeNightly(w, latestNightlyWithRunner([green, capacity], run => readNightlyJobs('r/r', run)), NOW).result, 'PASS');
});

// review g168 false red: a nightly run on the candidate commit itself that never got a macOS runner. Its check-runs as
// S5 reads them (with their workflow run's metadata).
const NIGHTLY_PATH = '.github/workflows/studio-native-mobile-nightly.yml';
const onCandidate = (name, conclusion, run, path = NIGHTLY_PATH) => ({
  id: run * 10 + name.length, name, status: 'completed', conclusion, url: `https://github.com/r/r/actions/runs/${run}/job/1`,
  workflowId: path === NIGHTLY_PATH ? 77 : 5, runNumber: run, runAttempt: 1, event: 'schedule', workflowPath: path});
const CANDIDATE_NO_RUNNER = [
  onCandidate('build', 'success', 111, '.github/workflows/studio-pr-ci.yml'),
  onCandidate('iOS build (nightly set)', 'cancelled', 222),
  onCandidate('iOS UI nightly shard 1', 'skipped', 222),
  onCandidate('iOS nightly set', 'failure', 222),
];

test('S5 candidate: a nightly run on the candidate that never got a macOS runner counts neither way (review g168)', () => {
  const reads = [];
  const jobsOf = run => { reads.push(run.id); return run.id === '222' ? NO_RUNNER_JOBS : null; };
  const left = candidateNoRunner(CANDIDATE_NO_RUNNER, jobsOf);
  assert.deepEqual([...left], ['222']);
  assert.deepEqual(reads, ['222'], 'only the nightly run with a failed check-run is read');
  const pass = judge(CANDIDATE_NO_RUNNER, undefined, undefined, left);
  assert.equal(pass.result, 'PASS');
  assert.equal(pass.detail, '1 check-runs passed (0 macOS); 1 nightly run on this commit got no macOS runner (capacity) and count neither way: 222');
  // negative controls: without the rule it is red; unreadable jobs, a red test, or no step list keep it red
  assert.equal(judge(CANDIDATE_NO_RUNNER, undefined, undefined).result, 'FAIL');
  const shardFailed = {name: 'iOS UI nightly shard 4', labels: ['xcode-27'], status: 'completed', conclusion: 'failure', runner_name: 'mac-1', run_attempt: 1, steps: 9};
  for (const jobs of [null, [...NO_RUNNER_JOBS, shardFailed], [{...NO_RUNNER_JOBS[0], steps: null}]]) {
    const kept = candidateNoRunner(CANDIDATE_NO_RUNNER, () => jobs);
    assert.equal(kept.size, 0);
    assert.equal(judge(CANDIDATE_NO_RUNNER, undefined, undefined, kept).result, 'FAIL');
  }
  assert.equal(candidateNoRunner(CANDIDATE_NO_RUNNER, () => { throw Error('HTTP 502'); }).size, 0);
  // another workflow's cancelled job is never read and stays red, whatever its jobs say
  const other = [onCandidate('macos', 'cancelled', 333, '.github/workflows/studio-native-mobile.yml')];
  const seen = [];
  assert.equal(candidateNoRunner(other, run => { seen.push(run.id); return NO_RUNNER_JOBS; }).size, 0);
  assert.deepEqual(seen, []);
  // a green nightly run on the candidate is not read
  const greenReads = [];
  assert.equal(candidateNoRunner([onCandidate('iOS nightly set', 'success', 444)], run => { greenReads.push(run.id); return NO_RUNNER_JOBS; }).size, 0);
  assert.deepEqual(greenReads, []);
  // at most NIGHTLY_JOB_READS nightly runs are read, newest first; the one beyond counts as it concluded
  const four = [501, 502, 503, 504].map(run => onCandidate('iOS build (nightly set)', 'cancelled', run));
  const counted = [];
  const capped = candidateNoRunner(four, run => { counted.push(run.id); return NO_RUNNER_JOBS; });
  assert.deepEqual(counted, ['504', '503', '502']);
  assert.equal(judge(four, undefined, undefined, capped).result, 'FAIL');
});

test('S5 nightly: a job list that is not readable is never no-runner, so the run stays red (review g173)', () => {
  const w = 'studio-native-mobile-nightly.yml';
  const drop = (jobs, i, key) => jobs.map((j, k) => (k === i ? Object.fromEntries(Object.entries(j).filter(([f]) => f !== key)) : j));
  // g173: the failed merge job without its labels; the cancelled build still looked like no runner, the merge passed by name
  const g173 = drop(NO_RUNNER_JOBS, 1, 'labels');
  assert.equal(noRunner(g173), false);
  const green = {...nightlyRun('success', 20), id: 2, url: 'https://x/runs/2'};
  const red = {...nightlyRun('failure', 1), id: 9, url: 'https://x/runs/9'};
  const verdict = judgeNightly(w, latestNightlyWithRunner([green, red], () => g173), NOW);
  assert.equal(verdict.result, 'FAIL', 'the 20 h old green run is not accepted');
  assert.match(verdict.detail, /red on main \(failure\): https:\/\/x\/runs\/9 /);
  assert.equal(candidateNoRunner([onCandidate('iOS nightly set', 'failure', 222)], () => g173).size, 0);
  // a macOS job without labels: the build, or a skipped shard
  assert.equal(noRunner(drop(NO_RUNNER_JOBS, 0, 'labels')), false);
  assert.equal(noRunner(drop(NO_RUNNER_JOBS, 2, 'labels')), false);
  // a build that ran green with its labels missing would otherwise not count as a macOS job at all
  const ranGreen = [{name: 'iOS build (nightly set)', status: 'completed', conclusion: 'success', runner_name: 'mac-1', run_attempt: 1, steps: 8},
    {...NO_RUNNER_JOBS[0], name: 'iOS UI nightly shard 1'}, NO_RUNNER_JOBS[1]];
  assert.equal(noRunner(ranGreen), false);
  for (const labels of [null, 'xcode-27', {0: 'xcode-27'}]) assert.equal(noRunner(NO_RUNNER_JOBS.map((j, k) => (k === 0 ? {...j, labels} : j))), false, String(labels));
  // positive controls: the same lists with every field are read as before
  assert.equal(jobsReadable(NO_RUNNER_JOBS), true);
  assert.equal(noRunner(NO_RUNNER_JOBS), true);
  assert.deepEqual([jobsReadable(null), jobsReadable([]), jobsReadable([null]), jobsReadable(g173)], [false, false, false, false]);
});

test('S5 candidate: the g170 run on the candidate stays red (review g170)', () => {
  const onCommit = [onCandidate('iOS nightly set', 'failure', 222), onCandidate('iOS build (nightly set)', 'cancelled', 222)];
  assert.equal(candidateNoRunner(onCommit, () => G170_JOBS).size, 0);
  assert.equal(judge(onCommit, undefined, undefined, candidateNoRunner(onCommit, () => G170_JOBS)).result, 'FAIL');
});

test('S5 run: the candidate verdict reads a nightly run on the candidate through gh and leaves it out (review g168)', async t => {
  const sha = 'e'.repeat(40);
  const calls = fakeGh(t, {
    [`commits/${sha}/check-runs`]: [
      `1\tbuild\tcompleted\tsuccess\thttps://github.com/r/r/actions/runs/111/job/1`,
      `2\tiOS build (nightly set)\tcompleted\tcancelled\thttps://github.com/r/r/actions/runs/222/job/2`,
      `3\tiOS nightly set\tcompleted\tfailure\thttps://github.com/r/r/actions/runs/222/job/3`,
    ].join('\n') + '\n',
    'actions/runs/222/jobs': JSON.stringify({total: 4, jobs: NO_RUNNER_RAW}),
    'actions/runs/111': JSON.stringify({head_sha: sha, workflow_id: 5, run_number: 9, run_attempt: 1, event: 'push', path: '.github/workflows/studio-pr-ci.yml'}),
    'actions/runs/222': JSON.stringify({head_sha: sha, workflow_id: 77, run_number: 40, run_attempt: 1, event: 'schedule', path: NIGHTLY_PATH}),
  });
  const pass = await s5.run({repo: 'r/r', sha, env: {}, now: NOW, nightly: () => [nightlyRun('success', 2)]});
  assert.equal(pass.result, 'PASS');
  assert.match(pass.detail, /1 nightly run on this commit got no macOS runner \(capacity\) and count neither way: 222/);
  const jobReads = calls().filter(args => args.some(a => a.includes('/jobs?')));
  assert.deepEqual(jobReads.map(args => args[1]), ['repos/r/r/actions/runs/222/jobs?filter=all&per_page=100']);
  // negative control: the same run with a red test in it fails the candidate
  const red = await s5.run({repo: 'r/r', sha, env: {}, now: NOW, nightly: () => [nightlyRun('success', 2)],
    nightlyJobs: () => [...NO_RUNNER_JOBS, {name: 'iOS UI nightly shard 4', labels: ['xcode-27'], status: 'completed', conclusion: 'failure', runner_name: 'mac-1', run_attempt: 1, steps: 9}]});
  assert.equal(red.result, 'FAIL');
  assert.match(red.detail, /^2 failed: iOS build \(nightly set\), iOS nightly set/);
});

// Release-cut 49803862029 failed S5 on "iOS UI shard ${{ matrix.shard }}": GitHub lists a matrix job cancelled before
// its matrix expanded under that name (run 49763148853, attempt 2), and attempts 3 to 5 list "iOS UI shard 1" and "2"
// instead, so supersede by name never retired it. The fixture holds the check-runs the cut read and GitHub's answers.
const readFixture4441 = () => JSON.parse(fs.readFileSync(new URL('./fixtures/s5-candidate-4441ca26.json', import.meta.url), 'utf8'));
const PLACEHOLDER = 'iOS UI shard ${{ matrix.shard }}';
const RUN_4441 = 'actions/runs/49763148853';
// The fake gh for the fixture: the check-runs, each run's metadata, the nightly's jobs, and attempt n of run 49763148853
// (by default attempt 5 as GitHub gave it).
function fixtureGh(t, fx, {n = 5, state = fx.attempts['49763148853/5'], jobs = fx.attemptJobs['49763148853/5'], runs = fx.runs} = {}) {
  const answers = {
    [`commits/${fx.sha}/check-runs`]: fx.checkRuns.map(row => row.join('\t')).join('\n') + '\n',
    [`${RUN_4441}/attempts/${n}/jobs`]: JSON.stringify(jobs),
    [`${RUN_4441}/attempts/${n}`]: JSON.stringify(state),
    'actions/runs/49774574634/jobs': JSON.stringify(fx.nightlyJobs['49774574634']),
  };
  for (const [id, run] of Object.entries(runs)) answers[`actions/runs/${id}`] = JSON.stringify(run);
  return fakeGh(t, answers);
}
const runFixture = (fx, extra = {}) => s5.run({repo: 'hypeproof/hypeproof-studio', sha: fx.sha, env: {GITHUB_RUN_ID: fx.cutRunId}, now: NOW,
  nightly: () => [nightlyRun('success', 2)], ...extra});

test('S5 run: the real 4441ca26 check-runs pass; the shard placeholder of attempt 2 is superseded by attempt 5 (cut 49803862029)', async t => {
  const fx = readFixture4441();
  const placeholder = fx.checkRuns.filter(row => row[1].includes('${{'));
  assert.deepEqual(placeholder, [[153344683762, PLACEHOLDER, 'completed', 'cancelled',
    'https://github.com/hypeproof/hypeproof-studio/actions/runs/49763148853/job/153344683762']]);
  const calls = fixtureGh(t, fx);
  const pass = await runFixture(fx);
  assert.equal(pass.result, 'PASS', pass.detail);
  assert.match(pass.detail, /1 unexpanded matrix check-run from an earlier attempt left out, because the run's latest attempt ran that matrix: iOS UI shard \$\{\{ matrix\.shard \}\} \(run 49763148853\)/);
  const attemptReads = calls().filter(args => args.some(a => a.includes('/attempts/')));
  assert.deepEqual(attemptReads.map(args => args[1]), ['repos/hypeproof/hypeproof-studio/actions/runs/49763148853/attempts/5',
    'repos/hypeproof/hypeproof-studio/actions/runs/49763148853/attempts/5/jobs?per_page=100'], 'the status first, then the jobs');
  // control: without the latest attempt (a read that failed) S5 gives the cut's own verdict, word for word
  const unread = await runFixture(fx, {attempt: () => null});
  assert.equal(unread.result, 'FAIL');
  assert.equal(unread.detail, `1 failed: ${PLACEHOLDER}`);
  const thrown = await runFixture(fx, {attempt: () => { throw Error('HTTP 502'); }});
  assert.equal(thrown.detail, `1 failed: ${PLACEHOLDER}`);
});

test('S5 run: on the 4441ca26 check-runs a red shard in the latest attempt still fails', async t => {
  // negative control: attempt 5's "iOS UI shard 2" red
  const red = readFixture4441();
  red.checkRuns = red.checkRuns.map(row => row[0] === 153421046994 ? [row[0], row[1], 'completed', 'failure', row[4]] : row);
  fixtureGh(t, red);
  const failed = await runFixture(red);
  assert.equal(failed.result, 'FAIL');
  assert.match(failed.detail, /^1 failed: iOS UI shard 2;/);
});

test('S5 run: on the 4441ca26 check-runs a matrix the latest attempt never ran still fails', async t => {
  // negative control: attempt 5 cancelled before its matrix expanded, so it lists its own placeholder and no shard
  const unrun = readFixture4441();
  const shards = new Set([153421046828, 153421046994]);
  const copy = [153421046800, PLACEHOLDER, 'completed', 'cancelled', 'https://github.com/hypeproof/hypeproof-studio/actions/runs/49763148853/job/153421046800'];
  unrun.checkRuns = [...unrun.checkRuns.filter(row => !shards.has(row[0])), copy];
  const jobs = {...unrun.attemptJobs['49763148853/5']};
  jobs.jobs = [...jobs.jobs.filter(job => !shards.has(job.id)), {id: 153421046800, name: PLACEHOLDER, run_attempt: 5}];
  jobs.total = jobs.jobs.length;
  fixtureGh(t, unrun, {jobs});
  const cancelled = await runFixture(unrun);
  assert.equal(cancelled.result, 'FAIL');
  // Both placeholders count, and attempt 4's red "iOS UI shard 2" is again the latest of its name.
  assert.equal(cancelled.detail, `2 failed: iOS UI shard 2, ${PLACEHOLDER}`);
});

test('S5 run: a rerun that starts between the check-run read and the attempt read keeps the placeholder (review g179)', async t => {
  // Attempt 6 started after S5 listed the check-runs: the run's metadata already names it, and its jobs, among them a
  // red "iOS UI shard 2", exist only in its job list. Judged by attempt 6 alone, the placeholder would go and the red
  // shard would never be judged.
  const fx = readFixture4441();
  const runs = {...fx.runs, 49763148853: {...fx.runs['49763148853'], run_attempt: 6}};
  const five = fx.attemptJobs['49763148853/5'];
  const jobs = {total: five.total, jobs: five.jobs.map(job => ({...job, id: job.id + 100000, run_attempt: 6}))};
  const calls = fixtureGh(t, fx, {n: 6, state: {run_attempt: 6, status: 'completed'}, jobs, runs});
  const raced = await runFixture(fx);
  assert.equal(raced.result, 'FAIL');
  assert.equal(raced.detail, `1 failed: ${PLACEHOLDER}`);
  assert.deepEqual(calls().filter(args => args.some(a => a.includes('/attempts/'))).map(args => args[1].replace(/^repos\/hypeproof\/hypeproof-studio\//, '')),
    [`${RUN_4441}/attempts/6`, `${RUN_4441}/attempts/6/jobs?per_page=100`]);
  const running = await runFixture(fx, {attempt: () => ({status: 'in_progress', jobs: jobs.jobs})});
  assert.equal(running.detail, `1 failed: ${PLACEHOLDER}`);
});

test('S5 run: the latest attempt supersedes only when it is completed and every job of it is a check-run S5 read (review g179)', async t => {
  const fx = readFixture4441();
  fixtureGh(t, fx);
  const five = fx.attemptJobs['49763148853/5'].jobs;
  const verdict = latest => runFixture(fx, {attempt: () => latest});
  assert.equal((await verdict({status: 'completed', jobs: five})).result, 'PASS', 'positive control: attempt 5 as GitHub gave it');
  // negative controls
  assert.equal((await verdict({status: 'in_progress', jobs: five})).detail, `1 failed: ${PLACEHOLDER}`, 'not completed');
  assert.equal((await verdict({status: 'completed', jobs: [...five, {id: 153499999999, name: 'iOS UI shard 3', run_attempt: 5}]})).detail,
    `1 failed: ${PLACEHOLDER}`, 'a job created after the check-runs were read');
  assert.equal((await verdict({status: 'completed', jobs: five.map(job => job.id === 153421046994 ? {...job, name: 'iOS UI shard 2 (rerun)'} : job)})).detail,
    `1 failed: ${PLACEHOLDER}`, 'a job whose check-run has another name');
  assert.equal((await verdict({status: 'completed', jobs: []})).detail, `1 failed: ${PLACEHOLDER}`, 'no jobs');
});

test('S5 supersedes an unexpanded matrix check-run only with the expanded jobs of its run\'s latest attempt', async () => {
  const {latestAttempts, supersededUnexpanded, UNEXPANDED_READS} = await import('../smoke/checks/s5-candidate-ci.mjs');
  // A run's check-runs as run() reads them: runAttempt is the run's latest attempt for every one of them.
  const cr = (id, name, conclusion, runAttempt = 2, runNumber = 40, run = 900) => ({id, name, status: 'completed', conclusion, workflowId: 7, runNumber,
    runAttempt, event: 'push', workflowPath: '.github/workflows/studio-native-mobile.yml', url: `https://github.com/o/r/actions/runs/${run}/job/${id}`});
  const job = (id, name, run_attempt = 2) => ({id, name, run_attempt});
  const done = jobs => ({status: 'completed', jobs});
  // supersededUnexpanded with the attempt's jobs read as check-runs of the same run, unless `read` says otherwise
  const sup = (run, jobs, latest = done(jobs), read = [run, ...jobs.map(j => cr(j.id, j.name, 'success'))]) => supersededUnexpanded(run, latest, read);
  const placeholder = cr(2, PLACEHOLDER, 'cancelled');
  const expandedLatest = [job(11, 'build'), job(12, 'iOS UI shard 1'), job(13, 'iOS UI shard 2')];
  const ran = [cr(1, 'build', 'success'), placeholder, cr(11, 'build', 'success'), cr(12, 'iOS UI shard 1', 'success'), cr(13, 'iOS UI shard 2', 'success')];
  assert.equal(judge(ran, undefined, undefined, new Set(), new Map([['900', done(expandedLatest)]])).result, 'PASS');
  assert.equal(judge(ran).result, 'FAIL', 'without the latest attempt read, the placeholder counts');
  // negative control: a partial rerun ("Re-run this job" on test B) leaves attempt 1's red test A. GitHub lists test A
  // again in attempt 2 with its result; were it not listed, attempt 1's red still has no later namesake. Both fail.
  const partial = [cr(1, 'build', 'success'), cr(2, 'test A', 'failure'), cr(3, 'test B', 'failure'),
    cr(11, 'build', 'success'), cr(12, 'test A', 'failure'), cr(13, 'test B', 'success')];
  const latestPartial = new Map([['900', done([job(11, 'build'), job(12, 'test A'), job(13, 'test B')])]]);
  assert.equal(judge(partial, undefined, undefined, new Set(), latestPartial).detail, '1 failed: test A');
  const notListed = partial.filter(r => r.id !== 12);
  assert.equal(judge(notListed, undefined, undefined, new Set(), new Map([['900', done([job(11, 'build'), job(13, 'test B')])]])).detail, '1 failed: test A');
  // the rule's own negative controls
  assert.equal(sup(placeholder, expandedLatest), true, 'positive control');
  assert.equal(sup(placeholder, [...expandedLatest, job(2, PLACEHOLDER)]), false, 'a check-run of the latest attempt counts');
  assert.equal(sup(placeholder, [job(11, 'build'), job(14, 'iOS UI real voice'), job(15, 'iOS UI shard')]), false,
    'jobs that do not expand that matrix do not supersede it');
  assert.equal(sup(placeholder, [job(16, 'iOS UI shard ${{ matrix.other }}')]), false, 'an unexpanded name is no expansion');
  assert.equal(sup(cr(3, 'test B', 'failure'), [job(13, 'test B ok')]), false, 'only unexpanded names');
  assert.equal(sup(placeholder, [job(20, 'old iOS UI shard 1')]), false, 'the whole name, from its start');
  assert.equal(sup(cr(4, 'platform / ${{ matrix.os }} fixtures', 'cancelled'), [job(17, 'platform / macos-latest fixtures')]), true);
  assert.equal(sup(cr(5, 'extension / smoke (${{ matrix.shard }}/6)', 'cancelled'), [job(18, 'extension / smoke (3/6)')]), true);
  assert.equal(sup(cr(6, 'extension / smoke (${{ matrix.shard }}/6)', 'cancelled'), [job(19, 'extension / smoke (3/7)')]), false);
  assert.equal(sup(cr(7, 'extension / smoke (${{ matrix.shard }}/6)', 'cancelled'), [job(21, 'extension / smoke (3/6) rerun')]), false,
    'the whole name, to its end');
  // review g179: only a completed attempt whose every job S5 read as a check-run of that run, with that ID and name
  assert.equal(sup(placeholder, expandedLatest, {status: 'in_progress', jobs: expandedLatest}), false, 'an attempt still running');
  assert.equal(sup(placeholder, expandedLatest, {jobs: expandedLatest}), false, 'an attempt without a status');
  assert.equal(supersededUnexpanded(placeholder, done([...expandedLatest, job(14, 'iOS UI shard 3')]), ran), false, 'a job S5 did not read');
  assert.equal(supersededUnexpanded(placeholder, done([job(11, 'build'), job(12, 'iOS UI shard 1'), job(13, 'iOS UI shard 9')]), ran), false,
    'a job whose check-run has another name');
  assert.equal(supersededUnexpanded(placeholder, done(expandedLatest), [placeholder, cr(11, 'build', 'success'), cr(12, 'iOS UI shard 1', 'success', 2, 40, 901),
    cr(13, 'iOS UI shard 2', 'success')]), false, 'a check-run of another run');
  assert.equal(supersededUnexpanded(placeholder, done([]), ran), false, 'no jobs');
  assert.equal(supersededUnexpanded(placeholder, {status: 'completed', jobs: null}, ran), false);
  assert.equal(supersededUnexpanded(placeholder, done(expandedLatest), undefined), false, 'no check-runs read');
  assert.equal(supersededUnexpanded(placeholder, null, ran), false);
  // latestAttempts reads a run only for a red unexpanded check-run and more than one attempt, newest first, capped;
  // the runs it must not read (907, 908, 909) are the newest, so reading any of them shows
  const reads = [];
  const attemptOf = (id, n) => {
    reads.push(`${id}/${n}`);
    if (id === '902') throw Error('x');
    return id === '903' ? null : id === '906' ? done([job(1, 'a', n)]) : {status: 'completed'};
  };
  const at = (run, name, conclusion, attempt) => cr(run, name, conclusion, attempt, 40, run);
  const read = latestAttempts([at(900, PLACEHOLDER, 'cancelled', 3), at(907, PLACEHOLDER, 'skipped', 2), at(908, PLACEHOLDER, 'cancelled', 1),
    at(909, 'iOS UI shard 1', 'failure', 2), at(902, PLACEHOLDER, 'failure', 2), at(903, PLACEHOLDER, 'cancelled', 4), at(906, PLACEHOLDER, 'cancelled', 2),
    at(905, PLACEHOLDER, 'cancelled', 2)], attemptOf);
  assert.deepEqual(reads, ['906/2', '905/2', '903/4'], `at most ${UNEXPANDED_READS}, newest first`);
  assert.equal(UNEXPANDED_READS, 3);
  assert.deepEqual([...read], [['906', done([job(1, 'a', 2)])]], 'a null read, or one without jobs, leaves the run out');
  const thrown = latestAttempts([at(902, PLACEHOLDER, 'failure', 2)], attemptOf);
  assert.equal(thrown.size, 0, 'a thrown read leaves the run out');
});

test('S5 readAttempt: the attempt\'s status, then its jobs on one page, all of that attempt, or nothing', async t => {
  const {readAttempt} = await import('../smoke/checks/s5-candidate-ci.mjs');
  const jobs = (total, ...list) => JSON.stringify({total, jobs: list.map(([id, name, run_attempt]) => ({id, name, run_attempt}))});
  const calls = fakeGh(t, {
    'actions/runs/71/attempts/2/jobs': jobs(2, [1, 'a', 2], [2, 'b', 2]),
    'actions/runs/71/attempts/2': JSON.stringify({run_attempt: 2, status: 'completed'}),
    'actions/runs/72/attempts/2/jobs': jobs(101, [1, 'a', 2]),
    'actions/runs/72/attempts/2': JSON.stringify({run_attempt: 2, status: 'completed'}),
    'actions/runs/73/attempts/2/jobs': jobs(1, [1, 'a', 1]),
    'actions/runs/73/attempts/2': JSON.stringify({run_attempt: 2, status: 'completed'}),
    'actions/runs/74/attempts/2': JSON.stringify({run_attempt: 3, status: 'completed'}),
    'actions/runs/75/attempts/2': JSON.stringify({run_attempt: 2}),
  });
  assert.deepEqual(readAttempt('r/r', '71', 2), {status: 'completed', jobs: [{id: 1, name: 'a', run_attempt: 2}, {id: 2, name: 'b', run_attempt: 2}]});
  assert.equal(readAttempt('r/r', '72', 2), null, 'more than one page');
  assert.equal(readAttempt('r/r', '73', 2), null, 'a job of another attempt');
  assert.equal(readAttempt('r/r', '74', 2), null, 'GitHub answered for another attempt');
  assert.equal(readAttempt('r/r', '75', 2), null, 'no status');
  assert.equal(readAttempt('r/r', 'x', 2), null);
  assert.equal(readAttempt('r/r', '71', 0), null);
  assert.deepEqual(calls().map(args => args[1].replace(/^repos\/r\/r\/actions\/runs\//, '')), ['71/attempts/2', '71/attempts/2/jobs?per_page=100',
    '72/attempts/2', '72/attempts/2/jobs?per_page=100', '73/attempts/2', '73/attempts/2/jobs?per_page=100', '74/attempts/2', '75/attempts/2']);
});

test('S5 leaves out earlier runs of the release-cut workflow itself (#1845)', () => {
  const run = (workflowId, runNumber, name, conclusion, status = 'completed') => ({id: runNumber, workflowId, runNumber,
    runAttempt: 1, name, status, conclusion, url: `https://github.com/o/r/actions/runs/${runNumber}/job/1`});
  const build = run(5, 3, 'build', 'success');
  const failedCut = run(7, 6, 'create', 'failure');
  const self = run(7, 7, 'create', '', 'in_progress');
  // the bug: run 6 of the same release-cut workflow stayed the latest 'create' after run 7 was left out
  assert.equal(judge([build, failedCut, self], '7').result, 'FAIL');
  assert.equal(judge([build, failedCut, self], '7', 7).result, 'PASS');
  // negative controls: other workflows still block, failed or pending
  assert.equal(judge([build, failedCut, self, run(5, 2, 'test', 'failure')], '7', 7).result, 'FAIL');
  assert.equal(judge([build, failedCut, self, run(9, 1, 'macos', '', 'in_progress')], '7', 7).result, 'NOT_RUN');
  // a check-run without a workflow id is never matched by the workflow filter
  assert.equal(judge([build, {...failedCut, workflowId: undefined}], '7', 7).result, 'FAIL');
});

test('S3 binds a fresh synthetic token and requires successful cleanup, without admin or force', async () => {
  const {checkCohort} = await import('../smoke/checks/s3-cohort-token.mjs');
  async function probe({wrongProfile = false, closeFailure = false, busy = false, delayed = false} = {}) {
    const calls = []; let polls = 0;
    const result = await checkCohort({env: {HPS_ACCEPTANCE_ISSUER: 'scoped-secret', HPS_ADMIN_PASSWORD: 'admin-secret'},
      serviceUrl: 'https://example.invalid', sleep: async () => {}, fetchImpl: async (url, init) => {
        const body = init.body ? JSON.parse(init.body) : null;
        calls.push({url, body, auth: init.headers.authorization});
        if (url.endsWith('/session/open')) {
          assert.equal(body.force, false);
          assert.equal(body.profile_id, 'synthetic-release-acceptance');
          assert.match(body.user, /^synthetic-smoke-/);
          return Response.json(busy ? {} : {token: 'student-secret', jti: 'test-jti', exp: 2000000000,
            cohort: body.profile_id, profile: body.profile_id, user: body.user}, {status: busy ? 409 : 200});
        }
        if (url.endsWith('/v1/profile')) {
          assert.equal(init.headers.authorization, 'Bearer student-secret');
          if (delayed && ++polls === 1) return Response.json({}, {status: 403});
          return Response.json({profile_id: wrongProfile ? 'wrong' : 'synthetic-release-acceptance', activity_kind: 'classroom', activity_id: 'activity'});
        }
        assert.ok(url.endsWith('/session/close'));
        assert.equal(body.jti, 'test-jti');
        return Response.json({ok: true, revoked: closeFailure ? null : body.jti});
      }});
    assert.doesNotMatch(JSON.stringify(result), /scoped-secret|student-secret|admin-secret/);
    assert.ok(calls.every(c => c.auth !== 'Basic admin-secret'));
    return {result, calls};
  }
  assert.equal((await probe({delayed: true})).result.result, 'PASS');
  const wrong = await probe({wrongProfile: true});
  assert.equal(wrong.result.result, 'FAIL');
  assert.ok(wrong.calls.at(-1).url.endsWith('/session/close'));
  assert.equal((await probe({closeFailure: true})).result.result, 'FAIL');
  const busy = await probe({busy: true});
  assert.equal(busy.result.result, 'FAIL');
  assert.equal(busy.calls.length, 1); // An existing session is neither replaced nor closed.
  const transport = await checkCohort({env: {HPS_ACCEPTANCE_ISSUER: 'secret'}, serviceUrl: 'https://example.invalid',
    fetchImpl: async () => { throw Error('secret'); }});
  assert.equal(transport.result, 'FAIL');
  assert.doesNotMatch(transport.detail, /secret/);
});

// Stub check factory for smoke order tests.
const stub = (id, result, detail = '') => ({id, name: id, run: async () => ({result, detail})});
const ctx = {};

test('smoke runs read-only checks (S1, S5) before session-opening checks (S3, S4)', async () => {
  const order = [];
  const tracked = id => ({id, name: id, run: async () => { order.push(id); return {result: 'PASS', detail: ''}; }});
  await runSmokeChecks([tracked('S4'), tracked('S3'), tracked('S5'), tracked('S1')], ctx);
  assert.deepEqual(order.slice(0, 2).sort(), ['S1', 'S5']);
  assert.deepEqual(order.slice(2).sort(), ['S3', 'S4']);
});

test('smoke skips S3 and S4 with NOT_RUN when S1 fails', async () => {
  const checks = await runSmokeChecks([stub('S1', 'FAIL'), stub('S3', 'PASS'), stub('S4', 'PASS'), stub('S5', 'PASS')], ctx);
  const byId = Object.fromEntries(checks.map(c => [c.id, c]));
  assert.equal(byId.S3.result, 'NOT_RUN');
  assert.equal(byId.S4.result, 'NOT_RUN');
  assert.match(byId.S3.detail, /skipped: S1 failed/);
  assert.match(byId.S4.detail, /skipped: S1 failed/);
});

test('smoke skips S3 and S4 with NOT_RUN when S5 fails', async () => {
  const checks = await runSmokeChecks([stub('S1', 'PASS'), stub('S3', 'PASS'), stub('S4', 'PASS'), stub('S5', 'FAIL')], ctx);
  const byId = Object.fromEntries(checks.map(c => [c.id, c]));
  assert.equal(byId.S3.result, 'NOT_RUN');
  assert.equal(byId.S4.result, 'NOT_RUN');
  assert.match(byId.S3.detail, /skipped: S5 failed/);
  assert.match(byId.S4.detail, /skipped: S5 failed/);
});

const MANAGER_NO = `## Release check

Release manager check: no — release tooling only
Smoke: no — internal change
`;

const MANAGER_YES = `## Release check

Release manager check: yes — user sees the change in the App
How to verify: App → start screen → the new onboarding flow appears
Smoke: no — no server dependency
`;

const MANAGER_MISSING = `## Release check

How to verify: App → start screen → something
Smoke: no — no server dependency
`;

test('managerCheckOf: parses yes, no and absent', () => {
  assert.deepEqual(managerCheckOf(MANAGER_NO), {answer: 'no', reason: 'release tooling only'});
  assert.deepEqual(managerCheckOf(MANAGER_YES), {answer: 'yes', reason: 'user sees the change in the App'});
  assert.equal(managerCheckOf(MANAGER_MISSING), null);
  assert.equal(managerCheckOf(''), null);
});

test('classify: Release manager check no makes a feature automatic but never hides a deploy change', () => {
  // fix(release) would normally be a feature; no overrides it
  const fixRelease = {number: 1, title: 'fix(release): adjust smoke order', body: MANAGER_NO,
    author: {login: 'dev'}, files: {nodes: []}, closingIssuesReferences: {nodes: []}};
  // a workflow path stays a dependency: no removes the check, not the fact
  const workflowPath = {number: 2, title: 'ci(release): update yml', body: MANAGER_NO,
    author: {login: 'dev'}, files: {nodes: [{path: '.github/workflows/release-cut.yml'}]}, closingIssuesReferences: {nodes: []}};
  // yes keeps today's grouping for a feature PR
  const featureYes = {number: 3, title: 'feat(start): new onboarding', body: MANAGER_YES,
    author: {login: 'dev'}, files: {nodes: []}, closingIssuesReferences: {nodes: []}};
  // missing uses today's heuristics (fix = feature)
  const missingFix = {number: 4, title: 'fix(chat): button color', body: MANAGER_MISSING,
    author: {login: 'dev'}, files: {nodes: []}, closingIssuesReferences: {nodes: []}};

  const {groups} = classify([fixRelease, workflowPath, featureYes, missingFix]);
  assert.deepEqual(groups.automatic.map(p => p.number).sort(), [1]);
  assert.deepEqual(groups.features.map(p => p.number).sort(), [3, 4]);
  assert.deepEqual(groups.dependency.map(p => p.number), [2]);
  const {dependency, automatic} = render({groups});
  // listed with the author's reason, without a box the release manager would have to tick
  assert.match(dependency, /^- #2 ci\(release\): update yml/m);
  assert.match(dependency, /files: `\.github\/workflows\/release-cut\.yml`/);
  assert.match(dependency, /no release manager check needed — release tooling only/);
  assert.doesNotMatch(dependency, /\[ \]/);
  assert.doesNotMatch(automatic, /#2 /);
});

// v2026.1213.0 said "None" although #4711 had turned on the automatic Play upload (2026-12-13).
test('classify: native and store workflows are deploy changes; a PR check workflow is not', () => {
  const store = ['studio-android-play', 'studio-apple-testflight', 'studio-mas-inputs', 'studio-native-mobile'];
  const {groups} = classify([
    ...store.map((name, i) => pr(i + 1, 'feat(android): publish', [`.github/workflows/${name}.yml`], {body: MANAGER_NO})),
    pr(9, 'feat(android): new icon', ['apps/studio-native/android/app/build.gradle']),
    pr(10, 'ci: split a job', ['.github/workflows/pr-ci.yml']),
  ]);
  assert.deepEqual(groups.dependency.map(p => p.number), [1, 2, 3, 4]);
  assert.deepEqual(groups.features.map(p => p.number), [9]);
  assert.deepEqual(groups.automatic.map(p => p.number), [10]);
});

test('render: no-check PRs appear in automatic with reason; rest stay in summary', () => {
  const noCheck1 = {number: 10, title: 'fix(release): smoke order', body: MANAGER_NO,
    author: {login: 'dev'}, files: {nodes: []}, closingIssuesReferences: {nodes: []}};
  const noCheck2 = {number: 11, title: 'ci: update actions', body: MANAGER_NO,
    author: {login: 'dev'}, files: {nodes: []}, closingIssuesReferences: {nodes: []}};
  const regular = {number: 12, title: 'chore: bump dep', body: '',
    author: {login: 'dev'}, files: {nodes: []}, closingIssuesReferences: {nodes: []}};
  const {groups} = classify([noCheck1, noCheck2, regular]);
  const {automatic} = render({groups});
  assert.match(automatic, /No release manager check needed/);
  assert.match(automatic, /#10 fix\(release\): smoke order — @dev \(release tooling only\)/);
  assert.match(automatic, /#11 ci: update actions — @dev \(release tooling only\)/);
  // regular chore stays in the collapsible summary
  assert.match(automatic, /#12/);
  assert.match(automatic, /details/);
});

// Main's head in its post-merge CI made smoke NOT_RUN and stopped the cut on 2026-11-22, 23, 24 and 26.
test('settleCandidate: takes the newest commit whose CI finished, skipping only commits still running', async () => {
  const ci = {h3: 'NOT_RUN', h2: 'NOT_RUN', h1: 'PASS', h0: 'PASS'};
  const judged = [];
  const judge = async sha => { judged.push(sha); return {result: ci[sha], detail: `${sha} ci`}; };
  const r = await settleCandidate({commits: ['h3', 'h2', 'h1', 'h0'], judge});
  assert.equal(r.sha, 'h1');
  assert.equal(r.verdict.result, 'PASS');
  assert.deepEqual(r.skipped.map(s => s.sha), ['h3', 'h2']);
  assert.deepEqual(judged, ['h3', 'h2', 'h1']);  // stops at the first settled commit
});

test('settleCandidate: a FAIL is that commit\'s verdict and is never skipped for an older PASS', async () => {
  const ci = {h2: 'NOT_RUN', h1: 'FAIL', h0: 'PASS'};
  const r = await settleCandidate({commits: ['h2', 'h1', 'h0'], judge: async sha => ({result: ci[sha], detail: ''})});
  assert.equal(r.sha, 'h1');
  assert.equal(r.verdict.result, 'FAIL');
});

test('settleCandidate: nothing finished within the window keeps the head (smoke then says NOT_RUN)', async () => {
  const r = await settleCandidate({commits: ['h2', 'h1', 'h0'], judge: async () => ({result: 'NOT_RUN', detail: 'running'}), max: 2});
  assert.equal(r.sha, 'h2');
  assert.equal(r.verdict, null);
  assert.equal(r.skipped.length, 2);
});

test('settledCandidate: never walks past the last rc commit, and keeps the head when CI cannot be read', async () => {
  // history (first parent): base <- rc <- a <- b(head)
  const refs = {'v1-rc': 'rc'};
  const ancestors = {base: ['base'], rc: ['base', 'rc'], a: ['base', 'rc', 'a'], b: ['base', 'rc', 'a', 'b']};
  const git = (...a) => {
    if (a[0] === 'for-each-ref') return 'v1-rc';
    if (a[0] === 'rev-parse') return refs[a[1].replace('^{commit}', '')];
    if (a[0] === 'merge-base') { if (!ancestors[a[3]].includes(a[2])) throw new Error('no'); return ''; }
    if (a[0] === 'rev-list') { const [floor, head] = a[3].split('..'); return ancestors[head].slice(ancestors[head].indexOf(floor) + 1).reverse().join('\n'); }
    if (a[0] === 'diff') return '';  // no commit in this history changes .github/workflows
    throw new Error(`unexpected git ${a.join(' ')}`);
  };
  assert.equal(settleFloor(git, {baseline: 'base', head: 'b'}), 'rc');
  assert.deepEqual(commitsAfter(git, {floor: 'rc', head: 'b'}), ['b', 'a']);
  const quiet = () => {};
  // a and b still running: the head stays (the rc commit itself is never cut again)
  assert.equal(await settledCandidate({git, baseline: 'base', head: 'b', log: quiet, judge: async () => ({result: 'NOT_RUN', detail: ''})}), 'b');
  assert.equal(await settledCandidate({git, baseline: 'base', head: 'b', log: quiet, judge: async sha => ({result: sha === 'a' ? 'PASS' : 'NOT_RUN', detail: ''})}), 'a');
  assert.equal(await settledCandidate({git, baseline: 'base', head: 'b', log: quiet, judge: async () => { throw new Error('gh: HTTP 502'); }}), 'b');
  // no commit after the rc: nothing to settle
  assert.equal(await settledCandidate({git, baseline: 'base', head: 'rc', log: quiet, judge: async () => { throw new Error('not called'); }}), 'rc');
});

// release-cut run 49751462249 (2026-12-16): the cut walked back past #4843 (still in CI, changed a workflow) to 93e63dda,
// whose workflows differed from main's, and GitHub refused the rc tag.
test('settleCandidate: never walks back past a running commit that changes .github/workflows', async () => {
  const ci = {h3: 'NOT_RUN', h2: 'NOT_RUN', h1: 'PASS'};
  const judge = async sha => ({result: ci[sha], detail: `${sha} running`});
  // h3 changes only app code, h2 changes a workflow: the walk stops at h2 and keeps the head
  const r = await settleCandidate({commits: ['h3', 'h2', 'h1'], judge, changesWorkflows: sha => sha === 'h2'});
  assert.equal(r.sha, 'h3');
  assert.equal(r.verdict, null);
  assert.equal(r.blocked.sha, 'h2');
  assert.deepEqual(r.skipped.map(s => s.sha), ['h3', 'h2']);
  // the head itself changing workflows also keeps the head
  const head = await settleCandidate({commits: ['h3', 'h2', 'h1'], judge, changesWorkflows: sha => sha === 'h3'});
  assert.equal(head.sha, 'h3');
  assert.equal(head.blocked.sha, 'h3');
  // a settled commit is taken before its workflow change is asked about: no workflow lag behind it
  const settled = await settleCandidate({commits: ['h1'], judge, changesWorkflows: () => { throw new Error('not asked'); }});
  assert.equal(settled.sha, 'h1');
  // negative control: without workflow changes the old walk is unchanged
  const plain = await settleCandidate({commits: ['h3', 'h2', 'h1'], judge, changesWorkflows: () => false});
  assert.equal(plain.sha, 'h1');
  assert.equal(plain.blocked, undefined);
});

test('settledCandidate: keeps the head and says why when the walk meets a workflow change', async () => {
  const ancestors = {rc: ['rc'], a: ['rc', 'a'], b: ['rc', 'a', 'b']};
  const git = (...a) => {
    if (a[0] === 'for-each-ref') return 'v1-rc';
    if (a[0] === 'rev-parse') return 'rc';
    if (a[0] === 'merge-base') { if (!ancestors[a[3]].includes(a[2])) throw new Error('no'); return ''; }
    if (a[0] === 'rev-list') { const [floor, head] = a[3].split('..'); return ancestors[head].slice(ancestors[head].indexOf(floor) + 1).reverse().join('\n'); }
    if (a[0] === 'diff') return a[3] === 'b' ? '.github/workflows/nightly.yml' : '';  // diff --name-only <sha>^1 <sha>
    throw new Error(`unexpected git ${a.join(' ')}`);
  };
  const lines = [];
  const judge = async sha => ({result: sha === 'a' ? 'PASS' : 'NOT_RUN', detail: 'running'});
  assert.equal(await settledCandidate({git, baseline: 'rc', head: 'b', judge, log: l => lines.push(l)}), 'b');
  assert.match(lines.join('\n'), /b \(running\), which changes \.github\/workflows/);
  assert.match(lines.join('\n'), /GitHub refuses that rc tag; keeping the head b/);
});

test('commitChangesWorkflows: compares a commit with its first parent; an unreadable diff counts as a change', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hps-wf-settle-'));
  const git = (...a) => execFileSync('git', ['-C', dir, ...a], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: {...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t'}}).trim();
  const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(dir, file)), {recursive: true}); fs.writeFileSync(path.join(dir, file), text); };
  const commit = message => { git('add', '-A'); git('commit', '-q', '-m', message); return git('rev-parse', 'HEAD'); };
  try {
    git('init', '-q');
    write('.github/workflows/nightly.yml', 'a\n'); write('src/app.ts', '1\n');
    const root = commit('root');
    write('src/app.ts', '2\n');
    const app = commit('app');
    write('.github/workflows/nightly.yml', 'b\n');
    const wf = commit('workflow');
    const changes = commitChangesWorkflows(git);
    assert.equal(changes(app), false);
    assert.equal(changes(wf), true);
    assert.equal(changes(root), true);           // no parent: fail closed
    assert.equal(changes('0'.repeat(40)), true); // unknown commit: fail closed
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

// #4868: once a day, S5's own question: did a nightly on main run tests within 36 h?
test('nightly staleness: S5 reads it and says stale only when no run S5 judges ended within 36 h (#4868)', () => {
  const w = 'studio-native-mobile-nightly.yml';
  const cases = [
    [nightlyRun('success', 5), 'fresh'],
    [nightlyRun('failure', 5), 'fresh'], // red within 36 h: the nightly's own failure report tells #alerts
    [nightlyRun('success', NIGHTLY_MAX_AGE_H), 'fresh'],
    [{...nightlyRun('success', 0), updatedAt: new Date(NOW - NIGHTLY_MAX_AGE_H * 3600 * 1000 - 1).toISOString()}, 'stale'],
    [nightlyRun('failure', 50), 'stale'],
    [null, 'stale'],
    [{noRunnerOnly: ['https://x/runs/1']}, 'stale'],
    [{tooMany: ['https://x/runs/1', 'https://x/runs/2', 'https://x/runs/3']}, 'stale'],
    [{unreadable: ['https://x/runs/1']}, 'unreadable'],
  ];
  for (const [latest, state] of cases) {
    const v = nightlyStale(w, latest, NOW);
    assert.equal(v.state, state, JSON.stringify(latest));
    assert.equal(v.detail, judgeNightly(w, latest, NOW).detail, 'the detail is S5\'s own');
    if (judgeNightly(w, latest, NOW).result === 'PASS') assert.equal(v.state, 'fresh', 'S5 green is never stale');
  }
  assert.deepEqual(nightlyStale(w, nightlyRun('failure', 50), NOW).lastTested,
    {url: 'https://github.com/hypeproof/hypeproof-studio/actions/runs/77', endedAt: nightlyRun('failure', 50).updatedAt, conclusion: 'failure'});
  assert.equal(nightlyStale(w, null, NOW).lastTested, null);
  assert.equal(nightlyStale(w, {...nightlyRun('success', 1), updatedAt: 'soon'}, NOW).state, 'unreadable');
});

const STALE_ROWS = [
  {id: 3, url: 'https://x/runs/3', conclusion: 'failure', updatedAt: new Date(NOW - 2 * 3600e3).toISOString(), headSha: 'c'},
  {id: 2, url: 'https://x/runs/2', conclusion: 'failure', updatedAt: new Date(NOW - 26 * 3600e3).toISOString(), headSha: 'b'},
  {id: 1, url: 'https://x/runs/1', conclusion: 'success', updatedAt: new Date(NOW - 50 * 3600e3).toISOString(), headSha: 'a'},
];

test('nightly staleness: the verdict reads the runs and jobs as S5 does, and a read it cannot make fails (#4868)', () => {
  const reads = [];
  const jobsOf = (repo, run) => { reads.push(run.id); return NO_RUNNER_JOBS; };
  const env = {GITHUB_REPOSITORY: 'hypeproof/hypeproof-studio'};
  const stale = staleRun({env, now: NOW, nightly: () => STALE_ROWS, nightlyJobs: jobsOf});
  assert.equal(stale.code, 0);
  assert.deepEqual(JSON.parse(stale.out), [{workflow: 'studio-native-mobile-nightly.yml', maxAgeH: 36, state: 'stale',
    detail: judgeNightly('studio-native-mobile-nightly.yml', latestNightlyWithRunner(STALE_ROWS, () => NO_RUNNER_JOBS), NOW).detail,
    lastTested: {url: 'https://x/runs/1', endedAt: STALE_ROWS[2].updatedAt, conclusion: 'success'}}]);
  assert.deepEqual(reads, [3, 2], 'jobs are read only for runs that are not green, newest first');
  // one of the two runs got a runner and failed: it ended 2 h ago, so the nightly ran tests
  const fresh = staleRun({env, now: NOW, nightly: () => STALE_ROWS, nightlyJobs: (repo, run) => run.id === 3 ? NO_RUNNER_JOBS : G170_JOBS});
  assert.equal(JSON.parse(fresh.out)[0].state, 'fresh');
  // the cap is S5's: after three runs in a row with no runner, S5 reads no further
  const four = [...[7, 6, 5, 4].map(id => ({...STALE_ROWS[0], id, url: `https://x/runs/${id}`})), STALE_ROWS[2]];
  const capped = staleRun({env, now: NOW, nightly: () => four, nightlyJobs: () => NO_RUNNER_JOBS});
  assert.equal(JSON.parse(capped.out)[0].state, 'stale');
  assert.equal(JSON.parse(capped.out)[0].lastTested, null);
  assert.deepEqual(staleVerdicts({repo: 'r/r', now: NOW, nightly: () => [], nightlyJobs: () => null}).map(v => v.state), ['stale']);
  // failures never become a verdict
  const unreadable = staleRun({env, now: NOW, nightly: () => [{...STALE_ROWS[0], updatedAt: undefined}], nightlyJobs: jobsOf});
  assert.deepEqual([unreadable.code, unreadable.out], [1, '']);
  assert.match(unreadable.err, /^::error::.*cannot tell which run on main finished last.*Nothing is posted to #alerts\.$/);
  const thrown = staleRun({env, now: NOW, nightly: () => { throw new Error('HTTP 502'); }, nightlyJobs: jobsOf});
  assert.deepEqual([thrown.code, thrown.out, thrown.err], [1, '', '::error::The nightly runs on main could not be read (Error); nothing is posted to #alerts.']);
  for (const repo of [undefined, '', 'hypeproof', 'a/b/c', 'a b/c']) {
    assert.equal(staleRun({env: {GITHUB_REPOSITORY: repo}, now: NOW, nightly: () => STALE_ROWS, nightlyJobs: jobsOf}).code, 1);
  }
});

test('nightly staleness: the script reads the nightly through gh and prints one JSON line (#4868)', t => {
  const calls = fakeGh(t, {
    'actions/workflows/studio-native-mobile-nightly.yml/runs': JSON.stringify(STALE_ROWS.map(r => ({...r, updatedAt: new Date(Date.now() - (NOW - Date.parse(r.updatedAt))).toISOString()}))),
    'actions/runs/3/jobs': JSON.stringify({total: 4, jobs: NO_RUNNER_RAW}),
    'actions/runs/2/jobs': JSON.stringify({total: 4, jobs: NO_RUNNER_RAW}),
  });
  const script = new URL('../nightly-stale.mjs', import.meta.url).pathname;
  const out = execFileSync(process.execPath, [script], {encoding: 'utf8', env: {...process.env, GITHUB_REPOSITORY: 'hypeproof/hypeproof-studio'}});
  const [verdict] = JSON.parse(out);
  assert.deepEqual([verdict.state, verdict.lastTested.url, out.trim().split('\n').length], ['stale', 'https://x/runs/1', 1]);
  assert.ok(calls().some(args => args.some(a => a.includes(`actions/workflows/studio-native-mobile-nightly.yml/runs?branch=main&status=completed&per_page=${NIGHTLY_LIST}`))));
  assert.deepEqual(calls().filter(args => args.some(a => /actions\/runs\/[0-9]+\/jobs/.test(a))).length, 2);
});

test('nightly staleness: the workflow runs once a day, reads only, and gives the webhook only to the scheduled run on main (#4868)', () => {
  const read = name => fs.readFileSync(new URL(`../../../.github/workflows/${name}`, import.meta.url), 'utf8');
  const text = read('studio-native-nightly-stale.yml');
  assert.deepEqual(text.match(/- cron: '([^']+)'/g), ["- cron: '47 0 * * *'"], 'one schedule, once a day');
  assert.match(text, /\n  workflow_dispatch:\n/);
  assert.match(text, /\npermissions:\n  contents: read\n/);
  assert.match(text, /\n    permissions:\n      # [^\n]+\n      actions: read\n      contents: read\n    steps:/);
  assert.doesNotMatch(text, /issues: write|write-all|pull-requests:/);
  assert.match(text, /timeout-minutes: 5\n/);
  assert.match(text, /run: node scripts\/release\/nightly-stale\.mjs > "\$RUNNER_TEMP\/nightly-stale\.json"\n/);
  assert.match(text, /run: python3 apps\/studio-native\/scripts\/nightly-stale-alert\.py --verdict "\$RUNNER_TEMP\/nightly-stale\.json"\n/);
  const hook = "ALERTS_WEBHOOK: ${{ github.event_name == 'schedule' && github.ref == 'refs/heads/main' && secrets.DISCORD_WEBHOOK_ALERTS || '' }}";
  assert.equal(text.split(hook).length, 2, 'the webhook only for the scheduled run on main');
  assert.equal(text.match(/secrets\./g).length, 1);
  assert.ok(read('studio-native-mobile-nightly.yml').includes(hook), 'the same secret as the nightly\'s failure post');
});

test('nightly staleness: a job list that cannot be read is unreadable, never fresh (review g172)', t => {
  const w = 'studio-native-mobile-nightly.yml';
  const env = {GITHUB_REPOSITORY: 'hypeproof/hypeproof-studio'};
  // the g172 case: the latest run failed 2 h ago and its jobs cannot be read; the last tested run ended 50 h ago
  for (const [why, jobsOf] of [
    ['an API error', () => { throw new Error('HTTP 502'); }],
    ['an incomplete page (readNightlyJobs gives null)', () => null],
    ['no job', () => []],
    ['a job without an attempt', () => NO_RUNNER_JOBS.map(({run_attempt, ...j}) => j)],
    ['a job without labels', () => NO_RUNNER_JOBS.map(({labels, ...j}) => j)],
    ['not a list', () => ({jobs: NO_RUNNER_JOBS})],
  ]) {
    const r = staleRun({env, now: NOW, nightly: () => STALE_ROWS, nightlyJobs: jobsOf});
    assert.deepEqual([r.code, r.out], [1, ''], why);
    assert.equal(r.err, `::error::${w}: the jobs of https://x/runs/3 could not be read, so whether the nightly ran tests is unknown. ` +
      'Nothing is posted to #alerts.', why);
  }
  // one read further back: run 3 got no runner, run 2's jobs cannot be read
  const later = staleRun({env, now: NOW, nightly: () => STALE_ROWS, nightlyJobs: (repo, run) => (run.id === 3 ? NO_RUNNER_JOBS : null)});
  assert.equal(later.code, 1);
  assert.match(later.err, /the jobs of https:\/\/x\/runs\/2 could not be read/);
  // S5 itself stays fail-closed on the same reads: it counts the run as concluded, and that run is red
  assert.equal(judgeNightly(w, latestNightlyWithRunner(STALE_ROWS, () => null), NOW).result, 'FAIL');
  assert.equal(judgeNightly(w, latestNightlyWithRunner(STALE_ROWS, () => { throw new Error('HTTP 502'); }), NOW).result, 'FAIL');
  // positive controls: readable lists still decide either way
  assert.equal(JSON.parse(staleRun({env, now: NOW, nightly: () => STALE_ROWS, nightlyJobs: () => NO_RUNNER_JOBS}).out)[0].state, 'stale');
  assert.equal(JSON.parse(staleRun({env, now: NOW, nightly: () => STALE_ROWS, nightlyJobs: () => G170_JOBS}).out)[0].state, 'fresh');
  assert.equal(jobsReadable(NO_RUNNER_JOBS), true);
  assert.equal(jobsReadable([null]), false);
  // end to end: the fake gh gives an incomplete page for run 3
  fakeGh(t, {
    'actions/workflows/studio-native-mobile-nightly.yml/runs': JSON.stringify(STALE_ROWS.map(r => ({...r, updatedAt: new Date(Date.now() - (NOW - Date.parse(r.updatedAt))).toISOString()}))),
    'actions/runs/3/jobs': JSON.stringify({total: 101, jobs: NO_RUNNER_RAW}),
  });
  const script = new URL('../nightly-stale.mjs', import.meta.url).pathname;
  assert.throws(() => execFileSync(process.execPath, [script], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: {...process.env, GITHUB_REPOSITORY: 'hypeproof/hypeproof-studio'}}),
  e => e.status === 1 && e.stdout === '' && /^::error::.*the jobs of https:\/\/x\/runs\/3 could not be read/.test(e.stderr));
});

// The real runs and jobs of December 2026, as GitHub listed them: a night with a failed test, the last green one, and
// the four runs that lacked Macs (three got none, 51682819257 got two of six shards).
const NIGHTS = JSON.parse(fs.readFileSync(new URL('./fixtures/nightly-runs-2026-12.json', import.meta.url), 'utf8'));
const night = id => structuredClone(NIGHTS.find(r => r.id === id));
const upTo = id => NIGHTS.slice(0, NIGHTS.findIndex(r => r.id === id) + 1).map(r => structuredClone(r));
const nightJobs = run => run.jobs;
const after = (run, hours) => Date.parse(run.endedAt) + hours * 3600 * 1000;
const s5Says = (runs, now) => judgeNightly('nightly', latestNightlyWithRunner(runs.map(r => ({...r, updatedAt: r.endedAt})), nightJobs), now);
const NO_MAC_NIGHTS = [51195185719, 51460349086, 51682819257, 51729331422];

test('nightly rerun: each of the four real runs without Macs starts again after 3 h, and only then', () => {
  for (const id of NO_MAC_NIGHTS) {
    const runs = upTo(id);
    const run = runs.at(-1);
    assert.match(planNightly(runs, nightJobs, after(run, 2.9)).why, id === 51195185719 ? /green within 24 h|waits 3 h/ : /waits 3 h/);
    assert.equal(planNightly(runs, nightJobs, after(run, 3.1)).run?.id, id);
  }
});

test('nightly rerun: S5 stops the cut on every one of the four, and passes once the missing jobs are green', () => {
  // the cut GitHub starts at about 14:00 UTC after each night (the fourth run was started by hand on 25 December)
  for (const [id, cut, said] of [
    [51195185719, '2026-12-23T14:00:00Z', /no run on main completed within 36 h.*1 later run got no runner/],
    [51460349086, '2026-12-24T14:00:00Z', /no run on main completed within 36 h.*2 later runs got no runner/],
    [51682819257, '2026-12-25T04:00:00Z', /is red on main \(failure\).*51682819257/],
    [51729331422, '2026-12-25T14:00:00Z', /is red on main \(failure\).*51682819257.*1 later run got no runner/],
  ]) {
    const runs = upTo(id);
    const now = Date.parse(cut);
    const verdict = s5Says(runs, now);
    assert.equal(verdict.result, 'FAIL', String(id));
    assert.match(verdict.detail, said);
    // what a second attempt that got its Macs makes of the same run
    Object.assign(runs.at(-1), {attempt: 2, conclusion: 'success', endedAt: new Date(now - 3600 * 1000).toISOString()});
    assert.equal(s5Says(runs, now).result, 'PASS');
    assert.match(planNightly(runs, nightJobs, now).why, /^green within 24 h/);
  }
});

test('nightly rerun: a test that ran and failed is never repeated, whatever else was missing', () => {
  const red = night(50683886598);
  assert.match(planNightly([red], nightJobs, after(red, 5)).why, /got every Mac it asked for/);
  // the partial night, with one of the shards that ran now red
  const mixed = night(51682819257);
  mixed.jobs.find(j => j.name === 'iOS UI nightly shard 5').conclusion = 'failure';
  assert.match(planNightly([mixed], nightJobs, after(mixed, 5)).why, /a job that ran is not green: iOS UI nightly shard 5/);
  // the same red in an earlier attempt still counts when the latest one only lacked Macs
  const later = night(51195185719).jobs.map(j => ({...j, run_attempt: 2}));
  assert.match(otherFault([...red.jobs, ...later], 2), /attempt 1/);
  // a merge that fails although every shard ran is a finding of its own
  const merge = night(50937980175).jobs.map(j => (j.name === NIGHTLY_MERGE_JOB ? {...j, conclusion: 'failure'} : j));
  assert.match(otherFault([...merge, ...later], 2), /iOS nightly set \(attempt 1/);
  // a shard cancelled while it ran had a runner, so it is no missing Mac
  const stopped = night(51682819257);
  Object.assign(stopped.jobs.find(j => j.name === 'iOS UI nightly shard 6'), {conclusion: 'cancelled'});
  assert.match(planNightly([stopped], nightJobs, after(stopped, 5)).why, /iOS UI nightly shard 6/);
});

test('nightly rerun: nothing starts while one runs, near a green one, past the caps, or on data it cannot read', () => {
  const run = night(51460349086);
  const now = after(run, 5);
  const why = (runs, jobsOf = nightJobs, at = now) => { const r = planNightly(runs, jobsOf, at); assert.equal(r.run, null); return r.why; };
  assert.equal(planNightly([run], nightJobs, now).run.id, run.id);
  assert.match(why([run, {...run, id: 1, status: 'queued', conclusion: null}]), /is queued/);
  assert.match(why([run, {...run, id: 1, status: 'in_progress', conclusion: null}]), /is in_progress/);
  assert.match(why([run, {...run, id: 1, conclusion: 'success', createdAt: '2026-12-20T00:00:00Z'}]), /green within 24 h/);
  assert.match(why([{...run, attempt: 4}]), /at most 4/);
  assert.equal(planNightly([{...run, attempt: 3, }], r => r.jobs.map(j => ({...j, run_attempt: 3})), now).run.attempt, 3);
  assert.match(why([run], nightJobs, after(run, 41)), /older than 40 h/);
  assert.match(why([]), /no nightly run/);
  assert.match(why([{...run, endedAt: null}]), /no readable time/);
  for (const jobsOf of [() => null, () => [], () => { throw new Error('HTTP 502'); }, r => r.jobs.map(({labels, ...j}) => j)]) {
    assert.match(why([run], jobsOf), /could not be read/);
  }
  // a missing field is no proof that nothing ran
  assert.notEqual(otherFault(run.jobs.map(j => ({...j, runner_name: j.runner_name === '' ? null : j.runner_name})), 1), null);
  assert.notEqual(otherFault(run.jobs.map(j => ({...j, steps: j.steps === 0 ? null : j.steps})), 1), null);
});

test('nightly rerun: it asks for the failed jobs only, once, and not when the run moved meanwhile', () => {
  const run = night(51682819257);
  const now = after(run, 5);
  const call = (mode, state) => {
    const posts = [];
    const api = (...args) => {
      if (args.includes('POST')) { posts.push(args.at(-1)); return ''; }
      return args[1].includes('/workflows/') ? JSON.stringify([run]) : JSON.stringify(state);
    };
    return {line: nightlyRerun(mode, {repo: 'o/r', now, api, jobsOf: () => run.jobs}), posts};
  };
  assert.deepEqual(call('rerun', {status: 'completed', attempt: 1}).posts, [`repos/o/r/actions/runs/${run.id}/rerun-failed-jobs`]);
  assert.deepEqual(call('plan', {status: 'completed', attempt: 1}).posts, []);
  for (const moved of [{status: 'queued', attempt: 2}, {status: 'completed', attempt: 2}]) {
    const {line, posts} = call('rerun', moved);
    assert.deepEqual(posts, []);
    assert.match(line, /left alone/);
  }
  assert.throws(() => nightlyRerun('rerun', {repo: 'a b/c'}), /owner\/repo/);
  assert.throws(() => nightlyRerun('now', {repo: 'o/r'}), /usage/);
});

test('nightly rerun: the workflows carry the names, rights and times the script relies on', () => {
  const read = name => fs.readFileSync(new URL(`../../../.github/workflows/${name}`, import.meta.url), 'utf8');
  const nightly = read('studio-native-mobile-nightly.yml');
  for (const name of NIGHTLY_SUMMARY_JOBS) assert.ok(nightly.includes(`    name: ${name}\n`), name);
  assert.match(nightly, /name: studio-ios-test-products-[^\n]+\n(?: {10}[^\n]+\n)+? {10}retention-days: 2\n/);
  const job = read('release-mac-rerun.yml').match(/\n  nightly:\n[\s\S]*?(?=\n  plan:\n)/)[0];
  assert.match(job, /if: github\.ref == 'refs\/heads\/main' && vars\.RELEASE_MAC_RERUN != 'off'\n/);
  assert.match(job, /\n    permissions:\n      actions: write\n      contents: read\n    steps:/);
  assert.doesNotMatch(job, /secrets\.|needs:/);
  assert.match(job, /run: node scripts\/release\/nightly-rerun\.mjs rerun\n?/);
  // its own failure on main's head is no fault of a candidate; the nightly's still is
  const check = (file, conclusion) => ({id: 1, workflowId: 1, runNumber: 1, runAttempt: 1, name: 'x', status: 'completed', conclusion,
    event: 'schedule', workflowPath: `.github/workflows/${file}`, url: 'https://github.com/o/r/actions/runs/1/job/1'});
  const ci = {...check('studio-pr-ci.yml', 'success'), id: 2, workflowId: 2, url: 'https://github.com/o/r/actions/runs/2/job/1'};
  assert.equal(judge([ci, check('release-mac-rerun.yml', 'failure')]).result, 'PASS');
  assert.equal(judge([ci, check('studio-native-mobile-nightly.yml', 'failure')]).result, 'FAIL');
});
