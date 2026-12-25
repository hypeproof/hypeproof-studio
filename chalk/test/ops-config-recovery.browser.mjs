// Real served /manage, existing headless Chromium runner, synthetic HTTP responses only.
// Connect, open the settings, submit, and re-check through the instructor's own controls.
import assert from 'node:assert/strict';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) throw new Error('ops-config-recovery.browser: no headless Chromium');
  console.log('  NOT RUN  ops-config-recovery.browser (no headless Chromium)');
  process.exit(0);
}
const { default: app } = await import('../src/index.ts');
const served = await (await app.fetch(new Request('https://chalk.test/manage'), { ENVIRONMENT: 'test' })).text();
assert.ok(served.includes('<head>'));
const flags = {
  'ops-observe': true, 'ops-distribute': true, 'ops-questions': true,
  'ops-commands': false, 'ops-collect': true, 'ops-reports-flag': false, 'ops-delivery-flag': false,
};
const expectedFlags = {
  ops_observe: true, ops_distribute: true, ops_questions: true,
  ops_commands: false, ops_collect: true, ops_reports: false, ops_delivery: false,
};
const shim = `<script>
if (!crypto.randomUUID) crypto.randomUUID = () => '00000000-0000-4000-8000-000000000000';
Object.defineProperty(document, 'hidden', { get: () => false });
window.__ticks = [];
{ const si = window.setInterval; window.setInterval = (f, ms, ...args) => ms === 10000 ? (window.__ticks.push(f), 0) : si(f, ms, ...args); }
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
window.__puts = []; window.__reads = 0; window.__boardReads = 0; window.__mode = 'ok';
window.__boardMode = 'ok'; window.__statusMode = 'ok';
window.__server = {
  revision: 3, seats: [{ seat_id: 'A0', student_id: 'student-existing' }], lesson: null,
  flags: { ops_observe: false, ops_distribute: false, ops_questions: false, ops_commands: true, ops_collect: false, ops_reports: true, ops_delivery: true }
};
const status = () => ({
  now: Date.now(), viewer: 'coach-demo',
  run: { class_run_id: 'run-demo', roster_revision: window.__server.revision, lesson: window.__server.lesson, flags: window.__server.flags },
  counts: { total: window.__server.seats.length, runtime_ready: 0 },
  seats: window.__server.seats.map(s => ({ ...s, attention: 'unknown', signal: 'none', entry_stage: 'not_connected' })),
  incidents: [], actions: [], instructors: { viewer_role: 'owner', list: [{ instructor_id: 'coach-demo', role: 'owner' }] }
});
window.fetch = async (url, opts = {}) => {
  const u = String(url), method = opts.method || 'GET';
  if (u.startsWith('/connect/status')) return json({ connected: true, expires_at: Date.now() + 3600000, member: { name: '강사' } });
  if (u.includes('/board')) {
    window.__boardReads++;
    if (window.__boardMode === 'drop') throw new TypeError('Failed to fetch');
    return json({ now: Date.now(), session: { session_id: 'session-demo' }, roster: { rendered: 0 }, seats: [] });
  }
  if (u.endsWith('/classroom/runs/session-demo') && method === 'PUT') {
    const body = JSON.parse(opts.body); window.__puts.push({ url: u, body });
    if (window.__mode === 'conflict') return json({ reason: 'revision_conflict' }, 409);
    window.__server = { revision: window.__server.revision + 1, seats: body.seats, lesson: body.lesson, flags: body.flags };
    if (window.__mode === 'drop') throw new TypeError('Failed to fetch');
    if (window.__mode === 'json') return new Response('{', { status: 200, headers: { 'content-type': 'application/json' } });
    return json({ seats: 1, changes: [] });
  }
  if (u.endsWith('/classroom/runs/session-demo/status')) {
    window.__reads++;
    if (window.__statusMode === 'drop') throw new TypeError('Failed to fetch');
    if (window.__statusMode === 'json') return new Response('{', { status: 200 });
    if (window.__statusMode === 'http') return json({ reason: 'temporarily_unavailable' }, 503);
    const response = json(status());
    if (window.__holdStatus) { window.__holdStatus = false; return new Promise(resolve => { window.__releaseStatus = () => resolve(response); }); }
    return response;
  }
  if (u.includes('/classroom/shares')) return json({ shares: [], limit: 20, has_more: false, recipient_id: 'coach-demo' });
  return json({}, 404);
};
</script>`;
const html = served.replace('<head>', '<head>' + shim);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(b, expr, what) {
  for (const end = Date.now() + 8000; Date.now() < end; await sleep(40)) {
    if (await b.evaluate(expr)) return;
  }
  throw new Error('Timed out: ' + what + '; notice=' + await notice(b));
}
// Visibility and closed-details checks ensure assertions concern an instructor-visible status.
async function notice(b) {
  return b.evaluate(`(() => { const e = document.getElementById('ops-state'); return e.checkVisibility({ checkVisibilityCSS: true }) && !e.closest('details:not([open])') ? e.innerText : ''; })()`);
}
// Real mouse input also checks hit testing: a hidden/covered button cannot pass this helper.
async function click(b, selector) {
  const point = await b.evaluate(`(() => {
    const e = document.querySelector(${JSON.stringify(selector)});
    if (!e || e.disabled || !e.checkVisibility({ checkVisibilityCSS: true })) return null;
    e.scrollIntoView({ block: 'center', behavior: 'instant' });
    const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
    return e.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
  })()`);
  assert.ok(point, selector + ' must be visible and reachable');
  await b.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
  await b.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
}
async function opened(b, mode) {
  await b.load(html, { width: 1420, height: 900 });
  await until(b, `window.chalkConnection?.current?.connected`, 'Lab connection');
  await b.evaluate(`window.__mode = ${JSON.stringify(mode)}; document.getElementById('cohort').value = 'cohort-demo'; 0`);
  await click(b, '#connect-go');
  await until(b, `document.querySelector('#ops-rows [data-seat="A0"]') && document.getElementById('ops-roster').value === 'A0,student-existing'`, 'existing server roster');
  assert.equal(await b.evaluate(`document.querySelector('.class-status').open`), false, 'class information starts collapsed');
  await click(b, '#ops-setup > summary');
  assert.equal(await b.evaluate(`document.getElementById('ops-roster').getClientRects().length > 0`), true);
  await b.evaluate(`
    for (const [id, value] of Object.entries({ 'ops-roster': 'A1,student-a', 'ops-course': 'course-demo', 'ops-version': 'v1' })) {
      const e = document.getElementById(id); e.value = value; e.dispatchEvent(new Event('input', { bubbles: true }));
    }
    for (const [id, checked] of Object.entries(${JSON.stringify(flags)})) {
      const e = document.getElementById(id); if (e.checked !== checked) e.click();
    }
    0`);
  assert.equal(await b.evaluate(`document.querySelector('.class-status').open`), false, 'editing settings leaves class information collapsed');
}
async function submit(b, count = 1) {
  await click(b, '#ops-config button');
  await until(b, `window.__puts.length === ${count} && !document.querySelector('#ops-config button').disabled`, 'save settled');
  assert.equal(await b.evaluate(`(() => { const e = document.getElementById('ops-state'), r = e.getBoundingClientRect(); return e.checkVisibility({ checkVisibilityCSS: true }) && !e.closest('details:not([open])') && r.top < innerHeight && r.bottom > 0; })()`), true, 'save result is visible without opening class information or scrolling');
}
async function assertInputs(b) {
  assert.deepEqual(await b.evaluate(`({
    roster: document.getElementById('ops-roster').value,
    course: document.getElementById('ops-course').value,
    version: document.getElementById('ops-version').value,
    flags: Object.fromEntries(${JSON.stringify(Object.keys(flags))}.map(id => [id, document.getElementById(id).checked])),
    disabled: document.querySelector('#ops-config button').disabled
  })`), { roster: 'A1,student-a', course: 'course-demo', version: 'v1', flags, disabled: false });
}
async function assertUnconfirmed(b) {
  const value = await notice(b);
  assert.match(value, /저장.*확인하지 못/);
  assert.match(value, /서버.*(?:반영|저장).*수 있/);
  assert.match(value, /현황 새로 확인/);
  assert.doesNotMatch(value, /저장 실패|저장하지 못|저장했습니다|Failed to fetch|SyntaxError|TypeError/);
  assert.deepEqual(await b.evaluate(`(() => {
    const e = document.getElementById('ops-check');
    return {
      label: e.innerText,
      visible: e.checkVisibility({ checkVisibilityCSS: true }) && !e.closest('details:not([open])'),
      disabled: e.disabled,
      keyboardReachable: e.tabIndex >= 0 && !e.closest('[inert]'),
    };
  })()`), { label: '현황 새로 확인', visible: true, disabled: false, keyboardReachable: true },
  'every unconfirmed result must retain an available named recovery control');
}
async function refreshStatus(b, poll = false, selector = '#ops-check') {
  const reads = await b.evaluate('window.__reads');
  // Hold the real response to establish that the refresh actually renders after submission.
  await b.evaluate(`window.__holdStatus = true; window.__releaseStatus = null; 0`);
  if (poll) await b.evaluate(`window.__ticks.forEach(f => f()); 0`);
  else await click(b, selector);
  await until(b, `window.__reads > ${reads} && !!window.__releaseStatus`, 'status requested');
  await b.evaluate(`window.__releaseStatus(); 0`);
  await until(b, `document.querySelector('#ops-rows [data-seat="A1"]')`, 'saved roster rendered');
  await sleep(80);
}

