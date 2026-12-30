// Five UI cases on the served /manage page with a connected synthetic class, then the five orders of review
// 40402, each in its own test with its scenario marker, so the changed-test gate names the test that ran it.
// Only HTTP responses and the clock are faked; actions use instructor controls.
import assert from 'node:assert/strict';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) { console.error('manage-materials-list.browser: no headless Chromium and FOCUS_REQUIRE_BROWSER=1'); process.exit(1); }
  console.log('  NOT RUN  manage-materials-list.browser (no headless Chromium)');
  process.exit(0);
}
const { default: app } = await import('../src/index.ts');
const served = await (await app.fetch(new Request('https://chalk.test/manage'), { ENVIRONMENT: 'test' })).text();
assert.ok(served.includes('<head>'));
const BASE = '/admin/cohorts/synthetic-materials/classroom/runs/run-materials';
const SHIM = `<script>(() => {
if (!crypto.randomUUID) crypto.randomUUID = () => '00000000-0000-4000-8000-' + String(Math.random()).slice(2,14).padEnd(12,'0');
{ const RealDate = Date; window.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : ['2026-12-18T00:30:00Z'])); }
  static now() { return RealDate.parse('2026-12-18T00:30:00Z'); }
}; }
Object.defineProperty(document, 'hidden', { get: () => false });
{ const interval = window.setInterval; window.setInterval = (fn, ms, ...args) => ms === 10000 ? 0 : interval(fn, ms, ...args); }
window.__reads = 0; window.__saves = []; window.__sends = []; window.__listMode = 'ok';
window.__materials = [
  { object_id:'existing', kind:'material', title:'합성 자료 <첫째> & 연습', body:'기존 합성 본문', latest_revision:3, distributions:2, last_distributed_at:'2026-12-17T00:10:00Z' },
  { object_id:'today', kind:'material', title:'오늘 합성 자료', body:'오늘 본문', latest_revision:1, distributions:1, last_distributed_at:'2026-12-18T00:10:00Z' },
  { object_id:'near-midnight', kind:'material', title:'자정 경계 자료', body:'자정 본문', latest_revision:1, distributions:1, last_distributed_at:'2026-12-17T23:50:00Z' },
  { object_id:'last-month', kind:'material', title:'지난달 합성 자료', body:'지난달 본문', latest_revision:2, distributions:4, last_distributed_at:'2026-11-18T00:10:00Z' },
  { object_id:'unsent', kind:'material', title:'아직 보내지 않은 자료', body:'미배포 본문', latest_revision:1, distributions:0, last_distributed_at:null }
];
const reply = (body, status = 200) => new Response(JSON.stringify(body), {status, headers:{'content-type':'application/json'}});
const seat = { seat_id:'A1', student_id:'learner-synthetic', seat_revision:1, attention:'ok', signal:'fresh', connection:{state:'active', epoch:1} };
const base = ${JSON.stringify(BASE)};
window.fetch = async (url, options = {}) => {
  const u = String(url), method = options.method || 'GET';
  if (u.startsWith('/connect/status')) return reply({connected:true, expires_at:Date.now()+3600000, member:{name:'합성 강사'}});
  if (u.includes('/board')) return reply({now:Date.now(), session:{session_id:'run-materials'}, roster:{rendered:1}, seats:[]});
  if (u === base + '/status') return reply({
    now:Date.now(), viewer:'coach-synthetic',
    run:{class_run_id:'run-materials', roster_revision:1, lesson:null, flags:{ops_observe:true, ops_distribute:true, ops_questions:false, ops_commands:false, ops_collect:false, ops_reports:false, ops_delivery:false}},
    counts:{total:1, runtime_ready:1}, seats:[seat], incidents:[], actions:[], distribution:{enabled:true, held:true},
    instructors:{viewer_role:'owner', list:[{instructor_id:'coach-synthetic', role:'owner'}]}
  });
  if (u === base + '/contents' && method === 'GET') {
    window.__reads++;
    if (window.__holdNextList) {  // one read answers only when released, with the list as it was when it was asked
      window.__holdNextList = false;
      const late = JSON.parse(JSON.stringify(window.__materials));
      return new Promise(resolve => { window.__releaseHeld = () => { window.__heldAnswered = true; resolve(reply({contents:late})); }; });
    }
    if (window.__listMode === 'http') return reply({reason:'distribution_unavailable'}, 503);
    if (window.__listMode === 'network') throw new TypeError('Failed to fetch');
    if (window.__listMode === 'json') return new Response('{', {status:200});
    return reply({contents:window.__materials});
  }
  if (u === base + '/contents' && method === 'POST') {
    const body = JSON.parse(options.body); window.__saves.push(body);
    let item = window.__materials.find(x => x.object_id === body.object_id);
    if (item && body.expected_latest_revision !== item.latest_revision) return reply({reason:'revision_conflict'},409);
    if (!item) { item = {object_id:'new-material', latest_revision:0, distributions:0, last_distributed_at:null}; window.__materials.push(item); }
    Object.assign(item, {kind:body.kind, title:body.title, body:body.body, latest_revision:item.latest_revision+1});
    return reply({object_id:item.object_id, revision:item.latest_revision});
  }
  if (u.startsWith(base + '/contents/') && u.includes('/revisions/')) {
    const item = window.__materials.find(x => u === base + '/contents/' + x.object_id + '/revisions/' + x.latest_revision);
    return item ? reply({...item, revision:item.latest_revision, content_hash:'a'.repeat(64), links:[]}) : reply({},404);
  }
  if (u.startsWith(base + '/distributions?object_id=')) {
    const item = window.__materials.find(x => u.endsWith('=' + x.object_id));
    return reply({distributions:Array.from({length:item.distributions}, (_,i) => ({id:'past-'+i, created_at:item.last_distributed_at, revision:item.latest_revision, selected:1}))});
  }
  if (u === base + '/distributions' && method === 'POST') {
    const body = JSON.parse(options.body); window.__sends.push(body);
    if (body.dry_run) return reply({roster_revision:1, revision:body.revision, content_hash:body.content_hash, targets:[{...seat, expect:'deliverable_now'}], not_selected:0, expires_at:Date.now()+3600000});
    const item = window.__materials.find(x => x.object_id === body.object_id);
    item.distributions++; item.last_distributed_at = Date.now();
    window.__distribution = {
      distribution:{id:'distribution-synthetic', object_id:item.object_id, kind:item.kind, revision:body.revision, content_hash:body.content_hash, roster_revision:1, targets:body.targets, row_revision:1, revoked:false},
      targets:[{...seat, state:'accepted', status:{phase:'accepted', card:'none', reselectable:false, can_change:true}}],
      summary:{total:1, by_phase:{accepted:1}, by_card:{none:1}, in_progress:1, settled:false, all_reflected:false},
      observed_at:Date.now(), new_request_allowed:true
    };
    return reply(window.__distribution);
  }
  if (u === base + '/distributions/distribution-synthetic') return reply(window.__distribution);
  return reply({},404);
};
})();</script>`;
const html = served.replace('<head>', '<head>' + SHIM);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(b, expression, label) {
  for (const end = Date.now()+8000; Date.now()<end; await sleep(40)) if (await b.evaluate(expression)) return;
  throw new Error('timed out: '+label+'; '+await b.evaluate(`JSON.stringify({ops:document.getElementById('ops-state').textContent, list:document.getElementById('ops-dist-list-state').textContent, save:document.getElementById('ops-dist-saved').textContent, send:document.getElementById('ops-dist-note').textContent, reads:window.__reads})`));
}
async function assertVisibleEnabled(b, selector) {
  assert.ok(await b.evaluate(`(() => { const e=document.querySelector(${JSON.stringify(selector)}); return e && !e.disabled && e.getBoundingClientRect().height>0 && getComputedStyle(e).visibility!=='hidden'; })()`), 'visible enabled control: '+selector);
}
async function click(b, selector) {
  await assertVisibleEnabled(b, selector);
  await b.evaluate(`document.querySelector(${JSON.stringify(selector)}).click(); 0`);
}
async function open(b, timezone = 'Asia/Seoul', {empty = false} = {}) {
  await b.send('Emulation.setTimezoneOverride', {timezoneId:timezone});
  await b.send('Emulation.setLocaleOverride', {locale:'ko-KR'});
  await b.load(html, {width:1420,height:900});
  await until(b, `!!window.chalkConnection?.current`, 'Lab connection');
  await b.evaluate(`document.getElementById('cohort').value='synthetic-materials'; document.getElementById('connect').requestSubmit(); 0`);
  await until(b, `!document.getElementById('ops-dist-results').hidden && document.querySelectorAll('#ops-rows .ops-seat').length===1`, 'connected class');
  if (empty) await b.evaluate(`window.__materials = []; 0`);  // a class that has saved no material yet
  await click(b, '#ops-dist-history > summary');
  if (empty) await until(b, `document.getElementById('ops-dist-list-state').innerText==='아직 저장한 자료가 없습니다.' && document.querySelectorAll('#ops-dist-list > p').length===0`, 'empty materials list');
  else await until(b, `document.querySelectorAll('#ops-dist-list > p').length===5`, 'existing materials');
  assert.equal(await b.evaluate('window.__reads'), 1);
}
const rows = b => b.evaluate(`Array.from(document.querySelectorAll('#ops-dist-list > p'), e=>e.innerText)`);
async function editExisting(b) {
  await click(b, '#ops-tools > summary');
  await click(b, '#ops-dist-list > p:first-child button');
  await until(b, `!!document.querySelector('#ops-dist-object button')`, 'material details');
  await click(b, '#ops-dist-object button');
  await assertVisibleEnabled(b, '#ops-dist-title');
  assert.equal(await b.evaluate(`document.getElementById('ops-dist-title').value`), '합성 자료 <첫째> & 연습');
}
async function fill(b, id, value) {
  await assertVisibleEnabled(b, '#'+id);
  await b.evaluate(`(() => { const e=document.getElementById(${JSON.stringify(id)}); e.value=${JSON.stringify(value)}; e.dispatchEvent(new Event('input',{bubbles:true})); })(); 0`);
}

