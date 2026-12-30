// #4463 — in the rehearsal seat at 1440x900 the transcript keeps at least 300 CSS px, the rehearsal result sits outside the
// transcript scroll, the newest lines stay clear of the composer area, and the non-rehearsal learner seat keeps its transcript height
// (compared with the fixed LEARNER_BASELINE_H). The TC-1031 "before" value drops the rule for a tall window from the built CSS.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {findChromium,launch} from './lib/headless-chromium.mjs';
import {assertRehearsalTranscriptHeight,assertLastLineAboveComposer,assertVisibleLineAboveComposer,assertLearnerTranscriptHeight} from './lib/rehearsal-transcript-guard.mjs';
// The learner seat's transcript height as a fixed number, never re-measured from the build under test. It was 24 until 2026-12-27: a strip
// that could not be read. A lesson with a work block now keeps the floor of the rehearsal (REQ-STUDIO-CLASS-CHAT-VISIBLE).
const LEARNER_BASELINE_H=304;
const bin=findChromium();if(!bin){if(process.env.FOCUS_REQUIRE_BROWSER==='1')throw Error('Browser required');console.log('NOT RUN rehearsal transcript height');process.exit(0);}
const built=await build({entryPoints:['webview-ui/src/main.tsx'],bundle:true,write:false,outdir:'out',format:'iife',platform:'browser',loader:{'.svg':'dataurl','.png':'dataurl'}});
const css=built.outputFiles.find(f=>f.path.endsWith('.css')).text,js=built.outputFiles.find(f=>f.path.endsWith('.js')).text;
// The CSS without the transcript rule for a tall window.
const seatRule='.hps-shell[data-class-chat=work] > .hps-messages {',ruleAt=css.lastIndexOf(seatRule);
assert.ok(ruleAt>css.indexOf(seatRule),'the transcript rule for a tall window is in the built CSS');
const beforeCss=css.slice(0,ruleAt)+css.slice(css.indexOf('}',ruleAt)+1);
const lesson={course_id:'globalbuddy',version:'m1',sha256:'f'.repeat(64),content:JSON.parse(readFileSync('test/fixtures/session-design/week-3.json','utf8'))};
const stuck=n=>Array.from({length:n},(_,i)=>({id:`s${i+1}`,expected_stuck:`예상 막힘 ${i+1}: 학생이 이 단계에서 멈추는 이유를 한 줄로 적은 문장입니다.`}));
const history=Array.from({length:6},(_,i)=>[{id:`u${i}`,role:'user',content:`학생 말 ${i+1}`,createdAt:i*2+1},{id:`m${i}`,role:'assistant',content:`답변 ${i+1}. 천천히 같이 확인해 봐요.`,createdAt:i*2+2}]).flat();
const configFor=(rehearsal,rows)=>({hasToken:true,coach:{name:'코치',configured:true},activity:{id:'a1',name:'수업',kind:'classroom',workspace:'/synthetic',verified:true},
 ...(rehearsal?{rehearsalSeat:true,rehearsalPanel:{stucks:stuck(rows),route:{rehearsalModel:'모델 가',lessonModel:'모델 나',minor:true}}}:{}),
 profile:{profile_id:'synthetic',activity_kind:'classroom',lesson,...(rehearsal?{rehearsal:{version:'m1',judged:false}}:{}),welcome:{greeting_md:''},ux:{coach:{naming_mode:'fixed',fallback_name:'코치'},suggestions:{initial:[],follow_up:[]},hints:{short_input:{enabled:false},roll_input_button:{enabled:false}},retry_button:{enabled:false}}},textSize:'base'});
