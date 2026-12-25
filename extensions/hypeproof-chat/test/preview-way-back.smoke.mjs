// REQ-STUDIO-PAGE-WAY-BACK (#5079) — a page opened from the result card follows the file on the disk: the coach writes there
// without a save event. Real PreviewProvider with a vscode stub.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { findChromium, launch } from './lib/headless-chromium.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)), require = createRequire(import.meta.url);
const watchers = [], messages = []; let receive, dispose, save, panel, reveals = 0, stamp = 1;
const vscode = {
  EventEmitter: class { constructor() { this.event = () => ({ dispose() {} }); } fire() {} },
  ViewColumn: { Beside: 2 },
  Uri: { joinPath: (u) => ({ fsPath: u.fsPath.replace(/\/[^/]*$/, '') }) },
  RelativePattern: class { constructor(base, pattern) { this.base = base; this.pattern = pattern; } },
  workspace: {
    workspaceFolders: [], onDidSaveTextDocument: (f) => { save = f; return { dispose() {} }; }, fs: { stat: async () => ({ mtime: stamp, size: 1 }) },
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

const state = () => messages.filter((m) => m.type === 'previewAskState').at(-1);
const refused = () => messages.filter((m) => m.type === 'previewChangeRefused').length;
const press = async () => { receive({ type: 'preview_show_changed', revision: state().revision }); await new Promise((r) => setTimeout(r, 20)); };

let disk = '<p>first</p>', reads = 0, allowed = true;
const write = (html) => { disk = html; stamp++; };
await preview.show(disk, { fsPath: '/w' }); receive({ type: 'previewReady' });
preview.watchForReload({ fsPath: '/w/index.html' }, async () => { reads++; return allowed ? disk : null; });
assert.equal(watchers.length, 1); assert.equal(watchers[0].p.base.fsPath, '/w');
const shown = pages().length;
receive({ type: 'preview_show_changed', revision: state().revision }); await settle();
assert.equal(reads, 0, 'nothing changed: a press reads nothing');

// D135: a write is offered, never shown by itself, and the file is not read for the offer.
write('<p>second</p>');
watchers[0].change({ fsPath: '/w/index.html' }); watchers[0].change({ fsPath: '/w/index.html' }); watchers[0].create({ fsPath: '/w/index.html' });
await settle();
assert.equal(reads, 0, 'a write does not read the page'); assert.equal(pages().length, shown, 'a write does not replace the page');
assert.equal(reveals, 0, 'nor bring a hidden view forward'); assert.equal(state().changed, true, 'it is offered');

// The press reads what is on the disk now, not what was there when the offer came.
write('<p>third</p>'); await press();
assert.equal(reads, 1); assert.equal(pages().length, shown + 1); assert.match(pages().at(-1).html, /third/); assert.equal(state().changed, false);
watchers[0].change({ fsPath: '/w/index.html' }); await settle();
assert.equal(state().changed, false, 'the write that the page already shows is no news');

// Another activity, task or folder: the checked read gives nothing, and the page on screen stays.
write('<p>of somebody else</p>'); watchers[0].change({ fsPath: '/w/index.html' }); await settle(); assert.equal(state().changed, true);
allowed = false; await press();
assert.equal(pages().length, shown + 1, 'a refused read shows nothing'); assert.equal(refused(), 1); assert.equal(state().changed, false);
allowed = true;

// The task changes while the file's time is still being read: the page of the former task is not shown.
let mine = true;
preview.watchForReload({ fsPath: '/w/index.html' }, async () => { reads++; return allowed ? disk : null; }, () => mine);
write('<p>former task</p>'); watchers.at(-1).change({ fsPath: '/w/index.html' }); await settle(); assert.equal(state().changed, true);
const stat = vscode.workspace.fs.stat; let release;
vscode.workspace.fs.stat = () => new Promise((r) => { release = () => r({ mtime: stamp, size: 1 }); });
const kept0 = pages().length;
receive({ type: 'preview_show_changed', revision: state().revision }); await new Promise((r) => setTimeout(r, 20));
mine = false; release(); await new Promise((r) => setTimeout(r, 20));
vscode.workspace.fs.stat = stat;
assert.equal(pages().length, kept0, 'switched during the last wait: nothing is shown'); assert.equal(refused(), 2);
mine = true;

// A turn that is taken back but did not touch this page leaves it, and what was typed in it, alone.
await preview.show('<form>', { fsPath: '/w' }); disk = '<form>';
preview.watchForReload({ fsPath: '/w/index.html' }, async () => disk);
const typed = pages().length;
preview.setReviewBar({ turnId: 'r1', state: 'restored', count: 1 }); await new Promise((r) => setTimeout(r, 20));
assert.equal(pages().length, typed, 'the same bytes are not drawn again');
assert.equal(messages.filter((m) => m.type === 'previewReviewState').at(-1).bar.stale, false, 'and the page is the reverted one');
write('<p>taken back</p>'); preview.setReviewBar({ turnId: 'r2', state: 'restored', count: 1 }); await new Promise((r) => setTimeout(r, 20));
assert.match(pages().at(-1).html, /taken back/, 'a page that the revert changed is shown');
// The page has a change nobody asked to see yet; another file is taken back: the page and what was typed in it stay.
write('<p>waiting</p>'); const waiting = pages().length;
preview.setReviewBar({ turnId: 'r3', state: 'restored', count: 1 }, ['/w/other.html']); await new Promise((r) => setTimeout(r, 20));
assert.equal(pages().length, waiting, 'a revert of another file does not replace the page');
assert.equal(messages.filter((m) => m.type === 'previewReviewState').at(-1).bar.stale, false);
preview.setReviewBar({ turnId: 'r4', state: 'restored', count: 2 }, ['/w/other.html', '/w/index.html']); await new Promise((r) => setTimeout(r, 20));
assert.match(pages().at(-1).html, /waiting/, 'a revert that covers the page shows it');

preview.watchForReload({ fsPath: '/w/index.html' }, async () => { reads++; return disk; });

// The learner's own save in an editor still shows at once, and an unchanged save does not reset the page.
write('<p>saved</p>'); await save({ uri: { fsPath: '/w/index.html' } });
assert.match(pages().at(-1).html, /saved/); const kept = pages().length;
watchers.at(-1).change({ fsPath: '/w/index.html' }); await settle(); assert.equal(state().changed, false, 'a save makes no offer');
await save({ uri: { fsPath: '/w/index.html' } }); assert.equal(pages().length, kept);
write('<p>x</p>'); watchers.at(-1).change({ fsPath: '/w/other.html' }); await settle(); assert.equal(state().changed, false, 'another file is no news');

// Another preview or a closed one stops following.
const open = watchers.at(-1); open.change({ fsPath: '/w/index.html' }); await preview.show('<p>generated</p>');
assert.equal(open.live, false); const before = reads; await settle(); assert.equal(reads, before, 'a replaced page is not read again');
preview.watchForReload({ fsPath: '/w/index.html' }, async () => disk); assert.equal(watchers.at(-1).live, true);
dispose(); assert.equal(watchers.at(-1).live, false, 'closing the view ends the watch');
console.log('preview way back host PASS: a write is offered and never shown by itself, the press reads fresh through the checked read, ends with the page');

// The shell in a browser: the page is never replaced under its reader's hands.
await preview.show('<p>shell</p>', { fsPath: '/w' });
const shell = panel.webview.html.replace(/<meta http-equiv="Content-Security-Policy"[^>]+>/, '')
  .replace('<head>', '<head><script>window.posted=[];window.acquireVsCodeApi=()=>({postMessage:m=>posted.push(m)});window.parent=window;window.top=window;</script>');
const bin = findChromium();
if (!bin) throw new Error('no Chromium: the shell was not checked');
const browser = await launch(bin);
const wait = (ms = 150) => new Promise((r) => setTimeout(r, ms));
const inShell = (expr) => browser.evaluate(`(()=>{const S=document.getElementById('shell').contentWindow;const D=S.document;return (${expr});})()`);
const send = async (data) => { await browser.evaluate(`document.getElementById('shell').contentWindow.postMessage(${JSON.stringify(data)},'*')`); await wait(); };
const page = () => inShell(`D.querySelector('#frame').srcdoc`);
const line = () => inShell(`({header:!D.querySelector('#preview-header').hidden,ask:!D.querySelector('#ask-file').hidden,show:!D.querySelector('#show-changed').hidden,label:D.querySelector('#show-changed').textContent})`);
const click = async (x, y) => { for (const type of ['mousePressed', 'mouseReleased']) await browser.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); await wait(); };
const A = '<input autofocus style="position:fixed;inset:0;width:100%;height:100%">', B = '<p>new one</p>';
try {
  await browser.load('<!doctype html><style>html,body{margin:0;height:100%}iframe{width:100%;height:70vh;border:0;display:block}</style><iframe id="shell"></iframe><input id="chat" style="height:20vh;width:100%">', { width: 800 });
  await browser.evaluate(`document.getElementById('shell').srcdoc=${JSON.stringify(shell)};true`);
  for (let i = 0; i < 50 && !(await inShell(`Array.isArray(S.posted)&&S.posted.some(m=>m.type==='previewReady')`)); i++) await wait();
  await send({ type: 'renderPreview', revision: 1, html: A }); await send({ type: 'previewAskState', revision: 1, enabled: true });
  assert.deepEqual(await line(), { header: true, ask: true, show: false, label: '바뀐 화면 보기' });

  await click(300, 200); // into the page, as somebody who types or plays
  await send({ type: 'previewAskState', revision: 1, enabled: true, changed: true });
  assert.equal(await page(), A, 'the page stays');
  assert.deepEqual(await line(), { header: true, ask: false, show: true, label: '바뀐 화면 보기' });
  assert.match(await inShell(`D.querySelector('#review-live').textContent`), /화면이 바뀌었어요/, 'and it is announced');
  await browser.evaluate(`document.getElementById('chat').focus();true`); await wait();
  await send({ type: 'previewAskState', revision: 1, enabled: true, changed: true });
  assert.equal(await page(), A, 'also with the hands elsewhere');

  await inShell(`(D.querySelector('#show-changed').click(),D.querySelector('#show-changed').click(),true)`); await wait();
  assert.equal(await inShell(`S.posted.filter(m=>m.type==='preview_show_changed'&&m.revision===1).length`), 1, 'one press, one request to the host');
  assert.equal(await page(), A, 'the shell holds no page of its own to show');
  await send({ type: 'previewAskState', revision: 2, enabled: true, changed: false }); await send({ type: 'renderPreview', revision: 2, html: B });
  assert.equal(await page(), B); assert.equal(await inShell(`D.activeElement.id`), 'frame', 'the keyboard continues in the page');
  assert.deepEqual(await line(), { header: true, ask: true, show: false, label: '바뀐 화면 보기' });

  await send({ type: 'previewAskState', revision: 2, enabled: true, changed: true });
  await inShell(`(D.querySelector('#show-changed').click(),true)`); await wait();
  await send({ type: 'previewAskState', revision: 2, enabled: true, changed: false }); await send({ type: 'previewChangeRefused' });
  assert.equal(await page(), B, 'refused: the page stays'); assert.match(await inShell(`D.querySelector('#review-toast').textContent`), /채팅에서 다시 열어/);
  assert.equal((await line()).show, false);
} finally { await browser.close(); }
console.log('preview way back browser PASS: a page waits for its reader');
