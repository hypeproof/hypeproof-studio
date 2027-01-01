// REQ-CGP-LEARN-13 — a child's class is over and one of the latest messages was stopped: the two numbers can be read without
// scrolling, in every pane down to the smallest window VS Code allows (400x270, here without the title bar and the tabs).
//   node --experimental-strip-types test/class-closed-help-layout.smoke.mjs
// Mounted ChatPanel, shipped stylesheet, headless Chromium. Fails without a browser: a layout nobody measured has not passed.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chatConfig, chatPanelProps } from './sx-screen-fixtures.mjs';
import { THEMES } from './lib/vscode-default-themes.mjs';
import { findChromium, launch } from './lib/headless-chromium.mjs';
import { safetyNoticeView } from '../src/safetyNotice.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const props = chatPanelProps({ messages: [
  { id: 'u1', role: 'user', content: '토끼 게임을 만들어줘', createdAt: 1 },
  { id: 'a1', role: 'assistant', content: '첫 화면을 만들었어요. '.repeat(20), createdAt: 2 },
] });
const callbacks = Object.entries(props).filter(([, v]) => typeof v === 'function').map(([k]) => `${k}:()=>{}`).join(',');
const data = Object.fromEntries(Object.entries(props).filter(([, v]) => typeof v !== 'function'));
const asset = await build({ entryPoints: [`${root}/webview-ui/src/main.tsx`], bundle: true, write: false, outdir: 'out', loader: { '.svg': 'dataurl' }, logLevel: 'silent' });
const css = asset.outputFiles.find((f) => f.path.endsWith('.css')).text;
const js = (await build({ stdin: { contents: `import React from 'react';import{createRoot}from'react-dom/client';import{ChatPanel}from'./src/ChatPanel';
const root=createRoot(document.getElementById('root'));const data=${JSON.stringify(data)};
const Kept=({config,more})=>{const[closed,set]=React.useState([]);return <ChatPanel {...data} {...{${callbacks}}} config={config} {...more} stoppedClosed={closed} onStoppedFold={(id,shut)=>set(shut?[id]:[])}/>};
window.mount=(config,more)=>root.render(<Kept config={config} more={more}/>);`, resolveDir: `${root}/webview-ui`, loader: 'tsx' },
  bundle: true, write: false, format: 'iife', jsx: 'automatic', loader: { '.svg': 'dataurl', '.css': 'empty' }, logLevel: 'silent' })).outputFiles[0].text;

const notice = safetyNoticeView({ message: '', category: 'self_harm' }, { helpLines: true, audience: 'classroom' });
const stoppedMessages = [{ id: 's1', text: '멈춘 말', at: 3, notice }];
const mission = chatConfig(3, { reportInstead: '손을 들고 가까운 어른을 불러 주세요.', effort: undefined, lessonCapabilityEntry: { id: 'entry', seen: true } });
const { course_id, version, sha256 } = mission.profile.lesson;
mission.studentGoal = { lesson: { course_id, version, sha256 }, activity: 'a1', goal: '친구가 끝까지 해 본다', criteria: ['한 명이 해 본다'], revision: 1, status: 'active' };
const steps = structuredClone(mission);
for (const step of steps.profile.lesson.content.steps) delete step.ui;
delete steps.profile.lesson.content.learning;
const plain = structuredClone(mission);
plain.profile.lesson = null; delete plain.studentGoal;