// A list read asked before a save or send, which answers only after the refreshed list has rendered.
async function holdListRead(b) {
  await b.evaluate(`window.__holdNextList=true; 0`);
  await click(b, '#ops-dist-list-go');
  await until(b, `typeof window.__releaseHeld==='function'`, 'held list read');
}
async function releaseLateRead(b) {
  await b.evaluate(`window.__releaseHeld(); 0`);
  await until(b, `window.__heldAnswered===true`, 'late list answer');
  await sleep(400);
}

// Scenario REQ-0279: Saving a new material and editing an existing one each refresh the open list.
async function test_req_0279_save_refreshes_new_and_existing_revisions() {
  for (const existing of [false,true]) {
    const b = await launch(bin);
    try {
      await open(b);
      assert.equal(await b.evaluate(`document.getElementById('ops-tools').open`), false, 'operations tools start collapsed');
      assert.equal(await b.evaluate(`document.querySelectorAll('#ops-rows input[type=checkbox]:checked').length`), 0, 'no learner selected');
      assert.equal(await b.evaluate(`document.getElementById('ops-dist').getBoundingClientRect().height`), 0, 'authoring starts hidden');
      if (existing) await editExisting(b);
      else {
        await click(b, '#ops-tools > summary');
        await click(b, '#ops-dist > summary');
        await fill(b, 'ops-dist-kind', 'material');
        await fill(b, 'ops-dist-title', '새 합성 자료');
      }
      await fill(b, 'ops-dist-body', '저장할 합성 본문');
      await click(b, '#ops-dist-save');
      const expected = existing ? '합성 자료 <첫째> & 연습 — 4번째 판 · 배포 2회' : '새 합성 자료 — 1번째 판 · 배포 0회';
      await until(b, `document.getElementById('ops-dist-list').innerText.includes(${JSON.stringify(expected)})`, 'saved revision in the open list');
      assert.equal(await b.evaluate(`document.getElementById('ops-dist-history').open`), true);
      assert.equal(await b.evaluate('window.__reads'), 2, 'one additional GET /contents after save');
      const saves = await b.evaluate('window.__saves');
      assert.equal(saves.length, 1);
      assert.equal(saves[0].body, '저장할 합성 본문');
      assert.equal(saves[0].object_id, existing ? 'existing' : undefined);
      assert.equal(saves[0].expected_latest_revision, existing ? 3 : undefined);
      assert.deepEqual(await b.evaluate('window.__sends'), [], 'saving never sends');
    } finally { await b.close(); }
  }
}

