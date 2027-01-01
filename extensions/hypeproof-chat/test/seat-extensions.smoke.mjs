// REQ-STUDIO-SEAT-EXTENSIONS — on a minors' seat the editor takes no further extensions; every other seat is as before.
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
import { clearRoots } from '../src/clearComputer.ts';
import { SEAT_EXTENSIONS_KEY } from '../src/childSeatReport.ts';

const require = createRequire(import.meta.url);
const extension = fileURLToPath(new URL('..', import.meta.url)), core = path.resolve(extension, '../../scripts/patches/core');
const PATCH = 'hps-seat-extensions.patch';

// ── The editor's own files, with the patches in the order of the build ───────
const LIST = 'src/vs/platform/extensionManagement/common/allowedExtensionsService.ts';
const INSTALL = 'src/vs/workbench/services/extensionManagement/common/extensionManagementService.ts';
const RUNS = 'src/vs/workbench/services/extensionManagement/browser/extensionEnablementService.ts';
const WINDOWS = ['src/vs/workbench/workbench.common.main.ts', 'src/vs/sessions/sessions.common.main.ts'];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hps-seat-ext-')); after(() => fs.rmSync(tmp, { recursive: true, force: true }));
for (const f of [LIST, INSTALL, RUNS, ...WINDOWS]) { fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true }); fs.copyFileSync(path.join(core, 'upstream', f), path.join(tmp, f)); }
execFileSync('git', ['init', '-q'], { cwd: tmp });
for (const p of fs.readdirSync(core).filter(f => f.endsWith('.patch')).sort()) {
  const own = [LIST, INSTALL, RUNS, ...WINDOWS].filter(f => fs.readFileSync(path.join(core, p), 'utf8').includes(`+++ b/${f}`));
  if (own.length) execFileSync('git', ['apply', '--ignore-whitespace', ...own.map(f => `--include=${f}`), path.join(core, p)], { cwd: tmp, stdio: 'pipe' });
}
const SCOPE = { APPLICATION: -1, PROFILE: 0, WORKSPACE: 1 }, TYPE = { System: 0, User: 1 }, CHAT = 'hypeproof.hypeproof-chat';
const localize = (key, text, ...args) => String(text).replace(/\{(\d)\}/g, (_, i) => args[i]);
const param = () => () => undefined, named = new Proxy({}, { get: (_t, k) => k });
class Disposable { _store = {}; _register(x) { return x; } }
class Emitter { heard = []; event = f => { this.heard.push(f); return {}; }; fire() { for (const f of this.heard) f(); } }
const STAND_INS = { Disposable, Emitter, StorageScope: SCOPE, ExtensionType: TYPE, EnablementState: named, TargetPlatform: { UNIVERSAL: 'universal' }, localize, hpsIsMasProduct: () => false,
  MarkdownString: class { constructor(value) { this.value = value; } }, createCommandUri: id => `command:${id}`, AllowedExtensionsConfigKey: 'extensions.allowed', CommontExtensionManagementService: Disposable,
  isBoolean: v => typeof v === 'boolean', isUndefined: v => v === undefined, isObject: v => !!v && typeof v === 'object' && !Array.isArray(v), isMalicious: () => false };
