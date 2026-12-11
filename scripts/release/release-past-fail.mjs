#!/usr/bin/env node
// Complete the five release-past-FAIL steps only from a recorded owner's decision.
// Dry run is the default; existing publication/promotion gates remain authoritative.
//   node scripts/release/release-past-fail.mjs --pr <n> --decision <comment-url> --repro <evidence.json> [--apply] [--repo owner/name]
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {parseArgs} from 'node:util';
import {fileURLToPath} from 'node:url';
import {CASEBOOK, OVERRIDE_OWNER, autoSetting, casebookEvidence, latestReviewStates, p0CaseIds} from './publish-gate.mjs';
import {runRows} from './casebook-gate.mjs';
import {KIT_SCHEMA, jsonBlock, latestRecord} from './auto-release-record.mjs';
import {OVERRIDE_SCHEMA} from './validate-blackbox-run.mjs';
import {BLOCKER_LABEL, BLOCKER_REPOS} from './release-blockers.mjs';
import {parseYaml} from './casebook.mjs';

const DECISION_SCHEMA = 'hps-release-decision/1';
const DEFAULT_REPO = BLOCKER_REPOS[0];
const SERVICE_REPO = BLOCKER_REPOS.find(repo => repo.endsWith('/hypeproof-service'));
const HELP = 'Usage: node scripts/release/release-past-fail.mjs --pr <n> --decision <comment-url> --repro <evidence.json> [--apply] [--repo owner/name]\nDry run by default. Every action requires a recorded release-owner decision.';
const fence = value => '```json\n' + JSON.stringify(value, null, 2) + '\n```';
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
const shaMatches = (a, b) => /^[0-9a-f]{8,40}$/.test(a ?? '') && /^[0-9a-f]{8,40}$/.test(b ?? '') && (a.startsWith(b) || b.startsWith(a));
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const refuse = message => { throw new Error(message); };

function decisionLocation(url, repo, number) {
  if (!url) refuse('no decision: --decision is required');
  const match = String(url).match(/^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)#issuecomment-(\d+)$/);
  if (!match || match[1] !== repo || Number(match[2]) !== number) refuse('decision URL must name a comment on this release PR');
  return match[3];
}

