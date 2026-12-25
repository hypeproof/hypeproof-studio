// /budgets 학생 배분 추가: the REAL served page is driven in headless Chromium the way an instructor uses it (connect, open
// the status, press 학생 배분 추가 / 조절, press 저장) with a scripted fetch standing in for the Service. The 배분 방식 select
// offers both kinds, the chosen kind goes into the POST, an existing allocation opens locked and saves a PUT without kind,
// and a class without students shows the next step instead of sending a write.
// Without a browser this prints NOT RUN; with FOCUS_REQUIRE_BROWSER=1 (CI) a missing browser fails.
import assert from 'node:assert/strict';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) { console.error('budgets-add-allocation.browser: no headless Chromium and FOCUS_REQUIRE_BROWSER=1'); process.exit(1); }
  console.log('  NOT RUN  budgets-add-allocation.browser (no headless Chromium)');
  process.exit(0);
}
const { default: app } = await import('../src/index.ts');
const SHIM = '<script>{const mem=()=>{const m=new Map();return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k),clear:()=>m.clear()}};Object.defineProperty(window,"localStorage",{value:mem(),configurable:true});Object.defineProperty(window,"sessionStorage",{value:mem(),configurable:true});}if (!crypto.randomUUID) crypto.randomUUID = () => "00000000-0000-4000-8000-000000000000";window.fetch = async () => new Response("{}");</script>';
const served = async () => {
  const raw = await (await app.fetch(new Request('https://chalk.test/budgets'), { ENVIRONMENT: 'test' })).text();
  const at = /<head\b[^>]*>/i.test(raw) ? /<head\b[^>]*>/i : /<html\b[^>]*>/i;
  return raw.replace(at, (m) => m + SHIM);
};