const browser=await launch(bin);
const send=async data=>{await browser.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(data)}}))`);await new Promise(r=>setTimeout(r,120));};
const shot=async name=>{if(process.env.BROWSER_SCREENSHOTS){mkdirSync(process.env.BROWSER_SCREENSHOTS,{recursive:true});const png=await browser.send('Page.captureScreenshot',{format:'png'});writeFileSync(`${process.env.BROWSER_SCREENSHOTS}/${name}.png`,Buffer.from(png.data,'base64'));}};
const open=async(rehearsal,rows,styles=css)=>{
 await browser.send('Page.navigate',{url:'about:blank'});
 await browser.load(`<!doctype html><html><head><style>${styles}</style></head><body><div id="root"></div><script>window.messages=[];window.acquireVsCodeApi=()=>({postMessage:m=>messages.push(m),getState(){},setState(){}});${js.replaceAll('</script','<\\/script')}</script></body></html>`,{width:1440,height:900,dark:true,appReady:true});
 await send({type:'config',config:configFor(rehearsal,rows)});await send({type:'history',messages:history});
};
const visibility=async shellScroll=>{await browser.evaluate(`(()=>{const sh=document.querySelector('.hps-shell'),ms=document.querySelector('.hps-messages');
 ms.scrollTo({top:ms.scrollHeight,behavior:'instant'});sh.scrollTo({top:${shellScroll==='bottom'?'sh.scrollHeight':'0'},behavior:'instant'});})()`);
 await new Promise(r=>setTimeout(r,250));
 return browser.evaluate(`(()=>{const sh=document.querySelector('.hps-shell'),ms=document.querySelector('.hps-messages');const mr=ms.getBoundingClientRect();const foot=document.querySelector('.hps-input-area').getBoundingClientRect();
 const last=sel=>{const all=ms.querySelectorAll(sel);const r=all[all.length-1].getBoundingClientRect();return {top:r.top,bottom:r.bottom};};
 const msgs=ms.querySelectorAll('.hps-msg'),lr=msgs[msgs.length-1].getBoundingClientRect();
 return {composerTop:foot.top,lastTop:lr.top,lastBottom:lr.bottom,user:last('.hps-msg-user'),assistant:last('.hps-msg-assistant'),shellScroll:sh.scrollTop,innerHeight,dbg:{msTop:mr.top,msH:mr.height,msScroll:ms.scrollTop,msSH:ms.scrollHeight,shClient:sh.clientHeight,shSH:sh.scrollHeight}};})()`);};
const metrics=()=>browser.evaluate(`(()=>{const el=document.querySelector('.hps-messages'),m=el.getBoundingClientRect(),cs=getComputedStyle(el);return {h:m.height,shell:document.querySelector('.hps-shell').className,minH:cs.minHeight,flex:cs.flex};})()`);

// TC-1031
// TC-1457
async function test_tc_1031_transcript_keeps_300px_with_band_route_and_two_checklist_rows(){
 await open(true,2,beforeCss);
 const before=await metrics();
 console.log(`before the change: rehearsal transcript is ${before.h}px at 1440x900 with 2 checklist rows`);
 assert.throws(()=>assertRehearsalTranscriptHeight(before.h),/at least 300px/,'the squeezed layout is what the guard rejects');
 await shot('rehearsal-2-rows-before');
 await open(true,2);
 const m=await metrics();
 assert.ok(m.shell.includes('hps-shell-rehearsal'));
 console.log(`after the change: rehearsal transcript is ${m.h}px at 1440x900 with 2 checklist rows`);
 assertRehearsalTranscriptHeight(m.h);
 await shot('rehearsal-2-rows-after');
 await open(true,4);
 assertRehearsalTranscriptHeight((await metrics()).h,'rehearsal transcript with 4 checklist rows');
}
// TC-1032
async function test_tc_1032_send_error_is_in_view_with_the_transcript_at_scroll_0(){
 await open(true,2);
 await send({type:'rehearsalState',state:'error',message:'아직 AI에게 한 번도 묻지 않았습니다. 단계마다 한 번 이상 물어본 뒤 보내세요.'});
 await browser.evaluate("document.querySelector('.hps-messages').scrollTop=0");
 const err=await browser.evaluate(`(()=>{const e=document.querySelector('[data-rehearsal-reject]');if(!e)return null;const r=e.getBoundingClientRect();return {top:r.top,bottom:r.bottom,inMessages:!!e.closest('.hps-messages'),innerHeight};})()`);
 assert.ok(err,'the rejection line is drawn');assert.equal(err.inMessages,false,'outside the transcript scroller');assert.ok(err.top>=0&&err.bottom<=err.innerHeight,'the rejection line is inside the viewport');
 await shot('rehearsal-error-after');
 await send({type:'rehearsalState',state:'sent',verdict:'passed',reasons:[]});
 const ok=await browser.evaluate(`(()=>{const e=document.querySelector('[data-rehearsal-result-line]');if(!e)return null;const r=e.getBoundingClientRect();return {text:e.textContent,top:r.top,bottom:r.bottom,inMessages:!!e.closest('.hps-messages'),innerHeight};})()`);
 assert.ok(ok,'the result line is drawn');assert.ok(ok.text.includes('통과'));assert.equal(ok.inMessages,false);assert.ok(ok.top>=0&&ok.bottom<=ok.innerHeight);
}
// TC-1034
async function test_tc_1034_learner_seat_keeps_its_transcript_height(){
 await open(false,0);
 const c=await metrics();
 console.log(`learner seat transcript: ${c.h}px, fixed baseline ${LEARNER_BASELINE_H}px`);
 assert.ok(!c.shell.includes('hps-shell-rehearsal'),'no rehearsal class on the learner seat');
 await shot('learner-control');
}
// TC-1280
// TC-1456
async function test_tc_1280_learner_transcript_height_equals_the_fixed_baseline_and_one_px_off_fails(){
 await open(false,0);
 const c=await metrics();
 assert.ok(!c.shell.includes('hps-shell-rehearsal'));
 assertLearnerTranscriptHeight(c.h,LEARNER_BASELINE_H);
 assert.throws(()=>assertLearnerTranscriptHeight(c.h+1,LEARNER_BASELINE_H),/fixed baseline/,'1px more fails');
 assert.throws(()=>assertLearnerTranscriptHeight(c.h-1,LEARNER_BASELINE_H),/fixed baseline/,'1px less fails');
}
// TC-1277
async function test_tc_1277_newest_lines_are_fully_visible_above_the_composer_at_the_bottom_scroll(){
 for(const rows of [2,4]){
  await open(true,rows);
  const v=await visibility('bottom');
  console.log(`rehearsal ${rows} rows, shell at the bottom (${v.shellScroll}): last line bottom ${v.lastBottom}, composer top ${v.composerTop}`,JSON.stringify(v.dbg));
  assertLastLineAboveComposer(v.lastBottom,v.composerTop);
  for(const l of [v.user,v.assistant]){assert.ok(l.top>=0,'the line starts inside the viewport');assertLastLineAboveComposer(l.bottom,v.composerTop);}
  await shot(`rehearsal-${rows}-rows-bottom`);
 }
}
// TC-1278
async function test_tc_1278_transcript_is_not_covered_by_the_composer_at_shell_scroll_0(){
 for(const rows of [2,4]){
  await open(true,rows);
  const v=await visibility('top');
  console.log(`rehearsal ${rows} rows, shell scroll 0: last line bottom ${v.lastBottom}, composer top ${v.composerTop}`,JSON.stringify(v.dbg));
  assert.equal(v.shellScroll,0);
  assertVisibleLineAboveComposer(v.lastTop,v.lastBottom,v.composerTop,v.innerHeight);
  assertRehearsalTranscriptHeight((await metrics()).h);
  const reach=await visibility('bottom');assertLastLineAboveComposer(reach.lastBottom,reach.composerTop);
 }
}
// TC-1279
async function test_tc_1279_a_composer_covering_the_last_line_fails_the_visibility_measure(){
 // The stack above the transcript is hidden so the transcript is on screen, and the composer area is pinned over the whole lower part.
 const cover=css+'\n.hps-shell > :not(.hps-messages):not(.hps-input-area){display:none!important}.hps-input-area{position:fixed!important;left:0;right:0;bottom:0;height:70vh!important;}';
 for(const where of ['top','bottom']){
  await open(true,2,cover);
  const v=await visibility(where);
  assert.throws(()=>assertVisibleLineAboveComposer(v.lastTop,v.lastBottom,v.composerTop,v.innerHeight),/covered by the composer area/,`covered at shell scroll ${where}`);
  if(where==='bottom')assert.throws(()=>assertLastLineAboveComposer(v.lastBottom,v.composerTop),/covered by the composer area/);
 }
}
try{
 await test_tc_1031_transcript_keeps_300px_with_band_route_and_two_checklist_rows();
 await test_tc_1032_send_error_is_in_view_with_the_transcript_at_scroll_0();
 await test_tc_1034_learner_seat_keeps_its_transcript_height();
 await test_tc_1280_learner_transcript_height_equals_the_fixed_baseline_and_one_px_off_fails();
 await test_tc_1277_newest_lines_are_fully_visible_above_the_composer_at_the_bottom_scroll();
 await test_tc_1278_transcript_is_not_covered_by_the_composer_at_shell_scroll_0();
 await test_tc_1279_a_composer_covering_the_last_line_fails_the_visibility_measure();
 for(const n of ['test_tc_1280_learner_transcript_height_equals_the_fixed_baseline_and_one_px_off_fails','test_tc_1277_newest_lines_are_fully_visible_above_the_composer_at_the_bottom_scroll','test_tc_1278_transcript_is_not_covered_by_the_composer_at_shell_scroll_0','test_tc_1279_a_composer_covering_the_last_line_fails_the_visibility_measure'])console.log('PASS '+n);
 console.log('PASS test_tc_1031_transcript_keeps_300px_with_band_route_and_two_checklist_rows');
 console.log('PASS test_tc_1032_send_error_is_in_view_with_the_transcript_at_scroll_0');
 console.log('PASS test_tc_1034_learner_seat_keeps_its_transcript_height');
}finally{await browser.close();}
