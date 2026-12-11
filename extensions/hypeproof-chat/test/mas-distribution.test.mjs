// REQ-STUDIO-MAS-DISTRIBUTION — the `HPS_DISTRIBUTION=mas` gate. Every MAS-closed surface is checked
// twice: closed under `mas`, and unchanged under `direct` (the positive control for each gate).
// Run: node --experimental-strip-types --test test/mas-distribution.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import vm from 'node:vm';
import { createRequire } from 'node:module';

import {
  applyDistributionPosture, configureDistribution, distribution, masDistribution, masRefusal, masStartMessageRefusal,
  MAS_REFUSAL, parseDistribution, readDistribution, PRODUCT_DISTRIBUTION_KEY,
} from '../src/distribution.ts';
import { resolveCoachRuntime } from '../src/chatPanelHelpers.ts';
import { resolveSdkBinary } from '../src/sdkCoachHelpers.ts';
import { sdkSeedOnDemandEnabled } from '../src/sdkSeedHelpers.ts';
import { fetchSdkSeed } from '../src/sdkSeedFetch.ts';
import { localRuntimeConfig } from '../src/localRuntime/index.ts';
import { instructorLocalRuntime, releaseCliRuntime, releaseGateNotice } from '../src/localRuntime/releaseInstructorRuntime.ts';
import { nativePowerCommand } from '../src/workPower.ts';
import { fetchProfileResult } from '../src/proxyClient.ts';

const root = new URL('../', import.meta.url).pathname;
const src = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const BOTH = ['direct', 'mas'];
function under(d, fn) {
  configureDistribution(d);
  try { return fn(); } finally { configureDistribution('direct'); }
}
async function underAsync(d, fn) {
  configureDistribution(d);
  try { return await fn(); } finally { configureDistribution('direct'); }
}

test('product.json → distribution: no key is direct, "mas" and any other value is mas', () => {
  assert.equal(PRODUCT_DISTRIBUTION_KEY, 'hpsDistribution');
  assert.equal(parseDistribution({ nameShort: 'HypeProof Studio' }), 'direct', 'today\'s product.json has no key');
  assert.equal(parseDistribution({ hpsDistribution: 'direct' }), 'direct');
  assert.equal(parseDistribution({ hpsDistribution: null }), 'direct');
  assert.equal(parseDistribution(null), 'direct');
  assert.equal(parseDistribution('mas'), 'direct', 'not an object');
  assert.equal(parseDistribution({ hpsDistribution: 'mas' }), 'mas');
  assert.equal(parseDistribution({ hpsDistribution: 'MAS' }), 'mas', 'a misspelled stamp fails closed');
  assert.equal(parseDistribution({ hpsDistribution: true }), 'mas');
  const files = { '/app/product.json': JSON.stringify({ hpsDistribution: 'mas' }), '/plain/product.json': '{"nameShort":"x"}', '/bad/product.json': '{' };
  const read = (f) => { if (!(f in files)) throw new Error('ENOENT'); return files[f]; };
  assert.equal(readDistribution('/app', read), 'mas');
  assert.equal(readDistribution('/app/', read), 'mas', 'trailing slash');
  assert.equal(readDistribution('/plain', read), 'direct');
  assert.equal(readDistribution('/missing', read), 'direct', 'dev host without product.json');
  assert.equal(readDistribution('/bad', read), 'direct');
  assert.equal(readDistribution(undefined, read), 'direct');
  assert.equal(distribution(), 'direct', 'the default before activation is direct');
  under('mas', () => { assert.equal(distribution(), 'mas'); assert.equal(masDistribution(), true); });
  configureDistribution('bogus');
  assert.equal(distribution(), 'direct', 'only the literal "mas" configures mas');
});