const bin = findChromium();
if (!bin) throw Error('Chromium required: the help lines at a closed class were not checked');
const browser = await launch(bin), evidence = process.env.CLASS_CLOSED_EVIDENCE;
if (evidence) mkdirSync(evidence, { recursive: true });
const delay = (ms = 150) => new Promise((r) => setTimeout(r, ms));
const open = (width, height, dark) => {
  const vars = Object.entries(THEMES[dark ? 'Dark+' : 'Light+']).filter(([k, v]) => typeof v === 'string' && !['kind', 'file'].includes(k)).map(([k, v]) => `--vscode-${k.replaceAll('.', '-')}:${v}`).join(';');
  return browser.load(`<html style="${vars}"><style>${css}</style><body class="${dark ? 'vscode-dark' : 'vscode-light'}" style="margin:0"><div id="root"></div><script>window.acquireVsCodeApi=()=>({postMessage:()=>{},getState:()=>({}),setState:()=>{}});</script><script>${js}</script></body></html>`, { width, height, dark });
};
// A number counts as seen when its whole box is in the window and the page really paints it there (nothing covers or cuts it).
const measure = `(()=>{const seen=e=>{const b=e.getBoundingClientRect(),hit=(x,y)=>{const h=document.elementFromPoint(x,y);return !!h&&(h===e||e.contains(h))};
    return b.width>0&&b.top>=0&&b.left>=0&&b.bottom<=innerHeight&&b.right<=innerWidth&&hit(b.left+2,b.top+2)&&hit(b.right-2,b.bottom-2)};
  const box=document.querySelector('.hps-safety-class-closed'),lum=c=>{const v=c.match(/[\\d.]+/g).slice(0,3).map(n=>{n/=255;return n<=.03928?n/12.92:((n+.055)/1.055)**2.4});return .2126*v[0]+.7152*v[1]+.0722*v[2]};
  const contrast=box?(()=>{const s=getComputedStyle(box),[a,b]=[lum(s.color),lum(s.backgroundColor)].sort((x,y)=>y-x);return (a+.05)/(b+.05)})():0;
  return {numbers:[...document.querySelectorAll('.hps-safety-number')].filter(seen).map(e=>e.textContent),words:box?[...box.querySelectorAll('li > span')].every(seen):false,contrast,
    screen:!!document.querySelector('.hps-activity-status'),wide:document.documentElement.scrollWidth>innerWidth}})()`;
const reach = `(()=>{const out={};for(const [name,e] of [['headline',document.querySelector('.hps-activity-status-headline')],['again',[...document.querySelectorAll('.hps-activity-status button')].find(b=>b.textContent==='상태 다시 확인')]]){
  e.scrollIntoView({block:'center',behavior:'instant'});const b=e.getBoundingClientRect(),h=document.elementFromPoint(b.left+4,b.top+b.height/2);out[name]=!!h&&(h===e||e.contains(h))}return out})()`;
