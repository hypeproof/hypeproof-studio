// The team control on the REAL served /manage page in headless Chromium, against a mocked Service that behaves like
// PUT /v1/curriculum/projects/:id/members: it replaces the list and refuses a seat outside the roster.
// Without a browser this prints NOT RUN; with FOCUS_REQUIRE_BROWSER=1 (CI) a missing browser fails.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) { console.error('team-members.browser: no headless Chromium and FOCUS_REQUIRE_BROWSER=1'); process.exit(1); }
  console.log('  NOT RUN  team-members.browser (no headless Chromium)');
  process.exit(0);
}
const { default: app } = await import('../src/index.ts');
const SHIM = '<script>if (!crypto.randomUUID) crypto.randomUUID = () => "00000000-0000-4000-8000-" + String(Math.random()).slice(2, 14).padEnd(12, "0");</script>';
const served = await (await app.fetch(new Request('https://chalk.test/manage'), { ENVIRONMENT: 'test' })).text();
const DELAY_STORAGE = `<script>const addEvent=window.addEventListener.bind(window);window.addEventListener=(name,fn,opts)=>addEvent(name,name==='storage'?e=>{if(!window.__delayStorage)fn.call(window,e);}:fn,opts);</script>`;
const html = served.replace('<head>', '<head>' + SHIM + DELAY_STORAGE);

// A real origin gives the page genuine persistent storage and navigation behavior.
const recovery={projects:[],calls:[],instructor:'teacher-1',mode:'ok',held:null};
const server=createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost');
  const json=(status,body)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(body));};
  if(url.pathname==='/manage'){res.writeHead(200,{'content-type':'text/html'});res.end(html);return;}
  if(url.pathname==='/connect/status'){json(200,{connected:true,instructor_id:recovery.instructor,scopes:[{cohort:'c1',profiles:['pf']},{cohort:'c2',profiles:['pf']}]});return;}
  if(url.pathname==='/v1/curriculum/director/projects'){
    if(req.method!=='POST'){json(200,{projects:recovery.projects});return;}
    const chunks=[];for await(const chunk of req)chunks.push(chunk);const b=JSON.parse(Buffer.concat(chunks).toString());recovery.calls.push(b);
    if(recovery.mode==='refuse'){json(401,{error:{code:'revoked'}});return;}
    let project=recovery.projects.find(p=>p.key===b.request_id&&p.owner===recovery.instructor);
    if(!project){project={id:'recovery-'+recovery.projects.length,key:b.request_id,owner:recovery.instructor,title:b.title,cohort_id:b.cohort_id,profile_id:b.profile_id,members:b.members};recovery.projects.push(project);}
    if(recovery.mode==='lose'){recovery.mode='ok';res.writeHead(503);res.end('lost acknowledgement after commit');return;}
    if(recovery.mode==='hold'){recovery.mode='ok';recovery.held=()=>json(200,{project});return;}
    json(200,{project});return;
  }
  json(404,{reason:'run_not_found'});
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;

const SETUP = `(async () => {
  window.__team = ['seat-a', 'seat-b'];
  window.__roster = ['seat-a', 'seat-b', 'seat-c'];
  window.__puts = [];
  window.fetch = async (url, opts = {}) => {
    const u = String(url), method = opts.method || 'GET';
    const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
    if (u === '/connect/status') return json(200,{connected:true,instructor_id:'teacher-1',scopes:[{cohort:'c1',profiles:['pf']}]});
    if (u === '/v1/curriculum/director/projects') return json(200, { projects: [
      { id: 'p-1', title: '키오스크', cohort_id: 'c1', profile_id: 'pf', members: [...__team] },
      { id: 'p-other', title: '다른 수업', cohort_id: 'c2', profile_id: 'pf', members: ['x'] },
    ] });
    if (u === '/v1/curriculum/projects/p-1/members' && method === 'PUT') {
      const members = JSON.parse(opts.body).members; __puts.push(members);
      const missing = members.filter((m) => !__roster.includes(m));
      if (missing.length) return json(400, { error: { type: 'curriculum', code: 'members_not_in_roster', members: missing } });
      __team = [...members];
      return json(200, { project: { id: 'p-1', members: [...__team] } });
    }
    return json(404, { error: { type: 'not_found' } });
  };
  connected = true; cohort = 'c1'; board = { seats: [] };
  await chalkTeamMembers.load();
  return [...document.querySelectorAll('#team-project option')].map((o) => o.value);
})()`;
const add = (id) => `(() => { document.getElementById('team-seat').value = ${JSON.stringify(id)}; document.getElementById('team-add').requestSubmit(); })()`;
const save = `(async () => { const b = document.getElementById('team-save'); if (b.disabled) return 'disabled'; b.click(); for (let i = 0; i < 50 && document.getElementById('team-reload').disabled; i++) await new Promise((r) => setTimeout(r, 10)); await new Promise((r) => setTimeout(r, 20)); return 'clicked'; })()`;
const state = `({ team: __team, puts: __puts, status: document.getElementById('team-status').textContent, listed: [...document.querySelectorAll('#team-list li')].map((l) => l.dataset.member), saveDisabled: document.getElementById('team-save').disabled })`;

