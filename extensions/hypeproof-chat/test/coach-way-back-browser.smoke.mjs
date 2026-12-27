// REQ-STUDIO-COACH-WAY-BACK (#5072) — the real button of the tab "AI와 작업 열기" in headless Chromium, by keyboard and mouse.
//   node --experimental-strip-types test/coach-way-back-browser.smoke.mjs
// The page is the one the registered tab hands to VS Code; what it posts goes back into that same registration. Keys go
// through the DevTools protocol into the headless page, never to the OS. Without a headless Chromium this prints NOT RUN;
// FOCUS_REQUIRE_BROWSER=1 (set by CI) makes that a failure.
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChromium, launch } from './lib/headless-chromium.mjs';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER) { console.error('coach-way-back-browser: no headless Chromium and FOCUS_REQUIRE_BROWSER=1'); process.exit(1); }
  console.log('coach-way-back-browser NOT RUN: no headless Chromium (set HEADLESS_CHROMIUM, or FOCUS_REQUIRE_BROWSER=1 to fail)');
  process.exit(0);
}
const ext = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { build } = await import('esbuild');
const out = await build({ entryPoints: [path.join(ext, 'src/coachWayBack.ts')], bundle: true, platform: 'node', format: 'esm', write: false, logLevel: 'error' });
const { registerCoachWayBack, WAY_BACK_VIEW } = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);

const nothing = { dispose() {} };
let editor, opened = 0, finish;
const registration = registerCoachWayBack({
  Uri: { from: o => o }, StatusBarAlignment: { Left: 1 }, ViewColumn: { One: 1 }, ThemeColor: class {},
  commands: { registerCommand: () => nothing, executeCommand: async () => undefined },
  window: { createStatusBarItem: () => ({ show() {}, hide() {}, dispose() {} }), registerFileDecorationProvider: () => nothing,
    registerCustomEditorProvider: (id, provider) => { assert.equal(id, WAY_BACK_VIEW); editor = provider; return nothing; },
    tabGroups: { all: [], onDidChangeTabs: () => nothing, close: async () => true } },
}, { coachOpen: () => false, allowed: async () => true, connected: () => true, ready: new Promise(() => {}),
  open: () => { opened++; return new Promise(resolve => { finish = resolve; }); } });

const b = await launch(bin);
const pause = (ms = 60) => new Promise(r => setTimeout(r, ms));
const KEYS = { Tab: 9, Enter: 13 };
async function key(name, type) {
  const common = { key: name, code: name, windowsVirtualKeyCode: KEYS[name], nativeVirtualKeyCode: KEYS[name] };
  if (type !== 'up') await b.send('Input.dispatchKeyEvent', { type: name === 'Enter' ? 'keyDown' : 'rawKeyDown', ...common, ...(name === 'Enter' ? { text: '\r' } : {}) });
  if (type !== 'down') await b.send('Input.dispatchKeyEvent', { type: 'keyUp', ...common });
}
const state = () => b.evaluate(`({ focus: document.activeElement?.id ?? '', sent: window.sent, disabled: document.getElementById('open').getAttribute('aria-disabled'), line: document.getElementById('state').textContent })`);

/** A fresh tab. `delivered` counts what the page posted and the host received. */
async function page() {
  let receive, delivered = 0;
  const webview = { html: '', options: {}, onDidReceiveMessage: fn => { receive = fn; return nothing; }, postMessage: async data => { await b.evaluate(`window.dispatchEvent(new MessageEvent('message', { data: ${JSON.stringify(data)} }))`); return true; } };
  editor.resolveCustomEditor({}, { webview });
  assert.equal(webview.options.enableScripts, true);
  const nonce = /<script nonce="([^"]+)"/.exec(webview.html)[1];
  // A new document of its own: load() alone keeps the last page's script variables.
  const loaded = b.waitForEvent(m => m.method === 'Page.loadEventFired', 'an empty page');
  await b.send('Page.navigate', { url: 'about:blank' }); await loaded;
  await b.load(webview.html.replace('<script nonce', `<script nonce="${nonce}">window.sent = []; window.acquireVsCodeApi = () => ({ postMessage: m => window.sent.push(m) });</script><script nonce`), { width: 1200, height: 700 });
  opened = 0;
  return { async deliver() { const { sent } = await state(); for (; delivered < sent.length; delivered++) receive(sent[delivered]); await pause(); return sent.length; } };
}

try {
  // The person moves into the page: the button takes the focus, and one Enter asks once.
  let p = await page();
  assert.equal((await state()).focus, '', 'the page takes no focus by itself');
  await b.evaluate(`window.dispatchEvent(new Event('focus'))`);
  assert.equal((await state()).focus, 'open', 'moving into the page focuses the button');
  await key('Enter'); await pause();
  assert.equal(await p.deliver(), 1);
  assert.equal(opened, 1, 'Enter opens the conversation');
  let now = await state();
  assert.deepEqual([now.disabled, now.line], ['true', '여는 중이에요…'], 'the page says that it is opening');
  // While it opens, more Enter presses ask for nothing.
  await key('Enter'); await key('Enter'); await pause();
  assert.equal(await p.deliver(), 1);
  assert.equal(opened, 1);
  // It did not open (no network): the button works again.
  finish(); await pause(150);
  assert.equal((await state()).disabled, 'false');
  await key('Enter'); await pause();
  assert.equal(await p.deliver(), 2, 'the button can be pressed again afterwards');
  finish(); await pause(150);

  // Tab alone reaches the button too, and two fast presses give one request.
  p = await page();
  await key('Tab');
  assert.equal((await state()).focus, 'open', 'Tab reaches the button');
  await key('Enter'); await key('Enter'); await pause();
  assert.equal(await p.deliver(), 1, 'a fast double Enter is one request');
  assert.equal(opened, 1);
  finish(); await pause(150);

  // A double click is one request as well.
  p = await page();
  const at = await b.evaluate(`(() => { const r = document.getElementById('open').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  for (const clickCount of [1, 2]) for (const type of ['mousePressed', 'mouseReleased']) await b.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount });
  await pause();
  assert.equal(await p.deliver(), 1, 'a double click is one request');
  finish(); await pause(150);
  console.log('ok coach-way-back-browser: focus, Enter, fast double press, double click, press again after a failure');
} finally { registration.dispose(); await b.close(); }
