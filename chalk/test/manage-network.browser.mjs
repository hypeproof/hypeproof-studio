// /manage board polling when the network drops or the instructor connection expires, run on the REAL served page in
// headless Chromium. The page's own fetch goes to a synthetic server (window.__route); the instructor connects through the
// page's own form, and the 10-second refresh is the page's own interval callback.
// Without a browser this prints NOT RUN; with FOCUS_REQUIRE_BROWSER=1 (CI) a missing browser fails.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) { console.error('manage-network.browser: no headless Chromium and FOCUS_REQUIRE_BROWSER=1'); process.exit(1); }
  console.log('  NOT RUN  manage-network.browser (no headless Chromium)');
  process.exit(0);
}
const { default: app } = await import('../src/index.ts');
const served = await (await app.fetch(new Request('https://chalk.test/manage'), { ENVIRONMENT: 'test' })).text();
assert.ok(served.includes('<head>'), 'served /manage has a <head>');

// Runs before the page's scripts: randomUUID (about:blank is insecure), a fixed local clock, the 10s interval captured so the
// test can fire "the next refresh", and a fetch that answers from window.__route like the Service would.
const SHIM = `<script>
if (!crypto.randomUUID) crypto.randomUUID = () => "00000000-0000-4000-8000-" + String(Math.random()).slice(2, 14).padEnd(12, "0");
Object.defineProperty(document, 'hidden', { get: () => false });
(() => {
  const RD = Date; let fixed = null;
  window.__setClock = (h, m) => { fixed = new RD(2026, 11, 9, h, m, 0).getTime(); };
  window.Date = class extends RD { constructor(...a) { if (a.length === 0 && fixed !== null) super(fixed); else super(...a); } static now() { return fixed !== null ? fixed : RD.now(); } };
  window.__ticks = []; const si = window.setInterval;
  window.setInterval = (f, ms, ...r) => ms === 10000 ? (window.__ticks.push(f), 0) : si(f, ms, ...r);
})();
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
window.__calls = [];
window.__mode = 'ok';
window.__status = { connected: true, expires_at: Date.now() + 3600000, member: { name: '강사' } };
window.__shares = [];
window.__putMode = 'ok';
window.__shareDetail = null;
window.__puts = [];
window.fetch = async (url, opts = {}) => {
  const u = String(url); window.__calls.push(u);
  if (u.includes('/classroom/shares/')) {
    const s = window.__shares[0];
    const current = window.__shareDetail || { ...s, content: { question: '합성 질문' }, feedback: '이전 합성 피드백', next_action: '이전 조치', revision: 1 };
    if (opts.method === 'PUT') {
      window.__calls.push('PUT ' + u);
      const body = JSON.parse(opts.body); window.__puts.push({ url: u, body });
      if (window.__putMode === 'conflict') return json({ error: { reason: 'revision_conflict' } }, 409);
      window.__shareDetail = { ...current, status: body.status, feedback: body.feedback, next_action: body.next_action, revision: current.revision + 1 };
      // Persist first: either the reply is lost or its successful body is unreadable.
      if (window.__putMode === 'drop') throw new TypeError('Failed to fetch');
      if (window.__putMode === 'badjson') return new Response('{', { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return json(window.__shareDetail || current);
  }
  if (u.startsWith('/connect/status')) return json(window.__status);
  if (u.includes('/board')) {
    if (window.__mode === 'drop') throw new TypeError('Failed to fetch');
    if (window.__mode === 'html502') return new Response('<html><body>Bad Gateway</body></html>', { status: 502, headers: { 'content-type': 'text/html' } });
    if (window.__mode === 'expired') return json({ error: { type: 'auth', reason: 'connection_expired' } }, 401);
    return json({ now: Date.now(), session: null, roster: { rendered: 0 }, seats: [] });
  }
  if (u.includes('/classroom/shares')) {
    if (window.__mode !== 'ok') throw new TypeError('Failed to fetch');
    return json({ shares: window.__shares, limit: 20, has_more: false, recipient_id: 'inst-1' });
  }
  return json({}, 404);
};
</script>`;
const html = served.replace('<head>', '<head>' + SHIM);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(b, expr, what) {
  for (const end = Date.now() + 8000; Date.now() < end; await sleep(50)) if (await b.evaluate(expr)) return;
  throw new Error('timed out waiting for ' + what + '; status=' + JSON.stringify(await b.evaluate(`document.getElementById('status').textContent`)));
}
const status = (b) => b.evaluate(`document.getElementById('status').textContent`);
const OK_TEXT = '연결됨 · 10초마다 갱신';
const NETWORK_HINT = '네트워크';

async function connected(b) {
  await b.load(html, { width: 1420, height: 900 });
  await until(b, `!!(window.chalkConnection && window.chalkConnection.current)`, 'the connect panel status');
  await b.evaluate(`document.getElementById('cohort').value = 'c1'; document.getElementById('connect').requestSubmit(); 0`);
  await until(b, `document.getElementById('status').textContent === ${JSON.stringify(OK_TEXT)}`, 'the first successful refresh');
}
const tick = (b) => b.evaluate(`(window.__ticks.forEach((f) => f()), window.__ticks.length)`);
function assertNetworkNotice(text, hhmm) {
  for (const raw of ['Failed to fetch', 'TypeError', 'aborted', 'Unexpected token', 'JSON']) assert.ok(!text.includes(raw), `no browser text "${raw}" in: ${text}`);
  assert.ok(text.includes(NETWORK_HINT) && text.includes('확인'), `Korean network notice in: ${text}`);
  assert.ok(text.includes(hhmm), `last attempt ${hhmm} in: ${text}`);
}

// TC-0025
async function test_tc_0025_board_connection_drop_shows_network_notice_and_time() {
  const b = await launch(bin);
  try {
    await connected(b);
    await b.evaluate(`window.__setClock(9, 7); window.__mode = 'drop'; 0`);
    assert.ok(await tick(b) > 0, 'the page registered its 10s refresh');
    await until(b, `document.getElementById('status').textContent.includes('09:07')`, 'the network notice');
    assertNetworkNotice(await status(b), '09:07');
  } finally { await b.close(); }
}