// Scenario review:25713:REQ-0140:1
// TC-0191
async function test_tc_0191_response_lost_after_server_save_guides_recheck() {
  const b = await launch(bin);
  try {
    await opened(b, 'drop');
    await submit(b);
    await assertUnconfirmed(b);
    assert.deepEqual(await b.evaluate('window.__server.seats'), [{ seat_id: 'A1', student_id: 'student-a' }]);
    await refreshStatus(b);
    assert.equal(await b.evaluate('window.__puts.length'), 1, 'checking status does not save again');
    assert.doesNotMatch(await notice(b), /저장 여부를 확인하지 못/);
    assert.match(await b.evaluate(`document.getElementById('ops-rows').innerText`), /student-a/);
  } finally { await b.close(); }
}

// Scenario review:25713:REQ-0140:2
// TC-0192
async function test_tc_0192_invalid_200_json_guides_recheck_and_keeps_inputs() {
  const b = await launch(bin);
  try {
    await opened(b, 'json');
    await submit(b);
    await assertUnconfirmed(b);
    assert.deepEqual(await b.evaluate('window.__server.seats'), [{ seat_id: 'A1', student_id: 'student-a' }], 'malformed response follows an applied save');
    await assertInputs(b);
    await refreshStatus(b, true);
    await assertInputs(b);
    await assertUnconfirmed(b);
    assert.equal(await b.evaluate('window.__puts.length'), 1);
  } finally { await b.close(); }
}

