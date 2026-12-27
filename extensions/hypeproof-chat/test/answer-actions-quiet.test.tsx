// REQ-0518 (UX W14-W16) — older replies carry no always-on action row; the latest reply keeps its
// actions; a turn's status lines (preview opened, worked for N seconds) are one quiet line.
// Mounts the real App on a fake clock and reads what a learner sees. What the pointer and the
// keyboard reveal is a CSS matter: test/answer-actions-quiet-browser.smoke.mjs reads computed styles.
import { mountPoint } from './fixtures/mini-dom.mjs';
import assert from 'node:assert/strict';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { readFileSync } from 'node:fs';
for (const name of ['Node', 'Element', 'HTMLElement']) (globalThis as any)[name] ??= (globalThis.window as any).Element;
const posted: any[] = [];
(globalThis.window as any).acquireVsCodeApi = () => ({ postMessage: (m: any) => posted.push(m), getState: () => undefined, setState: () => {} });
let App: any;
const act = (React as any).act;
let clock = 1700000000000;
const realNow = Date.now, realPerf = performance.now.bind(performance), realSet = globalThis.setInterval, realClear = globalThis.clearInterval;
Date.now = () => clock;
(performance as any).now = () => clock - 1700000000000;
let seq = 0;
const timers = new Map<number, { fn: () => void; ms: number }>();
globalThis.setInterval = ((fn: () => void, ms: number) => { const id = ++seq; timers.set(id, { fn, ms }); return id; }) as any;
globalThis.clearInterval = ((id: number) => timers.delete(id)) as any;
const host: any = mountPoint(), root = createRoot(host);
const send = (data: any) => act(async () => { (globalThis.window as any).dispatchEvent({ type: 'message', data, bubbles: false }); });
const advance = (ms: number) => act(async () => { clock += ms; for (const t of [...timers.values()]) if (t.ms <= 1000) t.fn(); });
const has = (e: any, cls: string) => (e.getAttribute('class') ?? '').split(' ').includes(cls);
const byClass = (cls: string) => host.findAll((e: any) => has(e, cls));
const all = () => String(host.textContent);
const count = (text: string, part: string) => text.split(part).length - 1;
const PREVIEW = '미리보기를 열었어요';

const UX = { coach: { naming_mode: 'fixed', fallback_name: 'HypeProof', naming_prompt_md: '', personality_prompt_md: '' }, suggestions: { initial: [], follow_up: [] }, hints: { short_input: { enabled: false, min_chars: 0, message_md: '' }, roll_input_button: { enabled: false, label: '', probe_md: '' } }, retry_button: { enabled: true, show_counter: false } };
const config = { model: 'claude-sonnet-5', hasToken: true, proxyUrl: 'http://localhost:8787', coach: { name: 'HypeProof', personality: '', configured: true },
  profile: { profile_id: 'p', activity_kind: 'personal', observation: null, lesson: null, rehearsal: null, welcome: { greeting_md: '안녕하세요' }, model_selection: null, ux: UX },
  activity: { id: 'p1', name: '내 작업', kind: 'personal', workspace: '/tmp/p', verified: true },
  taskWorkspace: { scope: 'quiet-test', revision: 1, activeTaskId: 'task', tasks: [{ id: 'task', title: '동작 확인', createdAt: 1, updatedAt: 1, messageCount: 0 }], sourceSelection: null } };

/** The action row under one reply, found by the reply's message id (null when the reply has none). */
const rowOf = (messageId: string) => {
  const msg = byClass('hps-msg').find((e: any) => e.getAttribute('data-message-id') === messageId);
  assert.ok(msg, `reply ${messageId} is on screen`);
  return msg.findAll((e: any) => has(e, 'hps-answer-actions'))[0] ?? null;
};
const quiet = (row: any) => has(row, 'hps-answer-actions-quiet');
const buttons = (row: any) => row.findAll((e: any) => e.tagName === 'BUTTON' || e.tagName === 'button');
const reachable = (b: any) => b.getAttribute('tabindex') !== '-1' && !b.hasAttribute('disabled') && b.getAttribute('aria-hidden') !== 'true' && !b.hasAttribute('hidden');

// TC-0518
async function test_tc_0518_older_reply_row_is_quiet_and_latest_reply_row_is_not() {
  await act(async () => root.render(<App />)); await send({ type: 'config', config });
  await send({ type: 'history', messages: [
    { id: 'u0', role: 'user', content: '첫 질문이에요', createdAt: 1 }, { id: 'a0', role: 'assistant', content: '첫 답이에요', createdAt: 2 },
    { id: 'u1', role: 'user', content: '둘째 질문이에요', createdAt: 3 }, { id: 'a1', role: 'assistant', content: '둘째 답이에요', createdAt: 4 }] });
  const older = rowOf('a0'), latest = rowOf('a1');
  assert.ok(older && latest, 'both replies still have their action row');
  assert.ok(quiet(older), 'the older reply row is quiet (shown on hover or focus only)');
  assert.ok(!quiet(latest), 'the latest reply row is always shown');
  assert.ok(buttons(latest).some((b: any) => b.getAttribute('aria-label') === '답변 다시 받기'), 'the latest reply offers 다시 받기');
}

