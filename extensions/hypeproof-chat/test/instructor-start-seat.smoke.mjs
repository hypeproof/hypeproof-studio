// chalk#193 — (1) a start with a stored issuer shows no surface (initialSurface 'skip'); the seat is decided at start,
// with no chat view, so an instructor seat sees the Chalk panel without opening the palette. A learner start is
// unchanged: the decision is never called on a learner branch, and a learner token keeps the learner slot.
// (2) 강사 모드 열기 with account sign-in off says why and offers [강사 토큰 입력].
// The provider harness is the one in return-activates-chalk.smoke.mjs (real prototype, real ChalkContractHost).
// Run: node --experimental-strip-types test/instructor-start-seat.smoke.mjs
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
    "export { restoreInitialSurface, instructorSeatAtStart } from './src/initialSurface';",
    "export * as Seat from './src/instructorSeatChoice';",
    "export { REHEARSAL_RETURN_KEY } from './src/rehearsalSeat';",
  ].join('\n'), resolveDir: ext, loader: 'ts' },
  bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false, logLevel: 'error',
});
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'instructor-start-seat-')));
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
const { ChatPanelProvider, ISSUER_TOKEN_KEY, TOKEN_KEY, ChalkContractHost, restoreInitialSurface, instructorSeatAtStart, Seat, REHEARSAL_RETURN_KEY } = mod.exports;
assert.ok(ChatPanelProvider && ISSUER_TOKEN_KEY && TOKEN_KEY && ChalkContractHost && restoreInitialSurface && Seat && REHEARSAL_RETURN_KEY, 'bundle exports');

