// #4936 — the account state the seat decisions read (AccountSession.accountSettled) and the seat for one refresh
// (decideSeatForRefresh). Real AccountSession, a fake Service through `fetch`, and a fake secret store.
// Exact refusal codes only: a forbidden or unrecognised answer is unknown, and a near-miss code is not a sign-out.
import assert from 'node:assert/strict';
import { AccountSession, ACCOUNT_SECRET_KEY } from '../src/accountSession.ts';
import { seatAccountStatus, decideSeatForRefresh, instructorOpenVerdict, OPEN_WHOAMI_UNKNOWN_SENTENCE } from '../src/instructorSeatChoice.ts';
import { ISSUER_TOKEN_KEY } from '../src/mintStudentTokenHelpers.ts';

const SERVICE = 'https://svc.test/v1';
const SITE = 'https://site.test';
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const storedBundle = () => JSON.stringify({ service: SERVICE, accessToken: 'synthetic-access', refreshToken: 'synthetic-refresh', expiresAt: Date.now() + 3600_000, sessionId: 'session-one' });
const ME_OK = { account: { id: 'acct-1', email: 'x@test.invalid', display_name: 'x', status: 'active' }, session_id: 'session-one' };

let passed = 0;
let failed = 0;
async function t(name, fn) {
  try { await fn(); passed++; console.log(`  ok   ${name}`); }
  catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
}

// One refresh of the account view against a fake Service that answers /me with `me` and /me/passes with an empty list.
async function refresh({ bundle = true, me }) {
  const store = new Map(bundle ? [[ACCOUNT_SECRET_KEY, storedBundle()]] : []);
  const secrets = { get: async (k) => store.get(k), store: async (k, v) => { store.set(k, v); }, delete: async (k) => { store.delete(k); } };
  const fetch = async (url) => {
    if (String(url).endsWith('/me/passes')) return reply(200, { passes: [] });
    if (String(url).endsWith('/me')) {
      if (me instanceof Error) throw me;
      return me;
    }
    return reply(404, { error: 'not_found' });
  };
  const session = new AccountSession({ service: SERVICE, site: SITE, secrets, label: 'test', openBrowser: async () => true, fetch });
  await session.refreshView();
  return { session, store };
}
const status = (session) => seatAccountStatus({ settled: session.accountSettled(), signedIn: session.view().status === 'signedIn', accountId: session.view().account?.id });

await t('A1 a network failure is unknown (not settled), and the stored session stays', async () => {
  const { session, store } = await refresh({ me: new TypeError('network down') });
  assert.equal(session.accountSettled(), false);
  assert.equal(status(session).kind, 'unknown');
  assert.notEqual(store.get(ACCOUNT_SECRET_KEY), undefined, 'the session is not forgotten on a network failure');
});

await t('A2 a refused session (401 unauthorized) is signed out for sure (settled)', async () => {
  const { session, store } = await refresh({ me: reply(401, { error: 'unauthorized' }) });
  assert.equal(session.accountSettled(), true);
  assert.equal(status(session).kind, 'signedOut');
  assert.equal(store.get(ACCOUNT_SECRET_KEY), undefined, 'the refused session is forgotten');
});

await t('A3 no stored session is signed out for sure (settled)', async () => {
  const { session } = await refresh({ bundle: false, me: reply(200, ME_OK) });
  assert.equal(session.accountSettled(), true);
  assert.equal(status(session).kind, 'signedOut');
});

await t('A4 a 403 with a forbidden code is unknown, not a sign-out', async () => {
  const { session, store } = await refresh({ me: reply(403, { error: 'forbidden' }) });
  assert.equal(session.accountSettled(), false);
  assert.equal(status(session).kind, 'unknown');
  assert.notEqual(store.get(ACCOUNT_SECRET_KEY), undefined);
});

await t('A5 a 403 without a body code (http_403) is unknown', async () => {
  const { session } = await refresh({ me: reply(403, {}) });
  assert.equal(status(session).kind, 'unknown');
});

await t('A6 near-miss codes are not sign-outs: unauthorized_x and forbidden_x are unknown (exact match only)', async () => {
  for (const code of ['unauthorized_x', 'forbidden_x', 'x_unauthorized']) {
    const { session, store } = await refresh({ me: reply(401, { error: code }) });
    assert.equal(status(session).kind, 'unknown', `${code} must not sign out`);
    assert.notEqual(store.get(ACCOUNT_SECRET_KEY), undefined, `${code} keeps the stored session`);
  }
});

