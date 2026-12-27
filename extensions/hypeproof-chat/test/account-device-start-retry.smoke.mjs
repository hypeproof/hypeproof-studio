// hypeproof-studio#4932: a Dev build's return_uri (per-install scheme) is refused by the production
// Service with `invalid_return_uri`. start() then retries /auth/device/start once without return_uri and
// continues the normal device flow with no browser-return record. Real AccountSession, synthetic Service.
// Smoke items: (1) one retry, then sign-in by polling; (2) other errors do not retry; (3) a retry that
// also fails does not retry again; (4) a start without return_uri does not retry; (5) negative control,
// run by hand: removing the retry makes item (1) fail (see the PR body for the measured result).
//
// Run: node --experimental-strip-types test/account-device-start-retry.smoke.mjs
import assert from 'node:assert/strict';
import { AccountSession } from '../src/accountSession.ts';

const SERVICE = 'http://127.0.0.1:8794/v1', SITE = 'http://localhost:3194';
const DEV_SCHEME = 'hypeproof-studio-dev-9f3a2c';
const GENERIC = '계정에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.';
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const DEVICE = { device_code: 'device-code-1', user_code: 'HPDX-4K7Q', verification_uri_complete: SITE + '/studio/connect?code=HPDX-4K7Q', expires_in: 600, interval: 3 };

// `startReply(index, hasReturnUri)` decides each /auth/device/start answer; `poll` decides device polls.
function harness({ startReply, withReturn = true }) {
  const world = { starts: [], polls: 0, poll: 'approved', state: undefined, logs: [] };
  const store = new Map();
  const secrets = { get: async k => store.get(k), store: async (k, v) => { store.set(k, v); }, delete: async k => { store.delete(k); } };
  const fetch = async (url, init = {}) => {
    const u = new URL(url);
    if (u.pathname.endsWith('/auth/device/start')) {
      const body = JSON.parse(init.body);
      const index = world.starts.length;
      world.starts.push({ hasReturnUri: 'return_uri' in body, returnUri: body.return_uri });
      return startReply(index, 'return_uri' in body);
    }
    if (u.pathname.endsWith('/auth/device/poll')) {
      world.polls += 1;
      if (world.poll === 'pending') return reply(202, { status: 'pending' });
      return reply(200, { access_token: 'account-access-token', refresh_token: 'account-refresh-token', session_id: 'session-one', expires_in: 3600 });
    }
    if (u.pathname.endsWith('/me')) return reply(200, { account: { id: 'account-one', email: 'buyer@example.test', display_name: '테스트 고객' } });
    if (u.pathname.endsWith('/me/passes')) return reply(200, { passes: [] });
    throw new Error('Unexpected request ' + u.pathname);
  };
  const client = new AccountSession({
    service: SERVICE, site: SITE, secrets, label: 'Test Studio', fetch, now: () => 1_000_000,
    openBrowser: async () => true,
    ...(withReturn ? { createReturnUri: async (state) => { world.state = state; return `${DEV_SCHEME}://hypeproof.hypeproof-chat/account-return?state=${state}`; } } : {}),
  });
  return { world, client };
}

const quiet = async (fn) => {
  const original = { log: console.log, warn: console.warn, error: console.error, info: console.info };
  const logs = [];
  for (const k of Object.keys(original)) console[k] = (...a) => logs.push(a.map(String).join(' '));
  try { return { value: await fn(), logs }; } finally { Object.assign(console, original); }
};

// (1) invalid_return_uri with return_uri sent -> exactly one retry without return_uri -> sign-in by polling.
{
  const { world, client } = harness({
    startReply: (index, hasReturn) => (index === 0 && hasReturn ? reply(400, { error: 'invalid_return_uri' }) : reply(200, DEVICE)),
  });
  const { logs } = await quiet(async () => {
    await client.start();
    assert.equal(client.view().status, 'waiting', 'the retried start opens a device sign-in');
    await client.poll();
  });
  assert.equal(world.starts.length, 2, 'exactly one retry');
  assert.equal(world.starts[0].hasReturnUri, true, 'the first start sends return_uri');
  assert.equal(world.starts[1].hasReturnUri, false, 'the retry sends no return_uri');
  assert.equal(client.view().status, 'signedIn', 'device polling signs in after the retry');
  assert.equal(await client.browserReturned(world.state), false, 'no browser-return record was kept for the retried sign-in');
  assert.ok(!logs.join('\n').includes(world.state), 'the state value is not logged');
  client.dispose();
}

// (2) Other errors: no retry, the same message as today.
for (const [status, code] of [[429, 'slow_down'], [500, 'internal'], [400, 'invalid_body']]) {
  const { world, client } = harness({ startReply: () => reply(status, { error: code }) });
  await quiet(() => client.start());
  assert.equal(world.starts.length, 1, `${code}: no retry`);
  assert.equal(world.starts[0].hasReturnUri, true);
  assert.equal(client.view().status, 'signedOut');
  assert.equal(client.view().message, GENERIC, `${code}: the current message`);
  client.dispose();
}

// (3) invalid_return_uri on the retry itself: a second retry never runs.
{
  const { world, client } = harness({ startReply: () => reply(400, { error: 'invalid_return_uri' }) });
  await quiet(() => client.start());
  assert.equal(world.starts.length, 2, 'one retry only');
  assert.equal(world.starts[1].hasReturnUri, false);
  assert.equal(client.view().status, 'signedOut');
  assert.equal(client.view().message, GENERIC);
  client.dispose();
}

// (4) A start without return_uri that fails with invalid_return_uri: no retry.
{
  const { world, client } = harness({ withReturn: false, startReply: () => reply(400, { error: 'invalid_return_uri' }) });
  await quiet(() => client.start());
  assert.equal(world.starts.length, 1, 'no retry without a return_uri');
  assert.equal(world.starts[0].hasReturnUri, false);
  assert.equal(client.view().status, 'signedOut');
  client.dispose();
}

// (5) The user cancels while the first call is in flight: no retry goes out.
// Control (run by hand): removing the generation check makes this item fail (two starts).
{
  const { world, client } = harness({
    startReply: (index, hasReturn) => {
      if (index === 0 && hasReturn) { client.cancel(); return reply(400, { error: 'invalid_return_uri' }); }
      return reply(200, DEVICE);
    },
  });
  await quiet(() => client.start());
  assert.equal(world.starts.length, 1, 'a cancelled sign-in sends no retry');
  assert.equal(client.view().status, 'signedOut');
  client.dispose();
}

// (6) A network failure (fetch rejects) is not invalid_return_uri: no retry.
{
  const { world, client } = harness({
    startReply: () => { throw new TypeError('fetch failed (synthetic)'); },
  });
  await quiet(() => client.start());
  assert.equal(world.starts.length, 1, 'a network error does not retry');
  assert.equal(world.starts[0].hasReturnUri, true);
  assert.equal(client.view().status, 'signedOut');
  assert.equal(client.view().message, GENERIC, 'network error shows the current message');
  client.dispose();
}

console.log('PASS account device start retry: one retry on invalid_return_uri, no retry on other errors, no second retry, no retry without return_uri, no retry after cancel, no retry on network error');
