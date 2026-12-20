// CGP-KNOW-D-009 / DES-KNOW-14 (REQ-STUDIO-TASK-MOVE): the rail's task menu driven by the keyboard in headless
// Chromium, and what the browser's accessibility tree announces for it.
//   node --experimental-strip-types test/task-menu-keyboard-browser.smoke.mjs
//
// The real webview entry (main.tsx) is bundled and gets a personal task workspace with two tasks and a host move
// rule. Keys go through the DevTools protocol into the headless page (Input.dispatchKeyEvent), never to the OS.
//   - personal: ArrowDown on the toggle opens the menu on its first item; ArrowDown/ArrowUp wrap, Home/End jump;
//     Escape closes and returns focus to the toggle; Tab closes; Enter on an item posts exactly one taskMove.
//   - class: ArrowDown from rename reaches the disabled move item, arrows cycle all three items, and the browser's own
//     accessibility tree reports it as a focusable, disabled menuitem whose description is the reason; the reason
//     is drawn on screen while the item has focus; Enter and Space post nothing; Escape returns to the toggle.
//   - TC-0865: with three sessions, 삭제 by mouse on the empty one (no confirmation) or on one with messages
//     (after 삭제 확인, sent once) and the host's answer leave two in 최근 작업; 취소 sends nothing and keeps three.
// task-menu-computed.smoke.mjs measures the same menu's 44px rows, 14px text and focus ring.
// Self-test: the class checks are rerun after the DOM is broken three ways (no aria-describedby, `disabled`
// instead of aria-disabled, the reason hidden); each must be caught. Without a headless Chromium this prints
// NOT RUN; FOCUS_REQUIRE_BROWSER=1 (set by CI) makes that a failure.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChromium, launch } from './lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) { console.error('task-menu-keyboard: no headless Chromium and FOCUS_REQUIRE_BROWSER=1'); process.exit(1); }
  console.log('task-menu-keyboard NOT RUN: no headless Chromium (set HEADLESS_CHROMIUM, or FOCUS_REQUIRE_BROWSER=1 to fail)');
  process.exit(0);
}
const { build } = await import('esbuild');
const extension = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const webview = path.join(extension, 'webview-ui');
const src = path.join(webview, 'src');

const temp = mkdtempSync(path.join(tmpdir(), 'hps-task-menu-keyboard-'));
await build({
  entryPoints: [path.join(src, 'main.tsx')], bundle: true, platform: 'browser', jsx: 'automatic', outfile: path.join(temp, 'ui.js'), logLevel: 'error',
  nodePaths: [path.join(webview, 'node_modules')], alias: { react: path.join(webview, 'node_modules/react'), 'react-dom': path.join(webview, 'node_modules/react-dom') },
  loader: { '.svg': 'dataurl', '.woff2': 'dataurl', '.woff': 'dataurl', '.ttf': 'dataurl', '.png': 'dataurl' },
});
const server = createServer((req, res) => {
  const u = req.url.split('?')[0];
  if (u === '/ui.js' || u === '/ui.css') { try { const body = readFileSync(path.join(temp, u)); res.setHeader('content-type', u.endsWith('js') ? 'text/javascript' : 'text/css'); res.end(body); } catch { res.statusCode = 404; res.end(); } return; }
  res.setHeader('content-type', 'text/html');
  res.end('<!doctype html><html lang="ko"><head><meta charset="utf-8"><link rel="stylesheet" href="/ui.css"></head><body><div id="root"></div><script src="/ui.js"></script></body></html>');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/`;

const THEME = '--vscode-font-size:13px;--vscode-font-family:-apple-system, "Apple SD Gothic Neo", sans-serif;--vscode-sideBar-background:#181818;--vscode-foreground:#cccccc;--vscode-editor-foreground:#cccccc;--vscode-descriptionForeground:#9d9d9d;--vscode-editor-background:#1f1f1f;--vscode-focusBorder:#0078d4;--vscode-input-background:#313131;--vscode-input-foreground:#cccccc;--vscode-panel-border:#2b2b2b;--vscode-button-background:#0078d4;--vscode-button-foreground:#fff;';
const UX = { coach: { naming_mode: 'fixed', fallback_name: '코치', naming_prompt_md: '', personality_prompt_md: '' }, suggestions: { initial: [], follow_up: [] },
  hints: { short_input: { enabled: false, min_chars: 0, message_md: '' }, roll_input_button: { enabled: false, label: '', probe_md: '' } }, retry_button: { enabled: false, show_counter: false } };
const CLASS_REASON = '수업 작업은 이 수업 활동 안에만 둘 수 있어요. 다른 활동으로 옮길 수 없어요.';
const MOVES = {
  personal: { allowed: true, destinations: [{ ref: 'ref-b', name: '그림 연습' }, { ref: 'ref-c', name: '홈페이지' }, { ref: 'ref-d', name: '발표 준비' }] },
  class: { allowed: false, reason: CLASS_REASON },
};
MOVES.delete = MOVES.personal;
// TC-0865: three sessions in 최근 작업; one has two messages, one three, one is an empty 새 작업.
const DELETE_TASKS = [
  { id: 't1', title: '반 소개 페이지', createdAt: 1, updatedAt: 3, messageCount: 2 },
  { id: 't2', title: '그림 연습 기록', createdAt: 1, updatedAt: 2, messageCount: 3 },
  { id: 't3', title: '빈 새 작업', createdAt: 1, updatedAt: 1, messageCount: 0 },
];
const config = (seat) => ({
  proxyUrl: 'http://controlled.invalid/v1', model: 'sonnet', hasToken: true, coach: { name: '코치', personality: '', configured: true },
  profile: { profile_id: 'synthetic', display_name: '확인', activity_kind: 'personal', observation: null, lesson: null, rehearsal: null, welcome: { greeting_md: '안녕하세요' }, model_selection: null, ux: UX },
  activity: { id: 'a-' + seat, name: '내 작업', kind: 'personal', workspace: '/synthetic', verified: true },
  taskWorkspace: { scope: 's-' + seat, revision: 1, activeTaskId: 't1', sourceSelection: null, tasks: seat === 'delete' ? DELETE_TASKS : [
    { id: 't1', title: '반 소개 페이지', createdAt: 1, updatedAt: 2, messageCount: 2 },
    { id: 't2', title: '둘째 작업', createdAt: 1, updatedAt: 1, messageCount: 0 },
  ] },
  taskMove: MOVES[seat],
});

const KEYS = { ArrowDown: 40, ArrowUp: 38, Home: 36, End: 35, Escape: 27, Enter: 13, Tab: 9, ' ': 32 };
const CODES = { ' ': 'Space' };
const TEXT = { Enter: '\r', ' ': ' ' };
const pause = (ms = 60) => new Promise((r) => setTimeout(r, ms));

const b = await launch(bin);
await b.send('Accessibility.enable');
async function press(name) {
  const common = { key: name, code: CODES[name] ?? name, windowsVirtualKeyCode: KEYS[name], nativeVirtualKeyCode: KEYS[name] };
  await b.send('Input.dispatchKeyEvent', { type: TEXT[name] ? 'keyDown' : 'rawKeyDown', ...common, ...(TEXT[name] ? { text: TEXT[name] } : {}) });
  await b.send('Input.dispatchKeyEvent', { type: 'keyUp', ...common });
  await pause();
}
// What the page has focused, as the DOM and as the browser's accessibility tree see it.
async function focused() {
  const dom = await b.evaluate(`(() => { const e = document.activeElement, panel = document.querySelector('.tw-task-menu-panel');
    const id = e?.getAttribute('aria-describedby'), reason = id ? document.getElementById(id) : null, rb = reason?.getBoundingClientRect();
    return { open: !!panel, isToggle: !!e?.classList.contains('tw-task-menu-toggle'), toggleIndex: [...document.querySelectorAll('.tw-task-menu-toggle')].indexOf(e),
      item: e?.getAttribute('role') === 'menuitem' ? [...panel.querySelectorAll('[role="menuitem"]')].indexOf(e) : -1,
      reasonShown: !!reason && rb.width > 0 && rb.height > 0 && getComputedStyle(reason).visibility === 'visible' && getComputedStyle(reason).display !== 'none',
      sent: window.sent.filter((m) => m.type === 'taskMove').map((m) => ({ id: m.id, destination: m.destination })) }; })()`);
  const { result } = await b.send('Runtime.evaluate', { expression: 'document.activeElement' });
  // Focus on <body> or nowhere has no accessible node to read; report it as "nothing announced".
  const nodes = result.objectId ? (await b.send('Accessibility.getPartialAXTree', { objectId: result.objectId, fetchRelatives: false }).catch(() => ({ nodes: [] }))).nodes : [];
  const node = nodes.find((n) => !n.ignored) ?? nodes[0] ?? {};
  const prop = (name) => node.properties?.find((p) => p.name === name)?.value?.value;
  return { ...dom, ax: { role: node.role?.value, name: node.name?.value, description: node.description?.value ?? '', disabled: prop('disabled') === true, focusable: prop('focusable') === true } };
}
async function openPage(seat, pageConfig = config(seat), width = 1420) {
  await b.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
  const { identifier } = await b.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.sent = [];
    window.acquireVsCodeApi = () => ({ postMessage: (m) => { window.sent.push(m); window.hostReceive?.(m); }, getState: () => undefined, setState: () => {} });
    document.addEventListener('DOMContentLoaded', () => { const v = ${JSON.stringify(THEME)};
      document.documentElement.setAttribute('style', v); document.body.setAttribute('style', v + 'margin:0;background:var(--vscode-sideBar-background);color:var(--vscode-foreground)'); document.body.classList.add('vscode-dark'); });` });
  try {
    await b.send('Page.navigate', { url: base });
    for (let i = 0; i < 100 && !(await b.evaluate(`!!window.sent && window.sent.some((m) => m.type === 'ready')`).catch(() => false)); i++) await pause(100);
    await b.evaluate(`window.dispatchEvent(new MessageEvent('message', { data: { type: 'config', config: ${JSON.stringify(pageConfig)} } }))`);
    for (let i = 0; i < 50 && !(await b.evaluate(`!!document.querySelector('.tw-task-menu-toggle')`)); i++) await pause(100);
  } finally { await b.send('Page.removeScriptToEvaluateOnNewDocument', { identifier }); }
  if (width <= 700) await clickControl('.tw-rail-toggle');
  await b.evaluate(`document.querySelector('.tw-task-menu-toggle').focus()`);
}

