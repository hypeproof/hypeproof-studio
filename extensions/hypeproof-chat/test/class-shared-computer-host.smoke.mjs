// REQ-STUDIO-CLASS-SHARED-COMPUTER — two learners of one class, one computer account, one window that keeps
// its state. The start page (src/startPage.ts) opens the folder through the real ensureWorkspace of
// src/extension.ts; "restart" is a new extension host over the same stores and the window's last folder.
// Invented classes, a stub Service on 127.0.0.1, folders in a temporary directory.
// Not covered here: what the workbench itself draws after the reload (tabs, file list) — release case BB-041.
// Run: node --experimental-strip-types test/class-shared-computer-host.smoke.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';
import { createRequire } from 'node:module';

const bundle = await build({ stdin: { contents: "export { StartPage } from './src/startPage.ts'; export { ActivityConnections } from './src/activityConnections.ts'; export { ensureWorkspace } from './src/extension.ts';", resolveDir: new URL('..', import.meta.url).pathname, loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false, logLevel: 'error' });
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hps-shared-computer-')));
const ids = { first: '2'.repeat(64), second: '3'.repeat(64), third: '4'.repeat(64) };
const room = path.join(tmp, 'KidsWorkshop');
const profiles = new Map();
const seat = (token, id) => { profiles.set(token, { activity_id: id, activity_kind: 'classroom', profile_id: 'kids-class', display_name: '초대 수업', workspace_root: room, ux: { coach: { naming_mode: 'fixed', fallback_name: '코치' } }, welcome: {}, series_index: 1, series_total: 1 }); return token; };
const server = http.createServer((req, res) => {
  const profile = profiles.get((req.headers.authorization ?? '').replace(/^Bearer /, ''));
  const [status, body] = !profile ? [401, { error: { code: 'signature' } }] : req.url === '/v1/profile' ? [200, profile] : req.url === '/v1/activity' ? [200, { activity_id: profile.activity_id }] : [404, { error: { message: 'not found' } }];
  res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body));
});
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const SERVICE = `http://127.0.0.1:${server.address().port}/v1`;

// The computer: keychain, app storage, and per folder the workspace state, as VS Code keeps them.
const store = map => ({ keys: () => [...map.keys()], get: (k, d) => map.has(k) ? map.get(k) : d, update: async (k, v) => { if (v === undefined) map.delete(k); else map.set(k, v); } });
const recent = new Set(); // the app's "recently opened" list, one for all windows
const keychain = new Map(), appState = new Map(), folderState = new Map();
const secrets = { keys: async () => [...keychain.keys()], get: async k => keychain.get(k), store: async (k, v) => { keychain.set(k, v); }, delete: async k => { keychain.delete(k); }, onDidChange: () => ({ dispose() {} }) };
const stateOf = folder => { const key = folder ?? ''; if (!folderState.has(key)) folderState.set(key, new Map()); return store(folderState.get(key)); };

