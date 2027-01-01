import React, { act } from 'react';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createRoot } from 'react-dom/client';
const { JSDOM } = createRequire(process.cwd() + '/package.json')('jsdom');
const dom = new JSDOM('<div id="root"></div>', {url:'https://studio.invalid'});
const posted: any[]=[];
Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true});
(window as any).acquireVsCodeApi=()=>({postMessage:(m:any)=>posted.push(m),getState:()=>undefined,setState:()=>{}});
async function main(){
 const {StartPage}=await import('../webview-ui/src/StartPage');
 const root=createRoot(document.getElementById('root')!);
 await act(async()=>root.render(<StartPage/>));
 const base={checking:false,version:'test',freeStart:{age:'14+',claiming:false},account:{status:'signedOut'},purchase:{available:false}};
 const update=async(state:any)=>act(async()=>{window.dispatchEvent(new dom.window.MessageEvent('message',{data:{type:'startState',state}}));});
 const button=(text:string)=>[...document.querySelectorAll('button')].find(b=>b.textContent?.replace(/→/g,'').trim()===text)!;
 await update(base);
 assert(button('Google 로그인')); assert(button('로그인 없이 무료로 시작하기'));
 // REQ-STUDIO-FEEDBACK-ENTRY: the start page nav carries 의견·문제 보내기, which asks the host to open the report form.
 const feedback=button('의견·문제 보내기'); assert(feedback?.closest('nav[aria-label="Studio 탐색"]'),'의견·문제 보내기 is in the start nav');
 await act(async()=>feedback.click()); assert.deepEqual(posted.at(-1),{type:'reportProblem'});
 // REQ-H17: a child's seat reads the host's sentence there, with nothing to press.
 await update({...base,reportInstead:'손을 들고 가까운 어른을 불러 주세요.'});
 assert(!button('의견·문제 보내기'),'no report button on a child\'s seat');
 assert.equal(document.querySelector('nav[aria-label="Studio 탐색"] [data-ask-adult]')?.textContent,'손을 들고 가까운 어른을 불러 주세요.');
 await update(base); assert(button('의견·문제 보내기'),'control: the button is back on another seat');
 // The actual account button (not navigation) initiates auth without opening checkout.
 const signIn=document.querySelector<HTMLButtonElement>('.studio-google')!;
 await act(async()=>signIn.click()); assert.equal(posted.at(-1).type,'accountSignIn');
 assert(!posted.some(m=>m.type==='purchaseOpen'||m.type==='purchaseStart'||m.type==='freeStartClaim'));
 await update({...base,account:{status:'waiting',userCode:'ABCD1234'}});
 assert(document.body.textContent?.includes('브라우저에서 연결을 승인해 주세요'));
 await update({...base,account:{status:'signedIn',account:{display_name:'Member',email:'member@example.invalid'},passes:[{id:'super',product_name:'무제한 이용권',status:'active',requests_remaining:100000,requests_limit:100000,duration_seconds:0}]}});
 assert(document.body.textContent?.includes('관리자가 부여한 무제한 이용 권한'));
 await act(async()=>button('무제한으로 시작하기').click());
 assert.deepEqual(posted.at(-1),{type:'accountActivate',passId:'super'});
 // 2026-11-13 (REQ-L12 ①–④ removed): no pass entry, list or pay button on the start page, whatever the state says.
 await update({...base,freeStart:undefined,purchase:{available:true},account:{status:'signedIn',passes:[{id:'super',product_name:'무제한 이용권',status:'active',requests_remaining:100000,requests_limit:100000,duration_seconds:0}]}});
 assert(button('무제한으로 시작하기'));
 for (const gone of ['이용권으로 시작하기','어떤 이용권으로 시작할까요?','결제하러 가기','이용권 살펴보기','결제하는 분이 만 19세 이상인가요?']) assert(!document.body.textContent?.includes(gone),gone);
 assert.equal(document.querySelector('[role="radiogroup"]'),null);
 assert.equal(document.querySelector('.studio-guardian-pay'),null);
 // Login remains accessible from a saved activity, independently of purchases.
 await update({...base,freeStart:undefined,profile:{name:'Saved',workspace:'/tmp/saved',kind:'trial'}});
 await act(async()=>button('Google 로그인').click());
 assert(document.querySelector('.studio-google'));
 await update({...base,account:undefined});
 await act(async()=>button('Google 로그인').click());
 assert.equal(posted.at(-1).type,'accountSignIn','disabled runtime remains discoverable and requests host recovery');
 // An order an older build saved never brings back a payment wait: the start choices stay, with no payment window or way to abandon it.
 // TC-0901
 async function test_tc_0901_saved_order_shows_start_choices_not_payment_wait(){
  const postedBefore=posted.length;
  // The account view opened above is left the ordinary way; the start choices are what is on screen after.
  await update({...base,purchase:{available:true,stage:'waiting',order:{id:'order-test',label:'Pass',amount:1000}}});
  if (button('돌아가기')) await act(async()=>button('돌아가기').click());
  for (const stage of ['waiting','connecting','stopped',undefined] as const) {
   await update({...base,purchase:{available:true,...(stage?{stage}:{}),message:'결제 대기 메시지',order:{id:'order-test',label:'Pass',amount:1000}},account:{status:'signedIn',account:{display_name:'Member',email:'member@example.invalid'},passes:[]}});
   const shown=document.body.textContent??'';
   for (const gone of ['브라우저에서 결제를 기다리고 있어요','결제 창 다시 열기','결제했는데 그대로예요','그만두기','결제 중인 이용권 이어서 보기','결제 기다리는 중','결제할 금액','결제 대기 메시지']) assert(!shown.includes(gone),`${stage}: ${gone}`);
   assert.equal(document.querySelector('.studio-purchase'),null,String(stage));
   assert.equal(button('내 계정 · 이용권').disabled,false,`${stage}: account entry stays usable`);
   // The same saved order on the signed-out start card: the start choices, nothing else.
   await update({...base,purchase:{available:true,...(stage?{stage}:{}),message:'결제 대기 메시지',order:{id:'order-test',label:'Pass',amount:1000}}});
   assert(button('로그인 없이 무료로 시작하기'),`${stage}: start choices are shown`);
   assert.equal(button('Google 로그인').disabled,false,`${stage}: sign-in stays usable`);
   assert(!(document.body.textContent??'').includes('결제'),`${stage}: no payment wording`);
  }
  await update({...base,purchase:{available:true,stage:'waiting',order:{id:'order-test',label:'Pass',amount:1000}}});
  assert(button('Google 로그인')); assert.equal(button('Google 로그인').disabled,false);
  assert(!posted.slice(postedBefore).some(m=>/^purchase/.test(m.type)),'drawing the screen posts no purchase intent');
 }
 await test_tc_0901_saved_order_shows_start_choices_not_payment_wait();
 // TC-0902
 async function test_tc_0902_account_start_has_no_pass_browse_or_buy_entry(){
  for (const state of [
   {...base,purchase:{available:true}},
   {...base,account:{status:'signedIn',account:{display_name:'Member',email:'member@example.invalid'},passes:[]},purchase:{available:true}},
   {...base,freeStart:undefined,purchase:{available:true}},
  ]) {
   await update(state);
   const labels=[...document.querySelectorAll('button')].map(b=>b.textContent?.replace(/→/g,'').trim()??'');
   assert(!labels.some(l=>/이용권 (살펴보기|둘러보기)|이용권으로 시작하기|구매|결제|이용권 사기/.test(l)),labels.join(' | '));
   assert(!(document.body.textContent??'').includes('이용권 살펴보기'));
  }
 }
 await test_tc_0902_account_start_has_no_pass_browse_or_buy_entry();
 // MAS account navigation must not promise the activation that its host disables.
 for (const accountActivation of [false, true]) {
  await update({...base, accountActivation});
  await act(async()=>button('Google 로그인').click());
  const description=document.querySelector('.studio-card-description')?.textContent ?? '';
  if (accountActivation) assert.match(description,/그 외 받은 이용권도 여기서 사용할 수 있어요/);
  else {
   assert.doesNotMatch(description,/이용권|무제한|바로 시작/);
   assert.match(description,/로그인하여 계정과 이용 권한을 확인/);
   assert(button('Google 로그인'));
  }
  await act(async()=>button('돌아가기').click());
 }
 await act(async()=>root.unmount()); dom.window.close();
 console.log('PASS: free entry exposes Google auth, approval, granted activation and saved-activity login without checkout');
}
main().then(()=>process.exit(0),e=>{console.error(e);dom.window.close();process.exit(1)});
