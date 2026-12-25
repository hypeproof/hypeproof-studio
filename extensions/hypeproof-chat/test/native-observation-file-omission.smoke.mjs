import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { assessmentBatch } from '../src/crHostWiring.ts';
import { observationOutboundItems } from '../src/outboundConsent.ts';
import { summarizeFiles } from '../src/observationFileRecord.ts';
import { findChromium, launch } from './lib/headless-chromium.mjs';
import { context, observationHost } from './native-observation-host-harness.mjs';

// No renderer fallback: these cases require the real buttons, host handler and visible result.
const bin = findChromium();
assert.ok(bin, 'Chromium is required for observation file omission cases');
const top = fs.mkdtempSync(path.join(fileURLToPath(new URL('.', import.meta.url)), '.observation-'));
const ui = await build({stdin:{contents:`import React,{useEffect} from 'react';
  import {createRoot} from 'react-dom/client';
  import {NativeObservationPanel} from './src/NativeObservationPanel';
  function Screen(){useEffect(()=>{window.__mounted=true},[]);return <NativeObservationPanel scope="${context.scope}"/>}
  window.__root=createRoot(document.getElementById('root'));window.__root.render(<Screen/>);`,
  resolveDir:fileURLToPath(new URL('../webview-ui/', import.meta.url)),loader:'tsx'},
  bundle:true,platform:'browser',format:'iife',write:false,logLevel:'silent'});
const browser = await launch(bin);
const tick = () => new Promise(resolve => setTimeout(resolve, 20));
async function until(check, label) {
  for (let end = Date.now() + 10000; Date.now() < end;) {
    if (await check()) return;
    await tick();
  }
  assert.fail(`timed out: ${label}`);
}
const oversized = 'SECRET_MARK' + '가'.repeat(6663) + 'x'; // 11 + 19,989 + 1 bytes
const small = 'const b = 1;' + ' '.repeat(88);
assert.equal(Buffer.byteLength(oversized), 20001);
assert.equal(Buffer.byteLength(small), 100);
const pair = (name = 'a.ts') => [{name,content:oversized},{name:'b.ts',content:small}];

