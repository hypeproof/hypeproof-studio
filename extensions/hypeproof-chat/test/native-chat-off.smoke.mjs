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

// 1. Core: the one method every reader goes through, taken from the pristine and from the patched file.
const REL = 'src/vs/platform/configuration/common/configurationModels.ts';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hps-chat-off-'));
try {
  const upstream = path.join(repo, 'scripts/patches/core/upstream', REL), patched = path.join(tmp, REL);
  fs.mkdirSync(path.dirname(patched), { recursive: true }); fs.copyFileSync(upstream, patched);
  execFileSync('git', ['init', '-q'], { cwd: tmp });
  execFileSync('git', ['apply', '--ignore-whitespace', path.join(repo, 'scripts/patches/core/hps-editor-chat-off.patch')], { cwd: tmp, stdio: 'pipe' });
  const read = (file, key, stored) => {
    const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.ES2022, true);
    const owner = source.statements.find(n => ts.isClassDeclaration(n) && n.name.text === 'Configuration');
    const method = owner.members.find(n => ts.isMethodDeclaration(n) && n.name.text === 'getValue');
    const { outputText } = ts.transpileModule(`class C { ${method.getText()} } C;`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } });
    return Object.assign(new (vm.runInNewContext(outputText))(), { getConsolidatedConfigurationModel: () => ({ getValue: () => stored }) }).getValue(key, {}, undefined);
  };
  for (const stored of [false, undefined, true, 'no']) assert.equal(read(patched, KEY, stored), true, `stored ${stored}: the chat stays off`);
  assert.equal(read(patched, 'chat.other', false), false, 'any other setting is read as before');
  assert.equal(read(upstream, KEY, false), false, 'control: the pristine method lets a stored value through');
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
