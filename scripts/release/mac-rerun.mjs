#!/usr/bin/env node
// Reruns the CI of the commit the next release cut would judge, when its only fault is that GitHub had no Mac for it.
//
// Smoke check S5 stops a cut on any red check-run of the candidate. From 2026-11-25 to 2026-12-25, 13 cuts stopped; in about 12
// a macOS job had been cancelled after 15 minutes without a runner, and in about half of them nothing else was wrong. The
// cut then waited for a person to press "Re-run all jobs". This presses it. S5 is not changed: the rerun has to pass.
//
// It asks S5's own question with S5's own functions (settle-candidate.mjs, s5-candidate-ci.mjs), so it looks only at the
// commit the cut would take. The iOS nightly is not its business: S5 is given a green nightly here, and the nightly's own
// workflow deals with a night without a Mac.
//
// A run is rerun only when all of this holds; otherwise it stays red for the people and agents who read red runs:
//   - it is a push run on main of a workflow in WORKFLOWS_WITH_MACS;
//   - its latest attempt is completed, and at least one macOS job never started (cancelled, no runner name, no steps);
//   - every other job passed or was skipped, or only sums up the others (SUMMARY_JOBS). A test that ran and failed is a
//     test result, and one is enough to leave the run alone;
//   - at least WAIT_H hours passed since that attempt ended. Of reruns within 3 hours 1 of 8 got every Mac, after 8 to 16
//     hours 44 of 53 (measured on this repository, 2026-12-24);
//   - it has had fewer than MAX_ATTEMPTS attempts;
//   - the day cap holds: at most DAY_CAP main runs of those workflows started again in 24 hours, by anybody.
// When the commit has a red run that does not qualify, nothing is rerun: the commit would stay red all the same.
//
//   GH_TOKEN=<actions: write> GITHUB_REPOSITORY=<owner/repo> node scripts/release/mac-rerun.mjs plan    # reads only
//   ... node scripts/release/mac-rerun.mjs rerun --run <id> --attempt <n>   # after the attempt's artifacts were saved
//
// "Re-run all jobs", never "Re-run failed jobs": the native gate binds its receipts to one attempt (Harness
// docs/CI-RERUN.md). A full rerun deletes the attempt's artifacts, so the workflow saves them first.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {publishedBaseline} from './published-baseline.mjs';
import {settledCandidate} from './settle-candidate.mjs';
import s5, {RELEASE_MACHINERY} from './smoke/checks/s5-candidate-ci.mjs';

export const WAIT_H = 8;
export const MAX_ATTEMPTS = 3;
export const DAY_CAP = 4;
export const WORKFLOWS_WITH_MACS = new Set(['platform-fixtures.yml', 'studio-native-mobile.yml']);
// Jobs that only add up the other jobs. mac-rerun.test.mjs checks that they exist in those workflows and run on Linux.
export const SUMMARY_JOBS = new Set(['ios', 'native / acceptance', 'platform / fixtures']);
const BAD = new Set(['failure', 'timed_out', 'cancelled', 'action_required', 'startup_failure']);
const MAC_LABEL = /^(macos|xcode)-/;
const HOUR = 3600 * 1000;

const fileOf = p => (typeof p === 'string' && p.startsWith('.github/workflows/') ? p.replace(/@.*$/, '').split('/').pop() : '');
const isMac = job => Array.isArray(job?.labels) && job.labels.some(l => MAC_LABEL.test(l));
// As in S5 (review g168): both fields as GitHub lists them for a job that never got a runner; a missing one proves nothing.
const neverStarted = job => job?.conclusion === 'cancelled' && job.runner_name === '' && job.steps === 0;

// Pure. {rerun: true} or {rerun: false, why}. run: {path, event, branch, status, attempt, endedAt}; jobs: the latest
// attempt's jobs ({name, labels, conclusion, runner_name, steps: count or null}), or null when they could not be read.
export function judgeRun(run, jobs, now) {
  const no = why => ({rerun: false, why});
  if (!WORKFLOWS_WITH_MACS.has(fileOf(run?.path))) return no('not a workflow this script reruns');
  if (run.event !== 'push' || run.branch !== 'main') return no('not a push run on main');
  if (run.status !== 'completed') return no('still running');
  if (!Array.isArray(jobs) || jobs.length === 0) return no('its jobs could not be read');
  if (!jobs.some(j => isMac(j) && neverStarted(j))) return no('every Mac job got a machine');
  const real = jobs.filter(j => BAD.has(j?.conclusion) && !(isMac(j) && neverStarted(j)) && !SUMMARY_JOBS.has(j.name));
  if (real.length) return no(`a job that ran is red: ${real.map(j => j.name).join(', ')}`);
  if (!Number.isInteger(run.attempt) || run.attempt >= MAX_ATTEMPTS) return no(`attempt ${run.attempt} of at most ${MAX_ATTEMPTS}`);
  const hours = (now - Date.parse(run.endedAt)) / HOUR;
  if (!Number.isFinite(hours)) return no('no readable end time');
  if (hours < WAIT_H) return no(`ended ${hours.toFixed(1)} h ago; waits ${WAIT_H} h`);
  return {rerun: true};
}

