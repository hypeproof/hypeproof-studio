import assert from 'node:assert/strict';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) throw new Error('Chromium required');
  console.log('NOT RUN console-session-recovery: no Chromium');
  process.exit(0);
}
const { default: app } = await import('../src/index.ts');
const served = await (await app.fetch(new Request('https://chalk.test/console'), { ENVIRONMENT: 'test' })).text();
const shim = `<script>
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
window.__calls = []; window.__alerts = []; window.__confirms = []; window.__mode = 'ok'; window.__live = false;
window.alert = message => window.__alerts.push(message);
window.__confirmAnswer = true;
window.confirm = message => (window.__confirms.push(message), window.__confirmAnswer);
const init = window.__init || {};
window.__sessions = init.sessions;
const scope = { cohort: 'synthetic-class', profiles: ['track'], can_start_session: true, max_session_hours: 4 };
const scopes = init.cohorts ? init.cohorts.map(cohort => ({ ...scope, cohort, profiles: init.profiles })) : [scope];
const profiles = init.profiles ? init.profiles.map(id => ({ id, display_name: '합성 ' + id })) : [{ id: 'track', display_name: '합성 수업' }];
const cohortOf = path => decodeURIComponent(path.split('/')[3] || '');
function sessionOf(path) {
  if (!window.__sessions) return window.__live ? { profile_id: 'track', ends_at: new Date(Date.now() + 3600000).toISOString() } : null;
  const s = window.__sessions[cohortOf(path)];
  return s ? { profile_id: s.profile_id, ends_at: new Date(Date.now() + s.ends_in_ms).toISOString() } : null;
}
window.fetch = async (url, opts = {}) => {
  const path = String(url), method = opts.method || 'GET'; window.__calls.push(method + ' ' + path);
  if (path === '/connect/disconnect') { window.__connected = false; return json({ ok: true }); }
  if (path.endsWith('/roster/append')) return json({ ok: true });
  if (path === '/admin/tokens/issue') return json({ token: 'synthetic-token-' + JSON.parse(opts.body).u });
  if (path.startsWith('/connect/status') && window.__connected === false) return json({ connected: false, configured: true });
  if (path.startsWith('/connect/status')) return json({ connected: true, configured: true, member: { name: '강사' }, expires_at: new Date(Date.now() + 3600000).toISOString(), scopes });
  if (path === '/workshop/boa-tokens') return json({ targets: [] });
  if (path.endsWith('/lab-tokens')) {
    if (window.__labMode === 'drop') throw new TypeError('Failed to fetch');
    return json({ board: { students: [{ handle: 'syn-lab-one', token: 'synthetic-lab-token-one', claimedBy: null }] } });
  }
  if (path.endsWith('/state') && window.__stateMode === 'drop') throw new TypeError('Failed to fetch');
  if (path.endsWith('/state') && window.__stateMode === 'json502') return json({ error: 'service read unavailable' }, 502);
  if (path.endsWith('/state') && window.__stateMode === 'html502') return new Response('<html>Bad Gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } });
  if (path.endsWith('/state') && window.__stateMode === 'expired') return json({ error: 'token expired' }, 403);
  if (path.endsWith('/state')) return json({ session: sessionOf(path), paused: false, roster_size: 0, scope, profiles });
  if (path.endsWith('/session')) {
    if (window.__mode === 'drop') throw new TypeError('Failed to fetch');
    if (window.__mode === 'reject') return json({ error: 'can_start_session' }, 403);
    if (window.__mode === 'body') return new Response(new ReadableStream({ start(controller) { controller.error(new Error('connection lost')); } }), { status: 200 });
    window.__live = method === 'POST';
    if (window.__sessions) {
      const body = method === 'POST' ? JSON.parse(opts.body) : null;
      window.__sessions[cohortOf(path)] = body ? { profile_id: body.profile_id, ends_in_ms: Date.parse(body.ends_at) - Date.now() } : null;
    }
    return json({ ok: true });
  }
  return json({}, 404);
};
</script>`;
const html = served.replace('<head>', '<head>' + shim);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(b, expression) {
  for (let i = 0; i < 160; i++) { if (await b.evaluate(expression)) return; await pause(50); }
  const seen = await b.evaluate("JSON.stringify({ calls: window.__calls.slice(-6), connected: window.__connected, panel: document.querySelector('[data-chalk-connect]')?.textContent, buttons: [...document.querySelectorAll('button')].map(x => x.textContent).slice(0, 8), cohorts: document.querySelector('#cohorts')?.children.length, minter: document.querySelector('#minter')?.children.length })").catch(() => '');
  throw new Error('Timed out: ' + expression + ' ' + seen);
}
async function setup(live, mode) {
  const b = await launch(bin);
  await b.load(html, { width: 1280, height: 900 });
  await b.evaluate(`window.__live = ${live}; window.__mode = '${mode}'; 0`);
  await until(b, 'window.chalkConnection?.current?.connected === true');
  await b.evaluate("document.querySelector('#load').click(); 0");
  await until(b, `!!document.querySelector('${live ? '[data-close]' : '[data-open]'}')`);
  return b;
}
async function act(b, selector) {
  await b.evaluate(`document.querySelector('${selector}').click(); 0`);
  await until(b, 'window.__alerts.length > 0');
  return b.evaluate('window.__alerts[0]');
}
function uncertain(message) {
  assert.match(message, /변경.*확인하지 못/);
  assert.match(message, /현재 상태.*다시 불러.*확인/);
}

