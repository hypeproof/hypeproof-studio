import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createTaskHarness} from './task-workspace-harness.mjs';
async function harness(t) {
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'activity-status-')); t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const f=await createTaskHarness(root); f.h.loadAccess=async()=>{};
 f.vscode.window.showInformationMessage=async()=>{}; f.vscode.window.showWarningMessage=async()=>{}; return f;
}
test('host keeps typed failures and classroom identity without auth modal or purchase',async t=>{
 const f=await harness(t); const {ProxyAuthError,ProxyTransportError}=f.internals;
 for(const [status,code,cause] of [[401,undefined,'auth'],[401,'expired','expired'],[403,'session_window','class_over'],[403,'cohort_paused','paused'],[429,'budget_exhausted','exhausted'],[429,undefined,'limited'],[503,undefined,'outage']]) {
  const e=status<429?new ProxyAuthError(status===401?'missing':'other','trial_exhausted'):new ProxyTransportError('trial_exhausted'); e.evidence={status,code};
  await f.h.handleSendError(e,'turn',{profile:{activity_kind:'classroom'},proxyUrl:'http://127.0.0.1/v1'});
  const m=f.posts.at(-1);assert.equal(m.type,'streamError'); assert.equal(m.activityUnavailable.cause,cause);assert.equal(m.activityUnavailable.audience,'classroom');assert.equal(m.trialEndCard,undefined);
 }
 assert.equal(f.browserState.commands.length,0);
 await f.handle(f.scoped({type:'ready'}));assert.equal(f.posts.filter(m=>m.activityUnavailable).at(-1).activityUnavailable.cause,'outage');
 await f.handle(f.scoped({type:'refreshAccess'}));assert.equal(f.h.lastActivityStatus,undefined);
});
test('local files work while paused without token; stale picker and double press do not copy',async t=>{
 const f=await harness(t);f.h.opsHold='paused';
 const uri=p=>({scheme:'file',fsPath:p,toString:()=>`file:${p}`});
 const source=uri(path.join(f.activity.workspace,'mine.txt')),dest=uri(path.join(f.activity.workspace,'export.txt'));fs.writeFileSync(source.fsPath,'my saved work');
 f.vscode.window.showOpenDialog=async()=>[source];f.vscode.window.showSaveDialog=async()=>dest;
 let copies=0;f.vscode.workspace.fs.copy=async(a,b,options)=>{assert.equal(options.overwrite,false);copies++;fs.copyFileSync(a.fsPath,b.fsPath,fs.constants.COPYFILE_EXCL);};
 await f.handle(f.scoped({type:'activityLocalFile',action:'open'}));assert.equal(f.browserState.commands.at(-1),'vscode.open');
 await f.handle(f.scoped({type:'activityLocalFile',action:'export'}));assert.equal(fs.readFileSync(dest.fsPath,'utf8'),'my saved work');
 let resolvePick;f.vscode.window.showOpenDialog=()=>new Promise(resolve=>{resolvePick=resolve;});
 const pending=f.handle(f.scoped({type:'activityLocalFile',action:'export'}));await f.handle(f.scoped({type:'activityLocalFile',action:'export'}));
 f.connections.active={...f.activity,id:'different-activity'};resolvePick([source]);await pending;assert.equal(copies,1);
});

// ── Fix round 1 (verify FAIL): every loss-of-AI path must be pinned at the host, not only the transport matrix. ──
import http from 'node:http';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const lastStream=f=>f.posts.filter(m=>m.type==='streamError').at(-1);
async function fail(f,err,profile,{proxyUrl='http://127.0.0.1:1/v1'}={}){
 f.posts.length=0; await f.h.handleSendError(err,'turn',{profile,proxyUrl,token:'t'}); return lastStream(f);
}
const transport=(f,status,code)=>{const e=new f.internals.ProxyTransportError('x');e.evidence={status,code};return e;};

test('offline (fetch TypeError) is an outage; any other unexplained error stays unknown',async t=>{
 const f=await harness(t);
 // The provider runs in its own realm; build the error there so `instanceof TypeError` is what production sees.
 const RealmTypeError=f.internals.ProxyTransportError.constructor('return TypeError')();
 const off=await fail(f,new RealmTypeError('fetch failed'),{activity_kind:'personal'});
 assert.deepEqual(off.activityUnavailable,{cause:'outage',audience:'solo'});
 const other=await fail(f,new Error('boom'),{activity_kind:'personal'});
 assert.deepEqual(other.activityUnavailable,{cause:'unknown',audience:'solo'});
});