// TC-0026
async function test_tc_0026_board_html_502_shows_the_same_network_notice() {
  const b = await launch(bin);
  try {
    await connected(b);
    await b.evaluate(`window.__setClock(14, 32); window.__mode = 'html502'; 0`);
    await tick(b);
    await until(b, `document.getElementById('status').textContent.includes('14:32')`, 'the network notice');
    assertNetworkNotice(await status(b), '14:32');
  } finally { await b.close(); }
}

// TC-0027
async function test_tc_0027_connection_expired_401_rereads_status_and_offers_reconnect() {
  const b = await launch(bin);
  try {
    await connected(b);
    await b.evaluate(`window.__calls.length = 0; window.__status = { connected: false, expired: true }; window.__mode = 'expired'; 0`);
    await tick(b);
    await until(b, `document.querySelector('[data-chalk-connect]').dataset.state === 'expired'`, 'the expired panel');
    assert.ok(await b.evaluate(`window.__calls.filter((u) => u.startsWith('/connect/status')).length`) >= 1, '/connect/status was requested again');
    assert.ok(await b.evaluate(`[...document.querySelectorAll('[data-chalk-connect] button')].some((x) => x.textContent === '다시 연결' && x.getBoundingClientRect().height > 0)`), 'a visible 다시 연결 button');
  } finally { await b.close(); }
}

// TC-0028
async function test_tc_0028_next_refresh_after_a_failure_clears_the_notice() {
  const b = await launch(bin);
  try {
    await connected(b);
    await b.evaluate(`window.__setClock(9, 7); window.__mode = 'drop'; 0`);
    await tick(b);
    await until(b, `document.getElementById('status').textContent.includes('09:07')`, 'the network notice');
    await b.evaluate(`window.__mode = 'ok'; 0`);
    await tick(b);
    await until(b, `document.getElementById('status').textContent === ${JSON.stringify(OK_TEXT)}`, 'the success text');
    assert.equal(await status(b), OK_TEXT);
  } finally { await b.close(); }
}

const saveButton = `[...document.querySelectorAll('#feedback button')].find((x) => x.type === 'submit')`;
const detailStatus = (b) => b.evaluate(`document.getElementById('detail-status').innerText`);
async function openFeedback(b) {
  await b.load(html, { width: 1420, height: 900 });
  await b.evaluate(`window.__shares = [{ id: 'share-1', student_id: 'learner-01', kind: 'help', status: 'received', session_id: 'sess-1', expires_at: Math.floor(Date.now() / 1000) + 3600 }]; 0`);
  await until(b, `!!(window.chalkConnection && window.chalkConnection.current)`, 'the connect panel status');
  await b.evaluate(`document.getElementById('cohort').value = 'c1'; document.getElementById('connect').requestSubmit(); 0`);
  await until(b, `document.getElementById('status').textContent === ${JSON.stringify(OK_TEXT)}`, 'the first successful refresh');
  await b.evaluate(`document.querySelector('#legacy-wrap > summary').click(); 0`);
  await reopenFeedback(b);
  assert.equal(await b.evaluate(`document.getElementById('feedback-text').value`), '이전 합성 피드백');
  assert.equal(await b.evaluate(`document.getElementById('next-action').value`), '이전 조치');
}
async function reopenFeedback(b) {
  assert.ok(await b.evaluate(`document.querySelector('#shares button').getBoundingClientRect().height > 0`), 'the share opener is visible');
  await b.evaluate(`document.querySelector('#shares button').click(); 0`);
  await until(b, `!document.getElementById('detail').hidden`, 'the open share record');
}
async function saveFeedback(b, mode) {
  assert.ok(await b.evaluate(`${saveButton}.getBoundingClientRect().height > 0`), 'the ordinary save button is visible');
  await b.evaluate(`window.__setClock(10, 15); window.__putMode = ${JSON.stringify(mode)}; document.getElementById('feedback-text').value = '합성 피드백'; document.getElementById('next-action').value = '근거 확인'; ${saveButton}.click(); 0`);
  await until(b, `document.getElementById('detail-status').textContent !== '' && !${saveButton}.disabled`, 'the save result and enabled button');
  assert.deepEqual(await b.evaluate('window.__puts'), [{
    url: '/admin/cohorts/c1/classroom/shares/share-1',
    body: { expected_revision: 1, status: 'reviewing', feedback: '합성 피드백', next_action: '근거 확인' },
  }]);
}
async function assertDraftKept(b) {
  assert.equal(await b.evaluate(`document.getElementById('feedback-text').value`), '합성 피드백', 'the typed feedback is kept');
  assert.equal(await b.evaluate(`document.getElementById('next-action').value`), '근거 확인', 'the typed next action is kept');
  assert.equal(await b.evaluate(`${saveButton}.disabled`), false, 'save is enabled again');
}
function assertUnknownSave(said) {
  assertNetworkNotice(said, '10:15');
  assert.ok(said.includes('저장 결과를 확인하지 못했습니다'), said);
  assert.ok(said.includes('서버에는 저장됐을 수 있습니다'), said);
  assert.match(said, /피드백과 다음 조치.*따로 보관/);
  assert.match(said, /공유 기록.*다시 열어.*확인/);
  for (const wrong of ['저장되지 않았습니다', '저장 실패', '저장했습니다', '다시 저장하세요', '10초마다', '자동으로', '다시 시도합니다']) {
    assert.ok(!said.includes(wrong), `no false save outcome or retry promise: ${said}`);
  }
}
async function refreshOnce(b) {
  const before = await b.evaluate(`window.__calls.filter((u) => u.includes('/board')).length`);
  assert.ok(await tick(b) > 0, 'the page registered its refresh');
  await until(b, `window.__calls.filter((u) => u.includes('/board')).length === ${before + 1} && document.getElementById('status').textContent === ${JSON.stringify(OK_TEXT)}`, 'one completed refresh');
  assert.equal(await b.evaluate(`window.__calls.filter((u) => u.startsWith('PUT ')).length`), 1, 'the refresh does not resend the save');
}

