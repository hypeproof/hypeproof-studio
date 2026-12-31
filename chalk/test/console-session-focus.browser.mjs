import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) throw new Error('console-session-focus: Chromium required');
  console.log('NOT RUN console-session-focus: no Chromium');
  process.exit(0);
}
const { default: app } = await import('../src/index.ts');
const served = await (await app.fetch(new Request('https://chalk.test/console'), { ENVIRONMENT: 'test' })).text();
const cohorts = ['synthetic-one', 'synthetic-two'];
const target = cohorts[1];
const profile = 'track-b';
const OPEN = '이 트랙으로 세션 열기';
const CLOSE = '세션 닫기';
const HANDLES = 'syn-one\nsyn-two';
const CSV = 'handle,name\nsyn-one,합성하나\nsyn-two,합성둘';
const shim = `<script>
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const cohorts = ${JSON.stringify(cohorts)};
const profiles = ['track-a', 'track-b'].map(id => ({ id, display_name: '합성 ' + id }));
const scopes = cohorts.map(cohort => ({ cohort, profiles: profiles.map(p => p.id), can_start_session: true, max_session_hours: 4, max_hours: 12 }));
window.__calls = []; window.__confirms = []; window.__alerts = []; window.__pending = {};
window.__confirmAnswer = true; window.__holdReads = false; window.__stateMode = 'ok';
window.__connectMode = 'ok'; window.__afterOpen = null; window.__bodyFailures = [];
window.__overrides = {}; window.__afterOptions = null; window.__held = {}; window.__settled = [];
window.__afterDisconnect = 'disconnected'; window.__holdStatus = false; window.__statusRelease = null;
window.__storageWrites = [];
const originalStorageWrite = Storage.prototype.setItem;
Storage.prototype.setItem = function(key, value) { window.__storageWrites.push(key); return originalStorageWrite.call(this, key, value); };
// A controllable browser clock lets the real click/load path reach the exact deadline.
const realTimeout = window.setTimeout.bind(window);
window.__drain = () => new Promise(resolve => realTimeout(resolve, 0));
window.__clock = 0; let timerId = 0; const timers = new Map();
const RealDate = Date, epoch = RealDate.now();
window.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [epoch + window.__clock])); }
  static now() { return epoch + window.__clock; }
};
window.setTimeout = (fn, delay = 0) => { const id = ++timerId; timers.set(id, { fn, at: window.__clock + delay }); return id; };
window.clearTimeout = id => timers.delete(id);
window.setInterval = (fn, delay) => { const id = ++timerId; timers.set(id, { fn, at: window.__clock + delay, repeat: delay }); return id; };
window.clearInterval = window.clearTimeout;
window.__tick = ms => {
  const end = window.__clock + ms;
  while (true) {
    const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
    if (!next) break;
    window.__clock = next[1].at; timers.delete(next[0]);
    if (next[1].repeat) timers.set(next[0], { ...next[1], at: window.__clock + next[1].repeat });
    next[1].fn();
  }
  window.__clock = end;
};
const nativeFetch = window.fetch.bind(window);
// Return 200 headers first, then interrupt a partially delivered body during json().
const interruptedBody = path => {
  let started = false;
  return new Response(new ReadableStream({ pull(controller) {
    if (!started) {
      started = true;
      controller.enqueue(new TextEncoder().encode('{"partial":'));
    } else {
      window.__bodyFailures.push({ path, status: 200 });
      controller.error(new TypeError('connection lost while reading body'));
    }
  } }), { status: 200, headers: { 'content-type': 'application/json' } });
};
window.confirm = message => (window.__confirms.push(message), window.__confirmAnswer);
window.alert = message => window.__alerts.push(message);
window.fetch = async (url, opts = {}) => {
  const path = String(url), method = opts.method || 'GET';
  window.__calls.push({ path, method, body: opts.body ? JSON.parse(opts.body) : null });
  const endpoint = path === '/connect/status' ? 'connect' : path === '/connect/disconnect' ? 'disconnect' : path === '/workshop/boa-tokens' ? 'routing' : path === '/admin/cohorts/${target}/state' ? 'state' : null;
  const override = endpoint && window.__overrides[endpoint];
  if (override) {
    if (override.hold) await new Promise(resolve => { window.__held[endpoint] = resolve; });
    window.__settled.push(endpoint);
    if (override.drop) throw new TypeError('Failed to fetch');
    if ('body' in override) return json(override.body, override.status || 200);
  }
  if (path === '/connect/disconnect') { window.__connectMode = window.__afterDisconnect; return json({ ok: true }); }
  if (path.startsWith('/connect/status')) {
    if (window.__holdStatus) await new Promise(resolve => { window.__statusRelease = resolve; });
    if (window.__realConnection) return nativeFetch(path, opts);
    if (window.__connectMode === 'disconnected') return json({ connected: false, configured: true });
    if (window.__connectMode === 'drop') throw new TypeError('Failed to fetch');
    if (window.__connectMode === 'json502') return json({ error: 'service read unavailable' }, 502);
    if (window.__connectMode === 'json500') return json({ error: 'internal' }, 500);
    if (window.__connectMode === 'body') return interruptedBody(path);
    return json({ connected: true, configured: true, member: { name: '합성 강사' }, expires_at: new Date(Date.now() + 3600000).toISOString(), scopes });
  }
  if (path === '/workshop/boa-tokens') return json({ targets: [] });
  if (path.endsWith('/roster/append')) return json({ ok: true });
  if (path === '/admin/tokens/issue') return json({ token: 'synthetic-result-' + JSON.parse(opts.body).u });
  if (path.endsWith('/lab-tokens') && window.__labTokens === 'nonjson') return new Response('<html>ok</html>', { status: 200 });
  const cohort = decodeURIComponent(path.split('/')[3] || '');
  if (path.endsWith('/state')) {
    if (window.__holdReads) await new Promise(resolve => { window.__pending[cohort] = resolve; });
    if (cohort === '${target}') {
      if (window.__stateMode === 'body') return interruptedBody(path);
      if (window.__stateMode === 'drop') throw new TypeError('Failed to fetch');
      if (window.__stateMode === 'json502') return json({ error: 'service read unavailable' }, 502);
      if (window.__stateMode === 'html502') return new Response('<html>Bad Gateway</html>', { status: 502 });
    }
    return json({ session: window.__sessions[cohort], profiles, scope: scopes.find(s => s.cohort === cohort), paused: false, roster_size: 2 });
  }
  if (path.endsWith('/session')) {
    window.__sessions[cohort] = method === 'POST' ? JSON.parse(opts.body) : null;
    if (method === 'POST' && window.__afterOpen) {
      window[window.__afterOpen.endpoint === 'state' ? '__stateMode' : '__connectMode'] = window.__afterOpen.mode;
    }
    if (method === 'POST' && window.__afterOptions) window.__overrides = window.__afterOptions;
    if (window.__realConnection) return nativeFetch(path, opts);
    window.__openAt = window.__clock;
    return json({ ok: true });
  }
  return json({}, 404);
};
</script>`;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(b, expression) {
  for (let i = 0; i < 160; i++) {
    if (await b.evaluate(expression)) return;
    await pause(50);
  }
  throw new Error('Timed out: ' + expression);
}
const card = cohort => `[...document.querySelectorAll('#cohorts > fieldset')].find(e => e.querySelector('legend').textContent === '② 세션 — ${cohort}')`;
const button = action => `${card(target)}?.querySelector('#trk-${profile} [data-${action}]')`;
async function setup(liveProfile = null) {
  const b = await launch(bin);
  const session = id => id ? { profile_id: id, ends_at: new Date(Date.now() + 3600000).toISOString() } : null;
  // The other cohort shares both profile IDs and already has the target track live.
  const sessions = { [cohorts[0]]: session(profile), [target]: session(liveProfile) };
  try {
    await b.load(served.replace('<head>', '<head><script>window.__sessions = ' + JSON.stringify(sessions) + '</script>' + shim), { width: 1280, height: 900 });
    await until(b, "document.querySelectorAll('#cohorts .track').length === 4 && document.querySelectorAll('#minter .roster-import').length === 2");
    assert.equal(await b.evaluate("document.querySelector('nav a[aria-current=page]').textContent"), '수업 시작·종료');
    return b;
  } catch (error) { await b.close(); throw error; }
}
async function enter(b, expression) {
  await b.evaluate(`${expression}.focus(); 0`);
  assert.equal(await b.evaluate(`document.activeElement === ${expression}`), true, 'keyboard starts on the requested control');
  await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
  await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
}
async function keepWorkFixture(b) {
  await b.evaluate(`document.querySelector('#mu-${target}').value = ${JSON.stringify(HANDLES)}; document.querySelector('#ri-${target}-text').value = ${JSON.stringify(CSV)}; 0`);
  await enter(b, `document.querySelector('#mb-${target}')`);
  await until(b, `document.querySelectorAll('#mr-${target} .tok-copy').length === 2`);
  return b.evaluate(`document.querySelector('#mr-${target}').innerHTML`);
}
async function assertWorkKept(b, issued) {
  assert.equal(await b.evaluate(`document.querySelector('#mu-${target}').value`), HANDLES);
  assert.equal(await b.evaluate(`document.querySelector('#ri-${target}-text').value`), CSV);
  assert.equal(await b.evaluate(`document.querySelector('#mr-${target}').innerHTML`), issued);
  assert.equal(await b.evaluate(`document.querySelectorAll('#mint-${target}').length`), 1);
}
async function holdReads(b) {
  await b.evaluate('window.__holdReads = true; window.__pending = {}; 0');
}
async function release(b, cohort, resultSelector) {
  await b.evaluate(`window.__pending['${cohort}'](); delete window.__pending['${cohort}']; 0`);
  await until(b, `!!${card(cohort)}?.querySelector(${JSON.stringify(resultSelector)})`);
}
async function assertFocus(b, action) {
  assert.equal(await b.evaluate(`document.activeElement === ${button(action)}`), true, 'same cohort and track receives focus');
  assert.equal(await b.evaluate('document.activeElement.textContent'), action === 'close' ? CLOSE : OPEN);
  assert.equal(await b.evaluate("document.activeElement.closest('.track').id"), 'trk-' + profile);
  assert.equal(await b.evaluate('document.activeElement.getBoundingClientRect().height > 0'), true);
}
const mutations = b => b.evaluate("window.__calls.filter(c => c.path.endsWith('/session') && c.method !== 'GET')");

