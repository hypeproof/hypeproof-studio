// Real main.tsx -> App -> TaskWorkspaceFrame -> ChatPanel portal, synthetic tasks, headless Chromium.
// The sidebar (.tw-rail) folds with a toggle and by itself under 900px; the compact header (<900px) shows the title,
// one status dot and the overflow menu, plus the trial seat's remaining count or a classroom seat's activity kind.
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
// Visual evidence is always captured; hosts collect it from their artifact directory.
const evidence = process.env.HPS_SHOT_DIR || fileURLToPath(new URL('./.test-artifacts/workspace-compact/', import.meta.url));
mkdirSync(evidence, { recursive: true });
const b = await launch(bin);
const settle = (ms = 150) => new Promise(r => setTimeout(r, ms));
const send = async data => { await b.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(data)}}))`); await settle(); };
const resize = async (width, height = 900) => { await b.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await settle(); };
const press = async (key = 'Enter') => {
  const code = key === ' ' ? 'Space' : key, vk = { Enter: 13, Tab: 9, ' ': 32 }[key];
  await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, ...(key === 'Enter' ? { text: '\r' } : key === ' ' ? { text: ' ' } : {}) });
  await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
  await settle();
};
const shot = async name => {
  const { data } = await b.send('Page.captureScreenshot', { format: 'png' });
  assert.ok(data.length > 100, 'browser captured an image');
  writeFileSync(join(evidence, `${name}.png`), Buffer.from(data, 'base64'));
};
const activity = (over = {}) => ({ ...chatConfig().activity, kind: 'personal', ...over });
const trialEnds = new Date(Date.now() + 50 * 60_000).toISOString();
const LONG = '데이터 분석 실습 1';
async function load(width, { dark = true, title = LONG, saved = false, config = {}, activityOver = {} } = {}) {
  const vars = Object.entries(THEMES[dark ? 'Dark+' : 'Light+']).filter(([k, v]) => typeof v === 'string' && !['kind', 'file'].includes(k)).map(([k, v]) => `--vscode-${k.replaceAll('.', '-')}:${v}`).join(';');
  const state = saved ? { panelSizes: { 'compact-existing': { rail: 288 } } } : {};
  await b.load(`<html lang="ko" style="${vars}"><style>${css}</style><body class="vscode-${dark ? 'dark' : 'light'}"><div id="root"></div><script>window.saved=${JSON.stringify(state)};window.posted=[];window.acquireVsCodeApi=()=>({postMessage:m=>posted.push(m),getState:()=>saved,setState:s=>{window.saved=s}})</script><script>${script}</script></body></html>`, { width, height: 900, dark, appReady: true });
  const workspace = { scope: 'compact-existing', revision: 1, activeTaskId: 'a', sourceSelection: null, tasks: [{ id: 'a', title, createdAt: 1, updatedAt: 2, messageCount: 2 }] };
  await send({ type: 'config', config: chatConfig(3, { activity: activity(activityOver), profile: { ...chatConfig().profile, lesson: null }, taskWorkspace: workspace, ...config }) });
  await send({ type: 'history', messages: [{ id: 'existing-user', role: 'user', content: '발표를 준비해요', timestamp: 1 }, { id: 'existing-answer', role: 'assistant', content: '발표 내용을 정리해요.', timestamp: 2 }] });
}
const seatExtras = { learnerSeatLabel: '학습자 확인 모드', memoryState: { folder: '.hypeproof/memory/' }, folderRestricted: true };
const rail = () => b.evaluate(`(()=>{const e=document.querySelector('.tw-rail'),r=e.getBoundingClientRect(),m=document.querySelector('.tw-main').getBoundingClientRect(),w=document.querySelector('.tw-workspace').getBoundingClientRect(),t=document.querySelector('.tw-rail-toggle');return {visible:r.width>0&&r.height>0&&getComputedStyle(e).display!=='none'&&getComputedStyle(e).visibility!=='hidden',width:Math.round(r.width),reserved:m.left-w.left,expanded:t.getAttribute('aria-expanded'),outside:!t.closest('.tw-heading'),toggleVisible:t.getBoundingClientRect().width>0,splitter:!!document.querySelector('.tw-splitter-rail')}})()`);
async function assertCollapsed(where) {
  const r = await rail();
  assert.equal(r.visible, false, `${where}: ${JSON.stringify(r)}`);
  assert.equal(r.reserved, 0, `${where}: a collapsed rail reserves no conversation width`);
  assert.equal(r.expanded, 'false', `${where}: aria-expanded`);
  assert.equal(r.splitter, false, `${where}: a hidden rail leaves no focusable splitter`);
  assert.ok(r.outside && r.toggleVisible, `${where}: the toggle stays visible, outside the header`);
}
async function assertExpanded(where, width = 204) {
  const r = await rail();
  assert.ok(r.visible && r.reserved > 0 || r.visible && r.width > 0, `${where}: ${JSON.stringify(r)}`);
  assert.equal(r.width, width, `${where}: rail width`);
  assert.equal(r.expanded, 'true', `${where}: aria-expanded`);
}
const clickToggle = async () => {
  const p = await b.evaluate(`(()=>{const e=document.querySelector('.tw-rail-toggle'),r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return {x,y,hit:e.contains(document.elementFromPoint(x,y))}})()`);
  assert.ok(p.hit, 'nothing covers the rail toggle');
  for (const type of ['mousePressed', 'mouseReleased']) await b.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
  await settle();
};
async function focusToggleByTab() {
  await b.evaluate(`document.activeElement.blur();document.body.tabIndex=-1;document.body.focus();document.body.removeAttribute('tabindex')`);
  for (let i = 0; i < 80; i++) {
    await press('Tab');
    if (await b.evaluate(`document.activeElement.matches('.tw-rail-toggle')`)) return;
  }
  assert.fail('keyboard never reaches the rail toggle');
}

// TC-1258
async function test_tc_1258_toggle_collapses_and_reopens_sidebar_at_1000px() {
  for (const saved of [false, true]) {
    await load(1000, { saved });
    const open = saved ? 288 : 204;
    await assertExpanded(`1000px open${saved ? ' with a saved width' : ''}`, open);
    await clickToggle();
    await assertCollapsed('1000px, first toggle press');
    await shot(`tc_1258-collapsed${saved ? '-saved' : ''}`);
    await clickToggle();
    await assertExpanded('1000px, second toggle press', open);
    await shot(`tc_1258-expanded${saved ? '-saved' : ''}`);
  }
}
// TC-1259
async function test_tc_1259_collapses_sidebar_under_900px_with_the_899_900_boundary() {
  // collapses sidebar under 900px: the rail starts folded at 800 and at 899, open at 900, also with a saved width.
  for (const saved of [false, true]) {
    await load(800, { saved });
    await assertCollapsed('800px start');
    await load(899, { saved });
    await assertCollapsed('899px start');
    await load(900, { saved });
    await assertExpanded('900px start', saved ? 288 : 204);
    // The same window crossing the boundary while the rail is open (and focused) folds it by itself.
    await b.evaluate(`document.querySelector('.tw-rail').focus()`);
    await resize(899);
    await assertCollapsed('crossing 900 -> 899');
    assert.ok(await b.evaluate(`document.activeElement.matches('.tw-rail-toggle')`), 'focus moves to the toggle when the rail folds around it');
    await resize(900);
    assert.equal((await rail()).visible, true, 'widening to 900 shows the rail again');
  }
  // A rail the user opened under 900 folds again on the next wide -> narrow crossing.
  await load(800);
  await clickToggle(); assert.equal((await rail()).visible, true);
  await resize(900); await resize(899);
  await assertCollapsed('re-folds on a later crossing');
  await shot('tc_1259-800');
}
// TC-1260
async function test_tc_1260_toggle_reopens_sidebar_at_700px_by_mouse_and_keyboard() {
  await load(700);
  await assertCollapsed('700px start');
  await focusToggleByTab();
  await press('Enter');
  assert.equal((await rail()).visible, true, 'Enter on the toggle opens the list');
  assert.equal((await rail()).expanded, 'true');
  await press(' ');
  await assertCollapsed('Space on the toggle folds the list again');
  await clickToggle();
  assert.equal((await rail()).visible, true, 'a click on the same control reopens the list');
  await load(800);
  await focusToggleByTab(); await press('Enter');
  assert.equal((await rail()).visible, true, '800px: keyboard opens the list');
  await shot('tc_1260-800-open');
}
async function headerGeometry(where, title, { extra = [] } = {}) {
  const g = await b.evaluate(`(()=>{
    const h=document.querySelector('.tw-heading'),title=h.querySelector('.tw-title-button'),menu=h.querySelector('.tw-chat-menu-toggle');
    const visible=e=>{if(!e)return false;const r=e.getBoundingClientRect();for(let n=e;n&&n!==h.parentElement;n=n.parentElement){const s=getComputedStyle(n);if(s.display==='none'||s.visibility==='hidden'||s.clipPath.includes('inset(50%'))return false;}return r.width>0&&r.height>0;};
    // The status dot is the one run-state indicator: its 20px icon and its whole words (coach-run-state keeps both).
    const dots=[...h.querySelectorAll('.hps-run-state')].filter(e=>{if(!visible(e))return false;const i=e.querySelector('svg'),l=e.querySelector('.hps-run-state-label')??e;if(!i||!visible(i))return false;const ir=i.getBoundingClientRect();return Math.abs(ir.width-20)<=.5&&Math.abs(ir.height-20)<=.5&&l.scrollWidth<=l.clientWidth+.5&&l.textContent.trim().length>0;});
    const runLabel=dots[0]?dots[0].textContent.trim():null;
    const sources=h.querySelector('.tw-sources-toggle');
    const node=[...title.childNodes].find(n=>n.nodeType===3);const range=document.createRange();range.setStart(node,0);range.setEnd(node,Math.min(node.length,8));const prefix=range.getBoundingClientRect();
    let prefixWhole=prefix.width>0&&prefix.height>0;
    for(let n=title;n&&n!==h.parentElement;n=n.parentElement){const s=getComputedStyle(n),r=n.getBoundingClientRect();if(n===title||s.overflowX!=='visible'){const ell=n===title&&title.scrollWidth>title.clientWidth?6:0;prefixWhole=prefixWhole&&prefix.left>=r.left&&prefix.right<=r.right-ell;}}
    // every visible text, with whether it is clipped (cut by its own box or by an overflow-hidden ancestor)
    const texts=[];const walker=document.createTreeWalker(h,NodeFilter.SHOW_TEXT);
    while(walker.nextNode()){const n=walker.currentNode,t=n.textContent.trim();if(!t||!visible(n.parentElement))continue;
      const rg=document.createRange();rg.selectNodeContents(n);const tr=rg.getBoundingClientRect();let clipped=false;
      for(let e=n.parentElement;e&&e!==h.parentElement;e=e.parentElement){const s=getComputedStyle(e),r=e.getBoundingClientRect();if(e.scrollWidth>e.clientWidth+1&&s.overflowX!=='visible'&&e!==title)clipped=true;if(s.overflowX!=='visible'&&(tr.left<r.left-.5||tr.right>r.right+.5))clipped=true;}
      texts.push({t,clipped,fromTitle:title.contains(n)});}
    const rect=e=>{const r=e.getBoundingClientRect();return {l:r.left,r:r.right,t:r.top,b:r.bottom,w:r.width,h:r.height}};
    const boxes=[title,menu,...dots,sources,h.querySelector('.hps-trial-left'),h.querySelector('.hps-activity-kind')].filter(e=>e&&visible(e)).map(e=>{const r=e.getBoundingClientRect();return {c:e.className,l:r.left,r:r.right,t:r.top,b:r.bottom}});
    const overlaps=[];for(let i=0;i<boxes.length;i++)for(let j=i+1;j<boxes.length;j++){const a=boxes[i],c=boxes[j];if(a.l<c.r-.5&&a.r>c.l+.5&&a.t<c.b-.5&&a.b>c.t+.5)overlaps.push(a.c+' x '+c.c);}
    return {text:title.textContent,prefixWhole,title:rect(title),menu:rect(menu),dots:dots.length,runLabel,overlaps,texts,
      buttons:[...h.querySelectorAll('button')].filter(visible).map(e=>e.className),
      menuGlyph:visible(menu.querySelector('svg')),
      seat:visible(h.querySelector('[data-testid=learner-seat]')),memory:visible(h.querySelector('[data-testid=memory-state-header]')),restricted:visible(h.querySelector('.hps-folder-restricted')),
      activityKind:visible(h.querySelector('.hps-activity-kind')),activityName:visible(h.querySelector('.hps-activity-name')),
      trial:visible(h.querySelector('.hps-trial-left')),trialText:h.querySelector('.hps-trial-left')?.innerText??null,
      kindText:h.querySelector('.hps-activity-kind')?.innerText??null,
      overflowPage:document.scrollingElement.scrollWidth>innerWidth,inside:[...h.querySelectorAll('.tw-title-button,.tw-chat-menu-toggle,.hps-run-state,.hps-trial-left,.hps-activity-kind')].filter(visible).every(e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight})};
  })()`);
  assert.ok(g.text.startsWith(title), `${where}: title ${g.text}`);
  assert.ok(g.prefixWhole, `${where}: the first min(length,8) characters of the title are not clipped`);
  assert.equal(g.dots, 1, `${where}: exactly one status dot`);
  assert.equal(g.seat, false, `${where}: learnerSeatLabel is not shown`);
  assert.equal(g.memory, false, `${where}: the memory state line is not shown`);
  assert.equal(g.restricted, false, `${where}: the restricted-mode note is not shown`);
  assert.ok(g.menuGlyph, `${where}: the overflow control is drawn`);
  assert.equal(g.overflowPage, false, `${where}: no sideways scroll`);
  assert.ok(g.inside, `${where}: every header item is inside the window`);
  for (const t of g.texts) if (!t.fromTitle) assert.equal(t.clipped, false, `${where}: "${t.t}" is not clipped`);
  assert.deepEqual(g.overlaps, [], `${where}: title, status, menu and the other kept items do not overlap ${JSON.stringify(g)}`);
  // Besides the title only the status words, the 자료 panel toggle and the seat's kept item may carry text.
  g.others = g.texts.filter(t => !t.fromTitle && t.t !== g.runLabel && !/^자료( \d+)?$/.test(t.t)).map(t => t.t);
  return g;
}
const setRun = async (state) => {
  // ready: nothing in flight; running: a stream is open; error: the host reports an error
  if (state === 'running') await send({ type: 'streamStart', streamId: 's1', messageId: 'm-run', userMessageId: 'u-run' });
  if (state === 'error') { await send({ type: 'streamStart', streamId: 's2', messageId: 'm-err' }); await send({ type: 'streamError', streamId: 's2', error: '합성 오류' }); }
};
// TC-1261
async function test_tc_1261_compact_header_shows_title_one_dot_and_menu_only_at_760x900() {
  for (const dark of [true, false]) {
    await load(760, { dark, config: seatExtras });
    const g = await headerGeometry(`760 ${dark ? 'dark' : 'light'}`, LONG);
    assert.equal(g.trial, false, 'a personal seat shows no remaining count');
    assert.equal(g.activityKind, false, 'a personal seat shows no activity kind');
    assert.deepEqual(g.others, [], 'no header text besides the title, the status words and 자료');
    assert.equal(g.runLabel, '준비됨', 'the one status shows its whole words');
    assert.equal(g.buttons.length, 3, `only the title, the overflow control and the 자료 panel toggle are buttons: ${g.buttons}`);
    assert.ok(g.buttons.some(c => c.includes('tw-sources-toggle')) && g.buttons.some(c => c.includes('tw-chat-menu-toggle')), `${g.buttons}`);
    await shot(`tc_1261-${dark ? 'dark' : 'light'}-ready`);
    await b.evaluate(`document.querySelector('.tw-chat-menu-toggle').focus()`); await press();
    assert.ok(await b.evaluate(`(()=>{const e=document.querySelector('.tw-chat-menu-panel');return !!e&&e.getBoundingClientRect().width>0&&e.contains(document.activeElement)&&e.innerText.includes('설정')})()`), 'the overflow menu opens and holds the settings');
  }
  // The dot changes state, never count: running, then error.
  await load(760, { config: seatExtras });
  await setRun('running');
  assert.equal(await b.evaluate(`document.querySelector('.hps-run-state').dataset.runState`) !== 'ready', true, 'the dot left the ready state');
  await headerGeometry('760 running', LONG); await shot('tc_1261-running');
  await load(760, { config: seatExtras });
  await setRun('error');
  await headerGeometry('760 error', LONG); await shot('tc_1261-error');
}
// TC-1262
async function test_tc_1262_no_visible_header_item_is_truncated_below_8_characters_at_760x900() {
  for (const dark of [false, true]) for (const title of [LONG, '가나다라마바사아자차카타파하', '발표']) {
    await load(760, { dark, title, config: seatExtras });
    const where = `${dark ? 'dark' : 'light'} "${title}"`;
    await headerGeometry(where, title);
    const t = await b.evaluate(`(()=>{const e=document.querySelector('.tw-title-button');return {shown:e.getBoundingClientRect().width,whole:e.scrollWidth<=e.clientWidth+1}})()`);
    if (title.length < 8 || title === LONG) assert.ok(t.whole, `${where}: a title of ${title.length} characters is whole, without an ellipsis`);
    await shot(`tc_1262-${dark ? 'dark' : 'light'}-${title.length}`);
    await focusToggleByTab(); await press();
    await headerGeometry(`${where}, rail open`, title);
    await shot(`tc_1262-${dark ? 'dark' : 'light'}-${title.length}-open`);
    await press();
  }
}
// TC-1263
async function test_tc_1263_trial_seat_keeps_remaining_requests_and_class_seat_keeps_activity_kind_at_760px() {
  const trial = { state: 'active', ends_at: trialEnds, request_limit: 40, requests_used: 37 };
  await load(760, { activityOver: { id: 'activity-trial', name: '합성 체험', kind: 'trial', trial, workspace: '/synthetic/trial' }, config: seatExtras });
  let g = await headerGeometry('760 trial seat', LONG);
  assert.equal(g.trial, true, 'a trial seat shows the remaining requests');
  assert.equal(g.trialText, 'AI 요청 3번 남음', 'the count is whole; only the end time gives way');
  assert.equal(g.activityKind, false, 'a trial seat shows no activity kind');
  assert.equal(g.activityName, false);
  await shot('tc_1263-trial');
  await load(760, { activityOver: { id: 'activity-class', name: '합성 수업', kind: 'classroom', workspace: '/synthetic/class' }, config: seatExtras });
  g = await headerGeometry('760 class seat with a workspace', LONG);
  assert.equal(g.activityKind, true, 'a class seat with a workspace shows its activity kind');
  assert.equal(g.kindText, '수업');
  assert.equal(g.activityName, false, 'the activity name yields');
  assert.equal(g.trial, false, 'a class seat shows no remaining count');
  await shot('tc_1263-class');
  await load(760, { config: seatExtras });
  g = await headerGeometry('760 general seat', LONG);
  assert.equal(g.trial, false); assert.equal(g.activityKind, false);
  assert.deepEqual(g.others, [], 'a general seat keeps no seat item');
}
try {
  for (const test of [test_tc_1258_toggle_collapses_and_reopens_sidebar_at_1000px, test_tc_1259_collapses_sidebar_under_900px_with_the_899_900_boundary, test_tc_1260_toggle_reopens_sidebar_at_700px_by_mouse_and_keyboard, test_tc_1261_compact_header_shows_title_one_dot_and_menu_only_at_760x900, test_tc_1262_no_visible_header_item_is_truncated_below_8_characters_at_760x900, test_tc_1263_trial_seat_keeps_remaining_requests_and_class_seat_keeps_activity_kind_at_760px]) {
    await test(); console.log(`PASS ${test.name}`);
  }
} finally { await b.close(); }