async function personal() {
  const failures = [];
  const expect = (ok, msg) => { if (!ok) failures.push('personal: ' + msg); };
  await openPage('personal');
  let f = await focused();
  expect(f.isToggle && !f.open, `the first task's menu toggle is not focused and closed (${JSON.stringify(f)})`);
  expect(f.ax.role === 'button' && f.ax.name === '작업 메뉴: 반 소개 페이지', `the toggle announces ${f.ax.role} "${f.ax.name}"`);
  await press('ArrowDown');
  f = await focused();
  expect(f.open && f.item === 0, `ArrowDown on the toggle did not open the menu on its first item (${JSON.stringify(f)})`);
  expect(f.ax.role === 'menuitem' && f.ax.name === '이름 변경' && !f.ax.disabled, `the first item announces ${JSON.stringify(f.ax)}`);
  // Rename, three destinations and delete: five stops.
  for (const [key, want] of [['ArrowDown', 1], ['ArrowDown', 2], ['ArrowDown', 3], ['ArrowDown', 4], ['ArrowDown', 0], ['ArrowUp', 4], ['Home', 0], ['End', 4], ['ArrowUp', 3]]) {
    await press(key);
    f = await focused();
    expect(f.open && f.item === want, `${key} put focus on item ${f.item}, want ${want}`);
  }
  await press('Escape');
  f = await focused();
  expect(!f.open && f.isToggle && f.toggleIndex === 0, `Escape did not close the menu back onto its toggle (${JSON.stringify(f)})`);
  await press('Enter');
  f = await focused();
  expect(f.open && f.item === 0, `Enter on the toggle did not open the menu on its first item (${JSON.stringify(f)})`);
  await press('Tab');
  f = await focused();
  expect(!f.open, 'Tab did not close the menu');
  await b.evaluate(`document.querySelector('.tw-task-menu-toggle').focus()`);
  await press('ArrowDown'); await press('End');
  expect((await focused()).sent.length === 0, 'a taskMove was posted before any item was chosen');
  // The last stop is 삭제: t1 has messages, so Enter asks first and posts no taskDelete.
  f = await focused();
  expect(f.ax.role === 'menuitem' && f.ax.name === '삭제', `the last item announces ${JSON.stringify(f.ax)}, want 삭제`);
  await press('Enter');
  expect(await b.evaluate(`window.sent.filter((m) => m.type === 'taskDelete').length === 0 && [...document.querySelectorAll('.tw-task-menu-panel [role="menuitem"]')].some((e) => e.textContent === '삭제 확인')`), 'Enter on 삭제 did not stop at a confirmation step');
  await press('Escape');
  await press('ArrowDown'); await press('End'); await press('ArrowUp');
  await press('Enter');
  f = await focused();
  expect(JSON.stringify(f.sent) === JSON.stringify([{ id: 't1', destination: 'ref-d' }]), `Enter on the third destination posted ${JSON.stringify(f.sent)}, want one taskMove of t1 to ref-d`);
  expect(!f.open, 'the menu stayed open after a move was chosen');
  return failures;
}

// `breakDom` runs in the page after the menu opened: the self-test uses it to remove what the checks guard.
async function classTask(breakDom = '') {
  const failures = [];
  const expect = (ok, msg) => { if (!ok) failures.push('class: ' + msg); };
  await openPage('class');
  await press('ArrowDown');
  expect((await focused()).ax.name === '이름 변경', 'rename is first');
  await press('ArrowDown');
  if (breakDom) { await b.evaluate(breakDom).catch(() => {}); await b.evaluate(`document.querySelectorAll('.tw-task-menu-panel [role="menuitem"]')[1]?.focus()`); await pause(); }
  let f = await focused();
  expect(f.open && f.item === 1, `ArrowDown on rename did not reach the move item (${JSON.stringify(f)})`);
  expect(f.ax.role === 'menuitem' && f.ax.name === '다른 활동으로 옮기기', `the move item announces ${f.ax.role} "${f.ax.name}"`);
  expect(f.ax.focusable, 'the browser does not report the move item as focusable');
  expect(f.ax.disabled, 'the browser does not report the move item as disabled');
  expect(f.ax.description === CLASS_REASON, `the move item's accessible description is "${f.ax.description}", want the reason`);
  expect(f.reasonShown, 'the reason is not drawn while the move item has focus');
  // Rename, disabled move and delete: three stops, wrapping back onto disabled move.
  for (const [key, want] of [['ArrowDown', 2], ['ArrowDown', 0], ['ArrowUp', 2], ['Home', 0], ['End', 2], ['Home', 0], ['ArrowDown', 1]]) {
    await press(key);
    f = await focused();
    expect(f.open && f.item === want, `${key} put focus on item ${f.item}, want ${want} (${JSON.stringify(f)})`);
  }
  await press('Enter'); await press(' ');
  f = await focused();
  expect(f.sent.length === 0, `Enter or Space on the disabled item posted ${JSON.stringify(f.sent)}`);
  expect(await b.evaluate(`window.sent.filter(m => ['taskMove', 'taskRename', 'taskSelect', 'taskDelete'].includes(m.type)).length === 0`), 'disabled move activation sent a task action');
  await press('Escape');
  f = await focused();
  expect(!f.open && f.isToggle, `Escape did not close the menu back onto its toggle (${JSON.stringify(f)})`);
  return failures;
}