test('resolveCoachRuntime: direct keeps the full table, mas is always proxy', () => {
  const cases = [];
  for (const settingRuntime of ['proxy', 'agent-sdk'])
    for (const profileRuntime of [undefined, 'proxy', 'agent-sdk'])
      for (const minorCohort of [undefined, false, true]) cases.push({ settingRuntime, profileRuntime, minorCohort });
  const direct = under('direct', () => cases.map((c) => resolveCoachRuntime(c)));
  // Positive control: the direct table still reaches the SDK where it did before.
  assert.equal(direct.filter((r) => r === 'agent-sdk').length, 10);
  assert.equal(resolveCoachRuntime({ settingRuntime: 'agent-sdk', minorCohort: true }), 'proxy', 'direct minor gate unchanged');
  assert.equal(resolveCoachRuntime({ settingRuntime: 'agent-sdk' }), 'agent-sdk');
  assert.equal(resolveCoachRuntime({ settingRuntime: 'proxy', profileRuntime: 'agent-sdk', minorCohort: true }), 'agent-sdk');
  const mas = under('mas', () => cases.map((c) => resolveCoachRuntime(c)));
  assert.deepEqual([...new Set(mas)], ['proxy']);
});

const PROFILE = Object.freeze({
  profile_id: 'p1', coach_runtime: 'agent-sdk', minor_cohort: false,
  publishing: Object.freeze({ enabled: true, strategy: 'pages' }),
  sdk_seed: Object.freeze({ fetch: true }),
  model_selection: Object.freeze({ revision: 'hps-model-selection/1', runtime: 'agent-sdk', provider: 'anthropic', default: 'sonnet', source: 'lesson', choices: Object.freeze([{ alias: 'sonnet', id: 'm', label: 'Sonnet' }]) }),
  sdk_tools: Object.freeze({ read: true, write: true, shell: true }),
});

test('profile posture: direct returns the same object, mas closes runtime, seed and publish', () => {
  assert.equal(applyDistributionPosture(PROFILE, 'direct'), PROFILE, 'direct: identity, nothing copied');
  const mas = applyDistributionPosture(PROFILE, 'mas');
  assert.notEqual(mas, PROFILE);
  assert.equal(mas.coach_runtime, 'proxy');
  assert.equal(mas.model_selection.runtime, 'proxy', 'a lesson\'s frozen runtime cannot reopen the SDK');
  assert.equal(mas.model_selection.default, 'sonnet', 'the model choice is kept');
  assert.equal('sdk_seed' in mas, false);
  assert.deepEqual(mas.publishing, { enabled: false, strategy: 'pages' });
  assert.equal(PROFILE.coach_runtime, 'agent-sdk', 'input not mutated');
  assert.equal(PROFILE.publishing.enabled, true);
  const proxyLesson = { ...PROFILE, model_selection: { ...PROFILE.model_selection, runtime: 'proxy' } };
  assert.equal(applyDistributionPosture(proxyLesson, 'mas').model_selection, proxyLesson.model_selection);
  // The module default follows configureDistribution.
  assert.equal(under('direct', () => applyDistributionPosture(PROFILE)), PROFILE);
  assert.equal(under('mas', () => applyDistributionPosture(PROFILE)).coach_runtime, 'proxy');
});

test('fetchProfileResult applies the posture only under mas', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify(PROFILE), { status: 200, headers: { 'content-type': 'application/json' } });
  try {
    for (const d of BOTH) {
      const r = await underAsync(d, () => fetchProfileResult({ proxyUrl: 'http://127.0.0.1:9/v1', token: 'a.b' }));
      assert.equal(r.ok, true);
      assert.equal(r.profile.coach_runtime, d === 'mas' ? 'proxy' : 'agent-sdk', d);
      assert.equal(r.profile.publishing.enabled, d !== 'mas', d);
      assert.equal('sdk_seed' in r.profile, d !== 'mas', d);
    }
  } finally { globalThis.fetch = realFetch; }
});

