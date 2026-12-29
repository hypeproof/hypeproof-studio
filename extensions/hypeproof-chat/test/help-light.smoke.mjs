// The help light of a children's class, the seat's side (src/helpLight.ts), against a fake Service and a fake clock.
// The fake Service can answer late, the way its store does. Run: node --experimental-strip-types test/help-light.smoke.mjs
import assert from 'node:assert/strict';
import { HelpLightSeat, HIDDEN_POLL_MS, LIT_POLL_MS, LONG_WAIT_MS, REST_MS, UNKNOWN_AFTER_MS } from '../src/helpLight.ts';

const T0 = Date.parse('2027-01-01T01:00:00Z');
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };
function rig(first = { status: 200, body: { state: 'off' } }) {
  let now = T0, n = 0, timers = [], ids = 0;
  const views = [], calls = [], net = { get: first, post: null, hold: null };
  const seat = new HelpLightSeat({
    call: async (method, body) => {
      calls.push([method, body]);
      if (net.hold) await net.hold;
      const r = method === 'GET' ? net.get : net.post ?? { status: 200, body: body.on ? { state: 'sent', id: body.id, at: new Date(now).toISOString() } : { state: 'off' } };
      if (r === 'throw') throw Error('offline');
      return r;
    },
    post: (v) => views.push(v), newId: () => `p${++ids}`, now: () => now,
    setTimeout: (fn, ms) => { timers.push({ id: ++n, at: now + ms, fn }); return n; }, clearTimeout: (id) => { timers = timers.filter((t) => t.id !== id); },
  });
  const pass = async (ms) => {
    const end = now + ms;
    for (;;) { const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0]; if (!next) break; timers = timers.filter((t) => t !== next); now = next.at; next.fn(); await flush(); }
    now = end;
  };
  return { seat, views, calls, net, pass, last: () => views.at(-1), timers: () => timers.length, start: async () => { seat.setSeat('a'); await flush(); } };
}
const says = (state, id, extra = {}) => ({ status: 200, body: { state, id, at: new Date(T0).toISOString(), now: new Date(T0).toISOString(), ...extra } });
const off = { status: 200, body: { state: 'off' } };
let n = 0;
const t = async (name, fn) => { try { await fn(); n++; console.log(`ok ${name}`); } catch (e) { console.error(`FAIL ${name}: ${e.message}`); process.exitCode = 1; } };

