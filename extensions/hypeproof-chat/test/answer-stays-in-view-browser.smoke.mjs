// REQ-STUDIO-ANSWER-STAYS-IN-VIEW — a line that comes above the conversation, or the card under an earlier answer that comes
// back after a turn, does not push the last answer under the edge. The shipped App, real host messages, synthetic data.
//   node --experimental-strip-types test/answer-stays-in-view-browser.smoke.mjs
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { chatConfig } from './sx-screen-fixtures.mjs';
import { findChromium, launch } from './lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER === '1') throw Error('Chromium required');
  console.log('NOT RUN answer-stays-in-view: no Chromium');
  process.exit(0);
}
const root = fileURLToPath(new URL('../webview-ui/', import.meta.url));
const app = await build({ entryPoints: [root + 'src/main.tsx'], bundle: true, platform: 'browser', format: 'iife', outdir: 'answer-view', write: false, loader: { '.svg': 'dataurl' }, logLevel: 'silent' });
const css = app.outputFiles.find(f => f.path.endsWith('.css')).text, script = app.outputFiles.find(f => f.path.endsWith('.js')).text;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const lesson = chatConfig(3, { effort: undefined });
for (const step of lesson.profile.lesson.content.steps) delete step.ui;
delete lesson.profile.lesson.content.learning;
const withLine = { ...lesson, update: { version: '2027.101.0', sizeBytes: 1, notes: '', releaseUrl: 'https://example.org/r', heldForClass: true } };
const SHORT = '다 했어요.', LONG = Array.from({ length: 30 }, (_, i) => `${i + 1}번째 줄이에요. 천천히 읽어 보세요.`).join('\n\n');
const LIST = `document.querySelector('.hps-messages')`;

let browser, run, host, cases = 0;
/** One conversation in a class window of 1024x682, as after opening Studio again. `offer`: the card under the first answer. */
const conversation = async (turns, offer, body) => {
  browser = await launch(bin); run = code => browser.evaluate(code);
  host = data => run(`window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(data)}}))`);
  const card = async () => { await host({ type: 'accuracyEducation', requestId: await run(`window.posted.filter(m=>m.type==='accuracyEducationRequest').at(-1).requestId`), offer }); await wait(250); };
  const config = async value => { await host({ type: 'config', config: value }); await wait(250); };
  const ask = async (answer, step) => {
    await run(`document.querySelector('.hps-input textarea').focus()`); await browser.send('Input.insertText', { text: '안녕' });
    for (const type of ['keyDown', 'keyUp']) await browser.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) });
    await wait(300);
    const sent = JSON.parse(await run(`JSON.stringify(window.posted.filter(m=>m.type==='sendMessage').at(-1)??null)`)); assert.ok(sent, 'the message is sent');
    await host({ type: 'streamStart', streamId: 's1', messageId: 'new', userMessageId: sent.userMessageId });
    await host({ type: 'streamChunk', streamId: 's1', delta: answer }); await wait(300); if (step) await host({ type: 'toolLog', streamId: 's1', ...step }); await host({ type: 'streamEnd', streamId: 's1' }); await wait(600);
  };
  const look = () => run(`(()=>{const n=${LIST},v=n.getBoundingClientRect(),a=[...document.querySelectorAll('[data-message-id] .hps-msg-body')].at(-1).getBoundingClientRect();return {top:Math.round(n.scrollTop),gap:Math.round(n.scrollHeight-n.scrollTop-n.clientHeight),over:n.scrollHeight>n.clientHeight+60,under:Math.round(a.bottom-v.bottom),first:Math.round(a.top-v.top),line:!!document.querySelector('.hps-update-line'),card:!!document.querySelector('.hps-accuracy-card')}})()`);
  try {
    await browser.load(`<html lang="ko"><style>${css}</style><body class="vscode-dark" style="margin:0"><div id="root"></div><script>
      if(!crypto.randomUUID){let n=0;crypto.randomUUID=()=>'00000000-0000-4000-8000-'+String(++n).padStart(12,'0');}window.posted=[];
      window.acquireVsCodeApi=()=>({postMessage(m){posted.push(m)},getState:()=>undefined,setState(){}});</script><script>${script}</script></body></html>`, { width: 1024, height: 682, dark: true, appReady: true });
    await config(lesson);
    await host({ type: 'history', messages: Array.from({ length: turns }, (_, i) => [{ id: `u${i}`, role: 'user', content: '안녕', createdAt: 2 * i + 1 }, { id: `a${i}`, role: 'assistant', content: SHORT, createdAt: 2 * i + 2 }]).flat() });
    await wait(600); await body({ card, config, ask, look });
  } finally { await browser.close(); }
  cases++;
};
const offer = { scope: 's', messageId: 'a0' };
const wheelTo = async top => { await run(`${LIST}.dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:-120}));${LIST}.scrollTop=${top}`); await wait(200); };

