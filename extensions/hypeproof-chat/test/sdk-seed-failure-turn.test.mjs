// I-20261214-8b186e (#4295) — a failed on-demand SDK download shows ONE notice (cause + 다시 보내기),
// never a warning toast plus SDK_MISSING_NOTICE. Starts at handleMessage on the actual provider; only the
// download function (fetchSdkSeed) and the SDK/proxy runtimes are scripted.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { build } from 'esbuild';
import { SDK_MISSING_NOTICE, SDK_INSTALL_PAGE } from '../src/sdkRequiredHelpers.ts';
import { sdkSeedPlatformKey } from '../src/sdkSeedHelpers.ts';
import { STORE_RUN_NEEDS_SERVICE } from '../src/skillStore.ts';

const require = createRequire(import.meta.url), extension = fileURLToPath(new URL('..', import.meta.url));
const copy = value => JSON.parse(JSON.stringify(value));
const supported = !!sdkSeedPlatformKey(process.platform, process.arch);

const NETWORK_LINE = '인터넷 연결을 확인하고 다시 보내 주세요';
const VERIFY_LINE = '내려받은 파일이 확인값과 달라 설치하지 않았어요. 다시 보내 주세요';
const count = (text, part) => text.split(part).length - 1;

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

const baseProfile = { profile_id: 'adult-test', tools: { web_search: true }, coach_runtime: 'agent-sdk', sdk_tools: { read: true, write: true, browser: true }, ux: { coach: { naming_mode: 'fixed', fallback_name: '코치' } } };

function fixture({ activity_kind = 'trial', choice = '내려받기', fetchResult, storeRun = false }) {
  const resolvedProfile = { ...copy(baseProfile), activity_kind };
  const posts = [], history = [], calls = { sdk: 0, proxy: 0, fetch: 0, modal: 0 }, toasts = [];
  const runtime = {
    sdk: async () => { calls.sdk++; throw new module.exports.SdkUnavailableError('no usable claude binary: seed missing. Falling back to the proxy runtime'); },
    proxy: async args => { calls.proxy++; args.onDelta('프록시 답변'); return { text: '프록시 답변', toolUses: [] }; },
    fetchSeed: async args => { calls.fetch++; return fetchResult(args, f); },
  };
  const values = { coachRuntime: 'agent-sdk', proxyUrl: 'http://127.0.0.1:1/v1', sdkSeedOnDemand: true };
  const vscode = { env: { appName: 'HypeProof Studio' }, ProgressLocation: { Notification: 15 },
    workspace: { getConfiguration: () => ({ get: (key, fallback) => values[key] ?? fallback }) },
    window: { createOutputChannel: () => ({ appendLine() {} }),
      showInformationMessage: async () => { calls.modal++; return choice; },
      showWarningMessage: async text => { toasts.push(text); },
      withProgress: async (_o, task) => task({ report() {} }) },
    Uri: { file: fsPath => ({ fsPath }) } };
  const module = { exports: {} };
  vm.runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, require: id => id === 'vscode' ? vscode : require(id), runtime, console,
    process: { ...process, env: { PATH: process.env.PATH } },
    Buffer, URL, TextEncoder, TextDecoder, AbortController, AbortSignal, DOMException, crypto: globalThis.crypto, setTimeout, clearTimeout,
    fetch: async () => { throw new Error('Network is forbidden in this test'); } });
  const { ChatPanelProvider } = module.exports;
  const h = Object.create(ChatPanelProvider.prototype), state = new Map();
  const context = { extension: { packageJSON: { version: '1.2.3' } }, workspaceState: { get: (key, fb) => state.get(key) ?? fb, update: async (key, value) => state.set(key, value) }, secrets: { get: async () => 'synthetic-test-token' } };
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
  if (storeRun) {
    // The open task runs a store skill: the real storeRunFor reads it from the saved task bindings.
    const runs = { 'task-store': `ski_${'a'.repeat(32)}@1` };
    context.globalState = { get: key => key === 'hps.store.runTasks.v1' ? runs : undefined, update: async () => {} };
    h.currentTaskStore = () => ({ getView: () => ({ activeTaskId: 'task-store', tasks: [] }) });
  }
  const f = { h, posts, calls, toasts };
  return f;
}

