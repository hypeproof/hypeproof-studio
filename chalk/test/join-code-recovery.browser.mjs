// Real /manage page and instructor controls, using the existing Chromium harness.
// All API responses are synthetic; no credentials, external network or git history.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) throw Error('join-code-recovery: Chromium required');
  console.log('NOT RUN join-code-recovery (no headless Chromium)');
  process.exit(0);
}
const { default: app } = await import('../src/index.ts');
const served = await (await app.fetch(new Request('https://chalk.test/manage'), { ENVIRONMENT: 'test' })).text();
assert.ok(served.includes('<head>'), 'real /manage page served');
const joinPath = '/admin/cohorts/synthetic-cohort/classroom/runs/synthetic-run/join-codes';
const syntheticCode = 'SYNT-2345';
const unknownNotice = '수업 코드 발급 여부를 확인하지 못했습니다. 수업 코드 패널을 닫았다가 다시 열어 현재 상태를 확인하세요. 새 코드를 만들면 기존 코드는 폐기됩니다.';
const madeNotice = '수업 코드를 만들었습니다. 화면에 띄워 수강생에게 보여 주세요.';
function fixture(mode) {
  return `<script>(()=>{
    const mode=${JSON.stringify(mode)}, joinPath=${JSON.stringify(joinPath)};
    const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}});
    window.__requests=[];window.__joinReads=[];window.__live=null;window.__ticks=[];
    Object.defineProperty(document,'hidden',{get:()=>false});
    const interval=window.setInterval;
    window.setInterval=(fn,ms,...args)=>ms===10000?(window.__ticks.push(fn),0):interval(fn,ms,...args);
    window.fetch=async(url,options={})=>{
      const path=String(url),method=options.method||'GET';
      window.__requests.push({path,method,body:options.body?JSON.parse(options.body):null});
      if(path==='/connect/status')return json({connected:true,expires_at:Date.now()+3600000,member:{name:'합성 강사'}});
      if(path===joinPath){
        if(method==='GET'){
          const join_codes=window.__live?[{...window.__live}]:[];
          window.__joinReads.push(join_codes);
          return json({join_codes});
        }
        if(method==='POST'){
          if(mode==='denied')return json({reason:'ops_capability_missing'},403);
          // Issuance happens before the response is lost or its JSON is corrupted.
          window.__live={join_code_id:'synthetic-join-1',created_at:Date.now(),expires_at:Date.now()+3600000,uses:0};
          if(mode==='drop')throw new TypeError('Failed to fetch');
          if(mode==='badjson')return new Response('{',{status:200,headers:{'content-type':'application/json'}});
          return json({...window.__live,code:${JSON.stringify(syntheticCode)}});
        }
      }
      if(path.startsWith('/admin/cohorts/synthetic-cohort/board?'))return json({now:Date.now(),session:{session_id:'synthetic-run'},roster:{rendered:0},seats:[]});
      if(path==='/admin/cohorts/synthetic-cohort/classroom/runs/synthetic-run/status')return json({
        now:Date.now(),viewer:'synthetic-instructor',
        run:{class_run_id:'synthetic-run',lesson:null,flags:{ops_observe:true,ops_distribute:false,ops_questions:false,ops_commands:false,ops_collect:false,ops_reports:false,ops_delivery:false}},
        counts:{total:0,runtime_ready:0},seats:[],incidents:[],
        instructors:{viewer_role:'owner',list:[{instructor_id:'synthetic-instructor',role:'owner'}]}
      });
      if(path.startsWith('/admin/cohorts/synthetic-cohort/classroom/shares'))return json({shares:[],limit:20,has_more:false,recipient_id:'synthetic-instructor'});
      return json({},404);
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
  for (let i = 0; i < 160; i++) {
    if (await b.evaluate(expression)) return;
    await pause(50);
  }
  throw Error('timed out: ' + expression);
}
const visible = id => `document.getElementById(${JSON.stringify(id)}).getBoundingClientRect().height > 0`;
const words = (b, id) => b.evaluate(`document.getElementById(${JSON.stringify(id)}).innerText`);
async function click(b, id) {
  assert.ok(await b.evaluate(visible(id)), id + ' is visible');
  const point = await b.evaluate(`(()=>{const e=document.getElementById(${JSON.stringify(id)});e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()`);
  for (const type of ['mousePressed', 'mouseReleased']) {
    await b.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
  }
}
const posts = b => b.evaluate(`window.__requests.filter(r=>r.path===${JSON.stringify(joinPath)}&&r.method==='POST')`);
async function assertOnePost(b) {
  assert.deepEqual(await posts(b), [{ path: joinPath, method: 'POST', body: { ttl_minutes: 60 } }]);
}
async function withPanel(mode, check) {
  html = served.replace('<head>', '<head>' + fixture(mode));
  const b = await launch(bin);
  try {
    await b.send('Network.enable');
    await b.send('Network.setBlockedURLs', { urls: ['https://*'] });
    await b.send('Emulation.setDeviceMetricsOverride', { width: 1420, height: 900, deviceScaleFactor: 1, mobile: false });
    await b.send('Page.navigate', { url: origin + '/manage' });
    await until(b, `document.querySelector('[data-chalk-connect]')?.dataset.state==='connected'`);
    assert.match(await b.evaluate(`document.querySelector('[data-chalk-connect]').innerText`), /Lab 로그인으로 연결됨/);
    await b.evaluate(`document.getElementById('cohort').value='synthetic-cohort';0`);
    await click(b, 'connect-go');
    await until(b, `document.getElementById('status').textContent==='연결됨 · 10초마다 갱신' && document.getElementById('ops-state').textContent.includes('운영 집계')`);
    await click(b, 'join-code-open');
    await until(b, 'window.__joinReads.length===1');
    assert.deepEqual(await b.evaluate('window.__joinReads'), [[]]);
    assert.equal(await words(b, 'ops-join-make'), '수업 코드 만들기');
    await check(b);
  } finally { await b.close(); }
}
async function make(b) {
  await click(b, 'ops-join-make');
  await until(b, `!document.getElementById('ops-join-make').disabled && document.getElementById('ops-join-state').textContent!=='' && document.getElementById('ops-join-state').textContent!=='만드는 중…'`);
  assert.ok(await b.evaluate(visible('ops-join-state')), 'result is visible');
  await assertOnePost(b);
}
async function pollWithoutRetry(b) {
  const before = await b.evaluate('window.__joinReads.length');
  assert.ok(await b.evaluate('(window.__ticks.forEach(fn=>fn()),window.__ticks.length)') > 0);
  await until(b, `window.__joinReads.length===${before + 1}`);
  await pause(300);
  await assertOnePost(b);
}

async function test_tc_0152_lost_response_shows_recovery_without_resending() {
  await withPanel('drop', async b => {
    await make(b);
    assert.equal(await words(b, 'ops-join-state'), unknownNotice);
    await pollWithoutRetry(b);
    assert.equal(await words(b, 'ops-join-state'), unknownNotice);
  });
}
async function test_tc_0153_invalid_success_json_shows_recovery_without_resending() {
  await withPanel('badjson', async b => {
    await make(b);
    assert.equal(await words(b, 'ops-join-state'), unknownNotice);
    await pollWithoutRetry(b);
    assert.equal(await words(b, 'ops-join-state'), unknownNotice);
  });
}
async function test_tc_0154_reopen_reads_active_code_and_cancel_preserves_it() {
  await withPanel('drop', async b => {
    await make(b);
    assert.equal(await words(b, 'ops-join-state'), unknownNotice);
    await click(b, 'join-code-open');
    assert.equal(await b.evaluate(visible('ops-join')), false);
    assert.equal(await b.evaluate(`document.getElementById('join-code-open').getAttribute('aria-expanded')`), 'false');
    await click(b, 'join-code-open');
    await until(b, `window.__joinReads.length===2 && ${visible('ops-join-other')}`);
    const listed = await b.evaluate('window.__joinReads[1]');
    assert.equal(listed.length, 1);
    assert.equal(listed[0].join_code_id, 'synthetic-join-1');
    assert.equal(Object.hasOwn(listed[0], 'code'), false, 'lookup never returns the clear code');
    assert.equal(await words(b, 'ops-join-other'), '이 수업에 살아 있는 수업 코드가 있습니다. 코드는 만든 탭에서만 다시 볼 수 있습니다. 새로 만들면 지금 코드는 바로 폐기됩니다.');
    assert.equal(await b.evaluate(visible('ops-join-live')), true);
    assert.equal(await b.evaluate(visible('ops-join-code')), false);
    assert.equal(await b.evaluate(`document.getElementById('ops-join-code').textContent`), '');
    assert.equal(await words(b, 'ops-join-state'), '');
    assert.equal(await words(b, 'ops-join-make'), '새 수업 코드 만들기');
    await click(b, 'ops-join-make');
    assert.ok(await b.evaluate(visible('ops-join-confirm')), 'replacement requires confirmation');
    assert.equal(await words(b, 'ops-join-impact'), '새 코드를 만들면 지금 코드는 바로 폐기되어 그 코드로는 새로 연결할 수 없습니다. 이미 연결된 좌석은 그대로입니다.');
    await assertOnePost(b);
    await click(b, 'ops-join-cancel');
    assert.equal(await b.evaluate(visible('ops-join-confirm')), false);
    await pollWithoutRetry(b);
    assert.equal(await b.evaluate('window.__joinReads.at(-1)[0].join_code_id'), 'synthetic-join-1');
    assert.ok(await b.evaluate(visible('ops-join-other')));
    assert.equal(await b.evaluate(visible('ops-join-code')), false);
  });
}
async function test_tc_0155_explicit_permission_rejection_keeps_existing_notice() {
  await withPanel('denied', async b => {
    await make(b);
    assert.equal(await words(b, 'ops-join-state'), '이 강사 연결에는 명단 설정 권한(manage)이 없어 수업 코드를 만들 수 없습니다.');
    assert.equal(await b.evaluate(visible('ops-join-live')), false);
  });
}
async function test_tc_0156_success_displays_returned_code_and_completion() {
  await withPanel('ok', async b => {
    await make(b);
    assert.equal(await words(b, 'ops-join-state'), madeNotice);
    assert.ok(await b.evaluate(visible('ops-join-code')));
    assert.equal(await words(b, 'ops-join-code'), syntheticCode);
    assert.equal(await b.evaluate(visible('ops-join-other')), false);
    assert.equal(await words(b, 'ops-join-make'), '새 수업 코드 만들기');
  });
}
try {
  for (const test of [test_tc_0152_lost_response_shows_recovery_without_resending,
    test_tc_0153_invalid_success_json_shows_recovery_without_resending,
    test_tc_0154_reopen_reads_active_code_and_cancel_preserves_it,
    test_tc_0155_explicit_permission_rejection_keeps_existing_notice,
    test_tc_0156_success_displays_returned_code_and_completion]) {
    await test();
    console.log('ok ' + test.name);
  }
} finally {
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
