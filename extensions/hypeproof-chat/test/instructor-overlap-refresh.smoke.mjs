// #5104 — two seat refreshes that overlap at startup must both decide "instructor" for an accepted token.
// The whoami answer is 200 with a body that is held open until the test releases it, so the gap between the
// positive verdict and the stored token is real. The provider runs through its real refreshInstructorSeat /
// postConfig with the real InstructorModeManager and a real ChalkContractHost on a recording bus.
// Run: node --experimental-strip-types test/instructor-overlap-refresh.smoke.mjs
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const ext = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const bundle = await build({
  stdin: { contents: [
    "export { ChatPanelProvider } from './src/chatPanelProvider';",
    "export { InstructorModeManager } from './src/instructorMode';",
    "export { ISSUER_TOKEN_KEY } from './src/mintStudentTokenHelpers';",
    "export { ChalkContractHost } from './src/chalkContract';",
  ].join('\n'), resolveDir: ext, loader: 'ts' },
  bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false, logLevel: 'error',
});
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'instructor-overlap-')));
const work = path.join(tmp, 'work'); fs.mkdirSync(work);
const toUri = p => ({ fsPath: p, path: p, scheme: 'file' });
const inert = { get: (t, k) => (k in t ? t[k] : typeof k === 'symbol' ? undefined : new Proxy(function () {}, inert)), apply: () => new Proxy(function () {}, inert), construct: () => new Proxy({}, inert) };
const commands = [];
const vscode = new Proxy({
  env: { appName: 'HypeProof Studio' },
  window: { showWarningMessage: async () => undefined, showInformationMessage: async () => undefined, withProgress: async (_o, task) => task({ report() {} }), createOutputChannel: () => ({ appendLine() {} }) },
  ProgressLocation: { Window: 10, Notification: 15 },
  workspace: { getConfiguration: () => ({ get: (k, fallback) => (k === 'instructorRuntime' ? 'chalk-extension' : k === 'proxyUrl' ? serverUrl.value : fallback) }), get workspaceFolders() { return [{ uri: toUri(work), name: 'w' }]; }, textDocuments: [] },
  Uri: { joinPath: () => toUri('/ext'), file: toUri },
  ViewColumn: { One: 1 },
  commands: { executeCommand: async (...a) => { commands.push(a); return undefined; }, registerCommand: () => ({ dispose() {} }) },
  EventEmitter: class { event = () => ({ dispose() {} }); fire() {} dispose() {} },
}, inert);
const serverUrl = { value: 'http://whoami-a.invalid/v1' };

// A whoami server whose 200 answer holds its body until release() is called. `calls` lists each request's token.
const whoami = { calls: [], held: [], answer: () => ({ status: 200, cohorts: ['cohort-fixture'] }) };
const fakeFetch = async (url, init) => {
  const token = String(init?.headers?.authorization ?? '').replace('Bearer ', '');
  if (!String(url).endsWith('/admin/chalk/whoami')) return new Response('{}', { status: 200 });
  whoami.calls.push({ url: String(url), token });
  const a = whoami.answer(token, String(url));
  if (a.status !== 200) return new Response('{}', { status: a.status });
  let release;
  const gate = new Promise(r => { release = r; });
  whoami.held.push({ token, url: String(url), release: () => release() });
  return { ok: true, status: 200, json: async () => { await gate; return { cohorts: a.cohorts }; } };
};
const unref = fn => (...a) => { const t = fn(...a); t?.unref?.(); return t; };
const mod = { exports: {} };
vm.runInNewContext(bundle.outputFiles[0].text, { module: mod, exports: mod.exports, require: id => (id === 'vscode' ? vscode : require(id)), console, Buffer, process, crypto: globalThis.crypto, Response, URL, AbortController, AbortSignal, setTimeout: unref(setTimeout), clearTimeout, setInterval: unref(setInterval), clearInterval,
  __filename: path.join(ext, 'src/extension.ts'), __dirname: ext, TextEncoder, TextDecoder, structuredClone, queueMicrotask, performance, URLSearchParams, Headers, Request, fetch: (...a) => fakeFetch(...a) });
