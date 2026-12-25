// REQ-M30 / REQ-STUDIO-DOCTOR: a class seat without the work tool is told once, in one sentence. The line above the chat says
// it; while that line is really on the screen the conversation stays quiet, and in every other case the line in the
// conversation stands. The shipped App in headless Chromium, with the shipped stylesheet and synthetic data.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { chatConfig } from './sx-screen-fixtures.mjs';
import { findChromium, launch } from './lib/headless-chromium.mjs';
import { doctorNotice, DOCTOR_CLASS_SDK_TEXT } from '../src/studioDoctor.ts';
import { coachDegradedNotice, degradedLineId } from '../src/coachIdentity.ts';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER === '1') throw Error('Chromium required');
  console.log('NOT RUN missing-tool-once-browser: no Chromium');
  process.exit(0);
}
const root = fileURLToPath(new URL('../webview-ui/', import.meta.url));
const app = await build({ entryPoints: [root + 'src/main.tsx'], bundle: true, platform: 'browser', format: 'iife', outdir: 'notice-assets', write: false, loader: { '.svg': 'dataurl' }, logLevel: 'silent' });
const css = app.outputFiles.find(f => f.path.endsWith('.css')).text;
const script = app.outputFiles.find(f => f.path.endsWith('.js')).text;
const browser = await launch(bin);
const delay = (ms = 120) => new Promise(resolve => setTimeout(resolve, ms));
const host = async data => { await browser.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(data)}}))`); await delay(); };

const folded = chatConfig(3);
const withBlock = structuredClone(folded);
for (const step of folded.profile.lesson.content.steps) delete step.ui;
const noLesson = chatConfig(3, { profile: { ...chatConfig(3).profile, lesson: null } });
const seats = { 'lesson without a work block': folded, 'lesson with a work block': withBlock, 'no lesson': noLesson };
const turn = (n, said) => [{ id: `u${n}`, role: 'user', content: '이어서 고쳐 줘', createdAt: n * 10 }, ...said, { id: `a${n}`, role: 'assistant', content: '고쳤어요. 눌러 보세요. '.repeat(12), createdAt: n * 10 + 5 }];
const history = label => [
  ...turn(1, [{ id: degradedLineId('s1'), role: 'tool', content: '', createdAt: 12, tool: { icon: '', label, state: 'done' } }]),
  ...[2, 3, 4].flatMap(n => turn(n, [])),
];
const top = (code, classSeat, id = 'sdk') => ({ type: 'doctorNotice', notice: doctorNotice({ id, status: 'fail', code, ...(id === 'sdk' ? { fix: 'reseed_sdk' } : {}) }, 'n1', classSeat) });

async function open(config, label, width, height) {
  await browser.load(`<html lang="ko"><style>${css}</style><body class="vscode-dark"><div id="root"></div><script>
    window.posted=[];window.acquireVsCodeApi=()=>({postMessage:m=>posted.push(m),getState:()=>undefined,setState:()=>{}});
    </script><script>${script}</script></body></html>`, { width, height, dark: true, appReady: true });
  await host({ type: 'config', config });
  await host({ type: 'history', messages: history(label) });
}
const look = () => browser.evaluate(`(()=>{const e=document.querySelector('[data-doctor-notice]'),r=e?.getBoundingClientRect(),s=document.scrollingElement;
  return {vh:innerHeight,top:e&&{text:e.querySelector('span').textContent,y:Math.round(r.top),bottom:Math.round(r.bottom)},notes:[...document.querySelectorAll('.hps-context-note')].map(n=>n.textContent),room:s.scrollHeight-s.clientHeight,at:s.scrollTop}})()`);
const scroll = async y => { await browser.evaluate(`document.scrollingElement.scrollTop=${y}`); await delay(200); };
/** How often the child can read the news: the line above when at least half of it is in the window, and every line in the conversation. */
const told = m => m.notes.filter(n => n === DOCTOR_CLASS_SDK_TEXT).length + (m.top?.text === DOCTOR_CLASS_SDK_TEXT && m.top.bottom + m.top.y >= 0 && m.top.y < m.vh ? 1 : 0);
const once = async (tag, above) => {
  const first = await look(); await delay(250); const m = await look();
  assert.deepEqual([first.notes.length, first.top?.y], [m.notes.length, m.top?.y], `${tag}: it stays as it is`);
  assert.equal(told(m), 1, `${tag}: told exactly once: ${JSON.stringify(m)}`);
  assert.equal(m.notes.length, above ? 0 : 1, `${tag}: ${above ? 'by the line above the chat' : 'by the line in the conversation'}`);
  return m;
};
let cases = 0, scrolledAway = 0;
try {
  for (const [name, seat] of Object.entries(seats)) for (const [width, height] of [[1200, 800], [800, 733], [600, 480], [400, 360]]) {
    const tag = `${name}, ${width}x${height}`;
    await open(seat, DOCTOR_CLASS_SDK_TEXT, width, height);
    await once(`${tag}, not checked yet`, false);
    await host(top('sdk_missing', true));
    await scroll(0); const m = await once(`${tag}, line above`, true);
    // The line takes its height from the panel (REQ-STUDIO-CLASS-CHAT-VISIBLE), so the page is not taller than the window. Should
    // it be one day, the line above can be scrolled away and comes back with the page: here the test makes the page taller.
    assert.equal(m.room, 0, `${tag}: the page is no taller than the window`);
    await browser.evaluate(`document.body.style.paddingBottom='1200px'`); await delay();
    assert.ok((await look()).room > m.top.bottom, `${tag}: the page can be scrolled now`);
    scrolledAway++; await scroll(1e6); await once(`${tag}, scrolled away`, false); await scroll(0); await once(`${tag}, scrolled back`, true);
    await browser.evaluate(`document.body.style.paddingBottom=''`); await delay();
    // The report form takes the place of the line above.
    await host({ type: 'problemReportForm', form: { id: 'f1', reason: 'manual', details: [], contactPrompt: '연락처', contactPlaceholder: '', recentTurns: 0, autoReport: true, logs: { available: false, checked: false, errorCount: 0 } } });
    assert.equal((await look()).top, null, `${tag}: the form is open`); await once(`${tag}, report form open`, false);
    await browser.evaluate(`document.querySelector('[data-problem-cancel]').click()`); await delay(500);
    await scroll(0); await once(`${tag}, report form closed`, true);
    await browser.evaluate(`document.querySelector('[data-doctor-notice] button:last-child').click()`); await delay();
    assert.equal((await look()).top, null, `${tag}: the line above is closed`); await once(`${tag}, line above closed`, false);
    cases++;
  }
  assert.equal(scrolledAway, cases, 'the line above was scrolled away at every seat and window');

  // Another finding above the chat says nothing about the tool: the line in the conversation stands.
  await open(folded, DOCTOR_CLASS_SDK_TEXT, 1200, 800);
  await host(top('service_offline', true, 'service')); let m = await look();
  assert.notEqual(m.top.text, DOCTOR_CLASS_SDK_TEXT); assert.deepEqual(m.notes, [DOCTOR_CLASS_SDK_TEXT]);
  // Everybody else keeps the line in the conversation with its own words, whatever stands above.
  for (const audience of ['solo', 'classroom']) {
    const words = coachDegradedNotice('코치', audience);
    await open(noLesson, words, 1200, 800);
    assert.deepEqual((await look()).notes, [words]);
    await host(top('sdk_missing', false)); m = await look();
    assert.ok(m.top && m.top.text !== words); assert.deepEqual(m.notes, [words], `${audience}: the line stays`);
  }
} finally { await browser.close(); }
console.log(`missing-tool-once-browser: ${cases} seats and windows, told exactly once each time; ${scrolledAway} with the line above scrolled away`);
