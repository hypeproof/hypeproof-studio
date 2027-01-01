// REQ-CGP-LEARN-13 — a stopped message stays readable in the chat window after Studio is opened again, and nowhere else:
// not in a request, the saved conversation, "내 질문", copying, the takeaway, search or the phone share. '대화 지우기' and deleting
// the task remove it, "기록 없이 묻기" keeps nothing. The actual provider, task store and list functions; scripted runtimes.
//   node --experimental-strip-types test/stopped-message-kept.smoke.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { copy, fixture, stops, technical } from './fixtures/scripted-turn-host.mjs';
import { LATEST_REQUESTS, latestHelpLines, placeStoppedMessages, stoppedMessagesKey, stoppedMessagesOf, withStoppedMessage } from '../src/stoppedMessages.ts';
import { myQuestions } from '../src/myQuestions.ts';
import { conversationMarkdown } from '../src/conversationCopy.ts';

const STOPPED = '멈춘말하나', roots = [];
const root = () => { const dir = mkdtempSync(path.join(tmpdir(), 'hps-stopped-')); roots.push(dir); return dir; };
test.after(() => { for (const dir of roots) rmSync(dir, { recursive: true, force: true }); });
const say = async (f, text, id, more = {}) => {
  await new Promise(done => setTimeout(done, 3));
  const taskId = f.h.currentTaskStore?.()?.getView().activeTaskId;
  return f.h.handleMessage({ type: 'sendMessage', text, history: [], toolMode: 'auto', userMessageId: id, ...(taskId ? { taskId } : {}), ...more });
};
const shown = async f => { f.posts.length = 0; await f.h.postStoppedMessages(); return f.posts.find(p => p.type === 'stoppedMessages').messages; };
const answer = text => () => text;

for (const activity_kind of ['classroom', 'personal', 'trial']) {
  const stop = stops.proxy('help'), of = more => ({ activity_kind, route: 'proxy', ...more });

  test(`${activity_kind}: after a restart the chat window gets the message and the same notice; every list stays without it`, async () => {
    const dir = root(), f = await fixture(of({ storeRoot: dir, failure: [answer('답1'), answer('답2'), answer('답3'), stop, answer('답4')] }));
    for (const n of [1, 2, 3]) await say(f, `질문${n}`, `u${n}`);
    await say(f, STOPPED, 's1'); await say(f, '질문4', 'u4');
    const live = f.posts.find(p => p.type === 'streamError');
    assert.equal(live.stopped.message.text, STOPPED); assert.deepEqual(live.stopped.message.notice, live.safetyNotice);

    const again = await fixture(of({ storeRoot: dir, state: f.state, failure: answer('답5') }));
    const kept = await shown(again), saved = copy(again.h.getHistory());
    assert.deepEqual(kept.map(m => [m.id, m.text]), [['s1', STOPPED]]); assert.deepEqual(kept[0].notice, live.safetyNotice, 'the same words');
    assert.deepEqual([...placeStoppedMessages(saved, kept)].map(([before]) => before), ['u4'], 'at its own place');
    const lists = { saved, asked: myQuestions(saved), copied: conversationMarkdown({ messages: saved }), found: again.h.currentTaskStore?.()?.search(STOPPED) ?? [] };
    assert.equal(lists.asked.length, 4, 'control: the list is on'); assert.ok(lists.copied.includes('질문4'), 'control');
    assert.ok(!JSON.stringify(lists).includes(STOPPED));
    await say(again, '질문5', 'u5'); assert.ok(again.sent.at(-1).includes('질문4')); assert.ok(!again.sent.at(-1).includes(STOPPED));
  });

  test(`${activity_kind}: '대화 지우기' removes it; 취소 does not`, async () => {
    for (const [confirm, left] of [['대화 지우기', 0], [undefined, 1]]) {
      const f = await fixture(of({ storeRoot: root(), confirm, failure: stop }));
      Object.assign(f.h, { aiDisclosure: { noticeForHistoryClear: () => '' }, forgetPageCards: async () => {} });
      await say(f, STOPPED, 's1'); await f.h.clearHistory();
      assert.equal((await shown(f)).length, left); assert.equal(JSON.stringify([...f.state]).includes(STOPPED), left === 1);
    }
  });
}

for (const activity_kind of ['classroom', 'personal']) {
  test(`${activity_kind}: after a stop the message before it can be edited, as the window offers it`, async () => {
    const f = await fixture({ activity_kind, route: 'proxy', storeRoot: root(), failure: [answer('답1'), stops.proxy('help'), answer('고친답')] });
    await say(f, '질문1', 'u1'); await say(f, STOPPED, 's1'); f.posts.length = 0;
    await say(f, '고친질문', 'u2', { editOf: 'u1' });
    assert.equal(f.sent.length, 3, JSON.stringify(f.posts.find(p => p.error))); assert.ok(f.sent[2].includes('고친질문') && !f.sent[2].includes(STOPPED));
  });

  test(`${activity_kind}: 멈춤 in the same moment: no notice of its own, the message takes its place at once`, async () => {
    let f; const both = (M, args) => { for (const running of f.h.activeStreams.values()) running.abort(); return stops.proxy('help')(M, args); };
    f = await fixture({ activity_kind, route: 'proxy', storeRoot: root(), failure: both });
    await say(f, STOPPED, 's1');
    assert.equal(f.posts.some(p => p.type === 'streamError'), false, 'control: the person stopped it');
    const quiet = f.posts.filter(p => p.type === 'stoppedMessage'); assert.deepEqual(quiet.map(p => p.stopped.message.text), [STOPPED]);
    assert.deepEqual((await shown(f)).map(m => m.id), ['s1']);
  });

  test(`${activity_kind}: with another conversation open by then, it is kept in its own and the window gets the notice only`, async () => {
    let f, other, back; const change = (M, args) => { other(); return stops.proxy('help')(M, args); };
    f = await fixture({ activity_kind, route: 'proxy', storeRoot: root(), failure: change });
    const own = f.h.currentTaskStore?.();
    if (own) { const second = new f.M.TaskWorkspaceStore(root(), 'scope-b'); await second.initialize(); other = () => { f.h.currentTaskStore = () => second; }; back = () => { f.h.currentTaskStore = () => own; }; }
    else { other = () => { f.h.nativeHistoryScope = 'task-b'; }; back = () => { f.h.nativeHistoryScope = 'task-a'; }; }
    await say(f, STOPPED, 's1');
    const live = f.posts.find(p => p.type === 'streamError'); assert.ok(live.safetyNotice); assert.equal(live.stopped, undefined);
    assert.deepEqual(await shown(f), []); back(); assert.deepEqual((await shown(f)).map(m => m.id), ['s1']);
  });
}

