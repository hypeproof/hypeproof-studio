// Real /budgets and /manage HTML, synthetic connection HTTP responses, and Chromium input.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';
const { default: app } = await import('../src/index.ts');
const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER === '1') throw Error('connect-panel.browser: Chromium required');
  console.log('NOT RUN connect-panel.browser: no Chromium');
  process.exit(0);
}
async function served(path) {
  const response = await app.fetch(new Request('https://chalk.test' + path), { ENVIRONMENT: 'test' });
  assert.equal(response.status, 200);
  return response.text();
}
const pages = { '/budgets': await served('/budgets'), '/manage': await served('/manage') };
const panel = `document.querySelector('[data-chalk-connect]')`;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(predicate, description, deadline = Date.now() + 3000) {
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await pause(20);
  }
  throw Error('Timed out: ' + description);
}
async function navigate(b, url) {
  const loaded = b.waitForEvent(e => e.method === 'Page.loadEventFired', 'page load');
  await b.send('Page.navigate', { url });
  await loaded;
  await until(() => b.evaluate(`${panel}?.dataset.state !== 'checking' && !!window.chalkConnection`), 'connection status');
}
async function enter(b, label) {
  assert.equal(await b.evaluate(`(()=>{
    const button = [...${panel}.querySelectorAll('button')].find(b => b.textContent === ${JSON.stringify(label)});
    if (!button) return false;
    button.focus(); return document.activeElement === button;
  })()`), true, 'focus the shared panel button, not the page form button');
  // Chromium needs carriage-return text to perform Enter's native button activation.
  await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
  await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
}
async function visibleButton(b, label) {
  return b.evaluate(`[...${panel}.querySelectorAll('button')].some(b => b.textContent === ${JSON.stringify(label)} && b.getBoundingClientRect().width > 0 && getComputedStyle(b).visibility === 'visible')`);
}
// `afterExpiry` is what the synthetic server answers once expires_at has passed:
// 'expired' (explicit), 'cookie' (connected:false without expired), 'http' (503) or 'network' (socket dropped).
async function withPage(path, expiresIn, run, { afterExpiry = 'expired', deferExpiry = false } = {}) {
  const fixture = { state: 'connected', reads: [], disconnects: 0, starts: [], pages: 0, expiresAt: null };
  const sockets = new Set();
  const server = createServer((req, res) => {
    if (req.url === path) {
      fixture.pages++;
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(pages[path]); return;
    }
    if (req.url === '/connect/status') {
      const now = Date.now(); fixture.reads.push(now);
      fixture.expiresAt ??= now + expiresIn;
      if (fixture.state === 'connected' && now >= fixture.expiresAt) fixture.state = 'expired';
      const expired = fixture.state === 'expired';
      if (expired && afterExpiry === 'network') { req.socket.destroy(); return; }
      const status = fixture.state === 'unknown' || (expired && afterExpiry === 'http') ? 503 : 200;
      const body = JSON.stringify(fixture.state === 'connected'
        ? { connected: true, configured: true, member: { name: '합성 강사' }, expires_at: new Date(fixture.expiresAt).toISOString(), scopes: [] }
        : { connected: false, configured: fixture.state !== 'unconfigured', ...(expired && afterExpiry === 'expired' ? { expired: true } : {}) });
      const finish = () => {
        res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(body);
      };
      if (deferExpiry && expired) fixture.finishExpiry = finish;
      else finish();
      return;
    }
    if (req.url === '/connect/disconnect' && req.method === 'POST') {
      fixture.disconnects++; fixture.state = 'disconnected'; res.writeHead(204); res.end(); return;
    }
    if (req.url?.startsWith('/connect/start?')) {
      fixture.starts.push(req.url); fixture.state = 'connected'; fixture.expiresAt = Date.now() + 3600e3;
      // Synthetic return from Lab; no credentials or real login involved.
      res.writeHead(302, { location: path }); res.end(); return;
    }
    res.writeHead(404); res.end();
  });
  server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let b;
  try {
    b = await launch(bin);
    const url = `http://127.0.0.1:${server.address().port}${path}`;
    await navigate(b, url);
    await run(b, fixture, url);
  } finally {
    if (b) await b.close();
    for (const socket of sockets) socket.destroy();
    await new Promise(resolve => server.close(resolve));
  }
}
const withBudgets = (expiresIn, run, options) => withPage('/budgets', expiresIn, run, options);