/** One Studio window. `reload()` is what VS Code does after vscode.openFolder and after a restart of the app. */
function openWindow(folder) {
  const w = { folder, opened: [], states: [], dialog: undefined, refuses: undefined };
  const anything = () => new Proxy(function () {}, { get: (t, k) => k === Symbol.toPrimitive ? () => '' : k === 'prototype' ? t.prototype : k === 'then' ? undefined : anything(), apply: () => anything(), construct: () => ({}) });
  const known = {
    workspace: { get workspaceFolders() { return w.folder ? [{ uri: { fsPath: w.folder } }] : undefined; }, getConfiguration: () => ({ get: (key, fallback) => key === 'proxyUrl' ? SERVICE : fallback }) },
    window: { showOpenDialog: async () => w.dialog && [{ fsPath: w.dialog }], showInformationMessage: async () => undefined, showWarningMessage: async () => undefined },
    commands: { executeCommand: async (name, uri) => { if (w.refuses === name) { if (name === 'workbench.action.closeFolder') return; throw new Error('refused'); } if (name === 'vscode.openFolder') { w.folder = fs.realpathSync(uri.fsPath); w.opened.push(w.folder); recent.add(w.folder); } else if (name === 'vscode.removeFromRecentlyOpened') { recent.delete(fs.realpathSync(uri.fsPath)); } else if (name === 'workbench.action.closeFolder') { w.folder = undefined; w.opened.push(undefined); } } },
    Uri: { file: fsPath => ({ fsPath }), parse: s => s },
  };
  const vscode = new Proxy(known, { get: (t, k) => k in t ? t[k] : anything() });
  const real = createRequire(import.meta.url), module = { exports: {} };
  new Function('module', 'exports', 'require', bundle.outputFiles[0].text)(module, module.exports, id => id === 'vscode' ? vscode : real(id));
  const { StartPage, ActivityConnections, ensureWorkspace } = module.exports;
  w.reload = async () => {
    const context = { globalStorageUri: { fsPath: path.join(tmp, 'storage') }, workspaceState: stateOf(w.folder), globalState: store(appState), secrets, extension: { packageJSON: { version: '2026.1224.0' } }, subscriptions: [] };
    w.connections = new ActivityConnections(context, () => SERVICE, () => w.folder, async token => profiles.get(token));
    const wrapped = w.connections.wrap();
    await w.connections.initialize();
    const chat = { openInEditor: async () => {}, ensureProfile: async () => w.connections.current ? profiles.get(w.connections.current.token) ?? null : null, profileFailure: () => null, invalidateProfile() {}, refreshConfig() {},
      hasActiveStream: () => false, setConnectionChanging() {}, coachDisplayName: () => '코치', coachNameIsChosen: () => true, noteFreeClaim() {}, funnelEmit() {} };
    w.page = new StartPage(wrapped, chat, (profile, commit, selected, reflection, validate) => ensureWorkspace(profile, wrapped, false, commit, selected, reflection, validate));
    w.page.panel = { webview: { postMessage: async m => w.states.push(m) } };
    await w.page.handle({ type: 'startReady' });
    return w;
  };
  w.state = () => w.states.at(-1).state;
  /** Types a code and presses start; the window reloads when the app opened another folder. */
  w.enter = async token => { await w.code(token); return w.start(); };
  w.code = async token => { await w.page.handle({ type: 'connectCourse', token }); return w.state(); };
  w.start = async () => {
    const before = w.opened.length;
    await w.page.handle({ type: 'beginCourse' });
    const error = w.state().error;
    if (w.opened.length > before) await w.reload();
    return error;
  };
  w.leave = async () => { const before = w.opened.length, was = w.folder; await w.page.handle({ type: 'disconnectCourse' }); if (w.opened.length > before) { assert.equal(recent.has(was), false, 'the folder of the learner who left is not under "recently opened"'); await w.reload(); } };
  return w;
}
const read = folder => fs.readFileSync(path.join(folder, 'index.html'), 'utf8');

