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
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const require = createRequire(import.meta.url);
const src = fileURLToPath(new URL('../src/', import.meta.url));
const bundle = await build({ stdin: { contents: "export * from './trackCommands.ts'; export { AccountError } from './accountSession.ts'; export { sourceDigest, demoLove } from './trackGame.ts';", resolveDir: src, loader: 'ts' },
  bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false });
const MARK = 'TRACK-SOURCE-MARK-7f3a';
// The four tracks' kinds, words and file rules, as the Service serves them (test/fixtures/track-kinds.json).
const KINDS = Object.fromEntries(JSON.parse(readFileSync(new URL('./fixtures/track-kinds.json', import.meta.url), 'utf8')).tracks.map(t => [t.kind, t]));
const stateFor = (kind, extra = {}) => { const t = KINDS[kind]; return { track: { schema: 'track-state/1', pack: { id: t.id, version: t.version, title: t.title, digest: 'd' }, kind: t.kind, labels: t.labels, files: t.files,
  stage: 'S2', stage_name: null, level: 1, hook: '한 문장', slots: [], complete: true, builds: [], ...extra } }; };

async function fixture({ files = {}, workspace = true, folder = true, accounts = true, refusal = null, track = stateFor('game-love2d') } = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'studio-track-host-')));
  for (const [rel, content] of Object.entries(files)) { await mkdir(join(root, rel, '..'), { recursive: true }); await writeFile(join(root, rel), content); }
  const w = { root, dialogs: [], calls: [], commands: new Map(), executed: [], refreshed: 0, logs: [], answer: () => undefined, reply: undefined, cancelAfter: Infinity, polls: 0, terminals: [] };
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
      terminals: w.terminals,
      createTerminal: options => { const t = { name: options.name, creationOptions: options, exitStatus: undefined, shown: 0, sent: [], show() { this.shown++; }, sendText(text) { this.sent.push(text); } }; w.terminals.push(t); return t; },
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
      // The commands read the track (kind, words, files rule) first; `track: false` leaves /me/track to w.reply.
      if (path === '/me/track' && track) return structuredClone(track);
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
  const ids = ['hypeproof-chat.track.start', 'hypeproof-chat.track.build', 'hypeproof-chat.track.reset', 'hypeproof-chat.track.package', 'hypeproof-chat.track.play'];
  assert.deepEqual([...w.commands.keys()], ids);
  assert.deepEqual([api.TRACK_START_COMMAND, api.TRACK_BUILD_COMMAND, api.TRACK_RESET_COMMAND, api.TRACK_PACKAGE_COMMAND, api.TRACK_PLAY_COMMAND], ids);
  assert.equal(context.subscriptions.length, 5);
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const declared = manifest.contributes.commands.filter(c => c.command.startsWith('hypeproof-chat.track.'));
  assert.deepEqual(declared.map(c => [c.command, c.title, c.enablement]), [['hypeproof-chat.track.start', 'HypeProof: 만들기 시작', undefined], ['hypeproof-chat.track.build', 'HypeProof: Foundry로 검증하기', undefined],
    ['hypeproof-chat.track.reset', 'HypeProof: 고른 카드 다시 고르기', undefined], ['hypeproof-chat.track.package', 'HypeProof: 검증된 데모 패키지 만들기', undefined],
    ['hypeproof-chat.track.play', 'HypeProof: 게임 실행', undefined]]);
  // Gated by Service state (the start page's track block), not a setting: hidden from every menu.
  const entries = Object.values(manifest.contributes.menus).flat().filter(m => m.command?.startsWith('hypeproof-chat.track.'));
  assert.deepEqual(entries, ids.map(command => ({ command, when: 'false' })));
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
  assert.deepEqual(w.calls.map(c => c.path), ['/me/track', '/me/track/template']);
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
  assert.equal(none.w.calls.length, 0, 'no folder: not even the track is read');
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
  assert.deepEqual(w.calls.slice(2).map(c => c.path), ['/me/track/builds/tb_abc123', '/me/track/builds/tb_abc123', '/me/track/builds/tb_abc123']);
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
  assert.deepEqual(cancel.w.calls.map(c => c.path), ['/me/track'], '취소 sends nothing (the track is only read)');
  const missing = await fixture({ files: { 'main.lua': 'x', 'sim/core.lua': 'x' } });
  missing.w.answer = () => '보내기';
  await missing.w.run('hypeproof-chat.track.build');
  assert.equal(missing.w.dialogs.some(d => d.modal), false);
  assert.match(missing.w.dialogs.at(-1).text, /main\.lua, game\/core\.lua 파일이 있어야 보낼 수 있어요\. 먼저 "게임 만들기 시작"으로/);
  assert.deepEqual(missing.w.calls.map(c => c.path), ['/me/track']);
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

