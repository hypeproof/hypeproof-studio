// #2454 — no Chalk page scrolls sideways at a 320px viewport (the page padding once measured 324px).
// Measured on the REAL served pages in headless Chromium (CDP): open the page at 320px and read the document's scrollWidth.
// 324 fails, 320 passes. Without a browser this prints NOT RUN; with FOCUS_REQUIRE_BROWSER=1 (the gate) a missing browser fails.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { TEST_CONNECT_SECRET, sessionCookie } from './harness/connect.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) throw new Error('page-overflow-320.browser: no headless Chromium and FOCUS_REQUIRE_BROWSER=1');
  console.log('  NOT RUN  page-overflow-320.browser (no headless Chromium)');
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
  // Open a page the way an instructor does (navigate to its URL) and measure the document's horizontal scroll width.
  async function scrollWidthAt320(path) {
    await b.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: 800, deviceScaleFactor: 1, mobile: false });
    await b.send('Page.navigate', { url: origin + path });
    await until(`return location.pathname===${JSON.stringify(path)} && document.readyState==='complete' && document.body && document.body.children.length>0`, path + ' to load');
    // Let late Service answers and error notices draw before measuring.
    await new Promise((r) => setTimeout(r, 400));
    return ev(`return {viewport:innerWidth,scrollWidth:document.scrollingElement.scrollWidth}`);
  }
  // Measure every page; collect failures so one page that scrolls sideways does not hide the others.
  async function assertPages(paths) {
    const bad = [];
    for (const p of paths) {
      const m = await scrollWidthAt320(p);
      if (m.viewport !== WIDTH) bad.push(`${p}: viewport is ${m.viewport}, not ${WIDTH}`);
      else if (m.scrollWidth > WIDTH) bad.push(`${p}: scrollWidth ${m.scrollWidth}px exceeds ${WIDTH}px (scrolls sideways by ${m.scrollWidth - WIDTH}px)`);
    }
    assert.deepEqual(bad, [], bad.join('; '));
  }
  const assertNoOverflow = (path) => assertPages([path]);

  // The measure itself: a 324px document is a failure and 320px passes, so a tolerance cannot hide the old bug.
  async function test_measure_rejects_324_and_accepts_320() {
    await b.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: 800, deviceScaleFactor: 1, mobile: false });
    await b.send('Page.navigate', { url: origin + '/health' });
    await until(`return document.readyState==='complete'`, '/health');
    await ev(`document.body.innerHTML='<div id="w" style="width:324px;height:10px"></div>';return 0`);
    assert.equal(await ev(`return document.scrollingElement.scrollWidth`), 324);
    assert.ok((await ev(`return document.scrollingElement.scrollWidth`)) > WIDTH, '324px must fail the <= 320 check');
    await ev(`document.getElementById('w').style.width='320px';return 0`);
    assert.ok((await ev(`return document.scrollingElement.scrollWidth`)) <= WIDTH, '320px must pass the <= 320 check');
  }

  // TC-0009
  async function test_tc_0009_first_page_console_has_no_horizontal_overflow_at_320() { await assertNoOverflow('/console'); }
  // TC-0010
  async function test_tc_0010_second_page_start_has_no_horizontal_overflow_at_320() { await assertNoOverflow('/start'); }
  // TC-0011
  async function test_tc_0011_third_page_issuer_has_no_horizontal_overflow_at_320() { await assertNoOverflow('/issuer'); }
  // TC-0012
  async function test_tc_0012_fourth_page_board_has_no_horizontal_overflow_at_320() { await assertNoOverflow('/board'); }
  // The remaining Chalk pages must not be skipped after the first ones pass.
  async function test_remaining_pages_have_no_horizontal_overflow_at_320() {
    for (const p of ['/authoring', '/manage', '/budgets', '/sharing', '/learn']) await assertNoOverflow(p);
  }

  // Scenario: the measure has no tolerance — a 324px element fails (exactly 324) and a 320px element passes (exactly 320).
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
  // Scenario: /start, /issuer and /board each open at 320px without sideways scrolling; every page that does is named.
  async function test_tc_0201_start_issuer_board_scroll_width_within_320() { await assertPages(['/start', '/issuer', '/board']); }
  // Scenario: the other five pages each open at 320px without sideways scrolling.
  async function test_tc_0202_authoring_manage_budgets_sharing_learn_scroll_width_within_320() { await assertPages(['/authoring', '/manage', '/budgets', '/sharing', '/learn']); }
  // Scenario: /console's .wrap container ends inside the 320px viewport.
  async function test_tc_0203_console_wrap_right_edge_within_320() {
    await scrollWidthAt320('/console');
    const m = await ev(`const w=document.querySelector('.wrap');return w?{right:w.getBoundingClientRect().right}:null`);
    assert.ok(m, '/console has a .wrap container');
    assert.ok(m.right <= WIDTH, `.wrap right edge ${m.right}px exceeds ${WIDTH}px`);
  }

  const menuLinks = () => ev(`return [...document.querySelectorAll('nav[aria-label="강사 메뉴"] a')].map(a=>({href:a.getAttribute('href'),text:a.textContent.trim()}))`);
  async function openStart() {
    await scrollWidthAt320('/start');
    return menuLinks();
  }

  // TC-0297
  async function test_tc_0297_start_menu_has_board_budgets_sharing_links_in_korean() {
    const links = await openStart();
    for (const href of ['/board', '/budgets', '/sharing']) {
      const found = links.filter((l) => l.href === href);
      assert.equal(found.length, 1, `${href} appears ${found.length} times in 강사 메뉴`);
      assert.match(found[0].text, /[가-힣]/, `${href} label "${found[0].text}" is Korean`);
    }
  }
  // TC-0298
  async function test_tc_0298_start_menu_link_order() {
    const links = await openStart();
    assert.deepEqual(links.map((l) => l.href), ['/authoring', '/console', '/manage', '/issuer', '/board', '/budgets', '/sharing']);
  }
  // TC-0299
  async function test_tc_0299_start_scroll_width_within_320_with_seven_links() {
    const links = await openStart();
    assert.equal(links.length, 7);
    const m = await ev(`return {viewport:innerWidth,scrollWidth:document.scrollingElement.scrollWidth}`);
    assert.equal(m.viewport, WIDTH);
    assert.ok(m.scrollWidth <= WIDTH, `scrollWidth ${m.scrollWidth}`);
  }

  try {
    let ran = 0;
    for (const t of [test_measure_rejects_324_and_accepts_320, test_tc_0009_first_page_console_has_no_horizontal_overflow_at_320, test_tc_0010_second_page_start_has_no_horizontal_overflow_at_320, test_tc_0011_third_page_issuer_has_no_horizontal_overflow_at_320, test_tc_0012_fourth_page_board_has_no_horizontal_overflow_at_320, test_remaining_pages_have_no_horizontal_overflow_at_320, test_tc_0199_measure_fails_324_and_passes_320, test_tc_0200_console_scroll_width_within_320, test_tc_0201_start_issuer_board_scroll_width_within_320, test_tc_0202_authoring_manage_budgets_sharing_learn_scroll_width_within_320, test_tc_0203_console_wrap_right_edge_within_320, test_tc_0297_start_menu_has_board_budgets_sharing_links_in_korean, test_tc_0298_start_menu_link_order, test_tc_0299_start_scroll_width_within_320_with_seven_links]) {
      console.log(`  run  chalk/test/page-overflow-320.browser.mjs#${t.name}`);
      await t();
      console.log(`  ok  ${t.name}`);
      ran++;
    }
    console.log(`PASS page-overflow-320.browser: ${ran} checks — every Chalk page measures scrollWidth <= 320 at a 320px viewport`);
  } finally {
    await b.close?.();
    server.close();
  }
}
