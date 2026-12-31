#!/usr/bin/env node
// Daily release-cut gate (REQ-STUDIO-RELEASE-CASEBOOK; docs/operations/release-casebook/README.md).
//
// release-cut.yml runs on a 17:00 KST schedule. This decides what that run does:
//   - a manual dispatch keeps its own inputs (mode defaults to dry-run, as before);
//   - a scheduled run is skipped when RELEASE_CUT_DAILY=off (the pause switch), when no app path
//     changed since the latest published stable release, or when the live-class freeze blocks;
//   - otherwise it cuts with mode=create, or mode=dry-run when RELEASE_CUT_DAILY=dry-run.
// Missing inputs never turn into create: an unknown event or an unrecognised switch value is a dry run
// or a skip.
//
// The other schedules of release-cut.yml (RETRY_CRONS) are second tries: they cut only when the last cut stopped on a
// smoke failure and no rc tag was made since, so a stop costs hours, not a day. From 2026-11-25 to 12-25, 13 cuts
// stopped and stood about 309 hours until the next one. Every check of the first try runs again; none is skipped.
//
// A skip is quiet only when it is expected: paused, nothing to ship, or a class really is live. A
// scheduled skip raises alarm=true when the live check itself failed (it could not tell whether a
// class is live) or a second try could not read the issues, and when app changes have waited longer than STALE_RC_HOURS for an rc tag. From
// 2026-10-25 to 10-28 a stale admin secret made every check fail with HTTP 401 and the gate skipped
// three days in a row with a green run, no issue and no message.
//
//   node scripts/release/daily-gate.mjs --event schedule --switch "$RELEASE_CUT_DAILY" --live proceed \
//     --live-reason no_live_sessions --cron "$SCHEDULE"
//   # writes run=true|false, mode=dry-run|create, reason=..., alarm=true|false to $GITHUB_OUTPUT when set
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {publishedBaseline} from './published-baseline.mjs';
import {smokeIssueVersion} from './create.mjs';

// Paths whose change reaches an installed Studio. Worker, Chalk, docs, e2e and workflow changes
// ship through their own channels and do not need a new app.
export const APP_PATHS = [
  /^extensions\//,
  /^vscodium-base$/,
  /^assets\/brand\//,
  /^hypeproof-studio\.env\.example$/,
  /^scripts\/(apply-product-overrides|install-brand-assets|run-build|inject-builtin-extensions|seed-sdk-binary)\.sh$/,
  /^scripts\/release\/templates\//,
  /^config\/release-platforms\.json$/,
];

export const appChanged = files => files.filter(f => APP_PATHS.some(re => re.test(f)));

// Freeze reasons that mean a class really is (or may be) live: a quiet skip. Any other blocked reason
// (query_failed, bad_payload, a missing decision) means the check itself is broken.
export const LIVE_REASONS = new Set(['live_session', 'undecidable_session']);
// App changes waiting longer than this without an rc tag raise an alarm even on an expected skip.
export const STALE_RC_HOURS = 48;

// No scheduled cut this soon after an rc tag: with second tries, a daily cut that GitHub starts hours late (13:53 to
// 18:40 UTC in December) could otherwise replace a release PR that a second try has just opened. Healthy releases took
// under 3 hours from the release PR to promotion.
export const RC_SETTLE_HOURS = 6;

// The second tries of release-cut.yml, exactly as written there (select-cases.test.mjs compares them).
export const RETRY_CRONS = new Set(['37 12 * * *', '37 20 * * *', '37 2 * * *']);

// Pure. issues: open issues ({title, createdAt, author: {login}}); rcCreatedAt: ms of the newest rc tag, or null.
// True when a cut stopped on smoke after the newest rc tag was made. Only create.mjs's own issue counts, by author.
const CUT_AUTHORS = new Set(['app/github-actions', 'github-actions[bot]']);
export function cutStopped(issues, rcCreatedAt) {
  return issues.some(i => smokeIssueVersion(i.title ?? '') !== null && CUT_AUTHORS.has(i.author?.login) &&
    Date.parse(i.createdAt) > (rcCreatedAt ?? 0));
}