test('seat audience comes from the turn profile: classroom wins even with a pass, personal and trial are solo',async t=>{
 const f=await harness(t); f.h.cachedProfile={activity_kind:'personal'};
 for(const [profile,audience] of [[{activity_kind:'classroom'},'classroom'],[{activity_kind:'classroom',pass:{request_limit:1}},'classroom'],[{activity_kind:'personal'},'solo'],[{activity_kind:'trial'},'solo'],[{activity_kind:'trial',pass:{request_limit:1}},'solo']]){
  const m=await fail(f,transport(f,503),profile);
  assert.equal(m.activityUnavailable.audience,audience,JSON.stringify(profile));
  assert.equal(m.activityUnavailable.cause,'outage');
 }
 // No turn profile: fall back to the cached one.
 f.posts.length=0; await f.h.handleSendError(transport(f,503),'turn',{profile:null,proxyUrl:'http://127.0.0.1:1/v1'});
 assert.equal(lastStream(f).activityUnavailable.audience,'solo');
});

test('instructor pause and an unconfirmed stop hold a send with a typed status; the draft is handed back',async t=>{
 const f=await harness(t);
 for(const [hold,cause] of [['paused','paused'],['stop_unconfirmed','forbidden']]){
  f.h.opsHold=hold; f.posts.length=0;
  await f.handle(f.scoped({type:'sendMessage',text:'내 질문'}));
  const rejected=f.posts.find(m=>m.type==='inputRejected'); assert.equal(rejected.text,'내 질문');
  assert.deepEqual(lastStream(f).activityUnavailable,{cause,audience:'classroom'},hold);
  assert.equal(lastStream(f).streamId,'connection');
 }
});

test('an ended trial names expired and exhausted apart without a pass card; a free daily cap is exhausted',async t=>{
 const f=await harness(t);
 const server=http.createServer((req,res)=>{res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({products:[{id:'pass-lite',label:'라이트',amount:30000,currency:'KRW',duration_hours:720,request_limit:200,recommended:true}]}));});
 await new Promise(r=>server.listen(0,'127.0.0.1',r)); t.after(()=>server.close());
 const proxyUrl=`http://127.0.0.1:${server.address().port}/v1`;
 const open={activity_kind:'trial',profile_id:'studio-open-trial'};
 const expired=await fail(f,new Error('API Error: 403 개인 체험 시간이 끝났습니다. 작업 파일은 그대로 남아 있습니다.'),open,{proxyUrl});
 assert.equal(expired.trialEndCard,undefined,'no pass card (2026-11-13)'); assert.deepEqual(expired.activityUnavailable,{cause:'expired',audience:'solo'});
 const spent=await fail(f,new Error('API Error: Request rejected (429) · 개인 체험의 총 요청 한도에 도달했습니다.'),open,{proxyUrl});
 assert.equal(spent.trialEndCard,undefined); assert.deepEqual(spent.activityUnavailable,{cause:'exhausted',audience:'solo'});
 const cap=await fail(f,new Error('오늘 준비한 무료 사용량이 모두 소진되었습니다.'),open,{proxyUrl});
 assert.deepEqual(cap.activityUnavailable,{cause:'exhausted',audience:'solo',reopens:'midnight'}); assert.equal(cap.retry,false); assert.equal(cap.trialEndCard,undefined);
 // #2442: "오늘" only while the seat's own reopening time is still ahead.
 for(const [ahead,want] of [[3600e3,{reopens:'midnight'}],[-1000,{}]]){
  const day=await fail(f,new Error('API Error: Request rejected (429) · 개인 체험의 총 요청 한도에 도달했습니다.'),{...open,trial:{refills_at:Date.now()+ahead}},{proxyUrl});
  assert.deepEqual(day.activityUnavailable,{cause:'exhausted',audience:'solo',...want});
 }
 // Negative control: the same sentence on a seat that is not the free allowance is not called a free cap.
 const notFree=await fail(f,new Error('오늘 준비한 무료 사용량이 모두 소진되었습니다.'),{activity_kind:'personal',profile_id:'other'},{proxyUrl});
 assert.equal(notFree.activityUnavailable.cause,'unknown');
});