// Scenario REQ-0285: Enter on shared disconnect restores Lab login focus and preserves class input, even when a stale expiry read finishes later.
async function test_tc_0285_disconnect_enter_focuses_panel_login() {
  await withBudgets(3600e3, async (b, fixture) => {
    assert.equal(await b.evaluate(`${panel}.dataset.state`), 'connected');
    assert.match(await b.evaluate(`${panel}.innerText`), /합성 강사.*연결됨/);
    assert.equal(await b.evaluate(`document.querySelector('#connect #disconnect').textContent`), '연결 해제');
    await b.evaluate(`document.getElementById('cohort').value = 'synthetic-class'`);
    await b.evaluate(`${panel}.addEventListener('click', event => {
      window.__panelActivation = { trusted: event.isTrusted, detail: event.detail, label: event.target.textContent };
    }, { once: true })`);
    await enter(b, '연결 해제');
    await until(() => b.evaluate(`${panel}.dataset.state === 'disconnected'`), 'disconnected panel');
    assert.deepEqual(await b.evaluate('window.__panelActivation'), { trusted: true, detail: 0, label: '연결 해제' }, 'native keyboard activation reaches the shared panel');
    assert.equal(fixture.disconnects, 1, 'the panel sends POST /connect/disconnect');
    assert.equal(fixture.reads.length, 2, 'disconnect re-reads status');
    assert.equal(await b.evaluate(`document.activeElement === ${panel}.querySelector('button') && document.activeElement.textContent === 'Lab 로그인으로 연결'`), true);
    assert.equal(await visibleButton(b, 'Lab 로그인으로 연결'), true);
    assert.equal(await b.evaluate(`document.getElementById('cohort').value`), 'synthetic-class');
    assert.equal(await b.evaluate(`document.getElementById('status').textContent`), '담당 수업에 연결해 주세요.', 'the class disconnect handler did not run');
  });
  // An expiry read already in flight must not undo a later explicit disconnect.
  await withBudgets(1000, async (b, fixture) => {
    await b.send('Network.enable');
    const requested = b.waitForEvent(e => e.method === 'Network.requestWillBeSent' && e.params.request.url.endsWith('/connect/status'), 'expiry request');
    await until(() => !!fixture.finishExpiry, 'deferred expiry response');
    const requestId = (await requested).params.requestId;
    await b.evaluate(`document.getElementById('cohort').value = 'synthetic-class'`);
    await enter(b, '연결 해제');
    await until(() => b.evaluate(`${panel}.dataset.state === 'disconnected'`), 'disconnect wins before expiry response');
    assert.equal(fixture.disconnects, 1);
    assert.equal(fixture.reads.length, 3, 'initial, expiry, and disconnect status reads');
    const focused = () => b.evaluate(`document.activeElement === ${panel}.querySelector('button') && document.activeElement.textContent === 'Lab 로그인으로 연결'`);
    assert.equal(await focused(), true, 'explicit disconnect clears the remembered deadline');
    const completed = b.waitForEvent(e => e.method === 'Network.loadingFinished' && e.params.requestId === requestId, 'late expiry body delivered');
    fixture.finishExpiry();
    await completed;
    // Let fetch's JSON continuation and redraw run after Chromium receives the body.
    await b.send('Runtime.evaluate', { expression: 'new Promise(resolve => setTimeout(resolve, 60))', awaitPromise: true });
    assert.equal(await b.evaluate(`${panel}.dataset.state`), 'disconnected');
    assert.equal(await focused(), true, 'late expiry cannot replace the login button or steal its focus');
    assert.equal(await visibleButton(b, 'Lab 로그인으로 연결'), true);
    assert.equal(await b.evaluate(`document.getElementById('cohort').value`), 'synthetic-class');
  }, { deferExpiry: true });
}

