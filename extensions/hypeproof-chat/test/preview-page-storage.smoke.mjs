// REQ-STUDIO-PREVIEW-STORAGE: a page that remembers something still answers a press in Studio's preview, whose sandbox has
// no origin. Drawn by the REAL PreviewProvider and opened in Chromium with the preview's own sandbox attribute.
import assert from 'node:assert/strict';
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
const preview = new PreviewProvider({});

// The way a coach writes it: the stored value is read first, the button is wired after it.
const page = (kind) => `<!doctype html><html lang="ko"><head><meta charset="utf-8"></head><body><input id="line"><button id="talk">말하기</button><p id="bubble"></p><script>
const line = document.getElementById('line'); line.value = ${kind}.getItem('line') || '처음';
document.getElementById('talk').addEventListener('click', () => { ${kind}.setItem('line', 7); ${kind}.count = Number(${kind}.count || 0) + 1;
  const seen = [${kind}.getItem('line'), ${kind}.count, ${kind}.length, ${kind}.key(0), Object.keys(${kind}).join(), 'line' in ${kind}, ${kind}.getItem('none')];
  delete ${kind}.count; ${kind}.removeItem('line'); seen.push(${kind}.length); ${kind}.a = 1; ${kind}.clear(); seen.push(${kind}.length, String(${kind}.a));
  document.getElementById('bubble').textContent = JSON.stringify(seen); });
</script></body></html>`;
const drawn = async (html) => { await preview.show(html); receive({ type: 'previewReady' }); return messages.filter((m) => m.type === 'renderPreview').at(-1).html; };
const bin = findChromium(); if (!bin) throw Error('Chromium required: the page storage was not checked');
const browser = await launch(bin); await browser.leaveBlank();
// Each drawing answers with its own number: `window` outlives load(), so the answer of the page before is still there for a moment.
let drawing = 0;
const press = (n) => `<script>addEventListener('load',()=>{document.getElementById('talk').click();parent.postMessage({n:${n},line:document.getElementById('line').value,bubble:document.getElementById('bubble').textContent},'*')})</script></body>`;
const open = async (html, sandbox = `sandbox="${PREVIEW_IFRAME_SANDBOX}"`) => {
  const n = ++drawing;
  await browser.load(`<!doctype html><body><iframe id="f" ${sandbox}></iframe><script>addEventListener('message',e=>{if(e.data&&'bubble' in e.data)window.got=e.data});document.getElementById('f').srcdoc=${JSON.stringify(html.replace('</body>', press(n))).replaceAll('<', '\\u003c')}</script></body>`);
  for (const end = Date.now() + 15000; Date.now() < end;) { const got = await browser.evaluate(`window.got?.n===${n}?{line:window.got.line,bubble:window.got.bubble}:null`); if (got) return got; await new Promise((r) => setTimeout(r, 40)); }
  throw Error('the page never answered');
};
const EXPECTED = JSON.stringify(['7', '1', 2, 'line', 'line,count', true, null, 0, 0, 'undefined']);
try {
  for (const kind of ['localStorage', 'sessionStorage']) {
    assert.deepEqual(await open(page(kind)), { line: '', bubble: '' }, `control: without the stand-in ${kind} ends the page's script, and the button is dead`);
    assert.deepEqual(await open(await drawn(page(kind))), { line: '처음', bubble: EXPECTED }, `${kind}: the button answers and the page can remember`);
  }
  // A page without a name starts empty each time (preview-page-entries.smoke.mjs has the named ones).
  await open(await drawn(page('localStorage').replace("setItem('line', 7)", "setItem('line', '남음')").replace(/delete[\s\S]*?String\(localStorage\.a\)\);/, '')));
  assert.equal((await open(await drawn(page('localStorage')))).line, '처음');
  // Three shapes of a page: the stand-in stands before the page's first script and after the policy line.
  for (const html of ['<script>localStorage.x=1</script>', '<html><body><script>localStorage.x=1</script></body></html>', '<html><head class="a"><script>localStorage.x=1</script></head></html>']) {
    const out = await drawn(html), at = [out.indexOf('Content-Security-Policy'), out.indexOf('["localStorage","sessionStorage"]'), out.indexOf('localStorage.x=1')];
    assert.ok(at[0] >= 0 && at[0] < at[1] && at[1] < at[2], `${html}: ${at}`);
  }
  console.log('PASS preview page storage: both storages in the sandbox, controls dead without it, nothing kept between drawings');
} finally { await browser.close(); }