// sidebar-row-inline-task-menu: exercise App → TaskWorkspace → TaskMenu with real browser input.
async function clickControl(selector, index = 0) {
  const point = await b.evaluate(`(() => { const e = document.querySelectorAll(${JSON.stringify(selector)})[${index}];
    if (!e) throw Error('Missing control: ' + ${JSON.stringify(selector)});
    e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
  await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point });
  await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point });
  await pause();
}
async function waitFor(expression, stage = expression) {
  for (let i = 0; i < 50; i++) {
    if (await b.evaluate(expression)) return;
    await pause();
  }
  const evidence = await b.evaluate(`({ online:navigator.onLine, sent:window.sent.map(m => m.type), stop:!!document.querySelector('.hps-btn-stop'), verifying:!!document.querySelector('[data-testid="verify-running"]'), toggles:Array.from(document.querySelectorAll('.tw-task-menu-toggle'), e => ({disabled:e.disabled, expanded:e.getAttribute('aria-expanded')})) })`);
  assert.fail(`Timed out at ${stage}: ${expression}; ${JSON.stringify(evidence)}`);
}
async function sidebar320(width = 1420, innerWidth = 320) {
  const data = config('personal');
  data.taskWorkspace.tasks[0] = { id: 't1', title: '가'.repeat(100), createdAt: 1796083200000, updatedAt: 1796083200000, messageCount: 12 };
  await openPage('personal', data, width);
  await b.evaluate(`(() => {
    const rail = document.querySelector('.tw-rail'), style = getComputedStyle(rail);
    const outer = ${innerWidth} + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
    document.querySelector('.tw-workspace').style.setProperty('--tw-rail-width', outer + 'px');
    rail.style.width = outer + 'px'; rail.style.boxSizing = 'border-box';
    document.activeElement?.blur();
  })()`);
  await pause();
}
async function rowGeometry() {
  return b.evaluate(`(() => {
    const rail = document.querySelector('.tw-rail'), row = document.querySelector('.tw-task-row'), task = row.querySelector('.tw-task');
    const title = task.querySelector('.tw-task-title'), meta = task.querySelector('.tw-task-meta'), toggle = row.querySelector('.tw-task-menu-toggle');
    const rect = e => { const r = e.getBoundingClientRect(); return { left:r.left, right:r.right, top:r.top, bottom:r.bottom, width:r.width, height:r.height }; };
    const ts = getComputedStyle(title), ms = getComputedStyle(meta), rs = getComputedStyle(rail);
    return { rail: rect(rail), innerLeft: rect(rail).left + parseFloat(rs.borderLeftWidth), innerWidth: rail.clientWidth,
      row: rect(row), task: rect(task), title: rect(title), meta: rect(meta), toggle: rect(toggle),
      titleText: title.textContent, titleOverflow: ts.textOverflow, titleWhiteSpace: ts.whiteSpace, titleClip: ts.overflowX,
      titleLineHeight: parseFloat(ts.lineHeight), titleScroll: title.scrollWidth, titleClient: title.clientWidth,
      metaChildrenFit: Array.from(meta.children).every(e => e.scrollWidth <= e.clientWidth),
      metaText: meta.textContent, metaLineHeight: parseFloat(ms.lineHeight), metaScroll: meta.scrollWidth, metaClient: meta.clientWidth,
      date: meta.querySelector('time').dateTime, dateText: meta.querySelector('time').textContent,
      railScroll: rail.scrollWidth, listScroll: row.parentElement.scrollWidth, listClient: row.parentElement.clientWidth,
      docScroll: document.documentElement.scrollWidth, viewport: document.documentElement.clientWidth };
  })()`);
}
const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) <= 0.5, `${label}: ${actual}, expected ${expected}`);
// source_event_id: 24361; source_sha: 0c8ec6a45f768b9b9a280078b7b2089057cefb0c
// reviewer_quote: extensions/hypeproof-chat/webview-ui/src/taskWorkspace.css:282의 강제 색상 모드 목록 패딩 4px가 :30의 사이드바 좌우 패딩 12px에 더해진다. 내부 폭 320px에서 행 폭은 296px가 아닌 288px, 좌우 여백은 16px가 된다. extensions/hypeproof-chat/test/task-menu-keyboard-browser.smoke.mjs:227은 일반 색상에서만 크기를 검사하고 :280의 강제 색상 검사는 버튼 표시와 테두리만 검사한다.
// Scenario review:24361:REQ-0798:1
async function test_tc_0841_sidebar_row_insets_and_contained_menu() {
  try {
    for (const width of [1420, 640]) for (const colors of ['none', 'active']) {
      await sidebar320(width);
      await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: colors }] });
      assert.equal(await b.evaluate(`matchMedia('(forced-colors: active)').matches`), colors === 'active');
      const r = await rowGeometry();
      await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.row.left + 20, y: r.row.top + 20 });
      assert.equal(await b.evaluate(`getComputedStyle(document.querySelector('.tw-task-menu-toggle')).opacity`), '1', 'hover shows the contained toggle');
      near(r.innerWidth, 320, 'sidebar interior');
      near(r.row.width, 296, 'row width');
      near(r.task.width, 296, 'clickable row width');
      near(r.row.left - r.innerLeft, 12, 'left inset');
      near(r.innerLeft + 320 - r.row.right, 12, 'right inset');
      assert.ok(r.toggle.left >= r.task.left && r.toggle.right <= r.task.right && r.toggle.top >= r.task.top && r.toggle.bottom <= r.task.bottom, 'the entire menu toggle is inside the row');
      assert.ok(r.railScroll <= r.innerWidth && r.listScroll <= r.listClient && r.docScroll <= r.viewport, 'ring room does not introduce horizontal scrolling');
    }
  } finally {
    await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'none' }] });
  }
}
async function test_tc_0842_existing_long_title_and_meta_stay_on_one_line() {
  await sidebar320();
  const r = await rowGeometry();
  assert.equal(r.titleText, '가'.repeat(100));
  assert.equal(r.titleWhiteSpace, 'nowrap');
  assert.equal(r.titleOverflow, 'ellipsis');
  assert.equal(r.titleClip, 'hidden');
  assert.ok(r.titleScroll > r.titleClient, 'existing title actually needs ellipsis');
  near(r.title.height, r.titleLineHeight, 'one title line');
  near(r.meta.height, r.metaLineHeight, 'one meta line');
  assert.match(r.metaText, /12/);
  assert.equal(r.date, new Date(1796083200000).toISOString());
  assert.ok(r.dateText.length > 0);
  assert.ok(r.title.bottom <= r.meta.top && r.title.right <= r.toggle.left && r.meta.right <= r.toggle.left, 'title and meta do not overlap the menu');
  assert.ok(r.metaChildrenFit && r.metaScroll <= r.metaClient && r.railScroll <= r.innerWidth && r.listScroll <= r.listClient && r.docScroll <= r.viewport, 'no clipped meta or horizontal scrolling');
}
// TC-1059
async function test_tc_0843_menu_toggle_hover_keyboard_and_open_visibility() {
  await sidebar320();
  const visible = () => b.evaluate(`(() => { const e = document.querySelector('.tw-task-menu-toggle'), s = getComputedStyle(e); return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0; })()`);
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1300, y: 850 });
  assert.equal(await visible(), false, 'idle toggle hidden');
  const r = await rowGeometry();
  assert.ok(r.toggle.left >= r.task.left && r.toggle.right <= r.task.right && r.toggle.top >= r.task.top && r.toggle.bottom <= r.task.bottom, 'toggle is inside row');
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r.row.left + 20, y: r.row.top + 20 });
  assert.equal(await visible(), true, 'row hover reveals toggle');
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1300, y: 850 });
  assert.equal(await visible(), false);
  await b.evaluate(`document.querySelector('.tw-task').focus()`);
  assert.equal(await visible(), true, 'focus within row reveals toggle');
  await press('Tab');
  assert.equal((await focused()).isToggle, true, 'keyboard reaches toggle');
  assert.equal(await visible(), true);
  await press('Enter');
  assert.equal((await focused()).open, true);
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1300, y: 850 });
  assert.equal(await visible(), true, 'open menu keeps toggle visible outside hover');
  await press('Escape');
  assert.equal(await visible(), true, 'restored keyboard focus keeps toggle visible');
  await b.evaluate('document.activeElement.blur()');
  assert.equal(await visible(), false);
  await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
  try {
    await b.evaluate(`document.querySelector('.tw-task-menu-toggle').focus()`);
    await press('Enter');
    assert.equal((await focused()).open, true);
    for (const point of [{ x: r.toggle.left + 10, y: r.toggle.top + 10 }, { x: 1300, y: 850 }]) {
      await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
      assert.equal(await visible(), true, 'forced colors: open toggle remains visible with or without hover');
      const state = await b.evaluate(`(() => {
        const toggle = document.querySelector('.tw-task-menu-toggle'), s = getComputedStyle(toggle);
        const probe = document.createElement('span');
        probe.style.cssText = 'color: Highlight; forced-color-adjust: none';
        document.body.append(probe);
        const highlight = getComputedStyle(probe).color;
        probe.remove();
        return { expanded: toggle.getAttribute('aria-expanded'), highlight,
          borders: ['Top', 'Right', 'Bottom', 'Left'].map(side => ({ side,
            color: s['border' + side + 'Color'], style: s['border' + side + 'Style'],
            width: parseFloat(s['border' + side + 'Width']) })) };
      })()`);
      assert.equal(state.expanded, 'true');
      for (const border of state.borders) {
        assert.equal(border.color, state.highlight, 'forced colors: open toggle has a system Highlight boundary on ' + border.side);
        assert.equal(border.style, 'solid');
        assert.ok(border.width >= 1, 'forced colors: the open boundary is drawn on ' + border.side);
      }
    }
    await press('Escape');
  } finally {
    await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'none' }] });
  }
}
// The host simulator answers only requests sent by the real composer/stop controls.
// App receives the same stream messages as production; no component busy prop is injected.
async function prepareIdleMenusWithStreamHost() {
  await openPage('personal');
  assert.equal(await b.evaluate('navigator.onLine'), true, 'browser fixture must be online for send and verify controls');
  await press('Enter');
  assert.equal((await focused()).open, true);
  await press('Escape');
  await clickControl('.hps-input textarea');
  await b.evaluate(`(() => {
    window.streamNumber = 0;
    window.runningStream = null;
    window.hostReceive = m => {
      const reply = data => window.dispatchEvent(new MessageEvent('message', { data: { ...data, activityId:m.activityId, taskId:m.taskId } }));
      if (m.type === 'sendMessage') {
        window.runningStream = 'sidebar-stream-' + ++window.streamNumber;
        window.startAnswer = () => reply({ type:'streamStart', streamId:window.runningStream, messageId:'sidebar-answer-' + window.streamNumber });
      } else if (m.type === 'cancelStream' && m.streamId === window.runningStream) {
        reply({ type:'streamStopped', streamId:window.runningStream });
        window.runningStream = null;
      }
    };
  })()`);
}
async function assertIdleMenusHidden(disabled, stage) {
  const rows = await b.evaluate(`Array.from(document.querySelectorAll('.tw-task-row'), row => {
    const toggle = row.querySelector('.tw-task-menu-toggle'), style = getComputedStyle(toggle), rect = row.getBoundingClientRect();
    return { hover:row.matches(':hover'), focus:row.matches(':focus-within'), expanded:toggle.getAttribute('aria-expanded'),
      disabled:toggle.disabled, opacity:Number(style.opacity), pointerEvents:style.pointerEvents,
      onScreen:rect.width > 0 && rect.height > 0 && rect.top >= 0 && rect.bottom <= innerHeight };
  })`);
  assert.equal(rows.length, 2, stage + ': both recent tasks are present');
  assert.equal(await b.evaluate(`!!document.querySelector('.tw-task-menu-panel')`), false, stage + ': menus closed');
  for (const row of rows) {
    assert.equal(row.onScreen, true, stage + ': row remains on screen');
    assert.equal(row.hover, false, stage + ': pointer outside row');
    assert.equal(row.focus, false, stage + ': focus outside row');
    assert.equal(row.expanded, 'false', stage + ': toggle closed');
    assert.equal(row.disabled, disabled, stage + ': real App busy state reaches toggle');
    assert.equal(row.opacity, 0, stage + ': idle toggle hidden even when disabled');
    assert.equal(row.pointerEvents, 'none', stage + ': hidden toggle cannot intercept clicks');
  }
}
async function sendSidebarQuestion() {
  await clickControl('.hps-input textarea');
  await b.send('Input.insertText', { text: '달은 왜 모양이 바뀌나요?' });
  const before = await b.evaluate(`window.sent.filter(m => m.type === 'sendMessage').length`);
  await press('Enter');
  await waitFor(`window.sent.filter(m => m.type === 'sendMessage').length === ${before + 1}`, 'composer sends question');
  await b.evaluate('window.startAnswer()');
  await waitFor(`!!document.querySelector('.hps-btn-stop')`, 'answer running indicator');
  await waitFor(`!!document.querySelector('.hps-btn-stop') && Array.from(document.querySelectorAll('.tw-task-menu-toggle')).every(e => e.disabled)`, 'answer running AND every menu disabled');
}

// source_event_id: 24361; source_sha: 0c8ec6a45f768b9b9a280078b7b2089057cefb0c
// reviewer_quote: extensions/hypeproof-chat/webview-ui/src/taskWorkspace.css:381의 숨김 선택자보다 :23의 .tw-workspace button:disabled가 우선하여, 응답 생성 또는 검사 실행으로 버튼이 비활성화되면 호버·초점·열림이 모두 없어도 opacity가 0.5가 된다. extensions/hypeproof-chat/test/task-menu-keyboard-browser.smoke.mjs:257은 실행 중 상태를 검사하지 않고, test/task-menu.test.tsx:83은 disabled 속성만 검사한다.
// Scenario review:24361:REQ-0800:1
// TC-1062
async function test_req_0800_response_generation_keeps_idle_menus_hidden() {
  await prepareIdleMenusWithStreamHost();
  await assertIdleMenusHidden(false, 'before sending');
  await sendSidebarQuestion();
  assert.deepEqual(await b.evaluate(`window.sent.filter(m => m.type === 'sendMessage').map(m => ({ text:m.text, taskId:m.taskId }))`),
    [{ text:'달은 왜 모양이 바뀌나요?', taskId:'t1' }]);
  await assertIdleMenusHidden(true, 'response generation');
  await clickControl('.tw-task-menu-toggle', 1);
  assert.equal((await focused()).open, false, 'idle B cannot open during answer');
  await clickControl('.hps-input textarea');
  const r = await rowGeometry();
  assert.ok(r.toggle.left >= r.task.left && r.toggle.right <= r.task.right && r.toggle.top >= r.task.top && r.toggle.bottom <= r.task.bottom, 'toggle is inside row');
  await b.send('Input.dispatchMouseEvent', { type:'mouseMoved', x:r.row.left + 20, y:r.row.top + 20 });
  assert.ok(await b.evaluate(`Number(getComputedStyle(document.querySelector('.tw-task-menu-toggle')).opacity) > 0`), 'busy row hover still reveals its disabled toggle');
  await b.send('Input.dispatchMouseEvent', { type:'mouseMoved', x:1300, y:850 });
  await assertIdleMenusHidden(true, 'after leaving busy row');
}

// source_event_id: 24361; source_sha: 0c8ec6a45f768b9b9a280078b7b2089057cefb0c
// reviewer_quote: extensions/hypeproof-chat/webview-ui/src/taskWorkspace.css:381의 숨김 선택자보다 :23의 .tw-workspace button:disabled가 우선하여, 응답 생성 또는 검사 실행으로 버튼이 비활성화되면 호버·초점·열림이 모두 없어도 opacity가 0.5가 된다. extensions/hypeproof-chat/test/task-menu-keyboard-browser.smoke.mjs:257은 실행 중 상태를 검사하지 않고, test/task-menu.test.tsx:83은 disabled 속성만 검사한다.
// Scenario review:24361:REQ-0800:2
// TC-1063
async function test_req_0800_verification_start_keeps_idle_menus_hidden() {
  await prepareIdleMenusWithStreamHost();
  await assertIdleMenusHidden(false, 'before verification');
  // The host opens the existing verification panel; the user enters a criterion and starts it.
  await b.evaluate(`(() => {
    window.verifyView = { available:true, reason:null, version:'sha256:' + 'a'.repeat(64),
      verification:{ state:'not_verified', open:[] }, report:null, held:[], run:null, proposals:[], running:false, notice:null };
    const publish = () => window.dispatchEvent(new MessageEvent('message', { data:{ type:'verifyState', view:structuredClone(window.verifyView) } }));
    window.hostReceive = m => {
      if (m.type === 'verifyStart') window.startVerification = () => { window.verifyView.running = true; publish(); };
    };
    publish();
  })()`);
  await waitFor(`!!document.querySelector('[data-testid="verify-criterion-input"]')`);
  await clickControl('[data-testid="verify-criterion-input"]');
  await b.send('Input.insertText', { text:'완료 버튼을 누르면 완료 안내가 보인다' });
  await clickControl('[data-testid="verify-start"]');
  await waitFor(`window.sent.some(m => m.type === 'verifyStart')`, 'verification start request');
  await clickControl('.tw-task-menu-toggle', 1);
  assert.equal((await focused()).open, true, 'B is open while the host prepares verification');
  await b.evaluate('window.startVerification()');
  await waitFor(`!!document.querySelector('[data-testid="verify-running"]')`, 'verification running indicator');
  await waitFor(`!!document.querySelector('[data-testid="verify-running"]') && Array.from(document.querySelectorAll('.tw-task-menu-toggle')).every(e => e.disabled)`, 'verification running AND every menu disabled');
  const requests = await b.evaluate(`window.sent.filter(m => m.type === 'verifyStart')`);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].taskId, 't1');
  assert.deepEqual(requests[0].criteria, [{ text:'완료 버튼을 누르면 완료 안내가 보인다', proposed_by:'student', confirmed:true }]);
  assert.match(await b.evaluate(`document.querySelector('[data-testid="verify-running"]').textContent`), /테스트 중/);
  assert.equal(await b.evaluate(`window.sent.some(m => m.type === 'sendMessage')`), false, 'verification alone drives busy');
  await waitFor(`!document.querySelector('.tw-task-menu-panel')`, 'running verification closes B menu');
  await clickControl('.hps-input textarea');
  await assertIdleMenusHidden(true, 'verification running');
  await clickControl('.tw-task-menu-toggle', 1);
  assert.equal((await focused()).open, false, 'idle B cannot open during verification');
}

// source_event_id: 24361; source_sha: 0c8ec6a45f768b9b9a280078b7b2089057cefb0c
// reviewer_quote: extensions/hypeproof-chat/webview-ui/src/taskWorkspace.css:381의 숨김 선택자보다 :23의 .tw-workspace button:disabled가 우선하여, 응답 생성 또는 검사 실행으로 버튼이 비활성화되면 호버·초점·열림이 모두 없어도 opacity가 0.5가 된다. extensions/hypeproof-chat/test/task-menu-keyboard-browser.smoke.mjs:257은 실행 중 상태를 검사하지 않고, test/task-menu.test.tsx:83은 disabled 속성만 검사한다.
// Scenario review:24361:REQ-0800:3
async function test_req_0800_stop_and_resend_keep_idle_menus_hidden() {
  await prepareIdleMenusWithStreamHost();
  await assertIdleMenusHidden(false, 'before first send');
  await sendSidebarQuestion();
  await assertIdleMenusHidden(true, 'first response');
  const firstStream = await b.evaluate('window.runningStream');
  await clickControl('.hps-btn-stop');
  await waitFor(`!document.querySelector('.hps-btn-stop') && !document.querySelector('.tw-task-menu-toggle').disabled`);
  assert.deepEqual(await b.evaluate(`window.sent.filter(m => m.type === 'cancelStream').map(m => m.streamId)`), [firstStream]);
  assert.equal(await b.evaluate('window.runningStream'), null, 'host acknowledged the stop');
  await assertIdleMenusHidden(false, 'after stop');
  await sendSidebarQuestion();
  assert.deepEqual(await b.evaluate(`window.sent.filter(m => m.type === 'sendMessage').map(m => m.text)`), ['달은 왜 모양이 바뀌나요?', '달은 왜 모양이 바뀌나요?']);
  assert.notEqual(await b.evaluate('window.runningStream'), firstStream, 'resend starts a new response');
  await assertIdleMenusHidden(true, 'after resend');
}

async function test_tc_0844_inactive_task_menu_offers_rename_and_move() {
  await openPage('personal');
  await clickControl('.tw-task-menu-toggle', 1);
  assert.deepEqual(await b.evaluate(`Array.from(document.querySelectorAll('[role="menuitem"]'), e => e.textContent)`), ['이름 변경', '그림 연습', '홈페이지', '발표 준비', '삭제']);
  assert.equal(await b.evaluate(`document.querySelector('[role="menu"]').getAttribute('aria-label')`), '작업 메뉴: 둘째 작업');
  assert.equal(await b.evaluate(`document.querySelector('[role="menu"] [role="group"]').textContent.includes('다른 활동으로 옮기기')`), true);
  assert.equal(await b.evaluate(`document.querySelector('.tw-task[aria-current="page"] .tw-task-title').textContent`), '반 소개 페이지');
}
async function test_tc_0845_unavailable_move_keeps_rename_and_visible_reason() {
  const data = config('personal');
  data.taskMove = { allowed: false, reason: '다른 개인 활동이 없습니다' };
  await openPage('personal', data);
  await clickControl('.tw-task-menu-toggle', 1);
  assert.equal((await focused()).ax.name, '이름 변경');
  assert.equal((await focused()).ax.disabled, false);
  await press('ArrowDown');
  const move = await focused();
  assert.equal(move.ax.name, '다른 활동으로 옮기기');
  assert.equal(move.ax.disabled, true);
  assert.equal(move.ax.description, data.taskMove.reason);
  assert.equal(move.reasonShown, true);
  await clickControl('[role="menuitem"][aria-disabled="true"]');
  await press('Enter'); await press(' ');
  assert.equal((await focused()).sent.length, 0);
  await press('Home'); await press('Enter');
  assert.equal(await b.evaluate(`window.sent.filter(m => m.type === 'taskSelect').at(-1)?.id`), 't2', 'rename remains usable');
}
async function test_tc_0846_rename_selects_owner_then_saves_with_failure_retry_and_stale_replies() {
  const data = config('personal');
  await openPage('personal', data);
  // Model the existing host contract: select is delayed; rename only accepts the active task,
  // persists that task, publishes config/state, then answers with the request and task IDs.
  await b.evaluate(`(() => {
    window.hostState = ${JSON.stringify(data)};
    window.reply = data => window.dispatchEvent(new MessageEvent('message', { data }));
    window.publish = () => { window.reply({ type:'config', config:structuredClone(window.hostState) }); window.reply({ type:'taskWorkspaceState', view:structuredClone(window.hostState.taskWorkspace) }); };
    window.pendingSelect = null; window.pendingSave = null; window.rejected = [];
    window.hostReceive = m => {
      if (m.type !== 'taskSelect' && m.type !== 'taskRename') return;
      if (m.taskId !== window.hostState.taskWorkspace.activeTaskId) { window.rejected.push(m); return; }
      if (m.type === 'taskSelect') window.pendingSelect = m;
      else window.pendingSave = m;
    };
    window.selectReply = (deferConfig = false) => { window.hostState.taskWorkspace.activeTaskId = window.pendingSelect.id; window.hostState.taskWorkspace.revision++; window.pendingSelect = null;
      if (deferConfig) window.reply({ type:'taskWorkspaceState', view:structuredClone(window.hostState.taskWorkspace) }); else window.publish(); };
    window.saveReply = saved => { const m = window.pendingSave; window.pendingSave = null;
      if (saved) { window.hostState.taskWorkspace.tasks.find(t => t.id === m.taskId).title = m.title; window.hostState.taskWorkspace.revision++; window.publish(); }
      else window.reply({ type:'taskWorkspaceError', error:'이름을 저장하지 못했습니다. 다시 시도해 주세요.' });
      window.reply({ type:'taskRenameResult', requestId:m.requestId, taskId:m.taskId, saved });
    };
  })()`);
  await clickControl('.tw-task-menu-toggle', 1);
  await press('Enter');
  assert.equal(await b.evaluate('window.pendingSelect?.id'), 't2');
  assert.equal(await b.evaluate(`document.querySelector('.tw-task[aria-current="page"] .tw-task-title').textContent`), '반 소개 페이지');
  assert.equal(await b.evaluate(`!!document.querySelector('.tw-rename')`), false, 'do not edit A while B selection is delayed');
  assert.equal(await b.evaluate(`window.sent.some(m => m.type === 'taskRename')`), false);
  await b.evaluate('window.selectReply(true)');
  await waitFor(`!!document.querySelector('.tw-rename input')`);
  assert.equal(await b.evaluate(`document.querySelector('.tw-rename input').value`), '둘째 작업');
  await b.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2 });
  await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2 });
  await b.send('Input.insertText', { text: '과학 과제' });
  await press('Enter');
  const first = await b.evaluate('window.pendingSave');
  assert.equal(first?.taskId, 't2', 'save owns B even when workspace state arrives before bridge config'); assert.equal(first.title, '과학 과제');
  await b.evaluate('window.publish()');
  await pause();
  assert.equal(await b.evaluate(`document.activeElement === document.querySelector('.tw-rename input')`), true, 'delayed config must not move rename focus to the remounted composer');
  await b.evaluate(`window.reply({ type:'taskRenameResult', requestId:'foreign', taskId:'t2', saved:true })`);
  await pause();
  assert.equal(await b.evaluate(`document.querySelector('.tw-rename input').readOnly`), true);
  await b.evaluate('window.saveReply(false)');
  await waitFor(`!!document.querySelector('#task-rename-error')`);
  assert.equal(await b.evaluate(`document.querySelector('.tw-rename input').value`), '과학 과제');
  assert.match(await b.evaluate(`document.querySelector('#task-rename-error').textContent`), /다시 시도/);
  assert.equal(await b.evaluate(`document.activeElement === document.querySelector('.tw-rename input') && !document.activeElement.readOnly`), true, 'failed save keeps the editor ready for a keyboard retry');
  assert.deepEqual(await b.evaluate(`Array.from(document.querySelectorAll('.tw-task-title'), e => e.textContent)`), ['반 소개 페이지', '둘째 작업'], 'failed save changes neither row');
  await press('Enter');
  const retry = await b.evaluate('window.pendingSave');
  assert.ok(retry, 'Enter retries the failed rename');
  assert.equal(retry.taskId, 't2'); assert.notEqual(retry.requestId, first.requestId);
  assert.equal(retry.title, '과학 과제', 'retry sends the retained input');
  assert.equal(await b.evaluate(`window.sent.filter(m => m.type === 'taskRename').length`), 2, 'one initial save and one retry');
  assert.equal(await b.evaluate(`window.sent.some(m => m.type === 'sendMessage')`), false, 'retry Enter never submits the composer');
  await b.evaluate(`window.reply({ type:'taskRenameResult', requestId:${JSON.stringify(first.requestId)}, taskId:'t2', saved:true }); window.reply({ type:'taskRenameResult', requestId:${JSON.stringify(retry.requestId)}, taskId:'t1', saved:true });`);
  await pause();
  assert.equal(await b.evaluate(`document.querySelector('.tw-rename input').readOnly`), true, 'old request and wrong task replies ignored');
  await clickControl('.hps-input textarea');
  await b.evaluate('window.publish()');
  await pause();
  assert.equal(await b.evaluate(`document.activeElement === document.querySelector('.hps-input textarea')`), true, 'config preserves a deliberate move out of the rename editor');
  await b.evaluate('window.saveReply(true)');
  await waitFor(`!document.querySelector('.tw-rename')`);
  assert.deepEqual(await b.evaluate(`Array.from(document.querySelectorAll('.tw-task-title'), e => e.textContent)`), ['반 소개 페이지', '과학 과제']);
  assert.deepEqual(await b.evaluate('window.rejected'), []);
  // A task switch while a later save is pending invalidates its UI response.
  await clickControl('.tw-task-menu-toggle', 1); await press('Enter');
  await press('Enter');
  const late = await b.evaluate('window.pendingSave');
  assert.equal(late.taskId, 't2');
  await clickControl('.tw-task', 0);
  await b.evaluate('window.selectReply()');
  await waitFor(`!document.querySelector('.tw-rename')`);
  await clickControl('.tw-task-menu-toggle', 0); await press('Enter');
  await b.evaluate(`window.reply({ type:'taskRenameResult', requestId:${JSON.stringify(late.requestId)}, taskId:'t2', saved:false })`);
  await pause();
  assert.equal(await b.evaluate(`document.querySelector('.tw-rename input').value`), '반 소개 페이지');
  assert.equal(await b.evaluate(`!!document.querySelector('#task-rename-error')`), false);
}
async function test_tc_0847_move_uses_menu_owner_and_destination_and_guards_pending_request() {
  await openPage('personal');
  await clickControl('.tw-task-menu-toggle', 1); await press('ArrowDown'); await press('Enter');
  const sent = await b.evaluate(`window.sent.filter(m => m.type === 'taskMove')`);
  assert.equal(sent.length, 1); assert.equal(sent[0].id, 't2'); assert.equal(sent[0].destination, 'ref-b');
  assert.equal(sent[0].taskId, 't1'); assert.ok(sent[0].requestId);
  await clickControl('.tw-task-menu-toggle', 1); await press('End'); await press('ArrowUp'); await press('Enter');
  assert.equal(await b.evaluate(`window.sent.filter(m => m.type === 'taskMove').length`), 1);
  await b.evaluate(`window.dispatchEvent(new MessageEvent('message', { data:{ type:'taskMoveResult', requestId:'foreign', moved:true, title:'늦은 작업', destination:'다른 활동' } }))`);
  await pause();
  assert.equal(await b.evaluate(`document.querySelector('.tw-move-status').textContent`), '');
  await clickControl('.tw-task-menu-toggle', 1); await press('End'); await press('ArrowUp'); await press('Enter');
  assert.equal(await b.evaluate(`window.sent.filter(m => m.type === 'taskMove').length`), 1);
  await b.evaluate(`window.dispatchEvent(new MessageEvent('message', { data:{ type:'taskMoveResult', requestId:${JSON.stringify(sent[0].requestId)}, moved:false } }))`);
  await pause();
  await clickControl('.tw-task-menu-toggle', 1); await press('ArrowDown'); await press('Enter');
  const retry = await b.evaluate(`window.sent.filter(m => m.type === 'taskMove')`);
  assert.equal(retry.length, 2); assert.equal(retry[1].id, 't2'); assert.equal(retry[1].destination, 'ref-b');
  assert.notEqual(retry[1].requestId, sent[0].requestId);
}

// TC-0865 — deleting from 최근 작업 in the real webview, by mouse. The host is played by the test: it answers a
// taskDelete the way chatPanelProvider does (taskWorkspaceState without the task, then taskDeleteResult).
// Returns false when there is nothing to click, else the click point and what was under it just before the press.
async function click(selector, text) {
  const rect = await b.evaluate(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(selector)})].find((n) => ${JSON.stringify(text ?? null)} === null || n.textContent === ${JSON.stringify(text ?? null)});
    if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2, hit = document.elementFromPoint(x, y);
    const name = (n) => n ? n.tagName.toLowerCase() + [...n.classList].map((c) => '.' + c).join('') + (n.getAttribute('aria-label') ? '[aria-label="' + n.getAttribute('aria-label') + '"]' : '') : null;
    return { x, y, w: r.width, h: r.height, hit: { element: name(hit), onTarget: !!hit && e.contains(hit) } }; })()`);
  if (!rect || !rect.w || !rect.h) return false;
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await b.send('Input.dispatchMouseEvent', { type, x: rect.x, y: rect.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1 });
  await pause(120);
  return rect;
}
const rail = () => b.evaluate(`({ count: document.querySelectorAll('.tw-task').length,
  titles: [...document.querySelectorAll('.tw-task .tw-task-title')].map((e) => e.textContent),
  deletes: window.sent.filter((m) => m.type === 'taskDelete'),
  confirming: [...document.querySelectorAll('.tw-task-menu-panel [role="menuitem"]')].some((e) => e.textContent === '삭제 확인'),
  status: document.body.textContent.includes('작업을 삭제했어요.') })`);
