import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {mkdirSync,writeFileSync} from 'node:fs';
import {findChromium,launch} from './lib/headless-chromium.mjs';
import {THEMES,KIND_CLASS} from './lib/vscode-default-themes.mjs';
import {waitForScreen as settleScreen} from './text-size-reach.smoke.mjs';

const PANEL_MEASURE = `(()=>{const d=document.querySelector('.hps-delegation-panel');if(!d)return null;const r=d.getBoundingClientRect();return {open:d.open,left:r.left,right:r.right,bottom:r.bottom,width:r.width,rows:d.querySelectorAll('.hps-delegation').length,body:d.textContent,focused:document.activeElement?.textContent,buttons:[...d.querySelectorAll('button,summary')].map(b=>({height:b.getBoundingClientRect().height,width:b.getBoundingClientRect().width})),overflow:d.scrollWidth>d.clientWidth,foreground:getComputedStyle(d.querySelector('h2')).color,background:getComputedStyle(d).backgroundColor,font:getComputedStyle(d.querySelector('h2')).fontSize,pageOverflow:document.documentElement.scrollWidth>innerWidth}})()`;
const SCREEN_MEASURE = `(()=>({
 panel:${PANEL_MEASURE},
 details:[...document.querySelectorAll('.hps-delegation')].map(e=>({open:e.open,height:e.getBoundingClientRect().height})),
 rollup:document.querySelector('.hps-delegation-toggle')?.textContent,
 focused:{tag:document.activeElement?.tagName,cls:document.activeElement?.className,text:document.activeElement?.textContent?.slice(0,100)},
 stop:document.querySelector('.hps-delegation-stop')?.textContent,
 sent:window.messages?.filter(m=>m.type==='stopDelegations').map(m=>m.streamId),
 size:document.querySelector('.hps-shell')?.dataset.textSize||null,
 activity:document.querySelector('[aria-label="현재 활동"]')?.textContent,
 composerHeight:document.querySelector('.hps-input textarea')?.getBoundingClientRect().height,
 errors:window.errors
}))()`;
export function waitForScreen(expression,label,context,options){
 return settleScreen(expression,label,context,{measure:SCREEN_MEASURE,...options});
}

