import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {photoHost,manualClock,original,webpBytes,stage,send,reply,lastConversion,tickUntil} from './image-files-harness.mjs';
const workspace=()=>fs.mkdtempSync(path.join(os.tmpdir(),'photo-cases-'));
const noFailure=f=>assert.doesNotMatch(JSON.stringify([f.requests,f.posts,f.history]),/참고 이미지 확인 실패|이미지 분석을 허용하지 않아요/);
const noPixels=f=>assert.ok(f.requests.every(r=>r.messages.every(m=>typeof m.content==='string'||m.content.every(p=>p.type!=='image_url'))));

// TC-1093
// TC-1164
test('test_tc_1050_file_activity_send_and_previous_path_have_no_analysis_failure_or_model_pixels',async()=>{
 const root=workspace();let f;
 try{
  f=photoHost(root,{onPost:m=>m.type==='convertWebPhoto'?reply(f,m,webpBytes()):undefined});
  await stage(f,'exterior','외관.jpg');await send(f,'사진을 넣어 주세요',['exterior']);
  assert.ok(fs.existsSync(path.join(root,'images/외관.webp')));
  await send(f,'images/외관.webp를 사용해 주세요');
  assert.equal(f.requests.length,2,'both real sends reached proxy serialization');
  assert.match(JSON.stringify(f.requests[0]),/\[첨부한 사진\].*images\/외관.webp/);
  assert.ok(f.posts.some(m=>m.type==='attachedImagesSaved'&&m.note.includes('images/외관.webp')));
  noFailure(f);noPixels(f);
 }finally{f?.dispose();fs.rmSync(root,{recursive:true,force:true})}
});

// TC-1070
// TC-1078
// TC-1094
test('test_tc_1051_editor_open_event_attaches_actual_file_closes_only_A_after_success_and_retry_without_notice',async()=>{
 const {registerEditorPhotoDrop}=await import('../src/editorPhotoDrop.ts');
 const root=workspace(),outside=workspace();let f;
 try{
  f=photoHost(root,{onPost:m=>m.type==='convertWebPhoto'?reply(f,m):undefined});
  const a=f.vscode.Uri.file(path.join(outside,'front.jpg')),b=f.vscode.Uri.file(path.join(root,'B.txt'));
  const tabA={input:{uri:a}},tabB={input:{uri:b}},closed=[];let onOpen,readResolve;
  f.vscode.window.tabGroups={all:[{tabs:[tabA,tabB]}],onDidChangeTabs:fn=>{onOpen=fn;return{dispose(){}}},close:async tabs=>{closed.push(...tabs);return true}};
  registerEditorPhotoDrop(f.vscode,f.h);
  await onOpen({opened:[tabA,tabB]}); // actual filesystem read fails
  assert.deepEqual(closed,[]);assert.ok(f.posts.some(m=>m.type==='attachmentFailure'));
  fs.writeFileSync(a.fsPath,original);
  const read=f.vscode.workspace.fs.readFile;
  f.vscode.workspace.fs.readFile=async uri=>{await new Promise(r=>readResolve=r);return read(uri)};
  const retry=onOpen({opened:[tabA]});await tickUntil(()=>readResolve);
  // B becomes active and the old A object becomes stale while the read is pending.
  const newA={input:{uri:a}};f.vscode.window.tabGroups.all=[{tabs:[tabB,newA]}];
  assert.deepEqual(closed,[]);readResolve();await retry;
  const staged=f.posts.findLast(m=>m.type==='imageStagedByHost');assert.ok(staged,'real host attachment reaches chat');
  assert.deepEqual(closed,[],'accepted transport alone does not close a tab');
  await f.handle({type:'nativePhotoVisible',stageId:staged.stageId,deliveryId:staged.deliveryId});
  await f.handle({type:'nativePhotoVisible',stageId:staged.stageId,deliveryId:staged.deliveryId});
  assert.deepEqual(closed,[newA],'duplicate display receipts close only once');
  await send(f,'사진을 사용해 주세요',[staged.stageId]);
  assert.deepEqual(fs.readFileSync(path.join(root,'images/front.jpg')),original);
  const before=f.posts.length;await onOpen({opened:[{input:{uri:f.vscode.Uri.file(path.join(root,'images/front.jpg'))}},tabB]});
  assert.equal(f.posts.length,before,'viewing an existing workspace photo does not attach it again');
  // The failure chip's actual retry action also closes A, without a fresh opened event.
  f.vscode.workspace.fs.readFile=read;fs.unlinkSync(a.fsPath);
  await onOpen({opened:[newA]});const failed=f.posts.findLast(m=>m.type==='attachmentFailure').failure.id;
  assert.equal(closed.length,1,'failed reopen never closes A');
  fs.writeFileSync(a.fsPath,original);
  await f.handle({type:'retryAttachment',id:failed});
  assert.deepEqual(closed,[newA],'retry transport still awaits display');
  const retried=f.posts.findLast(m=>m.type==='imageStagedByHost');
  await f.handle({type:'nativePhotoVisible',stageId:retried.stageId,deliveryId:retried.deliveryId});
  assert.deepEqual(closed,[newA,newA]);
  assert.ok(f.posts.some(m=>m.type==='attachmentFailureResolved'&&m.id===failed));
 }finally{f?.dispose();fs.rmSync(root,{recursive:true,force:true});fs.rmSync(outside,{recursive:true,force:true})}
});