// #3302 — the Service's own sentences for an account seat (invited or super), as the SDK hands them over.
const refused=s=>new Error(`Claude Code returned an error result: API Error: Request rejected (429) · ${s}`);
const MONTH='이번 달 이용 한도에 닿았습니다. 다음 달에 다시 쓸 수 있습니다. 만든 파일과 대화는 그대로 남아 있습니다.';
const DAY='오늘 이용 안전 한도에 닿았습니다. 내일 00시(한국 시간)에 다시 쓸 수 있습니다. 만든 파일과 대화는 그대로 남아 있습니다.';
const SUPER='오늘 사용 안전 한도(1인당 하루 US$30)에 도달했습니다. 내일 00시(한국 시간)에 다시 열립니다. 만든 파일과 대화는 그대로 남아 있습니다.';
test('#3302: a used-up account seat says when it opens again, never an error, a price or support',async t=>{
 const f=await harness(t); const seat={activity_kind:'trial',profile_id:'studio-native-trial',pass:{request_limit:1,requests_used:0}};
 for(const [sentence,reopens,headline] of [[MONTH,'next_month','이번 달 사용량을 다 썼어요'],[DAY,'midnight','오늘 사용량을 다 썼어요'],[SUPER,'midnight','오늘 사용량을 다 썼어요']]){
  const m=await fail(f,refused(sentence),seat);
  assert.equal(m.activityUnavailable.cause,'exhausted'); assert.equal(m.activityUnavailable.reopens,reopens); assert.equal(m.activityUnavailable.account,true); assert.equal(m.retry,false);
  assert.ok(m.error.startsWith(headline)); assert.doesNotMatch(m.error,/US\$|지원팀|API Error/);
  // The moment is 00:00 in Korea, still ahead, and the 1st for a month.
  const at=new Date(m.activityUnavailable.reopensAt+9*3600e3);
  assert.ok(m.activityUnavailable.reopensAt>Date.now()); assert.equal(at.toISOString().slice(11,19),'00:00:00'); if(reopens==='next_month')assert.equal(at.getUTCDate(),1);
 }
 // Class seats keep their own answer; a sentence that only resembles these is not one of them.
 assert.equal((await fail(f,refused(MONTH),{activity_kind:'classroom'})).activityUnavailable.reopens,undefined);
 assert.equal((await fail(f,refused('요청 한도에 도달했습니다.'),seat)).activityUnavailable?.reopens,undefined);
});

test('#3302: after the reset the renewed credential is read and no ended card follows, even when that read fails',async t=>{
 const f=await harness(t); delete f.h.loadAccess;
 const asked=[]; const server=http.createServer((req,res)=>{asked.push(`${req.url} ${req.headers.authorization}`);res.writeHead(403,{'content-type':'application/json'});res.end('{"error":{"code":"trial_expired"}}');});
 await new Promise(r=>server.listen(0,'127.0.0.1',r)); t.after(()=>server.close());
 const proxyUrl=`http://127.0.0.1:${server.address().port}/v1`;
 f.vscode.workspace.getConfiguration=()=>({get:(key,fallback)=>key==='proxyUrl'?proxyUrl:fallback});
 f.h.context={...f.h.context,secrets:{...f.h.context.secrets,get:async()=>'the-new-period'}};
 f.h.cachedProfile={activity_kind:'trial',profile_id:'studio-native-trial'};
 await fail(f,refused(DAY),f.h.cachedProfile); f.posts.length=0; f.browserState.commands.length=0;
 await f.handle(f.scoped({type:'refreshAccess'}));
 assert.deepEqual(asked,['/v1/access Bearer the-new-period']);
 assert.equal(f.posts.some(m=>m.type==='streamError'),false); assert.equal(f.h.lastActivityStatus,undefined); assert.equal(f.browserState.commands.includes('hypeproof-chat.start'),false);
});

test('#3302: the reset moment around month and year ends, whatever this computer\'s time zone',async t=>{
 const f=await harness(t); const {accountAllowanceEnding}=await import('../src/passPurchase.ts'); assert.ok(f);
 for(const [now,month,day] of [['2026-12-31T14:59:59Z','2026-12-31T15:00:00.000Z','2026-12-31T15:00:00.000Z'],['2026-12-31T15:00:00Z','2027-01-31T15:00:00.000Z','2027-01-01T15:00:00.000Z'],['2027-02-10T03:00:00Z','2027-02-28T15:00:00.000Z','2027-02-10T15:00:00.000Z']]){
  assert.equal(new Date(accountAllowanceEnding(new Error(MONTH),Date.parse(now)).reopensAt).toISOString(),month,now);
  assert.equal(new Date(accountAllowanceEnding(new Error(DAY),Date.parse(now)).reopensAt).toISOString(),day,now);
 }
});

test('#3302: 상태 다시 확인 on a free seat claims the new day once it has begun, and only then',async t=>{
 const f=await harness(t); let seat;
 f.h.ensureProfile=async()=>{f.h.cachedProfile=seat;return seat;};
 const free=ahead=>({activity_kind:'trial',profile_id:'studio-open-trial',trial:{state:'exhausted',request_limit:3,requests_used:3,refills_at:Date.now()+ahead}});
 for(const [ahead,want] of [[3600e3,0],[-1000,1]]){
  seat=free(ahead); f.h.cachedProfile=seat; f.browserState.commands.length=0;
  await f.handle(f.scoped({type:'refreshAccess'}));
  assert.equal(f.browserState.commands.filter(c=>c==='hypeproof-chat.start').length,want,String(ahead));
 }
 seat={activity_kind:'classroom'}; f.h.cachedProfile=seat; f.browserState.commands.length=0;
 await f.handle(f.scoped({type:'refreshAccess'})); assert.equal(f.browserState.commands.includes('hypeproof-chat.start'),false,'a class seat stays where it is');
});

