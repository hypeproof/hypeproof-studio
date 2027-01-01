// REQ-CGP-LEARN-13 — a whole host turn that ends in a safety stop is not reported as a fault: nothing goes to the
// class board (a leader would restart a computer that works) and no "not finished" notice appears while the chat is
// hidden. Starts at handleMessage on the actual provider; only the runtimes are scripted. Every case has a real error as its control.
//   node --experimental-strip-types test/safety-stop-turn.smoke.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { copy, fixture, stops, technical } from './fixtures/scripted-turn-host.mjs';

let seq = 0;
async function run(options) {
  const f = await fixture(options);
  await f.h.handleMessage({ type: 'sendMessage', text: '페이지 만들어 줘', history: [], toolMode: 'auto', userMessageId: `u-${++seq}` });
  assert.equal(f.turns.length, 1, 'the turn ended once'); assert.equal(f.ends.length, 1);
  return f;
}
for (const route of ['agent-sdk', 'proxy']) {
  test(`${route}: a safety stop reports nothing to the class board; a real error does`, async () => {
    for (const tag of ['help', 'block']) {
      const f = await run({ activity_kind: 'classroom', route, failure: stops[route](tag) });
      assert.ok(f.posts.some(p => p.type === 'streamError' && p.safetyNotice), 'the notice is shown');
      assert.deepEqual(copy(f.M.turnObservations(f.turns[0])), [], `${tag}: no fault`);
      assert.ok(!/moderation|safety|self_harm/.test(JSON.stringify({ ...f.turns[0], errorKind: undefined })), 'and not its kind');
      const watch = new f.M.RecoveryWatch(); watch.arm('cmd-1', 1);
      assert.equal(watch.onTurn(f.turns[0], 1), null, 'a restart is not called failed because of it');
    }
    const f = await run({ activity_kind: 'classroom', route, failure: technical });
    const seen = copy(f.M.turnObservations(f.turns[0]));
    assert.ok(seen.some(o => o.kind === 'error' && o.payload.blocking === true), 'control: a real error is a blocking fault');
  });
  test(`${route}: a real fault after two safety stops still reaches the class board`, async () => {
    const stop = stops[route]('help'), f = await fixture({ activity_kind: 'classroom', route, failure: [stop, stop, technical] });
    for (let n = 1; n <= 3; n++) await f.h.handleMessage({ type: 'sendMessage', text: '페이지 만들어 줘', history: [], toolMode: 'auto', userMessageId: `u-${++seq}` });
    const seen = f.turns.map(t => copy(f.M.turnObservations(t)));
    assert.deepEqual(seen.slice(0, 2), [[], []], 'the stops report nothing');
    assert.ok(seen[2].some(o => o.kind === 'error' && o.payload.blocking === true), 'the fault does');
  });
  test(`${route}: a safety stop raises no notice while the chat is hidden; a real error does`, async () => {
    for (const tag of ['help', 'block']) {
      const f = await run({ activity_kind: 'personal', route, failure: stops[route](tag) });
      assert.equal(f.M.finishNoticeKind({ ...f.ends[0], chatVisible: false }), null, tag);
    }
    const f = await run({ activity_kind: 'personal', route, failure: technical });
    assert.equal(f.M.finishNoticeKind({ ...f.ends[0], chatVisible: false }), 'error', 'control');
  });
}
