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
import { buildSdkQueryOptions, profileToAgentOptions } from '../src/sdkCoachHelpers.ts';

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
  assert.deepEqual(nonText(withPartials.log), nonText(base.log));
  assert.ok(nonText(withPartials.log).some((l) => l[0] === 'approval'), 'the approval was asked');
  assert.equal(chunks(withPartials.log).join(''), '먼저 저장할게요.');
  assert.ok(!chunks(withPartials.log).join('').includes('file_path'), 'tool input never reaches the reply text');
});