test('SDK binary: every source resolves on direct, none on mas', () => {
  const candidates = { settingPath: '/x/claude', envPath: '/y/claude', nodeModulesAvailable: true, fileExists: () => true };
  assert.deepEqual(under('direct', () => resolveSdkBinary(candidates)), { available: true, source: 'setting', path: '/x/claude' });
  assert.deepEqual(under('direct', () => resolveSdkBinary({ ...candidates, settingPath: '' })), { available: true, source: 'env', path: '/y/claude' }, 'HPS_SDK_BINARY');
  assert.deepEqual(under('direct', () => resolveSdkBinary({ nodeModulesAvailable: true, fileExists: () => false })), { available: true, source: 'node-modules' });
  const mas = under('mas', () => resolveSdkBinary(candidates));
  assert.equal(mas.available, false);
  assert.match(mas.reasons[0], /Mac App Store/);
});

test('SDK seed: offered and fetched on direct, never on mas', async () => {
  assert.equal(under('direct', () => sdkSeedOnDemandEnabled({ setting: true, profile: null })), true);
  assert.equal(under('direct', () => sdkSeedOnDemandEnabled({ setting: false, profile: { sdk_seed: { fetch: true } } })), true);
  assert.equal(under('mas', () => sdkSeedOnDemandEnabled({ setting: true, profile: { sdk_seed: { fetch: true } } })), false);
  let fetched = 0;
  const fetchImpl = async () => { fetched++; return new Response('nope', { status: 404 }); };
  const args = { appVersion: '2026.1206.0', platformKey: 'darwin-arm64', destBinary: '/nonexistent/claude', fetchImpl };
  const direct = await underAsync('direct', () => fetchSdkSeed(args));
  assert.equal(fetched, 1, 'direct: the manifest is requested (positive control)');
  assert.equal(direct.ok, false);
  const mas = await underAsync('mas', () => fetchSdkSeed(args));
  assert.equal(fetched, 1, 'mas: no request at all');
  assert.deepEqual(mas, { ok: false, stage: 'manifest', reason: 'Mac App Store build: no SDK seed' });
});

test('local CLI runners: open on direct, closed on mas', async () => {
  const env = { HPS_DEV_RUNTIME: '1', HPS_DEV_PROVIDER: 'claude', HPS_DEV_EXECUTABLE: '/usr/local/bin/claude', HPS_DEV_MODEL: 'sonnet' };
  const dev = 'HypeProof Studio Dev', proxy = 'http://127.0.0.1:8787/v1';
  assert.equal(under('direct', () => localRuntimeConfig(dev, proxy, env))?.provider, 'claude');
  assert.equal(under('mas', () => localRuntimeConfig(dev, proxy, env)), null);
  const release = { provider: 'claude', executable: '/bin/claude', model: 'sonnet', label: 'x' };
  assert.equal(under('direct', () => instructorLocalRuntime(true, release)), release);
  assert.equal(under('mas', () => instructorLocalRuntime(true, release)), null);
  let located = 0;
  const deps = { locate: () => { located++; return '/opt/homebrew/bin/claude'; }, loginOk: async () => true };
  assert.equal((await underAsync('direct', () => releaseCliRuntime(deps))).ok, true);
  assert.equal(located, 1);
  assert.deepEqual(await underAsync('mas', () => releaseCliRuntime(deps)), { ok: false, reason: 'distribution' });
  assert.equal(located, 1, 'mas: no CLI is even looked up');
  assert.match(releaseGateNotice('distribution'), /App Store/);
});

test('work power: caffeinate on direct, no helper process on mas', () => {
  assert.deepEqual(under('direct', () => nativePowerCommand('darwin', 42)), { file: '/usr/bin/caffeinate', args: ['-i', '-w', '42'] });
  assert.equal(under('direct', () => nativePowerCommand('win32', 42))?.args.includes('-Command'), true);
  assert.equal(under('mas', () => nativePowerCommand('darwin', 42)), undefined);
});

