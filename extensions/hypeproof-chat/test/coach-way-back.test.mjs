// REQ-STUDIO-COACH-WAY-BACK (#5072) — while "AI와 작업" is closed, one quiet tab leads back to it.
// The whole extension is activated here: its own activate(), provider, start page and saved activity. Only VS Code and the
// Service are stand-ins, so taking the registration out of extension.ts, or a hook out of the provider, turns this red.
//   node --experimental-strip-types --test test/coach-way-back.test.mjs
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import vm from 'node:vm';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const ext = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const pkg = JSON.parse(fs.readFileSync(path.join(ext, 'package.json'), 'utf8'));
const bundle = await build({ stdin: { contents: "export { activate } from './src/extension'; export { ActivityConnections } from './src/activityConnections'; export { ISSUER_TOKEN_KEY } from './src/mintStudentToken';", resolveDir: ext, loader: 'ts' },
  bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false, logLevel: 'error' });
const code = bundle.outputFiles[0].text;

const VIEW = 'hypeproof.coachWayBack', COACH = 'AI와 작업', BACK = 'AI와 작업 열기';
const PROXY = 'http://127.0.0.1:9/v1';
const PROFILE = { profile_id: 'synthetic', activity_id: 'a'.repeat(64), activity_kind: 'classroom', display_name: '시험 수업', ux: { coach: { naming_mode: 'fixed', fallback_name: '코치' } }, sdk_tools: {}, tools: {} };
const emitter = () => { const on = new Set(); return { event: fn => { on.add(fn); return { dispose: () => on.delete(fn) }; }, fire: value => { for (const fn of [...on]) fn(value); } }; };
const until = async (what, check) => { for (let i = 0; i < 200; i++) { if (check()) return; await new Promise(r => setTimeout(r, 25)); } assert.fail(`never happened: ${what}`); };
/** Longer than the tab's own settling time: used where nothing may happen. */
const quiet = () => new Promise(r => setTimeout(r, 500));