let browser;
try {
  browser = await launch(bin);
  await browser.send('Page.navigate',{url:origin+'/manage'});
  await new Promise(r=>setTimeout(r,100));
  await browser.load(html);
  // The helper's evaluate does not await a promise, so async steps go through CDP directly.
  const page = { eval: async (js) => {
    const r = await browser.send('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  } };
  assert.deepEqual(await page.eval(SETUP), ['p-1'], 'only this class\'s projects are offered');

  // Adding a member sends the existing team too.
  await page.eval(add('seat-c'));
  assert.equal(await page.eval(save), 'clicked');
  let s = await page.eval(state);
  assert.deepEqual(s.puts.at(-1), ['seat-a', 'seat-b', 'seat-c']);
  assert.deepEqual(s.team, ['seat-a', 'seat-b', 'seat-c'], 'no existing member was dropped');

  // A seat outside the roster: the Service's refusal is shown, the team and the draft stay.
  await page.eval(add('seat-zz'));
  await page.eval(save);
  s = await page.eval(state);
  assert.match(s.status, /수업 명단에 없는 학생입니다: seat-zz/);
  assert.deepEqual(s.team, ['seat-a', 'seat-b', 'seat-c']);
  assert.ok(s.listed.includes('seat-zz'), 'the instructor can still see and fix the refused seat');
  await page.eval(`document.querySelector('#team-list li[data-member="seat-zz"] button').click()`);

  // Removing needs the confirmation before the save opens.
  await page.eval(`document.querySelector('#team-list li[data-member="seat-b"] button').click()`);
  assert.equal(await page.eval(save), 'disabled', 'a removal cannot be saved unconfirmed');
  assert.ok((await page.eval(state)).listed.includes('seat-b'), 'the leaving member stays visible');

  // The team changes elsewhere before the save: nothing is sent, and the other change survives.
  await page.eval(`document.getElementById('team-confirm').click(); __roster.push('seat-late'); __team = [...__team, 'seat-late'];`);
  const before = (await page.eval(state)).puts.length;
  await page.eval(save);
  s = await page.eval(state);
  assert.equal(s.puts.length, before, 'a changed team stops the save');
  assert.match(s.status, /다른 곳에서 팀이 바뀌어/);
  assert.ok(s.listed.includes('seat-late'));
  assert.equal(s.saveDisabled, true, 'the removal must be confirmed again');

  await page.eval(`document.getElementById('team-confirm').click()`);
  await page.eval(save);
  s = await page.eval(state);
  assert.deepEqual([...s.team].sort(), ['seat-a', 'seat-c', 'seat-late'], 'only the confirmed removal left');
  // No student project and no active session: prepare a pair; a lost response reuses the same operation.
  await page.eval(`(async()=>{
    chalkTeamMembers.reset();connected=true;cohort='c1';board={seats:[],session:null};
    window.__prepared=[];window.__prepareCalls=[];window.__lose=true;window.__requestProjects={};window.__prepareRoster=['학생_하나','학생_둘'];
    window.fetch=async(url,opts={})=>{
      const json=(status,body)=>({ok:status<400,status,json:async()=>body});
      if(url==='/connect/status')return json(200,{connected:true,instructor_id:'teacher-1',scopes:[{cohort:'c1',profiles:['pf']}]});
      if(url==='/v1/curriculum/director/projects'&&opts.method==='POST'){
        const b=JSON.parse(opts.body);__prepareCalls.push(b);
        const missing=b.members.filter(m=>!__prepareRoster.includes(m));
        if(missing.length)return json(400,{error:{code:'members_not_in_roster',members:missing}});
        if(!__requestProjects[b.request_id]){
          const project={id:__prepared.length?'prepared-'+__prepared.length:'prepared-pair',title:b.title,cohort_id:b.cohort_id,profile_id:b.profile_id,members:b.members};
          __requestProjects[b.request_id]=project;__prepared.push(project);
        }
        if(__lose){__lose=false;throw Error('lost response after write');}
        return json(200,{project:__requestProjects[b.request_id]});
      }
      if(url==='/v1/curriculum/director/projects')return json(200,{projects:__prepared});
      if(String(url).endsWith('/status'))return json(404,{reason:'run_not_found',error:'class run not configured'});
      return json(404,{});
    };
    await chalkTeamMembers.load();
    document.getElementById('team-prepare-title').value='별 만들기 팀';
    document.getElementById('team-prepare-members').value='학생_하나\\n학생_둘';
  })()`);
  const prepare = `(async()=>{document.getElementById('team-prepare-form').requestSubmit();for(let i=0;i<100&&document.getElementById('team-prepare-go').disabled;i++)await new Promise(r=>setTimeout(r,10));return document.getElementById('team-prepare-status').textContent;})()`;
  assert.match(await page.eval(prepare),/같은 요청으로 다시 확인/);
  assert.equal(await page.eval(`document.getElementById('team-prepare-members').disabled`),true);
  assert.match(await page.eval(prepare),/준비했습니다/);
  const prepared=await page.eval(`({calls:__prepareCalls,projects:__prepared,selected:document.getElementById('team-project').value})`);
  assert.equal(prepared.projects.length,1);assert.equal(prepared.calls.length,2);
  assert.deepEqual(prepared.calls[0],prepared.calls[1],'retry preserves the operation and selected Korean members');
  assert.deepEqual(prepared.projects[0].members,['학생_하나','학생_둘']);assert.equal(prepared.selected,'prepared-pair');
  // A later refusal cannot settle an earlier committed-but-unacknowledged write (G15).
  await page.eval(`(async()=>{
    chalkTeamMembers.reset();connected=true;cohort='c1';board={seats:[],session:null};
    __prepared=[];__prepareCalls=[];__requestProjects={};__lose=true;
    await chalkTeamMembers.load();
    document.getElementById('team-prepare-title').value='응답 복구 팀';
    document.getElementById('team-prepare-members').value='학생_하나\\n학생_둘';
  })()`);
  assert.match(await page.eval(prepare),/같은 요청으로 다시 확인/);
  await page.eval(`__prepareRoster=['학생_하나']`);
  const refusedRetry=await page.eval(prepare);
  assert.doesNotMatch(refusedRetry,/저장하지 않았|준비하지 않았/,'refused replay cannot claim the first write was not saved');
  assert.match(refusedRetry,/확인하지 못했|확인되지 않/,'unresolved creation stays visibly uncertain');
  assert.equal(await page.eval(`document.getElementById('team-prepare-members').disabled`),true,'refused replay must not unlock a new operation');
  assert.equal(await page.eval(`document.getElementById('team-prepare-title').disabled`),true);
  assert.equal(await page.eval(`document.getElementById('team-prepare-go').textContent`),'준비 결과 다시 확인');
  await page.eval(`__prepareRoster=['학생_하나','학생_둘']`);
  assert.match(await page.eval(prepare),/준비했습니다/);
  const recovered=await page.eval(`({calls:__prepareCalls,projects:__prepared})`);
  assert.equal(recovered.calls.length,3);
  assert.deepEqual(recovered.calls[0],recovered.calls[1]);
  assert.deepEqual(recovered.calls[0],recovered.calls[2],'roster restoration reconciles the original operation');
  assert.equal(recovered.projects.length,1,'lost success, refused retry and restored roster never create a duplicate');
  assert.equal(await page.eval(`document.getElementById('team-prepare-members').disabled`),false,'confirmed success unlocks the form');
  // A first, definite refusal still permits correcting the roster input.
  await page.eval(`(async()=>{
    chalkTeamMembers.reset();connected=true;cohort='c1';board={seats:[],session:null};
    __prepared=[];__prepareCalls=[];__requestProjects={};__lose=false;__prepareRoster=['학생_하나'];
    await chalkTeamMembers.load();
    document.getElementById('team-prepare-title').value='명단 수정 팀';
    document.getElementById('team-prepare-members').value='학생_하나\\n학생_둘';
  })()`);
  assert.match(await page.eval(prepare),/수업 명단에 없는 학생/);
  assert.equal(await page.eval(`document.getElementById('team-prepare-members').disabled`),false,'definite first refusal permits correction');
  assert.equal(await page.eval(`__prepared.length`),0);
  await page.eval(`__prepareRoster=['학생_하나','학생_셋'];document.getElementById('team-prepare-members').value='학생_하나\\n학생_셋'`);
  assert.match(await page.eval(prepare),/준비했습니다/);
  assert.deepEqual(await page.eval(`__prepared[0].members`),['학생_하나','학생_셋']);
  // Missing run configuration opens the existing inline recovery form with Korean guidance.
  await page.eval(`(async()=>{board={session:{session_id:'run-pair'}};opsOn=true;opsBusy=false;await opsRefresh();})()`);
  assert.equal(await page.eval(`document.getElementById('ops-setup').open`),true);
  assert.match(await page.eval(`document.getElementById('ops-state').textContent`),/명단.*저장/);
  // Use real navigation and a server-side operation ledger for connection/reload recovery.
  const navigate=async()=>{const ready=browser.waitForEvent(m=>m.method==='Page.loadEventFired','manage reload');await browser.send('Page.navigate',{url:origin+'/manage'});await ready;};
  const reconnect=async(c='c1')=>page.eval(`(async()=>{connected=true;cohort=${JSON.stringify(c)};board={seats:[],session:null};await chalkTeamMembers.load();})()`);
  const begin=async(mode)=>{
    recovery.projects=[];recovery.calls=[];recovery.mode=mode;recovery.instructor='teacher-1';recovery.held=null;
    await navigate();await reconnect();
    await page.eval(`document.getElementById('team-prepare-title').value='복구 경로 팀';document.getElementById('team-prepare-members').value='학생_하나\\n학생_둘'`);
  };
  const assertRecovered=async()=>{
    assert.match(await page.eval(prepare),/준비했습니다/);
    assert.equal(recovery.projects.length,1,'recovery must reconcile one server project');
    assert(recovery.calls.every(b=>JSON.stringify(b)===JSON.stringify(recovery.calls[0])),'every recovery path preserves the original body and key');
    assert.equal(await page.eval(`JSON.parse(localStorage.getItem('chalk.project-preparation.v1')).operation`),null,'confirmation removes pending data but retains a revision fence');
    assert.equal(await page.eval(`document.getElementById('team-prepare-go').textContent`),'공동 프로젝트 준비');
  };
  await begin('lose');
  assert.match(await page.eval(prepare),/같은 요청으로 다시 확인/);
  recovery.mode='refuse';assert.match(await page.eval(prepare),/확인되지 않았/);
  await page.eval(`document.getElementById('disconnect').click()`);await reconnect();
  assert.equal(await page.eval(`document.getElementById('team-prepare-members').disabled`),true,'connection recovery cannot unlock a new creation');
  recovery.mode='ok';await assertRecovered();

  await begin('lose');assert.match(await page.eval(prepare),/같은 요청으로 다시 확인/);
  const reloadReady=browser.waitForEvent(m=>m.method==='Page.loadEventFired','real page reload');
  await browser.send('Page.reload',{ignoreCache:true});await reloadReady;await reconnect();
  assert.equal(recovery.calls.length,1,'reload never automatically retries');
  assert.equal(await page.eval(`document.getElementById('team-prepare-members').disabled`),true,'reload restores locked inputs');
  await assertRecovered();

  await begin('hold');
  await page.eval(`document.getElementById('team-prepare-form').requestSubmit()`);
  for(let i=0;i<100&&!recovery.held;i++)await new Promise(r=>setTimeout(r,10));
  assert(recovery.held,'server committed before connection interruption');
  await page.eval(`document.getElementById('disconnect').click()`);recovery.held();await reconnect();
  await assertRecovered();

  await begin('lose');assert.match(await page.eval(prepare),/같은 요청으로 다시 확인/);
  await page.eval(`document.getElementById('disconnect').click()`);recovery.instructor='teacher-2';await reconnect();
  await page.eval(prepare);assert.equal(recovery.calls.length,1,'another instructor cannot replay or replace the operation');
  assert.equal(await page.eval(`document.getElementById('team-prepare-members').value`),'','pending student IDs stay hidden from a different instructor');
  recovery.instructor='teacher-1';await reconnect('c2');await page.eval(prepare);assert.equal(recovery.calls.length,1,'another cohort cannot replay or replace the operation');
  await reconnect();await assertRecovered();

  await begin('lose');assert.match(await page.eval(prepare),/같은 요청으로 다시 확인/);
  const {targetId}=await browser.send('Target.createTarget',{url:origin+'/manage'});
  try{
    const {sessionId}=await browser.send('Target.attachToTarget',{targetId,flatten:true});
    const otherEval=async expression=>{const r=await browser.send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},sessionId);if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value;};
    for(let i=0;i<100&&!(await otherEval(`typeof chalkTeamMembers!=='undefined'`));i++)await new Promise(r=>setTimeout(r,20));
    await otherEval(`(async()=>{connected=true;cohort='c1';board={seats:[],session:null};await chalkTeamMembers.load();})()`);
    assert.equal(await otherEval(`document.getElementById('team-prepare-members').disabled`),true,'a second tab restores the original unresolved operation');
    assert.match(await otherEval(prepare),/준비했습니다/);
    assert.equal(recovery.projects.length,1);assert.deepEqual(recovery.calls[0],recovery.calls[1]);
    for(let i=0;i<100&&(await page.eval(`document.getElementById('team-prepare-go').textContent`))!=='공동 프로젝트 준비';i++)await new Promise(r=>setTimeout(r,10));
    assert.equal(await page.eval(`document.getElementById('team-prepare-members').value`),'','remote reconciliation clears the stale retry form');
  }finally{await browser.send('Target.closeTarget',{targetId});}

  // G17: the storage notification is asynchronous. A stale retry must keep its
  // submitted identity even when another tab settles before it acquires the lock.
  await begin('lose');assert.match(await page.eval(prepare),/같은 요청으로 다시 확인/);
  await page.eval(`window.__delayStorage=true`);
  const competing=await browser.send('Target.createTarget',{url:origin+'/manage'});
  try{
    const {sessionId}=await browser.send('Target.attachToTarget',{targetId:competing.targetId,flatten:true});
    const other=async expression=>{const r=await browser.send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},sessionId);if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value;};
    for(let i=0;i<100&&!(await other(`typeof chalkTeamMembers!=='undefined'`));i++)await new Promise(r=>setTimeout(r,20));
    await other(`(async()=>{connected=true;cohort='c1';board={seats:[],session:null};await chalkTeamMembers.load();})()`);
    assert.match(await other(prepare),/준비했습니다/);
    assert.equal(await page.eval(`document.getElementById('team-prepare-go').textContent`),'준비 결과 다시 확인','storage delivery is deliberately delayed');
    const sent=recovery.calls.length;
    await page.eval(prepare);
    assert.equal(recovery.calls.length,sent,'a competing stale retry cannot become a fresh POST');
    assert.equal(recovery.projects.length,1,'one project per original intent despite delayed storage notification');
    assert.equal(await page.eval(`document.getElementById('team-prepare-members').value`),'','stale retry reconciles the form without sending');
  }finally{await browser.send('Target.closeTarget',{targetId:competing.targetId});}

  await begin('ok');
  await page.eval(`void (window.__lockTask=navigator.locks.request('chalk.project-preparation.v1',()=>new Promise(r=>{window.__releaseLock=r;})))`);
  for(let i=0;i<100&&!(await page.eval(`typeof __releaseLock==='function'`));i++)await new Promise(r=>setTimeout(r,10));
  assert.match(await page.eval(prepare),/다른 화면/);assert.equal(recovery.calls.length,0,'another lock holder prevents a competing key or write');
  await page.eval(`(async()=>{__releaseLock();await __lockTask;})()`);await assertRecovered();

  await begin('ok');
  await page.eval(`void Object.defineProperty(window,'localStorage',{configurable:true,get(){throw Error('storage unavailable');}})`);
  assert.match(await page.eval(prepare),/요청을 보내지 않습니다/);
  assert.equal(recovery.calls.length,0,'unavailable persistence stops before any write');
} finally {
  try { await browser?.close(); } finally { await new Promise(r=>{server.closeAllConnections();server.close(r);}); }
}
console.log('PASS durable refused-retry/connection/reload/in-flight recovery and identity isolation; pair preparation, lost-response/refused-retry recovery, definite refusal and missing-run guidance; team-members browser: existing members kept, roster refusal shown, removal confirmed, concurrent change preserved');
