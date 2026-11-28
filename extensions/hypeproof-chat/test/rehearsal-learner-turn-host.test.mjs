// #4547 criterion 4 (behaviour, M4 guard): a learner turn that is NOT a subscription rehearsal runs through the real
// ChatPanelProvider.handleSend and the local CLI runtime (fake claude), and uploads nothing to the rehearsal route, so no
// tools_offered reaches the wire. Positive control first: the same upload function, given a rehearsal profile, does send
// tools_offered (so the detector sees an upload if the call-site guard were removed).
// Run: node --experimental-strip-types --test test/rehearsal-learner-turn-host.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ext = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(new URL('../package.json', import.meta.url));
const { build } = require('esbuild');
const bundle = await build({
  stdin: { contents: "export { ChatPanelProvider } from './src/chatPanelProvider.ts';", resolveDir: ext, loader: 'ts' },
  bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false, logLevel: 'error',
});

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'learner-turn-')));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

// Fake claude: answers `auth`; otherwise plays one text answer and succeeds (no tool call needed for this check).
const fake = path.join(root, 'fake-claude.mjs');
fs.writeFileSync(fake, `#!/usr/bin/env node
const a = process.argv.slice(2);
if (a[0] === 'auth') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai' })); process.exit(0); }
console.log(JSON.stringify({ type: 'result', subtype: 'success', result: 'learner answer', usage: {} }));
`, { mode: 0o755 });

const PLANT_TOOL_INPUT = 'PLANT-LEARNER-INPUT-9912';
const CODE_KEY = 'hypeproofChat.workshopToken';
const PROXY = 'http://127.0.0.1:9/v1';

// Local CLI runtime switches (localRuntimeConfig): a Dev app name, the dev runtime flag, the provider, the executable, the model.
const DEV_ENV = { HPS_DEV_RUNTIME: '1', HPS_DEV_PROVIDER: 'claude', HPS_DEV_EXECUTABLE: fake, HPS_DEV_MODEL: 'claude-sonnet-5-5' };
const oldEnv = {};
for (const k of Object.keys(DEV_ENV)) { oldEnv[k] = process.env[k]; process.env[k] = DEV_ENV[k]; }
test.after(() => { for (const k of Object.keys(DEV_ENV)) { if (oldEnv[k] === undefined) delete process.env[k]; else process.env[k] = oldEnv[k]; } });

const vscodeStub = {
  env: { appName: 'HypeProof Studio Dev', language: 'ko', machineId: 'test-machine' },
  version: '0.0.0-test',
  window: { showWarningMessage: async () => undefined, createOutputChannel: () => ({ appendLine() {}, show() {}, dispose() {} }) },
  workspace: { getConfiguration: () => ({ get: (key, fallback) => (key === 'proxyUrl' ? PROXY : fallback) }), workspaceFolders: [] },
  Uri: { joinPath: () => ({ fsPath: '/ext' }), file: p => ({ fsPath: p }) },
  ViewColumn: { One: 1 },
  commands: { executeCommand: async () => undefined, registerCommand: () => ({ dispose() {} }) },
  EventEmitter: class { event = () => ({ dispose() {} }); fire() {} dispose() {} },
};
const inert = { get: (t, k) => (k in t ? t[k] : typeof k === 'symbol' ? undefined : new Proxy(function () {}, inert)), apply: () => new Proxy(function () {}, inert), construct: () => new Proxy({}, inert) };
const vscode = new Proxy(vscodeStub, inert);

const wire = [];
const fakeFetch = async (url, init = {}) => {
  wire.push({ url: String(url), init });
  return new Response('{}', { status: 404 });
};

const mod = { exports: {} };
vm.runInNewContext(bundle.outputFiles[0].text, {
  module: mod, exports: mod.exports, require: id => (id === 'vscode' ? vscode : require(id)), console, Buffer, process,
  setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => {}, AbortSignal, AbortController, URL, TextEncoder, TextDecoder,
  crypto: globalThis.crypto, structuredClone, Response, Headers, Request, fetch: fakeFetch,
});
const { ChatPanelProvider } = mod.exports;