// Scenario: REQ-0275 — Enter opens the selected track; repeated profile IDs, reversed reads, cancellation and existing work.
async function test_tc_0275_open_returns_focus_to_same_track_close() {
  for (const liveProfile of [null, 'track-a']) {
    const b = await setup(liveProfile);
    try {
      const issued = await keepWorkFixture(b);
      if (liveProfile) {
        await b.evaluate('window.__confirmAnswer = false; 0');
        await enter(b, button('open'));
        assert.equal(await b.evaluate('window.__confirms.length'), 1);
        assert.deepEqual(await mutations(b), []);
        assert.equal(await b.evaluate(`${button('open')}.disabled`), false);
        await assertFocus(b, 'open');
        await b.evaluate('window.__confirmAnswer = true; 0');
      }
      await holdReads(b);
      await enter(b, button('open'));
      await until(b, 'Object.keys(window.__pending).length === 2');
      const order = liveProfile ? [...cohorts].reverse() : cohorts;
      for (const cohort of order) {
        await release(b, cohort, '#trk-track-b [data-close]');
        if (cohort === target) await assertFocus(b, 'close');
      }
      await assertFocus(b, 'close');
      const calls = await mutations(b);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].method, 'POST');
      assert.equal(calls[0].path, '/admin/cohorts/' + target + '/session');
      assert.equal(calls[0].body.profile_id, profile);
      assert.equal(await b.evaluate('window.__confirms.length'), liveProfile ? 2 : 0);
      assert.deepEqual(await b.evaluate('window.__alerts'), []);
      await assertWorkKept(b, issued);
    } finally { await b.close(); }
  }
}

