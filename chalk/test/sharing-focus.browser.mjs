// Real /sharing route and browser input; only the Service responses are synthetic.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';
const { default: app } = await import('../src/index.ts');
const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER === '1') throw Error('sharing-focus.browser: Chromium required');
  console.log('NOT RUN sharing-focus.browser: no Chromium'); process.exit(0);
}
const page = await app.fetch(new Request('https://chalk.test/sharing'), { ENVIRONMENT: 'test' });
assert.equal(page.status, 200);
const html = await page.text();
const sockets = new Set(), gets = [];
// plan: one entry per GET, consumed in order: 'ok' | '500' | 'hold'. Held responses wait in `held`.
let plan = [], held = [], shares = [], browser;
const record = id => ({ id, kind: 'help', recipient_id: 'teacher-' + id, status: 'received', expires_at: 2000000000, content: {} });
function send(res, mode) {
  if (mode === '500') { res.writeHead(500, { 'content-type': 'application/json' }); res.end('{}'); return; }
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ shares, share_records: [] }));
}
const server = createServer((req, res) => {
  if (req.url === '/sharing') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(html); return; }
  if (req.url === '/v1/classroom/shares' && req.method === 'GET') {
    const mode = plan.shift() ?? 'ok'; gets.push(mode);
    if (mode === 'hold') { held.push(res); return; }
    send(res, mode); return;
  }
  if (req.method === 'DELETE') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{}'); return; }
  res.writeHead(404); res.end();
});
server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}/sharing`;
async function until(predicate, description) {
  for (let i = 0; i < 250; i++) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw Error('Timed out: ' + description);
}
async function click(selector) {
  const point = await browser.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing button or field');e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  await browser.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point });
  await browser.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point });
}
async function fill(selector, text) {
  await click(selector); await browser.evaluate(`document.querySelector(${JSON.stringify(selector)}).select()`);
  await browser.send('Input.insertText', { text });
}
async function pressEnterOn(selector) {
  await browser.evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
  await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
  await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
}
const state = () => browser.evaluate(`(()=>{const $=id=>document.getElementById(id),a=document.activeElement,r=$('retry');return {
 status:$('status').textContent,records:$('records').textContent,cards:$('records').querySelectorAll('article').length,
 retry:!!r&&r.getClientRects().length>0,retryDisabled:!!r&&r.disabled,
 activeIsBody:a===document.body||!a,activeId:a?a.id:null,activeInRecords:!!a&&$('records').contains(a),
 activeIsRetry:!!r&&a===r,errors:window.testErrors};})()`);
async function accessibleButtonNames() {
  await browser.send('Accessibility.enable');
  const tree = await browser.send('Accessibility.getFullAXTree');
  return tree.nodes.filter(n => !n.ignored && n.role?.value === 'button').map(n => n.name?.value);
}
async function open(first) {
  plan = [first]; held = []; gets.length = 0; shares = [record('a')];
  const loaded = browser.waitForEvent(e => e.method === 'Page.loadEventFired', 'sharing page load');
  await browser.send('Page.navigate', { url }); await loaded;
  await until(() => browser.evaluate(`typeof document.getElementById('login')?.onsubmit==='function'`), 'page ready');
  await browser.evaluate(`window.testErrors=[];window.addEventListener('error',e=>window.testErrors.push(e.message));window.addEventListener('unhandledrejection',e=>window.testErrors.push(String(e.reason)))`);
  await fill('#token', 'synthetic-sharing-token'); await click('#login button');
  await until(async () => { const s = await state(); return s.retry || s.cards > 0; }, 'first list result');
}
async function withdrawFirstCard() {
  await browser.evaluate(`[...document.querySelectorAll('#records button')].find(b=>b.textContent.trim()==='공유 철회·삭제').setAttribute('data-test-action','current')`);
  await click('[data-test-action="current"]');
  await until(() => browser.evaluate(`!!document.querySelector('dialog[open]')`), 'withdraw dialog');
  plan = ['hold']; shares = [];
  await browser.evaluate(`document.getElementById('withdrawal-confirm').setAttribute('data-test-action','confirm')`);
  await click('[data-test-action="confirm"]');
  await until(() => held.length === 1, 'automatic refresh held');
}
try {
  browser = await launch(bin);
  await browser.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });

  // TC-0325
  await test('test_tc_0325_refresh_and_retry_have_different_accessible_names', async () => {
    console.log('  run  chalk/test/sharing-focus.browser.mjs#test_tc_0325_refresh_and_retry_have_different_accessible_names');
    await open('500');
    await until(async () => (await state()).retry, 'retry button');
    const names = (await accessibleButtonNames()).filter(n => /다시 불러오기/.test(n ?? ''));
    assert.equal(names.length, 2, 'both buttons are exposed: ' + JSON.stringify(names));
    assert.notEqual(names[0], names[1]);
    assert.deepEqual((await state()).errors, []);
    console.log('  ok  test_tc_0325_refresh_and_retry_have_different_accessible_names');
  });

  // TC-0326
  await test('test_tc_0326_successful_retry_keeps_focus_on_records_or_refresh', async () => {
    console.log('  run  chalk/test/sharing-focus.browser.mjs#test_tc_0326_successful_retry_keeps_focus_on_records_or_refresh');
    await open('500');
    await until(async () => (await state()).retry, 'retry button');
    plan = ['ok']; await pressEnterOn('#retry');
    await until(async () => (await state()).cards === 1, 'list rendered');
    await until(async () => { const s = await state(); return !s.activeIsBody; }, 'focus is not lost');
    const s = await state();
    assert.ok(s.activeId === 'refresh' || s.activeInRecords || s.activeId === 'records', 'focus on refresh or records, got ' + s.activeId);
    assert.deepEqual(s.errors, []);
    console.log('  ok  test_tc_0326_successful_retry_keeps_focus_on_records_or_refresh');
  });

  // TC-0327
  await test('test_tc_0327_failed_retry_focuses_new_retry_button', async () => {
    console.log('  run  chalk/test/sharing-focus.browser.mjs#test_tc_0327_failed_retry_focuses_new_retry_button');
    await open('500');
    await until(async () => (await state()).retry, 'retry button');
    plan = ['500']; const before = gets.length; await pressEnterOn('#retry');
    await until(() => gets.length > before, 'second request');
    await until(async () => { const s = await state(); return s.retry && !s.retryDisabled && s.activeIsRetry; }, 'new retry button focused');
    const s = await state();
    assert.equal(s.activeIsRetry, true); assert.equal(s.retryDisabled, false); assert.deepEqual(s.errors, []);
    console.log('  ok  test_tc_0327_failed_retry_focuses_new_retry_button');
  });

  // TC-0328
  await test('test_tc_0328_refresh_pressed_during_withdrawal_refresh_still_confirms_withdrawal', async () => {
    console.log('  run  chalk/test/sharing-focus.browser.mjs#test_tc_0328_refresh_pressed_during_withdrawal_refresh_still_confirms_withdrawal');
    await open('ok');
    await withdrawFirstCard();
    // The confirmation dialog is modal while the automatic refresh runs, so the press is dispatched on the button itself.
    plan = ['hold']; await browser.evaluate(`document.getElementById('refresh').click()`);
    await until(() => held.length === 2, 'second refresh held');
    send(held[0], 'ok');
    await new Promise(resolve => setTimeout(resolve, 100));
    send(held[1], 'ok');
    await until(async () => (await state()).status === '공유를 철회했습니다.', 'withdrawal message after second refresh');
    const s = await state();
    assert.equal(s.cards, 0); assert.equal(s.retry, false); assert.deepEqual(s.errors, []);
    console.log('  ok  test_tc_0328_refresh_pressed_during_withdrawal_refresh_still_confirms_withdrawal');
  });

  // TC-0329
  await test('test_tc_0329_superseded_refresh_succeeds_but_newer_fails_shows_failure', async () => {
    console.log('  run  chalk/test/sharing-focus.browser.mjs#test_tc_0329_superseded_refresh_succeeds_but_newer_fails_shows_failure');
    await open('ok');
    await withdrawFirstCard();
    // The confirmation dialog is modal while the automatic refresh runs, so the press is dispatched on the button itself.
    plan = ['hold']; await browser.evaluate(`document.getElementById('refresh').click()`);
    await until(() => held.length === 2, 'second refresh held');
    send(held[0], 'ok');
    await new Promise(resolve => setTimeout(resolve, 100));
    send(held[1], '500');
    await until(async () => (await state()).retry, 'failure and retry button');
    await new Promise(resolve => setTimeout(resolve, 100));
    const s = await state();
    assert.notEqual(s.status, '공유를 철회했습니다.'); assert.match(s.records, /기록을 불러오지 못했습니다\./);
    assert.deepEqual(s.errors, []);
    console.log('  ok  test_tc_0329_superseded_refresh_succeeds_but_newer_fails_shows_failure');
  });
} finally {
  if (browser) await browser.close();
  for (const socket of sockets) socket.destroy();
  await new Promise(resolve => server.close(resolve));
}
