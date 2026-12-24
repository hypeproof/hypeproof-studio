// Personal header regressions through the shipped App: task selection, composer requests,
// host replies, activity changes and viewport resizing. All data is synthetic.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { chatConfig } from './sx-screen-fixtures.mjs';
import { findChromium, launch } from './lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER === '1') throw Error('Chromium required');
  console.log('NOT RUN personal-header-browser: no Chromium');
  process.exit(0);
}
const root = fileURLToPath(new URL('../webview-ui/', import.meta.url));
const app = await build({ entryPoints: [root + 'src/main.tsx'], bundle: true, platform: 'browser', format: 'iife', outdir: 'header-assets', write: false, loader: { '.svg': 'dataurl' }, logLevel: 'silent' });
const css = app.outputFiles.find(f => f.path.endsWith('.css')).text;
const script = app.outputFiles.find(f => f.path.endsWith('.js')).text;
const browser = await launch(bin);
const waitFor = async (expression, description) => {
  const end = Date.now() + 5000;
  while (!await browser.evaluate(`!!(${expression})`)) {
    if (Date.now() > end) throw Error(`timed out: ${description}`);
    await new Promise(resolve => setTimeout(resolve, 20));
  }
};
const host = data => browser.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(data)}}))`);
const title = '나의 첫 번째 홈페이지 만들기';
const workspace = {
  scope: 'synthetic-header', revision: 1, activeTaskId: 'other', sourceSelection: null,
  tasks: [
    { id: 'saved', title, createdAt: 1, updatedAt: 1, messageCount: 2 },
    { id: 'other', title: '합성 작업', createdAt: 2, updatedAt: 2, messageCount: 0 },
  ],
};
const personal = { id: 'synthetic-personal', kind: 'personal', name: '합성 개인 활동', workspace: '/synthetic/personal', verified: true };
const config = (activity = personal, view = workspace) => chatConfig(3, {
  profile: { ...chatConfig().profile, lesson: null }, activity, taskWorkspace: view,
});
const savedHistory = [
  { id: 'saved-user', role: 'user', content: '홈페이지를 만들어 줘', createdAt: 1 },
  { id: 'saved-answer', role: 'assistant', content: '합성 홈페이지를 만들었어요.', createdAt: 2 },
];
async function open(width, initial = config()) {
  await browser.load(`<html lang="ko"><style>${css}</style><body class="vscode-dark"><div id="root"></div><script>
    window.posted=[];
    if(!crypto.randomUUID){let n=0;crypto.randomUUID=()=>'00000000-0000-4000-8000-'+String(++n).padStart(12,'0');}
    window.acquireVsCodeApi=()=>({postMessage:m=>posted.push(m),getState:()=>undefined,setState:()=>{}});
    </script><script>${script}</script></body></html>`, { width, height: 900, dark: true, appReady: true });
  await host({ type: 'config', config: initial });
  await host({ type: 'history', messages: [] });
  await waitFor("document.querySelector('.hps-shell[data-chat-detail=personal]') && document.querySelector('.tw-heading .hps-run-state')", 'personal task header');
}
async function click(selector) {
  await waitFor(`document.querySelector(${JSON.stringify(selector)})`, selector);
  const look = () => browser.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});const r=e.getBoundingClientRect();const x=r.left+r.width/2,y=r.top+r.height/2;const h=document.elementFromPoint(x,y);return {x,y,visible:r.width>0&&r.height>0&&e.contains(h),disabled:e.disabled,hit:h?(h.localName+'.'+[...h.classList].join('.')):'none'}})()`);
  // Rows of the task list are content-visibility:auto: until the list's first picture is drawn, a hit lands on the row,
  // not on its button. Wait for that picture; a control that stays covered still fails below.
  let point = await look();
  for (const end = Date.now() + 5000; !point.visible && Date.now() < end; point = await look()) await new Promise(resolve => setTimeout(resolve, 20));
  assert.ok(point.visible && !point.disabled, `${selector}: reachable control ${JSON.stringify(point)}`);
  await browser.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', clickCount: 1 });
  await browser.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', clickCount: 1 });
}
async function request(text, streamId) {
  const before = await browser.evaluate("posted.filter(m=>m.type==='sendMessage').length");
  await click('.hps-input textarea');
  await browser.send('Input.insertText', { text });
  await waitFor("!document.querySelector('button[aria-label=\"메시지 보내기\"]').disabled", 'send enabled');
  await click('button[aria-label="메시지 보내기"]');
  await waitFor(`posted.filter(m=>m.type==='sendMessage').length===${before + 1}`, 'composer request');
  assert.equal(await browser.evaluate("posted.filter(m=>m.type==='sendMessage').at(-1).text"), text);
  await host({ type: 'streamStart', streamId, messageId: `${streamId}-answer` });
  await waitFor("document.querySelector('.hps-run-state').dataset.runState==='thinking'", 'request running');
}

