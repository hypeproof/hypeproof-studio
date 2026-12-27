// Real instructor navigation and /issuer HTML in Chromium. Only Lab connection
// and issuance responses are synthetic; no live Service authorization is tested.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';
const { default: app } = await import('../src/index.ts');
const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER === '1') throw Error('issuer-form.browser: Chromium required');
  console.log('NOT RUN issuer-form.browser: no Chromium');
  process.exit(0);
}
const pages = new Map();
for (const path of ['/manage', '/issuer']) {
  const response = await app.fetch(new Request('https://chalk.test' + path), { ENVIRONMENT: 'test' });
  assert.equal(response.status, 200);
  pages.set(path, await response.text());
}
const input = { u: 'participant-01', c: 'synthetic-class', p: 'synthetic-profile', hours: 12 };
const success = { token: 'student-participant-01', exp: 2000000000, jti: 'synthetic-01' };
const requests = [], connections = [], sockets = new Set();
let linked = false, browser;
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://chalk.test');
  if (pages.has(url.pathname)) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(pages.get(url.pathname)); return;
  }
  if (url.pathname === '/connect/status') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(linked ? {
      connected: true, configured: true, member: { name: '합성 강사', handle: 'lab-synthetic' },
      expires_at: new Date(Date.now() + 3600e3).toISOString(),
      scopes: [{ cohort: 'synthetic-class', profiles: ['synthetic-profile'] }],
    } : { connected: false, configured: true })); return;
  }
  if (url.pathname === '/connect/start') {
    connections.push(url.searchParams.get('next'));
    linked = true;
    res.writeHead(302, { location: '/issuer' }); res.end(); return;
  }
  if (url.pathname === '/admin/tokens/issue' && req.method === 'POST') {
    let body = ''; for await (const chunk of req) body += chunk;
    requests.push({ res, body: JSON.parse(body) }); return;
  }
  res.writeHead(404); res.end();
});
server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
async function until(predicate, description) {
  for (let i = 0; i < 250; i++) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw Error('Timed out: ' + description);
}
async function click(selector) {
  const point = await browser.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing control');e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  await browser.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point });
  await browser.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point });
}
async function key(name, code) {
  // Chromium needs Enter's carriage-return text for native form submission.
  await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code: name, windowsVirtualKeyCode: code, ...(name === 'Enter' ? { text: '\r' } : {}) });
  await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: name, windowsVirtualKeyCode: code });
}
async function fill(values = input) {
  for (const [id, value] of Object.entries(values)) {
    await click('#' + id);
    await browser.evaluate(`document.getElementById(${JSON.stringify(id)}).select()`);
    if (String(value)) await browser.send('Input.insertText', { text: String(value) });
    else await key('Backspace', 8);
  }
}
async function open() {
  linked = false; requests.length = 0; connections.length = 0;
  let loaded = browser.waitForEvent(e => e.method === 'Page.loadEventFired', 'instructor page');
  await browser.send('Page.navigate', { url: origin + '/manage' }); await loaded;
  const invitationLink = '#side nav[aria-label="강사 도구"] a[href="/issuer"]';
  assert.equal(await browser.evaluate(`document.querySelector(${JSON.stringify(invitationLink)}).textContent.trim()`), '학생 초대·토큰');
  loaded = browser.waitForEvent(e => e.method === 'Page.loadEventFired', 'student invitation page');
  await click(invitationLink); await loaded;
  await until(() => browser.evaluate(`document.querySelector('[data-chalk-connect]')?.dataset.state === 'disconnected'`), 'login action');
  assert.equal(await browser.evaluate(`document.querySelector('[data-chalk-connect] button').textContent`), 'Lab 로그인으로 연결');
  loaded = browser.waitForEvent(e => e.method === 'Page.loadEventFired', 'return from synthetic Lab login');
  await click('[data-chalk-connect] button'); await loaded;
  await until(() => browser.evaluate(`document.querySelector('[data-chalk-connect]')?.dataset.state === 'connected' && typeof document.getElementById('mint')?.onclick === 'function'`), 'connected issuer');
  assert.deepEqual(connections, ['/issuer']);
  assert.equal(await browser.evaluate('location.pathname'), '/issuer');
}
const state = () => browser.evaluate(`(()=>{
  const result=document.getElementById('result'), token=document.getElementById('tok');
  const alerts=[...result.querySelectorAll('[role="alert"]')].filter(e=>e.getBoundingClientRect().height > 0 && getComputedStyle(e).visibility === 'visible');
  return {text:result.textContent, token:token?.textContent ?? null,
    announced:!!token?.closest('[role="status"], [aria-live="polite"], [aria-live="assertive"]'),
    alerts:alerts.map(e=>e.textContent), busy:document.getElementById('mint').disabled,
    focus:document.activeElement.id, focusLabel:document.activeElement.textContent,
    focusTag:document.activeElement.tagName, invalid:document.getElementById('c').getAttribute('aria-invalid')};
})()`);
async function settle() {
  // Let Chromium dispatch input-triggered requests and response tasks before
  // asserting their absence or count on the loopback server.
  await browser.send('Runtime.evaluate', { expression: 'new Promise(resolve => setTimeout(resolve, 100))', awaitPromise: true });
}
async function issue(action = () => click('#mint')) {
  const index = requests.length;
  const wire = browser.waitForEvent(e => e.method === 'Network.requestWillBeSent' && e.params.request.url === origin + '/admin/tokens/issue', 'issuance request');
  await action();
  const event = await wire;
  await until(() => requests.length > index, 'synthetic issuance server');
  const record = requests[index]; record.requestId = event.params.requestId;
  assert.deepEqual(record.body, input);
  assert.equal((await state()).busy, true);
  return record;
}
async function finish(record, status = 200, body = success) {
  const completed = browser.waitForEvent(e => e.method === 'Network.loadingFinished' && e.params.requestId === record.requestId, 'issuance body completed');
  if (!record.res.headersSent) record.res.writeHead(status, { 'content-type': 'application/json' });
  const json = JSON.stringify(body);
  record.res.end(record.partial ? json.slice(record.partial.length) : json);
  await completed;
  await until(async () => !(await state()).busy, 'issuance button restored');
  await settle();
}

