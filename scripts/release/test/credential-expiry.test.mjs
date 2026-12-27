// The expiry warning for the release cut's scoped credentials: scripts/release/credential-expiry.mjs (the checker),
// credential-issue.sh (the renewal issue), credential-alert.mjs (#alerts) and release-credential-expiry.yml.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {expiryOf, judge, report, WATCHED, WARN_DAYS} from '../credential-expiry.mjs';
import {message, post, webhookOf} from '../credential-alert.mjs';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const CHECKER = here('../credential-expiry.mjs'), ALERT = here('../credential-alert.mjs'), ISSUE = here('../credential-issue.sh');
const WORKFLOW = here('../../../.github/workflows/release-credential-expiry.yml');
const NOW = Date.UTC(2026, 11, 15, 0, 41) / 1000;
const DAY = 86400;
// The shape Service's issueIssuer mints: base64url(canonical JSON payload) "." base64url(HMAC). The signature here is
// made up; it is never checked.
const SIG = Buffer.from('not-a-real-signature-0123456789').toString('base64url');
const token = (payload, sig = SIG) => `${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${sig}`;
const issuer = (exp) => token({c: '__issuer__', exp, iat: exp - 60 * DAY, jti: 'jti-secret-looking-value', p: '__issuer__', role: 'issuer', scopes: [{cohort: 'canary-internal'}], u: 'release-canary', v: 2});
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'credential-expiry-'));

// ---- the checker ----

test('reads the exp claim without checking the signature, and nothing else', () => {
  assert.deepEqual(expiryOf(issuer(NOW + 3 * DAY)), {state: 'read', exp: NOW + 3 * DAY});
  assert.deepEqual(expiryOf(`  ${issuer(NOW)}\n`), {state: 'read', exp: NOW});
});

test('only a whole token with a sane integer expiry date is read; anything else is a state, never an exception', () => {
  for (const t of [undefined, null, '', '   ']) assert.equal(expiryOf(t).state, 'missing');
  const unreadable = {
    'one part': 'abc', 'three parts': `${issuer(NOW + 40 * DAY)}.${SIG}`, 'no signature': token({exp: NOW + 40 * DAY}, ''),
    'trailing dot': `${issuer(NOW + 40 * DAY)}.`, 'one-character signature': token({exp: NOW + 40 * DAY}, 'A'),
    'five-character signature': token({exp: NOW + 40 * DAY}, 'AAAAA'), 'payload of length 1 mod 4': `${Buffer.from(JSON.stringify({exp: NOW + 40 * DAY})).toString('base64url')}A.${SIG}`, 'no payload': `.${SIG}`, 'not base64url': `!!!.${SIG}`,
    'not JSON': `${Buffer.from('not json').toString('base64url')}.${SIG}`, 'JSON null': `${Buffer.from('null').toString('base64url')}.${SIG}`,
    'an array': token([1, 2]), 'no exp': token({u: 'x'}), 'exp text': token({exp: 'soon'}), 'exp text number': token({exp: String(NOW)}),
    'exp fraction': token({exp: NOW + 0.5}), 'exp 1e20': token({exp: 1e20}), 'exp negative': token({exp: -1}),
    'exp in milliseconds': token({exp: NOW * 1000}), 'exp before 2001': token({exp: 999_999_999}), 'exp after 2100': token({exp: 4_102_444_801}),
  };
  for (const [what, t] of Object.entries(unreadable)) assert.equal(expiryOf(t).state, 'unreadable', what);
});

test('one bad credential never hides the other: judge and report do not throw', () => {
  const r = report({HPS_CANARY_ISSUER: token({exp: 1e20}), HPS_ACCEPTANCE_ISSUER: issuer(NOW + 2 * DAY)}, NOW);
  assert.deepEqual(r.results.map((x) => x.status), ['soon', 'unreadable']);
  assert.equal(r.status, 'warn');
  for (const v of [42, {}, [], {trim() { throw new Error('boom'); }}]) assert.equal(judge('HPS_CANARY_ISSUER', v, NOW).status, 'missing');
  const thrown = judge('HPS_CANARY_ISSUER', 'secret-token-value', NOW, WARN_DAYS, () => { throw new Error('secret-token-value'); });
  assert.deepEqual([thrown.status, thrown.line], ['unreadable', 'HPS_CANARY_ISSUER (S4): cannot read its expiry date']);
});

