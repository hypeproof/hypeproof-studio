// REQ-STUDIO-MAS-FREE-START — the Mac App Store build's only way into AI use. `direct` is the positive control everywhere.
// The start-page host runs with a real ActivityConnections against a stub Service over HTTP on 127.0.0.1 (ports 18950–18989);
// folders live under a temporary directory.
//
// Run: node --experimental-strip-types test/mas-free-start.smoke.mjs
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { build } from 'esbuild';
import { configureDistribution, distributionHeader } from '../src/distribution.ts';
import { buildProxyHeaders, friendlyTransportMessage, IMAGE_TOO_LARGE_FRIENDLY, TEXT_TOO_LONG_FRIENDLY } from '../src/proxyClientHelpers.ts';
import { proxyChat } from '../src/proxyClient.ts';
import { MAS_SEAT_REFUSED_NOTICE, profileRequiresSdk, SDK_MISSING_NOTICE, trialRequiresSdkMessage } from '../src/sdkRequiredHelpers.ts';
import { configureAiConsent, AI_CONSENT_VERSION } from '../src/aiConsent.ts';
import { FREE_CLAIM_REFUSALS, masClaimRefusal } from '../src/freeStart.ts';
import { runDoctor } from '../src/studioDoctor.ts';
import { folderConsentDetail } from '../src/folderConsent.ts';
import { FolderConsentRequest } from '../src/folderConsentPrompt.ts';
import { errorBannerPresentation } from '../webview-ui/src/errorBannerPresentation.ts';

const require = createRequire(import.meta.url);
const HEADER = 'x-hps-distribution';
/** A sentence of the store build never sends the person to an installer, a code, a pass or a web page. */
const OUTSIDE = /설치 도구|내려받|hypeproof-ai\.xyz|참여 코드|이용권|초대 링크/;

async function under(distribution, work) {
  configureDistribution(distribution);
  configureAiConsent({ stored: () => AI_CONSENT_VERSION, save: async () => {}, ask: async () => true });
  try { return await work(); } finally { configureDistribution('direct'); configureAiConsent(undefined); }
}

// ── What the coach request says, and what a refusal says ─────────────────────────────────────