const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const LIVE = `${b64({ u: 'learner-1', c: 'cohort-1', p: 'profile-1', exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;
// A sentinel stands in for the instructor credential: it must never reach an argument, a log or an output.
const ISSUER_SENTINEL = 'ISSUER-SENTINEL-start-193';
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
function seat({ secrets, profile = personal, verdict = true, run = 'chalk-extension', choice }) {
  const store = new Map(Object.entries(secrets));
  const reads = [];
  const global = new Map();
  // #5424 — a seat choice saved before this start (no account signed in: accountId null).
  if (choice) global.set(Seat.SEAT_CHOICE_KEY, { choice, accountId: null });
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
// #5479 — the last value the provider gave the palette's instructor seat key (setContext), or undefined.
const seatKey = () => [...commands].reverse().find(c => c[0] === 'setContext' && c[1] === Seat.INSTRUCTOR_SEAT_CONTEXT_KEY)?.[2];
const settle = () => new Promise(r => setImmediate(r));
let passed = 0;
const failures = [];
const ok = (id, name) => { passed++; console.log(`✓ ${id} ${name}`); };
const bad = (id, name, why) => { failures.push(`${id} ${name}: ${why}`); console.log(`✗ ${id} ${name}: ${why}`); };
const check = (id, name, cond, why) => (cond ? ok(id, name) : bad(id, name, why));


// An issuer-shaped credential (looksLikeIssuerTokenUnverified): the start skips the learner start page for it.
const ISSUER = 'eyJyb2xlIjogImlzc3VlciJ9.fakesig';

/** The real restoreInitialSurface with recording hooks. `decide` is the seat decision the extension passes. */
async function start({ decision = 'absent', storedIssuer, bound = false, decide }) {
  const events = [];
  const record = { id: 'b'.repeat(64) };
  await restoreInitialSurface({
    getStoredIssuer: async () => storedIssuer,
    decision,
    connections: () => ({ current: bound ? record : undefined, matchesService: true }),
    notifyExpired: () => { events.push('expired'); },
    notifyMismatch: () => { events.push('mismatch'); },
    showStart: async options => { events.push(options?.deferProfileUntilEntry ? 'start:deferred' : 'start'); },
    ensureProfile: async () => { events.push('profile'); return true; },
    openChat: async () => { events.push('chat'); },
    decideInstructorSeat: async () => { events.push('decide'); return (await decide?.()) ?? false; },
  });
  return events;
}

// S1 — a stored issuer and no learner resume: the seat is decided at start, once, and no learner surface is shown.
{
  const s = seat({ secrets: { [ISSUER_TOKEN_KEY]: ISSUER } });
  commands.length = 0; s.posts.length = 0;
  const events = await start({ storedIssuer: ISSUER, decide: () => s.h.decideInstructorSeatWithoutView() });
  check('S1a', 'a stored issuer start decides the seat once and shows no learner surface', JSON.stringify(events) === '["decide"]', `events=${JSON.stringify(events)}`);
  check('S1b', 'an instructor seat activates the Chalk panel at start with no chat view (one activation)', activations() === 1, `activations=${activations()}`);
  check('S1c', 'the start decision posts nothing to a webview', s.posts.length === 0, `posts=${s.posts.length}`);
  await settle();
  check('S1e', 'the start with no chat view sets the palette key for 학생 모드로 돌아가기 (#5479)', seatKey() === true, `key=${seatKey()}`);
  // The palette command (or Chalk's band, which calls the same command) from this start: the host's refresh is
  // refreshConfig, as in extension.ts. The key goes false with the seat.
  const result = await Seat.returnToLearnerSteps({ secrets: s.h.context.secrets, memento: s.h.context.globalState, accountId: () => undefined, refresh: () => s.h.refreshConfig(), notify: () => {} });
  await settle();
  check('S1f', 'a return from this start clears the palette key', result.ok === true && seatKey() === false, `result=${JSON.stringify(result)} key=${seatKey()}`);
  const act = commands.find(c => c[0] === ACTIVATE);
  check('S1d', 'the issuer reaches activateInstructor only as its issuerToken field', act?.slice(1).some(a => a && a.issuerToken === ISSUER) === true, 'issuerToken missing');
}

// S2 — the decision decides, not the stored issuer: whoami refusing the issuer activates nothing.
{
  const s = seat({ secrets: { [ISSUER_TOKEN_KEY]: ISSUER }, verdict: false });
  commands.length = 0;
  const events = await start({ storedIssuer: ISSUER, decide: () => s.h.decideInstructorSeatWithoutView() });
  check('S2c', 'an issuer that whoami does not accept leads to the start page', JSON.stringify(events) === '["decide","start"]', `events=${JSON.stringify(events)}`);
  check('S2', 'an issuer that whoami does not accept opens no Chalk panel at start', activations() === 0, `activations=${activations()}`);
  await settle();
  check('S2b', 'no instructor seat at start: the palette key is false', seatKey() === false, `key=${seatKey()}`);
}

// S3 — a learner token beside an issuer keeps the learner slot (#1298 A-01): no activation at start.
{
  const s = seat({ secrets: { [ISSUER_TOKEN_KEY]: ISSUER, [TOKEN_KEY]: LIVE } });
  commands.length = 0;
  await start({ storedIssuer: ISSUER, decide: () => s.h.decideInstructorSeatWithoutView() });
  check('S3', 'a learner token beside an issuer keeps the learner slot at start (no activation)', activations() === 0, `activations=${activations()}`);
}

// S4 — a failed decision does not break the start, and leaves no empty window.
{
  let threw = false;
  const events = await start({ storedIssuer: ISSUER, decide: async () => { throw new Error('whoami down'); } }).catch(() => { threw = true; return []; });
  check('S4', 'a failed start decision still lets the start finish, on the start page', !threw && JSON.stringify(events) === '["decide","start"]', `threw=${threw} events=${JSON.stringify(events)}`);
}

// S5 — a typed instructor token, then 학생 모드로 돌아가기: the token stays stored (it may be the only copy), the seat is
// the learner's. Every later start shows the start page, not an empty window.
{
  const s = seat({ secrets: { [ISSUER_TOKEN_KEY]: ISSUER }, choice: 'instructor' });
  await Seat.returnToLearnerSteps({ secrets: s.h.context.secrets, memento: s.h.context.globalState, accountId: () => undefined, refresh: () => s.h.refreshConfig(), notify: () => {} });
  check('S5a', 'the typed token is still stored after the return', s.store.get(ISSUER_TOKEN_KEY) === ISSUER, 'the token went');
  for (const n of [1, 2]) {
    commands.length = 0;
    const events = await start({ storedIssuer: s.store.get(ISSUER_TOKEN_KEY), decide: () => s.h.decideInstructorSeatWithoutView() });
    check('S5b', `start ${n} after the return shows the start page and no Chalk panel`, JSON.stringify(events) === '["decide","start"]' && activations() === 0, `events=${JSON.stringify(events)} activations=${activations()}`);
  }
}

// S6 — the account state arrives after the start: the decision is taken again then, so that an instructor does not get
// the start page first. No answer in time, or a learner: false. A surface that opened meanwhile counts as seated.
{
  const run = async ({ answers, knownAfter, surface = false, waitMs = 1500, takes = 0 }) => {
    let asked = 0; const from = Date.now();
    const seated = await instructorSeatAtStart({ decide: async () => { const n = asked++; if (takes) await new Promise(r => setTimeout(r, takes)); return answers[Math.min(n, answers.length - 1)]; }, accountKnown: () => Date.now() - from >= knownAfter, surfaceOpen: () => surface, waitMs });
    return `${seated} ${asked}`;
  };
  const awake = setInterval(() => {}, 1000); // the sandbox's timers do not keep the process alive
  const said = [await run({ answers: [true], knownAfter: 0 }), await run({ answers: [false], knownAfter: 0 }), await run({ answers: [false, true], knownAfter: 250 }), await run({ answers: [false, true], knownAfter: 1e9, waitMs: 250 }), await run({ answers: [false], knownAfter: 0, surface: true }), await run({ answers: [false, true], knownAfter: 100, takes: 300 })];
  clearInterval(awake);
  check('S6', 'the start decision waits for the account, not for ever', JSON.stringify(said) === JSON.stringify(['true 1', 'false 1', 'true 2', 'false 1', 'true 1', 'true 2']), JSON.stringify(said));
}

// S7 — a failed folder change with a stored issuer and no instructor seat: the start page keeps the saved activity
// inactive until the person enters it (#1727), as it does without an issuer.
for (const decision of ['expired', 'mismatch']) {
  const events = await start({ decision, storedIssuer: ISSUER, decide: async () => false });
  check('S7', `${decision} beside a stored issuer: the start page defers the profile`, JSON.stringify(events) === JSON.stringify([decision, 'decide', 'start:deferred']), `events=${JSON.stringify(events)}`);
}

// N1 — negative: every learner branch is exactly what it was. The decision is never called, and the surfaces are the
// ones the learner start showed before (initial-surface.smoke.mjs keeps the same expectations without the hook).
{
  const cases = [
    { name: 'no credential', args: {}, want: ['start'] },
    { name: 'a malformed issuer', args: { storedIssuer: 'malformed' }, want: ['start'] },
    { name: 'a bound learner resume', args: { bound: true }, want: ['start', 'profile', 'chat'] },
    { name: 'a valid learner resume beside an issuer', args: { decision: 'valid', storedIssuer: ISSUER }, want: ['start', 'profile', 'chat'] },
    { name: 'an expired switch', args: { decision: 'expired' }, want: ['expired', 'start:deferred'] },
    { name: 'a mismatched switch', args: { decision: 'mismatch' }, want: ['mismatch', 'start:deferred'] },
  ];
  for (const c of cases) {
    const s = seat({ secrets: { [TOKEN_KEY]: LIVE }, verdict: false });
    commands.length = 0;
    const events = await start({ ...c.args, decide: () => s.h.decideInstructorSeatWithoutView() });
    check('N1', `learner start (${c.name}) is unchanged: no seat decision, no activation`, JSON.stringify(events) === JSON.stringify(c.want) && activations() === 0 && s.reads.length === 0, `events=${JSON.stringify(events)} activations=${activations()} secret reads=${s.reads.length}`);
  }
}

// N2 — negative: a learner window's own decision activates nothing (the method itself, without the start branch).
{
  const s = seat({ secrets: { [TOKEN_KEY]: LIVE }, verdict: false });
  commands.length = 0;
  await s.h.decideInstructorSeatWithoutView();
  check('N2', 'a learner window decided with no chat view activates nothing', activations() === 0, `activations=${activations()}`);
}

// N3 — the rehearsal return path keeps its behaviour: refreshAfterReturn is the same decision.
{
  const s = seat({ secrets: { [ISSUER_TOKEN_KEY]: ISSUER } });
  commands.length = 0;
  await s.h.refreshAfterReturn();
  check('N3', 'refreshAfterReturn still activates a returned instructor once', activations() === 1, `activations=${activations()}`);
}

// R1–R3 — #5424: an instructor seat saved before the start. Inside a rehearsal the start gives the learner role; with
// no rehearsal it gives the instructor panel (#5409 stays). The start runs through restoreInitialSurface, then the
// panel's first config shows which screen the window draws.
const lastConfig = s => [...s.posts].reverse().find(m => m.type === 'config')?.config;
const screenOf = c => (!c ? 'none' : c.chalkInstructorTab ? 'chalk-notice' : !c.profile && !c.activity ? 'learner-start' : 'learner-chat');
async function savedSeatStart({ rehearsal, learner }) {
  const secrets = { [ISSUER_TOKEN_KEY]: ISSUER };
  if (rehearsal) secrets[REHEARSAL_RETURN_KEY] = 'synthetic-held-return';
  if (learner) secrets[TOKEN_KEY] = LIVE;
  const s = seat({ secrets, choice: 'instructor' });
  commands.length = 0; s.posts.length = 0;
  const events = await start({ storedIssuer: ISSUER, decide: () => s.h.decideInstructorSeatWithoutView() });
  const atStart = activations();
  await settle();
  const keyAtStart = seatKey();
  await s.h.postConfig();
  return { s, events, atStart, keyAtStart, screen: screenOf(lastConfig(s)), stored: s.h.context.globalState.get(Seat.SEAT_CHOICE_KEY) };
}
{
  // R1 — inside a rehearsal (a held return and the rehearsal learner token): the learner role, not the saved instructor seat.
  const r = await savedSeatStart({ rehearsal: true, learner: true });
  check('R1a', 'saved instructor seat + rehearsal: the start activates no Chalk panel', r.atStart === 0 && activations() === 0, `at start=${r.atStart} after config=${activations()}`);
  check('R1b', 'saved instructor seat + rehearsal: the first screen is the learner chat', r.screen === 'learner-chat', `screen=${r.screen}`);
  check('R1c', 'the rehearsal start keeps the saved choice for after the rehearsal', r.stored?.choice === 'instructor', `stored=${JSON.stringify(r.stored)}`);
  check('R1d', 'saved instructor seat + rehearsal: the palette key is false at start (no return command in a rehearsal)', r.keyAtStart === false, `key=${r.keyAtStart}`);
}
{
  // R2 — no rehearsal, same saved seat and credentials: the instructor panel at start (#5409).
  const r = await savedSeatStart({ rehearsal: false, learner: true });
  check('R2a', 'saved instructor seat, no rehearsal: the start activates the Chalk panel once', r.atStart === 1, `at start=${r.atStart}`);
  check('R2b', 'saved instructor seat, no rehearsal: the first screen is the Chalk tab notice', r.screen === 'chalk-notice', `screen=${r.screen}`);
  check('R2c', 'saved instructor seat, no rehearsal: the palette key is true at start, before any chat view', r.keyAtStart === true, `key=${r.keyAtStart}`);
}
{
  // R3 — no rehearsal and no learner token: still the instructor panel at start.
  const r = await savedSeatStart({ rehearsal: false, learner: false });
  check('R3', 'saved instructor seat, no rehearsal, no learner token: the instructor panel at start', r.atStart === 1 && r.screen === 'chalk-notice', `at start=${r.atStart} screen=${r.screen}`);
}

// A1–A3 — 강사 모드 열기 with account sign-in off: the sentence, its one button, and the token entry it opens.
{
  const shown = [], ran = [];
  const ui = answer => ({ warn: async (message, action) => { shown.push([message, action]); return answer; }, run: async command => { ran.push(command); } });
  await Seat.showAccountOffNotice(ui(Seat.ENTER_INSTRUCTOR_TOKEN_ACTION));
  check('A1', 'the notice says why and what to do, in ~습니다, with the [강사 토큰 입력] button',
    JSON.stringify(shown[0]) === JSON.stringify(['계정 로그인을 쓸 수 없습니다. 받은 강사 토큰으로 여세요.', '강사 토큰 입력']), `shown=${JSON.stringify(shown[0])}`);
  check('A2', 'the button opens the existing token entry command', JSON.stringify(ran) === JSON.stringify(['hypeproof-chat.chalk.setInstructorToken']), `ran=${JSON.stringify(ran)}`);
  ran.length = 0;
  await Seat.showAccountOffNotice(ui(undefined));
  check('A3', 'a dismissed notice runs nothing', ran.length === 0, `ran=${JSON.stringify(ran)}`);
  const pkg = JSON.parse(fs.readFileSync(path.join(ext, 'package.json'), 'utf8'));
  check('A4', 'the command the button runs is contributed by this extension', pkg.contributes.commands.some(c => c.command === Seat.SET_INSTRUCTOR_TOKEN_COMMAND), 'command not contributed');
  const source = fs.readFileSync(path.join(ext, 'src/extension.ts'), 'utf8');
  check('A5', 'the extension uses the notice and no longer shows the dead-end sentence', source.includes('showAccountOffNotice(') && !source.includes('계정 로그인이 꺼져 있어요') && source.includes('decideInstructorSeat: () => instructorSeatAtStart({') && source.includes('decide: () => provider.decideInstructorSeatWithoutView()'), 'wiring missing');
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) { console.log(failures.join('\n')); process.exit(1); }
