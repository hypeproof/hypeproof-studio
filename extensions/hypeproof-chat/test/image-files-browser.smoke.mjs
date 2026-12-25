// The actual App -> ChatPanel -> host dispatcher -> staging -> send -> proxy request, offline Chromium.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {build} from 'esbuild';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createServer} from 'node:http';
import {syncBuiltinESMExports} from 'node:module';
import {chatConfig} from './sx-screen-fixtures.mjs';
import {findChromium,launch} from './lib/headless-chromium.mjs';
import {photoHost,manualClock,tickUntil} from './image-files-harness.mjs';
const dir=new URL('../webview-ui/',import.meta.url).pathname;
const bundle=await build({entryPoints:[dir+'src/main.tsx'],bundle:true,platform:'browser',format:'iife',outdir:'photo-test-assets',write:false,loader:{'.svg':'dataurl'},logLevel:'silent'});
const css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text,script=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text;
// HTTP navigation needs an explicit encoding, just like the production webview.
// Esbuild leaves Unicode regexp ranges intact; legacy decoding can make them invalid.
const html=`<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body class="vscode-dark"><div id="root"></div><script>window.__posts=[];window.acquireVsCodeApi=()=>({postMessage:m=>__posts.push(m),getState:()=>undefined,setState:()=>{}});</script><script>${script}</script></body></html>`;
const pause=()=>new Promise(r=>setTimeout(r,20));
function webpInfo(b){
 assert.equal(b.toString('ascii',0,4),'RIFF');assert.equal(b.toString('ascii',8,12),'WEBP');
 const chunks=[];for(let at=12;at+8<=b.length;at+=8+b.readUInt32LE(at+4)+(b.readUInt32LE(at+4)&1))chunks.push(b.toString('ascii',at,at+4));
 assert.ok(chunks.includes('VP8 ')&&!chunks.includes('VP8L'),'lossy WebP');
 return chunks[0]==='VP8X'?[1+b.readUIntLE(24,3),1+b.readUIntLE(27,3)]:[b.readUInt16LE(26)&0x3fff,b.readUInt16LE(28)&0x3fff];
}
function assert420(b){
 for(let at=2;at<b.length;){assert.equal(b[at],255);const marker=b[at+1],len=b.readUInt16BE(at+2);
  if(marker===0xc0||marker===0xc2){assert.equal(b[at+11],0x22,'JPEG luma 2x2');assert.equal(b[at+14],0x11,'JPEG chroma 1x1');return;}
  at+=2+len;
 }throw Error('JPEG SOF absent');
}
async function screen(input={image_files:true,image_paste:false},{lifecycle=false,clock,deliveryDelay=0,holdPhotos=false}={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'photo-browser-')),queue=[],pending=new Set(),errors=[];
 const bin=findChromium();assert.ok(bin,'Chromium required');const b=await launch(bin);
 b.onEvent(({method,params})=>{
  if(method==='Runtime.exceptionThrown')errors.push(new Error(params.exceptionDetails.exception?.description??params.exceptionDetails.text));
 });
 const server=createServer((_req,res)=>{res.setHeader('content-type','text/html; charset=utf-8');res.end(html)});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin=`http://127.0.0.1:${server.address().port}`;
 let mounted=true,holdPhotoDelivery=holdPhotos;const heldPhotos=[];
 const f=photoHost(root,{input,clock,onPost:async m=>{
  if(!lifecycle){queue.push(m);return true;}
  if(!mounted)return false;
  // VS Code accepts the message immediately; the receiving webview may process it much later.
  if(holdPhotoDelivery&&m.type==='imageStagedByHost'){heldPhotos.push(m);return true;}
  if(deliveryDelay&&m.type==='imageStagedByHost')await new Promise(resolve=>setTimeout(resolve,deliveryDelay));
  if(!mounted)return false;
  await b.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(m)}}))`);
  return mounted;
 }});
 const receiver=f.h.editorChat;
 try {
 const emit=m=>b.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(m)}}))`);
 const releasePhotos=async()=>{
  holdPhotoDelivery=false;
  while(heldPhotos.length){
   if(deliveryDelay)await new Promise(resolve=>setTimeout(resolve,deliveryDelay));
   await emit(heldPhotos.shift());
  }
 };
 const pump=async()=>{
  if(errors.length)throw errors[0];
  if(!mounted)return;
  for(const m of await b.evaluate('__posts.splice(0)'))if(['stageImage','webPhotoResult','nativePhotoVisible','prepareAttachments','sendMessage','discardStagedImage',...(lifecycle?['ready','retryAttachment','discardAttachmentFailure']:[])].includes(m.type)){
   const p=f.handle(m);pending.add(p);p.catch(e=>errors.push(e)).finally(()=>pending.delete(p));
  }
  while(queue.length)await emit(queue.shift());
  if(errors.length)throw errors[0];
 };
 const until=async(fn,label)=>{for(const end=Date.now()+40000;Date.now()<end;){await pump();if(await fn())return;await pause()}throw Error('timeout: '+label+' '+await b.evaluate('document.body.innerText.slice(-1500)'))};
 const run=async expression=>{const r=await b.send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description);return r.result.value};
 await b.send('Browser.grantPermissions',{origin,permissions:['clipboardReadWrite','clipboardSanitizedWrite']});
 await b.send('Page.navigate',{url:origin});
 // Do not send config until App has installed its host-message listener.
 let ready=false;
 for(let i=0;i<1000;i++){
  if(errors.length)throw errors[0];
  ready=await b.evaluate(`!!window.__posts?.some(m=>m.type==='ready')`);
  if(ready)break;await pause();
 }
 assert.ok(ready,'App must post ready before the host sends config');
 assert.equal(await b.evaluate('document.characterSet'),'UTF-8','the real app bundle must be decoded as UTF-8');
 const base=chatConfig(3),config={type:'config',config:{...base,activity:{...base.activity,name:'사진 수업',workspace:root},coach:{name:'코치',personality:'',configured:true},profile:{...base.profile,lesson:null,input:{...base.profile.input,...input}}}};
 if(lifecycle)f.h.postConfig=async()=>{if(mounted)await emit(config)};
 await emit(config);
 await until(()=>b.evaluate(`!!document.querySelector('.hps-input textarea')`),'composer');
 await b.evaluate(`window.__files={};window.makePhoto=async(key,name,w,h,type='image/jpeg',rotate=false)=>{
  const c=document.createElement('canvas');c.width=w;c.height=h;const ctx=c.getContext('2d'),data=ctx.createImageData(w,h);let s=123456789;
  const random=()=>{s^=s<<13;s^=s>>>17;s^=s<<5;return (s>>>0)/4294967296};
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){const p=(y*w+x)*4;data.data[p]=(x<w/2?180:30)+random()*24;data.data[p+1]=(y<h/2?20:170)+random()*24;data.data[p+2]=random()*24;data.data[p+3]=255}
  ctx.putImageData(data,0,0);let blob=await new Promise(r=>c.toBlob(r,type,0.95));
  if(rotate){const raw=new Uint8Array(await blob.arrayBuffer());const exif=new Uint8Array([255,225,0,34,69,120,105,102,0,0,73,73,42,0,8,0,0,0,1,0,18,1,3,0,1,0,0,0,6,0,0,0,0,0,0,0]);blob=new Blob([raw.slice(0,2),exif,raw.slice(2)],{type});}
  __files[key]=new File([blob],name,{type});const b64=await new Promise(r=>{const f=new FileReader();f.onload=()=>r(f.result);f.readAsDataURL(blob)});return b64;
 };window.transfer=key=>{const d=new DataTransfer();d.items.add(__files[key]);return d};`);
 const add=async(key,how)=>{
  const before=f.posts.filter(m=>m.type==='imageStagedByHost').length;
  if(how==='keyboard'){
   // Native clipboard images are PNG; use a separate fixture below the unchanged 25 MiB limit.
   await run(`(async()=>{const bitmap=await createImageBitmap(__files[${JSON.stringify(key)}]);const c=document.createElement('canvas');c.width=bitmap.width;c.height=bitmap.height;c.getContext('2d').drawImage(bitmap,0,0);bitmap.close();const png=await new Promise(r=>c.toBlob(r,'image/png'));if(png.size>25*1024*1024)throw Error('clipboard fixture exceeds supported photo limit');await navigator.clipboard.write([new ClipboardItem({'image/png':png})]);})()`);
   await b.evaluate(`document.querySelector('.hps-input textarea').focus()`);
   await b.send('Input.dispatchKeyEvent',{type:'keyDown',key:'v',code:'KeyV',windowsVirtualKeyCode:86,modifiers:2,commands:['paste']});
   await b.send('Input.dispatchKeyEvent',{type:'keyUp',key:'v',code:'KeyV',windowsVirtualKeyCode:86,modifiers:2});
  }else await b.evaluate(how==='drop'?`document.querySelector('.hps-shell').dispatchEvent(new DragEvent('drop',{dataTransfer:transfer(${JSON.stringify(key)}),bubbles:true,cancelable:true}))`:`document.querySelector('.hps-input textarea').dispatchEvent(new ClipboardEvent('paste',{clipboardData:transfer(${JSON.stringify(key)}),bubbles:true,cancelable:true}))`);
  if(input.image_files)await until(()=>f.posts.filter(m=>m.type==='imageStagedByHost').length>before,'staged photo');
  else await until(()=>b.evaluate(`!!document.querySelector('[aria-label="첨부한 이미지"] img')`),'model image chip');
 };
 const clickSend=async(text='사진을 페이지에 넣어 주세요')=>{
  await b.evaluate(`document.querySelector('.hps-input textarea').focus()`);await b.send('Input.insertText',{text});
  await until(()=>b.evaluate(`!document.querySelector('.hps-btn-send').disabled`),'send enabled');
  await b.evaluate(`document.querySelector('.hps-btn-send').click()`);
 };
 const submit=async(text)=>{
  const before=f.requests.length;await clickSend(text);
  await until(()=>f.requests.length>before&&pending.size===0,'real send completed');await pump();
  return f.posts.findLast(m=>m.type==='attachedImagesSaved')?.note;
 };
 const closeChat=async()=>{
  mounted=false;f.h.editorChat=undefined; // no sidebar receiver exists
  await b.evaluate('sessionStorage.clear()');
  await b.send('Page.navigate',{url:'about:blank'});
 };
 const openChat=async()=>{
  if(mounted)return;
  await b.send('Page.navigate',{url:origin});
  for(let i=0;i<1000;i++){
   if(await b.evaluate(`!!window.__posts?.some(m=>m.type==='ready')`))break;
   await pause();
  }
  mounted=true;f.h.editorChat=receiver;
  await until(()=>b.evaluate(`!!document.querySelector('.hps-input textarea')`),'reopened composer');
 };
 if(lifecycle)f.vscode.commands.executeCommand=async command=>{assert.equal(command,'hypeproof-chat.panel.focus');await openChat()};
 return {root,b,f,run,add,submit,clickSend,until,pump,closeChat,openChat,heldPhotos,releasePhotos,async close(){await Promise.allSettled([...pending]);f.dispose();await b.close();await new Promise(r=>server.close(r));fs.rmSync(root,{recursive:true,force:true})}};
 } catch(error) {f.dispose();await b.close();await new Promise(r=>server.close(r));fs.rmSync(root,{recursive:true,force:true});throw error;}
}

