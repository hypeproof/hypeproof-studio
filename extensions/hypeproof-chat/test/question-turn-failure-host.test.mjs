// #5030 through the host's real send path: a question turn refused with a known code after a history refresh ends in
// the error banner (streamError), keeps the unsent words on screen and back in the input, and is never inputRejected.
// Same scenario as mobile-conversation-host.test.mjs case 12, which this file does not edit.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createTaskHarness} from './task-workspace-harness.mjs';

const snapshot={state:{id:'personal-reflection',revision:2,messages:[{id:'synthetic-user',role:'user',content:'예전에 쓴 합성 이야기',created_at:1},{id:'synthetic-answer',role:'assistant',content:'한 가지만 더 물어볼게요?',created_at:2}],has_earlier:false,turn:null},opening:'첫 질문?',hint:'선택'};
function deferred(){let resolve;const promise=new Promise(yes=>{resolve=yes;});return {promise,resolve};}
async function flush(){await new Promise(setImmediate);await new Promise(setImmediate);}
async function host(run){const root=await mkdtemp(join(tmpdir(),'question-failure-'));try{const f=await createTaskHarness(root);Object.assign(f.h,{_instructorMode:{isInstructor:false},reflectionStreams:new Map(),reflectionRefreshing:false});await run(f);}finally{await rm(root,{recursive:true,force:true})}}

// TC-1381
test('test_tc_1381_failed_question_turn_ends_in_stream_error_keeps_the_words_and_is_never_input_rejected',async t=>{
 for(const code of ['reflection_changed','reflection_busy','invalid_reflection_turn'])await t.test(`tc_1381_${code}`,async()=>host(async f=>{
  const scope=f.h.mobileConversationScope(),binding={session:'synthetic-account',activity:scope.activity,workspace:scope.workspace,task:scope.task,revision:0};
  await f.h.saveReflectionBinding(binding);f.vscode.window.showWarningMessage=async()=>undefined;
  const get=deferred();let reads=0,sent=0;
  f.h.setReflectionAccount({conversationSession:async()=>binding.session,reflectionRequest:async(session,path,body)=>{
   if(!body){reads++;return reads===1?get.promise:{...snapshot,state:{...snapshot.state,revision:4}};}
   sent++;throw Object.assign(Error('synthetic known rejection'),{code});
  }});
  const text='hello';
  const message={type:'sendMessage',activityId:scope.activity,taskId:scope.task,text,history:[],userMessageId:'tc-1381-turn'};
  const refresh=f.h.refreshPersonalReflection(),sending=f.h.sendPersonalReflection(message);await flush();get.resolve(snapshot);await Promise.all([refresh,sending]);
  assert.equal(sent,1,'the refused turn is sent once and not replayed');
  const posts=f.posts;
  assert.equal(posts.filter(p=>p.type==='inputRejected').length,0,'a failed question turn is not answered with inputRejected');
  const error=posts.findLastIndex(p=>p.type==='streamError'),history=posts.findLastIndex(p=>p.type==='history');
  assert.ok(error>=0,'the failure reaches the error banner');
  assert.ok(history<error,'no later history clears the banner');
  assert.ok(posts[history]?.messages.some(m=>m.role==='user'&&m.content===text),'the unsent words stay on screen for 다시 보내기');
  const restore=posts.findLastIndex(p=>p.type==='draftRestore');
  assert.ok(restore>error&&posts[restore].text===text,'the unsent words are posted back to the input after the banner');
  assert.equal(f.h.reflectionBinding().pending,undefined,'the refused request is cleared');
 }));
});
