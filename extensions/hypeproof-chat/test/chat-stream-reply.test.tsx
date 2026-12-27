// UX W1 — the coach's reply shows while it is being written. The real App is mounted and fed the
// host's messages (streamStart, streamChunk, ...) on a fake clock; what a learner sees is the text
// of the open assistant bubble.
import { click, mountPoint } from './fixtures/mini-dom.mjs';
import assert from 'node:assert/strict';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '../webview-ui/src/App';
for (const name of ['Node', 'Element', 'HTMLElement']) (globalThis as any)[name] ??= (globalThis.window as any).Element;
const act = (React as any).act;
let clock = 1700000000000;
const realNow = Date.now, realSet = globalThis.setInterval, realClear = globalThis.clearInterval;
Date.now = () => clock;
let seq = 0;
const timers = new Map<number, { fn: () => void; ms: number }>();
globalThis.setInterval = ((fn: () => void, ms: number) => { const id = ++seq; timers.set(id, { fn, ms }); return id; }) as any;
globalThis.clearInterval = ((id: number) => timers.delete(id)) as any;
const host: any = mountPoint(), root = createRoot(host);
const send = (data: any) => act(async () => { (globalThis.window as any).dispatchEvent({ type: 'message', data, bubbles: false }); });
const advance = (ms: number) => act(async () => { clock += ms; for (const t of [...timers.values()]) if (t.ms <= 1000) t.fn(); });
const has = (e: any, cls: string) => (e.getAttribute('class') ?? '').split(' ').includes(cls);
/** The text of the newest assistant bubble, as a learner reads it. */
const openReply = () => {
  const bubbles = host.findAll((e: any) => has(e, 'hps-msg-assistant'));
  return bubbles.length ? String(bubbles[bubbles.length - 1].textContent) : '';
};
const UX = { coach: { naming_mode: 'fixed', fallback_name: 'HypeProof', naming_prompt_md: '', personality_prompt_md: '' }, suggestions: { initial: [], follow_up: [] }, hints: { short_input: { enabled: false, min_chars: 0, message_md: '' }, roll_input_button: { enabled: false, label: '', probe_md: '' } }, retry_button: { enabled: false, show_counter: false } };
const config = { model: 'claude-sonnet-5', hasToken: true, proxyUrl: 'http://localhost:8787', coach: { name: 'HypeProof', personality: '', configured: true },
  profile: { profile_id: 'p', activity_kind: 'personal', observation: null, lesson: null, rehearsal: null, welcome: { greeting_md: '안녕하세요' }, model_selection: null, ux: UX },
  activity: { id: 'p1', name: '내 작업', kind: 'personal', workspace: '/tmp/p', verified: true } };
// Four chunks of ten characters each.
const CHUNKS = ['가나다라마바사아자차', '카타파하거너더러머버', '서어저처커터퍼허고노', '도로모보소오조초코토'];

// TC-0487
async function test_tc_0487_open_reply_shows_20_chars_at_3s_before_stream_end() {
  await act(async () => root.render(<App />)); await send({ type: 'config', config });
  await send({ type: 'streamStart', streamId: 's1', messageId: 'a1' });
  const seen: number[] = [];
  for (let i = 0; i < CHUNKS.length; i++) {
    await send({ type: 'streamChunk', streamId: 's1', delta: CHUNKS[i] });
    seen.push(CHUNKS.slice(0, i + 1).join('').length);
    if (i < CHUNKS.length - 1) await advance(900); // chunks at 0, 900, 1800, 2700 ms
  }
  await advance(300); // 3000 ms, no streamEnd yet
  const shown = openReply();
  assert.ok(CHUNKS.every((c) => shown.includes(c)) || shown.includes(CHUNKS.join('')), `the open reply shows what has arrived: ${shown}`);
  assert.ok([...CHUNKS.join('')].length >= 20 && shown.replace(/\s/g, '').length >= 20, 'at least 20 characters at 3 s');
  assert.ok(shown.includes(CHUNKS.join('')), 'all 40 characters are in the open reply');
  assert.equal(host.findAll((e: any) => has(e, 'hps-response-pending')).length, 0, 'no "preparing" row once text is arriving');
  await send({ type: 'streamEnd', streamId: 's1' });
  assert.ok(openReply().includes(CHUNKS.join('')), 'the final text equals the joined chunks');
}