test('reset: 다시 고르기 clears the choices after the modal and reads the cards again; 취소 sends nothing', async () => {
  const { w } = await fixture();
  w.reply = path => (path === '/me/track/reset' ? { ok: true, track: null } : new Error('unexpected'));
  w.answer = d => (d.modal ? '다시 고르기' : undefined);
  await w.run('hypeproof-chat.track.reset');
  const modal = w.dialogs.find(d => d.modal);
  assert.equal(modal.text, '고른 카드를 지우고 다시 고를까요?');
  assert.equal(modal.detail, '만든 게임 파일과 검증 기록은 그대로예요.');
  assert.deepEqual(modal.buttons, ['다시 고르기', '취소']);
  assert.deepEqual(w.calls, [{ path: '/me/track', body: undefined }, { path: '/me/track/reset', body: {} }]);
  assert.equal(w.refreshed, 1);
  assert.match(w.dialogs.at(-1).text, /다시 골라 주세요/);
  const cancel = await fixture();
  cancel.w.reply = () => { throw new Error('must not send'); }; cancel.w.answer = () => '취소';
  await cancel.w.run('hypeproof-chat.track.reset');
  assert.deepEqual(cancel.w.calls.map(c => c.path), ['/me/track'], '취소 sends nothing');
  assert.equal(cancel.w.refreshed, 0);
});

const SENT = { 'conf.lua': 'c\n', 'main.lua': 'm\n', 'game/core.lua': 'k\n', 'game/build.lua': 'return {demo = false}\n' };
const trackWith = (digest, status = 'passed') => ({ track: { schema: 'track-state/1', pack: { id: 'game-love2d', version: '1', title: '슬롯 디펜스', digest: 'd' }, stage: 'S3', complete: true,
  slots: [], builds: [{ id: 'tb_abc123', status, receipt: status === 'passed' ? { ok: true, verify: { source_digest: digest, gates: [] } } : null }] } });

test('package: the verified code writes dist/<folder>-demo.love after 만들기, never over an existing file', async () => {
  const { w, api } = await fixture({ files: { ...SENT, 'game/notes.txt': 'not part of the game' }, track: false });
  const digest = api.sourceDigest(SENT);
  w.reply = path => (path === '/me/track' ? trackWith(digest) : new Error('unexpected'));
  w.answer = d => (d.modal ? '만들기' : undefined);
  await w.run('hypeproof-chat.track.package');
  const base = w.root.split('/').at(-1).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') + '-demo';
  const modal = w.dialogs.find(d => d.modal);
  assert.equal(modal.text, `검증된 데모 파일 dist/${base}.love을 만들까요?`);
  assert.deepEqual(modal.buttons, ['만들기', '취소']);
  assert.ok((await readFile(join(w.root, `dist/${base}.love`))).equals(api.demoLove(SENT)));
  assert.equal(w.dialogs.at(-1).text, `Foundry가 검증한 코드와 같아요. 데모 파일: dist/${base}.love. LÖVE가 설치돼 있으면 \`love dist/${base}.love\`로 실행해 볼 수 있어요.`);
  await w.run('hypeproof-chat.track.package');
  assert.deepEqual((await readdir(join(w.root, 'dist'))).sort(), [`${base}-2.love`, `${base}.love`]);
  assert.deepEqual(w.calls.map(c => c.path), ['/me/track', '/me/track']);
});

