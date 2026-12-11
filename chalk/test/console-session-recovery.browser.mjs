import assert from 'node:assert/strict';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) throw new Error('Chromium required');
  console.log('NOT RUN console-session-recovery: no Chromium');
  process.exit(0);
}
const { default: app } = await import('../src/index.ts');
const served = await (await app.fetch(new Request('https://chalk.test/console'), { ENVIRONMENT: 'test' })).text();
const shim = `<script>
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
window.__calls = []; window.__alerts = []; window.__confirms = []; window.__mode = 'ok'; window.__live = false;
window.alert = message => window.__alerts.push(message);
window.confirm = message => (window.__confirms.push(message), true);
const scope = { cohort: 'synthetic-class', profiles: ['track'], can_start_session: true, max_session_hours: 4 };
window.fetch = async (url, opts = {}) => {
  const path = String(url), method = opts.method || 'GET'; window.__calls.push(method + ' ' + path);
  if (path.startsWith('/connect/status')) return json({ connected: true, configured: true, member: { name: '강사' }, expires_at: new Date(Date.now() + 3600000).toISOString(), scopes: [scope] });
  if (path === '/workshop/boa-tokens') return json({ targets: [] });
  if (path.endsWith('/state')) return json({ session: window.__live ? { profile_id: 'track', ends_at: new Date(Date.now() + 3600000).toISOString() } : null, paused: false, roster_size: 0, scope, profiles: [{ id: 'track', display_name: '합성 수업' }] });
  if (path.endsWith('/session')) {
    if (window.__mode === 'drop') throw new TypeError('Failed to fetch');
    if (window.__mode === 'reject') return json({ error: 'can_start_session' }, 403);
    if (window.__mode === 'body') return new Response(new ReadableStream({ start(controller) { controller.error(new Error('connection lost')); } }), { status: 200 });
    window.__live = method === 'POST'; return json({ ok: true });
  }
  return json({}, 404);
};
</script>`;
const html = served.replace('<head>', '<head>' + shim);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(b, expression) {
  for (let i = 0; i < 160; i++) { if (await b.evaluate(expression)) return; await pause(50); }
  throw new Error('Timed out: ' + expression);
}
async function setup(live, mode) {
  const b = await launch(bin);
  await b.load(html, { width: 1280, height: 900 });
  await b.evaluate(`window.__live = ${live}; window.__mode = '${mode}'; 0`);
  await until(b, 'window.chalkConnection?.current?.connected === true');
  await b.evaluate("document.querySelector('#load').click(); 0");
  await until(b, `!!document.querySelector('${live ? '[data-close]' : '[data-open]'}')`);
  return b;
}
async function act(b, selector) {
  await b.evaluate(`document.querySelector('${selector}').click(); 0`);
  await until(b, 'window.__alerts.length > 0');
  return b.evaluate('window.__alerts[0]');
}
function uncertain(message) {
  assert.match(message, /변경.*확인하지 못/);
  assert.match(message, /현재 상태.*다시 불러.*확인/);
}

async function test_tc_0104_open_response_lost() {
  const b = await setup(false, 'drop');
  try { uncertain(await act(b, '[data-open]')); } finally { await b.close(); }
}
async function test_tc_0105_close_success_body_unreadable() {
  const b = await setup(true, 'body');
  try { uncertain(await act(b, '[data-close]')); assert.equal(await b.evaluate('window.__confirms.length'), 1); } finally { await b.close(); }
}
async function test_tc_0106_close_response_lost_is_not_retried() {
  const b = await setup(true, 'drop');
  try {
    uncertain(await act(b, '[data-close]'));
    await pause(300);
    assert.equal(await b.evaluate("window.__calls.filter(x => x === 'DELETE /admin/cohorts/synthetic-class/session').length"), 1);
    assert.equal(await b.evaluate('window.__confirms.length'), 1);
  } finally { await b.close(); }
}
async function test_tc_0107_open_explicit_permission_rejection() {
  const b = await setup(false, 'reject');
  try { assert.equal(await act(b, '[data-open]'), '이 연결에는 세션 시작 권한이 없어요. 운영진에게 알려주세요.'); } finally { await b.close(); }
}
async function test_tc_0108_close_success_reloads_closed_state() {
  const b = await setup(true, 'ok');
  const stateReads = "window.__calls.filter(x => x === 'GET /admin/cohorts/synthetic-class/state').length";
  try {
    // The page also loads once on its own when the connection is ready, so count from the click on.
    const before = await b.evaluate(stateReads);
    await b.evaluate("document.querySelector('[data-close]').click(); 0");
    await until(b, "!!document.querySelector('[data-open]')");
    await pause(300);
    assert.equal(await b.evaluate("window.__calls.filter(x => x === 'DELETE /admin/cohorts/synthetic-class/session').length"), 1);
    assert.equal(await b.evaluate(stateReads), before + 1);
    assert.deepEqual(await b.evaluate('window.__alerts'), []);
    assert.equal(await b.evaluate("document.querySelector('[data-close]') === null"), true);
    assert.equal(await b.evaluate('window.__confirms.length'), 1);
  } finally { await b.close(); }
}
for (const test of [test_tc_0104_open_response_lost, test_tc_0105_close_success_body_unreadable, test_tc_0106_close_response_lost_is_not_retried, test_tc_0107_open_explicit_permission_rejection, test_tc_0108_close_success_reloads_closed_state]) {
  await test(); console.log('ok ' + test.name);
}