async function test_tc_0104_open_response_lost() {
  const b = await setup(false, 'drop');
  try { uncertain(await act(b, '[data-open]')); } finally { await b.close(); }
}
async function test_tc_0105_close_success_body_unreadable() {
  const b = await setup(true, 'body');
  try { uncertain(await act(b, '[data-close]')); assert.equal(await b.evaluate('window.__confirms.length'), 1); } finally { await b.close(); }
}
async function test_tc_0106_close_response_lost_is_not_retried() {
  const b = await setup(true, 'drop');
  try {
    uncertain(await act(b, '[data-close]'));
    await pause(300);
    assert.equal(await b.evaluate("window.__calls.filter(x => x === 'DELETE /admin/cohorts/synthetic-class/session').length"), 1);
    assert.equal(await b.evaluate('window.__confirms.length'), 1);
  } finally { await b.close(); }
}
async function test_tc_0107_open_explicit_permission_rejection() {
  const b = await setup(false, 'reject');
  try { assert.equal(await act(b, '[data-open]'), '이 연결에는 세션 시작 권한이 없어요. 운영진에게 알려주세요.'); } finally { await b.close(); }
}
async function test_tc_0108_close_success_reloads_closed_state() {
  const b = await setup(true, 'ok');
  const stateReads = "window.__calls.filter(x => x === 'GET /admin/cohorts/synthetic-class/state').length";
  try {
    // The page also loads once on its own when the connection is ready, so count from the click on.
    const before = await b.evaluate(stateReads);
    await b.evaluate("document.querySelector('[data-close]').click(); 0");
    await until(b, "!!document.querySelector('[data-open]')");
    await pause(300);
    assert.equal(await b.evaluate("window.__calls.filter(x => x === 'DELETE /admin/cohorts/synthetic-class/session').length"), 1);
    assert.equal(await b.evaluate(stateReads), before + 1);
    assert.deepEqual(await b.evaluate('window.__alerts'), []);
    assert.equal(await b.evaluate("document.querySelector('[data-close]') === null"), true);
    assert.equal(await b.evaluate('window.__confirms.length'), 1);
  } finally { await b.close(); }
}
const OPEN = '이 트랙으로 세션 열기';
const HOUR = 3600000;
async function setupSwitch({ cohorts, sessions, mode = 'ok', confirmAnswer = true, opens }) {
  const b = await launch(bin);
  const init = JSON.stringify({ cohorts, profiles: ['track-a', 'track-b'], sessions });
  await b.load(html.replace('<head>', '<head><script>window.__init = ' + init + '</script>'), { width: 1280, height: 900 });
  await b.evaluate(`window.__mode = '${mode}'; window.__confirmAnswer = ${confirmAnswer}; 0`);
  await until(b, 'window.chalkConnection?.current?.connected === true');
  await b.evaluate("document.querySelector('#load').click(); 0");
  await until(b, `document.querySelectorAll('[data-open]').length >= ${opens}`);
  return b;
}
const posts = b => b.evaluate("window.__calls.filter(x => x.startsWith('POST ') && x.endsWith('/session')).length");
const postBodies = b => b.evaluate('window.__postBodies');
async function clickOpen(b, cohort, profile, hours) {
  await b.evaluate(`(() => {
    window.__postBodies = [];
    const orig = window.fetch;
    window.fetch = (url, opts = {}) => { if ((opts.method || 'GET') === 'POST' && opts.body) window.__postBodies.push(JSON.parse(opts.body)); return orig(url, opts); };
    const btn = document.querySelector('[data-open="${cohort}"][data-profile="${profile}"]');
    ${hours ? `btn.closest('.row').querySelector('[data-hours]').value = '${hours}';` : ''}
    btn.click();
  })(); 0`);
}

