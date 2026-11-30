// REQ-STUDIO-TRACK-START / -BUILD / -PACKAGE / -LEDGER — the real StartPage draws the same track block for
// all four builder tracks with each track's own words (labels from the Service, the packs' real labels in
// test/fixtures/track-kinds.json): the start and build buttons, the incomplete note, no demo-package button
// for a non-game track, and a ledger whose single model is chosen for the maker.
import React, {act} from 'react';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const {JSDOM}=createRequire(process.cwd()+'/package.json')('jsdom');
const dom=new JSDOM('<div id="root"></div>',{url:'https://studio.invalid',pretendToBeVisual:true});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true});
Object.defineProperty(globalThis,'navigator',{value:dom.window.navigator,configurable:true});
dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true};
const posts:any[]=[];
(window as any).acquireVsCodeApi=()=>({postMessage:(m:any)=>posts.push(m),getState:()=>undefined,setState:()=>{}});
const {tracks}=JSON.parse(readFileSync(process.cwd()+'/test/fixtures/track-kinds.json','utf8'));
async function main(){
 // react-dom reads `window` when it loads: imported after the DOM exists.
 const {createRoot}=await import('react-dom/client');
 const {StartPage}=await import('../webview-ui/src/StartPage');
 const {parseTrack}=await import('../src/trackState');
 const {parseLedger}=await import('../src/trackLedger');
 const root=createRoot(document.getElementById('root')!);
 const update=async(state:any)=>act(async()=>window.dispatchEvent(new dom.window.MessageEvent('message',{data:{type:'startState',state}})));
 const block=()=>document.querySelector('[data-testid="track-block"]') as HTMLElement|null;
 const labels=()=>[...document.querySelectorAll<HTMLButtonElement>('[data-testid="track-block"] > .studio-question-choices button')].map(b=>b.textContent);
 const base:any={checking:false,version:'test',account:{status:'signedIn',account:{id:'account-a',display_name:'테스트 사용자',email:'fixture@example.test'},passes:[]},questionCard:{status:'ready',card:null,binding:'b',busy:false}};
 const view=(t:any,extra:any)=>parseTrack({track:{schema:'track-state/1',pack:{id:t.id,version:t.version,title:t.title,digest:'d'},kind:t.kind,labels:t.labels,files:t.files,stage:'S1',stage_name:null,slots:[],complete:false,builds:[],...extra}});
 try {
  await act(async()=>root.render(<StartPage/>));
  for(const t of tracks){
   const thing=t.labels.thing,game=t.kind==='game-love2d';
   await update({...base,track:view(t,{})});
   assert.equal(block()?.dataset.kind,t.kind);
   assert.equal(block()?.getAttribute('aria-label'),`${thing} 만들기`);
   assert.deepEqual(labels(),[t.labels.start,t.labels.build,'다시 고르기'],`${t.kind}: the track's own button labels`);
   const note=document.querySelector('[data-testid="track-picks-first"]')?.textContent ?? '';
   assert.match(note,new RegExp(`다 고르면 ${thing}(을|를) 만들 수 있어요`));
   assert.ok(game ? note.includes('게임을') : note.includes(`${thing}를`),`${t.kind}: the particle fits ${thing}`);
   const passed=[{id:'tb_1',status:'passed',receipt:{ok:true,verify:{source_digest:'sha256:'+'a'.repeat(64)}}}];
   await update({...base,track:view(t,{complete:true,builds:passed})});
   assert.deepEqual(labels(),game?[t.labels.start,t.labels.build,'데모 패키지 만들기','게임 실행','다시 고르기']:[t.labels.start,t.labels.build,'다시 고르기'],`${t.kind}: a demo package and 게임 실행 only for the game`);
   const before=posts.length;
   const click=async(label:string)=>act(async()=>[...document.querySelectorAll<HTMLButtonElement>('[data-testid="track-block"] button')].find(b=>b.textContent===label)!.click());
   await click(t.labels.start);await click(t.labels.build);
   assert.deepEqual(posts.slice(before),[{type:'trackStart'},{type:'trackBuild'}]);
   // The ledger after release: its own units, its own models; one model is chosen for the maker.
   const ledger=parseLedger({ledger:{schema:'track-ledger/1',pack:{id:t.id,title:t.title},model:null,current_week:'2026-W48',...t.ledger,entries:[]}});
   await update({...base,track:view(t,{complete:true,builds:passed}),ledger:{ledger,busy:false}});
   const section=document.querySelector('[data-testid="track-ledger"]') as HTMLElement;
   assert.ok(section,`${t.kind}: the ledger after a passed build`);
   assert.match(section.textContent ?? '',game?/판매 방식/:/운영 방식/);
   const one=t.ledger.models.length===1;
   assert.equal(!!section.querySelector('[data-testid="ledger-form"]'),one,`${t.kind}: ${one?'one model is chosen for the maker':'two models wait for a choice'}`);
   if(one){
    const units=[...section.querySelectorAll('.studio-ledger-unit')].map(u=>u.textContent);
    const expected=t.ledger.fields.filter((f:any)=>f.models.includes(t.ledger.models[0].id)).map((f:any)=>f.unit);
    assert.deepEqual(units,expected,`${t.kind}: each field's own unit`);
   }
   await update({...base,track:null,ledger:null});
   assert.equal(block(),null);
  }
  console.log(`PASS track kinds: ${tracks.map((t:any)=>t.kind).join(', ')} draw their own labels, particles, no package outside the game, and their own ledger`);
 } finally {await act(async()=>root.unmount());dom.window.close()}
}
main().then(()=>process.exit(0),error=>{console.error(error);process.exit(1)});
