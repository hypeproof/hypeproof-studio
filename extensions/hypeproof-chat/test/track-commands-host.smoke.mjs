// REQ-STUDIO-TRACK-START / REQ-STUDIO-TRACK-BUILD — the production command module (src/trackCommands.ts)
// with VS Code and the account session as fixtures, against real temporary folders. Proves: nothing is
// written before 만들기, nothing is sent before 보내기, existing files stay, only the game's own files are
// sent, the wait ends on a result or a cancel, and no file content reaches the console.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mkdtemp, mkdir, writeFile, readFile, readdir, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const require = createRequire(import.meta.url);
const src = fileURLToPath(new URL('../src/', import.meta.url));
const bundle = await build({ stdin: { contents: "export * from './trackCommands.ts'; export { AccountError } from './accountSession.ts';", resolveDir: src, loader: 'ts' },
  bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false });
const MARK = 'TRACK-SOURCE-MARK-7f3a';

async function fixture({ files = {}, workspace = true, folder = true, accounts = true, refusal = null } = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'studio-track-host-')));
  for (const [rel, content] of Object.entries(files)) { await mkdir(join(root, rel, '..'), { recursive: true }); await writeFile(join(root, rel), content); }
  const w = { root, dialogs: [], calls: [], commands: new Map(), executed: [], refreshed: 0, logs: [], answer: () => undefined, reply: undefined, cancelAfter: Infinity, polls: 0 };
  const item = (args) => args.filter(a => a && typeof a === 'object' && 'title' in a);
  const message = type => async (text, ...rest) => {
    const options = rest[0] && typeof rest[0] === 'object' && !('title' in rest[0]) ? rest[0] : undefined;
    const items = item(rest);
    w.dialogs.push({ type, text, modal: options?.modal === true, detail: options?.detail, buttons: items.map(i => i.title) });
    const title = w.answer({ type, text, modal: options?.modal === true });
    return items.find(i => i.title === title);
  };
  const vscode = {
    ProgressLocation: { Notification: 15 },
    workspace: { workspaceFolders: workspace ? [{ uri: { fsPath: root } }] : undefined },
    commands: { registerCommand: (id, fn) => { w.commands.set(id, fn); return { dispose() {} }; }, executeCommand: async id => { w.executed.push(id); } },
    window: {
      showWarningMessage: message('warning'), showInformationMessage: message('information'),
      withProgress: async (options, task) => {
        w.progress = options;
        const listeners = new Set(), token = { isCancellationRequested: false, onCancellationRequested: fn => { listeners.add(fn); return { dispose: () => listeners.delete(fn) }; } };
        return task({ report: r => (w.reports ??= []).push(r.message) }, token, () => { token.isCancellationRequested = true; for (const fn of listeners) fn(); });
      },
    },
  };
  // The cancel lever: after `cancelAfter` reads the person presses 취소 on the progress notification.
  const realWithProgress = vscode.window.withProgress;
  vscode.window.withProgress = (options, task) => realWithProgress(options, (progress, token, cancel) => { w.cancel = cancel; return task(progress, token); });
  const module = { exports: {} };
  vm.runInThisContext(`(function (module, exports, require) {${bundle.outputFiles[0].text}\n})`)(module, module.exports, id => id === 'vscode' ? vscode : require(id));
  const api = module.exports;
  const account = {
    trackRequest: async (path, body) => {
      w.calls.push({ path, body });
      if (path.startsWith('/me/track/builds/')) { w.polls++; if (w.polls >= w.cancelAfter) w.cancel(); }
      const r = w.reply(path, body);
      if (r instanceof Error) throw r;
      return r;
    },
  };
  const context = { subscriptions: [] };
  api.registerTrackCommands(context, {
    accounts: accounts ? account : undefined, folder: () => (folder ? root : undefined),
    writeRefusal: () => refusal, refreshCards: async () => { w.refreshed++; }, wait: { intervalMs: 1, timeoutMs: 2_000 },
  });
  w.run = async id => {
    const original = { log: console.log, info: console.info, warn: console.warn, error: console.error };
    for (const k of Object.keys(original)) console[k] = (...a) => { w.logs.push(a.map(String).join(' ')); };
    try { await w.commands.get(id)(); } finally { Object.assign(console, original); }
  };
  return { w, api, context };
}
const TEMPLATE = { schema: 'track-template/1', pack: { id: 'game-love2d', version: '1', digest: 'd' },
  files: { 'conf.lua': 'c', 'main.lua': 'template main', 'game/core.lua': 'k', 'game/choices.lua': 'return {}\n', 'track.json': '{}\n' } };

