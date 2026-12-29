// I-20261228-09f524 — the "글이 너무 길어서 N개 조각으로 나누어 보냈어요" notice reaches the student
// through the chat panel's notice path (a tool line), never through the answer stream.
// Starts at handleMessage on the real provider with the real proxyChat; only fetch is scripted.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { CHAT_REQUEST_LIMIT_BYTES } from '../src/chatRequestSize.ts';

const require = createRequire(import.meta.url), extension = fileURLToPath(new URL('..', import.meta.url));
const copy = (value) => JSON.parse(JSON.stringify(value));
const bytes = (s) => new TextEncoder().encode(s).length;
const NOTICE = /글이 너무 길어서 \d+개 조각으로/;

const bundle = await build({ stdin: { contents: "export {ChatPanelProvider} from './src/chatPanelProvider';", resolveDir: extension, loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false, logLevel: 'silent' });

const sse = (text) => new Response(new ReadableStream({ start(c) {
  const e = new TextEncoder();
  c.enqueue(e.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: 'stop' }] })}\n\n`));
  c.enqueue(e.encode('data: [DONE]\n\n'));
  c.close();
} }), { headers: { 'content-type': 'text/event-stream' } });

function fixture() {
  const profile = { profile_id: 'adult-test', activity_kind: 'trial', tools: {}, ux: { coach: { naming_mode: 'fixed', fallback_name: '코치' } } };
  const posts = [], history = [], raw = [];
  const values = { coachRuntime: 'proxy', proxyUrl: 'http://127.0.0.1:1/v1' };
  const vscode = { env: { appName: 'HypeProof Studio' }, ProgressLocation: { Notification: 15 },
    workspace: { getConfiguration: () => ({ get: (key, fallback) => values[key] ?? fallback }) },
    window: { createOutputChannel: () => ({ appendLine() {} }), showInformationMessage: async () => undefined, showWarningMessage: async () => undefined, withProgress: async (_o, task) => task({ report() {} }) },
    Uri: { file: (fsPath) => ({ fsPath }) } };
  const fakeFetch = async (_url, init) => { raw.push(init.body); return sse('코치 답변'); };
  const module = { exports: {} };
  vm.runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, require: (id) => id === 'vscode' ? vscode : require(id), console,
    process: { ...process, env: { PATH: process.env.PATH } },
    Buffer, URL, TextEncoder, TextDecoder, AbortController, AbortSignal, DOMException, Response, ReadableStream, Headers, crypto: globalThis.crypto, setTimeout, clearTimeout, fetch: fakeFetch });
  const { ChatPanelProvider } = module.exports;
  const h = Object.create(ChatPanelProvider.prototype), state = new Map();
  const context = { extension: { packageJSON: { version: '1.2.3' } }, workspaceState: { get: (key, fb) => state.get(key) ?? fb, update: async (key, value) => state.set(key, value) }, secrets: { get: async () => 'aaa.bbb' } };
  Object.assign(h, { context, nativeHistoryScope: 'task-a', pendingSends: 0, activeStreams: new Map(), delegationControls: new Map(), turnTimelines: new Map(), turnRequests: new Map(),
    _instructorMode: { isInstructor: false, onTurnSuccess() {}, async revertModelOnTurnError() {} }, cachedProfile: profile,
    getHistory: () => history, appendHistory: async (items) => { for (const item of items) history.push(copy(item)); },
    post: async (event) => posts.push(copy(event)), postConfig: async () => {}, getCoach: () => ({ name: '코치', personality: '', configured: true }),
    ensureProfile: async () => profile, loadAccess: async () => {}, accessState: undefined,
    pullQuestResultFromPreview: async () => {}, elementQueue: { take: () => undefined }, verifySession: { running: false, takeCoachContext: () => null, endTurn() {} },
    isCurriculumRuntimeEnabled: () => false, takeProjectSwitchBrief: async () => null, isLearningWikiEnabled: () => false,
    prepareObservation: async () => null, crBlobSinkFor: () => undefined, savePastedImages: async () => ({ note: '' }), commitAttachedImages: () => '',
    resolveCoachCwd: () => undefined, crSdkResults: { reset() {}, onToolUse() {}, onToolResult() {} }, liveServer: { currentUrl: () => undefined },
    buildBrowserMcpHost: () => ({}), saveAgentMdIfPresent: async () => {}, observationWrites: Promise.resolve(), sitePublisher: () => ({ available: () => false }),
  });
  return { h, posts, history, raw };
}

let seq = 0;
const send = (f, text) => f.h.handleMessage({ type: 'sendMessage', text, history: [], toolMode: 'auto', userMessageId: `u-${++seq}` });
const notices = (f) => f.posts.filter((p) => p.type === 'toolLog' && NOTICE.test(p.label ?? ''));
const streamed = (f) => f.posts.filter((p) => p.type === 'streamChunk').map((p) => p.delta).join('');

// TC-1432
test('test_tc_1432_split_notice_is_not_in_the_saved_answer_or_the_next_request', async () => {
  const f = fixture();
  await send(f, 'a'.repeat(CHAT_REQUEST_LIMIT_BYTES + 5000));
  assert.ok(f.raw.length >= 2, 'the long message went out in parts');
  assert.equal(notices(f).length, 1, 'the student sees the notice once');
  assert.equal(streamed(f), '코치 답변', 'the answer stream holds only the coach answer');
  const saved = f.history.filter((m) => m.role === 'assistant');
  assert.equal(saved.length, 1);
  assert.equal(saved[0].content, '코치 답변');
  assert.ok(!NOTICE.test(JSON.stringify(f.history)), 'no saved item carries the notice');
  const before = f.raw.length;
  await send(f, '고마워요');
  const next = f.raw.slice(before);
  assert.ok(next.length >= 1);
  for (const body of next) assert.ok(!NOTICE.test(JSON.parse(body).messages.map((m) => m.content).join('\n')), 'the next request does not carry the notice');
});

// TC-1433
test('test_tc_1433_notice_shows_once_over_the_limit_and_not_at_exactly_the_limit', async () => {
  // How many bytes the request has around the text, found with a one-byte message.
  const probe = fixture();
  await send(probe, 'a');
  const overhead = bytes(probe.raw[0]) - 1;
  const exact = fixture();
  await send(exact, 'a'.repeat(CHAT_REQUEST_LIMIT_BYTES - overhead));
  assert.equal(exact.raw.length, 1, 'exactly the limit is one request');
  assert.equal(bytes(exact.raw[0]), CHAT_REQUEST_LIMIT_BYTES);
  assert.equal(notices(exact).length, 0, 'no notice at exactly the limit');
  const over = fixture();
  await send(over, 'a'.repeat(CHAT_REQUEST_LIMIT_BYTES - overhead + 1));
  assert.equal(over.raw.length, 2, 'one byte more is two requests');
  assert.equal(notices(over).length, 1, 'the notice is shown once');
  assert.match(notices(over)[0].label, /2개 조각/);
});