test('a CLI/SDK refusal carries the Service evidence to the status',async t=>{
 const f=await harness(t);
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'activity-status-sdk-')); t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const out=path.join(dir,'sdk.cjs');
 await build({entryPoints:[fileURLToPath(new URL('../src/sdkCoach.ts',import.meta.url))],outfile:out,bundle:true,platform:'node',format:'cjs',logLevel:'silent',external:['@anthropic-ai/claude-agent-sdk','zod'],
  plugins:[{name:'vscode-stub',setup(b){b.onResolve({filter:/^vscode$/},()=>({path:'vscode',namespace:'stub'}));b.onLoad({filter:/.*/,namespace:'stub'},()=>({contents:'module.exports={window:{},workspace:{},Uri:{file:(p)=>({fsPath:p})}};',loader:'js'}));}}]});
 const {runSdkCoach}=createRequire(import.meta.url)(out);
 const refusal=async(status,body)=>{
  const events=[{type:'system',subtype:'api_retry',error_status:status,error:'x'},{type:'assistant',error:'x',message:{id:'e',content:[{type:'text',text:`API Error: ${status} ${body}`}]}}];
  const sdk={query:()=>(async function*(){for(const e of events)yield e;})()};
  try{await runSdkCoach({sdk,binaryResolution:{available:true,reasons:[]},gatewayUrl:'http://127.0.0.1:1/v1',token:'t',model:'m',profile:{},systemPrompt:'',history:[],userText:'q',signal:new AbortController().signal,stallTimeoutMs:0,onDelta:()=>{}});}catch(e){return e;}
  assert.fail('the SDK turn should have failed');
 };
 for(const [status,body,cause] of [[403,'{"error":{"code":"cohort_paused"}}','paused'],[403,'{"error":{"code":"session_window"}}','class_over'],[429,'{"error":{"code":"budget_exhausted"}}','exhausted'],[403,'{"error":{"type":"session_inactive"}}','class_closed']]){
  const err=await refusal(status,body);
  assert.equal(err.status,status); assert.equal(err.evidence?.code??err.evidence?.type,body.match(/"(?:code|type)":"(\w+)"/)[1],'evidence is attached to the refusal');
  const m=await fail(f,err,{activity_kind:'classroom'});
  const {files,...told}=m.activityUnavailable; assert.deepEqual(told,{cause,audience:'classroom'},body); assert.equal(files,cause.startsWith('class_')?true:undefined,'the folder of this test holds a file');
 }
 // A refusal with no complete JSON body carries a status but no invented code.
 // REQ-B6: a class with a lesson, as the Service answers it: not begun is not over.
 const door=JSON.parse(await (await import('node:fs/promises')).readFile(new URL('./fixtures/class-door-answers.json',import.meta.url),'utf8'));
 for(const [name,cause] of [['lesson_early','class_closed'],['lesson_over','class_over'],['no_session','class_closed']])assert.equal((await fail(f,await refusal(403,JSON.stringify(door[name])),{activity_kind:'classroom'})).activityUnavailable.cause,cause,name);
 const bare=await refusal(403,'denied');
 assert.deepEqual({...bare.evidence},{status:403,code:undefined,type:undefined});
});

test('reload restores the last status for the same activity and task only, and never during a stream',async t=>{
 const f=await harness(t);
 await fail(f,transport(f,503),{activity_kind:'personal'});
 const ready=async()=>{f.posts.length=0;await f.handle({type:'ready',activityId:f.connections.active.id,taskId:f.store.getView().activeTaskId});return f.posts.filter(m=>m.type==='streamError');};
 let again=await ready(); assert.equal(again.length,1); assert.equal(again[0].streamId,'activity'); assert.deepEqual(again[0].activityUnavailable,{cause:'outage',audience:'solo'});
 // A new stream starting clears it.
 await f.h.post({type:'streamStart',streamId:'s1'}); assert.equal((await ready()).length,0);
 // Another activity's status is not shown here.
 await fail(f,transport(f,503),{activity_kind:'personal'}); f.connections.active={...f.activity,id:'other-activity'};
 assert.equal((await ready()).length,0,'a different activity does not inherit the status'); f.connections.active=f.activity;
 // A live stream keeps the restore quiet.
 f.h.activeStreams.set('live',{});
 assert.equal((await ready()).length,0); f.h.activeStreams.clear();
 assert.equal((await ready()).length,1,'positive control: restored again once the stream is gone');
 // The recover press forgets it.
 await f.handle(f.scoped({type:'refreshAccess'})); assert.equal((await ready()).length,0);
});