// Pure: all GitHub and filesystem inputs are plain objects supplied by gather().
export function plan({repo = DEFAULT_REPO, pr, candidate, decisionUrl, repro, identity, cases, reporters = [], writers = [], releaseApprovers = [], blockers = []}) {
  decisionLocation(decisionUrl, repo, pr.number);
  const decision = pr.comments.find(c => c.url === decisionUrl);
  if (!decision) refuse('decision comment is missing from the release PR');
  const states = latestReviewStates(pr.reviews ?? [], pr.head);
  const approvers = [...states].filter(([user, state]) => state === 'APPROVED' && writers.includes(user)
    && (!releaseApprovers.length || releaseApprovers.includes(user))).map(([user]) => user);
  if (!new Set([OVERRIDE_OWNER, ...approvers]).has(decision.user)) refuse('decision author is not the override owner or an approving writer');
  if (!(Date.parse(decision.created_at) > Date.parse(pr.headDate))) refuse('decision must be created after the head commit');
  const blocks = [...String(decision.body ?? '').matchAll(/```json\s*\n([\s\S]*?)\n```/g)].filter(m => m[1].includes(DECISION_SCHEMA));
  let value;
  try { if (blocks.length === 1) value = JSON.parse(blocks[0][1]); } catch { /* refused below */ }
  if (!object(value) || value.schema !== DECISION_SCHEMA || value.decision !== 'release-past-fail' || !nonempty(value.reason)) refuse('malformed release decision block');
  if (value.pr !== pr.number) refuse('decision names the wrong PR');
  if (!/^[0-9a-f]{40}$/.test(value.head ?? '') || value.head !== pr.head) refuse('decision names the wrong head');
  const version = /^release\/(v\d+\.\d+\.\d+)$/.exec(pr.headRef ?? '')?.[1];
  if (!version || !/^[0-9a-f]{40}$/.test(candidate ?? '')) refuse('invalid release branch or candidate');
  const kitComments = pr.comments.filter(c => shaMatches(jsonBlock(c.body, KIT_SCHEMA)?.candidate, candidate));
  const kit = latestRecord({comments: kitComments, schema: KIT_SCHEMA, authors: reporters, since: pr.headDate});
  const failed = Object.entries(kit?.scenarios ?? {}).filter(([, result]) => result === 'FAIL').map(([id]) => id);
  if (!kit || !failed.length) refuse('no FAIL kit record at the candidate');
  if (!object(repro) || repro.schema !== 'hps-kit-repro/1' || !object(repro.scenarios) || !object(repro.not_rerun)
    || !Array.isArray(repro.logs) || !repro.logs.length || !repro.logs.every(nonempty)) refuse('malformed repro evidence');
  for (const key of ['candidate', 'service', 'lab']) if (!shaMatches(repro[key], kit[key])) refuse(`repro ${key} SHA differs from the kit record (prefixes need at least 8 characters)`);
  for (const id of failed) if (repro.scenarios[id] !== 'PASS' && !nonempty(repro.not_rerun[id])) refuse(`FAIL scenario ${id} is not covered by the repro`);
  for (const [id, reason] of Object.entries(repro.not_rerun)) if (!nonempty(reason)) refuse(`not_rerun ${id} needs a non-empty reason`);
  if (!Array.isArray(cases)) refuse('candidate casebook was not read');
  const p0 = p0CaseIds(cases);
  const baseline = casebookEvidence({...pr, p0, approvers});
  if (baseline.summary.fail_ids.length) refuse(`P0 FAIL at the head: ${baseline.summary.fail_ids.join(', ')}`);
  const {latest} = runRows(pr);
  const waives = {blocked: p0.filter(id => latest.get(id) === 'BLOCKED'), not_run: p0.filter(id => !latest.has(id))};
  const summary = [
    `Decided by ${decision.user}: ${decisionUrl}`, `Decision: ${value.reason}`,
    `PR #${pr.number} head ${pr.head}; candidate ${candidate}.`,
    waives.not_run.length ? `Casebook P0 was not run: ${waives.not_run.join(', ')}.` : 'No casebook P0 is NOT_RUN.',
    waives.blocked.length ? `Casebook P0 BLOCKED: ${waives.blocked.join(', ')}.` : 'No casebook P0 is BLOCKED.',
    `Kit result: FAIL (${failed.join(', ')}); ${kit._url}.`,
    `Repro SHAs: candidate ${repro.candidate}; service ${repro.service}; lab ${repro.lab}.`,
    `Repro results: ${Object.entries(repro.scenarios).map(([id, result]) => `${id}=${result}`).join(', ') || 'none'}.`,
    ...Object.entries(repro.not_rerun).map(([id, reason]) => `not_rerun ${id}: ${reason}`),
    `Logs: ${repro.logs.join(', ')}`,
  ].join('\n');
  const body = `Release manager override\n\n${summary}\n\n${fence({schema: OVERRIDE_SCHEMA, waives})}`;
  // Validate the exact body under its intended posting identity. Applying as a different
  // identity is refused below: attribution text cannot impersonate an authorized author.
  const check = casebookEvidence({...pr, p0, approvers, comments: [...pr.comments, {...decision, body}]});
  if (!check.ok || ((waives.blocked.length || waives.not_run.length) && check.path !== 'override')) refuse(`planned override rejected by casebook gate: ${check.reasons.join('; ')}`);
  const sameIdentity = identity === decision.user;
  const lines = sameIdentity ? [] : [`approval needed by ${decision.user} at ${pr.head}`];
  const open = blockers.filter(i => i.state === 'open');
  const referencesKit = i => {
    const text = `${i.title ?? ''}\n${i.body ?? ''}`;
    const shas = text.match(/\b[0-9a-f]{8,40}\b/g) ?? [];
    // The kit's own blocker names the Service and Lab it ran, not the candidate (hypeproof-service#655, 2026-12-11).
    const ranOn = shas.some(sha => shaMatches(sha, kit.service)) && shas.some(sha => shaMatches(sha, kit.lab));
    return ranOn || shas.some(sha => shaMatches(sha, candidate)) || [kit._url, kit.run_url, kit.run].some(url => nonempty(url) && text.includes(url));
  };
  const service = open.filter(i => i.repo === SERVICE_REPO && (i.labels ?? []).some(l => (l.name ?? l) === BLOCKER_LABEL) && referencesKit(i));
  const stop = open.filter(i => i.repo === repo && (i.title === `Auto-release stopped: ${version}` || i.title.startsWith(`Auto-release stopped: ${version} `)));
  const closeAction = (kind, issues) => {
    const targets = issues.map(i => {
      const reasons = kind === 'auto-stop' ? /\(([^)]+)\)$/.exec(i.title)?.[1].split(',').map(s => s.trim()) ?? [] : ['blackbox-kit'];
      const resolutions = {
        'blackbox-kit': 'FAIL retained; owner authorizes release using the repro PASS and not_rerun evidence above.',
        casebook: 'P0 FAIL absent; exact BLOCKED/NOT_RUN cases are covered by the owner override.',
        blockers: 'Matching Service blockers are closed in step 1; this auto-stop record closes in step 4. Other blockers still gate promotion.',
      };
      return {repo: i.repo, number: i.number, body: `${summary}\n\nStop record: ${i.title}\n${reasons.map(reason => `${reason}: ${resolutions[reason] ?? `Owner decision: ${value.reason}. This tool does not waive this promotion gate.`}`).join('\n')}\nApproval is required at ${pr.head}; existing promotion gates still apply.`};
    });
    return {kind, skip: !targets.length, targets, commands: targets.map(i => ['issue', 'close', String(i.number), '--repo', i.repo, '--comment', i.body])};
  };
  const actions = [closeAction('service-blockers', service),
    {kind: 'approval', target: `${repo}#${pr.number} at ${pr.head}`, skip: !sameIdentity,
      // The REST review endpoint pins commit_id; gh pr review does not offer that option.
      commands: [['api', '--method', 'POST', `repos/${repo}/pulls/${pr.number}/reviews`, '-f', 'event=APPROVE', '-f', `commit_id=${pr.head}`, '-f', `body=${summary}`]]},
    {kind: 'override', target: `${repo}#${pr.number}`, body, commands: [['pr', 'comment', String(pr.number), '--repo', repo, '--body', body]]},
    closeAction('auto-stop', stop),
    {kind: 'dispatch', target: `${repo}:release-promote.yml`, inputs: {pr: String(pr.number)}, skip: !sameIdentity,
      commands: [['workflow', 'run', 'release-promote.yml', '--repo', repo, '-f', `pr=${pr.number}`]]}];
  return {repo, number: pr.number, head: pr.head, decisionUrl, decisionBody: decision.body, author: decision.user, sameIdentity, actions, lines, waives};
}

