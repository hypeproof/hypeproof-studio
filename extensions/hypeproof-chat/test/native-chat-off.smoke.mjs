// REQ-STUDIO-EDITOR-CHAT-OFF — the editor's built-in chat stays off; Studio has its own coach.
//   node --experimental-strip-types test/native-chat-off.smoke.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
const require = createRequire(import.meta.url), ts = require('typescript');
const extension = fileURLToPath(new URL('..', import.meta.url)), repo = path.resolve(extension, '../..');
const KEY = 'chat.disableAIFeatures';

// 1. Core: the patched places, run from the pristine and from the patched files.
const FILES = {
  config: 'src/vs/platform/configuration/common/configurationModels.ts', links: 'src/vs/platform/url/common/urlService.ts',
  setup: 'src/vs/workbench/contrib/chat/browser/chatSetup/chatSetupContributions.ts', signIn: 'src/vs/workbench/contrib/chat/browser/chatSetup/chatSetupRunner.ts',
};
const upstream = path.join(repo, 'scripts/patches/core/upstream'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hps-chat-off-'));
/** One method of one class of an editor file, on `self`, with `given` for the names it uses. */
const method = (root, file, owner, name, self, given = {}) => {
  const source = ts.createSourceFile(file, fs.readFileSync(path.join(root, file), 'utf8'), ts.ScriptTarget.ES2022, true);
  let found;
  const visit = n => { if (ts.isClassDeclaration(n) && n.name?.text === owner) found = n.members.find(m => ts.isMethodDeclaration(m) && m.name.getText() === name && m.body); else ts.forEachChild(n, visit); };
  visit(source); assert.ok(found, `${owner}.${name} is there`);
  const { outputText } = ts.transpileModule(`class C { ${found.getText().replace(/^override /, '')} } C;`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } });
  return Object.assign(new (vm.runInNewContext(outputText, given))(), self);
};
try {
  for (const rel of Object.values(FILES)) { fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true }); fs.copyFileSync(path.join(upstream, rel), path.join(tmp, rel)); }
  execFileSync('git', ['init', '-q'], { cwd: tmp });
  execFileSync('git', ['apply', '--ignore-whitespace', path.join(repo, 'scripts/patches/core/hps-editor-chat-off.patch')], { cwd: tmp, stdio: 'pipe' });

  // The setting.
  const read = (root, key, stored) => method(root, FILES.config, 'Configuration', 'getValue', { getConsolidatedConfigurationModel: () => ({ getValue: () => stored }) }).getValue(key, {}, undefined);
  for (const stored of [false, undefined, true, 'no']) assert.equal(read(tmp, KEY, stored), true, `stored ${stored}: the chat stays off`);
  assert.equal(read(tmp, 'chat.other', false), false, 'any other setting is read as before');
  assert.equal(read(upstream, KEY, false), false, 'control: the pristine method lets a stored value through');

  // Links. [authority, path]; the place is the one every link passes, in the main process and in the window.
  const open = async (root, [authority, path]) => {
    let reached = 0;
    const service = method(root, FILES.links, 'AbstractURLService', 'open', { handlers: new Set([{ handleURL: async () => { reached++; return false; } }]) },
      { first: async tasks => { for (const task of tasks) { const v = await task(); if (v) return v; } }, Promise });
    return [await service.open({ authority, path }), reached];
  };
  const ours = 'hypeproof.hypeproof-chat';
  const chatLinks = [['GitHub.copilot-chat', ''], ['github.copilot-chat', '/'], ['chat-plugin', '/install'], ['chat-plugin', '/add-marketplace'],
    ...['prompt', 'instructions', 'mode', 'agent'].map(k => ['', `chat-${k}/install`]), ['', 'mcp/install'], ['', 'mcp/by-name/x'], ['', 'mcp/example.test']];
  const otherLinks = [[ours, '/join'], [ours, '/account-return'], [ours, '/account-handoff'], [ours, '/purchase-return'], ['file', '/tmp/a.txt'], ['settings', '/editor.fontSize'], ['some.extension', '/mcp/callback'], ['', 'extension/some.extension']];
  for (const link of chatLinks) {
    assert.deepEqual(await open(tmp, link), [true, 0], `${link.join('')}: counts as done and reaches nothing`);
    assert.deepEqual(await open(upstream, link), [false, 1], `control ${link.join('')}: the pristine code hands it on`);
  }
  for (const link of otherLinks) assert.deepEqual(await open(tmp, link), [false, 1], `${link.join('')}: handed on as before`);
  const { parseJoinLink } = await import('../src/joinLink.ts');
  const join = { scheme: 'studio', authority: ours, path: '/join', query: 'class=c1', fragment: '' };
  assert.deepEqual([parseJoinLink(join, 'studio').kind, (await open(tmp, [join.authority, join.path]))[1]], ['join', 1], 'the class link our own reader accepts is handed on');

  // The setup command: nothing is written, nothing opens.
  const setup = async root => {
    const did = [];
    const names = ['IChatWidgetService', 'IInstantiationService', 'IDialogService', 'ICommandService', 'ILifecycleService', 'IConfigurationService'];
    const services = { IChatWidgetService: { revealWidget: async () => { did.push('chat'); } }, IConfigurationService: { getValue: () => true, updateValue: (k, v) => { did.push(`${k}=${v}`); } }, ILifecycleService: {} };
    const result = await method(root, FILES.setup, 'ChatSetupTriggerAction', 'run', {}, { ...Object.fromEntries(names.map(n => [n, n])), ChatConfiguration: { AIDisabled: KEY }, controller: {},
      context: { update: async () => { did.push('shown'); } }, ChatSetup: { getInstance: () => ({ run: async () => { did.push('sign-in'); return { success: undefined }; } }) } })
      .run({ get: n => services[n] ?? {} }, 'agent', { inputValue: 'x' });
    return [result, did];
  };
  assert.deepEqual(await setup(tmp), [false, []], 'the setup command does nothing');
  assert.deepEqual((await setup(upstream))[1], ['shown', `${KEY}=false`, 'chat', 'chat', 'sign-in'], 'control: the pristine command does all of it');

  // The sign-in itself, for every other caller.
  const signIn = async (root, hidden) => { let ran = 0; await method(root, FILES.signIn, 'ChatSetup', 'run', { context: { state: { hidden } }, doRun: async () => { ran++; return {}; } }).run(); return ran; };
  assert.deepEqual([await signIn(tmp, true), await signIn(tmp, false), await signIn(upstream, true)], [0, 1, 1], 'no sign-in while the chat is off; controls: only the guard stops it');
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }

