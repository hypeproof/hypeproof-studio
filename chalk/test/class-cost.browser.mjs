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
const FAILED = '이 수업의 AI 비용을 불러오지 못했습니다. 새로고침해 주세요.';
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
console.log('class-cost.browser: 10 cases pass');
