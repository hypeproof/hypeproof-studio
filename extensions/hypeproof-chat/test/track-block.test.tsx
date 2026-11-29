// REQ-STUDIO-TRACK-START / -BUILD / -RESET / -PACKAGE — the real StartPage draws the track block next to the
// question card only while the Service returns a track: null → nothing, incomplete → start disabled with
// the note, complete → both buttons post their requests. The buttons never post anything else.
import React, {act} from 'react';
import assert from 'node:assert/strict';
import {createRoot} from 'react-dom/client';
import {createRequire} from 'node:module';
const {JSDOM}=createRequire(process.cwd()+'/package.json')('jsdom');
const dom=new JSDOM('<div id="root"></div>',{url:'https://studio.invalid',pretendToBeVisual:true});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true});
Object.defineProperty(globalThis,'navigator',{value:dom.window.navigator,configurable:true});
dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true};
const posts:any[]=[];
(window as any).acquireVsCodeApi=()=>({postMessage:(m:any)=>posts.push(m),getState:()=>undefined,setState:()=>{}});
async function main(){
 const {StartPage}=await import('../webview-ui/src/StartPage');
 const root=createRoot(document.getElementById('root')!);
 const update=async(state:any)=>act(async()=>window.dispatchEvent(new dom.window.MessageEvent('message',{data:{type:'startState',state}})));
 const block=()=>document.querySelector('[data-testid="track-block"]');
 const button=(label:string)=>[...document.querySelectorAll<HTMLButtonElement>('[data-testid="track-block"] button')].find(b=>b.textContent===label)!;
 const base:any={checking:false,version:'test',account:{status:'signedIn',account:{id:'account-a',display_name:'테스트 사용자',email:'fixture@example.test'},passes:[]},questionCard:{status:'ready',card:null,binding:'b',busy:false}};
 const incomplete={title:'슬롯 디펜스',kind:'game-love2d',labels:{thing:'게임',start:'게임 만들기 시작',build:'Foundry로 검증하기',package:'데모 패키지 만들기'},files:{allowed:'^(conf\\.lua|main\\.lua|game/[a-z0-9_]+(/[a-z0-9_]+)*\\.lua)$',required:['main.lua','game/core.lua'],maxFiles:64,maxBytes:262144},stage:'S1',stageName:null,complete:false,chosen:[{slot:'reward',question:'보상은 어떻게 터질까요?',name:'파친코'}],latestBuild:null};
 try {
  await act(async()=>root.render(<StartPage/>));
  await update({...base,track:null});
  assert.equal(block(),null,'a null track draws nothing');
  await update(base);
  assert.equal(block(),null,'no track field draws nothing');
  await update({...base,track:incomplete});
  assert.ok(block(),'a track draws the block');
  assert.match(block()!.textContent ?? '',/슬롯 디펜스 · 단계 S1/);
  assert.match(block()!.textContent ?? '',/보상은 어떻게 터질까요\?파친코/);
  assert.equal(button('게임 만들기 시작').disabled,true);
  assert.equal(button('Foundry로 검증하기').disabled,true);
  assert.match(document.querySelector('[data-testid="track-picks-first"]')?.textContent ?? '',/시작 화면의 질문에 먼저 답해 주세요/);
  const before=posts.length;
  await act(async()=>{button('게임 만들기 시작').click();button('Foundry로 검증하기').click();});
  assert.equal(posts.length,before,'disabled buttons post nothing');
  await update({...base,track:{...incomplete,stage:'S2',stageName:'한 화면 프로토',complete:true,chosen:[...incomplete.chosen,{slot:'growth',question:'어떻게 강해질까요?',name:'합성'}]}});
  assert.equal(document.querySelector('[data-testid="track-picks-first"]'),null,'no note once the picks are complete');
  assert.match(block()!.textContent ?? '',/합성/);
  assert.match(block()!.textContent ?? '',/슬롯 디펜스 · 한 화면 프로토/,'the stage name, not its id, when the Service sends it');
  assert.equal(button('게임 만들기 시작').disabled,false);
  assert.equal(button('Foundry로 검증하기').disabled,false);
  await act(async()=>button('게임 만들기 시작').click());
  assert.deepEqual(posts.at(-1),{type:'trackStart'});
  await act(async()=>button('Foundry로 검증하기').click());
  assert.deepEqual(posts.at(-1),{type:'trackBuild'});
  assert.equal(posts.length,before+2);
  // 다시 고르기: enabled whenever a track exists, also before the choices are complete.
  await update({...base,track:incomplete});
  assert.equal(button('다시 고르기').disabled,false);
  await act(async()=>button('다시 고르기').click());
  assert.deepEqual(posts.at(-1),{type:'trackReset'});
  // 데모 패키지 만들기: only when the newest build passed.
  const complete={...incomplete,complete:true};
  for(const latestBuild of [null,{id:'tb_1',status:'queued',sourceDigest:null},{id:'tb_1',status:'leased',sourceDigest:null},{id:'tb_1',status:'failed',sourceDigest:null}]){
   await update({...base,track:{...complete,latestBuild}});
   assert.equal(button('데모 패키지 만들기'),undefined,`no package button for ${latestBuild?.status ?? 'no build'}`);
  }
  await update({...base,track:{...complete,latestBuild:{id:'tb_1',status:'passed',sourceDigest:'sha256:'+'a'.repeat(64)}}});
  assert.ok(button('데모 패키지 만들기'));
  await act(async()=>button('데모 패키지 만들기').click());
  assert.deepEqual(posts.at(-1),{type:'trackPackage'});
  await update({...base,account:{status:'signedOut'},track:incomplete});
  assert.equal(block(),null,'signed out draws nothing');
  console.log('PASS track block: null/absent track draws nothing, incomplete disables start with the note, complete posts trackStart/trackBuild, 다시 고르기 posts trackReset, the package button only for a passed newest build, signed out hides it');
 } finally {await act(async()=>root.unmount());dom.window.close()}
}
main().then(()=>process.exit(0),error=>{console.error(error);process.exit(1)});
