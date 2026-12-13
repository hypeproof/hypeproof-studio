// REQ-STUDIO-MAS-AI-CONSENT, REQ-STUDIO-MAS-ACCOUNT-DELETION (and the entries that need an account seat) — App Store Guidelines 5.1.2(i) and 5.1.1(v).
// The real senders run against a counting fetch under both distributions: `direct` is the positive control.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { build } from 'esbuild';
import { configureDistribution, masStartMessageRefusal, MAS_REFUSAL } from '../src/distribution.ts';
import { reportRecipient } from '../src/reportProblemHelpers.ts';
import {
  AI_CONSENT_MISSING, AI_CONSENT_POLICY_URL, AI_CONSENT_VERSION, AI_PROVIDERS, aiConsentDetail, aiConsentGranted,
  aiConsentRequired, assertAiConsent, configureAiConsent, ensureAiConsent, withdrawAiConsent,
} from '../src/aiConsent.ts';
import { proxyChat } from '../src/proxyClient.ts';
import { completeSkillRequest } from '../src/skillSession.ts';
import { transcribeClip } from '../src/voiceHost.ts';
import { ImageEditClient } from '../src/imageEditClient.ts';
import { postAgentRun } from '../src/consultTool.ts';
import { AccountSession, ACCOUNT_DELETED, ACCOUNT_DELETE_COPY, ACCOUNT_DELETE_FAILED, ACCOUNT_DELETE_SESSION_OVER, ACCOUNT_DELETE_UNKNOWN, ACCOUNT_SECRET_KEY } from '../src/accountSession.ts';

const SRC = new URL('../src/', import.meta.url);
const read = (file) => readFileSync(new URL(file, SRC), 'utf8');
const BASE = 'http://127.0.0.1:9/v1';

async function under(distribution, stored, work) {
  const state = { stored, asked: 0, answer: true, saves: [] };
  configureDistribution(distribution);
  configureAiConsent({
    stored: () => state.stored,
    save: async (v) => { state.saves.push(v); state.stored = v; },
    ask: async () => { state.asked++; await new Promise(r => setImmediate(r)); return state.answer; },
  });
  try { return await work(state); } finally { configureDistribution('direct'); configureAiConsent(undefined); }
}

test('only a Mac App Store build asks, and only the current version counts as an answer', async () => {
  assert.equal(aiConsentGranted(AI_CONSENT_VERSION), true);
  for (const other of [undefined, null, '', true, '2026-01-01']) assert.equal(aiConsentGranted(other), false, String(other));
  await under('direct', undefined, async (s) => {
    assert.equal(aiConsentRequired(), false);
    assert.equal(await ensureAiConsent(), true);
    assert.doesNotThrow(assertAiConsent);
    assert.equal(s.asked, 0, 'the direct download never asks');
  });
  await under('mas', undefined, async (s) => {
    assert.equal(aiConsentRequired(), true);
    assert.throws(assertAiConsent, (e) => e.name === 'AiConsentError' && e.message === AI_CONSENT_MISSING);
    assert.deepEqual(await Promise.all([ensureAiConsent(), ensureAiConsent()]), [true, true]);
    assert.equal(s.asked, 1, 'two waiting actions share one dialog');
    assert.equal(aiConsentRequired(), false);
    await withdrawAiConsent();
    assert.equal(aiConsentRequired(), true, 'withdrawal asks again');
  });
});

test('a refusal, a failed dialog, a failed save and a missing host all mean no', async () => {
  await under('mas', undefined, async (s) => {
    s.answer = false;
    assert.equal(await ensureAiConsent(), false);
    assert.deepEqual(s.saves, []);
    s.answer = true;
    assert.equal(await ensureAiConsent(), true, 'a refusal is not remembered: the next send asks again');
  });
  for (const broken of [{ ask: async () => { throw new Error('dialog'); } }, { save: async () => { throw new Error('disk'); } }, { save: async () => {} }]) {
    configureDistribution('mas');
    configureAiConsent({ stored: () => undefined, save: async () => {}, ask: async () => true, ...broken });
    assert.equal(await ensureAiConsent(), false);
  }
  configureAiConsent(undefined);
  assert.equal(await ensureAiConsent(), false, 'before activation');
  assert.throws(assertAiConsent);
  configureDistribution('direct');
});

