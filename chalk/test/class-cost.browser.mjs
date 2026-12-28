// /budgets, the line about what the class has cost: the REAL served page in headless Chromium with a scripted fetch standing
// in for the Service. The line is independent of the budgets below it, and a Service without this read shows no line.
// Without a browser this prints NOT RUN; with FOCUS_REQUIRE_BROWSER=1 (CI) a missing browser fails.
import assert from 'node:assert/strict';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) { console.error('class-cost.browser: no headless Chromium and FOCUS_REQUIRE_BROWSER=1'); process.exit(1); }
  console.log('  NOT RUN  class-cost.browser (no headless Chromium)');
  process.exit(0);
}
const { default: app } = await import('../src/index.ts');
const raw = await (await app.fetch(new Request('https://chalk.test/budgets'), { ENVIRONMENT: 'test' })).text();
const page = raw.replace(/<head\b[^>]*>/i.test(raw) ? /<head\b[^>]*>/i : /<html\b[^>]*>/i, (m) => m + '<script>window.fetch = async () => new Response("{}");</script>');

const CLASS = 'class-20270124-1a2b3c4d';
/** Opens the class and returns the line. `cost` is [status, body] or 'network'; `budgets` the status of the read below it. */
async function read({ cohort = CLASS, cost = 'network', budgets = 200 }) {
  const b = await launch(bin);
  try {
    await b.load(page, { width: 390, height: 800 });
    await b.evaluate(`(() => {
      window.__asked = 0;
      const cost = ${JSON.stringify(cost)};
      window.fetch = async (path) => {
        if (!path.endsWith('/class-cost')) return new Response(JSON.stringify({ as_of: 0, forecast: { reason: '' }, seats: [], budgets: [] }), { status: ${budgets} });
        window.__asked++;
        if (cost === 'network') throw new TypeError('Failed to fetch');
        return new Response(JSON.stringify(cost[1]), { status: cost[0] });
      };
      Object.defineProperty(globalThis, 'chalkConnection', { configurable: true, value: { current: { connected: true }, onChange() {} } });
      document.getElementById('cohort').value = ${JSON.stringify(cohort)};
      document.getElementById('connect').requestSubmit();
    })()`);
    await new Promise((r) => setTimeout(r, 300));
    return await b.evaluate(`(() => { const p = document.getElementById('class-cost'); return { asked: window.__asked, line: p.hidden ? null : p.textContent, wide: document.documentElement.scrollWidth > innerWidth }; })()`);
  } finally { await b.close(); }
}
const view = (extra) => [200, { schema: 'hps-class-cost/1', spent_usd: 42.104, unpriced_calls: 0, warn_at_usd: 100, warning: false, stops_class: false, ...extra }];
const COST = '이 수업이 지금까지 쓴 AI 비용은 ';
const FAILED = '이 수업의 AI 비용을 불러오지 못했습니다. ‘다시 불러오기’를 눌러 주세요.';
for (const [name, input, line] of [
  ['the amount', { cost: view() }, COST + 'US$42.10입니다.'],
  ['also when the budgets below cannot be read', { cost: view(), budgets: 500 }, COST + 'US$42.10입니다.'],
  ['calls without a known price are named', { cost: view({ unpriced_calls: 12 }) }, COST + 'US$42.10입니다. 가격을 모르는 AI 호출 12건은 빠져 있어 실제로는 더 큽니다.'],
  ['above the warning', { cost: view({ spent_usd: 101, warning: true }) }, COST + 'US$101.00입니다. US$100를 넘었습니다. 이 알림 때문에 수업이 멈추지는 않습니다.'],
  ['no line when this instructor key or this Service does not offer it (401)', { cost: [401, {}] }, null],
  ['no line when the class has no opening (404)', { cost: [404, {}] }, null],
  ['a failed read says so', { cost: 'network' }, FAILED],
  ['a server fault says so', { cost: [500, {}] }, FAILED],
  ['an answer without an amount says so', { cost: [200, {}] }, FAILED],
]) {
  assert.deepEqual(await read(input), { asked: 1, line, wide: false }, name);
  console.log('  ok  ' + name);
}
assert.deepEqual(await read({ cohort: 'cohort-one', cost: view() }), { asked: 0, line: null, wide: false }, 'an ordinary cohort is not asked about');

/** Opens the class with a /class-cost that fails (500) until `window.__fixed` is set, budgets fine; returns the state, then after pressing 다시 불러오기. */
async function failThenReload() {
  const b = await launch(bin);
  try {
    await b.load(page, { width: 390, height: 800 });
    await b.evaluate(`(() => {
      window.__fixed = false;
      window.fetch = async (path) => {
        if (!path.endsWith('/class-cost')) return new Response(JSON.stringify({ as_of: 0, forecast: { reason: '' }, seats: [], budgets: [] }), { status: 200 });
        return window.__fixed
          ? new Response(JSON.stringify({ spent_usd: 42.104, unpriced_calls: 0, warn_at_usd: 100, warning: false }), { status: 200 })
          : new Response('{}', { status: 500 });
      };
      Object.defineProperty(globalThis, 'chalkConnection', { configurable: true, value: { current: { connected: true }, onChange() {} } });
      document.getElementById('cohort').value = ${JSON.stringify(CLASS)};
      document.getElementById('connect').requestSubmit();
    })()`);
    await new Promise((r) => setTimeout(r, 300));
    const snap = `(() => { const p = document.getElementById('class-cost'); return { line: p.hidden ? null : p.textContent, reloadHidden: document.getElementById('reload').hidden }; })()`;
    const before = await b.evaluate(snap);
    await b.evaluate(`(() => { window.__fixed = true; document.getElementById('reload').click(); })()`);
    await new Promise((r) => setTimeout(r, 300));
    return { before, after: await b.evaluate(snap) };
  } finally { await b.close(); }
}

// TC-0368
async function test_tc_0368_class_cost_500_points_to_reload_button() {
  const { before, after } = await failThenReload();
  assert.equal(before.line, FAILED);
  assert.ok(before.line.includes('다시 불러오기') && !before.line.includes('새로고침해 주세요'));
  assert.equal(before.reloadHidden, false, 'the button the line names is visible although the budgets loaded');
  assert.equal(after.line, COST + 'US$42.10입니다.', 'pressing it reloads the cost line');
  assert.equal(after.reloadHidden, true, 'and the button goes away once everything is read');
}
// TC-0369
async function test_tc_0369_class_cost_404_stays_hidden_without_message() {
  for (const status of [404, 403, 401]) {
    const got = await read({ cost: [status, {}] });
    assert.deepEqual(got, { asked: 1, line: null, wide: false }, 'status ' + status);
  }
}
for (const t of [test_tc_0368_class_cost_500_points_to_reload_button, test_tc_0369_class_cost_404_stays_hidden_without_message]) {
  console.log('  run  chalk/test/class-cost.browser.mjs#' + t.name);
  await t();
  console.log('  ok  ' + t.name);
}
console.log('class-cost.browser: 10 cases pass');
