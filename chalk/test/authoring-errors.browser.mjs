// /authoring failures on the three requests that used to show raw wording (open a saved draft, pin the saved draft as a
// rehearsal candidate, load a version): an expired instructor connection and a dropped network or HTML 502 become Korean
// guidance, and the typed fields and the pin button survive. Run on the REAL served page in headless Chromium; the page's own
// fetch goes to a synthetic router (window.__route) that answers like the Service would.
// Without a browser this prints NOT RUN; with FOCUS_REQUIRE_BROWSER=1 (CI) a missing browser fails.
import assert from 'node:assert/strict';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { TEST_CONNECT_SECRET, sessionCookie } from './harness/connect.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) { console.error('authoring-errors.browser: no headless Chromium and FOCUS_REQUIRE_BROWSER=1'); process.exit(1); }
  console.log('  NOT RUN  authoring-errors.browser (no headless Chromium)');
  process.exit(0);
}
const { default: app } = await import('../src/index.ts');
// The page holds no token: /authoring is served to a Lab-connected session (harness/connect.mjs).
const served = await (await app.fetch(new Request('https://chalk.test/authoring', { headers: { cookie: await sessionCookie('synthetic-issuer') } }), { ENVIRONMENT: 'test', HPS_CHALK_CONNECT_SECRET: TEST_CONNECT_SECRET })).text();
assert.ok(served.includes('<html lang="ko">'), 'served /authoring is the authoring page');

const SHIM = `<script>
if (!crypto.randomUUID) crypto.randomUUID = () => "00000000-0000-4000-8000-" + String(Math.random()).slice(2, 14).padEnd(12, "0");
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
window.__calls = [];
window.__mode = 'ok';
window.__status = { connected: true, expires_at: Date.now() + 3600000, member: { name: '강사' }, scopes: [{ cohort: 'c1' }] };
const DRAFT = { profile_id: 'p1', revision: 1, content: { schema: 'hps-session-design/1', title: '제목', audience: '대상', objective: '목표', starter: '시작', duration_minutes: 60, steps: [{ id: 'step-1', title: '단계', instructions: '안내', hint: '', acceptance: '기준' }] } };
window.fetch = async (url, opts = {}) => {
  const u = String(url); window.__calls.push((opts.method || 'GET') + ' ' + u);
  if (u.startsWith('/connect/status')) return json(window.__status);
  if (u.startsWith('/admin/')) {
    if (window.__mode === 'drop') throw new TypeError('Failed to fetch');
    if (window.__mode === 'html502') return new Response('<html><body>Bad Gateway</body></html>', { status: 502, headers: { 'content-type': 'text/html' } });
    if (window.__mode === 'expired') return json({ error: { type: 'auth', reason: 'connection_expired', message: 'expired' } }, 401);
    if (/[/]authoring[/][\\w-]+$/.test(u) && (opts.method || 'GET') === 'GET') return json(DRAFT);
    if (/[/]versions[/][\\w.-]+$/.test(u)) return json({ version: 'v1', content: DRAFT.content });
  }
  return json({}, 404);
};
</script>`;
const html = served.replace('<html lang="ko">', '<html lang="ko">' + SHIM);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(b, expr, what) {
  for (const end = Date.now() + 8000; Date.now() < end; await sleep(50)) if (await b.evaluate(expr)) return;
  throw new Error('timed out waiting for ' + what + '; status=' + JSON.stringify(await b.evaluate(`document.getElementById('status').textContent`)));
}
const status = (b) => b.evaluate(`document.getElementById('status').textContent`);
const fields = (b) => b.evaluate(`({ title: document.getElementById('title').value, objective: document.getElementById('objective').value, step: document.querySelector('.step [data-field="title"]').value })`);

