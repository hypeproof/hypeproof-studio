import assert from 'node:assert/strict';
import {NativeObservationRecorder} from '../src/nativeObservationRecorder.ts';
import {assessmentBatch} from '../src/crHostWiring.ts';
const context={format:'hps-observation/1',scope:'synthetic-a',session:'session-a',program:'m2026.09.08-1'};

// TC-1006
function test_tc_1006_one_long_event_keeps_the_rest_of_the_round(){
  const r=new NativeObservationRecorder(context);
  r.record('t','user','가'.repeat(25000));r.record('t','user','a'.repeat(10));r.record('t','user','b'.repeat(10));
  assert.equal(r.batch.events.length,3);
  assert.equal(r.batch.events[0].text.length,20000);
  assert.equal(r.batch.events[1].text.length,10);
}
test_tc_1006_one_long_event_keeps_the_rest_of_the_round();
console.log('PASS test_tc_1006_one_long_event_keeps_the_rest_of_the_round');

// TC-1007
function test_tc_1007_cut_event_is_marked_and_exact_limit_is_not(){
  const r=new NativeObservationRecorder(context);
  const cut=r.record('t','user','x'.repeat(25000));
  assert.equal(cut.original_length,25000);assert.equal(cut.kept_length,20000);
  const exact=new NativeObservationRecorder(context);
  const before=exact.batch.incomplete;
  const e=exact.record('t','user','x'.repeat(20000));
  assert.equal('original_length' in e,false);assert.equal('kept_length' in e,false);
  // the incomplete flag is left unchanged (a new batch never sets it), so it is not true
  assert.equal(exact.batch.incomplete,before);
  assert.notEqual(exact.batch.incomplete,true);
  assert.equal(exact.batch.events[0].text.length,20000);
}
test_tc_1007_cut_event_is_marked_and_exact_limit_is_not();
console.log('PASS test_tc_1007_cut_event_is_marked_and_exact_limit_is_not');

// TC-1008
function test_tc_1008_cut_batch_is_incomplete_with_korean_guidance(){
  const r=new NativeObservationRecorder(context);
  r.record('t','user','짧은 글');
  assert.equal(r.guidance,undefined);
  r.record('t','user','x'.repeat(25000));
  assert.equal(r.batch.incomplete,true);
  assert.match(r.guidance,/[가-힣]/);
  assert.match(r.guidance,/20000|20,000/);
  assert.match(r.guidance,/복구/);
  assert.match(r.guidance,/제한/);
  const clean=new NativeObservationRecorder(context);
  clean.record('t','user','x'.repeat(20000));
  assert.equal(clean.guidance,undefined);
}
test_tc_1008_cut_batch_is_incomplete_with_korean_guidance();
console.log('PASS test_tc_1008_cut_batch_is_incomplete_with_korean_guidance');

// TC-1009
function test_tc_1009_cut_marker_survives_save_and_restore(){
  const r=new NativeObservationRecorder(context);
  r.record('t','user','x'.repeat(25000));r.record('t','user','다음');
  const saved=JSON.parse(JSON.stringify(r.snapshot()));
  const back=new NativeObservationRecorder(context,saved);
  assert.equal(back.batch.events[0].original_length,25000);
  assert.equal(back.batch.events[0].kept_length,20000);
  assert.equal(back.batch.incomplete,true);
  assert.match(back.guidance,/복구/);
  assert.equal(back.batch.events.length,2);
  // the assessment body never carries the markers
  const sent=assessmentBatch(back.snapshot());
  assert.equal(sent.events.some(e=>'original_length' in e||'kept_length' in e),false);
  assert.equal(sent.events.length,2);
  // an older saved batch (incomplete, 20001 chars, no marker) stays incomplete with no guidance
  const old=new NativeObservationRecorder(context);
  const legacy=old.snapshot();legacy.incomplete=true;
  legacy.events.push({id:'00000000-0000-4000-8000-000000000001',seq:1,task:'t',at:1,kind:'user',text:'x'.repeat(20001),assistance:'unknown'});
  try{const o=new NativeObservationRecorder(context,legacy);assert.equal(o.batch.incomplete,true);assert.equal(o.guidance,undefined);}catch(e){if(!/invalid|oversized/.test(String(e.message)))throw e;}
}
test_tc_1009_cut_marker_survives_save_and_restore();
console.log('PASS test_tc_1009_cut_marker_survives_save_and_restore');
