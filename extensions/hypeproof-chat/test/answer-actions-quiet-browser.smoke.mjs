// REQ-0518 (UX W14-W16): in the real App and the real cascade, an older reply's actions are
// invisible until the pointer is over the reply or focus is inside its row; the latest reply's
// actions are always visible; the turn's status line stays visible and says preview and work time once.
// ANSWER_ACTIONS_EVIDENCE=<dir> writes before/after screenshots ("before" = the same page with the
// quiet class taken off the rows, which is how every row was drawn before this change).
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
import {mkdirSync,writeFileSync} from 'node:fs';
import {THEMES} from './lib/vscode-default-themes.mjs';
import {chatConfig} from './sx-screen-fixtures.mjs';
import {findChromium,launch} from './lib/headless-chromium.mjs';
const bin=findChromium();if(!bin){if(process.env.FOCUS_REQUIRE_BROWSER==='1')throw Error('Chromium required');console.log('NOT RUN answer actions quiet: no Chromium');process.exit(0);}
const dir=fileURLToPath(new URL('../webview-ui/',import.meta.url));
const app=await build({entryPoints:[dir+'src/main.tsx'],bundle:true,platform:'browser',format:'iife',outdir:'quiet-assets',write:false,loader:{'.svg':'dataurl'},logLevel:'silent'});
const css=app.outputFiles.find(f=>f.path.endsWith('.css')).text,script=app.outputFiles.find(f=>f.path.endsWith('.js')).text;
const b=await launch(bin),evidence=process.env.ANSWER_ACTIONS_EVIDENCE;if(evidence)mkdirSync(evidence,{recursive:true});const settle=()=>new Promise(r=>setTimeout(r,50));
const send=async(data,clock)=>{await b.evaluate(`${clock===undefined?'':`window.__clock=${clock};`}window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(data)}}))`);await settle()};
const shot=async name=>{if(!evidence)return;const s=await b.send('Page.captureScreenshot',{format:'png'});writeFileSync(`${evidence}/${name}.png`,Buffer.from(s.data,'base64'))};
/** Opacity of every action of the reply's row (the status line is not an action). */
const seen=id=>b.evaluate(`(()=>{const row=document.querySelector('[data-message-id^="${id}"] .hps-answer-actions');if(!row)return null;const hits=[...row.querySelectorAll('button')];return hits.map(e=>+getComputedStyle(e).opacity)})()`);
let hovered=0;
const forceHover=async(id,on)=>{if(on){const {root}=await b.send('DOM.getDocument',{depth:0});({nodeId:hovered}=await b.send('DOM.querySelector',{nodeId:root.nodeId,selector:`[data-message-id^="${id}"]`}))}await b.send('CSS.forcePseudoState',{nodeId:hovered,forcedPseudoClasses:on?['hover']:[]});await settle()};
try{
 for(const dark of [true,false])for(const width of [320,800]){
  const vars=Object.entries(THEMES[dark?'Dark+':'Light+']).filter(([k,v])=>typeof v==='string'&&!['kind','file'].includes(k)).map(([k,v])=>`--vscode-${k.replaceAll('.','-')}:${v}`).join(';');
  await b.load(`<html style="${vars}"><style>${css}</style><body class="${dark?'vscode-dark':'vscode-light'}"><div id="root"></div><script>window.__clock=0;Object.defineProperty(performance,'now',{configurable:true,value:()=>window.__clock});window.acquireVsCodeApi=()=>({postMessage:()=>{},getState:()=>undefined,setState:()=>{}});</script><script>${script}</script></body></html>`,{width,height:1000,dark,appReady:true});
  const config=chatConfig(3,{activity:{...chatConfig().activity,kind:'personal'},profile:{...chatConfig().profile,lesson:null},taskWorkspace:{scope:'quiet-test',revision:1,activeTaskId:'task',tasks:[{id:'task',title:'동작 확인',createdAt:1,updatedAt:1,messageCount:0}],sourceSelection:null}});
  await send({type:'config',config});
  await send({type:'history',messages:[{id:'u0',role:'user',content:'첫 질문이에요',createdAt:1},{id:'a0',role:'assistant',content:'첫 답이에요',createdAt:2},{id:'u1',role:'user',content:'둘째 질문이에요',createdAt:3},{id:'a1',role:'assistant',content:'둘째 답이에요',createdAt:4}]});
  const tag=`${dark?'dark':'light'}-${width}`;
  // one turn that opened a preview and took 62 seconds, then a later reply that is the latest
  await send({type:'streamStart',streamId:'one',messageId:'a2'},1000);
  await send({type:'toolLog',streamId:'one',id:'reveal-1',icon:'🖼️',label:'미리보기를 열었어요',state:'done'});
  await send({type:'streamChunk',streamId:'one',delta:'화면을 만들었어요'});
  await send({type:'streamEnd',streamId:'one'},63000);await send({type:'streamEnd',streamId:'one'},90000);
  const status=await b.evaluate(`[...document.querySelectorAll('.hps-turn-elapsed')].map(e=>e.textContent)`);
  assert.equal(status.length,1,`${tag}: one status line`);assert.match(status[0],/미리보기를 열었어요/);assert.match(status[0],/1분 2초 동안 작업했어요/);
  assert.equal(await b.evaluate(`document.body.innerText.split('미리보기를 열었어요').length-1`),1,`${tag}: the preview fact is said once`);
  await send({type:'streamStart',streamId:'two',messageId:'a3'},100000);await send({type:'streamChunk',streamId:'two',delta:'마지막 답이에요'});await send({type:'streamEnd',streamId:'two'},104000);
  await shot(`after-${tag}`);
  // older replies: actions invisible at rest
  for(const id of ['a0','a1','a2']){const o=await seen(id);assert.ok(o&&o.length>0,`${tag}: ${id} still has actions in the page`);assert.ok(o.every(v=>v===0),`${tag}: ${id} actions are invisible at rest (${o})`)}
  // latest reply: always visible, including 다시 받기
  const latest=await seen('a3');assert.ok(latest.length>=2&&latest.every(v=>v===1),`${tag}: latest reply actions are visible (${latest})`);
  assert.ok(await b.evaluate(`!!document.querySelector('[data-message-id^="a3"] .hps-msg-retry')`),`${tag}: latest reply offers 다시 받기`);
  // the older reply's status line stays on screen while its actions are quiet
  const receipt=await b.evaluate(`(()=>{const e=document.querySelector('[data-message-id^="a2"] .hps-turn-elapsed');if(!e)return null;const r=e.getBoundingClientRect();return {opacity:+getComputedStyle(e).opacity,visible:r.width>0&&r.height>0,text:e.textContent}})()`);
  assert.ok(receipt&&receipt.opacity===1&&receipt.visible,`${tag}: the quiet status line of an older reply stays visible`);
  // pointer: hovering the older reply shows its actions, leaving hides them again
  await forceHover('a0',true);assert.ok((await seen('a0')).every(v=>v===1),`${tag}: hover shows the older reply's actions`);await shot(`hover-${tag}`);
  await forceHover('a0',false);assert.ok((await seen('a0')).every(v=>v===0),`${tag}: leaving hides them`);
  // keyboard: focus on an action of the older reply shows the row and a visible focus ring
  await b.evaluate(`document.querySelector('[data-message-id="a1"] .hps-copy-answer').focus()`);await settle();
  const focus=await b.evaluate(`(()=>{const e=document.querySelector('[data-message-id="a1"] .hps-copy-answer'),s=getComputedStyle(e);return {active:document.activeElement===e,opacity:+s.opacity,ring:s.outlineStyle!=='none'&&parseFloat(s.outlineWidth)>0}})()`);
  assert.ok(focus.active,`${tag}: the older action can take focus`);assert.equal(focus.opacity,1,`${tag}: focus shows the action`);
  assert.ok((await seen('a1')).every(v=>v===1),`${tag}: focus in the row shows all its actions`);await shot(`focus-${tag}`);
  await b.evaluate(`document.activeElement.blur()`);await settle();assert.ok((await seen('a1')).every(v=>v===0),`${tag}: blur hides them again`);
  // before: the same page drawn the old way (every row always visible)
  await b.evaluate(`document.querySelectorAll('.hps-answer-actions-quiet').forEach(e=>e.classList.remove('hps-answer-actions-quiet'))`);await settle();await shot(`before-${tag}`);
 }
 console.log('PASS answer actions quiet: older rows hidden at rest, shown on hover and focus, latest always shown, one status line');
}finally{await b.close()}