let seq = 0;
// With a task open, the webview stamps the open task on the message as it does on screen.
const send = f => f.h.handleMessage({ type: 'sendMessage', text: '페이지 만들어 줘', history: [], toolMode: 'auto', userMessageId: `u-${++seq}`, ...(f.h.currentTaskStore?.() ? { taskId: f.h.currentTaskStore().getView().activeTaskId } : {}) });
const errors = f => f.posts.filter(e => e.type === 'streamError');
const fail = stage => () => ({ ok: false, stage, reason: `synthetic ${stage} failure` });

test('test_tc_0886_download_failure_shows_one_resendable_notice_and_no_toast', { skip: !supported }, async () => {
  const f = fixture({ fetchResult: fail('download') });
  await send(f);
  assert.equal(f.calls.modal, 1); assert.equal(f.calls.fetch, 1);
  assert.deepEqual(f.toasts, [], 'no warning toast');
  const [error, ...rest] = errors(f);
  assert.equal(rest.length, 0, 'one notice');
  assert.ok(error.error.includes(NETWORK_LINE), error.error);
  assert.equal(error.retry, true);
  assert.equal(error.error.includes(SDK_MISSING_NOTICE), false, 'not the install notice');
  // 다시 보내기 asks the offer again
  await send(f);
  assert.equal(f.calls.modal, 2, 'the offer comes back on the resend');
});

test('test_tc_0887_verify_failure_says_checksum_mismatch_without_network_wording', { skip: !supported }, async () => {
  const f = fixture({ fetchResult: fail('verify') });
  await send(f);
  assert.deepEqual(f.toasts, []);
  const [error, ...rest] = errors(f);
  assert.equal(rest.length, 0);
  assert.ok(error.error.includes(VERIFY_LINE), error.error);
  assert.equal(error.error.includes('인터넷'), false);
  assert.equal(error.retry, true);
});

test('test_tc_0888_both_failure_notices_name_the_install_page_once_as_the_last_resort', { skip: !supported }, async () => {
  for (const stage of ['download', 'verify']) {
    const f = fixture({ fetchResult: fail(stage) });
    await send(f);
    const [error] = errors(f);
    assert.equal(count(error.error, SDK_INSTALL_PAGE), 1, stage);
    assert.ok(error.error.includes('계속 안 되면'), stage);
    assert.ok(error.error.indexOf('계속 안 되면') < error.error.indexOf(SDK_INSTALL_PAGE), stage);
    assert.ok(error.error.trimEnd().endsWith(SDK_INSTALL_PAGE) || error.error.indexOf(SDK_INSTALL_PAGE) > error.error.length - SDK_INSTALL_PAGE.length - 12, `${stage}: the page closes the notice`);
  }
});

test('test_tc_0889_declined_offer_keeps_the_install_notice_without_retry', { skip: !supported }, async () => {
  const f = fixture({ choice: '취소', fetchResult: fail('download') });
  await send(f);
  assert.equal(f.calls.fetch, 0);
  const [error, ...rest] = errors(f);
  assert.equal(rest.length, 0);
  assert.equal(error.error, SDK_MISSING_NOTICE);
  assert.equal(error.retry, false);
  assert.deepEqual(f.toasts, []);
});

test('test_tc_0889_no_offer_keeps_the_install_notice_without_retry', async () => {
  const f = fixture({ fetchResult: fail('download') });
  f.h.context.extension.packageJSON.version = 'dev'; // no release for this App version
  await send(f);
  assert.equal(f.calls.modal, 0); assert.equal(f.calls.fetch, 0);
  const [error] = errors(f);
  assert.equal(error.error, SDK_MISSING_NOTICE);
  assert.equal(error.retry, false);
});

