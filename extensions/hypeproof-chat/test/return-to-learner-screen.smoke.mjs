// #5424 (c) — 학생 모드로 돌아가기 changes the screen, with no account and a typed instructor token on this computer.
// The typed token stays (#4934); the learner choice is stored for this computer, so the panel is the learner start
// (no Chalk tab notice, no instructor band). [강사 토큰 입력] stores the instructor choice again and the Chalk tab comes back.
// During a rehearsal the return is refused with its sentence and nothing changes.
// The provider harness is the one in instructor-start-seat.smoke.mjs (real prototype, real ChalkContractHost).
// Run: node --experimental-strip-types test/return-to-learner-screen.smoke.mjs
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const ext = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const bundle = await build({
  stdin: { contents: [
    "export { ChatPanelProvider } from './src/chatPanelProvider';",
    "export { ISSUER_TOKEN_KEY } from './src/mintStudentTokenHelpers';",
    "export { ACTIVITY_TOKEN_KEY as TOKEN_KEY } from './src/activityConnections';",
    "export { ChalkContractHost } from './src/chalkContract';",
    "export * as Seat from './src/instructorSeatChoice';",
    "export { REHEARSAL_RETURN_KEY } from './src/rehearsalSeat';",
  ].join('\n'), resolveDir: ext, loader: 'ts' },
  bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false, logLevel: 'error',
});
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'return-to-learner-screen-')));
const work = path.join(tmp, 'work'); fs.mkdirSync(work);
const home = path.join(tmp, 'home'); fs.mkdirSync(home);
const toUri = p => ({ fsPath: p, path: p, scheme: 'file' });
const inert = { get: (t, k) => (k in t ? t[k] : typeof k === 'symbol' ? undefined : new Proxy(function () {}, inert)), apply: () => new Proxy(function () {}, inert), construct: () => new Proxy({}, inert) };
let runtime = 'chalk-extension';
const commands = [];
const ws = { folder: work };
const vscode = new Proxy({
  env: { appName: 'HypeProof Studio' },
  window: { showWarningMessage: async () => undefined, showInformationMessage: async () => undefined, withProgress: async (_o, task) => task({ report() {} }), createOutputChannel: () => ({ appendLine() {} }) },
  ProgressLocation: { Window: 10, Notification: 15 },
  workspace: { getConfiguration: () => ({ get: (k, fallback) => (k === 'instructorRuntime' ? runtime : fallback) }), get workspaceFolders() { return [{ uri: toUri(ws.folder), name: 'w' }]; }, textDocuments: [] },
  Uri: { joinPath: () => toUri('/ext'), file: toUri },
  ViewColumn: { One: 1 },
  commands: { executeCommand: async (...a) => { commands.push(a); return undefined; }, registerCommand: () => ({ dispose() {} }) },
  EventEmitter: class { event = () => ({ dispose() {} }); fire() {} dispose() {} },
}, inert);
const unref = fn => (...a) => { const t = fn(...a); t?.unref?.(); return t; };
const mod = { exports: {} };
vm.runInNewContext(bundle.outputFiles[0].text, { module: mod, exports: mod.exports, require: id => (id === 'vscode' ? vscode : require(id)), console, Buffer, process, crypto: globalThis.crypto, Response, URL, AbortController, AbortSignal, setTimeout: unref(setTimeout), clearTimeout, setInterval: unref(setInterval), clearInterval,
  __filename: path.join(ext, 'src/extension.ts'), __dirname: ext, TextEncoder, TextDecoder, structuredClone, queueMicrotask, performance, URLSearchParams, Headers, Request, fetch: async () => new Response('{}', { status: 200 }) });
const { ChatPanelProvider, ISSUER_TOKEN_KEY, TOKEN_KEY, ChalkContractHost, Seat, REHEARSAL_RETURN_KEY } = mod.exports;
assert.ok(ChatPanelProvider && ISSUER_TOKEN_KEY && TOKEN_KEY && ChalkContractHost && Seat && REHEARSAL_RETURN_KEY, 'bundle exports');

