// Real /sharing route and browser input; only the Service responses are synthetic.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';
const { default: app } = await import('../src/index.ts');
const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER === '1') throw Error('sharing-withdraw.browser: Chromium required');
  console.log('NOT RUN sharing-withdraw.browser: no Chromium'); process.exit(0);
}
const page = await app.fetch(new Request('https://chalk.test/sharing'), { ENVIRONMENT: 'test' });
assert.equal(page.status, 200);
const html = await page.text();
const sockets = new Set(), deletes = [], gets = [];
let shares, listMode, heldDelete, browser;
const server = createServer((req, res) => {
  if (req.url === '/sharing') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(html); return;
  }
  if (req.url === '/v1/classroom/shares' && req.method === 'GET') {
    gets.push(listMode);
    if (listMode === 'disconnect') { req.socket.destroy(); return; }
    if (listMode === 'html502') { res.writeHead(502, { 'content-type': 'text/html' }); res.end('<html>Bad Gateway</html>'); return; }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ shares, share_records: ['independent_task', 'self_reliance'] })); return;
  }
  if (req.method === 'DELETE') {
    deletes.push(req.url); heldDelete = res; return;
  }
  res.writeHead(404); res.end();
});
server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}/sharing`;
async function until(predicate, description) {
  for (let i = 0; i < 250; i++) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  throw Error('Timed out: ' + description);
}
async function click(selector) {
  const point = await browser.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('Missing button or field');e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  await browser.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point });
  await browser.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point });
}
async function button(container, label) {
  const index = await browser.evaluate(`[...document.querySelectorAll(${JSON.stringify(container + ' button')})].findIndex(b=>b.textContent.trim()===${JSON.stringify(label)})`);
  assert.notEqual(index, -1, 'visible action: ' + label);
  // Tag only the button located by its user-facing label, then send real mouse input.
  await browser.evaluate(`document.querySelectorAll(${JSON.stringify(container + ' button')})[${index}].setAttribute('data-test-action','current')`);
  await click('[data-test-action="current"]');
  await browser.evaluate(`document.querySelector('[data-test-action="current"]')?.removeAttribute('data-test-action')`);
}
async function fill(selector, text) {
  await click(selector); await browser.evaluate(`document.querySelector(${JSON.stringify(selector)}).select()`);
  await browser.send('Input.insertText', { text });
}
async function select(selector, key) {
  await browser.evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
  for (const k of ['Home', key, 'Enter']) {
    const code = { Home: 36, ArrowDown: 40, End: 35, Enter: 13 }[k];
    await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: k, windowsVirtualKeyCode: code });
    await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: code });
  }
}
const state = () => browser.evaluate(`(()=>{const $=id=>document.getElementById(id),active=document.activeElement;return {
 status:$('status').textContent,statusChanges:window.statusChanges,cards:$('records').querySelectorAll('article').length,
 records:$('records').textContent,dialog:!!document.querySelector('dialog[open]'),
 buttonFocus:active?.tagName==='BUTTON'&&active.isConnected&&!active.disabled&&!active.closest('dialog')&&active.getClientRects().length>0,
 draft:[...$('share').querySelectorAll('input,select,textarea')].map(n=>({id:n.id,type:n.type,value:n.value,checked:n.checked})),
 fields:Object.fromEntries(['recipient','kind','prompt','response','tool_summary','artifact_url','verification','duration','task-text','task-help-note'].map(id=>[id,$(id).value])),
 consent:$('consent').checked,help:[...$('task-help').querySelectorAll('input:checked')].map(n=>n.value),
 rows:[...$('reliance-rows').children].map(row=>({work:row.querySelector('[data-work]').value,how:row.querySelector('[data-how]').value,note:row.querySelector('[data-note]').value})),
 errors:window.testErrors};})()`);
async function open() {
  shares = [{ id: 'share-1', kind: 'help', recipient_id: 'teacher-a', status: 'received', expires_at: 2000000000, content: {} }];
  listMode = 'ok'; heldDelete = null; deletes.length = 0; gets.length = 0;
  const loaded = browser.waitForEvent(e => e.method === 'Page.loadEventFired', 'sharing page load');
  await browser.send('Page.navigate', { url }); await loaded;
  await until(() => browser.evaluate(`typeof document.getElementById('login')?.onsubmit==='function'`), 'page ready');
  await browser.evaluate(`window.testErrors=[];window.addEventListener('error',e=>window.testErrors.push(e.message));window.addEventListener('unhandledrejection',e=>window.testErrors.push(String(e.reason)));window.statusChanges=0;new MutationObserver(()=>window.statusChanges++).observe(document.getElementById('status'),{childList:true,subtree:true,characterData:true})`);
  await fill('#token', 'synthetic-sharing-token'); await button('#login', '연결');
  await until(async () => (await state()).status.includes('연결됨'), 'connected sharing list');
  const s = await state(); assert.equal(s.cards, 1); assert.match(s.records, /강사 teacher-a/); assert.deepEqual(s.errors, []);
}
try {
  browser = await launch(bin);
  await browser.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });

  await test('test_tc_0140_cancel_keeps_share_without_delete', async () => {
    await open(); await button('#records', '공유 철회·삭제');
    await until(async () => (await state()).dialog, 'withdraw dialog');
    assert.deepEqual(deletes, [], 'opening confirmation cannot delete');
    await button('dialog[open]', '취소');
    await until(async () => !(await state()).dialog, 'cancel closes dialog');
    let s = await state(); assert.equal(s.cards, 1); assert.match(s.records, /강사 teacher-a/);
    assert.deepEqual(deletes, [], 'Cancel sends zero DELETE requests'); assert.equal(s.buttonFocus, true);
    // Escape is also a cancellation, including when the same card is reopened.
    await button('#records', '공유 철회·삭제');
    await until(async () => (await state()).dialog, 'reopened dialog');
    await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await until(async () => !(await state()).dialog, 'Escape closes dialog');
    s = await state(); assert.equal(s.cards, 1); assert.deepEqual(deletes, []); assert.deepEqual(s.errors, []);
  });

  await test('test_tc_0141_confirm_deletes_once_and_restores_button_focus', async () => {
    await open(); await button('#records', '공유 철회·삭제');
    await until(async () => (await state()).dialog, 'withdraw confirmation');
    assert.deepEqual(deletes, []);
    await button('dialog[open]', '확인');
    await until(() => heldDelete !== null, 'delayed DELETE received');
    assert.equal((await state()).cards, 1, 'card remains while DELETE is pending');
    await button('dialog[open]', '확인');
    assert.deepEqual(deletes, ['/v1/classroom/shares/share-1'], 'repeated confirmation cannot duplicate pending DELETE');
    const getCount = gets.length;
    shares = []; heldDelete.writeHead(200, { 'content-type': 'application/json' }); heldDelete.end('{}');
    await until(async () => { const s = await state(); return s.status === '공유를 철회했습니다.' && !s.dialog && s.cards === 0; }, 'withdrawal success and refreshed empty list');
    const s = await state();
    assert.ok(gets.length > getCount, 'successful withdrawal reloads the list');
    assert.deepEqual(deletes, ['/v1/classroom/shares/share-1']);
    assert.equal(s.status, '공유를 철회했습니다.'); assert.equal(s.cards, 0); assert.equal(s.dialog, false);
    assert.match(s.records, /공유 중인 기록이 없습니다/); assert.equal(s.buttonFocus, true); assert.deepEqual(s.errors, []);
  });

  await test('test_tc_0142_network_and_html_errors_preserve_every_draft_field', async () => {
    await open();
    const fields = { recipient: 'teacher-a', kind: 'submission', prompt: '질문 초안', response: '응답 초안', tool_summary: '실행 초안', artifact_url: 'https://example.invalid/work', verification: '검수 초안', duration: '240', 'task-text': '다른 과제', 'task-help-note': '힌트 메모' };
    await select('#kind', 'End'); await select('#duration', 'ArrowDown');
    for (const [id, value] of Object.entries(fields)) if (!['kind', 'duration'].includes(id)) await fill('#' + id, value);
    await click('#consent'); await click('#task-help input[value="hint"]'); await button('#share', '항목 추가');
    await fill('[data-work]', '직접 작성'); await select('[data-how]', 'ArrowDown'); await fill('[data-note]', '확인 필요');
    const initial = await state();
    assert.deepEqual(initial.fields, fields); assert.equal(initial.consent, true); assert.deepEqual(initial.help, ['hint']);
    assert.deepEqual(initial.rows, [{ work: '직접 작성', how: 'direct', note: '확인 필요' }]);
    for (const mode of ['disconnect', 'html502']) {
      const before = await state(), getCount = gets.length;
      listMode = mode; await click('#refresh');
      await until(async () => (await state()).statusChanges > before.statusChanges, mode + ' visible result');
      const after = await state();
      assert.ok(gets.length > getCount && gets.slice(getCount).every(value => value === mode), mode + ' fixture reached');
      assert.match(after.status, /다시\s*시도/); assert.match(after.status, /[가-힣]/);
      assert.doesNotMatch(after.status, /Failed to fetch|Unexpected token|Bad Gateway|SyntaxError|TypeError/);
      assert.deepEqual(after.draft, before.draft, mode + ' preserves all input values and selections');
      assert.deepEqual(after.errors, []); assert.deepEqual(deletes, []);
    }
    listMode = 'ok'; await click('#refresh');
    await until(async () => (await state()).status.includes('연결됨'), 'retry recovers existing share');
    const recovered = await state(); assert.equal(recovered.cards, 1); assert.match(recovered.records, /강사 teacher-a/);
    assert.deepEqual(recovered.draft, initial.draft); assert.deepEqual(recovered.errors, []);
  });
} finally {
  if (browser) await browser.close();
  for (const socket of sockets) socket.destroy();
  await new Promise(resolve => server.close(resolve));
}