test('package: code changed since verification writes nothing and offers Foundry로 검증하기; no passed build writes nothing', async () => {
  const { w, api } = await fixture({ files: { ...SENT, 'game/core.lua': 'k2\n' }, track: false });
  w.reply = () => trackWith(api.sourceDigest(SENT));
  w.answer = d => (d.modal ? '만들기' : 'Foundry로 검증하기');
  await w.run('hypeproof-chat.track.package');
  assert.equal(w.dialogs.some(d => d.modal), false, 'no package modal');
  assert.match(w.dialogs.at(-1).text, /검증한 뒤에 코드가 바뀌었어요/);
  assert.deepEqual(w.dialogs.at(-1).buttons, ['Foundry로 검증하기']);
  assert.deepEqual(w.executed, ['hypeproof-chat.track.build']);
  assert.equal((await readdir(w.root)).includes('dist'), false, 'nothing written');
  const failed = await fixture({ files: SENT, track: false });
  failed.w.reply = () => trackWith(null, 'failed'); failed.w.answer = () => '만들기';
  await failed.w.run('hypeproof-chat.track.package');
  assert.match(failed.w.dialogs.at(-1).text, /통과한 빌드가 없어요/);
  assert.equal((await readdir(failed.w.root)).includes('dist'), false);
  const cancel = await fixture({ files: SENT, track: false });
  cancel.w.reply = () => trackWith(cancel.api.sourceDigest(SENT)); cancel.w.answer = () => '취소';
  await cancel.w.run('hypeproof-chat.track.package');
  assert.equal((await readdir(cancel.w.root)).includes('dist'), false, '취소 writes nothing');
});

// The same commands for the other three kinds: every sentence names the track's thing and its own files.
const KIND_TEMPLATE = {
  'static-site': { 'index.html': '<!doctype html>', 'style.css': 'body{}', 'script.js': '', 'clinic.js': 'export default {}', 'choices.js': 'export default {}', 'track.json': '{}\n' },
  'agent-spec': { 'SKILL.md': '# 홍보', 'rules.md': '- 과장 금지', 'choices.json': '{}', 'examples/01-memo-blog.md': '예시', 'track.json': '{}\n' },
  'knowledge-dashboard': { 'index.html': '<!doctype html>', 'style.css': 'body{}', 'dashboard.js': '', 'knowledge.js': '', 'choices.js': '', 'track.json': '{}\n' },
};
for (const [kind, files] of Object.entries(KIND_TEMPLATE)) {
  const t = KINDS[kind], thing = t.labels.thing;
  test(`${kind}: start and build speak of the ${thing}, send only its files, and offer no demo package`, async () => {
    const { w } = await fixture({ track: stateFor(kind) });
    w.reply = path => (path === '/me/track/template' ? { schema: 'track-template/1', pack: { id: t.id, version: t.version, digest: 'd' }, files } : new Error('unexpected ' + path));
    w.answer = d => (d.modal ? '만들기' : undefined);
    await w.run('hypeproof-chat.track.start');
    const n = Object.keys(files).length;
    assert.equal(w.dialogs.find(d => d.modal).text, `${thing} 파일 ${n}개를 이 폴더에 만들까요?`);
    assert.match(w.dialogs.at(-1).text, new RegExp(`^${thing} 파일 ${n}개를 만들었어요\\.`));
    assert.doesNotMatch(w.dialogs.at(-1).text, /love|게임/, 'no game words for this kind');
    // Build: the folder now holds the template plus files this kind never sends.
    await writeFile(join(w.root, 'notes.txt'), 'not sent'); await mkdir(join(w.root, '.git')); await writeFile(join(w.root, '.git', 'config'), 'x');
    const sent = Object.keys(files).filter(p => p !== 'track.json').sort();
    w.dialogs.length = 0; w.calls.length = 0;
    const states = ['queued', 'passed'];
    w.reply = path => (path === '/me/track/builds' ? { id: 'tb_k1', status: 'queued' } : { id: 'tb_k1', status: states.shift(), receipt: { ok: true } });
    w.answer = d => (d.modal ? '보내기' : undefined);
    await w.run('hypeproof-chat.track.build');
    const modal = w.dialogs.find(d => d.modal);
    assert.match(modal.text, new RegExp(`^${thing} 파일 ${sent.length}개\\(1KB\\)를 HypeProof Foundry로 보내 검증할까요\\?$`));
    for (const p of sent) assert.ok(modal.detail.includes('· ' + p), `the modal lists ${p}`);
    assert.deepEqual(Object.keys(w.calls.find(c => c.path === '/me/track/builds').body.files), sent, 'only the files the rule allows; never track.json, notes or .git');
    // A missing required file names this kind's files and start label.
    const missing = await fixture({ track: stateFor(kind), files: { [t.files.required[1]]: 'x' } });
    await missing.w.run('hypeproof-chat.track.build');
    assert.equal(missing.w.dialogs.at(-1).text, `이 폴더에 ${t.files.required.join(', ')} 파일이 있어야 보낼 수 있어요. 먼저 "${t.labels.start}"으로 파일을 만들어 주세요.`);
    // Package: not this kind's, whatever the build says.
    const pkg = await fixture({ track: stateFor(kind, { builds: [{ id: 'tb_k1', status: 'passed', receipt: { ok: true, verify: { source_digest: 'sha256:' + 'a'.repeat(64) } } }] }), files });
    pkg.w.answer = () => '만들기';
    await pkg.w.run('hypeproof-chat.track.package');
    assert.match(pkg.w.dialogs.at(-1).text, /데모 패키지가 없어요/);
    assert.equal((await readdir(pkg.w.root)).includes('dist'), false);
    // Reset speaks of the same thing.
    const reset = await fixture({ track: stateFor(kind) });
    reset.w.answer = () => '취소';
    await reset.w.run('hypeproof-chat.track.reset');
    assert.equal(reset.w.dialogs[0].detail, `만든 ${thing} 파일과 검증 기록은 그대로예요.`);
  });
}

