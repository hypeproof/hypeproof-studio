// REQ-CGP-LEARN-13 — the stopped message on the actual chat screen: at the stop, after 닫기, and after Studio is opened again.
//   node scripts/run-tsx-tests.mjs stopped-message-kept
import {click,mountPoint} from './fixtures/mini-dom.mjs';
import assert from 'node:assert/strict';
import React from 'react';
import {createRoot} from 'react-dom/client';
import {App,chatPanelInitialState,chatPanelReducer} from '../webview-ui/src/App';
for(const name of ['Node','Element','HTMLElement'])(globalThis as any)[name]??=(globalThis.window as any).Element;
const act=(React as any).act, STOPPED='멈춘말하나', PARTIAL='반쪽답변';
const UX={coach:{naming_mode:'fixed',fallback_name:'HypeProof',naming_prompt_md:'',personality_prompt_md:''},suggestions:{initial:[],follow_up:[]},hints:{short_input:{enabled:false,min_chars:0,message_md:''},roll_input_button:{enabled:false,label:'',probe_md:''}},retry_button:{enabled:false,show_counter:false}};
const config=(kind:string)=>({model:'m',hasToken:true,proxyUrl:'http://localhost:8787',coach:{name:'HypeProof',personality:'',configured:true},
  profile:{profile_id:'p',activity_kind:kind,observation:null,lesson:null,rehearsal:null,welcome:{greeting_md:'안녕하세요'},model_selection:null,ux:UX},activity:{id:'a',name:'활동',kind,workspace:'/tmp/p',verified:true},
  ...(kind==='personal'?{taskWorkspace:{scope:'s',revision:1,activeTaskId:'b',sourceSelection:null,tasks:[{id:'b',title:'작업',createdAt:1,updatedAt:1,messageCount:0}]}}:{})});
const notice={title:'잠깐 멈췄어요',message:'가까운 어른께 이야기해 주세요.',help:{intro:'혼자 고민하지 않아도 돼요.',lines:[{label:'자살예방상담전화',number:'109'}]}};
const message={id:'s1',text:STOPPED,at:35,notice};
const said=[1,2,3,4].flatMap(n=>[{id:`u${n}`,role:'user',content:`질문${n}`,createdAt:n*10},{id:`a${n}`,role:'assistant',content:`대답${n}`,createdAt:n*10+1}]);
const send=(data:any)=>act(async()=>{(globalThis.window as any).dispatchEvent({type:'message',data,bubbles:false})});
const count=(text:string,part:string)=>text.split(part).length-1;