await t('no seat: nothing is drawn, asked or sent', async () => {
  const r = rig(); r.seat.setSeat(null); r.seat.draw(); await r.seat.press();
  assert.equal(r.last(), null); assert.equal(r.calls.length, 0);
});
await t('switched off, no open class, offline at the start: no button, and it is asked again', async () => {
  for (const first of [{ status: 404, body: null }, { status: 403, body: null }, 'throw', { status: 200, body: '<html>' }]) {
    const r = rig(first); await r.start(); assert.equal(r.last(), null); await r.seat.press(); assert.equal(r.calls.length, 1);
    r.net.get = off; await r.pass(HIDDEN_POLL_MS); assert.equal(r.last().phase, 'off');
  }
});
await t('a dark button asks nothing more', async () => { const r = rig(); await r.start(); assert.equal(r.timers(), 0); });
await t('press: "sending", and "sent" only after the Service stored it', async () => {
  const r = rig(); await r.start(); let go; r.net.hold = new Promise((x) => { go = x; });
  const p = r.seat.press(); await flush(); assert.equal(r.last().phase, 'sending');
  await r.seat.press(); assert.equal(r.calls.length, 2, 'a second press while sending is not sent');
  go(); r.net.hold = null; await p; assert.equal(r.last().phase, 'sent'); assert.deepEqual(r.calls[1], ['POST', { on: true, id: 'p1' }]);
});
await t('offline or refused: "failed", never "sent"; sending again repeats the same press', async () => {
  for (const bad of ['throw', { status: 502, body: {} }, { status: 429, body: {} }, { status: 401, body: {} }, { status: 200, body: null }]) {
    const r = rig(); await r.start(); r.net.post = bad; await r.seat.press(); assert.equal(r.last().phase, 'failed');
    r.net.post = null; await r.seat.press(); assert.equal(r.last().phase, 'sent'); assert.equal(r.calls.at(-1)[1].id, 'p1');
  }
});
await t('an answer that was lost: the light is found to be on', async () => {
  const r = rig(); await r.start(); r.net.post = 'throw'; await r.seat.press(); r.net.get = says('sent', 'p1'); await r.pass(LIT_POLL_MS); assert.equal(r.last().phase, 'sent');
});
await t('a late store that says "off" does not put a fresh light out', async () => {
  const r = rig(); await r.start(); await r.seat.press(); await r.pass(LIT_POLL_MS * 4); assert.equal(r.last().phase, 'sent');
});
await t('the leader comes, then is done; late answers never go back', async () => {
  const r = rig(); await r.start(); await r.seat.press(); r.net.get = says('coming', 'p1'); await r.pass(LIT_POLL_MS); assert.equal(r.last().phase, 'coming');
  r.net.get = says('sent', 'p1'); await r.pass(LIT_POLL_MS); assert.equal(r.last().phase, 'coming');
  r.net.get = { status: 200, body: { state: 'off', done: 'p0' } }; await r.pass(LIT_POLL_MS); assert.equal(r.last().phase, 'coming', 'another press was done');
  r.net.get = { status: 200, body: { state: 'off', done: 'p1' } }; await r.pass(LIT_POLL_MS); assert.equal(r.last().phase, 'off');
  assert.equal(r.last().resting, true); await r.pass(REST_MS); assert.equal(r.last().resting, false);
});
await t('wrong press: the child puts it out; when that fails it stays lit and says so', async () => {
  const r = rig(); await r.start(); await r.seat.press(); r.net.post = 'throw'; await r.seat.clear();
  assert.equal(r.last().phase, 'sent'); assert.equal(r.last().clearFailed, true);
  r.net.post = null; await r.seat.clear(); assert.equal(r.last().phase, 'off');
  const sent = r.calls.length; await r.seat.press(); assert.equal(r.calls.length, sent, 'a short rest after it'); await r.pass(REST_MS); await r.seat.press(); assert.equal(r.calls.at(-1)[1].id, 'p2');
});
await t('nobody comes: after three minutes the child is told to raise a hand, and the light stays on', async () => {
  const r = rig(); await r.start(); await r.seat.press(); r.net.get = says('sent', 'p1');
  await r.pass(LONG_WAIT_MS - LIT_POLL_MS); assert.equal(r.last().long, false); await r.pass(LIT_POLL_MS * 2); assert.equal(r.last().long, true); assert.equal(r.last().phase, 'sent');
  await r.pass(60 * 60_000); assert.equal(r.last().phase, 'sent');
});
await t('the network goes away while lit: the light stays; a light the Service lost goes out later', async () => {
  const r = rig(); await r.start(); await r.seat.press(); r.net.get = 'throw'; await r.pass(30 * 60_000); assert.equal(r.last().phase, 'sent');
  r.net.get = off; await r.pass(LIT_POLL_MS); assert.equal(r.last().phase, 'off');
  const q = rig(); await q.start(); await q.seat.press(); await q.pass(UNKNOWN_AFTER_MS + LIT_POLL_MS); assert.equal(q.last().phase, 'off');
});
await t('Studio restarted with the light on: it is on again, with its waiting time', async () => {
  const r = rig(says('sent', 'x', { now: new Date(T0 + LONG_WAIT_MS).toISOString() })); await r.start(); assert.equal(r.last().phase, 'sent'); assert.equal(r.last().long, true);
});
await t('the class closes: the button goes; another child on this computer starts dark, and a late answer is dropped', async () => {
  const r = rig(); await r.start(); await r.seat.press(); r.net.get = { status: 403, body: null }; await r.pass(LIT_POLL_MS); assert.equal(r.last(), null);
  const q = rig(); await q.start(); let go; q.net.hold = new Promise((x) => { go = x; }); const p = q.seat.press(); await flush();
  q.seat.setSeat('b'); go(); q.net.hold = null; await p; await flush(); assert.equal(q.last().phase, 'off');
});
console.log(`help-light: ${n} passed`);
