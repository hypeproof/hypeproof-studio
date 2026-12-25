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
const b = await launch(bin);
try {
  await saver.save('t1', 'index.html');
  assert.equal(posts.at(-1)?.kind, 'saved', JSON.stringify(posts));
  assert.match(posts.at(-1).note, /점수는 따라가지 않아요/, 'the score of Studio stays behind, and the line says so');
  assert.deepEqual(fs.readdirSync(home), ['용암 뛰기.html'], 'one file and nothing beside it');
  fs.rmSync(work, { recursive: true });

  const asked = [];
  b.onEvent((m) => { if (m.method === 'Network.requestWillBeSent') asked.push(m.params.request.url); });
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
  await open('about:blank');
  await open(file);
  assert.equal(await b.evaluate("document.getElementById('best').textContent"), '3', 'the score is there after closing');
  assert.deepEqual(asked.filter((u) => !/^(?:data:|about:|blob:)/.test(u) && u !== file), [], 'the file asks for nothing else');
} finally { await b.close(); fs.rmSync(root, { recursive: true, force: true }); }
console.log('page file in the browser: ok');
