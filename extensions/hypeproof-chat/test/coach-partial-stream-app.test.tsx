// UX W1 (REQ-0400): the real App shows the open reply while chunks arrive 900 ms apart.
// The clock is a fake one the test owns: nothing here waits in real time.
import {mountPoint} from './fixtures/mini-dom.mjs';
import assert from 'node:assert/strict';
import React from 'react';
import {createRoot} from 'react-dom/client';
import {App} from '../webview-ui/src/App';
for(const name of ['Node','Element','HTMLElement'])(globalThis as any)[name]??=(globalThis.window as any).Element;
const act=(React as any).act;
const host:any=mountPoint(),root=createRoot(host);
const send=(data:any)=>act(async()=>{(globalThis.window as any).dispatchEvent({type:'message',data,bubbles:false})});
const UX = { coach: { naming_mode: 'fixed', fallback_name: 'HypeProof', naming_prompt_md: '', personality_prompt_md: '' }, suggestions: { initial: [], follow_up: [] }, hints: { short_input: { enabled: false, min_chars: 0, message_md: '' }, roll_input_button: { enabled: false, label: '', probe_md: '' } }, retry_button: { enabled: false, show_counter: false } };
const config = { model: 'claude-sonnet-5', hasToken: true, proxyUrl: 'http://localhost:8787', coach: { name: 'HypeProof', personality: '', configured: true },
  profile: { profile_id: 'p', activity_kind: 'personal', observation: null, lesson: null, rehearsal: null, welcome: { greeting_md: '안녕하세요' }, model_selection: null, ux: UX },
  activity: { id: 'p1', name: '내 작업', kind: 'personal', workspace: '/tmp/p', verified: true } };

/** A fake clock: `advance` runs every timer due up to the new time, in order, awaiting each. */
function fakeClock(){
  let now=0;const timers:{at:number;fn:()=>Promise<void>}[]=[];
  return {
    at:(ms:number,fn:()=>Promise<void>)=>{timers.push({at:ms,fn});timers.sort((a,b)=>a.at-b.at)},
    now:()=>now,
    async advance(to:number){while(timers.length&&timers[0].at<=to){const t=timers.shift()!;now=t.at;await t.fn()}now=to},
  };
}

// TC-0448
async function test_tc_0448_open_reply_shows_20_chars_at_3s_with_900ms_chunks(){
  await act(async()=>root.render(<App/>));await send({type:'config',config});
  await send({type:'streamStart',streamId:'s',messageId:'a'});
  const clock=fakeClock();
  const chunks=['가나다라마바사아자차','카타파하거너더러머버','서어저처커터퍼허고노','도로모보소오조초코토'];
  chunks.forEach((delta,i)=>clock.at(900*(i+1),()=>send({type:'streamChunk',streamId:'s',delta})));
  clock.at(5000,()=>send({type:'streamEnd',streamId:'s'}));
  await clock.advance(2700);
  await clock.advance(3000);
  const shown=chunks.slice(0,3).join('');
  assert.ok(host.textContent.includes(shown),'the open reply holds the three chunks that arrived by 3 s');
  assert.ok(shown.length>=20,'at least 20 characters');
  assert.ok(!host.textContent.includes(chunks[3]),'the chunk due at 3600 ms is not there yet');
  await clock.advance(5000);
  assert.ok(host.textContent.includes(chunks.join('')),'the finished reply is the joined chunks');
}

async function main(){
  try{await test_tc_0448_open_reply_shows_20_chars_at_3s_with_900ms_chunks();console.log('coach-partial-stream-app OK')}
  finally{await act(async()=>root.unmount())}
}
main().then(()=>process.exit(0),e=>{console.error(e);process.exit(1)});