// TC-0128
async function test_feedback_save_drop_does_not_promise_an_automatic_retry() {
  const b = await launch(bin);
  try {
    await openFeedback(b);
    await saveFeedback(b, 'drop');
    assertUnknownSave(await detailStatus(b));
    await assertDraftKept(b);
    await refreshOnce(b);
    await assertDraftKept(b);
    // Following the notice lets the instructor see the write whose response was lost.
    await reopenFeedback(b);
    await assertDraftKept(b);
    assert.equal(await b.evaluate('window.__puts.length'), 1);
  } finally { await b.close(); }
}

async function test_tc_0129_feedback_success_with_invalid_json_is_unknown() {
  const b = await launch(bin);
  try {
    await openFeedback(b);
    await saveFeedback(b, 'badjson');
    assertUnknownSave(await detailStatus(b));
    await assertDraftKept(b);
    await refreshOnce(b);
    await assertDraftKept(b);
  } finally { await b.close(); }
}

async function test_tc_0130_feedback_drop_then_refresh_preserves_both_inputs_without_resending() {
  const b = await launch(bin);
  try {
    await openFeedback(b);
    await saveFeedback(b, 'drop');
    assertUnknownSave(await detailStatus(b));
    await assertDraftKept(b);
    await refreshOnce(b);
    await assertDraftKept(b);
    assertUnknownSave(await detailStatus(b));
  } finally { await b.close(); }
}

async function test_tc_0131_feedback_valid_success_shows_saved() {
  const b = await launch(bin);
  try {
    await openFeedback(b);
    await saveFeedback(b, 'ok');
    assert.equal(await detailStatus(b), '저장했습니다. 해결 여부는 학생이 확인합니다.');
    await until(b, `document.getElementById('status').textContent === ${JSON.stringify(OK_TEXT)}`, 'the post-save refresh');
    await reopenFeedback(b);
    await assertDraftKept(b);
    assert.equal(await b.evaluate('window.__puts.length'), 1);
  } finally { await b.close(); }
}

async function test_tc_0132_feedback_conflict_preserves_inputs_and_offers_comparison() {
  const b = await launch(bin);
  try {
    await openFeedback(b);
    await saveFeedback(b, 'conflict');
    assert.equal(await detailStatus(b), '다른 변경이 저장됐습니다. 입력은 유지됩니다. 기록을 다시 열어 비교하세요.');
    await assertDraftKept(b);
    await refreshOnce(b);
    await assertDraftKept(b);
  } finally { await b.close(); }
}

// The pause confirmation: a synthetic Service that owns one control state, read through /status and written through PUT /control.
const CONTROL_FAKE = `(() => {
  const inner = window.fetch;
  window.__ctl = { paused: false, control_revision: 4 };
  window.__statusReads = 0; window.__ctlPuts = []; window.__ctlHold = null;
  // A held status read answers with the state it was issued against, however late it is released (a slow or reordered answer).
  window.__holdStatus = false; window.__held = []; window.__opsCommands = true;
  // Device counts the Service reports for the current control revision.
  window.__devices = { applied: 0, pending: 0, unknown: 0 };
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  window.fetch = async (url, opts = {}) => {
    const u = String(url), method = opts.method || 'GET';
    if (u.includes('/board')) return reply({ now: Date.now(), session: { session_id: 'session-demo' }, roster: { rendered: 0 }, seats: [] });
    if (u.endsWith('/control') && method === 'PUT') {
      const body = JSON.parse(opts.body); window.__ctlPuts.push({ url: u, body });
      if (window.__ctlHold) await new Promise((r) => { window.__ctlHold = r; });
      if (body.expected_control_revision !== window.__ctl.control_revision) return reply({ reason: 'revision_conflict' }, 409);
      window.__ctl = { paused: body.paused, control_revision: window.__ctl.control_revision + 1 };
      return reply({ control: window.__ctl });
    }
    if (u.endsWith('/status') && u.includes('/classroom/runs/')) {
      window.__statusReads++;
      const snap = { ...window.__ctl };
      if (window.__holdStatus) await new Promise((r) => window.__held.push(r));
      return reply({
        now: Date.now(), viewer: 'coach-demo',
        run: { class_run_id: 'run-demo', roster_revision: 1, lesson: null, flags: { ops_observe: true, ops_distribute: false, ops_questions: false, ops_commands: window.__opsCommands, ops_collect: false, ops_reports: false, ops_delivery: false } },
        counts: { total: 0, runtime_ready: 0 }, seats: [], incidents: [], actions: [],
        control: { ...snap, devices: { ...window.__devices } },
        instructors: { viewer_role: 'owner', list: [{ instructor_id: 'coach-demo', role: 'owner' }] },
      });
    }
    return inner(url, opts);
  };
})(); 0`;
const CHANGED_NOTICE = '다른 강사가 먼저 바꿨습니다';
// The notice lives in the still-open confirmation: the board redraws the side state line on every poll.
async function assertChangedNotice(b) {
  await until(b, `!document.getElementById('ops-pause-confirm').hidden && document.getElementById('ops-pause-impact').textContent.includes(${JSON.stringify(CHANGED_NOTICE)})`, 'the changed-first notice');
  assert.deepEqual(await b.evaluate('window.__ctlPuts'), [], 'no request in either direction is sent');
}
async function readStatusOnce(b) {
  const before = await b.evaluate('window.__statusReads');
  await tick(b);
  await until(b, `window.__statusReads > ${before}`, 'one more status read');
  await sleep(150);
}
async function openPauseBoard(b, paused) {
  await b.load(html, { width: 1420, height: 900 });
  await b.evaluate(CONTROL_FAKE);
  await b.evaluate(`window.__ctl.paused = ${paused}; 0`);
  await until(b, `!!(window.chalkConnection && window.chalkConnection.current)`, 'the connect panel status');
  await b.evaluate(`document.getElementById('cohort').value = 'c1'; document.getElementById('connect').requestSubmit(); 0`);
  await until(b, `document.getElementById('status').textContent === ${JSON.stringify(OK_TEXT)}`, 'the first successful refresh');
  for (let i = 0; i < 3 && !(await b.evaluate(`document.getElementById('ops-state').textContent.includes('run-demo')`)); i++) { await tick(b); await sleep(300); }
  try { await until(b, `window.__statusReads > 0 && document.getElementById('ops-state').textContent.includes('run-demo')`, 'the ops board'); } catch (e) {
    throw new Error(e.message + ' ops-state=' + await b.evaluate(`document.getElementById('ops-state').textContent + ' reads=' + window.__statusReads + ' calls=' + window.__calls.join(',')`));
  }
  await b.evaluate(`document.getElementById('ops-pause').click(); 0`);
  await until(b, `!document.getElementById('ops-pause-confirm').hidden`, 'the open confirmation');
}
const confirmPause = (b) => b.evaluate(`document.getElementById('ops-pause-go').click(); 0`);

