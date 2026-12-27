import test from 'node:test';
import assert from 'node:assert/strict';
import {createPreparationOwner} from '../src/lib/project-preparation.ts';

const context=(intent='intent-1')=>({instructor:'강사_하나',cohort:'c1',profiles:['pf'],draft:{title:intent,profile_id:'pf',members:['학생_하나','학생_둘']}});
function fixture() {
  const values=new Map();let locked=false,serial=0;
  const io={storage:()=>({getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)}),uuid:()=>`operation-${String(++serial).padStart(16,'0')}`,
    lock:async(_key,work)=>{if(locked)return work(false);locked=true;try{return await work(true);}finally{locked=false;}}};
  return {values,io,tab:()=>createPreparationOwner(io)};
}
const success=id=>({ok:true,status:200,data:{project:{id}}});
const refuse={ok:false,status:401,data:null};
const lost={ok:false,status:503,data:null};

test('a retry captured before shared settlement cannot become a fresh creation',async()=>{
  const f=fixture(),a=f.tab();let calls=0;
  await a.claim(a.ticket(),async()=>context(),async()=>{calls++;return lost;});
  const b=f.tab(),stale=b.ticket();
  await a.claim(a.ticket(),async()=>context(),async()=>{calls++;return success('p1');});
  const result=await b.claim(stale,async()=>context(),async()=>{calls++;return success('duplicate');});
  assert.equal(result.kind,'stale');assert.equal(calls,2);assert.equal(b.view().pending,null);
  assert.notEqual(b.ticket().revision,'','settlement retains a fence without member data');
});

test('a fresh form captured before another tab completes also cannot create twice',async()=>{
  const f=fixture(),a=f.tab(),b=f.tab(),stale=b.ticket();let calls=0;
  await a.claim(a.ticket(),async()=>context(),async()=>{calls++;return success('p1');});
  assert.equal((await b.claim(stale,async()=>context(),async()=>{calls++;return success('duplicate');})).kind,'stale');
  assert.equal(calls,1);
});

test('v1 migration preserves identity; timeout, refused replay and reload never settle it',async()=>{
  const f=fixture(),body={...context().draft,cohort_id:'c1',request_id:'legacy-operation-1234'};
  f.values.set('chalk.project-preparation.v1',JSON.stringify({version:1,instructor:context().instructor,body}));
  for(const response of [lost,refuse,lost]){
    const tab=f.tab();const r=await tab.claim(tab.ticket(),async()=>context(),async op=>{assert.deepEqual(op.body,body);return response;});
    assert.equal(r.kind,'pending');assert.deepEqual(tab.read().pending.body,body);
  }
  const tab=f.tab();assert.equal((await tab.claim(tab.ticket(),async()=>context(),async()=>success('p1'))).kind,'confirmed');
  const raw=JSON.parse([...f.values.values()][0]);assert.equal(raw.operation,null);assert(!JSON.stringify(raw).includes('학생'));
});

test('identity, malformed persistence and failed persistence prevent dispatch',async()=>{
  const f=fixture(),a=f.tab();await a.claim(a.ticket(),async()=>context(),async()=>lost);
  const b=f.tab();let calls=0;const send=async()=>{calls++;return success('p1');};
  assert.equal((await b.claim(b.ticket(),async()=>({...context(),instructor:'other'}),send)).kind,'scope');
  f.values.set('chalk.project-preparation.v1','malformed');assert.equal((await b.claim(b.ticket(),async()=>context(),send)).kind,'fault');
  f.values.clear();const broken=createPreparationOwner({...f.io,storage:()=>({getItem:()=>null,setItem:()=>{throw Error('quota');}})});
  assert.equal((await broken.claim(broken.ticket(),async()=>context(),send)).kind,'fault');assert.equal(calls,0);
});

// Independent server model: commits are keyed by instructor + request_id, while
// the invariant is keyed by USER INTENT (title), never by the owner's ticket.
// Scheduler controls preflight, server commit, reply/loss, resets, reloads and
// delayed storage delivery separately. No storage event is required for safety.
test('256 seeded two-tab schedules create at most one project per intent',async()=>{
  const coverage={stale:0,pending:0,confirmed:0,refused:0,busy:0,reload:0,reset:0,notification:0,commits:0};
  for(let seed=1;seed<=256;seed++){
    let rng=seed;const random=n=>{rng=(Math.imul(rng,1664525)+1013904223)>>>0;return Math.floor(rng/4294967296*n);};
    const f=fixture(),server=new Map(),byIntent=new Map(),waiting=[],running=new Set();let nextIntent=1;
    const tabs=[0,1].map(()=>({owner:f.tab(),draft:'intent-1',generation:0,busy:false}));
    const flush=async()=>{for(let i=0;i<12;i++)await Promise.resolve();};
    function start(tab){
      if(tab.busy)return;
      const op=tab.owner.view().pending,intent=op?.body.title??tab.draft;if(!intent)return;
      const ticket=tab.owner.ticket(),generation=tab.generation;tab.busy=true;
      const task=tab.owner.claim(ticket,()=>new Promise(resolve=>waiting.push({kind:'preflight',finish:()=>resolve(generation===tab.generation?context(intent):null)})),
        sent=>new Promise(resolve=>waiting.push({kind:'server',finish:()=>{
          const choice=random(4);
          if(choice===0){resolve(refuse);return;}
          if(choice===1){resolve(lost);return;}
          const key=sent.instructor+':'+sent.body.request_id;
          if(!server.has(key)){
            const project='p'+server.size;server.set(key,project);coverage.commits++;
            const ids=byIntent.get(sent.body.title)??new Set();ids.add(project);byIntent.set(sent.body.title,ids);
            assert.equal(ids.size,1,`seed ${seed}: duplicate project for ${sent.body.title}`);
          }
          resolve(choice===2?lost:success(server.get(key)));
        }}))).then(result=>{
          if(result.kind in coverage)coverage[result.kind]++;
          if(generation!==tab.generation)return;
          tab.busy=false;
          if(['stale','confirmed'].includes(result.kind))tab.draft=null;
        });
      running.add(task);task.finally(()=>running.delete(task));
    }
    for(let step=0;step<200;step++){
      const tab=tabs[random(2)],action=random(8);
      if(action<3)start(tab);
      else if(action===3&&waiting.length)waiting.splice(random(waiting.length),1)[0].finish();
      else if(action===4){const before=tab.owner.view(),after=tab.owner.read();if(before.revision!==after.revision)tab.draft=null;coverage.notification++;}
      else if(action===5){tab.generation++;tab.busy=false;tab.owner=f.tab();tab.draft=null;coverage.reload++;}
      else if(action===6){tab.generation++;tab.busy=false;tab.owner.read();tab.draft=null;coverage.reset++;}
      else if(!tab.busy&&!tab.owner.read().pending){tab.draft='intent-'+(++nextIntent);}
      await flush();
    }
    // Finish every admitted action. Do not silently leave failed promises pending.
    while(waiting.length||running.size){if(waiting.length)waiting.shift().finish();await flush();}
    await Promise.all(running);
    for(const ids of byIntent.values())assert.equal(ids.size,1,`seed ${seed}`);
  }
  for(const [path,count] of Object.entries(coverage))assert(count>0,`scheduler must exercise ${path}`);
  console.log('model coverage',JSON.stringify(coverage));
});