// The instructor picks a setting, opens the saved draft and has a pinnable (saved, clean) draft on screen.
async function openedDraft(b) {
  await b.load(html, { width: 1420, height: 900 });
  await until(b, `!!(window.chalkConnection && window.chalkConnection.current && window.chalkConnection.current.connected) && !!document.getElementById('load')`, 'the connected panel');
  await b.evaluate(`window.confirm = () => true; if (!document.getElementById('first-run').hidden) document.getElementById('fr-later').click();
    for (const [id, value] of [['cohort', 'c1'], ['profile', 'p1'], ['course', 'course-1'], ['version', 'v1']]) { const e = document.getElementById(id); e.value = value; e.dispatchEvent(new Event('input', { bubbles: true })); }
    document.getElementById('load').click(); 0`);
  await until(b, `document.getElementById('status').textContent.startsWith('저장본을 열었습니다')`, 'the opened draft');
  await until(b, `!document.getElementById('freeze').disabled`, 'the pin button');
  const typed = await fields(b);
  assert.deepEqual(typed, { title: '제목', objective: '목표', step: '단계' });
  return typed;
}
// Each button and the request it must have sent: 'versions-load' is '이 강의의 버전 불러오기' (GET …/versions, the list);
// 'version-load' ('버전 확인', GET …/versions/:v) is kept as extra coverage.
const ACTIONS = { load: /^GET [/]admin[/].*[/]authoring[/][\w-]+$/, freeze: /^PUT [/]admin[/].*[/]versions[/][\w.-]+$/, 'versions-load': /^GET [/]admin[/].*[/]versions$/, 'version-load': /^GET [/]admin[/].*[/]versions[/][\w.-]+$/ };
async function press(b, id) {
  await b.evaluate(`window.__calls.length = 0; document.getElementById(${JSON.stringify(id)}).click(); 0`);
  await until(b, `!busy && document.getElementById('status').textContent !== '' && !document.getElementById('status').textContent.startsWith('저장본을 열었습니다')`, 'the failure notice');
}
function assertNoRaw(text) {
  for (const raw of ['{', '"type"', 'HTTP 401:', 'HTTP 502:', 'Failed to fetch', 'Unexpected token', 'JSON']) assert.ok(!text.includes(raw), `no raw "${raw}" in: ${text}`);
}
async function assertExpired(b, id, typed) {
  await b.evaluate(`window.__status = { connected: false, expired: true }; window.__mode = 'expired'; 0`);
  await press(b, id);
  await until(b, `document.querySelector('[data-chalk-connect]').dataset.state === 'expired'`, 'the expired panel');
  const text = await status(b);
  assertNoRaw(text);
  assert.ok(text.includes('만료') && text.includes('다시 연결'), `Korean expiry guidance in: ${text}`);
  assert.ok(await b.evaluate(`window.__calls.filter((c) => c.startsWith('GET /connect/status')).length`) >= 1, '/connect/status was requested again');
  assert.ok(await b.evaluate(`[...document.querySelectorAll('[data-chalk-connect] button')].some((x) => x.textContent === '다시 연결' && x.getBoundingClientRect().height > 0)`), 'a visible 다시 연결 button');
  assert.deepEqual(await fields(b), typed, 'typed fields are kept');
  assert.equal(await b.evaluate(`busy`), false, 'busy is released');
  assert.equal(await b.evaluate(`document.getElementById('freeze').disabled`), false, 'the pin button stays usable');
}
async function assertRetryNotice(b, mode, typed) {
  for (const [id, sent] of Object.entries(ACTIONS)) {
    await b.evaluate(`window.__mode = ${JSON.stringify(mode)}; 0`);
    await press(b, id);
    const calls = await b.evaluate(`window.__calls`);
    assert.ok(calls.some((c) => sent.test(c)), `${id} sent its request (${sent}); calls: ${JSON.stringify(calls)}`);
    const text = await status(b);
    assertNoRaw(text);
    assert.ok(text.includes('다시 시도'), `Korean retry guidance for ${id} in: ${text}`);
    assert.deepEqual(await fields(b), typed, `typed fields are kept after ${id}`);
    assert.equal(await b.evaluate(`busy`), false, `busy is released after ${id}`);
    assert.equal(await b.evaluate(`document.getElementById('freeze').disabled`), false, `the pin button stays usable after ${id}`);
    await b.evaluate(`document.getElementById('status').textContent = ''; 0`);
  }
}

// TC-0031
async function test_tc_0031_open_saved_draft_expired_connection_shows_korean_guidance() {
  const b = await launch(bin);
  try { const typed = await openedDraft(b); await assertExpired(b, 'load', typed); } finally { await b.close(); }
}

// TC-0032
async function test_tc_0032_pin_candidate_expired_connection_shows_korean_guidance() {
  const b = await launch(bin);
  try { const typed = await openedDraft(b); await assertExpired(b, 'freeze', typed); } finally { await b.close(); }
}

// TC-0033
async function test_tc_0033_refused_connection_shows_korean_retry_guidance() {
  const b = await launch(bin);
  try { const typed = await openedDraft(b); await assertRetryNotice(b, 'drop', typed); } finally { await b.close(); }
}

// TC-0034
async function test_tc_0034_html_502_shows_korean_retry_guidance() {
  const b = await launch(bin);
  try { const typed = await openedDraft(b); await assertRetryNotice(b, 'html502', typed); } finally { await b.close(); }
}

for (const t of [test_tc_0031_open_saved_draft_expired_connection_shows_korean_guidance, test_tc_0032_pin_candidate_expired_connection_shows_korean_guidance, test_tc_0033_refused_connection_shows_korean_retry_guidance, test_tc_0034_html_502_shows_korean_retry_guidance]) {
  await t();
  console.log('  ok  ' + t.name);
}