// REQ-0227
async function test_req_0227_pause_confirmation_does_not_resume_when_another_instructor_paused_first() {
  const b = await launch(bin);
  try {
    await openPauseBoard(b, false);
    await b.evaluate(`window.__ctl = { paused: true, control_revision: 5 }; 0`);
    await readStatusOnce(b);
    await confirmPause(b);
    await assertChangedNotice(b);
  } finally { await b.close(); }
}

// REQ-0228
async function test_req_0228_resume_confirmation_does_not_pause_when_another_instructor_resumed_first() {
  const b = await launch(bin);
  try {
    await openPauseBoard(b, true);
    await b.evaluate(`window.__ctl = { paused: false, control_revision: 5 }; 0`);
    await readStatusOnce(b);
    await confirmPause(b);
    await assertChangedNotice(b);
  } finally { await b.close(); }
}

// REQ-0229
async function test_req_0229_unchanged_confirmation_sends_one_put_with_the_opening_revision() {
  for (const paused of [false, true]) {
    const b = await launch(bin);
    try {
      await openPauseBoard(b, paused);
      await readStatusOnce(b);
      await b.evaluate(`document.getElementById('ops-pause-go').click(); document.getElementById('ops-pause-go').click(); 0`);
      await until(b, `window.__ctlPuts.length >= 1 && window.__ctl.control_revision === 5`, 'the applied write');
      await sleep(300);
      assert.deepEqual(await b.evaluate('window.__ctlPuts.map((p) => p.body)'), [{ paused: !paused, expected_control_revision: 4 }]);
    } finally { await b.close(); }
  }
}

// A poll that moves only the revision still must not send the opposite direction, and must not resend with the new revision.
async function test_req_0227_revision_only_change_sends_no_request() {
  const b = await launch(bin);
  try {
    await openPauseBoard(b, false);
    await b.evaluate(`window.__ctl = { paused: false, control_revision: 5 }; 0`);
    await readStatusOnce(b);
    await confirmPause(b);
    await assertChangedNotice(b);
  } finally { await b.close(); }
}

// ── Lost answers: the instructor must never be told "nothing was delivered" or "state unchanged" when the Service may have acted. ──
const SEAT_FAKE = `(() => {
  const inner = window.fetch;
  window.__cmdMode = 'ok'; window.__cmdPosts = []; window.__putMode2 = 'ok';
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  window.fetch = async (url, opts = {}) => {
    const u = String(url), method = opts.method || 'GET';
    if (u.endsWith('/commands') && method === 'POST') {
      window.__cmdPosts.push(JSON.parse(opts.body));
      const m = window.__cmdMode;
      if (m === 'drop') throw new TypeError('Failed to fetch');
      if (m === 'html502') return new Response('<html><body>Bad Gateway</body></html>', { status: 502, headers: { 'content-type': 'text/html' } });
      if (m === 'json504') return reply({ error: 'upstream timeout' }, 504);
      if (m === 'truncated') return new Response('{"command":{"id":', { status: 200, headers: { 'content-type': 'application/json' } });
      if (m === 'nocommand') return reply({ ok: true });
      if (m === 'conflict') return reply({ reason: 'revision_conflict' }, 409);
      if (m === 'args_invalid') return reply({ reason: 'args_invalid' }, 400);
    }
    // A scripted PUT: 'lost-<how>' never reaches the Service, 'apply-<how>' is applied and its answer is lost as <how>.
    if (u.endsWith('/control') && method === 'PUT' && window.__putScript && window.__putScript.length) {
      let step = window.__putScript.shift(); const body = JSON.parse(opts.body); window.__ctlPuts.push({ url: u, body });
      // 'gate-<step>' keeps the PUT in flight until the test releases it, then runs <step> ('ok' applies it and answers).
      if (step.startsWith('gate-')) {
        window.__putHeld = window.__putHeld || [];
        await new Promise((r) => window.__putHeld.push(r));
        step = step.slice(5);
        if (step === 'ok') { window.__ctl = { paused: body.paused, control_revision: window.__ctl.control_revision + 1 }; return reply({ control: window.__ctl }); }
      }
      if (step.startsWith('apply-')) window.__ctl = { paused: body.paused, control_revision: window.__ctl.control_revision + 1 };
      const how = step.split('-')[1];
      if (how === 'drop') throw new TypeError('Failed to fetch');
      if (how === '502') return new Response('<html>Bad Gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } });
      if (how === '504') return reply({ error: 'upstream timeout' }, 504);
      if (how === 'truncated') return new Response('{"control":{"paused":', { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.endsWith('/control') && method === 'PUT' && window.__putMode2 !== 'ok') {
      const body = JSON.parse(opts.body); window.__ctlPuts.push({ url: u, body });
      if (window.__putMode2 === 'drop') { window.__ctl = { paused: body.paused, control_revision: window.__ctl.control_revision + 1 }; throw new TypeError('Failed to fetch'); }
      if (window.__putMode2 === 'html502') return new Response('<html>Bad Gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } });
    }
    const r = await inner(url, opts);
    if (u.endsWith('/status') && u.includes('/classroom/runs/')) {
      const d = await r.json();
      d.seats = [{ seat_id: 'A1', student_id: 'learner-01', seat_revision: 1, attention: 'ok', connection: { state: 'active' } }];
      d.counts = { total: 1, runtime_ready: 1 };
      d.actions = [{ action: 'retry_diagnostics', enabled: true, held: true }];
      return reply(d);
    }
    return r;
  };
})(); 0`;
async function openSeatBoard(b) {
  await b.load(html, { width: 1420, height: 900 });
  await b.evaluate(CONTROL_FAKE);
  await b.evaluate(SEAT_FAKE);
  await until(b, `!!(window.chalkConnection && window.chalkConnection.current)`, 'the connect panel status');
  await b.evaluate(`document.getElementById('cohort').value = 'c1'; document.getElementById('connect').requestSubmit(); 0`);
  await until(b, `document.getElementById('status').textContent === ${JSON.stringify(OK_TEXT)}`, 'the first successful refresh');
  for (let i = 0; i < 3 && !(await b.evaluate(`document.querySelectorAll('#ops-rows tr.ops-seat').length === 1`)); i++) { await tick(b); await sleep(300); }
  await until(b, `document.querySelectorAll('#ops-rows tr.ops-seat').length === 1`, 'the seat row');
}
// The instructor ticks the seat and presses 진단 for the selection; the result lands in #ops-bulk-result.
async function sendBulk(b, mode) {
  await b.evaluate(`window.__cmdMode = ${JSON.stringify(mode)}; document.querySelector('#ops-rows tr.ops-seat input[type=checkbox]').click(); 0`);
  await until(b, `!document.getElementById('ops-bulk-diagnose').disabled`, 'the enabled bulk diagnose button');
  await b.evaluate(`document.getElementById('ops-bulk-diagnose').click(); 0`);
  await until(b, `document.getElementById('ops-bulk-result').textContent !== '' && !document.getElementById('ops-bulk-result').textContent.includes('기록하는 중')`, 'the command result');
  await sleep(300);
}
const bulkText = (b) => b.evaluate(`document.getElementById('ops-bulk-result').innerText`);
function assertUnknownDelivery(said) {
  assert.ok(said.includes('전달 여부를 확인하지 못했습니다'), said);
  // '확인하지 못했습니다' alone already matches /확인/, so check the how-to-verify guidance itself.
  assert.ok(said.includes('‘조치 결과’와 좌석 상태를 새로 확인'), `the how-to-verify guidance in: ${said}`);
  assert.ok(said.includes('기록이 보이지 않을 때만 직접 다시 누르세요'), `the retry guidance in: ${said}`);
  for (const wrong of ['아무것도 전달되지 않았습니다', '전달되지 않았습니다', '자동으로 다시', '다시 눌러도 안전']) assert.ok(!said.includes(wrong), `no false outcome in: ${said}`);
}

