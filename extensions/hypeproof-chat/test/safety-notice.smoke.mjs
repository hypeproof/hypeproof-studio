// REQ-CGP-LEARN-13 / DES-CGP-LEARN-13 — the learner side of a safety block.
//   1. src/safetyNotice.ts: reading the Service's moderation_block (both route shapes), hostile text,
//      and the help-line gate (self_harm AND profile.safety_help_lines === true).
//   2. proxyChat against a local synthetic Service: a 400 moderation_block throws ModerationBlockError,
//      any other 400 stays the generic transport error.
//   3. ChatPanelProvider.handleSendError: one calm streamError carrying safetyNotice, no retry, no VS Code
//      notification (no sound), for the proxy error and the agent-sdk CLI error alike.
// No model, no production Service, no VS Code window.
//   node --experimental-strip-types test/safety-notice.smoke.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import vm from 'node:vm';
import test from 'node:test';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const shown = [];
const notify = (kind) => (...args) => { shown.push([kind, ...args]); return Promise.resolve(undefined); };
const vscode = {
  commands: { executeCommand: async () => {} },
  workspace: { getConfiguration: () => ({ get: (_key, fallback) => fallback }) },
  window: { showErrorMessage: notify('error'), showWarningMessage: notify('warning'), showInformationMessage: notify('info') },
  Uri: { file: (p) => ({ fsPath: p }) },
};

// Automatic problem signals (REQ-H10) the host tried to send; none leaves this test.
const signals = [];
let M;
test.before(async () => {
  const bundle = await build({
    stdin: {
      contents: [
        "export {ChatPanelProvider} from './src/chatPanelProvider';",
        "export {proxyChat, ProxyTransportError} from './src/proxyClient';",
        "export * from './src/safetyNotice';",
        "export {ProblemTracker} from './src/problemReport';",
      ].join(''),
      resolveDir: new URL('..', import.meta.url).pathname,
    },
    bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent',
    external: ['vscode', '@anthropic-ai/claude-agent-sdk', 'zod'],
    plugins: [{
      name: 'unrelated-host-dependency-stubs',
      setup(b) {
        b.onResolve({ filter: /^@hypeproof\/measurement\/adapters$/ }, () => ({ path: 'measurement-adapters', namespace: 'stub' }));
        b.onResolve({ filter: /^qrcode-generator$/ }, () => ({ path: 'qrcode-generator', namespace: 'stub' }));
        b.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({
          contents: args.path === 'qrcode-generator'
            ? 'export default function(){throw new Error("QR path is outside this test")}'
            : 'export class FileRecordStorage {}export const LOCAL_RECORD_DIR = "unused";export const recentLocalSessions = () => [];export const parseLocalTranscriptFile = () => null;export const parseLocalTranscript = () => null;export const manualInterpretation = () => null;',
          loader: 'js',
        }));
      },
    }],
  });
  const module = { exports: {} };
  vm.runInNewContext(bundle.outputFiles[0].text, {
    module, exports: module.exports, require: (id) => id === 'vscode' ? vscode : require(id),
    process, console, URL, Buffer, fetch: (url, init) => { if (!String(url).endsWith('/problems/auto')) return fetch(url, init); signals.push(JSON.parse(init.body)); return Promise.resolve({ status: 204 }); }, crypto: globalThis.crypto, AbortController, AbortSignal, DOMException,
    TextEncoder, TextDecoder, setTimeout, clearTimeout,
  });
  M = module.exports;
});

/** Values from the bundle live in another realm; compare them as plain data. */
const plain = (x) => (x === null || x === undefined ? x : JSON.parse(JSON.stringify(x)));
const SERVICE_SENTENCE = '앗, 이 이야기는 우리 워크숍에서 함께 다룰 수 없는 내용이에요. 대신 만들고 싶은 게임이나 궁금한 것을 물어봐 줄래요? 걱정되는 일이나 도움이 필요한 일이 있으면 옆에 계신 선생님께 꼭 이야기해 주세요.';
const TEACHER = '지금 옆에 있는 선생님께 이야기해 주세요. 말하기 어려우면 이 화면을 보여 줘도 돼요.';
const ADULT = '지금 가까운 어른께 이야기해 주세요. 말하기 어려우면 이 화면을 보여 줘도 돼요.';
const chatBody = (category, message = SERVICE_SENTENCE) => JSON.stringify({ error: { message, type: 'moderation_block', ...(category === undefined ? {} : { category }), request_id: 'req-1' } });
const messagesBody = JSON.stringify({ type: 'error', error: { type: 'moderation_block', message: SERVICE_SENTENCE }, request_id: 'req-2' });
// The Service's current /v1/messages block (moderation-block-category, CGP-LEARN-R-013): error.category is named.
const messagesBodyNamed = (category) => JSON.stringify({ type: 'error', error: { type: 'moderation_block', message: SERVICE_SENTENCE, category }, request_id: 'req-3' });

