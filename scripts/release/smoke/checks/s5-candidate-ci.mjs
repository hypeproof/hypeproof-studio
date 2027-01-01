// S5. The candidate commit's check-runs on main, including the macOS legs that only run after merge (#1599).
// PASS: every check-run completed and none failed. Still running → NOT_RUN. Read-only (gh api).
// On Actions the release-cut run's own job is a check-run on the same commit; it is left out by its run id.
// Earlier release-cut runs on the same commit are not candidate CI either; they are left out by workflow id (#1845).
// GitHub's dynamic runs (Dependabot updates, which attach to main's head) do not test the candidate's code;
// a failed Dependabot update stopped the 2026-10-29 cut, so they are left out by event.
// The release machinery's own workflows judge or ship a candidate; they do not test its code. The scheduled
// release-auto run attaches to main's head, and its stop on an older release PR turned the next candidate
// red (v2026.1116.0-rc.4, #4315), so they are left out by workflow file. The daily nightly staleness alert
// (studio-native-nightly-stale.yml, #4868) is left out the same way: it tells #alerts what S5 itself reads, and a webhook
// failure on main's head must not stop a cut (review g172). So is release-mac-rerun.yml, which only starts
// jobs without a Mac again; the runs it starts are judged as before.
// S5 also reads the latest completed nightly run on main, whatever commit it ran on (#4838): the iOS nightly set
// was red every day from 12-09 and nobody saw it, because a candidate the nightly never ran on had nothing red on it.
// A red nightly, or none completed on main within NIGHTLY_MAX_AGE_H, is a FAIL of the candidate's CI.
// A nightly whose macOS jobs never got a runner tested nothing (#4844, run 49659202758): it counts neither red nor
// green, and the run that finished before it decides. The same rule applies to a nightly run among the candidate's own
// check-runs (review g168): its cancelled build and failed merge are not test results.
import {execFileSync} from 'node:child_process';

const BAD = new Set(['failure', 'timed_out', 'cancelled', 'action_required', 'startup_failure']);
export const RELEASE_MACHINERY = new Set(['release-auto.yml', 'release-promote.yml', 'release-cut.yml', 'verify-unified-release.yml',
  'studio-native-nightly-stale.yml', 'release-mac-rerun.yml']);
const machinery = path => typeof path === 'string' && RELEASE_MACHINERY.has(path.replace(/@.*$/, '').split('/').pop());
// The iPhone upload ships a build of the phone app and tests nothing of a candidate; its daily start writes a failure on one
// issue. Now that it runs every day, a Mac missing at noon must not stop the cut in the evening. The phone tests
// (studio-native-mobile.yml and its nightly) keep counting.
for (const file of ['studio-testflight-daily.yml', 'studio-apple-testflight.yml']) RELEASE_MACHINERY.add(file);

