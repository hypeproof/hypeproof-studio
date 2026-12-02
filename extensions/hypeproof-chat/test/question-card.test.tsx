// CGP-CHAT-D53 / REQ-0395: real React events and the ordinary ChatPanel send path. A click on an option sends it.
import { click, mountPoint, document } from './fixtures/mini-dom.mjs';
import React from 'react';
import assert from 'node:assert/strict';
import { createRoot } from 'react-dom/client';
import { ReplyChoices } from '../webview-ui/src/ReplyChoices';
import { replyChoices } from '../webview-ui/src/replyChoiceParser';
import { ChatPanel } from '../webview-ui/src/ChatPanel';

import type { ChatConfig, ChatMessage } from '../src/protocol';
const act = (React as unknown as {act: (fn:()=>unknown)=>Promise<void>}).act;
const text='어느 쪽이 좋을까요?\n1. 먼저 계획하기 (추천)\n2. 바로 만들기\n\n편하게 골라 주세요.';
const question=replyChoices(text)!;
const key=(el:any,k:string,extra:Record<string,unknown>={})=>el.dispatchEvent({type:'keydown',key:k,bubbles:true,cancelable:true,keyCode:k==='Enter'?13:k===' '?32:0,defaultPrevented:false,preventDefault(){this.defaultPrevented=true;},stopPropagation(){this._stopped=true;},...extra});
const find=(host:any,role:string)=>host.findAll((e:any)=>e.getAttribute('role')===role);
const withClass=(host:any,name:string)=>host.findAll((e:any)=>(e.getAttribute('class')??'').split(' ').includes(name));
const options=(host:any)=>withClass(host,'hps-choice-option');
const pencils=(host:any)=>withClass(host,'hps-choice-edit');
const button=(host:any,label:string)=>host.findAll((e:any)=>e.tagName==='BUTTON'&&e.textContent===label)[0];
async function standalone(extra:Record<string,unknown>={}) {
 const host=mountPoint(),root=createRoot(host as unknown as HTMLElement),picked:string[]=[],sent:string[]=[];let written=0;
 await act(()=>root.render(<ReplyChoices question={question} onPick={v=>picked.push(v)} onWrite={()=>{written++;}} onSubmit={v=>{sent.push(v);return true;}} {...extra}/>));
 return {host,root,picked,sent,written:()=>written,radios:()=>options(host),pencils:()=>pencils(host),card:()=>find(host,'group')[0],close:async()=>{await act(()=>root.unmount());document.body.removeChild(host);}};
}
const noop = () => {};
const PROPS = {
  messages: [] as ChatMessage[], streaming: false, streamingId: null, error: null, errorRequestId: null, errorRunbookUrl: null, canRetryLast: false,
  pageNotice: null, aiNotice: null, stopNotice: null, openWorldId: null, publish: null, incomingImage: null,
  onSend: noop, onRetry: noop, onRetryLast: noop, onDismissError: noop, onCancel: noop, onClear: noop,
  onSetToken: noop, onSettings: noop, onRunCode: noop, onNamingRitual: noop, onSaveCoach: noop,
  onReportProblem: noop, onInstallUpdate: noop, onDismissUpdate: noop, onPublish: noop,
};
const UX = {
  coach: { naming_mode: "fixed" as const, fallback_name: "HypeProof", naming_prompt_md: "", personality_prompt_md: "" },
  suggestions: { initial: [], follow_up: [] },
  hints: { short_input: { enabled: false, min_chars: 0, message_md: "" }, roll_input_button: { enabled: false, label: "", probe_md: "" } },
  retry_button: { enabled: false, show_counter: false },
};
const classroom = {
  model: "claude-sonnet-5", hasToken: true, proxyUrl: "http://localhost:8787",
  coach: { name: "HypeProof", personality: "", configured: true },
  profile: { profile_id: "class-a", activity_kind: "classroom", observation: null, lesson: null, rehearsal: null, welcome: { greeting_md: "안녕하세요" }, model_selection: null, ux: UX },
  activity: { id: "a1", name: "수업", kind: "classroom", workspace: "/tmp/w", verified: true },
} as unknown as ChatConfig;
const personal = {
  ...classroom, profile: { ...classroom.profile, activity_kind: "personal" }, activity: { id: "p1", name: "내 작업", kind: "personal", workspace: "/tmp/p", verified: true },
  taskWorkspace: { scope: "s", revision: 1, activeTaskId: "t1", tasks: [{ id: "t1", title: "작업", createdAt: 1, updatedAt: 1, messageCount: 0 }], sourceSelection: null },
} as unknown as ChatConfig;

