// Real main.tsx -> App -> TaskWorkspaceFrame -> ChatPanel portal, with existing synthetic tasks.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { findChromium, launch } from './lib/headless-chromium.mjs';
import { THEMES } from './lib/vscode-default-themes.mjs';
import { chatConfig } from './sx-screen-fixtures.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) throw Error('Chromium required');
  console.log('NOT RUN workspace compact browser: no Chromium');
  process.exit(0);
}
const dir = fileURLToPath(new URL('../webview-ui/', import.meta.url));
const app = await build({ entryPoints: [dir + 'src/main.tsx'], bundle: true, platform: 'browser', format: 'iife', outdir: 'compact-assets', write: false, loader: { '.svg': 'dataurl' }, logLevel: 'silent' });
const css = app.outputFiles.find(f => f.path.endsWith('.css')).text;
const script = app.outputFiles.find(f => f.path.endsWith('.js')).text;
// Always capture the requested visual evidence; hosts can collect it from their artifact directory.
const evidence = process.env.HPS_SHOT_DIR || fileURLToPath(new URL('./.test-artifacts/workspace-compact/', import.meta.url));
mkdirSync(evidence, { recursive: true });
const b = await launch(bin);
const settle = () => new Promise(r => setTimeout(r, 150));
const send = async data => { await b.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(data)}}))`); await settle(); };
const resize = async width => { await b.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false }); await settle(); };
const press = async (key = 'Enter') => {
  const code = key === ' ' ? 'Space' : key, vk = {Enter:13,Tab:9,' ':32}[key];
  await b.send('Input.dispatchKeyEvent', {type:'keyDown',key,code,windowsVirtualKeyCode:vk,...(key==='Enter'?{text:'\r'}:key===' '?{text:' '}:{})});
  await b.send('Input.dispatchKeyEvent', {type:'keyUp',key,code,windowsVirtualKeyCode:vk});
  await settle();
};
const shot = async name => {
  const { data } = await b.send('Page.captureScreenshot', { format:'png' });
  assert.ok(data.length > 100, 'browser captured an image');
  writeFileSync(join(evidence, `${name}.png`), Buffer.from(data,'base64'));
};
async function load(width, {dark = true, title = '가나다라마바사아자차', saved = false, activity = null} = {}) {
  const vars = Object.entries(THEMES[dark ? 'Dark+' : 'Light+']).filter(([k,v])=>typeof v==='string'&&!['kind','file'].includes(k)).map(([k,v])=>`--vscode-${k.replaceAll('.','-')}:${v}`).join(';');
  const state = saved ? {panelSizes:{'compact-existing':{rail:288}}} : {};
  await b.load(`<html lang="ko" style="${vars}"><style>${css}</style><body class="vscode-${dark?'dark':'light'}"><div id="root"></div><script>window.saved=${JSON.stringify(state)};window.posted=[];window.acquireVsCodeApi=()=>({postMessage:m=>posted.push(m),getState:()=>saved,setState:s=>{window.saved=s}})</script><script>${script}</script></body></html>`, {width,height:900,dark,appReady:true});
  const workspace = {scope:'compact-existing',revision:1,activeTaskId:'a',sourceSelection:null,tasks:[{id:'a',title,createdAt:1,updatedAt:2,messageCount:2}]};
  await send({type:'config',config:chatConfig(3,{activity:activity??{...chatConfig().activity,kind:'personal'},profile:{...chatConfig().profile,lesson:null},taskWorkspace:workspace,learnerSeatLabel:'학습자 확인 모드',memoryState:{folder:'.hypeproof/memory/'}})});
  await send({type:'history',messages:[{id:'existing-user',role:'user',content:'발표를 준비해요',timestamp:1},{id:'existing-answer',role:'assistant',content:'발표 내용을 정리해요.',timestamp:2}]});
}
const rail = () => b.evaluate(`(()=>{const e=document.querySelector('.tw-rail'),r=e.getBoundingClientRect(),m=document.querySelector('.tw-main').getBoundingClientRect(),w=document.querySelector('.tw-workspace').getBoundingClientRect(),t=document.querySelector('.tw-rail-toggle');return {visible:r.width>0&&r.height>0,width:r.width,reserved:m.left-w.left,expanded:t.getAttribute('aria-expanded'),outside:!t.closest('.tw-heading'),toggleVisible:t.getBoundingClientRect().width>0,splitter:!!document.querySelector('.tw-splitter-rail')}})()`);
async function assertCollapsed() {
  const r = await rail();
  assert.equal(r.visible,false,JSON.stringify(r));
  assert.equal(r.reserved,0,'collapsed rail reserves no conversation width');
  assert.equal(r.expanded,'false');
  assert.equal(r.splitter,false,'hidden rail leaves no focusable splitter');
  assert.ok(r.outside && r.toggleVisible,'toggle remains visible outside the header');
}
async function focusToggleByTab() {
  await b.evaluate(`document.activeElement.blur();document.body.tabIndex=-1;document.body.focus();document.body.removeAttribute('tabindex')`);
  for (let i=0;i<80;i++) {
    await press('Tab');
    if (await b.evaluate(`document.activeElement.matches('.tw-rail-toggle')`)) return;
  }
  assert.fail('keyboard never reaches the rail toggle');
}
// TC-1290
async function test_tc_1290_collapses_sidebar_under_900px_and_toggle_collapses_wide_rail() {
  // At 900px the toggle itself collapses and reopens the rail (manual collapse above the breakpoint).
  await load(900);
  assert.ok((await rail()).visible);
  await b.evaluate(`document.querySelector('.tw-rail-toggle').click()`); await settle();
  await assertCollapsed();
  await b.evaluate(`document.querySelector('.tw-rail-toggle').click()`); await settle();
  assert.ok((await rail()).visible && (await rail()).expanded === 'true');
  // collapses sidebar under 900px: initial boundary, saved widths and crossing the boundary.
  for (const saved of [false,true]) {
    await load(900,{saved});
    let r = await rail();
    assert.ok(r.visible && r.reserved > 0);
    assert.equal(r.width,saved?288:204);
    assert.equal(r.expanded,'true');
    await resize(899);
    await assertCollapsed();
    await load(899,{saved});
    await assertCollapsed();
  }
  // A deliberately opened narrow rail must also close on a subsequent wide -> narrow crossing.
  await focusToggleByTab(); await press();
  assert.ok((await rail()).visible);
  await resize(900); await resize(899); await assertCollapsed();
}
// TC-1291
async function test_tc_1291_800px_collapsed_rail_toggle_opens_204px_list() {
  await load(800);
  await assertCollapsed();
  await focusToggleByTab(); await press();
  assert.ok((await rail()).visible);
  assert.equal((await rail()).width,204,'the opened list is 204px wide');
  assert.equal((await rail()).expanded,'true');
  assert.ok(await b.evaluate(`document.activeElement.matches('.tw-rail-toggle')`));
  await press(' '); await assertCollapsed();
  await press();
  assert.ok((await rail()).visible,'the same control reopens the list');
  const point = await b.evaluate(`(()=>{const e=document.querySelector('.tw-rail-toggle'),r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return {x,y,hit:e.contains(document.elementFromPoint(x,y))}})()`);
  assert.ok(point.hit,'the rail splitter does not cover the toggle');
  for (const type of ['mousePressed','mouseReleased']) await b.send('Input.dispatchMouseEvent',{type,x:point.x,y:point.y,button:'left',buttons:type==='mousePressed'?1:0,clickCount:1});
  await settle(); await assertCollapsed();
}
async function headerGeometry(title) {
  const g = await b.evaluate(`(()=>{
    const h=document.querySelector('.tw-heading'),title=h.querySelector('.tw-title-button'),dot=h.querySelector('.hps-run-state'),menu=h.querySelector('.tw-chat-menu-toggle');
    const visible=e=>{if(!e)return false;const r=e.getBoundingClientRect();for(let n=e;n&&n!==h.parentElement;n=n.parentElement){const s=getComputedStyle(n);if(s.display==='none'||s.visibility==='hidden'||s.clipPath.includes('inset(50%'))return false;}return r.width>0&&r.height>0;};
    const rect=e=>{const r=e.getBoundingClientRect();return {l:r.left,r:r.right,t:r.top,b:r.bottom,w:r.width,h:r.height}};
    const node=[...title.childNodes].find(n=>n.nodeType===3);const range=document.createRange();range.setStart(node,0);range.setEnd(node,Math.min(node.length,8));const prefix=range.getBoundingClientRect();const tr=title.getBoundingClientRect();
    const ctx=document.createElement('canvas').getContext('2d');ctx.font=getComputedStyle(title).font;const ellipsis=title.scrollWidth>title.clientWidth?ctx.measureText('…').width:0;
    let unclipped=prefix.width>0&&prefix.height>0&&prefix.left>=tr.left&&prefix.right<=tr.right-ellipsis;
    for(let n=title;n&&n!==h.parentElement;n=n.parentElement){const s=getComputedStyle(n),r=n.getBoundingClientRect();if(s.overflowX!=='visible')unclipped=unclipped&&prefix.left>=r.left&&prefix.right<=r.right;}
    const texts=[];const walker=document.createTreeWalker(h,NodeFilter.SHOW_TEXT);while(walker.nextNode()){const n=walker.currentNode;if(n.textContent.trim()&&visible(n.parentElement))texts.push(n.textContent.trim());}
    return {text:title.textContent,prefixWhole:unclipped,title:rect(title),dot:rect(dot),menu:rect(menu),overflowGlyph:visible(menu.querySelector('svg[data-icon=dots]')),dots:[...h.querySelectorAll('.hps-run-state')].filter(visible).length,texts,buttons:[...h.querySelectorAll('button')].filter(visible).map(e=>e.className),seatVisible:visible(h.querySelector('[data-testid=learner-seat]')),memoryVisible:visible(h.querySelector('[data-testid=memory-state-header]')),dotLabelHidden:!visible(dot.querySelector('.hps-run-state-label')),iconHidden:!visible(dot.querySelector('svg')),dotPaint:getComputedStyle(dot,'::before').backgroundColor,dotRadius:getComputedStyle(dot,'::before').borderRadius};
  })()`);
  assert.ok(g.text.startsWith(title));
  assert.ok(g.prefixWhole,`${title}: first min(length,8) characters are not clipped`);
  assert.equal(g.dots,1);
  assert.ok(g.dotLabelHidden && g.iconHidden,'status renders as a dot with an accessible label');
  assert.notEqual(g.dotPaint,'rgba(0, 0, 0, 0)');
  assert.equal(g.dotRadius,'50%');
  assert.equal(g.seatVisible,false); assert.equal(g.memoryVisible,false);
  assert.deepEqual(g.texts,[title],'title is the only visible header text');
  assert.ok(g.overflowGlyph,'the overflow control shows the dots icon');
  assert.equal(g.buttons.length,2,'only title and overflow controls in compact header');
  for (const r of [g.title,g.dot,g.menu]) assert.ok(r.w>0&&r.h>0&&r.l>=0&&r.r<=760&&r.t>=0&&r.b<=900,JSON.stringify(g));
  assert.ok(g.title.r<=g.dot.l&&g.dot.r<=g.menu.l,'title, dot and menu do not overlap');
  return g;
}
// TC-1292
async function test_tc_1292_760px_header_shows_title_one_dot_and_overflow_only() {
  await load(760);
  await headerGeometry('가나다라마바사아자차');
  await b.evaluate(`document.querySelector('.tw-chat-menu-toggle').focus()`); await press();
  assert.ok(await b.evaluate(`(()=>{const e=document.querySelector('.tw-chat-menu-panel');return !!e&&e.getBoundingClientRect().width>0&&e.contains(document.activeElement)&&e.innerText.includes('설정')})()`));
}
const trialActivity = { id: 'activity-trial', name: '합성 체험', kind: 'trial', workspace: '/synthetic/trial', verified: true, trial: { state: 'active', ends_at: new Date(Date.now() + 3 * 3600_000).toISOString(), request_limit: 40, requests_used: 37 } };
const classActivity = { id: 'activity-class', name: '합성 수업', kind: 'classroom', workspace: '/synthetic/class', verified: true };
// TC-1293
async function test_tc_1293_compact_header_keeps_trial_count_class_kind_and_materials_button() {
  await load(390,{activity:trialActivity});
  const t = await b.evaluate(`(()=>{const h=document.querySelector('.tw-heading'),l=h.querySelector('.hps-trial-left'),r=l.getBoundingClientRect(),c=[...h.querySelectorAll('h1,.hps-trial-left,.tw-sources-toggle,.tw-chat-menu-toggle')].map(e=>e.getBoundingClientRect()).map(q=>Math.round(q.top+q.height/2));return {text:l.innerText,clipped:l.scrollWidth>l.clientWidth+1,shown:r.width>0,tops:c,n:c.length,inside:[...h.querySelectorAll('.tw-sources-toggle')].length,page:document.documentElement.scrollWidth>innerWidth}})()`);
  assert.deepEqual([t.text,t.clipped,t.shown,t.page],['AI 요청 3번 남음',false,true,false],JSON.stringify(t));
  assert.equal(t.n,4,'title, remaining count, 자료 and menu are all in the 390px header');
  assert.ok(Math.max(...t.tops)-Math.min(...t.tops)<=4,`one header line: ${t.tops}`);
  await load(390,{activity:classActivity});
  const k = await b.evaluate(`(()=>{const n=document.querySelector('.tw-heading .hps-activity-now'),kind=n.querySelector('.hps-activity-kind'),nm=n.querySelector('.hps-activity-name'),shown=e=>{const c=getComputedStyle(e);return e.getBoundingClientRect().width>1&&c.display!=='none'&&!c.clipPath.includes('inset(50%')};return {kind:kind.innerText,kindShown:shown(kind),clipped:n.scrollWidth>n.clientWidth+1,nameShown:shown(nm)}})()`);
  assert.deepEqual(k,{kind:'수업',kindShown:true,clipped:false,nameShown:false},JSON.stringify(k));
}
// TC-1294
async function test_tc_1294_wide_header_shows_trial_end_time_compact_header_does_not() {
  await load(390,{activity:trialActivity});
  const line = () => b.evaluate(`(()=>{const l=document.querySelector('.tw-heading .hps-trial-left');return {text:l.innerText,tag:l.tagName,controls:l.querySelectorAll('button,a').length}})()`);
  assert.deepEqual(await line(),{text:'AI 요청 3번 남음',tag:'SPAN',controls:0});
  await resize(760);
  assert.equal((await line()).text,'AI 요청 3번 남음','the 760px compact header has no end time');
  await resize(1280);
  const wide = await line();
  assert.match(wide.text,/^AI 요청 3번 남음 · .+까지$/,'positive control: a wide header shows the end time too');
  assert.equal(wide.controls,0,'the line stays passive, no button');
}
// TC-1296
async function test_tc_1296_760px_memory_line_and_800px_my_questions_follow_the_compact_header() {
  const many = Array.from({length:6},(_,i)=>[{id:`u${i}`,role:'user',content:`${i+1}번째 질문이에요`,timestamp:10+i*2},{id:`a${i}`,role:'assistant',content:'답이에요.',timestamp:11+i*2}]).flat();
  for (const width of [760,800]) {
    await load(width);
    await send({type:'history',messages:many});
    const h = await b.evaluate(`(()=>{const hd=document.querySelector('.tw-heading'),q=document.querySelector('.hps-myq-toggle'),m=hd.querySelector('[data-testid=memory-state-header] .hps-memory-now-state');const box=e=>!!e&&e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height>0;return {myq:box(q),memory:box(m),text:hd.innerText,seat:hd.innerText.includes('학습자 확인 모드')}})()`);
    assert.equal(h.memory,false,`${width}px: the AI memory line is not in the compact header`);
    assert.equal(h.myq,false,`${width}px: the 내 질문 button is not in the compact header`);
    assert.ok(!h.text.includes('AI 기억') && !h.text.includes('내 질문') && !h.seat,`${width}px: ${JSON.stringify(h.text)}`);
  }
  // Widened to 900px the same task shows them again, 44px and reachable by Enter.
  await resize(900);
  // The memory wrapper is display: contents (no box of its own), so measure the visible state it holds.
  const w = await b.evaluate(`(()=>{const q=document.querySelector('.tw-heading .hps-myq-toggle');const r=q?.getBoundingClientRect();const s=document.querySelector('.tw-heading [data-testid=memory-state-header] .hps-memory-now-state');const sr=s?.getBoundingClientRect();return {w:r?.width,h:r?.height,memory:!!s&&sr.width>0&&sr.height>0&&getComputedStyle(s).visibility!=='hidden'&&document.querySelector('.tw-heading').innerText.includes('AI 기억')}})()`);
  assert.ok(w.w>=44&&w.h>=44&&w.memory,JSON.stringify(w));
  await b.evaluate(`document.querySelector('.hps-myq-toggle').focus()`); await press();
  assert.ok(await b.evaluate(`!!document.querySelector('.hps-myq-panel')`),'Enter opens the 내 질문 list at 900px');
}
async function test_tc_1159_korean_title_geometry_and_visuals() {
  for (const dark of [false,true]) for (const title of ['가나다라마바사아자차','발표']) {
    await load(760,{dark,title});
    const name=`tc_1159-${dark?'dark':'light'}-${title.length}`;
    await headerGeometry(title); await shot(`${name}-collapsed-header`);
    await focusToggleByTab(); await press();
    assert.ok((await rail()).visible);
    await headerGeometry(title); await shot(`${name}-expanded-header`);
    await press(); await assertCollapsed();
    await headerGeometry(title); await shot(`${name}-collapsed-again`);
  }
}
try {
  for (const test of [test_tc_1290_collapses_sidebar_under_900px_and_toggle_collapses_wide_rail,test_tc_1291_800px_collapsed_rail_toggle_opens_204px_list,test_tc_1292_760px_header_shows_title_one_dot_and_overflow_only,test_tc_1293_compact_header_keeps_trial_count_class_kind_and_materials_button,test_tc_1294_wide_header_shows_trial_end_time_compact_header_does_not,test_tc_1296_760px_memory_line_and_800px_my_questions_follow_the_compact_header,test_tc_1159_korean_title_geometry_and_visuals]) {
    await test(); console.log(`PASS ${test.name}`);
  }
} finally { await b.close(); }
