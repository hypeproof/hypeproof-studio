// The help light on a child's class seat (webview-ui/src/HelpLight.tsx), drawn by the mounted ChatPanel with the shipped
// styles in headless Chromium. Dark on the folded seat it takes no height from the conversation and covers nothing; lit it
// is whole on screen; open guidance does not slide under it. HELP_LIGHT_EVIDENCE=<dir> keeps the pictures.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chatConfig, chatPanelProps } from './sx-screen-fixtures.mjs';
import { THEMES } from './lib/vscode-default-themes.mjs';
import { findChromium, launch } from './lib/headless-chromium.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const props = chatPanelProps({ messages: [
  { id: 'u1', role: 'user', content: '별을 피하는 게임을 만들고 싶어', createdAt: 1 },
  { id: 'a1', role: 'assistant', content: '좋아요. 별은 어디에서 나타나면 재미있을까요? '.repeat(5), createdAt: 2 },
] });
const callbacks = Object.entries(props).filter(([, v]) => typeof v === 'function').map(([k]) => `${k}:()=>{}`).join(',');
const data = Object.fromEntries(Object.entries(props).filter(([, v]) => typeof v !== 'function'));
const css = (await build({ entryPoints: [`${root}/webview-ui/src/main.tsx`], bundle: true, write: false, outdir: 'out', loader: { '.svg': 'dataurl' }, logLevel: 'silent' })).outputFiles.find((f) => f.path.endsWith('.css')).text;
const js = (await build({ stdin: { contents: `import React from 'react';import{createRoot}from'react-dom/client';import{ChatPanel}from'./src/ChatPanel';
const root=createRoot(document.getElementById('root'));window.mount=(config,more={})=>root.render(<ChatPanel {...${JSON.stringify(data)}} {...{${callbacks}}} config={config} {...more}/>);`, loader: 'tsx', resolveDir: `${root}/webview-ui` }, bundle: true, write: false, loader: { '.svg': 'dataurl', '.css': 'empty' }, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'silent' })).outputFiles[0].text;

const bin = findChromium();
if (!bin) throw Error('Chromium required: the help light was not checked');
const evidence = process.env.HELP_LIGHT_EVIDENCE;
if (evidence) mkdirSync(evidence, { recursive: true });
const browser = await launch(bin), delay = (ms = 120) => new Promise((r) => setTimeout(r, ms));

const work = chatConfig(3, { effort: undefined });
work.profile.minor_cohort = true;
const folded = structuredClone(work);
for (const step of folded.profile.lesson.content.steps) delete step.ui;
delete folded.profile.lesson.content.learning;
const rows = structuredClone(folded);
delete rows.profile.lesson;
const seats = { folded, work, rows };
const view = (phase, over = {}) => ({ phase, long: false, clearFailed: false, resting: false, ...over });
const states = { none: null, dark: view('off'), sending: view('sending'), sent: view('sent'), seen: view('coming'), long: view('sent', { long: true }), failed: view('failed') };
const measure = `(()=>{const q=s=>document.querySelector(s),r=e=>{if(!e)return null;const b=e.getBoundingClientRect();return {l:b.left,r:b.right,t:b.top,b:b.bottom,h:b.height}};
  const light=q('.hps-help-light'),sum=q('.hps-conversation-support > summary'),m=r(q('.hps-messages')),f=r(q('.hps-input-area'));
  const words=sum&&(()=>{const x=document.createRange();x.selectNodeContents(sum);return r(x)})();
  return {seat:q('.hps-shell').dataset.classChat,talk:m.h,seen:Math.min(m.b,f.t)-m.t,foot:f.b,vh:innerHeight,wide:document.documentElement.scrollWidth>innerWidth,words,row:r(sum),
    light:r(light),buttons:light?[...light.querySelectorAll('button')].map(b=>{const x=r(b),h=document.elementFromPoint((x.l+x.r)/2,(x.t+x.b)/2);return {...x,hit:h===b,text:b.textContent}}):[]}})()`;