test('both commands are registered under their ids', async () => {
  const { w, api, context } = await fixture();
  assert.deepEqual([...w.commands.keys()], [api.TRACK_START_COMMAND, api.TRACK_BUILD_COMMAND]);
  assert.deepEqual([api.TRACK_START_COMMAND, api.TRACK_BUILD_COMMAND], ['hypeproof-chat.track.start', 'hypeproof-chat.track.build']);
  assert.equal(context.subscriptions.length, 2);
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const declared = manifest.contributes.commands.filter(c => c.command.startsWith('hypeproof-chat.track.'));
  assert.deepEqual(declared.map(c => [c.command, c.title, c.enablement]), [['hypeproof-chat.track.start', 'HypeProof: 게임 만들기 시작', undefined], ['hypeproof-chat.track.build', 'HypeProof: Foundry로 검증하기', undefined]]);
  // Gated by Service state (the start page's track block), not a setting: hidden from every menu.
  const entries = Object.values(manifest.contributes.menus).flat().filter(m => m.command?.startsWith('hypeproof-chat.track.'));
  assert.deepEqual(entries, [{ command: 'hypeproof-chat.track.start', when: 'false' }, { command: 'hypeproof-chat.track.build', when: 'false' }]);
  assert.equal(Object.keys(manifest.contributes.configuration.properties).some(k => /track/i.test(k)), false);
});

test('start: writes the template only after 만들기, keeps an existing file, and suggests love .', async () => {
  const { w } = await fixture({ files: { 'main.lua': '-- mine\n' } });
  w.reply = () => TEMPLATE;
  w.answer = d => (d.modal ? '만들기' : undefined);
  await w.run('hypeproof-chat.track.start');
  const modal = w.dialogs.find(d => d.modal);
  assert.match(modal.text, /4개/);
  assert.deepEqual(modal.buttons, ['만들기', '취소']);
  assert.ok(modal.detail.includes(w.root) && /덮어쓰지 않고/.test(modal.detail) && modal.detail.includes('track.json'));
  assert.equal(await readFile(join(w.root, 'main.lua'), 'utf8'), '-- mine\n');
  assert.equal(await readFile(join(w.root, 'game/choices.lua'), 'utf8'), 'return {}\n');
  const done = w.dialogs.at(-1);
  assert.match(done.text, /4개를 만들었어요/); assert.match(done.text, /1개는 그대로/); assert.match(done.text, /love \./);
  assert.deepEqual(w.calls.map(c => c.path), ['/me/track/template']);
});

test('start: 취소, a folder refusal, 409 picks_incomplete, no folder and no account write nothing', async () => {
  const cancel = await fixture();
  cancel.w.reply = () => TEMPLATE; cancel.w.answer = () => '취소';
  await cancel.w.run('hypeproof-chat.track.start');
  assert.deepEqual(await readdir(cancel.w.root), []);
  const locked = await fixture({ refusal: '이 폴더는 읽기만 할 수 있어요.' });
  locked.w.reply = () => TEMPLATE; locked.w.answer = () => '만들기';
  await locked.w.run('hypeproof-chat.track.start');
  assert.equal(locked.w.dialogs.some(d => d.modal), false);
  assert.equal(locked.w.dialogs.at(-1).text, '이 폴더는 읽기만 할 수 있어요.');
  assert.deepEqual(await readdir(locked.w.root), []);
  const early = await fixture();
  early.w.reply = () => new early.api.AccountError('picks_incomplete', 'x');
  await early.w.run('hypeproof-chat.track.start');
  assert.match(early.w.dialogs.at(-1).text, /시작 화면의 질문 카드/);
  assert.deepEqual(await readdir(early.w.root), []);
  const none = await fixture({ folder: false, workspace: false });
  none.w.reply = () => TEMPLATE;
  await none.w.run('hypeproof-chat.track.start');
  assert.match(none.w.dialogs.at(-1).text, /폴더를 먼저 열어/);
  assert.equal(none.w.calls.length, 0);
  const fallback = await fixture({ folder: false });
  fallback.w.reply = () => TEMPLATE; fallback.w.answer = () => '만들기';
  await fallback.w.run('hypeproof-chat.track.start');
  assert.ok((await readdir(fallback.w.root)).includes('main.lua'), 'falls back to the first workspace folder');
  const signedOut = await fixture({ accounts: false });
  await signedOut.w.run('hypeproof-chat.track.start');
  assert.match(signedOut.w.dialogs.at(-1).text, /로그인/);
  const unsafe = await fixture();
  unsafe.w.reply = () => ({ ...TEMPLATE, files: { 'main.lua': 'm', '../escape.lua': 'x' } }); unsafe.w.answer = () => '만들기';
  await unsafe.w.run('hypeproof-chat.track.start');
  assert.equal(unsafe.w.dialogs.some(d => d.modal), false);
  assert.deepEqual(await readdir(unsafe.w.root), []);
});

