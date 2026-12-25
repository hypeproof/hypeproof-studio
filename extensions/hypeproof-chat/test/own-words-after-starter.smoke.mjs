// REQ-STUDIO-OWN-WORDS-AFTER: a press on a starter, a follow-up sentence or a tip puts Studio's words into the message box, and what
// the learner types next stands after them. A walk of 2026-12-25 on a class seat gave "...지금 만들어줘게임을 만들고 싶어요": the box had
// the focus, but the caret stood before the starter. The shipped App in headless Chromium, real mouse presses, synthetic data.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { chatConfig } from './sx-screen-fixtures.mjs';
import { findChromium, launch } from './lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER === '1') throw Error('Chromium required');
  console.log('NOT RUN own-words-after-starter: no Chromium');
  process.exit(0);
}
const root = fileURLToPath(new URL('../webview-ui/', import.meta.url));
const app = await build({ entryPoints: [root + 'src/main.tsx'], bundle: true, platform: 'browser', format: 'iife', outdir: 'starter-assets', write: false, loader: { '.svg': 'dataurl' }, logLevel: 'silent' });
const css = app.outputFiles.find(f => f.path.endsWith('.css')).text, script = app.outputFiles.find(f => f.path.endsWith('.js')).text;
const browser = await launch(bin);
const delay = (ms = 150) => new Promise(resolve => setTimeout(resolve, ms));
const host = async data => { await browser.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(data)}}))`); await delay(); };
const STARTER = '게임을 만들고 싶어요', NEXT = '색을 바꾸고 싶어요', OWN = ' 친구랑 둘이 하는 걸로';

const base = chatConfig(3);
const ux = { ...base.profile.ux, suggestions: { initial: [{ style: 'good', text: STARTER }], follow_up: [{ style: 'good', text: NEXT }] } };
const lesson = chatConfig(3, { profile: { ...base.profile, ux } });
for (const step of lesson.profile.lesson.content.steps) delete step.ui;
const tip = lesson.profile.lesson.content.steps[0].hint.trim();
const personal = chatConfig(3, {
  profile: { ...base.profile, ux, lesson: null },
  activity: { id: 'p1', kind: 'personal', name: '개인 활동', workspace: '/s/p', verified: true },
  taskWorkspace: { scope: 's', revision: 1, activeTaskId: 't', sourceSelection: null, tasks: [{ id: 't', title: '작업', createdAt: 1, updatedAt: 1, messageCount: 0 }] },
});
const answered = [{ id: 'u1', role: 'user', content: '별 모으기 게임', createdAt: 1 }, { id: 'a1', role: 'assistant', content: '만들었어요. 눌러 보세요.', createdAt: 2 }];

async function open(config, messages) {
  await browser.load(`<html lang="ko"><style>${css}</style><body class="vscode-dark"><div id="root"></div><script>
    if(!crypto.randomUUID){let n=0;crypto.randomUUID=()=>'00000000-0000-4000-8000-'+String(++n).padStart(12,'0');}
    // Measured in the built app (Chromium 142): a script's focus finds the caret at the start, also right after a new text was set.
    // Newer browsers keep it at the end, so this page does what the app does.
    {const f=HTMLTextAreaElement.prototype.focus;HTMLTextAreaElement.prototype.focus=function(o){const was=document.activeElement===this;f.call(this,o);if(!was)this.setSelectionRange(0,0)}}
    window.acquireVsCodeApi=()=>({postMessage(){},getState:()=>undefined,setState(){}});
    </script><script>${script}</script></body></html>`, { width: 1200, height: 860, dark: true, appReady: true });
  await host({ type: 'config', config });
  await host({ type: 'history', messages });
}
const press = async label => {
  const at = await browser.evaluate(`(()=>{const b=[...document.querySelectorAll('.hps-shell button')].find(b=>b.textContent.trim()===${JSON.stringify(label)}&&b.offsetParent);if(!b)return null;b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})()`);
  assert.ok(at, `there is a button "${label}"`);
  for (const type of ['mousePressed', 'mouseReleased']) await browser.send('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button: 'left', clickCount: 1 });
  await delay();
};
const type = async text => { await browser.send('Input.insertText', { text }); await delay(); };
const box = () => browser.evaluate(`document.querySelector('.hps-input-area textarea').value`);

let cases = 0;
const check = async (name, expected) => { assert.equal(await box(), expected, name); cases++; };
try {
  await open(lesson, []);
  await press(STARTER); await type(OWN); await check('class seat, a starter, then own words', STARTER + OWN);
  await open(lesson, answered);
  await press(NEXT); await type(OWN); await check('class seat, a follow-up sentence, then own words', NEXT + OWN);
  await open(lesson, []);
  await press('입력창에 넣기'); await type(OWN); await check('class seat, the tip, then own words', tip + OWN);
  // Words already in the box stay in front, wherever the caret was.
  await open(lesson, []);
  await browser.evaluate(`document.querySelector('.hps-input-area textarea').focus()`); await type('내 말');
  await browser.evaluate(`document.querySelector('.hps-input-area textarea').setSelectionRange(0,0)`);
  await press('입력창에 넣기'); await type(OWN); await check('class seat, own words, the tip, own words again', `내 말\n${tip}${OWN}`);
  await open(personal, []);
  await press(STARTER); await type(OWN); await check('personal seat, a starter, then own words', STARTER + OWN);
} finally { await browser.close(); }
console.log(`PASS own-words-after-starter: ${cases} ways to put words into the box, the learner's own words stand after them`);
