// I-20261215-d9af9e (#4810) — first-time invite: the runtime download question, its wait text, the
// "closed while asking" message, the created-folder record and the question counter.
// The provider tests start at handleMessage on the real ChatPanelProvider; only the SDK/proxy/download
// functions and the VS Code window are scripted.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { sdkSeedPlatformKey } from '../src/sdkSeedHelpers.ts';
import { createStudioFolder, studioFolderRecordOf, syncStudioFolderRecord, STUDIO_FOLDERS_KEY } from '../src/studioFolderTrust.ts';
import { idleTurnHint } from '../src/longStepHint.ts';
import { countSecurityQuestions, recordSecurityQuestion, questionLogOf, QUESTION_LOG_KEY, DOWNLOAD_WAIT_TEXT, DOWNLOAD_UNFINISHED_TEXT } from '../src/downloadQuestion.ts';

const require = createRequire(import.meta.url), extension = fileURLToPath(new URL('..', import.meta.url));
const copy = value => JSON.parse(JSON.stringify(value));
const supported = !!sdkSeedPlatformKey(process.platform, process.arch);
const RUNTIME_DENIAL = '지금 앱 환경에서는 이 동작을 할 수 없어요';

const bundle = await build({ stdin: { contents: "export {ChatPanelProvider} from './src/chatPanelProvider'; export {SdkUnavailableError} from './src/sdkCoach';", resolveDir: extension, loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false, logLevel: 'silent', plugins: [{ name: 'scripted-provider-runtime', setup(b) {
  b.onResolve({ filter: /^\.\/sdkCoach$/ }, args => args.importer.endsWith('/chatPanelProvider.ts') ? { path: 'sdk', namespace: 'runtime' } : undefined);
  b.onResolve({ filter: /^\.\/proxyClient$/ }, args => args.importer.endsWith('/chatPanelProvider.ts') ? { path: 'proxy', namespace: 'runtime' } : undefined);
  b.onResolve({ filter: /^\.\/sdkSeedFetch$/ }, args => args.importer.endsWith('/chatPanelProvider.ts') ? { path: 'fetch', namespace: 'runtime' } : undefined);
  b.onLoad({ filter: /.*/, namespace: 'runtime' }, args => ({ loader: 'ts', resolveDir: extension, contents: args.path === 'sdk'
    ? `export * from ${JSON.stringify(path.join(extension, 'src/sdkCoach.ts'))}; export const runSdkCoach=(args)=>globalThis.runtime.sdk(args); export const resolveSdkBinaryForHost=()=>({available:false,reason:'none'});`
    : args.path === 'fetch'
      ? 'export const fetchSdkSeed=(args)=>globalThis.runtime.fetchSeed(args);'
      : `export * from ${JSON.stringify(path.join(extension, 'src/proxyClient.ts'))}; export const proxyChat=(args)=>globalThis.runtime.proxy(args);` }));
} }] });

const baseProfile = { profile_id: 'adult-test', activity_kind: 'trial', tools: { web_search: true }, coach_runtime: 'agent-sdk', sdk_tools: { read: true, write: true, browser: true }, ux: { coach: { naming_mode: 'fixed', fallback_name: '코치' } } };

// `shared` is what survives a closed app: the saved state and the saved history.
function fixture({ modal, shared = { state: new Map(), history: [] }, config = {}, folder, seat = {} }) {
  const resolvedProfile = { ...copy(baseProfile), ...seat };
  const posts = [], calls = { modal: 0, fetch: 0 };
  const { state, history } = shared;
  const runtime = {
    sdk: async () => { throw new module.exports.SdkUnavailableError('no usable claude binary: seed missing. Falling back to the proxy runtime'); },
    proxy: async args => { args.onDelta('답변'); return { text: '답변', toolUses: [] }; },
    fetchSeed: async () => { calls.fetch++; return { ok: true, path: '/tmp/seed', size: 1 }; },
  };
  const values = { coachRuntime: 'agent-sdk', proxyUrl: 'http://127.0.0.1:1/v1', sdkSeedOnDemand: true, ...config };
  const vscode = { env: { appName: 'HypeProof Studio' }, ProgressLocation: { Notification: 15 },
    workspace: { workspaceFolders: folder ? [{ uri: { fsPath: folder } }] : undefined, getConfiguration: () => ({ get: (key, fallback) => values[key] ?? fallback }) },
    window: { createOutputChannel: () => ({ appendLine() {} }),
      showInformationMessage: async () => { calls.modal++; return modal(); },
      showWarningMessage: async () => {}, withProgress: async (_o, task) => task({ report() {} }) },
    Uri: { file: fsPath => ({ fsPath }) } };
  const module = { exports: {} };
  vm.runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, require: id => id === 'vscode' ? vscode : require(id), runtime, console,
    process: { ...process, env: { PATH: process.env.PATH } },
    Buffer, URL, TextEncoder, TextDecoder, AbortController, AbortSignal, DOMException, crypto: globalThis.crypto, setTimeout, clearTimeout,
    fetch: async () => { throw new Error('Network is forbidden in this test'); } });
  const { ChatPanelProvider } = module.exports;
  const h = Object.create(ChatPanelProvider.prototype);
  const store = { get: (key, fb) => state.get(key) ?? fb, update: async (key, value) => { if (value === undefined) state.delete(key); else state.set(key, value); } };
  const context = { extension: { packageJSON: { version: '1.2.3' } }, workspaceState: store, globalState: store, secrets: { get: async () => 'synthetic-test-token' } };
  Object.assign(h, { context, nativeHistoryScope: 'task-a', pendingSends: 0, activeStreams: new Map(), delegationControls: new Map(), turnTimelines: new Map(), turnRequests: new Map(),
    _instructorMode: { isInstructor: false, onTurnSuccess() {}, async revertModelOnTurnError() {} }, cachedProfile: resolvedProfile,
    getHistory: () => history, appendHistory: async items => { for (const item of items) history.push(copy(item)); },
    post: async event => posts.push(copy(event)), postConfig: async () => {}, getCoach: () => ({ name: '코치', personality: '', configured: true }),
    ensureProfile: async () => resolvedProfile, loadAccess: async () => {}, accessState: undefined,
    pullQuestResultFromPreview: async () => {}, elementQueue: { take: () => undefined }, verifySession: { running: false, takeCoachContext: () => null, endTurn() {} },
    isCurriculumRuntimeEnabled: () => false, takeProjectSwitchBrief: async () => null, isLearningWikiEnabled: () => false,
    prepareObservation: async () => null, crBlobSinkFor: () => undefined, savePastedImages: async () => ({ note: '' }), commitAttachedImages: () => '',
    resolveCoachCwd: () => undefined, crSdkResults: { reset() {}, onToolUse() {}, onToolResult() {} }, liveServer: { currentUrl: () => undefined },
    buildBrowserMcpHost: () => ({}), saveAgentMdIfPresent: async () => {}, observationWrites: Promise.resolve(), sitePublisher: () => ({ available: () => false }),
  });
  return { h, posts, calls, shared };
}
let seq = 0;
const send = f => f.h.handleMessage({ type: 'sendMessage', text: '안녕하세요', history: [], toolMode: 'auto', userMessageId: `u-${++seq}` });
const until = async (cond) => { for (let i = 0; i < 500 && !cond(); i++) await new Promise(r => setTimeout(r, 2)); };
const pendingPosts = f => f.posts.filter(e => e.type === 'downloadQuestion').map(e => e.pending);

