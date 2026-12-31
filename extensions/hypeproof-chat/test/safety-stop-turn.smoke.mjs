// REQ-CGP-LEARN-13 — a whole host turn that ends in a safety stop is not reported as a fault: nothing goes to the
// class board (a leader would restart a computer that works) and no "not finished" notice appears while the chat is
// hidden. Starts at handleMessage on the actual provider; only the runtimes are scripted. Every case has a real error as its control.
//   node --experimental-strip-types test/safety-stop-turn.smoke.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { build } from 'esbuild';

const require = createRequire(import.meta.url), extension = fileURLToPath(new URL('..', import.meta.url));
const copy = value => JSON.parse(JSON.stringify(value));

const bundle = await build({ stdin: { contents: "export {ChatPanelProvider} from './src/chatPanelProvider'; export {ModerationBlockError} from './src/safetyNotice'; export {turnObservations, RecoveryWatch} from './src/classroomOps'; export {finishNoticeKind} from './src/finishNotice';", resolveDir: extension, loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false, logLevel: 'silent', plugins: [{ name: 'scripted-provider-runtime', setup(b) {
  b.onResolve({ filter: /^\.\/sdkCoach$/ }, args => args.importer.endsWith('/chatPanelProvider.ts') ? { path: 'sdk', namespace: 'runtime' } : undefined);
  b.onResolve({ filter: /^\.\/proxyClient$/ }, args => args.importer.endsWith('/chatPanelProvider.ts') ? { path: 'proxy', namespace: 'runtime' } : undefined);
  b.onResolve({ filter: /^\.\/sdkSeedFetch$/ }, args => args.importer.endsWith('/chatPanelProvider.ts') ? { path: 'fetch', namespace: 'runtime' } : undefined);
  b.onLoad({ filter: /.*/, namespace: 'runtime' }, args => ({ loader: 'ts', resolveDir: extension, contents: args.path === 'sdk'
    ? `export * from ${JSON.stringify(path.join(extension, 'src/sdkCoach.ts'))}; export const runSdkCoach=(args)=>globalThis.runtime.sdk(args); export const resolveSdkBinaryForHost=()=>({available:false,reason:'none'});`
    : args.path === 'fetch'
      ? 'export const fetchSdkSeed=(args)=>globalThis.runtime.fetchSeed(args);'
      : `export * from ${JSON.stringify(path.join(extension, 'src/proxyClient.ts'))}; export const proxyChat=(args)=>globalThis.runtime.proxy(args);` }));
} }] });

const baseProfile = { profile_id: 'test', safety_help_lines: true, tools: { web_search: true }, sdk_tools: { read: true, write: true, browser: true }, ux: { coach: { naming_mode: 'fixed', fallback_name: '코치' } } };

function fixture({ activity_kind, route, failure }) {
  const resolvedProfile = { ...copy(baseProfile), activity_kind, coach_runtime: route };
  const posts = [], history = [], turns = [], ends = [];
  const queue = [failure].flat();
  const refuse = async () => { throw (queue.length > 1 ? queue.shift() : queue[0])(module.exports); };
  const runtime = { sdk: refuse, proxy: refuse, fetchSeed: refuse };
  const values = { coachRuntime: route, proxyUrl: 'http://127.0.0.1:1/v1' };
  const vscode = { env: { appName: 'HypeProof Studio' }, ProgressLocation: { Notification: 15 },
    workspace: { getConfiguration: () => ({ get: (key, fallback) => values[key] ?? fallback }) },
    window: { createOutputChannel: () => ({ appendLine() {} }),
      showInformationMessage: async () => { return undefined; },
      showWarningMessage: async text => {  },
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
  h.opsObserver = { turnResult: t => turns.push(copy(t)) };
  h.finishNotice = { release() {}, turnEnded: input => { ends.push(copy(input)); } };
  return { h, posts, turns, ends, M: module.exports };
}
let seq = 0;
async function run(options) {
  const f = fixture(options);
  await f.h.handleMessage({ type: 'sendMessage', text: '페이지 만들어 줘', history: [], toolMode: 'auto', userMessageId: `u-${++seq}` });
  assert.equal(f.turns.length, 1, 'the turn ended once'); assert.equal(f.ends.length, 1);
  return f;
}
const SENTENCE = '이 이야기는 여기서 함께 다룰 수 없어요.';
const stops = {
  'agent-sdk': tag => () => Object.assign(new Error(`Claude Code returned an error result: API Error: 400 ${SENTENCE} [hps:moderation_${tag}]`), { status: 400 }),
  proxy: tag => M => new M.ModerationBlockError({ message: SENTENCE, category: tag === 'help' ? 'self_harm' : 'graphic_violence' }, 'rid-1'),
};
const technical = () => Object.assign(new Error('Claude Code returned an error result: API Error: 500 broken'), { status: 500 });

for (const route of ['agent-sdk', 'proxy']) {
  test(`${route}: a safety stop reports nothing to the class board; a real error does`, async () => {
    for (const tag of ['help', 'block']) {
      const f = await run({ activity_kind: 'classroom', route, failure: stops[route](tag) });
      assert.ok(f.posts.some(p => p.type === 'streamError' && p.safetyNotice), 'the notice is shown');
      assert.deepEqual(copy(f.M.turnObservations(f.turns[0])), [], `${tag}: no fault`);
      assert.ok(!/moderation|safety|self_harm/.test(JSON.stringify({ ...f.turns[0], errorKind: undefined })), 'and not its kind');
      const watch = new f.M.RecoveryWatch(); watch.arm('cmd-1', 1);
      assert.equal(watch.onTurn(f.turns[0], 1), null, 'a restart is not called failed because of it');
    }
    const f = await run({ activity_kind: 'classroom', route, failure: technical });
    const seen = copy(f.M.turnObservations(f.turns[0]));
    assert.ok(seen.some(o => o.kind === 'error' && o.payload.blocking === true), 'control: a real error is a blocking fault');
  });
  test(`${route}: a real fault after two safety stops still reaches the class board`, async () => {
    const stop = stops[route]('help'), f = fixture({ activity_kind: 'classroom', route, failure: [stop, stop, technical] });
    for (let n = 1; n <= 3; n++) await f.h.handleMessage({ type: 'sendMessage', text: '페이지 만들어 줘', history: [], toolMode: 'auto', userMessageId: `u-${++seq}` });
    const seen = f.turns.map(t => copy(f.M.turnObservations(t)));
    assert.deepEqual(seen.slice(0, 2), [[], []], 'the stops report nothing');
    assert.ok(seen[2].some(o => o.kind === 'error' && o.payload.blocking === true), 'the fault does');
  });
  test(`${route}: a safety stop raises no notice while the chat is hidden; a real error does`, async () => {
    for (const tag of ['help', 'block']) {
      const f = await run({ activity_kind: 'personal', route, failure: stops[route](tag) });
      assert.equal(f.M.finishNoticeKind({ ...f.ends[0], chatVisible: false }), null, tag);
    }
    const f = await run({ activity_kind: 'personal', route, failure: technical });
    assert.equal(f.M.finishNoticeKind({ ...f.ends[0], chatVisible: false }), 'error', 'control');
  });
}