async function test_stop_keeps_shown_text_and_drops_late_chunks() {
  await send({ type: 'streamStart', streamId: 's2', messageId: 'a2' });
  await send({ type: 'streamChunk', streamId: 's2', delta: '멈추기 전 답' });
  await send({ type: 'streamStopped', streamId: 's2' });
  await send({ type: 'streamChunk', streamId: 's2', delta: '늦게 온 청크' });
  assert.ok(openReply().includes('멈추기 전 답'), 'the part shown before Stop stays');
  assert.ok(!openReply().includes('늦게 온 청크'), 'a chunk after Stop is not shown');
}

async function test_error_after_partial_text_keeps_error_and_retry_flow() {
  await send({ type: 'streamStart', streamId: 's3', messageId: 'a3' });
  await send({ type: 'streamChunk', streamId: 's3', delta: '쓰던 중인 답' });
  await send({ type: 'streamError', streamId: 's3', error: '연결이 끊겼어요 테스트' });
  assert.ok(String(host.textContent).includes('연결이 끊겼어요 테스트'), 'the error is shown as before');
  assert.ok(openReply().includes('쓰던 중인 답'), 'the partial text stays beside the error');
  await send({ type: 'streamStart', streamId: 's3b', messageId: 'a3b' });
  assert.ok(!String(host.textContent).includes('연결이 끊겼어요 테스트'), 'a retry clears the error');
  await send({ type: 'streamChunk', streamId: 's3b', delta: '다시 쓴 답' });
  await send({ type: 'streamEnd', streamId: 's3b' });
  assert.ok(openReply().includes('다시 쓴 답'));
}

async function test_other_stream_and_repeated_start_do_not_touch_current_reply() {
  await send({ type: 'streamStart', streamId: 's4', messageId: 'a4' });
  await send({ type: 'streamChunk', streamId: 's4', delta: '현재 답' });
  await send({ type: 'streamStart', streamId: 's4', messageId: 'a4' });
  await send({ type: 'streamStart', streamId: 'other', messageId: 'a4x' });
  await send({ type: 'streamChunk', streamId: 'other', delta: '다른 스트림' });
  await send({ type: 'streamEnd', streamId: 'other' });
  assert.ok(openReply().includes('현재 답'), 'a repeated or foreign start does not clear the text');
  assert.ok(!openReply().includes('다른 스트림'), 'another stream text is not mixed in');
  await send({ type: 'streamChunk', streamId: 's4', delta: ' 이어서' });
  assert.ok(openReply().includes('현재 답 이어서'), 'the turn goes on');
  await send({ type: 'streamEnd', streamId: 's4' });
}

async function test_history_and_tool_rows_stay_when_a_new_reply_starts() {
  await send({ type: 'history', messages: [{ id: 'u0', role: 'user', content: '이전 질문이에요', createdAt: 1 }, { id: 'a0', role: 'assistant', content: '이전 답이에요', createdAt: 2 }] });
  await send({ type: 'streamStart', streamId: 's5', messageId: 'a5' });
  await send({ type: 'toolLog', streamId: 's5', id: 'tool1', icon: '', label: 'Write(index.html)', state: 'done', step: '파일을 쓰는 중', since: clock });
  await send({ type: 'streamChunk', streamId: 's5', delta: '새 답이에요' });
  const all = String(host.textContent);
  assert.ok(all.includes('이전 질문이에요') && all.includes('이전 답이에요'), 'earlier messages stay');
  assert.ok(all.includes('Write(index.html)'), 'the tool row stays');
  assert.ok(all.includes('새 답이에요'));
  await send({ type: 'streamEnd', streamId: 's5' });
  assert.ok(String(host.textContent).includes('Write(index.html)'), 'the tool row stays after the end');
}

async function main() {
  try {
    await test_tc_0487_open_reply_shows_20_chars_at_3s_before_stream_end();
    await test_stop_keeps_shown_text_and_drops_late_chunks();
    await test_error_after_partial_text_keeps_error_and_retry_flow();
    await test_other_stream_and_repeated_start_do_not_touch_current_reply();
    await test_history_and_tool_rows_stay_when_a_new_reply_starts();
    console.log('PASS chat stream reply: 3 s open reply, stop, error and retry, foreign stream, history and tools');
  } finally { await act(async () => root.unmount()); Date.now = realNow; globalThis.setInterval = realSet; globalThis.clearInterval = realClear; }
}
void click;
void main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
