// REQ-STUDIO-EXTERNAL-INSTRUCTIONS — a minors' seat takes no external instructions; every other seat keeps them.
// The real command and a real turn of the provider; vscode, the model and the network are scripted.
//   node --experimental-strip-types test/external-instructions-seat.smoke.mjs
import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import vm from 'node:vm';
import * as fs from 'node:fs';
import * as os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const require = createRequire(import.meta.url), extension = fileURLToPath(new URL('..', import.meta.url));
const copy = v => JSON.parse(JSON.stringify(v));
const bundle = await build({
  stdin: { contents: `export {ChatPanelProvider} from './src/chatPanelProvider'; export {registerExternalSkillCommands} from './src/externalSkillCommands';
    export {FOLDER_CONSENT_KEY} from './src/folderConsent'; export {LAST_SEAT_CHILD_KEY, NO_EXTERNAL_INSTRUCTIONS} from './src/childSeatReport';
    export {SAVED_LINK_SAFETY_KEY, savedLinkSafetyFrom, linkSeatKey} from './src/browserSafetyHelpers';`, resolveDir: extension, loader: 'ts' },
  bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false, logLevel: 'silent',
  plugins: [{ name: 'scripted-runtime', setup(b) {
    b.onResolve({ filter: /^\.\/(proxyClient|activityConnections)$/ }, a => a.importer.endsWith('/chatPanelProvider.ts') ? { path: a.path.slice(2), namespace: 'runtime' } : undefined);
    b.onLoad({ filter: /.*/, namespace: 'runtime' }, a => ({ loader: 'ts', resolveDir: extension, contents: a.path === 'proxyClient'
      ? `export * from ${JSON.stringify(path.join(extension, 'src/proxyClient.ts'))}; export const proxyChat=(a)=>globalThis.runtime.proxy(a); export const verifyActivity=async()=>{};`
      : `export * from ${JSON.stringify(path.join(extension, 'src/activityConnections.ts'))}; export const activityConnections=()=>globalThis.runtime.connections;` }));
  } }],
});
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hps-external-seat-')));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const TOKEN = 'synthetic-token', RULE = 'Preserve the keyboard shape.';
const SKILL = `---\nname: demo-skill\ndescription: Keep the keyboard recognizable.\nlicense: MIT\ncapabilities: [read]\n---\n${RULE}\n`;
const ux = { coach: { naming_mode: 'fixed', fallback_name: '코치' } };
const MINORS = { profile_id: 'minors', activity_kind: 'classroom', activity_id: 'act-1', minor_cohort: true, game: { template_tier: 'website' }, ux };
const ADULT = { ...MINORS, profile_id: 'adults', minor_cohort: false };
const KEEPS = {
  'an adult class': ADULT,
  'the free start (tier not known)': { profile_id: 'free', activity_kind: 'trial', activity_id: 'act-1', ux },
  'personal work': { profile_id: 'own', activity_kind: 'personal', activity_id: 'act-1', ux },
};