/** One window. `instructor`: the saved seat's code is past its date and the Service confirms the instructor beside it. `folder`: an open work folder with a saved class seat; without it, a window with no folder and no seat. */
async function openWindow({ folder = true, service = 'ok', secrets = {}, keep, instructor = false } = {}) {
  const home = keep?.home ?? fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'coach-way-back-')));
  const work = path.join(home, 'work'); fs.mkdirSync(work, { recursive: true });
  const inert = { get: (t, k) => (k in t ? t[k] : typeof k === 'symbol' || k === 'then' ? undefined : new Proxy(function () {}, inert)), apply: () => new Proxy(function () {}, inert), construct: () => new Proxy({}, inert) };
  const uri = (scheme, p) => ({ scheme, path: p, fsPath: p, authority: '', query: '', toString: () => `${scheme}:${p}`, with: o => uri(o.scheme ?? scheme, o.path ?? p) });
  const w = { groups: [{ viewColumn: 1, tabs: [] }], commands: new Map(), ran: [], opened: [], statusItems: [], editors: new Map(), decorations: [], focused: [], service };
  const tabsChanged = emitter();
  const tabs = () => w.groups.flatMap(g => g.tabs);
  const activeGroup = () => w.groups.find(g => g.active) ?? w.groups[0];
  const focusGroup = group => { for (const g of w.groups) g.active = g === group; };
  const add = (tab, column = 1, background = false) => {
    let group = w.groups.find(g => g.viewColumn === column) ?? w.groups[w.groups.push({ viewColumn: column, tabs: [] }) - 1];
    if (!background || !group.tabs.length) { for (const t of group.tabs) t.isActive = false; tab.isActive = true; } else tab.isActive = false;
    if (!background) focusGroup(group);
    group.tabs.push(tab); tabsChanged.fire({ opened: [tab], closed: [], changed: [] }); return tab;
  };
  // As VS Code does it: an emptied group goes away and the others move up, then the tab event fires.
  const remove = tab => {
    const group = w.groups.find(g => g.tabs.includes(tab)); if (!group) return;
    group.tabs = group.tabs.filter(t => t !== tab);
    if (tab.isActive && group.tabs.length) group.tabs.at(-1).isActive = true;
    if (!group.tabs.length && w.groups.length > 1) { w.groups = w.groups.filter(g => g !== group); w.groups.forEach((g, i) => { g.viewColumn = i + 1; }); }
    tab.closed?.(); tabsChanged.fire({ opened: [], closed: [tab], changed: [] });
    show();
  };
  const panel = (viewType, title, column, extra = {}) => {
    const disposed = emitter(), message = emitter();
    const tab = { label: title, input: { viewType }, closed: () => disposed.fire() };
    const p = { viewType, viewColumn: column, visible: true, active: true, reveal() { w.focused.push(p.title); }, dispose: () => remove(tab), onDidDispose: disposed.event, onDidChangeViewState: () => ({ dispose() {} }),
      get title() { return tab.label; }, set title(v) { tab.label = v; },
      webview: { html: '', options: {}, cspSource: 'x', asWebviewUri: u => u, onDidReceiveMessage: message.event, postMessage: async () => true }, press: m => message.fire(m), tab, ...extra };
    tab.panel = p; return p;
  };
  // A custom editor's page is drawn when its tab is in front, not before.
  const show = () => { for (const t of tabs()) if (t.input?.viewType === VIEW && t.isActive && !t.panel) { const p = panel(VIEW, t.label, 1); p.tab = t; t.panel = p; w.editors.get(VIEW)?.resolveCustomEditor({ uri: t.input.uri }, p); } };
  const memento = (map = new Map()) => ({ map, get: (k, f) => (map.has(k) ? map.get(k) : f), update: async (k, v) => { v === undefined ? map.delete(k) : map.set(k, v); }, keys: () => [...map.keys()], setKeysForSync() {} });
  const held = keep?.held ?? new Map(Object.entries(secrets)), secretChange = emitter();
  const context = { subscriptions: [], extensionUri: uri('file', ext), extensionPath: ext, extensionMode: 1, extension: { packageJSON: { version: '0.0.0' }, id: 'hypeproof.hypeproof-chat' },
    globalState: keep?.context.globalState ?? memento(), workspaceState: keep?.context.workspaceState ?? memento(), globalStorageUri: uri('file', path.join(home, 'global')), storageUri: uri('file', path.join(home, 'storage')), logUri: uri('file', path.join(home, 'log')),
    asAbsolutePath: p => path.join(ext, p),
    secrets: { get: async k => held.get(k), store: async (k, v) => { held.set(k, v); secretChange.fire({ key: k }); }, delete: async k => { held.delete(k); secretChange.fire({ key: k }); }, keys: async () => [...held.keys()], onDidChange: secretChange.event } };
  fs.mkdirSync(path.join(home, 'global'), { recursive: true });
  const setting = { proxyUrl: PROXY, 'hypeproofChat.proxyUrl': PROXY };
  const vscode = new Proxy({
    env: new Proxy({ appName: 'HypeProof Studio', appRoot: undefined, uriScheme: 'hypeproof-studio', sessionId: 's', machineId: 'm' }, inert),
    ExtensionMode: { Production: 1, Development: 2, Test: 3 }, ViewColumn: { Active: -1, Beside: -2, One: 1, Two: 2 }, StatusBarAlignment: { Left: 1, Right: 2 },
    ThemeColor: class { constructor(id) { this.id = id; } }, EventEmitter: class { constructor() { Object.assign(this, emitter()); } dispose() {} },
    Uri: { file: p => uri('file', p), from: o => uri(o.scheme, o.path), joinPath: (u, ...p) => uri(u.scheme, path.join(u.path, ...p)), parse: s => uri(s.split(':')[0], s.slice(s.indexOf(':') + 1)) },
    commands: { registerCommand: (id, fn) => { w.commands.set(id, fn); return { dispose: () => w.commands.delete(id) }; },
      executeCommand: async (id, ...args) => {
        w.ran.push(id);
        if (id === 'vscode.openWith') { const [target, viewType, options] = args; w.opened.push({ target, viewType, options }); add({ label: target.path, input: { viewType, uri: target } }, options.viewColumn, options.background); show(); return; }
        if (id === 'workbench.action.focusFirstEditorGroup') { focusGroup(w.groups[0]); return; }
        // Left of the focused group, as in VS Code.
        if (id === 'workbench.action.newGroupLeft') { const made = { viewColumn: 0, tabs: [] }; w.groups.splice(w.groups.indexOf(activeGroup()), 0, made); w.groups.forEach((g, i) => { g.viewColumn = i + 1; }); focusGroup(made); return; }
        return w.commands.get(id)?.(...args);
      } },
    window: new Proxy({ browserTabs: [], state: { focused: true }, tabGroups: { get all() { return w.groups; }, onDidChangeTabs: tabsChanged.event, onDidChangeTabGroups: () => ({ dispose() {} }), close: async list => { for (const t of [list].flat()) remove(t); return true; } },
      createWebviewPanel: (viewType, title, column) => { const p = panel(viewType, title, 1); add(p.tab, typeof column === 'number' && column > 0 ? column : 1); return p; },
      registerCustomEditorProvider: (id, provider) => { w.editors.set(id, provider); return { dispose: () => w.editors.delete(id) }; },
      registerWebviewViewProvider: (id, provider) => { w.sideView = provider; return { dispose() {} }; },
      registerFileDecorationProvider: provider => { w.decorations.push(provider); return { dispose() {} }; },
      createStatusBarItem: () => { const item = { shown: false, show() { item.shown = true; }, hide() { item.shown = false; }, dispose() {} }; w.statusItems.push(item); return item; },
      showInformationMessage: async () => undefined, showWarningMessage: async () => undefined, showErrorMessage: async () => undefined }, inert),
    workspace: new Proxy({ workspaceFolders: folder ? [{ uri: uri('file', work), name: 'work', index: 0 }] : undefined, isTrusted: true,
      getConfiguration: () => ({ get: (k, f) => (k in setting ? setting[k] : f), inspect: () => undefined, update: async () => {} }) }, inert),
  }, inert);
  const timers = [];
  const later = make => (...a) => { const t = make(...a); t?.unref?.(); timers.push(t); return t; };
  const mod = { exports: {} };
  const answer = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
  const fetchStub = async url => {
    if (w.service === 'down') throw new TypeError('fetch failed');
    if (instructor && String(url).endsWith('/admin/chalk/whoami')) { w.whoami = (w.whoami ?? 0) + 1; return answer({ ok: true }); }
    if (String(url).endsWith('/v1/profile') && w.beforeProfile) await w.beforeProfile();
    if (!String(url).endsWith('/v1/profile')) return answer({}, 404);
    return w.service === 'refused' ? answer({ code: 'expired', error: 'expired' }, 401) : answer(PROFILE);
  };
  vm.runInNewContext(code, { module: mod, exports: mod.exports, require: id => (id === 'vscode' ? vscode : require(id)), console: { ...console, warn() {}, log() {}, error() {}, info() {} }, Buffer, process, setTimeout: later(setTimeout), clearTimeout, setInterval: later(setInterval), clearInterval, setImmediate, queueMicrotask,
    AbortSignal, AbortController, URL, URLSearchParams, TextEncoder, TextDecoder, Response, Request, Headers, FormData, Blob, fetch: fetchStub, crypto: globalThis.crypto, structuredClone, performance });
  const { activate, ActivityConnections, ISSUER_TOKEN_KEY } = mod.exports;
  if (folder && !keep) {
    const seat = new ActivityConnections(context, () => PROXY, () => work, async () => PROFILE);
    await seat.commit(instructor ? `${Buffer.from(JSON.stringify({ exp: 1 })).toString('base64url')}.x` : 'synthetic-seat-code', PROFILE, work);
  }
  await activate(context);
  const named = label => tabs().find(t => t.label === label);
  Object.assign(w, { home, held, context, tabs, named, add, remove, ISSUER_TOKEN_KEY, back: () => tabs().filter(t => t.input?.viewType === VIEW),
    status: () => w.statusItems.find(i => i.command === 'hypeproof-chat.openCoach'),
    close() { for (const d of context.subscriptions.splice(0)) { try { d?.dispose?.(); } catch { /* a stand-in without dispose */ } } for (const t of timers) clearTimeout(t); },
    end() { w.close(); fs.rmSync(home, { recursive: true, force: true }); } });
  return w;
}