// Scenario REQ-0280: Preview, cancel and preview again preserve prior distributions; final send success increments them.
async function test_req_0280_confirmed_send_refreshes_existing_distribution_count() {
  const b = await launch(bin);
  try {
    await open(b);
    await editExisting(b);
    await click(b, '#ops-rows .ops-seat input[type=checkbox]');
    assert.match((await rows(b))[0], /배포 2회/);
    await click(b, '#ops-dist-preview');
    await until(b, `!document.getElementById('ops-dist-confirm').hidden`, 'send confirmation');
    assert.match(await b.evaluate(`document.getElementById('ops-dist-go').innerText`), /1명에게 보내기/);
    assert.match((await rows(b))[0], /배포 2회/);
    assert.equal(await b.evaluate('window.__reads'), 1, 'preview is not a distribution');
    assert.deepEqual(await b.evaluate('window.__sends.map(x=>x.dry_run)'), [true]);
    await click(b, '#ops-dist-cancel');
    assert.equal(await b.evaluate(`document.getElementById('ops-dist-confirm').hidden`), true);
    assert.match((await rows(b))[0], /배포 2회/);
    assert.equal(await b.evaluate('window.__reads'), 1, 'cancel does not refresh or distribute');
    assert.deepEqual(await b.evaluate('window.__sends.map(x=>x.dry_run)'), [true], 'cancel does not send');
    await click(b, '#ops-dist-preview');
    await until(b, `!document.getElementById('ops-dist-confirm').hidden`, 'send confirmation after cancel');
    assert.match((await rows(b))[0], /배포 2회/);
    assert.equal(await b.evaluate('window.__reads'), 1, 'repeated preview is not a distribution');
    assert.deepEqual(await b.evaluate('window.__sends.map(x=>x.dry_run)'), [true,true]);
    await click(b, '#ops-dist-go');
    await until(b, `document.querySelector('#ops-dist-list > p').innerText.includes('배포 3회')`, 'updated distribution count');
    assert.equal(await b.evaluate('window.__reads'), 2);
    assert.deepEqual(await b.evaluate('window.__sends.map(x=>({dry_run:x.dry_run, object_id:x.object_id, revision:x.revision, targets:x.targets}))'), [true,true,false].map(dry_run=>({dry_run,object_id:'existing',revision:3,targets:['A1']})));
    assert.equal(await b.evaluate(`document.getElementById('ops-dist-history').open`), true);
    assert.deepEqual(await b.evaluate('window.__saves'), [], 'sending an existing revision does not save it again');
  } finally { await b.close(); }
}

