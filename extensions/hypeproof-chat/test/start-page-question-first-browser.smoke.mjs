// TC-1455 (#5031): the built webview's signed-out start screen, opened in headless Chromium, shows the
// filled "이 질문에 답하기" button and none of the old "함께 만들기" words. The button is pressed with real
// mouse input and the message it posts to the host is read.
//
// Run: node --experimental-strip-types test/start-page-question-first-browser.smoke.mjs
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { findChromium, launch } from './lib/headless-chromium.mjs';
import { THEMES } from './lib/vscode-default-themes.mjs';

const bin = findChromium();
if (!bin && process.env.FOCUS_REQUIRE_BROWSER === '1') throw new Error('Chromium required');
const browserTest = bin ? {} : { skip: 'NOT RUN: no Chromium' };
const sleep = ms => new Promise(r => setTimeout(r, ms));

let browser, css, js;
// One suite, so the browser closes when the test finishes rather than waiting for an idle event loop.
describe('built signed-out start screen', () => {
before(async () => {
  if (!bin) return;
  const root = fileURLToPath(new URL('..', import.meta.url));
  const app = await build({ entryPoints: [root + 'webview-ui/src/main.tsx'], bundle: true, platform: 'browser', format: 'iife', outdir: 'start-assets', write: false, loader: { '.svg': 'dataurl', '.woff2': 'dataurl', '.woff': 'dataurl', '.ttf': 'dataurl', '.png': 'dataurl' }, logLevel: 'silent' });
  css = app.outputFiles.find(f => f.path.endsWith('.css')).text;
  js = app.outputFiles.find(f => f.path.endsWith('.js')).text;
  browser = await launch(bin);
});
after(async () => { await browser?.close(); });

function pageHtml() {
  const vars = Object.entries(THEMES['Dark+']).filter(([k, v]) => typeof v === 'string' && !['kind', 'file'].includes(k)).map(([k, v]) => `--vscode-${k.replaceAll('.', '-')}:${v}`).join(';');
  return `<!doctype html><html data-surface="start" style="${vars}"><style>${css}</style><body class="vscode-dark"><div id="root"></div><script>window.__toHost=[];window.acquireVsCodeApi=()=>({postMessage(m){window.__toHost.push(m)},getState(){},setState(){}});</script><script>${js}</script></body></html>`;
}

const STATE = { checking: false, version: 'test', account: { status: 'signedOut' }, freeStart: { age: '14+' } };
const SNAPSHOT = `(()=>{
  const b=document.querySelector('[data-testid="personal-reflection-entry"]');
  if(!b)return null;
  const r=b.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
  return {label:b.textContent.replace('→','').trim(),primary:b.classList.contains('studio-primary'),
    shown:b.checkVisibility({opacityProperty:true,visibilityProperty:true})&&r.width>0&&r.height>0&&!!hit&&(hit===b||b.contains(hit)),
    h1:document.querySelector('h1')?.innerText.replace(/\\s+/g,' ').trim(),
    steps:[...document.querySelectorAll('.studio-process strong')].map(s=>s.textContent),
    body:document.body.innerText};
})()`;

test('test_tc_1455_signed_out_start_screen_shows_the_question_button_and_no_making_words', browserTest, async () => {
  await browser.load(pageHtml(), { width: 1280, height: 800, dark: true, appReady: 'start' });
  await browser.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:{type:'startState',state:${JSON.stringify(STATE)}}}))`);
  let seen;
  for (const end = Date.now() + 8000; Date.now() < end; await sleep(25)) {
    seen = await browser.evaluate(SNAPSHOT);
    if (seen?.shown && seen.label === '이 질문에 답하기') break;
  }
  assert.ok(seen, 'the entry button is drawn');
  assert.equal(seen.label, '이 질문에 답하기');
  assert.equal(seen.primary, true);
  assert.equal(seen.shown, true);
  assert.equal(seen.h1, '오늘 어떤 일을 먼저 풀어볼까요?');
  assert.deepEqual(seen.steps, ['질문 받기', '내 말로 답하기', '스스로 정하기']);
  assert.ok(!seen.body.includes('함께 만들기'), 'no "함께 만들기" on screen');
  assert.ok(!seen.body.includes('생각을 현실로'));
  const box = await browser.evaluate(`(()=>{const b=document.querySelector('[data-testid="personal-reflection-entry"]');b.scrollIntoView({block:'center',behavior:'instant'});const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()`);
  await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y });
  await browser.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1 });
  await browser.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1 });
  const posted = await browser.evaluate('window.__toHost.map(m=>m.type)');
  assert.ok(posted.includes('openPersonalReflection'), `the press reaches the host: ${posted}`);
});
});
