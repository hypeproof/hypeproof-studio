// UX W1 — the coach's reply streams as it is written (REQ-0397..REQ-0402).
// Fixture source: hand-written in the exact shape of the SDK's SDKPartialAssistantMessage
// (`{type:'stream_event', event: <Anthropic RawMessageStreamEvent>, parent_tool_use_id, uuid, session_id}`);
// no captured stream exists in this repository.
import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { buildSdkQueryOptions, profileToAgentOptions } from '../src/sdkCoachHelpers.ts';
import { PublishReadGate } from '../src/publishReadGate.ts';

let dir, runSdkCoach;
test.before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'partial-sdk-'));
  const out = join(dir, 'sdk.cjs');
  await build({
    entryPoints: [fileURLToPath(new URL('../src/sdkCoach.ts', import.meta.url))],
    outfile: out, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent',
    external: ['@anthropic-ai/claude-agent-sdk', 'zod'],
    plugins: [{ name: 'vscode-stub', setup(b) {
      b.onResolve({ filter: /^vscode$/ }, () => ({ path: 'vscode', namespace: 'stub' }));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'module.exports={window:{},workspace:{},Uri:{file:(p)=>({fsPath:p})}};', loader: 'js' }));
    } }],
  });
  ({ runSdkCoach } = createRequire(import.meta.url)(out));
});
test.after(async () => rm(dir, { recursive: true, force: true }));

const partial = (event) => ({ type: 'stream_event', event, parent_tool_use_id: null, uuid: 'u', session_id: 's' });
const blockStart = (index, content_block) => partial({ type: 'content_block_start', index, content_block });
const textDelta = (text, index = 0) => partial({ type: 'content_block_delta', index, delta: { type: 'text_delta', text } });
const jsonDelta = (partial_json, index = 1) => partial({ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json } });
const blockStop = (index = 0) => partial({ type: 'content_block_stop', index });
const assistant = (...content) => ({ type: 'assistant', message: { model: 'synthetic', content }, parent_tool_use_id: null, uuid: 'a', session_id: 's' });
const done = { type: 'result', subtype: 'success', is_error: false };

async function turn(events, extra = {}) {
  const log = [];
  let options;
  const sdk = { query: ({ options: o }) => { options = o; return (async function* () { for (const e of events) { if (typeof e === 'function') await e(o, log); else yield e; } })(); } };
  const end = await runSdkCoach({
    sdk, binaryResolution: { available: true, reasons: [] }, gatewayUrl: 'http://127.0.0.1:1/v1', token: 'synthetic', model: 'synthetic',
    profile: {}, systemPrompt: '', history: [], userText: 'synthetic', signal: new AbortController().signal, stallTimeoutMs: 0,
    onDelta: (d) => log.push(['chunk', d]),
    onActivity: (a) => log.push(['activity', a.kind, a.name ?? a.id]),
    requestApproval: async () => { log.push(['approval']); return true; },
    ...extra,
  });
  return { end, log, options };
}
const chunks = (log) => log.filter((l) => l[0] === 'chunk').map((l) => l[1]);