// REQ-0230
async function test_req_0230_command_post_that_loses_its_answer_is_reported_unknown_and_not_resent() {
  for (const mode of ['drop', 'html502', 'json504', 'truncated', 'nocommand']) {
    const b = await launch(bin);
    try {
      await openSeatBoard(b);
      await sendBulk(b, mode);
      assertUnknownDelivery(await bulkText(b));
      await tick(b); await sleep(300);
      assert.equal(await b.evaluate('window.__cmdPosts.length'), 1, `${mode}: exactly one POST, never resent`);
    } finally { await b.close(); }
  }
}

// REQ-0232
async function test_req_0232_rejected_command_keeps_its_reason_text() {
  const expected = { conflict: '명단이 바뀌었습니다', args_invalid: '입력은 그대로 두었습니다' };
  for (const mode of Object.keys(expected)) {
    const b = await launch(bin);
    try {
      await openSeatBoard(b);
      await sendBulk(b, mode);
      assert.ok((await bulkText(b)).includes(expected[mode]), mode);
    } finally { await b.close(); }
  }
}

async function pressPause(b, mode) {
  await b.evaluate(`window.__putMode2 = ${JSON.stringify(mode)}; 0`);
  await b.evaluate(`document.getElementById('ops-pause').click(); 0`);
  await until(b, `!document.getElementById('ops-pause-confirm').hidden`, 'the open confirmation');
  const before = await b.evaluate('window.__statusReads');
  await b.evaluate(`document.getElementById('ops-pause-go').click(); 0`);
  await until(b, `window.__ctlPuts.length === 1`, 'the PUT');
  return before;
}

// REQ-0231
async function test_req_0231_pause_put_that_loses_its_answer_says_unknown_and_rereads_status() {
  for (const mode of ['drop', 'html502']) {
    const b = await launch(bin);
    try {
      await openSeatBoard(b);
      const before = await pressPause(b, mode);
      await until(b, `window.__statusReads > ${before}`, 'the status read again');
      await sleep(300);
      // The reread succeeded: the unknown notice is gone and the Service's real state is shown ('drop' applied it, '502' did not).
      const said = await b.evaluate(`document.getElementById('ops-control-state').textContent`);
      assert.ok(!said.includes('적용 여부를 확인하지 못했습니다'), said);
      assert.ok(!said.includes('현황을 다시 읽는 중이니'), said);
      assert.ok(!said.includes('현재 상태는 바뀌지 않았습니다'), said);
      assert.ok(said.includes(mode === 'drop' ? '일시정지 중' : '허용 중'), said);
      assert.equal(await b.evaluate('window.__ctlPuts.length'), 1, 'never resent');
    } finally { await b.close(); }
  }
}

// REQ-0232
async function test_req_0232_pause_put_conflict_keeps_its_reason_text() {
  const b = await launch(bin);
  try {
    await openSeatBoard(b);
    await b.evaluate(`document.getElementById('ops-pause').click(); 0`);
    await until(b, `!document.getElementById('ops-pause-confirm').hidden`, 'the open confirmation');
    // Another instructor moved the revision after the page's last read, so the Service answers 409.
    // The page re-reads the state right after the answer and redraws the line, so record every text the line shows.
    await b.evaluate(`window.__seen = []; new MutationObserver(() => window.__seen.push(document.getElementById('ops-control-state').textContent)).observe(document.getElementById('ops-control-state'), { childList: true, characterData: true, subtree: true }); window.__ctl.control_revision = 9; document.getElementById('ops-pause-go').click(); 0`);
    await until(b, `window.__ctlPuts.length === 1`, 'the PUT');
    await sleep(300);
    assert.ok((await b.evaluate('window.__seen')).some((t) => t.includes('다른 강사가 먼저 바꿨습니다')));
  } finally { await b.close(); }
}

