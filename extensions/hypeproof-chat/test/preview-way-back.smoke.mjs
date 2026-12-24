// REQ-STUDIO-PAGE-WAY-BACK (#5079) — a page opened from the result card follows the file on the disk: the coach writes there
// without a save event. Real PreviewProvider with a vscode stub.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { findChromium, launch } from './lib/headless-chromium.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)), require = createRequire(import.meta.url);
const watchers = [], messages = []; let receive, dispose, save, panel, reveals = 0;
const vscode = {
  EventEmitter: class { constructor() { this.event = () => ({ dispose() {} }); } fire() {} },
  ViewColumn: { Beside: 2 },
  Uri: { joinPath: (u) => ({ fsPath: u.fsPath.replace(/\/[^/]*$/, '') }) },
  RelativePattern: class { constructor(base, pattern) { this.base = base; this.pattern = pattern; } },
  workspace: {
    workspaceFolders: [], onDidSaveTextDocument: (f) => { save = f; return { dispose() {} }; }, fs: {},
    createFileSystemWatcher: (p) => { const w = { p, live: true, onDidChange: (f) => { w.change = f; }, onDidCreate: (f) => { w.create = f; }, dispose() { w.live = false; } }; watchers.push(w); return w; },
  },
  window: { createWebviewPanel: () => panel = ({ reveal() { reveals++; }, onDidDispose: (f) => { dispose = f; }, webview: {
    cspSource: 'https://test.invalid', html: '', asWebviewUri: (u) => u.fsPath, onDidReceiveMessage: (f) => { receive = f; }, postMessage: (m) => { messages.push(m); } } }) },
};
const out = await build({ entryPoints: [`${root}/src/previewProvider.ts`], bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false });
const mod = { exports: {} };
vm.runInNewContext(out.outputFiles[0].text, { module: mod, exports: mod.exports, require: (id) => (id === 'vscode' ? vscode : require(id)), Buffer, console, setTimeout, clearTimeout });
const preview = new mod.exports.PreviewProvider({});
const pages = () => messages.filter((m) => m.type === 'renderPreview');
const settle = () => new Promise((r) => setTimeout(r, 380));

let disk = '<p>first</p>', reads = 0;
await preview.show(disk, { fsPath: '/w' }); receive({ type: 'previewReady' });
preview.watchForReload({ fsPath: '/w/index.html' }, async () => { reads++; return disk; });
assert.equal(watchers.length, 1); assert.equal(watchers[0].p.base.fsPath, '/w');
const shown = pages().length;

disk = '<p>second</p>';
watchers[0].change({ fsPath: '/w/index.html' }); watchers[0].change({ fsPath: '/w/index.html' }); watchers[0].create({ fsPath: '/w/index.html' });
await settle();
assert.equal(reads, 1, 'a burst of writes is read once');
assert.equal(reveals, 0, 'a change on the disk does not bring a hidden view forward'); assert.equal(pages().at(-1).background, true);
assert.equal(pages().length, shown + 1); assert.match(pages().at(-1).html, /second/, 'the open page shows the coach\'s change');

watchers[0].change({ fsPath: '/w/index.html' }); await settle();
assert.equal(pages().length, shown + 1, 'an unchanged file does not reset the page');
const kept = pages().length, readsBefore = reads; await save({ uri: { fsPath: '/w/index.html' } });
assert.equal(reads, readsBefore + 1); assert.equal(pages().length, kept, 'an unchanged save in the editor does not reset the page'); reads = readsBefore;
watchers[0].change({ fsPath: '/w/other.html' }); await settle();
assert.equal(reads, 2, 'another file is not read');

disk = '<p>third</p>'; watchers[0].change({ fsPath: '/w/index.html' }); await settle();
assert.match(pages().at(-1).html, /third/, 'it still follows after a reload');