test('parseModerationBlock reads both Service shapes and nothing else', () => {
  assert.deepEqual(plain(M.parseModerationBlock(400, chatBody('self_harm'))), { message: SERVICE_SENTENCE, category: 'self_harm' });
  assert.deepEqual(plain(M.parseModerationBlock(400, messagesBody)), { message: SERVICE_SENTENCE });
  // Negative controls: other statuses, other types, malformed bodies.
  for (const [status, body] of [
    [401, chatBody('self_harm')], [403, chatBody('self_harm')], [200, chatBody('self_harm')], [undefined, chatBody('self_harm')],
    [400, JSON.stringify({ error: { type: 'invalid_request', message: SERVICE_SENTENCE } })],
    [400, 'moderation_block'], [400, ''], [400, '{"error":"moderation_block"}'], [400, 'x'.repeat(20000)],
  ]) assert.equal(M.parseModerationBlock(status, body), null, `${status} ${String(body).slice(0, 40)}`);
});

test('unknown categories are dropped; hostile or foreign text falls back to calm Korean copy', () => {
  for (const c of ['SELF_HARM', 'toString', '__proto__', 'self-harm', 7, null]) assert.equal(M.parseModerationBlock(400, chatBody(c)).category, undefined, String(c));
  for (const c of ['sexual_content', 'graphic_violence', 'pii_solicitation']) assert.equal(M.parseModerationBlock(400, chatBody(c)).category, c);
  const cleaned = M.parseModerationBlock(400, chatBody('self_harm', '잠깐\u202e멈춰요\u2028다시\u0007 해요\u200b')).message;
  assert.equal(cleaned, '잠깐 멈춰요 다시 해요');
  for (const bad of ['blocked by policy', '<b>잠깐</b>', '{"x":"잠깐"}', '가'.repeat(401), '', 42]) {
    assert.equal(M.parseModerationBlock(400, chatBody('self_harm', bad)).message, M.MODERATION_BLOCK_FALLBACK, String(bad).slice(0, 20));
  }
});

test('help lines appear only for self_harm on a seat whose profile turned them on', () => {
  const block = { message: SERVICE_SENTENCE, category: 'self_harm' };
  const on = M.safetyNoticeView(block, { helpLines: true, audience: 'classroom' });
  assert.equal(on.title, '잠깐 멈췄어요');
  assert.equal(on.message, TEACHER, "Studio's own words replace the Service sentence");
  assert.equal(on.help.intro, '혼자 고민하지 않아도 돼요. 언제든 이야기할 수 있어요.');
  assert.deepEqual(plain(on.help.lines), [{ label: '자살예방상담전화', number: '109', notes: ['문자도 109'] }, { label: '청소년상담', number: '1388', notes: ['휴대전화는 지역번호+1388', '문자는 1388'] }]);
  assert.equal(M.safetyNoticeView(block, { helpLines: true, audience: 'solo' }).message, ADULT);
  // Negative controls: flag off, another category, no category.
  assert.equal(M.safetyNoticeView(block, { helpLines: false, audience: 'classroom' }).help, undefined);
  assert.equal(M.safetyNoticeView(block, { helpLines: false, audience: 'classroom' }).message, SERVICE_SENTENCE);
  for (const category of ['sexual_content', 'graphic_violence', 'pii_solicitation', undefined]) {
    const other = M.safetyNoticeView({ message: SERVICE_SENTENCE, category }, { helpLines: true, audience: 'classroom' });
    assert.equal(other.help, undefined, String(category));
    assert.equal(other.message, SERVICE_SENTENCE, `${category}: the Service sentence stays`);
  }
  // Only the literal true turns the flag on.
  assert.equal(M.helpLinesEnabled({ safety_help_lines: true }), true);
  for (const v of ['true', 1, {}, undefined, null]) assert.equal(M.helpLinesEnabled({ safety_help_lines: v }), false, String(v));
  assert.equal(M.helpLinesEnabled(null), false);
});

