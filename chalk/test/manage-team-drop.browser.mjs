// /manage 운영 강사: adding, removing or leaving when the response is lost, run on the REAL served page in headless Chromium.
// The page's own fetch goes to a synthetic server (window.__route); the instructor connects through the page's own form and
// uses the page's own buttons. A "drop" applies the change on the synthetic server and then loses the response.
// Without a browser this prints NOT RUN; with FOCUS_REQUIRE_BROWSER=1 (CI) a missing browser fails.
import assert from 'node:assert/strict';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) { console.error('manage-team-drop.browser: no headless Chromium and FOCUS_REQUIRE_BROWSER=1'); process.exit(1); }
  console.log('  NOT RUN  manage-team-drop.browser (no headless Chromium)');
  process.exit(0);
}
const { default: app } = await import('../src/index.ts');
const served = await (await app.fetch(new Request('https://chalk.test/manage'), { ENVIRONMENT: 'test' })).text();
assert.ok(served.includes('<head>'), 'served /manage has a <head>');

const SHIM = `<script>
if (!crypto.randomUUID) crypto.randomUUID = () => "00000000-0000-4000-8000-" + String(Math.random()).slice(2, 14).padEnd(12, "0");
Object.defineProperty(document, 'hidden', { get: () => false });
window.__ticks = []; { const si = window.setInterval; window.setInterval = (f, ms, ...r) => ms === 10000 ? (window.__ticks.push(f), 0) : si(f, ms, ...r); }
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
window.__calls = [];
window.__viewer = 'coach1';
window.__team = [{ instructor_id: 'coach1', role: 'owner' }];
window.__teamMode = 'ok'; // 'ok' | 'drop' (applied on the server, response lost)
window.__status = { connected: true, expires_at: Date.now() + 3600000, member: { name: '강사' } };
const roleOf = () => (window.__team.find((a) => a.instructor_id === window.__viewer) || {}).role || null;
const runStatus = () => ({
  now: Date.now(), viewer: window.__viewer,
  run: { class_run_id: 'run-1', lesson: null, flags: { ops_observe: true, ops_distribute: false, ops_questions: false, ops_commands: true, ops_collect: false, ops_reports: false, ops_delivery: false } },
  counts: { total: 0, runtime_ready: 0 }, seats: [], incidents: [],
  instructors: { viewer_role: roleOf(), list: window.__team.map((a) => ({ ...a })) },
});
window.fetch = async (url, opts = {}) => {
  const u = String(url); const method = opts.method || 'GET'; window.__calls.push(method + ' ' + u);
  if (u.startsWith('/connect/status')) return json(window.__status);
  if (u.includes('/board')) return json({ now: Date.now(), session: { session_id: 'sess-1' }, roster: { rendered: 0 }, seats: [] });
  if (u.includes('/classroom/runs/') && u.includes('/instructors')) {
    const who = method === 'DELETE' ? decodeURIComponent(u.split('/instructors/')[1]) : JSON.parse(opts.body).instructor_id;
    let replay = false;
    if (method === 'POST') { replay = window.__team.some((a) => a.instructor_id === who); if (!replay) window.__team.push({ instructor_id: who, role: 'co' }); }
    else window.__team = window.__team.filter((a) => a.instructor_id !== who);
    if (window.__teamMode === 'drop') throw new TypeError('Failed to fetch');
    return json(replay ? { replay: true } : { ok: true });
  }
  if (u.includes('/classroom/runs/') && u.endsWith('/status')) return json(runStatus());
  if (u.includes('/classroom/shares')) return json({ shares: [], limit: 20, has_more: false, recipient_id: 'inst-1' });
  return json({}, 404);
};
</script>`;
const html = served.replace('<head>', '<head>' + SHIM);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(b, expr, what) {
  for (const end = Date.now() + 8000; Date.now() < end; await sleep(50)) if (await b.evaluate(expr)) return;
  throw new Error('timed out waiting for ' + what + '; team=' + JSON.stringify(await b.evaluate(`document.getElementById('ops-team-state').textContent`)) + ' ops=' + JSON.stringify(await b.evaluate(`document.getElementById('ops-state').textContent`)));
}
const teamState = (b) => b.evaluate(`document.getElementById('ops-team-state').textContent`);
const teamList = (b) => b.evaluate(`[...document.querySelectorAll('#ops-team-list li')].map((li) => li.textContent)`);
const tick = (b) => b.evaluate(`(window.__ticks.forEach((f) => f()), window.__ticks.length)`);

// Connects through the page's own form with `setup` applied to the synthetic server first, and waits for the team panel.
async function opened(b, setup) {
  await b.load(html, { width: 1420, height: 900 });
  await b.evaluate(setup + '; 0');
  await until(b, `!!(window.chalkConnection && window.chalkConnection.current)`, 'the connect panel status');
  await b.evaluate(`document.getElementById('cohort').value = 'c1'; document.getElementById('connect').requestSubmit(); 0`);
  await until(b, `!document.getElementById('ops-team').hidden && document.querySelectorAll('#ops-team-list li').length > 0`, 'the 운영 강사 list');
}
const submitAdd = (b, id) => b.evaluate(`document.getElementById('ops-team-handle').value = ${JSON.stringify(id)}; document.querySelector('#ops-team-add button').click(); 0`);