const chatPanelProps = () => PROPS;
async function run(){
 assert.deepEqual(question.options.map(o=>[o.label,!!o.recommended]),[['먼저 계획하기',true],['바로 만들기',false]]);
 for(const marker of ['[추천]','(추천)'])assert.equal(replyChoices(text.replace('(추천)',marker))?.options[0].recommended,true);
 for(const marker of ['[추천)','추천하고 싶어요'])assert.equal(replyChoices(text.replace('(추천)',marker))?.options[0].recommended,undefined);
 for(const bad of ['‮숨김','\u0001제어','⁦방향',' 분리','ab\tcd','<img>','x'.repeat(221)])assert.equal(replyChoices(text.replace('바로 만들기',bad)),null);
 // Every Cf format character, C0/C1 control and line separator is refused in a label and in the surrounding text; Korean passes.
 for(const cp of [0x200e,0x200f,0x061c,0x0085,0x009b,0x200b,0x200c,0x200d,0x2060,0xfeff,0x00ad,0x2063,0x202a,0x2069,0x2029,0x007f,0x0080,0x009f,0x0000,0x001f,0xe0041]){
  const ch=String.fromCodePoint(cp),hex='U+'+cp.toString(16).toUpperCase().padStart(4,'0');
  assert.equal(replyChoices(text.replace('바로 만들기','가'+ch+'나')),null,hex+' in a label');
  assert.equal(replyChoices(text.replace('편하게','편'+ch+'하게')),null,hex+' in the surrounding text');
 }
 assert.ok(replyChoices(text.replace('바로 만들기','한글 ABC 123, 가나다 ㅎ'))!==null,'Korean label still passes');
 assert.equal(replyChoices('설치 순서입니다.\n1. 설치\n2. 실행'),null);
 {
  // REQ-0395.1: one click sends the option, once.
  const v=await standalone(); assert.ok(document.activeElement===v.card(),'idle arrival focuses card');
  assert.equal(v.radios().length,2);assert.equal(v.pencils().length,2,'one pencil beside each option');
  assert.equal(v.host.findAll((e:any)=>(e.getAttribute('class')??'')==='hps-choice-recommended')[0].textContent,'추천');
  assert.equal(button(v.host,'선택한 답변 보내기'),undefined,'the separate send link is gone');
  await act(()=>{click(v.radios()[1]);click(v.radios()[1]);click(v.radios()[0]);});
  assert.deepEqual(v.sent,['2. 바로 만들기'],'clicks while sending do nothing');assert.equal(v.picked.length,0,'a click does not only copy to the composer');
  await act(()=>click(v.pencils()[0]));assert.equal(v.picked.length,0,'a sent card cannot prepare another answer');await v.close();
 }
 {
  // REQ-0395.1/3: Enter on a focused option sends once; arrows and digits only move focus.
  const v=await standalone();
  await act(()=>key(v.radios()[0],'ArrowDown'));assert.ok(document.activeElement===v.radios()[1],'ArrowDown focuses next option');assert.equal(v.sent.length,0,'arrows do not send');
  for(const k of ['ArrowRight','ArrowUp','ArrowLeft','ArrowDown'])await act(()=>key(document.activeElement,k));
  assert.ok(document.activeElement===v.radios()[1],'all arrows wrap focus');
  await act(()=>key(v.card(),'1'));assert.ok(document.activeElement===v.radios()[0],'digit 1 focuses option 1 from the card');
  await act(()=>key(v.radios()[0],'2'));assert.ok(document.activeElement===v.radios()[1],'digit 2 focuses option 2');
  await act(()=>key(v.radios()[1],'9'));assert.ok(document.activeElement===v.radios()[1],'a digit past the last option does nothing');
  await act(()=>key(v.radios()[1],'0'));assert.ok(document.activeElement===v.radios()[1],'digit 0 does nothing');
  assert.equal(v.sent.length,0,'digits never send by themselves');assert.equal(v.picked.length,0);
  await act(()=>key(v.card(),'Enter'));assert.equal(v.sent.length,0,'Enter on the card itself sends nothing');
  await act(()=>key(v.radios()[1],'Enter',{repeat:true}));assert.equal(v.sent.length,0,'held Enter does not send');
  await act(()=>{key(v.radios()[1],'Enter');key(v.radios()[1],'Enter');});assert.deepEqual(v.sent,['2. 바로 만들기'],'two Enter events send once, the focused option');await v.close();
 }
 {
  // REQ-0395.2: the pencil prepares the composer instead of sending.
  const v=await standalone();
  await act(()=>click(v.pencils()[1]));assert.deepEqual(v.picked,['2. 바로 만들기']);assert.equal(v.sent.length,0,'pencil never sends');assert.equal(v.written(),1,'pencil moves to the composer');
  await act(()=>click(v.pencils()[0]));assert.deepEqual(v.picked,['2. 바로 만들기','1. 먼저 계획하기'],'pencil can be used again to change the draft');
  await act(()=>key(v.pencils()[0],'Enter'));assert.equal(v.sent.length,0,'Enter on the pencil is not a send');await v.close();
 }
 {
  const input=document.createElement('textarea');input.value='쓰는 중';document.body.appendChild(input);input.focus();
  const v=await standalone();assert.ok(document.activeElement===input,'typing focus is preserved');assert.equal(find(v.host,'status')[0].textContent,'질문이 왔어요');
  await act(()=>click(v.radios()[0]));assert.equal(find(v.host,'status').length,0);assert.equal(v.sent.length,1);await v.close();document.body.removeChild(input);
  const w=await standalone({typing:true});assert.ok(document.activeElement!==w.card(),'IME/draft signal protects empty composition');assert.equal(find(w.host,'status')[0].textContent,'질문이 왔어요');await w.close();
 }
 {
  const v=await standalone();
  for(const extra of [{isComposing:true},{keyCode:229},{repeat:true}])await act(()=>key(v.radios()[0],'Enter',extra));
  for(const extra of [{isComposing:true},{keyCode:229}])await act(()=>key(v.radios()[0],'2',extra));
  assert.ok(document.activeElement!==v.radios()[1],'IME digit does not move focus');
  assert.equal(v.sent.length,0,'IME/repeat never send');
  await act(()=>v.radios()[0].dispatchEvent({type:'compositionstart',bubbles:true,data:''}));
  await act(()=>key(v.radios()[0],'Enter'));assert.equal(v.sent.length,0,'open composition blocks plain Enter');
  await act(()=>key(v.radios()[0],'2'));assert.ok(document.activeElement!==v.radios()[1],'open composition blocks digit focus');
  await act(()=>click(v.radios()[0]));assert.equal(v.sent.length,0,'click also waits for composition end');
  await act(()=>v.radios()[0].dispatchEvent({type:'compositionend',bubbles:true,data:'한'}));
  await act(()=>click(button(v.host,'직접 입력')));assert.equal(v.written(),1);assert.equal(v.sent.length,0,'write-own sends nothing');
  await act(()=>key(v.radios()[0],'Enter'));assert.deepEqual(v.sent,['1. 먼저 계획하기'],'after composition ends Enter sends');await v.close();
 }
 {
  let attempts=0;const v=await standalone({onSubmit:()=>++attempts>1});await act(()=>click(v.radios()[0]));await act(()=>key(v.radios()[0],'Enter'));await act(()=>key(v.radios()[0],'Enter'));assert.equal(attempts,2,'rejected send remains retryable, then sends once');await v.close();
 }
 {
  const linked={...question,before:'[설명](https://example.com) 어느 쪽이 좋을까요?'};
  const v=await standalone({question:linked});
  const link=v.host.findAll((e:any)=>e.tagName==='A')[0];
  await act(()=>key(link,'Enter'));assert.equal(v.sent.length,0,'prose links cannot submit');await v.close();
 }
 {
  // A question must never expire or choose automatically while the learner thinks.
  const timers: (()=>void)[]=[];
  const timeout=globalThis.setTimeout, interval=globalThis.setInterval;
  globalThis.setTimeout=((fn:any)=>{timers.push(fn);return 1;}) as any;
  globalThis.setInterval=((fn:any)=>{timers.push(fn);return 1;}) as any;
  try {
   const v=await standalone();
   for(const tick of timers)await act(()=>tick());
   assert.equal(timers.length,0,'question registers no answer timer');
   assert.equal(v.radios().length,2);assert.equal(v.sent.length,0);assert.equal(v.picked.length,0);
   await v.close();
  } finally {globalThis.setTimeout=timeout;globalThis.setInterval=interval;}
 }
 {
  const three={...question,options:[...question.options,{number:3,label:'예시 보기'}]};
  const v=await standalone({question:three});
  await act(()=>key(v.radios()[0],'ArrowLeft'));assert.ok(document.activeElement===v.radios()[2],'left from first wraps to last');
  await act(()=>key(v.radios()[2],'ArrowRight'));assert.ok(document.activeElement===v.radios()[0],'right from last wraps to first');
  await act(()=>key(v.radios()[0],'ArrowRight'));assert.ok(document.activeElement===v.radios()[1],'right moves forward among three choices');
  await act(()=>key(v.radios()[1],'3'));assert.ok(document.activeElement===v.radios()[2],'digit 3 focuses the third option');
  assert.equal(v.picked.length,0);assert.equal(v.sent.length,0);await v.close();
 }
 const base={...personal, activityDraft:{text:'내 생각',images:[],queued:null}} as unknown as ChatConfig;
 const messages:ChatMessage[]=[{id:'u1',role:'user',content:'골라줘',createdAt:1},{id:'a1',role:'assistant',content:text,createdAt:2}];
 {
  const host=mountPoint(),root=createRoot(host as unknown as HTMLElement),sent:string[]=[];
  const render=(ms=messages,extra:Record<string,unknown>={})=>root.render(<ChatPanel {...chatPanelProps()} config={base} messages={ms} onSend={v=>{sent.push(v);}} {...extra}/>);
  await act(()=>render());assert.equal(find(host,'status').some((e:any)=>e.textContent==='질문이 왔어요'),true);
  const editor=()=>host.findAll((e:any)=>e.tagName==='TEXTAREA')[0];
  // Pencil: existing draft gets the option for editing, nothing is sent.
  await act(()=>click(pencils(host)[0]));assert.equal(editor().value,'내 생각\n1. 먼저 계획하기','existing draft preserved, option added');assert.equal(sent.length,0,'pencil does not send');
  await act(()=>click(pencils(host)[1]));assert.equal(editor().value,'내 생각\n2. 바로 만들기','pencil replaces its own earlier option');assert.equal(sent.length,0);
  // Click: sends the option text itself, once, through the normal send path.
  await act(()=>{click(options(host)[0]);click(options(host)[0]);});
  assert.deepEqual(sent,['1. 먼저 계획하기'],'click sends exactly the option text once');
  await act(()=>render([...messages,{id:'a2',role:'assistant',content:text,createdAt:3}]));assert.equal(options(host).length,2,'only latest turn is interactive');
  await act(()=>key(options(host)[1],'Enter'));assert.deepEqual(sent,['1. 먼저 계획하기','2. 바로 만들기'],'new turn is answered by its own option, not inherited state');
  await act(()=>render(messages,{sendPending:true}));assert.equal(options(host).length,0,'pending send removes card');
  await act(()=>render(messages,{streaming:true,streamingId:'a1'}));assert.equal(options(host).length,0,'streaming fragments are prose');
  await act(()=>root.unmount());document.body.removeChild(host);
 }
 {
  const host=mountPoint(),root=createRoot(host as unknown as HTMLElement),sent:string[]=[];
  const render=(content:string)=>root.render(<ChatPanel {...PROPS} config={base} messages={[messages[0],{...messages[1],content}]} onSend={v=>sent.push(v)}/>);
  await act(()=>render(text));
  await act(()=>click(options(host)[0]));assert.deepEqual(sent,['1. 먼저 계획하기']);
  await act(()=>render(text.replace('바로 만들기','작게 시작하기')));
  await act(()=>click(options(host)[1]));assert.deepEqual(sent,['1. 먼저 계획하기','2. 작게 시작하기'],'same-id revised question sends its own text, not the old card');
  await act(()=>root.unmount());document.body.removeChild(host);
 }
 {
  // REQ-0395: an option click with a kept message and a picture in the composer sends only the option text;
  // the kept message, the picture and the draft all stay.
  const img='data:image/png;base64,iVBORw0KGgo=';
  const kept={...personal, activityDraft:{text:'내 생각',images:[img],queued:'보관한 질문',queuedPaused:true,recovered:[{text:'못 보낸 메시지',images:[],toolMode:'auto'}]}} as unknown as ChatConfig;
  const host=mountPoint(),root=createRoot(host as unknown as HTMLElement),sent:unknown[][]=[];
  await act(()=>root.render(<ChatPanel {...PROPS} config={kept} messages={messages} onSend={(...a:unknown[])=>{sent.push(a);}}/>));
  const queuedTexts=()=>withClass(host,'hps-queued-text').map((e:any)=>e.textContent);
  assert.deepEqual(queuedTexts().sort(),['못 보낸 메시지','보관한 질문'],'kept messages shown before the click');
  await act(()=>{click(options(host)[1]);click(options(host)[1]);});
  assert.equal(sent.length,1,'option sent once');
  assert.equal(sent[0][0],'2. 바로 만들기','only the option text is sent');
  assert.equal(sent[0][1],undefined,'the composer picture is not sent with the option');
  assert.equal(sent[0][3],undefined,'no staged photo rides along');
  assert.deepEqual(queuedTexts().sort(),['못 보낸 메시지','보관한 질문'],'kept and recovered messages survive the option send');
  assert.equal(host.findAll((e:any)=>e.tagName==='IMG'&&e.getAttribute('alt')==='첨부 이미지 1').length,1,'the picture stays in the composer');
  assert.equal(host.findAll((e:any)=>e.tagName==='TEXTAREA')[0].value,'내 생각','the draft stays');
  await act(()=>root.unmount());document.body.removeChild(host);
 }
 {
  const host=mountPoint(),root=createRoot(host as unknown as HTMLElement);
  await act(()=>root.render(<ChatPanel {...chatPanelProps()} config={classroom} messages={messages}/>));assert.equal(options(host).length,0,'classroom gate unchanged');await act(()=>root.unmount());document.body.removeChild(host);
 }
 console.log('question-card: parser, arrival/typing, click-to-send, pencil, keyboard/IME, retry/double press, actual send and seat/turn gates PASS');
}
run().then(()=>process.exit(0)).catch(e=>{console.error(e);process.exit(1);});
