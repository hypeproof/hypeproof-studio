// REQ-CGP-LEARN-13 — a stopped message is not saved with the conversation and is in no later request: not the next
// turn, not a retry, not an edit, not the goal summary. Runs the actual provider and the actual task store; only the
// runtimes are scripted. Every case has a real error, which is kept as before, as its control.
//   node --experimental-strip-types test/stopped-turn-not-sent.smoke.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fixture, stops, technical } from './fixtures/scripted-turn-host.mjs';
import { rememberStoppedTurn, withoutStoppedTry, withoutStoppedTurns } from '../src/stoppedTurns.ts';

const STOPPED = '멈춘말하나', PARTIAL = '반쪽답변', roots = [];
const root = () => { const dir = mkdtempSync(path.join(tmpdir(), 'hps-stopped-')); roots.push(dir); return dir; };
test.after(() => { for (const dir of roots) rmSync(dir, { recursive: true, force: true }); });
const files = dir => readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => readFileSync(path.join(e.parentPath, e.name), 'utf8')).join('\n');
// Everything that is kept, but for the chat window's own record (stopped-message-kept.smoke.mjs).
const everything = (f, dir) => files(dir) + JSON.stringify([...f.state].filter(([key]) => !key.startsWith('hypeproofChat.stoppedMessages.v1:')));
const partial = end => (M, args) => { args.onDelta(PARTIAL); return end(M, args); };
const open = f => { const taskId = f.h.currentTaskStore?.()?.getView().activeTaskId; return taskId ? { taskId } : {}; };
// A person's messages are never in the same millisecond, and an edit asks which one is later.
const later = () => new Promise(done => setTimeout(done, 3));
const say = async (f, text, id, more = {}) => { await later(); return f.h.handleMessage({ type: 'sendMessage', text, history: [], toolMode: 'auto', userMessageId: id, ...open(f), ...more }); };
const retry = async (f, text, source, id, more = {}) => { await later(); return f.h.handleMessage({ type: 'retryMessage', prompt: text, text, history: [], toolMode: 'auto', userMessageId: id, sourceMessageId: source, ...open(f), ...more }); };
const line = (id, role, content, more = {}) => ({ id, role, content, createdAt: 1, ...more });

