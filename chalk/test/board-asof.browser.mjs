// Actual served /board in Chromium: the 기준 시각 line above the table. Synthetic HTTP
// responses and a controlled interval clock; the real connect panel, button and poll run.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) throw Error('board-asof: Chromium required');
  console.log('NOT RUN board-asof (no headless Chromium)');
  process.exit(0);
}
const { default: app } = await import('../src/index.ts');
const served = await (await app.fetch(new Request('https://chalk.test/board'), { ENVIRONMENT: 'test' })).text();
assert.ok(served.includes('<head>'), 'real /board page served');
const unavailable = { error: { type: 'upstream', message: 'service read unavailable' } };
const firstTime = '2026-12-11T01:00:00.000Z';
const nextTime = '2026-12-11T01:00:20.000Z';
function board(id, now) {
  return { now, degraded: [], error_signal: 'observed', roster: { source: 'synthetic', complete: true },
    thresholds: { quietIdleMs: 60000, slowingIdleMs: 120000, stuckMeanWaitMs: 60000 },
    seats: [{ user_id: id, state: 'ok', severity: 'ok', idle_ms: 1000,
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
      return json(r);
    };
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
async function withBoard(responses, check) {
  html = served.replace('<head>', '<head>' + fixtureScript(responses));
  const b = await launch(bin);
  try {
    await b.send('Network.enable');
    await b.send('Network.setBlockedURLs', { urls: ['https://*'] });
    await b.send('Page.navigate', { url: origin + '/board' });
    await until(b, `document.querySelector('[data-chalk-connect]')?.dataset.state==='connected'`);
    await b.evaluate(`document.getElementById('cohort').value='synthetic-cohort';document.getElementById('prefix').value='SYN-';0`);
    await clickOpen(b);
    await until(b, `window.__requests.length===1&&(document.getElementById('banners').innerText!==''||document.querySelector('#tbl .seat b'))`);
    await check(b);
  } finally { await b.close(); }
}
const advance = (b, ms = 10000) => evaluateAsync(b, `window.__advance(${ms})`);
// The same local-time computation, run in the browser the page runs in.
const localTime = (b, iso) => b.evaluate(`(()=>{const d=new Date(${JSON.stringify(iso)});const p=n=>String(n).padStart(2,'0');return p(d.getHours())+':'+p(d.getMinutes())+':'+p(d.getSeconds());})()`);
// What the instructor sees: the text of the line that sits right above the table.
const asOf = b => b.evaluate(`(()=>{const t=document.getElementById('tbl');const s=document.getElementById('asof');
  if(!s)return null;
  const above=!!(s.compareDocumentPosition(t)&Node.DOCUMENT_POSITION_FOLLOWING);
  return above?s.innerText.trim():'(not above the table)';})()`);
const banners = b => b.evaluate(`document.getElementById('banners').innerText`);

// TC-0227
async function test_tc_0227_board_shows_local_asof_above_table() {
  await withBoard([response(200, board('SYN-A', firstTime))], async b => {
    assert.equal(await asOf(b), '기준 시각 ' + await localTime(b, firstTime));
  });
}
// TC-0228
async function test_tc_0228_next_poll_replaces_asof() {
  await withBoard([response(200, board('SYN-A', firstTime)), response(200, board('SYN-A', nextTime))], async b => {
    assert.equal(await asOf(b), '기준 시각 ' + await localTime(b, firstTime));
    await advance(b);
    assert.equal(await asOf(b), '기준 시각 ' + await localTime(b, nextTime));
    assert.notEqual(await localTime(b, firstTime), await localTime(b, nextTime));
  });
}
// TC-0229
async function test_tc_0229_503_and_network_error_clear_asof() {
  for (const failure of [response(503, unavailable), { network: true }]) {
    await withBoard([response(200, board('SYN-A', firstTime)), failure, response(200, board('SYN-A', nextTime))], async b => {
      assert.equal(await asOf(b), '기준 시각 ' + await localTime(b, firstTime));
      await advance(b);
      assert.equal(await asOf(b), '', 'asof line is empty after the failure');
      assert.equal(await b.evaluate(`document.getElementById('tbl').innerText`), '');
      assert.match(await banners(b), failure.network ? /\(네트워크\) 다시 시도 중|네트워크.*다시 시도 중/ : /일시적인 서버 장애/);
      await advance(b);
      assert.equal(await asOf(b), '기준 시각 ' + await localTime(b, nextTime), 'polling continues and restores it');
    });
  }
}
async function test_late_failure_keeps_newer_asof() {
  await withBoard([response(200, board('SYN-A', firstTime)), { deferred: true }, response(200, board('SYN-B', nextTime))], async b => {
    await b.evaluate('window.__olderPoll=window.__advance(10000);0');
    await until(b, 'window.__pending.length===1');
    await advance(b);
    const expected = '기준 시각 ' + await localTime(b, nextTime);
    assert.equal(await asOf(b), expected);
    await evaluateAsync(b, `window.__pending[0].reject(new TypeError('Failed to fetch'));window.__olderPoll`);
    assert.equal(await asOf(b), expected);
  });
}
async function test_4xx_stop_clears_asof() {
  await withBoard([response(200, board('SYN-A', firstTime)), response(400, { error: 'cohort를 확인해주세요.' })], async b => {
    assert.equal(await asOf(b), '기준 시각 ' + await localTime(b, firstTime));
    await advance(b);
    assert.equal(await asOf(b), '');
    assert.match(await banners(b), /cohort를 확인해주세요/);
  });
}
async function test_status_filter_keeps_same_asof() {
  await withBoard([response(200, board('SYN-A', firstTime))], async b => {
    const expected = '기준 시각 ' + await localTime(b, firstTime);
    assert.equal(await asOf(b), expected);
    await b.evaluate(`document.querySelectorAll('#summary button')[1].click();0`);
    assert.equal(await asOf(b), expected);
    await b.evaluate(`document.querySelectorAll('#summary button')[0].click();0`);
    assert.equal(await asOf(b), expected);
  });
}
try {
  for (const test of [test_tc_0227_board_shows_local_asof_above_table, test_tc_0228_next_poll_replaces_asof,
    test_tc_0229_503_and_network_error_clear_asof, test_late_failure_keeps_newer_asof,
    test_4xx_stop_clears_asof, test_status_filter_keeps_same_asof]) {
    console.log('  run  chalk/test/board-asof.browser.mjs#' + test.name);
    await test();
    console.log('  ok  ' + test.name);
  }
} finally {
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