// TC-0193
async function test_tc_0193_drop_and_late_status_preserve_all_inputs_without_retry() {
  const b = await launch(bin);
  try {
    await opened(b, 'drop');
    // A poll already in flight carries the old server flags, opposite to every edited selection.
    await b.evaluate(`window.__holdStatus = true; window.__ticks.forEach(f => f()); 0`);
    await until(b, `!!window.__releaseStatus`, 'old status in flight');
    await submit(b);
    await assertInputs(b);
    await b.evaluate(`window.__releaseStatus(); 0`);
    await sleep(80);
    await assertInputs(b);
    await assertUnconfirmed(b);
    assert.deepEqual(await b.evaluate('window.__puts[0].body'), {
      expected_roster_revision: 3, seats: [{ seat_id: 'A1', student_id: 'student-a' }],
      flags: expectedFlags, lesson: { course_id: 'course-demo', version: 'v1' },
    });
    await refreshStatus(b);
    await assertInputs(b);
    await refreshStatus(b, true);
    assert.equal(await b.evaluate('window.__puts.length'), 1, 'automatic polls only read');
    // Only an explicit instructor retry sends another PUT, now using the re-read revision.
    await b.evaluate(`window.__mode = 'ok'; 0`);
    await submit(b, 2);
    assert.equal(await b.evaluate('window.__puts[1].body.expected_roster_revision'), 4);
    assert.match(await notice(b), /저장했습니다 · 좌석 1개 · 변경 0건/);
    assert.equal(await b.evaluate(`document.getElementById('ops-roster').value`), '', 'explicit successful retry clears the preserved roster draft');
  } finally { await b.close(); }
}