test('stale picker: a switch while a dialog is open stops the open and the export at the right step',async t=>{
 const f=await harness(t);
 const uri=p=>({scheme:'file',fsPath:p,toString:()=>`file:${p}`});
 const source=uri(path.join(f.activity.workspace,'mine.txt')),dest=uri(path.join(f.activity.workspace,'export.txt'));fs.writeFileSync(source.fsPath,'my saved work');
 let copies=0,saves=0;f.vscode.workspace.fs.copy=async()=>{copies++;};
 f.vscode.window.showSaveDialog=async()=>{saves++;return dest;};
 const waiting=()=>{let release;const p=new Promise(r=>{release=r;});return {p,release};};
 // 1) switch while the source picker is open: neither the save dialog nor the copy runs.
 let w=waiting(); f.vscode.window.showOpenDialog=()=>w.p;
 let pending=f.handle(f.scoped({type:'activityLocalFile',action:'export'}));
 f.connections.active={...f.activity,id:'switched-1'}; w.release([source]); await pending;
 assert.equal(saves,0,'no save dialog for a stale source pick'); assert.equal(copies,0);
 // 2) switch while the save dialog is open: nothing is copied.
 f.connections.active=f.activity; f.vscode.window.showOpenDialog=async()=>[source];
 w=waiting(); f.vscode.window.showSaveDialog=()=>{saves++;return w.p;};
 pending=f.handle(f.scoped({type:'activityLocalFile',action:'export'})); await new Promise(r=>setTimeout(r,20));
 f.connections.active={...f.activity,id:'switched-2'}; w.release(dest); await pending;
 assert.equal(copies,0,'no copy for a stale destination');
 // 3) a task switch is a switch too: open does not run.
 f.connections.active=f.activity; const before=f.browserState.commands.length;
 w=waiting(); f.vscode.window.showOpenDialog=()=>w.p;
 pending=f.handle(f.scoped({type:'activityLocalFile',action:'open'}));
 f.connections.active={...f.activity,id:'switched-3'}; w.release([source]); await pending;
 assert.equal(f.browserState.commands.length,before,'no open for a stale pick');
 // Positive control: nothing switched, the same open runs.
 f.connections.active=f.activity; f.vscode.window.showOpenDialog=async()=>[source];
 await f.handle(f.scoped({type:'activityLocalFile',action:'open'})); assert.equal(f.browserState.commands.at(-1),'vscode.open');
});

// The agent program unwraps the Service's JSON: only the sentence reaches Studio. The code is asked for once.
test('a class that is over or not open is told by the Service\'s own code, also when the agent program dropped it',async t=>{
 const f=await harness(t); const noted=[]; f.h.noteSendFailure=(...a)=>{noted.push(a);};
 let answer=[200,{activity_id:'a'}],asked=0,hold;
 const server=http.createServer(async(req,res)=>{assert.equal(req.url,'/v1/activity');asked++;if(hold)await hold;res.writeHead(answer[0],{'content-type':'application/json'});res.end(JSON.stringify(answer[1]));});
 await new Promise(r=>server.listen(0,'127.0.0.1',r)); t.after(()=>server.close());
 const proxyUrl=`http://127.0.0.1:${server.address().port}/v1`;
 const bare=()=>Object.assign(new Error('Failed to authenticate. API Error: 403 수업이 끝났어요.'),{status:403,evidence:{status:403,code:undefined,type:undefined}});
 const door=JSON.parse(fs.readFileSync(new URL('./fixtures/class-door-answers.json',import.meta.url),'utf8'));
 const ask=async(status,body,profile={activity_kind:'classroom'},err=bare())=>{answer=[status,body];asked=0;noted.length=0;return (await fail(f,err,profile,{proxyUrl})).activityUnavailable.cause;};
 for(const [name,body,want='class_over'] of [['clock',door.lesson_over],['session time',door.session_over],['closed by the instructor, or not begun',door.no_session,'class_closed'],['not begun, with its start',door.lesson_early,'class_closed']]){
  assert.equal(await ask(403,body),want,name); assert.equal(asked,1,`${name}: asked once`); assert.equal(noted.length,0,`${name}: not recorded as a fault`);
 }
 // Every other answer leaves the refusal as it was, and it stays recorded.
 for(const [name,status,body] of [['open',200,{activity_id:'a'}],['not on the list',403,door.roster_chat],['paused',503,{error:{type:'cohort_paused'}}],['no JSON',403,'x'],['outage',503,{}],['code expired',401,{error:{code:'expired'}}]]){
  assert.equal(await ask(status,body),'forbidden',name); assert.equal(noted.length,1,`${name}: recorded`);
 }
 // Not asked: another seat, a refusal with its own code, another status.
 assert.equal(await ask(403,door.lesson_over,{activity_kind:'personal'}),'forbidden'); assert.equal(asked,0,'a personal seat has no class');
 assert.equal(await ask(403,door.lesson_over,undefined,transport(f,403,'cohort_paused')),'paused'); assert.equal(asked,0);
 assert.equal(await ask(403,door.lesson_over,undefined,transport(f,503)),'outage'); assert.equal(asked,0);
 assert.equal((await fail(f,bare(),{activity_kind:'classroom'})).activityUnavailable.cause,'forbidden','unreachable: unchanged');
 // The files are named only when the work folder holds some; hidden files and an unreadable folder do not count.
 answer=[403,door.lesson_early]; assert.ok(door.lesson_early.error.starts_at); assert.equal((await fail(f,bare(),{activity_kind:'classroom'},{proxyUrl})).activityUnavailable.startsAt,door.lesson_early.error.starts_at,'the start goes to the screen');
 answer=[403,door.no_session]; const files=async()=>(await fail(f,bare(),{activity_kind:'classroom'},{proxyUrl})).activityUnavailable.files;
 const folder=f.activity.workspace; for(const name of fs.readdirSync(folder))fs.rmSync(path.join(folder,name),{recursive:true,force:true});
 fs.writeFileSync(path.join(folder,'.hidden'),'x'); assert.equal(await files(),undefined);
 fs.mkdirSync(path.join(folder,'game')); assert.equal(await files(),undefined,'an empty folder'); fs.writeFileSync(path.join(folder,'game','index.html'),'x'); assert.equal(await files(),true);
 f.connections.active={...f.activity,workspace:path.join(folder,'gone')}; assert.equal(await files(),undefined,'unreadable'); f.connections.active=f.activity;
 // Stop while the question is out: nothing is posted afterwards.
 let release; hold=new Promise(r=>{release=r;}); answer=[403,door.lesson_over]; asked=0; f.posts.length=0;
 const ctrl=new AbortController(); const run=f.h.handleSendError(bare(),'turn',{profile:{activity_kind:'classroom'},proxyUrl,token:'t',signal:ctrl.signal});
 while(!asked)await new Promise(r=>setTimeout(r,5)); const stopped=Date.now(); ctrl.abort(); await run; assert.ok(Date.now()-stopped<2000,'Stop ends the question at once'); release();
 assert.equal(f.posts.filter(m=>m.type==='streamError').length,0);
});