// The real send path: ChatPanelProvider.handleMessage({type:'sendMessage'}) → the real runSdkCoach with a scripted SDK
// query() → the posts the webview receives and the history the task keeps. Only the SDK module and VS Code are stubbed.
const require = createRequire(import.meta.url), extension = fileURLToPath(new URL('..', import.meta.url));
let providerBundle;
async function providerTurn(events, text = '인사해줘') {
  providerBundle ??= (await build({ stdin: { contents: "export {ChatPanelProvider} from './src/chatPanelProvider'; export {runSdkCoach} from './src/sdkCoach';", resolveDir: extension, loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false, logLevel: 'silent', plugins: [{ name: 'scripted-provider-runtime', setup(b) {
    b.onResolve({ filter: /^\.\/sdkCoach$/ }, (args) => args.importer.endsWith('/chatPanelProvider.ts') ? { path: 'sdk', namespace: 'runtime' } : undefined);
    b.onLoad({ filter: /.*/, namespace: 'runtime' }, () => ({ loader: 'ts', resolveDir: extension, contents: `export * from ${JSON.stringify(join(extension, 'src/sdkCoach.ts'))}; export const runSdkCoach=(args)=>globalThis.runtime.sdk(args);` }));
  } }] })).outputFiles[0].text;
  const posts = [], history = [], copy = (v) => JSON.parse(JSON.stringify(v));
  const profile = { profile_id: 'adult-test', tools: {}, coach_runtime: 'agent-sdk', sdk_tools: { read: true }, ux: { coach: { naming_mode: 'fixed', fallback_name: '코치' } } };
  const values = { coachRuntime: 'agent-sdk', proxyUrl: 'http://127.0.0.1:1/v1' };
  const vscode = { env: { appName: 'HypeProof Studio' }, workspace: { getConfiguration: () => ({ get: (key, fallback) => values[key] ?? fallback }) }, window: { createOutputChannel: () => ({ appendLine() {} }) }, Uri: { file: (fsPath) => ({ fsPath }) } };
  const sdk = { tool: (name, description, inputSchema, handler) => ({ name, description, inputSchema, handler }), createSdkMcpServer: (o) => o, query: () => (async function* () { for (const e of events) yield e; })() };
  const runtime = {};
  const module = { exports: {} };
  vm.runInNewContext(providerBundle, { module, exports: module.exports, require: (id) => id === 'vscode' ? vscode : require(id), runtime, console,
    process: { ...process, env: { PATH: process.env.PATH, APPDATA: dir } },
    Buffer, URL, TextEncoder, TextDecoder, AbortController, AbortSignal, DOMException, crypto: globalThis.crypto, setTimeout, clearTimeout,
    fetch: async () => { throw new Error('Network is forbidden in this test'); },
  });
  const { ChatPanelProvider, runSdkCoach: realRunSdkCoach } = module.exports;
  runtime.sdk = (args) => realRunSdkCoach({ ...args, sdk, binaryResolution: { available: true, reasons: [] }, stallTimeoutMs: 0 });
  const h = Object.create(ChatPanelProvider.prototype), state = new Map();
  const context = { workspaceState: { get: (key, fallback) => state.get(key) ?? fallback, update: async (key, value) => state.set(key, value) }, secrets: { get: async () => 'synthetic-test-token' }, globalState: { get: (key, fallback) => fallback, update: async () => {} } };
  Object.assign(h, { context, nativeHistoryScope: 'task-a', pendingSends: 0, activeStreams: new Map(), delegationControls: new Map(), turnTimelines: new Map(), turnRequests: new Map(),
    _instructorMode: { isInstructor: false, onTurnSuccess() {}, async revertModelOnTurnError() {} }, cachedProfile: profile,
    getHistory: () => history, appendHistory: async (items) => { for (const item of items) { const i = history.findIndex((p) => p.id === item.id); if (i < 0) history.push(copy(item)); else history[i] = copy(item); } },
    post: async (event) => posts.push(copy(event)), postConfig: async () => {}, getCoach: () => ({ name: '코치', personality: '', configured: true }),
    ensureProfile: async () => profile, loadAccess: async () => {}, accessState: undefined,
    pullQuestResultFromPreview: async () => {}, elementQueue: { take: () => undefined }, verifySession: { running: false, takeCoachContext: () => null, endTurn() {} },
    isCurriculumRuntimeEnabled: () => false, takeProjectSwitchBrief: async () => null, isLearningWikiEnabled: () => false,
    prepareObservation: async () => null, crBlobSinkFor: () => undefined, savePastedImages: async () => ({ note: '' }), commitAttachedImages: () => '',
    resolveCoachCwd: () => undefined, crSdkResults: { reset() {}, onToolUse() {}, onToolResult() {} }, liveServer: { currentUrl: () => undefined },
    buildBrowserMcpHost: () => ({}), saveAgentMdIfPresent: async () => {}, observationWrites: Promise.resolve(), sitePublisher: () => ({ available: () => false }),
    funnel: { emit() {}, setTarget() {}, active: false }, turnWriteTrackers: new Map(), publishReadGate: new PublishReadGate(),
  });
  await h.handleMessage({ type: 'sendMessage', text, history: [], toolMode: 'auto', userMessageId: 'partial-user' });
  const streamId = posts.find((p) => p.type === 'streamStart')?.streamId;
  return { posts, history, streamId };
}

// TC-0445
test('test_tc_0445_query_options_turn_on_partial_messages', () => {
  const agent = profileToAgentOptions({}, { model: 'synthetic', systemPrompt: '' });
  const options = buildSdkQueryOptions(agent, { proxyUrl: 'http://127.0.0.1:1/v1', token: 't', baseEnv: {} });
  assert.equal(options.includePartialMessages, true);
});

// TC-0446
test('test_tc_0446_only_text_deltas_become_stream_chunks', async () => {
  const { log } = await turn([
    textDelta('He'), jsonDelta('{"a":'), textDelta('llo'), jsonDelta('1}'), textDelta(''), done,
  ]);
  assert.deepEqual(chunks(log), ['He', 'llo']);
});

// TC-0447
test('test_tc_0447_partial_message_fixture_posts_two_chunks_before_the_end', async () => {
  const { log } = await turn([
    blockStart(0, { type: 'text', text: '' }), textDelta('안녕'), textDelta('하세요'), blockStop(),
    assistant({ type: 'text', text: '안녕하세요' }), done,
  ]);
  assert.ok(chunks(log).length >= 2, `chunks: ${JSON.stringify(chunks(log))}`);
  // What the webview receives on a real send: two streamChunk posts for this turn, both before its streamEnd.
  const { posts, streamId } = await providerTurn([
    blockStart(0, { type: 'text', text: '' }), textDelta('안녕'), textDelta('하세요'), blockStop(),
    assistant({ type: 'text', text: '안녕하세요' }), done,
  ]);
  assert.ok(streamId, 'the turn announced its stream');
  assert.equal(posts.some((p) => p.type === 'streamError'), false, JSON.stringify(posts.filter((p) => p.type === 'streamError')));
  const ends = posts.flatMap((p, i) => p.type === 'streamEnd' && p.streamId === streamId ? [i] : []);
  assert.equal(ends.length, 1, 'one streamEnd for the turn');
  assert.equal(posts[ends[0]].failed, undefined, 'the turn ended successfully');
  const chunkAt = posts.flatMap((p, i) => p.type === 'streamChunk' && p.streamId === streamId ? [i] : []);
  assert.deepEqual(chunkAt.map((i) => posts[i].delta), ['안녕', '하세요'], 'one streamChunk per text delta, no repeat from the finished message');
  assert.ok(chunkAt.every((i) => i < ends[0]), 'every streamChunk is posted before streamEnd');
});

// TC-0449
test('test_tc_0449_final_text_equals_the_joined_chunks_without_duplicates', async () => {
  const { log } = await turn([textDelta('He'), textDelta('llo'), assistant({ type: 'text', text: 'Hello' }), done]);
  assert.equal(chunks(log).join(''), 'Hello');
  // A second block in a later message still arrives once, after the streamed one.
  const two = await turn([
    textDelta('He'), textDelta('llo'), assistant({ type: 'text', text: 'Hello' }),
    assistant({ type: 'text', text: ' world' }), done,
  ]);
  assert.equal(chunks(two.log).join(''), 'Hello world');
  // Nothing streamed (older SDK path): the finished message is still shown whole.
  const whole = await turn([assistant({ type: 'text', text: 'Hello' }), done]);
  assert.deepEqual(chunks(whole.log), ['Hello']);
  // The real send: the final message the task keeps is 'Hello', equal to the posted chunks joined, and the turn ends.
  const { posts, history, streamId } = await providerTurn([textDelta('He'), textDelta('llo'), assistant({ type: 'text', text: 'Hello' }), done]);
  assert.equal(posts.some((p) => p.type === 'streamError'), false, JSON.stringify(posts.filter((p) => p.type === 'streamError')));
  const posted = posts.filter((p) => p.type === 'streamChunk' && p.streamId === streamId).map((p) => p.delta);
  assert.deepEqual(posted, ['He', 'llo']);
  const finals = history.filter((m) => m.role === 'assistant');
  assert.equal(finals.length, 1, `one final assistant message: ${JSON.stringify(finals)}`);
  assert.equal(finals[0].content, 'Hello', 'final message is the whole reply, not doubled or cut');
  assert.equal(finals[0].content, posted.join(''), 'final message equals the joined streamChunk deltas');
  const endAt = posts.findIndex((p) => p.type === 'streamEnd' && p.streamId === streamId);
  assert.ok(endAt > posts.findLastIndex((p) => p.type === 'streamChunk'), 'streamEnd closes the reply after its last chunk');
});

// TC-0450
test('test_tc_0450_tool_calls_and_approvals_keep_their_order_with_partial_messages', async () => {
  const input = { file_path: join(dir, 'a.txt'), content: 'x' };
  const askTool = async (o, log) => {
    const verdict = await o.canUseTool('Write', input, { signal: new AbortController().signal, toolUseID: 't1' });
    log.push(['verdict', verdict.behavior]);
  };
  const script = (withPartials) => [
    ...(withPartials ? [textDelta('먼저 '), textDelta('저장할게요.'), blockStop(0), blockStart(1, { type: 'tool_use', id: 't1', name: 'Write', input: {} }), jsonDelta('{"file_path":'), jsonDelta('"a"}', 1), blockStop(1)] : []),
    assistant({ type: 'text', text: '먼저 저장할게요.' }),
    assistant({ type: 'tool_use', id: 't1', name: 'Write', input }),
    askTool,
    done,
  ];
  const profile = { sdk_tools: { read: true, write: true } };
  const base = await turn(script(false), { profile, cwd: dir });
  const withPartials = await turn(script(true), { profile, cwd: dir });
  const nonText = (log) => log.filter((l) => l[0] !== 'chunk');
  // The tool call, then the approval modal, then its recorded decision, then the verdict the SDK gets — in this order.
  const expected = [['activity', 'tool_use', 'Write'], ['approval'], ['activity', 'approval', 'Write'], ['verdict', 'allow']];
  assert.deepEqual(nonText(base.log), expected, 'without partial messages');
  assert.deepEqual(nonText(withPartials.log), expected, 'with partial messages');
  // The streamed text is shown before the tool call starts, as the finished text message was before.
  const firstTool = withPartials.log.findIndex((l) => l[0] === 'activity' && l[1] === 'tool_use');
  assert.ok(withPartials.log.findLastIndex((l) => l[0] === 'chunk') < firstTool, JSON.stringify(withPartials.log));
  assert.ok(base.log.findLastIndex((l) => l[0] === 'chunk') < base.log.findIndex((l) => l[0] === 'activity' && l[1] === 'tool_use'), JSON.stringify(base.log));
  assert.equal(chunks(withPartials.log).join(''), '먼저 저장할게요.');
  assert.ok(!chunks(withPartials.log).join('').includes('file_path'), 'tool input never reaches the reply text');
});
