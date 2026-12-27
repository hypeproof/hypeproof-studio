// launch() puts its page online: Network.emulateNetworkConditions with latency 1 (latency 0 leaves navigator.onLine false on a
// host with no network), sent on the page socket before launch() returns. Recorded by wrapping globalThis.WebSocket.
import assert from 'node:assert/strict';
import { findChromium, launch } from './lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER === '1') throw new Error('Chromium required');
  console.log('NOT RUN headless chromium online: no Chromium');
  process.exit(0);
}

const METHOD = 'Network.emulateNetworkConditions';
const WANT = { offline: false, latency: 1, downloadThroughput: -1, uploadThroughput: -1 };
// Calls the test runner may inject itself (a --import preload) carry this id; they are not what launch() sends.
const INJECTED_ID = 2147480001;

/** Why a recorded page socket does not satisfy the requirement, or null when it does. */
export function verdict(sockets) {
  if (sockets.length !== 1) return `expected exactly one page socket, saw ${sockets.length}`;
  const calls = sockets[0].sent.filter((c) => c.method === METHOD && c.id !== INJECTED_ID);
  if (calls.length === 0) return `${METHOD} was never sent on the page socket`;
  if (calls.length > 1) return `${METHOD} was sent ${calls.length} times, expected once`;
  const [c] = calls;
  if (c.params.offline !== false) return `offline is ${JSON.stringify(c.params.offline)}, expected false`;
  if (c.params.latency === 0) return 'latency is 0, which leaves navigator.onLine false on a host with no network';
  for (const k of Object.keys(WANT)) if (c.params[k] !== WANT[k]) return `${k} is ${JSON.stringify(c.params[k])}, expected ${WANT[k]}`;
  if (c.afterReturn) return `${METHOD} was sent after launch() returned`;
  return null;
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const call = (over = {}, afterReturn = false) => ({ id: 5, method: METHOD, params: { ...WANT, ...over }, afterReturn });

test('test_tc_0636_launch_sends_online_conditions_on_the_page_socket_before_returning', async () => {
  const Base = globalThis.WebSocket;
  const sockets = [];
  let returned = false;
  globalThis.WebSocket = class extends Base {
    constructor(url, ...rest) {
      super(url, ...rest);
      // Only the page socket: the /json/version browser-level sockets of other smokes are not recorded.
      if (!/\/devtools\/page\//.test(String(url))) return;
      const rec = { url: String(url), sent: [] };
      sockets.push(rec);
      const send = this.send.bind(this);
      this.send = (data) => {
        try { const m = JSON.parse(String(data)); rec.sent.push({ id: m.id, method: m.method, params: m.params, afterReturn: returned }); } catch { /* not JSON */ }
        return send(data);
      };
    }
  };
  let b;
  try {
    b = await launch(bin);
    returned = true;
    assert.equal(verdict(sockets), null, String(verdict(sockets)));
    assert.equal(await b.evaluate('navigator.onLine'), true, 'navigator.onLine');
  } finally {
    globalThis.WebSocket = Base;
    if (b) await b.close();
  }
  assert.equal(globalThis.WebSocket, Base, 'globalThis.WebSocket restored');
});

test('test_tc_0637_verdict_fails_a_missing_call', () => {
  assert.match(verdict([{ sent: [] }]), /never sent/);
  assert.match(verdict([]), /exactly one page socket/);
});
test('test_tc_0637_verdict_fails_offline_true', () => {
  assert.match(verdict([{ sent: [call({ offline: true })] }]), /offline/);
});
test('test_tc_0637_verdict_fails_latency_zero', () => {
  assert.match(verdict([{ sent: [call({ latency: 0 })] }]), /latency is 0/);
});
test('test_tc_0637_verdict_fails_throughput_not_minus_one', () => {
  assert.match(verdict([{ sent: [call({ downloadThroughput: 0 })] }]), /downloadThroughput/);
  assert.match(verdict([{ sent: [call({ uploadThroughput: 100 })] }]), /uploadThroughput/);
});
test('test_tc_0637_verdict_fails_a_call_sent_after_launch_returned', () => {
  assert.match(verdict([{ sent: [call({}, true)] }]), /after launch\(\) returned/);
});
test('test_tc_0637_verdict_fails_a_repeated_call_and_passes_a_valid_one', () => {
  assert.match(verdict([{ sent: [call(), call()] }]), /twice|2 times/);
  assert.equal(verdict([{ sent: [call()] }]), null);
  assert.equal(verdict([{ sent: [{ ...call(), id: INJECTED_ID, params: { ...WANT, latency: 0 } }, call()] }]), null);
});

for (const [name, fn] of tests) {
  await fn();
  console.log(`PASS ${name}`);
}