// Scenario REQ-0281: Today is determined in the browser timezone, including UTC/local day boundaries.
async function test_req_0281_local_today_time_and_older_month_day() {
  for (const timezone of ['Asia/Seoul','America/Los_Angeles']) {
    const b = await launch(bin);
    try {
      await open(b, timezone);
      const expected = await b.evaluate(`window.__materials.map(x=>{
        const d=new Date(x.last_distributed_at);
        return {time:d.toLocaleTimeString(), date:d.toLocaleDateString(undefined,{month:'numeric',day:'numeric'})};
      })`);
      const shown = await rows(b);
      // Both timestamps are today locally in these zones despite different UTC dates.
      for (const i of [1,2]) {
        assert.ok(shown[i].includes('마지막 '+expected[i].time), timezone+': today shows time');
        assert.ok(!shown[i].includes(expected[i].date), timezone+': today omits month/day');
      }
      for (const i of [0,3]) {
        assert.ok(shown[i].includes(expected[i].date), timezone+': older date includes month/day: '+shown[i]);
        assert.ok(shown[i].includes(expected[i].time), timezone+': older date retains time');
      }
      assert.ok(!shown[4].includes('마지막'), 'unsent material has no invented date');
    } finally { await b.close(); }
  }
}

// Scenario REQ-0282: Every open control has the matching title in the browser accessibility tree.
async function test_req_0282_open_accessible_names_identify_each_material() {
  const b = await launch(bin);
  try {
    await open(b);
    const titles = await b.evaluate('window.__materials.map(x=>x.title)');
    const {root} = await b.send('DOM.getDocument');
    const {nodeIds} = await b.send('DOM.querySelectorAll', {nodeId:root.nodeId, selector:'#ops-dist-list button'});
    assert.equal(nodeIds.length, titles.length);
    for (let i=0; i<nodeIds.length; i++) {
      const {nodes} = await b.send('Accessibility.getPartialAXTree', {nodeId:nodeIds[i]});
      const button = nodes.find(x=>x.role?.value==='button' && !x.ignored);
      assert.ok(button?.name?.value.includes(titles[i]), 'open name includes '+titles[i]);
      assert.ok(button.name.value.includes('열기'));
    }
    for (const width of [390,800,1420]) {
      await b.send('Emulation.setDeviceMetricsOverride', {width,height:900,deviceScaleFactor:1,mobile:false});
      const controls = await b.evaluate(`Array.from(document.querySelectorAll('#ops-dist-list button'), e=>({label:e.innerText,height:e.getBoundingClientRect().height,clipped:e.scrollWidth>e.clientWidth+1}))`);
      assert.equal(controls.length, titles.length);
      for (const control of controls) {
        assert.equal(control.label, '열기', 'visible compact label stays unchanged');
        assert.ok(control.height>=43.5, '44px target at '+width);
        assert.equal(control.clipped, false, 'label is not clipped at '+width);
      }
    }
    await editExisting(b);
  } finally { await b.close(); }
}