// Clicks a task's ⋯ toggle and returns null once its menu is open: aria-expanded="true" and a visible panel for that
// task. Otherwise it returns why not, with what was under the click point, the toggle's disabled and aria-expanded,
// and the types of every message the page has posted. TC-0865's empty case failed once in 114 CI attempts (run
// 49950879777) with the menu not open and nothing to tell a missed click from a menu that closed again; the click is
// not retried, so the next occurrence carries its own evidence.
async function openMenuOf(title) {
  const toggle = `.tw-task-menu-toggle[aria-label="작업 메뉴: ${title}"]`;
  const clicked = await click(toggle);
  const state = await b.evaluate(`(() => { const t = document.querySelector(${JSON.stringify(toggle)}), panel = document.querySelector('.tw-task-menu-panel'), r = panel?.getBoundingClientRect();
    return { disabled: t ? t.disabled : null, expanded: t ? t.getAttribute('aria-expanded') : null,
      panel: panel ? { of: panel.getAttribute('aria-label'), visible: r.width > 0 && r.height > 0 && getComputedStyle(panel).visibility === 'visible' && getComputedStyle(panel).display !== 'none' } : null,
      sent: window.sent.map((m) => m.type) }; })()`);
  if (clicked && state.expanded === 'true' && state.panel?.visible && state.panel.of === `작업 메뉴: ${title}`) return null;
  return `the ⋯ menu of ${title} did not open: ${JSON.stringify({ clickedAt: clicked ? clicked.hit : 'nothing to click', ...state })}`;
}
async function hostDeletes(request, id) {
  const view = { scope: 's-delete', revision: 2, activeTaskId: 't1', sourceSelection: null, tasks: DELETE_TASKS.filter((t) => t.id !== id) };
  await b.evaluate(`window.dispatchEvent(new MessageEvent('message', { data: { type: 'taskWorkspaceState', view: ${JSON.stringify(view)} } }))`);
  await b.evaluate(`window.dispatchEvent(new MessageEvent('message', { data: { type: 'taskDeleteResult', requestId: ${JSON.stringify(request.requestId)}, deleted: true } }))`);
  await pause(200);
}

