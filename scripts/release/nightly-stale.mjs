#!/usr/bin/env node
// Whether an iOS nightly on main ran tests within 36 h, asked the way the release cut's S5 asks it (#4868). It reads the
// same runs and jobs with S5's own functions (s5-candidate-ci.mjs: readNightly, latestNightlyWithRunner, nightlyStale)
// and prints one JSON line for apps/studio-native/scripts/nightly-stale-alert.py, which tells #alerts. It keeps no state.
//
// Exit 0 with the verdicts on stdout; exit 1 with ::error:: when a run list cannot be read, S5 cannot tell which run
// ended last, or a run's job list cannot be read (review g172), so the alert step never runs on a guess. S5 counts a run
// whose jobs it cannot read as it concluded; for a cut that is fail-closed (jobs are read only for a run that is not
// green, so it stays red), but here it would read as "ran tests recently", so it is unreadable instead.
//
//   GH_TOKEN=<token with actions: read> GITHUB_REPOSITORY=<owner/repo> node scripts/release/nightly-stale.mjs
// GitHub reads per run: one run listing per nightly workflow, and job reads only for runs that are not green, at most
// NIGHTLY_JOB_READS (3), as S5.
import {fileURLToPath} from 'node:url';
import {NIGHTLY_MAX_AGE_H, NIGHTLY_WORKFLOWS, latestNightlyWithRunner, nightlyStale, readNightly, readNightlyJobs} from './smoke/checks/s5-candidate-ci.mjs';

// A job list that proves something either way: jobs that each carry an integer run_attempt and a label list, as
// readNightlyJobs gives them. null (an API error or an incomplete page), a thrown read or anything else is unreadable.
export const jobsReadable = jobs => Array.isArray(jobs) && jobs.length > 0 &&
  jobs.every(j => Number.isInteger(j?.run_attempt) && Array.isArray(j?.labels));

export function staleVerdicts({repo, now = Date.now(), nightly = readNightly, nightlyJobs = readNightlyJobs}) {
  return NIGHTLY_WORKFLOWS.map(workflow => {
    const unread = [];
    const jobsOf = run => {
      let jobs = null;
      try { jobs = nightlyJobs(repo, run); } catch { jobs = null; }
      if (!jobsReadable(jobs)) unread.push(run?.url ?? 'a run without a URL');
      return jobs;
    };
    const verdict = nightlyStale(workflow, latestNightlyWithRunner(nightly(repo, workflow), jobsOf), now);
    if (unread.length && verdict.state !== 'unreadable') {
      return {workflow, maxAgeH: NIGHTLY_MAX_AGE_H, state: 'unreadable', lastTested: null,
        detail: `${workflow}: the jobs of ${unread.join(', ')} could not be read, so whether the nightly ran tests is unknown`};
    }
    return {workflow, maxAgeH: NIGHTLY_MAX_AGE_H, ...verdict};
  });
}

// {code, out, err}: out is the JSON line for the alert step; err the ::error:: line.
export function run({env = process.env, now = Date.now(), nightly = readNightly, nightlyJobs = readNightlyJobs} = {}) {
  const repo = env.GITHUB_REPOSITORY ?? '';
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) return {code: 1, out: '', err: '::error::GITHUB_REPOSITORY is not owner/repo'};
  let verdicts;
  try {
    verdicts = staleVerdicts({repo, now, nightly, nightlyJobs});
  } catch (e) {
    return {code: 1, out: '', err: `::error::The nightly runs on main could not be read (${e?.name ?? 'Error'}); nothing is posted to #alerts.`};
  }
  const unreadable = verdicts.filter(v => v.state === 'unreadable');
  if (unreadable.length) {
    return {code: 1, out: '', err: `::error::${unreadable.map(v => v.detail).join('; ')}. Nothing is posted to #alerts.`};
  }
  return {code: 0, out: JSON.stringify(verdicts), err: ''};
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const {code, out, err} = run();
  if (out) process.stdout.write(out + '\n');
  if (err) process.stderr.write(err + '\n');
  process.exitCode = code;
}