await conversation(4, null, async ({ config, look }) => {
  const before = await look(); assert.ok(before.over && before.gap <= 1, `the old conversation stands at its end: ${JSON.stringify(before)}`);
  await config(withLine); const m = await look();
  assert.ok(m.line, 'the line is drawn'); assert.ok(m.gap <= 1 && m.under <= 0, `the version line comes: still at the end: ${JSON.stringify(m)}`);
  await config(lesson); assert.ok((await look()).gap <= 1, 'and when it goes');
});
for (const line of [false, true]) await conversation(1, offer, async ({ card, config, ask, look }) => {
  if (line) await config(withLine);
  await card(); const before = await look(); assert.ok(before.card && before.gap <= 1, `the card comes: still at the end: ${JSON.stringify(before)}`);
  await ask(SHORT); await config(line ? withLine : lesson); assert.equal((await look()).card, false, 'the card waits for the host after the turn');
  await card(); const m = await look();
  assert.ok(m.card && m.under <= 0 && m.first >= 0, `the card comes back above the new answer${line ? ', with the line' : ''}: the answer is whole in view: ${JSON.stringify(m)}`);
});
await conversation(1, offer, async ({ card, config, ask, look }) => {
  await card(); await ask(LONG); let m = await look(); assert.ok(Math.abs(m.first) <= 1 && m.under > 200, `a long answer opens at its first line: ${JSON.stringify(m)}`);
  await config(withLine); await card(); m = await look(); assert.ok(m.card && Math.abs(m.first) <= 1, `card and line come: still at its first line: ${JSON.stringify(m)}`);
  await wheelTo(m.top + 300); const reading = await look(); await config(lesson); await card(); m = await look();
  assert.ok(m.first < -100 && m.gap > 100, `reading on by hand: not taken back to the first line: ${JSON.stringify([reading, m])}`);
  await wheelTo(99999); await wheelTo((await look()).top - 30); const near = await look(); assert.ok(near.gap > 1 && near.gap <= 48, JSON.stringify(near));
  await config(withLine); m = await look(); assert.ok(Math.abs(m.first - near.first) <= 1, `a little above the end by hand: the place stays: ${JSON.stringify([near, m])}`);
  await config(lesson); assert.equal((await look()).card, false); // no card that leaves with the next config: only the line changes the list
  await wheelTo(99999);
  // A scroll event may come after the list became shorter and before its observer: here it always does.
  await run(`new MutationObserver((_,o)=>{if(document.querySelector('.hps-update-line')){o.disconnect();${LIST}.dispatchEvent(new Event('scroll'));}}).observe(document.body,{childList:true,subtree:true})`);
  await config(withLine); m = await look(); assert.ok(m.gap <= 1 && m.under <= 0, `read to its end by hand: the end stays in view: ${JSON.stringify(m)}`);
});
// What comes under a finished answer (the card, a running preview, a line above meanwhile) never pushes its first line out, whatever comes first.
const preview = { type: 'runningProcesses', entries: [{ id: 'p', kind: 'preview', purpose: '미리보기', folder: '.', state: 'running' }] };
for (const order of ['together', 'together line', 'card', 'preview card', 'card preview', 'card preview line', 'preview card line', 'line card preview']) await conversation(4, { scope: 's', messageId: 'new' }, async ({ card, config, ask, look }) => {
  // The list as high as in a class window with its own title bar, tabs and help line: answer, card and preview do not fit together.
  await browser.send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 500, deviceScaleFactor: 1, mobile: false }); await wait(400);
  await ask(SHORT); const before = await look(); assert.ok(before.over && before.first >= 0 && before.under <= 0, JSON.stringify(before));
  for (const what of order.split(' ')) { if (what === 'card') await card(); else if (what === 'together') {
    const requestId = await run(`window.posted.filter(m=>m.type==='accuracyEducationRequest').at(-1).requestId`), one = data => `window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(data)}}));`;
    await run(one(preview) + one({ type: 'accuracyEducation', requestId, offer: { scope: 's', messageId: 'new' } })); await wait(250);
  } else if (what === 'preview') { await host(preview); await wait(250); } else { await config(withLine); await card(); } }
  const m = await look(); assert.ok(m.card, 'the card is drawn'); assert.ok(m.first >= -1 && m.under <= 0, `${order}: the answer stays whole in view: ${JSON.stringify([before, m])}`);
});
// The same when a line of a step follows the answer: the answer counts, not that line.
await conversation(4, { scope: 's', messageId: 'new' }, async ({ ask }) => {
  await browser.send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 500, deviceScaleFactor: 1, mobile: false }); await wait(400);
  await ask('눌러 보세요.', { id: 'reveal-1', icon: '', label: '미리보기를 열었어요', state: 'done' });
  const first = () => run(`(()=>{const e=[...document.querySelectorAll('[data-message-id] .hps-msg-body')].filter(e=>e.textContent.includes('눌러 보세요.')).at(-1);return Math.round(e.getBoundingClientRect().top-${LIST}.getBoundingClientRect().top)})()`);
  const before = await first(); assert.ok(before >= 0, `${before}`);
  const requestId = await run(`window.posted.filter(m=>m.type==='accuracyEducationRequest').at(-1).requestId`), one = data => `window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(data)}}));`;
  await run(one(preview) + one({ type: 'accuracyEducation', requestId, offer: { scope: 's', messageId: 'new' } })); await wait(250);
  const now = await first(); assert.ok(now >= -1, `the answer before the step line stays in view: ${before}, then ${now}`);
});
// The first made page: preview, a step, the page's box and the card come around the end of a short or long answer, in any order and close together or not.
const BOXES = { end: { type: 'streamEnd', streamId: 's1' }, preview, step: { type: 'toolLog', streamId: 's1', id: 't1', icon: '', label: '미리보기를 열었어요', state: 'done' }, line: { type: 'config', config: withLine },
  page: { type: 'pageCardsState', cards: [{ turnId: 't0', anchorId: 'new', pages: [{ path: 'index.html', kind: 'added' }] }] } };