// TC-0518
async function test_tc_0518_older_reply_actions_stay_reachable_by_keyboard_and_screen_reader() {
  const older = rowOf('a0');
  const copy = buttons(older).find((b: any) => b.getAttribute('aria-label') === '답변 복사');
  assert.ok(copy, '복사 is still in the older reply row');
  assert.ok(buttons(older).every(reachable), 'no action of a quiet row leaves the tab order, is disabled or is hidden from assistive technology');
  assert.ok(older.getAttribute('aria-hidden') !== 'true' && !older.hasAttribute('hidden') && older.getAttribute('tabindex') !== '-1', 'the quiet row itself is not hidden from assistive technology');
  assert.ok(String(copy.textContent).includes('복사'), 'the action keeps its visible name');
}

// TC-0518
async function test_tc_0518_new_reply_turns_the_previous_latest_row_quiet() {
  await send({ type: 'streamStart', streamId: 's1', messageId: 'a2' });
  await send({ type: 'streamChunk', streamId: 's1', delta: '새 답이에요' });
  await send({ type: 'streamEnd', streamId: 's1' });
  assert.ok(quiet(rowOf('a1')), 'the reply that was the latest is quiet now');
  assert.ok(!quiet(rowOf('a2')), 'the new reply keeps its row visible');
  // 다시 받기 / history reload: the saved history opens with the same rule, and loses no action.
  await send({ type: 'history', messages: [
    { id: 'u0', role: 'user', content: '첫 질문이에요', createdAt: 1 }, { id: 'a0', role: 'assistant', content: '첫 답이에요', createdAt: 2 },
    { id: 'u1', role: 'user', content: '둘째 질문이에요', createdAt: 3 }, { id: 'a1', role: 'assistant', content: '둘째 답이에요', createdAt: 4 }] });
  assert.ok(quiet(rowOf('a0')) && !quiet(rowOf('a1')), 'a reloaded conversation: older quiet, latest shown');
  assert.ok(buttons(rowOf('a0')).length > 0, 'a reloaded older reply still has its actions');
  assert.equal(byClass('hps-turn-elapsed').length, 0, 'a reloaded conversation shows no work time that was never observed');
}

// TC-0518
async function test_tc_0518_preview_and_work_time_are_one_quiet_line_per_turn() {
  await send({ type: 'streamStart', streamId: 's2', messageId: 'a3' });
  await send({ type: 'toolLog', streamId: 's2', id: 'reveal-1', icon: '🖼️', label: PREVIEW, state: 'done' });
  await send({ type: 'streamChunk', streamId: 's2', delta: '화면을 만들었어요' });
  await advance(5000);
  await send({ type: 'streamEnd', streamId: 's2' });
  await send({ type: 'streamEnd', streamId: 's2' }); // a late duplicate end
  const lines = byClass('hps-turn-elapsed');
  assert.equal(lines.length, 1, 'one status line for the turn');
  const text = String(lines[0].textContent);
  assert.ok(text.includes(PREVIEW) && text.includes('5초 동안 작업했어요'), `the line says both: ${text}`);
  assert.equal(count(all(), PREVIEW), 1, 'the preview fact is not also a line of its own');
}

// TC-0518
async function test_tc_0518_stopped_turn_without_preview_invents_no_preview_line() {
  await send({ type: 'streamStart', streamId: 's3', messageId: 'a4' });
  await send({ type: 'streamChunk', streamId: 's3', delta: '쓰던 답' });
  await advance(2000);
  await send({ type: 'streamStopped', streamId: 's3' });
  const stopped = byClass('hps-turn-elapsed').filter((e: any) => /멈췄어요/.test(String(e.textContent)));
  assert.equal(stopped.length, 1);
  assert.ok(!String(stopped[0].textContent).includes(PREVIEW), 'a turn that opened no preview does not claim one');
  assert.equal(count(all(), PREVIEW), 1, 'the earlier turn still says it once');
}

