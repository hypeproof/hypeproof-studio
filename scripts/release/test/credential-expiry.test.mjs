// scripts/release/credential-expiry.mjs: the expiry warning for the release cut's scoped credentials.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {expiryOf, judge, report, WATCHED, WARN_DAYS} from '../credential-expiry.mjs';

const SCRIPT = fileURLToPath(new URL('../credential-expiry.mjs', import.meta.url));
const WORKFLOW = fileURLToPath(new URL('../../../.github/workflows/release-credential-expiry.yml', import.meta.url));
const NOW = Date.UTC(2026, 11, 15, 0, 41) / 1000;
const DAY = 86400;
// The shape Service's issueIssuer mints: base64url(canonical JSON payload) "." base64url(HMAC). The signature here is
// made up; it is never checked.
const token = (payload) => `${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${Buffer.from('not-a-real-signature-0123456789').toString('base64url')}`;
const issuer = (exp) => token({c: '__issuer__', exp, iat: exp - 60 * DAY, jti: 'jti-secret-looking-value', p: '__issuer__', role: 'issuer', scopes: [{cohort: 'canary-internal'}], u: 'release-canary', v: 2});

test('reads the exp claim without the signature, and nothing else', () => {
  assert.deepEqual(expiryOf(issuer(NOW + 3 * DAY)), {state: 'read', exp: NOW + 3 * DAY});
  assert.deepEqual(expiryOf(`  ${issuer(NOW)}\n`), {state: 'read', exp: NOW});
});

test('a missing or unreadable credential is a state, never an exception', () => {
  for (const t of [undefined, null, '', '   ']) assert.equal(expiryOf(t).state, 'missing');
  for (const t of ['abc', 'a.b.c', '!!!.sig', `${Buffer.from('not json').toString('base64url')}.sig`, token({u: 'x'}), token({exp: 'soon'}),
    token({exp: -1}), token({exp: null}), token([1, 2]), `${Buffer.from('null').toString('base64url')}.sig`]) {
    assert.equal(expiryOf(t).state, 'unreadable', String(t));
  }
});

test('ok, soon, expired: the warning starts seven days before', () => {
  assert.equal(WARN_DAYS, 7);
  const at = (days) => judge('HPS_CANARY_ISSUER', issuer(NOW + days * DAY), NOW).status;
  assert.equal(at(30), 'ok');
  assert.equal(at(7.01), 'ok');
  assert.equal(at(7), 'soon');
  assert.equal(at(0.2), 'soon');
  assert.equal(at(0), 'expired');
  assert.equal(at(-1), 'expired');
  assert.match(judge('HPS_CANARY_ISSUER', issuer(NOW - DAY), NOW).line, /^HPS_CANARY_ISSUER \(S4\): expired on 2026-12-14 00:41 UTC; S4 fails until it is renewed$/);
  assert.match(judge('HPS_ACCEPTANCE_ISSUER', issuer(NOW + 5.5 * DAY), NOW).line, /^HPS_ACCEPTANCE_ISSUER \(S3\): expires on 2026-12-20 12:41 UTC, in 5 day\(s\)$/);
});

test('every watched credential is reported; warn and blocking', () => {
  assert.deepEqual(Object.keys(WATCHED).sort(), ['HPS_ACCEPTANCE_ISSUER', 'HPS_CANARY_ISSUER']);
  const fine = {HPS_CANARY_ISSUER: issuer(NOW + 40 * DAY), HPS_ACCEPTANCE_ISSUER: issuer(NOW + 40 * DAY)};
  assert.deepEqual(report(fine, NOW).results.map((r) => r.status), ['ok', 'ok']);
  assert.equal(report(fine, NOW).warn, false);
  const soon = report({...fine, HPS_ACCEPTANCE_ISSUER: issuer(NOW + 2 * DAY)}, NOW);
  assert.deepEqual([soon.warn, soon.blocking], [true, false]);
  for (const bad of [issuer(NOW - DAY), '', 'garbage']) {
    const r = report({...fine, HPS_CANARY_ISSUER: bad}, NOW);
    assert.deepEqual([r.warn, r.blocking], [true, true], bad);
  }
  assert.deepEqual(report({}, NOW).results.map((r) => r.status), ['missing', 'missing']);
});

