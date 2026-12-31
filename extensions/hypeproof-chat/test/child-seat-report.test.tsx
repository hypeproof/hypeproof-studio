// REQ-H17 — the screens of a child's seat: the sentence stands where each report button would (the start page is in account-start-entry); an adult seat keeps the button.
//   node scripts/run-tsx-tests.mjs child-seat-report
import {click,mountPoint} from './fixtures/mini-dom.mjs';
import assert from 'node:assert/strict';
import React from 'react';
import {createRoot} from 'react-dom/client';
import {renderToStaticMarkup} from 'react-dom/server';
import {App} from '../webview-ui/src/App';
import {ToolLine} from '../webview-ui/src/ChatPanel';
import {ActivityStatus} from '../webview-ui/src/ActivityStatus';
import {ChatErrorBoundary} from '../webview-ui/src/ChatErrorBoundary';
import {ReportInstead} from '../webview-ui/src/reportInstead';
import {TRANSPORT_FAILURE_SOLO,degradedRemedy} from '../src/seatVocabulary';
import {denialCopy} from '../src/denialSource';
import {activityFailure} from '../src/activityAvailability';
import {withoutReportHint} from '../src/childSeatReport';
import {denialNotice,denialNoticeLabel} from '../src/denialNotice';
for(const name of ['Node','Element','HTMLElement'])(globalThis as any)[name]??=(globalThis.window as any).Element;
const act=(React as any).act, LINE='손을 들고 가까운 어른을 불러 주세요.';
const REPORT=/문제 보내기|문제 신고하기|지원 문의|문제를 보낼까요/;
const UX={coach:{naming_mode:'fixed',fallback_name:'HypeProof',naming_prompt_md:'',personality_prompt_md:''},suggestions:{initial:[],follow_up:[]},hints:{short_input:{enabled:false,min_chars:0,message_md:''},roll_input_button:{enabled:false,label:'',probe_md:''}},retry_button:{enabled:false,show_counter:false}};
const config=(child:boolean,kind='classroom')=>({model:'m',hasToken:true,proxyUrl:'http://localhost:8787',coach:{name:'HypeProof',personality:'',configured:true},
  profile:{profile_id:'p',activity_kind:kind,minor_cohort:child,observation:null,lesson:null,rehearsal:null,welcome:{greeting_md:'안녕하세요'},model_selection:null,ux:UX},
  activity:{id:'a',name:'활동',kind,workspace:'/tmp/p',verified:true},...(child?{reportInstead:LINE}:{}),
  ...(kind==='personal'?{taskWorkspace:{scope:'s',revision:1,activeTaskId:'b',sourceSelection:null,tasks:[{id:'b',title:'작업',createdAt:1,updatedAt:1,messageCount:0}]}}:{})});
const send=(data:any)=>act(async()=>{(globalThis.window as any).dispatchEvent({type:'message',data,bubbles:false})});
const check=(where:string,text:string,child:boolean)=>{
  assert.equal(text.includes(LINE),child,`${where}: sentence ${child?'missing':'on an adult seat'}`);
  assert.equal(REPORT.test(text),!child,`${where}: report words ${child?'on a child seat':'missing (control)'}`);
};
async function app(child:boolean){
  const host:any=mountPoint(),root=createRoot(host);
  await act(async()=>root.render(<App/>));await send({type:'config',config:config(child)});
  await send({type:'streamStart',streamId:'s',messageId:'a'});
  await send({type:'streamError',streamId:'s',error:TRANSPORT_FAILURE_SOLO});
  check('error card',host.textContent,child);
  assert.ok(host.querySelector('.hps-error-banner'),'the error card is drawn');
  assert.equal(host.textContent.includes('계속되면 가까운 어른께 알려 주세요.'),child,'the solo hint names a grown-up on a child seat only');
  await act(async()=>root.unmount());

  const second:any=mountPoint(),again=createRoot(second);
  await act(async()=>again.render(<App/>));await send({type:'config',config:config(child)});
  await send({type:'problemReportOffer',offer:{reason:'repeat',...(child?{instead:LINE}:{})}});
  const offer=second.querySelector('.hps-problem-offer');check('repeat line',offer.textContent,child);
  assert.deepEqual(offer.querySelectorAll('button').map((b:any)=>b.textContent),child?['닫기']:['문제 보내기','괜찮아요']);
  await act(async()=>again.unmount());

  const own:any=mountPoint(),menu=createRoot(own);
  await act(async()=>menu.render(<App/>));await send({type:'config',config:config(child,'personal')});
  await act(async()=>click(own.querySelector('.tw-chat-menu-toggle')));
  check('chat menu',own.querySelector('.tw-chat-menu-panel').textContent,child);
  await act(async()=>menu.unmount());
}
async function main(){
  for(const child of [true,false]){
    await app(child);
    const within=(node:any)=>renderToStaticMarkup(<ReportInstead.Provider value={child?LINE:undefined}>{node}</ReportInstead.Provider>);
    check('denied step',within(<ToolLine message={{id:'d',role:'tool',content:'',tool:{icon:'🔒',label:denialNoticeLabel(denialNotice('safety',true)),state:'error'}} as any} onReport={()=>{}}/>),child);
    const solo=denialCopy({source:'safety'},'solo');
    assert.match(solo,/문제 신고하기/,'control: the solo copy names the button');
    assert.equal(/문제 신고하기/.test(within(<ToolLine message={{id:'f',role:'tool',content:'',tool:{icon:'🔒',label:solo,state:'error'}} as any} onReport={()=>{}}/>)),!child,'step line');
    assert.equal(/문제 신고하기/.test(withoutReportHint(degradedRemedy('solo'),child?LINE:undefined)),!child,'fallback note');
    check('AI status screen',within(<ActivityStatus status={{cause:'unknown',audience:'classroom'} as any} onOpen={()=>{}} onExport={()=>{}} onRecover={()=>{}} onSupport={()=>{}}/>),child);
    // On purpose: a class that is over, not open or not begun is no failure, so its calm screen has neither the button nor the sentence. A whole class would raise its hands at once.
    for(const code of ['class_ended','session_inactive','opening_not_started']){
      const status=activityFailure({status:403,type:code==='opening_not_started'?'session_window':code,code},'classroom')!;
      const calm=within(<ActivityStatus status={status} onOpen={()=>{}} onExport={()=>{}} onRecover={()=>{}} onSupport={()=>{}}/>);
      assert.match(calm,/상태 다시 확인/,`${code}: the calm screen is drawn`);
      assert.equal(calm.includes(LINE),false,`${code}: no call for a grown-up`);
      assert.equal(REPORT.test(calm),false,`${code}: no report words`);
    }
    const crash=new ChatErrorBoundary({children:null});(crash as any).context=child?LINE:undefined;(crash as any).state={err:new Error('x')};
    check('crash card',renderToStaticMarkup(<>{crash.render()}</>),child);
  }
  assert.equal((ChatErrorBoundary as any).contextType,ReportInstead,'the crash card reads the same sentence');
  console.log('child-seat-report: ok');process.exit(0);
}
main().catch(e=>{console.error(e);process.exit(1)});