async function screen(host) {
  await browser.evaluate('window.__root?.unmount()');
  await browser.load(`<div id="root"></div><script>window.__mounted=false;window.__posted=[];
    window.acquireVsCodeApi=()=>({postMessage:m=>window.__posted.push(m),getState(){},setState(){}});
    </script><script>${ui.outputFiles[0].text.replaceAll('</script','<\\/script')}</script>`);
  await until(() => browser.evaluate('window.__mounted'), 'panel mounted with its host listener');
  await browser.evaluate(`document.querySelector('.hps-native-observation > summary').click()`);
  let posted = 0;
  async function deliver() {
    for (const message of host.posts.slice(posted)) {
      if (message.type === 'observationState') await browser.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(message)}}))`);
    }
    posted = host.posts.length;
    await browser.send('Runtime.evaluate', {expression:'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))',awaitPromise:true});
  }
  async function press(label, type) {
    await browser.evaluate(`(()=>{const button=[...document.querySelectorAll('button')].find(e=>e.innerText===${JSON.stringify(label)});
      if(!button||button.disabled)throw Error('button unavailable: '+${JSON.stringify(label)});button.click()})()`);
    await until(() => browser.evaluate(`window.__posted.some(m=>m.type===${JSON.stringify(type)})`), `button sends ${type}`);
    const messages = await browser.evaluate('window.__posted.splice(0)');
    const message = messages.find(m => m.type === type);
    assert.equal(messages.filter(m => m.type === type).length, 1);
    return message;
  }
  async function open() {
    await host.handle(await press('이 작업의 기록 확인', 'observationOpen'));
    await deliver();
    await until(() => browser.evaluate(`!!document.querySelector('.hps-observation-files')`), 'file lists shown');
  }
  async function start() {
    await browser.evaluate(`(()=>{const details=[...document.querySelectorAll('details')].find(e=>e.querySelector('summary')?.innerText==='평가에 보낼 기록 보기');if(!details.open)details.querySelector('summary').click()})()`);
    assert.doesNotMatch(await browser.evaluate('document.body.innerText'), /SECRET_MARK/);
    await browser.evaluate(`document.querySelector('input[type=checkbox]').click()`);
    await until(() => browser.evaluate(`[...document.querySelectorAll('button')].some(e=>e.innerText==='관찰 받기'&&!e.disabled)`), 'consent enables assessment');
    const message = await press('관찰 받기', 'observationAssess');
    return {done:host.handle(message).then(deliver)};
  }
  return {host,open,start,deliver,
    async assess() { const {done} = await start(); await done; },
    async cancel() { await host.handle(await press('관찰 취소', 'observationCancel')); },
    async files() { return browser.evaluate(`Object.fromEntries([...document.querySelectorAll('.hps-observation-files > div')].map(e=>[e.querySelector('h4').innerText,[...e.querySelectorAll('li')].map(li=>li.innerText)]))`); },
    async text() { return browser.evaluate('document.body.innerText'); },
    async result() { return browser.evaluate(`[...document.querySelectorAll('.hps-native-observation article')].map(e=>({text:e.innerText,quotes:[...e.querySelectorAll('blockquote')].map(q=>q.innerText)}))`); },
  };
}
async function recorded(files = pair()) {
  const host = observationHost(top);
  await host.write(files);
  const view = await screen(host);
  await view.open();
  return view;
}
async function assertOmitted(view, names = ['src/a.ts']) {
  const lists = await view.files();
  const omitted = lists['누락된 파일'];
  assert.equal(omitted.length, names.length);
  for (const name of names) {
    const row = omitted.find(text => text.startsWith(name + ' ·'));
    assert.ok(row, `${name} is shown with its folder: ${JSON.stringify(lists)}`);
    assert.match(row, /20,001바이트 > 20,000바이트 한도/);
    assert.match(row, /남은 기록:.*내용은 기록하지 않았습니다/);
  }
  assert.ok(lists['확보한 파일'].some(row => row.startsWith('b.ts · 100바이트')));
  assert.doesNotMatch(await view.text(), /SECRET_MARK/);
}
async function assertResult(view) {
  const state = view.host.posts.filter(m => m.type === 'observationState').at(-1);
  assert.equal(state.error, null, JSON.stringify(state));
  assert.equal(view.host.confirmations.length, view.host.requests.length, 'every request passed host confirmation');
  assert.ok(view.host.requests.length > 0, 'the actual assessment HTTP path ran');
  const body = view.host.requests.at(-1);
  assert.match(JSON.stringify(body), /const b = 1;/);
  assert.doesNotMatch(JSON.stringify(body), /SECRET_MARK|file_record|사본에서 제외/);
  assert.deepEqual(body.events.map(e => e.seq), body.events.map((_, i) => i + 1));
  const artifact = body.events.find(e => e.kind === 'artifact' && e.text.startsWith('b.ts\n'));
  assert.ok(artifact);
  const user = body.events.find(e => e.kind === 'user' && e.text === '파일을 만들어 줘');
  assert.ok(user);
  assert.ok(state.findings.some(f => f.status === 'observed'
    && f.evidence.some(e => e.event_id === user.id && e.quote === user.text)
    && f.evidence.some(e => e.event_id === artifact.id)), 'the same finding cites human and artifact evidence');
  assert.ok(state.findings.some(f => f.status === 'observed' && f.evidence.some(e => e.event_id === artifact.id && e.quote.includes('const b = 1;'))));
  await until(async () => (await view.result()).some(f => f.text.includes('b.ts에서 작업 결과를 확인했어요.')), 'b.ts finding rendered');
  const result = await view.result();
  assert.ok(result.some(f => f.quotes.some(q => (/b\.ts\s+const b = 1;/).test(q) && q.includes(artifact.id))), 'visible citation names b.ts and its real captured event');
  assert.ok(result.some(f => f.quotes.some(q => q.includes(user.text) && q.includes(user.id))), 'visible citation includes the actual user request');
  assert.doesNotMatch(JSON.stringify(result), /SECRET_MARK/);
}

// TC-1041
async function test_tc_1041_screen_shows_a_ts_omitted_and_b_ts_captured() {
  const view = await recorded();
  const {captured, omitted} = summarizeFiles(view.host.snapshot().events);
  assert.deepEqual(captured.map(f => f.name), ['b.ts']);
  assert.deepEqual(omitted.map(f => f.name), ['a.ts']);
  await assertOmitted(view, ['a.ts']);
  const lists = await view.files();
  assert.equal(lists['확보한 파일'].length, 1);
  assert.doesNotMatch(lists['확보한 파일'].join(), /a\.ts/);
  assert.doesNotMatch(lists['누락된 파일'].join(), /b\.ts/);
}

// TC-1042
// Scenario review:37532:REQ-1006:1
async function test_tc_1042_omitted_entry_shows_path_size_and_reason() {
  const view = await recorded([...pair('src/a.ts'), {name:'test/a.ts',content:oversized}]);
  await assertOmitted(view, ['src/a.ts', 'test/a.ts']);
  const {omitted} = summarizeFiles(view.host.snapshot().events);
  assert.deepEqual(omitted.map(f => f.name).sort(), ['src/a.ts', 'test/a.ts']);
  assert.ok(omitted.every(f => f.bytes === 20001 && /20,001바이트 > 20,000바이트 한도/.test(f.reason)));
}

// TC-1043
async function test_tc_1043_omitted_content_is_not_in_the_evaluation_input() {
  const view = await recorded();
  const snapshot = view.host.snapshot();
  const body = assessmentBatch(snapshot);
  assert.doesNotMatch(JSON.stringify(snapshot), /SECRET_MARK/);
  assert.doesNotMatch(JSON.stringify(body), /SECRET_MARK|file_record|사본에서 제외/);
  assert.doesNotMatch(JSON.stringify(observationOutboundItems(body.events)), /SECRET_MARK/);
  await view.assess();
  await assertResult(view);
}

// TC-1044
async function test_tc_1044_limit_is_20000_bytes_inclusive() {
  const exact = '가'.repeat(6666) + 'xx';
  assert.equal(Buffer.byteLength(exact), 20000);
  const view = await recorded([{name:'exact.ts',content:exact,tool:'Edit'}, {name:'over.ts',content:oversized,tool:'MultiEdit'}]);
  const snapshot = view.host.snapshot();
  const {captured, omitted} = summarizeFiles(snapshot.events);
  assert.deepEqual(captured.map(f => f.name), ['exact.ts']);
  assert.deepEqual(omitted.map(f => f.name), ['over.ts']);
  const artifact = snapshot.events.find(e => e.kind === 'artifact');
  assert.equal('original_length' in artifact, false);
  assert.ok(artifact.text.endsWith(exact));
  assert.equal(snapshot.events.find(e => e.file_record?.state === 'omitted').kind, 'tool_result');
  assert.notEqual(snapshot.incomplete, true);
  const lists = await view.files();
  assert.deepEqual(lists['확보한 파일'], ['exact.ts · 20,000바이트']);
  assert.equal(lists['누락된 파일'].length, 1);
  assert.match(lists['누락된 파일'][0], /^over\.ts · 20,001바이트.*20,001바이트 > 20,000바이트 한도/);
  // Keep the original single-byte boundary assertion as well.
  const ascii = await recorded([{name:'exact.ts',content:'x'.repeat(20000)}, {name:'over.ts',content:'x'.repeat(20001)}]);
  const event = ascii.host.snapshot().events.find(e => e.kind === 'artifact');
  assert.equal(event.text.length, 20000);
  assert.equal('original_length' in event, false);
  assert.deepEqual((await ascii.files())['확보한 파일'], ['exact.ts · 20,000바이트']);
  assert.equal((await ascii.files())['누락된 파일'].length, 1);
}

// TC-1045
// Scenario review:37532:TC-1045:1
async function test_tc_1045_round_with_omitted_and_captured_file_is_evaluated_from_b_ts() {
  const first = await recorded();
  const restored = observationHost(top, {root:first.host.root,saved:first.host.saved()});
  const view = await screen(restored);
  await view.open();
  await assertOmitted(view, ['a.ts']);
  await view.assess();
  await assertResult(view);
}

async function test_artifact_only_finding_is_rejected_and_valid_retry_succeeds() {
  const view = await recorded(pair('src/a.ts'));
  view.host.setMode('artifact-only');
  await view.assess();
  assert.equal(view.host.requests.length, 1);
  assert.match(await view.text(), /관찰 결과를 확인하지 못했습니다.*missing_human_evidence/);
  assert.deepEqual(await view.result(), []);
  assert.equal(view.host.saved().some(([key]) => key.startsWith('hps.observation.result.')), false);
  await assertOmitted(view);
  view.host.setMode('success');
  await view.assess();
  await assertResult(view);
  await assertOmitted(view);
  assert.equal(view.host.requests.length, 2);
  assert.deepEqual(view.host.requests[0], view.host.requests[1]);
}

// Scenario review:37532:REQ-1006:2
async function test_network_failure_keeps_visible_omitted_path() {
  const view = await recorded(pair('src/a.ts'));
  const before = view.host.snapshot();
  view.host.setMode('error');
  await view.assess();
  assert.equal(view.host.requests.length, 1);
  assert.match(await view.text(), /관찰 결과를 확인하지 못했습니다.*network_error/);
  await assertOmitted(view);
  assert.deepEqual(view.host.snapshot(), before);
}

// Scenario review:37532:REQ-1006:3
async function test_cancel_preserves_path_and_can_retry() {
  const view = await recorded(pair('src/a.ts'));
  const before = view.host.snapshot();
  view.host.setMode('pending');
  const {done} = await view.start();
  await until(() => view.host.waiting, 'assessment in flight');
  await view.cancel();
  await done;
  assert.match(await view.text(), /관찰을 취소했습니다/);
  await assertOmitted(view);
  assert.deepEqual(view.host.snapshot(), before);
  view.host.setMode('success');
  await view.assess();
  await assertOmitted(view);
  await assertResult(view);
  assert.deepEqual(view.host.requests[0], view.host.requests[1]);
}

// Scenario review:37532:REQ-1006:4
async function test_network_retry_keeps_path_and_cites_captured_file() {
  const view = await recorded(pair('src/a.ts'));
  view.host.setMode('error');
  await view.assess();
  assert.match(await view.text(), /관찰 결과를 확인하지 못했습니다.*network_error/);
  await assertOmitted(view);
  view.host.setMode('success');
  await view.assess();
  await assertOmitted(view);
  await assertResult(view);
  assert.equal(view.host.requests.length, 2);
  assert.deepEqual(view.host.requests[0], view.host.requests[1]);
}

// Scenario review:37532:REQ-1006:5
async function test_reopen_restores_path_size_reason_and_captured_evidence() {
  const first = await recorded(pair('src/a.ts'));
  const before = first.host.snapshot();
  const host = observationHost(top, {root:first.host.root,saved:first.host.saved()});
  const view = await screen(host);
  await view.open();
  assert.deepEqual(host.snapshot(), before);
  await assertOmitted(view);
  await view.assess();
  await assertResult(view);
  // A second reopen validates and displays the persisted result, without evaluating again.
  const reopened = await screen(observationHost(top, {root:host.root,saved:host.saved()}));
  await reopened.open();
  await assertOmitted(reopened);
  assert.equal(reopened.host.requests.length, 0);
  assert.ok((await reopened.result()).some(f => f.quotes.some(q => (/b\.ts\s+const b = 1;/).test(q))));
  assert.doesNotMatch(await reopened.text(), /SECRET_MARK/);
}

try {
  for (const test of [test_tc_1041_screen_shows_a_ts_omitted_and_b_ts_captured,
    test_tc_1042_omitted_entry_shows_path_size_and_reason,
    test_tc_1043_omitted_content_is_not_in_the_evaluation_input,
    test_tc_1044_limit_is_20000_bytes_inclusive,
    test_tc_1045_round_with_omitted_and_captured_file_is_evaluated_from_b_ts,
    test_artifact_only_finding_is_rejected_and_valid_retry_succeeds,
    test_network_failure_keeps_visible_omitted_path, test_cancel_preserves_path_and_can_retry,
    test_network_retry_keeps_path_and_cites_captured_file, test_reopen_restores_path_size_reason_and_captured_evidence]) {
    await test();
    console.log(`PASS ${test.name}`);
  }
} finally {
  await browser.close();
  fs.rmSync(top, {recursive:true,force:true});
}