async function main(){
const bin=findChromium();if(!bin){if(process.env.FOCUS_REQUIRE_BROWSER==='1')throw Error('Browser required');console.log('NOT RUN delegation panel layout');process.exit(0);}
const built=await build({entryPoints:['webview-ui/src/main.tsx'],bundle:true,write:false,outdir:'out',format:'iife',platform:'browser',loader:{'.svg':'dataurl','.png':'dataurl'}});
const css=built.outputFiles.find(f=>f.path.endsWith('.css')).text,js=built.outputFiles.find(f=>f.path.endsWith('.js')).text;
const browser=await launch(bin);let cases=0;
function waitFor(expression,label,context){
 return waitForScreen(expression,label,context,{browser});
}
async function runCase(seat,themeName,width,long,delays={}){
  const theme=THEMES[themeName],dark=theme.kind==='dark';const vars=Object.entries(theme).filter(([k,v])=>!['kind','file'].includes(k)&&v!==null).map(([k,v])=>`--vscode-${k.replaceAll('.','-')}:${v}`).join(';');
  await browser.send('Page.navigate',{url:'about:blank'});
  await browser.load(`<!doctype html><html class="${KIND_CLASS[theme.kind]}" style="${vars};--vscode-editor-foreground:${theme.foreground};--vscode-errorForeground:${dark?'#f48771':'#a1260d'};--vscode-editor-font-family:monospace"><head><style>${css}</style></head><body class="${KIND_CLASS[theme.kind]}"><div id="root"></div><script>window.errors=[];window.addEventListener("error",e=>errors.push(e.message));window.messages=[];window.acquireVsCodeApi=()=>({postMessage:m=>messages.push(m),getState(){},setState(){}});${js.replaceAll('</script','<\\/script')}</script></body></html>`,{width,height:900,dark});
  // App installs its host listener in an effect before posting ready. Sending
  // fixtures before that handshake loses them on a cold or busy browser.
  const context={seat,themeName,width,long,delays};
  const stopLabels=[];
  await waitFor("window.messages?.some(m=>m.type==='ready')",'App ready',context);
  const config={proxyUrl:'http://controlled.invalid/v1',model:'sonnet',hasToken:true,coach:{name:'코치',personality:'',configured:true},activity:{id:'activity',name:'작업',kind:seat,workspace:'/synthetic',verified:true},taskWorkspace:seat==='personal'?{scope:'s',revision:1,tasks:[{id:'task',title:'작업',createdAt:1,updatedAt:1,messageCount:0}],activeTaskId:'task',sourceSelection:null}:undefined,profile:{profile_id:'synthetic',activity_kind:seat,observation:null,lesson:null,rehearsal:null,welcome:{greeting_md:'안녕하세요'},model_selection:null,ux:{coach:{naming_mode:'fixed',fallback_name:'코치'},suggestions:{initial:[],follow_up:[]},hints:{short_input:{enabled:false},roll_input_button:{enabled:false}},retry_button:{enabled:false}}},textSize:'base'};
  await browser.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:{type:'config',config:${JSON.stringify(config)}}}))`);
  await waitFor("!!document.querySelector('.hps-input textarea') && !document.querySelector('.hps-shell').dataset.textSize",'initial chat config',context);

  const helper=long?'W'.repeat(30):'코드리뷰어',task=long?'긴작업이름'.repeat(12):'코드 확인';
  const messages=[{id:'u1',role:'user',content:'검토해 줘',createdAt:1},{id:'delegate-one@s1',role:'tool',content:'',createdAt:2,tool:{icon:'🤝',label:helper+' · '+task+'\n\n검토 결과입니다.',state:'done'}},{id:'delegate-two@s1',role:'tool',content:'',createdAt:3,tool:{icon:'🤝',label:'리서처 · 근거 확인',state:'running'}},{id:'delegate-one~child',role:'tool',content:'',createdAt:4,tool:{icon:'🔧',label:'Read(index.html)',state:'done'}}];
  for(const msg of [{type:'history',messages},{type:'streamStart',streamId:'s1',messageId:'a1'}])await browser.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(msg)}}))`);
  await waitFor("document.querySelector('.hps-delegation-toggle')?.textContent==='도우미 2명 · 1명 끝남'",'actual App roll-up',context);
  assert.equal(await browser.evaluate("document.querySelector('.hps-delegation-toggle')?.textContent"),'도우미 2명 · 1명 끝남','actual App roll-up');
  assert.equal(await browser.evaluate("document.querySelectorAll('.hps-delegation-panel').length"),0);
  await browser.evaluate(`(()=>{
    const delays=${JSON.stringify(delays)};
    const replay=new WeakSet();
    for(const type of ['click','keydown']) document.addEventListener(type,e=>{
      if(replay.has(e))return;
      const delay=type==='keydown'&&e.key==='Escape'?delays.close:
        e.target.closest('.hps-delegation-toggle')?delays.panel:
        e.target.closest('.hps-delegation-summary')?delays.result:
        e.target.closest('.hps-delegation-stop')?delays.stop:0;
      if(!delay)return;
      e.preventDefault();e.stopImmediatePropagation();
      const target=e.target;
      setTimeout(()=>{const event=type==='keydown'?new KeyboardEvent(type,{key:e.key,bubbles:true,cancelable:true}):new MouseEvent(type,{bubbles:true,cancelable:true});replay.add(event);target.dispatchEvent(event);},delay);
    },true);
  })()`);
  await browser.evaluate("document.querySelector('.hps-delegation-toggle').focus();document.querySelector('.hps-delegation-toggle').click()");
  await waitFor("document.querySelector('.hps-delegation-panel')?.open && document.querySelectorAll('.hps-delegation-panel .hps-delegation').length===2 && document.activeElement?.hasAttribute('data-delegation-close')",'open helper panel and close-button focus',context);
  await browser.evaluate("document.querySelector('.hps-delegation-summary').click()");
  const {panel:m}=await waitFor("document.querySelector('.hps-delegation[open] .hps-delegation-result')?.textContent==='검토 결과입니다.'",'expanded helper result',context);
  assert.ok(m?.open);assert.equal(m.rows,2);assert.ok(m.body.includes(helper)&&m.body.includes(task)&&m.body.includes('검토 결과입니다.')&&m.body.includes('결과 보기'));assert.ok(m.left>=0&&m.right<=width+.5);assert.equal(m.overflow,false,'dialog no horizontal overflow');assert.equal(m.pageOverflow,false);assert.equal(m.focused,'닫기');assert.ok(parseFloat(m.font)>=14);for(const b of m.buttons)assert.ok(b.height>=44&&b.width>=44,JSON.stringify(b));if(width===320){assert.equal(m.width,320);assert.ok(Math.abs(m.bottom-900)<1,'320px bottom sheet');}
  const luminance=color=>{const rgb=color.match(/[\d.]+/g).slice(0,3).map(Number).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4});return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722};
  const luminances=[luminance(m.foreground),luminance(m.background)].sort((a,b)=>b-a);assert.ok((luminances[0]+.05)/(luminances[1]+.05)>=4.5,'purpose text contrast >=4.5:1');

  const ring=await browser.focusVisibleStyle('[data-delegation-close]');assert.equal(ring['outline-width'],'2px');
  if(process.env.DELEGATION_SCREENSHOTS){mkdirSync(process.env.DELEGATION_SCREENSHOTS,{recursive:true});const png=await browser.send('Page.captureScreenshot',{format:'png'});writeFileSync(`${process.env.DELEGATION_SCREENSHOTS}/${seat}-${theme.kind}-${width}-${long?'long':'normal'}.png`,Buffer.from(png.data,'base64'));}
  await browser.evaluate("document.querySelector('.hps-delegation-stop').click();document.querySelector('.hps-delegation-stop').click()");
  await waitFor("document.querySelector('.hps-delegation-stop')?.textContent==='멈추는 중…' && messages.some(m=>m.type==='stopDelegations'&&m.streamId==='s1')",'pending stop request',context);
  const sent=await browser.evaluate("messages.filter(m=>m.type==='stopDelegations').map(m=>m.streamId)");assert.deepEqual(sent,['s1']);
  stopLabels.push(await browser.evaluate("document.querySelector('.hps-delegation-stop').textContent"));
  assert.equal(stopLabels.at(-1),'멈추는 중…');
  for(const state of ['unconfirmed','confirmed']){
   await browser.evaluate(`setTimeout(()=>window.dispatchEvent(new MessageEvent('message',{data:{type:'delegationStopState',streamId:'s1',state:'${state}'}})),${delays.stop??0})`);
   await waitFor(`document.querySelector('.hps-delegation-stop')?.textContent===${JSON.stringify(state==='confirmed'?'멈춤 확인':'멈춤 확인 안 됨')}`,`stop ${state}`,context);
   stopLabels.push(await browser.evaluate("document.querySelector('.hps-delegation-stop').textContent"));assert.equal(stopLabels.at(-1),state==='confirmed'?'멈춤 확인':'멈춤 확인 안 됨');
  }

  await browser.evaluate("window.dispatchEvent(new MessageEvent('message',{data:{type:'delegationStopState',streamId:'foreign',state:'pending'}}))");await waitFor("document.querySelector('.hps-delegation-stop')?.textContent==='멈춤 확인'",'foreign stop ignored',context);assert.equal(await browser.evaluate("document.querySelector('.hps-delegation-stop').textContent"),'멈춤 확인');
  if(width===800&&long){
   await browser.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:{type:'config',config:${JSON.stringify({...config,textSize:'xlarge'})}}}))`);await waitFor("document.querySelector('.hps-shell')?.dataset.textSize==='xlarge' && getComputedStyle(document.querySelector('.hps-delegation-panel h2')).fontSize==='18px'",'xlarge helper text',context);
   assert.equal(await browser.evaluate("getComputedStyle(document.querySelector('.hps-delegation-panel h2')).fontSize"),'18px');
   await browser.send('Emulation.setEmulatedMedia',{features:[{name:'forced-colors',value:'active'}]});
   await waitFor("matchMedia('(forced-colors: active)').matches",'forced colors applied',context);
   const fc=await browser.focusVisibleStyle('[data-delegation-close]');assert.equal(fc['outline-width'],'2px');
  }
  await browser.evaluate("document.querySelector('.hps-delegation-panel').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
  await waitFor("document.querySelectorAll('.hps-delegation-panel').length===0 && document.activeElement?.className==='hps-delegation-toggle'",'helper panel closing and focus returning after Escape',context);
  assert.equal(await browser.evaluate("document.querySelectorAll('.hps-delegation-panel').length"),0);
  assert.equal(await browser.evaluate("document.activeElement?.className"),'hps-delegation-toggle');
  const moved={...config,activity:{...config.activity,id:'other',name:'다른 작업'}};
  await browser.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:{type:'config',config:${JSON.stringify(moved)}}}))`);
  await waitFor(`document.querySelector('[aria-label="현재 활동"]')?.textContent.includes('다른 작업') && !document.querySelector('.hps-shell').dataset.textSize`,'changed activity and reset text size',context);
  await browser.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:{type:'history',messages:${JSON.stringify(messages)}}}))`);
  await waitFor("!!document.querySelector('.hps-delegation-toggle')",'history in the new activity',context);
  // Deliver the old activity's answer after the new activity is on screen.
  await browser.evaluate("window.dispatchEvent(new MessageEvent('message',{data:{type:'delegationStopState',streamId:'s1',state:'confirmed'}}))");
  await waitFor("!!document.querySelector('.hps-delegation-toggle') && !document.querySelector('.hps-delegation-stop')",'stale stop response ignored in the new activity',context);
  await browser.evaluate("document.querySelector('.hps-delegation-toggle').focus();document.querySelector('.hps-delegation-toggle').click()");
  await waitFor("document.querySelector('.hps-delegation-panel')?.open && document.querySelectorAll('.hps-delegation-panel .hps-delegation').length===2 && document.activeElement?.hasAttribute('data-delegation-close')",'new activity helper panel',context);
  assert.equal(await browser.evaluate("document.querySelectorAll('.hps-delegation-stop').length"),0,'old stop confirmation cannot enter another activity');
  cases++;
  assert.deepEqual(await browser.evaluate("messages.filter(m=>m.type==='stopDelegations').map(m=>m.streamId)"),['s1'],'no duplicate stop request after all delayed updates');
  return {panel:m,sent,stopLabels};
 }
 async function test_tc_1152_delayed_panel_and_results_settle(){
  const {panel}=await runCase('personal','Light+',320,false,{panel:400,result:100,close:100});
  assert.equal(panel.open,true);assert.equal(panel.rows,2);assert.equal(panel.focused,'닫기');
  assert.equal(panel.overflow,false);assert.equal(panel.pageOverflow,false);
 }
 async function test_tc_1153_delayed_stop_updates_keep_one_request(){
  const {sent,stopLabels}=await runCase('personal','Light+',320,false,{stop:100});
  assert.deepEqual(sent,['s1']);
  assert.deepEqual(stopLabels,['멈추는 중…','멈춤 확인 안 됨','멈춤 확인']);
 }
try{
 for(const test of [test_tc_1152_delayed_panel_and_results_settle,test_tc_1153_delayed_stop_updates_keep_one_request]){
  await test();console.log(`PASS ${test.name}`);
 }
 for(const seat of ['personal','classroom'])for(const themeName of ['Dark+','Light+'])for(const width of [320,800,1420])for(const long of [false,true]){
  await runCase(seat,themeName,width,long);
 }

 console.log(`PASS delegation actual App: ${cases} seat/theme/width/long-name cases; roll-up, results, counts, stop request once and pending/unknown/confirmed, 44px targets, contrast, focus/return and 320px bottom sheet`);
}finally{await browser.close();}

}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(error=>{console.error(error);process.exitCode=1;});