test('closing the conversation leaves one large button; only a press opens it again', async () => {
  const w = await openWindow();
  try {
    await until('the saved class opens its conversation', () => w.named(COACH));
    await quiet();
    assert.equal(w.back().length, 0, 'no way back is offered while the conversation is open');
    assert.equal(w.status().shown, false);

    w.focused.length = 0;
    w.remove(w.named(COACH));
    await until('the way back', () => w.back().length === 1);
    await quiet();
    assert.equal(w.named(COACH), undefined, 'the conversation does not open by itself');
    assert.deepEqual([w.opened[0].options.preserveFocus, w.opened[0].options.background, w.focused], [true, true, []], 'it takes no focus');
    assert.equal(w.back()[0].label, BACK);
    assert.equal(w.status().shown, true, 'the same entry in the status bar, for people who show that bar');
    const html = w.back()[0].panel.webview.html;
    assert.match(html, new RegExp(`<button id="open" type="button" aria-describedby="note">${BACK}</button>`));
    assert.match(html, /하던 대화는 그대로 있어요\./);

    // Closing the way back too does not strand anyone: it is what an empty window shows.
    w.remove(w.back()[0]);
    await until('it is there again', () => w.back().length === 1);

    w.back()[0].panel.press({ type: 'openCoach' });
    await until('the press opens the conversation', () => w.named(COACH));
    await until('and the way back goes', () => w.back().length === 0);
    assert.equal(w.status().shown, false);
  } finally { w.end(); }
});