test('ok, soon, expired: the warning starts seven days before', () => {
  assert.equal(WARN_DAYS, 7);
  const at = (days) => judge('HPS_CANARY_ISSUER', issuer(Math.round(NOW + days * DAY)), NOW).status;
  assert.equal(at(30), 'ok');
  assert.equal(at(7) , 'soon');
  assert.equal(judge('HPS_CANARY_ISSUER', issuer(NOW + 7 * DAY + 1), NOW).status, 'ok');
  assert.equal(at(0.2), 'soon');
  assert.equal(at(0), 'expired');
  assert.equal(at(-1), 'expired');
  assert.match(judge('HPS_CANARY_ISSUER', issuer(NOW - DAY), NOW).line, /^HPS_CANARY_ISSUER \(S4\): expired on 2026-12-14 00:41 UTC; S4 fails until it is renewed$/);
  assert.match(judge('HPS_ACCEPTANCE_ISSUER', issuer(NOW + 5.5 * DAY), NOW).line, /^HPS_ACCEPTANCE_ISSUER \(S3\): expires on 2026-12-20 12:41 UTC, in 5 day\(s\)$/);
  assert.match(judge('HPS_ACCEPTANCE_ISSUER', issuer(NOW + 40 * DAY), NOW).line, /: expires on 2027-01-24 00:41 UTC, more than 7 days away$/);
});

test('status is ok only when every watched credential is ok', () => {
  assert.deepEqual(Object.keys(WATCHED).sort(), ['HPS_ACCEPTANCE_ISSUER', 'HPS_CANARY_ISSUER']);
  const fine = {HPS_CANARY_ISSUER: issuer(NOW + 40 * DAY), HPS_ACCEPTANCE_ISSUER: issuer(NOW + 40 * DAY)};
  assert.equal(report(fine, NOW).status, 'ok');
  for (const bad of [issuer(NOW + 2 * DAY), issuer(NOW - DAY), '', 'garbage']) assert.equal(report({...fine, HPS_CANARY_ISSUER: bad}, NOW).status, 'warn', bad);
  assert.deepEqual(report({}, NOW).results.map((r) => r.status), ['missing', 'missing']);
});

function check(env) {
  const dir = tmp(), output = path.join(dir, 'output'), summary = path.join(dir, 'summary');
  const r = execFileSync(process.execPath, [CHECKER], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: {PATH: process.env.PATH, CREDENTIAL_EXPIRY_NOW: String(NOW), GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary, ...env}});
  return {stdout: r, output: fs.readFileSync(output, 'utf8'), summary: fs.readFileSync(summary, 'utf8')};
}

test('the checker warns and stays green, and prints names and dates only', () => {
  const canary = issuer(NOW - DAY), acceptance = issuer(NOW + 5 * DAY);
  const r = check({HPS_CANARY_ISSUER: canary, HPS_ACCEPTANCE_ISSUER: acceptance});
  assert.match(r.stdout, /^WARN HPS_ACCEPTANCE_ISSUER \(S3\): expires on 2026-12-20 00:41 UTC, in 5 day\(s\)$/m);
  assert.match(r.stdout, /^WARN HPS_CANARY_ISSUER \(S4\): expired on 2026-12-14 00:41 UTC/m);
  assert.match(r.output, /^status=warn$/m);
  assert.match(r.output, /^report<<CREDENTIAL_EXPIRY_EOF\n- HPS_ACCEPTANCE_ISSUER[^\n]*\n- HPS_CANARY_ISSUER[^\n]*\nCREDENTIAL_EXPIRY_EOF$/m);
  for (const text of [r.stdout, r.output, r.summary]) {
    for (const secret of [canary, acceptance, canary.split('.')[0], SIG, 'release-canary', 'canary-internal', 'jti-secret-looking-value']) {
      assert.ok(!text.includes(secret), `printed ${secret.slice(0, 12)}…`);
    }
  }
  const odd = check({HPS_CANARY_ISSUER: token({exp: 1e20}), HPS_ACCEPTANCE_ISSUER: ''});
  assert.match(odd.stdout, /HPS_CANARY_ISSUER \(S4\): cannot read its expiry date/);
  assert.match(odd.stdout, /HPS_ACCEPTANCE_ISSUER \(S3\): not set/);
  assert.match(odd.output, /^status=warn$/m);
  const fine = check({HPS_CANARY_ISSUER: issuer(NOW + 40 * DAY), HPS_ACCEPTANCE_ISSUER: issuer(NOW + 40 * DAY)});
  assert.match(fine.output, /^status=ok$/m);
  assert.doesNotMatch(fine.stdout, /WARN|Renew/);
  // A clock that is not a number, or is set but blank, would date every token wrongly: the run must fail instead.
  for (const clock of ['soon', '', '   ']) assert.throws(() => check({CREDENTIAL_EXPIRY_NOW: clock, HPS_CANARY_ISSUER: issuer(NOW - DAY), HPS_ACCEPTANCE_ISSUER: issuer(NOW - DAY)}), clock);
  // Not set: the real clock. A token that expired a day before now is expired, one 40 days ahead is ok.
  const real = Math.floor(Date.now() / 1000);
  const live = (env) => execFileSync(process.execPath, [CHECKER], {encoding: 'utf8', env: {PATH: process.env.PATH, ...env}});
  assert.match(live({HPS_CANARY_ISSUER: issuer(real - DAY), HPS_ACCEPTANCE_ISSUER: issuer(real + 40 * DAY)}), /^WARN HPS_CANARY_ISSUER \(S4\): expired on /m);
  assert.doesNotMatch(live({HPS_CANARY_ISSUER: issuer(real + 40 * DAY), HPS_ACCEPTANCE_ISSUER: issuer(real + 40 * DAY)}), /WARN/);
});