function run(env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'credential-expiry-'));
  const output = path.join(dir, 'output'), summary = path.join(dir, 'summary');
  const stdout = execFileSync(process.execPath, [SCRIPT], {encoding: 'utf8', env: {PATH: process.env.PATH, CREDENTIAL_EXPIRY_NOW: String(NOW), GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary, ...env}});
  return {stdout, output: fs.readFileSync(output, 'utf8'), summary: fs.readFileSync(summary, 'utf8')};
}

test('the command warns and stays green, and prints names and dates only', () => {
  const canary = issuer(NOW - DAY), acceptance = issuer(NOW + 5 * DAY);
  const r = run({HPS_CANARY_ISSUER: canary, HPS_ACCEPTANCE_ISSUER: acceptance});
  assert.match(r.stdout, /^WARN HPS_ACCEPTANCE_ISSUER \(S3\): expires on 2026-12-20 00:41 UTC, in 5 day\(s\)$/m);
  assert.match(r.stdout, /^WARN HPS_CANARY_ISSUER \(S4\): expired on 2026-12-14 00:41 UTC/m);
  assert.match(r.output, /^warn=true$/m);
  assert.match(r.output, /^blocking=true$/m);
  assert.match(r.output, /^report<<CREDENTIAL_EXPIRY_EOF\n- HPS_ACCEPTANCE_ISSUER[^\n]*\n- HPS_CANARY_ISSUER[^\n]*\nCREDENTIAL_EXPIRY_EOF$/m);
  for (const text of [r.stdout, r.output, r.summary]) {
    for (const secret of [canary, acceptance, canary.split('.')[0], canary.split('.')[1], 'release-canary', 'canary-internal', 'jti-secret-looking-value']) {
      assert.ok(!text.includes(secret), `printed ${secret.slice(0, 12)}…`);
    }
  }
  const unreadable = run({HPS_CANARY_ISSUER: 'abc.def.ghi', HPS_ACCEPTANCE_ISSUER: ''});
  assert.match(unreadable.stdout, /cannot read its expiry date/);
  assert.match(unreadable.stdout, /HPS_ACCEPTANCE_ISSUER \(S3\): not set/);
  assert.ok(!unreadable.stdout.includes('abc.def.ghi'));
  const fine = run({HPS_CANARY_ISSUER: issuer(NOW + 40 * DAY), HPS_ACCEPTANCE_ISSUER: issuer(NOW + 40 * DAY)});
  assert.match(fine.output, /^warn=false$/m);
  assert.doesNotMatch(fine.stdout, /WARN|Renew/);
});

test('the workflow hands the credentials only to the reading step and never puts them in a command line', () => {
  const text = fs.readFileSync(WORKFLOW, 'utf8');
  assert.match(text, /cron: "41 0 \* \* \*"/);
  assert.equal(text.match(/secrets\.HPS_CANARY_ISSUER/g)?.length, 1);
  assert.equal(text.match(/secrets\.HPS_ACCEPTANCE_ISSUER/g)?.length, 1);
  // A credential or the report reaches a command only through an environment variable, never pasted into the script.
  const uses = text.split('\n').filter((l) => /\$\{\{[^}]*(secrets\.HPS_|outputs\.report)/.test(l));
  assert.equal(uses.length, 4);
  for (const line of uses) assert.match(line, /^\s+[A-Z_]+: \$\{\{ [^}]+ \}\}$/, `not an environment variable: ${line.trim()}`);
  assert.match(text, /permissions:\n  contents: read\n  issues: write\n/);
});
