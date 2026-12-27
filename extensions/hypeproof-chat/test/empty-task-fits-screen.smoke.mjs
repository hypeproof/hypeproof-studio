// REQ-0496 (UX W11): the real App bundle in headless Chromium at 1440x900.
//   1. A new personal task shows the greeting, the lesson starters and the composer together, with no
//      large empty gap between the greeting and the starters (the greeting sits in the list, the starters
//      in the footer, so a growing list used to leave ~350px of nothing between them).
//   2. With a long transcript scrolled away from the end, the "최신 메시지" pill covers no transcript text.
// Screenshots of both states are always written (to EMPTY_TASK_EVIDENCE, or a fresh temp folder) and checked.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { THEMES } from './lib/vscode-default-themes.mjs';
import { chatConfig } from './sx-screen-fixtures.mjs';
import { findChromium, launch } from './lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) { if (process.env.FOCUS_REQUIRE_BROWSER === '1') throw Error('Chromium required'); console.log('NOT RUN empty task fits screen: no Chromium'); process.exit(0); }
const dir = fileURLToPath(new URL('../webview-ui/', import.meta.url));
const app = await build({ entryPoints: [dir + 'src/main.tsx'], bundle: true, platform: 'browser', format: 'iife', outdir: 'empty-assets', write: false, loader: { '.svg': 'dataurl' }, logLevel: 'silent' });
const css = app.outputFiles.find(f => f.path.endsWith('.css')).text, script = app.outputFiles.find(f => f.path.endsWith('.js')).text;
const evidence = process.env.EMPTY_TASK_EVIDENCE || mkdtempSync(join(tmpdir(), 'empty-task-evidence-'));
mkdirSync(evidence, { recursive: true });
const b = await launch(bin);
const settle = (ms = 100) => new Promise(r => setTimeout(r, ms));
const send = async (data) => { await b.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(data)}}))`); await settle(); };
const shot = async (name) => {
  const file = join(evidence, `${name}.png`);
  const s = await b.send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(file, Buffer.from(s.data, 'base64'));
  // The screenshot is on disk, is a PNG, and is the full 1440x900 window.
  const png = readFileSync(file);
  assert.ok(statSync(file).size > 1000, `${name}.png has content`);
  assert.equal(png.subarray(1, 4).toString('latin1'), 'PNG', `${name}.png is a PNG`);
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1440, 900], `${name}.png is 1440x900`);
  return file;
};
const shots = [];
const hit = (a, q) => a.left < q.right - 0.5 && a.right > q.left + 0.5 && a.top < q.bottom - 0.5 && a.bottom > q.top + 0.5;

const probe = `(()=>{
  const r=(e)=>{if(!e)return null;const q=e.getBoundingClientRect();return {top:q.top,bottom:q.bottom,left:q.left,right:q.right,h:q.height}};
  const list=document.querySelector('.hps-messages'), L=list.getBoundingClientRect();
  const lines=[];const w=document.createTreeWalker(list,NodeFilter.SHOW_TEXT);let n;
  while((n=w.nextNode())){if(!n.textContent.trim())continue;const g=document.createRange();g.selectNodeContents(n);for(const q of g.getClientRects()){if(q.width<1||q.height<1)continue;lines.push({top:Math.max(q.top,L.top),bottom:Math.min(q.bottom,L.bottom),left:q.left,right:q.right,text:n.textContent.slice(0,24)});}}
  return {greeting:r(document.querySelector('.hps-empty-greeting')),starters:r(document.querySelector('.hps-starters, [class*=starter]')),
    input:r(document.querySelector('.hps-input')),pill:r(document.querySelector('.hps-catchup button')),cap:r(document.querySelector('.hp-ai-can-do')),
    visible:lines.filter(q=>q.bottom>L.top+1&&q.top<L.bottom-1),vh:innerHeight};
})()`;

try {
  const dark = true;
  const vars = Object.entries(THEMES['Dark+']).filter(([k, v]) => typeof v === 'string' && !['kind', 'file'].includes(k)).map(([k, v]) => `--vscode-${k.replaceAll('.', '-')}:${v}`).join(';');
  await b.load(`<html style="${vars}"><style>${css}</style><body class="vscode-dark"><div id="root"></div><script>window.acquireVsCodeApi=()=>({postMessage:()=>{},getState:()=>undefined,setState:()=>{}});</script><script>${script}</script></body></html>`, { width: 1440, height: 900, dark, appReady: true });
  const workspace = (n) => ({ scope: 'empty-test', revision: 1, activeTaskId: 'task', tasks: [{ id: 'task', title: '새 작업', createdAt: 1, updatedAt: 1, messageCount: n }], sourceSelection: null });
  const profile = { ...chatConfig().profile, lesson: null, starters: ['오늘 배울 내용을 쉽게 알려줘', '내 첫 페이지를 만들어줘', '예시를 하나 보여줘'] };
  // A student seat carries the capability bar ("AI가 할 수 있는 일"), as the host sends it.
  const aiCapabilities = [{ key: 'read', label: '작업 폴더의 파일 읽기', on: true }, { key: 'shell', label: '명령 실행하기', on: false }];
  const cfg = (n) => chatConfig(3, { activity: { ...chatConfig().activity, kind: 'personal' }, profile, aiCapabilities, taskWorkspace: workspace(n) });

  // 1. Empty task.
  await send({ type: 'config', config: cfg(0) });
  await send({ type: 'history', messages: [] });
  const empty = await b.evaluate(probe);
  shots.push(await shot('empty-task-1440x900'));
  assert.ok(empty.greeting && empty.input, 'greeting and composer are drawn');
  const starterBtn = await b.evaluate(`(()=>{const e=[...document.querySelectorAll('button')].find(x=>x.textContent.includes('내 첫 페이지를 만들어줘'));if(!e)return null;const q=e.getBoundingClientRect();return {top:q.top,bottom:q.bottom,h:q.height}})()`);
  assert.ok(starterBtn, 'a starter is drawn');
  assert.ok(empty.input.bottom <= empty.vh + 0.5 && starterBtn.bottom <= empty.vh + 0.5, 'starters and composer are inside the 900px window');
  const gap = starterBtn.top - empty.greeting.bottom;
  assert.ok(gap >= -0.5 && gap <= 120, `greeting and starters sit together (gap ${gap.toFixed(0)}px, must be <= 120)`);

  // 2. A long transcript, scrolled away: the pill covers no text.
  const history = Array.from({ length: 14 }, (_, i) => [
    { id: `u${i}`, role: 'user', content: `질문 ${i + 1}`, createdAt: 1 + i * 2 },
    { id: `a${i}`, role: 'assistant', content: `답변 ${i + 1}: 천천히 하나씩 같이 해 봐요. 이 줄은 대화 글이에요.`, createdAt: 2 + i * 2 },
  ]).flat();
  await send({ type: 'config', config: cfg(history.length) });
  await send({ type: 'history', messages: history });
  for (const back of [80, 400]) {
    await b.evaluate(`(()=>{const l=document.querySelector('.hps-messages');l.scrollTop=l.scrollHeight-l.clientHeight-${back};l.dispatchEvent(new Event('scroll'))})()`); await settle(150);
    const away = await b.evaluate(probe);
    assert.ok(away.pill, `the pill shows ${back}px from the end`);
    assert.deepEqual(away.visible.filter(q => hit(away.pill, q)).map(q => q.text), [], `the pill covers no transcript text ${back}px from the end`);
    assert.ok(away.cap, `the capability bar shows ${back}px from the end`);
    assert.deepEqual(away.visible.filter(q => hit(away.cap, q)).map(q => q.text), [], `the capability bar covers no transcript text ${back}px from the end`);
    if (back === 80) shots.push(await shot('latest-pill-1440x900'));
  }
  assert.equal(shots.length, 2, 'both states have a screenshot');
  console.log(`evidence: ${shots.join(', ')}`);
  console.log('PASS empty task fits 1440x900 and the latest-message pill covers no text');
} finally { await b.close(); }