// The usual way to this screen: Studio asks whether the class is open before every message, and that answer keeps its code.
test('a message refused before it is sent shows the same screen, the words come back, a new view keeps it and checking again keeps it while the class is not open',async t=>{
 const f=await harness(t); f.h.cachedProfile={activity_kind:'classroom'}; f.h._instructorMode={isInstructor:false};
 const door=JSON.parse(fs.readFileSync(new URL('./fixtures/class-door-answers.json',import.meta.url),'utf8')); let body,asked=0;
 const server=http.createServer((req,res)=>{assert.equal(req.url,'/v1/activity');asked++;res.writeHead(403,{'content-type':'application/json'});res.end(JSON.stringify(body));});
 await new Promise(r=>server.listen(0,'127.0.0.1',r)); t.after(()=>server.close());
 f.connections.active={...f.activity,service:`http://127.0.0.1:${server.address().port}/v1`,serverId:'a'};
 f.connections.token=async()=>'t'; f.connections.acquire=()=>()=>{};
 const folder=f.activity.workspace, mine=path.join(folder,'index.html');
 for(const [answer,cause] of [[door.no_session,'class_closed'],[door.session_over,'class_over'],[door.lesson_over,'class_over']]) for(const files of [false,true]){
  body=answer; asked=0; f.posts.length=0; for(const name of fs.readdirSync(folder))if(!name.startsWith('.'))fs.rmSync(path.join(folder,name),{recursive:true,force:true});
  if(files)fs.writeFileSync(mine,'x');
  const want={cause,audience:'classroom',...(files?{files:true}:{})};
  await f.handle(f.scoped({type:'sendMessage',text:'별을 더 크게 해 줘'}));
  assert.equal(asked,1); assert.deepEqual(lastStream(f)?.activityUnavailable,want);
  assert.deepEqual(f.posts.filter(m=>m.type==='inputRejected').map(m=>m.text),['별을 더 크게 해 줘']);
  f.posts.length=0; await f.handle(f.scoped({type:'ready'})); assert.deepEqual(lastStream(f)?.activityUnavailable,want,'a new view');
  f.posts.length=0; await f.handle(f.scoped({type:'refreshAccess'})); const {checked,...same}=lastStream(f).activityUnavailable; assert.deepEqual(same,want,'checked again'); assert.equal(checked.reached,true); assert.equal(f.posts.some(m=>m.type==='activityOpen'),false);
 }
});

