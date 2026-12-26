import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {MAX_ATTEMPTS, SUMMARY_JOBS, WAIT_H, WORKFLOWS_WITH_MACS, judgeRun, planReruns, readRuns, rerunOnce, rerunsToday} from '../mac-rerun.mjs';

const NOW = Date.parse('2026-12-25T12:00:00Z');
const ago = h => new Date(NOW - h * 3600e3).toISOString();
const run = (over = {}) => ({id: 1, path: '.github/workflows/platform-fixtures.yml', event: 'push', branch: 'main', status: 'completed',
  conclusion: 'failure', attempt: 1, endedAt: ago(9), url: 'u', ...over});
const job = (name, conclusion, over = {}) => ({name, conclusion, labels: ['ubuntu-24.04'], runner_name: 'GitHub Actions 1', steps: 4, ...over});
const noMac = (name, label = 'macos-latest') => job(name, 'cancelled', {labels: [label], runner_name: '', steps: 0});

test('a run whose only fault is a missing Mac is started again', () => {
  // Run 48122008090 (2026-12-08, issue #4651): the Mac leg never got a runner, the Windows leg passed.
  const jobs = [noMac('platform / macos-latest fixtures'), job('platform / windows-latest fixtures', 'success', {labels: ['windows-latest']}),
    job('platform / winget git user scope', 'skipped', {runner_name: null, steps: 0})];
  assert.deepEqual(judgeRun(run(), jobs, NOW), {rerun: true});
  const native = run({path: '.github/workflows/studio-native-mobile.yml'});
  assert.deepEqual(judgeRun(native, [noMac('iOS UI shard 2', 'xcode-27'), job('ios', 'failure'), job('native / acceptance', 'failure')], NOW), {rerun: true});
});

test('a test that ran and failed is never rerun, on a Mac or elsewhere', () => {
  const mac = noMac('iOS simulator seed', 'xcode-27');
  for (const red of [job('iOS UI shard 1', 'failure', {labels: ['xcode-27']}), job('android', 'failure'), job('contract', 'timed_out')]) {
    assert.match(judgeRun(run(), [mac, red], NOW).why, /a job that ran is red/);
  }
  // cancelled after it had started, or with fields missing, is not proof of a missing Mac
  for (const odd of [{steps: 2}, {runner_name: 'GitHub Actions 7'}, {runner_name: undefined}, {steps: null}]) {
    assert.equal(judgeRun(run(), [{...noMac('m'), ...odd}], NOW).rerun, false);
  }
  assert.equal(judgeRun(run(), [job('linux', 'cancelled', {runner_name: '', steps: 0})], NOW).rerun, false);
});

test('time, attempts, event, branch and workflow each stop a rerun', () => {
  const jobs = [noMac('m')];
  assert.match(judgeRun(run({endedAt: ago(WAIT_H - 0.1)}), jobs, NOW).why, /waits 8 h/);
  assert.equal(judgeRun(run({attempt: MAX_ATTEMPTS - 1}), jobs, NOW).rerun, true);
  for (const over of [{attempt: MAX_ATTEMPTS}, {attempt: undefined}, {endedAt: 'x'}, {event: 'pull_request'}, {event: 'workflow_dispatch'},
    {branch: 'feat/x'}, {status: 'in_progress'}, {path: '.github/workflows/pr-ci.yml'}, {path: undefined}]) {
    assert.equal(judgeRun(run(over), jobs, NOW).rerun, false, JSON.stringify(over));
  }
  assert.equal(judgeRun(run(), null, NOW).rerun, false);
  assert.equal(judgeRun(run(), [], NOW).rerun, false);
});

test('one red run that does not qualify keeps every run of the commit as it is', () => {
  const ok = run({id: 1, jobs: [noMac('m')]});
  const bad = run({id: 2, path: '.github/workflows/pr-ci.yml', jobs: [job('extension / smoke', 'failure')]});
  assert.deepEqual(planReruns([ok], NOW).rerun.map(r => r.id), [1]);
  assert.deepEqual(planReruns([ok, bad], NOW).rerun, []);
  assert.deepEqual(planReruns([run({conclusion: 'success', jobs: []})], NOW).rerun, []);
  // S5 does not count these, so they do not hold a rerun back
  const left = ['release-auto.yml', 'studio-native-mobile-nightly.yml'].map((f, i) => run({id: 5 + i, path: `.github/workflows/${f}`, jobs: [job('x', 'failure')]}));
  assert.deepEqual(planReruns([ok, ...left, run({id: 9, event: 'dynamic', path: 'dynamic/x', jobs: []})], NOW).rerun.map(r => r.id), [1]);
});

test('an incomplete list of runs stops the plan; an incomplete list of jobs keeps the run', () => {
  assert.throws(() => readRuns('o/r', 'sha', () => JSON.stringify({total: 101, runs: []})), /only 0 of 101/);
  const api = (_a, url) => JSON.stringify(url.includes('/jobs') ? {total: 120, jobs: [{name: 'a', steps: []}]} : {total: 1, runs: [run()]});
  assert.equal(readRuns('o/r', 'sha', api)[0].jobs, null);
});

test('the day cap counts every rerun of the last 24 hours, and unreadable runs stop the plan', () => {
  const list = [{attempt: 2, startedAt: ago(1)}, {attempt: 3, startedAt: ago(23)}, {attempt: 2, startedAt: ago(25)}, {attempt: 1, startedAt: ago(1)}];
  assert.equal(rerunsToday('o/r', NOW, () => JSON.stringify(list)), 2 * WORKFLOWS_WITH_MACS.size);
  assert.throws(() => rerunsToday('o/r', NOW, () => JSON.stringify([{attempt: 2}])), /no readable/);
});

test('the attempt is read again before the write', () => {
  const calls = [];
  const api = state => (...a) => { calls.push(a.join(' ')); return JSON.stringify(state); };
  assert.match(rerunOnce('o/r', '5', '1', api({status: 'in_progress', attempt: 2})), /left alone/);
  assert.match(rerunOnce('o/r', '5', '1', api({status: 'completed', attempt: 2})), /left alone/);
  assert.equal(calls.filter(c => c.includes('POST')).length, 0);
  rerunOnce('o/r', '5', '1', api({status: 'completed', attempt: 1}));
  assert.deepEqual(calls.filter(c => c.includes('POST')), ['api --method POST repos/o/r/actions/runs/5/rerun']);
  assert.throws(() => rerunOnce('o/r', '5/../6', '1', api({})), /must be numbers/);
});

test('the names used here are the names in the workflows', () => {
  const text = [...WORKFLOWS_WITH_MACS].map(f => fs.readFileSync(new URL(`../../../.github/workflows/${f}`, import.meta.url), 'utf8')).join('\n');
  for (const name of SUMMARY_JOBS) {
    const at = text.search(new RegExp(`^ {4}name: ${name.replace(/[/]/g, '\\/')}$`, 'm'));
    const block = at >= 0 ? text.slice(at, at + 600) : text.slice(text.search(new RegExp(`^ {2}${name}:$`, 'm'))).slice(0, 600);
    assert.match(block.split(/\n {2}\S/)[0], /runs-on: ubuntu/, name);
  }
  const flow = fs.readFileSync(new URL('../../../.github/workflows/release-mac-rerun.yml', import.meta.url), 'utf8');
  assert.equal(flow.match(/actions: write/g).length, 2, 'only the rerun job and the nightly job may write');
  assert.ok(flow.indexOf('upload-artifact') < flow.indexOf('mac-rerun.mjs rerun'), 'artifacts are saved before the rerun');
});