test('beside a running page the way back waits behind it, and the page stays visible after the press', async () => {
  const w = await openWindow();
  try {
    await until('the conversation', () => w.named(COACH));
    const page = w.add({ label: '콩이 밥 줬어?', input: undefined }, 2);
    w.remove(w.named(COACH));
    await until('the way back', () => w.back().length === 1);
    assert.equal(w.groups.length, 1);
    assert.deepEqual([page.isActive, w.back()[0].isActive], [true, false], 'the page stays in front');
    const color = w.decorations.map(d => d.provideFileDecoration(w.back()[0].input.uri)).find(Boolean)?.color?.id;
    assert.equal(color, 'textLink.foreground', 'its name stands out in the tab row');
    await w.commands.get('hypeproof-chat.openCoach')();
    await until('the conversation', () => w.named(COACH) && !w.back().length);
    assert.deepEqual(w.groups.map(g => g.tabs.map(t => t.label)), [[COACH], ['콩이 밥 줬어?']], 'side by side again');
  } finally { w.end(); }
});

test('two columns with the page in the first: the conversation gets a column of its own', async () => {
  const w = await openWindow();
  try {
    await until('the conversation', () => w.named(COACH));
    const page = w.add({ label: '콩이 밥 줬어?', input: undefined }, 2);
    w.remove(w.named(COACH));
    await until('the way back', () => w.back().length === 1);
    w.add({ label: '메모', input: undefined }, 2); // the second column has the focus
    await w.commands.get('hypeproof-chat.openCoach')();
    await until('the conversation', () => w.named(COACH) && !w.back().length);
    assert.deepEqual(w.groups.map(g => g.tabs.map(t => t.label)), [[COACH], ['콩이 밥 줬어?'], ['메모']]);
    assert.equal(page.isActive, true, 'the page is still visible');
  } finally { w.end(); }
});

test('a page that comes into the first column while the profile is on its way is not covered', async () => {
  const first = await openWindow();
  await until('the conversation', () => first.named(COACH));
  first.close();
  const w = await openWindow({ service: 'down', keep: first });
  try {
    await until('the start page', () => w.named('HypeProof Studio'));
    w.remove(w.named('HypeProof Studio'));
    await until('the way back', () => w.back().length === 1);
    let asked = 0;
    w.service = 'ok';
    w.beforeProfile = async () => { if (!asked++) w.add({ label: '콩이 밥 줬어?', input: undefined }, 1); };
    await w.commands.get('hypeproof-chat.openCoach')();
    await until('the conversation', () => w.named(COACH) && !w.back().length);
    assert.ok(asked, 'the profile was asked while opening');
    assert.deepEqual(w.groups.map(g => g.tabs.map(t => t.label)), [[COACH], ['콩이 밥 줬어?']]);
  } finally { w.end(); }
});