for (const text of [SHORT, LONG]) for (const [gap, plan] of [[0, 'preview step page end card'], [60, 'preview step page end card'], [400, 'preview step end card page'], [400, 'preview step end page card'], [60, 'end page preview card'], [400, 'end page preview card'], [60, 'step end preview page card line']])
  await conversation(1, { scope: 's', messageId: 'new' }, async ({ look }) => {
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 500, deviceScaleFactor: 1, mobile: false }); await wait(400);
    await run(`document.querySelector('.hps-input textarea').focus()`); await browser.send('Input.insertText', { text: '안녕' });
    for (const type of ['keyDown', 'keyUp']) await browser.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) });
    await wait(300); await host({ type: 'streamStart', streamId: 's1', messageId: 'new', userMessageId: JSON.parse(await run(`JSON.stringify(window.posted.filter(m=>m.type==='sendMessage').at(-1))`)).userMessageId });
    await host({ type: 'streamChunk', streamId: 's1', delta: text }); await wait(300);
    for (const what of plan.split(' ')) {
      if (what === 'card') await run(`window.dispatchEvent(new MessageEvent('message',{data:{type:'accuracyEducation',requestId:window.posted.filter(m=>m.type==='accuracyEducationRequest').at(-1).requestId,offer:{scope:'s',messageId:'new'}}}))`);
      else await host(BOXES[what]);
      await wait(gap);
    }
    await wait(700); const m = await look();
    assert.ok(m.first >= -1 && m.first < 200 && (text === LONG || m.under <= 0), `${plan}, ${gap} ms apart, ${text === LONG ? 'long' : 'short'}: the answer stands at its first line: ${JSON.stringify(m)}`);
  });