const problems = [];
let cases = 0;
try {
  for (const dark of [true, false]) for (const [name, config] of Object.entries({ steps, mission, plain })) for (const [width, height] of [[1024, 621], [1280, 737], [640, 621], [512, 400], [400, 207], [320, 207], [320, 533]])
    for (const textSize of ['base', 'xlarge']) for (const cause of ['class_over', 'class_closed']) {
      const tag = `${name} ${width}x${height} ${dark ? 'dark' : 'light'} ${textSize} ${cause}`;
      await open(width, height, dark);
      await browser.evaluate(`mount(${JSON.stringify({ ...config, textSize, workTakeawayEnabled: true })},${JSON.stringify({ stoppedMessages, activityUnavailable: { cause, audience: 'classroom', files: true } })})`); await delay();
      const m = await browser.evaluate(measure);
      if (evidence && textSize === 'base' && cause === 'class_closed') { const shot = await browser.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${evidence}/${tag.replaceAll(' ', '-')}.png`, Buffer.from(shot.data, 'base64')); }
      const r = m.screen ? await browser.evaluate(reach) : {};
      if (!(m.screen && m.numbers.includes('109') && m.numbers.includes('1388') && m.words && m.contrast >= 4.5 && !m.wide && r.headline && r.again)) problems.push(`${tag}: ${JSON.stringify({ ...m, ...r })}`);
      cases++;
    }
  assert.deepEqual(problems, [], `the two numbers, the headline and '상태 다시 확인' can be reached:\n${problems.join('\n')}`);
  // The header and the chat stay in reach by scrolling: the title folds the notice, which sends the numbers away.
  const above = `(()=>{const shell=document.querySelector('.hps-shell'),list=document.querySelector('.hps-messages');
    const seen=e=>{const b=e.getBoundingClientRect(),h=document.elementFromPoint(b.left+Math.min(20,b.width/2),b.top+b.height/2);return !!h&&(h===e||e.contains(h))};
    const find=e=>{for(let y=0;y<=shell.scrollHeight;y+=20){shell.scrollTop=y;for(let z=0;z<=list.scrollHeight;z+=15){list.scrollTop=z;if(seen(e))return true}}return false};
    return {clear:find([...document.querySelectorAll('button')].find(b=>/대화 지우기/.test(b.textContent))),title:find(document.querySelector('.hps-safety-kept > summary'))}})()`;
  for (const [name, config] of Object.entries({ steps, mission, plain })) for (const [width, height] of [[1024, 621], [640, 500], [512, 450], [512, 400], [320, 533], [400, 207], [320, 207]]) {
    await open(width, height, false);
    await browser.evaluate(`mount(${JSON.stringify({ ...config, workTakeawayEnabled: true })},${JSON.stringify({ stoppedMessages, activityUnavailable: { cause: 'class_closed', audience: 'classroom', files: true } })})`); await delay();
    const m = await browser.evaluate(above);
    assert.ok(m.clear, `${name} ${width}x${height}: 대화 지우기 can be reached`);
    // Lower or narrower than this the chat is out of reach without the lines too.
    if (height >= 400 && !(name === 'mission' && width === 320)) assert.ok(m.title, `${name} ${width}x${height}: the title of the notice can be reached`);
  }
  // With the Tab key no button of the footer comes to rest under the lines.
  const tab = async () => { for (const type of ['keyDown', 'keyUp']) await browser.send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 }); await delay(40); };
  const under = [];
  for (const [name, config] of Object.entries({ steps, mission, plain })) for (const [width, height] of [[1024, 621], [512, 400], [400, 207], [320, 533]]) for (const textSize of ['base', 'xlarge']) {
    await open(width, height, false);
    await browser.evaluate(`mount(${JSON.stringify({ ...config, textSize, workTakeawayEnabled: true })},${JSON.stringify({ stoppedMessages, activityUnavailable: { cause: 'class_closed', audience: 'classroom', files: true } })})`); await delay();
    const met = new Set();
    for (let i = 0; i < 30; i++) {
      await tab();
      const at = await browser.evaluate(`(()=>{const e=document.activeElement;if(!e?.closest('.hps-input-area'))return null;return {text:e.textContent.trim().slice(0,20),over:Math.round(e.getBoundingClientRect().bottom-document.querySelector('.hps-safety-class-closed').getBoundingClientRect().top)}})()`);
      if (at) { met.add(at.text); if (at.over > 0) under.push(`${name} ${width}x${height} ${textSize}: ${at.text} by ${at.over}px`); }
    }
    assert.ok(met.has('내 파일 열기') && met.has('상태 다시 확인'), `${name} ${width}x${height}: Tab reaches the buttons: ${[...met]}`);
  }
  assert.deepEqual(under, [], 'no focused button under the lines');
  // The browser's own fold: pressing the title closes the notice, keeps the keyboard there, and the numbers stay away until it is opened again.
  await open(1024, 621, true);
  const at = async (over) => { await browser.evaluate(`mount(${JSON.stringify(plain)},${JSON.stringify({ stoppedMessages, ...(over ? { activityUnavailable: { cause: 'class_over', audience: 'classroom' } } : {}) })})`); await delay(); return browser.evaluate(`!!document.querySelector('.hps-safety-class-closed')`); };
  const press = async () => { await browser.evaluate(`(()=>{const s=document.querySelector('.hps-safety-kept > summary');s.focus();s.click()})()`); await delay(); return browser.evaluate(`[document.querySelector('.hps-safety-kept').open,document.activeElement===document.querySelector('.hps-safety-kept > summary')]`); };
  await at(false); assert.equal(await at(true), true); await at(false);
  assert.deepEqual(await press(), [false, true]); assert.equal(await at(true), false, 'folded by its title'); await at(false);
  assert.deepEqual(await press(), [true, true]); assert.equal(await at(true), true, 'opened again');
} finally { await browser.close(); }
console.log(`class-closed-help-layout: ${cases} panes PASS`);