test('a window without a folder: a closed start page leaves the way back, and the press brings the start page', async () => {
  const w = await openWindow({ folder: false });
  try {
    await until('the start page', () => w.named('HypeProof Studio'));
    w.remove(w.named('HypeProof Studio'));
    await until('the way back', () => w.back().length === 1);
    assert.doesNotMatch(w.back()[0].panel.webview.html, /하던 대화/, 'no conversation is promised where there is none');
    w.back()[0].panel.press({ type: 'openCoach' });
    await until('the start page', () => w.named('HypeProof Studio') && !w.back().length);
  } finally { w.end(); }
});

test('the conversation in the side view counts too', async () => {
  const w = await openWindow();
  try {
    await until('the conversation', () => w.named(COACH));
    w.remove(w.named(COACH));
    await until('the way back', () => w.back().length === 1);
    await quiet(); // nothing of the last tab change may be left: only the side view can speak now
    const visibility = emitter();
    const side = { visible: true, webview: { html: '', options: {}, cspSource: 'x', asWebviewUri: u => u, onDidReceiveMessage: () => ({ dispose() {} }), postMessage: async () => true }, onDidChangeVisibility: visibility.event, onDidDispose: () => ({ dispose() {} }) };
    w.sideView.resolveWebviewView(side);
    await until('no second way while the side view shows it', () => w.back().length === 0);
    await quiet();
    side.visible = false; visibility.fire();
    await until('the way back when the side view closes', () => w.back().length === 1);
  } finally { w.end(); }
});

test('after a restart without a network the way back still works', async () => {
  const first = await openWindow();
  await until('the conversation', () => first.named(COACH));
  first.close();
  const w = await openWindow({ service: 'down', keep: first });
  try {
    await until('the start page says what is wrong', () => w.named('HypeProof Studio'));
    w.remove(w.named('HypeProof Studio'));
    await until('the way back', () => w.back().length === 1);
    w.service = 'ok';
    w.back()[0].panel.press({ type: 'openCoach' });
    await until('the conversation, now that the network is back', () => w.named(COACH) && !w.back().length);
  } finally { w.end(); }
});

test('no way back where the coach is not allowed: a refused seat and the instructor', async () => {
  const refused = await openWindow({ service: 'refused' });
  try {
    await until('the start page', () => refused.named('HypeProof Studio'));
    await quiet();
    refused.remove(refused.named('HypeProof Studio'));
    await quiet();
    assert.deepEqual([refused.back().length, refused.status().shown], [0, false]);
    await refused.commands.get('hypeproof-chat.openCoach')();
    await quiet();
    assert.equal(refused.tabs().length, 0, 'the command does nothing there either');
  } finally { refused.end(); }

  const part = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const staff = await openWindow({ folder: false, secrets: { 'hypeproofChat.issuerToken': `${part({ role: 'issuer' })}.x` } });
  try {
    assert.equal(staff.ISSUER_TOKEN_KEY, 'hypeproofChat.issuerToken');
    await quiet();
    assert.deepEqual([staff.back().length, staff.status().shown], [0, false]);
  } finally { staff.end(); }
});

test('no way back for an instructor who is connected to a class, after the Chalk handoff', async () => {
  const part = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const w = await openWindow({ instructor: true, secrets: { 'hypeproofChat.issuerToken': `${part({ role: 'issuer' })}.x` } });
  try {
    await until('the Service confirms the instructor', () => w.whoami);
    await until('the conversation', () => w.named(COACH));
    await quiet();
    const asked = w.whoami;
    w.named(COACH).panel.press({ type: 'ready' }); // the chat page reports itself, as in the app: the seat is decided again
    await until('the seat is decided with the chat page', () => w.whoami > asked);
    await quiet();
    w.remove(w.named(COACH));
    await quiet();
    assert.deepEqual([w.back().length, w.status().shown], [0, false]);
  } finally { w.end(); }
});

test('the manifest carries the tab and the command', () => {
  const editor = pkg.contributes.customEditors.find(e => e.viewType === VIEW);
  assert.deepEqual([editor.displayName, editor.priority, editor.selector], [BACK, 'option', [{ filenamePattern: 'hypeproof-way-back:*' }]]);
  assert.equal(pkg.contributes.commands.find(c => c.command === 'hypeproof-chat.openCoach')?.title, BACK);
});
