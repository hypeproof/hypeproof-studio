// REQ-STUDIO-CLEAR-CLASS-COMPUTER: the program that clears a class computer, on real folders of a made-up home.
// Runs on Linux, macOS and Windows: links are junctions there, and open files hold their folder.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const win = process.platform === 'win32';
const helper = fileURLToPath(new URL('../src/clearComputerMain.ts', import.meta.url));
const { clearComputer, finishClearing, refusedPath, protectedPlaces, above } = await import('../src/clearComputerHelper.ts');
const { startClearing, clearLaunch } = await import('../src/clearComputerLaunch.ts');
const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hps-clear-test-')));
const put = (file, text = 'x') => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const link = (to, at) => { fs.mkdirSync(path.dirname(at), { recursive: true }); fs.symlinkSync(to, at, win ? 'junction' : 'dir'); };
const tree = dir => { const out = []; const go = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); out.push(path.relative(dir, p) + (e.isFile() ? '=' + fs.readFileSync(p, 'utf8') : '')); if (e.isDirectory()) go(p); } }; go(dir); return out.sort(); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
let n = 0;
/** A computer after a class: Studio's folders, two class folders, and things of other people next to them. */
function computer() {
  const home = path.join(top, `home-${++n}`), at = (...p) => path.join(home, ...p);
  put(at('AppSupport', 'HypeProof Studio', 'User', 'globalStorage', 'state.vscdb'), 'WORD');
  put(at('AppSupport', 'HypeProof Studio', 'Partitions', 'vscode-browser', 'Cookies'), 'WORD'); // the app's browser: the common store
  put(at('AppSupport', 'HypeProof Studio', 'User', 'workspaceStorage', 'a1', 'browserStorage', 'Cookies'), 'WORD'); // and one per work folder
  put(at('AppSupport', 'HypeProof Studio', 'User', 'workspaceStorage', 'a1', 'state.vscdb'), 'WORD'); // a class chat, and its stopped messages
  put(at('AppSupport', 'HypeProof-Studio', 'sdk', '1.0.0', 'claude'), 'coach program');
  put(at('AppSupport', 'HypeProof-Studio', 'logs', 'sessions', 'a', 'events.jsonl'), 'WORD');
  put(at('AppSupport', 'HypeProof-Studio', 'added-next-year', 'x'), 'WORD');
  put(at('.hypeproof-studio', 'claude-config', 'a', 'b.jsonl'), 'WORD');
  put(at('AppSupport', 'Other App', 'keep.txt'), 'other');
  put(at('Documents', 'mine.txt'), 'mine');
  put(at('outside', 'canary.txt'), 'canary');
  const folders = ['Class', 'Class-2'].map(name => { put(at(name, 'index.html'), 'WORD'); put(at(name, 'deep', 'er', 'a.txt'), 'WORD'); return { path: at(name), birth: fs.lstatSync(at(name)).birthtime.getTime() }; });
  const roots = [
    { path: at('AppSupport', 'HypeProof Studio'), keep: [] },
    { path: at('AppSupport', 'HypeProof-Studio'), keep: ['sdk', 'cleared.json'] },
    { path: at('.hypeproof-studio'), keep: [] },
  ];
  return { home, at, job: { v: 1, app: { pid: 2 ** 30, exe: path.join(top, 'nowhere', 'Studio Not Here.exe') }, lock: at('AppSupport', 'HypeProof Studio', 'code.lock'), waitMs: 400, holdMs: 800, roots, folders, result: at('AppSupport', 'HypeProof-Studio', 'cleared.json') } };
}
const REST = ['AppSupport', 'AppSupport/HypeProof-Studio', 'AppSupport/HypeProof-Studio/sdk', 'AppSupport/HypeProof-Studio/sdk/1.0.0', 'AppSupport/HypeProof-Studio/sdk/1.0.0/claude=coach program', 'AppSupport/Other App', 'AppSupport/Other App/keep.txt=other', 'Documents', 'Documents/mine.txt=mine', 'outside', 'outside/canary.txt=canary'];
const rest = c => tree(c.home).filter(x => !x.includes('cleared.json')).map(x => x.split(path.sep).join('/'));
const same = (c, before, say) => assert.deepEqual(tree(c.home).filter(x => !x.includes('cleared.json')), before, say);
const tests = {
  async 'everything goes, the coach program and other things stay'() {
    const c = computer(), r = await clearComputer(c.job);
    assert.equal(r.state, 'done', JSON.stringify(r)); assert.equal(r.files, 11); assert.equal(r.folders, 2); assert.deepEqual(r.left, []); assert.deepEqual(r.skipped, []);
    assert.deepEqual(rest(c), [...REST].sort());
    const said = fs.readFileSync(c.job.result, 'utf8'); assert.equal(JSON.parse(said).state, 'done'); assert.ok(!/Class/.test(said), 'the result names no class folder');
  },
  async 'updates that were off are off again, and no other setting comes back'() {
    const c = computer(), settings = c.at('AppSupport', 'HypeProof Studio', 'User', 'settings.json'); put(settings, '{"hypeproofChat.autoUpdate":false,"other":"WORD"}');
    const r = await clearComputer({ ...c.job, updatesOff: settings });
    assert.equal(r.state, 'done', JSON.stringify(r)); assert.deepEqual(r.left, []); assert.deepEqual(JSON.parse(fs.readFileSync(settings, 'utf8')), { 'hypeproofChat.autoUpdate': false });
    assert.deepEqual(fs.readdirSync(c.at('AppSupport', 'HypeProof Studio')), ['User']); assert.deepEqual(fs.readdirSync(path.dirname(settings)), ['settings.json']);
    const d = computer(), outside = d.at('outside', 'User', 'settings.json'); assert.equal((await clearComputer({ ...d.job, updatesOff: outside })).state, 'done'); assert.ok(!fs.existsSync(outside), 'only inside a place that is cleared');
  },
  async 'a class folder nobody remembers is named in the result and stays'() {
    const c = computer(); put(c.at('Class-3', 'index.html'), 'OLD'); c.job.stay = [c.at('Class-3')];
    const r = await clearComputer(c.job);
    assert.equal(r.state, 'done'); assert.deepEqual(r.skipped.map(s => s.path), [c.at('Class-3')], 'so the next start does not say that all is gone'); assert.equal(fs.readFileSync(c.at('Class-3', 'index.html'), 'utf8'), 'OLD');
  },
  async 'a link is removed, what it points to stays'() {
    const c = computer(), before = tree(c.at('outside'));
    link(c.at('outside'), c.at('Class', 'to-outside')); link(c.at('outside'), c.at('AppSupport', 'HypeProof Studio', 'to-outside')); link(c.at('gone'), c.at('Class', 'to-nothing'));
    if (!win) fs.symlinkSync(c.at('outside', 'canary.txt'), c.at('Class', 'file-link'));
    const r = await clearComputer(c.job);
    assert.equal(r.state, 'done', JSON.stringify(r)); assert.deepEqual(tree(c.at('outside')), before); assert.deepEqual(rest(c), [...REST].sort());
  },
  async 'read-only files, a folder nobody may write into, a very long path and an .asar file go'() {
    const c = computer(); put(c.at('Class', '.git', 'objects', 'aa', 'bb')); fs.chmodSync(c.at('Class', '.git', 'objects', 'aa', 'bb'), 0o444); put(c.at('Class', 'app.asar'), 'not an archive');
    let long = c.at('Class'); while (long.length < c.at('Class').length + 400) long = path.join(long, 'a-rather-long-folder-name-to-pass-260'); put(path.join(long, 'end.txt'));
    if (!win) { fs.chmodSync(c.at('Class', '.git', 'objects', 'aa'), 0o555); put(c.at('Class', 'closed', 'x')); fs.chmodSync(c.at('Class', 'closed'), 0o000); }
    const r = await clearComputer(c.job); assert.equal(r.state, 'done', JSON.stringify(r)); assert.deepEqual(rest(c), [...REST].sort());
  },
  async 'a class folder that is not the recorded one stays and is named'() {
    const c = computer(); c.job.folders[0].birth -= 5000;
    let r = await clearComputer(c.job); assert.equal(r.state, 'done'); assert.equal(r.folders, 1);
    assert.deepEqual(r.skipped, [{ path: c.at('Class'), why: 'another folder with the same name' }]); assert.ok(fs.existsSync(c.at('Class', 'index.html')));
    const d = computer(); fs.renameSync(d.at('Class'), d.at('outside', 'Class')); link(d.at('outside', 'Class'), d.at('Class'));
    r = await clearComputer(d.job); assert.equal(r.skipped[0].why, 'not a folder any more'); assert.ok(fs.existsSync(d.at('outside', 'Class', 'index.html')));
    const e = computer(); fs.rmSync(e.at('Class'), { recursive: true }); r = await clearComputer(e.job); assert.equal(r.state, 'done'); assert.deepEqual(r.skipped, [], 'a folder that is gone is nothing to say');
  },
  async 'a class folder without a record is not in the job to delete, but the result names it'() {
    const c = computer(), r = await clearComputer({ ...c.job, folders: [c.job.folders[0]], stay: [c.at('Class-2')] });
    assert.equal(r.state, 'done'); assert.deepEqual(r.skipped, [{ path: c.at('Class-2'), why: 'no record' }]); assert.ok(fs.existsSync(c.at('Class-2', 'index.html'))); assert.ok(!fs.existsSync(c.at('Class')));
  },
  async 'a recorded folder above another one stays'() {
    const c = computer(); put(c.at('Class', 'inner', 'x')); c.job.folders.push({ path: c.at('Class', 'inner'), birth: fs.lstatSync(c.at('Class', 'inner')).birthtime.getTime() });
    const r = await clearComputer(c.job); assert.equal(r.skipped[0].path, c.at('Class')); assert.ok(fs.existsSync(c.at('Class', 'index.html'))); assert.ok(!fs.existsSync(c.at('Class', 'inner')));
  },
  async 'the home folder, Documents, a drive root and their parents are refused'() {
    const places = protectedPlaces(), home = os.homedir();
    for (const p of [home, path.dirname(home), path.join(home, 'Documents'), path.join(home, 'Desktop'), path.parse(home).root, ...(win ? [process.env.APPDATA, process.env.LOCALAPPDATA, home.toUpperCase()] : [path.join(home, 'Library'), '/Users', '/home'].filter(x => above(x, home) || x.includes('Library')))]) assert.ok(refusedPath(p, [], places), `refused: ${p}`);
    for (const p of ['relative', path.join(home, 'a', '..'), home + path.sep + '.' + path.sep + 'x' + path.sep + '..']) assert.ok(refusedPath(p, [], places), `refused: ${p}`);
    assert.equal(refusedPath(path.join(home, 'HypeProofKidsWorkshop'), [], places), undefined);
    const c = computer(), before = tree(c.home); c.job.roots.push({ path: home, keep: [] });
    const r = await clearComputer(c.job); assert.equal(r.state, 'refused'); same(c, before, 'nothing was touched');
  },
  async 'one of Studio\'s own folders is a link: nothing happens'() {
    const c = computer(); fs.renameSync(c.at('.hypeproof-studio'), c.at('outside', 'moved')); link(c.at('outside', 'moved'), c.at('.hypeproof-studio')); const before = tree(c.home);
    const r = await clearComputer(c.job); assert.equal(r.state, 'refused'); same(c, before, 'nothing was touched');
  },
  async 'Studio does not quit in time: nothing happens'() {
    const c = computer(), before = tree(c.home); c.job.app.pid = process.pid;
    let r = await clearComputer(c.job); assert.equal(r.state, 'not-closed'); same(c, before, 'nothing was touched'); assert.ok(r.ms.wait >= 400);
    const d = computer(); put(d.job.lock, String(process.pid)); const held = tree(d.home); r = await clearComputer(d.job); assert.equal(r.state, 'not-closed', 'another Studio holds the lock file'); same(d, held, 'nothing was touched');
    const e = computer(); put(e.job.lock, String(2 ** 30)); r = await clearComputer(e.job); assert.equal(r.state, 'done', 'a lock file of a Studio that crashed does not count');
  },
  async 'a program holds a place: everything goes back, or it is all gone'() {
    const c = computer(), before = tree(c.home);
    const hold = spawn(process.execPath, ['-e', 'process.stdout.write("in");setInterval(()=>{},1000)'], { cwd: c.at('Class-2', 'deep'), stdio: ['ignore', 'pipe', 'inherit'] });
    await new Promise(r => hold.stdout.once('data', r));
    try {
      const r = await clearComputer(c.job);
      if (win) { assert.equal(r.state, 'in-use', JSON.stringify(r)); assert.equal(r.files, 0); same(c, before, 'every move was undone'); }
      else { assert.equal(r.state, 'done'); assert.deepEqual(rest(c), [...REST].sort()); }
    } finally { hold.kill(); await new Promise(r => hold.once('exit', r)); }
    if (win) { await sleep(200); const r = await clearComputer(c.job); assert.equal(r.state, 'done', 'and it works once the program is gone'); }
  },
  async 'something cannot be deleted: it is named, and "done" is not said'() {
    if (win || process.getuid?.() === 0 || process.platform !== 'darwin') return 'only on macOS (a locked file)';
    const c = computer(); assert.equal(spawnSync('/usr/bin/chflags', ['uchg', c.at('Class', 'index.html')]).status, 0);
    const r = await clearComputer(c.job); assert.equal(r.state, 'left'); assert.equal(r.left.length, 1); assert.match(r.left[0], /index\.html$/);
    spawnSync('/usr/bin/chflags', ['nouchg', r.left[0]]);
  },
  async 'as a program: ready, waits for the end of its caller, clears, opens Studio with a clean environment'() {
    const c = computer(), opened = c.at('outside', 'opened.json');
    const studio = spawn(process.execPath, ['-e', 'process.stdout.write("on");setInterval(()=>{},1000)'], { stdio: ['ignore', 'pipe', 'inherit'] }); await new Promise(r => studio.stdout.once('data', r));
    const job = { ...c.job, app: { ...c.job.app, pid: studio.pid }, waitMs: 20_000, reopen: { command: process.execPath, args: ['-e', `require('fs').writeFileSync(${JSON.stringify(opened)}, JSON.stringify(Object.keys(process.env).filter(k => /^(ELECTRON|VSCODE)_|^OWN$/.test(k))))`], env: { OWN: '1' } } };
    // Started the way Studio starts it: on Windows through the shell, so that it holds none of the caller's files.
    process.env.VSCODE_PID = '1'; process.env.NODE_OPTIONS = '--experimental-strip-types --no-warnings';
    const pid = await startClearing(process.execPath, helper, job); delete process.env.VSCODE_PID; delete process.env.NODE_OPTIONS;
    assert.ok(pid > 0, 'it says that it has the job'); const on = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
    await sleep(1200); assert.ok(fs.existsSync(c.at('Class', 'index.html')), 'nothing goes while Studio runs');
    studio.kill(); for (let i = 0; i < 200 && on(); i++) await sleep(100); assert.equal(JSON.parse(fs.readFileSync(c.job.result, 'utf8')).state, 'done'); assert.deepEqual(rest(c).filter(x => !x.includes('opened')), [...REST].sort());
    for (let i = 0; i < 50 && !fs.existsSync(opened); i++) await sleep(100); await sleep(100);
    assert.deepEqual(JSON.parse(fs.readFileSync(opened, 'utf8')), ['OWN']);
  },
  async 'a run that was cut off is finished at the next start, and only what it had moved away'() {
    const c = computer(), id = '.hps-clearing-0123456789ab', gone = c.at('AppSupport', 'HypeProof Studio');
    fs.renameSync(gone, gone + id); fs.renameSync(c.at('Class'), c.at('Class') + id); put(path.join(gone, 'User', 'new.txt'), 'the fresh start');
    const note = { v: 1, state: 'deleting', at: 1, pid: 1, files: 0, folders: 0, skipped: [], left: [], moved: [gone + id, c.at('Class') + id, c.at('Class-2') + id, c.at('Documents'), c.at('outside')], ms: { wait: 0, move: 0, remove: 0 } };
    const r = await finishClearing(note, 500);
    assert.equal(r.state, 'done'); assert.equal(r.files, 6); assert.equal(r.moved, undefined); assert.ok(!fs.existsSync(gone + id) && !fs.existsSync(c.at('Class') + id));
    for (const p of [path.join(gone, 'User', 'new.txt'), c.at('Class-2', 'index.html'), c.at('Documents', 'mine.txt'), c.at('outside', 'canary.txt')]) assert.ok(fs.existsSync(p), p);
    const named = await finishClearing({ ...note, state: 'left', moved: [], left: [c.at('Documents', 'mine.txt'), c.at('not there')] }, 100);
    assert.equal(named.state, 'left', 'what stands outside the moved places is still there, so it is not done'); assert.deepEqual(named.left, [c.at('Documents', 'mine.txt')]); assert.ok(fs.existsSync(c.at('Documents', 'mine.txt')));
  },
  async 'the note is on disk before the first place is moved'() {
    const c = computer(), renamed = fs.renameSync; let note;
    fs.renameSync = (from, to) => { if (!note && String(to).includes('.hps-clearing-')) note = JSON.parse(fs.readFileSync(c.job.result, 'utf8')); return renamed(from, to); }; syncBuiltinESMExports();
    try { assert.equal((await clearComputer(c.job)).state, 'done'); } finally { fs.renameSync = renamed; syncBuiltinESMExports(); }
    assert.equal(note.state, 'deleting'); assert.equal(note.partial, true); assert.equal(note.moved.length, 6, 'three places of Studio with two names in the shared one, and two class folders'); assert.ok(note.moved.every(p => /\.hps-clearing-[0-9a-f]{12}$/.test(p)));
    assert.equal(JSON.parse(fs.readFileSync(c.job.result, 'utf8')).partial, undefined);
  },
  async 'nothing that starts late acts, and a program that cannot start is no program'() {
    const c = computer(), before = tree(c.home), temp = () => fs.readdirSync(os.tmpdir()).filter(x => x.startsWith('hps-clear-') && !x.startsWith('hps-clear-test-')).length, had = temp();
    assert.equal(await startClearing(path.join(top, 'no such program'), helper, c.job, 1500), undefined); same(c, before, 'nothing was touched'); assert.equal(temp(), had, 'no job file stays');
    const l = clearLaunch('C:\\App\\Studio.exe', 'C:\\App\\h.js', 'C:\\T\\한글 이름\\job.json', { SystemRoot: 'C:\\Windows', VSCODE_PID: '1', PATH: 'p' }, 'win32');
    assert.match(l.command, /powershell\.exe$/); assert.ok(!l.args.join(' ').includes('Studio.exe'), 'paths travel as variables'); assert.equal(l.env.HPS_CLEAR_ARGS, '"C:\\App\\h.js" --clear-class-computer "C:\\T\\한글 이름\\job.json"'); assert.equal(l.env.VSCODE_PID, undefined);
  },
};
let failed = 0;
for (const [name, run] of Object.entries(tests)) {
  try { const note = await run(); console.log(`ok - ${name}${note ? ` (not run: ${note})` : ''}`); }
  catch (e) { failed++; console.log(`not ok - ${name}\n${e.stack}`); }
}
fs.rmSync(top, { recursive: true, force: true, maxRetries: 5 });
if (failed) process.exit(1);