// Scenario REQ-0283: HTTP, network and JSON failures explain the refresh action, which recovers the list.
async function test_req_0283_list_failures_offer_working_manual_retry() {
  const b = await launch(bin);
  try {
    await open(b);
    for (const mode of ['http','network','json']) {
      const before = await b.evaluate('window.__reads');
      await b.evaluate(`window.__listMode=${JSON.stringify(mode)}; 0`);
      await click(b, '#ops-dist-list-go');
      await until(b, `document.getElementById('ops-dist-list-state').innerText.includes('보낸 자료 목록 새로 보기')`, mode+' recovery guidance');
      const notice = await b.evaluate(`document.getElementById('ops-dist-list-state').innerText`);
      assert.match(notice, /다시 시도/);
      assert.equal(await b.evaluate('window.__reads'), before+1);
      // A retry must render fresh server data, not merely leave old rows in place.
      await b.evaluate(`window.__listMode='ok'; window.__materials[0].latest_revision++; 0`);
      const revision = await b.evaluate('window.__materials[0].latest_revision');
      await click(b, '#ops-dist-list-go');
      await until(b, `document.querySelector('#ops-dist-list > p').innerText.includes('${revision}번째 판') && document.getElementById('ops-dist-list-state').innerText==='자료 5건'`, mode+' successful retry');
      assert.equal(await b.evaluate('window.__reads'), before+2);
    }
  } finally { await b.close(); }
}