async function screen(kind:string){
  // At the stop: the person's line leaves the conversation and is drawn as the stopped message, with one notice.
  const host:any=mountPoint(),root=createRoot(host);
  await act(async()=>root.render(<App/>));await send({type:'config',config:config(kind)});
  await send({type:'history',messages:[...said,{id:'s1',role:'user',content:STOPPED,createdAt:50}]});
  await send({type:'streamStart',streamId:'s',messageId:'x',userMessageId:'s1'});await send({type:'streamChunk',streamId:'s',delta:PARTIAL});
  await send({type:'streamError',streamId:'s',error:notice.message,safetyNotice:notice,retry:false,stopped:{message:{...message,at:50}}});
  assert.equal(count(host.textContent,STOPPED),1,'the message is there once');assert.ok(!host.textContent.includes(PARTIAL));
  assert.equal(host.querySelectorAll('.hps-safety-notice').length,1,'one notice');
  assert.equal(host.querySelector('.hps-safety-notice').getAttribute('role'),'status','which is announced now');
  await act(async()=>click(host.querySelector('.hps-safety-dismiss')));
  assert.equal(count(host.textContent,STOPPED),1);
  const folded=host.querySelector('.hps-safety-kept');assert.ok(folded&&!folded.hasAttribute('open'),'닫기 folds it to its title');
  await send({type:'stoppedMessages',messages:[]});assert.ok(!host.textContent.includes(STOPPED),'and 대화 지우기 takes it away');
  await act(async()=>root.unmount());

  // Opened again: same words, at its own place, open, silent, nothing to press.
  const second:any=mountPoint(),again=createRoot(second);
  await act(async()=>again.render(<App/>));await send({type:'config',config:config(kind)});
  await send({type:'history',messages:said});await send({type:'stoppedMessages',messages:[message]});
  const text=second.textContent,kept=second.querySelector('.hps-safety-kept');
  assert.ok(text.indexOf('대답3')<text.indexOf(STOPPED)&&text.indexOf(STOPPED)<text.indexOf('질문4'),'between its neighbours');
  assert.ok(kept.hasAttribute('open'));for(const word of [notice.title,notice.message,notice.help.intro,'자살예방상담전화','109'])assert.ok(kept.textContent.includes(word),word);
  assert.ok(!kept.getAttribute('role')&&!kept.getAttribute('aria-live'),'not announced');assert.equal(kept.querySelectorAll('button').length,0);
  assert.equal(second.querySelector('[data-stopped-message]').querySelector('[data-message-id]'),null,'no message of the conversation');
  await act(async()=>again.unmount());

  // The very first message was stopped: no greeting or starter as if nothing had been said.
  const third:any=mountPoint(),first=createRoot(third);
  await act(async()=>first.render(<App/>));await send({type:'config',config:config(kind)});await send({type:'history',messages:[]});
  const greeting=third.querySelector('.hps-empty');assert.ok(greeting,'control: an empty chat greets');
  await send({type:'stoppedMessages',messages:[message]});
  assert.equal(third.querySelector('.hps-empty'),null);assert.ok(third.textContent.includes(STOPPED));
  await act(async()=>first.unmount());
}
// The screen of a class that is over covers the chat: a child's seat keeps the two numbers below it, nobody else does.
async function closedClass(){
  const host:any=mountPoint(),root=createRoot(host),child={...config('classroom'),reportInstead:'가까운 어른을 불러 주세요.'} as any;
  const lines=()=>host.querySelector('.hps-safety-class-closed')?.textContent??null,screen=()=>!!host.querySelector('.hps-activity-status');
  const over=(cause:string,base:any=child)=>send({type:'config',config:{...base,activityUnavailable:{cause,audience:'classroom'}}});
  await act(async()=>root.render(<App/>));await send({type:'config',config:child});await send({type:'history',messages:said});
  await send({type:'stoppedMessages',messages:[message]});assert.equal(lines(),null,'the class is open: only the notice at the message');
  for(const cause of ['class_over','class_closed']){await over(cause);assert.ok(screen());assert.ok(lines()?.includes('자살예방상담전화 109'),cause)}
  assert.ok(!lines().includes(notice.message)&&!lines().includes(notice.title),'the lines only');
  await over('ended');assert.ok(screen()&&lines()===null,'another status screen is as before');
  await over('class_over',{...child,reportInstead:undefined});assert.ok(screen()&&lines()===null,'not on a seat of adults');
  await over('class_over',{...child,profile:null});assert.ok(screen()&&lines()!==null,'opened again after the class: no profile, the host still knows the seat');
  await over('class_over');const plain={title:notice.title,message:notice.message};
  await send({type:'stoppedMessages',messages:[message,{...message,id:'s2',at:45,notice:plain}]});assert.ok(lines()!==null,'a later stop without numbers does not hide them');
  await send({type:'stoppedMessages',messages:[{...message,notice:plain}]});assert.equal(lines(),null,'a stop without numbers has none');
  await send({type:'stoppedMessages',messages:[message]});assert.ok(lines()!==null);
  await send({type:'stoppedMessages',messages:[]});assert.equal(lines(),null,'대화 지우기 and 이 컴퓨터 비우기 take them away');
  await act(async()=>root.unmount());
  // Closed by 닫기 or folded by its title: the numbers do not come back by themselves. Opened again, or a later stop: they do.
  const second:any=mountPoint(),again=createRoot(second);await act(async()=>again.render(<App/>));await send({type:'config',config:child});
  const stop=async(id:string,at:number)=>{await send({type:'history',messages:[...said,{id,role:'user',content:STOPPED,createdAt:at}]});await send({type:'streamStart',streamId:id,messageId:`x${id}`,userMessageId:id});
    await send({type:'streamError',streamId:id,error:notice.message,safetyNotice:notice,retry:false,stopped:{message:{...message,id,at}}})};
  const shown=async()=>{await over('class_closed');assert.ok(second.querySelector('.hps-activity-status'));const there=!!second.querySelector('.hps-safety-class-closed');await send({type:'config',config:child});return there};
  const fold=(open:boolean)=>act(async()=>{const kept=second.querySelectorAll('.hps-safety-kept'),last=kept[kept.length-1];last.open=open;last.dispatchEvent({type:'toggle',bubbles:false})});
  await stop('s1',50);await act(async()=>click(second.querySelector('.hps-safety-dismiss')));
  assert.equal(await shown(),false,'after 닫기');assert.ok(second.textContent.includes(STOPPED),'the message and its notice stay in the chat');
  await fold(true);assert.equal(await shown(),true,'opened again by its title');await fold(false);assert.equal(await shown(),false,'folded by its title');
  await stop('s2',60);await over('class_closed');assert.equal(second.querySelector('.hps-safety-class-closed'),null,'the live notice itself is on screen');
  await send({type:'config',config:child});await act(async()=>click(second.querySelector('.hps-safety-dismiss')));assert.equal(await shown(),false);
  await send({type:'stoppedMessages',messages:[{...message,at:50},{...message,id:'s3',at:70}]});assert.equal(await shown(),true,'a later stop shows them');
  await act(async()=>again.unmount());
}
async function main(){
  // A notice about another conversation leaves the kept messages of this one alone: not hidden, not folded by 닫기.
  const old={...chatPanelInitialState,stopped:[message]} as any,other=chatPanelReducer(old,{type:'streamError',error:'x',safetyNotice:notice} as any);
  assert.equal(other.stoppedLive,null);assert.deepEqual(chatPanelReducer(other,{type:'streamEnd',dismissed:true} as any).stoppedClosed,[]);
  const its=chatPanelReducer(old,{type:'streamError',error:'x',safetyNotice:notice,stopped:{message:{...message,id:'s2'}}} as any);
  assert.equal(its.stoppedLive,'s2');assert.deepEqual(chatPanelReducer(its,{type:'streamEnd',dismissed:true} as any).stoppedClosed,['s2']);
  // What the screen would send as the conversation never holds it, also for a new try of an answered question.
  const base={...chatPanelInitialState,timeline:{...chatPanelInitialState.timeline,items:[...said,{id:'s1',role:'user',content:'질문4',createdAt:50,retryOf:'u4'}].map(m=>m.id==='u4'?{...m,visibleAttemptId:'s1'}:m)}} as any;
  const after=chatPanelReducer(base,{type:'streamError',error:'x',safetyNotice:notice,stopped:{message:{...message,text:'질문4'},shownAttemptId:'u4'}} as any);
  assert.deepEqual(after.timeline.items.map((m:any)=>m.id),said.map(m=>m.id));assert.equal((after.timeline.items as any[]).find(m=>m.id==='u4').visibleAttemptId,'u4');
  // 멈춤 pressed in the same moment: it takes its place without a live notice, and nothing offers to send it again.
  const ended=chatPanelReducer({...base,delay:'slow',streamId:'s'} as any,{type:'streamStopped'} as any);assert.equal(ended.stopResend,true,'control');
  const quiet=chatPanelReducer(ended,{type:'stoppedMessage',stopped:{message:{...message,text:'질문4'},shownAttemptId:'u4'}} as any);
  assert.deepEqual(quiet.timeline.items.map((m:any)=>m.id),said.map(m=>m.id));assert.deepEqual(quiet.stopped.map((m:any)=>m.id),['s1']);
  assert.equal(quiet.safetyNotice,null);assert.equal(quiet.stopResend,false);assert.equal(quiet.stopNotice,ended.stopNotice,'the word about 멈춤 stays');
  for(const kind of ['classroom','personal'])await screen(kind);
  await closedClass();
  console.log('stopped-message-kept: ok');process.exit(0);
}
main().catch(e=>{console.error(e);process.exit(1)});