// TC-0194
async function test_tc_0194_success_survives_status_refresh_and_clears_roster() {
  const b = await launch(bin);
  try {
    await opened(b, 'ok');
    await submit(b);
    await until(b, `document.querySelector('#ops-rows [data-seat="A1"]')`, 'post-save roster refresh');
    assert.equal(await notice(b), '저장했습니다 · 좌석 1개 · 변경 0건');
    assert.equal(await b.evaluate(`document.getElementById('ops-roster').value`), '');
    await refreshStatus(b, true);
    assert.equal(await notice(b), '저장했습니다 · 좌석 1개 · 변경 0건');
    assert.equal(await b.evaluate(`document.getElementById('ops-roster').value`), '', 'later polls do not refill a cleared input');
    assert.equal(await b.evaluate('window.__puts.length'), 1);
    // A cleared success input is not a request to delete the existing roster.
    await click(b, '#ops-observe');
    await submit(b, 2);
    assert.deepEqual(await b.evaluate('window.__puts[1].body.seats'), [{ seat_id: 'A1', student_id: 'student-a' }]);
    assert.equal(await b.evaluate('window.__puts[1].body.flags.ops_observe'), false);
    assert.deepEqual(await b.evaluate('window.__server.seats'), [{ seat_id: 'A1', student_id: 'student-a' }]);
    assert.equal(await notice(b), '저장했습니다 · 좌석 1개 · 변경 0건');
    assert.equal(await b.evaluate(`document.getElementById('ops-roster').value`), '');
  } finally { await b.close(); }
}

// TC-0195
async function test_tc_0195_revision_conflict_keeps_draft_and_explains_other_change() {
  const b = await launch(bin);
  try {
    await opened(b, 'conflict');
    await submit(b);
    assert.match(await notice(b), /다른 강사가 명단을 바꿨습니다/);
    assert.match(await notice(b), /현황 새로 확인/);
    assert.doesNotMatch(await notice(b), /저장했습니다/);
    await assertInputs(b);
    assert.deepEqual(await b.evaluate('window.__server.seats'), [{ seat_id: 'A0', student_id: 'student-existing' }]);
    assert.equal(await b.evaluate('window.__puts.length'), 1);
  } finally { await b.close(); }
}

// Scenario review:25713:REQ-0140:3
async function test_named_and_topbar_rechecks_are_reachable_and_clear_notice() {
  const b = await launch(bin);
  try {
    await opened(b, 'drop');
    await submit(b);
    await assertUnconfirmed(b);
    assert.equal(await b.evaluate(`document.getElementById('ops-check').innerText`), '현황 새로 확인');
    // Keyboard activation of the actual visible control, not a call to its handler.
    await b.evaluate(`document.getElementById('ops-check').scrollIntoView({ block: 'center' }); document.getElementById('ops-check').focus(); 0`);
    assert.equal(await b.evaluate(`document.activeElement.id`), 'ops-check');
    assert.equal(await b.evaluate(`document.getElementById('ops-check').checkVisibility({ checkVisibilityCSS: true })`), true);
    const before = await b.evaluate(`({ board: window.__boardReads, status: window.__reads })`);
    await b.evaluate(`window.__holdStatus = true; window.__releaseStatus = null; 0`);
    // Match help-triage.browser: native Enter activation needs the carriage-return text in CDP.
    await b.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
    await b.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await until(b, `window.__boardReads > ${before.board} && window.__reads > ${before.status} && !!window.__releaseStatus`, 'keyboard recheck requests board and status');
    await assertUnconfirmed(b);
    await assertInputs(b);
    assert.equal(await b.evaluate('window.__puts.length'), 1, 'keyboard recheck only reads');
    await b.evaluate(`window.__releaseStatus(); 0`);
    await until(b, `document.querySelector('#ops-rows [data-seat="A1"]') && !document.getElementById('ops-state').innerText.includes('저장 여부를 확인하지 못')`, 'named recheck renders saved roster and dismisses notice');
    assert.match(await b.evaluate(`document.getElementById('ops-rows').innerText`), /student-a/);
    assert.match(await notice(b), /명단 1명/);
    await assertInputs(b);
    assert.equal(await b.evaluate('window.__puts.length'), 1);
    // An explicitly submitted second save loses its response again; 지금 갱신 also resolves it.
    await submit(b, 2);
    await assertUnconfirmed(b);
    await refreshStatus(b, false, '#refresh');
    assert.doesNotMatch(await notice(b), /저장 여부를 확인하지 못/);
    assert.match(await notice(b), /명단 1명/);
    await assertInputs(b);
    assert.equal(await b.evaluate('window.__puts.length'), 2);
  } finally { await b.close(); }
}

