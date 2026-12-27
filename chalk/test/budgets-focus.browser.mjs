// /budgets keyboard focus and amount errors: the REAL served page is driven in headless Chromium the way an instructor uses
// it (connect, 조절 / 학생 배분 추가, 닫기, 저장, 검토 완료 기록) with a scripted fetch standing in for the Service.
// Without a browser this prints NOT RUN; with FOCUS_REQUIRE_BROWSER=1 (CI) a missing browser fails.
import assert from 'node:assert/strict';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) { console.error('budgets-focus.browser: no headless Chromium and FOCUS_REQUIRE_BROWSER=1'); process.exit(1); }
  console.log('  NOT RUN  budgets-focus.browser (no headless Chromium)');
  process.exit(0);
}
const { default: app } = await import('../src/index.ts');
const SHIM = '<script>{const mem=()=>{const m=new Map();return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k),clear:()=>m.clear()}};Object.defineProperty(window,"localStorage",{value:mem(),configurable:true});Object.defineProperty(window,"sessionStorage",{value:mem(),configurable:true});}if (!crypto.randomUUID) crypto.randomUUID = () => "00000000-0000-4000-8000-000000000000";window.fetch = async () => new Response("{}");</script>';
const served = async () => {
  const raw = await (await app.fetch(new Request('https://chalk.test/budgets'), { ENVIRONMENT: 'test' })).text();
  const at = /<head\b[^>]*>/i.test(raw) ? /<head\b[^>]*>/i : /<html\b[^>]*>/i;
  return raw.replace(at, (m) => m + SHIM);
};

