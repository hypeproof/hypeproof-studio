// Actual served /board in Chromium: screen-reader announcements (role=alert banners,
// aria-live summary and 기준 시각). Synthetic HTTP responses and a controlled interval
// clock; the real connect panel, button and poll callback run.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) throw Error('board-a11y: Chromium required');
  console.log('NOT RUN board-a11y (no headless Chromium)');
  process.exit(0);
}
const { default: app } = await import('../src/index.ts');
const served = await (await app.fetch(new Request('https://chalk.test/board'), { ENVIRONMENT: 'test' })).text();
assert.ok(served.includes('<head>'), 'real /board page served');
const unavailable = { error: { type: 'upstream', message: 'service read unavailable' } };
const firstTime = '2026-12-11T01:00:00.000Z';
const nextTime = '2026-12-11T01:00:20.000Z';
function board(ids, now, state = 'ok') {
  return { now, degraded: [], error_signal: 'observed', roster: { source: 'synthetic', complete: true },
    thresholds: { quietIdleMs: 60000, slowingIdleMs: 120000, stuckMeanWaitMs: 60000 },
    seats: ids.map(id => ({ user_id: id, state, severity: state === 'ok' ? 'ok' : 'alert', idle_ms: 1000,
      mean_wait_ms: 1000, calls_in_window: 1, failures_in_window: 0, heartbeat: 'unknown', artifact_age_ms: null })) };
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
      return json(responses[Math.min(index,responses.length-1)]);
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
async function clickOpen(b) {
  const point = await b.evaluate(`(()=>{const e=document.getElementById('go');e.scrollIntoView();const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
  for (const type of ['mousePressed', 'mouseReleased']) await b.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
}
async function withPage(responses, cohort, check) {
  html = served.replace('<head>', '<head>' + fixtureScript(responses));
  const b = await launch(bin);
  try {
    await b.send('Network.enable');
    await b.send('Network.setBlockedURLs', { urls: ['https://*'] });
    await b.send('Page.navigate', { url: origin + '/board' });
    await until(b, `document.querySelector('[data-chalk-connect]')?.dataset.state==='connected'`);
    await b.evaluate(`document.getElementById('cohort').value=${JSON.stringify(cohort)};document.getElementById('prefix').value='SYN-';0`);
    await clickOpen(b);
    await check(b);
  } finally { await b.close(); }
}
const text = (b, sel) => b.evaluate(`(document.querySelector(${JSON.stringify(sel)})?.innerText ?? null)`);

// TC-0301
async function test_tc_0301_empty_cohort_alerts_in_korean_and_refocuses() {
  await withPage([response(200, board(['SYN-A'], firstTime))], '', async b => {
    await until(b, `document.querySelector('#banners [role=alert]')`);
    assert.match(await text(b, '#banners [role=alert]'), /코호트/);
    assert.equal(await b.evaluate('document.activeElement.id'), 'cohort');
    assert.equal(await b.evaluate('window.__requests.length'), 0, 'no board request without a cohort');
  });
}
// TC-0302
async function test_tc_0302_http_503_shows_korean_retry_alert() {
  await withPage([response(503, unavailable)], 'synthetic-cohort', async b => {
    await until(b, `document.querySelector('#banners [role=alert]')`);
    const alert = await text(b, '#banners [role=alert]');
    assert.match(alert, /서버/);
    assert.match(alert, /10초마다 자동으로 다시 시도/);
    assert.doesNotMatch(alert, /service read unavailable|upstream|503|[Uu]navailable/);
  });
}
// TC-0303
async function test_tc_0303_summary_and_asof_are_polite_live_regions_that_change() {
  await withPage([response(200, board(['SYN-A'], firstTime)), response(200, board(['SYN-A', 'SYN-B'], nextTime))], 'synthetic-cohort', async b => {
    await until(b, `document.querySelector('#tbl .seat b')`);
    for (const id of ['summary', 'asof']) assert.equal(await b.evaluate(`document.getElementById('${id}').getAttribute('aria-live')`), 'polite', id);
    const before = { summary: await text(b, '#summary'), asof: await text(b, '#asof') };
    assert.match(before.summary, /작업 중\s*1/);
    await evaluateAsync(b, 'window.__advance(10000)');
    const after = { summary: await text(b, '#summary'), asof: await text(b, '#asof') };
    assert.match(after.summary, /작업 중\s*2/);
    assert.notEqual(after.asof, before.asof);
    for (const id of ['summary', 'asof']) assert.equal(await b.evaluate(`document.getElementById('${id}').getAttribute('aria-live')`), 'polite', id + ' after refresh');
  });
}
try {
  for (const test of [test_tc_0301_empty_cohort_alerts_in_korean_and_refocuses, test_tc_0302_http_503_shows_korean_retry_alert,
    test_tc_0303_summary_and_asof_are_polite_live_regions_that_change]) {
    console.log('  run  chalk/test/board-a11y.browser.mjs#' + test.name);
    await test();
    console.log('  ok  ' + test.name);
  }
} finally {
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