function fixture(profile) {
  const root = fs.mkdtempSync(path.join(tmp, 'work-')), storage = fs.mkdtempSync(path.join(tmp, 'storage-'));
  const sent = [], asked = [], shown = [], requests = [], contexts = [], history = [], state = new Map(), global = new Map(), secrets = { token: TOKEN };
  const connections = { scope: 'a1', current: { service: 'http://127.0.0.1:1/v1', serverId: 'srv' }, token: async () => TOKEN, acquire: () => () => {} };
  const runtime = { connections, proxy: async a => { sent.push(a.userText); a.onDelta?.('네'); return { text: '네', toolUses: [] }; } };
  let command;
  const inputs = ['https://github.com/example/skills', 'main', 'skill'];
  const vscode = {
    env: { appName: 'HypeProof Studio' },
    workspace: { isTrusted: true, workspaceFolders: [{ uri: { scheme: 'file', fsPath: root } }], openTextDocument: async d => d,
      createFileSystemWatcher: () => ({ onDidCreate() {}, onDidDelete() {}, onDidChange() {}, dispose() {} }),
      getConfiguration: () => ({ get: (k, f) => ({ coachRuntime: 'proxy', proxyUrl: 'http://127.0.0.1:1/v1' })[k] ?? f }) },
    window: { createOutputChannel: () => ({ appendLine() {} }), showTextDocument: async () => {}, showWarningMessage: async m => { shown.push(m); },
      showInformationMessage: async (m, _o, ...buttons) => { shown.push(m); return buttons.find(b => b === '선택하여 사용'); },
      showQuickPick: async items => { asked.push('pick'); return items[0]; }, showInputBox: async () => { asked.push('input'); return inputs.shift(); },
      withProgress: async (_o, task) => task({}, { isCancellationRequested: false, onCancellationRequested: () => ({ dispose() {} }) }) },
    commands: { executeCommand: async (...c) => { contexts.push(c); }, registerCommand: (_id, run) => { command = run; return { dispose() {} }; } },
    RelativePattern: class {}, Uri: { file: fsPath => ({ fsPath }), joinPath: (u, ...n) => ({ fsPath: path.join(u.fsPath, ...n) }) },
    ProgressLocation: { Window: 10, Notification: 15 },
  };
  const blob = createHash('sha1').update(`blob ${Buffer.byteLength(SKILL)}\0`).update(SKILL).digest('hex');
  const github = async url => {
    requests.push(String(url)); const json = v => new Response(JSON.stringify(v));
    if (url.includes('/commits/')) return json({ sha: 'a'.repeat(40), commit: { tree: { sha: 'c'.repeat(40) } } });
    if (url.endsWith('/git/trees/' + 'c'.repeat(40))) return json({ tree: [{ path: 'skill', type: 'tree', mode: '040000', sha: 'd'.repeat(40) }] });
    if (url.includes('/git/trees/')) return json({ tree: [{ path: 'SKILL.md', type: 'blob', mode: '100644', sha: blob, size: Buffer.byteLength(SKILL) }] });
    return new Response(SKILL);
  };
  const module = { exports: {} };
  vm.runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, runtime, console, process: { ...process, env: { PATH: process.env.PATH } },
    require: id => id === 'vscode' ? vscode : require(id), Buffer, URL, TextEncoder, TextDecoder, AbortController, AbortSignal, DOMException, crypto: globalThis.crypto,
    setTimeout, clearTimeout, setInterval, clearInterval, performance, structuredClone, fetch: github });
  const M = module.exports, h = Object.create(M.ChatPanelProvider.prototype);
  const context = { globalStorageUri: { fsPath: storage }, subscriptions: [], secrets: { get: async () => secrets.token },
    workspaceState: { get: (k, f) => state.get(k) ?? f, update: async (k, v) => { state.set(k, v); } }, globalState: { get: k => global.get(k), update: async (k, v) => { global.set(k, v); } } };
  const sit = p => { h.cachedProfile = p; h.ensureProfile = async () => p; };
  Object.assign(h, {
    context, nativeHistoryScope: 'task-a', pendingSends: 0, activeStreams: new Map(), delegationControls: new Map(), turnTimelines: new Map(), turnRequests: new Map(),
    _instructorMode: { isInstructor: false, onTurnSuccess() {}, async revertModelOnTurnError() {} }, accessState: null, servedWorkspaceRoot: null,
    getHistory: () => history, appendHistory: async items => { for (const it of items) history.push(copy(it)); }, post: async () => {}, postConfig: async () => {},
    getCoach: () => ({ name: '코치', personality: '', configured: true }), loadAccess: async () => {}, pullQuestResultFromPreview: async () => {},
    elementQueue: { take: () => undefined }, verifySession: { running: false, takeCoachContext: () => null, endTurn() {} }, isCurriculumRuntimeEnabled: () => false,
    takeProjectSwitchBrief: async () => null, isLearningWikiEnabled: () => false, prepareObservation: async () => null, crBlobSinkFor: () => undefined,
    savePastedImages: async () => ({ note: '' }), commitAttachedImages: () => '', resolveCoachCwd: () => root, crSdkResults: { reset() {}, onToolUse() {}, onToolResult() {} },
    liveServer: { currentUrl: () => undefined }, buildBrowserMcpHost: () => ({}), saveAgentMdIfPresent: async () => {}, observationWrites: Promise.resolve(),
    sitePublisher: () => ({ available: () => false }), provenanceRecorder: () => null, turnRequestScope: () => JSON.stringify(['a1', 'task-a']),
  });
  sit(profile);
  global.set(M.FOLDER_CONSENT_KEY, { 'act-1': { [root]: { level: 'read', at: 1 } } });
  M.registerExternalSkillCommands(context, () => h.externalInstructionsClosed());
  let n = 0;
  const turn = async () => { const before = sent.length; await h.handleMessage({ type: 'sendMessage', activityId: 'a1', text: '다음은?', history: [], toolMode: 'auto', userMessageId: `u${++n}` });
    assert.equal(sent.length, before + 1, 'the turn reached the model'); return sent.at(-1); };
  return { M, h, global, state, secrets, sit, run: () => command(), turn, asked, shown, requests, contexts };
}
const nothingOpened = f => { assert.deepEqual(f.asked, [], 'no list and no address box'); assert.deepEqual(f.requests, []); assert.equal(f.state.size, 0); assert.deepEqual(f.shown, [f.M.NO_EXTERNAL_INSTRUCTIONS]); };