// Two resources: a count and a currency amount. Two children and two pending requests.
const VIEW = () => {
  const balances = [
    { meter: 'requests:count', available: 90, spent: 10, held: 0, allocated: 0, overrun: 0, unresolved: 0, granted: 100 },
    { meter: 'currency:USD', available: 9000000, spent: 1000000, held: 0, allocated: 0, overrun: 0, unresolved: 0, granted: 10000000 },
  ];
  const child = (id, scope) => ({ account: { id, kind: 'cap', scope_id: scope, paused: false, revision: 2, max_concurrent: 2 }, balances });
  return {
    as_of: Date.now(), truncated: false, forecast: { reason: '예상 소진 3일' },
    seats: [{ user_id: '학생-10', subject_key: 'k10' }, { user_id: '학생-11', subject_key: 'k11' }],
    budgets: [{
      account: { id: 'b1', kind: 'cap', scope_id: 's', paused: false, revision: 1, max_concurrent: 4 }, can_edit: true, balances,
      requests: [
        { id: 'r1', user_id: '학생-10', note: '더 필요', state: 'pending' },
        { id: 'r2', user_id: '학생-11', note: '추가 요청', state: 'pending' },
      ],
      children: [child('c1', 'k10'), child('c2', 'k11')],
    }],
  };
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(b, expr, why) {
  for (let i = 0; i < 100; i++) { if (await b.evaluate(expr)) return; await sleep(30); }
  throw new Error(`timeout: ${why}`);
}
async function openPage(b, { readFails = false } = {}) {
  await b.load(await served(), { width: 1000, height: 900 });
  await b.evaluate(`(() => {
    window.__calls = []; window.__failReads = false; window.__addChildOnPost = false;
    const view = (${VIEW.toString()})();
    const json = (v) => new Response(JSON.stringify(v), { status: 200, headers: { 'content-type': 'application/json' } });
    window.fetch = async (path, init = {}) => {
      const method = init.method || 'GET';
      const body = init.body ? JSON.parse(init.body) : null;
      window.__calls.push({ method, path, body });
      if (method === 'GET') return window.__failReads ? new Response('{}', { status: 500 }) : json(view);
      // The Service creates the new child under the POSTed id, so the next read shows it.
      if (method === 'POST' && window.__addChildOnPost && /\\/budgets\\/children$/.test(path)) {
        view.budgets[0].children.push({ account: { id: body.id, kind: body.kind, scope_id: body.scope_id, paused: false, revision: 1, max_concurrent: body.max_concurrent }, balances: view.budgets[0].children[0].balances });
      }
      return json({ ok: true });
    };
    Object.defineProperty(globalThis, 'chalkConnection', { configurable: true, value: { current: { connected: true }, onChange() {} } });
    document.getElementById('cohort').value = 'c1';
    document.getElementById('connect').requestSubmit();
  })()`);
  await waitFor(b, `document.querySelectorAll('#overview section').length === 1`, '현황이 열리지 않음');
}
const reads = (b) => b.evaluate(`window.__calls.filter((c) => c.method === 'GET').length`);
const writes = (b) => b.evaluate(`window.__calls.filter((c) => c.method !== 'GET')`);
// Press the n-th visible button with this label (the way a keyboard user activates it after focusing it).
const press = (b, label, n = 0) => b.evaluate(`(() => { const x = [...document.querySelectorAll('button')].filter((x) => x.textContent === ${JSON.stringify(label)} && x.offsetParent)[${n}]; x.focus(); x.click(); })()`);
// Which button is focused: its label and the allocation row text around it.
const focused = (b) => b.evaluate(`(() => { const a = document.activeElement; return { tag: a.tagName, id: a.id, label: a.textContent, inDoc: document.body.contains(a),
  row: a.closest ? (a.parentElement?.firstChild?.textContent ?? '') : '' }; })()`);
const rowOfFocus = (b) => b.evaluate(`document.activeElement.parentElement.querySelector('p')?.textContent ?? ''`);
const fillAll = (b, vals) => b.evaluate(`(() => { const ins = [...document.querySelectorAll('#limits input')]; ${JSON.stringify(vals)}.forEach((v, i) => { ins[i].value = v; }); document.getElementById('slots').value = '3'; })()`);

// Scenario: REQ-0260 닫기 returns focus to the 조절 / 학생 배분 추가 button that opened the editor, also after a late re-render
async function test_req_0260_close_returns_focus_to_opening_button(b) {
  await openPage(b);
  await press(b, '조절', 1); // second allocation row (학생-11)
  assert.equal((await focused(b)).id, 'slots', 'the editor takes focus');
  await press(b, '닫기');
  let f = await focused(b);
  assert.equal(f.label, '조절');
  assert.match(await rowOfFocus(b), /학생-11/, 'the same allocation row');

  // Re-opened, then the status is re-read (새로고침) and re-drawn before 닫기: the NEW button gets focus.
  await press(b, '조절', 1);
  const before = await reads(b);
  await b.evaluate(`window.__old = [...document.querySelectorAll('#overview button')].filter((x) => x.textContent === '조절')[1]; document.getElementById('refresh').click()`);
  await waitFor(b, `window.__calls.filter((c) => c.method === 'GET').length > ${before} && window.__old && !document.body.contains(window.__old)`, '현황이 다시 그려지지 않음');
  await press(b, '닫기');
  f = await focused(b);
  assert.equal(f.inDoc, true, 'focus is on an element still in the page');
  assert.equal(f.label, '조절');
  assert.match(await rowOfFocus(b), /학생-11/);

  await press(b, '학생 배분 추가');
  await press(b, '닫기');
  f = await focused(b);
  assert.equal(f.label, '학생 배분 추가');
  assert.equal(f.inDoc, true);
}

// Scenario: REQ-0261 after a successful save and re-read focus is on the same allocation's new 조절 button, else #status
async function test_req_0261_save_success_keeps_focus_in_page(b) {
  await openPage(b);
  await press(b, '조절', 0);
  await fillAll(b, ['120', '12.5']);
  await b.evaluate(`window.__old = [...document.querySelectorAll('#overview button')].filter((x) => x.textContent === '조절')[0]`);
  await press(b, '저장');
  await waitFor(b, `document.getElementById('editor').hidden === true && window.__old && !document.body.contains(window.__old)`, '저장 후 현황이 다시 그려지지 않음');
  await sleep(100);
  let f = await focused(b);
  assert.equal(f.inDoc, true);
  assert.notEqual(f.tag, 'BODY');
  assert.equal(f.label, '조절');
  assert.match(await rowOfFocus(b), /학생-10/, 'the same allocation');
  assert.equal((await writes(b)).length, 1);

  // The re-read fails: focus lands on #status, not body.
  await press(b, '조절', 0);
  await fillAll(b, ['130', '13']);
  await b.evaluate(`window.__failReads = true`);
  await press(b, '저장');
  await waitFor(b, `/저장은 완료됐지만/.test(document.getElementById('status').textContent)`, '다시 읽기 실패 안내가 없음');
  await sleep(100);
  f = await focused(b);
  assert.equal(f.id, 'status');
}

// REQ-0261 '학생 배분 추가' → 학생-10 → 저장 succeeds and the re-read lists the new child: focus is on that new child's 조절
// Scenario review:50988:REQ-0261:1
async function test_req_0261_add_allocation_save_focuses_new_rows_adjust(b) {
  await openPage(b);
  await b.evaluate(`window.__addChildOnPost = true`);
  await press(b, '학생 배분 추가');
  assert.equal((await focused(b)).id, 'slots', 'the editor takes focus');
  await b.evaluate(`document.getElementById('seat').value = 'k10'`);
  await fillAll(b, ['50', '5.5']);
  const before = await reads(b);
  await press(b, '저장');
  await waitFor(b, `document.getElementById('editor').hidden === true && window.__calls.filter((c) => c.method === 'GET').length > ${before} && [...document.querySelectorAll('#overview button')].filter((x) => x.textContent === '조절').length === 3`, '새 배분이 현황에 그려지지 않음');
  await sleep(100);
  const w = await writes(b);
  assert.equal(w.length, 1);
  assert.equal(w[0].method, 'POST');
  assert.equal(w[0].body.scope_id, 'k10');
  const f = await b.evaluate(`(() => { const a = document.activeElement; return { tag: a.tagName, id: a.id, label: a.textContent, inDoc: document.body.contains(a), key: a.getAttribute('data-focus-key'),
    isNewRow: a === [...document.querySelectorAll('#overview button')].filter((x) => x.textContent === '조절')[2] }; })()`);
  assert.notEqual(f.tag, 'BODY');
  assert.notEqual(f.label, '학생 배분 추가', 'not the 학생 배분 추가 button');
  assert.equal(f.label, '조절');
  assert.equal(f.inDoc, true);
  assert.equal(f.key, 'adjust:' + w[0].body.id, 'the 조절 button of the newly created allocation');
  assert.equal(f.isNewRow, true, 'the new (third) allocation row');
  assert.match(await rowOfFocus(b), /학생-10/);
}

// REQ-0261 '학생 배분 추가' → 저장 succeeds but the re-read does not list the new child: focus is on #status
// Scenario review:50988:REQ-0261:2
async function test_req_0261_add_allocation_save_without_new_row_focuses_status(b) {
  await openPage(b);
  await press(b, '학생 배분 추가');
  await b.evaluate(`document.getElementById('seat').value = 'k10'`);
  await fillAll(b, ['50', '5.5']);
  await b.evaluate(`window.__oldAdd = [...document.querySelectorAll('#overview button')].find((x) => x.textContent === '학생 배분 추가')`);
  const before = await reads(b);
  await press(b, '저장');
  await waitFor(b, `document.getElementById('editor').hidden === true && window.__calls.filter((c) => c.method === 'GET').length > ${before} && !document.body.contains(window.__oldAdd)`, '저장 후 현황이 다시 그려지지 않음');
  await sleep(100);
  assert.equal((await writes(b)).length, 1);
  assert.equal(await b.evaluate(`[...document.querySelectorAll('#overview button')].filter((x) => x.textContent === '조절').length`), 2, 'the re-read has no new row');
  const f = await focused(b);
  assert.notEqual(f.tag, 'BODY');
  assert.notEqual(f.label, '학생 배분 추가');
  assert.equal(f.id, 'status');
}

// Scenario: REQ-0262 a bad amount in the second resource field sends no write and names that field
async function test_req_0262_bad_amount_is_reported_on_its_field(b) {
  await openPage(b);
  await press(b, '조절', 0);
  await fillAll(b, ['120', '1.1234567']);
  await press(b, '저장');
  await sleep(300);
  assert.deepEqual(await writes(b), [], 'no write request');
  const s = await b.evaluate(`(() => { const ins = [...document.querySelectorAll('#limits input')]; const second = ins[1];
    const ids = (second.getAttribute('aria-describedby') || '').split(/\\s+/).filter(Boolean);
    return { invalid: ins.map((i) => i.getAttribute('aria-invalid')), focusIsSecond: document.activeElement === second, editorHidden: document.getElementById('editor').hidden,
      help: ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' '), firstDescribed: ins[0].getAttribute('aria-describedby') }; })()`);
  assert.equal(s.invalid[1], 'true');
  assert.notEqual(s.invalid[0], 'true');
  assert.equal(s.focusIsSecond, true);
  assert.equal(s.editorHidden, false);
  assert.match(s.help, /USD 정산 기준/, 'the guidance names the resource');
  assert.match(s.help, /소수점 6자리/);

  // Fixing it and saving again leaves no old error behind and sends exactly one request.
  await fillAll(b, ['120', '1.123456']);
  await press(b, '저장');
  await waitFor(b, `window.__calls.filter((c) => c.method !== 'GET').length === 1`, '고친 뒤 저장 요청이 전송되지 않음');
  const after = await b.evaluate(`[...document.querySelectorAll('#limits input')].map((i) => i.getAttribute('aria-invalid'))`);
  assert.ok(after.every((v) => v !== 'true'), 'old invalid marks are gone');
  assert.equal((await writes(b)).length, 1);
}

// Scenario: REQ-0263 after 검토 완료 기록 succeeds focus is not on body (#status or the next request's 처리 메모)
async function test_req_0263_review_record_keeps_focus_in_page(b) {
  await openPage(b);
  const before = await reads(b);
  await b.evaluate(`window.__old = document.querySelector('#overview button:not(:disabled)'); window.__oldBtn = [...document.querySelectorAll('button')].find((x) => x.textContent === '검토 완료 기록')`);
  await press(b, '검토 완료 기록', 0);
  await waitFor(b, `window.__calls.some((c) => c.method === 'PUT' && /budget-requests/.test(c.path)) && window.__calls.filter((c) => c.method === 'GET').length > ${before} && !document.body.contains(window.__oldBtn)`, '기록 뒤 현황이 다시 그려지지 않음');
  await sleep(100);
  const f = await b.evaluate(`(() => { const a = document.activeElement; return { tag: a.tagName, id: a.id, memo: a.tagName === 'INPUT' && a.parentElement.textContent.startsWith('처리 메모') }; })()`);
  assert.notEqual(f.tag, 'BODY');
  assert.ok(f.id === 'status' || f.memo, 'focus is on #status or the next 처리 메모');
}

const tests = [
  test_req_0260_close_returns_focus_to_opening_button,
  test_req_0261_save_success_keeps_focus_in_page,
  test_req_0261_add_allocation_save_focuses_new_rows_adjust,
  test_req_0261_add_allocation_save_without_new_row_focuses_status,
  test_req_0262_bad_amount_is_reported_on_its_field,
  test_req_0263_review_record_keeps_focus_in_page,
];
for (const t of tests) {
  const b = await launch(bin);
  try {
    console.log(`  run  chalk/test/budgets-focus.browser.mjs#${t.name}`);
    await t(b);
    console.log(`  ok  ${t.name}`);
    console.log(`PASS ${t.name}`);
  } finally { await b.close(); }
}
