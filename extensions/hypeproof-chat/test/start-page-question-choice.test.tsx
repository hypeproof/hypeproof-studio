// REQ-0720 — the start page's question card keeps the account-card rules: a valid choice is submitted once.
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
// TC-0758
async function main(){
 const {StartPage}=await import('../webview-ui/src/StartPage');
 const root=createRoot(document.getElementById('root')!);
 const card={schema:'hps-card/1',key:'growth:one',kind:'growth-choice',attempt:1,urgency:'normal',expires_at:null,deliver_via:['in_app'],title:'오늘의 질문',preface:null,prompt:'어디부터 시작할까요?',segments:[],choices:[{id:'goal',label:'목표부터'}],select:'pick',text:null,actions:[{id:'continue',label:'선택하고 이어가기',primary:true,needs_answer:true}],skip:'나중에',note:null};
 const state:any={checking:false,version:'test',account:{status:'signedIn',account:{id:'account-a',display_name:'테스트 사용자',email:'fixture@example.test'},passes:[]},questionCard:{status:'ready',card,binding:'account-a-bound-view',busy:false},memberApprovals:{entryVisible:true,status:'ready',cards:[],pending:[],busy:false},teamProduct:{available:true,busy:false,binding:'focus-binding',granted:false,notice:'선택 사항'}};
 try {
  await act(async()=>root.render(<StartPage/>));
  await act(async()=>window.dispatchEvent(new dom.window.MessageEvent('message',{data:{type:'startState',state}})));
  const button=(label:string)=>[...document.querySelectorAll<HTMLButtonElement>('.studio-question button')].find(b=>b.textContent===label)!;
  // test_tc_0758_start_page_submits_a_valid_question_choice_once
  await act(async()=>button('목표부터').click());
  await act(async()=>button('선택하고 이어가기').click());
  const answers=posts.filter(p=>p.type==='questionCardAct'&&p.action==='answer');
  assert.deepEqual(answers,[{type:'questionCardAct',binding:'account-a-bound-view',key:'growth:one',action:'answer',answer:{choice:'goal',action:'continue'}}]);
  console.log('PASS test_tc_0758_start_page_submits_a_valid_question_choice_once');
 } finally {await act(async()=>root.unmount());dom.window.close()}
}
main().then(()=>process.exit(0),error=>{console.error(error);process.exit(1)});