// Scenario: REQ-0276 — Enter and synthetic confirm close the session; focus and existing work survive either read order.
async function test_tc_0276_close_returns_focus_to_same_track_open() {
  for (const order of [cohorts, [...cohorts].reverse()]) {
    const b = await setup(profile);
    try {
      const issued = await keepWorkFixture(b);
      await holdReads(b);
      await enter(b, button('close'));
      await until(b, 'Object.keys(window.__pending).length === 2');
      assert.equal(await b.evaluate('window.__confirms.length'), 1);
      assert.match(await b.evaluate('window.__confirms[0]'), /지금 세션을 닫을까요/);
      for (const cohort of order) {
        await release(b, cohort, '#trk-track-b [data-' + (cohort === target ? 'open' : 'close') + ']');
        if (cohort === target) await assertFocus(b, 'open');
      }
      await assertFocus(b, 'open');
      assert.deepEqual(await mutations(b), [{ path: '/admin/cohorts/' + target + '/session', method: 'DELETE', body: null }]);
      assert.deepEqual(await b.evaluate('window.__alerts'), []);
      await assertWorkKept(b, issued);
    } finally { await b.close(); }
  }
}

// Scenario: REQ-0277 — a successful open followed by a failed state read focuses Korean guidance; manual read retry never reopens.
async function test_tc_0277_failed_refresh_focuses_cohort_error_and_retry_reads_state() {
  for (const mode of ['drop', 'json502', 'html502']) {
    const b = await setup();
    try {
      const issued = await keepWorkFixture(b);
      await b.evaluate(`window.__stateMode = '${mode}'; 0`);
      await holdReads(b);
      await enter(b, button('open'));
      await until(b, 'Object.keys(window.__pending).length === 2');
      await release(b, cohorts[0], '#trk-track-b [data-close]');
      await release(b, target, '.banner.err');
      const error = `${card(target)}.querySelector('.banner.err')`;
      assert.equal(await b.evaluate(`document.activeElement === ${error}`), true);
      assert.equal(await b.evaluate(`${error}.getAttribute('tabindex')`), '-1');
      assert.equal(await b.evaluate('document.activeElement === document.body'), false);
      assert.equal(await b.evaluate(`${error}.getBoundingClientRect().height > 0`), true);
      const text = await b.evaluate(`${error}.textContent`);
      assert.match(text, /네트워크.*서버/);
      assert.match(text, /‘담당 수업 불러오기’.*다시/);
      assert.doesNotMatch(text, /Failed to fetch|service read unavailable|HTTP 502|Bad Gateway/);
      await assertWorkKept(b, issued);
      assert.equal((await mutations(b)).length, 1);
      assert.equal(await b.evaluate(`window.__sessions['${target}'].profile_id`), profile);
      await b.evaluate("window.__stateMode = 'ok'; window.__holdReads = false; 0");
      await enter(b, "document.querySelector('#load')");
      await until(b, `!!${button('close')}`);
      assert.equal(await b.evaluate(`${button('close')}.textContent`), CLOSE);
      assert.equal(await b.evaluate(`${card(target)}.querySelector('.banner.err') === null`), true);
      assert.equal((await mutations(b)).length, 1, 'retry only reads state');
      assert.deepEqual(await b.evaluate('window.__alerts'), []);
    } finally { await b.close(); }
  }
}

