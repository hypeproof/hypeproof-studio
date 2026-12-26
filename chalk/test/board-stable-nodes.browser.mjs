// Actual served /board in Chromium with synthetic responses and a controlled poll clock.
// Proves the role=alert banner and the #summary filter buttons are not rebuilt when
// a poll brings nothing new (screen readers would otherwise re-announce them).
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) throw Error('board-stable-nodes: Chromium required');
  console.log('NOT RUN board-stable-nodes (no headless Chromium)');
  process.exit(0);
}
const { default: app } = await import('../src/index.ts');
const served = await (await app.fetch(new Request('https://chalk.test/board'), { ENVIRONMENT: 'test' })).text();
assert.ok(served.includes('<head>'), 'real /board page served');
const unavailable = { error: { type: 'upstream', message: 'service read unavailable' } };
function board(id, now, state = 'ok', degraded = []) {
  return { now, degraded, error_signal: 'observed', roster: { source: 'synthetic', complete: true },
    thresholds: { quietIdleMs: 60000, slowingIdleMs: 120000, stuckMeanWaitMs: 60000 },
    seats: [{ user_id: id, state, severity: state === 'ok' ? 'ok' : 'alert', idle_ms: 1000,
      mean_wait_ms: 1000, calls_in_window: 1, failures_in_window: 0, heartbeat: 'unknown', artifact_age_ms: null }] };
}
const response = (status, body) => ({ status, body });
function fixtureScript(responses) {
  return `<script>(()=>{
    const responses=${JSON.stringify(responses)};
    const json=r=>new Response(JSON.stringify(r.body),{status:r.status,headers:{'content-type':'application/json'}});
    window.__requests=[];
    window.fetch=async url=>{
      if(String(url)==='/connect/status')return json({status:200,body:{connected:true,expires_at:1900000000000,member:{name:'합성 강사'}}});
      if(!String(url).startsWith('/admin/cohorts/'))throw Error('unexpected fixture request: '+url);
      const index=window.__requests.push(String(url))-1;
      const r=responses[Math.min(index,responses.length-1)];
      if(r.network)throw new TypeError('Failed to fetch');
      return json(r);
    };
    let clock=0,handle=100000;const timers=new Map();
    window.setInterval=(fn,ms)=>{const id=++handle;timers.set(id,{fn,ms,next:clock+ms});return id;};
    window.clearInterval=id=>timers.delete(id);
    window.__advance=async ms=>{
      clock+=ms;
      const jobs=[];
      for(const [id,t] of [...timers])if(t.next<=clock&&timers.has(id)){t.next+=t.ms;jobs.push(t.fn());}
      await Promise.all(jobs);
    };
  })();</script>`;
}
let html;
const server = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(html);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(b, expression) {
  for (let i = 0; i < 100; i++) {
    if (await b.evaluate(expression)) return;
    await pause(25);
  }
  throw Error('timed out: ' + expression);
}
async function evaluateAsync(b, expression) {
  const result = await b.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || 'browser evaluation failed');
  return result.result.value;
}
async function withBoard(responses, check) {
  html = served.replace('<head>', '<head>' + fixtureScript(responses));
  const b = await launch(bin);
  try {
    await b.send('Network.enable');
    await b.send('Network.setBlockedURLs', { urls: ['https://*'] });
    await b.send('Page.navigate', { url: origin + '/board?cohort=synthetic-cohort&seat_prefix=SYN-' });
    await until(b, `document.querySelector('[data-chalk-connect]')?.dataset.state==='connected'`);
    await until(b, `window.__requests.length===1&&(document.getElementById('banners').innerText!==''||document.querySelector('#tbl .seat b'))`);
    await check(b);
  } finally { await b.close(); }
}
const advance = (b, ms = 10000) => evaluateAsync(b, `window.__advance(${ms})`);
const alertCount = b => b.evaluate(`document.querySelectorAll('#banners [role="alert"]').length`);
const alertText = b => b.evaluate(`document.querySelector('#banners [role="alert"]')?.textContent??null`);
const mark = (b, selector, name) => b.evaluate(`window.${name}=document.querySelector(${JSON.stringify(selector)});window.${name}!==null`);
const same = (b, selector, name) => b.evaluate(`window.${name}===document.querySelector(${JSON.stringify(selector)})&&window.${name}.isConnected`);

// TC-0322
async function test_tc_0322_repeated_503_keeps_the_same_alert_node() {
  await withBoard([response(503, unavailable)], async b => {
    assert.equal(await alertCount(b), 1);
    assert.equal(await mark(b, '#banners [role="alert"]', '__first'), true);
    for (let i = 0; i < 2; i++) {
      await advance(b);
      assert.equal(await b.evaluate('window.__requests.length'), i + 2);
      assert.equal(await alertCount(b), 1);
      assert.equal(await same(b, '#banners [role="alert"]', '__first'), true, 'same alert node after poll ' + (i + 2));
    }
    assert.match(await alertText(b), /일시적인 서버 장애/);
  });
}

// TC-0323
async function test_tc_0323_changed_text_updates_and_success_removes_the_alert() {
  await withBoard([response(503, unavailable), response(400, { error: '강사 연결이 만료됐어요. 다시 연결해주세요.' }),
    response(200, board('SYN-A', '2026-12-11T01:00:00.000Z'))], async b => {
    assert.match(await alertText(b), /일시적인 서버 장애/);
    // A 502 then a 503 share a text; a different failure kind changes it.
    await advance(b);
    assert.equal(await alertCount(b), 1);
    assert.equal(await alertText(b), '강사 연결이 만료됐어요. 다시 연결해주세요.');
  });
  await withBoard([response(503, unavailable), { network: true }, response(200, board('SYN-A', '2026-12-11T01:00:00.000Z'))], async b => {
    assert.equal(await alertCount(b), 1);
    await advance(b);
    assert.equal(await alertCount(b), 1);
    await advance(b);
    assert.equal(await alertCount(b), 0, 'alert removed after a successful poll');
    assert.match(await b.evaluate(`document.getElementById('tbl').innerText`), /SYN-A/);
  });
}

// TC-0324
async function test_tc_0324_summary_buttons_kept_for_equal_values_and_rebuilt_for_new_ones() {
  const t = '2026-12-11T01:00:00.000Z';
  await withBoard([response(200, board('SYN-A', t)), response(200, board('SYN-A', '2026-12-11T01:00:10.000Z')),
    response(200, board('SYN-A', '2026-12-11T01:00:20.000Z', 'stuck'))], async b => {
    assert.equal(await mark(b, '#summary button[data-state="all"]', '__btn'), true);
    await advance(b);
    assert.equal(await b.evaluate('window.__requests.length'), 2);
    assert.equal(await same(b, '#summary button[data-state="all"]', '__btn'), true, 'equal values keep the buttons');
    await advance(b);
    assert.equal(await b.evaluate('window.__requests.length'), 3);
    assert.equal(await same(b, '#summary button[data-state="all"]', '__btn'), false, 'new values re-render the buttons');
    assert.match(await b.evaluate(`document.getElementById('summary').innerText`), /막힘\s*1/);
  });
}

try {
  for (const test of [test_tc_0322_repeated_503_keeps_the_same_alert_node,
    test_tc_0323_changed_text_updates_and_success_removes_the_alert,
    test_tc_0324_summary_buttons_kept_for_equal_values_and_rebuilt_for_new_ones]) {
    console.log('  run  chalk/test/board-stable-nodes.browser.mjs#' + test.name);
    await test();
    console.log('  ok  ' + test.name);
  }
} finally {
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
