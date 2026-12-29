// /budgets save outcomes: the REAL served page is driven in headless Chromium the way an instructor uses it (connect, open
// the status, open an editor, type limits, press 저장) with a scripted fetch standing in for the Service. Network errors,
// timeouts and a non-JSON 409 keep the typed values and say so in Korean; a save is sent once and never retried.
// Without a browser this prints NOT RUN; with FOCUS_REQUIRE_BROWSER=1 (CI) a missing browser fails.
import assert from 'node:assert/strict';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) { console.error('budgets-save-failure.browser: no headless Chromium and FOCUS_REQUIRE_BROWSER=1'); process.exit(1); }
  console.log('  NOT RUN  budgets-save-failure.browser (no headless Chromium)');
  process.exit(0);
}
const { default: app } = await import('../src/index.ts');
const SHIM = '<script>{const mem=()=>{const m=new Map();return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k),clear:()=>m.clear()}};Object.defineProperty(window,"localStorage",{value:mem(),configurable:true});Object.defineProperty(window,"sessionStorage",{value:mem(),configurable:true});}if (!crypto.randomUUID) crypto.randomUUID = () => "00000000-0000-4000-8000-000000000000";window.fetch = async () => new Response("{}");</script>';
const served = async () => {
  const raw = await (await app.fetch(new Request('https://chalk.test/budgets'), { ENVIRONMENT: 'test' })).text();
  const at = /<head\b[^>]*>/i.test(raw) ? /<head\b[^>]*>/i : /<html\b[^>]*>/i;
  return raw.replace(at, (m) => m + SHIM);
};

