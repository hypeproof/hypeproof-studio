// /budgets 다시 불러오기: the REAL served page is driven in headless Chromium the way an instructor uses it (connect with a
// cohort id, read the status, press 다시 불러오기) with a scripted fetch standing in for the Service.
// Without a browser this prints NOT RUN; with FOCUS_REQUIRE_BROWSER=1 (CI) a missing browser fails.
import assert from 'node:assert/strict';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) { console.error('budgets-reload.browser: no headless Chromium and FOCUS_REQUIRE_BROWSER=1'); process.exit(1); }
  console.log('  NOT RUN  budgets-reload.browser (no headless Chromium)');
  process.exit(0);
}
const { default: app } = await import('../src/index.ts');
const SHIM = '<script>{const mem=()=>{const m=new Map();return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k),clear:()=>m.clear()}};Object.defineProperty(window,"localStorage",{value:mem(),configurable:true});Object.defineProperty(window,"sessionStorage",{value:mem(),configurable:true});}if (!crypto.randomUUID) crypto.randomUUID = () => "00000000-0000-4000-8000-000000000000";window.fetch = async () => new Response("{}");</script>';
const served = async () => {
  const raw = await (await app.fetch(new Request('https://chalk.test/budgets'), { ENVIRONMENT: 'test' })).text();
  const at = /<head\b[^>]*>/i.test(raw) ? /<head\b[^>]*>/i : /<html\b[^>]*>/i;
  return raw.replace(at, (m) => m + SHIM);
};
const VIEW = () => ({
  as_of: Date.now(), truncated: false, forecast: { reason: '예상 소진 3일' }, seats: [{ user_id: '학생-10', subject_key: 'k10' }],
  budgets: [{
    account: { id: 'b1', kind: 'cap', scope_id: 's', paused: false, revision: 1, max_concurrent: 4 }, can_edit: true, requests: [],
    balances: [{ meter: 'requests:count', available: 90, spent: 10, held: 0, allocated: 0, overrun: 0, unresolved: 0, granted: 100 }],
    children: [],
  }],
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(b, expr, why) {
  for (let i = 0; i < 100; i++) { if (await b.evaluate(expr)) return; await sleep(30); }
  throw new Error(`timeout: ${why}`);
}
// reads: list of 'ok' | 'fail' | 'text' | 'held-ok' | 'held-fail' (last repeats); save: 'ok' | 'network'.
async function open(b, { reads, save = 'ok', wait = true }) {
  await b.load(await served(), { width: 1000, height: 900 });
  await b.evaluate(`(() => {
    window.__calls = []; window.__held = [];
    const reads = ${JSON.stringify(reads)}; let n = 0; const save = ${JSON.stringify(save)};
    const view = ${VIEW.toString()};
    const json = (v) => new Response(JSON.stringify(v), { status: 200, headers: { 'content-type': 'application/json' } });
    window.fetch = async (path, init = {}) => {
      const method = init.method || 'GET';
      window.__calls.push(method + ' ' + path);
      if (method === 'GET') {
        const r = reads[Math.min(n++, reads.length - 1)];
        if (r.startsWith('held-')) await new Promise((go) => window.__held.push(go));
        if (r === 'fail' || r === 'held-fail') throw new TypeError('Failed to fetch');
        if (r === 'text') return new Response('<html>not json</html>', { status: 200, headers: { 'content-type': 'text/html' } });
        return json(view());
      }
      if (save === 'network') throw new TypeError('Failed to fetch');
      return json({ ok: true });
    };
    window.__conn = { current: { connected: true }, cbs: [], onChange(f) { this.cbs.push(f); } };
    Object.defineProperty(globalThis, 'chalkConnection', { configurable: true, value: window.__conn });
    document.getElementById('cohort').value = 'c1';
    document.getElementById('connect').requestSubmit();
  })()`);
  if (wait) await waitFor(b, `[...document.querySelectorAll('button')].some((x) => x.textContent === '다시 불러오기' && x.offsetParent) || document.querySelectorAll('#overview section').length === 1`, '첫 조회가 끝나지 않음');
}
const reloadBtn = `[...document.querySelectorAll('button')].filter((x) => x.textContent === '다시 불러오기' && x.offsetParent)`;
const count = (b) => b.evaluate(`${reloadBtn}.length`);
const pressReload = (b) => b.evaluate(`(() => { const x = ${reloadBtn}[0]; x.focus(); x.click(); })()`);
const click = (b, label) => b.evaluate(`[...document.querySelectorAll('button')].find((x) => x.textContent === ${JSON.stringify(label)} && x.offsetParent).click()`);
const snap = (b) => b.evaluate(`({ status: document.getElementById('status').textContent, buttons: ${reloadBtn}.length,
  focusOnReload: document.activeElement?.textContent === '다시 불러오기', cards: document.querySelectorAll('#overview section').length,
  reads: window.__calls.filter((c) => c.startsWith('GET')).length, writes: window.__calls.filter((c) => !c.startsWith('GET')) })`);

// Scenario: TC-0305 a failed status GET shows the 다시 불러오기 button beside the status text
// TC-0305
async function test_tc_0305_failed_status_read_shows_reload_button(b) {
  await open(b, { reads: ['fail'] });
  const s = await snap(b);
  assert.equal(s.buttons, 1);
  assert.match(s.status, /현황을 불러오지 못했습니다/);
  assert.equal(s.cards, 0);
  assert.equal(await b.evaluate(`document.getElementById('status').parentElement.contains(${reloadBtn}[0])`), true);
}

// Scenario: TC-0306 the button retries; on success the cards are drawn and the failure text and button go away
// TC-0306
async function test_tc_0306_reload_success_draws_cards_and_removes_button(b) {
  await open(b, { reads: ['fail', 'ok'] });
  assert.equal(await count(b), 1);
  await pressReload(b);
  await waitFor(b, `document.querySelectorAll('#overview section').length === 1`, '현황 카드가 그려지지 않음');
  await sleep(200);
  const s = await snap(b);
  assert.equal(s.buttons, 0);
  assert.match(s.status, /확인 시각/);
  assert.doesNotMatch(s.status, /불러오지 못했습니다/);
  assert.equal(s.reads, 2);
}

// Scenario: TC-0307 a failing retry keeps the button and the focus on it
// TC-0307
async function test_tc_0307_reload_failure_keeps_button_and_focus(b) {
  await open(b, { reads: ['fail'] });
  await pressReload(b);
  await waitFor(b, `window.__calls.length === 2`, '다시 불러오기 요청이 나가지 않음');
  await sleep(300);
  const s = await snap(b);
  assert.equal(s.reads, 2);
  assert.equal(s.buttons, 1);
  assert.equal(s.focusOnReload, true);
  assert.match(s.status, /불러오지 못했습니다/);
  assert.equal(s.cards, 0);
}

// Scenario: TC-0308 a save PUT that ends in a network error shows no 다시 불러오기 and is sent once
// TC-0308
async function test_tc_0308_save_network_error_shows_no_reload_button(b) {
  await open(b, { reads: ['ok'], save: 'network' });
  await click(b, '수업 배정 조절');
  await b.evaluate(`(() => { document.querySelector('#limits input').value = '120'; document.getElementById('slots').value = '3'; })()`);
  await click(b, '저장');
  await waitFor(b, `/저장 여부를 확인할 수 없/.test(document.getElementById('status').textContent)`, '저장 실패 안내가 없음');
  await sleep(300);
  const s = await snap(b);
  assert.equal(s.buttons, 0);
  assert.equal(s.writes.length, 1);
  assert.match(s.writes[0], /^PUT /);
  assert.equal(await b.evaluate(`document.querySelector('#limits input').value`), '120');
  assert.equal(s.reads, 1);
}

// Scenario: saved but the status GET after it fails shows the button; reloading draws the cards
async function test_saved_then_read_fails_shows_button_and_reload_recovers(b) {
  await open(b, { reads: ['ok', 'fail', 'ok'], save: 'ok' });
  await click(b, '수업 배정 조절');
  await b.evaluate(`(() => { document.querySelector('#limits input').value = '120'; document.getElementById('slots').value = '3'; })()`);
  await click(b, '저장');
  await waitFor(b, `/저장은 완료/.test(document.getElementById('status').textContent)`, '저장 완료 안내가 없음');
  assert.equal(await count(b), 1);
  await pressReload(b);
  await waitFor(b, `document.querySelectorAll('#overview section').length === 1`, '현황 카드가 그려지지 않음');
  const s = await snap(b);
  assert.equal(s.buttons, 0);
  assert.match(s.status, /확인 시각/);
  assert.equal(s.writes.length, 1);
}

// Scenario: 연결 해제 while a retry is in flight hides the button and the late answer draws nothing
async function test_disconnect_during_retry_hides_button_and_ignores_late_answer(b) {
  await open(b, { reads: ['fail', 'held-ok'] });
  await pressReload(b);
  await waitFor(b, `window.__held.length === 1`, '재시도가 시작되지 않음');
  await click(b, '연결 해제');
  assert.equal(await count(b), 0);
  await b.evaluate(`window.__held.shift()()`);
  await sleep(300);
  const s = await snap(b);
  assert.equal(s.buttons, 0);
  assert.equal(s.cards, 0);
  assert.match(s.status, /연결을 해제했습니다/);
}

// Scenario: TC-0359 an earlier read failing late after an unknown save result keeps the notice and input and never resends the save
// TC-0359
async function test_late_read_failure_after_save_notice_keeps_notice_and_sends_once(b) {
  await open(b, { reads: ['ok', 'held-fail'], save: 'network' });
  await click(b, '새로고침');
  await waitFor(b, `window.__held.length === 1`, '새로고침 조회가 시작되지 않음');
  await click(b, '수업 배정 조절');
  await b.evaluate(`(() => { document.querySelector('#limits input').value = '120'; document.getElementById('slots').value = '3'; })()`);
  await click(b, '저장');
  await waitFor(b, `/저장 여부를 확인할 수 없/.test(document.getElementById('status').textContent)`, '저장 실패 안내가 없음');
  await b.evaluate(`window.__held.shift()()`);
  await sleep(300);
  const s = await snap(b);
  assert.match(s.status, /저장 여부를 확인할 수 없/);
  assert.equal(await b.evaluate(`document.querySelector('#limits input').value`), '120');
  assert.equal(s.writes.length, 1);
  assert.equal(s.reads, 2);
}

// Scenario: TC-0355 a network error on the status GET tells the instructor to press 다시 불러오기, never 새로고침
// TC-0355
async function test_tc_0355_network_failure_guides_to_reload_button_without_refresh_word(b) {
  await open(b, { reads: ['fail'] });
  const s = await snap(b);
  assert.match(s.status, /다시 불러오기/);
  assert.doesNotMatch(s.status, /새로고침/);
  assert.equal(s.buttons, 1);
}

// Scenario: TC-0356 saved, then the status read fails: the text guides to 다시 불러오기; pressing it fills the cards and hides the button
// TC-0356
async function test_tc_0356_saved_then_read_fails_guides_to_reload_and_reload_recovers(b) {
  await open(b, { reads: ['ok', 'fail', 'ok'], save: 'ok' });
  await click(b, '수업 배정 조절');
  await b.evaluate(`(() => { document.querySelector('#limits input').value = '120'; document.getElementById('slots').value = '3'; })()`);
  await click(b, '저장');
  await waitFor(b, `/저장은 완료/.test(document.getElementById('status').textContent)`, '저장 완료 안내가 없음');
  let s = await snap(b);
  assert.match(s.status, /다시 불러오기/);
  assert.doesNotMatch(s.status, /새로고침/);
  assert.equal(s.buttons, 1);
  await pressReload(b);
  await waitFor(b, `document.querySelectorAll('#overview section').length === 1`, '현황 카드가 그려지지 않음');
  s = await snap(b);
  assert.equal(s.buttons, 0);
  assert.match(s.status, /확인 시각/);
  assert.equal(s.writes.length, 1);
}

// Scenario: TC-0357 a status answer that is not JSON tells the instructor to press 다시 불러오기, never 새로고침
// TC-0357
async function test_tc_0357_non_json_status_answer_guides_to_reload_without_refresh_word(b) {
  await open(b, { reads: ['text'] });
  const s = await snap(b);
  assert.match(s.status, /응답을 읽지 못했습니다/);
  assert.match(s.status, /다시 불러오기/);
  assert.doesNotMatch(s.status, /새로고침/);
  assert.equal(s.buttons, 1);
}

// Scenario: TC-0358 a save that fails by network keeps the unknown-result text, with the 다시 불러오기 button still hidden
// TC-0358
async function test_tc_0358_save_network_error_keeps_unknown_text_and_hides_reload_button(b) {
  await open(b, { reads: ['ok'], save: 'network' });
  await click(b, '수업 배정 조절');
  await b.evaluate(`(() => { document.querySelector('#limits input').value = '120'; document.getElementById('slots').value = '3'; })()`);
  await click(b, '저장');
  await waitFor(b, `/저장 여부를 확인할 수 없/.test(document.getElementById('status').textContent)`, '저장 실패 안내가 없음');
  await sleep(300);
  const s = await snap(b);
  assert.match(s.status, /새로고침해 현황을 확인한 뒤/);
  assert.equal(s.buttons, 0);
  assert.equal(await b.evaluate(`document.getElementById('reload').hidden`), true);
  assert.equal(s.writes.length, 1);
}

const tests = [
  test_tc_0355_network_failure_guides_to_reload_button_without_refresh_word,
  test_tc_0356_saved_then_read_fails_guides_to_reload_and_reload_recovers,
  test_tc_0357_non_json_status_answer_guides_to_reload_without_refresh_word,
  test_tc_0358_save_network_error_keeps_unknown_text_and_hides_reload_button,
  test_tc_0305_failed_status_read_shows_reload_button,
  test_tc_0306_reload_success_draws_cards_and_removes_button,
  test_tc_0307_reload_failure_keeps_button_and_focus,
  test_tc_0308_save_network_error_shows_no_reload_button,
  test_saved_then_read_fails_shows_button_and_reload_recovers,
  test_disconnect_during_retry_hides_button_and_ignores_late_answer,
  test_late_read_failure_after_save_notice_keeps_notice_and_sends_once,
];
// Scenario: TC-0360 every budgets-reload browser scenario, old and new, passes on the changed page, each in its own browser
// TC-0360
async function test_tc_0360_whole_budgets_reload_suite_passes_after_change() {
  const passed = [];
  for (const t of tests) {
    const b = await launch(bin);
    try {
      console.log(`  run  chalk/test/budgets-reload.browser.mjs#${t.name}`);
      await t(b);
      console.log(`  ok  ${t.name}`);
      passed.push(t.name);
    } finally { await b.close(); }
  }
  assert.equal(tests.length, 11);
  assert.deepEqual(passed, tests.map((t) => t.name));
}
console.log('  run  chalk/test/budgets-reload.browser.mjs#test_tc_0360_whole_budgets_reload_suite_passes_after_change');
await test_tc_0360_whole_budgets_reload_suite_passes_after_change();
console.log('  ok  test_tc_0360_whole_budgets_reload_suite_passes_after_change');
