import { mountPoint } from './fixtures/mini-dom.mjs';
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '../webview-ui/src/App';
import { ToolLine } from '../webview-ui/src/ChatPanel';
import { emptyTimeline, timelineStart, timelineTool, timelineEnd } from '../src/chatTimeline';
import type { ChatMessage } from '../src/protocol';

for (const name of ['Node', 'Element', 'HTMLElement']) (globalThis as any)[name] ??= (globalThis.window as any).Element;
const act = (React as any).act;
const config = {
  model: 'claude-sonnet-5', hasToken: true, proxyUrl: 'http://localhost:8787',
  coach: { name: '코치', personality: '', configured: true },
  activity: { id: 'synthetic', name: '시간 확인', kind: 'personal', workspace: '/synthetic', verified: true },
  profile: { profile_id: 'synthetic', activity_kind: 'personal', lesson: null, observation: null,
    welcome: { greeting_md: '안녕하세요' }, ux: {
      coach: { naming_mode: 'fixed', fallback_name: '코치', naming_prompt_md: '', personality_prompt_md: '' },
      suggestions: { initial: [], follow_up: [] },
      hints: { short_input: { enabled: false, min_chars: 0, message_md: '' }, roll_input_button: { enabled: false, label: '', probe_md: '' } },
      retry_button: { enabled: false, show_counter: false },
    } },
};
const message = (state: 'running' | 'done' = 'running'): ChatMessage => ({
  id: 'think-0', role: 'tool', content: '', createdAt: 0, tool: { icon: '💭', label: '합성 생각 내용', state },
});
async function fixture(app = true) {
  mock.timers.enable({ apis: ['Date', 'setInterval'], now: 0 });
  const host: any = mountPoint(), root = createRoot(host);
  const send = (data: any) => act(async () => { (window as any).dispatchEvent({ type: 'message', data, bubbles: false }); });
  const tick = (ms: number) => act(async () => { mock.timers.tick(ms); });
  const render = (m: ChatMessage) => act(async () => root.render(<ToolLine message={m} onReport={() => {}} />));
  const labels = () => host.querySelectorAll('.hps-tool-label').map((e: any) => e.textContent);
  const start = (id = 'one') => send({ type: 'streamStart', streamId: id, messageId: `answer-${id}` });
  const tool = (state = 'running', id = 'one', extra = {}) => send({ type: 'toolLog', streamId: id, id: 'think-0', icon: '💭', label: '합성 생각 내용', state, ...extra });
  if (app) { await act(async () => root.render(<App />)); await send({ type: 'config', config }); }
  return { host, send, tick, render, labels, start, tool, close: async () => {
    await act(async () => root.unmount()); mock.timers.reset(); host.remove();
  } };
}