// stopped: cutStopped, or null when the issues could not be read. Only a second try reads it.
export function decide({event, inputMode, dailySwitch, appFiles, live, liveReason, rcAgeHours, cron, stopped}) {
  if (event !== 'schedule') {
    const mode = inputMode === 'create' ? 'create' : 'dry-run';
    return {run: true, mode, reason: `${event || 'manual'} run, mode ${mode}`};
  }
  const sw = (dailySwitch ?? '').trim().toLowerCase();
  if (sw === 'off') return {run: false, mode: 'dry-run', reason: 'paused: repository variable RELEASE_CUT_DAILY=off'};
  if (sw !== '' && sw !== 'create' && sw !== 'dry-run') {
    return {run: false, mode: 'dry-run', reason: `paused: RELEASE_CUT_DAILY="${dailySwitch}" is not off, dry-run or create`};
  }
  if (RETRY_CRONS.has(cron) && stopped !== true) {
    if (stopped === false) return {run: false, mode: 'dry-run', reason: 'second try: the last cut did not stop'};
    return {run: false, mode: 'dry-run', alarm: true, reason: 'second try: the open issues could not be read, so nobody knows whether the last cut stopped'};
  }
  if (Number.isFinite(rcAgeHours) && rcAgeHours < RC_SETTLE_HOURS) {
    return {run: false, mode: 'dry-run', reason: `the last rc tag is ${rcAgeHours.toFixed(1)} h old: its release PR gets ${RC_SETTLE_HOURS} h first`};
  }
  if (!appFiles || appFiles.length === 0) return {run: false, mode: 'dry-run', reason: 'no app change since the latest published stable release'};
  if (live !== 'proceed') {
    const stale = Number.isFinite(rcAgeHours) && rcAgeHours > STALE_RC_HOURS
      ? `; ${appFiles.length} app file(s) changed and the last rc tag is ${Math.floor(rcAgeHours)} h old` : '';
    if (live === 'blocked' && LIVE_REASONS.has(liveReason)) {
      const skip = {run: false, mode: 'dry-run', reason: `live-class freeze: ${liveReason}${stale}`};
      return stale ? {...skip, alarm: true} : skip;
    }
    return {run: false, mode: 'dry-run', alarm: true,
      reason: `live-class check failed (${live || 'not checked'}${liveReason ? `: ${liveReason}` : ''}): the cut cannot tell whether a class is live${stale}`};
  }
  const mode = sw === 'dry-run' ? 'dry-run' : 'create';
  return {run: true, mode, reason: `scheduled cut, ${appFiles.length} app file(s) changed, no live class, mode ${mode}`};
}

// Hours since the newest rc tag was created, or null when there is none.
export function rcAgeHours(git, now = Date.now()) {
  const line = git('for-each-ref', '--sort=-creatordate', '--count=1', '--format=%(creatordate:unix)', 'refs/tags/v*-rc.*');
  const t = Number(line);
  return line && Number.isFinite(t) ? (now / 1000 - t) / 3600 : null;
}

function main() {
  const args = process.argv.slice(2);
  const arg = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const git = (...a) => execFileSync('git', ['-C', root, ...a], {encoding: 'utf8'}).trim();
  const event = arg('--event') ?? '';
  let appFiles = [];
  let age = null;
  let stopped = null;
  const cron = arg('--cron') ?? '';
  if (event === 'schedule') {
    const candidate = arg('--candidate') ?? 'origin/main';
    const base = publishedBaseline(git, candidate);
    appFiles = appChanged(git('diff', '--name-only', `${base}..${candidate}`).split('\n').filter(Boolean));
    age = rcAgeHours(git);
    console.log(`app files changed since ${base}: ${appFiles.length}; last rc tag ${age === null ? 'none' : `${Math.floor(age)} h ago`}`);
  }
  if (event === 'schedule' && RETRY_CRONS.has(cron)) {
    try {
      const issues = JSON.parse(execFileSync('gh', ['issue', 'list', '--repo', 'hypeproof/hypeproof-studio', '--state', 'open',
        '--search', '"Smoke failed" in:title', '--limit', '50', '--json', 'title,createdAt,author'], {encoding: 'utf8'}));
      stopped = cutStopped(issues, age === null ? null : Date.now() - age * 3600 * 1000);
    } catch (error) {
      console.log(`could not read the open issues: ${String(error.message).split('\n')[0]}`);
    }
  }
  const d = decide({event, inputMode: arg('--mode'), dailySwitch: arg('--switch'), appFiles, live: arg('--live'),
    liveReason: arg('--live-reason'), rcAgeHours: age, cron, stopped});
  console.log(`${d.run ? 'run' : 'skip'}${d.alarm ? ' (ALARM)' : ''}: ${d.reason}`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `run=${d.run}\nmode=${d.mode}\nreason=${d.reason}\nalarm=${d.alarm === true}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Release cut gate\n\n${d.alarm ? 'ALARM — ' : ''}${d.run ? 'Run' : 'Skip'}: ${d.reason}\n`);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