test('start page messages: direct refuses nothing, mas refuses code, store, purchase, update and GitHub', () => {
  const closed = { connectCourse: 'code', openSkillStore: 'store', purchaseReopen: 'purchase', purchaseRetry: 'purchase', accountActivate: 'purchase', startUpdateInstall: 'update', githubSignIn: 'publish', continueFromGithub: 'publish' };
  const open = ['accountSignIn', 'purchaseCancel', 'purchaseHide', 'freeStartClaim', 'selectActivity', 'openStudioFiles', 'reportProblem', 'toString', '__proto__'];
  for (const type of [...Object.keys(closed), ...open]) assert.equal(masStartMessageRefusal(type, 'direct'), null, `direct ${type}`);
  for (const [type, surface] of Object.entries(closed)) assert.equal(masStartMessageRefusal(type, 'mas'), MAS_REFUSAL[surface], `mas ${type}`);
  for (const type of open) assert.equal(masStartMessageRefusal(type, 'mas'), null, `mas keeps ${type}`);
  assert.equal(masStartMessageRefusal(undefined, 'mas'), null);
  for (const surface of Object.keys(MAS_REFUSAL)) {
    assert.equal(masRefusal(surface, 'direct'), null);
    assert.equal(typeof masRefusal(surface, 'mas'), 'string');
  }
});

test('updater: direct keeps auto-update on, mas never checks, stages, installs or restarts', async () => {
  const entry = `export * from './src/updateChecker.ts'; export { configureDistribution } from './src/distribution.ts';`;
  const out = await build({ stdin: { contents: entry, resolveDir: root, loader: 'ts' }, bundle: true, write: false, platform: 'node', format: 'cjs', external: ['vscode'], logLevel: 'silent' });
  const requests = [];
  const vscodeStub = {
    workspace: { getConfiguration: () => ({ get: (_key, fallback) => fallback }) },
    window: { showInformationMessage: async () => undefined, showWarningMessage: async () => undefined, withProgress: async (_o, cb) => cb({ report() {} }) },
    commands: { executeCommand: async () => undefined },
    ProgressLocation: { Notification: 1 },
    env: {},
  };
  const req = createRequire(import.meta.url);
  const module = { exports: {} };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => { requests.push(String(url)); throw new Error('no network in tests'); };
  try {
    vm.runInThisContext(`(function(require, module, exports){${out.outputFiles[0].text}\n})`)((id) => (id === 'vscode' ? vscodeStub : req(id)), module, module.exports);
    const u = module.exports;
    const context = { globalStorageUri: { fsPath: '/nonexistent/hps-mas-test' }, globalState: { get: () => undefined, update: async () => {} } };
    const info = { available: true, version: '9999.1.0', downloadUrl: 'https://example.invalid/a', releaseUrl: 'https://example.invalid', notes: '', sizeBytes: 1 };

    u.configureDistribution('direct');
    assert.equal(u.autoUpdateEnabled(), true, 'direct: the setting default (on) is read');
    u.configureDistribution('mas');
    assert.equal(u.autoUpdateEnabled(), false);
    await assert.rejects(u.checkForUpdates('2026.1206.0', { publicUpdates: true }), { message: MAS_REFUSAL.update });
    await assert.rejects(u.runUpdate(info, { context, canInstall: () => true }), { message: MAS_REFUSAL.update });
    assert.equal(await u.stageUpdateInBackground(info, context), false);
    assert.equal(await u.installStagedUpdate(context, () => true), false);
    assert.equal(await u.applyStagedUpdateNow(context, () => true), false);
    assert.deepEqual(requests, [], 'mas: no release feed or asset request');
  } finally { globalThis.fetch = realFetch; }
});

