// REQ-STUDIO-PAGE-FILE — the saved file as a family meets it: a game made of a page, a script, a stylesheet, a picture and
// a sound is saved by the real host code, moved alone to an empty folder and opened from the disk in headless Chromium,
// without Studio and with the network off. The main button works; the file is closed, opened again, and the score is there.
//   FOCUS_REQUIRE_BROWSER=1 node --experimental-strip-types test/page-file-browser.smoke.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { findChromium, launch } from './lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) { if (process.env.FOCUS_REQUIRE_BROWSER === '1') throw Error('Chromium required'); console.log('NOT RUN page file: no Chromium'); process.exit(0); }
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hp-page-file-')));
const work = path.join(root, 'work'), home = path.join(root, 'home');
for (const dir of [path.join(work, 'img'), path.join(work, 'sounds'), home]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(work, 'img/고양이.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
const wav = Buffer.alloc(44 + 800); // 0.1 s of silence, 8 kHz, 8 bit
wav.write('RIFF', 0); wav.writeUInt32LE(36 + 800, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(8000, 28); wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write('data', 36); wav.writeUInt32LE(800, 40); wav.fill(128, 44);
fs.writeFileSync(path.join(work, 'sounds/jump.wav'), wav);
fs.writeFileSync(path.join(work, 'style.css'), 'body { background-image: url("img/고양이.png"); } button { color: rgb(1, 2, 3); }');
fs.writeFileSync(path.join(work, 'engine.js'), `const jump = new Audio('sounds/jump.wav');
jump.addEventListener('loadedmetadata', () => { window.sound = jump.duration; });
function add(n) { return n + 1; }
window.ready = document.getElementById('go') !== null; // true only when "defer" still means after the page`);
fs.writeFileSync(path.join(work, 'index.html'), `<!doctype html><html><head><title>용암 뛰기</title><link rel="stylesheet" href="style.css"><script defer src="engine.js"></script></head>
<body><img id="cat" src="img/고양이.png"><p>최고 <b id="best"></b></p><button id="go">뛰기</button>
<script>const KEY = 'lava-jump-best-score'; const best = document.getElementById('best'); best.textContent = localStorage.getItem(KEY) || 0;
document.getElementById('go').onclick = () => { best.textContent = add(+best.textContent); localStorage.setItem(KEY, best.textContent); };</script></body></html>`);

// The real host code; only the save window is played.
const extension = fileURLToPath(new URL('..', import.meta.url)), require = createRequire(import.meta.url), mod = { exports: {} };
const bundle = await build({ stdin: { contents: "export * from './src/pageFileHost';", resolveDir: extension, loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', write: false, external: ['vscode'], logLevel: 'silent' });
const vscode = { Uri: { file: (fsPath) => ({ fsPath, scheme: 'file' }) }, window: { showSaveDialog: async () => vscode.Uri.file(path.join(home, '용암 뛰기.html')) }, commands: { executeCommand: async () => {} } };
vm.runInThisContext(`(function(module,exports,require){${bundle.outputFiles[0].text}\n})`)(mod, mod.exports, (id) => (id === 'vscode' ? vscode : require(id)));
const posts = [];
const saver = new mod.exports.PageFileSaver({
  page: () => ({ root: work, rel: 'index.html', html: fs.readFileSync(path.join(work, 'index.html'), 'utf8') }),
  busy: () => false, scope: () => 's', inClass: () => true, held: async () => ({ secrets: [], person: [] }), post: (view) => posts.push(view),
});
// Chrome now and then gives a freshly loaded page a store without a connection: it reads nothing, or what it writes is gone
// (measured on a busy Linux computer in 4 to 13 of 100 rounds, also with a plain page that Studio did not make; closing the
// whole browser or opening a new tab does not help). So the test writes a value of its own beside the score, and every call
// that changes a store is recorded from before the page's first script. Only when both values are gone and the calls are
// exactly the page's three scores and the test's own value is it the browser's fault: a new round in a new browser, five at
// most. Everything else fails at once.
const CONTROL = 'written-by-the-test', ROUNDS = 5;
const CALLS = [...Array(3).fill('setItem lava-jump-best-score'), `setItem ${CONTROL}`];
const RECORD = `for (const name of ['setItem', 'removeItem', 'clear']) { const real = Storage.prototype[name]; Storage.prototype[name] = function (...a) { storeCalled([name, ...a.slice(0, 1)].join(' ')); return real.apply(this, a); }; }`;
const LEAVING = `Object.defineProperties(document, { hidden: { value: true, configurable: true }, visibilityState: { value: 'hidden', configurable: true } });
dispatchEvent(new Event('beforeunload')); document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
dispatchEvent(new PageTransitionEvent('pagehide')); dispatchEvent(new Event('unload')); 0`;
async function round(b) {
  const asked = [], calls = [];
  b.onEvent((m) => { if (m.method === 'Network.requestWillBeSent') asked.push(m.params.request.url); });
  b.onEvent((m) => { if (m.method === 'Runtime.bindingCalled' && m.params.name === 'storeCalled') calls.push(m.params.payload); });
  await b.send('Runtime.addBinding', { name: 'storeCalled' });
  await b.send('Page.addScriptToEvaluateOnNewDocument', { source: RECORD });
  await b.send('Network.enable');
  await b.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  const open = async (url) => { const done = b.waitForEvent((m) => m.method === 'Page.loadEventFired', url); await b.send('Page.navigate', { url }); await done; };
  const until = async (what, js) => { for (let i = 0; i < 100; i++) { if (await b.evaluate(js)) return; await new Promise((r) => setTimeout(r, 50)); } throw Error(`never happened: ${what}`); };
  const file = pathToFileURL(path.join(home, '용암 뛰기.html')).href;
  await open(file);
  assert.equal(await b.evaluate('window.ready'), true, 'the script runs, and after the page');
  assert.equal(await b.evaluate("getComputedStyle(document.getElementById('go')).color"), 'rgb(1, 2, 3)', 'the stylesheet is there');
  assert.equal(await b.evaluate("document.getElementById('cat').naturalWidth"), 1, 'the picture is there');
  assert.match(await b.evaluate('getComputedStyle(document.body).backgroundImage'), /^url\("data:image\/png/);
  await until('the sound loads', 'window.sound > 0');
  assert.equal(await b.evaluate("document.getElementById('best').textContent + localStorage.length"), '00', 'it starts empty: what the page kept in Studio is not in the file');
  for (let i = 0; i < 3; i++) await b.evaluate("document.getElementById('go').click()");
  assert.equal(await b.evaluate("document.getElementById('best').textContent"), '3');
  await b.evaluate(`localStorage.setItem('${CONTROL}', 'here')`);
  // What a page calls while it is taken away is no longer reported. So it hears before that it is being left, and answers now.
  await b.evaluate(LEAVING);
  await open('about:blank');
  await open(file);
  const score = await b.evaluate("document.getElementById('best').textContent"), control = await b.evaluate(`localStorage.getItem('${CONTROL}')`);
  assert.deepEqual(asked.filter((u) => !/^(?:data:|about:|blob:)/.test(u) && u !== file), [], 'the file asks for nothing else');
  if (score === '0' && control === null && calls.join() === CALLS.join()) return false;
  assert.equal(score, '3', `the score is there after closing (${calls.join(', ')})`);
  assert.deepEqual(calls, CALLS, 'the record of the calls works');
  return true;
}
let n = 0;
try {
  await saver.save('t1', 'index.html');
  assert.equal(posts.at(-1)?.kind, 'saved', JSON.stringify(posts));
  assert.match(posts.at(-1).note, /점수는 따라가지 않아요/, 'the score of Studio stays behind, and the line says so');
  assert.deepEqual(fs.readdirSync(home), ['용암 뛰기.html'], 'one file and nothing beside it');
  fs.rmSync(work, { recursive: true });
  for (let kept = false; !kept;) {
    assert.ok(++n <= ROUNDS, `the score is there after closing: the whole store was empty in ${ROUNDS} rounds`);
    const b = await launch(bin);
    try { kept = await round(b); } finally { await b.close(); }
    if (!kept) console.log(`browser gave an empty store, round ${n}`);
  }
} finally { fs.rmSync(root, { recursive: true, force: true }); }
console.log(`page file in the browser: ok (round ${n})`);