const runIdOf = run => (typeof run?.url === 'string' && run.url.match(/\/actions\/runs\/(\d+)\//)?.[1]) || null;

// noRunnerRuns: run IDs of nightly runs on the candidate that never got a macOS runner (candidateNoRunner); their
// check-runs are left out.
// latestAttempts: run ID → that run's latest attempt as latestAttempts reads it; an unexpanded matrix check-run that
// attempt superseded is left out (supersededUnexpanded).
export function judge(all, runId, ownWorkflowId, noRunnerRuns = new Set(), latestAttempts = new Map()) {
  const own = runId ? `/actions/runs/${runId}/` : null;
  const kept = all.filter(r => !(own && r.url.includes(own)) && !(ownWorkflowId && r.workflowId === ownWorkflowId) && r.event !== 'dynamic' &&
    !(r.workflowPath && r.workflowPath.startsWith('.github/workflows/') && machinery(r.workflowPath)) && !noRunnerRuns.has(runIdOf(r)));
  const superseded = kept.filter(r => supersededUnexpanded(r, latestAttempts.get(runIdOf(r)), all));
  const verdict = judgeEligible(kept.filter(r => !superseded.includes(r)));
  const notes = [];
  if (noRunnerRuns.size) {
    const ids = [...noRunnerRuns];
    notes.push(`${ids.length} nightly run${ids.length === 1 ? '' : 's'} on this commit got no macOS runner (capacity) and count neither way: ${ids.join(', ')}`);
  }
  if (superseded.length) {
    notes.push(`${superseded.length} unexpanded matrix check-run${superseded.length === 1 ? '' : 's'} from an earlier attempt left out, ` +
      `because the run's latest attempt ran that matrix: ${superseded.map(r => `${r.name} (run ${runIdOf(r)})`).join(', ')}`);
  }
  return notes.length ? {...verdict, detail: [verdict.detail, ...notes].join('; ')} : verdict;
}

// GitHub lists a matrix job that was cancelled or skipped before its matrix expanded under its unexpanded name, such as
// "iOS UI shard ${{ matrix.shard }}" (run 49763148853, attempt 2; nightly 49659202758, attempt 1), and a later attempt
// lists the expanded jobs instead ("iOS UI shard 1", "iOS UI shard 2"). Supersede by name never retires such a
// check-run, so the cancelled one failed release-cut 49803862029 after attempt 5 of its run had passed.
export const unexpanded = name => typeof name === 'string' && name.includes('${{');
const expansionOf = name => new RegExp(`^${name.split(/\$\{\{[\s\S]*?\}\}/)
  .map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+')}$`);

// Pure. run: a check-run as judge reads it; latest: its run's latest attempt ({status, jobs: [{id, name}]}) as GitHub
// lists it, or anything else when it was not read; read: every check-run S5 read for the candidate. True only when
//  - the check-run has an unexpanded name and is not one of that attempt's jobs, so an earlier attempt listed it;
//  - that attempt is completed, and every one of its jobs is among the check-runs S5 read for that run, with the same ID
//    (an Actions job ID is its check-run ID) and name. S5 reads the check-runs before the attempt, so a rerun that
//    started in between, or a job created after the check-runs were read, would otherwise go unjudged (review g179);
//  - that attempt lists expanded jobs of the same matrix, which then count by name as any other job.
// A copy with the same unexpanded name in a later attempt supersedes it by name instead.
export function supersededUnexpanded(run, latest, read) {
  const jobs = latest?.jobs;
  if (!unexpanded(run?.name) || latest?.status !== 'completed' || !Array.isArray(jobs) || jobs.length === 0 || !Array.isArray(read) ||
      jobs.some(job => job?.id === run.id)) return false;
  const id = runIdOf(run);
  if (!jobs.every(job => read.some(r => runIdOf(r) === id && r.id === job?.id && r.name === job?.name))) return false;
  const expanded = expansionOf(run.name);
  return jobs.some(job => typeof job?.name === 'string' && !unexpanded(job.name) && expanded.test(job.name));
}

// The runs whose latest attempt S5 reads for unexpanded check-runs, at most this many per S5 run, newest first.
export const UNEXPANDED_READS = 3;

// Pure but for attemptOf(runId, attempt): that attempt ({status, jobs}), or null. runs: as judge reads them. Run ID →
// the latest attempt of each run with a red unexpanded check-run and more than one attempt. A run beyond `reads`, or one
// whose attempt cannot be read, is left out, so its unexpanded check-runs count as they concluded.
export function latestAttempts(runs, attemptOf, reads = UNEXPANDED_READS) {
  const wanted = new Map();
  for (const r of Array.isArray(runs) ? runs : []) {
    const id = runIdOf(r);
    if (id && unexpanded(r?.name) && BAD.has(r.conclusion) && Number.isInteger(r.runAttempt) && r.runAttempt > 1) wanted.set(id, r.runAttempt);
  }
  const latest = new Map();
  for (const [id, attempt] of [...wanted].sort((a, b) => Number(b[0]) - Number(a[0])).slice(0, reads)) {
    let read = null;
    try { read = attemptOf(id, attempt); } catch { read = null; }
    if (Array.isArray(read?.jobs)) latest.set(id, read);
  }
  return latest;
}

function judgeEligible(eligible) {
  const latest = new Map();
  for (const run of eligible) {
    // Only supersede with evidence of the same workflow and job. Names alone
    // collide across workflows; unknown/external checks remain independent.
    const key = run.workflowId ? `${run.workflowId}:${run.name}` : Symbol();
    const previous = latest.get(key);
    if (!previous || run.runNumber > previous.runNumber ||
        (run.runNumber === previous.runNumber && run.runAttempt > previous.runAttempt) ||
        (run.runNumber === previous.runNumber && run.runAttempt === previous.runAttempt && run.id > previous.id)) latest.set(key, run);
  }
  const runs = [...latest.values()];
  if (runs.length === 0) return {result: 'NOT_RUN', detail: 'no check-runs'};
  const failed = runs.filter(r => BAD.has(r.conclusion));
  const pending = runs.filter(r => r.status !== 'completed');
  const macos = runs.filter(r => /mac/i.test(r.name)).length;
  if (failed.length) return {result: 'FAIL', detail: `${failed.length} failed: ${failed.map(r => r.name).join(', ')}`};
  if (pending.length) return {result: 'NOT_RUN', detail: `${pending.length} running: ${pending.map(r => r.name).join(', ')}`};
  return {result: 'PASS', detail: `${runs.length} check-runs passed (${macos} macOS)`};
}

// The nightly workflows whose latest run on main S5 reads (#4838), scheduled or dispatched on main: both run the same
// set. Their own check-runs on a candidate are read as before; this is the other half: a nightly that did not run on
// the candidate.
export const NIGHTLY_WORKFLOWS = ['studio-native-mobile-nightly.yml'];
export const NIGHTLY_MAX_AGE_H = 36;
// How many completed runs on main S5 lists to find the one that finished last (review g148): the list is ordered by
// creation, not completion, and a rerun of an older run finishes after newer ones.
export const NIGHTLY_LIST = 50;
const HOUR = 3600 * 1000;

// Pure. rows: completed runs of `workflow` on main, in any order. The one that finished last (updated_at), or
// {unreadable} when some row's end time cannot be read (then the last one cannot be established), or null when none.
export function latestNightly(rows) {
  if (!Array.isArray(rows) || !rows.length) return null;
  const unreadable = rows.filter(r => !Number.isFinite(Date.parse(r?.updatedAt)));
  if (unreadable.length) return {unreadable: unreadable.map(r => r?.url ?? 'a run without a URL')};
  return rows.reduce((a, b) => (Date.parse(b.updatedAt) > Date.parse(a.updatedAt) ? b : a));
}

// The runner label of the nightly's macOS jobs (runs-on), and the name of its Linux job that merges their evidence;
// release-cut.test.mjs checks both against the workflow.
export const NIGHTLY_MAC_LABEL = 'xcode-27';
export const NIGHTLY_MERGE_JOB = 'iOS nightly set';
// Jobs are read only for a run that is not green, newest first, at most this many runs per S5 run for the nightly on
// main and as many for nightly runs on the candidate: at most 54 more GitHub reads per cut (the settle step judges at
// most 8 commits, plus the smoke run).
export const NIGHTLY_JOB_READS = 3;
const PASSED_OR_SKIPPED = new Set(['success', 'skipped', 'neutral']);

const neverStarted = j => j.conclusion === 'cancelled' && j.runner_name === '' && j.steps === 0;

// Pure. One attempt's jobs. It tested nothing for want of a macOS runner when at least one macOS job never started,
// every macOS job never started or was skipped (none got a runner), and every other failure is the merge job's, which
// then had nothing to merge. "Never started" needs both fields as GitHub lists them for such a job: an empty runner
// name and a step list that is present and empty (run 49659202758); a missing or null field is not evidence (g168).
function noRunnerAttempt(jobs) {
  const mac = jobs.filter(j => j.labels.includes(NIGHTLY_MAC_LABEL));
  const otherRed = jobs.filter(j => !mac.includes(j) && j?.conclusion != null && !PASSED_OR_SKIPPED.has(j.conclusion));
  return mac.some(neverStarted) && mac.every(j => neverStarted(j) || j.conclusion === 'skipped') &&
    otherRed.every(j => j.name === NIGHTLY_MERGE_JOB);
}

// Pure. A job list that proves something either way: a non-empty list of jobs that each carry an integer run_attempt and
// a label list, as readNightlyJobs gives them (reviews g172, g173). null (an API error or an incomplete page), a thrown
// read, or a job without either field is not: without its labels a macOS job cannot be told from the merge job. The
// recorder (nightly-failure-issue.py, jobs_readable) applies the same rule.
export const jobsReadable = jobs => Array.isArray(jobs) && jobs.length > 0 &&
  jobs.every(j => Number.isInteger(j?.run_attempt) && Array.isArray(j?.labels));

// Pure. jobs: one run's jobs, every attempt ({name, labels, status, conclusion, runner_name, run_attempt, steps: count,
// or null when GitHub gave no step list}). True only when the list is readable and every attempt proves on its own that
// it tested nothing for want of a macOS runner (review g170): a no-runner rerun never hides an earlier attempt's red,
// whether a test failed or only the merge did. A list that is not readable proves nothing, so the run stays red. The
// recorder (nightly-failure-issue.py, no_runner) applies the same rule.
export function noRunner(jobs) {
  if (!jobsReadable(jobs)) return false;
  const attempts = new Map();
  for (const job of jobs) attempts.set(job.run_attempt, [...(attempts.get(job.run_attempt) ?? []), job]);
  return [...attempts.values()].every(noRunnerAttempt);
}

const nightlyPath = path => typeof path === 'string' && path.startsWith('.github/workflows/') &&
  NIGHTLY_WORKFLOWS.includes(path.replace(/@.*$/, '').split('/').pop());

// Pure. runs: the candidate's check-runs with their workflow run's metadata (as judge reads them); jobsOf(run): that
// run's jobs, or null. The IDs of the nightly runs on the candidate that never got a macOS runner (review g168). Only a
// nightly run with a failed check-run is read, newest first, at most `reads`; one beyond that, or one whose jobs cannot
// be read, counts as it concluded.
export function candidateNoRunner(runs, jobsOf, reads = NIGHTLY_JOB_READS) {
  const ids = [...new Set((Array.isArray(runs) ? runs : [])
    .filter(r => nightlyPath(r?.workflowPath) && BAD.has(r.conclusion)).map(runIdOf).filter(Boolean))]
    .sort((a, b) => Number(b) - Number(a));
  const left = new Set();
  for (const id of ids.slice(0, reads)) {
    let jobs = null;
    try { jobs = jobsOf({id}); } catch { jobs = null; }
    if (noRunner(jobs)) left.add(id);
  }
  return left;
}

// rows: as latestNightly; jobsOf(run): that run's jobs, or null when they cannot be read. The run that finished last
// among those that got a runner, with `noRunner`: the URLs of the later runs left out. A run whose jobs cannot be read
// counts as it concluded. {noRunnerOnly} when no listed run got a runner; {tooMany} when NIGHTLY_JOB_READS runs in a
// row got none.
export function latestNightlyWithRunner(rows, jobsOf, reads = NIGHTLY_JOB_READS) {
  const latest = latestNightly(rows);
  if (!latest || latest.unreadable) return latest;
  const left = [];
  for (const run of [...rows].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))) {
    if (run.conclusion === 'success') return {...run, noRunner: left};
    if (left.length >= reads) return {tooMany: left};
    let jobs = null;
    try { jobs = jobsOf(run); } catch { jobs = null; }
    if (!noRunner(jobs)) return {...run, noRunner: left};
    left.push(run.url);
  }
  return {noRunnerOnly: left};
}

