// REQ-STUDIO-TRACK-LEDGER — the real StartPage draws 숫자 장부 in the track block only after release starts
// (the newest build passed, or a week was entered). The model choice gates the form, required fields are
// marked, 저장 posts the parsed numbers, the Service's problems sit by their field, and the trend bars take
// the side of their sign. Nothing is posted before 저장.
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
async function main(){
 // react-dom reads `window` when it loads: imported after the DOM exists, so input events reach onChange.
 const {createRoot}=await import('react-dom/client');
 const {StartPage}=await import('../webview-ui/src/StartPage');
 const {parseLedger}=await import('../src/trackLedger');
 const root=createRoot(document.getElementById('root')!);
 const update=async(state:any)=>act(async()=>window.dispatchEvent(new dom.window.MessageEvent('message',{data:{type:'startState',state}})));
 const q=(sel:string)=>document.querySelector(sel) as HTMLElement|null;
 const ledgerEl=()=>q('[data-testid="track-ledger"]');
 const button=(label:string)=>[...document.querySelectorAll<HTMLButtonElement>('[data-testid="track-ledger"] button')].find(b=>b.textContent===label)!;
 const type=async(el:HTMLInputElement,value:string)=>act(async()=>{Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype,'value')!.set!.call(el,value);el.dispatchEvent(new dom.window.Event('input',{bubbles:true}));});
 const raw:any={schema:'track-ledger/1',pack:{id:'game-love2d',title:'슬롯 디펜스'},model:null,current_week:'2026-W48',
  models:[{id:'premium',name:'단품 판매 (Steam)',fee_rate:0.3,fee_note:'Steam이 판매가의 30%를 가져가요'},{id:'free_ads',name:'무료 + 광고 (모바일)',fee_rate:0.15,fee_note:'스토어가 15%를 가져가요'}],
  fields:[{id:'gross',label:'매출',unit:'원',models:['premium'],required:true},{id:'ad_spend',label:'광고비',unit:'원',models:['premium','free_ads']},{id:'ad_revenue',label:'광고 수익',unit:'$',models:['free_ads'],required:true}],
  derived:[{id:'fee',label:'수수료',unit:'원'},{id:'net',label:'남는 돈',unit:'원'},{id:'net_ratio_pct',label:'남는 비율',unit:'%'},{id:'roas',label:'광고 수익률',unit:'%'}],
  references:[{metric:'roas',value:150,source:'개발자 A 공개 회고',url:'https://example.com/a'}],entries:[]};
 const ledgerState=(l:any,extra:any={})=>({ledger:parseLedger({ledger:l}),busy:false,...extra});
 const track=(status:string|null)=>({title:'슬롯 디펜스',kind:'game-love2d',labels:{thing:'게임',start:'게임 만들기 시작',build:'Foundry로 검증하기',package:'데모 패키지 만들기'},files:{allowed:'^(conf\\.lua|main\\.lua|game/[a-z0-9_]+(/[a-z0-9_]+)*\\.lua)$',required:['main.lua','game/core.lua'],maxFiles:64,maxBytes:262144},stage:'S3',stageName:null,complete:true,chosen:[],latestBuild:status?{id:'tb_1',status,sourceDigest:null}:null});
 const base:any={checking:false,version:'test',account:{status:'signedIn',account:{id:'account-a',display_name:'테스트 사용자',email:'fixture@example.test'},passes:[]},questionCard:{status:'ready',card:null,binding:'b',busy:false}};
 try {
  await act(async()=>root.render(<StartPage/>));
  // Hidden before release: no build, a failed build, or a queued one, with no entered week.
  for(const status of [null,'failed','queued']){await update({...base,track:track(status),ledger:ledgerState(raw)});assert.equal(ledgerEl(),null,`hidden for ${status ?? 'no build'}`);}
  await update({...base,track:track('passed'),ledger:null});
  assert.equal(ledgerEl(),null,'no ledger from the Service: nothing');
  // After release: shown; with no model the form waits for one.
  await update({...base,track:track('passed'),ledger:ledgerState(raw)});
  assert.ok(ledgerEl(),'a passed build shows the ledger');
  assert.equal(ledgerEl()!.querySelector('summary')?.textContent,'숫자 장부');
  assert.ok(q('[data-testid="ledger-choose-model"]'));assert.equal(q('[data-testid="ledger-form"]'),null,'no form before a model is chosen');
  const before=posts.length;
  await act(async()=>button('단품 판매 (Steam)').click());
  assert.equal(button('단품 판매 (Steam)').getAttribute('aria-pressed'),'true');
  assert.ok(q('[data-testid="ledger-form"]'));
  assert.deepEqual([...document.querySelectorAll('[data-testid="track-ledger"] [data-field]')].map(e=>(e as HTMLElement).dataset.field),['gross','ad_spend']);
  assert.ok(q('[data-field="gross"] [data-testid="ledger-required"]'),'required is marked');assert.equal(q('[data-field="ad_spend"] [data-testid="ledger-required"]'),null);
  assert.match(q('[data-testid="ledger-fee-note"]')?.textContent ?? '',/수수료 30% · Steam이 판매가의 30%를 가져가요/);
  assert.equal((q('[data-testid="track-ledger"] select') as HTMLSelectElement).value,'2026-W48');
  assert.equal(document.querySelectorAll('[data-testid="track-ledger"] option').length,8);
  // A bad number stays in the webview with its own error; nothing is posted.
  await type(q('#ledger-gross') as HTMLInputElement,'천만원');
  await act(async()=>button('저장').click());
  assert.equal(posts.length,before,'a bad number posts nothing');
  assert.match(q('[data-field="gross"] [data-testid="ledger-field-error"]')?.textContent ?? '',/숫자로 적어 주세요/);
  await type(q('#ledger-gross') as HTMLInputElement,'1,200,000원');
  await act(async()=>button('저장').click());
  assert.deepEqual(posts.at(-1),{type:'ledgerSave',week:'2026-W48',model:'premium',values:{gross:1200000}});
  assert.equal(posts.length,before+1);
  // The Service's problems: by their field, or above the form.
  await update({...base,track:track('passed'),ledger:ledgerState(raw,{problems:[{field:'gross',message:'매출은 0원 이상으로 적어 주세요.'},{field:null,message:'이 주의 판매 방식이 지난주와 달라요.'}]})});
  assert.match(q('[data-field="gross"] [data-testid="ledger-field-error"]')?.textContent ?? '',/매출은 0원 이상으로 적어 주세요/);
  assert.match(q('[data-testid="ledger-problem"]')?.textContent ?? '',/판매 방식이 지난주와 달라요/);
  // A saved week: derived numbers (the null ones left out), the questions that hold, the trend, the references.
  const entries=[{week:'2026-W47',model:'premium',values:{gross:1000000},derived:{fee:300000,net:500000,net_ratio_pct:50,roas:120},signals:[]},
   {week:'2026-W48',model:'premium',values:{gross:300000,ad_spend:500000},derived:{fee:90000,net:-290000,net_ratio_pct:-96.7,roas:null},signals:[{rule:'net_negative',question:'이번 주는 쓴 돈이 더 많았어요. 무엇부터 줄여 볼까요?'}]}];
  const saved={...raw,model:'premium',entries};
  await update({...base,track:track('failed'),ledger:ledgerState(saved,{saved:entries[1]})});
  assert.ok(ledgerEl(),'an entered week keeps the ledger even after a later build failed');
  const result=q('[data-testid="ledger-result"]')!.textContent ?? '';
  assert.match(result,/남는 돈-290,000원/);assert.match(result,/남는 비율-96\.7%/);assert.match(result,/수수료90,000원/);assert.doesNotMatch(result,/광고 수익률/,'a null derived number is left out');
  assert.match(result,/이번 주에 걸린 것이번 주는 쓴 돈이 더 많았어요/);
  const bars=[...document.querySelectorAll('[data-testid="ledger-trend"] li')] as HTMLElement[];
  assert.deepEqual(bars.map(b=>b.dataset.sign),['positive','negative']);
  assert.ok(bars[0].querySelector('.studio-ledger-up .studio-ledger-bar'));assert.equal(bars[0].querySelector('.studio-ledger-down .studio-ledger-bar'),null);
  assert.ok(bars[1].querySelector('.studio-ledger-down .studio-ledger-bar'));assert.equal(bars[1].querySelector('.studio-ledger-up .studio-ledger-bar'),null);
  assert.deepEqual(bars.map(b=>(b.querySelector('.studio-ledger-bar') as HTMLElement).style.getPropertyValue('--ledger-bar')),['100','58'],'one scale');
  assert.deepEqual(bars.map(b=>b.querySelector('.studio-ledger-amount')?.textContent),['500,000원','-290,000원']);
  assert.match(q('[data-testid="ledger-references"]')?.textContent ?? '',/참고값 \(다른 1인 개발자의 공개 숫자, 목표가 아니에요\)광고 수익률: 150% · 개발자 A 공개 회고/);
  await act(async()=>button('개발자 A 공개 회고').click());
  assert.deepEqual(posts.at(-1),{type:'ledgerLink',url:'https://example.com/a'});
  // The week with numbers prefills its values and offers a delete.
  assert.equal((q('#ledger-gross') as HTMLInputElement).value,'300,000');
  await act(async()=>button('이 주 숫자 지우기').click());
  assert.deepEqual(posts.at(-1),{type:'ledgerDelete',week:'2026-W48'});
  await update({...base,account:{status:'signedOut'},track:track('passed'),ledger:ledgerState(saved)});
  assert.equal(ledgerEl(),null,'signed out draws nothing');
  console.log('PASS track ledger: hidden before release, model gates the form, required marked, save posts parsed numbers, problems by field, derived + signals, trend sign and scale, references, delete');
 } finally {await act(async()=>root.unmount());dom.window.close()}
}
main().then(()=>process.exit(0),error=>{console.error(error);process.exit(1)});