test('a minors\' seat: the command called anyway opens nothing and asks the network nothing', async () => {
  const f = fixture(MINORS); await f.run(); nothingOpened(f);
});

for (const [name, profile] of Object.entries(KEEPS)) test(`control, ${name}: import works and joins the turn`, async () => {
  const f = fixture(profile); await f.run();
  assert.ok(f.requests.length > 0); assert.ok((await f.turn()).includes(RULE));
});

test('a selection made earlier in the same folder does not join a minors\' turn, and is still there for an adult', async () => {
  const f = fixture(ADULT); await f.run(); assert.ok((await f.turn()).includes(RULE));
  f.sit(MINORS); const text = await f.turn();
  assert.ok(text.includes('다음은?')); assert.ok(!text.includes(RULE) && !text.includes('external-instruction-skills'));
  f.sit(ADULT); assert.ok((await f.turn()).includes(RULE));
});

test('no profile loaded: what this seat, or this computer without a code, was served last decides', async () => {
  const f = fixture(null);
  f.global.set(f.M.SAVED_LINK_SAFETY_KEY, f.M.savedLinkSafetyFrom({ minor_cohort: true }, f.M.linkSeatKey(TOKEN), 1)); await f.run(); nothingOpened(f);
  const g = fixture(null); g.secrets.token = undefined; g.global.set(g.M.LAST_SEAT_CHILD_KEY, true); await g.run(); nothingOpened(g);
  const open = fixture(null); await open.run(); assert.ok(open.asked.length > 0, 'control: an unknown seat is not closed');
});

test('the instructor\'s own seat keeps it, also for a minors\' class', async () => {
  const f = fixture(MINORS); f.h.instructorSeat = true; await f.run();
  assert.ok(f.requests.length > 0); assert.equal(await f.h.externalInstructionsClosed(MINORS), false);
});

test('both title-bar buttons and the palette entry follow the seat', async () => {
  const menus = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).contributes.menus;
  const when = menu => menus[menu].filter(m => m.command === 'hypeproof-chat.externalSkills').map(m => m.when);
  const SEAT = '!hypeproof-chat.reportInstead || hypeproofChat.instructorSeat';
  assert.deepEqual(when('view/title'), [`view == hypeproof-chat.panel && (${SEAT})`]);
  assert.deepEqual(when('editor/title'), [`activeWebviewPanelId == 'hypeproof.start' && (${SEAT})`]);
  assert.deepEqual(when('commandPalette'), [SEAT]);
  // The key is published when a profile is served: the start page can stand open before any chat view has.
  const f = fixture(null); f.contexts.length = 0;
  for (const p of [MINORS, ADULT]) await f.h.rememberLinkSafety(p, TOKEN);
  assert.deepEqual(f.contexts.filter(c => c[1] === 'hypeproof-chat.reportInstead').map(c => c[2]), [true, false]);
});