// TC-0233
async function test_tc_0233_switching_track_asks_first_and_cancel_sends_nothing() {
  const b = await setupSwitch({ cohorts: ['synthetic-class'], sessions: { 'synthetic-class': { profile_id: 'track-a', ends_in_ms: HOUR } }, confirmAnswer: false, opens: 1 });
  try {
    await clickOpen(b, 'synthetic-class', 'track-b', 2);
    await until(b, 'window.__confirms.length === 1');
    const message = await b.evaluate('window.__confirms[0]');
    assert.match(message, /지금.*세션.*닫/);
    await pause(300);
    assert.equal(await posts(b), 0);
    const btn = "document.querySelector('[data-open][data-profile=\"track-b\"]')";
    assert.equal(await b.evaluate(`${btn}.disabled`), false);
    assert.equal(await b.evaluate(`${btn}.textContent`), OPEN);
    // The button works again: confirming now sends the request.
    await b.evaluate('window.__confirmAnswer = true; 0');
    await clickOpen(b, 'synthetic-class', 'track-b', 2);
    await until(b, "!!document.querySelector('#trk-track-b.live')");
    assert.equal(await b.evaluate('window.__confirms.length'), 2);
  } finally { await b.close(); }
}

// TC-0234
async function test_tc_0234_confirmed_switch_posts_once_with_chosen_track_and_hours() {
  const b = await setupSwitch({ cohorts: ['synthetic-class'], sessions: { 'synthetic-class': { profile_id: 'track-a', ends_in_ms: HOUR } }, opens: 1 });
  try {
    await clickOpen(b, 'synthetic-class', 'track-b', 2);
    await until(b, "!!document.querySelector('#trk-track-b.live')");
    await pause(300);
    assert.equal(await posts(b), 1);
    const [body] = await postBodies(b);
    assert.equal(body.profile_id, 'track-b');
    assert.equal(Date.parse(body.ends_at) - Date.parse(body.starts_at), 2 * HOUR);
    assert.equal(await b.evaluate("document.querySelector('#trk-track-a.live') === null"), true);
    assert.deepEqual(await b.evaluate('window.__alerts'), []);
  } finally { await b.close(); }
}

// TC-0235
async function test_tc_0235_no_open_session_opens_without_asking() {
  for (const sessions of [{ 'synthetic-class': null }, { 'synthetic-class': { profile_id: 'track-a', ends_in_ms: -60000 } }]) {
    const b = await setupSwitch({ cohorts: ['synthetic-class'], sessions, opens: 2 });
    try {
      await clickOpen(b, 'synthetic-class', 'track-b');
      await until(b, "!!document.querySelector('#trk-track-b.live')");
      assert.equal(await b.evaluate('window.__confirms.length'), 0);
      assert.equal(await posts(b), 1);
    } finally { await b.close(); }
  }
}

// TC-0236
async function test_tc_0236_session_outside_track_scope_still_asks() {
  const b = await setupSwitch({ cohorts: ['synthetic-class'], sessions: { 'synthetic-class': { profile_id: 'track-outside', ends_in_ms: HOUR } }, confirmAnswer: false, opens: 2 });
  try {
    await clickOpen(b, 'synthetic-class', 'track-b');
    await until(b, 'window.__confirms.length === 1');
    assert.match(await b.evaluate('window.__confirms[0]'), /지금.*세션.*닫/);
    await pause(300);
    assert.equal(await posts(b), 0);
  } finally { await b.close(); }
}