// 2. Extension: the real activate(), stopped at the activity store, on a settings stand-in that tells its listeners.
const bundle = await build({ stdin: { contents: "export {activate} from './src/extension';", resolveDir: extension, loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false });
async function start(scopes, { readOnly = false } = {}) {
  const listeners = [], writes = [];
  const set = async (scope, value) => {
    if (value === undefined) delete scopes[scope]; else scopes[scope] = value;
    for (const f of listeners) f({ affectsConfiguration: k => k === KEY });
  };
  const vscode = {
    ConfigurationTarget: { Global: 1, Workspace: 2, WorkspaceFolder: 3 }, ViewColumn: { One: 1 }, Uri: { joinPath: () => ({}), file: fsPath => ({ fsPath }) },
    commands: { executeCommand: async () => {} }, window: { browserTabs: [] },
    workspace: { workspaceFolders: [], onDidChangeConfiguration: f => { listeners.push(f); return { dispose() {} }; },
      getConfiguration: section => ({
        get: k => (section === 'chat' && k === 'disableAIFeatures' ? scopes.workspace ?? scopes.user ?? true : undefined),
        inspect: k => (section === 'chat' && k === 'disableAIFeatures' ? { defaultValue: true, globalValue: scopes.user, workspaceValue: scopes.workspace } : undefined),
        update: async (k, value, target) => {
          if (section !== 'chat') return;
          writes.push([k, value, target]);
          if (readOnly) throw Error('read-only');
          await set(target === 1 ? 'user' : 'workspace', value);
        },
      }) },
  };
  const mod = { exports: {} }, state = new Map(), warnings = [];
  vm.runInNewContext(bundle.outputFiles[0].text, { module: mod, exports: mod.exports, require: id => (id === 'vscode' ? vscode : require(id)), process, console: { ...console, warn: m => warnings.push(m) }, Buffer, URL });
  await assert.rejects(mod.exports.activate({ subscriptions: [], globalState: { get: (k, d) => (state.has(k) ? state.get(k) : d), update: async (k, v) => { state.set(k, v); } }, get globalStorageUri() { throw Error('activity-store-test-boundary'); } }), /activity-store-test-boundary/, 'activation goes on');
  return { scopes, writes, warnings, set, settled: () => new Promise(r => setTimeout(r, 20)) };
}
{
  const old = await start({ user: false, workspace: false });
  assert.deepEqual(old.scopes, {}, 'a profile and a work folder that already switched it: both values are gone after the start');
  for (const scope of ['user', 'workspace']) {
    await old.set(scope, false); await old.settled();
    assert.deepEqual(old.scopes, {}, `a change while the app runs, ${scope} settings: reset at once`);
  }
  const clean = await start({});
  assert.deepEqual(clean.writes, [], 'nothing is written when nothing was changed');
  const on = await start({ user: true });
  assert.deepEqual([on.writes, on.scopes], [[], { user: true }], 'a value that keeps it off is left alone');
  const locked = await start({ user: false, workspace: false }, { readOnly: true });
  await locked.settled();
  assert.deepEqual(locked.writes.map(w => w[2]), [1, 2], 'settings files that cannot be written: one attempt each, the first does not stop the second, no loop');
  assert.equal(locked.warnings.filter(w => /reset the built-in chat/.test(w)).length, 2);
}
console.log('native-chat-off: OK');