/** One editor file, whole: what it imports is a stand-in, except the files named in `real`. */
async function load(root, file, real = {}) {
  const out = await build({ entryPoints: [path.join(root, file)], bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'error', tsconfigRaw: { compilerOptions: { experimentalDecorators: true, useDefineForClassFields: false, target: 'es2022' } },
    plugins: [{ name: 'stand-ins', setup(b) { b.onResolve({ filter: /^\./ }, a => a.kind === 'entry-point' ? undefined : { path: a.path, external: true }); } }] });
  const module = { exports: {} };
  const known = { ...STAND_INS, ...real }, other = new Proxy(known, { get: (t, k) => k in t ? t[k] : k === '__esModule' ? true : param(), has: () => true });
  vm.runInNewContext(out.outputFiles[0].text, { module, exports: module.exports, require: () => other, console, URL });
  return module.exports;
}
const patched = await load(tmp, LIST), before = await load(path.join(core, 'upstream'), LIST);
/** A window's storage: one text per scope, as the extension host leaves it. */
function storage(profile, application) {
  const held = new Map([[SCOPE.PROFILE, profile], [SCOPE.APPLICATION, application]]), heard = [];
  return { get: (key, scope, fallback) => key === CHAT ? held.get(scope) ?? fallback : fallback,
    onDidChangeValue: (scope, key) => f => { assert.equal(key, CHAT); heard.push([scope, f]); return {}; },
    put(scope, value) { held.set(scope, value); for (const [s, f] of heard) if (s === scope) f(); } };
}
const state = (closed, more = {}) => JSON.stringify({ ...more, ...(closed === undefined ? {} : { [SEAT_EXTENSIONS_KEY]: closed }) });
const settings = stored => ({ getValue: () => stored, onDidChangeConfiguration: () => ({}) });
const open = (stored, store) => new patched.HpWindowAllowedExtensionsService({}, settings(stored), store);
const ASKED = {
  'shop or link': { type: 'gallery', identifier: { id: 'some.theme' }, version: '1.0.0', publisher: 'some', publisherDisplayName: 'Some', properties: { isPreReleaseVersion: false, targetPlatform: 'universal' } },
  'a .vsix file': { id: 'some.theme', version: '1.0.0', publisherDisplayName: undefined },
  'one already installed': { type: TYPE.User, identifier: { id: 'some.theme' }, manifest: { version: '1.0.0', publisher: 'some' }, preRelease: false, targetPlatform: 'universal' },
};
// What a settings file can hold: nothing (also an unreadable file), everything open, this one by name, others only.
const LISTS = [undefined, 'not a list', { '*': true }, { 'some.theme': true }, { other: true }, { '*': false }];

