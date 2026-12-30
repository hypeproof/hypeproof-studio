import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { OBSERVATION_EVENT_CAP } from '../src/nativeObservationRecorder.ts';
import { findChromium, launch } from './lib/headless-chromium.mjs';
import { context, observationHost } from './native-observation-host-harness.mjs';

// The real host handler (observationOpen / observationAssess) and the real panel; only the Service HTTP boundary is scripted.
const top = fs.mkdtempSync(path.join(fileURLToPath(new URL('.', import.meta.url)), '.observation-cap-'));
const small = [{name: 'b.ts', content: 'const b = 1;' + ' '.repeat(88)}];
const REFUSED = '빠진 기록이 있어 관찰을 요청할 수 없습니다';
const INTACT = '나머지 기록은 그대로 있습니다';

async function round({cut = false, cap = false} = {}) {
  const host = observationHost(top);
  await host.write(small);
  await host.handle({type: 'observationOpen'});
  const rec = host.p.nativeObservation;
  if (cut) rec.record('t-cut', 'user', 'x'.repeat(25000));
  if (cap) {
    while (rec.batch.events.length < OBSERVATION_EVENT_CAP) rec.record('t-fill', 'user', 'a');
    assert.throws(() => rec.record('t-lost', 'user', 'dropped'), /observation_capacity/);
  }
  host.p.persistObservation(rec);
  await host.p.observationWrites;
  return host;
}
const assess = host => host.handle({type: 'observationAssess', scope: context.scope,
  eventIds: host.p.nativeObservation.batch.events.map(e => e.id)});
const states = host => host.posts.filter(m => m.type === 'observationState');

async function test_req_1408_cut_only_round_is_sent_with_the_limited_scope() {
  const host = await round({cut: true});
  await assess(host);
  assert.equal(host.confirmations.length, 1, 'outbound confirmation came first');
  assert.equal(host.requests.length, 1);
  assert.doesNotMatch(JSON.stringify(host.requests[0]), /original_length|kept_length/);
  assert.equal(states(host).at(-1).error, null);
}
async function test_req_1408_cap_dropped_round_is_refused() {
  const host = await round({cap: true});
  await assess(host);
  assert.match(states(host).at(-1).error, new RegExp(REFUSED));
  assert.equal(host.confirmations.length, 0);
  assert.equal(host.requests.length, 0);
}
async function test_req_1408_cap_dropped_round_with_a_cut_event_is_refused() {
  const host = await round({cut: true, cap: true});
  assert.ok(host.p.nativeObservation.guidance, 'a cut event is recorded, so the old check would pass');
  await assess(host);
  const last = states(host).at(-1);
  assert.match(last.error, new RegExp(REFUSED));
  assert.equal(host.confirmations.length, 0);
  assert.equal(host.requests.length, 0);
  assert.doesNotMatch(String(last.guidance ?? ''), new RegExp(INTACT));
}
async function test_req_1409_reloaded_cap_dropped_round_is_refused_and_not_called_intact() {
  const first = await round({cut: true, cap: true});
  const reloaded = observationHost(top, {saved: first.saved()});
  await reloaded.handle({type: 'observationOpen'});
  const opened = states(reloaded).at(-1);
  assert.doesNotMatch(String(opened.guidance ?? ''), new RegExp(INTACT));
  await assess(reloaded);
  assert.match(states(reloaded).at(-1).error, new RegExp(REFUSED));
  assert.equal(reloaded.confirmations.length, 0);
  assert.equal(reloaded.requests.length, 0);
  for (const m of reloaded.posts) assert.doesNotMatch(JSON.stringify(m), new RegExp(INTACT));
}

async function test_req_1410_guidance_reaches_the_student_screen_beside_the_request() {
  const bin = findChromium();
  assert.ok(bin, 'Chromium is required for the observation guidance case');
  const ui = await build({stdin: {contents: `import React,{useEffect} from 'react';
    import {createRoot} from 'react-dom/client';
    import {NativeObservationPanel} from './src/NativeObservationPanel';
    function Screen(){useEffect(()=>{window.__mounted=true},[]);return <NativeObservationPanel scope="${context.scope}"/>}
    window.__root=createRoot(document.getElementById('root'));window.__root.render(<Screen/>);`,
    resolveDir: fileURLToPath(new URL('../webview-ui/', import.meta.url)), loader: 'tsx'},
    bundle: true, platform: 'browser', format: 'iife', write: false, logLevel: 'silent'});
  const browser = await launch(bin);
  const tick = () => new Promise(r => setTimeout(r, 20));
  async function until(check, label) {
    for (let end = Date.now() + 10000; Date.now() < end;) { if (await check()) return; await tick(); }
    assert.fail(`timed out: ${label}`);
  }
  const host = await round({cut: true});
  await browser.load(`<div id="root"></div><script>window.__mounted=false;window.__posted=[];
    window.acquireVsCodeApi=()=>({postMessage:m=>window.__posted.push(m),getState(){},setState(){}});
    </script><script>${ui.outputFiles[0].text.replaceAll('</script', '<\\/script')}</script>`);
  await until(() => browser.evaluate('window.__mounted'), 'panel mounted');
  await browser.evaluate(`document.querySelector('.hps-native-observation > summary').click()`);
  await browser.evaluate(`[...document.querySelectorAll('button')].find(e=>e.innerText==='이 작업의 기록 확인').click()`);
  await until(() => browser.evaluate(`window.__posted.some(m=>m.type==='observationOpen')`), 'open pressed');
  const before = host.posts.length;
  await host.handle({type: 'observationOpen'});
  const deliver = async () => {
    for (const m of host.posts.slice(before).filter(m => m.type === 'observationState'))
      await browser.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(m)}}))`);
  };
  await deliver();
  const guidance = host.p.nativeObservation.guidance;
  assert.match(guidance, /25000자 중 20000자/);
  const text = () => browser.evaluate('document.body.innerText');
  await until(async () => (await text()).includes(guidance), 'guidance rendered');
  // beside the request button: the same container holds both
  assert.equal(await browser.evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(e=>e.innerText==='관찰 받기');
    const p=[...document.querySelectorAll('p')].find(e=>e.innerText.includes('잘렸습니다'));return !!b&&!!p&&b.parentElement===p.parentElement})()`), true);
  // a refused or corrected state arrives again: the note stays
  await browser.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify({type: 'observationState', batch: host.snapshot(), error: '보내지 않았습니다. 기록은 그대로 있습니다.', guidance})}}))`);
  await until(async () => (await text()).includes('보내지 않았습니다'), 'refusal shown');
  assert.ok((await text()).includes(guidance), 'guidance stays after a later state');
  // another scope: it goes
  await browser.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:{type:'config',config:{profile:{observation:{scope:'synthetic-b'}}}}}))`);
  await until(async () => !(await text()).includes(guidance), 'guidance removed on scope change');
}

for (const t of [test_req_1408_cut_only_round_is_sent_with_the_limited_scope,
  test_req_1408_cap_dropped_round_is_refused,
  test_req_1408_cap_dropped_round_with_a_cut_event_is_refused,
  test_req_1409_reloaded_cap_dropped_round_is_refused_and_not_called_intact,
  test_req_1410_guidance_reaches_the_student_screen_beside_the_request]) {
  await t();
  console.log('PASS ' + t.name);
}
fs.rmSync(top, {recursive: true, force: true});
process.exit(0);