const { ChatPanelProvider, InstructorModeManager, ISSUER_TOKEN_KEY, ChalkContractHost } = mod.exports;
assert.ok(ChatPanelProvider && InstructorModeManager && ISSUER_TOKEN_KEY && ChalkContractHost, 'bundle exports');

const ISSUER = 'ISSUER-SENTINEL-overlap-5104';
const ACTIVATE = 'hypeproof.chalk.activateInstructor';
const tick = (ms = 20) => new Promise(r => setTimeout(r, ms));
const until = async (cond, what) => { for (let i = 0; i < 200; i++) { if (cond()) return; await tick(5); } assert.fail(`timed out waiting for ${what}`); };
const reset = () => { whoami.calls.length = 0; whoami.held.length = 0; whoami.answer = () => ({ status: 200, cohorts: ['cohort-fixture'] }); serverUrl.value = 'http://whoami-a.invalid/v1'; commands.length = 0; };

function seat() {
  const store = new Map([[ISSUER_TOKEN_KEY, ISSUER]]);
  const global = new Map();
  const context = {
    subscriptions: [], extensionUri: toUri('/ext'), extensionPath: '/ext', extension: { packageJSON: {} },
    globalState: { get: k => global.get(k), update: async (k, v) => { global.set(k, v); }, keys: () => [...global.keys()] },
    workspaceState: { get: (_k, f) => f, update: async () => {} },
    globalStorageUri: toUri(tmp), storageUri: toUri(tmp),
    secrets: { get: async k => store.get(k), store: async (k, v) => { store.set(k, v); }, delete: async k => { store.delete(k); }, onDidChange: () => ({ dispose() {} }) },
  };
  const h = Object.create(ChatPanelProvider.prototype);
  const taskStore = new Proxy({ scope: 's', getView: () => ({ activeTaskId: 't1' }), isTemporary: () => false, getDraft: () => ({}), getHistory: () => [], append: async () => {} }, { get: (t, k) => (k in t ? t[k] : () => undefined) });
  Object.assign(h, {
    context, cachedProfile: null, lastProfileFailure: null, profileGeneration: 0,
    loadAccess: async () => {}, refreshCrDirectorContext: async () => {},
    _instructorMode: new InstructorModeManager(), prepareTaskWorkspace: async () => {}, currentTaskStore: () => taskStore,
    getCoach: () => ({ name: 'HypeProof' }), sitePublisher: () => ({ available: () => false }), servedWorkspaceRoot: work,
    preview: { setAskAboutFileEnabled: () => {}, setReviewBar: () => {} },
    classWindowSource: () => null,
    post: async () => true, postDenialNotice: async () => {}, resolveCoachCwd: () => work,
    provenanceRecorder: () => ({ unobserved: () => {} }), ensureProfile: async () => null,
    contractSync: Promise.resolve(), contractView: {},
    // Class fields do not exist on an Object.create instance.
    decisionGeneration: 0,
  });
  const bus = { registerCommand: () => ({ dispose() {} }), executeCommand: async (id, ...args) => { commands.push([id, ...args]); return id === ACTIVATE ? { ok: true } : undefined; } };
  const runner = { available: () => true, executorModel: () => undefined, run: async () => {}, previewOpen: async () => {} };
  h.attachChalkContract(new ChalkContractHost(bus, runner, inert, () => 'nonce'));
  return h;
}
const refreshInput = (seatGen) => ({ token: undefined, issuerToken: ISSUER, profile: null, seatGen, proxyUrl: serverUrl.value });

let passed = 0;
async function t(name, fn) { reset(); await fn(); passed++; console.log(`ok   ${name}`); }