// Pure. latest: what latestNightly or latestNightlyWithRunner chose; now: ms.
export function judgeNightly(workflow, latest, now) {
  if (!latest) return {result: 'FAIL', detail: `${workflow}: no completed run on main`};
  if (latest.unreadable) {
    return {result: 'FAIL', detail: `${workflow}: cannot tell which run on main finished last; no readable end time: ${latest.unreadable.slice(0, 3).join(', ')}`};
  }
  if (latest.noRunnerOnly) {
    return {result: 'FAIL', detail: `${workflow}: no completed run on main got a runner; ${latest.noRunnerOnly.length} had none (capacity): ${latest.noRunnerOnly.slice(0, 3).join(', ')}`};
  }
  if (latest.tooMany) {
    return {result: 'FAIL', detail: `${workflow}: the latest ${latest.tooMany.length} completed runs on main that were not green got no runner (capacity); S5 reads no further: ${latest.tooMany.join(', ')}`};
  }
  const skipped = latest.noRunner?.length
    ? `; ${latest.noRunner.length} later run${latest.noRunner.length === 1 ? '' : 's'} got no runner (capacity) and count neither way: ${latest.noRunner.join(', ')}`
    : '';
  const ended = Date.parse(latest.updatedAt);
  const where = `${latest.url} (${String(latest.headSha).slice(0, 8)})`;
  if (!Number.isFinite(ended)) return {result: 'FAIL', detail: `${workflow}: the latest run on main has no readable end time: ${where}${skipped}`};
  const hours = (now - ended) / HOUR;
  if (hours > NIGHTLY_MAX_AGE_H) {
    return {result: 'FAIL', detail: `${workflow}: no run on main completed within ${NIGHTLY_MAX_AGE_H} h; the latest ended ${Math.round(hours)} h ago: ${where}${skipped}`};
  }
  if (latest.conclusion !== 'success') return {result: 'FAIL', detail: `${workflow} is red on main (${latest.conclusion || 'no conclusion'}): ${where}${skipped}`};
  return {result: 'PASS', detail: `${workflow} green on main ${Math.max(0, Math.round(hours))} h ago${skipped}`};
}