// '상태 다시 확인' on a class that is not open: only the Service's yes gives the message box back.
async function closedClass(t){
 const f=await harness(t); f.h.cachedProfile={activity_kind:'classroom'}; f.h._instructorMode={isInstructor:false};
 const s={status:403,body:'{}',asked:0,hold:null};
 const server=http.createServer(async(req,res)=>{assert.equal(req.url,'/v1/activity');s.asked++;if(s.hold)await s.hold;res.writeHead(s.status,{'content-type':'application/json'});res.end(typeof s.body==='string'?s.body:JSON.stringify(s.body));});
 await new Promise(r=>server.listen(0,'127.0.0.1',r)); t.after(()=>{server.closeAllConnections();server.close();});
 f.connections.active={...f.activity,kind:'classroom',service:`http://127.0.0.1:${server.address().port}/v1`,serverId:'a'};
 f.connections.token=async()=>'t'; f.connections.acquire=()=>()=>{};
 // Whatever a fault does here, a question never leaves this computer.
 const local=f.connections.active.service; f.vscode.workspace.getConfiguration=()=>({get:(key,fallback)=>key==='proxyUrl'?local:fallback});
 return {f,s,press:async extra=>{f.posts.length=0;await f.handle(f.scoped({type:'refreshAccess',...extra}));},opened:()=>f.posts.some(m=>m.type==='activityOpen')};
}
const DOOR=JSON.parse(fs.readFileSync(new URL('./fixtures/class-door-answers.json',import.meta.url),'utf8'));
test('checking a class that is not open keeps its screen, press after press, with the start time of this answer',async t=>{
 for(const [answer,cause] of [[DOOR.no_session,'class_closed'],[DOOR.lesson_early,'class_closed'],[DOOR.session_over,'class_over'],[DOOR.lesson_over,'class_over']]) for(const from of ['message','profile']){
  const {f,s,press,opened}=await closedClass(t); s.body=answer;
  // From a refused message, or from a profile the Service refused when the window opened.
  if(from==='message'){const refused=transport(f,403,answer.error.code);refused.evidence.type=answer.error.type;await fail(f,refused,{activity_kind:'classroom'});}
  else {f.h.cachedProfile=null;f.h.lastProfileFailure={reason:'forbidden',friendly:'x',status:403,...(answer.error.code?{code:answer.error.code}:{}),type:answer.error.type};}
  for(const nth of [1,2]){
   await press(); const shown=lastStream(f)?.activityUnavailable;
   assert.equal(s.asked,nth,`${cause} ${from}: asked`); assert.equal(shown?.cause,cause,`${from} press ${nth}`); assert.equal(shown.audience,'classroom');
   assert.equal(shown.startsAt,answer.error.starts_at); assert.equal(shown.checked.reached,true); assert.ok(Math.abs(Date.now()-shown.checked.at)<60_000); assert.equal(opened(),false);
  }
  f.posts.length=0; await f.handle(f.scoped({type:'ready'})); assert.equal(lastStream(f)?.activityUnavailable.cause,cause,'a new view keeps it');
 }
});
test('no answer is not a yes; another refusal shows its own screen; a yes gives the box back',async t=>{
 const {f,s,press,opened}=await closedClass(t);
 await fail(f,transport(f,403,'session_inactive'),{activity_kind:'classroom'});
 for(const [status,body] of [[500,'{}'],[429,{error:{code:'rate_limited'}}],[403,'<html>'],[200,'<html>'],[200,{activity_id:'other'}],[200,{}]]){
  s.status=status;s.body=body;await press();const shown=lastStream(f)?.activityUnavailable;
  assert.equal(shown?.cause,'class_closed',`${status} ${JSON.stringify(body)}`);assert.equal(shown.checked.reached,false);assert.equal(opened(),false);
 }
 // The class is open, but paused, or its lesson cannot be read: with the statuses the Service really sends.
 for(const [status,error,cause,words] of [[503,{type:'cohort_paused'},'paused'],[503,{type:'class_paused'},'paused'],[403,{type:'not_in_roster'},'forbidden'],[409,{type:'config',code:'lesson_unavailable'},'unknown',/강의 버전을 열 수 없습니다/]]){
  await fail(f,transport(f,403,'session_inactive'),{activity_kind:'classroom'});
  s.status=status;s.body={error};await press();const shown=lastStream(f);
  assert.deepEqual(shown.activityUnavailable,{cause,audience:'classroom'},JSON.stringify(error));assert.equal(opened(),false);if(words)assert.match(shown.error,words);
 }
 await fail(f,transport(f,403,'session_inactive'),{activity_kind:'classroom'});
 s.status=200;s.body={activity_id:'a'};await press();assert.equal(opened(),true);assert.equal(lastStream(f),undefined);assert.equal(f.h.lastActivityStatus,undefined);
 // A screen the host no longer remembers is checked as well.
 s.status=403;s.body=DOOR.no_session;await press({classClosed:'class_closed'});assert.equal(lastStream(f)?.activityUnavailable.cause,'class_closed');assert.equal(opened(),false);
});
test('a yes for a seat whose profile was refused reads the profile again, and its refusal counts',async t=>{
 const {f,s,press,opened}=await closedClass(t); s.status=200;s.body={activity_id:'a'};
 const refused={reason:'forbidden',friendly:'x',status:403,code:'opening_not_started',type:'session_window'};
 let next=refused,reads=0; f.h.ensureProfile=async force=>{assert.equal(force,true);reads++;f.h.lastProfileFailure=next;f.h.cachedProfile=next?null:{activity_kind:'classroom'};return f.h.cachedProfile;};
 f.h.cachedProfile=null;f.h.lastProfileFailure=refused;
 await press();assert.equal(reads,1);assert.equal(opened(),false);assert.equal(lastStream(f)?.activityUnavailable.cause,'class_closed');
 next=null;await press();assert.equal(reads,2);assert.equal(opened(),true);
});
test('a turn refused for the whole time asks once why: a pause shows the pause screen, an outage keeps its words',async t=>{
 const {f,s}=await closedClass(t); const {TURN_DELAY_END_TEXT}=await import('../src/turnDelay.ts');
 const noted=[]; f.h.noteSendFailure=err=>noted.push(err);
 const ended=(profile={activity_kind:'classroom'})=>{s.asked=0;noted.length=0;return fail(f,new f.internals.TurnDelayError(503),profile,{proxyUrl:f.connections.active.service});};
 for(const type of ['class_paused','cohort_paused']){
  s.status=503;s.body={error:{type}};const shown=await ended();
  assert.deepEqual(shown.activityUnavailable,{cause:'paused',audience:'classroom'},type);assert.equal(s.asked,1);assert.equal(shown.retry,false);
  assert.equal(noted.length,0,'no fault: the check of the sign-in does not start');
  assert.equal(f.h.classClosedTurn,'turn','without any text of an answer the words go back into the input');f.h.classClosedTurn=undefined;
  assert.equal(shown.error,'활동이 일시정지되었습니다');
  // '상태 다시 확인' gives the message box back, as for every pause: the host forgets the screen and does not send it again.
  await f.handle(f.scoped({type:'refreshAccess'}));f.posts.length=0;await f.handle(f.scoped({type:'ready'}));assert.equal(lastStream(f),undefined,`${type}: gone after the check`);
 }
 s.status=403;s.body=DOOR.session_over;assert.equal((await ended()).activityUnavailable.cause,'class_over','a class that ended meanwhile says so');
 // Nobody answers the question, the pause is already over, or it is an outage after all: as before, with the button to send again.
 for(const [status,body] of [[200,{activity_id:'a'}],[503,'{}'],[500,'<html>'],[429,{error:{type:'rate_limit_error'}}]]){
  s.status=status;s.body=body;const shown=await ended();
  assert.deepEqual([shown.activityUnavailable.cause,shown.error,shown.retry],['outage',TURN_DELAY_END_TEXT,true],`${status} ${JSON.stringify(body)}`);assert.equal(noted.length,1);
 }
 s.status=503;s.body={error:{type:'class_paused'}};const own=await ended({activity_kind:'personal'});
 assert.equal(s.asked,0,'a seat outside a class is not asked about');assert.equal(own.activityUnavailable.cause,'outage');
});
test('two presses ask once, and an answer for another conversation or a running turn is dropped',async t=>{
 const {f,s,press,opened}=await closedClass(t); s.body=DOOR.no_session;
 await fail(f,transport(f,403,'session_inactive'),{activity_kind:'classroom'});
 let go; s.hold=new Promise(r=>{go=r;}); const both=[press(),press()]; await new Promise(r=>setTimeout(r,100)); go(); await Promise.all(both); assert.equal(s.asked,1);
 s.status=200;s.body={activity_id:'a'}; s.hold=new Promise(r=>{go=r;}); const late=press(); await new Promise(r=>setTimeout(r,100));
 f.h.hasActiveStream=()=>true; go(); await late; assert.equal(opened(),false); assert.equal(lastStream(f),undefined);
});
test('the sign-in check knows a class seat also while its profile is refused; a personal seat stays one',async t=>{
 const f=await harness(t); f.h._instructorMode={isInstructor:false};
 const seat=(profile,current)=>{f.h.cachedProfile=profile;f.connections.active=current?{...f.activity,...current}:undefined;return f.h.classLogin();};
 assert.equal(seat(null,{kind:'classroom'}),true); assert.equal(seat({activity_kind:'classroom'},{kind:'classroom'}),true);
 assert.equal(seat(null,{kind:'personal'}),false); assert.equal(seat(null,{kind:'classroom',pass:true}),false); assert.equal(seat({activity_kind:'trial'},{kind:'trial'}),false);
 assert.equal(seat({},{kind:'classroom'}),true); assert.equal(seat(null,null),undefined);
});