// Scenario REQ-0286: expiry re-reads within three seconds without input or reload, including a delayed timer and cookie-less status without expired.
async function test_tc_0286_expiry_refreshes_without_user_action() {
  for (const afterExpiry of ['expired', 'cookie']) {
    await withBudgets(1000, async (b, fixture) => {
      assert.equal(await b.evaluate(`${panel}.dataset.state`), 'connected');
      assert.match(await b.evaluate(`${panel}.innerText`), /연결됨.*까지/);
      const deadline = fixture.reads[0] + 3000;
      if (afterExpiry === 'cookie') {
        // Hold the renderer past the deadline, like waking from sleep after the
        // session cookie has gone. The status fixture then omits expired entirely.
        await b.evaluate(`(()=>{while(Date.now() < ${fixture.expiresAt + 150}){}})()`);
      }
      await until(() => b.evaluate(`${panel}.dataset.state === 'expired'`), 'automatic expired state', deadline);
      assert.ok(Date.now() < deadline, 'visible expiry appears within three seconds of initial status');
      assert.equal(fixture.reads.length, 2, 'status was read again at expiry');
      assert.ok(fixture.reads[1] >= fixture.expiresAt, 'refresh is due at expiry, not an immediate poll');
      assert.equal(fixture.pages, 1, 'no navigation or reload');
      assert.equal(fixture.disconnects, 0);
      assert.match(await b.evaluate(`${panel}.innerText`), /강사 연결이 만료됐습니다/);
      assert.doesNotMatch(await b.evaluate(`${panel}.innerText`), /연결됨|Lab 멤버 로그인으로/);
      assert.equal(await visibleButton(b, '다시 연결'), true);
      if (afterExpiry === 'cookie') {
        // The visible reconnect control follows the same Lab route after cookie loss.
        await enter(b, '다시 연결');
        await until(async () => fixture.pages === 2 && await b.evaluate(`${panel}?.dataset.state === 'connected'`), 'reconnect after cookie expiry');
        assert.equal(fixture.starts.at(-1), '/connect/start?next=%2Fbudgets');
        assert.match(await b.evaluate(`${panel}.innerText`), /연결됨.*까지/);
      }
    }, { afterExpiry });
  }
}

// Scenario REQ-0287: connected, disconnected, expired and failed status reads keep controls outside the status-only live region, including reconnection.
async function test_tc_0287_live_region_contains_only_status_text() {
  await withBudgets(3600e3, async (b, fixture, url) => {
    async function check(state, text, labels) {
      const observed = await b.evaluate(`(()=>{
        const box = ${panel}, live = box.querySelector('[role="status"][aria-live="polite"]');
        return { state: box.dataset.state, liveCount: box.querySelectorAll('[aria-live]').length,
          text: live?.innerText, tag: live?.tagName, controls: live?.querySelectorAll('button').length,
          panelRole: box.getAttribute('role'), panelLive: box.getAttribute('aria-live'),
          buttons: [...box.querySelectorAll('button')].map(b => ({ text: b.textContent, outside: b.closest('[aria-live]') === null })) };
      })()`);
      assert.equal(observed.state, state);
      assert.equal(observed.liveCount, 1);
      assert.equal(observed.tag, 'P');
      assert.match(observed.text, text);
      assert.equal(observed.controls, 0);
      assert.equal(observed.panelRole, null);
      assert.equal(observed.panelLive, null);
      assert.deepEqual(observed.buttons, labels.map(text => ({ text, outside: true })));
    }
    await check('connected', /합성 강사.*연결됨.*까지/, ['다시 연결', '연결 해제']);
    await enter(b, '연결 해제');
    await until(() => b.evaluate(`${panel}.dataset.state === 'disconnected'`), 'disconnect redraw');
    await check('disconnected', /Lab 멤버 로그인으로 강사 권한을 연결/, ['Lab 로그인으로 연결']);
    for (const [state, text, label] of [
      ['expired', /강사 연결이 만료됐습니다/, '다시 연결'],
      ['unknown', /강사 연결 상태를 확인하지 못했습니다/, 'Lab 로그인으로 연결'],
    ]) {
      fixture.state = state;
      await navigate(b, url);
      await check(state, text, [label]);
      const loaded = fixture.pages;
      await enter(b, label);
      await until(async () => fixture.pages > loaded && await b.evaluate(`${panel}?.dataset.state === 'connected'`), 'synthetic Lab return');
      assert.equal(fixture.starts.at(-1), '/connect/start?next=%2Fbudgets');
      await check('connected', /합성 강사.*연결됨/, ['다시 연결', '연결 해제']);
    }
    fixture.state = 'unconfigured';
    await navigate(b, url);
    await check('disconnected', /Lab 연결이 아직 설정되지 않았습니다/, []);
  });
}

