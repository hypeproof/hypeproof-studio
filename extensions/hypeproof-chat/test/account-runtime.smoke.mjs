// The real StartPage -> ActivityConnections -> SecretStorage adapter used by SDK/proxy chat.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const require=createRequire(import.meta.url);
const bundle=await build({stdin:{contents:"export * from './src/startPage.ts';export * from './src/activityConnections.ts';export * from './src/accountSession.ts';export * from './src/distribution.ts';",resolveDir:new URL('..',import.meta.url).pathname},bundle:true,platform:'node',format:'cjs',external:['vscode'],write:false});
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'studio-account-runtime-')),root=path.join(tmp,'workspace');fs.mkdirSync(root);
const SERVICE='http://127.0.0.1:8793/v1',SITE='http://localhost:3193',ID='ord_'+'a'.repeat(32),SECRET='b'.repeat(64);
let superGrant=false,delayProfile=false,releaseProfile;
let now=1000000,rotations=0,revoked=false,stops=0,service=SERVICE;
let site=SITE,enabled=true,recoveryChoice,commands=[],updates=[],recoveryBusy=false,busyOnPrompt=false,busyOnUpdate=false;
const calls=[],states=[],secrets=new Map(),workspace=new Map();
const profile={activity_id:'b'.repeat(64),activity_kind:'trial',profile_id:'adult',display_name:'Personal pass',workspace_root:root,pass:{request_limit:10,requests_used:1,expires_at:2000000000},ux:{coach:{naming_mode:'fixed',fallback_name:'Coach'}},welcome:{},series_index:1,series_total:1};
const ctx={globalStorageUri:{fsPath:path.join(tmp,'storage')},workspaceState:{keys:()=>[...workspace.keys()],get:(k,d)=>workspace.get(k)??d,update:async(k,v)=>workspace.set(k,v)},secrets:{keys:async()=>[...secrets.keys()],get:async k=>secrets.get(k),store:async(k,v)=>secrets.set(k,v),delete:async k=>secrets.delete(k)},extension:{packageJSON:{version:'test'}},subscriptions:[]};
const vscode={workspace:{workspaceFolders:[{name:'workspace',uri:{fsPath:root}}],getConfiguration:()=>({get:(k,d)=>k==='proxyUrl'?service:k==='siteBase'?site:k==='accountsEnabled'?enabled:d,update:async(...args)=>{updates.push(args);if(busyOnUpdate)recoveryBusy=true;}})},window:{showInformationMessage:async()=>{if(busyOnPrompt)recoveryBusy=true;return recoveryChoice;}},ConfigurationTarget:{Global:1},commands:{executeCommand:async cmd=>commands.push(cmd)},Uri:{parse:u=>u},env:{openExternal:async()=>true}};
const json=(status,body)=>new Response(JSON.stringify(body),{status});
const fetch=async(url,init={})=>{
 const p=new URL(url).pathname,headers=new Headers(init.headers);calls.push({p,auth:headers.get('authorization')});
 if(p==='/v1/auth/refresh'){rotations++;return json(200,{access_token:'new-account-secret',refresh_token:'new-refresh-secret',session_id:'session-1',expires_in:3600});}
 if(p==='/v1/profile'){if(delayProfile)await new Promise(resolve=>{releaseProfile=resolve});return json(200,profile);}
 if(p==='/v1/activity')return json(200,{activity_id:profile.activity_id});
 if(revoked)return json(401,{error:'session_revoked'});
 if(p==='/v1/me')return json(200,{account:{id:'acc_1',email:'test@example.test',display_name:'Test'}});
 if(p==='/v1/me/passes')return json(200,{passes:[{id:superGrant?'super':ID,product_name:'Pass',status:'active',requests_used:1,requests_limit:10,requests_remaining:9,amount:10000}]});
 if(p.endsWith('/activate'))return json(200,{access_token:'pass-secret-'+rotations,expires_in:3600});
 if(p==='/v1/purchase/products')return json(200,{products:[{id:'pass',label:'Pass',amount:10000,currency:'KRW',duration_hours:720,request_limit:10}]});
 if(p==='/v1/purchase/orders')return json(201,{order_id:ID,order_secret:SECRET,amount:10000,label:'Pass',expires_at:now+1800000,checkout_url:SITE+'/studio/checkout?order='+ID});
 if(p==='/v1/purchase/orders/'+ID)return json(200,{state:'paid'});
 throw Error('Unexpected '+p);
};
const module={exports:{}};vm.runInNewContext(bundle.outputFiles[0].text,{module,exports:module.exports,require:id=>id==='vscode'?vscode:require(id),fetch,console,Buffer,process,URL,AbortSignal,TextEncoder,structuredClone,Date,JSON,setTimeout:()=>1,clearTimeout:()=>{}});
const {ActivityConnections,StartPage,AccountSession,ACCOUNT_SECRET_KEY,configureDistribution}=module.exports;
try {
 const connections=new ActivityConnections(ctx,()=>service,()=>root,async()=>profile),scoped=connections.wrap();
 const classroom={...profile,activity_id:'a'.repeat(64),pass:undefined,activity_kind:'classroom'};
 await connections.commit('classroom-secret',classroom,root);const old=connections.current.ref;
 secrets.set(ACCOUNT_SECRET_KEY,JSON.stringify({service:SERVICE,accessToken:'account-secret',refreshToken:'refresh-secret',sessionId:'session-1',expiresAt:now+3600000}));
 const accounts=new AccountSession({service:SERVICE,site:SITE,secrets:scoped.secrets,label:'Test',fetch,now:()=>now,openBrowser:async()=>true,invalidated:async id=>{stops++;await connections.forgetAccount(id)}});
 connections.accountToken=b=>accounts.resolvePass(b);
 const chat={learnerSurfaceClosed:()=>false,mobileConversationScope:()=>undefined,ensureProfile:async()=>connections.current?profile:null,profileFailure:()=>null,coachDisplayName:()=> 'Coach',coachNameIsChosen:()=>true,hasActiveStream:()=>recoveryBusy,setConnectionChanging:async()=>{},invalidateProfile(){},refreshConfig(){},openInEditor:async()=>{}};
 const page=new StartPage(scoped,chat,async(_p,commit)=>{await commit(root);return false},undefined,accounts);page.panel={reveal(){},webview:{postMessage:async msg=>states.push(msg)}};
 await page.handle({type:'accountActivate',passId:ID});
 assert.equal(connections.current.ref,old,'preview preserves current classroom binding');
 assert.equal(page.candidate.accountPass.sessionId,'session-1');
 await page.handle({type:'beginCourse'});
 assert.equal(connections.current.accountPass.passId,ID);assert.equal(await scoped.secrets.get('hypeproofChat.workshopToken'),'pass-secret-0');
 configureDistribution('mas');
 assert.equal(await scoped.secrets.get('hypeproofChat.workshopToken'),undefined,'MAS activity adapter refuses cached pass token');
 configureDistribution('direct');
 now+=3400000;
 assert.equal(await scoped.secrets.get('hypeproofChat.workshopToken'),'pass-secret-1','the same SecretStorage read used by handleSend/SDK renews the pass');
 assert.equal(rotations,1);
 page.panel={reveal(){},webview:{postMessage:async msg=>states.push(msg)}};
 // 2026-11-13 (REQ-L12 ①–④ removed): a signed-in account cannot start a purchase from the start page.
 await page.handle({type:'purchaseOpen'});await page.handle({type:'purchaseStart',productId:'pass'});
 assert.equal(calls.filter(c=>c.p.startsWith('/v1/purchase')).length,0,'no catalogue read and no order');
 assert.equal(secrets.has('hypeproofChat.pendingPurchase'),false);
 const exposed=JSON.stringify(states);for(const secret of ['account-secret','refresh-secret','pass-secret',SECRET])assert.equal(exposed.includes(secret),false);
 service='http://127.0.0.1:8999/v1';const before=calls.length;await page.handle({type:'accountActivate',passId:ID});assert.equal(calls.length,before,'changed Service receives no account token');service=SERVICE;
 revoked=true;await accounts.refreshView();assert.equal(stops,1);assert.equal(connections.current,undefined);assert.equal(await scoped.secrets.get('hypeproofChat.workshopToken'),undefined);assert.equal(secrets.has(old),true,'classroom credential is retained');assert.equal(fs.existsSync(root),true);
 // Explicit login with a grant enters work without a checkout or second start click.
 revoked=false;superGrant=true;
 secrets.set(ACCOUNT_SECRET_KEY,JSON.stringify({service:SERVICE,accessToken:'account-secret',refreshToken:'refresh-secret',sessionId:'session-1',expiresAt:now+3600000}));
 await accounts.refreshView();
 page.order=undefined;page.purchaseStage=undefined;page.candidate=undefined;
 const ordersBefore=calls.filter(c=>c.p==='/v1/purchase/orders').length;
 const freeProfile={...profile,activity_id:'c'.repeat(64),profile_id:'studio-open-trial',pass:undefined};
 await connections.commit('free-secret',freeProfile,root);
 fs.writeFileSync(path.join(root,'learner.txt'),'my work');
 // MAS login variants retain identity and the free activity without auto-activating the grant.
 configureDistribution('mas');
 const masBefore=calls.filter(c=>c.p.endsWith('/activate')).length, freeRef=connections.current.ref;
 const start=accounts.start, reopen=accounts.reopenSignIn;
 accounts.start=accounts.reopenSignIn=async()=>accounts.refreshView();
 for (const enter of [
   ()=>{page.useGrantAfterSignIn=true;return page.finishAccountSignIn()},
   ()=>page.accountHandedOff(), ()=>page.reopenSignInFromCheckup(),
   ()=>page.handle({type:'accountSignIn'}), ()=>page.handle({type:'accountActivate',passId:'super'}),
   ()=>page.handle({type:'accountActivate',passId:ID}), ()=>page.enterGrantedAccountPass(),
   ()=>page.openPersonalReflectionEntry(),
 ]) {
   await enter();
   assert.equal(connections.current.ref,freeRef,'MAS leaves the current activity selected');
   assert.equal(page.candidate,undefined);
 }

 assert.match(page.error,/App Store.*활성화/, 'reflection entry refuses activation with the actual distribution message');
 page.reflectionEntry={activity:connections.current.id,workspace:connections.current.workspace,service:SERVICE,opening:false};
 await page.finishAccountSignIn();
 assert.match(page.error,/App Store.*활성화/,'a reflection login continuation cannot activate either');
 assert.equal(page.reflectionEntry,undefined);
 await assert.rejects(page.activateAccountPass(ID),e=>e.code==='distribution');
 assert.equal(calls.filter(c=>c.p.endsWith('/activate')).length,masBefore);
 assert.equal(accounts.view().status,'signedIn');
 accounts.start=start;accounts.reopenSignIn=reopen;
 configureDistribution('direct');
 console.log('PASS MAS login, handoff, checkup, manual pass and shared host activation gates');

 page.useGrantAfterSignIn=true;
 await page.finishAccountSignIn();
 assert.equal(connections.current?.accountPass?.passId,'super','approval connects the granted pass directly');
 assert.equal(page.candidate,undefined,'no extra activity confirmation is left');
 assert.equal(fs.realpathSync(connections.current.workspace),fs.realpathSync(root));
 assert.equal(fs.readFileSync(path.join(root,'learner.txt'),'utf8'),'my work');
 assert.equal(calls.filter(c=>c.p==='/v1/purchase/orders').length,ordersBefore,'grant entry never creates a purchase');
 // Background completion or a new login must not replace an existing non-free activity.
 const bound=connections.current.ref;
 page.useGrantAfterSignIn=true;await page.finishAccountSignIn();
 assert.equal(connections.current.ref,bound);
 // A navigation intent during activation wins over the delayed automatic continuation.
 let releaseActivation;
 const activate=accounts.activate.bind(accounts);
 accounts.activate=async id=>{await new Promise(resolve=>{releaseActivation=resolve});return activate(id)};
 const entering=page.handle({type:'accountActivate',passId:'super'});
 while(!releaseActivation)await new Promise(resolve=>setImmediate(resolve));
 await page.handle({type:'accountCancel'});
 releaseActivation();await entering;
 assert.equal(connections.current.ref,bound,'late activation cannot replace the selected activity');
 assert.equal(page.candidate,undefined);
 accounts.activate=activate;
 delayProfile=true;
 const profileEntry=page.handle({type:'accountActivate',passId:'super'});
 while(!releaseProfile)await new Promise(resolve=>setImmediate(resolve));
 await page.handle({type:'accountCancel'});
 releaseProfile();await profileEntry;delayProfile=false;
 assert.equal(connections.current.ref,bound,'cancel during profile fetch prevents automatic entry');
 assert.equal(page.candidate,undefined,'late profile cannot install a candidate');
 const unavailable=new StartPage(scoped,chat,async()=>false,undefined,undefined);
 unavailable.panel={webview:{postMessage:async msg=>states.push(msg)}};
 const beforeRecovery=calls.length;
 await unavailable.handle({type:'accountSignIn'});
 assert.equal(calls.length,beforeRecovery,'custom service recovery never sends credentials or switches servers');
 assert.equal(updates.length,0);
 service='https://api.hypeproof-ai.xyz/v1';site='https://hypeproof-ai.xyz';enabled=false;
 await unavailable.handle({type:'accountSignIn'});
 assert.equal(updates.length,0,'closing the recovery prompt changes nothing');
 recoveryChoice='켜고 다시 열기';
 commands.length=0;busyOnPrompt=true;
 await unavailable.handle({type:'accountSignIn'});
 assert.equal(updates.length,0,'work beginning in the confirmation prevents mutation');
 assert.equal(commands.length,0);
 recoveryBusy=false;busyOnPrompt=false;busyOnUpdate=true;
 await unavailable.handle({type:'accountSignIn'});
 assert.equal(commands.length,0,'work beginning during settings persistence prevents reload');
 recoveryBusy=false;busyOnUpdate=false;updates.length=0;
 await unavailable.handle({type:'accountSignIn'});
 assert.deepEqual(updates,[['accountsEnabled',true,1]]);
 assert.equal(commands.at(-1),'workbench.action.reloadWindow');
 accounts.dispose();console.log('PASS real start host: preview rollback, bound runtime refresh, no account purchase, no token view leaks, origin pinning and targeted revoke');
} finally {fs.rmSync(tmp,{recursive:true,force:true});}