async function test_tc_0833_tc_0780_thinkingRowLiveTimer_app_without_progress() {
  const f = await fixture();
  try { await f.start(); await f.tool(); await f.tick(3000); assert.deepEqual(f.labels(), ['생각하는 중 · 3초']); }
  finally { await f.close(); }
}
async function test_tc_0834_thinkingRowLiveTimer_floor_boundaries() {
  const f = await fixture(false);
  try {
    await f.render(message());
    let previous = 0;
    for (const [time, seconds] of [[0, 0], [999, 0], [1000, 1], [2999, 2], [3000, 3]]) {
      await f.tick(time - previous); previous = time;
      assert.deepEqual(f.labels(), [`생각하는 중 · ${seconds}초`], `${time}ms`);
    }
  } finally { await f.close(); }
}
async function test_tc_0835_tc_0781_thinkingRowLiveTimer_app_freezes_completion() {
  const f = await fixture();
  try {
    await f.start(); await f.tool(); await f.tick(3000); await f.tool('done');
    await f.send({ type: 'streamEnd', streamId: 'one' });
    assert.deepEqual(f.labels(), ['3초 생각함']); await f.tick(5000);
    assert.deepEqual(f.labels(), ['3초 생각함']);
  } finally { await f.close(); }
}
async function test_tc_0836_thinkingRowLiveTimer_fractional_completion() {
  const f = await fixture(false);
  try {
    await f.render(message()); await f.tick(3999); await f.render(message('done'));
    assert.deepEqual(f.labels(), ['3초 생각함']); await f.tick(4001);
    assert.deepEqual(f.labels(), ['3초 생각함']);
  } finally { await f.close(); }
}
async function thinkingRowLiveTimer_repeated_progress_and_terminal_events() {
  const f = await fixture();
  try {
    await f.start(); await f.tool('running', 'one', { at: 0 }); await f.tick(1500);
    await f.tool('running', 'one', { at: 1500 }); await f.tick(1500);
    assert.deepEqual(f.labels(), ['생각하는 중 · 3초']);
    await f.tool('done', 'one', { at: 3000 }); await f.tick(1000);
    await f.tool('done', 'one', { at: 4000 }); await f.tool('running', 'one', { at: 4000 });
    assert.deepEqual(f.labels(), ['3초 생각함'], 'late updates cannot restart a completed row');
  } finally { await f.close(); }
}
async function thinkingRowLiveTimer_retry_after_failure_or_cancel() {
  for (const terminal of ['streamError', 'streamStopped']) {
    const f = await fixture();
    try {
      await f.start(); await f.tool(); await f.tick(3000); await f.tool('done');
      await f.send({ type: terminal, streamId: 'one', error: '합성 오류' });
      await f.start('two'); await f.tool('running', 'two');
      assert.deepEqual(f.labels(), ['3초 생각함', '생각하는 중 · 0초']);
      await f.tool('done', 'one', { at: 9000 }); await f.tick(2000);
      assert.deepEqual(f.labels(), ['3초 생각함', '생각하는 중 · 2초']);
      await f.send({ type: terminal, streamId: 'two', error: '합성 오류' });
      const stopped = f.labels(); await f.tick(5000); assert.deepEqual(f.labels(), stopped, 'ended run stops ticking');
      await f.start('three'); await f.tool('running', 'three'); await f.tick(1000);
      assert.equal(f.labels().at(-1), '생각하는 중 · 1초');
      assert.equal(f.labels()[0], '3초 생각함');
    } finally { await f.close(); }
  }
}
async function thinkingRowLiveTimer_saved_and_legacy_history() {
  // Host persistence uses this same reducer. Restore its JSON through the real App bridge.
  let saved = timelineStart(emptyTimeline(), 'saved-answer', 0);
  saved = timelineTool(saved, { id: 'think-0', icon: '💭', label: '합성 내용', state: 'running', at: 0 }, 0);
  saved = timelineTool(saved, { id: 'think-0', icon: '💭', label: '합성 내용', state: 'done', at: 3999 }, 3999);
  saved = timelineEnd(saved, 3999);
  const f = await fixture();
  try {
    await f.tick(8000);
    await f.send({ type: 'history', messages: JSON.parse(JSON.stringify(saved.items)) });
    assert.deepEqual(f.labels(), ['3초 생각함']); await f.tick(10000);
    assert.deepEqual(f.labels(), ['3초 생각함']);
    await f.send({ type: 'history', messages: [message('done')] });
    const legacy = f.labels(); assert.equal(legacy.length, 1); assert.doesNotMatch(legacy[0], /생각하는 중/);
    await f.tick(10000); assert.deepEqual(f.labels(), legacy);
  } finally { await f.close(); }
}
async function thinkingRowLiveTimer_deferred_fence_keeps_event_times() {
  const f = await fixture();
  try {
    await f.start(); await f.send({ type: 'streamChunk', streamId: 'one', delta: '```html\n' });
    await f.tool(); await f.tick(3999); await f.tool('done'); await f.tick(4001);
    await f.send({ type: 'streamChunk', streamId: 'one', delta: '<p>합성</p>\n```' });
    assert.deepEqual(f.labels(), ['3초 생각함']);
  } finally { await f.close(); }
}
async function main() {
  for (const test of [test_tc_0833_tc_0780_thinkingRowLiveTimer_app_without_progress, test_tc_0834_thinkingRowLiveTimer_floor_boundaries,
    test_tc_0835_tc_0781_thinkingRowLiveTimer_app_freezes_completion, test_tc_0836_thinkingRowLiveTimer_fractional_completion,
    thinkingRowLiveTimer_repeated_progress_and_terminal_events, thinkingRowLiveTimer_retry_after_failure_or_cancel,
    thinkingRowLiveTimer_saved_and_legacy_history, thinkingRowLiveTimer_deferred_fence_keeps_event_times]) {
    await test(); console.log(`PASS ${test.name}`);
  }
}
void main().then(() => process.exit(0), e => { console.error(e); process.exit(1); });
