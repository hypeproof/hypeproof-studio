// REQ-STUDIO-SEAT-EXTENSIONS — on a minors' seat the editor takes no further extensions; every other seat keeps its own list.
//   node --experimental-strip-types test/seat-extensions.smoke.mjs
import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const require = createRequire(import.meta.url), ts = require('typescript');
const extension = fileURLToPath(new URL('..', import.meta.url)), core = path.resolve(extension, '../../scripts/patches/core');
const plain = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
const CLOSED = { '*': false };

// ── The editor's one place, with the patches in the order of the build ───────
const FILE = 'src/vs/platform/extensionManagement/common/allowedExtensionsService.ts';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hps-seat-ext-')); after(() => fs.rmSync(tmp, { recursive: true, force: true }));
fs.mkdirSync(path.dirname(path.join(tmp, FILE)), { recursive: true }); fs.copyFileSync(path.join(core, 'upstream', FILE), path.join(tmp, FILE));
execFileSync('git', ['init', '-q'], { cwd: tmp });
const touching = fs.readdirSync(core).filter(f => f.endsWith('.patch') && fs.readFileSync(path.join(core, f), 'utf8').includes(`+++ b/${FILE}`)).sort();
for (const p of touching) execFileSync('git', ['apply', '--ignore-whitespace', `--include=${FILE}`, path.join(core, p)], { cwd: tmp, stdio: 'pipe' });
const allowed = (root, stored, asked) => {
  const source = ts.createSourceFile('a.ts', fs.readFileSync(path.join(root, FILE), 'utf8'), ts.ScriptTarget.ES2022, true);
  const own = source.statements.find(s => ts.isClassDeclaration(s)), parts = source.statements.filter(s => ts.isFunctionDeclaration(s) || ts.isVariableStatement(s));
  const methods = own.members.filter(m => ts.isMethodDeclaration(m)).map(m => m.getText());
  const js = ts.transpileModule(`${parts.map(s => s.getText()).join('\n')}\nclass C { ${methods.join('\n')} }\nC;`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
  const C = vm.runInNewContext(js, { AllowedExtensionsConfigKey: 'extensions.allowed', hpsIsMasProduct: () => false, ExtensionType: { System: 0, User: 1 }, TargetPlatform: { UNIVERSAL: 'universal' },
    isObject: v => !!v && typeof v === 'object' && !Array.isArray(v), isBoolean: v => typeof v === 'boolean', isUndefined: v => v === undefined,
    createCommandUri: id => `command:${id}`, MarkdownString: class { constructor(value) { this.value = value; } },
    nls: { localize: (_key, text, ...args) => text.replace(/\{(\d)\}/g, (_, i) => args[i]) } });
  const service = Object.assign(new C(), { productService: {}, publisherOrgs: [], configurationService: { getValue: () => stored } });
  service._allowedExtensionsConfigValue = service.getAllowedExtensionsValue(); return service.isAllowed(asked);
};
const ASKED = {
  'shop or link': { type: 'gallery', identifier: { id: 'some.theme' }, version: '1.0.0', publisher: 'some', publisherDisplayName: 'Some', properties: { isPreReleaseVersion: false, targetPlatform: 'universal' } },
  'a .vsix file': { id: 'some.theme', version: '1.0.0', publisherDisplayName: undefined },
  'one already installed': { type: 1, identifier: { id: 'some.theme' }, manifest: { version: '1.0.0', publisher: 'some' }, preRelease: false, targetPlatform: 'universal' },
};
test('the closed list refuses every way in, in one sentence without a link', () => {
  assert.ok(touching.includes('hps-seat-extensions.patch'));
  for (const [name, asked] of Object.entries(ASKED)) {
    const answer = allowed(tmp, CLOSED, asked);
    assert.notEqual(answer, true, name); assert.doesNotMatch(answer.value, /[[\]()]|command:/, name);
    assert.match(allowed(path.join(core, 'upstream'), CLOSED, asked).value, /command:/, `control ${name}: without the patch it links to the setting`);
    for (const open of ['*', undefined, { '*': true }, { 'some.theme': true }]) assert.equal(allowed(tmp, open, asked), true, `control ${name}: ${JSON.stringify(open)}`);
    assert.match(allowed(tmp, { other: true }, asked).value, /command:/, `control ${name}: a person's own list answers as before`);
  }
  const korean = JSON.parse(fs.readFileSync(path.join(core, 'korean/overrides.json'), 'utf8'));
  // It stands inside "{0} 때문에 이 확장을 설치할 수 없습니다."
  assert.match(korean['vs/platform/extensionManagement/common/allowedExtensionsService']['hps extensions closed'], /[가-힣]기$/);
  assert.match(korean['vs/workbench/contrib/extensions/browser/extensionsWorkbenchService']['disallowed extensions'], /[가-힣]/);
});

// ── The seat: the real provider on a scripted settings file ──────────────────
const bundle = await build({ stdin: { contents: `export {ChatPanelProvider} from './src/chatPanelProvider'; export {EXTENSIONS_LOCK_KEY} from './src/extensionInstallLock';`, resolveDir: extension, loader: 'ts' },
  bundle: true, platform: 'node', format: 'cjs', write: false, external: ['vscode'], logLevel: 'error' });
const MINORS = { profile_id: 'minors', activity_kind: 'classroom', minor_cohort: true, game: { template_tier: 'website' } };
const OTHERS = { 'an adult class': { ...MINORS, minor_cohort: false }, 'the free start': { profile_id: 'free', activity_kind: 'trial' }, 'personal work': { profile_id: 'own', activity_kind: 'personal' } };
const TOKEN = 'synthetic-token';
/** One computer: the settings file and globalState outlive a start of the app. */
const computer = own => ({ allowed: own, global: new Map(), writes: [], fail: false });
function start(pc, { issuer } = {}) {
  const vscode = { ConfigurationTarget: { Global: 1 }, commands: { executeCommand: async () => undefined }, window: { createOutputChannel: () => ({ appendLine() {} }) }, Uri: { file: fsPath => ({ fsPath }) },
    workspace: { getConfiguration: section => ({ get: (_k, f) => f, inspect: key => section === 'extensions' && key === 'allowed' ? { globalValue: plain(pc.allowed) } : undefined,
      update: async (key, value) => { if (section !== 'extensions') return; assert.equal(key, 'allowed'); if (pc.fail) throw Error('read-only'); pc.onWrite?.(); pc.allowed = plain(value); pc.writes.push(plain(value)); } }) } };
  const module = { exports: {} };
  vm.runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, require: id => id === 'vscode' ? vscode : require(id), console: { ...console, warn() {} }, process, Buffer, URL, TextEncoder, TextDecoder,
    AbortController, AbortSignal, DOMException, crypto: globalThis.crypto, setTimeout, clearTimeout, setInterval, clearInterval, fetch: async () => { throw Error('no network'); } });
  const h = Object.create(module.exports.ChatPanelProvider.prototype);
  Object.assign(h, { decidedSeat: 'undecided', instructorSeat: false, context: { secrets: { get: async k => /issuer|instructor/i.test(k) ? issuer : TOKEN },
    globalState: { get: k => pc.global.get(k), update: async (k, v) => { if (v === undefined) pc.global.delete(k); else pc.global.set(k, plain(v)); } } } });
  const settle = async () => { await new Promise(r => setTimeout(r, 5)); await h.extensionsLockWork; };
  return { h, marker: () => pc.global.get(module.exports.EXTENSIONS_LOCK_KEY), serve: async p => { h.cachedProfile = p; await h.rememberLinkSafety(p, TOKEN); await settle(); }, hold: async () => { await h.syncExtensionsLock(); } };
}