const controlText = (b) => b.evaluate(`document.getElementById('ops-control-state').textContent`);
const releaseHeld = (b, n) => b.evaluate(`window.__held.splice(0, ${n}).forEach((r) => r()); 0`);
const UNKNOWN = '적용 여부를 확인하지 못했습니다';
// The instructor opens the confirmation and presses 실행; resolves once the PUT has been sent.
async function pressPauseGo(b) {
  const puts = await b.evaluate('window.__ctlPuts.length');
  await b.evaluate(`document.getElementById('ops-pause').click(); 0`);
  await until(b, `!document.getElementById('ops-pause-confirm').hidden`, 'the open confirmation');
  await b.evaluate(`document.getElementById('ops-pause-go').click(); 0`);
  await until(b, `window.__ctlPuts.length === ${puts + 1}`, 'the PUT');
}

// TC-0330
async function test_tc_0330_lost_pause_answer_shows_unknown_with_guidance_then_real_state_after_the_reread() {
  const b = await launch(bin);
  try {
    await openSeatBoard(b);
    await b.evaluate(`window.__putScript = ['apply-drop']; window.__holdStatus = true; 0`);
    await pressPauseGo(b);
    await until(b, `window.__held.length === 1`, 'the held reread');
    const first = await controlText(b);
    assert.ok(first.includes(UNKNOWN), first);
    assert.ok(first.includes('확인 방법'), `the how-to-verify guidance is its own text in: ${first}`);
    assert.ok(!first.includes('허용 중') && !first.includes('일시정지 중'), `no state is claimed before the read: ${first}`);
    await releaseHeld(b, 1);
    await until(b, `document.getElementById('ops-control-state').textContent.includes('일시정지 중')`, 'the real state');
    const after = await controlText(b);
    assert.ok(!after.includes(UNKNOWN) && !after.includes('확인 방법') && !after.includes('현황을 다시 읽는 중이니'), after);
    assert.ok(after.includes('기기 적용 0'), after);
    assert.equal(await b.evaluate('window.__ctlPuts.length'), 1, 'never resent');
  } finally { await b.close(); }
}

// TC-0331
async function test_tc_0331_reconnecting_to_another_class_drops_the_unknown_notice_and_the_old_reread() {
  const b = await launch(bin);
  try {
    await openSeatBoard(b);
    await b.evaluate(`window.__putScript = ['apply-drop']; window.__holdStatus = true; 0`);
    await pressPauseGo(b);
    await until(b, `window.__held.length === 1`, 'the held reread of the old class');
    assert.ok((await controlText(b)).includes(UNKNOWN));
    await b.evaluate(`window.__holdStatus = false; document.getElementById('cohort').value = 'c2'; document.getElementById('connect').requestSubmit(); 0`);
    await until(b, `document.getElementById('status').textContent === ${JSON.stringify(OK_TEXT)}`, 'the second class connection');
    await until(b, `document.getElementById('ops-control-state').textContent.includes('새 AI 실행')`, 'the new class state');
    // The answer of the old class arrives late and must change nothing.
    await releaseHeld(b, 1);
    await sleep(400);
    const said = await controlText(b);
    assert.ok(!said.includes(UNKNOWN) && !said.includes('현황을 다시 읽는 중이니'), said);
    assert.equal(await b.evaluate(`document.getElementById('ops-check').hasAttribute('data-control-unknown')`), false);
    const page = await b.evaluate(`document.body.innerText`);
    assert.ok(!page.includes(UNKNOWN) && !page.includes('현황을 다시 읽는 중이니'), 'no old notice anywhere on the page');
  } finally { await b.close(); }
}

// TC-0332
async function test_tc_0332_lost_retry_put_keeps_unknown_against_a_stale_read_until_a_newer_read() {
  for (const how of ['drop', '502', '504', 'truncated']) {
    const b = await launch(bin);
    try {
      await openSeatBoard(b);
      // The first PUT never arrives; the retry is applied (false,4 -> true,5) and its answer is lost.
      await b.evaluate(`window.__putScript = ['lost-drop', 'apply-${how}']; window.__holdStatus = true; 0`);
      await pressPauseGo(b);
      await until(b, `window.__held.length === 1`, `${how}: the reread issued before the retry`);
      assert.ok((await controlText(b)).includes(UNKNOWN), `${how}: unknown after the first PUT`);
      await pressPauseGo(b);
      await until(b, `window.__held.length === 2`, `${how}: the reread issued after the retry`);
      // The older read (false,4) answers now.
      await releaseHeld(b, 1);
      await sleep(400);
      const stale = await controlText(b);
      assert.ok(stale.includes(UNKNOWN), `${how}: still unknown after the stale read: ${stale}`);
      assert.ok(!stale.includes('허용 중'), `${how}: the stale false,4 is not shown as allowed: ${stale}`);
      // The read issued after the last lost PUT (true,5) answers.
      await releaseHeld(b, 1);
      await until(b, `document.getElementById('ops-control-state').textContent.includes('일시정지 중')`, `${how}: the paused state`);
      assert.ok(!(await controlText(b)).includes(UNKNOWN), `${how}: unknown cleared by the newer read`);
      assert.equal(await b.evaluate('window.__ctlPuts.length'), 2, `${how}: two PUTs`);
    } finally { await b.close(); }
  }
}

// TC-0333
async function test_tc_0333_manual_check_limit_cancels_the_lookups_it_started() {
  const b = await launch(bin);
  try {
    await openSeatBoard(b);
    // Board lookup 10 s, then help-request lookup 10 s: the check would only reach its status read at 20 s.
    await b.evaluate(`(() => {
      const prev = window.fetch, lag = (ms) => new Promise((r) => setTimeout(r, ms));
      window.__lag = false; window.__marks = [];
      window.fetch = async (u, o) => {
        const s = String(u);
        if (window.__lag && s.includes('/board')) await lag(10000);
        if (window.__lag && s.includes('/classroom/shares') && s.includes('help')) await lag(10000);
        return prev(u, o);
      };
      const log = () => window.__marks.push({ t: performance.now(), status: document.getElementById('status').textContent, state: document.getElementById('ops-state').textContent });
      new MutationObserver(log).observe(document.body, { childList: true, characterData: true, subtree: true });
      0;
    })()`);
    const reads = await b.evaluate('window.__statusReads');
    await b.evaluate(`window.__lag = true; window.__t0 = performance.now(); document.getElementById('ops-check').click(); 0`);
    await sleep(16500);
    assert.ok((await status(b)).includes('시간이 초과'), `the limit is reported: ${await status(b)}`);
    const cancelled = await b.evaluate(`performance.now() - window.__t0`);
    await sleep(5500);
    assert.equal(await b.evaluate('window.__statusReads'), reads, 'no status GET at 20 s');
    const late = await b.evaluate(`window.__marks.filter((m) => m.t - window.__t0 > ${cancelled - 1200}).filter((m) => /갱신 중|불러오는 중/.test(m.status + m.state)).length`);
    assert.equal(late, 0, 'no progress notice after the limit');
  } finally { await b.close(); }
}