test('test_tc_1053_only_strictly_smaller_webp_selects_new_name_and_bytes',async()=>{
 const {selectWebPhoto}=await import('../src/attachedImages.ts');
 for(const size of [999,1000,1001]){
  const converted=webpBytes(size),got=selectWebPhoto('photo.jpg',original,converted);
  assert.equal(got.name,size<1000?'photo.webp':'photo.jpg');
  assert.deepEqual(got.bytes,size<1000?converted:original);
 }
});

// TC-1073
// TC-1081
// TC-1096
// TC-1167
test('test_tc_1054_send_preserves_heic_decode_failure_and_deadline_originals_ignores_late_results',async()=>{
 // Size selection is also exercised through the actual message dispatcher and send, not just the helper.
 for(const size of [999,1000,1001]){
  const root=workspace();let f;
  try{
   f=photoHost(root,{onPost:m=>m.type==='convertWebPhoto'?reply(f,m,webpBytes(size)):undefined});
   await stage(f,'p','photo.jpg');await send(f,'사진을 넣어 주세요',['p']);
   const rel='images/'+(size<1000?'photo.webp':'photo.jpg');
   assert.deepEqual(fs.readFileSync(path.join(root,rel)),size<1000?webpBytes(size):original);
   assert.ok(JSON.stringify(f.requests).includes(rel));assert.ok(f.posts.some(m=>m.type==='attachedImagesSaved'&&m.note==='[첨부한 사진]\n- '+rel));
  }finally{f?.dispose();fs.rmSync(root,{recursive:true,force:true})}
 }
 for(const scenario of ['heic','decode',14999,15000,15001,'silent']){
  const root=workspace(),clock=manualClock();let f;
  try{
   f=photoHost(root,{clock});
   const name=scenario==='heic'?'photo.heic':'photo.jpg',pending=stage(f,'p',name);
   await tickUntil(()=>lastConversion(f));const request=lastConversion(f);
   if(scenario==='heic'||scenario==='decode')await reply(f,request);
   else if(scenario==='silent'){clock.advance(14999);assert.equal(f.posts.some(m=>m.type==='imageStagedByHost'),false,'still waiting just before the deadline');clock.advance(1);}
   else {clock.advance(scenario,false);await reply(f,request,webpBytes());clock.flush();}
   await pending;await send(f,'사진을 넣어 주세요',['p']);
   const rel='images/'+(scenario===14999?'photo.webp':name),saved=fs.readFileSync(path.join(root,rel));
   assert.deepEqual(saved,scenario===14999?webpBytes():original,String(scenario));
   assert.match(JSON.stringify(f.requests),new RegExp(rel.replaceAll('.','\\.')));
   assert.ok(f.posts.some(m=>m.type==='attachedImagesSaved'&&m.note.includes(rel)));
   const before=JSON.stringify([f.posts,f.requests,f.history]);
   await reply(f,request,webpBytes(900));await reply(f,request,webpBytes(800));
   assert.equal(JSON.stringify([f.posts,f.requests,f.history]),before,'late and duplicate replies cannot alter the announced result');
   assert.deepEqual(fs.readdirSync(path.join(root,'images')),[path.basename(rel)],'late replies do not resave');
   assert.deepEqual(fs.readFileSync(path.join(root,rel)),saved);noFailure(f);
  }finally{f?.dispose();fs.rmSync(root,{recursive:true,force:true})}
 }
 // Fallbacks allocate names too: neither an unreadable photo nor an equal-size conversion overwrites a saved file.
 for(const name of ['photo.heic','photo.jpg']){
  const root=workspace();let f;
  try{
   const existing=Buffer.from('existing synthetic original');
   fs.mkdirSync(path.join(root,'images'));fs.writeFileSync(path.join(root,'images',name),existing);
   f=photoHost(root,{onPost:m=>m.type==='convertWebPhoto'?reply(f,m,name.endsWith('.heic')?undefined:webpBytes(original.length)):undefined});
   await stage(f,'fallback',name);await send(f,'사진을 넣어 주세요',['fallback']);
   const rel='images/'+name.replace('.', '-2.');
   assert.deepEqual(fs.readFileSync(path.join(root,'images',name)),existing);
   assert.deepEqual(fs.readFileSync(path.join(root,rel)),original);
   assert.ok(f.posts.some(m=>m.type==='attachedImagesSaved'&&m.note==='[첨부한 사진]\n- '+rel));
   assert.ok(JSON.stringify(f.requests).includes(rel));
  }finally{f?.dispose();fs.rmSync(root,{recursive:true,force:true})}
 }

});