test('a marked seat refuses every way in, in one sentence without a link, whatever the settings file says', () => {
  for (const [name, asked] of Object.entries(ASKED)) for (const stored of LISTS) {
    const answer = open(stored, storage(state(true))).isAllowed(asked);
    assert.equal(answer.value, 'extensions are not added on this seat', `${name}: ${JSON.stringify(stored)}`);
  }
});
test('no mark, a seat marked open, an unreadable state: the answer is the one without the patch', () => {
  const plain = a => a === true ? true : a.value; let links = 0;
  for (const asked of Object.values(ASKED)) for (const stored of LISTS) for (const held of [undefined, state(undefined), state(false), 'broken', 'null', state('true')]) {
    const was = plain(new before.AllowedExtensionsService({}, settings(stored)).isAllowed(asked)); if (/command:/.test(was)) links++;
    assert.equal(plain(open(stored, storage(held)).isAllowed(asked)), was);
  }
  assert.ok(links > 0, 'control: a person\'s own list answers with its link');
});
test('the editor profile decides, then the default one', () => {
  for (const [profile, application, closed] of [[undefined, state(true), true], [state(undefined), state(true), true], ['broken', state(true), true], [state(false), state(true), false], [state(true), state(false), true]])
    assert.equal(open(undefined, storage(profile, application)).isAllowed(ASKED['a .vsix file']) !== true, closed, `${profile} / ${application}`);
});
test('the window works it out again when the mark changes, and only then', () => {
  const store = storage(state(undefined)), service = open(undefined, store); let heard = 0; service.onDidChangeAllowedExtensionsConfigValue(() => heard++);
  const put = (scope, value, times, closed) => { store.put(scope, value); assert.deepEqual([heard, service.isAllowed(ASKED['a .vsix file']) !== true], [times, closed], value); };
  put(SCOPE.PROFILE, state(undefined, { other: 1 }), 0, false); put(SCOPE.PROFILE, state(true), 1, true); put(SCOPE.PROFILE, state(true, { other: 2 }), 1, true);
  put(SCOPE.PROFILE, state(false), 2, false); put(SCOPE.PROFILE, undefined, 2, false); put(SCOPE.APPLICATION, state(true), 3, true);
});
test('only the windows ask the mark; shared process, command line and server keep the editor\'s class', () => {
  for (const f of WINDOWS) {
    assert.match(fs.readFileSync(path.join(tmp, f), 'utf8'), /registerSingleton\(IAllowedExtensionsService, HpWindowAllowedExtensionsService, /);
    assert.doesNotMatch(fs.readFileSync(path.join(tmp, f), 'utf8'), /[^w]AllowedExtensionsService, InstantiationType/);
  }
  assert.doesNotMatch(fs.readFileSync(path.join(core, PATCH), 'utf8'), /^\+\+\+ b\/src\/vs\/(code|server)\//m);
  const plain = new patched.AllowedExtensionsService({}, settings(undefined)); assert.equal(plain.isAllowed(ASKED['a .vsix file']), true);
});
test('what may run: one added before is off on a marked seat, one that comes with Studio is not asked', async () => {
  const { ExtensionEnablementService } = await load(tmp, RUNS), BUILT_IN = { ...ASKED['one already installed'], type: TYPE.System, isValid: true }, ADDED = { ...ASKED['one already installed'], isValid: true };
  const of = (closed, one) => {
    const s = Object.create(ExtensionEnablementService.prototype), no = () => false;
    Object.assign(s, { allowedExtensionsService: open(undefined, storage(state(closed))), _getUserEnablementState: () => 'EnabledGlobally', isEnabledEnablementState: e => /^Enabled/.test(e), getMaliciousExtensions: () => [], extensionBisectService: { isDisabledByBisect: no } });
    for (const k of Object.getOwnPropertyNames(ExtensionEnablementService.prototype)) if (/^_isDisabled|^_isEnabledInEnv/.test(k)) s[k] = no;
    return s._computeEnablementState(one, [one], 'none');
  };
  assert.equal(of(true, ADDED), 'DisabledByAllowlist'); assert.equal(of(false, ADDED), 'EnabledGlobally');
  for (const closed of [true, false, undefined]) assert.equal(of(closed, BUILT_IN), 'EnabledGlobally');
});
test('the window refuses an install before it hands it to the shared process', async () => {
  const { ExtensionManagementService } = await load(tmp, INSTALL, { hpExtensionsClosed: patched.hpExtensionsClosed });
  const gallery = ASKED['shop or link'], ways = { installVSIX: [{}, { publisher: 'some', name: 'theme' }], installFromGallery: [gallery], installGalleryExtensions: [[{ extension: gallery, options: {} }]] };
  for (const [way, args] of Object.entries(ways)) for (const closed of [true, false, undefined]) {
    const s = Object.create(ExtensionManagementService.prototype), reached = Error('went on'), went = () => { throw reached; };
    Object.assign(s, { storageService: storage(state(closed)), getServersToInstall: went, extensionGalleryService: { getManifest: went } });
    await assert.rejects(async () => s[way](...args), e => closed ? e !== reached && e.message === 'Extensions are not added on this seat.' : e === reached, `${way} ${closed}`);
  }
});
test('the Korean sentences are there', () => {
  const korean = JSON.parse(fs.readFileSync(path.join(core, 'korean/overrides.json'), 'utf8'));
  // The first stands inside "{0} 때문에 이 확장을 설치할 수 없습니다."
  assert.match(korean['vs/platform/extensionManagement/common/allowedExtensionsService']['hps extensions closed'], /[가-힣]기$/);
  assert.match(korean['vs/workbench/services/extensionManagement/common/extensionManagementService']['hps extensions closed'], /[가-힣]요\.$/);
  assert.match(korean['vs/workbench/contrib/extensions/browser/extensionsWorkbenchService']['disallowed extensions'], /[가-힣]/);
});

// ── The seat: the real provider ──────────────────────────────────────────────
const bundle = await build({ stdin: { contents: `export {ChatPanelProvider} from './src/chatPanelProvider';`, resolveDir: extension, loader: 'ts' },
  bundle: true, platform: 'node', format: 'cjs', write: false, external: ['vscode'], logLevel: 'error' });
const MINORS = { profile_id: 'minors', activity_kind: 'classroom', minor_cohort: true, game: { template_tier: 'website' } };
const OTHERS = { 'an adult class': { ...MINORS, minor_cohort: false }, 'the free start': { profile_id: 'free', activity_kind: 'trial' }, 'personal work': { profile_id: 'own', activity_kind: 'personal' } };
const TOKEN = 'synthetic-token';
/** One start of the app; `global` is the computer's globalState and outlives it. */
function start(global = new Map(), { issuer } = {}) {
  const written = [];
  const vscode = { ConfigurationTarget: { Global: 1 }, commands: { executeCommand: async () => undefined }, window: { createOutputChannel: () => ({ appendLine() {} }) }, Uri: { file: fsPath => ({ fsPath }) },
    workspace: { getConfiguration: section => ({ get: (_k, f) => f, inspect: () => undefined, update: async key => { written.push(`${section}.${key}`); } }) } };
  const module = { exports: {} };
  vm.runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, require: id => id === 'vscode' ? vscode : require(id), console: { ...console, warn() {} }, process, Buffer, URL, TextEncoder, TextDecoder,
    AbortController, AbortSignal, DOMException, crypto: globalThis.crypto, setTimeout, clearTimeout, setInterval, clearInterval, fetch: async () => { throw Error('no network'); } });
  const h = Object.create(module.exports.ChatPanelProvider.prototype);
  Object.assign(h, { decidedSeat: 'undecided', instructorSeat: false, context: { secrets: { get: async k => /issuer|instructor/i.test(k) ? issuer : TOKEN },
    globalState: { get: k => global.get(k), update: async (k, v) => { if (v === undefined) global.delete(k); else global.set(k, v); } } } });
  const closed = () => patched.hpExtensionsClosed(storage(JSON.stringify(Object.fromEntries(global))));
  return { h, global, closed, serve: async p => { h.cachedProfile = p; await h.rememberLinkSafety(p, TOKEN); await new Promise(r => setTimeout(r, 5));
    assert.deepEqual(written.filter(k => k.startsWith('extensions')), [], 'no settings file is written'); } };
}
test('a minors\' seat is marked, also after a restart, until another seat is served', async () => {
  for (const [name, other] of Object.entries(OTHERS)) {
    const s = start(); assert.equal(s.closed(), false);
    await s.serve(MINORS); assert.equal(s.closed(), true);
    const again = start(s.global); assert.equal(again.closed(), true, 'before the profile is there');
    await again.serve(MINORS); assert.equal(again.closed(), true);
    await again.serve(other); assert.equal(again.closed(), false, name); assert.equal(s.global.get(SEAT_EXTENSIONS_KEY), false, 'said, not only removed');
  }
});
test('the instructor\'s own seat is never marked, also in a minors\' class, and nothing is said before the answer', async () => {
  const s = start(undefined, { issuer: 'synthetic-issuer' });
  await s.serve(MINORS); assert.equal(s.global.has(SEAT_EXTENSIONS_KEY), false, 'not decided yet');
  s.h.decidedSeat = 'instructor'; s.h.instructorSeat = true; await s.serve(MINORS); assert.equal(s.closed(), false);
});
test('the seat decision itself marks and opens', () => {
  const source = fs.readFileSync(path.join(extension, 'src/chatPanelProvider.ts'), 'utf8');
  assert.match(source, /publishInstructorSeatContext\(instructorSeat\);\n.*\(instructorSeat \|\| this\.cachedProfile\)\) void this\.markSeatExtensions\(!instructorSeat && reportInsteadFor\(this\.cachedProfile\) !== null\);/);
});
test('clearing the computer leaves no mark: Studio\'s data folder goes whole', () => {
  for (const [platform, home, userData] of [['darwin', '/Users/a', '/Users/a/data'], ['win32', 'C:\\Users\\a', 'C:\\Users\\a\\data']]) {
    const { roots } = clearRoots({ platform, home, env: {}, tmp: home, userData });
    assert.deepEqual(roots.find(r => r.path === userData), { path: userData, keep: [] });
  }
});
