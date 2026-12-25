// studio-funnel-events — a trial seat's funnel events (entry, first tool result) on the grant-scoped
// POST /v1/trial/events, driven through the real host methods (refreshFunnelTarget, funnelEmit,
// postLivenessEvent) against a synthetic Service that records every request. No model, no network
// beyond 127.0.0.1, no VS Code window. Contract fixture: test/fixtures/service-contracts/trial-funnel.json.
//
// Run: node --experimental-strip-types --test test/trial-funnel-events.test.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import vm from 'node:vm';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { FunnelReporter as PlainReporter, buildFunnelEvent } from '../src/funnelEvents.ts';

const require = createRequire(import.meta.url);
const CONTRACT = JSON.parse(readFileSync(new URL('./fixtures/service-contracts/trial-funnel.json', import.meta.url), 'utf8'));
const tokenOf = (payload) => `${Buffer.from(JSON.stringify(payload)).toString('base64url')}.sig`;
const GRANT = tokenOf({ native_trial: true });
const COHORT = tokenOf({ c: 'class-a' });

let proxyUrl = 'http://127.0.0.1:1/v1';
const vscode = {
  env: { appName: 'HypeProof Studio' },
  workspace: { getConfiguration: () => ({ get: (key, fallback) => (key === 'proxyUrl' ? proxyUrl : fallback) }) },
  window: {},
};

let ChatPanelProvider;
let FunnelReporter;
test.before(async () => {
  const bundle = await build({
    stdin: {
      contents: "export {ChatPanelProvider} from './src/chatPanelProvider';export {FunnelReporter} from './src/funnelEvents';",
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
            : 'export class FileRecordStorage {}export const LOCAL_RECORD_DIR="unused";export const recentLocalSessions=()=>[];export const parseLocalTranscriptFile=()=>null;export const parseLocalTranscript=()=>null;export const manualInterpretation=()=>null;',
          loader: 'js',
        }));
      },
    }],
  });
  const module = { exports: {} };
  vm.runInNewContext(bundle.outputFiles[0].text, {
    module, exports: module.exports, process, console, URL, Buffer, fetch, crypto: globalThis.crypto,
    AbortController, AbortSignal, DOMException, TextEncoder, TextDecoder, setTimeout, clearTimeout,
    require: (id) => (id === 'vscode' ? vscode : require(id)),
  });
  ({ ChatPanelProvider, FunnelReporter } = module.exports);
});

const PROBE_ON = CONTRACT.probe.body;
const PROBE_OTHER_SCHEMA = { schema: 'hps-trial-funnel/2', events: PROBE_ON.events };

/** A synthetic Service. `probe`: 'on' | 'other' | 'off' (404). Records every request. */
async function withService(probe, fn) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      requests.push({ method: req.method, url: req.url, authorization: req.headers.authorization ?? null, body: raw ? JSON.parse(raw) : null });
      const json = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
      if (req.url === '/v1/trial/events' && req.method === 'GET') return probe === 'on' ? json(200, PROBE_ON) : probe === 'other' ? json(200, PROBE_OTHER_SCHEMA) : json(404, CONTRACT.probe_off.body);
      if (req.url === '/v1/trial/events' && req.method === 'POST') return json(202, { ok: true });
      json(404, { error: 'not_found' });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  proxyUrl = `http://127.0.0.1:${server.address().port}/v1`;
  try { return await fn(requests); } finally { server.closeAllConnections?.(); await new Promise((r) => server.close(r)); }
}

function seat(token) {
  return {
    context: { secrets: { get: async () => token }, extension: { packageJSON: { version: '2026.1020.0' } }, subscriptions: [] },
    coachLine() {}, stopLiveness() {},
    funnelProbedToken: null, funnelStartupToken: token, funnelClaimHint: null,
    funnel: new FunnelReporter({
      send: async (url, tok, body) => (await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })).status,
    }),
  };
}
const settle = () => new Promise((r) => setTimeout(r, 120));
const enter = (self, token, profile = { activity_kind: 'trial' }) => ChatPanelProvider.prototype.refreshFunnelTarget.call(self, profile, token, proxyUrl);
const heartbeat = (self) => ChatPanelProvider.prototype.postLivenessEvent.call(self, { type: 'heartbeat' });
const traceCalls = (requests) => requests.filter((r) => r.url.includes('/trace/event'));
const trialPosts = (requests) => requests.filter((r) => r.url === '/v1/trial/events' && r.method === 'POST');

/** Every key of a body must be a key the fixture's parser allows, at both levels. */
function assertFixtureShape(body) {
  assert.deepEqual(Object.keys(body), CONTRACT.route.top_level_keys);
  const spec = CONTRACT.app_events[body.type];
  assert.ok(spec, `fixture knows ${body.type}`);
  for (const k of Object.keys(body.fields)) assert.ok(Object.hasOwn(spec, k), `${body.type}.${k} is allowed by the fixture`);
  const re = new RegExp(CONTRACT.version_re);
  for (const [name, fs] of Object.entries(spec)) {
    const v = body.fields[name];
    if (v === undefined) { assert.ok(!fs.required, `${body.type}.${name} is required`); continue; }
    assert.ok(fs.kind === 'enum' ? fs.values.includes(v) : fs.kind === 'bool' ? typeof v === 'boolean' : re.test(v), `${body.type}.${name}=${v} is valid`);
  }
}

