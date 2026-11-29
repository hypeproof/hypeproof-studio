// REQ-STUDIO-TRACK-RETRO — the real StartPage draws the pack's 재미 회고 as the last section of the track block,
// after the ledger, only when the track carries a retro: the heading, the intro, each lesson's title and what
// was seen, and its question marked for the maker. A real lesson from hypeproof-foundry's game pack.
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
const LESSON={id:'numbers_first',title:'재미를 숫자로 먼저 적었다',
 saw:'고치기 전에 기준부터 적었어요. 승률 30~60%, 진 판 중 아깝게 진 판 30% 이상, 첫 잭팟은 4웨이브 안, 웨이브마다 고를 것 하나. 기준이 있으니 "더 재밌어졌나"를 숫자로 비교할 수 있었어요.',
 ask:'내 게임의 "재미있다"를 숫자 세 개로 적는다면 무엇인가요?'};
const RETRO={name:'재미 회고',intro:'이 트랙의 기본 게임을 "재미있을 때까지" 숫자로 다섯 번 고치고, 직접 열 판을 플레이하며 본 것들이에요. 정답이 아니라, 내 게임에 던져 볼 질문이에요.',lessons:[LESSON,{...LESSON,id:'battle_visible',title:'싸움이 보여야 했다'}]};
async function main(){
 const {createRoot}=await import('react-dom/client');
 const {StartPage}=await import('../webview-ui/src/StartPage');
 const {parseTrack}=await import('../src/trackState');
 const {parseLedger}=await import('../src/trackLedger');
 const root=createRoot(document.getElementById('root')!);
 const update=async(state:any)=>act(async()=>window.dispatchEvent(new dom.window.MessageEvent('message',{data:{type:'startState',state}})));
 const q=(sel:string)=>document.querySelector(sel) as HTMLElement|null;
 const track=(retro:any)=>parseTrack({track:{schema:'track-state/1',pack:{id:'game-love2d',version:'1',title:'슬롯 디펜스',digest:'d'},stage:'S7',stage_name:'재미 회고',complete:true,slots:[],
  builds:[{id:'tb_1',status:'passed',receipt:{ok:true}}],...(retro===undefined?{}:{retro})}});
 const ledger=parseLedger({ledger:{schema:'track-ledger/1',pack:{id:'game-love2d',title:'슬롯 디펜스'},model:null,current_week:'2026-W48',
  models:[{id:'premium',name:'단품 판매 (Steam)',fee_rate:0.3}],fields:[{id:'gross_revenue',label:'총매출',unit:'원',models:['premium'],required:true}],derived:[{id:'net',label:'남는 돈',unit:'원'}],references:[],entries:[]}});
 const base:any={checking:false,version:'test',account:{status:'signedIn',account:{id:'account-a',display_name:'테스트 사용자',email:'fixture@example.test'},passes:[]},questionCard:{status:'ready',card:null,binding:'b',busy:false},ledger:{ledger,busy:false}};
 try {
  await act(async()=>root.render(<StartPage/>));
  for(const retro of [undefined,null,{...RETRO,lessons:[{...LESSON,ask:''}]}]){
   await update({...base,track:track(retro)});
   assert.ok(q('[data-testid="track-block"]'));assert.ok(q('[data-testid="track-ledger"]'));
   assert.equal(q('[data-testid="track-retro"]'),null,`no retro section for ${JSON.stringify(retro)?.slice(0,30)}`);
  }
  await update({...base,track:track(RETRO)});
  const block=q('[data-testid="track-block"]')!,section=q('[data-testid="track-retro"]')!;
  assert.ok(section);
  assert.equal(block.lastElementChild,section,'the retro is the last section of the block');
  assert.ok(q('[data-testid="track-ledger"]')!.compareDocumentPosition(section)&dom.window.Node.DOCUMENT_POSITION_FOLLOWING,'after the ledger');
  assert.equal(section.querySelector('summary')?.textContent,'재미 회고');
  assert.match(section.textContent ?? '',/직접 열 판을 플레이하며 본 것들이에요/);
  const lessons=[...section.querySelectorAll('li')] as HTMLElement[];
  assert.deepEqual(lessons.map(l=>l.dataset.lesson),['numbers_first','battle_visible']);
  assert.equal(lessons[0].querySelector('strong')?.textContent,LESSON.title);
  assert.ok((lessons[0].textContent ?? '').includes(LESSON.saw));
  const ask=lessons[0].querySelector('[data-testid="retro-ask"]') as HTMLElement;
  assert.ok(ask.classList.contains('studio-retro-ask'),'the question is marked');
  assert.equal(ask.textContent,'질문'+LESSON.ask);
  assert.doesNotMatch(section.textContent ?? '',/점수|점$|역량|FRAMING|JUDGMENT|VERIFY|OWNERSHIP/,'no scores or capability labels');
  assert.equal(section.querySelectorAll('button').length,0,'nothing to press or send');
  console.log('PASS track retro: only with a retro, last in the block after the ledger, heading, intro, lessons with the question marked, no scores');
 } finally {await act(async()=>root.unmount());dom.window.close()}
}
main().then(()=>process.exit(0),error=>{console.error(error);process.exit(1)});