// TC-1071
// TC-1079
// TC-1095
// TC-1166
test('test_tc_1052_real_app_drop_clipboard_keyboard_save_smaller_lossy_webp_dimensions_and_orientation',{timeout:240000},async()=>{
 const s=await screen();
 try{
  const raw=await s.run(`makePhoto('large','photo.jpg',4000,3000)`),original=Buffer.from(raw.split(',')[1],'base64');assert420(original);assert.ok(original.length>1_000_000,'noisy 12MP phone JPEG fixture');
  const keyboardRaw=await s.run(`makePhoto('keyboard','clipboard.png',2400,1800,'image/png')`),keyboardOriginal=Buffer.from(keyboardRaw.split(',')[1],'base64');
  assert.ok(keyboardOriginal.length<25*1024*1024,'keyboard PNG stays below the unchanged photo limit');
  for(const how of ['drop','paste','keyboard']){
   const source=how==='keyboard'?keyboardOriginal:original;
   await s.add(how==='keyboard'?'keyboard':'large',how);const note=await s.submit(),rel=note.split('\n- ')[1],bytes=fs.readFileSync(path.join(s.root,rel));
   assert.deepEqual(webpInfo(bytes),[1600,1200]);assert.ok(bytes.length<source.length);
   assert.match(await s.b.evaluate('document.body.innerText'),new RegExp(rel.replaceAll('.','\\.')),'actual saved path visible');
   assert.match(JSON.stringify(s.f.requests.at(-1)),new RegExp(rel.replaceAll('.','\\.')));
  }
  for(const [key,w,h,rotate,expected]of [['half',3200,2133,false,[1600,1067]],['odd',2400,1601,false,[1600,1067]],['small',800,600,false,[800,600]],['rotated',2400,1600,true,[1067,1600]]]){
   const raw=await s.run(`makePhoto('${key}','${key}.jpg',${w},${h},'image/jpeg',${rotate})`);
   await s.add(key,'drop');const rel=(await s.submit()).split('\n- ')[1],bytes=fs.readFileSync(path.join(s.root,rel));
   assert.deepEqual(webpInfo(bytes),expected);assert.ok(bytes.length<Buffer.from(raw.split(',')[1],'base64').length);
   if(rotate){
    const samples=await s.run(`(async()=>{const blob=new Blob([Uint8Array.from(atob('${bytes.toString('base64')}'),c=>c.charCodeAt(0))],{type:'image/webp'});const bitmap=await createImageBitmap(blob);const c=document.createElement('canvas');c.width=bitmap.width;c.height=bitmap.height;const ctx=c.getContext('2d');ctx.drawImage(bitmap,0,0);return [[10,10],[c.width-11,10],[10,c.height-11]].map(([x,y])=>Array.from(ctx.getImageData(x,y,1,1).data).slice(0,2));})()`);
    assert.ok(samples[0][0]>150&&samples[0][1]>140,'rotated top-left was original bottom-left');
    assert.ok(samples[1][0]>150&&samples[1][1]<100,'rotated top-right was original top-left');
    assert.ok(samples[2][0]<120&&samples[2][1]>140,'rotated bottom-left was original bottom-right');
   }
  }
  assert.doesNotMatch(await s.b.evaluate('document.body.innerText'),/참고 이미지 확인 실패|이미지 분석을 허용하지 않아요/);
 }finally{await s.close()}
});