// TC-1226
test('test_tc_1226_folder_studio_made_is_recorded_and_another_folder_is_not', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hps-trust-'));
  try {
    const made = createStudioFolder(path.join(home, 'HypeProofDentalSeminar'));
    assert.ok(made, 'the folder Studio creates is returned');
    fs.mkdirSync(path.join(home, 'Documents', 'other'), { recursive: true });
    const other = createStudioFolder(path.join(home, 'Documents', 'other'));
    assert.equal(other, undefined, 'a folder that already exists is not Studio-made');
    const saved = new Map();
    const store = { get: k => saved.get(k), update: (k, v) => { saved.set(k, v); } };
    await syncStudioFolderRecord(store, made);
    await syncStudioFolderRecord(store, other);
    const record = studioFolderRecordOf(saved.get(STUDIO_FOLDERS_KEY));
    assert.deepEqual(record.folders.map(f => f.path), [fs.realpathSync(path.join(home, 'HypeProofDentalSeminar'))]);
    assert.equal(record.folders.some(f => f.path.endsWith(path.join('Documents', 'other'))), false);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

// TC-1227
test('test_tc_1227_download_question_waiting_says_studio_waits_for_the_answer', { skip: !supported }, async () => {
  // The hint is on from the first second and stays on at 20 s, 60 s and over 9 minutes.
  for (const elapsed of [0, 5_000, 25_000, 90_000, 9 * 60_000 + 1]) {
    const hint = idleTurnHint({ since: 0, now: elapsed, streaming: true, stalled: false, approvalPending: false, downloadPending: true });
    assert.ok(hint, `hint at ${elapsed}`);
    assert.equal(hint.text, DOWNLOAD_WAIT_TEXT);
    assert.ok(hint.text.includes('내려받기') && hint.text.includes('기다리'));
    assert.equal(hint.text.includes('평소보다 오래'), false);
  }
  assert.equal(idleTurnHint({ since: 0, now: 100, streaming: true, stalled: false, approvalPending: false }), null, 'no download question: no hint yet');
  // The real turn tells the screen while the question is open, and when it is answered.
  let answer;
  const f = fixture({ modal: () => new Promise(r => { answer = r; }) });
  const turn = send(f);
  await until(() => f.calls.modal === 1);
  assert.deepEqual(pendingPosts(f), [true]);
  answer('내려받기');
  await turn;
  assert.deepEqual(pendingPosts(f), [true, false]);
  assert.equal(f.shared.state.has('hypeproofChat.downloadQuestionPending'), false, 'answered: nothing left to recover');
});

// TC-1228
test('test_tc_1228_app_closed_while_download_question_waits_leaves_not_finished_message', { skip: !supported }, async () => {
  const shared = { state: new Map(), history: [] };
  // First run: the question is asked and the app closes before it is answered (the modal never ends).
  const first = fixture({ shared, modal: () => new Promise(() => {}) });
  void send(first);
  await until(() => first.calls.modal === 1);
  assert.equal(first.shared.history.length, 0);
  // Second run, same saved state: the next turn shows what happened.
  // What the person sees of the unfinished turn is what exists before this run asks anything new.
  let seen;
  const second = fixture({ shared, modal: () => { seen = JSON.stringify([second.posts, shared.history]); return '내려받기'; } });
  await send(second);
  assert.ok(seen.includes('내려받기가 끝나지 않았어요'), seen);
  assert.equal(seen.includes(RUNTIME_DENIAL), false, seen);
  const notes = shared.history.filter(m => m.role === 'assistant' && m.content.includes('내려받기가 끝나지 않았어요'));
  assert.equal(notes.length, 1, JSON.stringify(shared.history));
  assert.ok(notes[0].content.includes(DOWNLOAD_UNFINISHED_TEXT) || DOWNLOAD_UNFINISHED_TEXT.startsWith('내려받기가 끝나지 않았어요'));
  assert.equal(shared.state.has('hypeproofChat.downloadQuestionPending'), false);
  // The message is saved once: a third run adds nothing.
  const third = fixture({ shared, modal: () => '내려받기' });
  await send(third);
  assert.equal(shared.history.filter(m => m.content.includes('내려받기가 끝나지 않았어요')).length, 1);
});

// TC-1229
test('test_tc_1229_question_counter_counts_security_questions_before_the_first_reply', async () => {
  assert.equal(countSecurityQuestions(['uri-open', 'folder-trust', 'runtime-download', 'reply']), 3);
  const created = ['/home/u/HypeProofDentalSeminar'];
  assert.equal(countSecurityQuestions([{ kind: 'uri-open' }, { kind: 'folder-trust', folder: '/home/u/HypeProofDentalSeminar' }, { kind: 'runtime-download' }, { kind: 'reply' }], { created }), 2);
  assert.equal(countSecurityQuestions(['uri-open', 'runtime-download', 'reply'], { created }), 2);
  // Another folder still asks.
  assert.equal(countSecurityQuestions([{ kind: 'uri-open' }, { kind: 'folder-trust', folder: '/home/u/Documents/other' }, { kind: 'runtime-download' }, { kind: 'reply' }], { created }), 3);
  // Only what comes before the first reply counts; no reply yet counts all so far.
  assert.equal(countSecurityQuestions(['uri-open', 'reply', 'runtime-download']), 1);
  assert.equal(countSecurityQuestions(['uri-open', 'folder-trust']), 2);
  assert.equal(countSecurityQuestions([]), 0);
  if (!supported) return;
  // The real path: the sign-in link is recorded (as the URI handler does), the first message asks the runtime
  // download question, and the first reply counts the questions and saves the count.
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hps-count-'));
  try {
    const made = createStudioFolder(path.join(home, 'HypeProofDentalSeminar'));
    const other = path.join(home, 'Documents', 'other');
    fs.mkdirSync(other, { recursive: true });
    // An invited seminar seat is a classroom seat: its folder has no per-activity AI consent question.
    const seat = { activity_kind: 'classroom' };
    const run = async ({ folder, trust }) => {
      const shared = { state: new Map(), history: [] };
      const store = { get: k => shared.state.get(k), update: async (k, v) => { shared.state.set(k, v); } };
      await syncStudioFolderRecord(store, made);
      await recordSecurityQuestion(store, { kind: 'uri-open' });
      const f = fixture({ shared, folder, seat, config: { trustStudioFolders: trust }, modal: () => '내려받기' });
      await send(f);
      assert.equal(f.calls.modal, 1, `the runtime download question was asked: ${JSON.stringify(f.posts).slice(0, 3000)}`);
      // The provider runs in its own context; copy its saved value into this one before comparing.
      const log = copy(questionLogOf(shared.state.get(QUESTION_LOG_KEY)));
      // A second reply changes nothing.
      await send(fixture({ shared, folder, seat, config: { trustStudioFolders: trust }, modal: () => '내려받기' }));
      assert.deepEqual(copy(questionLogOf(shared.state.get(QUESTION_LOG_KEY))), log);
      return log;
    };
    const recorded = await run({ folder: path.join(home, 'HypeProofDentalSeminar'), trust: true });
    assert.equal(recorded.count, 2, JSON.stringify(recorded));
    assert.deepEqual(recorded.events.map(e => e.kind), ['folder-trust', 'uri-open', 'runtime-download', 'reply']);
    const otherFolder = await run({ folder: other, trust: true });
    assert.equal(otherFolder.count, 3, 'another folder still asks');
    const switchOff = await run({ folder: path.join(home, 'HypeProofDentalSeminar'), trust: false });
    assert.equal(switchOff.count, 3, 'with the switch off the record does not skip the question');
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});