test('moderationBlockOf: the proxy error, the agent-sdk CLI error line, and nothing the model wrote', () => {
  const proxy = new M.ModerationBlockError({ message: SERVICE_SENTENCE, category: 'self_harm' }, 'req-1');
  assert.deepEqual(plain(M.moderationBlockOf(proxy)), { message: SERVICE_SENTENCE, category: 'self_harm' });
  const sdk = new Error(`Claude Code returned an error result: API Error: 400 ${messagesBody}`);
  assert.deepEqual(plain(M.moderationBlockOf(sdk)), { message: SERVICE_SENTENCE });
  const line = new Error('generic');
  Object.defineProperty(line, 'sdkErrorLine', { value: `API Error: 400 ${messagesBody}` });
  assert.deepEqual(plain(M.moderationBlockOf(line)), { message: SERVICE_SENTENCE });
  // Negative controls: no CLI marker, another status, plain errors.
  assert.equal(M.moderationBlockOf(new Error(`the model said ${messagesBody}`)), null);
  assert.equal(M.moderationBlockOf(new Error(`API Error: 401 ${messagesBody}`)), null);
  const stated = new Error(`API Error: 400 ${messagesBody}`); stated.status = 429;
  assert.equal(M.moderationBlockOf(stated), null, 'an explicit non-400 status wins');
  assert.equal(M.moderationBlockOf(new Error('연결이 끊겼습니다.')), null);
  assert.equal(M.moderationBlockOf('API Error: 400 ' + messagesBody), null);
});