async function failedRecheck(b, saveMode, readMode, poll = false) {
  await opened(b, saveMode);
  await submit(b);
  await assertUnconfirmed(b);
  assert.deepEqual(await b.evaluate('window.__server.seats'), [{ seat_id: 'A1', student_id: 'student-a' }]);
  const before = await b.evaluate(`({ board: window.__boardReads, status: window.__reads })`);
  await b.evaluate(`window.__boardMode = ${JSON.stringify(readMode === 'board' ? 'drop' : 'ok')}; window.__statusMode = ${JSON.stringify(readMode === 'board' ? 'ok' : readMode)}; 0`);
  if (poll) await b.evaluate(`window.__ticks.forEach(f => f()); 0`);
  else await click(b, '#ops-check');
  const failure = readMode === 'board' ? '수업 현황을 불러오지 못해' : readMode === 'http' ? '운영 현황을 불러오지 못했습니다 (503)' : '운영 현황 조회 실패';
  await until(b, `document.getElementById('ops-state').innerText.includes(${JSON.stringify(failure)})`, 'failed subsequent read rendered');
  assert.equal(await b.evaluate(`window.__boardReads > ${before.board}`), true, 'real board refresh ran');
  if (readMode !== 'board') assert.equal(await b.evaluate(`window.__reads > ${before.status}`), true, 'board succeeded and status was requested');
  else assert.equal(await b.evaluate('window.__reads'), before.status, 'failed board cannot provide a status confirmation');
  await assertUnconfirmed(b);
  assert.match(await notice(b), /이전 현황은 표시하지 않습니다/);
  await assertInputs(b);
  assert.equal(await b.evaluate('window.__puts.length'), 1, 'failed reads must not resubmit');
  // Recovery must remain possible after board=null as well as after a failed /status.
  await b.evaluate(`window.__boardMode = window.__statusMode = 'ok'; window.__holdStatus = true; window.__releaseStatus = null; 0`);
  await click(b, '#ops-check');
  await until(b, `!!window.__releaseStatus`, 'recovery read in flight');
  await assertUnconfirmed(b);
  await b.evaluate(`window.__releaseStatus(); 0`);
  await until(b, `document.querySelector('#ops-rows [data-seat="A1"]') && !document.getElementById('ops-state').innerText.includes('저장 여부를 확인하지 못')`, 'successful manual recovery');
  assert.match(await notice(b), /명단 1명/);
  await assertInputs(b);
  assert.equal(await b.evaluate('window.__puts.length'), 1);
}

// Scenario review:25713:REQ-0140:4
async function test_automatic_board_failure_keeps_unconfirmed_save_notice() {
  const b = await launch(bin);
  try { await failedRecheck(b, 'drop', 'board', true); } finally { await b.close(); }
}

// Scenario review:25713:REQ-0140:5
async function test_status_connection_loss_keeps_unconfirmed_save_notice() {
  const b = await launch(bin);
  try { await failedRecheck(b, 'drop', 'drop'); } finally { await b.close(); }
}

// Scenario review:25713:REQ-0140:6
async function test_invalid_save_and_status_json_keep_unconfirmed_notice() {
  const b = await launch(bin);
  try { await failedRecheck(b, 'json', 'json'); } finally { await b.close(); }
}

// Scenario review:25713:REQ-0140:7
async function test_status_503_keeps_unconfirmed_save_notice() {
  const b = await launch(bin);
  try { await failedRecheck(b, 'drop', 'http'); } finally { await b.close(); }
}

for (const test of [
  test_tc_0191_response_lost_after_server_save_guides_recheck,
  test_tc_0192_invalid_200_json_guides_recheck_and_keeps_inputs,
  test_tc_0193_drop_and_late_status_preserve_all_inputs_without_retry,
  test_tc_0194_success_survives_status_refresh_and_clears_roster,
  test_tc_0195_revision_conflict_keeps_draft_and_explains_other_change,
  test_named_and_topbar_rechecks_are_reachable_and_clear_notice,
  test_automatic_board_failure_keeps_unconfirmed_save_notice,
  test_status_connection_loss_keeps_unconfirmed_save_notice,
  test_invalid_save_and_status_json_keep_unconfirmed_notice,
  test_status_503_keeps_unconfirmed_save_notice,
]) {
  console.log('  run  chalk/test/ops-config-recovery.browser.mjs#' + test.name);
  await test();
  console.log('  ok  ' + test.name);
}