// ---- #alerts ----

const HOOK = 'https://discord.com/api/webhooks/123456/secret-webhook-token-value';

test('only a Discord webhook address is accepted', () => {
  for (const ok of [HOOK, 'https://discordapp.com/api/webhooks/1/x']) assert.ok(webhookOf(ok), ok);
  for (const bad of ['', 'not a url', 'http://discord.com/api/webhooks/1/x', 'https://discord.com.evil.example/api/webhooks/1/x',
    'https://evil.example/api/webhooks/1/x', 'https://discord.com/api/other/1/x', 'https://user:pw@discord.com/api/webhooks/1/x',
    'https://discord.com:8443/api/webhooks/1/x']) assert.equal(webhookOf(bad), null, bad);
});

test('the post refuses redirects, drops the body, and reports only a status', async () => {
  const calls = [];
  const fake = (status, fail = false) => async (url, init) => {
    calls.push({url: String(url), init});
    if (fail) throw new Error(`connect ECONNREFUSED ${url}`);
    return {status, body: {cancel: async () => { calls.at(-1).cancelled = true; }}};
  };
  assert.deepEqual(await post({webhook: HOOK, text: 'hi', fetchImpl: fake(204)}), {ok: true, note: 'HTTP 204'});
  const sent = calls.at(-1);
  assert.equal(sent.init.redirect, 'manual');
  assert.equal(sent.init.method, 'POST');
  assert.deepEqual(JSON.parse(sent.init.body), {content: 'hi', allowed_mentions: {parse: []}});
  assert.ok(sent.cancelled);
  assert.deepEqual(await post({webhook: HOOK, text: 'hi', fetchImpl: fake(301)}), {ok: false, note: 'HTTP 301'});
  assert.deepEqual(await post({webhook: HOOK, text: 'hi', fetchImpl: fake(500)}), {ok: false, note: 'HTTP 500'});
  assert.deepEqual(await post({webhook: HOOK, text: 'hi', fetchImpl: fake(0, true)}), {ok: false, note: 'the request to Discord did not complete'});
  assert.deepEqual(await post({webhook: '', text: 'hi', fetchImpl: fake(204)}), {ok: false, note: 'DISCORD_WEBHOOK_ALERTS is not set'});
  assert.deepEqual(await post({webhook: 'https://evil.example/api/webhooks/1/x', text: 'hi', fetchImpl: fake(204)}),
    {ok: false, note: 'DISCORD_WEBHOOK_ALERTS is not a Discord webhook address'});
  assert.equal(calls.length, 4);
  assert.equal(message('- a', 'run').startsWith('Studio release credentials need renewal:\n- a\nrun'), true);
  assert.ok(message('x'.repeat(5000), 'run').length <= 1900);
});