// Pure. latest: what latestNightlyWithRunner chose; now: ms. Whether a nightly on main ran tests within
// NIGHTLY_MAX_AGE_H, read the way S5 reads it (#4868): 'fresh' when the run S5 judges ended within the window, whatever
// its conclusion (a red one is told by the nightly's own failure report); 'stale' when it ended earlier, or when S5 found
// no run that got a runner among the runs it reads; 'unreadable' when S5 cannot tell which run ended last. detail is
// S5's own (judgeNightly); lastTested is the run S5 judges, or null when it found none.
export function nightlyStale(workflow, latest, now) {
  const {detail} = judgeNightly(workflow, latest, now);
  if (latest?.unreadable) return {state: 'unreadable', detail, lastTested: null};
  if (!latest || latest.noRunnerOnly || latest.tooMany) return {state: 'stale', detail, lastTested: null};
  const ended = Date.parse(latest.updatedAt);
  if (!Number.isFinite(ended)) return {state: 'unreadable', detail, lastTested: null};
  const lastTested = {url: latest.url, endedAt: latest.updatedAt, conclusion: latest.conclusion ?? null};
  return {state: (now - ended) / HOUR > NIGHTLY_MAX_AGE_H ? 'stale' : 'fresh', detail, lastTested};
}

// Pure. The candidate's own CI and the nightlies, one verdict: any FAIL fails; then the candidate's NOT_RUN.
export function combine(candidate, nightlies) {
  const failed = [candidate, ...nightlies].filter(v => v.result === 'FAIL');
  if (failed.length) return {result: 'FAIL', detail: failed.map(v => v.detail).join('; ')};
  if (candidate.result !== 'PASS') return candidate;
  return {result: 'PASS', detail: [candidate.detail, ...nightlies.map(v => v.detail)].join('; ')};
}

