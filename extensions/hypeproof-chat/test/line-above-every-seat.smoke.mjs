// REQ-STUDIO-CLASS-CHAT-VISIBLE: on every seat the page is no taller than its window, with and without a line above the chat, so
// the message box and its button stand whole on the screen and a part of the conversation is seen. The shipped App, real host messages, synthetic data.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chatConfig } from './sx-screen-fixtures.mjs';
import { findChromium, launch } from './lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER === '1') throw Error('Chromium required');
  console.log('NOT RUN line-above-every-seat: no Chromium');
  process.exit(0);
}
const root = fileURLToPath(new URL('../webview-ui/', import.meta.url));
const app = await build({ entryPoints: [root + 'src/main.tsx'], bundle: true, platform: 'browser', format: 'iife', outdir: 'line-assets', write: false, loader: { '.svg': 'dataurl' }, logLevel: 'silent' });
const css = app.outputFiles.find(f => f.path.endsWith('.css')).text, script = app.outputFiles.find(f => f.path.endsWith('.js')).text;
const evidence = process.env.LINE_ABOVE_EVIDENCE; if (evidence) mkdirSync(evidence, { recursive: true });
const browser = await launch(bin);
const host = data => browser.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(data)}}))`);

const base = chatConfig(3), noLesson = { ...base.profile, lesson: null };
const guided = structuredClone(base.profile); for (const step of guided.lesson.content.steps) delete step.ui;
const taskWorkspace = { scope: 's', revision: 1, activeTaskId: 'a', sourceSelection: null, tasks: [{ id: 'a', title: '작업', createdAt: 1, updatedAt: 1, messageCount: 2 }] };
const personal = { id: 'p', kind: 'personal', name: '개인 활동', workspace: '/s/p', verified: true };
const trial = { ...personal, kind: 'trial', trial: { state: 'active', ends_at: new Date(Date.now() + 36e5).toISOString(), request_limit: 40, requests_used: 3 } };
// name -> config, least height of the conversation above the message box
const seats = {
  personal: [chatConfig(3, { profile: noLesson, activity: personal, taskWorkspace }), 60],
  trial: [chatConfig(3, { profile: noLesson, activity: trial, taskWorkspace }), 60],
  'class without a lesson': [chatConfig(3, { profile: noLesson }), 60],
  // The rehearsal seat scrolls as a whole and shows nothing of the conversation at first; only its page and message box are held here.
  rehearsal: [chatConfig(3, { rehearsalSeat: true, profile: guided }), 0],
  'rehearsal with a work block': [chatConfig(3, { rehearsalSeat: true }), 0],
  automation: [chatConfig(3, { profile: { ...noLesson, automations: { enabled: true } } }), 60],
};
const history = Array.from({ length: 8 }, (_, i) => ({ id: 'h' + i, role: i % 2 ? 'assistant' : 'user', content: '대화 한 줄이에요. '.repeat(12), createdAt: i + 1 }));
const measure = `(()=>{const r=s=>document.querySelector(s).getBoundingClientRect(),m=r('.hps-messages'),f=r('.hps-input-area'),b=r('.hps-input-area .hps-btn-send'),h=document.querySelector('.hp-mission')?.getBoundingClientRect();
  return {page:document.scrollingElement.scrollHeight,line:document.querySelector('.hps-problem-offer')?.getBoundingClientRect().height??0,foot:f.bottom,send:[b.top,b.bottom],shell:r('.hps-shell').top,
    seen:Math.round(Math.min(m.bottom,f.top)-Math.max(m.top,r('.hps-shell').top))}})()`;
let cases = 0;
try {
  for (const [name, [config, floor]] of Object.entries(seats)) for (const [w, h] of [[1280, 733], [944, 533], [472, 533], [720, 790]]) for (const line of [false, true]) {
    await browser.load(`<html lang="ko"><style>${css}</style><body class="vscode-dark" style="margin:0"><div id="root"></div><script>
      if(!crypto.randomUUID){let n=0;crypto.randomUUID=()=>'00000000-0000-4000-8000-'+String(++n).padStart(12,'0');}
      window.acquireVsCodeApi=()=>({postMessage(){},getState:()=>undefined,setState(){}});</script><script>${script}</script></body></html>`, { width: w, height: h, dark: true, appReady: true });
    await host({ type: 'config', config }); await host({ type: 'history', messages: history });
    if (line) await host({ type: 'doctorNotice', notice: { id: 'n', code: 'sdk_missing', text: 'AI 작업 도구가 없거나 확인되지 않아 코치가 파일 작업을 못 해요.', fix: { label: '다시 받기' } } });
    await new Promise(resolve => setTimeout(resolve, 350));
    const tag = `${name}, ${w}x${h}${line ? ', a line above the chat' : ''}`, m = await browser.evaluate(measure);
    if (evidence) { const shot = await browser.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${evidence}/${tag.replaceAll(/[ ,]+/g, '-')}.png`, Buffer.from(shot.data, 'base64')); }
    console.log(`${tag}: page ${m.page}, conversation ${m.seen}px`);
    assert.equal(m.line > 20, line, `${tag}: the line is ${m.line}px`);
    assert.ok(m.page <= h, `${tag}: the page is ${m.page}px tall`);
    assert.ok(m.foot <= h + 1 && m.send[0] >= 0 && m.send[1] <= h, `${tag}: the message box and its button are whole: ${JSON.stringify(m)}`);
    if (floor) assert.ok(m.seen >= floor, `${tag}: ${m.seen}px of the conversation can be seen`);
    cases++;
  }
} finally { await browser.close(); }
console.log(`PASS line-above-every-seat: ${cases} seats and windows, no page taller than its window, message box whole`);