function makeHost(profile) {
  const memento = () => ({ get: () => undefined, update: async () => {}, keys: () => [] });
  const history = [];
  const posts = [];
  const scratch = fs.mkdtempSync(path.join(root, 'cwd-'));
  const context = {
    subscriptions: [], extensionUri: { fsPath: '/ext' }, extensionPath: '/ext', extension: { packageJSON: { version: '0.0.0-test' } },
    globalState: memento(), workspaceState: memento(), globalStorageUri: { fsPath: root }, storageUri: { fsPath: root },
    secrets: { get: async k => (k === CODE_KEY ? 'PLANT-CODE-9913' : undefined), store: async () => {}, delete: async () => {}, onDidChange: () => ({ dispose() {} }) },
  };
  const h = new ChatPanelProvider(context, {}, {});
  h.post = async m => { posts.push(m); };
  h.cachedProfile = profile;
  h.ensureProfile = async () => profile;
  h.loadAccess = async () => {};
  h.postConfig = async () => {};
  h.resolveCoachCwd = () => scratch;
  h.getHistory = () => history;
  h.appendHistory = async items => history.push(...items);
  h.coachDisplayName = () => '코치';
  h.getCoach = () => ({ name: '코치', personality: '', configured: true });
  h.isLearningWikiEnabled = () => false;
  h.isCurriculumRuntimeEnabled = () => false;
  h.prepareObservation = async () => null;
  h.recordLearnerUploads = () => {};
  h.crBlobSinkFor = () => null;
  h.beginTurnRestore = async () => null;
  h.endTurnRestore = async () => {};
  h.saveAgentMdIfPresent = async () => {};
  h.proxyUsageRecorder = () => () => {};
  h.takeProjectSwitchBrief = async () => null;
  h.dropPageAttachment = () => {};
  h.handleSendError = async error => { throw error; };
  return { h, posts, history, scratch };
}

const uploadsOf = () => wire.filter(w => w.url.includes('/classroom/rehearsal/turns'));

// Positive control: the upload function, given a rehearsal profile, sends tools_offered on the wire.
test('positive control: a rehearsal-profile upload sends tools_offered (the detector sees an upload)', async () => {
  wire.length = 0;
  const profile = { rehearsal: { path: 'subscription', id: 'rh-1', course_id: 'course-1' }, lesson: { sha256: 'b'.repeat(64), content: { steps: [{ id: 's1', title: '단계 1' }] } } };
  const { h } = makeHost(profile);
  await h.uploadRehearsalTurnFor({ turnId: 'pc-1', model: 'm', toolNames: [], offeredNames: ['Write'], answered: true, step: 's1', helpMode: undefined, profile });
  assert.equal(uploadsOf().length, 1, 'the control upload is sent');
  assert.deepEqual(JSON.parse(uploadsOf()[0].init.body).tools_offered, [{ name: 'Write' }]);
});

// Criterion 4 (behaviour): a learner turn on the local runtime (server-path rehearsal profile, not subscription) sends
// nothing to the rehearsal route. Under M4 (the guard removed) the same profile would reach uploadRehearsalTurnFor.
test('criterion 4 (behaviour): a learner turn through the real local runtime uploads nothing and carries no tools_offered', async () => {
  wire.length = 0;
  const profile = { profile_id: 'synthetic-learner', activity_kind: 'classroom', activity_id: 'act-2', ux: { coach: { naming_mode: 'fixed', fallback_name: '코치' } }, sdk_tools: { read: true, write: true, shell: true, browser: true }, game: { template_tier: 'website' }, rehearsal: { path: 'server', id: 'rh-2', course_id: 'course-2' }, lesson: { sha256: 'c'.repeat(64), content: { steps: [{ id: 's1', title: '단계 1' }] } } };
  const { h, posts, history } = makeHost(profile);
  await h.handleSend('질문 ' + PLANT_TOOL_INPUT, []);
  assert.ok(history.some(m => m.role === 'assistant' && String(m.content).includes('learner answer')), 'the local CLI answer reached the history (the turn really ran)');
  // The turn reached the local runtime: a streamed answer or an end marker was posted.
  assert.ok(posts.some(m => m.type === 'streamEnd' || m.type === 'streamDelta' || m.type === 'streamStart'), 'the learner turn ran');
  await new Promise(r => setTimeout(r, 50));
  assert.equal(uploadsOf().length, 0, 'a learner turn sends no rehearsal upload');
  assert.ok(!JSON.stringify(wire).includes('tools_offered'), 'no tools_offered anywhere on the wire');
});