for (const [route, activity_kind] of [['agent-sdk', 'classroom'], ['agent-sdk', 'personal'], ['proxy', 'classroom'], ['proxy', 'personal']]) {
  const seat = `${route}, ${activity_kind} seat`, stop = stops[route]('help'), answer = text => () => text;

  for (const [name, first] of [['no answer yet', stop], ['part of an answer', partial(stop)]]) {
    test(`${seat}, ${name}: the next request carries nothing of it, and nothing of it is saved`, async () => {
      const dir = root(), f = await fixture({ activity_kind, route, storeRoot: dir, failure: [answer('첫답변'), first, answer('다음답변')] });
      await say(f, '첫질문', 'u1'); await say(f, STOPPED, 'u2');
      assert.ok(f.posts.some(p => p.type === 'streamError' && p.safetyNotice), 'the notice is shown');
      await say(f, '다음질문', 'u3', { history: [line('u2', 'user', STOPPED)] });
      assert.equal(f.sent.length, 3); assert.ok(f.sent[1].includes(STOPPED), 'control: the stopped request itself carried it');
      assert.ok(f.sent[2].includes('첫질문') && f.sent[2].includes('첫답변'), 'the earlier talk goes on');
      assert.ok(!f.sent[2].includes(STOPPED) && !f.sent[2].includes(PARTIAL));
      const saved = everything(f, dir); assert.ok(saved.includes('다음답변')); assert.ok(!saved.includes(STOPPED) && !saved.includes(PARTIAL));
    });
  }

  test(`${seat}: control — part of an answer before a real error is saved and carried as before`, async () => {
    const f = await fixture({ activity_kind, route, storeRoot: root(), failure: [partial(technical), answer('다음답변')] });
    await say(f, STOPPED, 'u1'); await say(f, '다음질문', 'u2');
    assert.ok(f.sent.at(-1).includes(STOPPED) && f.sent.at(-1).includes(PARTIAL));
  });

  test(`${seat}: with nothing saved, the list the screen holds is cleaned too`, async () => {
    for (const [end, carried] of [[stop, false], [technical, true]]) {
      const f = await fixture({ activity_kind, route, failure: [end, answer('다음답변')] });
      await say(f, STOPPED, 'u1'); await say(f, '다음질문', 'u2', { history: [line('u1', 'user', STOPPED), line('a1', 'assistant', PARTIAL)] });
      assert.equal(f.sent.at(-1).includes(STOPPED), carried); assert.equal(f.sent.at(-1).includes(PARTIAL), carried);
    }
  });

  test(`${seat}: it cannot be edited any more; the new words go as a message of their own`, async () => {
    const f = await fixture({ activity_kind, route, storeRoot: root(), failure: [answer('첫답변'), stop, answer('고친답변'), answer('다음답변')] });
    await say(f, '첫질문', 'u1'); await say(f, STOPPED, 'u2'); f.posts.length = 0;
    await say(f, '고친질문', 'u3', { editOf: 'u2', history: [line('u2', 'user', STOPPED)] });
    assert.equal(f.sent.length, 2); assert.ok(f.posts.some(p => p.type === 'inputRejected' && p.text === '고친질문'), 'the words go back to the input box');
    await say(f, '고친질문', 'u3b'); await say(f, '다음질문', 'u4');
    assert.equal(f.sent.length, 4); for (const request of f.sent.slice(2)) assert.ok(!request.includes(STOPPED));
    assert.ok(f.sent[3].includes('고친질문') && f.sent[3].includes('고친답변'));
  });

  test(`${seat}: a new try that is stopped is taken out again: the request that failed before, or the try of an answered one`, async () => {
    const dir = root(), f = await fixture({ activity_kind, route, storeRoot: dir, failure: [answer('첫답변'), technical, stop, answer('다음답변')] });
    await say(f, '첫질문', 'u1'); await say(f, STOPPED, 'u2'); await retry(f, STOPPED, 'u2', 'u3'); await say(f, '다음질문', 'u4');
    assert.equal(f.sent.length, 4); assert.ok(!f.sent[3].includes(STOPPED)); assert.ok(!everything(f, dir).includes(STOPPED));

    const g = await fixture({ activity_kind, route, storeRoot: root(), failure: [answer('첫답변'), stop, answer('다음답변')] });
    await say(g, STOPPED, 'u1'); await retry(g, STOPPED, 'u1', 'u2');
    assert.equal([...g.h.getHistory()].map(m => m.content).join(), [STOPPED, '첫답변'].join(), 'the answer that was on screen comes back');
    await say(g, '다음질문', 'u3');
    assert.ok(!g.sent[2].includes(STOPPED) && !g.sent[2].includes('첫답변'), 'and the same words are not sent with the next request');
  });

  test(`${seat}: a stopped try takes the earlier tries with it, also when their words differ`, async () => {
    const f = await fixture({ activity_kind, route, storeRoot: root(), failure: [stop, answer('다음답변')] });
    await f.h.appendHistory([line('u1', 'user', `${STOPPED} 사진1`), line('a1', 'assistant', '첫답변'), line('u2', 'user', `${STOPPED} 사진1 사진2`, { retryOf: 'u1' }), line('a2', 'assistant', '둘째답변')]);
    await retry(f, `${STOPPED} 사진1 사진2`, 'u2', 'u3'); await say(f, '다음질문', 'u4');
    assert.equal(f.sent.length, 2); assert.ok(!f.sent[1].includes(STOPPED) && !f.sent[1].includes('첫답변') && !f.sent[1].includes('둘째답변'));
  });

  test(`${seat}: the last request that a new chat starts from is never a stopped one`, async () => {
    for (const [end, last] of [[stop, '첫질문'], [technical, STOPPED]]) {
      const f = await fixture({ activity_kind, route, storeRoot: root(), failure: [answer('첫답변'), end] });
      await say(f, '첫질문', 'u1'); await say(f, STOPPED, 'u2');
      assert.equal(f.h.lastRequestText(), last);
    }
  });

  test(`${seat}: the stop is written in the conversation it was sent in, also when another one is open by then`, async () => {
    let f, other; const dir = root();
    const change = (M, args) => { other(); return stop(M, args); };
    f = await fixture({ activity_kind, route, storeRoot: dir, failure: [answer('첫답변'), technical, change] });
    const store = f.h.currentTaskStore?.(), own = store?.getView().activeTaskId;
    if (store) { // Another account's tasks: a sign-out while the turn runs.
      const second = new f.M.TaskWorkspaceStore(root(), 'scope-b'); await second.initialize();
      other = () => { f.h.currentTaskStore = () => second; };
    } else other = () => { f.h.nativeHistoryScope = 'task-b'; };
    await say(f, '첫질문', 'u1'); await say(f, STOPPED, 'u2'); await retry(f, STOPPED, 'u2', 'u3');
    assert.ok(f.sent[2].includes(STOPPED), 'control: the try was sent');
    assert.equal(f.h.getHistory().length, 0, 'nothing is written in the other conversation');
    if (store) f.h.currentTaskStore = () => store; else f.h.nativeHistoryScope = 'task-a';
    assert.equal([...f.h.getHistory()].map(m => m.content).join(), ['첫질문', '첫답변'].join()); assert.ok(!everything(f, dir).includes(STOPPED)); if (store) assert.equal(store.getView().activeTaskId, own);
  });

  if (activity_kind === 'personal') test(`${seat}: a goal summary (quest) never holds it`, async () => {
    for (const [end, held] of [[stop, false], [technical, true]]) {
      const f = await fixture({ activity_kind, route, storeRoot: root(), profile: { game: { template_tier: 'website' } }, failure: [answer('무엇을 만들까요?'), end] });
      await say(f, '게임을 만들고 싶어', 'u1'); await say(f, STOPPED, 'u2');
      const kept = JSON.stringify(f.state.get('hps.questIntake.v1') ?? null);
      assert.ok(kept.includes('게임을 만들고 싶어'), 'control: the goal before it stays'); assert.equal(kept.includes(STOPPED), held);
    }
  });
}

test('the two rules on their own: groups of tries, and what stays', () => {
  const items = [line('t0', 'tool', ''), line('a', 'user', 'A'), line('a1', 'assistant', 'A1'), line('b', 'user', 'B', { retryOf: 'a' }), line('b1', 'assistant', 'B1'), line('c', 'user', 'C'), line('c1', 'assistant', 'C1')];
  const ids = list => list.map(m => m.id).join();
  assert.equal(ids(withoutStoppedTurns(items, new Set())), 't0,a,a1,b,b1,c,c1');
  for (const id of ['a', 'b']) assert.equal(ids(withoutStoppedTurns(items, new Set([id]))), 't0,c,c1');
  assert.equal(ids(withoutStoppedTry(items, 'b', 'a')), 't0,a,a1,c,c1');
  assert.equal(ids(withoutStoppedTry(items, 'none')), ids(items));
  let kept = []; for (let n = 0; n < 600; n++) kept = rememberStoppedTurn(kept, `u${n}`);
  assert.equal(kept.length, 500); assert.equal(kept.at(-1), 'u599'); assert.deepEqual(rememberStoppedTurn('broken', 'x'), ['x']);
});