let cases = 0;
const marks = {};
try {
  for (const dark of [false, true]) for (const [width, height] of [[1280, 800], [1024, 600], [640, 733], [472, 533]]) for (const [seat, config] of Object.entries(seats)) {
    const vars = Object.entries(THEMES[dark ? 'Dark+' : 'Light+']).filter(([k, v]) => typeof v === 'string' && !['kind', 'file'].includes(k)).map(([k, v]) => `--vscode-${k.replaceAll('.', '-')}:${v}`).join(';');
    await browser.load(`<html style="${vars}"><style>${css}</style><body class="${dark ? 'vscode-dark' : 'vscode-light'}" style="margin:0"><div id="root"></div><script>window.posted=[];window.acquireVsCodeApi=()=>({postMessage:m=>posted.push(m),getState:()=>({}),setState:()=>{}});</script><script>${js}</script></body></html>`, { width, height, dark });
    await browser.evaluate(`mount(${JSON.stringify(config)})`); await delay();
    let before = null;
    for (const [state, v] of Object.entries(states)) {
      const tag = `${dark ? 'dark' : 'light'} ${width}x${height} ${seat} ${state}`;
      await browser.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:{type:'helpLight',view:${JSON.stringify(v)}}}))`); await delay(80);
      const m = await browser.evaluate(measure);
      if (evidence) { const shot = await browser.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${evidence}/${tag.replaceAll(' ', '-')}.png`, Buffer.from(shot.data, 'base64')); }
      if (!v) { before = m; assert.equal(m.light, null, tag); continue; }
      console.log(`${tag}: conversation ${Math.round(m.seen)}px of ${Math.round(before.seen)}, light ${Math.round(m.light.h)}px`);
      assert.ok(!m.wide, `${tag}: nothing is wider than the window`);
      for (const b of m.buttons) assert.ok(b.h >= 43.9 && b.l >= 0 && b.r <= width, `${tag}: ${b.text} is whole and tall enough: ${JSON.stringify(b)}`);
      if (seat !== 'work' && height >= 700) assert.ok(m.buttons.every((b) => b.hit), `${tag}: the buttons can be pressed: ${JSON.stringify(m.buttons)}`);
      const mark = await browser.evaluate(`getComputedStyle(document.querySelector('.hps-help-light')).boxShadow`);
      marks[state] = mark;
      if (state === 'failed') assert.notEqual(mark, marks.sent, `${tag}: "not sent" does not look like "sent"`);
      if (seat === 'folded' && state === 'dark') {
        assert.ok(Math.abs(m.talk - before.talk) < 1 && m.row.t === before.row.t, `${tag}: a dark button moves nothing: ${m.talk} and ${before.talk}`);
        assert.ok(m.words.r <= m.buttons[0].l, `${tag}: the row's name is not covered: ${JSON.stringify([m.words, m.buttons[0]])}`);
        await browser.evaluate(`(()=>{const d=document.querySelector('.hps-conversation-support');d.open=true;d.scrollTop=9999})()`); await delay();
        const o = await browser.evaluate(measure);
        assert.ok(o.buttons[0].hit && Math.abs(o.row.t - m.row.t) < 1, `${tag}: with the guidance open and scrolled the button and the row stay: ${JSON.stringify([o.row, m.row])}`);
        if (evidence) { const shot = await browser.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${evidence}/${tag.replaceAll(' ', '-')}-open.png`, Buffer.from(shot.data, 'base64')); }
        await browser.evaluate(`document.querySelector('.hps-conversation-support').open=false`);
      }
      cases++;
    }
    // One press posts one message without a text.
    await browser.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:{type:'helpLight',view:${JSON.stringify(states.dark)}}}))`); await delay(80);
    await browser.evaluate(`posted.length=0;document.querySelector('[data-help-press]').click()`);
    assert.deepEqual((await browser.evaluate(`posted`)).filter((x) => x.type.startsWith('helpLight')), [{ type: 'helpLightPress' }], `${seat}: one press, one message`);
  }
  // The row of a lit light must not push the end of the coach's answer under the composer, and must not move a child who reads further up.
  const talk = ['고양이가 별을 피하는 게임을 만들고 싶어. 하나씩 물어봐 줘.', '좋아요. 별에 몇 번 닿으면 끝날까요?', '세 번', '다 됐어요! 옆 화면에서 고양이를 움직여 보세요.'].concat('빨라', '별을 천천히 내렸어요. 한 판 해 보세요.').map((content, i) => ({ id: `t${i}`, role: i % 2 ? 'assistant' : 'user', content, createdAt: i + 1 }));
  const place = `(()=>{const m=document.querySelector('.hps-messages'),w=document.createTreeWalker(m,4);let n,last;while(n=w.nextNode())if(n.data.includes('한 판 해 보세요'))last=n.parentElement;return {top:Math.round(m.scrollTop),under:Math.round(last.getBoundingClientRect().bottom-Math.min(m.getBoundingClientRect().bottom,document.querySelector('.hps-input-area').getBoundingClientRect().top)),panel:Math.round(document.querySelector('.hps-shell').scrollTop)}})()`;
  const light = async (v) => { await browser.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:{type:'helpLight',view:${JSON.stringify(v)}}}))`); await delay(80); return browser.evaluate(place); };
  for (const [width, height] of [[472, 533], [643, 701]]) for (const seat of ['folded', 'rows']) {
    const tag = `${width}x${height} ${seat}`;
    await browser.load(`<html><style>${css}</style><body style="margin:0"><div id="root"></div><script>window.acquireVsCodeApi=()=>({postMessage(){},getState:()=>({}),setState(){}});</script><script>${js}</script></body></html>`, { width, height, dark: false });
    await browser.evaluate(`mount(${JSON.stringify(seats[seat])},${JSON.stringify({ messages: talk })})`); await delay(300);
    for (const state of ['dark', 'sending', 'sent', 'seen', 'long', 'failed', 'dark']) { const p = await light(states[state]); assert.ok(p.top > 0 && p.under <= 0, `${tag} ${state}: the end of the last answer stays in view: ${JSON.stringify(p)}`); cases++; }
    await browser.evaluate(`document.querySelector('.hps-messages').scrollTop=10`); await delay();
    for (const state of ['sending', 'sent', 'dark']) { const p = await light(states[state]); assert.equal(p.top, 10, `${tag} ${state}: a child who reads further up stays there: ${JSON.stringify(p)}`); cases++; }
  }
} finally { await browser.close?.(); }
console.log(`help-light-layout: ${cases} drawings checked`);