// Scenario review:29054:TC-0865:1
// TC-0865
async function tc_0865_empty_task_deleted_without_confirm_leaves_two_sessions(breakPage) {
  const failures = [];
  const expect = (ok, msg) => { if (!ok) failures.push('tc_0865 empty: ' + msg); };
  await openPage('delete');
  if (breakPage) await b.evaluate(breakPage);
  let r = await rail();
  expect(r.count === 3, `최근 작업 shows ${r.count} sessions before deleting, want 3`);
  const closed = await openMenuOf('빈 새 작업');
  if (closed) return [...failures, 'tc_0865 empty: ' + closed];
  expect(await click('.tw-task-menu-panel [role="menuitem"]', '삭제'), '삭제 is not in the open ⋯ menu');
  r = await rail();
  expect(!r.confirming, 'an empty 새 작업 asked for confirmation');
  expect(r.deletes.length === 1 && r.deletes[0].id === 't3', `삭제 posted ${JSON.stringify(r.deletes)}, want one taskDelete of t3`);
  if (r.deletes.length) await hostDeletes(r.deletes[0], 't3');
  r = await rail();
  expect(r.count === 2, `최근 작업 shows ${r.count} sessions after deleting, want 2`);
  expect(!r.titles.some((t) => t.includes('빈 새 작업')), `the deleted session is still listed: ${JSON.stringify(r.titles)}`);
  expect(r.status, '작업을 삭제했어요. is not shown');
  return failures;
}

