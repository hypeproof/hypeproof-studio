// Actual served /board in Chromium, with synthetic HTTP responses and a controlled
// interval clock. Authentication starts at the already Lab-connected page boundary;
// no credentials are created. The real connect panel, button and poll callback run.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) throw Error('board-recovery: Chromium required');
  console.log('NOT RUN board-recovery (no headless Chromium)');
  process.exit(0);
}
const { default: app } = await import('../src/index.ts');
const served = await (await app.fetch(new Request('https://chalk.test/board'), { ENVIRONMENT: 'test' })).text();
assert.ok(served.includes('<head>'), 'real /board page served');
const unavailable = { error: { type: 'upstream', message: 'service read unavailable' } };
const expired = '강사 연결이 만료됐어요. 다시 연결해주세요.';
const firstTime = '2026-12-11T01:00:00.000Z';
const nextTime = '2026-12-11T01:00:20.000Z';
function board(id, now, state = 'ok') {
  return { now, degraded: [], error_signal: 'observed', roster: { source: 'synthetic', complete: true },
    thresholds: { quietIdleMs: 60000, slowingIdleMs: 120000, stuckMeanWaitMs: 60000 },
    seats: [{ user_id: id, state, severity: state === 'ok' ? 'ok' : 'alert', idle_ms: 1000,
      mean_wait_ms: 1000, calls_in_window: 1, failures_in_window: 0, heartbeat: 'unknown', artifact_age_ms: null }] };
}
const response = (status, body) => ({ status, body });
function fixtureScript(responses) {
  return `<script>(()=>{
    const responses=${JSON.stringify(responses)};
    const json=r=>new Response(JSON.stringify(r.body),{status:r.status,headers:{'content-type':'application/json'}});
    window.__requests=[];window.__pending=[];
    window.fetch=async url=>{
      if(String(url)==='/connect/status')return json({status:200,body:{connected:true,expires_at:1900000000000,member:{name:'합성 강사'}}});
      if(!String(url).startsWith('/admin/cohorts/'))throw Error('unexpected fixture request: '+url);
      const index=window.__requests.push(String(url))-1;
      const r=responses[Math.min(index,responses.length-1)];
      if(r.deferred)return new Promise((resolve,reject)=>window.__pending.push({resolve:r=>resolve(json(r)),reject}));
      if(r.network)throw new TypeError('Failed to fetch');
      if(r.html)return new Response('Bad Gateway',{status:r.status});
      return json(r);
    };
    // Nonzero handles and real clearInterval semantics are essential: a stopped
    // timer must produce zero requests, rather than firing a saved callback.
    let clock=0,handle=100000;const timers=new Map();
    window.__intervals=[];
    window.setInterval=(fn,ms)=>{const id=++handle;timers.set(id,{fn,ms,next:clock+ms});window.__intervals.push(ms);return id;};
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
async function withBoard(responses, check, automatic = false) {
  html = served.replace('<head>', '<head>' + fixtureScript(responses));
  const b = await launch(bin);
  try {
    await b.send('Network.enable');
    await b.send('Network.setBlockedURLs', { urls: ['https://*'] });
    await b.send('Page.navigate', { url: origin + '/board' + (automatic ? '?cohort=synthetic-cohort&seat_prefix=SYN-' : '') });
    await until(b, `document.querySelector('[data-chalk-connect]')?.dataset.state==='connected'`);
    assert.match(await b.evaluate(`document.querySelector('[data-chalk-connect]').innerText`), /Lab 로그인으로 연결됨/);
    if (!automatic) {
      await b.evaluate(`document.getElementById('cohort').value='synthetic-cohort';document.getElementById('prefix').value='SYN-';0`);
      await clickOpen(b);
    }
    await until(b, `window.__requests.length===1&&(document.getElementById('banners').innerText!==''||document.querySelector('#tbl .seat b'))`);
    assert.deepEqual(await b.evaluate('window.__requests'), ['/admin/cohorts/synthetic-cohort/board?seat_prefix=SYN-']);
    assert.deepEqual(await b.evaluate('window.__intervals'), [10000], 'page registers its existing 10-second poll');
    await check(b);
  } finally { await b.close(); }
}
const advance = (b, ms = 10000) => evaluateAsync(b, `window.__advance(${ms})`);
const count = b => b.evaluate('window.__requests.length');
const snapshot = b => b.evaluate(`Object.fromEntries(['banners','summary','tbl','foot'].map(id=>[id,document.getElementById(id).innerText]))`);
function assertRetryNotice(s) {
  assert.match(s.banners, /서버/);
  assert.match(s.banners, /자동.*다시|자동.*재시도/);
  assert.match(s.banners, /10초/);
  assert.doesNotMatch(s.banners, /service read unavailable|upstream|Bad Gateway|Failed to fetch/);
}
function assertCleared(s) {
  for (const key of ['summary', 'tbl', 'foot']) assert.equal(s[key], '', key + ' clears obsolete data');
}

async function test_tc_0111_502_korean_notice_and_next_poll() {
  await withBoard([response(502, unavailable)], async b => {
    assertRetryNotice(await snapshot(b));
    await advance(b, 9999);
    assert.equal(await count(b), 1, 'no retry before ten seconds');
    await advance(b, 1);
    assert.equal(await count(b), 2, 'next poll retries the board request');
    assertRetryNotice(await snapshot(b));
    await advance(b);
    assert.equal(await count(b), 3, 'continued outage keeps polling');
  });
}
async function test_tc_0112_500_599_retry_but_400_stops() {
  for (const status of [500, 599, 400]) {
    await withBoard([response(status, status === 400 ? { error: 'cohort를 확인해주세요.' } : unavailable)], async b => {
      const s = await snapshot(b);
      if (status >= 500) assertRetryNotice(s);
      else assert.match(s.banners, /cohort를 확인해주세요/);
      await advance(b);
      assert.equal(await count(b), status >= 500 ? 2 : 1, 'additional requests for HTTP ' + status);
    });
  }
}
async function test_tc_0113_clear_old_board_and_restore_next_success() {
  await withBoard([response(200, board('SYN-A', firstTime)), response(502, unavailable), response(200, board('SYN-B', nextTime, 'stuck'))], async b => {
    const before = await snapshot(b);
    assert.match(before.tbl, /SYN-A/);
    assert.match(before.summary, /작업 중\s*1/);
    assert.match(before.foot, new RegExp(firstTime));
    await advance(b);
    const failed = await snapshot(b);
    assertRetryNotice(failed);
    assertCleared(failed);
    await advance(b);
    const recovered = await snapshot(b);
    assert.equal(await count(b), 3);
    assert.match(recovered.tbl, /SYN-B/);
    assert.doesNotMatch(recovered.tbl, /SYN-A/);
    assert.match(recovered.summary, /막힘\s*1/);
    assert.match(recovered.summary, /작업 중\s*0/);
    assert.match(recovered.foot, new RegExp(nextTime));
    assert.doesNotMatch(recovered.foot, new RegExp(firstTime));
    assert.equal(recovered.banners, '');
  }, true);
}
async function test_tc_0114_401_reconnect_notice_stops_polling() {
  await withBoard([response(401, { error: expired })], async b => {
    assert.equal((await snapshot(b)).banners, expired);
    for (let i = 0; i < 2; i++) {
      await advance(b);
      assert.equal(await count(b), 1, 'expired connection makes no further board request');
    }
  });
}
async function test_late_failure_cannot_clear_newer_success() {
  for (const network of [false, true]) {
    await withBoard([response(200, board('SYN-A', firstTime)), { deferred: true }, response(200, board('SYN-B', nextTime))], async b => {
      await b.evaluate('window.__olderPoll=window.__advance(10000);0');
      await until(b, 'window.__pending.length===1');
      await advance(b);
      const recovered = await snapshot(b);
      assert.match(recovered.tbl, /SYN-B/);
      assert.match(recovered.foot, new RegExp(nextTime));
      assert.match(recovered.summary, /작업 중\s*1/);
      assert.equal(recovered.banners, '');
      await evaluateAsync(b, network
        ? `window.__pending[0].reject(new TypeError('Failed to fetch'));window.__olderPoll`
        : `window.__pending[0].resolve(${JSON.stringify(response(502, unavailable))});window.__olderPoll`);
      assert.deepEqual(await snapshot(b), recovered, 'obsolete failure leaves the latest board intact');
      await advance(b);
      assert.equal(await count(b), 4, 'obsolete failure does not stop polling');
    });
  }
}
async function test_network_and_html_failure_clear_old_data_and_recover() {
  for (const failure of [{ network: true }, { status: 502, html: true }]) {
    await withBoard([response(200, board('SYN-A', firstTime)), failure, response(200, board('SYN-B', nextTime))], async b => {
      await advance(b);
      const failed = await snapshot(b);
      assertCleared(failed);
      assert.match(failed.banners, /다시|재시도/);
      assert.doesNotMatch(failed.banners, /Bad Gateway|Failed to fetch/);
      await advance(b);
      const recovered = await snapshot(b);
      assert.match(recovered.tbl, /SYN-B/);
      assert.match(recovered.foot, new RegExp(nextTime));
      assert.equal(recovered.banners, '');
    });
  }
}
try {
  for (const test of [test_tc_0111_502_korean_notice_and_next_poll, test_tc_0112_500_599_retry_but_400_stops,
    test_tc_0113_clear_old_board_and_restore_next_success, test_tc_0114_401_reconnect_notice_stops_polling,
    test_late_failure_cannot_clear_newer_success, test_network_and_html_failure_clear_old_data_and_recover]) {
    await test();
    console.log('  ok  ' + test.name);
  }
} finally {
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
