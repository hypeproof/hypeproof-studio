// #2454 — REQ-0186..0188: no Chalk page scrolls sideways at a 320px viewport, and /console's body container stays inside it.
// Measured on the REAL served pages in headless Chromium (CDP) after the page has drawn. The measure has no tolerance:
// scrollWidth 324 fails, 320 passes. Every page is checked on its own; a failing page does not skip the rest.
// Without a browser this prints NOT RUN; with FOCUS_REQUIRE_BROWSER=1 (the gate) a missing browser fails.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { TEST_CONNECT_SECRET, sessionCookie } from './harness/connect.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';

const FILE = 'chalk/test/page-overflow-320-cases.browser.mjs';
const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) throw new Error('page-overflow-320-cases.browser: no headless Chromium and FOCUS_REQUIRE_BROWSER=1');
  console.log('  NOT RUN  page-overflow-320-cases.browser (no headless Chromium)');
} else {
  const { default: app } = await import('../src/index.ts');
  const server = createServer(async (req, res) => {
    const r = await app.fetch(new Request('http://127.0.0.1' + req.url, { headers: { cookie: await sessionCookie('t') } }), { ENVIRONMENT: 'test', HPS_CHALK_CONNECT_SECRET: TEST_CONNECT_SECRET });
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const b = await launch(bin);
  const ev = (js) => b.evaluate(`(() => { ${js} })()`);
  async function until(js, what) {
    for (let i = 0; i < 200; i++) { if (await ev(js).catch(() => false)) return; await new Promise((r) => setTimeout(r, 25)); }
    throw new Error('timed out waiting for ' + what);
  }

  const WIDTH = 320;
  async function open(path) {
    await b.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: 800, deviceScaleFactor: 1, mobile: false });
    await b.send('Page.navigate', { url: origin + path });
    await until(`return location.pathname===${JSON.stringify(path)} && document.readyState==='complete' && document.body && document.body.children.length>0`, path + ' to load');
    // Let late Service answers and error notices draw before measuring.
    await new Promise((r) => setTimeout(r, 400));
  }
  async function overflowOf(path) {
    await open(path);
    return ev(`return {viewport:innerWidth,scrollWidth:document.scrollingElement.scrollWidth}`);
  }
  // Check every page; collect failures so one bad page does not hide the others.
  async function assertPages(paths) {
    const bad = [];
    for (const p of paths) {
      const m = await overflowOf(p);
      if (m.viewport !== WIDTH) bad.push(`${p}: viewport is ${m.viewport}, not ${WIDTH}`);
      else if (m.scrollWidth > WIDTH) bad.push(`${p}: scrollWidth ${m.scrollWidth}px exceeds ${WIDTH}px`);
    }
    assert.deepEqual(bad, [], bad.join('; '));
  }

  // Scenario: the measure has no tolerance — a 324px element fails and a 320px element passes.
  async function test_tc_0199_measure_fails_324_and_passes_320() {
    await b.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: 800, deviceScaleFactor: 1, mobile: false });
    await b.send('Page.navigate', { url: origin + '/health' });
    await until(`return document.readyState==='complete'`, '/health');
    await ev(`document.body.innerHTML='<div id="w" style="width:324px;height:10px"></div>';return 0`);
    const wide = await ev(`return document.scrollingElement.scrollWidth`);
    assert.equal(wide, 324);
    assert.ok(wide > WIDTH, '324px must fail');
    await ev(`document.getElementById('w').style.width='320px';return 0`);
    const fit = await ev(`return document.scrollingElement.scrollWidth`);
    assert.equal(fit, 320);
    assert.ok(fit <= WIDTH, '320px must pass');
  }
  // Scenario: /console opened at 320px does not scroll sideways.
  async function test_tc_0200_console_scroll_width_within_320() { await assertPages(['/console']); }
  // Scenario: /start, /issuer and /board each open at 320px without sideways scrolling.
  async function test_tc_0201_start_issuer_board_scroll_width_within_320() { await assertPages(['/start', '/issuer', '/board']); }
  // Scenario: the other five pages each open at 320px without sideways scrolling.
  async function test_tc_0202_authoring_manage_budgets_sharing_learn_scroll_width_within_320() { await assertPages(['/authoring', '/manage', '/budgets', '/sharing', '/learn']); }
  // Scenario: /console's .wrap container ends inside the 320px viewport.
  async function test_tc_0203_console_wrap_right_edge_within_320() {
    await open('/console');
    const m = await ev(`const w=document.querySelector('.wrap');return w?{right:w.getBoundingClientRect().right}:null`);
    assert.ok(m, '/console has a .wrap container');
    assert.ok(m.right <= WIDTH, `.wrap right edge ${m.right}px exceeds ${WIDTH}px`);
  }

  try {
    let ran = 0;
    for (const t of [test_tc_0199_measure_fails_324_and_passes_320, test_tc_0200_console_scroll_width_within_320, test_tc_0201_start_issuer_board_scroll_width_within_320, test_tc_0202_authoring_manage_budgets_sharing_learn_scroll_width_within_320, test_tc_0203_console_wrap_right_edge_within_320]) {
      console.log(`  run  ${FILE}#${t.name}`);
      await t();
      console.log(`  ok  ${t.name}`);
      ran++;
    }
    console.log(`PASS page-overflow-320-cases.browser: ${ran} checks`);
  } finally {
    await b.close?.();
    server.close();
  }
}
