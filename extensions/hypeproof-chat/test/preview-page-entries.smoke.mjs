// REQ-STUDIO-PREVIEW-STORAGE: what a page keeps in localStorage is there again when the same page is drawn again, and only
// for that page of that activity. The REAL provider and its REAL shell in Chromium; messages pass between them as in Studio.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { findChromium, launch } from './lib/headless-chromium.mjs';

const require = createRequire(import.meta.url);
const bundle = await build({ stdin: { contents: "export * from './src/previewProvider.ts'; export { PAGE_ENTRIES_MAX_CHARS } from './src/previewHtml.ts';", resolveDir: new URL('..', import.meta.url).pathname }, bundle: true, write: false, platform: 'node', format: 'cjs', external: ['vscode'] });
let receive, closed, out = [];
const panel = { webview: { cspSource: 'vscode-webview://test', html: '', postMessage: (m) => { out.push(m); }, onDidReceiveMessage: (fn) => { receive = fn; }, asWebviewUri: (u) => u }, onDidDispose: (fn) => { closed = fn; }, onDidChangeViewState: () => ({ dispose() {} }), reveal() {}, dispose() {} };
const vscode = { ViewColumn: { One: 1, Two: 2, Beside: -2 }, Uri: { joinPath: (...p) => p.join('/') }, commands: { executeCommand: async () => {} }, EventEmitter: class { event = () => ({ dispose() {} }); fire() {} }, workspace: { workspaceFolders: [], onDidSaveTextDocument: () => ({ dispose() {} }) }, window: { createWebviewPanel: () => panel } };
const module = { exports: {} };
vm.runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, require: (id) => (id === 'vscode' ? vscode : require(id)), console, Buffer, URL });
const { PreviewProvider, PAGE_ENTRIES_MAX_CHARS } = module.exports;
const preview = new PreviewProvider({});
const bin = findChromium(); if (!bin) throw Error('Chromium required: the page entries were not checked');
const browser = await launch(bin); await browser.leaveBlank();
const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
let shellOpen = false, found;
/** Carry the messages both ways until nothing moves. */
async function pump() {
  for (let i = 0; i < 8; i++) {
    for (const m of out.splice(0)) await browser.evaluate(`document.getElementById('shell').contentWindow.postMessage(${JSON.stringify(m)},'*')`);
    await wait();
    for (const m of await browser.evaluate('window.toHost.splice(0)')) { if (m.type === 'preview_open_link') found = decodeURIComponent(m.href.slice(10)); receive(m); }
  }
}
async function openShell() {
  const shell = panel.webview.html.replace(/<script/, '<script>window.acquireVsCodeApi=()=>({postMessage:m=>parent.toHost.push(m),getState:()=>({}),setState(){}});</script><script');
  // The shell obeys only the window that holds it, as in Studio.
  await browser.load(`<!doctype html><body><iframe id="shell"></iframe><script>window.toHost=[];document.getElementById('shell').srcdoc=${JSON.stringify(shell).replaceAll('<', '\\u003c')}</script></body>`);
  shellOpen = true; await pump();
}
/** Draw a page that first says what it finds, then does `act`. What it found comes back over the page's link message. */
async function draw(name, act = '', reload = false) {
  found = undefined;
  await preview.show(`<!doctype html><html><head></head><body><script>parent.postMessage({type:'hp:open-link',href:'https://x/'+encodeURIComponent(JSON.stringify(Object.entries(localStorage).concat(Object.entries(sessionStorage))))},'*');${act}</script></body></html>`, undefined, undefined, reload, undefined, name);
  if (!shellOpen) await openShell();
  await pump();
  return JSON.parse(found);
}
const A = 'activity-1|/work/index.html';
try {
  assert.deepEqual(await draw(A, `localStorage.setItem('할 일','영어 </scr'+'ipt> 단어');localStorage.n=1;sessionStorage.s='x'`), [], 'the first time it is empty');
  assert.deepEqual(await draw(A, `localStorage.n='2'`, true), [['할 일', '영어 </script> 단어'], ['n', '1']], 'drawn again after a change: all there, the session part is not');
  assert.deepEqual(await draw(A), [['할 일', '영어 </script> 단어'], ['n', '2']], 'opened again from the card');
  assert.deepEqual(await draw('activity-1|/work/about.html'), [], 'another page');
  assert.deepEqual(await draw('activity-2|/work/index.html', `localStorage.n='other'`), [], 'the same file in another activity');
  assert.deepEqual(await draw(undefined, `localStorage.n='nameless'`), [], 'a page without a name finds nothing');
  assert.deepEqual(await draw(undefined), [], 'and keeps nothing');
  assert.equal((await draw(A, `localStorage.big='x'.repeat(${PAGE_ENTRIES_MAX_CHARS})`)).length, 2);
  assert.deepEqual((await draw(A)).map(([k]) => k), ['할 일', 'n'], 'too much is not kept, what was there before stays');
  await draw(A, `parent.postMessage({type:'hp:page-storage',entries:[1]},'*');parent.postMessage({type:'hp:page-storage',entries:{a:{}}},'*');parent.postMessage({type:'hp:page-storage',entries:null},'*')`);
  assert.equal((await draw(A)).length, 2, 'a malformed report changes nothing');
  receive({ type: 'preview_page_storage', revision: -1, entries: { late: '1' } });
  assert.equal((await draw(A)).length, 2, 'a report of a former drawing changes nothing');
  closed(); shellOpen = false;
  assert.equal((await draw(A, 'localStorage.clear()')).length, 2, 'the view was closed and opened again');
  assert.deepEqual(await draw(A), [], 'what the page clears is gone');
  await draw(A, `localStorage.mine='1'`); preview.forgetPageEntries();
  receive({ type: 'preview_page_storage', revision: preview.previewRevision, entries: { mine: '1' } });
  assert.deepEqual(await draw(A), [], 'the person left: nothing stays, and a page still open brings nothing back');
  for (let i = 0; i < 25; i++) receive({ type: 'preview_page_storage', revision: preview.previewRevision, entries: {} }), preview.pageName = `p${i}`;
  assert.ok(preview.keptEntries.size <= 20, 'only the newest pages');
  console.log('PASS preview page entries: kept for the same page and activity, bounded, in memory');
} finally { await browser.close(); }