test('test_tc_0403_trial_grant_probe_ok_then_tool_result_posts_only_fixture_fields', async () => {
  await withService('on', async (requests) => {
    const self = seat(GRANT);
    await enter(self, GRANT);
    ChatPanelProvider.prototype.funnelEmit.call(self, { type: 'trial_tool_result', kind: 'write', ok: true, file_path: '/Users/kid/index.html', text: '내 메시지', sessionId: 's-1' });
    await settle();
    const posts = trialPosts(requests);
    assert.deepEqual(posts.map((p) => p.body.type), ['trial_entry', 'trial_tool_result']);
    for (const p of posts) { assert.equal(p.authorization, `Bearer ${GRANT}`); assertFixtureShape(p.body); }
    assert.deepEqual(posts[1].body, { type: 'trial_tool_result', fields: { kind: 'write', ok: true } });
    assert.equal(traceCalls(requests).length, 0);
  });
});

test('test_tc_0404_entry_input_with_path_session_and_text_loses_all_three', () => {
  const body = buildFunnelEvent({ type: 'trial_entry', outcome: 'granted', path: '/Users/kid/work', sessionId: 'sess-1', text: '비밀 메시지', os: 'darwin' });
  assert.deepEqual(body, { type: 'trial_entry', fields: { outcome: 'granted', os: 'darwin' } });
  const wire = JSON.stringify(body);
  for (const leak of ['path', 'sessionId', 'text', '/Users/kid', 'sess-1', '비밀']) assert.ok(!wire.includes(leak), leak);
});

test('test_tc_0405_trial_seat_never_posts_to_trace_event_whatever_the_probe_says', async () => {
  for (const probe of ['on', 'other', 'off']) {
    await withService(probe, async (requests) => {
      const self = seat(GRANT);
      await enter(self, GRANT);
      await heartbeat(self);
      await heartbeat(self);
      await settle();
      assert.equal(traceCalls(requests).length, 0, `probe ${probe}: no /v1/trace/event request`);
    });
  }
});

test('test_tc_0406_probe_404_sends_no_event_request_for_entry_or_tool_result', async () => {
  await withService('off', async (requests) => {
    const self = seat(GRANT);
    await enter(self, GRANT);
    ChatPanelProvider.prototype.funnelEmit.call(self, { type: 'trial_entry', outcome: 'granted' });
    ChatPanelProvider.prototype.funnelEmit.call(self, { type: 'trial_tool_result', kind: 'edit', ok: true });
    await settle();
    assert.equal(trialPosts(requests).length, 0);
    assert.equal(requests.filter((r) => r.method === 'GET').length, 1, 'the probe ran once');
  });
  await withService('other', async (requests) => {
    const self = seat(GRANT);
    await enter(self, GRANT);
    ChatPanelProvider.prototype.funnelEmit.call(self, { type: 'trial_tool_result', kind: 'edit', ok: true });
    await settle();
    assert.equal(trialPosts(requests).length, 0, 'a different schema sends nothing');
  });
});

test('test_tc_0407_cohort_seat_makes_no_probe_and_no_event_request', async () => {
  await withService('on', async (requests) => {
    const self = seat(COHORT);
    await enter(self, COHORT, { activity_kind: 'class' });
    ChatPanelProvider.prototype.funnelEmit.call(self, { type: 'trial_entry', outcome: 'granted' });
    ChatPanelProvider.prototype.funnelEmit.call(self, { type: 'trial_tool_result', kind: 'write', ok: true });
    await settle();
    assert.deepEqual(requests.filter((r) => r.url.includes('/trial/events')), [], 'no probe, no event');
  });
});

test('test_tc_0408_unknown_and_excluded_event_types_are_refused_and_send_nothing', async () => {
  const refused = [
    { type: 'foo' },
    { type: 'age_answer', band: '14_17' },
    { type: 'trial_age_answered', age_band: '14_17' },
    { type: 'trial_entry_viewed' },
    { type: 'sign_in_started', surface: 'start_page' },
    { type: 'sign_in_completed', surface: 'start_page' },
    { type: 'account_sign_in_started' },
    { type: 'account_sign_in_completed' },
  ];
  for (const e of refused) assert.equal(buildFunnelEvent(e), null, JSON.stringify(e));
  // Even a Service that lists every type in its probe gets nothing for them.
  const calls = [];
  const reporter = new PlainReporter({ send: async (...a) => { calls.push(a); return 202; } });
  reporter.setTarget({ url: 'http://127.0.0.1:1/v1/trial/events', token: 't', events: [...PROBE_ON.events, 'foo', 'age_answer'] });
  for (const e of refused) reporter.emit(e);
  await new Promise((r) => setImmediate(r));
  assert.equal(calls.length, 0);
  // Positive control: an allowed event still goes.
  reporter.emit({ type: 'trial_entry', outcome: 'reused' });
  await new Promise((r) => setImmediate(r));
  assert.equal(calls.length, 1);
});

test('test_tc_0409_offer_viewed_clicked_dismissed_send_no_request', async () => {
  for (const type of ['offer_viewed', 'offer_clicked', 'offer_dismissed']) for (const surface of ['end_card', 'start_page']) {
    assert.equal(buildFunnelEvent({ type, surface }), null, `${type} ${surface}`);
  }
  await withService('on', async (requests) => {
    const self = seat(GRANT);
    await enter(self, GRANT);
    await settle();
    const before = trialPosts(requests).length;
    for (const type of ['offer_viewed', 'offer_clicked', 'offer_dismissed']) ChatPanelProvider.prototype.funnelEmit.call(self, { type, surface: 'end_card' });
    await settle();
    assert.equal(trialPosts(requests).length, before, 'no offer request leaves the app');
    assert.ok(!trialPosts(requests).some((p) => p.body.type.startsWith('offer_')));
  });
});