// No I/O in dry run except the supplied printer. Stop on the first failed command;
// log each completed mutation, including partial completion within a multi-issue step.
export function execute(planned, {apply = false, gh = ghCommand, say = console.log} = {}) {
  for (const [index, action] of planned.actions.entries()) {
    say(`${index + 1}. ${action.kind}${action.skip ? ' — skip (none open or approval needed)' : ''}`);
    say(JSON.stringify(action, null, 2));
  }
  planned.lines.forEach(say);
  if (!apply) return;
  if (!planned.sameIdentity) refuse(planned.lines[0]);
  const done = [];
  try {
    for (const action of planned.actions) {
      if (action.skip) continue;
      for (const command of action.commands) {
        gh(command); done.push(`${action.kind}: ${command.slice(0, 3).join(' ')}`);
        say(`Done: ${done.at(-1)}`);
      }
    }
  } catch (error) {
    say(`Stopped; completed: ${done.join('; ') || 'none'}`);
    throw error;
  }
}

function ghCommand(args) {
  return execFileSync('gh', args, {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20});
}

// Read-only GitHub adapter. Paginate all lists; use the candidate's own casebook.
export async function gather({number, repo = DEFAULT_REPO, decisionUrl, repro}, gh = ghCommand) {
  const {branchVersion, recordedRcTag} = await import('./promote.mjs');
  decisionLocation(decisionUrl, repo, number);
  const api = endpoint => JSON.parse(gh(['api', endpoint]));
  const pages = endpoint => JSON.parse(gh(['api', '--paginate', '--slurp', endpoint])).flat();
  const p = api(`repos/${repo}/pulls/${number}`);
  if (p.state !== 'open' || p.base.ref !== 'main' || !p.labels.some(l => l.name === 'release')) refuse('expected an open release PR targeting main');
  const c = api(`repos/${repo}/commits/${p.head.sha}`);
  const version = branchVersion(p.head.ref);
  if (!version || c.parents.length !== 1 || c.files.length !== 1 || c.files[0].filename !== `releases/${version}.md`
    || !recordedRcTag(c.commit.message, version)) refuse('release head is not a candidate plus its release record');
  const candidate = c.parents[0].sha;
  const comments = pages(`repos/${repo}/issues/${number}/comments?per_page=100`).map(c => ({user: c.user.login, association: c.author_association, created_at: c.created_at, body: c.body, url: c.html_url}));
  const reviews = pages(`repos/${repo}/pulls/${number}/reviews?per_page=100`).map(r => ({user: r.user.login, state: r.state, commit: r.commit_id}));
  const writers = [];
  for (const login of new Set(reviews.map(r => r.user))) {
    if (['admin', 'write'].includes(api(`repos/${repo}/collaborators/${login}/permission`).permission)) writers.push(login);
  }
  const file = api(`repos/${repo}/contents/${CASEBOOK}?ref=${candidate}`);
  const cases = parseYaml(Buffer.from(file.content, 'base64').toString('utf8'), CASEBOOK)?.cases;
  // Read policy remotely: a sparse checkout must not silently lose the bot author list.
  const policyFile = api(`repos/${repo}/contents/config/release-auto.json?ref=${p.base.sha}`);
  const policy = JSON.parse(Buffer.from(policyFile.content, 'base64').toString('utf8'));
  const blockers = [];
  for (const blockerRepo of new Set([SERVICE_REPO, repo])) {
    const label = blockerRepo === SERVICE_REPO ? `&labels=${BLOCKER_LABEL}` : '';
    blockers.push(...pages(`repos/${blockerRepo}/issues?state=open${label}&per_page=100`).filter(i => !i.pull_request).map(i => ({...i, repo: blockerRepo})));
  }
  return {repo, decisionUrl, repro, identity: api('user').login, candidate, cases, writers, blockers,
    reporters: policy.evidenceReporters ?? autoSetting().reporters, releaseApprovers: policy.releaseApprovers ?? [],
    pr: {number, head: p.head.sha, headRef: p.head.ref, headDate: c.commit.committer.date, comments, reviews}};
}