test('test_tc_0890_stopping_during_the_download_shows_no_failure_and_no_toast', { skip: !supported }, async () => {
  const f = fixture({ fetchResult: (_args, fx) => { for (const ctrl of fx.h.activeStreams.values()) ctrl.abort(); return { ok: false, stage: 'download', reason: 'aborted' }; } });
  await send(f);
  assert.deepEqual(f.toasts, []);
  assert.equal(errors(f).some(e => e.error.includes(NETWORK_LINE) || e.error.includes(VERIFY_LINE)), false);
});

test('test_tc_0891_settings_reseed_failure_is_one_toast_with_the_same_cause', { skip: !supported }, async () => {
  for (const [stage, line] of [['download', NETWORK_LINE], ['verify', VERIFY_LINE]]) {
    const f = fixture({ fetchResult: fail(stage) });
    await f.h.doctorReseedSdk();
    assert.equal(f.toasts.length, 1, stage);
    assert.ok(f.toasts[0].includes(stage === 'verify' ? '확인값과 달라' : '인터넷 연결'), f.toasts[0]);
    assert.equal(errors(f).length, 0);
    void line;
  }
});

test('test_tc_0892_classroom_turn_continues_on_the_proxy_with_no_new_error_notice', { skip: !supported }, async () => {
  const f = fixture({ activity_kind: 'classroom', fetchResult: fail('download') });
  await send(f);
  assert.equal(f.calls.proxy, 1, 'the answer goes on');
  assert.equal(errors(f).length, 0);
});

test('test_tc_0886_classroom_web_search_turn_shows_the_download_cause_not_the_classroom_sdk_copy', { skip: !supported }, async () => {
  const f = fixture({ activity_kind: 'classroom', fetchResult: fail('download') });
  await f.h.handleMessage({ type: 'sendMessage', text: '검색해 줘', history: [], toolMode: 'web-search', userMessageId: `u-${++seq}` });
  assert.equal(f.calls.modal, 1); assert.equal(f.calls.fetch, 1); assert.equal(f.calls.proxy, 0);
  assert.deepEqual(f.toasts, [], 'no warning toast');
  const [error, ...rest] = errors(f);
  assert.equal(rest.length, 0, 'one notice');
  assert.ok(error.error.includes(NETWORK_LINE), error.error);
  assert.equal(count(error.error, SDK_INSTALL_PAGE), 1);
  assert.equal(error.retry, true);
});

test('test_tc_0887_classroom_web_search_turn_verify_failure_says_checksum_mismatch_only', { skip: !supported }, async () => {
  const f = fixture({ activity_kind: 'classroom', fetchResult: fail('verify') });
  await f.h.handleMessage({ type: 'sendMessage', text: '검색해 줘', history: [], toolMode: 'web-search', userMessageId: `u-${++seq}` });
  assert.deepEqual(f.toasts, []);
  const [error, ...rest] = errors(f);
  assert.equal(rest.length, 0);
  assert.ok(error.error.includes(VERIFY_LINE), error.error);
  assert.equal(error.error.includes('인터넷'), false);
  assert.equal(count(error.error, SDK_INSTALL_PAGE), 1);
  assert.equal(error.retry, true);
});

test('test_tc_0889_classroom_web_search_turn_declined_keeps_the_classroom_sdk_copy', { skip: !supported }, async () => {
  const f = fixture({ activity_kind: 'classroom', choice: '취소', fetchResult: fail('download') });
  await f.h.handleMessage({ type: 'sendMessage', text: '검색해 줘', history: [], toolMode: 'web-search', userMessageId: `u-${++seq}` });
  assert.equal(f.calls.fetch, 0);
  assert.deepEqual(f.toasts, []);
  const list = errors(f);
  assert.equal(list.length, 1);
  assert.equal(list[0].error.includes(NETWORK_LINE), false);
  assert.notEqual(list[0].retry, true);
});