// TC-1074
// TC-1082
// TC-1168
test('test_tc_1055_two_default_clipboard_names_preserve_existing_webp_and_record_ordered_distinct_paths',{timeout:90000},async()=>{
 const s=await screen();
 try{
  fs.mkdirSync(path.join(s.root,'images'));const existing=Buffer.from('existing synthetic photo');fs.writeFileSync(path.join(s.root,'images/image.webp'),existing);
  await s.run(`makePhoto('clip','image.png',800,600,'image/png')`);
  await s.add('clip','paste');await s.add('clip','paste');
  // Drive a partial save failure from Send, then the visible retry button. The first
  // successful file must be reused when the ordinary send prepares both again.
  const open=fs.openSync;let failedWrites=0;
  fs.openSync=(target,...args)=>{
   if(target===path.join(s.root,'images/image-3.webp')){failedWrites++;throw Object.assign(new Error('synthetic save denied'),{code:'EACCES'});}
   return open(target,...args);
  };syncBuiltinESMExports();
  try{
   await s.clickSend();
   await s.until(()=>s.b.evaluate(`Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='이 파일만 다시 시도')`),'partial save retry control');
   assert.equal(failedWrites,1);assert.equal(s.f.requests.length,0,'failed preparation does not send to the model');
   assert.deepEqual(fs.readdirSync(path.join(s.root,'images')).sort(),['image-2.webp','image.webp']);
  }finally{fs.openSync=open;syncBuiltinESMExports();}
  const savedFirst=fs.readFileSync(path.join(s.root,'images/image-2.webp'));
  await s.b.evaluate(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='이 파일만 다시 시도').click()`);
  await s.until(()=>s.b.evaluate(`!Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='이 파일만 다시 시도')`),'save retry resolved');
  assert.equal(await s.submit(''),'[첨부한 사진]\n- images/image-2.webp\n- images/image-3.webp');
  assert.deepEqual(fs.readFileSync(path.join(s.root,'images/image-2.webp')),savedFirst,'successful preparation is not rewritten');
  assert.deepEqual(fs.readdirSync(path.join(s.root,'images')).sort(),['image-2.webp','image-3.webp','image.webp'],'retry and send do not duplicate photos');
  assert.deepEqual(fs.readFileSync(path.join(s.root,'images/image.webp')),existing);
  for(const name of ['image-2.webp','image-3.webp']){assert.deepEqual(webpInfo(fs.readFileSync(path.join(s.root,'images',name))),[800,600]);assert.ok((await s.b.evaluate('document.body.innerText')).includes('images/'+name));assert.ok(JSON.stringify(s.f.requests.at(-1)).includes('images/'+name));}
  fs.writeFileSync(path.join(s.root,'images/사진.webp'),existing);
  await s.run(`makePhoto('unnamed','',800,600,'image/png')`);
  for(const n of [2,3]){
   await s.add('unnamed','paste');const rel=`images/사진-${n}.webp`;
   assert.equal(await s.submit(),'[첨부한 사진]\n- '+rel);
   assert.deepEqual(webpInfo(fs.readFileSync(path.join(s.root,rel))),[800,600]);
   assert.ok((await s.b.evaluate('document.body.innerText')).includes(rel));assert.ok(JSON.stringify(s.f.requests.at(-1)).includes(rel));
  }
  assert.deepEqual(fs.readFileSync(path.join(s.root,'images/사진.webp')),existing);
 }finally{await s.close()}
});

// TC-1075
// TC-1083
// TC-1098
// TC-1169
test('test_tc_1056_image_paste_screen_keeps_model_image_and_existing_assets_note',{timeout:90000},async()=>{
 const s=await screen({image_files:false,image_paste:true});
 try{
  await s.run(`makePhoto('clip','image.png',800,600,'image/png')`);await s.add('clip','paste');await s.submit();
  const pixels=s.f.requests.flatMap(r=>r.messages).flatMap(m=>Array.isArray(m.content)?m.content:[]).filter(p=>p.type==='image_url');assert.ok(pixels.length>0);
  assert.ok(pixels.some(p=>p.image_url.url.startsWith('data:image/png;base64,')));
  const files=fs.readdirSync(path.join(s.root,'assets'));assert.ok(files.length>0);assert.equal(fs.existsSync(path.join(s.root,'images')),false);
  for(const name of files){assert.ok(JSON.stringify(s.f.requests).includes('assets/'+name));assert.ok(fs.statSync(path.join(s.root,'assets',name)).size>0)}
  assert.match(JSON.stringify(s.f.requests),/pasted-images/);
  assert.equal(s.f.posts.some(m=>m.type==='convertWebPhoto'),false);
  const {registerEditorPhotoDrop}=await import('../src/editorPhotoDrop.ts');
  const outside=fs.mkdtempSync(path.join(os.tmpdir(),'model-editor-'));
  try{
   const raw=await s.run(`makePhoto('editor','front.png',640,480,'image/png')`);
   const file=path.join(outside,'front.png');fs.writeFileSync(file,Buffer.from(raw.split(',')[1],'base64'));
   const tab={input:{uri:s.f.vscode.Uri.file(file)}},closed=[],notices=[];let opened,choice;
   s.f.vscode.window.tabGroups={all:[{tabs:[tab]}],onDidChangeTabs:fn=>{opened=fn;return{dispose(){}}},close:async tabs=>{closed.push(...tabs);return true}};
   s.f.vscode.window.showInformationMessage=async(...args)=>{notices.push(args);return choice};
   registerEditorPhotoDrop(s.f.vscode,s.f.h);
   const before=s.f.posts.length;await opened({opened:[tab]});
   assert.equal(s.f.posts.length,before,'cancelling the existing prompt attaches nothing');assert.equal(notices.length,1);
   choice='붙이기';await opened({opened:[tab]});
   assert.equal(notices.length,2);assert.match(notices[1][0],/front.png.*코치 채팅에 붙일까요/);assert.equal(notices[1][1],'붙이기');
   await s.until(()=>s.b.evaluate(`!!document.querySelector('[aria-label="첨부한 이미지"] img')`),'confirmed editor model image');
   await s.submit();assert.deepEqual(closed,[],'image_paste preserves its editor tab');
   const model=s.f.requests.at(-1).messages.flatMap(m=>Array.isArray(m.content)?m.content:[]);
   assert.ok(model.some(p=>p.type==='image_url'&&p.image_url.url.startsWith('data:image/png;base64,')));
   assert.match(JSON.stringify(s.f.requests.at(-1)),/assets\//);assert.equal(fs.existsSync(path.join(s.root,'images')),false);
   assert.equal(s.f.posts.some(m=>m.type==='convertWebPhoto'),false);
  }finally{fs.rmSync(outside,{recursive:true,force:true})}
 }finally{await s.close()}
});


test('unreadable_heic_and_png_from_the_screen_preserve_original_bytes_name_and_visible_path',{timeout:90000},async()=>{
 const s=await screen();
 try{
  for(const [name,type,data]of [['phone.heic','image/heic','synthetic ftypheic payload'],['broken.png','image/png','undecodable synthetic PNG']]){
   await s.b.evaluate(`__files.fallback=new File([${JSON.stringify(data)}],${JSON.stringify(name)},{type:${JSON.stringify(type)}})`);
   await s.add('fallback','paste');const rel='images/'+name;
   assert.equal(await s.submit(),'[첨부한 사진]\n- '+rel);
   assert.deepEqual(fs.readFileSync(path.join(s.root,rel)),Buffer.from(data));
   assert.ok((await s.b.evaluate('document.body.innerText')).includes(rel));
   assert.ok(JSON.stringify(s.f.requests.at(-1)).includes(rel));
  }
 }finally{await s.close()}
});


// TC-1077
test('test_tc_1069_screen_send_and_followup_show_saved_path_without_analysis_failure',{timeout:90000},async()=>{
 const s=await screen();
 try{
  await s.run(`makePhoto('photo','front.jpg',800,600)`);await s.add('photo','drop');
  const note=await s.submit(),rel=note.split('\n- ')[1];assert.equal(rel,'images/front.webp');
  await s.submit(`${rel} 사진을 페이지에 넣어 주세요`);
  assert.equal(s.f.requests.length,2);
  assert.ok((await s.b.evaluate('document.body.innerText')).includes(rel));
  assert.match(JSON.stringify(s.f.requests[0]),/\[첨부한 사진\].*images\/front.webp/);
  assert.ok(JSON.stringify(s.f.requests[1]).includes(rel));
  assert.doesNotMatch(JSON.stringify([s.f.requests,s.f.posts,s.f.history,await s.b.evaluate('document.body.innerText')]),/참고 이미지 확인 실패|이미지 분석을 허용하지 않아요/);
  assert.ok(s.f.requests.every(r=>r.messages.every(m=>typeof m.content==='string'||m.content.every(p=>p.type!=='image_url'))));
 }finally{await s.close()}
});

test('test_tc_1072_screen_saved_orientation_fractional_resize_and_no_upscale',{timeout:120000},async()=>{
 const s=await screen();
 try{
  for(const [key,w,h,rotate,expected]of [['portrait',1601,2400,false,[1067,1600]],['tiny',320,240,false,[320,240]],['oriented',2400,1600,true,[1067,1600]]]){
   const raw=await s.run(`makePhoto('${key}','${key}.jpg',${w},${h},'image/jpeg',${rotate})`);
   await s.add(key,'paste');const rel=(await s.submit()).split('\n- ')[1],bytes=fs.readFileSync(path.join(s.root,rel));
   assert.deepEqual(webpInfo(bytes),expected);assert.ok(bytes.length<Buffer.from(raw.split(',')[1],'base64').length);
   assert.ok((await s.b.evaluate('document.body.innerText')).includes(rel));assert.ok(JSON.stringify(s.f.requests.at(-1)).includes(rel));
   if(rotate){
    const rgb=await s.run(`(async()=>{const blob=new Blob([Uint8Array.from(atob('${bytes.toString('base64')}'),c=>c.charCodeAt(0))],{type:'image/webp'});const bitmap=await createImageBitmap(blob);const c=document.createElement('canvas');c.width=bitmap.width;c.height=bitmap.height;const ctx=c.getContext('2d');ctx.drawImage(bitmap,0,0);bitmap.close();return [[10,10],[c.width-11,10],[10,c.height-11]].map(([x,y])=>Array.from(ctx.getImageData(x,y,1,1).data));})()`);
    assert.ok(rgb[0][0]>150&&rgb[0][1]>140,'rotated top-left');assert.ok(rgb[1][0]>150&&rgb[1][1]<100,'rotated top-right');assert.ok(rgb[2][0]<120&&rgb[2][1]>140,'rotated bottom-left');
   }
  }
 }finally{await s.close()}
});


test('test_tc_1080_keyboard_clipboard_under_limit_saves_smaller_1600_webp_and_visible_path',{timeout:90000},async()=>{
 const s=await screen();
 try{
  const raw=await s.run(`makePhoto('keyboard','clipboard.png',2400,1800,'image/png')`);
  const original=Buffer.from(raw.split(',')[1],'base64');
  assert.ok(original.length<25*1024*1024,'native clipboard PNG must reach the unchanged size gate');
  await s.add('keyboard','keyboard');
  const note=await s.submit(),rel=note.split('\n- ')[1];
  assert.match(rel,/^images\/[^/]+\.webp$/);
  const saved=fs.readFileSync(path.join(s.root,rel));
  assert.deepEqual(webpInfo(saved),[1600,1200]);
  assert.ok(saved.length<original.length,'web copy must be smaller than the clipboard original');
  assert.ok((await s.b.evaluate('document.body.innerText')).includes(rel));
  assert.ok(JSON.stringify(s.f.requests.at(-1)).includes(rel));
  assert.doesNotMatch(await s.b.evaluate('document.body.innerText'),/참고 이미지 확인 실패|이미지 분석을 허용하지 않아요/);
 }finally{await s.close()}
});

// A real Chromium App receiver plus the VS Code editor event boundary. No host post override.
async function editorLifecycle({missing=false,deliveryDelay=0,readDelay=0}={}){
 const clock=manualClock(),s=await screen(undefined,{lifecycle:true,clock,deliveryDelay,holdPhotos:true});
 if(readDelay){const read=s.f.vscode.workspace.fs.readFile;s.f.vscode.workspace.fs.readFile=async uri=>{await new Promise(resolve=>setTimeout(resolve,readDelay));return read(uri)};}
 const outside=fs.mkdtempSync(path.join(os.tmpdir(),'photo-editor-lifecycle-'));
 const raw=await s.run(`makePhoto('external','외관.jpg',800,600)`),bytes=Buffer.from(raw.split(',')[1],'base64');
 const file=path.join(outside,'외관.jpg');if(!missing)fs.writeFileSync(file,bytes);
 const a={input:{uri:s.f.vscode.Uri.file(file)}},tabB={input:{uri:s.f.vscode.Uri.file(path.join(s.root,'B.txt'))}};
 const closed=[],closeEvidence=[],notices=[];let opened;
 for(const name of ['showInformationMessage','showWarningMessage','showErrorMessage'])s.f.vscode.window[name]=async(...args)=>{notices.push({name,args})};
 const chipCount=()=>s.b.evaluate(`document.querySelectorAll('[aria-label="첨부한 사진"] .hps-attachment-file').length`);
 s.f.vscode.window.tabGroups={all:[{tabs:[a,tabB]}],onDidChangeTabs:fn=>{opened=fn;return{dispose(){}}},close:async tabs=>{
  // Record entry immediately. Never wait for the attachment to appear inside the close mock.
  const chipsAtEntry=chipCount();closed.push(...tabs);
  closeEvidence.push(await chipsAtEntry);
  s.f.vscode.window.tabGroups.all[0].tabs=s.f.vscode.window.tabGroups.all[0].tabs.filter(t=>!tabs.includes(t));return true;
 }};
 const {registerEditorPhotoDrop}=await import('../src/editorPhotoDrop.ts');registerEditorPhotoDrop(s.f.vscode,s.f.h);
 const drop=()=>opened({opened:[a]});
 const beforeDisplay=async()=>{
  await s.until(()=>s.heldPhotos.length>0,'host accepted attachment while screen processing is held');
  assert.equal(await chipCount(),0,'receiving chat has not displayed the accepted attachment');
  assert.deepEqual(closed,[],'transport acceptance must not request a photo tab close');
  assert.deepEqual(closeEvidence,[],'close callback has not been entered');
  assert.deepEqual(notices,[],'editor drop emits no extension notice');
 };
 const verify=async()=>{
  await s.until(async()=>closed.length===1&&closeEvidence.length===1&&await chipCount()===1,'photo restored before editor close');
  assert.deepEqual(closeEvidence,[1],'a visible attachment precedes the photo tab close');
  assert.deepEqual(notices,[],'successful delivery emits no extension notice');
  assert.deepEqual(s.f.vscode.window.tabGroups.all[0].tabs,[tabB],'document B stays open');
  const note=await s.submit(),rel=note.split('\n- ')[1];assert.match(rel,/^images\/외관\.(jpg|webp)$/);
  assert.deepEqual(fs.readdirSync(path.join(s.root,'images')),[path.basename(rel)],'exactly one restored photo is saved');
  assert.ok(fs.statSync(path.join(s.root,rel)).size>0);if(rel.endsWith('.jpg'))assert.deepEqual(fs.readFileSync(path.join(s.root,rel)),bytes);
  assert.ok((await s.b.evaluate('document.body.innerText')).includes(rel),'saved path is visible');
  assert.ok(JSON.stringify(s.f.requests.at(-1)).includes(rel),'ordinary send includes the restored photo');
  await s.closeChat();await s.openChat();await s.pump();assert.equal(await chipCount(),0,'sent attachments never resurrect');
  return rel;
 };
 return {...s,clock,file,bytes,a,tabB,closed,closeEvidence,chipCount,drop,beforeDisplay,verify,async close(){await s.close();fs.rmSync(outside,{recursive:true,force:true})}};
}

// Scenario review:43627:REQ-1067:1
// Scenario review:46738:REQ-1121:1
// Scenario review:46738:TC-1165:1
// TC-1165
test('test_tc_1094_closed_chat_editor_drop_reopens_with_visible_attachment_before_tab_close',{timeout:90000},async()=>{
 const s=await editorLifecycle({readDelay:500,deliveryDelay:500});
 try{
  await s.closeChat();assert.equal(s.f.h.view,undefined,'sidebar is not open');
  const dropping=s.drop();await tickUntil(()=>s.f.h.webPhotoRequests?.size===1);
  assert.deepEqual(s.closed,[],'no receiving chat means no close');
  s.clock.advance(15000);await dropping;
  await s.beforeDisplay();await s.releasePhotos();
  assert.equal(await s.verify(),'images/외관.jpg','no decoder reply preserves the original');
  assert.deepEqual(s.closed,[s.a]);
 }finally{await s.close()}
});

// Scenario review:43627:REQ-1067:2
// Scenario review:46738:REQ-1121:2
test('test_tc_1094_close_only_chat_during_external_photo_conversion_restores_before_closing_current_tab',{timeout:90000},async()=>{
 const s=await editorLifecycle();
 try{
  const dropping=s.drop();await tickUntil(()=>s.f.h.webPhotoRequests?.size===1);
  // Let Chromium finish its work without forwarding the response to the host, then destroy the receiver.
  let response=false;for(let i=0;i<1000;i++){response=await s.b.evaluate(`__posts.some(m=>m.type==='webPhotoResult')`);if(response)break;await pause()}
  assert.ok(response,'conversion response was still in the closing webview');
  await s.closeChat();
  const replacement={input:{uri:s.a.input.uri}};s.f.vscode.window.tabGroups.all=[{tabs:[s.tabB,replacement]}];
  assert.deepEqual(s.closed,[]);s.clock.advance(15000);await dropping;
  await s.beforeDisplay();await s.releasePhotos();
  await s.verify();assert.deepEqual(s.closed,[replacement],'resolve A-prime by URI; never close stale A or B');
 }finally{await s.close()}
});

// Scenario review:43627:REQ-1067:3
// Scenario review:46738:REQ-1121:3
test('test_tc_1094_retry_click_then_chat_close_during_read_retains_photo_and_failure_until_delivery',{timeout:90000},async()=>{
 const s=await editorLifecycle({missing:true});
 try{
  await s.drop();await s.until(()=>s.b.evaluate(`Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='이 파일만 다시 시도')`),'retry control');
  assert.deepEqual(s.closed,[]);const failed=s.f.posts.findLast(m=>m.type==='attachmentFailure').failure.id;
  fs.writeFileSync(s.file,s.bytes);let releaseRead;
  s.f.vscode.workspace.fs.readFile=async()=>{await new Promise(r=>releaseRead=r);return s.bytes};
  await s.b.evaluate(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='이 파일만 다시 시도').click()`);
  await s.pump();await tickUntil(()=>releaseRead);
  await s.closeChat();const replacement={input:{uri:s.a.input.uri}};s.f.vscode.window.tabGroups.all=[{tabs:[s.tabB,replacement]}];
  releaseRead();await tickUntil(()=>s.f.h.webPhotoRequests?.size===1);
  assert.ok(s.f.h.failedAttachmentReads.has(failed));assert.deepEqual(s.closed,[]);
  s.clock.advance(15000);
  await s.beforeDisplay();assert.ok(s.f.h.failedAttachmentReads.has(failed),'retry remains pending until visible');
  await s.releasePhotos();
  await s.until(()=>s.f.posts.some(m=>m.type==='attachmentFailureResolved'&&m.id===failed),'retry delivered');
  assert.equal(s.f.h.failedAttachmentReads.has(failed),false);
  await s.until(()=>s.b.evaluate(`document.querySelectorAll('[data-testid="attachment-failure"]').length===0`),'retry failure removed from the screen');
  await s.verify();assert.deepEqual(s.closed,[replacement]);
 }finally{await s.close()}
});

