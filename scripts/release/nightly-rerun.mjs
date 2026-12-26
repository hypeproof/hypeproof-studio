#!/usr/bin/env node
// Starts the failed jobs of the newest iOS nightly on main again when its only fault is that GitHub had no Mac for them.
//
// Smoke check S5 wants a nightly that ran green on main within 36 h. GitHub cancels a macOS job that got no runner after
// about 15 to 25 minutes; in 6 of the 30 nights to 2026-12-24 that was the nightly's only fault, and from 12-22 to 12-24 it was
// so three nights in a row, which stopped the release. S5 is not changed: a missing result never counts as green.
//
// "Re-run failed jobs" keeps the shards that finished and asks only for the missing ones. The nightly is built for that:
// its artifacts carry the attempt of the build, and its merge job wants every shard of that build.
//
// It starts something only when all of this holds:
//   - no nightly on main is queued or running, and none ended green in the last GREEN_H hours;
//   - the newest one ended at least WAIT_H hours ago, has had fewer than MAX_ATTEMPTS attempts, and was created less than
//     MAX_AGE_H hours ago (its test products are kept for 2 days);
//   - in its latest attempt a macOS job never got a runner, and in no attempt did a job that ran end badly. A test that
//     ran and failed is a result, and it is never repeated here.
//
//   GH_TOKEN=<actions: read>  GITHUB_REPOSITORY=<owner/repo> node scripts/release/nightly-rerun.mjs plan   # reads only
//   GH_TOKEN=<actions: write> GITHUB_REPOSITORY=<owner/repo> node scripts/release/nightly-rerun.mjs rerun
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {jobsReadable, NIGHTLY_MAC_LABEL, NIGHTLY_MERGE_JOB, NIGHTLY_WORKFLOWS, readNightlyJobs} from './smoke/checks/s5-candidate-ci.mjs';

export const GREEN_H = 24;
// The workflow looks every 4 hours, and GitHub starts it late by a varying time. 3 h keeps every look usable.
export const WAIT_H = 3;
export const MAX_ATTEMPTS = 4;
export const MAX_AGE_H = 40;
// The nightly's two Linux jobs. They test nothing: one merges the shards, one reports. release-cut.test.mjs checks the names.
export const SUMMARY_JOBS = new Set([NIGHTLY_MERGE_JOB, 'Record a nightly failure']);
const PASSED_OR_SKIPPED = new Set(['success', 'skipped', 'neutral']);
const HOUR = 3600 * 1000;

const isMac = job => job.labels.includes(NIGHTLY_MAC_LABEL);
// As in S5 (review g168): both fields as GitHub lists them for a job that never got a runner; a missing one proves nothing.
const neverStarted = job => job.conclusion === 'cancelled' && job.runner_name === '' && job.steps === 0;

// Pure. jobs: the run's jobs of every attempt, as readNightlyJobs gives them; attempt: the latest one. null when only
// Macs were missing, otherwise the reason to leave the run alone.
export function otherFault(jobs, attempt) {
  if (!jobsReadable(jobs)) return 'its jobs could not be read';
  const missing = jobs.filter(j => isMac(j) && neverStarted(j));
  if (!missing.some(j => j.run_attempt === attempt)) return 'its latest attempt got every Mac it asked for';
  for (const job of jobs) {
    if (PASSED_OR_SKIPPED.has(job.conclusion) || missing.includes(job)) continue;
    // The merge fails because a shard is missing. In an attempt that missed no Mac its failure is a finding of its own.
    if (!isMac(job) && SUMMARY_JOBS.has(job.name) && missing.some(j => j.run_attempt === job.run_attempt)) continue;
    return `a job that ran is not green: ${job.name} (attempt ${job.run_attempt}, ${job.conclusion ?? 'no conclusion'})`;
  }
  return null;
}

// Pure but for jobsOf(run). runs: the nightly runs on main ({id, url, status, conclusion, attempt, createdAt, endedAt}).
// {run} to start again, or {run: null, why}.
export function plan(runs, jobsOf, now) {
  const no = why => ({run: null, why});
  if (!Array.isArray(runs) || !runs.length) return no('there is no nightly run on main');
  if (runs.some(r => !Number.isFinite(Date.parse(r?.createdAt)) || !Number.isFinite(Date.parse(r?.endedAt)) || !Number.isInteger(r?.attempt))) {
    return no('a nightly run has no readable time or attempt');
  }
  const active = runs.find(r => r.status !== 'completed');
  if (active) return no(`a nightly is ${active.status}: ${active.url}`);
  const hours = time => (now - Date.parse(time)) / HOUR;
  const green = runs.find(r => r.conclusion === 'success' && hours(r.endedAt) < GREEN_H);
  if (green) return no(`green within ${GREEN_H} h: ${green.url}`);
  const run = runs.reduce((a, b) => (Date.parse(b.createdAt) > Date.parse(a.createdAt) ? b : a));
  if (run.conclusion === 'success') return no(`the newest nightly is green; the next one is due: ${run.url}`);
  if (run.attempt >= MAX_ATTEMPTS) return no(`attempt ${run.attempt} of at most ${MAX_ATTEMPTS}: ${run.url}`);
  if (hours(run.createdAt) >= MAX_AGE_H) return no(`older than ${MAX_AGE_H} h: ${run.url}`);
  if (hours(run.endedAt) < WAIT_H) return no(`ended ${hours(run.endedAt).toFixed(1)} h ago, waits ${WAIT_H} h: ${run.url}`);
  let jobs = null;
  try { jobs = jobsOf(run); } catch { jobs = null; }
  const fault = otherFault(jobs, run.attempt);
  return fault ? no(`${fault}: ${run.url}`) : {run};
}

const gh = (...args) => execFileSync('gh', args, {encoding: 'utf8', maxBuffer: 32 * 1024 * 1024});

export function readRuns(repo, api = gh) {
  return JSON.parse(api('api', `repos/${repo}/actions/workflows/${NIGHTLY_WORKFLOWS[0]}/runs?branch=main&per_page=30`, '--jq',
    '[.workflow_runs[] | {id, url: .html_url, status, conclusion, attempt: .run_attempt, createdAt: .created_at, endedAt: .updated_at}]'));
}

// The run is read again right before the write: somebody may have started it since.
export function rerunFailed(repo, run, api = gh) {
  const now = JSON.parse(api('api', `repos/${repo}/actions/runs/${run.id}`, '--jq', '{status, attempt: .run_attempt}'));
  if (now.status !== 'completed' || now.attempt !== run.attempt) return `left alone, it is ${now.status} at attempt ${now.attempt}: ${run.url}`;
  api('api', '--method', 'POST', `repos/${repo}/actions/runs/${run.id}/rerun-failed-jobs`);
  return `its missing Mac jobs are started again (attempt ${run.attempt + 1}): ${run.url}`;
}

export function main(mode, {repo, now = Date.now(), api = gh, jobsOf = run => readNightlyJobs(repo, run)}) {
  if (!['plan', 'rerun'].includes(mode)) throw new Error('usage: nightly-rerun.mjs plan | rerun');
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo ?? '')) throw new Error('GITHUB_REPOSITORY is not owner/repo');
  const {run, why} = plan(readRuns(repo, api), jobsOf, now);
  if (!run) return `Nothing to start: ${why}`;
  return mode === 'plan' ? `Only Macs were missing: ${run.url}` : `Only Macs were missing; ${rerunFailed(repo, run, api)}`;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const line = main(process.argv[2], {repo: process.env.GITHUB_REPOSITORY});
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
}