// Scenario review:29054:TC-0865:2
// TC-0865
async function tc_0865_task_with_messages_deleted_after_confirm_leaves_two_sessions() {
  const failures = [];
  const expect = (ok, msg) => { if (!ok) failures.push('tc_0865 confirm: ' + msg); };
  await openPage('delete');
  expect((await rail()).count === 3, '최근 작업 does not start with 3 sessions');
  const closed = await openMenuOf('그림 연습 기록');
  if (closed) return [...failures, 'tc_0865 confirm: ' + closed];
  expect(await click('.tw-task-menu-panel [role="menuitem"]', '삭제'), '삭제 is not in the open ⋯ menu');
  let r = await rail();
  expect(r.confirming && r.deletes.length === 0, `삭제 on a session with messages did not stop at 삭제 확인 (${JSON.stringify(r)})`);
  expect(await click('.tw-task-menu-panel [role="menuitem"]', '삭제 확인'), '삭제 확인 could not be clicked');
  // A second press while the host has not answered yet sends nothing more.
  if (!(await openMenuOf('그림 연습 기록')) && await click('.tw-task-menu-panel [role="menuitem"]', '삭제')) await click('.tw-task-menu-panel [role="menuitem"]', '삭제 확인');
  r = await rail();
  expect(r.deletes.length === 1 && r.deletes[0].id === 't2', `삭제 확인 posted ${JSON.stringify(r.deletes)}, want exactly one taskDelete of t2`);
  if (r.deletes.length) await hostDeletes(r.deletes[0], 't2');
  r = await rail();
  expect(r.count === 2, `최근 작업 shows ${r.count} sessions after deleting, want 2`);
  expect(!r.titles.some((t) => t.includes('그림 연습 기록')), `the deleted session is still listed: ${JSON.stringify(r.titles)}`);
  return failures;
}

