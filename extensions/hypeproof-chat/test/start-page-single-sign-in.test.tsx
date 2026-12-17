import React, { act } from 'react';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const { JSDOM } = createRequire(process.cwd() + '/package.json')('jsdom');
const dom = new JSDOM('<div id="root"></div>', {url:'https://studio.invalid'});
const posted: any[]=[];
Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true});
(window as any).acquireVsCodeApi=()=>({postMessage:(m:any)=>posted.push(m),getState:()=>undefined,setState:()=>{}});

const ui = (file:string)=>readFileSync(process.cwd()+'/webview-ui/src/'+file,'utf8');
/** Resolve a CSS length written with var() and calc() of px terms against the design tokens. */
function px(value:string,vars:Map<string,string>):number {
 let text=value.trim(); let guard=0;
 while(/var\(/.test(text)&&guard++<50) text=text.replace(/var\((--[\w-]+)\)/g,(_,name)=>{const v=vars.get(name); assert(v!==undefined,`token ${name} is defined`); return v!;});
 return text.replace(/^calc\(|\)$/g,'').split('+').map(t=>{const m=/^\s*(-?[\d.]+)px\s*$/.exec(t); assert(m,`px term in "${value}" -> "${text}"`); return Number(m![1]);}).reduce((a,b)=>a+b,0);
}
function tokenMap():Map<string,string> {
 const vars=new Map<string,string>();
 for (const file of ['designTokens.css','tokens.css']) for (const m of ui(file).matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) if(!vars.has(m[1]!)) vars.set(m[1]!,m[2]!.trim());
 return vars;
}
/** The font-size start.css declares for an element carrying the class, at the default font step. */
function fontSizeOf(el:Element,css:string,vars:Map<string,string>):number {
 let found:string|undefined;
 for (const rule of css.replace(/\/\*[\s\S]*?\*\//g,'').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
  const selectors=rule[1]!.split(',').map(s=>s.trim());
  const decl=/(?:^|;)\s*font-size\s*:\s*([^;!]+)/.exec(rule[2]!);
  if (decl && selectors.some(s=>/^\.[\w-]+$/.test(s)&&el.classList.contains(s.slice(1)))) found=decl[1]!;
 }
 assert(found,'start.css sets a font-size for '+el.className);
 return px(found!,vars);
}

async function main(){
 // react-dom is loaded once the DOM globals exist, so it uses the real input events (the code form takes focus).
 const {createRoot}=await import('react-dom/client');
 const {StartPage}=await import('../webview-ui/src/StartPage');
 const root=createRoot(document.getElementById('root')!);
 await act(async()=>root.render(<StartPage/>));
 const out={checking:false,version:'test',freeStart:{age:'14+',claiming:false},account:{status:'signedOut'},purchase:{available:false}};
 const member={account:{display_name:'Member',email:'member@example.invalid'},passes:[]};
 const update=async(state:any)=>act(async()=>{window.dispatchEvent(new dom.window.MessageEvent('message',{data:{type:'startState',state}}));});
 const label=(b:Element)=>b.textContent?.replace(/→/g,'').trim()??'';
 const buttons=(text:string)=>[...document.querySelectorAll('button')].filter(b=>label(b)===text);
 const signInControls=()=>buttons('Google 로그인');
 const headerControls=()=>[...document.querySelector('header')!.querySelectorAll('button, a, input, select, [role="button"]')];
 /** Every filled primary button drawn anywhere on the start page. */
 /** Leave the account view an earlier click opened, so the card draws the linked activity again. */
 const leaveAccountView=async()=>{const back=buttons('돌아가기')[0]; if(back) await act(async()=>(back as HTMLButtonElement).click());};
 const primaries=()=>[...document.querySelectorAll('main.studio-start .studio-primary')].filter(b=>!b.closest('[hidden]'));
 const linked={id:'p1',name:'Saved',coach:'Coach',series:'1',workspace:'/tmp/saved',kind:'trial'};
 /** Signed-in states where the card or the question card has an action of its own beside 나의 질문. */
 const signedInWithCardActions=(signedIn:any)=>[
  ['linked activity (이어서 하기)',{...signedIn,profile:linked}],
  ['linked activity, mail automation on',{...signedIn,profile:linked,automationsEnabled:true}],
  ['linked activity, opening',{...signedIn,profile:linked,checking:true}],
  ['candidate (이 활동 시작하기)',{...signedIn,profile:linked,candidate:true}],
  ['candidate with GitHub 이어하기',{...signedIn,profile:linked,candidate:true,github:{status:'found',repos:[{name:'class-site',pushedAt:'2026-12-01T00:00:00Z'}]}}],
  ['answered question (다음 질문 보기)',{...signedIn,profile:linked,questionCard:{status:'answered',card:null,binding:'b-answered',busy:false,message:'답해 주셔서 고마워요.'}}],
  ['question card with a primary action',{...signedIn,profile:linked,questionCard:{status:'ready',binding:'b-card',busy:false,card:{key:'q.synthetic',prompt:'오늘 무엇을 바꿔 볼까요?',segments:[],choices:[],text:null,actions:[{id:'go',label:'답하기',primary:true,needs_answer:false}],skip:null,note:null,select:'tap'}}}],
  ['update offer',{...signedIn,profile:linked,update:{version:'9.9.9'}}],
 ] as [string,any][];

 // TC-1021
 async function test_tc_1021_start_page_single_google_sign_in(){
  await update(out);
  assert.equal(signInControls().length,1,'exactly one Google sign-in control: '+signInControls().map(b=>b.className).join('|'));
  const only=signInControls()[0]!; assert(only.classList.contains('studio-google'),'the one control is the card sign-in');
  const before=posted.length; await act(async()=>(only as HTMLButtonElement).click());
  assert.deepEqual(posted.slice(before).filter(m=>m.type==='accountSignIn'),[{type:'accountSignIn'}]);
  assert.equal(signInControls().length,1,'still one while the sign-in is requested');
 }
 await test_tc_1021_start_page_single_google_sign_in();
 console.log('PASS start page single google sign-in (TC-1021)');

 // #4917 (TUX-SP-17)
 async function test_card_google_first_real_click_posts_account_sign_in(){
  const {flushSync}=await import('react-dom');
  // A real click (a person, or Playwright's input events) runs microtasks between event listeners, so React
  // draws an update made in the capture phase before the bubble phase. element.click() inside act() does not,
  // which is how TC-1021 passed while the card's first click posted nothing. The listener on the button
  // flushes React at that point, as the browser would.
  const realClick=async(button:Element)=>{
   const flush=()=>flushSync(()=>{});
   button.addEventListener('click',flush,{once:true});
   (globalThis as any).IS_REACT_ACT_ENVIRONMENT=false;
   try { (button as HTMLButtonElement).click(); } finally { (globalThis as any).IS_REACT_ACT_ENVIRONMENT=true; }
   await act(async()=>{});
  };
  for (const [name,state] of [['free start card',out],['no free start',{...out,freeStart:undefined}]] as const) {
   await leaveAccountView(); await update(state);
   assert.notEqual(document.querySelector('#connect-title')?.textContent,'내 계정으로 시작하기',`${name}: the card is drawn, not the account view`);
   const before=posted.length; await realClick(signInControls()[0]!);
   assert.deepEqual(posted.slice(before).filter(m=>m.type==='accountSignIn'),[{type:'accountSignIn'}],`${name}: the first click asks the host to sign in`);
   assert.equal(document.querySelector('#connect-title')?.textContent,'내 계정으로 시작하기',`${name}: the same click opens the account view`);
   assert.equal(signInControls().length,1,`${name}: the account view offers one sign-in`);
  }
  await leaveAccountView();
 }
 await test_card_google_first_real_click_posts_account_sign_in();
 console.log('PASS the card\'s first real Google 로그인 click posts accountSignIn and opens the account view (#4917)');

 // TC-1025
 async function test_tc_1025_start_page_single_google_sign_in_fails_unfixed_screen(){
  // The unfixed screen drew the header button next to the card button in every one of these states.
  for (const [name,state] of [
   ['free start card',out],
   ['automations and skill store on',{...out,automationsEnabled:true,skillStore:true}],
   ['saved activity',{...out,freeStart:undefined,profile:{name:'Saved',workspace:'/tmp/saved',kind:'trial'}}],
   ['no account runtime',{...out,account:undefined}],
  ] as const) {
   await update(state);
   assert.equal(signInControls().length,1,`${name}: one Google sign-in control`);
  }
  // The one control still works from the saved activity: it opens the account view, and there is still one.
  await update({...out,freeStart:undefined,profile:{name:'Saved',workspace:'/tmp/saved',kind:'trial'}});
  await act(async()=>(signInControls()[0] as HTMLButtonElement).click());
  assert.equal(signInControls().length,1,'account view: one Google sign-in control');
  assert(document.querySelector('.studio-google'),'the account view offers the sign-in');
  await update({...out,account:undefined});
  await act(async()=>(signInControls()[0] as HTMLButtonElement).click());
  assert.equal(posted.at(-1).type,'accountSignIn','without an account runtime the one control asks the host to recover');
 }
 await test_tc_1025_start_page_single_google_sign_in_fails_unfixed_screen();
 console.log('PASS start page single google sign-in: every signed-out state shows one control (TC-1025)');

 // TC-1022
 async function test_tc_1022_signed_out_header_has_at_most_three_buttons(){
  for (const [name,state] of [
   ['free start card',out],
   ['automations and skill store on',{...out,automationsEnabled:true,skillStore:true}],
   ['no account runtime',{...out,account:undefined,automationsEnabled:true,skillStore:true}],
   ['saved activity',{...out,freeStart:undefined,automationsEnabled:true,skillStore:true,profile:{name:'Saved',workspace:'/tmp/saved',kind:'trial'}}],
   ['waiting for approval',{...out,account:{status:'waiting',userCode:'ABCD1234'}}],
  ] as const) {
   await update(state);
   const labels=headerControls().map(label);
   assert(labels.length<=3,`${name}: ${labels.length} header controls (${labels.join(' | ')})`);
   const nav=document.querySelector('nav[aria-label="Studio 탐색"]')!;
   assert([...nav.querySelectorAll('button')].some(b=>label(b)==='의견·문제 보내기'),`${name}: 의견·문제 보내기 stays in the nav`);
   assert([...nav.querySelectorAll('button')].some(b=>label(b)==='설정'),`${name}: 설정 stays in the nav`);
   const growth=buttons('나의 변화 기록'); assert.equal(growth.length,1,`${name}: 나의 변화 기록 is still on the start page`);
   const before=posted.length; await act(async()=>(growth[0] as HTMLButtonElement).click());
   assert.deepEqual(posted.slice(before),[{type:'openLocalReview'}],`${name}: it opens the record`);
  }
 }
 await test_tc_1022_signed_out_header_has_at_most_three_buttons();
 console.log('PASS signed-out header has at most three controls (TC-1022)');

 // TC-1023
 async function test_tc_1023_signed_in_my_question_is_the_only_primary_button(){
  const signedIn={...out,freeStart:undefined,account:{status:'signedIn',...member}};
  const approvals={entryVisible:true,status:'ready',cards:[],pending:[],busy:false};
  for (const [name,state] of [
   ['plain',signedIn],
   ['approvals next to it',{...signedIn,memberApprovals:approvals}],
   ['checking',{...signedIn,checking:true,memberApprovals:approvals}],
   ['reflection pending',{...signedIn,personalReflectionPending:true,memberApprovals:approvals}],
   ...signedInWithCardActions(signedIn),
  ] as const) {
   await update(state); await leaveAccountView();
   if ((state as any).profile) assert(document.querySelector('.studio-course'),`${name}: the card shows the linked activity and its action`);
   if ((state as any).github) assert.equal(buttons('GitHub에서 이어하기').length,1,`${name}: GitHub 이어하기 is offered`);
   if ((state as any).questionCard?.status==='answered') assert.equal(buttons('다음 질문 보기').length,1,`${name}: 다음 질문 보기 is offered`);
   if ((state as any).update) assert(document.querySelector('.studio-update-install'),`${name}: the update offer is shown`);
   const mine=buttons('나의 질문'); assert.equal(mine.length,1,`${name}: one 나의 질문`);
   assert(mine[0]!.classList.contains('studio-primary'),`${name}: 나의 질문 is the filled primary button`);
   assert.deepEqual(primaries().map(label),[label(mine[0]!)],`${name}: no other filled primary button on the start page`);
   const approval=document.querySelector('[data-testid="member-approval-entry"]');
   if ((state as any).memberApprovals) { assert(approval,`${name}: the approval request is shown`); assert(!approval!.classList.contains('studio-primary'),`${name}: it is not a primary button`); }
  }
  await update({...signedIn,memberApprovals:approvals});
  const before=posted.length; await act(async()=>(buttons('나의 질문')[0] as HTMLButtonElement).click());
  assert(posted.slice(before).some(m=>m.type==='openPersonalReflection'),'it still asks the host to open the personal question');
 }
 await test_tc_1023_signed_in_my_question_is_the_only_primary_button();
 console.log('PASS signed-in 나의 질문 is the one filled primary button (TC-1023)');

 // Scenario review:35694:TC-1023:1
 async function test_signed_in_linked_activity_shows_my_question_as_the_only_primary(){
  await update({checking:false,version:'test',account:{status:'signedIn',...member},profile:{name:'Saved',workspace:'/tmp/saved',kind:'trial'}});
  await leaveAccountView();
  const mine=buttons('나의 질문'); assert.equal(mine.length,1,'one 나의 질문');
  assert.deepEqual([...document.querySelectorAll('main.studio-start .studio-primary')],[mine[0]],'나의 질문 is the only filled primary button: '+primaries().map(label).join(' | '));
  const resume=buttons('이어서 하기'); assert.equal(resume.length,1,'the card still offers 이어서 하기');
  assert(resume[0]!.classList.contains('studio-choice'),'이어서 하기 is a peer choice, not a second primary');
  const before=posted.length; await act(async()=>(resume[0] as HTMLButtonElement).click());
  assert.deepEqual(posted.slice(before).filter(m=>m.type==='beginCourse'),[{type:'beginCourse'}],'이어서 하기 still opens the activity');
 }
 await test_signed_in_linked_activity_shows_my_question_as_the_only_primary();
 console.log('PASS signed in with a linked activity: 나의 질문 is the only filled primary (Scenario review:35694:TC-1023:1)');

 // Scenario review:35694:REQ-0988:1
 async function test_sign_in_from_saved_activity_keeps_one_primary_through_late_updates(){
  // Signed out with a saved activity: the card's one Google sign-in opens the account view.
  await update({...out,freeStart:undefined,profile:linked});
  await act(async()=>(signInControls()[0] as HTMLButtonElement).click());
  // Approved: the host sends the signed-in state with the linked activity, then late refreshes.
  const signedIn={...out,freeStart:undefined,account:{status:'signedIn',...member},profile:linked};
  await update(signedIn);
  await act(async()=>(buttons('돌아가기')[0] as HTMLButtonElement).click());
  for (const [name,state] of [['signed in',signedIn],...signedInWithCardActions(signedIn),['refresh back to plain',signedIn]] as [string,any][]) {
   await update(state);
   assert(document.querySelector('.studio-course'),`${name}: the card shows the linked activity`);
   const mine=buttons('나의 질문'); assert.equal(mine.length,1,`${name}: one 나의 질문`);
   assert.deepEqual(primaries(),[mine[0]],`${name}: only 나의 질문 is filled primary, saw ${primaries().map(label).join(' | ')}`);
  }
  // 다른 활동 선택 → 수업에 참여하기: the code form's 코드 확인하기 is not a second primary either.
  await act(async()=>(buttons('다른 활동 선택')[0] as HTMLButtonElement).click());
  await act(async()=>(buttons('수업에 참여하기')[0] as HTMLButtonElement).click());
  assert(document.querySelector('#course-code'),'the code form is open');
  assert.deepEqual(primaries(),[buttons('나의 질문')[0]],`code form: only 나의 질문 is filled primary, saw ${primaries().map(label).join(' | ')}`);
  await act(async()=>(buttons('기존 활동으로 돌아가기')[0] as HTMLButtonElement).click());
  const before=posted.length; await act(async()=>(buttons('나의 질문')[0] as HTMLButtonElement).click());
  assert(posted.slice(before).some(m=>m.type==='openPersonalReflection'),'나의 질문 opens the personal question flow');
 }
 await test_sign_in_from_saved_activity_keeps_one_primary_through_late_updates();
 console.log('PASS signing in from a saved activity keeps 나의 질문 the one filled primary (Scenario review:35694:REQ-0988:1)');

 // TC-1024
 async function test_tc_1024_help_text_is_at_least_13px_with_start_css(){
  const css=ui('start.css'); const vars=tokenMap();
  assert.equal(px('var(--hp-font-step)',vars),0,'the default font step is 0px');
  const seen=new Set<Element>();
  for (const state of [out,{...out,account:{status:'signedIn',...member}},{...out,account:undefined,freeStart:undefined,codeEntry:false,profile:undefined}] as any[]) {
   await update(state);
   for (const el of document.querySelectorAll('.studio-help')) seen.add(el);
  }
  await update(out); assert(document.querySelector('.studio-help'),'the signed-out start screen draws helper text');
  await update({...out,account:{status:'signedIn',...member}}); assert(document.querySelector('.studio-help'),'the signed-in start screen draws helper text');
  for (const el of document.querySelectorAll('.studio-help')) assert(fontSizeOf(el,css,vars)>=13,`helper text is ${fontSizeOf(el,css,vars)}px`);
  for (const el of seen) assert(fontSizeOf(el,css,vars)>=13,`helper text is ${fontSizeOf(el,css,vars)}px`);
 }
 await test_tc_1024_help_text_is_at_least_13px_with_start_css();
 console.log('PASS start.css helper text is at least 13px (TC-1024)');

 await act(async()=>root.unmount()); dom.window.close();
}
main().then(()=>process.exit(0),e=>{console.error(e);dom.window.close();process.exit(1)});