// The list still glides to its end when the page is busy for a moment and then gets the end of the answer and every box in one task (#5559).
for (const turns of [1, 4]) for (const [before, busy, after] of [[20, 170, 0], [40, 170, 0], [80, 170, 0], [40, 400, 0], [40, 170, 400]]) await conversation(turns, null, async ({ look }) => {
  await browser.send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 500, deviceScaleFactor: 1, mobile: false }); await wait(400);
  await run(`document.querySelector('.hps-input textarea').focus()`); await browser.send('Input.insertText', { text: '안녕' });
  for (const type of ['keyDown', 'keyUp']) await browser.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) });
  await wait(300); await host({ type: 'streamStart', streamId: 's1', messageId: 'new', userMessageId: JSON.parse(await run(`JSON.stringify(window.posted.filter(m=>m.type==='sendMessage').at(-1))`)).userMessageId }); await wait(400);
  const one = data => `window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(data)}}));`;
  // `after`: busy once more right after the place was set.
  if (after) await run(`new MutationObserver((_,o)=>{o.disconnect();const t=performance.now();while(performance.now()-t<${after});}).observe(${LIST},{attributes:true,attributeFilter:['data-answer-held']})`);
  await run(`${one(BOXES.step)}${one({ type: 'streamChunk', streamId: 's1', delta: SHORT })}setTimeout(()=>{const t=performance.now();while(performance.now()-t<${busy});${one(BOXES.end)}${one(preview)}${one(BOXES.page)}},${before})`);
  await wait(1200 + busy + after); const m = await look(); assert.ok(m.first >= -1 && m.under <= 0, `${before} ms after the answer, busy for ${busy} ms and ${after} ms more: the answer stays whole in view: ${JSON.stringify(m)}`);
  // The browser may hold any place again from the next turn on.
  assert.equal(await run(`${LIST}.hasAttribute('data-answer-held')`), true); await host({ type: 'streamStart', streamId: 's3', messageId: 'next' }); await wait(100); assert.equal(await run(`${LIST}.hasAttribute('data-answer-held')`), false);
});
// Read to its end by hand, its first line a little above the edge: the card under an earlier answer does not bring that line back and hide the last one.
for (const lines of [8, 10]) await conversation(1, offer, async ({ card, look }) => {
  await host({ type: 'history', messages: ['다 했어요.', Array.from({ length: lines }, () => '한 줄이에요.').join('\n\n')].flatMap((content, i) => [{ id: `u${i}`, role: 'user', content: '안녕', createdAt: 2 * i + 1 }, { id: `a${i}`, role: 'assistant', content, createdAt: 2 * i + 2 }]) });
  await wait(500); await wheelTo(99999); const before = await look(); assert.ok(before.first < -1 && before.first > -140 && before.under <= 0, JSON.stringify(before));
  await card(); const m = await look(); assert.ok(m.card && m.under <= 0, `${lines} lines: the end stays in view: ${JSON.stringify([before, m])}`);
});
// An answer a little taller than the list: it opens at its first line with its last one just under the edge, and stays so.
await conversation(1, offer, async ({ card, config, ask, look }) => {
  await config(withLine); await card(); await ask(Array.from({ length: 6 }, () => '한 줄이에요.').join('\n\n')); let m = await look();
  assert.ok(Math.abs(m.first) <= 1 && m.gap > 1 && m.gap <= 48, `a little taller than the list: ${JSON.stringify(m)}`);
  await config(withLine); await card(); m = await look();
  assert.ok(m.card && Math.abs(m.first) <= 1, `the card comes back: still at its first line: ${JSON.stringify(m)}`);
});
await conversation(6, null, async ({ config, look }) => {
  await wheelTo(40); const up = await look(); assert.ok(up.gap > 200, 'the reader went up');
  await config(withLine); assert.equal((await look()).top, up.top, 'a reader further up by hand stays there');
});
await conversation(6, null, async ({ config, look }) => {
  await run(`${LIST}.scrollTop=40`); await wait(200); await config(withLine); assert.equal((await look()).top, 40, 'a place a button went to stays too');
});
// An answer that is still growing does not pull the reader to its last line when the list changes its size meanwhile.
await conversation(1, null, async ({ config, look }) => {
  await host({ type: 'streamStart', streamId: 's2', messageId: 'grow' });
  for (const part of LONG.match(/[^]{1,200}/g)) { await host({ type: 'streamChunk', streamId: 's2', delta: part }); await wait(60); }
  await wait(300); const before = await look(); await config(withLine); const m = await look();
  assert.ok(before.gap > 200, `further down than the reader: ${JSON.stringify(before)}`);
  assert.equal(m.top, before.top, `the line comes meanwhile: the place stays: ${JSON.stringify([before, m])}`);
});
// A card offered under an earlier answer leaves with any new config, also while the next answer grows; it may come back after a stopped one.
const grow = async () => { await host({ type: 'streamStart', streamId: 's2', messageId: 'grow' }); await wait(300); for (const part of LONG.match(/[^]{1,200}/g)) { await host({ type: 'streamChunk', streamId: 's2', delta: part }); await wait(60); } await wait(300); };
for (const value of [withLine, lesson]) await conversation(1, offer, async ({ card, config, look }) => {
  await card(); await grow(); const before = await look(); assert.ok(before.gap > 200, JSON.stringify(before));
  await config(value); assert.equal((await look()).top, before.top, 'the card leaves while an answer grows: the place stays');
});
await conversation(1, offer, async ({ card, look }) => {
  await grow(); await host({ type: 'streamStopped', streamId: 's2' }); await wait(1200);
  const before = await look(); await card(); const m = await look();
  assert.ok(before.gap <= 1 && m.card && m.gap <= 1 && Math.abs(m.first - before.first) <= 1, `a stopped answer stands at its end, and stays there when the card comes: ${JSON.stringify([before, m])}`);
});
// Something in the conversation gets taller by itself (a picture that loads): no scroll and no message tells of it.
await conversation(4, null, async ({ config, look }) => {
  await run(`[...document.querySelectorAll('[data-message-id] .hps-msg-body')].at(-1).style.minHeight='900px'`); await wait(200);
  const before = await look(); assert.ok(before.gap > 200, JSON.stringify(before));
  await config(withLine); assert.equal((await look()).top, before.top, 'the line comes after it: the place stays');
});
// Another width or text size sets the text above anew: who reads further up keeps the paragraph.
const WORDS = '이 문장은 창의 너비에 따라 줄이 바뀌는 조금 긴 글이에요. 천천히 읽어 보세요. 그리고 또 이어집니다. ';
const big = n => Array.from({ length: n }, (_, i) => `${i + 1}. ` + WORDS.repeat(6)).join('\n\n');
const width = async w => { await browser.send('Emulation.setDeviceMetricsOverride', { width: w, height: 682, deviceScaleFactor: 1, mobile: false }); await wait(400); };
const history = async () => { await host({ type: 'history', messages: Array.from({ length: 6 }, (_, i) => [{ id: `u${i}`, role: 'user', content: '안녕', createdAt: 2 * i + 1 }, { id: `a${i}`, role: 'assistant', content: big(3), createdAt: 2 * i + 2 }]).flat() }); await wait(500); };
const reading = () => run(`(()=>{const n=${LIST},t=n.getBoundingClientRect().top+2;return [...n.querySelectorAll('[data-message-id] p')].findIndex(e=>e.getBoundingClientRect().bottom>t)})()`);
for (const [from, to, part] of [[620, 1400, 0.6], [1000, 1200, 0.9]]) await conversation(1, null, async ({ look }) => {
  await width(from); await history(); await wheelTo(99999); await wheelTo(Math.round((await look()).top * part));
  const place = await reading(); await width(to); const now = await reading();
  // The paragraph cut by the upper edge gets shorter and may leave: then the next one is the first.
  assert.ok(now >= place && now <= place + 1, `${from} to ${to}: the same paragraph: ${place}, then ${now}`); assert.ok((await look()).gap > 100);
});
await conversation(1, null, async ({ config, look }) => {
  await width(900); await config({ ...lesson, textSize: 'xlarge' }); await history(); await wheelTo(99999); await wheelTo(Math.round((await look()).top * 0.9));
  await config(withLine); const m = await look(); assert.ok(m.gap > 100, `smaller text and the line together: not taken to the end: ${JSON.stringify(m)}`);
});
await conversation(1, null, async ({ ask, look }) => {
  await width(620); await history(); await ask(big(4)); const before = await look(); assert.ok(Math.abs(before.first) <= 1, JSON.stringify(before));
  await width(1400); const m = await look(); assert.ok(Math.abs(m.first) <= 1, `a long answer at its first line stays there in a wider window: ${JSON.stringify(m)}`);
});
await conversation(1, null, async ({ look }) => {
  await width(620); await history(); await wheelTo(99999); await width(1400); assert.ok((await look()).gap <= 1, 'at the end: still at the end in a wider window');
});
console.log(`PASS answer-stays-in-view: ${cases} cases`);