test('every coach request of the store build names itself; the direct build sends nothing new', async (t) => {
  const real = globalThis.fetch; t.after(() => { globalThis.fetch = real; });
  for (const [d, want] of [['direct', undefined], ['mas', 'mas']]) await under(d, async () => {
    assert.equal(distributionHeader()[HEADER], want);
    assert.equal(buildProxyHeaders({ token: 't' })[HEADER], want, `${d}: header builder (chat, skills, quest cards)`);
    let sent;
    globalThis.fetch = async (_url, init) => { sent = init.headers; return new Response('data: [DONE]\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } }); };
    await proxyChat({ proxyUrl: 'http://127.0.0.1:1/v1', model: 'm', token: 't', history: [], userText: 'hi', onDelta() {} });
    assert.equal(sent[HEADER], want, `${d}: the real chat request`);
  });
});

test('the store build needs no agent SDK, and the Service refusal names no installer', async (t) => {
  const real = globalThis.fetch; t.after(() => { globalThis.fetch = real; });
  const body = JSON.stringify({ error: { code: 'trial_requires_sdk', message: '이 체험은 최신 Studio에서 실행해 주세요.' } });
  await under('direct', () => {
    assert.equal(profileRequiresSdk({ activity_kind: 'trial' }), true);
    assert.ok(trialRequiresSdkMessage(409, body).endsWith(SDK_MISSING_NOTICE));
    assert.match(SDK_MISSING_NOTICE, OUTSIDE, 'control: the pattern finds the installer sentence');
  });
  await under('mas', async () => {
    assert.equal(profileRequiresSdk({ activity_kind: 'trial' }), false);
    assert.equal(trialRequiresSdkMessage(409, body), MAS_SEAT_REFUSED_NOTICE);
    assert.equal(trialRequiresSdkMessage(409, '{}'), null, 'any other 409 is left to its own handling');
    assert.doesNotMatch(MAS_SEAT_REFUSED_NOTICE, OUTSIDE);
    assert.notEqual(errorBannerPresentation(MAS_SEAT_REFUSED_NOTICE).title, '설치를 마무리해야 해요');
    globalThis.fetch = async () => new Response(body, { status: 409 });
    const err = await proxyChat({ proxyUrl: 'http://127.0.0.1:1/v1', model: 'm', token: 't', history: [], userText: 'hi', onDelta() {} }).then(() => null, e => e);
    assert.equal(err.name, 'SdkRequiredError'); assert.equal(err.message, MAS_SEAT_REFUSED_NOTICE);
  });
});

test('413: a message with no picture is called too long, not a picture that is too big', async (t) => {
  const real = globalThis.fetch; t.after(() => { globalThis.fetch = real; });
  assert.equal(friendlyTransportMessage(413), IMAGE_TOO_LARGE_FRIENDLY, 'unchanged default');
  globalThis.fetch = async () => new Response('{}', { status: 413 });
  const send = (extra) => proxyChat({ proxyUrl: 'http://127.0.0.1:1/v1', model: 'm', token: 't', history: [], userText: 'hi', onDelta() {}, ...extra }).then(() => null, e => e.message);
  assert.equal(await send({}), TEXT_TOO_LONG_FRIENDLY);
  assert.equal(await send({ images: ['data:image/png;base64,AAAA'] }), IMAGE_TOO_LARGE_FRIENDLY);
  assert.equal(await send({ toolTurns: [{ role: 'user', content: 'page picture' }] }), IMAGE_TOO_LARGE_FRIENDLY);
});

test('a refused start names no code, pass or invitation in the store build', () => {
  for (const code of ['daily_cap_reached', 'allowance_revoked', 'network_limit', 'invite_required']) {
    const served = '참여 코드가 있거나 이용권이 있다면 시작할 수 있습니다.';
    assert.match(served, OUTSIDE); assert.doesNotMatch(masClaimRefusal(code, served), OUTSIDE, code);
  }
  for (const code of ['rate_limited', 'claim_busy', 'paused', 'toString']) assert.equal(masClaimRefusal(code, 'as served'), 'as served', code);
  for (const [code, message] of Object.entries(FREE_CLAIM_REFUSALS)) assert.doesNotMatch(masClaimRefusal(code, message), OUTSIDE, code);
});

test('the check-up leaves the agent SDK out when there is none to check', async () => {
  const rest = { service: async () => ({ status: 200 }), login: async () => ({ hasToken: false, now: 0 }), workFolder: async () => ({ folder: false, platform: 'darwin', probe: 'ok' }), disk: async () => ({ free: 1e12, threshold: 1 }) };
  const missing = { available: false, run: 'skipped', required: false };
  assert.deepEqual((await runDoctor({ ...rest, sdk: async () => missing })).checks.map(c => c.id), ['sdk', 'service', 'login', 'workfolder', 'disk'], 'control');
  assert.deepEqual((await runDoctor(rest)).checks.map(c => c.id), ['service', 'login', 'workfolder', 'disk']);

  // The host decides it, and its repair never opens the installer page.
  const out = await build({ entryPoints: [new URL('../src/studioDoctorHost.ts', import.meta.url).pathname], bundle: true, platform: 'node', format: 'cjs', write: false, external: ['vscode'],
    logLevel: 'silent' });
  for (const d of ['direct', 'mas']) {
    const opened = [];
    const vscode = { workspace: { getConfiguration: () => ({ get: (_k, f) => _k === 'proxyUrl' ? `${SERVICE}` : f }) }, window: {}, env: { openExternal: async u => { opened.push(u); } }, Uri: { parse: s => s }, commands: {} };
    const module = { exports: {} };
    // `configureDistribution` is inlined in the bundle; its source default is direct, so the store build is set through the same module text.
    const code = d === 'mas' ? out.outputFiles[0].text.replace(/var current = "direct";/, 'var current = "mas";') : out.outputFiles[0].text;
    if (d === 'mas') assert.notEqual(code, out.outputFiles[0].text, 'the bundle carries the distribution');
    vm.runInNewContext(code, { module, exports: module.exports, require: id => id === 'vscode' ? vscode : require(id), console, Buffer, URL, process, fetch, AbortSignal, AbortController, Response, Headers, setTimeout, clearTimeout });
    const host = new module.exports.StudioDoctorHost({ globalState: { get: () => undefined, update: async () => {} }, extension: { packageJSON: { version: '1.0.0' } } },
      { workFolder: () => undefined, sdkRequired: () => false, hasActiveStream: () => false, refreshProfile: async () => true, reseedSdk: async () => false, token: async () => undefined });
    assert.equal((await host.run()).checks.some(c => c.id === 'sdk'), d === 'direct', d);
    await host.fix('reseed_sdk');
    assert.equal(opened.length, d === 'direct' ? 1 : 0, `${d}: installer page`);
  }
});

// ── How a free seat's turn ends over the proxy ───────────────────────────────────────────────

test('a free day that is used up reads as that, not as a short limit or an outage, and reports no fault', async (t) => {
  const real = globalThis.fetch; t.after(() => { globalThis.fetch = real; });
  const stub = { name: 'stubs', setup(b) {
    b.onResolve({ filter: /^@hypeproof\/measurement\/adapters$|^qrcode-generator$/ }, a => ({ path: a.path, namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, a => ({ loader: 'js', contents: a.path === 'qrcode-generator' ? 'export default function(){}'
      : 'export class FileRecordStorage{} export const LOCAL_RECORD_DIR="x";export const recentLocalSessions=()=>[];export const parseLocalTranscriptFile=()=>null;export const parseLocalTranscript=()=>null;export const manualInterpretation=()=>null;' }));
  } };
  const out = await build({ stdin: { contents: "export {ChatPanelProvider} from './src/chatPanelProvider';export {proxyChat} from './src/proxyClient';export * as P from './src/passPurchase';", resolveDir: new URL('..', import.meta.url).pathname, loader: 'ts' },
    bundle: true, platform: 'node', format: 'cjs', write: false, external: ['vscode', '@anthropic-ai/claude-agent-sdk', 'zod'], logLevel: 'silent', plugins: [stub] });
  const m = { exports: {} };
  const host = { commands: { executeCommand: async () => {} }, workspace: { getConfiguration: () => ({ get: (_k, f) => f }) }, window: {}, Uri: { file: p => ({ fsPath: p }) } };
  let answer;
  vm.runInNewContext(out.outputFiles[0].text, { module: m, exports: m.exports, require: id => id === 'vscode' ? host : require(id), Error, process, console, URL, Buffer, crypto: globalThis.crypto, fetch: async () => new Response(answer.body, { status: answer.status }),
    AbortController, AbortSignal, DOMException, TextEncoder, TextDecoder, setTimeout, clearTimeout });
  const { ChatPanelProvider, proxyChat: chat, P } = m.exports;
  const free = { activity_kind: 'trial', profile_id: 'studio-open-trial', trial: { state: 'active', refills_at: Date.now() + 3600e3 } };
  const ends = async (status, error, profile) => {
    answer = { status, body: JSON.stringify({ error }) };
    const err = await chat({ proxyUrl: 'http://127.0.0.1:1/v1', model: 'm', token: 't', history: [], userText: 'hi', onDelta() {} }).then(() => null, e => e);
    const posts = [], problems = [];
    const self = { context: { secrets: { get: async () => 't', delete: async () => assert.fail('the saved seat is kept') } }, post: async x => { posts.push(x); }, lastRequestId: null, noteProblem: f => problems.push(f), noteSendFailure: ChatPanelProvider.prototype.noteSendFailure };
    await ChatPanelProvider.prototype.handleSendError.call(self, err, 's', { profile, proxyUrl: 'http://127.0.0.1:1/v1', token: 't' });
    assert.equal(posts.length, 1);
    return { ...structuredClone(posts[0]), problems: problems.length };
  };
  // The Service's bodies as native-trial-budget.ts, chat-gate.ts and free-seat-copy.ts write them.
  const spent = { code: 'trial_cost_exhausted', message: '무료로 쓸 수 있는 AI 요청을 모두 썼습니다. 만든 파일과 대화는 그대로 남아 있습니다.' };
  const expired = { code: 'trial_expired', type: 'session_window', message: '무료 사용 시간이 끝났습니다. 만든 파일과 대화는 그대로 남아 있습니다.' };
  const drained = { type: 'cohort_paused', message: '오늘 준비한 무료 사용량이 모두 소진되었습니다.', reason: 'open_trial_daily_cap:2026-12-14' };
  for (const [status, error, cause, text] of [[429, spent, 'exhausted', P.trialEndNotice('exhausted', true, true)], [403, expired, 'expired', P.trialEndNotice('expired', true, true)], [503, drained, 'exhausted', P.FREE_DAILY_CAP_NOTICE]]) {
    const end = await ends(status, error, free);
    assert.equal(end.error, text, error.code ?? error.type); assert.match(end.error, /밤 12시/); assert.doesNotMatch(end.error, OUTSIDE);
    assert.deepEqual(end.activityUnavailable, { cause, audience: 'solo', reopens: 'midnight' }); assert.equal(end.retry, false); assert.equal(end.problems, 0, 'an ended day is not a fault report');
  }
  const gone = { ...free, trial: { state: 'active' } };
  assert.equal((await ends(429, spent, gone)).error, P.FREE_EXHAUSTED_FRIENDLY, 'without a refill time no hour is promised');
  // Controls: a real short limit, an operator's pause and a seat that is not free keep their own handling.
  assert.match((await ends(429, { type: 'rate_limited' }, free)).error, /잠시 제한/);
  const paused = await ends(503, { type: 'cohort_paused', message: 'x' }, free);
  assert.equal(paused.activityUnavailable.cause, 'paused'); assert.equal(paused.problems, 1);
  assert.match((await ends(429, spent, { activity_kind: 'classroom', profile_id: 'dental-seminar' })).error, /잠시 제한/);
});

// ── The start page: the person picks the folder ──────────────────────────────────────────────

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hps-mas-free-')));
const tokens = new Map(); // token → profile
const svc = { claimToken: null, claims: 0, refuse: null, onClaim: null };
const server = http.createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    const send = (status, payload) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(payload)); };
    const bearer = (req.headers.authorization ?? '').replace(/^Bearer /, '');
    if (req.url === '/v1/trial/offer') return send(200, { entry: 'open', duration_hours: 24, request_limit: 10, unit: 'turn', claim: '/v1/free/claim', min_app_version: '0.1.58', available: true });
    if (req.url === '/v1/free/claim') { svc.claims++; svc.onClaim?.(); return svc.refuse ? send(svc.refuse.status, svc.refuse.body) : send(200, { outcome: 'granted', code: svc.claimToken, profile: 'studio-open-trial', expires_at: Date.now() + 3600e3 }); }
    if (req.url === '/v1/profile') return tokens.has(bearer) ? send(200, tokens.get(bearer)) : send(401, { error: { code: 'signature' } });
    if (req.url === '/v1/activity') return tokens.has(bearer) ? send(200, { activity_id: tokens.get(bearer).activity_id }) : send(401, { error: { code: 'signature' } });
    send(404, { error: { message: 'not found', type: 'not_found' } });
  });
});
let port = 18950;
for (;; port++) { try { await new Promise((ok, fail) => { server.once('error', fail); server.listen(port, '127.0.0.1', ok); }); break; } catch (e) { if (port >= 18989) throw e; } }
const SERVICE = `http://127.0.0.1:${port}/v1`;
after(() => { server.close(); server.closeAllConnections?.(); fs.rmSync(tmp, { recursive: true, force: true }); });

