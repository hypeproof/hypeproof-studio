// /manage board polling when the network drops or the instructor connection expires, run on the REAL served page in
// headless Chromium. The page's own fetch goes to a synthetic server (window.__route); the instructor connects through the
// page's own form, and the 10-second refresh is the page's own interval callback.
// Without a browser this prints NOT RUN; with FOCUS_REQUIRE_BROWSER=1 (CI) a missing browser fails.
import assert from 'node:assert/strict';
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
  window.__statusReads = 0; window.__statusUrls = []; window.__statusMode = 'ok'; window.__releaseStatus = null; window.__ctlPuts = []; window.__ctlHold = null;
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
      window.__statusReads++; window.__statusUrls.push(u);
      if (window.__statusMode === 'hold') await new Promise((resolve) => { window.__releaseStatus = resolve; });
      if (window.__statusMode === 'drop') throw new TypeError('Failed to fetch');
      if (window.__statusMode === 'json503') return reply({ reason: 'temporarily_unavailable' }, 503);
      if (window.__statusMode === 'bodydrop') return new Response(new ReadableStream({
        start(controller) { controller.enqueue(new TextEncoder().encode('{"control":')); },
        pull(controller) { controller.error(new TypeError('Connection lost while reading body')); },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
      return reply({
        now: Date.now(), viewer: 'coach-demo',
        run: { class_run_id: 'run-demo', roster_revision: 1, lesson: null, flags: { ops_observe: true, ops_distribute: false, ops_questions: false, ops_commands: true, ops_collect: false, ops_reports: false, ops_delivery: false } },
        counts: { total: 0, runtime_ready: 0 }, seats: [], incidents: [], actions: [],
        control: { ...window.__ctl, devices: { applied: 0, pending: 0, unknown: 0 } },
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
    if (u.endsWith('/control') && method === 'PUT' && window.__putMode2 !== 'ok') {
      const body = JSON.parse(opts.body); window.__ctlPuts.push({ url: u, body });
      if (window.__putMode2 === 'drop') { window.__ctl = { paused: body.paused, control_revision: window.__ctl.control_revision + 1 }; throw new TypeError('Failed to fetch'); }
      if (window.__putMode2 === 'html502') return new Response('<html>Bad Gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } });
    }
    const r = await inner(url, opts);
    if (u.endsWith('/status') && u.includes('/classroom/runs/')) {
      // Deliver failures intact so the page itself handles HTTP errors and interrupted body reads.
      if (!r.ok || window.__statusMode === 'bodydrop') return r;
      const d = await r.json();
      d.seats = [{ seat_id: 'A1', student_id: 'learner-01', seat_revision: 1, attention: 'ok', connection: { state: 'active' } }];
      d.counts = { total: 1, runtime_ready: 1 };
      d.actions = [{ action: 'retry_diagnostics', enabled: true, held: true }];
      if (window.__allowQuestion) d.actions.push({ action: 'send_question', kind: 'coaching', enabled: true, held: true });
      return reply(d);
    }
    return r;
  };
})(); 0`;
async function openSeatBoard(b, { paused = false, revision = 4, allowQuestion = false } = {}) {
  await b.load(html, { width: 1420, height: 900 });
  await b.evaluate(CONTROL_FAKE);
  await b.evaluate(SEAT_FAKE);
  await b.evaluate(`window.__ctl = { paused: ${paused}, control_revision: ${revision} }; window.__allowQuestion = ${allowQuestion}; 0`);
  await until(b, `!!(window.chalkConnection && window.chalkConnection.current)`, 'the connect panel status');
  await b.evaluate(`document.getElementById('cohort').value = 'c1'; document.getElementById('connect').requestSubmit(); 0`);
  await until(b, `document.getElementById('status').textContent === ${JSON.stringify(OK_TEXT)}`, 'the first successful refresh');
  for (let i = 0; i < 3 && !(await b.evaluate(`document.querySelectorAll('#ops-rows tr.ops-seat').length === 1`)); i++) { await tick(b); await sleep(300); }
  await until(b, `document.querySelectorAll('#ops-rows tr.ops-seat').length === 1`, 'the seat row');
  await b.evaluate(`document.querySelector('#ops-control summary').click(); 0`);
  assert.ok(await b.evaluate(`document.getElementById('ops-pause').getBoundingClientRect().height > 0`), 'the class control button is visible');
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
  assert.match(said, /조치 결과/, 'names the action results to inspect');
  assert.match(said, /좌석 상태/, 'names the seat status to inspect');
  assert.match(said, /새로 확인/, 'asks for a fresh check');
  assert.match(said, /기록이 보이지 않을 때만/, 'limits retry to a missing record');
  assert.match(said, /직접 다시 누르세요/, 'requires a manual retry');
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
      await b.evaluate(`window.__statusMode = 'hold'; 0`);
      const before = await pressPause(b, mode);
      await until(b, `window.__statusReads > ${before} && !!window.__releaseStatus`, 'the status read again');
      await assertPauseReading(b);
      await releaseStatus(b);
      await assertCurrentControl(b, mode === 'drop');
      await readStatusOnce(b);
      await assertCurrentControl(b, mode === 'drop');
      assert.equal(await b.evaluate('window.__ctlPuts.length'), 1, 'never resent');
    } finally { await b.close(); }
  }
}

const controlText = (b) => b.evaluate(`document.getElementById('ops-control-state').innerText`);
const pauseNotice = /적용 여부를 확인하지 못했습니다|현황을 다시 읽는 중이니/;
async function assertPauseReading(b) {
  await until(b, `document.getElementById('ops-control-state').textContent.includes('현황을 다시 읽는 중이니')`, 'the pending reread notice');
  assert.ok(await b.evaluate(`document.getElementById('ops-control-state').getBoundingClientRect().height > 0`), 'the notice is visible');
  assert.match(await controlText(b), /적용 여부를 확인하지 못했습니다/);
}
async function releaseStatus(b) {
  await b.evaluate(`window.__statusMode = 'ok'; window.__releaseStatus(); window.__releaseStatus = null; 0`);
}
async function assertCurrentControl(b, paused) {
  const expected = paused ? '새 AI 실행: 일시정지 중' : '새 AI 실행: 허용 중';
  await until(b, `document.getElementById('ops-control-state').textContent.includes(${JSON.stringify(expected)}) && !document.getElementById('ops-control-state').textContent.includes('적용 여부를 확인하지 못했습니다')`, 'the confirmed current control state');
  assert.doesNotMatch(await controlText(b), pauseNotice);
  assert.doesNotMatch(await b.evaluate('document.body.innerText'), pauseNotice, 'no stale notice elsewhere on the page');
  assert.equal(await b.evaluate(`document.getElementById('ops-check').getBoundingClientRect().height`), 0, 'the manual status check returns to its hidden state after uncertainty clears');
}
async function assertPauseReadFailed(b, expected = '조회 실패') {
  await until(b, `document.getElementById('ops-state').textContent.includes(${JSON.stringify(expected)})`, 'the failed status read');
  const said = await controlText(b);
  assert.match(said, /적용 여부를 확인하지 못했습니다/);
  assert.match(said, /현황 새로 확인/);
  assert.doesNotMatch(said, /서버에 적용했습니다|현재 상태는 바뀌지 않았습니다|적용하지 못했습니다|새 AI 실행: (일시정지 중|허용 중)/);
}

// TC-0310
async function test_tc_0310_lost_pause_answer_clears_only_after_a_status_get_issued_after_the_put() {
  // A GET issued after the PUT succeeds: the notice clears, the real state shows and stays on the next poll.
  let b = await launch(bin);
  try {
    await openSeatBoard(b, { paused: false, revision: 4 });
    await assertCurrentControl(b, false);
    await b.evaluate(`window.__statusMode = 'hold'; 0`);
    const before = await pressPause(b, 'drop');
    await until(b, `window.__statusReads > ${before} && !!window.__releaseStatus`, 'the held status response');
    await assertPauseReading(b);
    await releaseStatus(b);
    await assertCurrentControl(b, true);
    await readStatusOnce(b);
    await assertCurrentControl(b, true);
    assert.equal(await b.evaluate('window.__ctlPuts.length'), 1, 'never resent');
  } finally { await b.close(); }
  // A GET that fails each time: every poll shows the reread notice and the unknown state is never cleared by itself.
  for (const failure of ['drop', 'json503', 'bodydrop']) {
    b = await launch(bin);
    try {
      await openSeatBoard(b, { paused: false, revision: 4 });
      await b.evaluate(`window.__statusMode = ${JSON.stringify(failure)}; 0`);
      await pressPause(b, 'drop');
      await assertPauseReadFailed(b, failure === 'json503' ? '(503)' : '조회 실패');
      for (let poll = 0; poll < 2; poll++) {
        const before = await b.evaluate('window.__statusReads');
        await b.evaluate(`window.__statusMode = 'hold'; 0`);
        assert.ok(await tick(b) > 0, 'the automatic poll is registered');
        await until(b, `window.__statusReads > ${before} && !!window.__releaseStatus`, 'the poll status read');
        await assertPauseReading(b);
        await b.evaluate(`window.__statusMode = ${JSON.stringify(failure)}; window.__releaseStatus(); window.__releaseStatus = null; 0`);
        await assertPauseReadFailed(b, failure === 'json503' ? '(503)' : '조회 실패');
      }
      assert.equal(await b.evaluate('window.__ctlPuts.length'), 1, 'never resent');
    } finally { await b.close(); }
  }
}

// TC-0311
async function test_tc_0311_reconnecting_to_another_class_clears_the_unknown_notice() {
  const b = await launch(bin);
  try {
    await openSeatBoard(b);
    await b.evaluate(`window.__statusMode = 'drop'; 0`);
    await pressPause(b, 'drop');
    await assertPauseReadFailed(b);
    await b.evaluate(`document.getElementById('conn-edit').click(); 0`);
    assert.ok(await b.evaluate(`document.getElementById('cohort').getBoundingClientRect().height > 0`), 'connection form is visible');
    await b.evaluate(`window.__statusMode = 'hold'; window.__ctl = { paused: false, control_revision: 0 }; document.getElementById('cohort').value = 'c2'; document.getElementById('connect-go').click(); 0`);
    await until(b, `!!window.__releaseStatus && window.__statusUrls.at(-1).includes('/cohorts/c2/')`, 'c2 status requested through the connection form');
    assert.doesNotMatch(await b.evaluate(`document.getElementById('ops-control-state').textContent`), pauseNotice, 'reset clears c1 even before c2 answers');
    await releaseStatus(b);
    await assertCurrentControl(b, false);
    await readStatusOnce(b);
    await assertCurrentControl(b, false);
    assert.equal(await b.evaluate('window.__ctlPuts.length'), 1);
  } finally { await b.close(); }
}

// Wraps the page's fetch: PUTs follow window.__putPlan, status GETs queue in window.__heldStatus
// (each answers with the state it saw when it was issued), and board / help lookups can take window.__delays ms.
const RETRY_FAKE = `(() => {
  const outer = window.fetch;
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  window.__putPlan = []; window.__holdStatus = false; window.__heldStatus = []; window.__delays = { board: 0, help: 0 };
  window.fetch = async (url, opts = {}) => {
    const u = String(url);
    const delay = u.includes('/board') ? window.__delays.board : (u.includes('/classroom/shares?') && u.includes('kind=help')) ? window.__delays.help : 0;
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    if (u.endsWith('/control') && opts.method === 'PUT' && window.__putPlan.length) {
      const mode = window.__putPlan.shift();
      window.__ctlPuts.push({ url: u, body: JSON.parse(opts.body) });
      if (mode === 'lost') throw new TypeError('Failed to fetch');
      const body = JSON.parse(opts.body);
      window.__ctl = { paused: body.paused, control_revision: window.__ctl.control_revision + 1 };
      if (mode === 'drop') throw new TypeError('Failed to fetch');
      if (mode === '502') return new Response('<html>Bad Gateway</html>', { status: 502 });
      if (mode === '504') return reply({ reason: 'timeout' }, 504);
      return new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{"control":')); c.error(new TypeError('Connection lost while reading body')); } }), { status: 200 });
    }
    if (u.endsWith('/status') && u.includes('/classroom/runs/') && window.__holdStatus) {
      const r = await outer(url, opts); const snapshot = await r.text();
      await new Promise((resolve) => window.__heldStatus.push(resolve));
      return new Response(snapshot, { status: r.status, headers: { 'content-type': 'application/json' } });
    }
    return outer(url, opts);
  };
})(); 0`;

// TC-0312
async function test_tc_0312_retry_put_with_lost_answer_invalidates_gets_issued_before_it() {
  for (const lost of ['drop', '502', '504', 'cut']) {
    const b = await launch(bin);
    try {
      await openSeatBoard(b, { paused: false, revision: 4 });
      await assertCurrentControl(b, false);
      await b.evaluate(RETRY_FAKE);
      await b.evaluate(`window.__putPlan = ['lost', ${JSON.stringify(lost)}]; window.__holdStatus = true; 0`);
      // First PUT never arrives; its recovery GET is held and will answer false,4.
      await pressPause(b, 'none');
      await until(b, `window.__heldStatus.length === 1`, `${lost}: the GET issued before the retry`);
      await assertPauseReading(b);
      assert.deepEqual(await b.evaluate('window.__ctl'), { paused: false, control_revision: 4 }, 'the first PUT never arrived');
      // The instructor presses again: this PUT is applied (true,5) but its answer is lost.
      await b.evaluate(`document.getElementById('ops-pause').click(); 0`);
      await until(b, `!document.getElementById('ops-pause-confirm').hidden`, 'the reopened confirmation');
      await confirmPause(b);
      await until(b, `window.__ctlPuts.length === 2`, `${lost}: the retry PUT`);
      assert.deepEqual(await b.evaluate('window.__ctl'), { paused: true, control_revision: 5 }, 'the retry PUT applied');
      // The stale GET (false,4) is answered now.
      await b.evaluate(`window.__heldStatus.shift()(); 0`);
      await sleep(400);
      let said = await controlText(b);
      assert.doesNotMatch(said, /허용 중/, `${lost}: the stale answer must not show the allowed state: ${said}`);
      assert.match(said, /적용 여부를 확인하지 못했습니다/, `${lost}: still unknown`);
      // A GET issued after the last unknown PUT answers true,5.
      await until(b, `window.__heldStatus.length >= 1`, `${lost}: a GET issued after the retry`);
      await b.evaluate(`window.__holdStatus = false; window.__heldStatus.shift()(); 0`);
      await assertCurrentControl(b, true);
      assert.equal(await b.evaluate('window.__ctlPuts.length'), 2, 'no automatic third PUT');
    } finally { await b.close(); }
  }
}

// Virtual timers keep the 15s limit and the 10s lookups under test control.
const CLOCK_FAKE = `(() => {
  let now = 0, id = 1000000; const timers = new Map(), clear = window.clearTimeout;
  window.setTimeout = (fn, ms = 0, ...args) => { const key = ++id; timers.set(key, { at: now + ms, fn: () => fn(...args) }); return key; };
  window.clearTimeout = key => { timers.delete(key); clear(key); };
  window.__advance = ms => {
    const end = now + ms;
    for (;;) {
      const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      now = next[1].at; timers.delete(next[0]); next[1].fn();
    }
    now = end;
  };
})(); 0`;

// TC-0313
async function test_tc_0313_manual_check_time_limit_cancels_the_refresh_it_started() {
  const b = await launch(bin);
  try {
    await openSeatBoard(b, { paused: false, revision: 4 });
    await b.evaluate(RETRY_FAKE);
    await b.evaluate(CLOCK_FAKE);
    await b.evaluate(`window.__statusMode = 'drop'; 0`);
    await pressPause(b, 'drop');
    await assertPauseReadFailed(b);
    const before = await b.evaluate('window.__statusReads');
    await b.evaluate(`window.__statusMode = 'ok'; window.__delays = { board: 10000, help: 10000 }; document.getElementById('ops-check').click(); 0`);
    await sleep(200);
    await b.evaluate(`window.__advance(10000); 0`);   // the board lookup ends, the help-request lookup starts
    await sleep(300);
    await b.evaluate(`window.__advance(5000); 0`);    // 15s: the time limit ends the check
    await assertPauseReadFailed(b, '조회 시간이 초과');
    await b.evaluate(`window.__advance(5000); 0`);    // 20s: the help-request lookup finishes
    await sleep(500);
    assert.equal(await b.evaluate('window.__statusReads'), before, 'no status GET after the time limit');
    assert.doesNotMatch(await b.evaluate('document.body.innerText'), /현황을 다시 읽는 중이니/, 'no progress notice at 20s');
    await assertPauseReadFailed(b, '조회 시간이 초과');
    assert.equal(await b.evaluate('window.__ctlPuts.length'), 1);
  } finally { await b.close(); }
}

// TC-0314
async function test_tc_0314_lost_answers_show_the_how_to_check_guidance() {
  const b = await launch(bin);
  try {
    await openSeatBoard(b);
    await b.evaluate(`window.__statusMode = 'hold'; 0`);
    const before = await pressPause(b, 'drop');
    await until(b, `window.__statusReads > ${before} && !!window.__releaseStatus`, 'the held status response');
    assert.match(await controlText(b), /현황을 다시 읽는 중이니 아래 상태를 확인한 뒤, 필요할 때만 직접 다시 누르세요/);
    await b.evaluate(`window.__statusMode = 'drop'; window.__releaseStatus(); window.__releaseStatus = null; 0`);
    await assertPauseReadFailed(b);
    assert.match(await controlText(b), /‘현황 새로 확인’을 눌러 현재 상태를 확인한 뒤, 필요할 때만 직접 다시 누르세요/);
  } finally { await b.close(); }
  const c = await launch(bin);
  try {
    await openSeatBoard(c);
    await sendBulk(c, 'drop');
    assertUnknownDelivery(await bulkText(c));
    assert.equal(await c.evaluate('window.__cmdPosts.length'), 1, 'never resent');
  } finally { await c.close(); }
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

for (const t of [test_tc_0310_lost_pause_answer_clears_only_after_a_status_get_issued_after_the_put, test_tc_0311_reconnecting_to_another_class_clears_the_unknown_notice, test_tc_0312_retry_put_with_lost_answer_invalidates_gets_issued_before_it, test_tc_0313_manual_check_time_limit_cancels_the_refresh_it_started, test_tc_0314_lost_answers_show_the_how_to_check_guidance, test_req_0230_command_post_that_loses_its_answer_is_reported_unknown_and_not_resent, test_req_0231_pause_put_that_loses_its_answer_says_unknown_and_rereads_status, test_req_0232_rejected_command_keeps_its_reason_text, test_req_0232_pause_put_conflict_keeps_its_reason_text, test_req_0227_pause_confirmation_does_not_resume_when_another_instructor_paused_first, test_req_0228_resume_confirmation_does_not_pause_when_another_instructor_resumed_first, test_req_0229_unchanged_confirmation_sends_one_put_with_the_opening_revision, test_req_0227_revision_only_change_sends_no_request, test_tc_0025_board_connection_drop_shows_network_notice_and_time, test_tc_0026_board_html_502_shows_the_same_network_notice, test_tc_0027_connection_expired_401_rereads_status_and_offers_reconnect, test_tc_0028_next_refresh_after_a_failure_clears_the_notice, test_feedback_save_drop_does_not_promise_an_automatic_retry, test_tc_0129_feedback_success_with_invalid_json_is_unknown, test_tc_0130_feedback_drop_then_refresh_preserves_both_inputs_without_resending, test_tc_0131_feedback_valid_success_shows_saved, test_tc_0132_feedback_conflict_preserves_inputs_and_offers_comparison]) {
  console.log('  run  chalk/test/manage-network.browser.mjs#' + t.name);
  await t();
  console.log('  ok  ' + t.name);
}