test('play: 실행 runs `love .` in a "HypeProof 게임" terminal in the folder, reused next time; 취소 runs nothing', async () => {
  const { w } = await fixture({ track: stateFor('game-love2d', { builds: [{ id: 'tb_1', status: 'passed', receipt: { ok: true } }] }) });
  w.answer = d => (d.modal ? '실행' : undefined);
  await w.run('hypeproof-chat.track.play');
  const modal = w.dialogs.find(d => d.modal);
  assert.equal(modal.text, '이 폴더에서 LÖVE로 게임을 실행할까요? (터미널에서 love . 를 실행합니다)');
  assert.equal(modal.detail, w.root);
  assert.deepEqual(modal.buttons, ['실행', '취소']);
  assert.equal(w.terminals.length, 1);
  assert.deepEqual([w.terminals[0].name, w.terminals[0].creationOptions.cwd, w.terminals[0].sent, w.terminals[0].shown], ['HypeProof 게임', w.root, ['love .'], 1]);
  await w.run('hypeproof-chat.track.play');
  assert.equal(w.terminals.length, 1, 'the same folder reuses its terminal');
  assert.deepEqual(w.terminals[0].sent, ['love .', 'love .']);
  w.terminals[0].exitStatus = { code: 0 };
  await w.run('hypeproof-chat.track.play');
  assert.equal(w.terminals.length, 2, 'a closed terminal is not reused');
  const deny = await fixture();
  deny.w.answer = () => '취소';
  await deny.w.run('hypeproof-chat.track.play');
  assert.equal(deny.w.dialogs.filter(d => d.modal).length, 1);
  assert.equal(deny.w.terminals.length, 0, '취소 runs nothing');
});

test('play: another kind, no folder and no account are refused before any modal', async () => {
  for (const kind of ['static-site', 'agent-spec', 'knowledge-dashboard']) {
    const { w } = await fixture({ track: stateFor(kind, { builds: [{ id: 'tb_1', status: 'passed', receipt: { ok: true } }] }) });
    w.answer = () => '실행';
    await w.run('hypeproof-chat.track.play');
    assert.equal(w.dialogs.some(d => d.modal), false, kind);
    assert.equal(w.dialogs.at(-1).text, '이 트랙에서는 게임 실행을 쓸 수 없어요.');
    assert.equal(w.terminals.length, 0);
  }
  const none = await fixture({ folder: false, workspace: false });
  none.w.answer = () => '실행';
  await none.w.run('hypeproof-chat.track.play');
  assert.equal(none.w.terminals.length, 0); assert.equal(none.w.calls.length, 0);
  const signedOut = await fixture({ accounts: false });
  signedOut.w.answer = () => '실행';
  await signedOut.w.run('hypeproof-chat.track.play');
  assert.equal(signedOut.w.terminals.length, 0);
});