// Another preview or a closed one stops following.
watchers[0].change({ fsPath: '/w/index.html' }); await preview.show('<p>generated</p>');
assert.equal(watchers[0].live, false); const before = reads; await settle(); assert.equal(reads, before, 'a replaced page is not read again');
preview.watchForReload({ fsPath: '/w/index.html' }, async () => disk); assert.equal(watchers.length, 2);
dispose(); assert.equal(watchers[1].live, false, 'closing the view ends the watch');
console.log('preview way back host PASS: follows the disk, once per burst, not when unchanged, never brings itself forward, ends with the page');

// The shell in a browser: a page in use is not replaced under its reader's hands.
await preview.show('<p>shell</p>', { fsPath: '/w' });
const shell = panel.webview.html.replace(/<meta http-equiv="Content-Security-Policy"[^>]+>/, '')
  .replace('<head>', '<head><script>window.posted=[];window.acquireVsCodeApi=()=>({postMessage:m=>posted.push(m)});window.parent=window;window.top=window;</script>');
const bin = findChromium();
if (!bin) throw new Error('no Chromium: the part about a page in use was not checked');
const browser = await launch(bin);
const wait = (ms = 150) => new Promise((r) => setTimeout(r, ms));
const inShell = (expr) => browser.evaluate(`(()=>{const S=document.getElementById('shell').contentWindow;const D=S.document;return (${expr});})()`);
const send = async (data) => { await browser.evaluate(`document.getElementById('shell').contentWindow.postMessage(${JSON.stringify(data)},'*')`); await wait(); };
const page = () => inShell(`D.querySelector('#frame').srcdoc`);
const line = () => inShell(`({header:!D.querySelector('#preview-header').hidden,ask:!D.querySelector('#ask-file').hidden,show:!D.querySelector('#show-changed').hidden,label:D.querySelector('#show-changed').textContent})`);
const click = async (x, y) => { for (const type of ['mousePressed', 'mouseReleased']) await browser.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); await wait(); };
const A = '<input autofocus style="position:fixed;inset:0;width:100%;height:100%">', B = '<p>new one</p>', C = '<p>newest</p>';
try {
  await browser.load('<!doctype html><style>html,body{margin:0;height:100%}iframe{width:100%;height:70vh;border:0;display:block}</style><iframe id="shell"></iframe><input id="chat" style="height:20vh;width:100%">', { width: 800 });
  await browser.evaluate(`document.getElementById('shell').srcdoc=${JSON.stringify(shell)};true`);
  for (let i = 0; i < 50 && !(await inShell(`Array.isArray(S.posted)&&S.posted.some(m=>m.type==='previewReady')`)); i++) await wait();
  await send({ type: 'renderPreview', revision: 1, html: A }); await send({ type: 'previewAskState', revision: 1, enabled: true });
  assert.deepEqual(await line(), { header: true, ask: true, show: false, label: '바뀐 화면 보기' });

  await click(300, 200); // into the page, as somebody who types or plays
  assert.equal(await inShell(`D.activeElement.id`), 'frame');
  await send({ type: 'previewAskState', revision: 2, enabled: true }); await send({ type: 'renderPreview', revision: 2, html: B, background: true });
  assert.equal(await page(), A, 'a page in use stays');
  assert.deepEqual(await line(), { header: true, ask: false, show: true, label: '바뀐 화면 보기' });
  await send({ type: 'renderPreview', revision: 3, html: C, background: true }); await send({ type: 'previewAskState', revision: 3, enabled: true });
  assert.equal(await page(), A);
  await inShell(`(D.querySelector('#show-changed').click(),true)`); await wait();
  assert.equal(await page(), C, 'the button shows the newest change');
  assert.deepEqual(await line(), { header: true, ask: true, show: false, label: '바뀐 화면 보기' });

  await browser.evaluate(`document.getElementById('chat').focus();true`); await wait();
  await send({ type: 'renderPreview', revision: 4, html: B, background: true });
  assert.equal(await page(), B, 'with the hands elsewhere the page follows by itself');
  await click(300, 200);
  await send({ type: 'renderPreview', revision: 5, html: C });
  assert.equal(await page(), C, 'an opening the reader asked for is never held back');
} finally { await browser.close(); }
console.log('preview way back browser PASS: a page in use waits for its reader');