function assertUnconfirmed(text) {
  for (const raw of ['Failed to fetch', 'TypeError']) assert.ok(!text.includes(raw), `no browser text "${raw}" in: ${text}`);
  assert.ok(text.includes('확인하지 못'), `says the result was not confirmed: ${text}`);
  assert.ok(text.includes('현황') && text.includes('새로'), `asks to re-check the status: ${text}`);
  for (const claim of ['바뀌지 않았', '바꾸지 못했', '변경되지 않았', '추가했습니다', '뺐습니다', '나왔습니다']) assert.ok(!text.includes(claim), `no claim "${claim}" in: ${text}`);
}

// TC-0069
async function test_tc_0069_add_drop_says_result_unconfirmed_and_asks_to_recheck() {
  const b = await launch(bin);
  try {
    await opened(b, `window.__teamMode = 'drop'`);
    await submitAdd(b, 'coach2');
    await until(b, `document.getElementById('ops-team-state').textContent.includes('확인하지 못')`, 'the unconfirmed notice');
    assertUnconfirmed(await teamState(b));
  } finally { await b.close(); }
}

// TC-0070
async function test_tc_0070_remove_drop_says_result_unconfirmed_and_asks_to_recheck() {
  const b = await launch(bin);
  try {
    await opened(b, `window.__team.push({ instructor_id: 'coach2', role: 'co' }); window.__teamMode = 'drop'`);
    await until(b, `[...document.querySelectorAll('#ops-team-list li')].some((li) => li.textContent.includes('coach2'))`, 'coach2 in the list');
    await b.evaluate(`document.querySelector('#ops-team-list button[aria-label^="coach2"]').click(); 0`);
    await until(b, `document.getElementById('ops-team-state').textContent.includes('확인하지 못')`, 'the unconfirmed notice');
    assertUnconfirmed(await teamState(b));
  } finally { await b.close(); }
}

// TC-0071
async function test_tc_0071_leave_drop_says_result_unconfirmed_and_asks_to_recheck() {
  const b = await launch(bin);
  try {
    await opened(b, `window.__team.push({ instructor_id: 'coach2', role: 'co' }); window.__viewer = 'coach2'; window.__teamMode = 'drop'`);
    await until(b, `!document.getElementById('ops-team-leave').hidden`, 'the leave button');
    await b.evaluate(`document.getElementById('ops-team-leave').click(); 0`);
    await until(b, `document.getElementById('ops-team-state').textContent.includes('확인하지 못')`, 'the unconfirmed notice');
    assertUnconfirmed(await teamState(b));
  } finally { await b.close(); }
}

// TC-0072
async function test_tc_0072_add_drop_keeps_coach2_in_the_input_and_a_recheck_then_retry_answers_truthfully() {
  const b = await launch(bin);
  try {
    await opened(b, `window.__teamMode = 'drop'`);
    await submitAdd(b, 'coach2');
    await until(b, `document.getElementById('ops-team-state').textContent.includes('확인하지 못')`, 'the unconfirmed notice');
    assert.equal(await b.evaluate(`document.getElementById('ops-team-handle').value`), 'coach2', 'the typed id is kept');
    // The server did apply the change: the next status read shows coach2, and adding again is answered by the server.
    await b.evaluate(`window.__teamMode = 'ok'; 0`);
    await tick(b);
    await until(b, `[...document.querySelectorAll('#ops-team-list li')].some((li) => li.textContent.includes('coach2'))`, 'coach2 in the re-read list');
    await b.evaluate(`document.querySelector('#ops-team-add button').click(); 0`);
    await until(b, `document.getElementById('ops-team-state').textContent.includes('이미 이 수업의 강사')`, 'the replay notice');
  } finally { await b.close(); }
}

// TC-0073
async function test_tc_0073_add_success_shows_done_notice_and_refreshed_list() {
  const b = await launch(bin);
  try {
    await opened(b, `0`);
    assert.deepEqual((await teamList(b)).some((t) => t.includes('coach2')), false);
    await submitAdd(b, 'coach2');
    await until(b, `document.getElementById('ops-team-state').textContent === 'coach2을(를) 공동 강사로 추가했습니다.'`, 'the done notice');
    await until(b, `[...document.querySelectorAll('#ops-team-list li')].some((li) => li.textContent.includes('coach2'))`, 'coach2 in the refreshed list');
    assert.equal(await b.evaluate(`document.getElementById('ops-team-handle').value`), '', 'the input is cleared after success');
  } finally { await b.close(); }
}

for (const t of [test_tc_0069_add_drop_says_result_unconfirmed_and_asks_to_recheck, test_tc_0070_remove_drop_says_result_unconfirmed_and_asks_to_recheck, test_tc_0071_leave_drop_says_result_unconfirmed_and_asks_to_recheck, test_tc_0072_add_drop_keeps_coach2_in_the_input_and_a_recheck_then_retry_answers_truthfully, test_tc_0073_add_success_shows_done_notice_and_refreshed_list]) {
  await t();
  console.log('  ok  ' + t.name);
}