const VIEW = (granted) => ({
  as_of: Date.now(), truncated: false, forecast: { reason: '예상 소진 3일' }, seats: [{ user_id: '학생-10', subject_key: 'k10' }],
  budgets: [{
    account: { id: 'b1', kind: 'cap', scope_id: 's', paused: false, revision: 1, max_concurrent: 4 }, can_edit: true, requests: [],
    balances: [{ meter: 'requests:count', available: 90, spent: 10, held: 0, allocated: 0, overrun: 0, unresolved: 0, granted: 100 }],
    children: [{ account: { id: 'c1', kind: 'cap', scope_id: 'k10', paused: false, revision: 2, max_concurrent: 2 },
      balances: [{ meter: 'requests:count', available: granted - 5, spent: 5, held: 0, allocated: 0, overrun: 0, unresolved: 0, granted }] }],
  }],
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// `save` decides how the write (POST/PUT) ends; GET /budgets answers from `reads` (a list of 'ok' | 'new' | 'fail', last one
// repeats). 'held-ok' / 'held-fail' reads and a 'held-ok' save wait until the test releases them (window.__heldReads /
// window.__heldSave). 'body-network' sends the response headers and then drops the connection mid-body; 'body-timeout' sends
// the headers and then stalls the body until the page's own 15 s timer aborts the request (shortened here to 100 ms).
async function openPage(b, { save, reads }) {
  await b.load(await served(), { width: 1000, height: 900 });
  await b.evaluate(`(() => {
    window.__calls = []; window.__heldReads = []; window.__heldSave = null;
    const reads = ${JSON.stringify(reads)}; let n = 0;
    const view = (g) => (${VIEW.toString()})(g);
    const json = (v) => new Response(JSON.stringify(v), { status: 200, headers: { 'content-type': 'application/json' } });
    const s = ${JSON.stringify(save)};
    if (s === 'body-timeout' || s === 'timeout-signal') { const st = window.setTimeout; window.setTimeout = (f, ms, ...a) => st(f, ms === 15000 ? 100 : ms, ...a); }
    window.fetch = async (path, init = {}) => {
      const method = init.method || 'GET';
      window.__calls.push(method + ' ' + path);
      if (method === 'GET') {
        const r = reads[Math.min(n++, reads.length - 1)];
        if (r.startsWith('held-')) await new Promise((go) => window.__heldReads.push(go));
        if (r.endsWith('fail')) throw new TypeError('Failed to fetch');
        return json(view(r === 'new' ? 300 : 100));
      }
      if (s === 'network') throw new TypeError('Failed to fetch');
      if (s === 'timeout') throw new DOMException('The operation was aborted.', 'AbortError');
      if (s === 'conflict-html') return new Response('<html>conflict</html>', { status: 409, headers: { 'content-type': 'text/html' } });
      if (s === 'conflict-text') return new Response('conflict', { status: 409, headers: { 'content-type': 'text/plain' } });
      if (s === 'conflict-json') return new Response(JSON.stringify({ error: 'conflict' }), { status: 409, headers: { 'content-type': 'application/json' } });
      if (s === 'body-network' || s === 'body-timeout') {
        const stream = new ReadableStream({ start(c) {
          c.enqueue(new TextEncoder().encode('{"ok":'));
          if (s === 'body-network') setTimeout(() => c.error(new TypeError('network error')), 20);
          else init.signal.addEventListener('abort', () => c.error(new DOMException('The operation was aborted.', 'AbortError')));
        } });
        return new Response(stream, { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (s === 'held-ok') await new Promise((go) => { window.__heldSave = go; });
      return json({ ok: true });
    };
    Object.defineProperty(globalThis, 'chalkConnection', { configurable: true, value: { current: { connected: true }, onChange() {} } });
    document.getElementById('cohort').value = 'c1';
    document.getElementById('connect').requestSubmit();
  })()`);
  await waitFor(b, `document.querySelectorAll('#overview section').length === 1`, '현황이 열리지 않음');
}
async function waitFor(b, expr, why) {
  for (let i = 0; i < 100; i++) { if (await b.evaluate(expr)) return; await sleep(30); }
  throw new Error(`timeout: ${why}`);
}
const click = (b, label) => b.evaluate(`[...document.querySelectorAll('button')].find((x) => x.textContent === ${JSON.stringify(label)} && x.offsetParent).click()`);
const fill = (b, limit, slots) => b.evaluate(`(() => { document.querySelector('#limits input').value = ${JSON.stringify(limit)}; document.getElementById('slots').value = ${JSON.stringify(slots)}; })()`);
const snapshot = (b) => b.evaluate(`({ status: document.getElementById('status').textContent, editorHidden: document.getElementById('editor').hidden,
  limit: document.querySelector('#limits input')?.value, slots: document.getElementById('slots').value,
  writes: window.__calls.filter((c) => !c.startsWith('GET')), reads: window.__calls.filter((c) => c.startsWith('GET')).length,
  overview: document.getElementById('overview').textContent })`);
const settled = async (b) => { await sleep(400); return snapshot(b); };

// A page is loaded once per browser: scenarios that run several saves start a new browser for each.
const fresh = async (fn) => { const b = await launch(bin); try { return await fn(b); } finally { await b.close(); } };
const UNKNOWN =/저장 여부를 확인할 수 없/;
const CONFLICT = /다른 변경이 저장됐습니다/;
// Presses 저장 after `button` and `save` ends the write; returns the settled page once the Korean notice `notice` shows.
async function saveOnce(b, { save, button, limit, slots, notice }) {
  await openPage(b, { save, reads: ['ok'] });
  await click(b, button);
  await fill(b, limit, slots);
  await click(b, '저장');
  await waitFor(b, `${notice}.test(document.getElementById('status').textContent)`, `${save}: 안내가 표시되지 않음`);
  return settled(b);
}
function assertKept(s, { limit, slots, method, notice }) {
  assert.match(s.status, notice);
  assert.doesNotMatch(s.status, /Failed to fetch|network error|aborted|응답을 읽지 못했습니다/);
  assert.equal(s.editorHidden, false);
  assert.equal(s.limit, limit);
  assert.equal(s.slots, slots);
  assert.equal(s.writes.length, 1, 'the save is sent once, never retried');
  assert.match(s.writes[0], new RegExp(`^${method} `));
}

// Scenario: TC-0175 adding a student allocation, network error and timeout before the headers and while the body is read
// TC-0175
async function test_tc_0175_student_allocation_network_error_and_timeout_keep_input_and_send_once(b) {
  for (const save of ['network', 'timeout', 'body-network', 'body-timeout']) {
    const s = await fresh((fb) => saveOnce(fb, { save, button: '학생 배분 추가', limit: '42', slots: '3', notice: UNKNOWN.toString() }));
    assertKept(s, { limit: '42', slots: '3', method: 'POST', notice: UNKNOWN });
    assert.match(s.status, /새로고침/);
    assert.equal(s.reads, 1, 'no automatic refresh after an unknown save result');
  }
}

// Scenario: TC-0176 adjusting an existing allocation, network error and timeout before the headers and while the body is read
// TC-0176
async function test_tc_0176_existing_allocation_network_error_and_timeout_keep_input_and_send_once(b) {
  for (const save of ['network', 'timeout', 'body-network', 'body-timeout']) {
    const s = await fresh((fb) => saveOnce(fb, { save, button: '조절', limit: '77', slots: '5', notice: UNKNOWN.toString() }));
    assertKept(s, { limit: '77', slots: '5', method: 'PUT', notice: UNKNOWN });
    assert.match(s.status, /새로고침/);
    assert.equal(s.reads, 1, 'no automatic refresh after an unknown save result');
  }
}

// 새로고침 is pressed first and that read is held; the editor is opened from the status already shown, values are typed and
// 저장 ends with `save`; only then is the held read released with the old status.
async function saveWhileEarlierReadHeld(b, { save, button, limit, slots, read = 'held-ok' }) {
  await openPage(b, { save, reads: ['ok', read, 'new'] });
  await click(b, '새로고침');
  await waitFor(b, `window.__heldReads.length === 1`, '새로고침 조회가 시작되지 않음');
  await click(b, button);
  await fill(b, limit, slots);
  await click(b, '저장');
  await waitFor(b, `window.__calls.some((c) => !c.startsWith('GET')) && !document.getElementById('save').disabled`, '저장이 끝나지 않음');
  const before = await snapshot(b);
  await b.evaluate(`window.__heldReads.shift()()`);
  const after = await settled(b);
  assert.match(after.overview, /사용 가능 95 /, 'the earlier read rendered its status');
  return { before, after };
}

// Scenario: TC-0177 an older overview read that succeeds after a failed save does not replace the guidance
// TC-0177
async function test_tc_0177_earlier_read_succeeding_after_failed_save_keeps_notice_and_input(b) {
  for (const [save, button, limit, slots, method] of [['network', '학생 배분 추가', '42', '3', 'POST'], ['timeout', '조절', '77', '5', 'PUT'], ['body-network', '학생 배분 추가', '42', '3', 'POST']]) {
    const { before, after: s } = await fresh((fb) => saveWhileEarlierReadHeld(fb, { save, button, limit, slots }));
    assert.match(before.status, UNKNOWN);
    assertKept(s, { limit, slots, method, notice: UNKNOWN });
    assert.match(s.status, /새로고침/);
    assert.doesNotMatch(s.status, /확인 시각/);
    assert.equal(s.reads, 2, 'no automatic refresh after an unknown save result');
  }
}

// Scenario: TC-0178 HTTP 409 with a JSON and with a non-JSON body shows the conflict guidance, also after an older read succeeds
// TC-0178
async function test_tc_0178_conflict_with_json_and_non_json_body_shows_guidance_and_keeps_input(b) {
  for (const [save, button, limit, slots, method] of [['conflict-json', '학생 배분 추가', '42', '3', 'POST'], ['conflict-html', '조절', '55', '6', 'PUT'], ['conflict-text', '조절', '56', '7', 'PUT']]) {
    const s = await fresh((fb) => saveOnce(fb, { save, button, limit, slots, notice: CONFLICT.toString() }));
    assertKept(s, { limit, slots, method, notice: CONFLICT });
    const { after } = await fresh((fb) => saveWhileEarlierReadHeld(fb, { save, button, limit, slots }));
    assertKept(after, { limit, slots, method, notice: CONFLICT });
    assert.doesNotMatch(after.status, /확인 시각/);
  }
}

// Scenario: TC-0179 a normal save closes the editor and starts a new overview read even while an older read is in flight
// TC-0179
async function test_tc_0179_saved_while_refresh_in_flight_closes_editor_and_reads_again(b) {
  await openPage(b, { save: 'held-ok', reads: ['ok', 'held-ok', 'new'] });
  await click(b, '학생 배분 추가');
  await fill(b, '42', '3');
  await click(b, '저장');
  await waitFor(b, `typeof window.__heldSave === 'function'`, '저장 요청이 전송되지 않음');
  await click(b, '새로고침');
  await waitFor(b, `window.__heldReads.length === 1`, '새로고침 조회가 시작되지 않음');
  await b.evaluate(`window.__heldSave()`);
  await waitFor(b, `document.getElementById('editor').hidden === true && window.__calls.filter((c) => c.startsWith('GET')).length === 3`, '저장 후 현황을 다시 조회하지 않음');
  await waitFor(b, `/295/.test(document.getElementById('overview').textContent)`, '새 현황이 표시되지 않음');
  await b.evaluate(`window.__heldReads.shift()()`);
  const s = await settled(b);
  assert.equal(s.editorHidden, true);
  assert.equal(s.writes.length, 1);
  assert.match(s.writes[0], /^POST /);
  assert.equal(s.reads, 3, 'a fresh read runs after the save');
  assert.match(s.overview, /295/, 'the post-save status stays shown');
  assert.doesNotMatch(s.overview, /사용 가능 95 /, 'the older read does not bring back the old status');
  assert.match(s.status, /확인 시각/);
}

// Scenario: TC-0180 when the overview read after a successful save fails, the page says the save succeeded and suggests a reload
// TC-0180
async function test_tc_0180_saved_but_status_reload_fails_says_saved_and_suggests_reload(b) {
  await openPage(b, { save: 'ok', reads: ['ok', 'fail'] });
  await click(b, '학생 배분 추가');
  await fill(b, '42', '3');
  await click(b, '저장');
  await waitFor(b, `document.getElementById('editor').hidden === true`, '편집 화면이 닫히지 않음');
  let s = await settled(b);
  assert.match(s.status, /저장은 완료/);
  assert.match(s.status, /현황을 불러오지 못했습니다/);
  assert.match(s.status, /다시 불러오기/);
  assert.doesNotMatch(s.status, /새로고침/);
  assert.equal(s.writes.length, 1);

  s = await fresh(async (fb) => {
    await openPage(fb, { save: 'held-ok', reads: ['ok', 'held-fail', 'fail'] });
    await click(fb, '학생 배분 추가');
    await fill(fb, '42', '3');
    await click(fb, '저장');
    await waitFor(fb, `typeof window.__heldSave === 'function'`, '저장 요청이 전송되지 않음');
    await click(fb, '새로고침');
    await waitFor(fb, `window.__heldReads.length === 1`, '새로고침 조회가 시작되지 않음');
    await fb.evaluate(`window.__heldSave()`);
    await waitFor(fb, `document.getElementById('editor').hidden === true && window.__calls.filter((c) => c.startsWith('GET')).length === 3`, '저장 후 현황을 다시 조회하지 않음');
    await fb.evaluate(`window.__heldReads.shift()()`);
    return settled(fb);
  });
  assert.equal(s.editorHidden, true);
  assert.match(s.status, /저장은 완료/);
  assert.match(s.status, /현황을 불러오지 못했습니다/);
  assert.match(s.status, /다시 불러오기/);
  assert.doesNotMatch(s.status, /새로고침/);
  assert.equal(s.writes.length, 1);
  assert.equal(s.reads, 3);
}

// Scenario: a normal save closes the editor and shows the reloaded status
async function test_saved_then_status_reloaded_closes_editor(b) {
  await openPage(b, { save: 'ok', reads: ['ok', 'new'] });
  await click(b, '학생 배분 추가');
  await fill(b, '42', '3');
  await click(b, '저장');
  await waitFor(b, `document.getElementById('editor').hidden === true && window.__calls.filter((c) => c.startsWith('GET')).length === 2`, '편집 화면이 닫히지 않음');
  const s = await settled(b);
  assert.equal(s.writes.length, 1);
  assert.match(s.writes[0], /^POST /);
  assert.match(s.status, /확인 시각/);
  assert.match(s.overview, /295/, 'the reloaded status is shown');
}

// Scenario: the earlier read fails after the unknown-result notice, the notice and the typed values stay
async function test_earlier_read_failing_after_network_error_keeps_notice_and_input(b) {
  await openPage(b, { save: 'network', reads: ['ok', 'held-fail'] });
  await click(b, '새로고침');
  await waitFor(b, `window.__heldReads.length === 1`, '새로고침 조회가 시작되지 않음');
  await click(b, '학생 배분 추가');
  await fill(b, '42', '3');
  await click(b, '저장');
  await waitFor(b, `/저장 여부를 확인할 수 없/.test(document.getElementById('status').textContent)`, '확인 불가 안내가 표시되지 않음');
  await b.evaluate(`window.__heldReads.shift()()`);
  const s = await settled(b);
  assert.match(s.status, UNKNOWN);
  assert.match(s.status, /새로고침/);
  assert.equal(s.editorHidden, false);
  assert.equal(s.limit, '42');
  assert.equal(s.writes.length, 1);
  assert.equal(s.reads, 2);
}

// Scenario: a manual 새로고침 after an unknown save result shows the new status and never resends the save
async function test_refresh_after_network_error_shows_new_status_and_keeps_input(b) {
  await openPage(b, { save: 'network', reads: ['ok', 'new'] });
  await click(b, '학생 배분 추가');
  await fill(b, '42', '3');
  await click(b, '저장');
  await waitFor(b, `/저장 여부를 확인할 수 없/.test(document.getElementById('status').textContent)`, '확인 불가 안내가 표시되지 않음');
  await click(b, '새로고침');
  await waitFor(b, `/295/.test(document.getElementById('overview').textContent)`, '새 현황이 표시되지 않음');
  const s = await settled(b);
  assert.match(s.status, /확인 시각/);
  assert.equal(s.editorHidden, false);
  assert.equal(s.limit, '42');
  assert.equal(s.slots, '3');
  assert.equal(s.writes.length, 1, 'the refresh does not resend the save');
  assert.equal(s.reads, 2);
}

// Scenario: a failing manual 새로고침 after an unknown save result keeps the notice and the input
async function test_refresh_failing_after_network_error_keeps_notice_and_input(b) {
  await openPage(b, { save: 'network', reads: ['ok', 'fail'] });
  await click(b, '학생 배분 추가');
  await fill(b, '42', '3');
  await click(b, '저장');
  await waitFor(b, `/저장 여부를 확인할 수 없/.test(document.getElementById('status').textContent)`, '확인 불가 안내가 표시되지 않음');
  await click(b, '새로고침');
  await waitFor(b, `window.__calls.filter((c) => c.startsWith('GET')).length === 2`, '새로고침 조회가 시작되지 않음');
  const s = await settled(b);
  assert.match(s.status, UNKNOWN);
  assert.match(s.status, /새로고침/);
  assert.equal(s.editorHidden, false);
  assert.equal(s.limit, '42');
  assert.equal(s.slots, '3');
  assert.equal(s.writes.length, 1, 'the save is not retried');
  assert.equal(s.reads, 2);
}

const tests = [
  test_tc_0175_student_allocation_network_error_and_timeout_keep_input_and_send_once,
  test_tc_0176_existing_allocation_network_error_and_timeout_keep_input_and_send_once,
  test_tc_0177_earlier_read_succeeding_after_failed_save_keeps_notice_and_input,
  test_tc_0178_conflict_with_json_and_non_json_body_shows_guidance_and_keeps_input,
  test_tc_0179_saved_while_refresh_in_flight_closes_editor_and_reads_again,
  test_tc_0180_saved_but_status_reload_fails_says_saved_and_suggests_reload,
  test_saved_then_status_reloaded_closes_editor,
  test_earlier_read_failing_after_network_error_keeps_notice_and_input,
  test_refresh_after_network_error_shows_new_status_and_keeps_input,
  test_refresh_failing_after_network_error_keeps_notice_and_input,
];
for (const t of tests) {
  const b = await launch(bin);
  try {
    console.log(`  run  chalk/test/budgets-save-failure.browser.mjs#${t.name}`);
    await t(b);
    console.log(`  ok  ${t.name}`);
    console.log(`PASS ${t.name}`);
  } finally { await b.close(); }
}