try {
  const w = await openWindow(undefined).reload();
  // The first child works and leaves.
  assert.equal(await w.enter(seat('first-token-synthetic', ids.first)), undefined);
  assert.equal(w.folder, room); assert.equal(w.connections.current.serverId, ids.first, 'connected after the reload');
  fs.writeFileSync(path.join(room, 'index.html'), 'first');
  await w.leave();
  assert.equal(w.connections.current, undefined, 'left');
  assert.equal(w.folder, undefined, 'and the folder of the first child is closed');
  assert.equal(w.state().activities?.length ?? 0, 0, 'the next child is not offered the activity of the first');
  await w.reload();
  assert.equal(w.connections.current, undefined, 'still left after a restart');
  assert.equal(w.folder, undefined);

  // The second child, in the same window: own folder, nothing of the first.
  assert.equal((await w.code(seat('second-token-synthetic', ids.second))).profile.workspace, room + '-2', 'the card names the folder');
  assert.equal(await w.start(), undefined);
  assert.equal(w.folder, room + '-2'); assert.equal(w.connections.current.serverId, ids.second);
  fs.writeFileSync(path.join(room + '-2', 'index.html'), 'second');
  await w.reload();
  assert.equal(w.connections.current.serverId, ids.second, 'a restart keeps the second child');
  await w.leave();

  // The first child comes back with a code for the same seat, then the second.
  assert.equal(await w.enter(seat('first-token-again', ids.first)), undefined);
  assert.equal(w.folder, room); assert.equal(read(w.folder), 'first');
  await w.leave();
  assert.equal(await w.enter(seat('second-token-again', ids.second)), undefined);
  assert.equal(w.folder, room + '-2'); assert.equal(read(w.folder), 'second');
  await w.leave();

  // A renamed folder: no new empty one in its place; the learner picks it, and it is found from then on.
  for (const [token, id, was, now, work] of [['second-token-3', ids.second, room + '-2', path.join(tmp, 'my-game'), 'second'], ['first-token-3', ids.first, room, path.join(tmp, 'my-page'), 'first']]) {
    fs.renameSync(was, now);
    assert.match(await w.enter(seat(token, id)), /찾을 수 없어요/, 'the start stops');
    assert.equal(fs.existsSync(was), false, 'no new folder in the old place');
    w.dialog = now;
    await w.page.handle({ type: 'chooseActivityFolder' });
    assert.equal(w.state().error, undefined);
    assert.equal(await w.start(), undefined);
    assert.equal(w.folder, now); assert.equal(read(now), work);
    await w.leave();
    assert.equal(await w.enter(seat(token + '-again', id)), undefined);
    assert.equal(w.folder, now, 'found again without a question');
    await w.leave();
  }

  // Hidden files are somebody's; what the system puts there is not.
  fs.rmSync(room + '-2', { recursive: true, force: true });
  for (const n of [3, 4]) fs.mkdirSync(`${room}-${n}`);
  fs.mkdirSync(`${room}-3/.git`); fs.writeFileSync(`${room}-4/.DS_Store`, '');
  assert.equal((await w.code(seat('third-token-synthetic', ids.third))).profile.workspace, `${room}-4`);
  await w.page.handle({ type: 'cancelCandidate' });

  // Two windows show the same folder: the later start says so, its card names the next one, and a second press starts.
  const other = await openWindow(undefined).reload();
  const fourth = seat('fourth-token-synthetic', '5'.repeat(64));
  assert.equal((await w.code('third-token-synthetic')).profile.workspace, (await other.code(fourth)).profile.workspace);
  assert.equal(await w.start(), undefined);
  assert.match(await other.start(), /KidsWorkshop-5\(으\)로 바꿨어요/);
  assert.equal(other.state().profile.workspace, `${room}-5`);
  assert.equal(await other.start(), undefined);
  assert.equal(other.folder, `${room}-5`);

  // Two windows: the list and the card of the other one are older than the 연결 해제 of the first child here.
  for (const chosenBefore of [false, true]) {
    assert.equal(await w.leave(), undefined);
    assert.equal(await w.enter(seat(`fifth-token-${chosenBefore}`, '6'.repeat(64))), undefined);
    const work = w.folder, elsewhere = await openWindow(undefined).reload();
    const { ref } = elsewhere.state().activities.find(a => a.workspace === work);
    if (chosenBefore) { await elsewhere.page.handle({ type: 'selectActivity', ref }); assert.equal(elsewhere.state().candidate, true); }
    await w.leave();
    if (!chosenBefore) await elsewhere.page.handle({ type: 'selectActivity', ref });
    else assert.match(await elsewhere.start(), /연결이 해제됐어요/);
    assert.match(elsewhere.state().error, /연결이 해제됐어요/);
    assert.equal(elsewhere.state().candidate, false); assert.equal(elsewhere.folder, undefined, 'the folder of the child who left stays closed');
    assert.equal(elsewhere.connections.current, undefined);
    assert.equal(await w.enter(seat(`fifth-token-again-${chosenBefore}`, '6'.repeat(64))), undefined);
    assert.equal(w.folder, work, 'the code brings it back');
  }

  // Closing is cancelled for unsaved work, or a step fails: nobody else gets in, the work stays, the same button ends it.
  for (const step of ['workbench.action.closeFolder', 'vscode.removeFromRecentlyOpened']) {
    const work = w.folder;
    fs.writeFileSync(path.join(work, 'index.html'), 'fifth');
    w.refuses = step;
    await w.page.handle({ type: 'disconnectCourse' });
    assert.equal(w.state().leaving, true, step); assert.equal(w.state().error, undefined); assert.equal(w.folder, work);
    for (const again of [false, true]) {
      if (again) await w.reload();
      const code = seat('sixth-token-synthetic', '7'.repeat(64));
      for (const m of [{ type: 'connectCourse', token: code }, { type: 'openLocalFolder' }, { type: 'beginCourse' }]) await w.page.handle(m);
      assert.equal(w.state().leaving, true, `${step}: still held, also after a restart`);
      assert.equal(w.state().candidate, false); assert.equal(w.connections.current, undefined); assert.equal(w.folder, work);
    }
    await w.page.handle({ type: 'disconnectCourse' });
    assert.equal(w.state().leaving, true, 'refused a second time');
    w.refuses = undefined;
    await w.leave();
    assert.equal(w.folder, undefined); assert.equal(w.state().leaving, undefined);
    assert.equal(read(work), 'fifth', 'the work is kept');
    assert.equal(await w.enter(seat(`fifth-token-back-${step}`, '6'.repeat(64))), undefined);
    assert.equal(w.folder, work);
  }
  // A class folder that nothing remembers (the app's data is gone, or an earlier class left it): work in it is never entered.
  const tree = dir => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => { const f = path.join(e.parentPath, e.name); return `${path.relative(dir, f)} ${fs.readFileSync(f, 'hex')}`; }).sort();
  let classes = 0;
  /** A class of its own; `folders` are there before: name suffix -> files. Returns where the first learner lands. */
  const lands = async (folders, { again = false } = {}) => {
    const root = path.join(tmp, `Older${++classes}`), id = String(classes).padStart(64, '8'), token = seat(`older-token-${classes}`, id);
    profiles.set(token, { ...profiles.get(token), workspace_root: root, game: { template_tier: 'website' } });
    for (const [suffix, files] of Object.entries(folders(root))) { fs.mkdirSync(root + suffix, { recursive: true }); for (const [name, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root + suffix, name)), { recursive: true }); fs.writeFileSync(path.join(root + suffix, name), text); } }
    const before = Object.keys(folders(root)).map(suffix => tree(root + suffix)), c = await openWindow(undefined).reload();
    const card = (await c.code(token)).profile.workspace;
    assert.equal(await c.start(), undefined); assert.equal(c.state().error, undefined, 'no question, no error');
    const at = c.folder; assert.ok(!card || card.startsWith('~') || card === at || at === root, `the card names the folder: ${card}`);
    Object.keys(folders(root)).forEach((suffix, i) => assert.deepEqual(tree(root + suffix), before[i], `${suffix || 'the plain folder'}: every byte as before`));
    if (again) { fs.writeFileSync(path.join(at, 'index.html'), 'mine'); await c.leave(); assert.equal(await c.enter(token), undefined); assert.equal(c.folder, at, 'the remembered activity goes on in its folder'); assert.equal(read(at), 'mine'); }
    await c.leave();
    return at.slice(root.length);
  };
  const fresh = path.join(tmp, 'Fresh'), freshToken = seat('older-token-start', '9'.repeat(64)); profiles.set(freshToken, { ...profiles.get(freshToken), workspace_root: fresh, game: { template_tier: 'website' } });
  const f = await openWindow(undefined).reload(); assert.equal(await f.enter(freshToken), undefined); await f.leave();
  const START = read(fresh); assert.match(START, /내 웹사이트/, "Studio's own start page");
  assert.equal(await lands(() => ({ '': { 'index.html': 'old page', 'cat.svg': '<svg/>' } }), { again: true }), '-2', 'work without a memory: the next free name');
  assert.equal(await lands(() => ({ '': { 'index.html': START } }), { again: true }), '', 'only the untouched start page: used again');
  assert.equal(await lands(() => ({ '': { 'index.html': START, '.DS_Store': 'x' } })), '');
  assert.equal(await lands(() => ({ '': { 'index.html': START.replace('내 웹사이트', '내 웹사이투') } })), '-2', 'a changed start page is work, also with the same length');
  assert.equal(await lands(() => ({ '': { 'index.html': START, 'notes.txt': '' } })), '-2');
  assert.equal(await lands(() => ({ '': { '.git/HEAD': 'x' } })), '-2');
  assert.equal(await lands(() => ({ '': { 'index.html': 'old' }, '-2': { 'index.html': 'older' } }), { again: true }), '-3', '-2 is there already');
  assert.equal(await lands(() => ({ '': { 'index.html': 'old' }, '-2': { 'index.html': START } })), '-2');
  assert.equal(await lands(() => Object.fromEntries(Array.from({ length: 21 }, (_, i) => [i ? `-${i + 1}` : '', { a: 'old' }]))), '-22', 'more than twenty older folders');
  if (process.platform !== 'win32' && process.getuid?.() !== 0) {
    const root = path.join(tmp, `Older${classes + 1}`); fs.mkdirSync(root); fs.writeFileSync(path.join(root, 'index.html'), START); fs.chmodSync(root, 0o000);
    assert.equal(await lands(() => ({})), '-2', 'a folder that cannot be read counts as work'); fs.chmodSync(root, 0o700); assert.equal(read(root), START);
  }
  // The older work is taken away later: the learner stays in the folder with their own work.
  { const root = path.join(tmp, `Older${++classes}`), token = seat('older-token-moved', 'a'.repeat(64)); profiles.set(token, { ...profiles.get(token), workspace_root: root }); fs.mkdirSync(root); fs.writeFileSync(path.join(root, 'x.txt'), 'old');
    const c = await openWindow(undefined).reload(); assert.equal(await c.enter(token), undefined); assert.equal(c.folder, root + '-2'); fs.writeFileSync(path.join(root + '-2', 'index.html'), 'mine'); await c.leave(); fs.rmSync(root, { recursive: true });
    assert.equal(await c.enter(token), undefined); assert.equal(c.folder, root + '-2'); assert.equal(read(c.folder), 'mine'); }
  console.log('PASS class on a shared computer: two learners in one window, restart, renamed folder, hidden files, two windows, a folder that would not close, older folders nobody remembers');
} finally {
  server.close(); server.closeAllConnections?.();
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(0);