test('a real error keeps no such record', async () => {
  const f = await fixture({ activity_kind: 'classroom', route: 'proxy', storeRoot: root(), failure: technical });
  await say(f, STOPPED, 's1'); assert.deepEqual(await shown(f), []); assert.equal(f.posts.some(p => p.stopped), false);
});

test('deleting the task removes it with the task', async () => {
  const f = await fixture({ activity_kind: 'personal', route: 'proxy', storeRoot: root(), failure: stops.proxy('help') });
  Object.assign(f.h, { setConnectionChanging: async () => {}, forgetPageCards: async () => {}, purgeTaskMemoryQuarantine: async () => {}, postHistory: async () => {} });
  await say(f, STOPPED, 's1'); assert.ok(JSON.stringify([...f.state]).includes(STOPPED), 'control');
  const { scope, revision, activeTaskId } = f.h.currentTaskStore().getView();
  await f.h.handleTaskMessage({ type: 'taskDelete', id: activeTaskId, taskId: activeTaskId, scope, revision, activeTaskId, requestId: 'r1' });
  assert.notEqual(f.h.currentTaskStore().getView().activeTaskId, activeTaskId, 'control: the task is gone');
  assert.ok(!JSON.stringify([...f.state]).includes(STOPPED));
});

test('"기록 없이 묻기": on screen for now, nothing kept', async () => {
  const dir = root(), f = await fixture({ activity_kind: 'personal', route: 'proxy', storeRoot: dir, profile: { game: { template_tier: 'website' } }, failure: stops.proxy('help') });
  f.h.temporaryTaskAllowed = () => true;
  const store = f.h.currentTaskStore(), view = store.getView();
  await store.createTemporary({ taskId: view.activeTaskId, revision: view.revision });
  assert.ok(store.isTemporary(store.getView().activeTaskId), 'control: the open task is a temporary one');
  await say(f, STOPPED, 's1');
  assert.equal(f.posts.find(p => p.type === 'streamError').stopped.message.text, STOPPED);
  assert.ok(!JSON.stringify([...f.state]).includes(STOPPED)); assert.deepEqual(await shown(f), []);
});

test('the record on its own: broken values are left out, 50 are kept, each at its place', () => {
  const notice = { title: 't', message: 'm' }, note = (id, at) => ({ id, text: id, at, notice });
  assert.deepEqual(stoppedMessagesOf([note('a', 1), { id: 'b' }, null, { ...note('c', 1), notice: { title: 1 } }]).map(m => m.id), ['a']);
  let kept; for (let n = 0; n < 60; n++) kept = withStoppedMessage(kept, note(`n${n}`, n)); assert.equal(kept.length, 50);
  const items = [{ id: 'u1', role: 'user', content: '', createdAt: 10 }, { id: 'a1', role: 'assistant', content: '', createdAt: 30 }, { id: 'u2', role: 'user', content: '', createdAt: 20 }];
  assert.deepEqual([...placeStoppedMessages(items, [note('late', 25), note('mid', 15), note('first', 5)])].map(([k, v]) => [k, v[0].id]), [['u1', 'first'], ['u2', 'mid'], ['', 'late']]);
  assert.notEqual(stoppedMessagesKey('a'), stoppedMessagesKey('b'));
});
test('the numbers at a closed class: while fewer than five requests came after the newest stop that has them', () => {
  const help = { intro: 'i', lines: [{ label: 'l', number: '109' }] }, stop = (at, h) => ({ id: `s${at}`, text: '', at, notice: { title: 't', message: 'm', ...(h ? { help: h } : {}) } });
  const later = n => Array.from({ length: n }, (_, i) => [{ id: `u${i}`, role: 'user', content: '', createdAt: 20 + i }, { id: `a${i}`, role: 'assistant', content: '', createdAt: 20 + i }]).flat();
  assert.equal(LATEST_REQUESTS, 5);
  assert.equal(latestHelpLines(later(4), [stop(10, help)]), help.lines); assert.equal(latestHelpLines(later(5), [stop(10, help)]), null);
  assert.equal(latestHelpLines(later(5), [stop(10, help), stop(22, help)]), help.lines, 'the newest one counts');
  assert.equal(latestHelpLines([], [stop(10, help)], ['s10']), null, 'closed by the person'); assert.equal(latestHelpLines([], [stop(10, help), stop(12, help)], ['s10']), help.lines); assert.equal(latestHelpLines([], [stop(10, help), stop(12, help)], ['s12']), null);
  assert.equal(latestHelpLines([], [stop(10, help), stop(11)]), help.lines); assert.equal(latestHelpLines([], [stop(10)]), null); assert.equal(latestHelpLines([], []), null);
});