async function test_other_cohort_without_session_opens_without_asking() {
  const b = await setupSwitch({ cohorts: ['class-one', 'class-two'], sessions: { 'class-one': { profile_id: 'track-a', ends_in_ms: HOUR }, 'class-two': null }, opens: 3 });
  try {
    await clickOpen(b, 'class-two', 'track-b');
    await until(b, 'window.__calls.some(x => x.startsWith("POST "))');
    await pause(300);
    assert.equal(await b.evaluate('window.__confirms.length'), 0);
    assert.equal(await posts(b), 1);
    assert.equal(await b.evaluate('window.__calls.some(x => x === "POST /admin/cohorts/class-two/session")'), true);
  } finally { await b.close(); }
}

async function test_confirmed_switch_response_lost_is_not_retried() {
  const b = await setupSwitch({ cohorts: ['synthetic-class'], sessions: { 'synthetic-class': { profile_id: 'track-a', ends_in_ms: HOUR } }, mode: 'drop', opens: 1 });
  try {
    await clickOpen(b, 'synthetic-class', 'track-b');
    await until(b, 'window.__alerts.length > 0');
    uncertain(await b.evaluate('window.__alerts[0]'));
    await pause(300);
    assert.equal(await b.evaluate('window.__confirms.length'), 1);
    assert.equal(await posts(b), 1);
    const btn = "document.querySelector('[data-open][data-profile=\"track-b\"]')";
    assert.equal(await b.evaluate(`${btn}.disabled`), false);
    assert.equal(await b.evaluate(`${btn}.textContent`), OPEN);
  } finally { await b.close(); }
}

// What the instructor keeps typing and holding while a session opens or closes.
const HANDLES = 'syn-one\nsyn-two';
const CSV = 'handle,name\ns01,합성하나\ns02,합성둘';
async function fill(b, cohort) {
  await b.evaluate(`(() => {
    document.querySelector('#mu-${cohort}').value = ${JSON.stringify(HANDLES)};
    document.querySelector('#ri-${cohort}-text').value = ${JSON.stringify(CSV)};
  })(); 0`);
}
async function issue(b, cohort) {
  await fill(b, cohort);
  await b.evaluate(`document.querySelector('#mb-${cohort}').click(); 0`);
  await until(b, `document.querySelectorAll('#mr-${cohort} .tok-copy').length === 2`);
}
const sections = (b, cohort) => b.evaluate(`({
  second: [...document.querySelectorAll('#cohorts legend')].filter(l => l.textContent.includes('② 세션 — ${cohort}')).length,
  roster: document.querySelectorAll('#minter .roster-import legend').length && [...document.querySelectorAll('#minter .roster-import legend')].filter(l => l.textContent.includes('— ${cohort}')).length,
  minter: document.querySelectorAll('#mint-${cohort}').length,
  lab: document.querySelectorAll('[data-lab-tokens="${cohort}"]').length,
})`);
async function assertKept(b, cohort) {
  assert.deepEqual(await sections(b, cohort), { second: 1, roster: 1, minter: 1, lab: 1 });
  assert.equal(await b.evaluate(`document.querySelector('#mu-${cohort}').value`), HANDLES);
  assert.equal(await b.evaluate(`document.querySelector('#ri-${cohort}-text').value`), CSV);
  assert.equal(await b.evaluate(`document.querySelectorAll('#mr-${cohort} .tok-copy').length`), 2);
  const text = await b.evaluate(`document.querySelector('#mr-${cohort}').textContent`);
  assert.match(text, /synthetic-token-syn-one/);
  assert.match(text, /synthetic-token-syn-two/);
  assert.match(text, /이 토큰만 복사/);
}