// Scenario REQ-0286 on /manage: a connection that expires by itself (explicit expired, cookie gone, HTTP error, network failure) keeps the typed share draft; only the user's disconnect clears it, and a reconnect shows the same draft.
async function test_manage_expiry_keeps_share_draft() {
  const FEEDBACK = '합성 피드백: 비교 기준을 한 줄 더 적어 보세요.';
  const NEXT = '합성 다음 조치: 내일 수업 전에 다시 제출';
  for (const afterExpiry of ['expired', 'cookie', 'http', 'network']) {
    await withPage('/manage', 1500, async (b, fixture) => {
      assert.equal(await b.evaluate(`${panel}.dataset.state`), 'connected');
      // The Service is synthetic: only share-record URLs are answered, status stays on the real server.
      const opened = await b.send('Runtime.evaluate', { awaitPromise: true, returnByValue: true, expression: `(async()=>{
        const real = window.fetch.bind(window);
        window.fetch = async (url, opts) => String(url).includes('/classroom/shares/')
          ? { ok: true, status: 200, json: async () => ({ id: 'r1', kind: 'help', session_id: 'S1', student_id: '학생-1', status: 'received', revision: 1, created_at: 1, expires_at: Math.floor(Date.now() / 1000) + 3600, feedback: '', next_action: '', content: { question: '합성 질문' }, response: null }) }
          : real(url, opts);
        connected = true; cohort = 'c1';
        await openShare('r1');
        document.getElementById('feedback-text').value = ${JSON.stringify(FEEDBACK)};
        document.getElementById('next-action').value = ${JSON.stringify(NEXT)};
        return !document.getElementById('detail').hidden;
      })()` });
      assert.equal(opened.result.value, true, 'the share record is open for editing');
      const draft = () => b.evaluate(`({ feedback: document.getElementById('feedback-text').value, next: document.getElementById('next-action').value, open: !document.getElementById('detail').hidden, connected })`);
      await until(() => b.evaluate(`${panel}.dataset.state === 'expired'`), `expired notice (${afterExpiry})`, Date.now() + 4000);
      assert.match(await b.evaluate(`${panel}.innerText`), /강사 연결이 만료됐습니다/);
      assert.equal(await visibleButton(b, '다시 연결'), true);
      await pause(100);
      assert.deepEqual(await draft(), { feedback: FEEDBACK, next: NEXT, open: true, connected: true }, `draft survives automatic expiry (${afterExpiry})`);
      // Reconnect: the same draft is still there once the status is connected again.
      fixture.state = 'connected'; fixture.expiresAt = Date.now() + 3600e3;
      await b.send('Runtime.evaluate', { awaitPromise: true, expression: 'window.chalkConnection.refresh()' });
      assert.equal(await b.evaluate(`${panel}.dataset.state`), 'connected');
      assert.deepEqual(await draft(), { feedback: FEEDBACK, next: NEXT, open: true, connected: true }, `same draft after reconnect (${afterExpiry})`);
      if (afterExpiry === 'expired') {
        // Only the instructor pressing disconnect clears the draft.
        await enter(b, '연결 해제');
        await until(() => b.evaluate(`${panel}.dataset.state === 'disconnected'`), 'user disconnect');
        assert.deepEqual(await draft(), { feedback: '', next: '', open: false, connected: false });
      }
    }, { afterExpiry });
  }
}