// Scenario review:34114:REQ-0886:1
test('test_tc_0886_store_run_turn_download_failure_shows_one_resendable_notice_and_no_toast', { skip: !supported }, async () => {
  const f = fixture({ fetchResult: fail('download'), storeRun: true });
  await send(f);
  assert.equal(f.calls.modal, 1, JSON.stringify(f.posts).slice(0, 1500));assert.equal(f.calls.fetch, 1); assert.equal(f.calls.proxy, 0);
  assert.deepEqual(f.toasts, [], 'no warning toast');
  const list = errors(f);
  assert.equal(list.length, 1, 'one notice');
  assert.ok(list[0].error.includes(NETWORK_LINE), list[0].error);
  assert.equal(list[0].error.includes(STORE_RUN_NEEDS_SERVICE), false);
  assert.equal(count(list[0].error, SDK_INSTALL_PAGE), 1);
  assert.equal(list[0].retry, true);
});

// Scenario review:34114:REQ-0887:1
test('test_tc_0887_store_run_turn_verify_failure_says_checksum_mismatch_only', { skip: !supported }, async () => {
  const f = fixture({ fetchResult: fail('verify'), storeRun: true });
  await send(f);
  assert.equal(f.calls.fetch, 1); assert.equal(f.calls.proxy, 0);
  assert.deepEqual(f.toasts, []);
  const list = errors(f);
  assert.equal(list.length, 1);
  assert.ok(list[0].error.includes(VERIFY_LINE), list[0].error);
  assert.equal(list[0].error.includes('인터넷'), false);
  assert.equal(count(list[0].error, SDK_INSTALL_PAGE), 1);
  assert.equal(list[0].retry, true);
});

test('test_tc_0889_store_run_turn_declined_keeps_the_store_service_notice_without_retry', { skip: !supported }, async () => {
  const f = fixture({ choice: '취소', fetchResult: fail('download'), storeRun: true });
  await send(f);
  assert.equal(f.calls.fetch, 0); assert.equal(f.calls.proxy, 0);
  assert.deepEqual(f.toasts, []);
  const list = errors(f);
  assert.equal(list.length, 1);
  assert.ok(list[0].error.includes(STORE_RUN_NEEDS_SERVICE), list[0].error);
  assert.notEqual(list[0].retry, true);
});

test('test_tc_0890_store_run_turn_stopped_during_the_download_shows_no_failure_and_no_toast', { skip: !supported }, async () => {
  const f = fixture({ storeRun: true, fetchResult: (_args, fx) => { for (const ctrl of fx.h.activeStreams.values()) ctrl.abort(); return { ok: false, stage: 'download', reason: 'aborted' }; } });
  await send(f);
  assert.deepEqual(f.toasts, []);
  assert.equal(errors(f).some(e => e.error.includes(NETWORK_LINE) || e.error.includes(VERIFY_LINE)), false);
});

test('test_tc_0886_turn_waiting_on_a_download_already_running_shows_the_same_single_notice', { skip: !supported }, async () => {
  let release;
  const gate = new Promise(r => { release = r; });
  const f = fixture({ fetchResult: async () => { await gate; return { ok: false, stage: 'download', reason: 'synthetic' }; } });
  const reseed = f.h.doctorReseedSdk();
  while (f.calls.fetch === 0) await new Promise(r => setTimeout(r, 1));
  const turn = send(f);
  await new Promise(r => setTimeout(r, 20));
  release();
  await Promise.all([reseed, turn]);
  assert.equal(f.calls.fetch, 1, 'the turn waited instead of downloading again');
  assert.equal(f.toasts.length, 1, 'the toast belongs to the reseed that owns the download');
  const list = errors(f);
  assert.equal(list.length, 1, 'one notice');
  assert.ok(list[0].error.includes(NETWORK_LINE)); assert.equal(list[0].retry, true);
  assert.equal(list[0].error.includes(SDK_MISSING_NOTICE), false);
});