await t('A7 a successful /me is signed in with the account id, settled', async () => {
  const { session } = await refresh({ me: reply(200, ME_OK) });
  assert.equal(session.accountSettled(), true);
  assert.deepEqual(status(session), { kind: 'signedIn', accountId: 'acct-1' });
});

// ── the seat for one refresh: an unknown state runs nothing (no whoami, no write) ──
await t('D1 unknown: the learner seat, no whoami, no writes, the stored issuer untouched, and the open notice reads the unknown sentence', async () => {
  const secretsStore = new Map([[ISSUER_TOKEN_KEY, 'synthetic-issuer']]);
  let writes = 0, whoami = 0, deletes = 0;
  const memento = { get: () => 'instructor-choice-unused', update: async () => { writes++; } };
  const secrets = { get: async (k) => secretsStore.get(k), store: async () => { writes++; }, delete: async () => { deletes++; } };
  const outcome = await decideSeatForRefresh({
    status: { kind: 'unknown' }, studentToken: 'synthetic-pass-token', studentProfileStatus: 'ok', rehearsalHeld: false, issuer: 'synthetic-issuer',
    memento, secrets,
    seat: {
      whoami: async () => { whoami++; return { ok: true, status: 'ok' }; },
      renew: async () => { throw new Error('no renewal while unknown'); },
      setChoice: async () => { writes++; },
      dropIssuer: async () => { throw new Error('no drop while unknown'); },
    },
  });
  assert.equal(whoami, 0, 'no whoami while unknown');
  assert.equal(writes, 0, 'no write while unknown');
  assert.equal(deletes, 0, 'no delete while unknown');
  assert.equal(secretsStore.get(ISSUER_TOKEN_KEY), 'synthetic-issuer', 'the stored issuer is untouched');
  assert.equal(outcome.panelMode, 'student');
  assert.equal(outcome.isInstructor, false);
  assert.equal(outcome.whoami, null);
  // 강사 모드 열기 while the state is unknown: the verdict is the unknown sentence, never silence
  const verdict = instructorOpenVerdict({ whoami: outcome.whoami, chalkActive: false });
  assert.deepEqual(verdict, { ok: false, sentence: OPEN_WHOAMI_UNKNOWN_SENTENCE });
});

await t('D2 signed in with the same account: the stored issuer is used (whoami runs)', async () => {
  const secretsStore = new Map([[ISSUER_TOKEN_KEY, 'synthetic-issuer']]);
  let whoami = 0;
  const outcome = await decideSeatForRefresh({
    status: { kind: 'signedIn', accountId: 'acct-1' }, studentToken: undefined, studentProfileStatus: null, rehearsalHeld: false, issuer: 'synthetic-issuer',
    memento: { get: () => undefined }, secrets: { get: async (k) => secretsStore.get(k), store: async () => {}, delete: async () => {} },
    seat: { whoami: async () => { whoami++; return { ok: true, status: 'ok' }; }, renew: async () => undefined, setChoice: async () => {}, dropIssuer: async () => {} },
  });
  assert.equal(whoami, 1);
  assert.equal(outcome.isInstructor, true);
});

await t('D1b unknown without a student token (the instructor panel would otherwise open): no whoami, the issuer is not used', async () => {
  let whoami = 0, writes = 0;
  const outcome = await decideSeatForRefresh({
    status: { kind: 'unknown' }, studentToken: undefined, studentProfileStatus: null, rehearsalHeld: false, issuer: 'synthetic-issuer',
    memento: { get: () => 'instructor' }, secrets: { get: async () => 'synthetic-issuer', store: async () => {}, delete: async () => { writes++; } },
    seat: { whoami: async () => { whoami++; return { ok: true, status: 'ok' }; }, renew: async () => undefined, setChoice: async () => { writes++; }, dropIssuer: async () => {} },
  });
  assert.equal(whoami, 0, 'no whoami while unknown, even with an issuer in the slot');
  assert.equal(writes, 0);
  assert.equal(outcome.issuer, undefined, 'the issuer is not used while unknown');
});

// Negative control for D1 and D1b (run by hand): treating unknown as signed in sends whoami, and they go red.
// Negative control for A6 (run by hand): a substring match on the refusal code sends unauthorized_x to sign-out, and A6 goes red.

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
