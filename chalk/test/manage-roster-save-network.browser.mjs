// /manage roster/observation settings save when the response is lost, run on the REAL served page in headless Chromium.
// The page's own fetch goes to a synthetic server (window.__route); the instructor connects through the page's own form,
// opens the '이번 수업 명단·관측 설정' panel and presses its own 저장 button.
// Without a browser this prints NOT RUN; with FOCUS_REQUIRE_BROWSER=1 (CI) a missing browser fails.
import assert from 'node:assert/strict';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) { console.error('manage-roster-save-network.browser: no headless Chromium and FOCUS_REQUIRE_BROWSER=1'); process.exit(1); }
  console.log('  NOT RUN  manage-roster-save-network.browser (no headless Chromium)');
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
window.__puts = [];
window.__putMode = 'ok';
window.__states = [];
window.__status = { connected: true, expires_at: Date.now() + 3600000, member: { name: '강사' } };
window.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (u.startsWith('/connect/status')) return json(window.__status);
  if (u.includes('/classroom/runs/')) {
    if (opts.method === 'PUT') {
      window.__puts.push({ url: u, body: JSON.parse(opts.body) });
      if (window.__putMode === 'drop') throw new TypeError('Failed to fetch');
      if (window.__putMode === 'badjson') return new Response('<html>Bad Gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } });
      return json({ seats: 1, changes: [{ seat_id: 'S01' }] });
    }
    return json({ reason: 'run_not_found' }, 404);
  }
  if (u.includes('/board')) return json({ now: Date.now(), session: { session_id: 'run-1' }, roster: { rendered: 0 }, seats: [] });
  return json({}, 404);
};
document.addEventListener('DOMContentLoaded', () => {
  new MutationObserver(() => window.__states.push(document.getElementById('ops-state').textContent))
    .observe(document.getElementById('ops-state'), { childList: true, characterData: true, subtree: true });
});
</script>`;
const html = served.replace('<head>', '<head>' + SHIM);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(b, expr, what) {
  for (const end = Date.now() + 8000; Date.now() < end; await sleep(50)) if (await b.evaluate(expr)) return;
  throw new Error('timed out waiting for ' + what + '; state=' + JSON.stringify(await b.evaluate(`document.getElementById('ops-state').textContent`)));
}
const saveButton = `[...document.querySelectorAll('#ops-config button')].find((x) => x.type !== 'button' && x.type !== 'reset')`;
const opsState = (b) => b.evaluate(`document.getElementById('ops-state').textContent`);

async function saveRoster(b, mode) {
  await b.load(html, { width: 1420, height: 900 });
  await until(b, `!!(window.chalkConnection && window.chalkConnection.current)`, 'the connect panel status');
  await b.evaluate(`document.getElementById('cohort').value = 'c1'; document.getElementById('connect').requestSubmit(); 0`);
  await until(b, `document.getElementById('ops-state').textContent.includes('운영 명단이 아직 없습니다')`, 'the first board and run status');
  await b.evaluate(`(() => { const s = document.getElementById('ops-setup'); s.hidden = false; s.open = true; })(); 0`);
  await b.evaluate(`window.__putMode = ${JSON.stringify(mode)}; document.getElementById('ops-roster').value = 'S01,학생A'; ${saveButton}.click(); 0`);
  await until(b, `window.__puts.length === 1 && !${saveButton}.disabled`, 'the save result and enabled button');
}

// TC-0166
async function test_tc_0166_save_network_error_shows_unknown_result_notice_in_korean() {
  for (const mode of ['drop', 'badjson']) {
    const b = await launch(bin);
    try {
      await saveRoster(b, mode);
      await until(b, `document.getElementById('ops-state').textContent.includes('저장 여부를 확인하지 못했습니다')`, 'the unknown-result notice');
      const said = await opsState(b);
      assert.ok(said.includes('명단을 다시 불러 확인하세요'), said);
      for (const raw of ['Failed to fetch', 'TypeError', 'Unexpected token', 'JSON']) assert.ok(!said.includes(raw), `no raw text "${raw}" in: ${said}`);
    } finally { await b.close(); }
  }
}

// TC-0167
async function test_tc_0167_save_network_error_keeps_typed_roster_and_save_button_enabled() {
  const b = await launch(bin);
  try {
    await saveRoster(b, 'drop');
    await until(b, `document.getElementById('ops-state').textContent.includes('저장 여부를 확인하지 못했습니다')`, 'the unknown-result notice');
    assert.equal(await b.evaluate(`document.getElementById('ops-roster').value`), 'S01,학생A');
    assert.equal(await b.evaluate(`${saveButton}.disabled`), false);
    await b.evaluate(`window.__ticks.forEach((f) => f()); 0`);
    await sleep(300);
    assert.equal(await b.evaluate(`document.getElementById('ops-roster').value`), 'S01,학생A');
    assert.equal(await b.evaluate(`window.__puts.length`), 1, 'the refresh does not resend the save');
  } finally { await b.close(); }
}

// TC-0168
async function test_tc_0168_save_http_200_shows_success_and_never_the_unknown_notice() {
  const b = await launch(bin);
  try {
    await saveRoster(b, 'ok');
    await until(b, `window.__states.some((s) => s.includes('저장했습니다 · 좌석 1개 · 변경 1건'))`, 'the success text');
    await sleep(300);
    const states = await b.evaluate(`window.__states`);
    assert.ok(states.every((s) => !s.includes('저장 여부를 확인하지 못했습니다')), JSON.stringify(states));
  } finally { await b.close(); }
}

for (const t of [test_tc_0166_save_network_error_shows_unknown_result_notice_in_korean, test_tc_0167_save_network_error_keeps_typed_roster_and_save_button_enabled, test_tc_0168_save_http_200_shows_success_and_never_the_unknown_notice]) {
  console.log('  run  chalk/test/manage-roster-save-network.browser.mjs#' + t.name);
  await t();
  console.log('  ok  ' + t.name);
}
