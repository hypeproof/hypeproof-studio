// REQ-STUDIO-PREVIEW-FORMS: a page that listens for `submit` answers its button and Enter in Studio's preview, whose sandbox
// forbids forms, and still sends nothing. Drawn by the REAL PreviewProvider, opened in Chromium with the preview's own
// sandbox, pressed with real input events.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { findChromium, launch } from './lib/headless-chromium.mjs';

const require = createRequire(import.meta.url);
const bundle = await build({ stdin: { contents: "export * from './src/previewProvider.ts'; export { PREVIEW_IFRAME_SANDBOX } from './src/cspBuilder.ts';", resolveDir: new URL('..', import.meta.url).pathname }, bundle: true, write: false, platform: 'node', format: 'cjs', external: ['vscode'] });
let receive; const messages = [];
const panel = { webview: { cspSource: 'vscode-webview://test', html: '', postMessage: (m) => { messages.push(m); }, onDidReceiveMessage: (fn) => { receive = fn; }, asWebviewUri: (u) => u }, onDidDispose() {}, onDidChangeViewState: () => ({ dispose() {} }), reveal() {}, dispose() {} };
const vscode = { ViewColumn: { One: 1, Two: 2, Beside: -2 }, Uri: { joinPath: (...p) => p.join('/') }, commands: { executeCommand: async () => {} }, EventEmitter: class { event = () => ({ dispose() {} }); fire() {} }, workspace: { workspaceFolders: [] }, window: { createWebviewPanel: () => panel } };
const module = { exports: {} };
vm.runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, require: (id) => (id === 'vscode' ? vscode : require(id)), console, Buffer, URL });
const { PreviewProvider, PREVIEW_IFRAME_SANDBOX } = module.exports;
assert.ok(!PREVIEW_IFRAME_SANDBOX.includes('allow-forms'), 'the sandbox still forbids forms');
const preview = new PreviewProvider({});
const drawn = async (html) => { await preview.show(html); receive({ type: 'previewReady' }); return messages.filter((m) => m.type === 'renderPreview').at(-1).html; };

const asked = [];
const server = createServer((req, res) => { asked.push(req.url); res.end('sent'); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const away = `http://127.0.0.1:${server.address().port}/`;
const bin = findChromium(); if (!bin) throw Error('Chromium required: the page forms were not checked');
const browser = await launch(bin); await browser.leaveBlank();
const wait = (ms = 120) => new Promise((r) => setTimeout(r, ms));
/** Draw `form` with the usual handler, focus the first field, run `act`, and read what the page heard. */
async function heard(form, act, { stand = true, prevent = true, extra = '' } = {}) {
  const html = `<!doctype html><html><head></head><body style="margin:0">${form}<script>const say=(x)=>parent.postMessage({say:x},'*');
document.addEventListener('submit',(e)=>{${prevent ? 'e.preventDefault();' : ''}say([e.target.id,e.submitter?e.submitter.id:null,e.cancelable])});${extra}
document.querySelector('input')?.focus();</script></body></html>`;
  await browser.load(`<!doctype html><body style="margin:0"><iframe id="f" style="border:0;width:600px;height:300px" sandbox="${PREVIEW_IFRAME_SANDBOX}"></iframe><script>window.said=[];addEventListener('message',e=>{if(e.data&&'say' in e.data)said.push(e.data.say)});document.getElementById('f').srcdoc=${JSON.stringify(stand ? await drawn(html) : html).replaceAll('<', '\\u003c')}</script></body>`);
  await wait(250); await browser.evaluate(`document.getElementById('f').focus()`);
  await act(); await wait();
  return browser.evaluate('said');
}
const click = (x, y) => async () => { for (const type of ['mousePressed', 'mouseReleased']) await browser.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); };
const enter = async () => { await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }); await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }); };
const idle = async () => {};
const at = 'position:absolute;left:10px;top:10px;width:100px;height:40px', field = 'position:absolute;left:10px;top:100px;width:200px;height:30px';
const plain = `<form id="a" action="${away}"><input id="w" name="w" style="${field}"><button id="b" style="${at}"><span>뜻</span></button></form>`;
const press = click(60, 30);
try {
  assert.deepEqual(await heard(plain, press, { stand: false }), [], 'control: without the stand-in the page never hears the press');
  assert.deepEqual(await heard(plain, press), [['a', 'b', true]], 'a press on the words of the button, once');
  assert.deepEqual(await heard(plain, async () => { await click(60, 115)(); await enter(); }), [['a', 'b', true]], 'Enter in the field, once');
  assert.deepEqual(await heard(`<form id="a"><input style="${field}"></form>`, async () => { await click(60, 115)(); await enter(); }), [['a', null, true]], 'Enter without a button, one line');
  assert.deepEqual(await heard(`<form id="a"><input style="${field}"><input></form>`, async () => { await click(60, 115)(); await enter(); }), [], 'two lines and no button: as in a browser, nothing');
  assert.deepEqual(await heard(`<form id="a"><input style="${field}"></form>`, idle, { extra: `document.querySelector('input').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true}));` }), [], 'Enter that ends a Korean letter');
  assert.deepEqual(await heard(plain.replace('<input', '<input required'), press), [], 'an empty required field');
  assert.deepEqual(await heard(plain.replace('<input', '<input required').replace('<button', '<button formnovalidate'), press), [['a', 'b', true]], 'the button that skips the check');
  assert.deepEqual(await heard(plain.replace('<button', '<button type="button"'), press), [], 'an ordinary button');
  assert.deepEqual(await heard(plain.replace('<button', '<button disabled'), press), [], 'a disabled button');
  assert.deepEqual(await heard(plain, press, { extra: `document.getElementById('b').addEventListener('click',(e)=>e.preventDefault());` }), [], 'the page took the press itself');
  assert.deepEqual(await heard(plain, press, { extra: `document.getElementById('b').addEventListener('click',(e)=>e.stopPropagation());` }), [['a', 'b', true]], 'a press the page keeps from bubbling');
  assert.deepEqual(await heard(plain, idle, { extra: `document.getElementById('a').requestSubmit();` }), [['a', null, true]], 'requestSubmit');
  assert.deepEqual(await heard(`<dialog id="d" open style="margin:0;left:0;top:0;width:300px;height:200px"><form id="a" method="dialog"><button id="b" value="ok" style="${at}">닫기</button></form></dialog>`, press, { prevent: false, extra: `document.getElementById('d').addEventListener('close',(e)=>say(e.target.returnValue));` }), [['a', 'b', true], 'ok'], 'a dialog closes with its button');
  // Nothing leaves, also when the page does not stop the submission, aims at another window or calls submit() itself.
  for (const [form, extra] of [[plain, ''], [plain.replace('<form', '<form method="post"'), ''], [plain.replace('<form', '<form target="_blank"'), ''], [plain.replace('<button', `<button formaction="${away}x"`), ''], [plain, `document.addEventListener('submit',(e)=>e.target.submit());`]]) {
    assert.deepEqual(await heard(form, press, { prevent: false, extra }), [['a', 'b', true]], form); await wait(150);
  }
  assert.deepEqual(asked, [], 'no request reached the other address');
  assert.equal(await (await fetch(away)).text(), 'sent'); assert.equal(asked.length, 1, 'control: the other address does hear a request');
  console.log('PASS preview page forms: button, Enter, requestSubmit and dialogs reach the page once; nothing is sent');
} finally { await browser.close(); server.close(); }
