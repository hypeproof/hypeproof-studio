import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdirSync,writeFileSync} from 'node:fs';
import {findChromium,launch} from './lib/headless-chromium.mjs';
import {THEMES,KIND_CLASS} from './lib/vscode-default-themes.mjs';
import {sdkToolToActionRequest} from '../src/sdkCoachHelpers.ts';
import {describeCommandForApproval,shellApprovalFor} from '../src/shellPolicy.ts';
import {commandApprovalPurposeFor,commandApprovalReasonFor} from '../src/commandApprovalPrompt.ts';
// The prompt exactly as resolveActionApproval builds it from the SDK request (description is `Bash: <command>`).
const REASON='지금까지 쓴 내용을 확인용 페이지로 묶을게요',NOT_KNOWN='왜 필요한지 알려주지 않았어요',REFUSAL='거절하면 여기서 멈추고 다시 물어요';
const hostPrompt=(id,command,description)=>{const req=sdkToolToActionRequest({toolName:'Bash',input:{command,description}});const {destructive}=shellApprovalFor(req.payload.command,req.destructive===true);const reason=commandApprovalReasonFor(req.payload);return {id,purpose:commandApprovalPurposeFor(req.payload,destructive),command:describeCommandForApproval(req.payload.command),destructive,rememberAllowed:!destructive,...(reason?{reason}:{})};};
// The card's lines must sit inside the dialog and wrap, never clip: the reason line, the refusal sentence and the details summary.
const LINES=`(()=>{const d=document.querySelector('.hps-command-approval'),dr=d.getBoundingClientRect(),q=s=>d.querySelector(s),pick=e=>{if(!e)return null;const r=e.getBoundingClientRect();return {text:e.textContent,inside:r.left>=dr.left-.5&&r.right<=dr.right+.5&&r.width>0&&r.height>0,clipped:e.scrollWidth>e.clientWidth+1||e.scrollHeight>e.clientHeight+1}};return {reason:pick(q('[data-command-reason]')),refusal:pick(q('[data-command-refusal]')),summary:pick(q('summary')),open:q('details').open,preShown:q('pre').checkVisibility(),focused:document.activeElement?.textContent}})()`;
const lineChecks=(l,reason,label)=>{assert.equal(l.reason.text,reason,`${label}: reason line`);assert.equal(l.refusal.text,REFUSAL,`${label}: refusal sentence`);for(const k of ['reason','refusal','summary'])assert.ok(l[k].inside&&!l[k].clipped,`${label}: ${k} not clipped ${JSON.stringify(l[k])}`);};
// After focus lands on the initial button: the purpose stays within two lines and the first line of the command is on screen.
const START=`(()=>{const d=document.querySelector('.hps-command-approval'),h=d.querySelector('h2'),p=d.querySelector('pre'),hr=h.getBoundingClientRect(),pr=p.getBoundingClientRect(),lh=parseFloat(getComputedStyle(h).lineHeight)||parseFloat(getComputedStyle(h).fontSize)*1.5,line=parseFloat(getComputedStyle(p).lineHeight)||parseFloat(getComputedStyle(p).fontSize)*1.5,dr=d.getBoundingClientRect();return {headingLines:Math.round(hr.height/lh),heading:h.textContent,preTop:pr.top,firstLineBottom:pr.top+line,dialogTop:dr.top,dialogBottom:dr.bottom,innerHeight,preScrollTop:p.scrollTop,preScrollLeft:p.scrollLeft,focused:document.activeElement?.textContent}})()`;
const startVisible=(v,label)=>{assert.ok(v.headingLines<=2,`${label}: purpose within two lines (${v.headingLines})`);assert.ok(!/Bash|rm -rf/.test(v.heading),`${label}: heading never repeats the tool or command`);assert.ok(v.preTop>=Math.max(0,v.dialogTop)-.5&&v.firstLineBottom<=Math.min(v.innerHeight,v.dialogBottom)+.5,`${label}: first command line in view with focus on ${v.focused} ${JSON.stringify(v)}`);assert.equal(v.preScrollTop,0);assert.equal(v.preScrollLeft,0);};
const bin=findChromium();if(!bin){if(process.env.FOCUS_REQUIRE_BROWSER==='1')throw Error('Browser required');console.log('NOT RUN command approval layout');process.exit(0);}
const built=await build({entryPoints:['webview-ui/src/main.tsx'],bundle:true,write:false,outdir:'out',format:'iife',platform:'browser',loader:{'.svg':'dataurl','.png':'dataurl'}});
const css=built.outputFiles.find(f=>f.path.endsWith('.css')).text,js=built.outputFiles.find(f=>f.path.endsWith('.js')).text;
// TC-1251
const browser=await launch(bin);let cases=0;
try{
 for(const seat of ['personal','classroom'])for(const themeName of ['Dark+','Light+'])for(const width of [320,800,1420])for(const destructive of [false,true]){
  const theme=THEMES[themeName],dark=theme.kind==='dark';const vars=Object.entries(theme).filter(([k,v])=>!['kind','file'].includes(k)&&v!==null).map(([k,v])=>`--vscode-${k.replaceAll('.','-')}:${v}`).join(';');
  await browser.send('Page.navigate',{url:'about:blank'});
  await browser.load(`<!doctype html><html class="${KIND_CLASS[theme.kind]}" style="${vars};--vscode-editor-foreground:${theme.foreground};--vscode-errorForeground:${dark?'#f48771':'#a1260d'};--vscode-editor-font-family:monospace"><head><style>${css}</style></head><body class="${KIND_CLASS[theme.kind]}"><div id="root"></div><script>window.errors=[];window.addEventListener("error",e=>errors.push(e.message));window.messages=[];window.acquireVsCodeApi=()=>({postMessage:m=>messages.push(m),getState(){},setState(){}});${js.replaceAll('</script','<\\/script')}</script></body></html>`,{width,height:900,dark,appReady:true});
  const config={proxyUrl:'http://controlled.invalid/v1',model:'sonnet',hasToken:true,coach:{name:'코치',personality:'',configured:true},activity:{id:'activity',name:'작업',kind:seat,workspace:'/synthetic',verified:true},taskWorkspace:seat==='personal'?{scope:'s',revision:1,tasks:[{id:'task',title:'작업',createdAt:1,updatedAt:1,messageCount:0}],activeTaskId:'task',sourceSelection:null}:undefined,profile:{profile_id:'synthetic',activity_kind:seat,observation:null,lesson:null,rehearsal:null,welcome:{greeting_md:'안녕하세요'},model_selection:null,ux:{coach:{naming_mode:'fixed',fallback_name:'코치'},suggestions:{initial:[],follow_up:[]},hints:{short_input:{enabled:false},roll_input_button:{enabled:false}},retry_button:{enabled:false}}},textSize:'base'};
  await browser.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:{type:'config',config:${JSON.stringify(config)}}}))`);
  const prompt=hostPrompt('request',destructive?'rm -rf ./build/'+'very_long_directory_name/'.repeat(40)+' ~/project-backup':'echo '+'long_argument_'.repeat(90)+'\nls -la',destructive?undefined:REASON);assert.equal(prompt.destructive,destructive);
  await browser.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:{type:'commandApprovalPrompt',prompt:${JSON.stringify(prompt)}}}))`);
  await new Promise(r=>setTimeout(r,200));
  const m=await browser.evaluate(`(()=>{const d=document.querySelector('.hps-command-approval');if(!d)return null;const r=d.getBoundingClientRect(),p=d.querySelector('pre');return {open:d.open,left:r.left,right:r.right,width:r.width,purpose:getComputedStyle(d.querySelector('h2')).fontSize,font:getComputedStyle(p).fontFamily,overflow:getComputedStyle(p).overflowX,scroll:p.scrollWidth>p.clientWidth,command:p.textContent,focused:document.activeElement?.textContent,buttons:[...d.querySelectorAll('button')].map(b=>({label:b.textContent,height:b.getBoundingClientRect().height,width:b.getBoundingClientRect().width})),foreground:getComputedStyle(d.querySelector('h2')).color,background:getComputedStyle(d).backgroundColor,border:getComputedStyle(d).borderTopColor,warning:!!d.querySelector('.hps-command-warning'),pageOverflow:document.documentElement.scrollWidth>innerWidth}})()`);
  if(!m?.open)console.log(await browser.evaluate('({errors,body:document.body.innerText, messages})'));
  assert.ok(m?.open,`${seat}/${themeName}/${width}: actual App opens modal`);assert.equal(m.purpose,'16px');assert.ok(m.font.includes('monospace'));assert.ok(!['auto','scroll'].includes(m.overflow),'the command never scrolls sideways');assert.equal(m.scroll,false,'the whole command wraps inside the dialog');assert.equal(m.command,'$ '+prompt.command);assert.ok(m.left>=0&&m.right<=width+.5);assert.equal(m.pageOverflow,false);assert.equal(m.focused,'거절');assert.equal(m.buttons.length,destructive?2:3);assert.equal(m.warning,destructive);for(const b of m.buttons)assert.ok(b.height>=44&&b.width>=44,JSON.stringify(b));
  // The command starts collapsed: its pre is hidden, the reason and refusal lines are whole, focus is on 거절.
  const label=`${seat}/${themeName}/${width}/${destructive}`,lines=await browser.evaluate(LINES);assert.equal(lines.open,false,`${label}: collapsed by default`);assert.equal(lines.preShown,false,`${label}: pre hidden while collapsed`);assert.equal(lines.focused,'거절');lineChecks(lines,destructive?NOT_KNOWN:REASON,label);
  for(const variant of [{purpose:'outward',rememberAllowed:false,outward:{destinations:['https://example.test/'+'p'.repeat(60)],remembers:true},reason:REASON},{purpose:'unrecognized',command:'{"raw":true}',rememberAllowed:false,reason:undefined}]){
   await browser.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:{type:'commandApprovalPrompt',prompt:${JSON.stringify({...prompt,id:'variant-'+variant.purpose,...variant})}}}))`);await new Promise(r=>setTimeout(r,200));
   lineChecks(await browser.evaluate(LINES),variant.reason??NOT_KNOWN,`${label}/${variant.purpose}`);
  }
  await browser.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:{type:'commandApprovalPrompt',prompt:${JSON.stringify(prompt)}}}))`);await new Promise(r=>setTimeout(r,200));
  assert.equal((await browser.evaluate(LINES)).open,false,`${label}: a new card opens collapsed`);
  await browser.evaluate(`document.querySelector('.hps-command-approval summary').click()`);await new Promise(r=>setTimeout(r,100));
  assert.equal((await browser.evaluate(LINES)).preShown,true,`${label}: one click shows the command`);
  startVisible(await browser.evaluate(START),label);
  const luminance=color=>{const rgb=color.match(/[\d.]+/g).slice(0,3).map(Number).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4});return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722};
  const luminances=[luminance(m.foreground),luminance(m.background)].sort((a,b)=>b-a);assert.ok((luminances[0]+.05)/(luminances[1]+.05)>=4.5,'purpose text contrast >=4.5:1');
  if(destructive)assert.equal(m.border,dark?'rgb(244, 135, 113)':'rgb(161, 38, 13)');
  const ring=await browser.focusVisibleStyle('[data-command-deny]');assert.equal(ring['outline-width'],'2px');
  const codeRing=await browser.focusVisibleStyle('.hps-command-code');assert.equal(codeRing['outline-width'],'2px');assert.equal(codeRing['outline-offset'],'-2px','scrollable command keeps the focus ring inside');
  if(width===320&&destructive){
   // A tall destructive command (a heredoc) scrolls inside its own block; focus on 거절 does not push its first line off screen.
   const tall=hostPrompt('tall','rm -rf ./generated && cat <<EOF > notes.txt\n'+Array.from({length:60},(_,i)=>`line ${i} `+'x'.repeat(30)).join('\n')+'\nEOF');
   await browser.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:{type:'commandApprovalPrompt',prompt:${JSON.stringify(tall)}}}))`);await new Promise(r=>setTimeout(r,200));
   assert.deepEqual([(await browser.evaluate(LINES)).open,(await browser.evaluate(START)).focused],[false,'거절'],'the tall card opens collapsed with focus on 거절');
   await browser.evaluate(`document.querySelector('.hps-command-approval summary').click()`);await new Promise(r=>setTimeout(r,100));
   const t=await browser.evaluate(START);startVisible(t,`${seat}/${themeName}/320/tall`);
   if(process.env.COMMAND_SCREENSHOTS){mkdirSync(process.env.COMMAND_SCREENSHOTS,{recursive:true});const png=await browser.send('Page.captureScreenshot',{format:'png'});writeFileSync(`${process.env.COMMAND_SCREENSHOTS}/${seat}-${theme.kind}-320-destructive-tall.png`,Buffer.from(png.data,'base64'));}
   await browser.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:{type:'commandApprovalPrompt',prompt:${JSON.stringify(prompt)}}}))`);await new Promise(r=>setTimeout(r,200));
  }
  if(process.env.COMMAND_SCREENSHOTS){mkdirSync(process.env.COMMAND_SCREENSHOTS,{recursive:true});const png=await browser.send('Page.captureScreenshot',{format:'png'});writeFileSync(`${process.env.COMMAND_SCREENSHOTS}/${seat}-${theme.kind}-${width}-${destructive?'destructive':'normal'}.png`,Buffer.from(png.data,'base64'));}
  if(width===800&&destructive){
   await browser.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:{type:'config',config:${JSON.stringify({...config,textSize:'xlarge'})}}}))`);await new Promise(r=>setTimeout(r,50));
   assert.equal(await browser.evaluate("getComputedStyle(document.querySelector('.hps-command-approval h2')).fontSize"),'20px');
   assert.equal(await browser.evaluate("getComputedStyle(document.querySelector('.hps-command-approval pre')).fontSize"),'18px');
   await browser.send('Emulation.setEmulatedMedia',{features:[{name:'forced-colors',value:'active'}]});
   const fc=await browser.evaluate("(()=>{const e=document.createElement('i');e.style.color='CanvasText';document.body.append(e);const color=getComputedStyle(e).color;e.remove();return {color,border:getComputedStyle(document.querySelector('.hps-command-approval')).borderTopColor,warning:getComputedStyle(document.querySelector('.hps-command-warning')).color}})()");assert.equal(fc.border,fc.color);assert.equal(fc.warning,fc.color);
  }
  await browser.evaluate(`document.querySelector('.hps-command-approval').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);await new Promise(r=>setTimeout(r,220));assert.deepEqual(await browser.evaluate("messages.filter(m=>m.type==='commandApprovalAnswer').map(m=>({id:m.id,choice:m.choice}))"),[{id:'request',choice:'deny'}]);cases++;
 }
 console.log(`PASS command approval actual App: ${cases} seat/theme/width/destructive cases from the real SDK request shape; fixed two-line purpose, command start visible with initial focus (incl. tall destructive), 16px purpose, full monospace horizontal scroll, default focus, Esc, 44px buttons, red border, 320px containment, xlarge and forced colours`);
}finally{await browser.close();}
