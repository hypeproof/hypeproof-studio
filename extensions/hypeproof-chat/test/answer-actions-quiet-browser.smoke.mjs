// REQ-0518 (UX W14-W16): in the real App and the real cascade, an older reply's actions are
// invisible until the pointer is over the reply or focus is inside its row; the latest reply's
// actions are always visible; the turn's status line stays visible and says preview and work time once.
// Both seats: the personal workspace (action row under the reply) and a lesson (Run · 다시 받기 in the header).
// Every run writes before/after screenshots ("before" = the same page with the quiet class taken off,
// which is how every row was drawn before this change) to ANSWER_ACTIONS_EVIDENCE, or to a fresh temp
// directory when it is not set, and checks each one was written and that before and after differ.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
import {mkdirSync,mkdtempSync,writeFileSync,readFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {THEMES} from './lib/vscode-default-themes.mjs';
import {chatConfig} from './sx-screen-fixtures.mjs';
import {findChromium,launch} from './lib/headless-chromium.mjs';
const bin=findChromium();if(!bin){if(process.env.FOCUS_REQUIRE_BROWSER==='1')throw Error('Chromium required');console.log('NOT RUN answer actions quiet: no Chromium');process.exit(0);}
const dir=fileURLToPath(new URL('../webview-ui/',import.meta.url));
const app=await build({entryPoints:[dir+'src/main.tsx'],bundle:true,platform:'browser',format:'iife',outdir:'quiet-assets',write:false,loader:{'.svg':'dataurl'},logLevel:'silent'});
const css=app.outputFiles.find(f=>f.path.endsWith('.css')).text,script=app.outputFiles.find(f=>f.path.endsWith('.js')).text;
const evidence=process.env.ANSWER_ACTIONS_EVIDENCE||mkdtempSync(join(tmpdir(),'answer-actions-quiet-'));mkdirSync(evidence,{recursive:true});
const b=await launch(bin),settle=()=>new Promise(r=>setTimeout(r,50)),written=[];
const send=async(data,clock)=>{await b.evaluate(`${clock===undefined?'':`window.__clock=${clock};`}window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(data)}}))`);await settle()};
const shot=async name=>{const s=await b.send('Page.captureScreenshot',{format:'png'});const file=`${evidence}/${name}.png`;writeFileSync(file,Buffer.from(s.data,'base64'));written.push(file)};
/** Opacity of every action of the reply's row (the status line is not an action). */
const seen=(id,row='.hps-answer-actions')=>b.evaluate(`(()=>{const row=document.querySelector('[data-message-id^="${id}"] ${row}');if(!row)return null;const hits=[...row.querySelectorAll('button')];return hits.map(e=>+getComputedStyle(e).opacity)})()`);
let hovered=0;
const forceHover=async(id,on)=>{if(on){const {root}=await b.send('DOM.getDocument',{depth:0});({nodeId:hovered}=await b.send('DOM.querySelector',{nodeId:root.nodeId,selector:`[data-message-id^="${id}"]`}))}await b.send('CSS.forcePseudoState',{nodeId:hovered,forcedPseudoClasses:on?['hover']:[]});await settle()};
const load=async(dark,width)=>{
  const vars=Object.entries(THEMES[dark?'Dark+':'Light+']).filter(([k,v])=>typeof v==='string'&&!['kind','file'].includes(k)).map(([k,v])=>`--vscode-${k.replaceAll('.','-')}:${v}`).join(';');
  await b.load(`<html style="${vars}"><style>${css}</style><body class="${dark?'vscode-dark':'vscode-light'}"><div id="root"></div><script>window.__clock=0;Object.defineProperty(performance,'now',{configurable:true,value:()=>window.__clock});window.acquireVsCodeApi=()=>({postMessage:()=>{},getState:()=>undefined,setState:()=>{}});</script><script>${script}</script></body></html>`,{width,height:1000,dark,appReady:true});
};
const unquiet=async()=>{await b.evaluate(`document.querySelectorAll('.hps-answer-actions-quiet').forEach(e=>e.classList.remove('hps-answer-actions-quiet'))`);await settle()};
try{
 for(const dark of [true,false])for(const width of [320,800]){
  await load(dark,width);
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
  await unquiet();await shot(`before-${tag}`);

  // lesson seat: 미리보기 (Run) and 다시 받기 live in the reply's header
  await load(dark,width);
  await send({type:'config',config:chatConfig(3)});
  const page='```html\n<!doctype html><html><body>수업 화면</body></html>\n```';
  await send({type:'history',messages:[{id:'lu0',role:'user',content:'첫 화면을 만들어 주세요',createdAt:1},{id:'la0',role:'assistant',content:page,createdAt:2},{id:'lu1',role:'user',content:'다시 만들어 주세요',createdAt:3},{id:'la1',role:'assistant',content:page,createdAt:4}]});
  const ltag=`lesson-${tag}`,header='.hps-msg-role';
  assert.ok(await b.evaluate(`!!document.querySelector('[data-message-id="la0"] .hps-msg-role-actions.hps-answer-actions-quiet')`),`${ltag}: the older lesson reply's header actions are in a quiet group`);
  assert.ok(await b.evaluate(`!document.querySelector('[data-message-id="la1"] .hps-answer-actions-quiet')`),`${ltag}: nothing in the latest lesson reply is quiet`);
  for(const id of ['la0','la1'])for(const cls of ['hps-msg-run','hps-msg-retry'])assert.ok(await b.evaluate(`!!document.querySelector('[data-message-id="${id}"] ${header} .${cls}')`),`${ltag}: ${id} offers ${cls}`);
  await shot(`after-${ltag}`);
  const lolder=await seen('la0',header);assert.ok(lolder&&lolder.length>=2&&lolder.every(v=>v===0),`${ltag}: older lesson reply's 미리보기 and 다시 받기 are invisible at rest (${lolder})`);
  const llatest=await seen('la1',header);assert.ok(llatest&&llatest.length>=2&&llatest.every(v=>v===1),`${ltag}: latest lesson reply's actions are visible (${llatest})`);
  await forceHover('la0',true);assert.ok((await seen('la0',header)).every(v=>v===1),`${ltag}: hover shows the older lesson reply's actions`);
  await forceHover('la0',false);assert.ok((await seen('la0',header)).every(v=>v===0),`${ltag}: leaving hides them`);
  await b.evaluate(`document.querySelector('[data-message-id="la0"] .hps-msg-retry').focus()`);await settle();
  assert.ok(await b.evaluate(`document.activeElement===document.querySelector('[data-message-id="la0"] .hps-msg-retry')`),`${ltag}: the older 다시 받기 can take focus`);
  assert.ok((await seen('la0',header)).every(v=>v===1),`${ltag}: focus shows the older lesson reply's actions`);await shot(`focus-${ltag}`);
  await b.evaluate(`document.activeElement.blur()`);await settle();assert.ok((await seen('la0',header)).every(v=>v===0),`${ltag}: blur hides them again`);
  await unquiet();await shot(`before-${ltag}`);
 }
 // the visual check produced its before/after evidence, and the change is visible in it
 const png=f=>readFileSync(f);const PNG=Buffer.from([0x89,0x50,0x4e,0x47]);
 for(const f of written){assert.ok(existsSync(f),`screenshot written: ${f}`);const d=png(f);assert.ok(d.length>1000&&d.subarray(0,4).equals(PNG),`screenshot is a PNG image: ${f}`)}
 for(const seat of ['','lesson-'])for(const dark of ['dark','light'])for(const width of [320,800]){
  const t=`${seat}${dark}-${width}`,before=`${evidence}/before-${t}.png`,after=`${evidence}/after-${t}.png`;
  assert.ok(written.includes(before)&&written.includes(after),`${t}: before and after screenshots exist`);
  assert.ok(!png(before).equals(png(after)),`${t}: before and after differ (older actions shown vs quiet)`);
 }
 console.log(`PASS answer actions quiet: older rows hidden at rest, shown on hover and focus, latest always shown, one status line, personal and lesson seats; ${written.length} screenshots in ${evidence}`);
}finally{await b.close()}
