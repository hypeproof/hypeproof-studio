// REQ-STUDIO-PAGE-WAY-BACK (#5079) — a page opened from the result card follows the file on the disk: the coach writes there
// without a save event. Real PreviewProvider with a vscode stub.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = fileURLToPath(new URL('..', import.meta.url)), require = createRequire(import.meta.url);
const watchers = [], messages = []; let receive, dispose;
const vscode = {
  EventEmitter: class { constructor() { this.event = () => ({ dispose() {} }); } fire() {} },
  ViewColumn: { Beside: 2 },
  Uri: { joinPath: (u) => ({ fsPath: u.fsPath.replace(/\/[^/]*$/, '') }) },
  RelativePattern: class { constructor(base, pattern) { this.base = base; this.pattern = pattern; } },
  workspace: {
    workspaceFolders: [], onDidSaveTextDocument: () => ({ dispose() {} }), fs: {},
    createFileSystemWatcher: (p) => { const w = { p, live: true, onDidChange: (f) => { w.change = f; }, onDidCreate: (f) => { w.create = f; }, dispose() { w.live = false; } }; watchers.push(w); return w; },
  },
  window: { createWebviewPanel: () => ({ reveal() {}, onDidDispose: (f) => { dispose = f; }, webview: {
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
assert.equal(pages().length, shown + 1); assert.match(pages().at(-1).html, /second/, 'the open page shows the coach\'s change');

watchers[0].change({ fsPath: '/w/index.html' }); await settle();
assert.equal(pages().length, shown + 1, 'an unchanged file does not reset the page');
watchers[0].change({ fsPath: '/w/other.html' }); await settle();
assert.equal(reads, 2, 'another file is not read');

disk = '<p>third</p>'; watchers[0].change({ fsPath: '/w/index.html' }); await settle();
assert.match(pages().at(-1).html, /third/, 'it still follows after a reload');

// Another preview or a closed one stops following.
watchers[0].change({ fsPath: '/w/index.html' }); await preview.show('<p>generated</p>');
assert.equal(watchers[0].live, false); const before = reads; await settle(); assert.equal(reads, before, 'a replaced page is not read again');
preview.watchForReload({ fsPath: '/w/index.html' }, async () => disk); assert.equal(watchers.length, 2);
dispose(); assert.equal(watchers[1].live, false, 'closing the view ends the watch');
console.log('preview way back PASS: follows the disk, once per burst, not when unchanged, ends with the page');