test('the dialog names every provider and the app\'s own list matches the iPhone app\'s version', () => {
  const text = aiConsentDetail();
  for (const name of ['Anthropic (Claude)', 'TypeSafe (Jev)', 'OpenAI', 'Google (Gemini)', 'Z.ai (GLM)']) assert.ok(text.includes(name), name);
  assert.ok(AI_PROVIDERS.every(p => p.use.length > 5));
  assert.match(AI_CONSENT_POLICY_URL, /^https:\/\/hypeproof-ai\.xyz\/privacy-policy#ai-providers$/);
  const ios = readFileSync(new URL('../../../apps/studio-native/ios/Sources/StudioCore/AIProviderConsent.swift', import.meta.url), 'utf8');
  for (const [, name] of ios.matchAll(/Provider\(name: "([^"]+)"/g)) assert.ok(text.includes(name), `the iPhone list names ${name}`);
});

/** Each real sender, driven to its one request. `calls` counts what left the app. */
const account = (fetch) => {
  const store = new Map([[ACCOUNT_SECRET_KEY, JSON.stringify({ service: BASE, accessToken: 'a', refreshToken: 'r', sessionId: 's', expiresAt: 9e15 })]]);
  return new AccountSession({ service: BASE, site: 'http://localhost:1', label: 't', fetch, openBrowser: async () => true, secrets: { get: async k => store.get(k), store: async (k, v) => void store.set(k, v), delete: async k => void store.delete(k) } });
};
const SENDERS = {
  'proxyClient.ts': () => proxyChat({ proxyUrl: BASE, model: 'm', token: 't', history: [], userText: 'hi', onDelta() {} }),
  'skillSession.ts': (f) => completeSkillRequest(f, { proxyUrl: BASE, baseHeaders: {}, binding: {}, prompt: 'p', headers: {} }),
  'voiceHost.ts': (f) => transcribeClip({ proxyUrl: BASE, token: 't', request: { mime: 'audio/webm', seconds: 1, audio: 'AAAA' }, fetchImpl: f }),
  'imageEditClient.ts': () => new ImageEditClient({ token: 't', proxyUrl: BASE }).start('00000000-0000-4000-8000-000000000000', {}),
  'consultTool.ts': (f) => postAgentRun({ fetch: f, gatewayUrl: BASE, agent: 'a', body: '{}', token: 't', headers: {} }),
  'accountSession.ts': (f) => account(f).reflectionRequest('s', '/turns', { id: 'x', text: 'hi', revision: 0 }),
};
test('no sender lets a request out before consent; each one sends after it, and on the direct build', async () => {
  const realFetch = globalThis.fetch;
  try {
    for (const [file, send] of Object.entries(SENDERS)) {
      const run = async () => {
        let calls = 0;
        const counting = async () => { calls++; return new Response('{}', { status: 500, headers: { 'content-type': 'application/json' } }); };
        globalThis.fetch = counting;
        let result, error;
        try { result = await send(counting); } catch (e) { error = e; }
        return { calls, result, error };
      };
      const blocked = await under('mas', undefined, async (s) => { const r = await run(); assert.equal(s.asked, 0, `${file}: the last door never asks`); return r; });
      assert.equal(blocked.calls, 0, `${file} sent before consent`);
      assert.ok(blocked.error?.name === 'AiConsentError' || blocked.result?.ok === false || blocked.result?.kind === 'error', `${file} reports the refusal`);
      assert.equal((await under('mas', AI_CONSENT_VERSION, run)).calls, 1, `${file} sends after consent`);
      assert.equal((await under('direct', undefined, run)).calls, 1, `${file} is unchanged on direct`);
    }
  } finally { globalThis.fetch = realFetch; }
});

/** The Service routes that hand a person's content to an AI provider, as the extension spells them when it sends. */
const AI_ROUTE = /["'`](?:\$\{[^}]*\})?\/(?:v1\/)?(?:chat\/completions|voice\/transcribe|image-edits|observations\/assess|me\/reflection)["'`]|fetch\(agentRunUrl\(/;
const DOOR = /\bassertAiConsent\(\)|\baiConsentRequired\(\)/;
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const senders = (files) => files.filter(([, s]) => AI_ROUTE.test(code(s)));
test('every file that names an AI route has a last door and is driven or pinned here', () => {
  const all = readdirSync(SRC, { recursive: true }).map(String).filter(f => f.endsWith('.ts')).map(f => [f, read(f)]);
  const found = senders(all);
  assert.deepEqual(found.map(([f]) => f).sort(), [...Object.keys(SENDERS), 'chatPanelProvider.ts'].sort(), 'a new sender needs a door and a row in SENDERS');
  for (const [file, s] of found) assert.match(code(s), DOOR, file);
  // The one sender inside the panel: the door stands between the learner's confirmation and the request.
  const panel = code(read('chatPanelProvider.ts'));
  const at = panel.indexOf("'/observations/assess'");
  assert.match(panel.slice(at - 200, at), /assertAiConsent\(\);\s*const response=await fetch\(/);
  // Negative control: the scan sees an unguarded sender.
  const planted = [['x.ts', 'await fetch(base + "/chat/completions", {})']];
  assert.equal(senders(planted).length, 1);
  assert.doesNotMatch(planted[0][1], DOOR);
});

const bundle = await build({
  stdin: { contents: `export { ChatPanelProvider } from './src/chatPanelProvider.ts'; export { StartPage } from './src/startPage.ts';
    export { configureDistribution } from './src/distribution.ts'; export { registerAiConsent, reviewAiConsent } from './src/aiConsentHost.ts';
    export { aiConsentRequired } from './src/aiConsent.ts';`, resolveDir: new URL('..', import.meta.url).pathname, loader: 'ts' },
  bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false, logLevel: 'silent',
});
function hostWorld() {
  const w = { dialogs: [], answers: [], opened: [], memory: new Map(), infos: [] };
  const dialog = async (message, options, ...items) => {
    if (!options?.modal) { w.infos.push(message); return undefined; }
    w.dialogs.push({ message, detail: options.detail, items });
    const title = w.answers.shift();
    return items.find(i => i.title === title);
  };
  const vscode = {
    env: { appName: 'HypeProof Studio', openExternal: async (u) => { w.opened.push(String(u)); return true; } },
    Uri: { parse: (s) => s },
    window: { showInformationMessage: dialog, showWarningMessage: dialog },
    commands: { executeCommand: async () => undefined },
    workspace: { getConfiguration: () => ({ get: (_k, fallback) => fallback }) },
  };
  const module = { exports: {} }, require = createRequire(import.meta.url);
  vm.runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, require: id => id === 'vscode' ? vscode : require(id), console, Buffer, process, setTimeout, clearTimeout, setInterval, clearInterval, setImmediate, queueMicrotask, structuredClone, AbortController, AbortSignal, URL, URLSearchParams, TextEncoder, TextDecoder, Response, Headers, crypto: globalThis.crypto, fetch: () => assert.fail('no network expected') });
  const context = { subscriptions: [], globalState: { get: k => w.memory.get(k), update: async (k, v) => { if (v === undefined) w.memory.delete(k); else w.memory.set(k, v); } } };
  return Object.assign(w, module.exports, { context });
}
const AGREE = '동의하고 보내기', DECLINE = '보내지 않기', POLICY = '개인정보처리방침 보기';

test('the chat send asks first, keeps the words on a refusal, and goes on after consent', async () => {
  const w = hostWorld();
  w.configureDistribution('mas'); w.registerAiConsent(w.context);
  const host = () => {
    const posts = [];
    // beginPlanTurn is the send's next step: reaching it proves that the send went past the consent.
    return Object.assign(Object.create(w.ChatPanelProvider.prototype), { posts, pendingSends: 0, beginPlanTurn() { posts.push({ type: 'went on', held: this.pendingSends }); throw new Error('went on'); }, imageStaging: { name: () => 'cat.png' }, post: async (m) => { posts.push(m); }, postHistory: async () => { posts.push({ type: 'history' }); } });
  };
  const send = async (h, world = w) => { try { await world.ChatPanelProvider.prototype.handleSend.call(h, '홈페이지 만들어 줘', [], ['data:image/png;base64,AAAA'], undefined, ['photo-1']); } catch (e) { assert.equal(e.message, 'went on'); } };
  const went = (h) => h.posts.some(m => m.type === 'went on' && m.held === 1);

  w.answers = [DECLINE];
  let h = host(); await send(h);
  assert.equal(w.dialogs.length, 1);
  assert.equal(h.posts[0].type, 'inputRejected'); assert.equal(h.posts[0].text, '홈페이지 만들어 줘');
  assert.deepEqual([...h.posts[0].images], ['data:image/png;base64,AAAA']); assert.match(h.posts[0].notice, /동의하지 않아/);
  assert.deepEqual(JSON.parse(JSON.stringify(h.posts[0].photos)), [{ id: 'photo-1', name: 'cat.png' }], 'the attached photo goes back too');
  assert.equal(went(h), false); assert.equal(h.pendingSends, 0, 'the refused send gives its slot back');

  w.answers = [POLICY, AGREE];
  h = host(); await send(h);
  assert.deepEqual(w.opened, [AI_CONSENT_POLICY_URL]);
  assert.equal(w.dialogs.length, 3, 'reading the policy brings the question back');
  assert.ok(went(h), 'the same send continues');
  assert.equal(w.memory.get('hps.aiProviderConsentVersion'), AI_CONSENT_VERSION);

  h = host(); await send(h);
  assert.equal(w.dialogs.length, 3, 'asked once');

  w.answers = ['동의 거두기']; await w.reviewAiConsent();
  assert.equal(w.aiConsentRequired(), true);

  const d = hostWorld(); d.registerAiConsent(d.context);
  h = Object.assign(Object.create(d.ChatPanelProvider.prototype), host()); h.posts.length = 0;
  await send(h, d);
  assert.equal(d.dialogs.length, 0); assert.ok(went(h), 'direct: no question');
});

function accountWorld(answer) {
  const w = { calls: [], invalidated: [], store: new Map([[ACCOUNT_SECRET_KEY, JSON.stringify({ service: BASE, accessToken: 'secret-a', refreshToken: 'secret-r', sessionId: 'session-one', expiresAt: 9e15 })]]) };
  w.session = new AccountSession({
    service: BASE, site: 'http://localhost:1', label: 't', openBrowser: async () => true, invalidated: async id => { w.invalidated.push(id); },
    secrets: { get: async k => w.store.get(k), store: async (k, v) => void w.store.set(k, v), delete: async k => void w.store.delete(k) },
    fetch: async (url, init) => { w.calls.push({ path: new URL(url).pathname, method: init.method, body: init.body && JSON.parse(init.body), auth: init.headers.authorization }); return answer(); },
  });
  return w;
}
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
test('deleting the account: only the Service\'s ok removes this Mac\'s sign-in', async () => {
  const done = accountWorld(() => json(200, { ok: true }));
  await done.session.deleteAccount();
  assert.deepEqual(done.calls, [{ path: '/v1/me', method: 'DELETE', body: { confirmation: 'DELETE' }, auth: 'Bearer secret-a' }]);
  assert.equal(done.store.size, 0); assert.deepEqual(done.invalidated, ['session-one']);
  assert.equal(done.session.view().status, 'signedOut'); assert.equal(done.session.view().message, ACCOUNT_DELETED);

  for (const [answer, message] of [
    [() => json(400, { error: 'confirmation_required' }), ACCOUNT_DELETE_FAILED],
    [() => json(500, { error: 'internal' }), ACCOUNT_DELETE_UNKNOWN],
    [() => new Response('bad gateway', { status: 502 }), ACCOUNT_DELETE_UNKNOWN],
    [() => json(200, {}), ACCOUNT_DELETE_UNKNOWN],
    [() => { throw new Error('offline'); }, ACCOUNT_DELETE_UNKNOWN],
  ]) {
    const kept = accountWorld(answer);
    await assert.rejects(kept.session.deleteAccount(), e => e.message === message);
    assert.equal(kept.store.size, 1, 'the sign-in stays'); assert.deepEqual(kept.invalidated, []);
  }
  // The retry after a lost answer: the Service has no such session any more.
  const retried = accountWorld(() => json(401, { error: 'session_revoked' }));
  await retried.session.deleteAccount();
  assert.equal(retried.store.size, 0); assert.deepEqual(retried.invalidated, ['session-one']);
  assert.equal(retried.session.view().message, ACCOUNT_DELETE_SESSION_OVER);
});

test('the start page deletes only after the explicit button, and only in a Mac App Store build', async () => {
  const run = async (distribution, picked, streaming = false) => {
    const w = hostWorld(); w.configureDistribution(distribution); w.answers = [picked];
    const did = [];
    const page = Object.assign(Object.create(w.StartPage.prototype), {
      chat: { hasActiveStream: () => streaming }, refresh: async () => { did.push('refresh'); },
      accounts: { view: () => ({ status: 'signedIn' }), deleteAccount: async () => { did.push('delete'); }, openAccount: async () => { did.push('open'); } },
    });
    await w.StartPage.prototype.handle.call(page, { type: 'accountDelete' });
    return { did, dialogs: w.dialogs, error: page.error };
  };
  const yes = await run('mas', ACCOUNT_DELETE_COPY.confirm);
  assert.deepEqual(yes.did, ['delete', 'refresh']);
  assert.equal(yes.dialogs[0].items[0].title, ACCOUNT_DELETE_COPY.export, 'Enter presses the first button: never the deletion');
  assert.match(yes.dialogs[0].detail, /되돌릴 수 없어요/);
  assert.deepEqual((await run('mas', ACCOUNT_DELETE_COPY.cancel)).did, ['refresh']);
  assert.deepEqual((await run('mas', undefined)).did, ['refresh'], 'Escape');
  assert.deepEqual((await run('mas', ACCOUNT_DELETE_COPY.export)).did, ['open', 'refresh']);
  const busy = await run('mas', ACCOUNT_DELETE_COPY.confirm, true);
  assert.deepEqual(busy.did, ['refresh']); assert.equal(busy.dialogs.length, 0); assert.match(busy.error, /진행 중인 작업/);
  const direct = await run('direct', ACCOUNT_DELETE_COPY.confirm);
  assert.deepEqual(direct.did, ['refresh']); assert.equal(direct.dialogs.length, 0);
});

test('a problem report names the provider that sorts it in the store build', () => {
  configureDistribution('mas');
  try { assert.equal(reportRecipient('https://api.invalid/v1'), 'Studio 운영팀 (문제 신고 채널, AI 제공자 TypeSafe(Jev)가 설명을 읽고 분류) · api.invalid'); }
  finally { configureDistribution('direct'); }
  assert.equal(reportRecipient('https://api.invalid/v1'), 'Studio 운영팀 (문제 신고 채널) · api.invalid');
});

test('the entries that need an account seat are hidden and refused in the store build', () => {
  const ext = code(read('extension.ts')), phone = code(read('mobileConversationHost.ts'));
  assert.match(ext, /if\(accounts&&!masDistribution\(\)\)reflectionStatus\.show\(\);/);
  assert.match(ext, /registerCommand\('hypeproof-chat\.personalReflection',async\(\)=>\{\s*if\(refuseOnMas\('accountSeat'\)\)return;/);
  assert.match(phone, /if\(!masDistribution\(\)\)status\.show\(\);/);
  assert.match(phone, /registerCommand\(MOBILE_CONVERSATION_COMMAND,async\(\)=>\{\s*if\(refuseOnChildSeat\('connections'\)\)return;\s*if\(refuseOnMas\('accountSeat'\)\)return;/);
  const palette = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).contributes.menus.commandPalette;
  for (const command of ['hypeproof-chat.personalReflection', 'hypeproof-chat.shareConversationWithPhone'])
    assert.deepEqual(palette.filter(m => m.command === command), [{ command, when: '!hypeproof-chat.masDistribution' }]);
  assert.equal(masStartMessageRefusal('openPersonalReflection', 'mas'), MAS_REFUSAL.accountSeat);
  assert.equal(masStartMessageRefusal('openPersonalReflection', 'direct'), null);
});

test('signing out or deleting the account clears this Mac\'s answer, in the store build only', () => {
  const ext = code(read('extension.ts'));
  assert.match(ext, /invalidated: async sessionId => \{\s*if \(masDistribution\(\)\) await withdrawAiConsent\(\);/);
  assert.ok(ext.indexOf('registerAiConsent(context)') > ext.indexOf('configureDistribution(readDistribution('), 'the port is set after the distribution');
});
