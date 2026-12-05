// UX W2 — Stop keeps the reply written so far. The reducer test feeds chunks and a stop to the
// timeline; the DOM tests mount the real App on a fake clock and read what a learner sees.
import { mountPoint } from './fixtures/mini-dom.mjs';
import assert from 'node:assert/strict';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '../webview-ui/src/App';
import { emptyTimeline, timelineStart, timelineDelta, timelineEnd } from '../src/chatTimeline';
for (const name of ['Node', 'Element', 'HTMLElement']) (globalThis as any)[name] ??= (globalThis.window as any).Element;
const act = (React as any).act;
const STOP = '여기서 멈췄어요';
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
const UX = { coach: { naming_mode: 'fixed', fallback_name: 'HypeProof', naming_prompt_md: '', personality_prompt_md: '' }, suggestions: { initial: [], follow_up: [] }, hints: { short_input: { enabled: false, min_chars: 0, message_md: '' }, roll_input_button: { enabled: false, label: '', probe_md: '' } }, retry_button: { enabled: false, show_counter: false } };
const config = { model: 'claude-sonnet-5', hasToken: true, proxyUrl: 'http://localhost:8787', coach: { name: 'HypeProof', personality: '', configured: true },
  profile: { profile_id: 'p', activity_kind: 'personal', observation: null, lesson: null, rehearsal: null, welcome: { greeting_md: '안녕하세요' }, model_selection: null, ux: UX },
  activity: { id: 'p1', name: '내 작업', kind: 'personal', workspace: '/tmp/p', verified: true } };

// TC-0514
function test_tc_0514_stream_chunks_then_stopped_keep_text_and_set_stopped_flag() {
  let t = timelineStart(emptyTimeline(), 'a1', 1000, 0);
  t = timelineDelta(t, '안녕', 1001);
  t = timelineDelta(t, '하세요', 1002);
  t = timelineEnd(t, 1003, 'stopped', 3000);
  const reply = t.items.find((m) => m.role === 'assistant');
  assert.equal(reply?.content, '안녕하세요');
  assert.equal(reply?.stopped, true);
  const again = timelineEnd(t, 1004, 'stopped', 4000);
  assert.deepEqual(again.items.map((m) => [m.id, m.content, m.stopped]), t.items.map((m) => [m.id, m.content, m.stopped]), 'a repeated stop changes nothing');
}

// TC-0515
async function test_tc_0515_stopped_reply_shows_kept_text_then_stop_note_never_no_answer() {
  await act(async () => root.render(<App />)); await send({ type: 'config', config });
  await send({ type: 'streamStart', streamId: 's1', messageId: 'a1' });
  await send({ type: 'streamChunk', streamId: 's1', delta: '안녕하세요' });
  await send({ type: 'streamStopped', streamId: 's1' });
  await send({ type: 'streamChunk', streamId: 's1', delta: '늦은 청크' });
  await send({ type: 'streamStopped', streamId: 's1' });
  const text = all();
  assert.ok(text.includes('안녕하세요'), 'the kept text stays');
  assert.ok(text.indexOf(STOP) > text.indexOf('안녕하세요'), 'the stop note follows the kept text');
  assert.ok(!text.includes('답변 없음'), 'a reply with text is never "no answer"');
  assert.ok(!text.includes('늦은 청크'), 'a late chunk is not shown');
  assert.equal(count(text, STOP), 1, 'a repeated stop does not repeat the note');
}

// TC-0516
async function test_tc_0516_stopped_before_any_text_shows_only_the_stop_note() {
  await send({ type: 'history', messages: [{ id: 'u0', role: 'user', content: '이전 질문이에요', createdAt: 1 }, { id: 'a0', role: 'assistant', content: '이전 답이에요', createdAt: 2 }] });
  await send({ type: 'streamStart', streamId: 's2', messageId: 'a2' });
  await advance(3000);
  await send({ type: 'streamStopped', streamId: 's2' });
  const notes = byClass('hps-stop-note');
  assert.equal(notes.length, 1);
  assert.equal(String(notes[0].textContent).trim(), STOP, 'the reply shows exactly the stop note');
  assert.equal(byClass('hps-turn-elapsed').filter((e: any) => /3초/.test(String(e.textContent))).length, 0, 'no elapsed-time line for it');
  assert.ok(!/3초 뒤 멈췄어요/.test(all()), 'no elapsed text anywhere');
  assert.ok(!all().includes('답변 없음'));
  assert.ok(all().includes('이전 질문이에요') && all().includes('이전 답이에요'), 'earlier messages stay');
}

// TC-0517
async function test_tc_0517_stopped_reply_with_text_keeps_elapsed_line_and_one_short_note() {
  await send({ type: 'streamStart', streamId: 's3', messageId: 'a3' });
  await send({ type: 'streamChunk', streamId: 's3', delta: '쓰던 답' });
  await advance(3000);
  await send({ type: 'streamStopped', streamId: 's3' });
  const notes = byClass('hps-stop-note');
  const own = notes.filter((e: any) => String(e.textContent).trim() === STOP);
  assert.equal(own.length, 2, 'one note for the textless stop and one for this stop, same wording');
  assert.equal(count(all(), STOP), 2, 'each stopped reply says it exactly once');
  assert.ok(all().includes('3초 뒤 멈췄어요'), 'the elapsed line of a reply with text stays');
  for (const n of notes) assert.ok(!String(n.textContent).includes('\n') && String(n.textContent).length <= 20, 'one short line');
}

async function main() {
  try {
    test_tc_0514_stream_chunks_then_stopped_keep_text_and_set_stopped_flag();
    await test_tc_0515_stopped_reply_shows_kept_text_then_stop_note_never_no_answer();
    await test_tc_0516_stopped_before_any_text_shows_only_the_stop_note();
    await test_tc_0517_stopped_reply_with_text_keeps_elapsed_line_and_one_short_note();
    console.log('PASS chat stop keeps reply: reducer, kept text and note, textless stop, elapsed line');
  } finally { await act(async () => root.unmount()); Date.now = realNow; (performance as any).now = realPerf; globalThis.setInterval = realSet; globalThis.clearInterval = realClear; }
}
void main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