test('discard_or_scope_change_during_conversion_never_restages_old_photo',async()=>{
 for(const change of ['discard','scope']){
  const root=workspace();let f;
  try{
   f=photoHost(root);const pending=stage(f,'p','photo.jpg');await tickUntil(()=>lastConversion(f));
   if(change==='discard')await f.handle({type:'discardStagedImage',stageId:'p'});
   else f.h.turnRequestScope=()=> 'another-task';
   await reply(f,lastConversion(f),webpBytes());await pending;
   assert.equal(f.posts.some(m=>m.type==='imageStagedByHost'),false);
   assert.equal(fs.existsSync(path.join(root,'images')),false);
  }finally{f?.dispose();fs.rmSync(root,{recursive:true,force:true})}
 }
});


test('test_tc_1097_send_allocates_distinct_converted_unnamed_and_fallback_names_without_overwriting',async()=>{
 const root=workspace();let f;
 try{
  const existing=Buffer.from('existing synthetic photo');
  fs.mkdirSync(path.join(root,'images'));
  for(const name of ['image.webp','사진.webp','original.jpg','phone.heic'])fs.writeFileSync(path.join(root,'images',name),existing);
  f=photoHost(root,{onPost:m=>m.type==='convertWebPhoto'
   ?reply(f,m,m.name==='phone.heic'?undefined:m.name==='original.jpg'?webpBytes(1000):webpBytes())
   :undefined});
  for(const [id,name]of [['one','image.png'],['two','image.png'],['unnamed-one',''],['unnamed-two',''],['fallback','original.jpg'],['heic','phone.heic']])await stage(f,id,name);
  await send(f,'사진을 넣어 주세요',['one','two','unnamed-one','unnamed-two','fallback','heic']);
  const paths=['images/image-2.webp','images/image-3.webp','images/사진-2.webp','images/사진-3.webp','images/original-2.jpg','images/phone-2.heic'];
  assert.equal(f.posts.findLast(m=>m.type==='attachedImagesSaved').note,'[첨부한 사진]\n'+paths.map(p=>'- '+p).join('\n'));
  for(const rel of paths){
   assert.deepEqual(fs.readFileSync(path.join(root,rel)),rel.endsWith('.webp')?webpBytes():original);
   assert.ok(JSON.stringify(f.requests.at(-1)).includes(rel),'coach receives the allocated path');
   assert.ok(JSON.stringify(f.history).includes(rel),'saved conversation keeps the allocated path');
  }
  for(const name of ['image.webp','사진.webp','original.jpg','phone.heic'])assert.deepEqual(fs.readFileSync(path.join(root,'images',name)),existing);
 }finally{f?.dispose();fs.rmSync(root,{recursive:true,force:true})}
});