// TC-0334
async function test_tc_0334_applied_pause_stays_visible_over_a_slow_status_empty_actions_or_commands_off() {
  for (const variant of ['empty_actions', 'slow_status', 'commands_off']) {
    const b = await launch(bin);
    try {
      await openPauseBoard(b, false);
      if (variant === 'commands_off') await b.evaluate(`window.__opsCommands = false; 0`);
      if (variant === 'slow_status') await b.evaluate(`window.__holdStatus = true; 0`);
      const reads = await b.evaluate('window.__statusReads');
      await confirmPause(b);
      await until(b, `window.__ctlPuts.length === 1`, `${variant}: the PUT`);
      if (variant === 'slow_status') {
        await until(b, `window.__held.length === 1`, 'the slow status read');
        await sleep(200);
      } else await until(b, `window.__statusReads > ${reads}`, `${variant}: the status read`);
      await sleep(400);
      const visible = () => b.evaluate(`!document.getElementById('ops-control').hidden && document.getElementById('ops-control-state').textContent.includes('새 AI 실행: 일시정지 중')`);
      assert.ok(await visible(), `${variant}: visible with the paused state: ${await controlText(b)}`);
      if (variant === 'slow_status') { await releaseHeld(b, 1); await sleep(400); assert.ok(await visible(), 'visible after the slow read answered'); }
    } finally { await b.close(); }
  }
}

// The classroom ops flow: after 실행, the teacher expands '기기 적용 현황' (only if it is closed) and waits up to 40 s for the line.
const OPS_STATE_SHOWN = (re) => `(() => { const e = document.getElementById('ops-control-state'), r = e.getBoundingClientRect();
  return !document.getElementById('ops-control').hidden && e.closest('details').open && r.width > 0 && r.height > 0 && ${re}.test(e.textContent); })()`;
async function expandControl(b) {
  await b.evaluate(`(() => { const d = document.querySelector('#ops-control details'); if (!d.open) d.querySelector('summary').click(); })(); 0`);
}
async function waitShown(b, re, what) {
  for (const end = Date.now() + 40000; Date.now() < end; await sleep(100)) if (await b.evaluate(OPS_STATE_SHOWN(re))) return;
  throw new Error(`hidden after 40 s: ${what}; hidden=${await b.evaluate(`document.getElementById('ops-control').hidden`)} open=${await b.evaluate(`document.querySelector('#ops-control details').open`)} text=${await controlText(b)}`);
}

// TC-0335
async function test_tc_0335_expanded_control_details_show_the_applied_pause_within_40_s() {
  for (const variant of ['seat_board', 'slow_status', 'empty_actions_refresh']) {
    const b = await launch(bin);
    try {
      if (variant === 'empty_actions_refresh') {
        await openPauseBoard(b, false);
        await b.evaluate(`window.__ctlPuts.length = 0; 0`);
        await b.evaluate(`window.__devices = { applied: 1, pending: 0, unknown: 0 }; 0`);
        await confirmPause(b);
        await until(b, `window.__ctlPuts.length === 1`, `${variant}: the PUT`);
      } else {
        await openSeatBoard(b);
        await b.evaluate(`window.__devices = { applied: 1, pending: 0, unknown: 0 }; window.__holdStatus = ${variant === 'slow_status'}; 0`);
        await pressPauseGo(b);
      }
      // A refresh lands between the PUT and the reread (the slow one stays unanswered for a while).
      await tick(b);
      await expandControl(b);
      if (variant === 'slow_status') { await sleep(1500); await b.evaluate(`window.__holdStatus = false; 0`); await releaseHeld(b, 10); }
      await waitShown(b, /일시정지 중 · 기기 적용 1 \/ 적용 대기 \d \/ 확인 불가 \d/, `${variant}: the applied pause`);
      // The teacher resumes the same way and sees the allowed state in the expanded details.
      await b.evaluate(`window.__devices = { applied: 0, pending: 1, unknown: 0 }; 0`);
      await pressPauseGo(b);
      await tick(b);
      await expandControl(b);
      await waitShown(b, /허용 중/, `${variant}: the resumed state`);
      assert.equal(await b.evaluate('window.__ctlPuts.length'), 2, `${variant}: one PUT per press`);
    } finally { await b.close(); }
  }
}

const releasePut = (b) => b.evaluate(`window.__putHeld.splice(0, 1).forEach((r) => r()); 0`);
const PAUSED_SHOWN = `document.getElementById('ops-control-state').textContent.includes('일시정지 중')`;

// TC-0364
async function test_tc_0364_status_read_issued_during_a_retry_put_cannot_clear_the_unknown_notice() {
  const b = await launch(bin);
  try {
    await openSeatBoard(b);
    // The first PUT is lost; its reread is slow. The retry PUT is in flight when that read answers (false, 4: the retry is not applied yet).
    await b.evaluate(`window.__putScript = ['lost-drop', 'gate-ok']; window.__holdStatus = true; 0`);
    await pressPauseGo(b);
    await until(b, `window.__held.length === 1`, 'the reread after the lost PUT');
    assert.ok((await controlText(b)).includes(UNKNOWN));
    await pressPauseGo(b); // the retry PUT stays in flight
    await releaseHeld(b, 10);
    await sleep(400);
    const said = await controlText(b);
    assert.ok(said.includes(UNKNOWN), `still unknown: ${said}`);
    assert.ok(!said.includes('허용 중'), `no allowed state from the old read: ${said}`);
    await releasePut(b);
    await until(b, PAUSED_SHOWN, 'the answer of the retry PUT');
  } finally { await b.close(); }
}