for (const own of [undefined, { 'some.theme': true }, { '*': true }, CLOSED]) test(`a minors' seat closes the list; any other seat gets ${JSON.stringify(own)} back`, async () => {
  for (const [name, other] of Object.entries(OTHERS)) {
    const pc = computer(own), s = start(pc);
    await s.serve(MINORS); assert.deepEqual(pc.allowed, CLOSED);
    await s.serve(MINORS); assert.deepEqual(pc.allowed, CLOSED);
    await s.serve(other); assert.deepEqual(pc.allowed, own, name); assert.equal(s.marker(), undefined);
  }
});
test('changed by hand, or while the app was closed: written again, and the own value is not lost', async () => {
  const own = { 'some.theme': true }, pc = computer(own); await start(pc).serve(MINORS);
  pc.allowed = { '*': true }; const again = start(pc); await again.hold(); assert.deepEqual(pc.allowed, CLOSED);
  await again.serve(MINORS); await again.serve(OTHERS['personal work']); assert.deepEqual(pc.allowed, own);
});
test('a stop while the own value is being put back is finished by the next step; another window does not close it again', async () => {
  const own = { 'some.theme': true };
  for (const next of [MINORS, OTHERS['personal work']]) for (const reached of [CLOSED, own]) {
    const pc = computer(own), s = start(pc); await s.serve(MINORS);
    const stopped = []; pc.onWrite = () => stopped.push(plain(s.marker())); await s.serve(OTHERS['personal work']); pc.onWrite = undefined;
    assert.deepEqual(stopped, [{ before: own, opening: true }]);
    pc.global.set('hypeproofChat.extensionsLock', stopped[0]); pc.allowed = plain(reached); pc.writes.length = 0;
    const again = start(pc); await again.hold(); assert.deepEqual(pc.writes, [], 'not held while it is being put back');
    await again.serve(next); assert.deepEqual(pc.allowed, next === MINORS ? CLOSED : own);
    if (next === MINORS) { pc.allowed = { '*': true }; await again.hold(); assert.deepEqual(pc.allowed, CLOSED, 'held again'); }
    await again.serve(OTHERS['personal work']); assert.deepEqual([pc.allowed, again.marker()], [own, undefined]);
  }
});
test('a computer without a minors\' seat is never written to', async () => {
  for (const other of Object.values(OTHERS)) { const pc = computer(undefined), s = start(pc); await s.hold(); await s.serve(other); assert.deepEqual([pc.writes, s.marker()], [[], undefined]); }
});
test('the instructor\'s own seat keeps the list, also for a minors\' class, and nothing flickers before the answer', async () => {
  const pc = computer(undefined), s = start(pc, { issuer: 'synthetic-issuer' });
  await s.serve(MINORS); assert.deepEqual(pc.writes, [], 'not decided yet');
  s.h.decidedSeat = 'instructor'; s.h.instructorSeat = true; await s.serve(MINORS); assert.deepEqual(pc.writes, []);
});
test('the seat decision itself closes and opens', () => {
  const source = fs.readFileSync(path.join(extension, 'src/chatPanelProvider.ts'), 'utf8');
  assert.match(source, /publishInstructorSeatContext\(instructorSeat\);\n.*\(instructorSeat \|\| this\.cachedProfile\)\) void this\.syncExtensionsLock\(!instructorSeat && reportInsteadFor\(this\.cachedProfile\) !== null\);/);
  assert.match(source, /affectsConfiguration\("extensions\.allowed"\)\) void this\.syncExtensionsLock\(\)/);
});
test('a settings file that cannot be written: tried again with the next profile', async () => {
  const pc = computer(undefined), s = start(pc); pc.fail = true; await s.serve(MINORS); assert.equal(pc.allowed, undefined);
  pc.fail = false; await s.serve(MINORS); assert.deepEqual(pc.allowed, CLOSED);
});