const VIEW = (withSeats, childKind) => ({
  as_of: Date.now(), truncated: false, forecast: { reason: '예상 소진 3일' },
  seats: withSeats ? [{ user_id: '학생-10', subject_key: 'k10' }] : [],
  budgets: [{
    account: { id: 'b1', kind: 'cap', scope_id: 's', paused: false, revision: 1, max_concurrent: 4 }, can_edit: true, requests: [],
    balances: [{ meter: 'requests:count', available: 90, spent: 10, held: 0, allocated: 0, overrun: 0, unresolved: 0, granted: 100 }],
    children: childKind ? [{ account: { id: 'c1', kind: childKind, scope_id: 'k10', paused: false, revision: 2, max_concurrent: 2 },
      balances: [{ meter: 'requests:count', available: 95, spent: 5, held: 0, allocated: 0, overrun: 0, unresolved: 0, granted: 100 }] }] : [],
  }],
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(b, expr, why) {
  for (let i = 0; i < 100; i++) { if (await b.evaluate(expr)) return; await sleep(30); }
  throw new Error(`timeout: ${why}`);
}
// Every request is recorded as {method, path, body}; writes answer ok.
async function openPage(b, { seats = true, childKind = null } = {}) {
  await b.load(await served(), { width: 1000, height: 900 });
  await b.evaluate(`(() => {
    window.__calls = [];
    const view = (${VIEW.toString()})(${JSON.stringify(seats)}, ${JSON.stringify(childKind)});
    const json = (v) => new Response(JSON.stringify(v), { status: 200, headers: { 'content-type': 'application/json' } });
    window.fetch = async (path, init = {}) => {
      const method = init.method || 'GET';
      window.__calls.push({ method, path, body: init.body ? JSON.parse(init.body) : null });
      return method === 'GET' ? json(view) : json({ ok: true });
    };
    Object.defineProperty(globalThis, 'chalkConnection', { configurable: true, value: { current: { connected: true }, onChange() {} } });
    document.getElementById('cohort').value = 'c1';
    document.getElementById('connect').requestSubmit();
  })()`);
  await waitFor(b, `document.querySelectorAll('#overview section').length === 1`, '현황이 열리지 않음');
}
const click = (b, label) => b.evaluate(`[...document.querySelectorAll('button')].find((x) => x.textContent === ${JSON.stringify(label)} && x.offsetParent).click()`);
const fill = (b, limit, slots) => b.evaluate(`(() => { document.querySelector('#limits input').value = ${JSON.stringify(limit)}; document.getElementById('slots').value = ${JSON.stringify(slots)}; })()`);
const writes = (b) => b.evaluate(`window.__calls.filter((c) => c.method !== 'GET')`);
const kindState = (b) => b.evaluate(`(() => { const k = document.getElementById('kind'); return { disabled: k.disabled, selectedIndex: k.selectedIndex, value: k.value,
  shown: k.selectedOptions[0]?.textContent ?? null, options: [...k.options].map((o) => [o.value, o.textContent]) }; })()`);

// Scenario: TC-0236 opening 학생 배분 추가 shows both 배분 방식 options with their Korean text
// TC-0236
async function test_tc_0236_add_editor_offers_cap_and_allocation_options(b) {
  await openPage(b);
  await click(b, '학생 배분 추가');
  const k = await kindState(b);
  assert.deepEqual(k.options, [['cap', '공유 예산 안의 사용 상한'], ['allocation', '미리 떼어 둔 전용 배정']]);
  assert.equal(k.disabled, false);
  assert.equal(k.shown, '공유 예산 안의 사용 상한');
}

// Scenario: TC-0237 the saved kind follows the choice; unchanged it is cap; reopening after 조절 resets to cap
// TC-0237
async function test_tc_0237_save_sends_one_post_with_chosen_kind(b) {
  await openPage(b);
  await click(b, '학생 배분 추가');
  await b.evaluate(`(() => { const k = document.getElementById('kind'); k.value = 'allocation'; k.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await fill(b, '42', '3');
  await click(b, '저장');
  await waitFor(b, `document.getElementById('editor').hidden === true`, '편집 화면이 닫히지 않음');
  let w = await writes(b);
  assert.equal(w.length, 1);
  assert.equal(w[0].method, 'POST');
  assert.match(w[0].path, /\/budgets\/children$/);
  assert.equal(w[0].body.kind, 'allocation');
  assert.equal(w[0].body.scope_id, 'k10');

  // Without touching the select, the next save is cap.
  await click(b, '학생 배분 추가');
  await fill(b, '42', '3');
  await click(b, '저장');
  await waitFor(b, `window.__calls.filter((c) => c.method === 'POST').length === 2`, '두 번째 저장 요청이 전송되지 않음');
  w = await writes(b);
  assert.equal(w.length, 2);
  assert.match(w[1].path, /\/budgets\/children$/);
  assert.equal(w[1].body.kind, 'cap');
}

// Scenario: TC-0238 an existing allocation opens locked on 전용 배정 and saves a PUT without kind; a later add resets to cap
// TC-0238
async function test_tc_0238_adjusting_allocation_shows_locked_kind_and_puts_without_kind(b) {
  await openPage(b, { childKind: 'allocation' });
  await click(b, '조절');
  const k = await kindState(b);
  assert.equal(k.disabled, true);
  assert.equal(k.selectedIndex, 1);
  assert.equal(k.shown, '미리 떼어 둔 전용 배정');
  await fill(b, '77', '5');
  await click(b, '저장');
  await waitFor(b, `document.getElementById('editor').hidden === true`, '편집 화면이 닫히지 않음');
  const w = await writes(b);
  assert.equal(w.length, 1);
  assert.equal(w[0].method, 'PUT');
  assert.equal('kind' in w[0].body, false, 'the PUT body has no kind key');

  await click(b, '학생 배분 추가');
  const again = await kindState(b);
  assert.equal(again.disabled, false);
  assert.equal(again.value, 'cap');
  await fill(b, '42', '3');
  await click(b, '저장');
  await waitFor(b, `window.__calls.filter((c) => c.method === 'POST').length === 1`, '저장 요청이 전송되지 않음');
  const post = (await writes(b)).find((c) => c.method === 'POST');
  assert.equal(post.body.kind, 'cap');
}

// Scenario: TC-0239 a class without students shows the next step with its own /issuer link and sends no write
// TC-0239
async function test_tc_0239_no_students_shows_guidance_and_sends_no_write(b) {
  await openPage(b, { seats: false });
  await click(b, '학생 배분 추가');
  const s = await b.evaluate(`(() => { const ed = document.getElementById('editor'); const a = [...ed.querySelectorAll('a')].find((x) => x.getAttribute('href') === '/issuer');
    return { text: ed.textContent, link: !!a && a.offsetParent !== null, hidden: ed.hidden }; })()`);
  assert.equal(s.hidden, false);
  assert.match(s.text, /아직 이 수업에 학생이 없습니다/);
  assert.equal(s.link, true, 'a /issuer link inside the editor guidance, not the flow bar');
  // Even a save attempt (button or form submit) sends no write.
  await b.evaluate(`(() => { const save = document.getElementById('save'); if (save.offsetParent && !save.disabled) save.click(); document.getElementById('editor').requestSubmit?.(); })()`);
  await sleep(300);
  assert.deepEqual(await writes(b), []);
}

const tests = [
  test_tc_0236_add_editor_offers_cap_and_allocation_options,
  test_tc_0237_save_sends_one_post_with_chosen_kind,
  test_tc_0238_adjusting_allocation_shows_locked_kind_and_puts_without_kind,
  test_tc_0239_no_students_shows_guidance_and_sends_no_write,
];
for (const t of tests) {
  const b = await launch(bin);
  try {
    console.log(`  run  chalk/test/budgets-add-allocation.browser.mjs#${t.name}`);
    await t(b);
    console.log(`  ok  ${t.name}`);
    console.log(`PASS ${t.name}`);
  } finally { await b.close(); }
}