const bundle = await build({ stdin: { contents: "export * from './src/startPage.ts';export * from './src/activityConnections.ts';export * from './src/folderConsentHost.ts';export * from './src/folderConsent.ts';export {configureDistribution} from './src/distribution.ts';", resolveDir: new URL('..', import.meta.url).pathname, loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', write: false, external: ['vscode'], logLevel: 'silent' });
const module = { exports: {} };
const ui = { answer: undefined, panels: [], folders: [] };
const vscode = { workspace: { get workspaceFolders() { return ui.folders; }, getConfiguration: () => ({ get: (key, fallback) => key === 'proxyUrl' ? SERVICE : key === 'siteBase' ? 'https://site.test' : key === 'freeStart' ? 'service' : fallback, inspect: () => undefined }) },
  window: { showOpenDialog: async options => { ui.panels.push(options); return ui.answer ? [{ fsPath: ui.answer }] : undefined; } },
  commands: { executeCommand: async () => {} }, Uri: { parse: s => s, file: fsPath => ({ fsPath }) }, env: { openExternal: async () => true } };
vm.runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, require: id => id === 'vscode' ? vscode : require(id), console, Buffer, AbortSignal, URL, process, TextEncoder, fetch, Response, Headers, Date, JSON, setTimeout, clearTimeout });
const { StartPage, ActivityConnections, folderConsentTag, folderConsentProfile, setFolderConsentPresenter, onFolderConsentChanged, FOLDER_CONSENT_KEY, writeFolderConsent, FOLDER_TAKEN_MESSAGE, configureDistribution: configureHost } = module.exports;

const machineSecrets = new Map();
const secrets = { keys: async () => [...machineSecrets.keys()], get: async k => machineSecrets.get(k), store: async (k, v) => { machineSecrets.set(k, v); }, delete: async k => { machineSecrets.delete(k); }, onDidChange: () => ({ dispose() {} }) };
/**
 * VS Code's Memento (extHostMemento.ts): `update` changes the readable value at once and stores the whole state later; a
 * refused save rejects and leaves the readable value. `disk` is what the next start of the app reads.
 */
const memento = (first) => {
  const m = { values: new Map(first), disk: new Map(first), refuse: () => false, onStore: undefined };
  m.state = { get: (k, d) => m.values.get(k) ?? d, update: async (k, v) => {
    m.values.set(k, v === undefined ? v : JSON.parse(JSON.stringify(v)));
    await new Promise(setImmediate); m.onStore?.(k);
    if (m.refuse(k)) throw new Error('disk full');
    m.disk = new Map(m.values);
  } };
  return m;
};
const raw = () => { const ws = new Map(), memory = memento([['hypeproofChat.freeStart.age.v1', '14+']]);
  return { globalStorageUri: { fsPath: path.join(tmp, 'storage') }, workspaceState: { keys: () => [], get: (k, d) => ws.has(k) ? ws.get(k) : d, update: async (k, v) => { ws.set(k, v); } },
    globalState: memory.state, memory, secrets, extension: { packageJSON: { version: '0.1.58' } }, subscriptions: [] }; };
const CONTAINER = path.join(tmp, 'container', 'HypeProofTrial');
const profileOf = (activity_id, extra) => ({ activity_id, display_name: '무료 작업', ux: { coach: { naming_mode: 'fixed', fallback_name: '코치' } }, welcome: {}, series_index: 1, series_total: 1, activity_kind: 'trial', profile_id: 'studio-open-trial', workspace_root: CONTAINER, ...extra });
let seq = 0;
const folder = (name) => { const f = path.join(tmp, `${name}-${++seq}`); fs.mkdirSync(f); return f; };
const seat = (extra) => { const token = `free-token-${++seq}-synthetic-seat`; tokens.set(token, profileOf(String(seq).padStart(64, 'a').replace(/[^a-f0-9]/g, 'a'), extra)); return token; };
async function earlier(token, root) { await new ActivityConnections(raw(), () => SERVICE, () => root, async () => tokens.get(token)).commit(token, tokens.get(token), root); }

/** A start page whose `begin` does what extension.ts openWorkspaceFolder does: owners → prepare → commit. `open` is this window's folder. */
async function start(distribution, { open, answer } = {}) {
  configureHost(distribution);
  Object.assign(ui, { answer, panels: [], folders: open ? [{ uri: { fsPath: open }, name: path.basename(open) }] : [] });
  svc.claims = 0; svc.refuse = null; svc.onClaim = null;
  const world = { states: [], entered: [], chat: 0 };
  const machine = raw(), { memory } = machine;
  const connections = new ActivityConnections(machine, () => SERVICE, () => open, async t => tokens.get(t));
  const chat = { openInEditor: async () => { world.chat++; }, ensureProfile: async () => connections.current ? tokens.get(connections.current.token) ?? null : null, profileFailure: () => null, invalidateProfile() {}, refreshConfig() {},
    hasActiveStream: () => false, setConnectionChanging() {}, coachDisplayName: () => '코치', coachNameIsChosen: () => true, noteFreeClaim() {}, funnelEmit() {} };
  const page = new StartPage(connections.wrap(), chat, async (profile, commit, selected) => {
    const dir = selected ?? profile.workspace_root;
    connections.prepare(dir, profile, () => fs.mkdirSync(dir, { recursive: true }), await connections.folderOwners(dir));
    await commit(dir); world.entered.push(dir); return false;
  });
  const show = () => { page.panel = { webview: { postMessage: async msg => world.states.push(msg) } }; };
  show();
  const context = page.context;
  return { memory, world, page, show, connections, context, state: () => world.states.at(-1).state };
}

test('the store build asks for the folder before it claims a seat; closing the panel claims nothing', async () => {
  const picked = folder('my-project');
  svc.claimToken = seat();
  let h = await start('mas');
  await h.page.handle({ type: 'startReady' });
  assert.equal(h.state().freeStart.pickFolder, true, 'the card says a folder comes first');
  await h.page.handle({ type: 'freeStartClaim' });
  assert.equal(ui.panels.length, 1); assert.equal(svc.claims, 0, 'nothing picked, nothing claimed');
  assert.deepEqual(h.world.entered, []); assert.equal(h.state().error, undefined); assert.ok(!h.state().freeStart.claiming, 'the button is back');
  const asked = ui.panels[0];
  assert.equal(asked.canSelectFolders, true); assert.equal(asked.canSelectFiles, false); assert.equal(asked.canSelectMany, false);
  assert.equal(asked.defaultUri.fsPath, path.join(os.userInfo().homedir, 'Documents'), 'opens at the real home, not the container');

  ui.answer = picked;
  await h.page.handle({ type: 'freeStartClaim' });
  assert.equal(svc.claims, 1); assert.deepEqual(h.world.entered, [picked]); assert.equal(h.world.chat, 1, 'straight into the chat');
  assert.equal(h.connections.current.workspace, picked); assert.equal(h.state().error, undefined);
  assert.equal(fs.existsSync(CONTAINER), false, 'no folder is made inside the container');

  // The folder this seat works in is used again: the next day's seat asks nothing.
  h.show(); // the chat replaced the start page; the person opens it again
  await h.page.handle({ type: 'freeStartClaim' });
  assert.equal(ui.panels.length, 2, 'no third panel'); assert.deepEqual(h.world.entered, [picked, picked]);
  assert.equal(h.state().freeStart?.pickFolder, undefined);
});

// What the next message meets in `at`: 'full' (no question), the stored choice, or 'ask'.
const says = (h, at) => { ui.folders = [{ uri: { fsPath: at }, name: 'open' }]; return folderConsentTag(h.context, tokens.get(svc.claimToken), { servedRoot: CONTAINER }); };
const pickAndStart = async (answer, before) => {
  svc.claimToken = seat();
  const h = await start('mas', { answer });
  await h.page.handle({ type: 'startReady' }); before?.(h); await h.page.handle({ type: 'freeStartClaim' });
  return h;
};

/**
 * A failed entry leaves no activity, so the question is only real after the next entry. `lateFailure` fails it after the
 * choice was stored; `retry` enters the same folder again and says what the next message meets there.
 */
const lateFailure = (h, seen) => { const begin = h.page.begin; h.page.begin = async (...args) => { await begin(...args); h.failed = h.connections.current.id; h.begin = begin; await seen?.(); throw new Error('the window did not open'); }; };
const retry = async (h, at) => {
  assert.ok(h.state().error); assert.equal(h.connections.current, undefined, 'the failed entry left no activity'); h.page.begin = h.begin;
  await h.page.handle({ type: 'beginCourse' });
  assert.equal(h.state().error, undefined); assert.equal(h.connections.current.id, h.failed, 'the same activity'); assert.equal(h.connections.current.workspace, at);
  return says(h, at);
};

test('an empty folder picked to start in is the seat\'s own; one with files, or another folder, still asks', async () => {
  const empty = folder('empty'), used = folder('used'), other = folder('other');
  fs.writeFileSync(path.join(empty, '.DS_Store'), ''); fs.writeFileSync(path.join(used, 'diary.txt'), 'mine');
  const locked = process.getuid?.() ? folder('locked') : null; // root and Windows read it anyway
  if (locked) fs.chmodSync(locked, 0o000);
  for (const [picked, want] of [[empty, 'full'], [used, 'ask'], ...(locked ? [[locked, 'ask']] : [])]) {
    const h = await pickAndStart(picked);
    assert.deepEqual(h.world.entered, [picked]);
    assert.equal(says(h, picked), want, picked); assert.equal(says(h, other), 'ask', 'the answer is for the picked folder only');
  }
  if (locked) fs.chmodSync(locked, 0o700);
});

// The next day's seat is the same activity. `auto` is the daily refill, which opens no panel.
const nextDay = async (h, auto) => { const next = seat(); tokens.get(next).activity_id = tokens.get(svc.claimToken).activity_id; svc.claimToken = next; h.show(); await h.page.freeStartClaim(auto); };

test('a choice already stored for the folder stays: at the next press, at the daily refill, and when the folder is picked again', async () => {
  for (const level of ['none', 'read']) {
    const mine = folder(`kept-${level}`), h = await pickAndStart(mine), id = h.connections.current.id;
    assert.equal(says(h, mine), 'full', 'control: the start stored the pick');
    await h.context.globalState.update(FOLDER_CONSENT_KEY, writeFolderConsent(h.context.globalState.get(FOLDER_CONSENT_KEY), id, mine, level));
    for (const auto of [false, true]) { await nextDay(h, auto); assert.equal(h.connections.current.id, id); assert.equal(says(h, mine), level, `auto ${auto}`); }
    assert.equal(ui.panels.length, 1, 'the folder in use is not picked again'); assert.deepEqual(h.world.entered, [mine, mine, mine]);
    // Picked again in the panel, as after a disconnect.
    h.page.heldFreeFolder = () => undefined;
    await nextDay(h, false);
    assert.equal(ui.panels.length, 2); assert.equal(says(h, mine), level, 'picked again');
  }
  // A folder in use is not a pick: emptied later, with the question never answered, it still asks.
  const emptied = folder('emptied'), note = path.join(emptied, 'diary.txt'); fs.writeFileSync(note, 'mine');
  const h = await pickAndStart(emptied); fs.rmSync(note);
  for (const auto of [false, true]) { await nextDay(h, auto); assert.equal(says(h, emptied), 'ask', `auto ${auto}`); }
  assert.deepEqual(h.world.entered, [emptied, emptied, emptied]);
});

test('the pick counts only for the same folder while it is still empty', async () => {
  const changes = {
    filled: at => fs.writeFileSync(path.join(at, 'diary.txt'), 'mine'),
    replaced: at => { fs.renameSync(at, `${at}-old`); fs.mkdirSync(at); },
    'linked elsewhere': at => { fs.rmdirSync(at); fs.symlinkSync(folder('another-empty'), at); },
    'moved, with a link left behind': at => { fs.renameSync(at, `${at}-moved`); fs.symlinkSync(`${at}-moved`, at); },
  };
  for (const [what, change] of Object.entries(changes)) {
    const at = folder('changes'), h = await pickAndStart(at, () => { svc.onClaim = () => change(at); });
    assert.deepEqual(h.world.entered, [at], what); assert.equal(says(h, at), 'ask', what);
  }
  // Control: a link that does not change is the folder it names.
  const real = folder('link-target'), link = `${real}-link`; fs.symlinkSync(real, link);
  assert.equal(says(await pickAndStart(link), link), 'full');
});

test('a start that fails stores nothing, and a retry or another folder asks', async () => {
  const first = folder('first'), other = folder('other-empty'), used = folder('other-used'); fs.writeFileSync(path.join(used, 'diary.txt'), 'mine');
  for (const next of [first, other, used]) {
    // Refused before the folder is stored: the candidate stays on the page.
    let h = await pickAndStart(first, h => { h.page.begin = async () => { throw new Error('not now'); }; });
    assert.ok(h.state().error); assert.equal(says(h, first), 'ask');
    h.page.begin = async (profile, commit, selected) => { h.connections.prepare(selected, profile, () => {}, await h.connections.folderOwners(selected)); await commit(selected); h.world.entered.push(selected); return false; };
    if (next !== first) { ui.answer = next; await h.page.handle({ type: 'chooseActivityFolder' }); }
    await h.page.handle({ type: 'beginCourse' });
    assert.deepEqual(h.world.entered, [next]); assert.equal(says(h, next), 'ask', path.basename(next));
  }
  // The folder could not be opened after the choice was stored: the choice goes with the entry.
  let stored;
  const late = folder('late'), h = await pickAndStart(late, h => lateFailure(h, () => { stored = says(h, late); }));
  assert.equal(stored, 'full', 'control: it was stored'); assert.equal(JSON.stringify(h.context.globalState.get(FOLDER_CONSENT_KEY)).includes(late), false, 'nothing is left of it');
  assert.equal(await retry(h, late), 'ask');
});

test('a grant counts only once it is stored: a refused save leaves nothing, in memory or on disk', async () => {
  const held = (m, at) => ['values', 'disk'].filter(where => JSON.stringify(m[where].get(FOLDER_CONSENT_KEY) ?? {}).includes(at));
  // The folder question's own save works again: the person's answer counts and is stored.
  const answers = async (h, at) => {
    const told = []; const off = onFolderConsentChanged(() => told.push(says(h, at)));
    setFolderConsentPresenter(async () => 'full');
    await folderConsentProfile(h.context, tokens.get(svc.claimToken), { servedRoot: CONTAINER });
    off.dispose(); assert.equal(says(h, at), 'full'); assert.deepEqual(told, ['full']); assert.deepEqual(held(h.memory, at), ['values', 'disk']);
  };
  // `only`: the grant's save is refused and the removal is stored. `all`: the removal is refused too.
  for (const which of ['only', 'all']) for (const fails of [true, false]) {
    const at = folder(`refused-${which}`), what = `${which}, entry ${fails ? 'fails' : 'holds'}`;
    let during, saves = 0, after;
    const h = await pickAndStart(at, h => {
      h.memory.refuse = k => k === FOLDER_CONSENT_KEY && (++saves === 1 || which === 'all');
      h.memory.onStore = k => { if (k === FOLDER_CONSENT_KEY) during ??= [held(h.memory, at), says(h, at)]; };
      if (fails) lateFailure(h, () => { after = says(h, at); });
    });
    assert.deepEqual(during, [['values'], 'ask'], `${what}: readable while it is being stored, and does not count`);
    assert.equal(saves, 2, what); assert.deepEqual(h.world.entered, [at]); assert.equal(!!h.state().error, fails, what);
    assert.equal(fails ? after : says(h, at), 'ask', what); assert.deepEqual(held(h.memory, at), [], what);
    // A save of another setting stores the whole state: the grant is not in it.
    await h.context.globalState.update('another.setting', 1); assert.equal(h.memory.disk.get('another.setting'), 1); assert.deepEqual(held(h.memory, at), [], what);
    if (fails) { // The retry, with a file in the folder by now.
      fs.writeFileSync(path.join(at, 'diary.txt'), 'mine');
      assert.equal(await retry(h, at), 'ask', `${what}: the retry asks`);
    }
    h.memory.refuse = () => false; await answers(h, at);
  }

  // Stored, then the entry fails and the removal is refused: closed at once, and gone from disk at the next save of anything.
  const at = folder('removal-refused'); let stored;
  const h = await pickAndStart(at, h => lateFailure(h, () => { stored = [says(h, at), held(h.memory, at)]; h.memory.refuse = k => k === FOLDER_CONSENT_KEY; }));
  assert.deepEqual(stored, ['full', ['values', 'disk']], 'control: it was stored'); assert.deepEqual(held(h.memory, at), ['disk'], 'control: the removal was refused');
  await h.context.globalState.update('another.setting', 1); assert.deepEqual(held(h.memory, at), []);
  assert.equal(await retry(h, at), 'ask'); h.memory.refuse = () => false; await answers(h, at);
});

test('a removal that does not even reach the memory still does not count, and a choice the person made meanwhile stays', async () => {
  const at = folder('stuck'), h = await pickAndStart(at, h => {
    const real = h.memory.state.update; let n = 0;
    h.memory.state.update = async (k, v) => { if (k !== FOLDER_CONSENT_KEY) return real(k, v); if (++n === 1) h.memory.values.set(k, v); throw new Error('closed'); };
    lateFailure(h);
  });
  assert.match(JSON.stringify(h.memory.values.get(FOLDER_CONSENT_KEY)), /"full"/, 'control: the grant is still readable');
  assert.equal(await retry(h, at), 'ask');

  const mine = folder('changed-meanwhile'); let seen;
  const k = await pickAndStart(mine, k => lateFailure(k, async () => {
    const id = k.connections.current.id;
    await k.context.globalState.update(FOLDER_CONSENT_KEY, writeFolderConsent(k.context.globalState.get(FOLDER_CONSENT_KEY), id, mine, 'none'));
    seen = says(k, mine);
  }));
  assert.equal(seen, 'none'); assert.equal(await retry(k, mine), 'none');
});

test('only the file Finder writes may lie in an empty folder', async () => {
  const things = {
    'a folder named .DS_Store': at => { fs.mkdirSync(path.join(at, '.DS_Store')); fs.writeFileSync(path.join(at, '.DS_Store', 'private.txt'), 'mine'); },
    'a link named .DS_Store': at => fs.symlinkSync(folder('elsewhere'), path.join(at, '.DS_Store')),
    '.localized, as in Documents': at => fs.writeFileSync(path.join(at, '.localized'), ''),
    'a hidden file': at => fs.writeFileSync(path.join(at, '.env'), ''),
  };
  for (const [what, put] of Object.entries(things)) { const at = folder('holds'); put(at); assert.equal(says(await pickAndStart(at), at), 'ask', what); }
});

test('the folder question in the store build names no programs and does not call the picked folder foreign', async () => {
  const shown = [];
  for (const d of ['direct', 'mas']) await under(d, async () => {
    const request = new FolderConsentRequest({ id: () => 'q', scope: () => 's', present: async p => { if (p) shown.push(p); return true; } });
    const answer = request.ask('/work'); request.respond('q', 'read'); assert.equal(await answer, 'read');
  });
  assert.deepEqual(shown, [{ id: 'q', folder: '/work' }, { id: 'q', folder: '/work', storeEdition: true }]);
  const FOREIGN = /작업 폴더가 아니에요|실행/;
  assert.match(folderConsentDetail('/work'), FOREIGN, 'control'); assert.doesNotMatch(folderConsentDetail('/work', true), FOREIGN);
});

test('control: the direct build never asks and uses the served folder', async () => {
  svc.claimToken = seat();
  const h = await start('direct', { answer: folder('not-used') });
  await h.page.handle({ type: 'startReady' });
  assert.equal(h.state().freeStart.pickFolder, undefined);
  await h.page.handle({ type: 'freeStartClaim' });
  assert.equal(ui.panels.length, 0); assert.deepEqual(h.world.entered, [CONTAINER]);
  fs.rmSync(CONTAINER, { recursive: true, force: true });
});

test('an open folder is where the panel starts', async () => {
  const open = folder('already-open'); svc.claimToken = seat();
  const h = await start('mas', { open });
  await h.page.handle({ type: 'startReady' }); await h.page.handle({ type: 'freeStartClaim' });
  assert.equal(ui.panels[0].defaultUri.fsPath, open);
});

test('the daily refill uses the seat\'s own folder and never opens a panel by itself', async () => {
  const over = { trial: { state: 'expired', refills_at: Date.now() - 1000, request_limit: 10, requests_used: 10 } };
  const root = folder('refill'), old = seat(over);
  // A window with the seat's folder open: refilled in place.
  let h = await start('mas', { open: root });
  await h.connections.commit(old, tokens.get(old), root);
  svc.claimToken = seat(); tokens.get(svc.claimToken).activity_id = tokens.get(old).activity_id;
  await h.page.handle({ type: 'startReady' });
  for (let i = 0; i < 100 && !h.world.entered.length; i++) await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(h.world.entered, [root]); assert.equal(ui.panels.length, 0); assert.equal(svc.claims, 1);

  // An ended seat with no folder of its own in this window: no panel and no claim until the person presses.
  h = await start('mas', { answer: root });
  h.page.chat.ensureProfile = async () => tokens.get(old);
  await h.page.handle({ type: 'startReady' });
  await new Promise(r => setTimeout(r, 200));
  assert.equal(ui.panels.length, 0); assert.equal(svc.claims, 0);
});

test('a folder an earlier free seat held is taken over after a reinstall; a class folder is not', async () => {
  const mine = folder('kept-after-reinstall');
  await earlier(seat(), mine); fs.writeFileSync(path.join(mine, 'index.html'), '<h1>earlier work</h1>');
  svc.claimToken = seat();
  let h = await start('mas', { answer: mine });
  await h.page.handle({ type: 'startReady' }); await h.page.handle({ type: 'freeStartClaim' });
  assert.deepEqual(h.world.entered, [mine]); assert.equal(fs.readFileSync(path.join(mine, 'index.html'), 'utf8'), '<h1>earlier work</h1>', 'files stay');

  const classroom = folder('class');
  await earlier(seat({ activity_kind: 'classroom', profile_id: 'dental-seminar', workspace_root: classroom }), classroom);
  svc.claimToken = seat();
  h = await start('mas', { answer: classroom });
  await h.page.handle({ type: 'startReady' }); await h.page.handle({ type: 'freeStartClaim' });
  assert.deepEqual(h.world.entered, []); assert.equal(h.state().error, FOLDER_TAKEN_MESSAGE, 'the person can pick another folder');

  // Control: on the direct build a folder outside the free home stays with the seat that holds it.
  const direct = folder('direct-held'); await earlier(seat(), direct);
  const next = seat();
  h = await start('direct');
  assert.throws(() => h.connections.prepare(direct, tokens.get(next), () => {}, undefined), e => e.message === FOLDER_TAKEN_MESSAGE);
});

test('entry without a chosen folder is refused in the store build, and a refused start keeps the folder unused', async () => {
  svc.claimToken = seat();
  let h = await start('mas');
  await h.page.handle({ type: 'startReady' });
  await h.page.handle({ type: 'connectCourse', token: svc.claimToken });
  await h.page.handle({ type: 'beginCourse' });
  assert.deepEqual(h.world.entered, []); assert.equal(h.state().error, '작업 폴더를 선택해 주세요.');

  const picked = folder('refused');
  h = await start('mas', { answer: picked });
  await h.page.handle({ type: 'startReady' });
  svc.refuse = { status: 503, body: { error: { code: 'daily_cap_reached', message: FREE_CLAIM_REFUSALS.daily_cap_reached } } };
  await h.page.handle({ type: 'freeStartClaim' });
  assert.equal(svc.claims, 1); assert.deepEqual(h.world.entered, []); assert.deepEqual(fs.readdirSync(picked), []);
  assert.equal(h.state().freeStart.refusal.code, 'daily_cap_reached'); assert.doesNotMatch(h.state().freeStart.refusal.message, OUTSIDE);
});