test('test_tc_1094_disposed_webview_delivery_keeps_editor_photo_until_ready_and_discard_or_scope_never_replays',async()=>{
 const {registerEditorPhotoDrop}=await import('../src/editorPhotoDrop.ts');
 for(const delivery of ['false','reject'])for(const next of ['ready','discard','scope','workspace']){
  const root=workspace(),outside=workspace();let f;
  try{
   let refuse=true,onOpen;const closed=[],received=[];
   f=photoHost(root,{onPost:async m=>{
    if(m.type==='convertWebPhoto')return reply(f,m);
    if(m.type==='imageStagedByHost'){
     if(refuse){if(delivery==='reject')throw Error('disposed webview');return false;}
     received.push(m);
    }
   }});
   const file=path.join(outside,'front.jpg');fs.writeFileSync(file,original);
   const tab={input:{uri:f.vscode.Uri.file(file)}};
   f.vscode.window.tabGroups={all:[{tabs:[tab]}],onDidChangeTabs:fn=>{onOpen=fn;return{dispose(){}}},close:async tabs=>{closed.push(...tabs);return true}};
   registerEditorPhotoDrop(f.vscode,f.h);await onOpen({opened:[tab]});
   assert.deepEqual(closed,[],'false/rejected transport cannot close the photo tab');assert.deepEqual(received,[]);
   const staged=f.posts.findLast(m=>m.type==='imageStagedByHost');assert.ok(staged);
   if(next==='discard')await f.handle({type:'discardStagedImage',stageId:staged.stageId});
   if(next==='scope')f.h.turnRequestScope=()=> 'another-activity';
   if(next==='workspace')f.h.resolveCoachCwd=()=>outside;
   refuse=false;await f.handle({type:'ready'});
   assert.deepEqual(closed,[],'ready transport is not display confirmation');
   await f.handle({type:'nativePhotoVisible',stageId:staged.stageId,deliveryId:staged.deliveryId});
   assert.deepEqual(closed,[],'receipt from a disposed or stale delivery cannot close the tab');
   if(next==='ready'){
    assert.equal(received.length,1);
    await f.handle({type:'nativePhotoVisible',stageId:received[0].stageId,deliveryId:received[0].deliveryId});
    assert.deepEqual(closed,[tab]);
    await send(f,'사진을 넣어 주세요',[received[0].stageId]);
    assert.deepEqual(fs.readFileSync(path.join(root,'images/front.jpg')),original);
    assert.ok(JSON.stringify(f.requests).includes('images/front.jpg'));
    const before=received.length;await f.handle({type:'ready'});assert.equal(received.length,before,'sent photo is no longer pending');
   }else{
    assert.deepEqual(closed,[]);assert.deepEqual(received,[],'removed or differently scoped photo never reappears');
    assert.equal(fs.existsSync(path.join(root,'images')),false);
   }
  }finally{f?.dispose();fs.rmSync(root,{recursive:true,force:true});fs.rmSync(outside,{recursive:true,force:true})}
 }
});
