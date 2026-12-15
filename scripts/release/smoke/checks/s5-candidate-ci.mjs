// S5. The candidate commit's check-runs on main, including the macOS legs that only run after merge (#1599).
// PASS: every check-run completed and none failed. Still running → NOT_RUN. Read-only (gh api).
// On Actions the release-cut run's own job is a check-run on the same commit; it is left out by its run id.
// Earlier release-cut runs on the same commit are not candidate CI either; they are left out by workflow id (#1845).
// GitHub's dynamic runs (Dependabot updates, which attach to main's head) do not test the candidate's code;
// a failed Dependabot update stopped the 2026-10-29 cut, so they are left out by event.
// The release machinery's own workflows judge or ship a candidate; they do not test its code. The scheduled
// release-auto run attaches to main's head, and its stop on an older release PR turned the next candidate
// red (v2026.1116.0-rc.4, #4315), so they are left out by workflow file.
// S5 also reads the latest completed nightly run on main, whatever commit it ran on (#4838): the iOS nightly set
// was red every day from 12-09 and nobody saw it, because a candidate the nightly never ran on had nothing red on it.
// A red nightly, or none completed on main within NIGHTLY_MAX_AGE_H, is a FAIL of the candidate's CI.
import {execFileSync} from 'node:child_process';

const BAD = new Set(['failure', 'timed_out', 'cancelled', 'action_required', 'startup_failure']);
export const RELEASE_MACHINERY = new Set(['release-auto.yml', 'release-promote.yml', 'release-cut.yml', 'verify-unified-release.yml']);
const machinery = path => typeof path === 'string' && RELEASE_MACHINERY.has(path.replace(/@.*$/, '').split('/').pop());

export function judge(all, runId, ownWorkflowId) {
  const own = runId ? `/actions/runs/${runId}/` : null;
  const eligible = all.filter(r => !(own && r.url.includes(own)) && !(ownWorkflowId && r.workflowId === ownWorkflowId) && r.event !== 'dynamic' &&
    !(r.workflowPath && r.workflowPath.startsWith('.github/workflows/') && machinery(r.workflowPath)));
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
const HOUR = 3600 * 1000;

// Pure. latest: the newest completed run of `workflow` on main, or null; now: ms.
export function judgeNightly(workflow, latest, now) {
  if (!latest) return {result: 'FAIL', detail: `${workflow}: no completed run on main`};
  const ended = Date.parse(latest.updatedAt);
  const where = `${latest.url} (${String(latest.headSha).slice(0, 8)})`;
  if (!Number.isFinite(ended)) return {result: 'FAIL', detail: `${workflow}: the latest run on main has no readable end time: ${where}`};
  const hours = (now - ended) / HOUR;
  if (hours > NIGHTLY_MAX_AGE_H) {
    return {result: 'FAIL', detail: `${workflow}: no run on main completed within ${NIGHTLY_MAX_AGE_H} h; the latest ended ${Math.round(hours)} h ago: ${where}`};
  }
  if (latest.conclusion !== 'success') return {result: 'FAIL', detail: `${workflow} is red on main (${latest.conclusion || 'no conclusion'}): ${where}`};
  return {result: 'PASS', detail: `${workflow} green on main ${Math.max(0, Math.round(hours))} h ago`};
}

// Pure. The candidate's own CI and the nightlies, one verdict: any FAIL fails; then the candidate's NOT_RUN.
export function combine(candidate, nightlies) {
  const failed = [candidate, ...nightlies].filter(v => v.result === 'FAIL');
  if (failed.length) return {result: 'FAIL', detail: failed.map(v => v.detail).join('; ')};
  if (candidate.result !== 'PASS') return candidate;
  return {result: 'PASS', detail: [candidate.detail, ...nightlies.map(v => v.detail)].join('; ')};
}

// The newest completed run of a workflow on main, or null. One read per workflow per process: the cut's
// settle step judges up to eight commits, and the nightly's answer is the same for each.
const nightlyCache = new Map();
export function readNightly(repo, workflow) {
  const key = `${repo}:${workflow}`;
  if (!nightlyCache.has(key)) {
    const raw = execFileSync('gh', ['api', `repos/${repo}/actions/workflows/${workflow}/runs?branch=main&status=completed&per_page=1`,
      '--jq', '.workflow_runs[0] // empty | {url: .html_url, conclusion, updatedAt: .updated_at, headSha: .head_sha}'], {encoding: 'utf8'}).trim();
    nightlyCache.set(key, raw ? JSON.parse(raw) : null);
  }
  return nightlyCache.get(key);
}

export default {
  id: 'S5',
  name: 'Candidate CI',
  async run({repo, sha, env = process.env, nightly = readNightly, now = Date.now()}) {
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
    return combine(judge(runs, env.GITHUB_RUN_ID, ownWorkflowId),
      NIGHTLY_WORKFLOWS.map(workflow => judgeNightly(workflow, nightly(repo, workflow), now)));
  },
};