// Scenario review:43627:REQ-1067:4
// Scenario review:46738:REQ-1121:4
// TC-1170
test('test_tc_1094_ready_replays_completed_photo_once_and_normal_send_saves_its_visible_path',{timeout:90000},async()=>{
 const s=await editorLifecycle({readDelay:500,deliveryDelay:500});
 try{
  await s.closeChat();let focusRequests=0;
  s.f.vscode.commands.executeCommand=async()=>{focusRequests++}; // opening is delayed until the shell can mount a receiver
  const dropping=s.drop();await tickUntil(()=>s.f.h.webPhotoRequests?.size===1);s.clock.advance(15000);await dropping;
  assert.ok(focusRequests>0);assert.deepEqual(s.closed,[],'completed without a receiver is not a successful delivery');
  assert.equal(s.f.posts.some(m=>m.type==='imageStagedByHost'),false,'real post has no target');
  await s.openChat();await s.beforeDisplay();
  await s.f.handle({type:'ready'});await s.beforeDisplay();
  await s.releasePhotos();await s.until(()=>s.chipCount().then(n=>n===1),'ready restores retained photo');
  await s.f.handle({type:'ready'});await s.pump();assert.equal(await s.chipCount(),1,'duplicate ready is idempotent');
  await s.verify();assert.deepEqual(s.closed,[s.a]);
 }finally{await s.close()}
});