// The completed runs of a workflow on main, newest created first (scheduled or dispatched, with reruns), read fresh on
// every call (review g148): the cut's settle step and its smoke run both ask, and a nightly can finish in between.
// One GitHub read per S5 run; the settle step judges at most SETTLE_MAX (8) commits, so at most 9 reads per cut.
export function readNightly(repo, workflow) {
  const raw = execFileSync('gh', ['api', `repos/${repo}/actions/workflows/${workflow}/runs?branch=main&status=completed&per_page=${NIGHTLY_LIST}`,
    '--jq', '[.workflow_runs[] | {id, url: .html_url, conclusion, updatedAt: .updated_at, headSha: .head_sha}]'], {encoding: 'utf8'}).trim();
  return raw ? JSON.parse(raw) : [];
}

// The jobs of every attempt of one nightly run, or null when the run has no ID or they are not all on one page. steps
// is the step count, or null when GitHub gave no step list (review g168: jq's length turns null into 0).
export function readNightlyJobs(repo, run) {
  const id = String(run?.id ?? '');
  if (!/^[0-9]+$/.test(id)) return null;
  const read = JSON.parse(execFileSync('gh', ['api', `repos/${repo}/actions/runs/${id}/jobs?filter=all&per_page=100`,
    '--jq', '{total: .total_count, jobs: [.jobs[] | {name, labels, status, conclusion, runner_name, run_attempt, steps}]}'], {encoding: 'utf8'}));
  if (!Array.isArray(read?.jobs) || read.jobs.length !== read.total) return null;
  return read.jobs.map(j => ({...j, steps: Array.isArray(j?.steps) ? j.steps.length : null}));
}

