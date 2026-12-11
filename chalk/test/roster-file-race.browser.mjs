import assert from 'node:assert/strict';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) throw new Error('roster-file-race: Chromium required');
  console.log('NOT RUN roster-file-race: no Chromium');
  process.exit(0);
}
const { default: app } = await import('../src/index.ts');
const response = await app.fetch(new Request('https://chalk.test/console'), { ENVIRONMENT: 'test' });
assert.equal(response.status, 200);
const served = await response.text();
// Mock the Lab connection and Service boundary; run the actual served page and its event handlers.
// Only File.arrayBuffer completion is held, so file selection, decoding and preview stay on the UI path.
const shim = `<script>
const json = body => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
window.__appends = []; window.__reads = {}; window.__errors = [];
addEventListener('error', event => window.__errors.push(event.message));
addEventListener('unhandledrejection', event => window.__errors.push(String(event.reason)));
const nativeArrayBuffer = File.prototype.arrayBuffer;
File.prototype.arrayBuffer = function () {
  const bytes = nativeArrayBuffer.call(this);
  return new Promise((resolve, reject) => {
    window.__reads[this.name] = {
      resolve: async () => resolve(await bytes),
      reject: () => reject(new Error('synthetic read failure')),
    };
  });
};
const scope = { cohort: 'synthetic-class', profiles: ['synthetic-track'], can_start_session: true, max_session_hours: 4 };
window.fetch = async (url, opts = {}) => {
  const path = String(url);
  if (path.startsWith('/connect/status')) return json({ connected: true, configured: true,
    member: { name: '합성 강사' }, expires_at: new Date(Date.now() + 3600000).toISOString(), scopes: [scope] });
  if (path === '/workshop/boa-tokens') return json({ targets: [] });
  if (path === '/admin/cohorts/synthetic-class/state') return json({ session: null, paused: false,
    roster_size: 1, scope, profiles: [{ id: 'synthetic-track', display_name: '합성 수업' }] });
  if (path === '/admin/cohorts/synthetic-class/roster/append' && opts.method === 'POST') {
    const body = JSON.parse(opts.body); window.__appends.push(body);
    return json({ ok: true, size: 1 + body.users.length, added: body.users });
  }
  window.__errors.push('Unexpected request: ' + (opts.method || 'GET') + ' ' + path);
  return new Response('{}', { status: 404 });
};
</script>`;
const html = served.replace('<head>', '<head>' + shim);
const q = selector => `document.querySelector(${JSON.stringify('fieldset.roster-import ' + selector)})`;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(b, expression) {
  for (let i = 0; i < 160; i++) {
    if (await b.evaluate(expression)) return;
    await pause(25);
  }
  throw new Error('Timed out: ' + expression);
}
async function setup() {
  const b = await launch(bin);
  try {
    await b.load(html, { width: 1280, height: 900 });
    await until(b, "window.chalkConnection?.current?.connected === true && !!document.querySelector('fieldset.roster-import')");
    await b.evaluate("document.querySelector('#load').click(); 0");
    await until(b, `!!${q('input[type=file]')}`);
    assert.match(await b.evaluate("document.querySelector('fieldset.roster-import legend').textContent"), /명단 가져오기 \(CSV\) — synthetic-class/);
    return b;
  } catch (error) { await b.close(); throw error; }
}
async function selectFile(b, name, csv) {
  await b.evaluate(`(() => {
    const files = new DataTransfer();
    files.items.add(new File([${JSON.stringify(csv)}], ${JSON.stringify(name)}, { type: 'text/csv' }));
    const input = ${q('input[type=file]')}; input.files = files.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await until(b, `!!window.__reads[${JSON.stringify(name)}]`);
}
async function settle(b, name, outcome = 'resolve') {
  // Await native bytes and a task turn so assertions also catch stale handlers which run after settlement.
  const result = await b.send('Runtime.evaluate', {
    expression: `(async () => {
      await window.__reads[${JSON.stringify(name)}].${outcome}();
      await new Promise(resolve => setTimeout(resolve, 0));
    })()`, awaitPromise: true, returnByValue: true,
  });
  assert.equal(result.exceptionDetails, undefined);
}
async function assertPreview(b, handle) {
  assert.equal(await b.evaluate(`${q('textarea')}.value`), 'handle\n' + handle);
  assert.equal(await b.evaluate(`${q('[data-ri-preview-area]')}.hidden`), false);
  assert.ok(await b.evaluate(`${q('[data-ri-summary]')}.getClientRects().length > 0`));
  assert.equal(await b.evaluate(`${q('[data-ri-summary]')}.textContent`), '정상 1 · 확인 필요 0');
  assert.deepEqual(await b.evaluate("[...document.querySelectorAll('fieldset.roster-import .ri-table tbody .ri-handle')].map(el => el.textContent)"), [handle]);
  assert.equal(await b.evaluate(`${q('[data-ri-error]')}.textContent`), '');
  assert.deepEqual(await b.evaluate('window.__errors'), []);
}
async function confirmAndSend(b, handle) {
  assert.deepEqual(await b.evaluate('window.__appends'), [], 'preview never registers participants');
  if (!await b.evaluate(`${q('[data-ri-confirm]')}.checked`)) {
    assert.equal(await b.evaluate(`${q('[data-ri-send]')}.disabled`), true);
    await b.evaluate(`${q('[data-ri-confirm]')}.click(); 0`);
  }
  assert.equal(await b.evaluate(`${q('[data-ri-send]')}.disabled`), false);
  await b.evaluate(`${q('[data-ri-send]')}.click(); 0`);
  await until(b, `${q('[data-ri-results-area]')}.hidden === false`);
  assert.deepEqual(await b.evaluate('window.__appends'), [{ users: [handle] }]);
  assert.equal(await b.evaluate(`${q('[data-ri-count]')}.innerText`), '추가됨 1 · 이미 있음 0 · 실패 0');
  assert.match(await b.evaluate(`${q('[data-ri-results]')}.innerText`), new RegExp('추가됨 · ' + handle));
  assert.deepEqual(await b.evaluate('window.__errors'), []);
}

async function test_tc_0121_last_selected_file_wins_when_reads_finish_backwards() {
  const b = await setup();
  try {
    await selectFile(b, 'a.csv', 'handle\nsynthetic-a');
    await selectFile(b, 'b.csv', 'handle\nsynthetic-b');
    await settle(b, 'b.csv');
    await assertPreview(b, 'synthetic-b');
    await settle(b, 'a.csv');
    await assertPreview(b, 'synthetic-b');
    await confirmAndSend(b, 'synthetic-b');
  } finally { await b.close(); }
}
async function test_tc_0122_pasted_preview_survives_pending_file_read() {
  const b = await setup();
  try {
    await selectFile(b, 'a.csv', 'handle\nsynthetic-a');
    await b.evaluate(`${q('textarea')}.focus(); 0`);
    // Browser text insertion follows the editable control's native input event path (also used by paste).
    await b.send('Input.insertText', { text: 'handle\nsynthetic-c' });
    await b.evaluate(`${q('[data-ri-preview]')}.click(); 0`);
    await assertPreview(b, 'synthetic-c');
    await settle(b, 'a.csv');
    await assertPreview(b, 'synthetic-c');
    await confirmAndSend(b, 'synthetic-c');
  } finally { await b.close(); }
}
async function test_tc_0123_stale_file_failure_preserves_new_preview_and_confirmation() {
  const b = await setup();
  try {
    await selectFile(b, 'a.csv', 'handle\nsynthetic-a');
    await selectFile(b, 'b.csv', 'handle\nsynthetic-b');
    await settle(b, 'b.csv');
    await assertPreview(b, 'synthetic-b');
    await b.evaluate(`${q('[data-ri-confirm]')}.click(); 0`);
    await settle(b, 'a.csv', 'reject');
    await assertPreview(b, 'synthetic-b');
    assert.equal(await b.evaluate(`${q('[data-ri-confirm]')}.checked`), true);
    await confirmAndSend(b, 'synthetic-b');
  } finally { await b.close(); }
}
async function test_tc_0124_current_file_failure_shows_korean_error_and_sends_nothing() {
  const b = await setup();
  try {
    await selectFile(b, 'a.csv', 'handle\nsynthetic-a');
    await settle(b, 'a.csv', 'reject');
    assert.equal(await b.evaluate(`${q('[data-ri-error]')}.innerText`), '파일을 읽지 못했어요. 아무것도 보내지 않았어요.');
    assert.ok(await b.evaluate(`${q('[data-ri-error] .err')}.getClientRects().length > 0`));
    assert.equal(await b.evaluate(`${q('[data-ri-preview-area]')}.hidden`), true);
    assert.equal(await b.evaluate(`${q('[data-ri-send]')}.disabled`), true);
    await b.evaluate(`${q('[data-ri-send]')}.click(); 0`);
    assert.deepEqual(await b.evaluate('window.__appends'), []);
    assert.deepEqual(await b.evaluate('window.__errors'), []);
    // Selecting another file is a retry through the same visible input, and clears the current error.
    await selectFile(b, 'b.csv', 'handle\nsynthetic-b');
    await settle(b, 'b.csv');
    await assertPreview(b, 'synthetic-b');
    await confirmAndSend(b, 'synthetic-b');
  } finally { await b.close(); }
}
for (const test of [
  test_tc_0121_last_selected_file_wins_when_reads_finish_backwards,
  test_tc_0122_pasted_preview_survives_pending_file_read,
  test_tc_0123_stale_file_failure_preserves_new_preview_and_confirmation,
  test_tc_0124_current_file_failure_shows_korean_error_and_sends_nothing,
]) {
  await test();
  console.log('ok ' + test.name);
}