// The five orders of review 40402. A list read asked before a save or a send answers after the refreshed list (or after
// a failed refresh and a manual retry), and the newer list stays. Each marker names exactly the order its test runs.
async function startNewMaterial(b) {
  await click(b, '#ops-tools > summary');
  await click(b, '#ops-dist > summary');
  await fill(b, 'ops-dist-kind', 'material');
  await fill(b, 'ops-dist-title', '새 합성 자료');
}
const listText = b => b.evaluate(`document.getElementById('ops-dist-list').innerText`);
const listState = b => b.evaluate(`document.getElementById('ops-dist-list-state').innerText`);
const RETRY_GUIDANCE = `document.getElementById('ops-dist-list-state').innerText.includes('보낸 자료 목록 새로 보기')`;

// Scenario review:40402:REQ-0279:1
async function test_scenario_0279_1_late_read_before_saving_a_new_material() {
  // The review's order starts from an empty list; the same order on a class with five materials is kept as well.
  for (const empty of [true,false]) {
    const b = await launch(bin);
    try {
      await open(b, 'Asia/Seoul', {empty});
      await startNewMaterial(b);
      await fill(b, 'ops-dist-body', '저장할 합성 본문');
      await holdListRead(b);
      await click(b, '#ops-dist-save');
      const expected = '새 합성 자료 — 1번째 판';
      await until(b, `document.getElementById('ops-dist-list').innerText.includes(${JSON.stringify(expected)})`, 'saved revision before the late read');
      await releaseLateRead(b);
      assert.ok((await listText(b)).includes(expected), 'a late read from before the save does not replace the saved revision');
      assert.equal(await listState(b), empty ? '자료 1건' : '자료 6건', 'the late empty list does not come back');
      assert.equal(await b.evaluate('window.__reads'), 3, 'open, the held read and the refresh after saving');
    } finally { await b.close(); }
  }
}

// Scenario review:40402:REQ-0279:2
async function test_scenario_0279_2_late_manual_read_before_saving_a_fourth_revision() {
  const b = await launch(bin);
  try {
    await open(b);
    await editExisting(b);
    await fill(b, 'ops-dist-body', '저장할 합성 본문');
    await holdListRead(b);
    await click(b, '#ops-dist-save');
    const expected = '합성 자료 <첫째> & 연습 — 4번째 판';
    await until(b, `document.getElementById('ops-dist-list').innerText.includes(${JSON.stringify(expected)})`, 'saved revision before the late read');
    await releaseLateRead(b);
    assert.ok((await listText(b)).includes(expected), 'a late read from before the save does not replace the saved revision');
    assert.ok(!(await rows(b))[0].includes('3번째 판'), 'the third revision does not come back');
    assert.equal(await listState(b), '자료 5건');
  } finally { await b.close(); }
}

// Scenario review:40402:REQ-0279:3
async function test_scenario_0279_3_late_read_after_failed_refresh_and_manual_retry() {
  const b = await launch(bin);
  try {
    await open(b);
    await editExisting(b);
    await fill(b, 'ops-dist-body', '저장할 합성 본문');
    await holdListRead(b);
    await b.evaluate(`window.__listMode='network'; 0`);  // the refresh after saving loses its connection
    await click(b, '#ops-dist-save');
    await until(b, RETRY_GUIDANCE, 'failed refresh after saving');
    assert.equal(await b.evaluate('window.__saves.length'), 1, 'the save itself succeeded');
    await b.evaluate(`window.__listMode='ok'; 0`);
    await click(b, '#ops-dist-list-go');
    const expected = '합성 자료 <첫째> & 연습 — 4번째 판';
    await until(b, `document.getElementById('ops-dist-list').innerText.includes(${JSON.stringify(expected)}) && document.getElementById('ops-dist-list-state').innerText==='자료 5건'`, 'manual retry shows the saved revision');
    assert.equal(await b.evaluate('window.__reads'), 4, 'open, the held read, the failed refresh and the retry');
    await releaseLateRead(b);
    assert.ok((await rows(b))[0].includes('4번째 판'), 'the late read from before the save does not replace the retried list');
    assert.ok(!(await rows(b))[0].includes('3번째 판'));
    assert.equal(await listState(b), '자료 5건', 'the retry guidance does not come back either');
  } finally { await b.close(); }
}

