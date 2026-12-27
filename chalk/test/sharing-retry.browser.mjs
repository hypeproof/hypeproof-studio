// Real /sharing route and browser input; only the Service responses are synthetic.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';
const { default: app } = await import('../src/index.ts');
const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER === '1') throw Error('sharing-retry.browser: Chromium required');
  console.log('NOT RUN sharing-retry.browser: no Chromium'); process.exit(0);
}
const page = await app.fetch(new Request('https://chalk.test/sharing'), { ENVIRONMENT: 'test' });
assert.equal(page.status, 200);
const html = await page.text();
const sockets = new Set(); const gets = [];
// plan: one entry per GET /v1/classroom/shares, consumed in order: 'ok' | '500' | 'hold'. A held response is kept in `held`.
let plan = [], held = [], browser;
const record = id => ({ id, kind: 'help', recipient_id: 'teacher-' + id, status: 'received', expires_at: 2000000000, content: {} });
const server = createServer((req, res) => {
  if (req.url === '/sharing') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(html); return; }
  if (req.url === '/v1/classroom/shares' && req.method === 'GET') {
    const mode = plan.shift() ?? 'ok'; gets.push(mode);
    if (mode === 'hold') { held.push(res); return; }
    if (mode === '500') { res.writeHead(500, { 'content-type': 'application/json' }); res.end('{}'); return; }
    send(res, 'ok'); return;
  }
  res.writeHead(404); res.end();
});
function send(res, mode) {
  if (mode === '500') { res.writeHead(500, { 'content-type': 'application/json' }); res.end('{}'); return; }
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ shares: [record('a'), record('b')], share_records: [] }));
}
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
const state = () => browser.evaluate(`(()=>{const $=id=>document.getElementById(id);const r=document.getElementById('retry');return {
 status:$('status').textContent,records:$('records').textContent,cards:$('records').querySelectorAll('article').length,
 retry:!!r&&r.getClientRects().length>0,retryDisabled:!!r&&r.disabled,retryName:r?r.textContent.trim():null,
 retryBeside:!!r&&r.parentElement===$('records')&&$('records').textContent.includes('기록을 불러오지 못했습니다.'),
 refreshVisible:$('refresh').getClientRects().length>0,prompt:$('prompt').value,errors:window.testErrors};})()`);
async function open(first) {
  plan = [first]; held = []; gets.length = 0;
  const loaded = browser.waitForEvent(e => e.method === 'Page.loadEventFired', 'sharing page load');
  await browser.send('Page.navigate', { url }); await loaded;
  await until(() => browser.evaluate(`typeof document.getElementById('login')?.onsubmit==='function'`), 'page ready');
  await browser.evaluate(`window.testErrors=[];window.addEventListener('error',e=>window.testErrors.push(e.message));window.addEventListener('unhandledrejection',e=>window.testErrors.push(String(e.reason)))`);
  await fill('#token', 'synthetic-sharing-token'); await click('#login button');
  await until(async () => (await state()).records.includes('기록을 불러오지 못했습니다.') || (await state()).cards > 0, 'first list result');
  // Connecting resets the form, so the draft is typed after the connection, as an instructor would.
  await fill('#prompt', '도움 요청 초안');
}
try {
  browser = await launch(bin);
  await browser.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });

  // TC-0292
  await test('test_tc_0292_failed_records_request_shows_retry_button', async () => {
    console.log('  run  chalk/test/sharing-retry.browser.mjs#test_tc_0292_failed_records_request_shows_retry_button');
    await open('500');
    await until(async () => (await state()).retry, 'retry button');
    const s = await state();
    assert.equal(s.retryName, '다시 불러오기'); assert.equal(s.retryBeside, true); assert.deepEqual(s.errors, []);
    console.log('  ok  test_tc_0292_failed_records_request_shows_retry_button');
  });

  // TC-0293
  await test('test_tc_0293_successful_retry_renders_two_rows_and_clears_button_and_error', async () => {
    console.log('  run  chalk/test/sharing-retry.browser.mjs#test_tc_0293_successful_retry_renders_two_rows_and_clears_button_and_error');
    await open('500');
    await until(async () => (await state()).retry, 'retry button');
    plan = ['ok']; await click('#retry');
    await until(async () => (await state()).cards === 2, 'two rows');
    const s = await state();
    assert.equal(s.retry, false); assert.equal(s.retryName, null);
    assert.doesNotMatch(s.records, /불러오지 못했습니다/); assert.doesNotMatch(s.status, /실패|불러오지|다시 시도/);
    assert.match(s.status, /연결됨 · 공유 기록 2건/); assert.equal(s.refreshVisible, true); assert.deepEqual(s.errors, []);
    console.log('  ok  test_tc_0293_successful_retry_renders_two_rows_and_clears_button_and_error');
  });

  // TC-0294
  await test('test_tc_0294_failed_retry_keeps_button_and_typed_text', async () => {
    console.log('  run  chalk/test/sharing-retry.browser.mjs#test_tc_0294_failed_retry_keeps_button_and_typed_text');
    await open('500');
    await until(async () => (await state()).retry, 'retry button');
    plan = ['500']; const before = gets.length; await click('#retry');
    await until(() => gets.length > before, 'second request');
    await until(async () => { const s = await state(); return s.retry && !s.retryDisabled; }, 'retry button again enabled');
    const s = await state();
    assert.equal(s.retryName, '다시 불러오기'); assert.equal(s.prompt, '도움 요청 초안'); assert.match(s.records, /기록을 불러오지 못했습니다\./);
    assert.deepEqual(s.errors, []);
    console.log('  ok  test_tc_0294_failed_retry_keeps_button_and_typed_text');
  });

  // TC-0295
  await test('test_tc_0295_three_rapid_retry_clicks_send_one_request', async () => {
    console.log('  run  chalk/test/sharing-retry.browser.mjs#test_tc_0295_three_rapid_retry_clicks_send_one_request');
    await open('500');
    await until(async () => (await state()).retry, 'retry button');
    plan = ['hold']; const before = gets.length;
    await click('#retry');
    await until(() => held.length === 1, 'held retry request');
    assert.equal((await state()).retryDisabled, true);
    await click('#retry'); await click('#retry');
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.equal(gets.length - before, 1, 'exactly one retry request');
    send(held[0], 'ok');
    await until(async () => (await state()).cards === 2, 'rows after held response');
    assert.equal((await state()).retry, false); assert.deepEqual((await state()).errors, []);
    console.log('  ok  test_tc_0295_three_rapid_retry_clicks_send_one_request');
  });
} finally {
  if (browser) await browser.close();
  for (const socket of sockets) socket.destroy();
  await new Promise(resolve => server.close(resolve));
}