async function serve(status, body) {
  const server = http.createServer((req, res) => { req.resume(); res.writeHead(status, { 'content-type': 'application/json', 'x-request-id': 'rid-77' }); res.end(body); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}/v1`, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
}
const chat = (proxyUrl) => M.proxyChat({ proxyUrl, model: 'm', token: 't', history: [], userText: '질문', onDelta() {}, signal: new AbortController().signal });

test('proxyChat: a 400 moderation_block throws ModerationBlockError with the request id', async () => {
  const s = await serve(400, chatBody('self_harm'));
  try {
    const err = await chat(s.url).then(() => null, (e) => e);
    assert.ok(err instanceof M.ModerationBlockError, err?.constructor?.name);
    assert.deepEqual(plain(err.block), { message: SERVICE_SENTENCE, category: 'self_harm' });
    assert.equal(err.requestId, 'rid-77');
  } finally { await s.close(); }
  const other = await serve(400, JSON.stringify({ error: { type: 'invalid_request', message: '잘못된 요청' } }));
  try {
    const err = await chat(other.url).then(() => null, (e) => e);
    assert.ok(err instanceof M.ProxyTransportError && !(err instanceof M.ModerationBlockError), 'another 400 stays a transport error');
  } finally { await other.close(); }
});

async function present(err, profile) {
  const posts = [];
  const self = { context: { secrets: { get: async () => 't', delete: async () => {} } }, post: async (m) => { posts.push(m); }, lastRequestId: null, cachedProfile: null };
  shown.length = 0;
  await M.ChatPanelProvider.prototype.handleSendError.call(self, err, 'stream-9', { profile, proxyUrl: 'http://127.0.0.1:9/v1', token: 't' });
  return { posts, self, shown: [...shown] };
}
const classroomOn = { activity_kind: 'classroom', safety_help_lines: true };
const classroomOff = { activity_kind: 'classroom' };

test('host: one calm streamError with the help lines when the profile allows them, no retry, no notification', async () => {
  const r = await present(new M.ModerationBlockError({ message: SERVICE_SENTENCE, category: 'self_harm' }, 'rid-77'), classroomOn);
  assert.equal(r.posts.length, 1);
  const [p] = r.posts;
  assert.equal(p.type, 'streamError');
  assert.equal(p.streamId, 'stream-9');
  assert.equal(p.error, TEACHER, 'the turn error is the sentence the learner reads');
  assert.equal(p.retry, false, 'no 다시 보내기');
  assert.equal(p.activityUnavailable, undefined, 'not an access ending');
  assert.equal(p.requestId, 'rid-77');
  assert.equal(r.self.lastRequestId, 'rid-77');
  assert.deepEqual(plain(p.safetyNotice.help.lines.map((l) => l.number)), ['109', '1388']);
  assert.equal(p.safetyNotice.message, TEACHER);
  assert.deepEqual(r.shown, [], 'no VS Code notification (and so no sound)');
});

test('host: flag off or no category → the calm notice without help lines', async () => {
  let r = await present(new M.ModerationBlockError({ message: SERVICE_SENTENCE, category: 'self_harm' }), classroomOff);
  assert.equal(r.posts.length, 1);
  assert.ok(r.posts[0].safetyNotice, 'still the calm notice');
  assert.equal(r.posts[0].safetyNotice.help, undefined);
  r = await present(new M.ModerationBlockError({ message: SERVICE_SENTENCE, category: 'sexual_content' }), classroomOn);
  assert.equal(r.posts[0].safetyNotice.help, undefined);
  // agent-sdk: the CLI error carries the Service body without a category.
  r = await present(new Error(`Claude Code returned an error result: API Error: 400 ${messagesBody}`), classroomOn);
  assert.equal(r.posts.length, 1);
  assert.equal(r.posts[0].error, SERVICE_SENTENCE);
  assert.equal(r.posts[0].retry, false);
  assert.ok(r.posts[0].safetyNotice && r.posts[0].safetyNotice.help === undefined);
  assert.deepEqual(r.shown, []);
});

// A safety stop is not a technical problem: a repeat never offers the report form (REQ-H12) and never becomes the
// "last problem" that prefills it. The same host object handles every turn, with the real tracker.
function sitting(profile) {
  signals.length = 0;
  const posts = [];
  const P = M.ChatPanelProvider.prototype;
  const doctor = { runs: 0, noteFailure() { this.runs++; } };
  const self = { context: { secrets: { get: async () => 't', delete: async () => {} }, globalState: { get: (_key, fallback) => fallback } }, post: async (m) => { posts.push(m); }, coachLine() {},
    lastRequestId: null, cachedProfile: null, problemTracker: new M.ProblemTracker(), doctor, noteSendFailure: P.noteSendFailure, noteProblem: P.noteProblem,
    offerProblemReport: P.offerProblemReport, reportInstead: P.reportInstead };
  // The offer is posted after the seat was read, so every count below waits for it.
  const fail = async (err) => { await P.handleSendError.call(self, err, 'stream-9', { profile, proxyUrl: 'http://127.0.0.1:9/v1', token: 't' }); await new Promise((r) => setTimeout(r, 5)); };
  return { posts, self, doctor, fail, offers: () => posts.filter((m) => m.type === 'problemReportOffer').length, notices: () => posts.filter((m) => m.safetyNotice) };
}
const solo = { activity_kind: 'personal', safety_help_lines: true };
const technical = () => new M.ProxyTransportError('문제가 발생했습니다.', 'rid-1');

test('host: first, second and third safety stop never offer the report form', async () => {
  for (const [where, profile, own] of [['class', classroomOn, TEACHER], ['solo', solo, ADULT]]) {
    for (const make of [(c) => new M.ModerationBlockError({ message: SERVICE_SENTENCE, category: c }, 'rid-77'), cli]) {
      for (const category of ['self_harm', 'graphic_violence']) {
        const s = sitting(profile);
        for (let n = 1; n <= 3; n++) {
          await s.fail(make(category));
          assert.equal(s.notices().length, n, `${where} ${category}: stop ${n} shows the notice`);
          assert.equal(s.notices()[n - 1].safetyNotice.message, category === 'self_harm' ? own : SERVICE_SENTENCE);
          assert.equal(s.offers(), 0, `${where} ${category}: stop ${n} offers nothing`);
        }
        assert.equal(s.self.lastProblem, undefined, 'not kept as the last problem');
        assert.equal(s.doctor.runs, 0, 'no check of the computer');
        assert.deepEqual(signals, [], `${where} ${category}: no automatic signal, with the setting on (its default)`);
      }
    }
  }
});

test('host control: the same technical error offers the form the second time, with safety stops in between', async () => {
  const s = sitting(classroomOn);
  await s.fail(technical());
  assert.equal(s.offers(), 0, 'first technical error');
  await s.fail(cli('self_harm'));
  await s.fail(cli('self_harm'));
  assert.equal(s.offers(), 0, 'safety stops do not count');
  await s.fail(technical());
  assert.equal(s.offers(), 1, 'second technical error');
  assert.ok(s.self.lastProblem);
  assert.equal(signals.length, 1, 'the technical error sends its signal, once per ten minutes');
  assert.ok(!JSON.stringify(signals).includes('safety'), 'and nothing about the safety stops');
});

test('host negative control: any other failure has no safetyNotice', async () => {
  for (const err of [new M.ProxyTransportError('문제가 발생했습니다.', 'rid-1'), new Error('연결이 끊겼습니다.'), new Error(`Claude Code returned an error result: API Error: 400 {"type":"error","error":{"type":"invalid_request_error","message":"bad"}}`)]) {
    const r = await present(err, classroomOn);
    assert.ok(r.posts.length >= 1);
    for (const p of r.posts) assert.equal(p.safetyNotice, undefined, err.message);
  }
});

// CGP-LEARN-R-013 — the agent-sdk runtime (Service /v1/messages). The pinned CLI unwraps the body to
// "API Error: 400 <error.message>" (fixtures/sdk-gateway-errors.json), so the Service tags the message with
// [hps:moderation_help] (self_harm) or [hps:moderation_block] (any other). The line below is that real shape.
const FIX = JSON.parse(readFileSync(new URL('./fixtures/sdk-gateway-errors.json', import.meta.url), 'utf8'));
const cliLine = (category) => `API Error: 400 ${SERVICE_SENTENCE} [hps:moderation_${category === 'self_harm' ? 'help' : 'block'}]`;
const cli = (category) => {
  const err = new Error(`Claude Code returned an error result: ${cliLine(category)}`);
  Object.defineProperty(err, 'status', { value: 400 });
  return err;
};

test('agent-sdk: the fixture confirms the CLI line carries error.message only', () => {
  for (const [name, s] of Object.entries(FIX.scenarios)) {
    assert.ok(!/\{/.test(s.sdkThrew), `${name}: recorded CLI line has no JSON body`);
    assert.ok(s.sdkThrew.includes(s.serviceBody.error.message), `${name}: recorded line carries error.message`);
  }
});

test('agent-sdk: a tagged self_harm line is a block with its category and the clean sentence', () => {
  assert.deepEqual(plain(M.moderationBlockOf(cli('self_harm'))), { message: SERVICE_SENTENCE, category: 'self_harm' });
  const line = new Error('generic');
  Object.defineProperty(line, 'sdkErrorLine', { value: cliLine('graphic_violence') });
  assert.deepEqual(plain(M.moderationBlockOf(line)), { message: SERVICE_SENTENCE }, 'the neutral block tag names no category');
  // A JSON body whose message carries the tag: the tag never reaches the learner.
  assert.deepEqual(plain(M.moderationBlockOf(new Error(`API Error: 400 ${messagesBodyNamed('self_harm').replace(SERVICE_SENTENCE, SERVICE_SENTENCE + ' [hps:moderation_help]')}`))), { message: SERVICE_SENTENCE, category: 'self_harm' });
  // Negative controls: untagged 400 sentence, unknown category tag, another status, no CLI marker.
  assert.equal(M.moderationBlockOf(new Error(`Claude Code returned an error result: API Error: 400 ${SERVICE_SENTENCE}`)), null);
  assert.equal(M.moderationBlockOf(new Error(`API Error: 400 ${SERVICE_SENTENCE} [hps:moderation_self_harm]`)), null, 'only the neutral tags count');
  assert.equal(M.moderationBlockOf(new Error(`API Error: 403 ${SERVICE_SENTENCE} [hps:moderation_help]`)), null);
  assert.equal(M.moderationBlockOf(new Error(`the model said ${SERVICE_SENTENCE} [hps:moderation_help]`)), null);
  assert.equal(M.moderationBlockOf(new Error(`API Error: 400 bad request "[hps:moderation_help]" quoted`)), null, 'a tag mid-line is not the Service tag');
});

test('agent-sdk: a tagged self_harm block gets the help lines only when the profile allows them', async () => {
  let r = await present(cli('self_harm'), classroomOn);
  assert.equal(r.posts.length, 1);
  assert.equal(r.posts[0].type, 'streamError');
  assert.equal(r.posts[0].error, TEACHER, 'neither the tag nor the Service sentence is shown');
  assert.equal(r.posts[0].retry, false);
  assert.deepEqual(plain(r.posts[0].safetyNotice.help.lines), [{ label: '자살예방상담전화', number: '109', notes: ['문자도 109'] }, { label: '청소년상담', number: '1388', notes: ['휴대전화는 지역번호+1388', '문자는 1388'] }]);
  assert.equal(r.posts[0].safetyNotice.message, TEACHER);
  assert.deepEqual(r.shown, [], 'no VS Code notification (and so no sound)');

  r = await present(cli('self_harm'), { activity_kind: 'personal', safety_help_lines: true });
  assert.equal(r.posts[0].safetyNotice.message, ADULT, 'a solo seat names a nearby adult');

  // Negative controls: flag off, another category.
  for (const [category, profile] of [['self_harm', classroomOff], ['graphic_violence', classroomOn]]) {
    r = await present(cli(category), profile);
    assert.equal(r.posts.length, 1, category);
    assert.ok(r.posts[0].safetyNotice, `${category}: still the calm notice`);
    assert.equal(r.posts[0].safetyNotice.help, undefined, `${category}: no help lines`);
  }
});