// TC-0237
async function test_tc_0237_issued_tokens_stay_after_opening_session() {
  const b = await setupSwitch({ cohorts: ['synthetic-class'], sessions: {}, opens: 2 });
  try {
    await issue(b, 'synthetic-class');
    await clickOpen(b, 'synthetic-class', 'track-b');
    await until(b, "!!document.querySelector('#trk-track-b.live')");
    await pause(300);
    assert.equal(await b.evaluate("!!document.querySelector('#cohorts [data-close]')"), true);
    await assertKept(b, 'synthetic-class');
  } finally { await b.close(); }
}

// TC-0238
async function test_tc_0238_inputs_stay_after_closing_session() {
  const b = await setupSwitch({ cohorts: ['synthetic-class'], sessions: { 'synthetic-class': { profile_id: 'track-a', ends_in_ms: HOUR } }, opens: 1 });
  try {
    await fill(b, 'synthetic-class');
    await b.evaluate("document.querySelector('[data-close]').click(); 0");
    await until(b, "!document.querySelector('[data-close]') && document.querySelectorAll('[data-open]').length === 2");
    await pause(300);
    assert.deepEqual(await sections(b, 'synthetic-class'), { second: 1, roster: 1, minter: 1, lab: 1 });
    assert.equal(await b.evaluate("document.querySelector('#mu-synthetic-class').value"), HANDLES);
    assert.equal(await b.evaluate("document.querySelector('#ri-synthetic-class-text').value"), CSV);
  } finally { await b.close(); }
}

// TC-0239
async function test_tc_0239_disconnect_clears_everything_and_reconnect_is_empty() {
  const b = await setupSwitch({ cohorts: ['synthetic-class'], sessions: {}, opens: 2 });
  try {
    await issue(b, 'synthetic-class');
    await clickOpen(b, 'synthetic-class', 'track-b');
    await until(b, "!!document.querySelector('#trk-track-b.live')");
    await pause(300);
    await b.evaluate("[...document.querySelectorAll('button')].find(x => x.textContent === '연결 해제').click(); 0");
    await until(b, "document.querySelector('#cohorts').children.length === 0 && document.querySelector('#minter').children.length === 0");
    await b.evaluate("window.__connected = true; document.querySelector('#load').click(); 0");
    await until(b, "!!document.querySelector('#mu-synthetic-class')");
    await pause(300);
    assert.deepEqual(await sections(b, 'synthetic-class'), { second: 1, roster: 1, minter: 1, lab: 1 });
    assert.equal(await b.evaluate("document.querySelector('#mu-synthetic-class').value"), '');
    assert.equal(await b.evaluate("document.querySelector('#ri-synthetic-class-text').value"), '');
    assert.equal(await b.evaluate("document.querySelectorAll('.tok-line').length"), 0);
  } finally { await b.close(); }
}

async function test_rejected_open_keeps_tokens_inputs_and_adds_no_sections() {
  const b = await setupSwitch({ cohorts: ['synthetic-class'], sessions: {}, mode: 'reject', opens: 2 });
  try {
    await issue(b, 'synthetic-class');
    await clickOpen(b, 'synthetic-class', 'track-b');
    await until(b, 'window.__alerts.length > 0');
    await pause(300);
    await assertKept(b, 'synthetic-class');
  } finally { await b.close(); }
}

async function test_opening_one_class_keeps_the_other_class_untouched() {
  const b = await setupSwitch({ cohorts: ['class-one', 'class-two'], sessions: {}, opens: 4 });
  try {
    await issue(b, 'class-one');
    await fill(b, 'class-two');
    await clickOpen(b, 'class-two', 'track-b');
    await until(b, "!!document.querySelector('#cohorts [data-close]')");
    await pause(300);
    await assertKept(b, 'class-one');
    assert.deepEqual(await sections(b, 'class-two'), { second: 1, roster: 1, minter: 1, lab: 1 });
    assert.equal(await b.evaluate("document.querySelector('#mu-class-two').value"), HANDLES);
    assert.equal(await b.evaluate("document.querySelector('#ri-class-two-text').value"), CSV);
  } finally { await b.close(); }
}

const ENGLISH = /Failed to fetch|service read unavailable|HTTP 502|Bad Gateway/;
async function readFailure(mode) {
  const b = await setupSwitch({ cohorts: ['synthetic-class'], sessions: {}, opens: 2 });
  await b.evaluate(`window.__stateMode = '${mode}'; document.querySelector('#load').click(); 0`);
  await until(b, "!!document.querySelector('#cohorts .banner.err')");
  return b;
}