// Scenario review:40402:REQ-0280:1
async function test_scenario_0280_1_late_read_before_a_confirmed_send() {
  const late = await launch(bin);
  try {
    await open(late);
    await editExisting(late);
    await click(late, '#ops-rows .ops-seat input[type=checkbox]');
    await click(late, '#ops-dist-preview');
    await until(late, `!document.getElementById('ops-dist-confirm').hidden`, 'send confirmation before the late read');
    await holdListRead(late);
    await click(late, '#ops-dist-go');
    await until(late, `document.querySelector('#ops-dist-list > p').innerText.includes('배포 3회')`, 'updated count before the late read');
    await releaseLateRead(late);
    assert.match((await rows(late))[0], /배포 3회/, 'a late read from before the send does not bring back the old count');
    assert.deepEqual(await late.evaluate('window.__sends.map(x=>x.dry_run)'), [true,false], 'one preview, one send');
  } finally { await late.close(); }
}

// Scenario review:40402:REQ-0280:2
async function test_scenario_0280_2_late_read_after_failed_refresh_and_manual_retry() {
  const b = await launch(bin);
  try {
    await open(b);
    await editExisting(b);
    await click(b, '#ops-rows .ops-seat input[type=checkbox]');
    await click(b, '#ops-dist-preview');
    await until(b, `!document.getElementById('ops-dist-confirm').hidden`, 'send confirmation before the late read');
    await holdListRead(b);
    await b.evaluate(`window.__listMode='network'; 0`);  // the refresh after sending loses its connection
    await click(b, '#ops-dist-go');
    await until(b, RETRY_GUIDANCE, 'failed refresh after sending');
    assert.deepEqual(await b.evaluate('window.__sends.map(x=>x.dry_run)'), [true,false], 'the send itself succeeded once');
    await b.evaluate(`window.__listMode='ok'; 0`);
    await click(b, '#ops-dist-list-go');
    await until(b, `document.querySelector('#ops-dist-list > p').innerText.includes('배포 3회') && document.getElementById('ops-dist-list-state').innerText==='자료 5건'`, 'manual retry shows the new count');
    assert.equal(await b.evaluate('window.__reads'), 4, 'open, the held read, the failed refresh and the retry');
    await releaseLateRead(b);
    assert.match((await rows(b))[0], /배포 3회/, 'the late read from before the send does not bring back the old count');
    assert.equal(await listState(b), '자료 5건');
  } finally { await b.close(); }
}

for (const test of [test_req_0279_save_refreshes_new_and_existing_revisions, test_req_0280_confirmed_send_refreshes_existing_distribution_count, test_req_0281_local_today_time_and_older_month_day, test_req_0282_open_accessible_names_identify_each_material, test_req_0283_list_failures_offer_working_manual_retry,
  test_scenario_0279_1_late_read_before_saving_a_new_material, test_scenario_0279_2_late_manual_read_before_saving_a_fourth_revision,
  test_scenario_0279_3_late_read_after_failed_refresh_and_manual_retry, test_scenario_0280_1_late_read_before_a_confirmed_send,
  test_scenario_0280_2_late_read_after_failed_refresh_and_manual_retry]) {
  console.log('  run  chalk/test/manage-materials-list.browser.mjs#'+test.name);
  await test();
  console.log('  ok  '+test.name);
}
