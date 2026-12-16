import React, { act } from 'react';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createRoot } from 'react-dom/client';
const { JSDOM } = createRequire(process.cwd() + '/package.json')('jsdom');
const dom = new JSDOM('<div id="root"></div>', {url:'https://studio.invalid'});
const posted: any[]=[];
Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true});
(window as any).acquireVsCodeApi=()=>({postMessage:(m:any)=>posted.push(m),getState:()=>undefined,setState:()=>{}});

const ui = (file:string)=>readFileSync(new URL('../webview-ui/src/'+file,import.meta.url),'utf8');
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
  ] as const) {
   await update(state);
   const mine=buttons('나의 질문'); assert.equal(mine.length,1,`${name}: one 나의 질문`);
   assert(mine[0]!.classList.contains('studio-primary'),`${name}: 나의 질문 is the filled primary button`);
   const intro=document.querySelector('.studio-intro')!;
   assert.deepEqual([...intro.querySelectorAll('.studio-primary')],[mine[0]],`${name}: no other filled primary button next to it`);
   const approval=document.querySelector('[data-testid="member-approval-entry"]');
   if ((state as any).memberApprovals) { assert(approval,`${name}: the approval request is shown`); assert(!approval!.classList.contains('studio-primary'),`${name}: it is not a primary button`); }
  }
  await update({...signedIn,memberApprovals:approvals});
  const before=posted.length; await act(async()=>(buttons('나의 질문')[0] as HTMLButtonElement).click());
  assert(posted.slice(before).some(m=>m.type==='openPersonalReflection'),'it still asks the host to open the personal question');
 }
 await test_tc_1023_signed_in_my_question_is_the_only_primary_button();
 console.log('PASS signed-in 나의 질문 is the one filled primary button (TC-1023)');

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
