// REQ-STUDIO-TRACK-LOOP — the real StartPage draws the improvement-loop strip under the track block's buttons:
// 개선 루프 · N회차, the four steps with the current one marked in text ("지금") as well as by style, the change
// meant last round, and the gates' numbers before → after with no judgement words. 게임 실행 appears for the
// game track with a passed build and posts trackPlay; the retro stays the block's last section.
import React, {act} from 'react';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {JSDOM}=createRequire(process.cwd()+'/package.json')('jsdom');
const dom=new JSDOM('<div id="root"></div>',{url:'https://studio.invalid',pretendToBeVisual:true});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true});
Object.defineProperty(globalThis,'navigator',{value:dom.window.navigator,configurable:true});
dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true};
const posts:any[]=[];
(window as any).acquireVsCodeApi=()=>({postMessage:(m:any)=>posts.push(m),getState:()=>undefined,setState:()=>{}});
const LOOP={round:2,step:'play',build_id:'tb_2',played:null,change:null,previous_change:'첫 웨이브 체력을 낮춘다',
 compare:[{gate:'win_rate_min',label:'승률',before:0.31,after:0.38},{gate:'waves_p50_min',label:'보통 웨이브',before:6,after:8}]};
const RETRO={name:'재미 회고',intro:'고치며 본 것들이에요.',lessons:[{id:'numbers_first',title:'재미를 숫자로 먼저 적었다',saw:'기준부터 적었어요.',ask:'숫자 세 개로 적는다면?'}]};
async function main(){
 const {createRoot}=await import('react-dom/client');
 const {StartPage}=await import('../webview-ui/src/StartPage');
 const {parseTrack}=await import('../src/trackState');
 const root=createRoot(document.getElementById('root')!);
 const update=async(state:any)=>act(async()=>window.dispatchEvent(new dom.window.MessageEvent('message',{data:{type:'startState',state}})));
 const q=(sel:string)=>document.querySelector(sel) as HTMLElement|null;
 const passed=[{id:'tb_2',status:'passed',receipt:{ok:true}}];
 const track=(extra:any)=>parseTrack({track:{schema:'track-state/1',pack:{id:'game-love2d',version:'1',title:'슬롯 디펜스',digest:'d'},stage:'S6',stage_name:null,complete:true,slots:[],builds:[],...extra}});
 const base:any={checking:false,version:'test',account:{status:'signedIn',account:{id:'account-a',display_name:'테스트 사용자',email:'fixture@example.test'},passes:[]},questionCard:{status:'ready',card:null,binding:'b',busy:false}};
 const buttons=()=>[...document.querySelectorAll<HTMLButtonElement>('[data-testid="track-block"] > .studio-question-choices button')].map(b=>b.textContent);
 try {
  await act(async()=>root.render(<StartPage/>));
  await update({...base,track:track({})});
  assert.equal(q('[data-testid="track-loop"]'),null,'no loop, no strip');
  assert.equal(buttons().includes('게임 실행'),false,'no passed build: no 게임 실행');
  for(const [step,current] of [['play',['플레이','소감']],['change',['고칠 것']],['rebuild',['다시 검증']]] as const){
   await update({...base,track:track({builds:passed,loop:{...LOOP,step},retro:RETRO})});
   const strip=q('[data-testid="track-loop"]')!;
   assert.match(strip.querySelector('.studio-loop-heading')?.textContent ?? '',/^개선 루프 · 2회차$/);
   const steps=[...strip.querySelectorAll('.studio-loop-steps li')] as HTMLElement[];
   assert.deepEqual(steps.map(s=>s.textContent?.replace(/ · 지금|→/g,'')),['플레이','소감','고칠 것','다시 검증']);
   const marked=steps.filter(s=>s.getAttribute('aria-current')==='step');
   assert.deepEqual(marked.map(s=>s.textContent?.replace(/ · 지금|→/g,'')),[...current],`${step}: the current step`);
   assert.ok(marked.every(s=>s.textContent?.includes('지금')&&s.classList.contains('studio-loop-current')),'marked in text and style');
   assert.ok(steps.filter(s=>!marked.includes(s)).every(s=>!s.textContent?.includes('지금')));
  }
  assert.equal(q('[data-testid="loop-previous"]')?.textContent,'지난번에 고치려던 것: 첫 웨이브 체력을 낮춘다');
  assert.deepEqual([...document.querySelectorAll('[data-testid="loop-compare"] li')].map(l=>l.textContent),['승률 31% → 38%','보통 웨이브 6 → 8']);
  assert.doesNotMatch(q('[data-testid="track-loop"]')!.textContent ?? '',/좋아|나빠|개선됐|악화|올랐|떨어/,'no judgement words');
  const block=q('[data-testid="track-block"]')!;
  assert.equal(block.lastElementChild,q('[data-testid="track-retro"]'),'the retro stays last');
  assert.ok(block.querySelector('.studio-question-choices')!.compareDocumentPosition(q('[data-testid="track-loop"]')!)&dom.window.Node.DOCUMENT_POSITION_FOLLOWING,'the strip is under the buttons');
  assert.ok(buttons().includes('게임 실행'));
  const before=posts.length;
  await act(async()=>[...document.querySelectorAll<HTMLButtonElement>('[data-testid="track-block"] button')].find(b=>b.textContent==='게임 실행')!.click());
  assert.deepEqual(posts.slice(before),[{type:'trackPlay'}]);
  await update({...base,track:track({builds:passed,loop:{...LOOP,previous_change:null,compare:[]}})});
  assert.equal(q('[data-testid="loop-previous"]'),null);assert.equal(q('[data-testid="loop-compare"]'),null);
  // Another kind: no 게임 실행, whatever its builds.
  await update({...base,track:track({builds:passed,kind:'static-site',labels:{thing:'홈페이지',start:'홈페이지 만들기 시작',build:'Foundry로 검증하기',package:null},
   files:{allowed:'^([a-z0-9-]+\\.html)$',required:['index.html'],max_files:64,max_bytes:262144}})});
  assert.equal(buttons().includes('게임 실행'),false,'never for another kind');
  console.log('PASS track loop: strip only with a loop, steps with the current one marked in text, previous change, before → after numbers, 게임 실행 for the game with a passed build, retro last');
 } finally {await act(async()=>root.unmount());dom.window.close()}
}
main().then(()=>process.exit(0),error=>{console.error(error);process.exit(1)});