// Scenario review:29054:TC-0865:3
// TC-0865
async function tc_0865_cancel_keeps_three_sessions() {
  const failures = [];
  const expect = (ok, msg) => { if (!ok) failures.push('tc_0865 cancel: ' + msg); };
  await openPage('delete');
  const closed = await openMenuOf('그림 연습 기록');
  if (closed) return [...failures, 'tc_0865 cancel: ' + closed];
  expect(await click('.tw-task-menu-panel [role="menuitem"]', '삭제'), '삭제 is not in the open ⋯ menu');
  expect((await rail()).confirming, '삭제 on a session with messages did not ask first');
  expect(await click('.tw-task-menu-panel [role="menuitem"]', '취소'), '취소 could not be clicked');
  await pause(200);
  const r = await rail();
  expect(r.deletes.length === 0, `취소 posted ${JSON.stringify(r.deletes)}, want no taskDelete`);
  expect(r.count === 3 && r.titles.some((t) => t.includes('그림 연습 기록')), `최근 작업 shows ${r.count} sessions after 취소 (${JSON.stringify(r.titles)}), want 3`);
  return failures;
}

// The two ways TC-0865's menu can stay shut, each of which must fail with the evidence that names it.
const CLOSED_MENUS = {
  'a cover takes the click': [`document.body.insertAdjacentHTML('beforeend', '<div class="test-cover" style="position:fixed;inset:0;z-index:2147483647"></div>')`,
    '"element":"div.test-cover","onTarget":false'],
  'the toggle is disabled': [`document.querySelector('.tw-task-menu-toggle[aria-label="작업 메뉴: 빈 새 작업"]').disabled = true`, '"disabled":true,"expanded":"false"'],
};