// Two overlapping refreshes, the whoami body held open; `order` is the order in which they finish.
async function overlap(order) {
  const h = seat();
  h.instructorSeatGen = 2;
  const a = h.refreshInstructorSeat(refreshInput(1));
  await until(() => whoami.held.length >= 1, 'refresh A whoami');
  const b = h.refreshInstructorSeat(refreshInput(2));
  await tick(30);
  // Release every held body, then let the refreshes finish in the requested order.
  const done = { A: a, B: b };
  const results = {};
  const finish = (k) => done[k].then(r => { results[k] = r; });
  const first = order[0];
  // The held bodies are released together; the first refresh in `order` is awaited first.
  for (const w of whoami.held) w.release();
  await finish(first);
  await finish(order[1]);
  return { h, results };
}

for (const [id, order] of [['tc_1315', ['A', 'B']], ['tc_1316', ['B', 'A']]]) {
  // TC-1315 TC-1316
  await t(`test_${id}_overlapping_refreshes_both_decide_instructor_${order.join('')}`, async () => {
    const { h, results } = await overlap(order);
    for (const k of ['A', 'B']) {
      assert.equal(results[k].panelMode, 'instructor', `refresh ${k} panel mode`);
      assert.equal(results[k].instructorSeat, true, `refresh ${k} decided a learner`);
    }
    assert.equal(h.instructorSeat, true, 'the window seat is the instructor');
    assert.equal(h.whoamiRecord.read(), 'ok', 'the newest whoami record is ok');
  });
}

// TC-1317
await t('test_tc_1317_check_waiting_for_body_still_says_instructor_when_reset_is_called', async () => {
  const mgr = new InstructorModeManager();
  const check = mgr.checkInstructorMode(ISSUER, 'http://whoami-a.invalid/v1');
  await until(() => whoami.held.length === 1, 'whoami request');
  mgr.reset();
  whoami.held[0].release();
  assert.equal(await check, true);
});

// TC-1318
await t('test_tc_1318_token_t2_is_decided_from_its_own_whoami_not_the_t1_answer', async () => {
  whoami.answer = (token) => (token === 'token-t1' ? { status: 200, cohorts: [] } : { status: 403 });
  const mgr = new InstructorModeManager();
  const first = mgr.checkInstructorMode('token-t1', 'http://whoami-a.invalid/v1');
  await until(() => whoami.held.length === 1, 'T1 whoami');
  whoami.held[0].release();
  assert.equal(await first, true);
  assert.equal(await mgr.checkInstructorMode('token-t2', 'http://whoami-a.invalid/v1'), false);
  assert.deepEqual(whoami.calls.map(c => c.token), ['token-t1', 'token-t2']);
  assert.equal(mgr.lastWhoamiStatus, 'rejected');
});

// TC-1319
await t('test_tc_1319_changed_server_address_is_decided_from_the_new_response', async () => {
  whoami.answer = (_token, url) => (url.includes('whoami-a') ? { status: 200, cohorts: [] } : { status: 403 });
  const mgr = new InstructorModeManager();
  const first = mgr.checkInstructorMode(ISSUER, 'http://whoami-a.invalid/v1');
  await until(() => whoami.held.length === 1, 'first whoami');
  whoami.held[0].release();
  assert.equal(await first, true);
  assert.equal(await mgr.checkInstructorMode(ISSUER, 'http://whoami-b.invalid/v1'), false);
  assert.equal(whoami.calls.length, 2);
  assert.ok(whoami.calls[1].url.startsWith('http://whoami-b.invalid'));
});

// TC-1320
await t('test_tc_1320_start_without_ready_keeps_instructor_seat_and_open_verdict_after_500ms', async () => {
  const h = seat();
  // The startup pair: the chat page's decision and the reopen decision overlap, no `ready` message is sent.
  const first = h.postConfig();
  await until(() => whoami.held.length >= 1, 'whoami asked');
  const second = h.refreshAfterReturn();
  await tick(30);
  for (const w of whoami.held) w.release();
  await Promise.all([first, second]);
  await tick(500);
  assert.equal(h.instructorSeat, true, 'the seat is a learner seat');
  const verdict = await h.instructorOpenVerdict();
  assert.equal(verdict.ok, true, `open verdict: ${JSON.stringify(verdict)}`);
});

console.log(`\n${passed} passed`);
process.exit(0);