async function main() {
  const {values} = parseArgs({options: {pr: {type: 'string'}, decision: {type: 'string'}, repro: {type: 'string'}, repo: {type: 'string', default: DEFAULT_REPO}, apply: {type: 'boolean'}, help: {type: 'boolean'}}});
  if (values.help) { console.log(HELP); return; }
  if (!values.decision) refuse('no decision: --decision is required');
  if (!/^[1-9]\d*$/.test(values.pr ?? '') || !values.repro || !/^[\w.-]+\/[\w.-]+$/.test(values.repo)) refuse(HELP.split('\n')[0]);
  const input = {number: Number(values.pr), repo: values.repo, decisionUrl: values.decision, repro: JSON.parse(fs.readFileSync(values.repro, 'utf8'))};
  let planned = plan(await gather(input));
  if (values.apply) {
    // Re-read decision, head and evidence immediately before any mutation. No stale
    // authorization is carried from a previous dry run or a changed PR head.
    const fresh = plan(await gather(input));
    if (JSON.stringify(fresh) !== JSON.stringify(planned)) refuse('release inputs changed during planning; rerun for the current head');
    planned = fresh;
  }
  const guardedGh = args => {
    const current = JSON.parse(ghCommand(['api', `repos/${planned.repo}/pulls/${planned.number}`]));
    const id = decisionLocation(planned.decisionUrl, planned.repo, planned.number);
    const decision = JSON.parse(ghCommand(['api', `repos/${planned.repo}/issues/comments/${id}`]));
    if (current.state !== 'open' || current.head.sha !== planned.head || decision.user.login !== planned.author
      || decision.body !== planned.decisionBody) refuse('head or owner decision changed; stopped before the next action');
    return ghCommand(args);
  };
  execute(planned, {apply: values.apply, gh: guardedGh});
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(); } catch (error) { console.error(`Refused: ${String(error.stderr || error.message).trim().replace(/\s*\n\s*/g, ' ')}`); process.exitCode = 1; }
}