test('wiring: the host reads the stamp first and every MAS gate sits in front of its surface', () => {
  const ext = src('src/extension.ts');
  const activate = ext.indexOf('export async function activate(');
  const configure = ext.indexOf('configureDistribution(readDistribution(vscode.env?.appRoot');
  assert.ok(activate > 0 && configure > activate, 'configured inside activate');
  assert.ok(configure < ext.indexOf('recordWhatsNewBaseline(', activate), 'configured before anything else in activate');
  assert.match(ext, /if \(masDistribution\(\)\) void vscode\.commands\.executeCommand\("setContext", MAS_CONTEXT_KEY, true\);/);
  const guard = ext.indexOf('  if (!masDistribution()) {\n    void announceAutoUpdate(');
  assert.ok(guard > 0, 'announce runs only on direct');
  const guarded = ext.slice(guard, ext.indexOf('\n  }\n', guard));
  for (const call of ['scheduleIdleApply(', 'scheduleUpdateChecks(']) {
    assert.ok(guarded.includes(call), `${call} inside the direct-only branch`);
    assert.equal(ext.split(call).length - 1, 1, `${call} has one call site`);
  }
  assert.match(ext, /"hypeproof-chat\.checkForUpdates", async \(\) => \{\n\s+if \(refuseOnMas\("update"\)\) return;/);
  assert.match(ext, /"hypeproof-chat\.installUpdate", async \(\) => \{\n\s+if \(refuseOnMas\("update"\)\) return;/);
  assert.match(ext, /"hypeproof-chat\.publishTestVersion", \(\) => refuseOnMas\("publish"\) \|\| refuseOnChildSeat/);
  assert.match(ext, /"hypeproof-chat\.publishSite", \(\) => refuseOnMas\("publish"\) \|\| refuseOnChildSeat/);

  const store = src('src/skillStorePanel.ts');
  assert.match(store, /SKILL_STORE_COMMAND, \(\) => refuseOnChildSeat\("store"\) \|\| refuseOnMas\("store"\) \? undefined : open\(\)/);
  assert.match(store, /SKILL_STORE_PUBLISH_QUEST_COMMAND, \(\) => \{\n\s+if \(refuseOnChildSeat\("store"\)\) return;\n\s+if \(refuseOnMas\("store"\)\) return;/);

  const chat = src('src/chatPanelProvider.ts');
  const personal = chat.indexOf('private async openPersonalClaude(');
  assert.ok(personal > 0);
  assert.match(chat.slice(personal, personal + 400), /\n\s+if \(masDistribution\(\)\) return;\n/);

  const start = src('src/startPage.ts');
  assert.match(start, /const masRefused = masStartMessageRefusal\(msg\?\.type\);\n\s+if \(masRefused\) \{[^}]*return; \}\n\s+void this\.handle\(msg\);/);
  for (const field of ['if (mas) delete state.purchase;\n    await this.panel?.webview.postMessage({ type: "startState", state });', '!childSeat && !mas ? { skillStore: true }', 'mas ? { codeEntry: false as const, accountActivation: false as const }', 'this.look() && !mas ? { github:', 'this.updateView() && !mas ? { update:'])
    assert.ok(start.includes(field), field);

  const page = src('webview-ui/src/StartPage.tsx');
  assert.ok(page.includes('{state.codeEntry !== false && <><div className="studio-choice-group">'), 'code choices hidden on mas');
  assert.ok(page.includes(': state.codeEntry === false ? <div className="studio-entry-options">'), 'code form replaced on mas');

  // Keep the source wiring check aligned with stamp removal; the real-script
  // regression also proves MAS-to-direct reuse through test:mas-distribution.
  const overrides = readFileSync(new URL('../../../scripts/apply-product-overrides.sh', import.meta.url), 'utf8');
  assert.match(overrides, /case "\$\{HPS_DISTRIBUTION:-direct\}" in\n\s+direct\)\n[\s\S]*?jq 'del\(\.hpsDistribution\)'[\s\S]*?;;\n\s+mas\)\n[\s\S]*?jq '\.hpsDistribution = "mas"'/);

});