// Measure actual text, clipping ancestors and painted hit targets, not just a CSS declaration.
const measure = `window.headerMeasure=(selector)=>{
  const el=document.querySelector(selector),r=el.getBoundingClientRect(),range=document.createRange();
  range.selectNodeContents(el);
  const text=range.getBoundingClientRect();
  let full=text.width>0&&text.height>0&&text.left>=0&&text.right<=innerWidth&&text.top>=0&&text.bottom<=innerHeight;
  for(let p=el;p;p=p.parentElement){
    const s=getComputedStyle(p),q=p.getBoundingClientRect();
    if(s.display==='none'||s.visibility==='hidden'||s.clipPath!=='none')full=false;
    if(s.display==='contents')continue;
    if(s.overflowX!=='visible'&&(text.left<q.left-.5||text.right>q.right+.5))full=false;
    if(s.overflowY!=='visible'&&(text.top<q.top-.5||text.bottom>q.bottom+.5))full=false;
  }
  const hits=[.1,.5,.9].map(f=>document.elementFromPoint(text.left+text.width*f,text.top+text.height/2));
  const uncovered=hits.every(h=>el.contains(h));
  const coveredBy=hits.filter(h=>!el.contains(h)).map(h=>h?(h.localName+'.'+[...h.classList].join('.')):'none');
  return {text:el.textContent,full,uncovered,coveredBy,left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};
}`;
async function readyFits(where) {
  await waitFor("document.querySelector('.tw-heading .hps-run-state')?.dataset.runState==='ready'", `${where}: ready`);
  await browser.evaluate(measure);
  const width = await browser.evaluate('innerWidth');
  if (width < 900) {
    // Below 900px the compact header draws the run state as one status dot beside the title; 준비됨 stays
    // in the accessibility tree. The words are then checked whole and visible on the same task at 900px.
    const c = await browser.evaluate(`(()=>{
      const title=document.querySelector('.tw-title-button'),t=title.getBoundingClientRect();
      const all=[...document.querySelectorAll('.tw-heading .hps-run-state')],dot=all[0],d=dot.getBoundingClientRect();
      const hit=document.elementFromPoint(d.left+d.width/2,d.top+d.height/2);
      return {compact:document.querySelector('.tw-workspace').dataset.compactHeader,count:all.length,w:d.width,h:d.height,
        inView:d.left>=0&&d.right<=innerWidth,uncovered:dot.contains(hit),label:dot.querySelector('.hps-run-state-label').textContent,
        overlap:Math.max(0,Math.min(t.right,d.right)-Math.max(t.left,d.left))*Math.max(0,Math.min(t.bottom,d.bottom)-Math.max(t.top,d.top)),
        titleWidth:t.width,scroll:document.documentElement.scrollWidth>innerWidth};
    })()`);
    assert.equal(c.compact, 'true', `${where}: compact header at ${width}px`);
    assert.equal(c.count, 1, `${where}: one status dot`);
    assert.ok(c.w > 0 && c.h > 0 && c.inView && c.uncovered, `${where}: the status dot is drawn and uncovered ${JSON.stringify(c)}`);
    assert.ok(c.titleWidth > 0, `${where}: title retains space`);
    assert.equal(c.overlap, 0, `${where}: title and status dot have zero intersection`);
    assert.equal(c.label, '준비됨');
    const { nodes } = await browser.send('Accessibility.getFullAXTree');
    assert.ok(nodes.some(n => !n.ignored && n.role?.value === 'StaticText' && n.name?.value === '준비됨'), `${where}: 준비됨 remains in the accessibility tree`);
    assert.equal(c.scroll, false, `${where}: no horizontal page overflow`);
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 900, deviceScaleFactor: 1, mobile: false });
    await waitFor("document.querySelector('.tw-workspace').dataset.compactHeader==='false'", `${where}: widened to 900px`);
    try { await readyFits(`${where} widened to 900px`); }
    finally {
      await browser.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
      await waitFor("document.querySelector('.tw-workspace').dataset.compactHeader==='true'", `${where}: back to ${width}px`);
    }
    return;
  }
  const m = await browser.evaluate(`(()=>{
    const title=document.querySelector('.tw-title-button'),t=title.getBoundingClientRect();
    const state=document.querySelector('.tw-heading .hps-run-state').getBoundingClientRect();
    return {title:title.textContent,tooltip:title.dataset.hpTooltip,titleWidth:t.width,
      overlap:Math.max(0,Math.min(t.right,state.right)-Math.max(t.left,state.left))*Math.max(0,Math.min(t.bottom,state.bottom)-Math.max(t.top,state.top)),
      label:headerMeasure('.tw-heading .hps-run-state-label'),scroll:document.documentElement.scrollWidth>innerWidth};
  })()`);
  assert.ok(m.title.startsWith(title), `${where}: saved title displayed`);
  assert.equal(m.tooltip, `작업 이름 바꾸기: ${title}`);
  assert.ok(m.titleWidth > 0, `${where}: title retains space`);
  assert.equal(m.overlap, 0, `${where}: title and status chip have zero intersection`);
  assert.equal(m.label.text, '준비됨');
  assert.ok(m.label.full && m.label.uncovered, `${where}: 준비됨 is whole and visible ${JSON.stringify(m)}`);
  assert.equal(m.scroll, false, `${where}: no horizontal page overflow`);
}
async function classFits(where) {
  await waitFor("document.querySelector('.hps-activity-kind')?.textContent==='수업'", `${where}: classroom activity`);
  await browser.evaluate(measure);
  const m = await browser.evaluate(`(()=>{
    const now=document.querySelector('.tw-heading .hps-activity-now'),name=now.querySelector('.hps-activity-name');
    return {kind:headerMeasure('.tw-heading .hps-activity-kind'),text:now.textContent,label:now.getAttribute('aria-label'),tooltip:now.dataset.hpTooltip,
      clipped:now.scrollWidth>now.clientWidth+1,nameWidth:name.getBoundingClientRect().width,nameClip:getComputedStyle(name).clipPath,
      railSplitterVisible:[...document.querySelectorAll('.tw-splitter-rail')].some(el=>{const r=el.getBoundingClientRect();return r.width>0&&r.height>0;}),
      remaining:!!document.querySelector('.hps-trial-left'),scroll:document.documentElement.scrollWidth>innerWidth};
  })()`);
  assert.equal(m.remaining, false, `${where}: no remaining-count line`);
  assert.equal(m.kind.text, '수업');
  assert.ok(m.kind.full && m.kind.uncovered, `${where}: whole kind visible ${JSON.stringify(m)}`);
  assert.equal(m.clipped, false, `${where}: activity kind is not clipped`);
  assert.equal(m.railSplitterVisible, false, `${where}: hidden task list leaves no resize hit target over the header`);
  assert.ok(m.nameWidth <= 1 && m.nameClip !== 'none', `${where}: activity name visually hidden`);
  assert.equal(m.text, '수업 · 합성 수업');
  assert.equal(m.tooltip, '수업 · 합성 수업');
  assert.equal(m.label, '현재 활동');
  const { nodes } = await browser.send('Accessibility.getFullAXTree');
  const accessibleText = nodes.filter(n => !n.ignored && n.role?.value === 'StaticText').map(n => n.name?.value);
  assert.ok(accessibleText.includes('수업') && accessibleText.includes(' · 합성 수업'), `${where}: full activity text remains in accessibility tree`);
  assert.equal(m.scroll, false, `${where}: no horizontal page overflow`);
}
const failures = [];
async function test(name, fn) {
  try { await fn(); console.log(`PASS ${name}`); }
  catch (error) { failures.push(name); console.error(`FAIL ${name}: ${error.stack}`); }
}
try {
  await test('test_tc_1047_saved_long_title_and_ready_never_overlap_at_320_after_recovery', async () => {
    await open(320);
    await click('.tw-rail-toggle');
    await waitFor("document.querySelector('.tw-workspace').dataset.railOpen==='true'", 'task list opened');
    assert.equal(await browser.evaluate("document.querySelector('.tw-task:not([aria-current]) .tw-task-title').textContent"), title);
    await click('.tw-task:not([aria-current])');
    await waitFor("posted.some(m=>m.type==='taskSelect'&&m.id==='saved')", 'saved task selected through rail');
    await host({ type: 'config', config: config(personal, { ...workspace, revision: 2, activeTaskId: 'saved' }) });
    await host({ type: 'history', messages: savedHistory });
    await waitFor("document.querySelector('.hps-messages').textContent.includes('합성 홈페이지를 만들었어요.')", 'saved conversation restored');
    await readyFits('saved task at 320x900');
    for (const outcome of ['error', 'stopped']) {
      const streamId = `synthetic-${outcome}`;
      await request('합성 홈페이지를 수정해 줘', streamId);
      if (outcome === 'stopped') {
        await click('button[aria-label="응답 멈추기"]');
        await waitFor("posted.some(m=>m.type==='cancelStream')", 'learner stopped request');
      }
      await host(outcome === 'error'
        ? { type: 'streamError', streamId, error: '합성 연결 오류' }
        : { type: 'streamStopped', streamId });
      await waitFor(`document.querySelector('.hps-run-state').dataset.runState==='${outcome === 'error' ? 'error' : 'paused'}'`, outcome);
      const retry = `${streamId}-retry`;
      await request('다시 수정해 줘', retry);
      await host({ type: 'streamChunk', streamId: retry, delta: '합성 수정을 마쳤어요.' });
      await host({ type: 'streamEnd', streamId: retry });
      await readyFits(`completed next request after ${outcome}`);
    }
  });
  await test('test_tc_1048_classroom_kind_whole_at_390_after_trial_switch_and_resize', async () => {
    const trial = { ...personal, id: 'synthetic-trial', kind: 'trial', name: '합성 체험', trial: {
      state: 'active', ends_at: new Date(Date.now() + 3600000).toISOString(), request_limit: 40, requests_used: 37,
    } };
    await open(390, config(trial));
    await waitFor("document.querySelector('.hps-trial-left')?.textContent.includes('AI 요청 3번 남음')", 'trial remaining count');
    const classroom = { ...personal, id: 'synthetic-class', kind: 'classroom', name: '합성 수업' };
    await host({ type: 'config', config: config(classroom) });
    await host({ type: 'history', messages: [] });
    await classFits('trial changed to classroom at 390x900');
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await waitFor("document.querySelector('.hps-activity-name').getBoundingClientRect().width>1", 'wide activity name');
    const wide = await browser.evaluate("headerMeasure('.hps-activity-name')");
    assert.ok(wide.full && wide.uncovered, `wide positive control: name visible ${JSON.stringify(wide)}`);
    const { nodes: wideNodes } = await browser.send('Accessibility.getFullAXTree');
    const wideText = wideNodes.filter(n => !n.ignored && n.role?.value === 'StaticText').map(n => n.name?.value);
    assert.ok(wideText.includes('수업') && wideText.includes(' · 합성 수업'), 'wide activity retains the full accessible text');
    // Mount the real wide-layout resize control before shrinking. Observe the resize in
    // capture phase, before React's window listener can remove the old hit target.
    await waitFor("document.querySelector('.tw-splitter-rail')", 'wide task-list resize control mounted');
    const splitterWidth = await browser.evaluate("document.querySelector('.tw-splitter-rail').getBoundingClientRect().width");
    assert.ok(splitterWidth >= 44, 'wide positive control: task-list resize target remains available');
    await browser.evaluate(`window.addEventListener('resize',()=>{
      const splitter=document.querySelector('.tw-splitter-rail');
      window.firstNarrowHeader={width:innerWidth,kind:headerMeasure('.tw-heading .hps-activity-kind'),
        splitterWidth:splitter?.getBoundingClientRect().width??0};
    },{capture:true,once:true})`);
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 900, deviceScaleFactor: 1, mobile: false });
    await waitFor("document.querySelector('.hps-activity-name').getBoundingClientRect().width<=1", 'name hidden after shrinking');
    await classFits('returned to 390x900');
    await waitFor('window.firstNarrowHeader?.width===390', 'first narrow resize layout recorded');
    const firstNarrow = await browser.evaluate('window.firstNarrowHeader');
    assert.ok(firstNarrow.kind.full && firstNarrow.kind.uncovered, `first narrow layout: whole kind visible ${JSON.stringify(firstNarrow)}`);
    assert.equal(firstNarrow.splitterWidth, 0, 'first narrow layout: no stale task-list resize hit target');
  });
} finally { await browser.close(); }
if (failures.length) process.exitCode = 1;
