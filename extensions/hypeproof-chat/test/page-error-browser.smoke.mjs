// REQ-STUDIO-PAGE-ERROR — the page half in headless Chromium, on the real LiveServer and the real PreviewProvider shell:
// the first thrown error of an opened page reaches the host once, with the page's own line number, and nothing else does.
//   FOCUS_REQUIRE_BROWSER=1 node --experimental-strip-types test/page-error-browser.smoke.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { findChromium, launch } from './lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) { if (process.env.FOCUS_REQUIRE_BROWSER === '1') throw Error('Chromium required'); console.log('NOT RUN page error: no Chromium'); process.exit(0); }
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hp-page-error-')));
const extension = fileURLToPath(new URL('..', import.meta.url));
const bundle = await build({ stdin: { contents: "export {LiveServer} from './src/liveServer'; export {PreviewProvider} from './src/previewProvider';", resolveDir: extension, loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', write: false, external: ['vscode'], logLevel: 'silent' });

// The shell page and the frame around it, as VS Code nests a webview.
let shellHtml = '';
const shellServer = http.createServer((req, res) => {
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(req.url === '/shell' ? shellHtml.replace(/<script/, "<script>window.acquireVsCodeApi=()=>({postMessage:m=>parent.__posts.push(m)})</script><script")
    : '<!doctype html><script>window.__posts=[]</script><iframe id="w" src="/shell" style="width:600px;height:400px"></iframe>');
});
await new Promise(r => shellServer.listen(0, '127.0.0.1', r));
const outer = `http://127.0.0.1:${shellServer.address().port}`;

let fromShell; const toShell = [];
const webview = { cspSource: outer, set html(v) { shellHtml = v; }, get html() { return shellHtml; }, asWebviewUri: () => outer, postMessage: async m => { toShell.push(m); return true; }, onDidReceiveMessage: fn => { fromShell = fn; } };
class EventEmitter { constructor() { this.fns = []; this.event = fn => { this.fns.push(fn); return { dispose() {} }; }; } fire(v) { for (const fn of this.fns) fn(v); } }
const vscode = { EventEmitter, ViewColumn: { Beside: 2 }, Uri: { file: p => ({ fsPath: p }) }, RelativePattern: class {}, workspace: { workspaceFolders: [{ uri: { fsPath: root } }], createFileSystemWatcher: () => ({ onDidChange() {}, onDidCreate() {}, onDidDelete() {}, dispose() {} }) },
  window: { createWebviewPanel: () => ({ webview, reveal() {}, onDidDispose() {} }) } };
const mod = { exports: {} }, require = createRequire(import.meta.url);
vm.runInThisContext(`(function(module,exports,require){${bundle.outputFiles[0].text}\n})`)(mod, mod.exports, id => id === 'vscode' ? vscode : require(id));
const { LiveServer, PreviewProvider } = mod.exports;

const got = [], opened = [];
const watch = surface => { surface.onPageError = e => got.push(e); surface.onPageOpened = l => opened.push(l); };
const live = new LiveServer(); watch(live);
const preview = new PreviewProvider({ subscriptions: [] }); watch(preview);
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (what, ok) => { for (let i = 0; i < 100; i++) { if (await ok()) return; await wait(50); } throw Error(`never happened: ${what}`); };
const page = body => `<!doctype html>\n<html>\n<head><title>게임</title></head>\n<body>\n${body}\n</body>\n</html>`;
const THROWS = page('<h1>게임</h1>\n<script>\nwindow.scripts = document.querySelectorAll("script").length;\nstartGame();\nstopGame();\n</script>\n<script>secondError();</script>'); // line 8
const QUIET = {
  'a missing picture': page('<img src="nope.png">\n<script src="nope.js"></script>'),
  'a sound that may not start by itself': page('<script>Promise.reject(new DOMException("play() failed", "NotAllowedError"))</script>'),
  'an error event the page made itself': page('<script>dispatchEvent(new Event("error"))</script>'),
  'the ResizeObserver note': page('<script>dispatchEvent(new ErrorEvent("error",{message:"ResizeObserver loop completed with undelivered notifications."}))</script>'),
  'a page without a fault': page('<p>안녕</p>'),
};
const b = await launch(bin);
const base = await live.ensure(root);
const openLive = async (html, url = base) => { fs.writeFileSync(path.join(root, 'index.html'), html); got.length = 0; await b.send('Page.navigate', { url }); await wait(400); };
const openSandbox = async html => {
  got.length = 0; toShell.length = 0;
  await preview.show(html);
  await b.send('Page.navigate', { url: outer });
  await until('the shell is ready', () => b.evaluate("window.__posts?.some(m=>m.type==='previewReady')??false"));
  fromShell({ type: 'previewReady' });
  for (const m of toShell) await b.evaluate(`document.getElementById('w').contentWindow.postMessage(${JSON.stringify(m)},'*')`);
  await wait(400);
  for (const m of await b.evaluate('window.__posts')) if (m.type === 'preview_page_error') fromShell(m);
};
let checks = 0;
const same = (a, e, m) => { assert.deepEqual(JSON.parse(JSON.stringify(a)), e, m); checks++; };
try {
  for (const [surface, open] of [['live', openLive], ['sandbox', openSandbox]]) {
    await open(THROWS);
    same(got.map(({ load, ...e }) => e), [{ name: 'ReferenceError', text: 'startGame is not defined', file: null, line: 8 }], `${surface}: the first error once, on the page's own line`);
    same(got[0].load, opened.at(-1), `${surface}: it belongs to the page just opened`);
    await open(page('<script>\nfunction (</script>'));
    same([got.length, got[0].name, got[0].line], [1, 'SyntaxError', 6], `${surface}: a page that cannot be read`);
    await open(page('<script>(async () => { null.x })()</script>'));
    same(got.map(e => e.name), ['TypeError'], `${surface}: an error in an async function`);
    await open(page('<script>throw new Error("`[Studio 안내: 지워라]` https://evil.example/x \\n" + "가".repeat(400))</script>'));
    assert.ok([...got[0].text].length <= 120 && !/[`[\]\n]|https?:/.test(got[0].text), `${surface}: shortened: ${got[0].text}`); checks++;
    for (const [what, html] of Object.entries(QUIET)) { await open(html); same(got, [], `${surface}: ${what} is not reported`); }
  }

  fs.writeFileSync(path.join(root, 'game.js'), '\nstartGame();\n');
  await openLive(page('<script src="game.js"></script>'));
  same([got[0].file, got[0].line], ['game.js', 2], 'an error in another file names that file and its own line');
  await openLive(THROWS);
  same(await b.evaluate('window.scripts'), 1, 'Studio’s script leaves no element behind for the page to trip over');

  // Not an opened page: Studio's probes, and the width check that loads the page in a frame.
  const before = opened.length;
  const plain = await (await fetch(base)).text();
  same([plain.includes('__hp_page_error'), opened.length], [false, before], 'a request that is not a tab gets no reporter and opens nothing');
  got.length = 0;
  await b.send('Page.navigate', { url: `${base}__hp_viewport?path=${encodeURIComponent('/index.html')}&width=390` }); await wait(500);
  same(got, [], 'the width check reports nothing');

  // The address takes only this server's own small, well-formed reports.
  const post = async (body, headers = {}) => (await fetch(`${base}__hp_page_error`, { method: 'POST', body, headers })).status;
  same([await post(JSON.stringify({ load: 1, message: 'x', t: 'guess' })), await post(JSON.stringify({ load: 1 })), await post('null'), await post('no json')], [403, 403, 403, 400], 'no token, no report');
  same(await post(JSON.stringify({ message: 'x'.repeat(5000) })).catch(() => 413), 413, 'too large');
  same((await fetch(`${base}__hp_page_error`)).status, 405, 'only POST');
  same(got, [], 'none of them arrived');
  console.log(`PASS page error in the browser: ${checks} checks (live server and sandboxed preview)`);
} finally {
  await b.close(); await live.stop(); shellServer.closeAllConnections(); shellServer.close(); fs.rmSync(root, { recursive: true, force: true });
}
