// The actual provider's whole turn, from handleMessage, with scripted runtimes and no network. Used by the safety stop tests.
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { build } from 'esbuild';

const require = createRequire(import.meta.url), extension = fileURLToPath(new URL('../..', import.meta.url));
export const copy = value => JSON.parse(JSON.stringify(value));

const bundle = await build({ stdin: { contents: "export {ChatPanelProvider} from './src/chatPanelProvider'; export {ModerationBlockError} from './src/safetyNotice'; export {turnObservations, RecoveryWatch} from './src/classroomOps'; export {finishNoticeKind} from './src/finishNotice'; export {TaskWorkspaceStore} from './src/taskWorkspaceStore';", resolveDir: extension, loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false, logLevel: 'silent', plugins: [{ name: 'scripted-provider-runtime', setup(b) {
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

/** `failure`: one step or a list. A step gets the module and the runtime's arguments; it gives an error to throw, or the answer. */
export async function fixture({ activity_kind, route, failure, profile = {}, storeRoot, state = new Map(), confirm }) {
  const resolvedProfile = { ...copy(baseProfile), ...profile, activity_kind, coach_runtime: route };
  const posts = [], history = [], turns = [], ends = [];
  const queue = [failure].flat();
  const sent = [];
  const refuse = async args => {
    sent.push(JSON.stringify(args, (key, value) => typeof value === 'function' || key === 'signal' ? undefined : value));
    const end = (queue.length > 1 ? queue.shift() : queue[0])(module.exports, args);
    if (typeof end !== 'string') throw end;
    args.onDelta(end);
    return { finishReason: 'end_turn', toolUses: [], text: end };
  };
  const runtime = { sdk: refuse, proxy: refuse, fetchSeed: refuse };
  const values = { coachRuntime: route, proxyUrl: 'http://127.0.0.1:1/v1' };
  const vscode = { env: { appName: 'HypeProof Studio' }, ProgressLocation: { Notification: 15 },
    workspace: { getConfiguration: () => ({ get: (key, fallback) => values[key] ?? fallback }) },
    window: { createOutputChannel: () => ({ appendLine() {} }),
      showInformationMessage: async () => { return undefined; },
      showWarningMessage: async () => confirm,
      withProgress: async (_o, task) => task({ report() {} }) },
    Uri: { file: fsPath => ({ fsPath }) } };
  const module = { exports: {} };
  vm.runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, require: id => id === 'vscode' ? vscode : require(id), runtime, console,
    process: { ...process, env: { PATH: process.env.PATH } },
    Buffer, URL, TextEncoder, TextDecoder, AbortController, AbortSignal, DOMException, crypto: globalThis.crypto, setTimeout, clearTimeout,
    fetch: async () => { throw new Error('Network is forbidden in this test'); } });
  const { ChatPanelProvider } = module.exports;
  const h = Object.create(ChatPanelProvider.prototype);
  const context = { extension: { packageJSON: { version: '1.2.3' } }, workspaceState: { get: (key, fb) => state.get(key) ?? fb, update: async (key, value) => state.set(key, value) }, globalState: { get: (key, fb) => state.get('global.' + key) ?? fb, update: async (key, value) => state.set('global.' + key, value) }, secrets: { get: async () => 'synthetic-test-token' } };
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
  // The actual save and read paths: a class seat keeps its conversation in workspaceState, a personal seat in the task store.
  if (storeRoot) {
    delete h.getHistory; delete h.appendHistory;
    if (activity_kind !== 'classroom') {
      const store = new module.exports.TaskWorkspaceStore(storeRoot, 'scope-a');
      await store.initialize();
      h.currentTaskStore = () => store;
    }
  }
  return { h, posts, turns, ends, sent, state, M: module.exports };
}
export const SENTENCE = '이 이야기는 여기서 함께 다룰 수 없어요.';
export const stops = {
  'agent-sdk': tag => () => Object.assign(new Error(`Claude Code returned an error result: API Error: 400 ${SENTENCE} [hps:moderation_${tag}]`), { status: 400 }),
  proxy: tag => M => new M.ModerationBlockError({ message: SENTENCE, category: tag === 'help' ? 'self_harm' : 'graphic_violence' }, 'rid-1'),
};
export const technical = () => Object.assign(new Error('Claude Code returned an error result: API Error: 500 broken'), { status: 500 });