test('a missing or wrong webhook is a warning on the run, never a failure, and the address is never printed', () => {
  for (const webhook of ['', 'https://evil.example/api/webhooks/123/secret-webhook-token-value', 'not a url secret-webhook-token-value']) {
    const dir = tmp(), summary = path.join(dir, 'summary');
    const out = execFileSync(process.execPath, [ALERT], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
      env: {PATH: process.env.PATH, WEBHOOK: webhook, REPORT: '- a', RUN_URL: 'run', GITHUB_STEP_SUMMARY: summary}});
    assert.match(out, /^::warning::#alerts post failed: DISCORD_WEBHOOK_ALERTS is [^\n]*\. The run summary has the report\.$/m);
    assert.match(fs.readFileSync(summary, 'utf8'), /\*\*Warning:\*\* the #alerts post failed/);
    assert.ok(!out.includes('secret-webhook-token-value') && !fs.readFileSync(summary, 'utf8').includes('secret-webhook-token-value'));
  }
});

// ---- the renewal issue ----

const MARKER = '<!-- hps-release-credential-expiry -->';
const TITLE = 'Release credentials need renewal';
const ours = (number, extra = '') => ({number, user: {login: 'github-actions[bot]'}, title: TITLE, body: `${MARKER}\n2026-12-14${extra}`});

/** Runs the real credential-issue.sh with a stand-in gh: the open-issue list comes from `issues`, writes are logged. */
function keep(status, issues) {
  const dir = tmp(), log = path.join(dir, 'gh.log');
  fs.writeFileSync(path.join(dir, 'issues.json'), JSON.stringify(issues));
  fs.writeFileSync(path.join(dir, 'gh'), `#!/usr/bin/env bash
if [ "$1" = api ]; then q=""; while [ $# -gt 0 ]; do [ "$1" = --jq ] && q="$2"; shift; done; jq -r "$q" "${dir}/issues.json"; exit; fi
a="$*"; printf '%s\\n' "\${a//$'\\n'/ }" >> "${log}"
`);
  fs.chmodSync(path.join(dir, 'gh'), 0o755);
  const env = {PATH: `${dir}:${process.env.PATH}`, REPO: 'hypeproof/hypeproof-studio', REPORT: '- HPS_CANARY_ISSUER (S4): expired', RUN_URL: 'run-url'};
  if (status !== undefined) env.STATUS = status;
  const stdout = execFileSync('bash', [ISSUE], {encoding: 'utf8', env});
  return {stdout, calls: fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : []};
}

test('the issue: a warning comments on our issue, or opens one with the marker', () => {
  const others = [{number: 7, user: {login: 'jayleekr'}, title: TITLE, body: 'opened by a person'},
    {number: 8, user: {login: 'github-actions[bot]'}, title: TITLE, body: 'another workflow, no marker'},
    {number: 9, user: {login: 'github-actions[bot]'}, title: TITLE, body: `${MARKER} too late`, pull_request: {}}];
  const opened = keep('warn', others).calls;
  assert.equal(opened.length, 1);
  assert.match(opened[0], /^issue create --repo hypeproof\/hypeproof-studio --title Release credentials need renewal --body <!-- hps-release-credential-expiry -->\n?/);
  const commented = keep('warn', [...others, ours(21)]).calls;
  assert.deepEqual(commented.map((c) => c.split(' --body')[0]), ['issue comment 21 --repo hypeproof/hypeproof-studio']);
  const deduped = keep('warn', [ours(30), ours(21), ...others]).calls;
  assert.deepEqual(deduped.map((c) => c.split(' --')[0]), ['issue comment 21', 'issue close 30']);
  assert.match(deduped[1], /Duplicate of #21\./);
});

test('the issue: only an explicit ok closes it, and only ours', () => {
  const others = [{number: 7, user: {login: 'jayleekr'}, title: TITLE, body: `${MARKER} copied by a person`}];
  const closed = keep('ok', [ours(21), ours(30), ...others]).calls;
  assert.deepEqual(closed.map((c) => c.split(' --')[0]), ['issue close 21', 'issue close 30']);
  assert.deepEqual(keep('ok', others).calls, []);
  for (const status of [undefined, '', 'OK', 'true', 'ok\nwarn']) {
    const r = keep(status, [ours(21)]);
    assert.deepEqual(r.calls, [], String(status));
    assert.match(r.stdout, /^::warning::the credential check gave no result/m);
  }
});

// ---- the workflow ----

test('the workflow: default branch only, no checkout credential, secrets and outputs only through env', () => {
  const text = fs.readFileSync(WORKFLOW, 'utf8');
  assert.match(text, /cron: "41 0 \* \* \*"/);
  assert.match(text, /^ {4}if: github\.ref == format\('refs\/heads\/\{0\}', github\.event\.repository\.default_branch\)$/m);
  assert.match(text, /persist-credentials: false/);
  // The exact branch check is the first step, so no step with a secret runs before it.
  const steps = text.split('\n      - ').slice(1);
  assert.match(steps[0], /^name: Run only on main\n\s+run: \|\n\s+if \[ "\$GITHUB_REF" != "refs\/heads\/main" \]; then [^\n]*exit 1; fi/);
  assert.doesNotMatch(steps[0], /secrets\./);
  assert.match(text, /permissions:\n {2}contents: read\n {2}issues: write\n/);
  assert.doesNotMatch(text, /\bcurl\b/);
  // A secret or the report reaches a command only through an environment variable of its own step.
  const uses = text.split('\n').filter((l) => /\$\{\{[^}]*(secrets\.|outputs\.report)/.test(l));
  assert.deepEqual(uses.map((l) => l.trim().split(':')[0]), ['HPS_CANARY_ISSUER', 'HPS_ACCEPTANCE_ISSUER', 'REPORT', 'WEBHOOK', 'REPORT']);
  for (const line of uses) assert.match(line, /^\s+[A-Z_]+: \$\{\{ [^}]+ \}\}$/, `not an environment variable: ${line.trim()}`);
  // The alert runs every day while a warning stands, also when the issue step failed.
  assert.match(text, /if: \$\{\{ !cancelled\(\) && steps\.read\.outputs\.status == 'warn' \}\}\n\s+env:\n\s+WEBHOOK:/);
});
