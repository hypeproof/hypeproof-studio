// Console empty states: no cohort, no track, no student, paused. Actual served console; synthetic read responses only.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';

export async function runConsoleEmptyStatesBrowser() {
  const bin = findChromium();
  if (!bin) {
    if (process.env.FOCUS_REQUIRE_BROWSER) throw new Error('console-empty-states: Chromium required');
    console.log('NOT RUN console-empty-states: no Chromium');
    return;
  }
  const { default: app } = await import('../src/index.ts');
  const sockets = new Set();
  const fixture = { scopes: [], state: {} };
  const scopeFor = cohort => ({ cohort, profiles: ['p1'], can_start_session: true, max_session_hours: 4, max_hours: 4 });
  const server = createServer(async (req, res) => {
    let response;
    try {
      if (req.url === '/console') response = await app.fetch(new Request('http://127.0.0.1/console'), { ENVIRONMENT: 'test' });
      else if (req.url === '/connect/status') response = Response.json({ connected: true, configured: true, member: { name: 'Synthetic instructor', handle: 'synthetic' }, expires_at: new Date(Date.now() + 36e5 * 10).toISOString(), scopes: fixture.scopes });
      else if (req.url === '/workshop/boa-tokens') response = Response.json({ targets: [] });
      else if (req.url === '/favicon.ico') response = new Response(null, { status: 204 });
      else if (/^\/admin\/cohorts\/[^/]+\/state$/.test(req.url)) {
        const id = req.url.split('/')[3];
        response = Response.json({ id, session: null, paused: false, roster_size: 3, scope: scopeFor(id), profiles: [{ id: 'p1', display_name: '합성 트랙' }], ...fixture.state });
      } else response = Response.json({}, { status: 404 });
    } catch { response = new Response('{}', { status: 500 }); }
    res.writeHead(response.status, { ...Object.fromEntries(response.headers), 'content-security-policy': "connect-src 'self'; img-src 'self' data:; font-src 'self'; form-action 'none'" });
    res.end(await response.text());
  });
  server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  let browser;
  const wait = ms => new Promise(done => setTimeout(done, ms));
  async function until(expression, label) {
    for (let i = 0; i < 120; i++) {
      if (await browser.evaluate(expression).catch(() => false)) return;
      await wait(25);
    }
    throw new Error('Timed out: ' + label);
  }
  async function open(scopes, state = {}) {
    fixture.scopes = scopes; fixture.state = state;
    const loaded = browser.waitForEvent(event => event.method === 'Page.loadEventFired', 'console navigation');
    await browser.send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/console` });
    await loaded;
    await until("document.readyState==='complete'&&window.chalkConnection?.current?.connected===true", 'console page');
    // Let any load the page starts by itself finish before the instructor's own click.
    await wait(600);
    await browser.evaluate("document.querySelector('#load').click()");
    await until("document.querySelector('#tokenBanner').textContent.includes('연결 유효')", 'banner');
    await wait(400);
  }
  const text = sel => browser.evaluate(`[...document.querySelectorAll(${JSON.stringify(sel)})].map(e=>e.textContent).join('|')`);
  const count = (sel) => browser.evaluate(`document.querySelectorAll(${JSON.stringify(sel)}).length`);
  const cohortHas = (needle) => browser.evaluate(`document.querySelector('#cohorts').textContent.includes(${JSON.stringify(needle)})`);
  const cohortLinks = () => browser.evaluate("document.querySelectorAll('#cohorts fieldset a[href=\"/issuer\"]').length");

  const tests = [];
  const scenario = (name, fn) => tests.push([name, fn]);

  // TC-0241
  scenario('test_tc_0241_no_chosen_cohort_guides_to_reconnect', async () => {
    await open([]);
    const msg = await text('#cohorts');
    assert.ok(msg.includes('이 연결에 고른 수업이 없습니다'), 'empty scopes explained');
    assert.ok(msg.includes('다시 연결'), 'tells to choose a class in reconnect');
    // load again: still exactly one notice
    await browser.evaluate("document.querySelector('#load').click()");
    await wait(400);
    const n = await browser.evaluate("document.querySelector('#cohorts').textContent.split('이 연결에 고른 수업이 없습니다').length-1");
    assert.equal(n, 1, 'one notice after reload');
    await open([scopeFor('c1')]);
    assert.ok(!await cohortHas('이 연결에 고른 수업이 없습니다'), 'no notice with a cohort');
  });

  // TC-0242
  scenario('test_tc_0242_no_tracks_notice_only_when_profiles_empty', async () => {
    await open([scopeFor('c1')], { profiles: [] });
    assert.ok(await cohortHas('이 연결로 열 수 있는 트랙이 없습니다'), 'notice with no profiles');
    await open([scopeFor('c1')], { profiles: [{ id: 'p1', display_name: '합성 트랙' }] });
    assert.ok(!await cohortHas('이 연결로 열 수 있는 트랙이 없습니다'), 'no notice with a profile');
    // out-of-scope live session keeps its own warning next to the notice
    await open([scopeFor('c1')], { profiles: [], session: { profile_id: 'other', ends_at: new Date(Date.now() + 36e5).toISOString() } });
    assert.ok(await cohortHas('이 연결로 열 수 있는 트랙이 없습니다'), 'notice with live session');
    assert.ok(await cohortHas('트랙 범위 밖'), 'out-of-range warning kept');
  });

  // TC-0243
  scenario('test_tc_0243_no_students_notice_and_issuer_link', async () => {
    await open([scopeFor('c1')], { roster_size: 0 });
    assert.ok(await cohortHas('아직 등록된 학생이 없습니다'), 'notice at 0');
    assert.equal(await cohortLinks(), 1, 'issuer link inside the cohort box');
    await open([scopeFor('c1')], { roster_size: 3 });
    assert.ok(!await cohortHas('아직 등록된 학생이 없습니다'), 'no notice at 3');
    assert.equal(await cohortLinks(), 0, 'no issuer link inside the cohort box at 3');
  });

  // TC-0244
  scenario('test_tc_0244_paused_banner_has_no_internal_name', async () => {
    await open([scopeFor('c1')], { paused: true });
    const banner = await browser.evaluate("[...document.querySelectorAll('#cohorts .banner')].map(e=>e.textContent).find(t=>t.includes('일시정지'))||''");
    assert.ok(banner, 'paused banner shown');
    assert.ok(!banner.includes('Jay'), 'no internal name');
    assert.ok(banner.includes('운영진') && banner.includes('해제'), 'asks staff to lift the pause');
    await open([scopeFor('c1')], { paused: false });
    assert.ok(!await cohortHas('일시정지'), 'no banner when not paused');
  });

  try {
    browser = await launch(bin);
    for (const [name, fn] of tests) {
      console.log(`  run  chalk/test/console-empty-states.browser.mjs#${name}`);
      await fn();
      console.log(`  ok  ${name}`);
    }
  } finally {
    if (browser) await browser.close();
    for (const socket of sockets) socket.destroy();
    await new Promise(done => server.close(done));
  }
  console.log(`PASS console-empty-states: ${tests.length} browser cases`);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await runConsoleEmptyStatesBrowser();