// TC-0365
async function test_tc_0365_lost_put_answer_after_a_stale_read_keeps_unknown_until_a_newer_read() {
  const b = await launch(bin);
  try {
    await openSeatBoard(b);
    await b.evaluate(`window.__putScript = ['gate-apply-drop']; window.__holdStatus = true; 0`);
    await pressPauseGo(b);
    await tick(b); // the 10 s poll issues a read while the PUT is in flight
    await until(b, `window.__held.length === 1`, 'the read issued during the PUT');
    await releaseHeld(b, 1); // answers false, 4: older than the PUT
    await sleep(300);
    await releasePut(b); // applied on the Service, answer lost
    await until(b, `document.getElementById('ops-control-state').textContent.includes(${JSON.stringify(UNKNOWN)})`, 'the unknown notice after the lost answer');
    await sleep(300);
    const said = await controlText(b);
    assert.ok(said.includes(UNKNOWN) && !said.includes('허용 중'), said);
    // Only a read issued after the PUT failure clears the notice.
    await until(b, `window.__held.length >= 1`, 'the read issued after the PUT failure');
    await releaseHeld(b, 10);
    await until(b, PAUSED_SHOWN, 'the real state');
    assert.ok(!(await controlText(b)).includes(UNKNOWN));
  } finally { await b.close(); }
}

// TC-0366
async function test_tc_0366_stale_read_arriving_after_a_successful_put_does_not_overwrite_it() {
  const b = await launch(bin);
  try {
    await openSeatBoard(b);
    await b.evaluate(`window.__putScript = ['gate-ok']; window.__holdStatus = true; 0`);
    await pressPauseGo(b);
    await tick(b);
    await until(b, `window.__held.length === 1`, 'the read issued during the PUT');
    await releasePut(b); // {paused: true, revision 5}
    await until(b, PAUSED_SHOWN, 'the PUT answer');
    await releaseHeld(b, 1); // the old read (false, 4) arrives late
    await sleep(400);
    const said = await controlText(b);
    assert.ok(said.includes('일시정지 중') && !said.includes('허용 중'), said);
  } finally { await b.close(); }
}

// TC-0367
async function test_tc_0367_put_in_flight_read_race_scenarios_ran_and_passed() {
  for (const id of ['tc_0364', 'tc_0365', 'tc_0366']) assert.ok(passed.some((n) => n.startsWith('test_' + id + '_')), `${id} passed before this check`);
}

// Every test declared in this file, in run order; TC-0336 checks that none is left out and all of them passed.
const ALL_TESTS = [test_tc_0330_lost_pause_answer_shows_unknown_with_guidance_then_real_state_after_the_reread, test_tc_0331_reconnecting_to_another_class_drops_the_unknown_notice_and_the_old_reread, test_tc_0332_lost_retry_put_keeps_unknown_against_a_stale_read_until_a_newer_read, test_tc_0333_manual_check_limit_cancels_the_lookups_it_started, test_tc_0334_applied_pause_stays_visible_over_a_slow_status_empty_actions_or_commands_off, test_req_0230_command_post_that_loses_its_answer_is_reported_unknown_and_not_resent, test_req_0231_pause_put_that_loses_its_answer_says_unknown_and_rereads_status, test_req_0232_rejected_command_keeps_its_reason_text, test_req_0232_pause_put_conflict_keeps_its_reason_text, test_req_0227_pause_confirmation_does_not_resume_when_another_instructor_paused_first, test_req_0228_resume_confirmation_does_not_pause_when_another_instructor_resumed_first, test_req_0229_unchanged_confirmation_sends_one_put_with_the_opening_revision, test_req_0227_revision_only_change_sends_no_request, test_tc_0025_board_connection_drop_shows_network_notice_and_time, test_tc_0026_board_html_502_shows_the_same_network_notice, test_tc_0027_connection_expired_401_rereads_status_and_offers_reconnect, test_tc_0028_next_refresh_after_a_failure_clears_the_notice, test_feedback_save_drop_does_not_promise_an_automatic_retry, test_tc_0129_feedback_success_with_invalid_json_is_unknown, test_tc_0130_feedback_drop_then_refresh_preserves_both_inputs_without_resending, test_tc_0131_feedback_valid_success_shows_saved, test_tc_0132_feedback_conflict_preserves_inputs_and_offers_comparison, test_tc_0335_expanded_control_details_show_the_applied_pause_within_40_s, test_tc_0364_status_read_issued_during_a_retry_put_cannot_clear_the_unknown_notice, test_tc_0365_lost_put_answer_after_a_stale_read_keeps_unknown_until_a_newer_read, test_tc_0366_stale_read_arriving_after_a_successful_put_does_not_overwrite_it, test_tc_0367_put_in_flight_read_race_scenarios_ran_and_passed];
const passed = [];

// TC-0336
async function test_tc_0336_every_test_in_the_changed_file_ran_and_passed() {
  const source = readFileSync(new URL(import.meta.url), 'utf8');
  const declared = [...source.matchAll(/^async function (test_\w+)\(/gm)].map((m) => m[1]).filter((n) => n !== 'test_tc_0336_every_test_in_the_changed_file_ran_and_passed');
  assert.ok(declared.length >= 20, `found the declared tests: ${declared.length}`);
  assert.equal(new Set(ALL_TESTS.map((t) => t.name)).size, ALL_TESTS.length, 'no test is listed twice');
  assert.deepEqual([...declared].sort(), ALL_TESTS.map((t) => t.name).sort(), 'every declared test is run, and only those');
  assert.deepEqual(passed, ALL_TESTS.map((t) => t.name), 'every test finished all its assertions, in order');
  for (const id of ['tc_0330', 'tc_0331', 'tc_0332', 'tc_0333', 'tc_0334', 'tc_0335']) assert.ok(passed.some((n) => n.startsWith('test_' + id + '_')), `${id} passed`);
}

for (const t of ALL_TESTS) {
  console.log(`  run  chalk/test/manage-network.browser.mjs#${t.name}`);
  await t();
  passed.push(t.name);
  console.log('  ok  ' + t.name);
}
console.log(`  run  chalk/test/manage-network.browser.mjs#${test_tc_0336_every_test_in_the_changed_file_ran_and_passed.name}`);
await test_tc_0336_every_test_in_the_changed_file_ran_and_passed();
console.log('  ok  ' + test_tc_0336_every_test_in_the_changed_file_ran_and_passed.name);
