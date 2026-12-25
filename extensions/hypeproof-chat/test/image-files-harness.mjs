// Real message dispatcher, staging, send and proxy serialization; only VS Code and remote I/O are substituted.
import {build} from 'esbuild';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {webcrypto} from 'node:crypto';
import fs from 'node:fs';
const require=createRequire(import.meta.url);
const bundle=await build({entryPoints:[new URL('../src/chatPanelProvider.ts',import.meta.url).pathname],bundle:true,platform:'node',format:'cjs',external:['vscode'],write:false,logLevel:'silent'});
export function photoHost(root,{input={image_files:true,image_paste:false},clock,onPost=()=>{}}={}) {
 const posts=[],requests=[],history=[],state=new Map();
 const profile={profile_id:'synthetic-photo',activity_kind:'classroom',input,sdk_tools:{},lesson:null,ux:{coach:{naming_mode:'fixed',fallback_name:'코치',naming_prompt_md:'',personality_prompt_md:''},suggestions:{initial:[],follow_up:[]},hints:{short_input:{enabled:false,min_chars:0,message_md:''},roll_input_button:{enabled:false,label:'',probe_md:''}},retry_button:{enabled:true,show_counter:false}}};
 const vscode={env:{appName:'HypeProof Studio'},Uri:{file:p=>({fsPath:p,path:p,scheme:'file',toString:()=>`file://${p}`})},
  workspace:{workspaceFolders:[{uri:{fsPath:root}}],getConfiguration:()=>({get:(_k,f)=>f}),fs:{readFile:async uri=>fs.promises.readFile(uri.fsPath)}},
  window:{createOutputChannel:()=>({appendLine(){}}),showInformationMessage:async()=>{throw Error('unexpected extension notice');},showWarningMessage:async()=>{throw Error('unexpected warning');}},commands:{executeCommand:async()=>{}}};
 const module={exports:{}};
 vm.runInNewContext(bundle.outputFiles[0].text,{module,exports:module.exports,require:id=>id==='vscode'?vscode:id==='node:perf_hooks'&&clock?{performance:{now:()=>clock.now}}:require(id),console,Buffer,process,
  setTimeout:clock?.setTimeout??setTimeout,clearTimeout:clock?.clearTimeout??clearTimeout,setInterval,clearInterval,performance:clock?{now:()=>clock.now}:performance,
  AbortController,AbortSignal,URL,TextEncoder,TextDecoder,crypto:webcrypto,structuredClone,
  fetch:async(_url,opts)=>{requests.push(JSON.parse(opts.body));return new Response('data: '+JSON.stringify({choices:[{delta:{content:'사진 경로를 확인했어요.'}}]})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});}});
 const h=Object.create(module.exports.ChatPanelProvider.prototype);
 const storage={get:(k,f)=>state.get(k)??f,update:async(k,v)=>{state.set(k,v)}};
 const fields={context:{globalStorageUri:{fsPath:root},secrets:{get:async()=>undefined},workspaceState:storage,globalState:storage,subscriptions:[]},
  cachedProfile:profile,pendingSends:0,activeStreams:new Map(),delegationControls:new Map(),turnTimelines:new Map(),turnRequests:new Map(),answerTurnIds:new Map(),observationWrites:Promise.resolve(),
  _instructorMode:{isInstructor:false,onTurnSuccess(){},revertModelOnTurnError:async()=>{}},finishNotifier:{release(){},turnEnded(){}},
  crSdkResults:{reset(){}},elementQueue:{take:()=>null},verifySession:{takeCoachContext:()=>null,endTurn(){}},liveServer:{currentUrl:()=>null},
  publishSession:{publishedOrigins:()=>[],publishedArtifactVersion:()=>null},
  getHistory:()=>history,appendHistory:async items=>history.push(...items),
  // Exercise the real post routing, including an absent/disposed webview. Only the VS Code transport is simulated.
  editorChat:{webview:{postMessage:async m=>{posts.push(m);return (await onPost(m))??true;}}},
  runningProcesses:{list:()=>[]},writeApprovalRequest:{cancel(){},invalidate(){}},aiDisclosure:{noticeForReady:()=>null},
  // Unrelated ready services; attachment restoration and the dispatcher remain real.
  observeLiveProcess(){},postInbox:async()=>{},postTurnReview(){},postPageCards(){},postAnnotations(){},
  postAccuracyEducation:async()=>{},postLearningState:async()=>{},
  coachDisplayName:()=> '코치',getCoach:()=>({name:'코치',personality:'',configured:true}),ensureProfile:async()=>profile,loadAccess:async()=>{},postConfig:async()=>{},
  dropPageAttachment(){},isCurriculumRuntimeEnabled:()=>false,takeProjectSwitchBrief:async()=>null,isLearningWikiEnabled:()=>false,
  prepareObservation:async()=>null,crBlobSinkFor:()=>null,recordLearnerUploads(){},resolveCoachCwd:()=>root,
  beginTurnRestore:async()=>null,endTurnRestore:async()=>{},saveAgentMdIfPresent:async()=>{},folderWriteRefusalFor:()=>null,
  proxyUsageRecorder:()=>()=>{},handleSendError:async e=>{throw e;}};
 for(const [key,value]of Object.entries(fields))Object.defineProperty(h,key,{value,writable:true,configurable:true});
 // A synthetic credential is held only in memory; it never leaves the fake fetch boundary.
 h.context.secrets.get=async()=> 'x.'+Buffer.from(JSON.stringify({c:'synthetic',u:'photo-test'})).toString('base64url')+'.x';
 return {h,posts,requests,history,vscode,handle:m=>h.handleMessage(m),dispose:()=>h.imageStaging?.dispose()};
}
export function manualClock(){
 let now=0,id=0;const timers=new Map();
 return {get now(){return now},setTimeout(fn,ms){const key=++id;timers.set(key,{fn,at:now+ms});return key},clearTimeout(key){timers.delete(key)},
  advance(ms,fire=true){now+=ms;if(fire)for(const [key,t]of timers)if(t.at<=now){timers.delete(key);t.fn();}},flush(){for(const [key,t]of timers)if(t.at<=now){timers.delete(key);t.fn();}}};
}
export const original=Buffer.alloc(1000,42);
export function webpBytes(size=999){const b=Buffer.alloc(size);b.write('RIFF');b.writeUInt32LE(size-8,4);b.write('WEBPVP8 ',8);return b;}
export const stage=(f,id,name,bytes=original)=>f.handle({type:'stageImage',stageId:id,name,mime:name.endsWith('.heic')?'image/heic':'image/jpeg',base64:bytes.toString('base64')});
export const send=(f,text,attachments=[],images)=>f.handle({type:'sendMessage',text,history:[],attachments,images});
export const reply=(f,request,bytes)=>f.handle({type:'webPhotoResult',requestId:request.requestId,...(bytes?{base64:bytes.toString('base64')}:{})});
export const lastConversion=f=>f.posts.findLast(m=>m.type==='convertWebPhoto');
// Host file I/O and Chromium IPC can complete after hundreds of event-loop turns on CI.
// Use real elapsed time independently of the injected conversion-deadline clock.
export async function tickUntil(fn,{timeout=10000,label='host event'}={}){
 const deadline=performance.now()+timeout;
 do {
  if(await fn())return;
  await new Promise(resolve=>setTimeout(resolve,20));
 } while(performance.now()<deadline);
 throw Error(`expected ${label} missing after ${timeout}ms`);
}