const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const LIVE = `${b64({ u: 'learner-1', c: 'cohort-1', p: 'profile-1', exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;
// A sentinel stands in for the instructor credential: it must never reach an argument, a log or an output.
const personal = { profile_id: 'p', activity_id: 'a'.repeat(64), activity_kind: 'personal', minor_cohort: false, sdk_tools: { read: true, write: true, shell: true }, tools: {}, learning_wiki: { enabled: true } };
const HISTORY = [];
const ACTIVATE = 'hypeproof.chalk.activateInstructor';

function instructorMode(verdict) {
  const base = {
    _v: null, pending: null,
    get isInstructor() { return this._v; },
    get verifiedServerUrl() { return undefined; },
    async checkInstructorMode(issuer) { if (!issuer) { this._v = false; return false; } this._v = verdict; return verdict; },
    reset() { this._v = null; },
    async revertModelOnTurnError() {}, handleAutoReadResult() { return null; }, async fetchInstructorBrief() { return undefined; },
  };
  return new Proxy(base, { get: (t, k) => (k in t ? Reflect.get(t, k, t) : () => undefined), set: (t, k, v) => { t[k] = v; return true; } });
}

/** A provider with the real prototype and a real ChalkContractHost on a recording bus. `reads`/`writes` log secret access. */
function seat({ secrets, profile = personal, verdict = true, run = 'chalk-extension' }) {
  const store = new Map(Object.entries(secrets));
  const reads = [];
  const global = new Map();
  const posts = [];
  const context = {
    subscriptions: [], extensionUri: toUri('/ext'), extensionPath: '/ext', extension: { packageJSON: {} },
    globalState: { get: k => global.get(k), update: async (k, v) => { global.set(k, v); }, keys: () => [...global.keys()] },
    workspaceState: { get: (_k, f) => f, update: async () => {} },
    globalStorageUri: toUri(tmp), storageUri: toUri(tmp),
    secrets: { get: async k => { reads.push(k); return store.get(k); }, store: async (k, v) => { store.set(k, v); }, delete: async k => { store.delete(k); }, onDidChange: () => ({ dispose() {} }) },
  };
  const h = Object.create(ChatPanelProvider.prototype);
  const taskStore = new Proxy({ scope: 's', getView: () => ({ activeTaskId: 't1' }), isTemporary: () => false, getDraft: () => ({}), getHistory: () => HISTORY, append: async () => {} }, { get: (t, k) => (k in t ? t[k] : () => undefined) });
  Object.assign(h, {
    context, cachedProfile: profile, lastProfileFailure: null, profileGeneration: 0,
    loadAccess: async () => {}, refreshCrDirectorContext: async () => {},
    _instructorMode: instructorMode(verdict), prepareTaskWorkspace: async () => {}, currentTaskStore: () => taskStore,
    getCoach: () => ({ name: 'HypeProof' }), sitePublisher: () => ({ available: () => false }), servedWorkspaceRoot: work,
    preview: { setAskAboutFileEnabled: () => {}, setReviewBar: () => {} },
    classWindowSource: () => null,
   
    post: async m => { posts.push(JSON.parse(JSON.stringify(m))); return true; },
    postDenialNotice: async () => {},
    resolveCoachCwd: () => work,
    provenanceRecorder: () => ({ unobserved: () => {} }),
    ensureProfile: async () => profile,
    contractSync: Promise.resolve(),
    contractView: {},
  });
  // The real contract host: activation is the command the host sends on its bus (recorded, answered ok).
  const bus = { registerCommand: () => ({ dispose() {} }), executeCommand: async (id, ...args) => { commands.push([id, ...args]); return id === ACTIVATE ? { ok: true } : undefined; } };
  const runner = { available: () => true, executorModel: () => undefined, run: async () => {}, previewOpen: async () => {} };
  h.attachChalkContract(new ChalkContractHost(bus, runner, inert, () => 'nonce'));
  const config = async () => {
    runtime = run; commands.length = 0;
    await h.postConfig();
  };
  return { h, store, reads, posts, config };
}

const activations = () => commands.filter(c => c[0] === ACTIVATE).length;
let passed = 0;
const failures = [];
const ok = (id, name) => { passed++; console.log(`✓ ${id} ${name}`); };
const bad = (id, name, why) => { failures.push(`${id} ${name}: ${why}`); console.log(`✗ ${id} ${name}: ${why}`); };
const check = (id, name, cond, why) => (cond ? ok(id, name) : bad(id, name, why));



// A typed issuer-shaped credential (not account-sourced: no account records beside it).
const ISSUER = 'eyJyb2xlIjogImlzc3VlciJ9.fakesig';
const lastConfig = s => [...s.posts].reverse().find(m => m.type === 'config')?.config;
// The webview's branch (ChatPanel.tsx): chalkInstructorTab → the Chalk tab notice; no profile and no activity → the
// learner start (DisconnectedChat, the participation code entry).
const screenOf = c => (!c ? 'none' : c.chalkInstructorTab ? 'chalk-notice' : !c.profile && !c.activity ? 'learner-start' : 'learner-chat');
function returnDeps(s, notes, refreshes) {
  return {
    secrets: s.h.context.secrets, memento: s.h.context.globalState, accountId: () => undefined,
    refresh: async () => { refreshes.n++; await s.h.postConfig(); }, notify: m => { notes.push(m); },
  };
}
/** No account host (accounts off) and no learner token: a typed issuer on this computer, an instructor seat on screen. */
async function typedIssuerWindow(extra = {}) {
  const s = seat({ secrets: { [ISSUER_TOKEN_KEY]: ISSUER, ...extra }, profile: null });
  await s.config();
  return s;
}

// C0 — the starting point the tests rely on: the typed issuer shows the Chalk tab notice with the return band.
{
  const s = await typedIssuerWindow();
  const c = lastConfig(s);
  check('C0', 'no account + typed issuer: the instructor seat (Chalk tab notice and the return band)', screenOf(c) === 'chalk-notice' && c.instructorReturn === true, `screen=${screenOf(c)} return=${c?.instructorReturn}`);
}

// C1 — 학생 모드로 돌아가기: the notice and the screen agree. The typed token stays (#4934).
{
  const s = await typedIssuerWindow();
  const notes = [], refreshes = { n: 0 };
  s.posts.length = 0;
  const result = await Seat.returnToLearnerSteps(returnDeps(s, notes, refreshes));
  const c = lastConfig(s);
  check('C1a', 'the return succeeds with its one notice', result.ok === true && JSON.stringify(notes) === JSON.stringify([Seat.RETURN_TO_LEARNER_SENTENCE]), `result=${JSON.stringify(result)} notes=${JSON.stringify(notes)}`);
  check('C1b', 'after the notice the screen is the learner start (no Chalk tab notice, no instructor band)', screenOf(c) === 'learner-start' && c.instructorReturn === undefined && c.instructorSeatLabel === undefined, `screen=${screenOf(c)} return=${c?.instructorReturn} label=${c?.instructorSeatLabel}`);
  check('C1c', 'the typed instructor token is kept', s.store.get(ISSUER_TOKEN_KEY) === ISSUER, 'the typed token was removed');
  check('C1d', 'the learner choice is stored for this computer (no account id)', JSON.stringify(s.h.context.globalState.get(Seat.SEAT_CHOICE_KEY)) === JSON.stringify({ choice: 'learner', accountId: null }), `stored=${JSON.stringify(s.h.context.globalState.get(Seat.SEAT_CHOICE_KEY))}`);
  check('C1e', 'the learner start has no 학생 모드 · 이용권 header (that names an account pass)', c?.learnerSeatLabel === undefined, `label=${c?.learnerSeatLabel}`);
  s.posts.length = 0;
  await s.h.postConfig();
  check('C1f', 'a later refresh keeps the learner start', screenOf(lastConfig(s)) === 'learner-start', `screen=${screenOf(lastConfig(s))}`);

  // C2 — [강사 토큰 입력] after the return: the instructor choice is stored again and the Chalk tab notice comes back.
  s.posts.length = 0;
  const status = await Seat.pickInstructorAfterTypedToken({ memento: s.h.context.globalState, accountId: undefined, refresh: () => s.h.postConfig(), whoamiStatus: () => 'ok' });
  const back = lastConfig(s);
  check('C2a', 'the token entry stores the instructor choice for this computer', status === 'ok' && JSON.stringify(s.h.context.globalState.get(Seat.SEAT_CHOICE_KEY)) === JSON.stringify({ choice: 'instructor', accountId: null }), `stored=${JSON.stringify(s.h.context.globalState.get(Seat.SEAT_CHOICE_KEY))}`);
  check('C2b', 'the screen is the instructor seat again (Chalk tab notice with the return band)', screenOf(back) === 'chalk-notice' && back.instructorReturn === true, `screen=${screenOf(back)}`);
}

// C2c — a token the Service rejected puts the previous (learner) choice back.
{
  const s = await typedIssuerWindow();
  await Seat.returnToLearnerSteps(returnDeps(s, [], { n: 0 }));
  await Seat.pickInstructorAfterTypedToken({ memento: s.h.context.globalState, accountId: undefined, refresh: async () => {}, whoamiStatus: () => 'rejected' });
  check('C2c', 'a rejected token keeps the learner choice', JSON.stringify(s.h.context.globalState.get(Seat.SEAT_CHOICE_KEY)) === JSON.stringify({ choice: 'learner', accountId: null }), `stored=${JSON.stringify(s.h.context.globalState.get(Seat.SEAT_CHOICE_KEY))}`);
}

// C3 — during a rehearsal the return is refused with its sentence: no key, no choice and no screen changes.
{
  const s = await typedIssuerWindow({ [REHEARSAL_RETURN_KEY]: 'held-issuer' });
  const before = lastConfig(s);
  const notes = [], refreshes = { n: 0 };
  s.posts.length = 0;
  const result = await Seat.returnToLearnerSteps(returnDeps(s, notes, refreshes));
  check('C3a', 'the return is refused with the rehearsal sentence only', result.ok === false && result.reason === 'rehearsal' && JSON.stringify(notes) === JSON.stringify([Seat.RETURN_BLOCKED_REHEARSAL_SENTENCE]), `result=${JSON.stringify(result)} notes=${JSON.stringify(notes)}`);
  check('C3b', 'nothing is written and the panel is not refreshed', refreshes.n === 0 && s.posts.length === 0 && s.h.context.globalState.get(Seat.SEAT_CHOICE_KEY) === undefined && s.store.get(REHEARSAL_RETURN_KEY) === 'held-issuer' && s.store.get(ISSUER_TOKEN_KEY) === ISSUER, `refreshes=${refreshes.n} posts=${s.posts.length}`);
  check('C3c', 'the screen before the refused return is the instructor seat, and no new screen is posted', screenOf(before) === 'chalk-notice' && s.posts.length === 0, `screen=${screenOf(before)} posts=${s.posts.length}`);
}

// N1 — negative: a learner with a learner token and no choice is unchanged (the learner chat, no Chalk tab).
{
  const LIVE_TOKEN = LIVE;
  const s = seat({ secrets: { [TOKEN_KEY]: LIVE_TOKEN }, verdict: false });
  await s.config();
  check('N1', 'a learner token with no choice keeps the learner chat', screenOf(lastConfig(s)) === 'learner-chat' && activations() === 0, `screen=${screenOf(lastConfig(s))} activations=${activations()}`);
}

// N2 — negative: with no choice and no learner token the instructor rule is as before (a typed issuer: the Chalk tab).
{
  const s = await typedIssuerWindow();
  check('N2', 'no choice and no learner token still opens the instructor seat for a typed issuer', screenOf(lastConfig(s)) === 'chalk-notice' && s.h.context.globalState.get(Seat.SEAT_CHOICE_KEY) === undefined, `screen=${screenOf(lastConfig(s))}`);
}

// N3 — negative: an account's choice is not read with no account, and this computer's choice not for an account.
{
  const g = new Map();
  const memento = { get: k => g.get(k), update: async (k, v) => { g.set(k, v); } };
  await Seat.writeSeatChoice(memento, 'learner', 'acct-1');
  const a = Seat.readSeatChoice(memento, undefined);
  await Seat.writeSeatChoice(memento, 'learner', undefined);
  const b = Seat.readSeatChoice(memento, 'acct-1');
  check('N3', 'a choice belongs to its account, or to this computer with no account', a === undefined && b === undefined && Seat.readSeatChoice(memento, undefined) === 'learner', `a=${a} b=${b}`);
}

// W1 — wiring: the token entry command uses the helper.
{
  const source = fs.readFileSync(path.join(ext, 'src/extension.ts'), 'utf8');
  const cmd = source.slice(source.indexOf('"hypeproof-chat.chalk.setInstructorToken"'), source.indexOf('// #72: auto-update commands'));
  check('W1', 'the [강사 토큰 입력] command stores the instructor choice through pickInstructorAfterTypedToken', cmd.includes('pickInstructorAfterTypedToken({') && cmd.indexOf('storeIssuerUnlessHeld') < cmd.indexOf('pickInstructorAfterTypedToken({'), 'wiring missing');
}

// P1–P3 — #5479: "HypeProof: 학생 모드로 돌아가기" in the command palette (keyboard, and background automation that
// cannot press the band's [⋯] menu). It is the same command the menu runs, shown where the band shows its return.
{
  const seatKey = () => [...commands].reverse().find(c => c[0] === 'setContext' && c[1] === Seat.INSTRUCTOR_SEAT_CONTEXT_KEY)?.[2];
  const s = await typedIssuerWindow();
  await new Promise(r => setImmediate(r));
  check('P1a', 'the instructor seat sets the palette context key to true', seatKey() === true, `key=${seatKey()}`);
  const result = await Seat.returnToLearnerSteps(returnDeps(s, [], { n: 0 }));
  await new Promise(r => setImmediate(r));
  check('P1b', 'after the return the key is false (the palette hides the command, the band is gone)', result.ok === true && seatKey() === false && lastConfig(s)?.instructorReturn === undefined, `key=${seatKey()} return=${lastConfig(s)?.instructorReturn}`);
  // The band's [⋯] item posts returnToLearnerSeat; the provider runs the host's return, the same one the command runs.
  let ran = 0;
  s.h.returnToLearnerSource = async () => { ran++; return { ok: true }; };
  // As postToHost sends it: the open task's id (the task gate).
  await s.h.handleMessage({ type: 'returnToLearnerSeat', taskId: s.h.currentTaskStore().getView().activeTaskId });
  check('P1c', 'the menu message runs the provider\'s return source once', ran === 1, `ran=${ran}`);
}
{
  const pkg = JSON.parse(fs.readFileSync(path.join(ext, 'package.json'), 'utf8'));
  const cmd = pkg.contributes.commands.find(c => c.command === 'hypeproof-chat.returnToLearnerSeat');
  const pal = pkg.contributes.menus.commandPalette.filter(c => c.command === 'hypeproof-chat.returnToLearnerSeat');
  check('P2', 'the palette lists "HypeProof: 학생 모드로 돌아가기" on the instructor seat only', cmd?.title === 'HypeProof: 학생 모드로 돌아가기' && pal.length === 1 && pal[0].when === Seat.INSTRUCTOR_SEAT_CONTEXT_KEY, `title=${cmd?.title} palette=${JSON.stringify(pal)}`);
  const source = fs.readFileSync(path.join(ext, 'src/extension.ts'), 'utf8');
  check('P3', 'the command and the menu share one function: registerCommand runs returnToLearnerSeat, and the provider\'s source is that function',
    /registerCommand\("hypeproof-chat\.returnToLearnerSeat", \(\) => returnToLearnerSeat\(\)\)/.test(source) && /provider\.returnToLearnerSource = returnToLearnerSeat;/.test(source)
    && /case "returnToLearnerSeat": await this\.returnToLearnerSource\?\.\(\); return;/.test(fs.readFileSync(path.join(ext, 'src/chatPanelProvider.ts'), 'utf8')), 'wiring missing');
}

// P4 — #5479 Dev check ③: from a start with no chat view (Chalk instructor screen only), the return left an empty window.
// The steps now open the learner screen after the refresh, and the notice comes only after it is open.
{
  const s = await typedIssuerWindow();
  const order = [];
  const deps = { ...returnDeps(s, [], { n: 0 }) };
  const refresh = deps.refresh;
  deps.refresh = async () => { order.push('refresh'); await refresh(); };
  deps.show = async () => { order.push('show'); };
  deps.notify = (m) => { order.push('notify:' + m); };
  const result = await Seat.returnToLearnerSteps(deps);
  check('P4a', 'the return opens the learner screen after the refresh and before its notice', result.ok === true && JSON.stringify(order) === JSON.stringify(['refresh', 'show', 'notify:' + Seat.RETURN_TO_LEARNER_SENTENCE]), `order=${JSON.stringify(order)}`);
}
{
  const s = await typedIssuerWindow({ [REHEARSAL_RETURN_KEY]: 'synthetic-held-return' });
  let shown = 0;
  const result = await Seat.returnToLearnerSteps({ ...returnDeps(s, [], { n: 0 }), show: async () => { shown++; } });
  check('P4b', 'a refused return (held rehearsal) opens no screen', result.ok === false && shown === 0, `result=${JSON.stringify(result)} shown=${shown}`);
}
{
  const source = fs.readFileSync(path.join(ext, 'src/extension.ts'), 'utf8');
  const fn = source.slice(source.indexOf('const returnToLearnerSeat = async'), source.indexOf('rehearsalSeatChannel().appendLine(seatReturnLogLine'));
  check('P4c', 'the host opens the start page (participation code) when no learner token is stored, before the notice',
    /show: async \(\) => \{ if \(!\(await context\.secrets\.get\(TOKEN_KEY\)\)\) await startPage\.show\(\); \},/.test(fn) && fn.indexOf('show: async') < fn.indexOf('notify:'), 'wiring missing');
}

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log(failures.join('\n')); process.exit(1); }
fs.rmSync(tmp, { recursive: true, force: true });