// Scenario: names and label clicks on the real student invitation page.
async function test_tc_0250_labels_name_and_focus_all_four_fields() {
  await open();
  for (const [id, label] of Object.entries({ u: '학생 ID', c: '수업 ID', p: '수업 설정 ID', hours: '사용 시간' })) {
    const name = await browser.evaluate(`document.getElementById(${JSON.stringify(id)}).labels[0]?.textContent.trim() ?? ''`);
    assert.ok(name.startsWith(label), id + ': connected label must start with ' + label);
    // A different focused control makes the click-to-focus assertion meaningful.
    await click(id === 'u' ? '#c' : '#u');
    await browser.evaluate(`document.getElementById(${JSON.stringify(id)}).labels[0].setAttribute('data-test-label','current')`);
    await click('[data-test-label="current"]');
    assert.equal((await state()).focus, id);
    await browser.evaluate(`document.querySelector('[data-test-label="current"]').removeAttribute('data-test-label')`);
  }
}

// Scenario: success headers arrive, but the body is still pending during a second Enter.
async function test_tc_0251_enter_issues_once_until_response_body_finishes() {
  await open(); await fill(input);
  assert.equal((await state()).focus, 'hours');
  const record = await issue(() => key('Enter', 13));
  const headers = browser.waitForEvent(e => e.method === 'Network.responseReceived' && e.params.requestId === record.requestId, 'success headers');
  const chunk = browser.waitForEvent(e => e.method === 'Network.dataReceived' && e.params.requestId === record.requestId, 'partial success body');
  record.res.writeHead(200, { 'content-type': 'application/json' });
  record.partial = '{"token":"student-participant-01"'; record.res.write(record.partial);
  assert.equal((await headers).params.response.status, 200); await chunk;
  assert.equal((await state()).busy, true);
  assert.equal((await state()).token, null, 'partial body is not a result');
  await click('#hours'); await key('Enter', 13); await settle();
  assert.equal(requests.length, 1, 'repeated Enter while reading the body must not issue again');
  assert.deepEqual(requests[0].body, input);
  assert.equal((await state()).busy, true);
  await finish(record);
  assert.equal((await state()).token, success.token);
  assert.equal(requests.length, 1, 'one Enter must not invoke click and submit issuance separately');
}

