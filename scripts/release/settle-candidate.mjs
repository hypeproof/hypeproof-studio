// The cut's candidate: the newest main commit whose own CI has finished.
//
// Smoke check S5 (smoke/checks/s5-candidate-ci.mjs) says NOT_RUN while any check-run of the candidate is still running,
// and create.mjs stops on NOT_RUN unless a person reruns the cut with accept_not_run. The daily cut used to take main's
// head, whose post-merge legs (iOS UI shards, extension smoke) run for hours after a merge. On 2026-11-22, 23, 24 and
// 26 every other smoke check passed, S5 said "N running", and no release was cut until someone stepped in.
//
// settleCandidate walks back from main's head, first parent only, to the first commit S5 can judge (PASS or FAIL),
// at most `max` commits, never past `floor` (the newer of the published baseline and the last rc tag, so a commit
// already offered as an rc is never cut again). S5's intent is kept: the candidate's own CI, including the post-merge
// legs, finished. A FAIL is not skipped: it is that commit's verdict, and the cut files the smoke-failure issue for it
// as before. When no commit in the window has finished, the head stays the candidate and smoke reports NOT_RUN, as before.
export const SETTLE_MAX = 8;

// Pure. commits: newest first; judge(sha) -> {result: 'PASS'|'FAIL'|'NOT_RUN', detail}.
export async function settleCandidate({commits, judge, max = SETTLE_MAX}) {
  const skipped = [];
  for (const sha of commits.slice(0, max)) {
    const verdict = await judge(sha);
    if (verdict.result === 'PASS' || verdict.result === 'FAIL') return {sha, verdict, skipped};
    skipped.push({sha, detail: verdict.detail});
  }
  return {sha: commits[0] ?? null, verdict: null, skipped};
}

// The newest rc tag's commit when it lies between the baseline and the head; otherwise the baseline.
export function settleFloor(git, {baseline, head}) {
  const isAncestor = (a, b) => { try { git('merge-base', '--is-ancestor', a, b); return true; } catch { return false; } };
  const tag = git('for-each-ref', '--sort=-creatordate', '--count=1', '--format=%(refname:short)', 'refs/tags/v*-rc.*');
  if (!tag) return baseline;
  const rc = git('rev-parse', `${tag}^{commit}`);
  return isAncestor(baseline, rc) && isAncestor(rc, head) ? rc : baseline;
}

// The first-parent commits after `floor` up to `head`, newest first.
export function commitsAfter(git, {floor, head, max = SETTLE_MAX}) {
  const out = git('rev-list', '--first-parent', `--max-count=${max}`, `${floor}..${head}`);
  return out ? out.split('\n').filter(Boolean) : [];
}

export async function settledCandidate({git, baseline, head, judge, log = console.log, max = SETTLE_MAX}) {
  const floor = settleFloor(git, {baseline, head});
  const commits = commitsAfter(git, {floor, head, max});
  if (!commits.length) return head;
  let r;
  try {
    r = await settleCandidate({commits, judge, max});
  } catch (error) {
    log(`    could not read CI to settle the candidate (${String(error.message).split('\n')[0]}); keeping the head`);
    return head;
  }
  if (r.skipped.length && r.verdict) {
    log(`    CI still running on ${r.skipped.length} newer commit(s): ${r.skipped.map(s => `${s.sha.slice(0, 8)} (${s.detail})`).join('; ')}`);
    log(`    candidate ${r.sha.slice(0, 8)}: the newest main commit whose CI finished (S5 ${r.verdict.result})`);
  } else if (!r.verdict) {
    log(`    CI has not finished on any of the ${commits.length} newest main commit(s) after ${floor.slice(0, 8)}; keeping the head (smoke will say NOT_RUN)`);
  }
  return r.sha ?? head;
}