// Rejected review provenance shared by the four scenarios below:
// case_id: REQ-0277; source_sha: 4a2abd1635083901127f5c0a8c3ecdb46991ff4f; source_event_id: 36726
// reviewer_quote: chalk/src/ui/console.html:215,242: 열기 성공 뒤 상태 응답 본문이 끊기면 오류 안내 없이 렌더링이 중단되고, 연결 상태 갱신이 실패하면 수업 칸을 지운 채 반환하여 포커스가 body에 남는다.
async function openWithReadFailure(b, endpoint, mode) {
  const issued = await keepWorkFixture(b);
  // Arm only after the real Enter handler's successful POST; initial connection and reads succeed.
  await b.evaluate(`window.__afterOpen = ${JSON.stringify({ endpoint, mode })}; 0`);
  await enter(b, button('open'));
  await until(b, `!!${card(target)}?.querySelector('.banner.err')`);
  const calls = await b.evaluate('window.__calls');
  const post = calls.findIndex(c => c.method === 'POST' && c.path.endsWith('/session'));
  assert.ok(post >= 0);
  assert.equal(calls[post].path, '/admin/cohorts/' + target + '/session');
  assert.equal(calls[post].body.profile_id, profile);
  assert.deepEqual(calls[post + 1], { path: '/connect/status', method: 'GET', body: null });
  const subsequentStateReads = calls.slice(post + 1).filter(c => c.path.endsWith('/state'));
  assert.equal(subsequentStateReads.length, endpoint === 'state' ? 2 : 0);
  assert.equal(await b.evaluate(`window.__sessions['${target}'].profile_id`), profile);
  if (mode === 'body') {
    assert.deepEqual(await b.evaluate('window.__bodyFailures'), [{
      path: endpoint === 'state' ? '/admin/cohorts/' + target + '/state' : '/connect/status', status: 200,
    }]);
  }
  return issued;
}
async function assertFocusedErrorAndReadRetry(b, issued) {
  const error = `${card(target)}.querySelector('.banner.err')`;
  assert.equal(await b.evaluate(`document.activeElement === ${error}`), true, 'the initiating cohort error receives focus');
  assert.equal(await b.evaluate(`${error}.getAttribute('tabindex')`), '-1');
  assert.equal(await b.evaluate('document.activeElement === document.body'), false);
  assert.equal(await b.evaluate(`${error}.getBoundingClientRect().height > 0`), true);
  const text = await b.evaluate(`${error}.textContent`);
  assert.match(text, /네트워크.*서버/);
  assert.match(text, /‘담당 수업 불러오기’.*다시/);
  assert.doesNotMatch(text, /Failed to fetch|HTTP 502|connection lost/);
  assert.equal(await b.evaluate(`${card(target)}.textContent.includes('불러오는 중')`), false);
  await assertWorkKept(b, issued);
  const writes = await mutations(b);
  assert.equal(writes.length, 1);
  await b.evaluate("window.__stateMode = 'ok'; window.__connectMode = 'ok'; 0");
  await enter(b, "document.querySelector('#load')");
  await until(b, `!!${button('close')}`);
  assert.equal(await b.evaluate(`${button('close')}.textContent`), CLOSE);
  assert.equal(await b.evaluate(`${card(target)}.querySelector('.banner.err') === null`), true);
  assert.deepEqual(await mutations(b), writes, 'manual recovery reads the already opened session without another POST');
  assert.deepEqual(await b.evaluate('window.__alerts'), []);
}

// Scenario review:36726:REQ-0277:1
async function test_state_body_interrupted_after_open_focuses_error() {
  const b = await setup();
  try {
    const issued = await openWithReadFailure(b, 'state', 'body');
    await assertFocusedErrorAndReadRetry(b, issued);
  } finally { await b.close(); }
}

// Scenario review:36726:REQ-0277:2
async function test_connection_request_rejected_after_open_focuses_error() {
  const b = await setup();
  try {
    const issued = await openWithReadFailure(b, 'connect', 'drop');
    await assertFocusedErrorAndReadRetry(b, issued);
  } finally { await b.close(); }
}

// Scenario review:36726:REQ-0277:3
async function test_connection_http_502_after_open_focuses_error() {
  const b = await setup();
  try {
    const issued = await openWithReadFailure(b, 'connect', 'json502');
    await assertFocusedErrorAndReadRetry(b, issued);
  } finally { await b.close(); }
}

// Scenario review:36726:REQ-0277:4
async function test_connection_body_interrupted_after_open_focuses_error() {
  const b = await setup();
  try {
    const issued = await openWithReadFailure(b, 'connect', 'body');
    await assertFocusedErrorAndReadRetry(b, issued);
  } finally { await b.close(); }
}

const errorNode = `${card(target)}?.querySelector('.banner.err')`;
async function assertError(b, message) {
  await until(b, `!!${errorNode}`);
  assert.equal(await b.evaluate(`document.activeElement === ${errorNode}`), true);
  assert.equal(await b.evaluate(`${errorNode}.getAttribute('tabindex')`), '-1');
  assert.equal(await b.evaluate(`${card(target)}.querySelectorAll('.banner.err').length`), 1);
  assert.equal(await b.evaluate(`${errorNode}.getBoundingClientRect().height > 0`), true);
  assert.equal(await b.evaluate('document.activeElement === document.body'), false);
  assert.match(await b.evaluate(`${errorNode}.textContent`), message);
}
async function armOpen(b, overrides) {
  await b.evaluate(`window.__afterOptions = ${JSON.stringify(overrides)}; 0`);
  await enter(b, button('open'));
}
async function assertOneOpen(b) {
  const calls = await mutations(b);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].path, '/admin/cohorts/' + target + '/session');
  assert.equal(calls[0].body.profile_id, profile);
}
async function assertNoAutomaticRead(b) {
  const before = await b.evaluate('window.__calls.length');
  await b.evaluate('window.__tick(5000); 0');
  assert.equal(await b.evaluate('window.__calls.length'), before, 'no automatic retry');
}
async function assertWorkCleared(b) {
  assert.equal(await b.evaluate("document.querySelector('#minter').childElementCount"), 0);
  assert.equal(await b.evaluate("document.querySelectorAll('#minter input, #minter textarea, .tok-line').length"), 0);
  await assertOneOpen(b);
}