const GAME = { 'conf.lua': `-- ${MARK}\n`, 'main.lua': `-- ${MARK}\n`, 'game/core.lua': 'return {}\n', 'game/rewards/slot.lua': 'return 1\n', 'sim/run.lua': 'os.exit()\n', 'notes.txt': 'n', '.env': 'SECRET=1' };

test('build: sends only the game files after 보내기, waits, refreshes the start page cards', async () => {
  const { w } = await fixture({ files: GAME });
  const states = ['queued', 'leased', 'passed'];
  w.reply = (path) => path === '/me/track/builds' ? { id: 'tb_abc123', status: 'queued', created: true } : { id: 'tb_abc123', status: states.shift(), receipt: { ok: true } };
  w.answer = d => (d.modal ? '보내기' : '시작 화면 열기');
  await w.run('hypeproof-chat.track.build');
  const modal = w.dialogs.find(d => d.modal);
  assert.match(modal.text, /4개\(1KB\)를 HypeProof Foundry로/);
  assert.deepEqual(modal.buttons, ['보내기', '취소']);
  assert.match(modal.detail, /이번 검증에만 쓰이고, 결과가 돌아오면 지워져요/);
  const post = w.calls.find(c => c.path === '/me/track/builds');
  assert.deepEqual(Object.keys(post.body.files), ['conf.lua', 'game/core.lua', 'game/rewards/slot.lua', 'main.lua']);
  assert.match(post.body.request_id, /^[A-Za-z0-9_-]{8,64}$/);
  assert.deepEqual(w.calls.slice(1).map(c => c.path), ['/me/track/builds/tb_abc123', '/me/track/builds/tb_abc123', '/me/track/builds/tb_abc123']);
  assert.equal(w.progress.cancellable, true);
  assert.equal(w.refreshed, 1);
  assert.match(w.dialogs.at(-1).text, /통과했어요.*질문 카드/);
  assert.deepEqual(w.executed, ['hypeproof-chat.start']);
  assert.equal(w.logs.some(l => l.includes(MARK)), false, 'no file content in the console');
});

test('build: 취소 sends nothing; missing core sends nothing; a Service refusal is said in Korean', async () => {
  const cancel = await fixture({ files: GAME });
  cancel.w.reply = () => { throw new Error('must not send'); }; cancel.w.answer = () => '취소';
  await cancel.w.run('hypeproof-chat.track.build');
  assert.equal(cancel.w.calls.length, 0);
  const missing = await fixture({ files: { 'main.lua': 'x', 'sim/core.lua': 'x' } });
  missing.w.answer = () => '보내기';
  await missing.w.run('hypeproof-chat.track.build');
  assert.equal(missing.w.dialogs.some(d => d.modal), false);
  assert.match(missing.w.dialogs.at(-1).text, /main\.lua와 game\/core\.lua/);
  assert.equal(missing.w.calls.length, 0);
  const limit = await fixture({ files: GAME });
  limit.w.reply = () => new limit.api.AccountError('build_limit', 'x'); limit.w.answer = d => (d.modal ? '보내기' : undefined);
  await limit.w.run('hypeproof-chat.track.build');
  assert.match(limit.w.dialogs.at(-1).text, /24시간/);
  assert.equal(limit.w.refreshed, 0);
});

test('build: stopping the wait says the build goes on; a failed build (also out of attempts) points to the card', async () => {
  const stop = await fixture({ files: GAME });
  stop.w.cancelAfter = 2;
  stop.w.reply = path => path === '/me/track/builds' ? { id: 'tb_abc123', status: 'queued' } : { id: 'tb_abc123', status: 'queued' };
  stop.w.answer = d => (d.modal ? '보내기' : undefined);
  await stop.w.run('hypeproof-chat.track.build');
  assert.match(stop.w.dialogs.at(-1).text, /기다리기만 멈췄어요/);
  assert.equal(stop.w.polls, 2);
  assert.equal(stop.w.refreshed, 0);
  const failed = await fixture({ files: GAME });
  failed.w.reply = path => path === '/me/track/builds' ? { id: 'tb_abc123', status: 'queued' } : { id: 'tb_abc123', status: 'failed', receipt: { ok: false, error: 'attempts' } };
  failed.w.answer = d => (d.modal ? '보내기' : undefined);
  await failed.w.run('hypeproof-chat.track.build');
  assert.match(failed.w.dialogs.at(-1).text, /걸린 곳은 시작 화면의 질문 카드/);
  assert.equal(failed.w.refreshed, 1);
  assert.deepEqual(failed.w.executed, []);
});