// Scenario REQ-0286 on /budgets: while the instructor types a student cap in the '학생 사용 상한' editor, an automatic expiry (explicit expired, cookie gone, HTTP error, network failure) shows the expired notice and reconnect button but keeps the editor open with the typed values.
async function test_budgets_expiry_keeps_cap_editor() {
  for (const afterExpiry of ['expired', 'cookie', 'http', 'network']) {
    await withBudgets(1500, async (b, fixture) => {
      assert.equal(await b.evaluate(`${panel}.dataset.state`), 'connected');
      // Synthetic class view; the editor opens through the page's own '학생 배분 추가' button.
      const opened = await b.evaluate(`(()=>{
        connected = true; cohort = 'synthetic-class';
        view = { as_of: Date.now(), truncated: false, forecast: { reason: '합성 예측' },
          seats: [{ user_id: '학생-1', subject_key: 'seat-1' }],
          budgets: [{ can_edit: true, account: { id: 'acct-1', revision: 1, paused: false },
            balances: [{ meter: 'currency:USD', available: 5000000, spent: 0, held: 0, allocated: 0, unresolved: 0, overrun: 0, granted: 5000000 }],
            children: [], requests: [] }] };
        render();
        const add = [...document.querySelectorAll('#overview button')].find(x => x.textContent === '학생 배분 추가');
        add.click();
        return !document.getElementById('editor').hidden && document.activeElement === document.getElementById('slots');
      })()`);
      assert.equal(opened, true, 'the cap editor is open with focus in its first field');
      await b.send('Input.insertText', { text: '3' });
      await b.evaluate(`document.querySelector('#limits input').focus()`);
      await b.send('Input.insertText', { text: '1.25' });
      const editor = () => b.evaluate(`({ open: !document.getElementById('editor').hidden, editing: editing !== null, connected,
        slots: document.getElementById('slots').value, cap: document.querySelector('#limits input')?.value,
        sameInput: document.querySelector('#limits input') === window.__capInput })`);
      await b.evaluate(`window.__capInput = document.querySelector('#limits input')`);
      const before = await editor();
      assert.deepEqual(before, { open: true, editing: true, connected: true, slots: '3', cap: '1.25', sameInput: true });
      await until(() => b.evaluate(`${panel}.dataset.state === 'expired'`), `expired notice (${afterExpiry})`, Date.now() + 4000);
      assert.equal(fixture.pages, 1, 'no reload');
      assert.equal(fixture.disconnects, 0);
      assert.match(await b.evaluate(`${panel}.innerText`), /강사 연결이 만료됐습니다/);
      assert.equal(await visibleButton(b, '다시 연결'), true);
      await pause(100);
      assert.deepEqual(await editor(), before, `cap editor and typed values survive automatic expiry (${afterExpiry})`);
      assert.notEqual(await b.evaluate(`document.getElementById('status').textContent`), '강사 연결이 끊겼습니다. 다시 연결해 주세요.', 'the page reset handler did not run');
    }, { afterExpiry });
  }
}

for (const test of [
  test_tc_0285_disconnect_enter_focuses_panel_login,
  test_tc_0286_expiry_refreshes_without_user_action,
  test_tc_0287_live_region_contains_only_status_text,
  test_manage_expiry_keeps_share_draft,
  test_budgets_expiry_keeps_cap_editor,
]) {
  console.log(`  run  chalk/test/connect-panel.browser.mjs#${test.name}`);
  await test();
  console.log(`  ok  ${test.name}`);
}