async function test_tc_1058_sidebar_280_has_two_single_lines() {
  for (const colors of ['none', 'active']) {
    try {
      await sidebar320(1420, 280);
      await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: colors }] });
      const r = await rowGeometry();
      near(r.innerWidth, 280, 'sidebar interior');
      near(r.row.width, 256, 'row width');
      near(r.task.width, 256, 'clickable row width');
      near(r.row.left - r.innerLeft, 12, 'left inset');
      near(r.innerLeft + r.innerWidth - r.row.right, 12, 'right inset');
      assert.equal(r.titleText, '가'.repeat(100));
      assert.equal(r.titleWhiteSpace, 'nowrap');
      assert.equal(r.titleOverflow, 'ellipsis');
      assert.equal(r.titleClip, 'hidden');
      assert.ok(r.titleScroll > r.titleClient, 'long title actually overflows');
      near(r.title.height, r.titleLineHeight, 'single title line');
      near(r.meta.height, r.metaLineHeight, 'single meta line');
      assert.match(r.metaText, /12/);
      assert.equal(r.date, new Date(1796083200000).toISOString());
      assert.ok(r.dateText.length > 0);
      assert.ok(r.title.bottom <= r.meta.top && r.title.right <= r.toggle.left && r.meta.right <= r.toggle.left);
      assert.ok(r.railScroll <= r.innerWidth && r.docScroll <= r.viewport);
    } finally {
      await b.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'none' }] });
    }
  }
}

async function test_tc_1061_rename_move_delete_keyboard_and_pointer() {
  const data = config('personal');
  data.taskMove = { allowed:true, destinations:[{ ref:'ref-b', name:'그림 연습' }, { ref:'ref-c', name:'<b>홈페이지</b>' }] };
  data.taskWorkspace.tasks[0].messageCount = 1;
  await openPage('personal', data);
  await press('Enter');
  assert.deepEqual(await b.evaluate(`Array.from(document.querySelectorAll('.tw-task-menu-panel [role="menuitem"]'), e => e.textContent)`), ['이름 변경', '그림 연습', '<b>홈페이지</b>', '삭제']);
  assert.equal(await b.evaluate(`!!document.querySelector('.tw-task-menu-panel b')`), false);
  for (const [key, want] of [['ArrowUp',3], ['ArrowDown',0], ['End',3], ['Home',0], ['ArrowDown',1], ['ArrowDown',2]]) {
    await press(key);
    assert.equal((await focused()).item, want, key);
  }
  await press('Enter');
  const moved = await b.evaluate(`window.sent.filter(m => m.type === 'taskMove')`);
  assert.equal(moved.length, 1);
  assert.equal(moved[0].id, 't1');
  assert.equal(moved[0].destination, 'ref-c');
  await openPage('personal', data);
  assert.equal(await openMenuOf('둘째 작업'), null);
  assert.ok(await click('.tw-task-menu-panel [role="menuitem"]', '그림 연습'));
  const pointerMove = await b.evaluate(`window.sent.filter(m => m.type === 'taskMove')`);
  assert.equal(pointerMove.length, 1);
  assert.equal(pointerMove[0].id, 't2');
  assert.equal(pointerMove[0].destination, 'ref-b');
  // One-message A asks before deleting, including when activated by keyboard.
  assert.equal(await openMenuOf('반 소개 페이지'), null);
  await press('End'); await press('Enter');
  assert.equal((await rail()).deletes.length, 0);
  assert.equal((await rail()).confirming, true);
  await click('.tw-task-menu-panel [role="menuitem"]', '취소');
  assert.equal((await rail()).deletes.length, 0);
  assert.equal((await rail()).count, 2);
  await click('.tw-task-menu-panel [role="menuitem"]', '삭제');
  await click('.tw-task-menu-panel [role="menuitem"]', '삭제 확인');
  assert.equal((await rail()).deletes.length, 1);
  assert.equal((await rail()).deletes[0].id, 't1');
  // A fresh page isolates the zero-message B request from A's pending deletion.
  await openPage('personal', data);
  assert.equal(await openMenuOf('둘째 작업'), null);
  await click('.tw-task-menu-panel [role="menuitem"]', '삭제');
  assert.equal((await rail()).confirming, false);
  assert.equal((await rail()).deletes.length, 1);
  assert.equal((await rail()).deletes[0].id, 't2');
  assert.deepEqual(await classTask(), [], 'class move: focusable disabled item, visible AX description, Enter/Space inert');
}

const MUTANTS = {
  'the reason is not the description': `document.querySelector('.tw-task-menu-panel [aria-disabled]').removeAttribute('aria-describedby')`,
  'disabled instead of aria-disabled': `(() => { const e = document.querySelector('.tw-task-menu-panel [aria-disabled]'); e.removeAttribute('aria-disabled'); e.disabled = true; })()`,
  'the reason is hidden': `document.querySelector('.tw-task-menu-reason').style.display = 'none'`,
};

let failures = [];
try {
  for (const test of [test_tc_0841_sidebar_row_insets_and_contained_menu, test_tc_0842_existing_long_title_and_meta_stay_on_one_line, test_tc_0843_menu_toggle_hover_keyboard_and_open_visibility, test_req_0800_response_generation_keeps_idle_menus_hidden, test_req_0800_verification_start_keeps_idle_menus_hidden, test_req_0800_stop_and_resend_keep_idle_menus_hidden, test_tc_0844_inactive_task_menu_offers_rename_and_move, test_tc_0845_unavailable_move_keeps_rename_and_visible_reason, test_tc_0846_rename_selects_owner_then_saves_with_failure_retry_and_stale_replies, test_tc_0847_move_uses_menu_owner_and_destination_and_guards_pending_request, test_tc_1058_sidebar_280_has_two_single_lines, test_tc_1061_rename_move_delete_keyboard_and_pointer]) {
    try { await test(); console.log("PASS " + test.name); } catch (error) { failures.push(test.name + ": " + error.stack); }
  }
  for (const test of [personal, classTask]) {
    const caught = await test();
    if (!caught.length) console.log("PASS " + test.name);
    failures.push(...caught);
  }
  for (const [label, js] of Object.entries(MUTANTS)) {
    const caught = await classTask(js);
    if (caught.length === 0) failures.push(`self-test: "${label}" was not caught`);
    else console.log(`  self-test caught: ${label} (${caught.length}: ${caught[0]})`);
  }
  for (const [label, [js, evidence]] of Object.entries(CLOSED_MENUS)) {
    const caught = await tc_0865_empty_task_deleted_without_confirm_leaves_two_sessions(js);
    if (caught.length !== 1 || !caught[0].includes('did not open') || !caught[0].includes(evidence)) failures.push(`self-test: "${label}" was not reported with ${evidence}: ${JSON.stringify(caught)}`);
    else console.log(`  self-test caught: ${label} (${caught[0]})`);
  }
  for (const test of [tc_0865_empty_task_deleted_without_confirm_leaves_two_sessions, tc_0865_task_with_messages_deleted_after_confirm_leaves_two_sessions, tc_0865_cancel_keeps_three_sessions]) {
    const caught = await test();
    if (caught.length === 0) console.log(`  PASS ${test.name}`);
    failures.push(...caught);
  }
} finally { await b.close(); server.close(); rmSync(temp, { recursive: true, force: true }); }
if (failures.length) { console.error(failures.map((f) => '  FAIL ' + f).join('\n')); console.error(`task-menu-keyboard: ${failures.length} failed`); process.exit(1); }
console.log('PASS task menu keyboard: arrows wrap, Home/End, Escape returns to the toggle, Tab closes, Enter moves once; the class item is a focusable, disabled menuitem described by its shown reason; Enter/Space send nothing; three broken DOMs caught; deleting one of three sessions leaves two in 최근 작업, 취소 keeps three');
