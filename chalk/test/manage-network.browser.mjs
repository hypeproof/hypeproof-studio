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
window.fetch = async (url, opts = {}) => {
  const u = String(url); window.__calls.push(u);
  if (u.includes('/classroom/shares/')) {
    const s = window.__shares[0];
    if (opts.method === 'PUT') { window.__calls.push('PUT ' + u); if (window.__putMode === 'drop') throw new TypeError('Failed to fetch'); }
    return json({ ...s, content: { question: '합성 질문' }, feedback: '', next_action: '', revision: 1 });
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

// A feedback save on an existing share record is not retried by the 10s refresh, so a drop there must not promise a retry:
// it says the feedback was not saved, keeps what the instructor wrote, and the PUT is not sent again by the next refresh.
async function test_feedback_save_drop_does_not_promise_an_automatic_retry() {
  const b = await launch(bin);
  try {
    await b.load(html, { width: 1420, height: 900 });
    await b.evaluate(`window.__shares = [{ id: 'share-1', student_id: 'learner-01', kind: 'help', status: 'received', session_id: 'sess-1', expires_at: Math.floor(Date.now() / 1000) + 3600 }]; 0`);
    await until(b, `!!(window.chalkConnection && window.chalkConnection.current)`, 'the connect panel status');
    await b.evaluate(`document.getElementById('cohort').value = 'c1'; document.getElementById('connect').requestSubmit(); 0`);
    await until(b, `document.getElementById('status').textContent === ${JSON.stringify(OK_TEXT)}`, 'the first successful refresh');
    await b.evaluate(`[...document.querySelectorAll('#shares button')].find((x) => x.textContent === '공유 기록 열기').click(); 0`);
    await until(b, `!document.getElementById('detail').hidden`, 'the open share record');
    await b.evaluate(`window.__setClock(10, 15); window.__putMode = 'drop'; document.getElementById('feedback-text').value = '합성 피드백'; document.getElementById('next-action').value = '합성 다음 행동'; [...document.querySelectorAll('#feedback button')].find((x) => x.type === 'submit' && !x.hidden).click(); 0`);
    await until(b, `document.getElementById('detail-status').textContent.includes('10:15')`, 'the save failure notice');
    const said = await b.evaluate(`document.getElementById('detail-status').textContent`);
    assertNetworkNotice(said, '10:15');
    assert.ok(!said.includes('10초마다'), `no automatic retry promised for a save: ${said}`);
    assert.ok(said.includes('저장되지 않았습니다'), `says the feedback was not saved: ${said}`);
    assert.equal(await b.evaluate(`document.getElementById('feedback-text').value`), '합성 피드백', 'the typed feedback is kept');
    await tick(b);
    await until(b, `document.getElementById('status').textContent === ${JSON.stringify(OK_TEXT)}`, 'the next refresh');
    assert.equal(await b.evaluate(`window.__calls.filter((u) => u.startsWith('PUT ')).length`), 1, 'the refresh does not resend the save');
  } finally { await b.close(); }
}

for (const t of [test_tc_0025_board_connection_drop_shows_network_notice_and_time, test_tc_0026_board_html_502_shows_the_same_network_notice, test_tc_0027_connection_expired_401_rereads_status_and_offers_reconnect, test_tc_0028_next_refresh_after_a_failure_clears_the_notice, test_feedback_save_drop_does_not_promise_an_automatic_retry]) {
  await t();
  console.log('  ok  ' + t.name);
}