// Scenario: an empty class ID is rejected locally, then corrected through the same form.
async function test_tc_0252_missing_class_is_named_focused_and_marked_invalid() {
  await open(); await fill({ ...input, c: '' }); await click('#mint'); await settle();
  assert.equal(requests.length, 0);
  const s = await state();
  assert.equal(s.alerts.length, 1, 'visible alert for invalid input');
  assert.match(s.alerts[0], /수업 ID/);
  assert.doesNotMatch(s.alerts[0], /handle|cohort|profile|hours/i);
  assert.equal(s.focus, 'c'); assert.equal(s.invalid, 'true');
  await fill({ c: input.c });
  const retry = await issue(); await finish(retry);
  assert.equal(requests.length, 1); assert.notEqual((await state()).invalid, 'true');
  assert.equal((await state()).token, success.token);
}

// Scenario: a previous success is replaced by the current request's scope error, then retried.
async function test_tc_0253_success_is_announced_and_scope_failure_replaces_it() {
  await open(); await fill(input);
  await finish(await issue());
  let s = await state();
  assert.equal(s.token, success.token); assert.match(s.text, /발급 완료/);
  assert.equal(s.announced, true); assert.equal(s.focusTag, 'BUTTON');
  assert.equal(s.focusLabel.trim(), '토큰 복사'); assert.deepEqual(s.alerts, []);
  await finish(await issue(), 403, { error: 'not scoped' });
  s = await state();
  assert.equal(requests.length, 2); assert.equal(s.token, null);
  assert.doesNotMatch(s.text, /발급 완료|student-participant-01/);
  assert.equal(s.alerts.length, 1);
  assert.match(s.alerts[0], /수업 ID/); assert.match(s.alerts[0], /수업 설정 ID/);
  assert.doesNotMatch(s.alerts[0], /handle|cohort|profile|hours/i);
  assert.deepEqual(await browser.evaluate(`['u','c','p','hours'].map(id=>document.getElementById(id).value)`), Object.values(input).map(String));
  await finish(await issue());
  s = await state();
  assert.equal(s.token, success.token); assert.equal(s.announced, true);
  assert.equal(s.focusLabel.trim(), '토큰 복사'); assert.deepEqual(s.alerts, []);
  assert.equal(requests.length, 3);
}

try {
  browser = await launch(bin); await browser.send('Network.enable');
  // /manage shows its instructor sidebar at desktop widths (1200px and up).
  await browser.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  for (const scenario of [
    test_tc_0250_labels_name_and_focus_all_four_fields,
    test_tc_0251_enter_issues_once_until_response_body_finishes,
    test_tc_0252_missing_class_is_named_focused_and_marked_invalid,
    test_tc_0253_success_is_announced_and_scope_failure_replaces_it,
  ]) {
    await test(scenario.name, async () => {
      console.log('  run  chalk/test/issuer-form.browser.mjs#' + scenario.name);
      await scenario();
      console.log('  ok  ' + scenario.name);
    });
  }
} finally {
  for (const socket of sockets) socket.destroy();
  await new Promise(resolve => server.close(resolve));
  if (browser) await browser.close();
}
