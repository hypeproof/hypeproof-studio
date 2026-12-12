// Real /manage controls and native localStorage in Chromium. Only the Lab/Service
// boundary and a reversible removeItem failure are synthetic; no credentials.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) throw Error('instructor-names-clear: Chromium required');
  console.log('NOT RUN instructor-names-clear (no headless Chromium)');
  process.exit(0);
}
const { default: app } = await import('../src/index.ts');
const response = await app.fetch(new Request('https://chalk.test/manage'), { ENVIRONMENT: 'test' });
assert.equal(response.status, 200);
const served = await response.text();
const keyA = 'chalk.learner-names.v1.synthetic-class-a';
const keyB = 'chalk.learner-names.v1.synthetic-class-b';
const success = '이 기기에 저장한 이 코호트의 이름을 지웠습니다.';
const shim = String.raw`<script>(() => {
  window.__errors = []; window.__removeCalls = []; window.__denyRemove = false;
  addEventListener('error', e => window.__errors.push(e.message));
  addEventListener('unhandledrejection', e => window.__errors.push(String(e.reason)));
  const remove = Storage.prototype.removeItem;
  Storage.prototype.removeItem = function(key) {
    if (this === localStorage && key.startsWith('chalk.learner-names.v1.')) {
      window.__removeCalls.push(key);
      if (window.__denyRemove) throw new DOMException('Synthetic storage denial', 'SecurityError');
    }
    return remove.call(this, key);
  };
  const json = (body, status = 200) => new Response(JSON.stringify(body), {
    status, headers: { 'content-type': 'application/json' }
  });
  window.fetch = async url => {
    const path = String(url);
    if (path === '/connect/status') return json({ connected: true, configured: true,
      expires_at: Date.now() + 3600000, member: { name: '합성 강사' } });
    if (path === '/studio/latest-release') return json({ version: null });
    const match = path.match(/^\/admin\/cohorts\/synthetic-class-([ab])\//);
    if (match) {
      const suffix = match[1], run = 'synthetic-run-' + suffix;
      if (path.includes('/board?')) return json({ now: Date.now(), session: { session_id: run },
        roster: { rendered: 1 }, seats: [{ user_id: 'synthetic-student-' + suffix,
          state: 'ok', idle_ms: 60000, calls_in_session: 3, failures_in_session: 0,
          heartbeat: 'alive', client_version: '2026.1111.0-rc.1' }] });
      if (path.endsWith('/classroom/runs/' + run + '/status')) return json({
        now: Date.now(), viewer: 'synthetic-instructor',
        run: { class_run_id: run, roster_revision: 1, lesson: null, flags: { ops_observe: true } },
        counts: { total: 1, runtime_ready: 1 }, incidents: [], actions: [],
        seats: [{ seat_id: 'synthetic-seat-' + suffix, student_id: 'synthetic-student-' + suffix,
          attention: 'ok', signal: 'fresh', runtime: { status: 'running' } }],
        instructors: { viewer_role: 'owner', list: [{ instructor_id: 'synthetic-instructor', role: 'owner' }] }
      });
      if (path.includes('/classroom/shares')) return json({ shares: [], limit: 20,
        has_more: false, recipient_id: 'synthetic-instructor' });
    }
    return json({}, 404);
  };
})();</script>`;
const html = served.replace('<head>', '<head>' + shim);
const server = createServer((req, res) => {
  if (req.url !== '/manage') { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(html);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}/manage`;
const element = selector => `document.querySelector(${JSON.stringify(selector)})`;
const words = (b, selector) => b.evaluate(`${element(selector)}.innerText`);
const stored = (b, key) => b.evaluate(`localStorage.getItem(${JSON.stringify(key)})`);
async function until(b, expression) {
  for (let i = 0; i < 160; i++) {
    if (await b.evaluate(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw Error('Timed out: ' + expression);
}
async function visible(b, selector) {
  assert.ok(await b.evaluate(`(() => {
    const e = ${element(selector)};
    if (!e || !e.checkVisibility()) return false;
    const r = e.getBoundingClientRect(), s = getComputedStyle(e);
    return r.width > 8 && r.height > 8 && s.clipPath === 'none' && s.clip === 'auto';
  })()`), selector + ' is visibly rendered, not only screen-reader text');
}
async function click(b, selector) {
  await visible(b, selector);
  const point = await b.evaluate(`(() => {
    const e = ${element(selector)}; e.scrollIntoView({ block: 'center' });
    const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  })()`);
  for (const type of ['mousePressed', 'mouseReleased']) {
    await b.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
  }
}
async function fill(b, selector, text) {
  await click(b, selector);
  await b.evaluate(`${element(selector)}.select()`);
  await b.send('Input.insertText', { text });
}
async function connect(b, suffix) {
  if (await b.evaluate(`${element('#connect')}.hidden`)) await click(b, '#conn-edit');
  await fill(b, '#cohort', 'synthetic-class-' + suffix);
  await click(b, '#connect-go');
  await until(b, `${element('#status')}.textContent === '연결됨 · 10초마다 갱신'
    && !!document.querySelector('#ops-rows [data-seat="synthetic-seat-${suffix}"]')`);
  if (!await b.evaluate(`${element('#ops-names')}.open`)) await click(b, '#ops-names-sum');
}
async function save(b, suffix, name) {
  await fill(b, '#ops-names-text', 'handle,name\nsynthetic-student-' + suffix + ',' + name);
  await click(b, '#ops-names-save');
  assert.match(await words(b, '#ops-names-state'), /이 기기에 저장했습니다/);
  await visible(b, '#ops-rows .who-name');
  assert.equal(await words(b, '#ops-rows .who-name'), name);
  assert.equal(await words(b, '#ops-names-sum'), '수강생 이름 (이 기기에만 저장) · 1명 · 이번 수업 명단 중 1명');
  assert.deepEqual(JSON.parse(await stored(b, 'chalk.learner-names.v1.synthetic-class-' + suffix)), {
    ['synthetic-student-' + suffix]: name,
  });
}
async function setup() {
  const b = await launch(bin);
  try {
    await b.send('Network.enable');
    await b.send('Network.setBlockedURLs', { urls: ['https://*'] });
    await b.send('Emulation.setDeviceMetricsOverride', { width: 1420, height: 900, deviceScaleFactor: 1, mobile: false });
    await b.send('Page.navigate', { url });
    // The real shared panel receives a completed Lab login at its HTTP boundary.
    await until(b, `document.querySelector('[data-chalk-connect]')?.dataset.state === 'connected'`);
    assert.match(await words(b, '[data-chalk-connect]'), /Lab 로그인으로 연결됨/);
    await connect(b, 'b');
    await save(b, 'b', '연습학생나');
    await connect(b, 'a');
    await save(b, 'a', '연습학생가');
    return b;
  } catch (error) { await b.close(); throw error; }
}
async function failClear(b) {
  const summary = await words(b, '#ops-names-sum');
  const before = await stored(b, keyA);
  await b.evaluate('window.__denyRemove = true');
  await click(b, '#ops-names-clear');
  await visible(b, '#ops-names-state');
  const notice = await words(b, '#ops-names-state');
  assert.match(notice, /지우지 못|삭제.*실패/);
  assert.match(notice, /브라우저.*저장소.*설정.*확인/);
  assert.match(notice, /다시.*(눌러|시도)|재시도/);
  assert.ok(!notice.includes(success));
  assert.doesNotMatch(notice, /지웠습니다|삭제했습니다|삭제 성공/);
  await visible(b, '#ops-rows .who-name');
  assert.equal(await words(b, '#ops-rows .who-name'), '연습학생가');
  assert.equal(await words(b, '#ops-names-sum'), summary);
  assert.equal(await stored(b, keyA), before);
  assert.deepEqual(await b.evaluate('window.__removeCalls'), [keyA]);
  assert.deepEqual(await b.evaluate('window.__errors'), []);
}
// After the real delete action, identifiers and a long version must coexist on
// phone cards without clipping, overlapping cells, or increasing the card height.
async function assertPhoneCard(b) {
  await b.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 900, deviceScaleFactor: 1, mobile: false });
  await until(b, `innerWidth === 390 && getComputedStyle(document.querySelector('#ops-rows .ops-seat')).display === 'grid'`);
  await visible(b, '#ops-rows .c-seat .who');
  await visible(b, '#ops-rows .c-ver');
  assert.equal(await words(b, '#ops-rows .c-seat .who'), 'synthetic-student-a');
  assert.equal(await words(b, '#ops-rows .ver-num'), '2026.1111.0-rc.1');
  const layout = await b.evaluate(`(() => {
    const row = document.querySelector('#ops-rows .ops-seat'), rect = row.getBoundingClientRect();
    const version = row.querySelector('.c-ver'), seat = row.querySelector('.c-seat');
    const vr = version.getBoundingClientRect(), sr = seat.getBoundingClientRect();
    const cells = [...row.children].map(e => e.getBoundingClientRect()).filter(r => r.width > 0 && r.height > 0);
    const inside = (r, bounds) => r.left >= bounds.left - 1 && r.right <= bounds.right + 1
      && r.top >= bounds.top - 1 && r.bottom <= bounds.bottom + 1;
    const overlap = cells.some((a, i) => cells.slice(i + 1).some(b =>
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
      Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1));
    const textFits = [seat.querySelector('.who'), version.querySelector('.ver-num')].every(e => {
      const range = document.createRange(); range.selectNodeContents(e);
      return [...range.getClientRects()].every(r => inside(r, e.closest('td').getBoundingClientRect()));
    });
    version.style.display = 'none';
    const withoutVersion = row.getBoundingClientRect().height;
    version.style.display = '';
    return { height: rect.height, withoutVersion, overlap, textFits,
      contained: cells.every(r => inside(r, rect)), sameLine: Math.abs(vr.top - sr.top) <= 2 && vr.left >= sr.right,
      label: getComputedStyle(version, '::before').content,
      overflow: document.documentElement.scrollWidth > innerWidth + 1 };
  })()`);
  assert.ok(layout.label.includes('버전'), 'phone version has its visible label');
  assert.ok(layout.sameLine && layout.contained && layout.textFits && !layout.overlap && !layout.overflow,
    'phone identifier and version remain readable: ' + JSON.stringify(layout));
  assert.ok(layout.height <= layout.withoutVersion + 0.5,
    'version must not grow the phone card: ' + JSON.stringify(layout));
  await b.send('Emulation.setDeviceMetricsOverride', { width: 1420, height: 900, deviceScaleFactor: 1, mobile: false });
  await until(b, 'innerWidth === 1420');
}
async function assertCleared(b, attempts) {
  await visible(b, '#ops-names-state');
  assert.equal(await words(b, '#ops-names-state'), success);
  assert.equal(await stored(b, keyA), null);
  assert.deepEqual(JSON.parse(await stored(b, keyB)), { 'synthetic-student-b': '연습학생나' });
  assert.equal(await b.evaluate(`${element('#ops-rows .who-name')} === null`), true);
  await visible(b, '#ops-rows .c-seat .who');
  assert.equal(await words(b, '#ops-rows .c-seat .who'), 'synthetic-student-a');
  assert.doesNotMatch(await words(b, '#ops-rows'), /연습학생가/);
  assert.equal(await words(b, '#ops-names-sum'), '수강생 이름 (이 기기에만 저장)');
  assert.deepEqual(await b.evaluate('window.__removeCalls'), Array(attempts).fill(keyA));
  assert.deepEqual(await b.evaluate('window.__errors'), []);
  await assertPhoneCard(b);
  // Reconnecting also proves the other cohort's existing data is still usable.
  await connect(b, 'b');
  await visible(b, '#ops-rows .who-name');
  assert.equal(await words(b, '#ops-rows .who-name'), '연습학생나');
  assert.equal(await words(b, '#ops-names-sum'), '수강생 이름 (이 기기에만 저장) · 1명 · 이번 수업 명단 중 1명');
}

async function test_tc_0160_failed_clear_keeps_names_and_count_with_korean_retry_notice() {
  const b = await setup();
  try { await failClear(b); } finally { await b.close(); }
}
async function test_tc_0161_success_clears_only_current_cohort_and_shows_student_id() {
  const b = await setup();
  try {
    await click(b, '#ops-names-clear');
    await assertCleared(b, 1);
  } finally { await b.close(); }
}
async function test_tc_0162_retry_after_storage_recovers_clears_current_cohort() {
  const b = await setup();
  try {
    await failClear(b);
    await b.evaluate('window.__denyRemove = false');
    await click(b, '#ops-names-clear');
    await assertCleared(b, 2);
  } finally { await b.close(); }
}
try {
  for (const scenario of [
    test_tc_0160_failed_clear_keeps_names_and_count_with_korean_retry_notice,
    test_tc_0161_success_clears_only_current_cohort_and_shows_student_id,
    test_tc_0162_retry_after_storage_recovers_clears_current_cohort,
  ]) await test(scenario.name, scenario);
} finally {
  await new Promise(resolve => server.close(resolve));
}
