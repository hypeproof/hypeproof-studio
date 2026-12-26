// Real served /sharing page in headless Chromium: an invalid 강사 ID is refused in Korean, focus returns to the field, and a corrected ID sends once.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { findChromium, launch } from '../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs';
const { default: app } = await import('../src/index.ts');
const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER === '1') throw Error('Chromium required');
  console.log('NOT RUN sharing recipient: no Chromium'); process.exit(0);
}
const FILE = 'chalk/test/sharing-recipient.browser.mjs';
const html = await (await app.fetch(new Request('https://chalk.test/sharing'), { ENVIRONMENT: 'test' })).text();
const posts = [], sockets = new Set();
let browser;
const server = createServer(async (req, res) => {
  if (req.url === '/sharing') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(html); return; }
  if (req.url === '/v1/classroom/shares') {
    if (req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ shares: [], share_records: [] })); return; }
    if (req.method === 'POST') {
      let raw = ''; for await (const part of req) raw += part;
      const body = JSON.parse(raw); posts.push(body);
      res.writeHead(201, { 'content-type': 'application/json' }); res.end(JSON.stringify({ id: body.id, expires_at: 2000000000 })); return;
    }
  }
  res.writeHead(404); res.end();
});
server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}/sharing`;
async function until(predicate, description) {
  for (let i = 0; i < 200; i++) { if (await predicate()) return; await new Promise(resolve => setTimeout(resolve, 20)); }
  throw Error('Timed out: ' + description);
}
async function click(selector) {
  const point = await browser.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  await browser.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point });
  await browser.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point });
}
async function fill(selector, text) {
  await click(selector); await browser.evaluate(`document.querySelector(${JSON.stringify(selector)}).select()`);
  await browser.send('Input.insertText', { text });
}
const state = () => browser.evaluate(`(()=>{const r=document.getElementById('recipient');return {
 status:document.getElementById('status').textContent,active:document.activeElement&&document.activeElement.id,
 invalid:r.getAttribute('aria-invalid'),dialog:document.getElementById('outbound').open};})()`);
async function open() {
  posts.length = 0;
  const loaded = browser.waitForEvent(e => e.method === 'Page.loadEventFired', 'sharing page load');
  await browser.send('Page.navigate', { url }); await loaded;
  await until(() => browser.evaluate(`typeof document.getElementById('share')?.onsubmit==='function'`), 'sharing handlers');
  await fill('#token', 'synthetic-sharing-token'); await click('#login button:not([type="button"])');
  await until(async () => (await state()).status.includes('연결됨'), 'synthetic connection');
  await fill('#prompt', 'A: question'); await click('#consent');
}
async function submitBad() {
  await open(); await fill('#recipient', 'bad id!'); await click('#submit');
  await until(async () => (await state()).status.includes('강사 ID'), 'Korean recipient message');
  await new Promise(r => setTimeout(r, 100));
}

// TC-0284
async function test_tc_0284_bad_id_sends_nothing_and_status_names_the_field() {
  await submitBad();
  const s = await state();
  assert.equal(posts.length, 0); assert.equal(s.dialog, false);
  assert.match(s.status, /강사 ID/); assert.match(s.status, /영문/); assert.match(s.status, /숫자/);
  assert.ok(s.status.includes('_') && s.status.includes('-') && s.status.includes('128'), s.status);
}
// TC-0285
async function test_tc_0285_bad_id_moves_focus_and_sets_aria_invalid() {
  await submitBad();
  const s = await state();
  assert.equal(s.active, 'recipient'); assert.equal(s.invalid, 'true');
}
// TC-0286
async function test_tc_0286_corrected_id_clears_invalid_and_sends_once() {
  await submitBad();
  await fill('#recipient', 'teacher-a'); await click('#submit');
  await until(async () => (await state()).dialog, 'confirmation');
  assert.equal((await state()).invalid, null); assert.equal(posts.length, 0);
  await click('#outbound-send');
  await until(() => posts.length === 1, 'POST');
  await until(async () => (await state()).status.includes('공유 기록'), 'refresh after success');
  assert.equal(posts.length, 1); assert.equal(posts[0].recipient_id, 'teacher-a');
}

try {
  browser = await launch(bin);
  for (const test of [test_tc_0284_bad_id_sends_nothing_and_status_names_the_field, test_tc_0285_bad_id_moves_focus_and_sets_aria_invalid, test_tc_0286_corrected_id_clears_invalid_and_sends_once]) {
    console.log(`  run  ${FILE}#${test.name}`);
    await test();
    console.log(`  ok  ${test.name}`);
  }
} finally {
  if (browser) await browser.close(); for (const socket of sockets) socket.destroy(); await new Promise(resolve => server.close(resolve));
}