// Pure. runs: the candidate's workflow runs with `jobs`. The red ones S5 counts, each with its verdict, and the runs to
// start again: all of them, or none.
export function planReruns(runs, now) {
  const red = runs.filter(r => BAD.has(r.conclusion) && r.event !== 'dynamic' && !RELEASE_MACHINERY.has(fileOf(r.path)) &&
    fileOf(r.path) !== 'studio-native-mobile-nightly.yml');
  const judged = red.map(run => ({run, ...judgeRun(run, run.jobs, now)}));
  return {judged, rerun: judged.length > 0 && judged.every(j => j.rerun) ? judged.map(j => j.run) : []};
}

// Reruns of the last 24 hours among main push runs, whoever started them: a rerun raises run_attempt and run_started_at.
export function rerunsToday(repo, now, api = gh) {
  let count = 0;
  for (const file of WORKFLOWS_WITH_MACS) {
    const runs = JSON.parse(api('api', `repos/${repo}/actions/workflows/${file}/runs?branch=main&event=push&per_page=100`, '--jq',
      '[.workflow_runs[] | {attempt: .run_attempt, startedAt: .run_started_at}]'));
    for (const run of runs) {
      const started = Date.parse(run.startedAt);
      if (!Number.isInteger(run.attempt) || !Number.isFinite(started)) throw new Error(`a run of ${file} has no readable attempt or start`);
      if (run.attempt > 1 && now - started < 24 * HOUR) count += 1;
    }
  }
  return count;
}

const gh = (...a) => execFileSync('gh', a, {encoding: 'utf8', maxBuffer: 32 * 1024 * 1024});

export function readRuns(repo, sha, api = gh) {
  const read = JSON.parse(api('api', `repos/${repo}/actions/runs?head_sha=${sha}&per_page=100`, '--jq',
    '{total: .total_count, runs: [.workflow_runs[] | {id, path, event, branch: .head_branch, status, conclusion, attempt: .run_attempt, endedAt: .updated_at, url: .html_url}]}'));
  if (read.runs.length !== read.total) throw new Error(`only ${read.runs.length} of ${read.total} runs were read`);
  return read.runs.map(run => {
    if (!BAD.has(run.conclusion)) return {...run, jobs: []};
    const page = JSON.parse(api('api', `repos/${repo}/actions/runs/${run.id}/attempts/${run.attempt}/jobs?per_page=100`, '--jq',
      '{total: .total_count, jobs: [.jobs[] | {name, labels, conclusion, runner_name, steps}]}'));
    const jobs = page.jobs.length === page.total ? page.jobs.map(j => ({...j, steps: Array.isArray(j.steps) ? j.steps.length : null})) : null;
    return {...run, jobs};
  });
}

async function plan(repo) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const git = (...a) => execFileSync('git', ['-C', root, ...a], {encoding: 'utf8'}).trim();
  const head = git('rev-parse', 'origin/main^{commit}');
  const now = Date.now();
  const nightly = () => [{id: 1, url: 'not judged here', conclusion: 'success', updatedAt: new Date(now).toISOString(), headSha: head}];
  // No GITHUB_RUN_ID: this is not a release-cut run, so S5 has no run of its own to leave out.
  const judge = sha => s5.run({repo, sha, env: {}, nightly, now});
  const candidate = await settledCandidate({git, baseline: publishedBaseline(git, head), head, judge});
  const {judged, rerun: wanted} = planReruns(readRuns(repo, candidate), now);
  const today = wanted.length ? rerunsToday(repo, now) : 0;
  const rerun = today + wanted.length <= DAY_CAP ? wanted : [];
  if (rerun.length < wanted.length) console.log(`::warning::${today} run(s) were started again in the last 24 h; the cap is ${DAY_CAP}, so nothing is started`);
  const lines = judged.map(j => `- ${j.run.url} (attempt ${j.run.attempt}): ${j.rerun ? 'only a Mac was missing' : j.why}`);
  console.log(`candidate ${candidate.slice(0, 8)}: ${judged.length} red run(s), ${rerun.length} to start again\n${lines.join('\n')}`);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Runs without a Mac\n\nCandidate \`${candidate}\`: ${rerun.length} to start again.\n\n${lines.join('\n')}\n`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `runs=${JSON.stringify(rerun.map(r => ({id: String(r.id), attempt: String(r.attempt)})))}\n`);
}

// The attempt is read again right before the write: another rerun may have started since the plan.
export function rerunOnce(repo, id, attempt, api = gh) {
  if (!/^[0-9]+$/.test(id ?? '') || !/^[0-9]+$/.test(attempt ?? '')) throw new Error('--run and --attempt must be numbers');
  const now = JSON.parse(api('api', `repos/${repo}/actions/runs/${id}`, '--jq', '{status, attempt: .run_attempt}'));
  if (now.status !== 'completed' || now.attempt !== Number(attempt)) return `run ${id} is ${now.status} at attempt ${now.attempt}; left alone`;
  api('api', '--method', 'POST', `repos/${repo}/actions/runs/${id}/rerun`);
  return `run ${id}: all jobs started again (attempt ${Number(attempt) + 1})`;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const repo = process.env.GITHUB_REPOSITORY ?? '';
  const arg = name => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; };
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) throw new Error('GITHUB_REPOSITORY is not owner/repo');
  if (process.argv[2] === 'plan') await plan(repo);
  else if (process.argv[2] === 'rerun') console.log(rerunOnce(repo, arg('--run'), arg('--attempt')));
  else throw new Error('usage: mac-rerun.mjs plan | rerun --run <id> --attempt <n>');
}