// Use a real same-origin cookie and delayed HTTP POST body: cookie expiry is observed by Chromium,
// not a callback that pretends a cookie disappeared. Other Service endpoints remain synthetic.
async function expiredConnectionFixture(kind, check) {
  const b = await launch(bin);
  const requests = [];
  let openedAt = null;
  let acceptedAt = null;
  let connectionExpiresAt = Date.now() + 60000;
  const sessions = { [cohorts[0]]: { profile_id: profile, ends_at: new Date(Date.now() + 3600000).toISOString() }, [target]: null };
  const html = served.replace('<head>', '<head><script>window.__realConnection = true; window.__sessions = ' + JSON.stringify(sessions) + '</script>' + shim);
  const server = createServer((req, res) => {
    if (req.url === '/console') {
      res.writeHead(200, { 'Content-Type': 'text/html', 'Set-Cookie': 'synthetic_connection=present; HttpOnly; SameSite=Lax; Max-Age=60; Path=/' });
      res.end(html); return;
    }
    const cookiePresent = (req.headers.cookie || '').includes('synthetic_connection=present');
    if (req.url === '/connect/status' || req.url.endsWith('/session')) requests.push({ path: req.url, method: req.method, cookiePresent });
    if (req.url.endsWith('/session')) {
      acceptedAt = Date.now();
      openedAt = acceptedAt;
      connectionExpiresAt = openedAt + 1000;
      res.writeHead(200, { 'Content-Type': 'application/json', ...(kind === 'cookie' ? { 'Set-Cookie': 'synthetic_connection=present; HttpOnly; SameSite=Lax; Max-Age=1; Path=/' } : {}) });
      res.flushHeaders();
      setTimeout(() => res.end('{"ok":true}'), 1200);
      return;
    }
    if (req.url === '/connect/status') {
      const expired = kind === 'connection' && Date.now() >= connectionExpiresAt;
      const connected = cookiePresent && !expired;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(connected ? {
        connected: true, configured: true, member: { name: '합성 강사' },
        expires_at: new Date(connectionExpiresAt).toISOString(),
        scopes: cohorts.map(cohort => ({ cohort, profiles: ['track-a', profile], can_start_session: true, max_session_hours: 4, max_hours: 12 })),
      } : { connected: false, configured: true, ...(expired ? { expired: true } : {}) }));
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    await b.send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/console' });
    await until(b, `!!${button('open')}`);
    await keepWorkFixture(b);
    const validUntil = connectionExpiresAt;
    await enter(b, button('open'));
    await check(b);
    assert.ok(acceptedAt < validUntil, 'the POST was accepted before expiry');
    assert.ok(Date.now() >= connectionExpiresAt, 'the POST body finished after expiry');
    const post = requests.findIndex(r => r.method === 'POST');
    assert.ok(post >= 0);
    assert.equal(requests[post].cookiePresent, true);
    assert.deepEqual(requests[post + 1], { path: '/connect/status', method: 'GET', cookiePresent: kind !== 'cookie' });
    await assertWorkCleared(b);
    await assertNoAutomaticRead(b);
  } finally {
    await b.close();
    await new Promise(resolve => server.close(resolve));
  }
}

// Scenario review:36835:REQ-0277:1
async function test_tc_0261_expired_connection_focuses_initiating_cohort() {
  await expiredConnectionFixture('connection', async b => {
    await assertError(b, /만료.*다시 연결/);
  });
}

// Scenario review:36835:REQ-0277:2
async function test_expired_cookie_focuses_initiating_cohort() {
  await expiredConnectionFixture('cookie', async b => {
    await assertError(b, /Lab 로그인으로 연결.*다시 연결/);
  });
}

async function test_tc_0262_disconnected_status_variants_clear_work_and_focus() {
  for (const [body, message] of [
    [{ connected: false, expired: false, configured: true }, /Lab 로그인으로 연결/],
    [{ connected: false, configured: true }, /Lab 로그인으로 연결/],
    [{ connected: false, configured: false }, /운영진.*연결 설정/],
  ]) {
    const b = await setup();
    try {
      await keepWorkFixture(b);
      await armOpen(b, { connect: { body } });
      await assertError(b, message);
      await assertWorkCleared(b);
      await assertNoAutomaticRead(b);
    } finally { await b.close(); }
  }
}

async function test_tc_0263_malformed_status_preserves_work_and_focuses_retry() {
  for (const [endpoint, body] of [['connect', null], ['connect', { connected: true, scopes: null }], ['state', null], ['state', { profiles: null }]]) {
    const b = await setup();
    try {
      const issued = await keepWorkFixture(b);
      await armOpen(b, { [endpoint]: { body } });
      await assertError(b, /상태.*확인.*담당 수업 불러오기.*다시/);
      await assertWorkKept(b, issued);
      await assertOneOpen(b);
      await assertNoAutomaticRead(b);
    } finally { await b.close(); }
  }
}

async function test_tc_0264_explicit_expiry_refusal_keeps_reconnect_guidance() {
  const b = await setup();
  try {
    await armOpen(b, { state: { status: 403, body: { error: 'expired' } } });
    await assertError(b, /만료.*다시 연결/);
    assert.doesNotMatch(await b.evaluate(`${card(target)}.textContent`), /네트워크|진행 중|명 등록됨/);
    await assertOneOpen(b);
    await assertNoAutomaticRead(b);
  } finally { await b.close(); }
}

async function test_tc_0265_missing_cohort_track_or_button_never_focuses_other_cohort() {
  for (const missing of ['cohort', 'track', 'button']) {
    const b = await setup();
    try {
      await b.evaluate(`window.__focuses = []; document.addEventListener('focusin', e => window.__focuses.push(e.target.closest('#cohorts > fieldset')?.dataset.cohort)); 0`);
      const overrides = missing === 'cohort' ? { connect: { body: { connected: true, scopes: [{ cohort: cohorts[0], profiles: [profile] }] } } }
        : { state: { body: { profiles: missing === 'track' ? [] : [{ id: profile, display_name: '합성 트랙' }], scope: { can_start_session: false }, session: null } } };
      await armOpen(b, overrides);
      await assertError(b, /대상 상태를 확인할 수 없/);
      assert.equal(await b.evaluate(`window.__focuses.includes('${cohorts[0]}')`), false);
      await assertOneOpen(b);
      await assertNoAutomaticRead(b);
    } finally { await b.close(); }
  }
}

async function test_tc_0266_recovery_deadline_is_1000ms_and_late_results_are_ignored() {
  for (const endpoint of ['connect', 'routing', 'state']) {
    const b = await setup();
    try {
      const issued = await keepWorkFixture(b);
      await armOpen(b, { [endpoint]: { hold: true } });
      await until(b, `!!window.__held.${endpoint}`);
      assert.equal(await b.evaluate('window.__openAt'), 0);
      await b.evaluate('window.__tick(999); 0');
      assert.equal(await b.evaluate(`!!${errorNode}`), false);
      await b.evaluate('window.__tick(1); 0');
      await assertError(b, /시간.*초과.*담당 수업 불러오기/);
      const snapshot = await b.evaluate("document.querySelector('.wrap').innerHTML");
      await b.evaluate(`window.__focuses = 0; document.addEventListener('focusin', () => window.__focuses++); window.__tick(1); window.__held.${endpoint}(); 0`);
      await until(b, `window.__settled.includes('${endpoint}')`);
      await b.send('Runtime.evaluate', { expression: 'window.__drain()', awaitPromise: true });
      assert.equal(await b.evaluate("document.querySelector('.wrap').innerHTML"), snapshot);
      await assertError(b, /시간.*초과/);
      assert.equal(await b.evaluate('window.__focuses'), 0);
      await assertWorkKept(b, issued);
      await assertOneOpen(b);
      await assertNoAutomaticRead(b);
    } finally { await b.close(); }
  }
}

async function test_tc_0267_manual_retry_keeps_document_target_and_existing_work() {
  const b = await setup();
  try {
    const issued = await keepWorkFixture(b);
    await armOpen(b, { connect: { drop: true } });
    await assertError(b, /담당 수업 불러오기/);
    await assertWorkKept(b, issued);
    const reads = await b.evaluate("window.__calls.filter(c => c.path === '/connect/status').length");
    await enter(b, "document.querySelector('#load')");
    await assertError(b, /담당 수업 불러오기/);
    assert.equal(await b.evaluate("window.__calls.filter(c => c.path === '/connect/status').length"), reads + 1);
    await assertWorkKept(b, issued);
    await b.evaluate('window.__overrides = {}; 0');
    await enter(b, "document.querySelector('#load')");
    await until(b, `!!${button('close')}`);
    await assertFocus(b, 'close');
    await assertWorkKept(b, issued);
    assert.equal(await b.evaluate(`!!${errorNode}`), false);
    await assertOneOpen(b);
    assert.deepEqual(await b.evaluate('window.__storageWrites'), []);
  } finally { await b.close(); }
  // A new document must also forget an unresolved recovery, without a second session mutation.
  const fresh = await setup();
  try {
    await armOpen(fresh, { connect: { drop: true } });
    await assertError(fresh, /담당 수업 불러오기/);
    await assertOneOpen(fresh);
    assert.deepEqual(await fresh.evaluate('window.__storageWrites'), []);
    const sessions = await fresh.evaluate('window.__sessions');
    await fresh.send('Page.navigate', { url: 'about:blank' });
    await until(fresh, "!document.querySelector('#cohorts')");
    await fresh.load(served.replace('<head>', '<head><script>window.__sessions = ' + JSON.stringify(sessions) + '</script>' + shim));
    await until(fresh, `!!${button('close')}`);
    assert.equal(await fresh.evaluate(`document.activeElement === ${button('close')}`), false);
    assert.equal(await fresh.evaluate(`!!${errorNode}`), false);
    assert.deepEqual(await fresh.evaluate('window.__storageWrites'), []);
    assert.deepEqual(await mutations(fresh), []);
  } finally { await fresh.close(); }
}

async function test_tc_0268_superseded_reads_cannot_change_screen_or_focus() {
  for (const next of ['reload', 'disconnect']) {
    const b = await setup();
    try {
      const issued = await keepWorkFixture(b);
      await armOpen(b, { connect: { hold: true, drop: next === 'reload' } });
      await until(b, '!!window.__held.connect');
      await b.evaluate('window.__overrides = {}; 0');
      if (next === 'reload') {
        await enter(b, "document.querySelector('#load')");
        await until(b, `!!${button('close')}`);
        await assertFocus(b, 'close');
        await assertWorkKept(b, issued);
      } else {
        await enter(b, "[...document.querySelectorAll('[data-chalk-connect] button')].find(b => b.textContent === '연결 해제')");
        await until(b, "document.querySelector('[data-chalk-connect]').dataset.state === 'disconnected'");
        assert.equal(await b.evaluate("document.querySelector('#cohorts').childElementCount"), 0);
        await assertWorkCleared(b);
        assert.equal(await b.evaluate('document.activeElement.textContent'), 'Lab 로그인으로 연결');
      }
      const snapshot = await b.evaluate("document.querySelector('.wrap').innerHTML");
      await b.evaluate('window.__savedFocus = document.activeElement; window.__focuses = 0; document.addEventListener("focusin", () => window.__focuses++); window.__connectMode = "ok"; window.__held.connect(); 0');
      await until(b, 'window.__settled.includes("connect")');
      await b.send('Runtime.evaluate', { expression: 'window.__drain()', awaitPromise: true });
      assert.equal(await b.evaluate("document.querySelector('.wrap').innerHTML"), snapshot);
      assert.equal(await b.evaluate('document.activeElement === window.__savedFocus'), true);
      assert.equal(await b.evaluate('window.__focuses'), 0);
      await assertOneOpen(b);
    } finally { await b.close(); }
  }
}

// Scenario: REQ-0323 — once the disconnect POST succeeds, an earlier class read that is still pending can never redraw,
// whatever the following /connect/status read does (disconnected, rejected, HTTP 500, or cut off mid-body).
// The status answer itself moves the focus once, to the button that replaces the pressed one. The test holds
// that answer, so each order is forced and every focus change is known to belong to one of the two answers.
async function test_disconnect_retires_earlier_load_whatever_the_status_read_does() {
  for (const [mode, state] of [['disconnected', 'disconnected'], ['drop', 'unknown'], ['json500', 'unknown'], ['body', 'unknown']]) {
    for (const first of ['class', 'status']) {
      const b = await setup();
      try {
        await keepWorkFixture(b);
        // Earlier recovery load: the open succeeded and both class reads are still pending.
        await holdReads(b);
        await enter(b, button('open'));
        await until(b, 'Object.keys(window.__pending).length === 2');
        // The disconnect POST will succeed; the answer of the status read after it is held.
        await b.evaluate(`window.__afterDisconnect = '${mode}'; window.__holdStatus = true; 0`);
        await enter(b, "[...document.querySelectorAll('[data-chalk-connect] button')].find(b => b.textContent === '연결 해제')");
        await until(b, '!!window.__statusRelease');
        await b.evaluate("window.__focuses = []; document.addEventListener('focusin', e => window.__focuses.push(e.target.textContent)); 0");
        const classAnswers = async () => {
          // The earlier class responses now arrive (the late ones from the previous class).
          await b.evaluate("window.__focuses = []; for (const c of Object.keys(window.__pending)) window.__pending[c](); 0");
          await b.send('Runtime.evaluate', { expression: 'window.__drain()', awaitPromise: true });
          await pause(300);
          assert.equal(await b.evaluate("document.querySelector('#cohorts').childElementCount"), 0, 'the previous class view never returns');
          assert.equal(await b.evaluate("document.querySelectorAll('[data-close]').length"), 0);
          assert.equal(await b.evaluate("document.querySelector('#minter').childElementCount"), 0);
          assert.deepEqual(await b.evaluate('window.__focuses'), [], 'no focus moves to the old class');
          assert.equal(await b.evaluate("document.activeElement.closest('.track') === null"), true);
        };
        const statusAnswer = async () => {
          await b.evaluate('window.__focuses = []; window.__statusRelease(); 0');
          await until(b, `document.querySelector('[data-chalk-connect]').dataset.state === '${state}'`);
          assert.equal(await b.evaluate("document.querySelector('#cohorts').childElementCount"), 0);
          assert.deepEqual(await b.evaluate('window.__focuses'), ['Lab 로그인으로 연결'], 'the status answer moves the focus once, to the new button');
        };
        for (const answer of first === 'class' ? [classAnswers, statusAnswer] : [statusAnswer, classAnswers]) {
          await answer();
          assert.equal(await b.evaluate("document.activeElement.closest('[data-chalk-connect]') !== null"), true, 'focus stays on the connection panel');
        }
        assert.equal(await b.evaluate("document.activeElement === document.body"), false);
        assert.deepEqual((await mutations(b)).map(c => c.method), ['POST']);
        assert.deepEqual(await b.evaluate('window.__alerts'), []);
      } finally { await b.close(); }
    }
  }
}

const panelState = "document.querySelector('[data-chalk-connect]').dataset.state";
const panelButtons = "[...document.querySelectorAll('[data-chalk-connect] button')].map(b => b.textContent)";

// TC-0315
async function test_tc_0315_disconnected_status_redraws_connection_panel() {
  const b = await setup();
  try {
    assert.equal(await b.evaluate(panelState), 'connected');
    assert.ok((await b.evaluate(panelButtons)).includes('연결 해제'));
    await b.evaluate("window.__connectMode = 'disconnected'; 0");
    await enter(b, "document.querySelector('#load')");
    await until(b, `${panelState} === 'disconnected'`);
    const buttons = await b.evaluate(panelButtons);
    assert.ok(buttons.includes('Lab 로그인으로 연결'));
    assert.equal(buttons.includes('연결 해제'), false);
    assert.match(await b.evaluate("document.querySelector('#tokenBanner').textContent"), /Lab 로그인으로 연결/);
  } finally { await b.close(); }
}

// #5540: a slow answer after "연결 해제" moves the focus only if it is still in the panel or lost.
async function test_disconnect_answers_leave_a_focus_the_instructor_moved() {
  const LOAD = "document.querySelector('#load')";
  const inPanel = "document.activeElement.closest('[data-chalk-connect]') !== null";
  const statuses = [
    ['disconnected', { body: { connected: false, configured: true } }],
    ['unknown', { drop: true }],
    ['unknown', { body: { error: 'internal' }, status: 500 }],
  ];
  // held: the answer that is slow. move: what the instructor does meanwhile. stays: where the focus must be afterwards.
  const cases = [
    { held: 'connect', move: `${LOAD}.focus()`, stays: `document.activeElement === ${LOAD}`, focuses: 0 },
    { held: 'disconnect', move: `${LOAD}.focus()`, stays: `document.activeElement === ${LOAD}`, focuses: 0 },
    { held: 'connect', move: 'document.activeElement.blur()', stays: inPanel, focuses: 1 },
    { held: 'disconnect', move: `${button('open')}.focus()`, stays: inPanel }, // this button disappears with the class view
    { held: 'connect', move: '0', stays: inPanel, focuses: 1 },
  ];
  for (const [state, status] of statuses) for (const c of cases) {
    const b = await setup();
    try {
      const overrides = { connect: { ...status, hold: c.held === 'connect' }, disconnect: { hold: c.held === 'disconnect' } };
      await b.evaluate(`window.__overrides = ${JSON.stringify(overrides)}; 0`);
      await enter(b, "[...document.querySelectorAll('[data-chalk-connect] button')].find(b => b.textContent === '연결 해제')");
      await until(b, `!!window.__held.${c.held}`);
      await b.evaluate(`${c.move}; window.__focuses = 0; document.addEventListener('focusin', () => window.__focuses++); window.__held.${c.held}(); 0`);
      await until(b, `${panelState} === '${state}'`);
      const label = `${c.held} slow, ${c.move}, ${JSON.stringify(status)}`;
      assert.equal(await b.evaluate(c.stays), true, label);
      if (c.focuses !== undefined) assert.equal(await b.evaluate('window.__focuses'), c.focuses, label);
      assert.equal(await b.evaluate("document.querySelector('#cohorts').childElementCount"), 0);
    } finally { await b.close(); }
  }
}

// TC-0316
async function test_tc_0316_expired_status_guides_reconnect_in_error_and_panel() {
  const b = await setup();
  try {
    await armOpen(b, { connect: { body: { connected: false, expired: true, configured: true } } });
    await assertError(b, /만료.*다시 연결/);
    await until(b, `${panelState} === 'expired'`);
    assert.ok((await b.evaluate(panelButtons)).includes('다시 연결'));
    assert.equal((await b.evaluate(panelButtons)).includes('연결 해제'), false);
    await assertError(b, /만료.*다시 연결/);
  } finally { await b.close(); }
}

// TC-0317
async function test_tc_0317_late_non_target_state_still_renders_after_deadline() {
  const b = await setup();
  try {
    await holdReads(b);
    await armOpen(b, { state: { hold: true, drop: true } });
    await until(b, '!!window.__held.state && !!window.__pending["' + cohorts[0] + '"]');
    await b.evaluate('window.__tick(200); window.__held.state(); 0');
    await assertError(b, /네트워크|담당 수업 불러오기/);
    await b.evaluate('window.__tick(800); 0');
    await b.evaluate('window.__tick(500); 0');
    await release(b, cohorts[0], '.track');
    await b.send('Runtime.evaluate', { expression: 'window.__drain()', awaitPromise: true });
    assert.equal(await b.evaluate(`${card(cohorts[0])}.querySelectorAll('.track').length`), 2);
    await assertError(b, /네트워크|담당 수업 불러오기/);
  } finally { await b.close(); }
}

// TC-0318
async function test_tc_0318_never_answering_non_target_shows_reload_guidance() {
  const b = await setup();
  try {
    await holdReads(b);
    await armOpen(b, {});
    await until(b, 'Object.keys(window.__pending).length === 2');
    await release(b, target, '.track');
    await b.evaluate('window.__tick(999); 0');
    assert.match(await b.evaluate(`${card(cohorts[0])}.textContent`), /불러오는 중/);
    await b.evaluate('window.__tick(101); 0');
    const text = await b.evaluate(`${card(cohorts[0])}.textContent`);
    assert.doesNotMatch(text, /불러오는 중/);
    assert.match(text, /담당 수업 불러오기.*다시/);
    assert.equal(await b.evaluate(`document.activeElement === ${button('close')}`), true);
  } finally { await b.close(); }
}

// TC-0319
async function test_tc_0319_lab_tokens_non_json_200_shows_network_message_and_keeps_input() {
  const b = await setup();
  try {
    await b.evaluate(`document.querySelector('#mu-${target}').value = 'a1,b2'; document.querySelector('#ri-${target}-text').value = ${JSON.stringify(CSV)}; window.__labTokens = 'nonjson'; 0`);
    await enter(b, `document.querySelector('[data-lab-tokens="${target}"] [data-load-lab-tokens]')`);
    await until(b, `/네트워크나 서버 문제/.test(document.querySelector('[data-lab-tokens="${target}"] [data-lab-token-results]').textContent)`);
    assert.equal(await b.evaluate(`document.querySelector('#mu-${target}').value`), 'a1,b2');
    assert.equal(await b.evaluate(`document.querySelector('#ri-${target}-text').value`), CSV);
  } finally { await b.close(); }
}

for (const test of [
  test_tc_0315_disconnected_status_redraws_connection_panel,
  test_disconnect_answers_leave_a_focus_the_instructor_moved,
  test_tc_0316_expired_status_guides_reconnect_in_error_and_panel,
  test_tc_0317_late_non_target_state_still_renders_after_deadline,
  test_tc_0318_never_answering_non_target_shows_reload_guidance,
  test_tc_0319_lab_tokens_non_json_200_shows_network_message_and_keeps_input,
  test_tc_0261_expired_connection_focuses_initiating_cohort,
  test_expired_cookie_focuses_initiating_cohort,
  test_tc_0262_disconnected_status_variants_clear_work_and_focus,
  test_tc_0263_malformed_status_preserves_work_and_focuses_retry,
  test_tc_0264_explicit_expiry_refusal_keeps_reconnect_guidance,
  test_tc_0265_missing_cohort_track_or_button_never_focuses_other_cohort,
  test_tc_0266_recovery_deadline_is_1000ms_and_late_results_are_ignored,
  test_tc_0267_manual_retry_keeps_document_target_and_existing_work,
  test_tc_0268_superseded_reads_cannot_change_screen_or_focus,
  test_disconnect_retires_earlier_load_whatever_the_status_read_does,
  test_tc_0275_open_returns_focus_to_same_track_close,
  test_tc_0276_close_returns_focus_to_same_track_open,
  test_tc_0277_failed_refresh_focuses_cohort_error_and_retry_reads_state,
  test_state_body_interrupted_after_open_focuses_error,
  test_connection_request_rejected_after_open_focuses_error,
  test_connection_http_502_after_open_focuses_error,
  test_connection_body_interrupted_after_open_focuses_error,
]) {
  console.log('  run  chalk/test/console-session-focus.browser.mjs#' + test.name);
  await test();
  console.log('  ok  ' + test.name);
}
