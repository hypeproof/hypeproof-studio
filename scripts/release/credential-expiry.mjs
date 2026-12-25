#!/usr/bin/env node
// Expiry warning for the release cut's scoped credentials (control decision G5, 2026-12-15).
//
// WHY
//   The daily release cut's smoke checks S3 and S4 sign in with issuer tokens that Service's
//   worker/scripts/issue-issuer-token.ts mints with a 60-day life unless told otherwise. HPS_CANARY_ISSUER was set on
//   2026-10-15 and ran out on 2026-12-14: the cut of 2026-12-15 failed S4 with HTTP 401, and nothing had said it was
//   coming. HPS_ACCEPTANCE_ISSUER, set on 2026-10-21, runs out the same way.
//
// WHAT
//   Reads the `exp` claim of each credential WITHOUT checking its signature (only Service can) and says, by name and
//   date only, which ones expire within WARN_DAYS, have expired, are missing or cannot be read. A credential that cannot
//   be read is a warning, not a failure: the workflow stays green and asks for a look. The token itself, and anything
//   in it besides `exp`, is never printed: Studio is public.
//
//   HPS_CANARY_ISSUER=… HPS_ACCEPTANCE_ISSUER=… node scripts/release/credential-expiry.mjs
//   # prints one line per credential; writes status=ok|warn and report= to $GITHUB_OUTPUT when set
//   # CREDENTIAL_EXPIRY_NOW=<unix seconds> fixes the clock (tests)
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';

// The credential and the smoke check that needs it (docs/dev/06-release-process.md).
export const WATCHED = {HPS_ACCEPTANCE_ISSUER: 'S3', HPS_CANARY_ISSUER: 'S4'};
export const WARN_DAYS = 7;
const DAY = 86400;
// An expiry date outside these bounds is not a date this token could carry (2001-09-09 .. 2100-01-01, unix seconds).
const EXP_MIN = 1_000_000_000, EXP_MAX = 4_102_444_800;
const B64URL = /^[A-Za-z0-9_-]+$/;

/**
 * The `exp` claim (unix seconds) of a token `base64url(payload).base64url(signature)`, read without checking the
 * signature. The result never holds the token or any other claim.
 */
export function expiryOf(token) {
  if (typeof token !== 'string' || token.trim() === '') return {state: 'missing'};
  // Service's form: base64url(payload) "." base64url(signature). Both parts must be there; the signature is not checked.
  const parts = token.trim().split('.');
  // A base64url part of length 1 mod 4 cannot encode any bytes.
  if (parts.length !== 2 || !parts.every((x) => B64URL.test(x) && x.length % 4 !== 1)) return {state: 'unreadable', why: 'it is not a payload and a signature'};
  let payload;
  try {
    payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
  } catch {
    return {state: 'unreadable', why: 'its payload is not JSON'};
  }
  const exp = payload?.exp;
  if (!Number.isInteger(exp) || exp < EXP_MIN || exp > EXP_MAX) return {state: 'unreadable', why: 'it has no usable expiry date'};
  return {state: 'read', exp};
}

/**
 * One credential: ok, soon (within warnDays), expired, missing or unreadable. Never throws: one bad value must not hide
 * the others. `read` is the reader, replaceable only so that a test can make it throw.
 */
export function judge(name, token, now, warnDays = WARN_DAYS, read = expiryOf) {
  const check = WATCHED[name] ?? '?';
  try {
    return judged(name, check, read(token), now, warnDays);
  } catch {
    return {name, check, status: 'unreadable', line: `${name} (${check}): cannot read its expiry date`};
  }
}

function judged(name, check, read, now, warnDays) {
  if (read.state === 'missing') return {name, check, status: 'missing', line: `${name} (${check}): not set, so ${check} does not run`};
  if (read.state === 'unreadable') return {name, check, status: 'unreadable', line: `${name} (${check}): cannot read its expiry date, because ${read.why}`};
  const date = new Date(read.exp * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  const days = (read.exp - now) / DAY;
  if (days <= 0) return {name, check, status: 'expired', exp: read.exp, line: `${name} (${check}): expired on ${date}; ${check} fails until it is renewed`};
  const left = days < 1 ? 'less than a day' : `${Math.floor(days)} day(s)`;
  if (days <= warnDays) return {name, check, status: 'soon', exp: read.exp, line: `${name} (${check}): expires on ${date}, in ${left}`};
  return {name, check, status: 'ok', exp: read.exp, line: `${name} (${check}): expires on ${date}, more than ${warnDays} days away`};
}

/** Every watched credential. status: ok only when every one is ok, else warn. */
export function report(env, now, warnDays = WARN_DAYS) {
  const results = Object.keys(WATCHED).map((name) => judge(name, env[name], now, warnDays));
  return {results, status: results.every((r) => r.status === 'ok') ? 'ok' : 'warn'};
}

function main() {
  // The real clock, unless a test sets CREDENTIAL_EXPIRY_NOW. A set but blank value is an error, not the year 1970.
  const raw = process.env.CREDENTIAL_EXPIRY_NOW;
  const now = raw === undefined ? Math.floor(Date.now() / 1000) : raw.trim() === '' ? NaN : Number(raw);
  if (!Number.isFinite(now)) throw new Error('CREDENTIAL_EXPIRY_NOW is not a number of seconds');
  const r = report(process.env, now);
  for (const x of r.results) console.log(`${x.status === 'ok' ? 'OK  ' : 'WARN'} ${x.line}`);
  if (r.status === 'warn') console.log(`Renew with Service's worker/scripts/issue-issuer-token.ts (it needs the production signing secret), then gh secret set <name> --repo hypeproof/hypeproof-studio.`);
  const text = r.results.map((x) => `- ${x.line}`).join('\n');
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `status=${r.status}\nreport<<CREDENTIAL_EXPIRY_EOF\n${text}\nCREDENTIAL_EXPIRY_EOF\n`);
  }
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Release credentials\n\n${text}\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) main();