// TC-0248
async function test_tc_0248_state_read_failures_show_korean_guidance_and_retry_works() {
  for (const mode of ['drop', 'json502', 'html502']) {
    const b = await readFailure(mode);
    try {
      const text = await b.evaluate("document.querySelector('#cohorts').textContent");
      assert.match(text, /네트워크.*서버/);
      assert.match(text, /‘담당 수업 불러오기’.*다시/);
      assert.doesNotMatch(text, ENGLISH);
      assert.doesNotMatch(await b.evaluate('document.body.innerText'), ENGLISH);
      await b.evaluate("window.__stateMode = 'ok'; document.querySelector('#load').click(); 0");
      await until(b, "document.querySelectorAll('[data-open]').length === 2");
      assert.equal(await b.evaluate("document.querySelector('#cohorts .banner.err') === null"), true);
    } finally { await b.close(); }
  }
}

// TC-0249
async function test_tc_0249_lab_token_read_drop_shows_korean_guidance_and_same_button_retries() {
  const b = await setupSwitch({ cohorts: ['synthetic-class'], sessions: {}, opens: 2 });
  try {
    await issue(b, 'synthetic-class');
    await b.evaluate("window.__labMode = 'drop'; document.querySelector('[data-load-lab-tokens]').click(); 0");
    await until(b, "!!document.querySelector('[data-lab-token-results] .banner.err')");
    const text = await b.evaluate("document.querySelector('[data-lab-token-results]').textContent");
    assert.match(text, /네트워크.*서버/);
    assert.match(text, /‘Lab 학생 토큰 불러오기’.*다시/);
    assert.doesNotMatch(text, ENGLISH);
    assert.equal(await b.evaluate("document.querySelector('[data-load-lab-tokens]').disabled"), false);
    await b.evaluate("window.__labMode = 'ok'; document.querySelector('[data-load-lab-tokens]').click(); 0");
    await until(b, "document.querySelector('[data-lab-token-results]').textContent.includes('synthetic-lab-token-one')");
    assert.equal(await b.evaluate("document.querySelector('[data-lab-token-results] .banner.err') === null"), true);
    await assertKept(b, 'synthetic-class');
  } finally { await b.close(); }
}

// TC-0250
async function test_tc_0250_server_refusal_keeps_its_existing_guidance() {
  const b = await readFailure('expired');
  try {
    const text = await b.evaluate("document.querySelector('#cohorts').textContent");
    assert.match(text, /강사 연결이 만료됐어요\. 위의 ‘다시 연결’을 눌러주세요\./);
    assert.doesNotMatch(text, /네트워크/);
  } finally { await b.close(); }
}

for (const test of [test_tc_0248_state_read_failures_show_korean_guidance_and_retry_works, test_tc_0249_lab_token_read_drop_shows_korean_guidance_and_same_button_retries, test_tc_0250_server_refusal_keeps_its_existing_guidance, test_tc_0104_open_response_lost, test_tc_0105_close_success_body_unreadable, test_tc_0106_close_response_lost_is_not_retried, test_tc_0107_open_explicit_permission_rejection, test_tc_0108_close_success_reloads_closed_state,
  test_tc_0233_switching_track_asks_first_and_cancel_sends_nothing, test_tc_0234_confirmed_switch_posts_once_with_chosen_track_and_hours, test_tc_0235_no_open_session_opens_without_asking, test_tc_0236_session_outside_track_scope_still_asks,
  test_other_cohort_without_session_opens_without_asking, test_confirmed_switch_response_lost_is_not_retried,
  test_tc_0237_issued_tokens_stay_after_opening_session, test_tc_0238_inputs_stay_after_closing_session, test_tc_0239_disconnect_clears_everything_and_reconnect_is_empty,
  test_rejected_open_keeps_tokens_inputs_and_adds_no_sections, test_opening_one_class_keeps_the_other_class_untouched]) {
  await test(); console.log('ok ' + test.name);
}
