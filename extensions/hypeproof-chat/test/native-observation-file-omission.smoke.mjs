import assert from 'node:assert/strict';
import {NativeObservationRecorder, OBSERVATION_TEXT_LIMIT} from '../src/nativeObservationRecorder.ts';
import {assessmentBatch} from '../src/crHostWiring.ts';
import {observationOutboundItems} from '../src/outboundConsent.ts';
import {FILE_COPY_LIMIT_BYTES, artifactText, capturedRecord, omissionText, omittedRecord, summarizeFiles} from '../src/observationFileRecord.ts';
import {rendererStatus, renderComponent, visibleText} from './sx-render.mjs';
const context={format:'hps-observation/1',scope:'synthetic-a',session:'session-a',program:'m2026.09.08-1'};

// What the host does once a Write tool has finished: look at the size, keep a copy only up to the limit,
// and leave a record of the file either way (chatPanelProvider's observationFiles capture).
function captureFile(r,toolId,name,size,content){
  r.toolRequest('t',toolId,`Write(${name})`);
  if(size>FILE_COPY_LIMIT_BYTES){const rec=omittedRecord(name,size);return r.record('t','tool_result',omissionText(rec),{tool_id:toolId,outcome:'success',file_record:rec});}
  return r.record('t','artifact',artifactText(name,content,OBSERVATION_TEXT_LIMIT),{sha256:'0'.repeat(64),file_record:capturedRecord(name,size)});
}
const reopen=(r)=>new NativeObservationRecorder(context,JSON.parse(JSON.stringify(r.snapshot())));
const status=rendererStatus();
async function screenText(events){return status.available?visibleText(await renderComponent('ObservationFileSummary',{events})):null;}
function twoFiles(){
  const r=new NativeObservationRecorder(context);
  r.record('t','user','두 파일을 만들어 줘');
  captureFile(r,'a1','a.ts',20001,'SECRET_MARK');
  captureFile(r,'b1','b.ts',100,'const b = 1;');
  return r;
}

// TC-1041
async function test_tc_1041_screen_shows_a_ts_omitted_and_b_ts_captured(){
  const back=reopen(twoFiles());
  const {captured,omitted}=summarizeFiles(back.batch.events);
  assert.deepEqual(captured.map(f=>f.name),['b.ts']);
  assert.deepEqual(omitted.map(f=>f.name),['a.ts']);
  const text=await screenText(back.batch.events);
  if(text===null)console.log('NOT RUN render of ObservationFileSummary: '+status.detail);
  else{
    const [head,tail]=text.split('누락된 파일');
    assert.match(head,/확보한 파일[\s\S]*b\.ts/);assert.doesNotMatch(head,/a\.ts/);
    assert.match(tail,/a\.ts/);assert.doesNotMatch(tail,/b\.ts/);
  }
}
await test_tc_1041_screen_shows_a_ts_omitted_and_b_ts_captured();
console.log('PASS test_tc_1041_screen_shows_a_ts_omitted_and_b_ts_captured');

// TC-1042
async function test_tc_1042_omitted_entry_shows_path_size_and_reason(){
  const {omitted}=summarizeFiles(twoFiles().batch.events);
  assert.equal(omitted[0].name,'a.ts');
  assert.equal(omitted[0].bytes,20001);
  assert.match(omitted[0].reason,/20,001바이트 > 20,000바이트 한도/);
  const text=await screenText(twoFiles().batch.events);
  if(text===null)console.log('NOT RUN render of ObservationFileSummary: '+status.detail);
  else{
    const tail=text.split('누락된 파일')[1];
    assert.match(tail,/a\.ts/);assert.match(tail,/20,001바이트/);assert.match(tail,/20,001바이트 > 20,000바이트 한도/);
  }
}
await test_tc_1042_omitted_entry_shows_path_size_and_reason();
console.log('PASS test_tc_1042_omitted_entry_shows_path_size_and_reason');

// TC-1043
async function test_tc_1043_omitted_content_is_not_in_the_evaluation_input(){
  const r=twoFiles();
  const snapshot=r.snapshot();
  const sent=JSON.stringify(assessmentBatch(snapshot));
  assert.doesNotMatch(sent,/SECRET_MARK/);
  assert.doesNotMatch(sent,/file_record|사본에서 제외/);
  assert.doesNotMatch(JSON.stringify(observationOutboundItems(assessmentBatch(snapshot).events)),/SECRET_MARK/);
  assert.doesNotMatch(JSON.stringify(snapshot),/SECRET_MARK/);
}
await test_tc_1043_omitted_content_is_not_in_the_evaluation_input();
console.log('PASS test_tc_1043_omitted_content_is_not_in_the_evaluation_input');

// TC-1044
async function test_tc_1044_limit_is_20000_bytes_inclusive(){
  const r=new NativeObservationRecorder(context);
  const exact=captureFile(r,'e1','exact.ts',20000,'x'.repeat(20000));
  const over=captureFile(r,'o1','over.ts',20001,'x'.repeat(20001));
  assert.equal('original_length' in exact,false);
  assert.equal(exact.text.length,20000);
  const {captured,omitted}=summarizeFiles(r.batch.events);
  assert.deepEqual(captured.map(f=>f.name),['exact.ts']);
  assert.deepEqual(omitted.map(f=>f.name),['over.ts']);
  assert.equal(over.kind,'tool_result');
  assert.notEqual(r.batch.incomplete,true);
}
await test_tc_1044_limit_is_20000_bytes_inclusive();
console.log('PASS test_tc_1044_limit_is_20000_bytes_inclusive');

// TC-1045
async function test_tc_1045_round_with_omitted_and_captured_file_is_evaluated_from_b_ts(){
  const r=twoFiles();
  r.record('t','coach','다 만들었어요');
  assert.notEqual(r.batch.incomplete,true);
  assert.equal(r.guidance,undefined);
  const body=assessmentBatch(reopen(r).snapshot());
  const sent=JSON.stringify(body);
  assert.match(sent,/const b = 1;/);
  assert.doesNotMatch(sent,/SECRET_MARK/);
  assert.deepEqual(body.events.map(e=>e.seq),body.events.map((_,i)=>i+1));
}
await test_tc_1045_round_with_omitted_and_captured_file_is_evaluated_from_b_ts();
console.log('PASS test_tc_1045_round_with_omitted_and_captured_file_is_evaluated_from_b_ts');
