// #5041 (chalk#69 research) — the completion checklist kit is served inline on /authoring by serializing the factory with
// Function.prototype.toString(). The deployed Worker is bundled by wrangler/esbuild with keep-names on, so the serialized
// source carries __name(fn, "fn") calls, and the page has no __name helper: the whole /authoring script throws.
// This test bundles the real module the way the deployed Worker does (keepNames: true), then runs the inlined string in a
// fresh context with no bundler helpers in scope, exactly as the browser page does.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

let failed = 0;
const t = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); }
  catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message.split('\n')[0]}`); }
};

const require = createRequire(new URL('../package.json', import.meta.url));
const entry = fileURLToPath(new URL('./support/completion-checklist-entry.ts', import.meta.url));
const compiled = require('esbuild').buildSync({
  entryPoints: [entry],
  bundle: true,
  keepNames: true,
  platform: 'node',
  format: 'cjs',
  write: false,
  logLevel: 'silent',
});
const bundled = { module: { exports: {} } };
vm.runInNewContext(compiled.outputFiles[0].text, { module: bundled.module, exports: bundled.module.exports, require });
const { COMPLETION_CHECKLIST_SCRIPT } = bundled.module.exports;

t('the bundle serializes the kit with keep-names calls (negative control: the bug is reproduced)', () => {
  assert.ok(/__name\(/.test(COMPLETION_CHECKLIST_SCRIPT), 'keepNames bundle must insert __name(...) into the factory source');
});

t('the inlined script runs in a fresh page-like context (no bundler helpers in scope)', () => {
  // The page evaluates the served string as a top-level script. A fresh context has no __name and no module scope.
  const kit = vm.runInNewContext(COMPLETION_CHECKLIST_SCRIPT + '\ncompletionChecklistKit;', {});
  assert.equal(typeof kit.itemProblem, 'function', 'the page kit exposes itemProblem');
  assert.equal(typeof kit.doneSentence, 'function', 'the page kit exposes doneSentence');
});

t('the inlined kit still refuses a grading word and still makes the helper sentence', () => {
  const kit = vm.runInNewContext(COMPLETION_CHECKLIST_SCRIPT + '\ncompletionChecklistKit;', {});
  assert.ok(kit.itemProblem('10점을 얻는다'), 'a grading word is refused');
  assert.equal(kit.itemProblem('버튼 색을 바꾼다'), null, 'an ordinary item passes');
  const done = kit.doneSentence('첫 화면 시안 1개');
  // Field by field: the page context is another realm, so deepStrictEqual would compare prototypes.
  assert.equal(done.ok, true);
  assert.equal(done.text, '첫 화면 시안 1개를 만들면 끝');
});

// The live-follow client (extensions/hypeproof-chat/src/liveFollow.ts) is serialized the same way into the preview page.
// Its catch blocks swallow errors by design, so a missing helper would fail silently: check the served text itself.
const liveCompiled = require('esbuild').buildSync({
  entryPoints: [fileURLToPath(new URL('./support/live-follow-entry.mjs', import.meta.url))],
  bundle: true,
  keepNames: true,
  platform: 'node',
  format: 'cjs',
  write: false,
  logLevel: 'silent',
});
const liveBundle = { module: { exports: {} } };
vm.runInNewContext(liveCompiled.outputFiles[0].text, { module: liveBundle.module, exports: liveBundle.module.exports, require });
const liveSnippet = liveBundle.module.exports.followSnippet('/__live', { coach: false, automation: false, on: true }, 'tok');

t('the bundled live-follow client has keep-names calls (negative control: the input is the risky form)', () => {
  assert.ok(/__name\(/.test(liveSnippet), 'keepNames bundle must insert __name(...) into the client source');
});

t('the served live-follow snippet binds the name helper (wrapper present)', () => {
  assert.ok(liveSnippet.startsWith('<script>((__name)=>('), 'the client is wrapped with the identity helper');
  assert.ok(liveSnippet.includes('))((f)=>f)('), 'the wrapper is applied before the call arguments');
});

// Execution check (#5042 review N1): run the served client body with a proxy window/document and no bundler helper in
// scope. The client's catch blocks swallow every error by design, so the only observable signal is how far it gets: the
// page reads it makes, in order. Head reaches its last setup read (window.EventSource.prototype); the unwrapped form stops
// at its first __name call, before any DOM read. A wrong helper that throws (returns undefined) stops early as well.
const liveBody = liveSnippet.slice('<script>'.length, -'</script>'.length);
const pageReads = [];
const pageProxy = (name) => new Proxy(function () {}, {
  get: (_target, key) => {
    if (typeof key === 'symbol') return undefined;
    pageReads.push(name + '.' + key);
    return pageProxy(name + '.' + key);
  },
  apply: () => pageProxy(name + '()'),
});
let liveTopError = null;
try {
  vm.runInNewContext(liveBody, {
    window: pageProxy('window'),
    document: pageProxy('document'),
    localStorage: pageProxy('localStorage'),
    sessionStorage: pageProxy('sessionStorage'),
  }, { timeout: 5000 });
} catch (e) { liveTopError = e.message; }

t('the served live-follow client runs in a page-like context past its helper definitions', () => {
  assert.equal(liveTopError, null, 'the client body must not throw at top level');
  assert.ok(pageReads.includes('window.Element.prototype'), 'the client reads the DOM prototypes after its helper definitions');
  assert.ok(pageReads.includes('window.EventSource.prototype'), 'the client reaches its last setup read (no silent stop in the catch)');
});

if (failed > 0) {
  console.log(`\n${failed} failed`);
  process.exit(1);
}
console.log('\nall completion-checklist bundle checks passed');