// One attempt of a workflow run: {status, jobs: [{id, name, run_attempt}]}, its status read before its jobs, or null
// when the run ID or the attempt is not a number, GitHub answers for another attempt, or the jobs do not all fit one page
// or do not all belong to that attempt.
export function readAttempt(repo, runId, attempt) {
  if (!/^[0-9]+$/.test(String(runId ?? '')) || !Number.isInteger(attempt) || attempt < 1) return null;
  const state = JSON.parse(execFileSync('gh', ['api', `repos/${repo}/actions/runs/${runId}/attempts/${attempt}`,
    '--jq', '{run_attempt, status}'], {encoding: 'utf8'}));
  if (state?.run_attempt !== attempt || typeof state?.status !== 'string') return null;
  const read = JSON.parse(execFileSync('gh', ['api', `repos/${repo}/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100`,
    '--jq', '{total: .total_count, jobs: [.jobs[] | {id, name, run_attempt}]}'], {encoding: 'utf8'}));
  if (!Array.isArray(read?.jobs) || read.jobs.length !== read.total || !read.jobs.every(j => j?.run_attempt === attempt)) return null;
  return {status: state.status, jobs: read.jobs};
}

export default {
  id: 'S5',
  name: 'Candidate CI',
  async run({repo, sha, env = process.env, nightly = readNightly, nightlyJobs = readNightlyJobs, attempt = readAttempt, now = Date.now()}) {
    const raw = execFileSync('gh', ['api', '--paginate', `repos/${repo}/commits/${sha}/check-runs?per_page=100&filter=all`,
      '--jq', '.check_runs[] | [.id, .name, .status, (.conclusion // ""), (.details_url // "")] | @tsv'], {encoding: 'utf8'});
    const metadata = new Map();
    const ownWorkflowId = env.GITHUB_RUN_ID
      ? JSON.parse(execFileSync('gh', ['api', `repos/${repo}/actions/runs/${env.GITHUB_RUN_ID}`], {encoding: 'utf8'})).workflow_id
      : undefined;
    const runs = raw.trim().split('\n').filter(Boolean).map(line => {
      const [id, name, status, conclusion, url] = line.split('\t');
      const match = url.match(/\/actions\/runs\/(\d+)\//);
      let info = {};
      if (match && match[1] !== env.GITHUB_RUN_ID) {
        if (!metadata.has(match[1])) {
          const action = JSON.parse(execFileSync('gh', ['api', `repos/${repo}/actions/runs/${match[1]}`], {encoding: 'utf8'}));
          if (action.head_sha !== sha || !action.workflow_id || !action.run_number || !action.run_attempt) throw Error('Candidate CI run identity is incomplete or mismatched');
          metadata.set(match[1], {workflowId: action.workflow_id, runNumber: action.run_number, runAttempt: action.run_attempt, event: action.event, workflowPath: action.path});
        }
        info = metadata.get(match[1]);
      }
      return {id: Number(id), name, status, conclusion, url, ...info};
    });
    const noRunnerRuns = candidateNoRunner(runs, run => nightlyJobs(repo, run));
    const latest = latestAttempts(runs, (runId, n) => attempt(repo, runId, n));
    return combine(judge(runs, env.GITHUB_RUN_ID, ownWorkflowId, noRunnerRuns, latest),
      NIGHTLY_WORKFLOWS.map(workflow => judgeNightly(workflow, latestNightlyWithRunner(nightly(repo, workflow), run => nightlyJobs(repo, run)), now)));
  },
};