// TC-0518
async function test_tc_0518_saved_preview_line_without_a_receipt_stays_visible() {
  await send({ type: 'history', messages: [
    { id: 'u9', role: 'user', content: '저장된 질문이에요', createdAt: 1 },
    { id: 'reveal-9', role: 'tool', content: '', createdAt: 2, tool: { icon: '🖼️', label: PREVIEW, state: 'done' } },
    { id: 'a9', role: 'assistant', content: '저장된 답이에요', createdAt: 3 }] });
  assert.equal(byClass('hps-turn-elapsed').length, 0, 'no work time is made up for a saved turn');
  assert.equal(count(all(), PREVIEW), 1, 'the saved fact is kept, once');
}

// TC-0518
async function test_tc_0518_lesson_older_reply_preview_and_retry_are_quiet_latest_is_not() {
  // A lesson seat draws its answer actions (미리보기 Run, 다시 받기) in the reply's header, not the personal row.
  const week = JSON.parse(readFileSync('test/fixtures/session-design/week-3.json', 'utf8'));
  const { taskWorkspace: _none, ...seat } = config;
  await send({ type: 'config', config: { ...seat, activity: { id: 'l1', name: '수업', kind: 'classroom', workspace: '/tmp/l', verified: true },
    profile: { ...config.profile, profile_id: 'lesson', activity_kind: 'classroom', lesson: { course_id: 'synthetic', version: 'v1', sha256: 'f'.repeat(64), content: week } } } });
  const page = '```html\n<!doctype html><html><body>수업 화면</body></html>\n```';
  await send({ type: 'history', messages: [
    { id: 'lu0', role: 'user', content: '첫 화면을 만들어 주세요', createdAt: 1 }, { id: 'la0', role: 'assistant', content: page, createdAt: 2 },
    { id: 'lu1', role: 'user', content: '다시 만들어 주세요', createdAt: 3 }, { id: 'la1', role: 'assistant', content: page, createdAt: 4 }] });
  const group = (id: string) => {
    const msg = byClass('hps-msg').find((e: any) => e.getAttribute('data-message-id') === id);
    assert.ok(msg, `lesson reply ${id} is on screen`);
    // An older reply wraps its header actions in the quiet group; the latest reply keeps them straight in the header.
    return msg.findAll((e: any) => has(e, 'hps-msg-role-actions'))[0] ?? msg.findAll((e: any) => has(e, 'hps-msg-role'))[0] ?? null;
  };
  const quietInside = (id: string) => byClass('hps-msg').find((e: any) => e.getAttribute('data-message-id') === id).findAll((e: any) => quiet(e)).length;
  const older = group('la0'), latest = group('la1');
  assert.equal(quietInside('la1'), 0, 'nothing in the latest lesson reply is quiet');
  assert.ok(older && latest, 'both lesson replies keep their header actions');
  for (const [name, row] of [['older', older], ['latest', latest]] as const) {
    assert.ok(buttons(row).some((b: any) => has(b, 'hps-msg-run')), `${name} lesson reply offers 미리보기`);
    assert.ok(buttons(row).some((b: any) => has(b, 'hps-msg-retry')), `${name} lesson reply offers 다시 받기`);
  }
  assert.ok(quiet(older), 'the older lesson reply actions are quiet (shown on hover or focus only)');
  assert.ok(!quiet(latest), 'the latest lesson reply actions are always shown');
  assert.ok(buttons(older).every(reachable), 'the quiet lesson actions stay in the tab order and the accessibility tree');
  // a new lesson reply turns the previous latest quiet
  await send({ type: 'streamStart', streamId: 'l2', messageId: 'la2' });
  await send({ type: 'streamChunk', streamId: 'l2', delta: page });
  await send({ type: 'streamEnd', streamId: 'l2' });
  assert.ok(quiet(group('la1')) && !quiet(group('la2')), 'after a new lesson reply: the previous one is quiet, the new one shown');
  assert.equal(quietInside('la2'), 0, 'nothing in the new latest lesson reply is quiet');
}

async function main() {
  try {
    ({ App } = await import('../webview-ui/src/App'));
    await test_tc_0518_older_reply_row_is_quiet_and_latest_reply_row_is_not();
    await test_tc_0518_older_reply_actions_stay_reachable_by_keyboard_and_screen_reader();
    await test_tc_0518_new_reply_turns_the_previous_latest_row_quiet();
    await test_tc_0518_preview_and_work_time_are_one_quiet_line_per_turn();
    await test_tc_0518_stopped_turn_without_preview_invents_no_preview_line();
    await test_tc_0518_saved_preview_line_without_a_receipt_stays_visible();
    await test_tc_0518_lesson_older_reply_preview_and_retry_are_quiet_latest_is_not();
    console.log('PASS answer actions quiet: older vs latest, keyboard reach, new reply, merged status line');
  } finally { await act(async () => root.unmount()); Date.now = realNow; (performance as any).now = realPerf; globalThis.setInterval = realSet; globalThis.clearInterval = realClear; }
}
void main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
