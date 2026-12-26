// REQ-STUDIO-PAGE-FILE — the press, on the real provider: which page may be saved, what the learner reads, what is written.
//   node --experimental-strip-types test/page-file-host.smoke.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTaskHarness } from './task-workspace-harness.mjs';

const token = `${Buffer.from(JSON.stringify({ c: 'class-1', u: 'dog-rabbit-07' })).toString('base64url')}.signature`;
const settle = () => new Promise((r) => setTimeout(r, 25));
const GAME = '<!doctype html><title>용암 뛰기</title><script>const KEY = "lava-best-score";</script>';
let cases = 0;

/** One learner with one page made in one turn, a desktop of its own, and a save window that `dialog` answers. */
async function scene(files, run, { page = 'index.html' } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hp-page-file-host-'))), before = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  try {
    const work = path.join(root, 'work'), desktop = path.join(root, 'home', 'Desktop'), windows = [], revealed = [];
    fs.mkdirSync(work); fs.mkdirSync(desktop, { recursive: true });
    process.env.HOME = process.env.USERPROFILE = path.join(root, 'home');
    let dialog = (options) => options.defaultUri;
    const f = await createTaskHarness(root, () => {}, { configureVscode: (vscode) => {
      vscode.window.showSaveDialog = async (options) => { windows.push(options); return dialog(options); };
      vscode.commands.executeCommand = async (name, uri) => { if (name === 'revealFileInOS') revealed.push(uri.fsPath); };
    } });
    f.connections.token = async () => token;
    f.connections.active = { ...f.connections.active, token };
    f.h.resolveCoachCwd = () => work;
    const point = await f.h.beginTurnRestore('t1');
    for (const [name, text] of Object.entries({ [page]: GAME, ...files })) { fs.mkdirSync(path.dirname(path.join(work, name)), { recursive: true }); fs.writeFileSync(path.join(work, name), text); }
    await f.h.endTurnRestore(point, 't1', 'msg-t1'); await settle();
    const states = () => f.posts.filter((m) => m.type === 'pageFileState');
    const s = { f, root, work, desktop, windows, revealed, states, line: () => states().at(-1)?.view ?? null,
      set dialog(fn) { dialog = fn; },
      save: async (p = page) => { await f.handle(f.scoped({ type: 'pageFileSave', turnId: 't1', path: p })); await settle(); },
      press: async (action, id = s.line().id) => { await f.handle(f.scoped({ type: 'pageFilePress', id, action })); await settle(); },
      written: () => fs.readdirSync(desktop).sort() };
    await run(s); cases++;
  } finally { for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v; fs.rmSync(root, { recursive: true, force: true }); }
}

// Saved on the desktop; a second save takes the next name; 파일 보기 shows the file that was really written.
await scene({}, async (s) => {
  await s.save();
  assert.deepEqual(s.states().map((m) => m.saving), [true, true, false], 'the button is held while the window is open');
  assert.equal(s.windows[0].title, '어디에 저장할까요?'); assert.equal(s.windows[0].saveLabel, '저장');
  assert.equal(s.windows[0].defaultUri.fsPath, path.join(s.desktop, '용암 뛰기.html'));
  const { text, names, note, actions } = s.line();
  assert.deepEqual({ text, names, note, actions }, { text: '바탕 화면에 저장했어요:', names: '용암 뛰기.html', note: '집에서는 컴퓨터로 열어요.', actions: [{ action: 'show', label: '파일 보기' }] });
  assert.equal(fs.readFileSync(path.join(s.desktop, '용암 뛰기.html'), 'utf8'), '\uFEFF' + GAME);
  await s.save();
  assert.equal(s.windows[1].defaultUri.fsPath, path.join(s.desktop, '용암 뛰기 2.html'), 'the name filled in is free');
  await s.press('show');
  assert.deepEqual(s.revealed, [path.join(s.desktop, '용암 뛰기 2.html')]);
  assert.ok(!JSON.stringify(s.f.posts.filter((m) => m.type === 'pageFileState')).includes(s.root), 'no path of this computer goes to the chat');
});
// A page that keeps a score or a list: what was kept in Studio stays behind, and the line says so.
await scene({ 'index.html': '<title>별 모으기</title><script>localStorage.setItem("best", 3)</script>' }, async (s) => {
  await s.save();
  assert.equal(s.line().note, '집에서는 컴퓨터로 열어요. 적어 둔 것과 점수는 따라가지 않아요. 집에서는 처음부터 시작해요.');
});
// A personal seat: nobody is there to be told, so the line says what the person can do alone.
for (const [page, note, text] of [
  ['<title>a</title><script type="module">import "./a.js"</script>', '집에서는 안 움직일 수 있어요.', '이 화면에는 파일에 못 넣는 것이 있어요:'],
  [`<title>a</title><script>const a = "${token}"</script>`, undefined, '저장하지 않았어요. 화면 안에 비밀 열쇠 같은 글자가 있어요. 코치에게 빼 달라고 말해 보세요.'],
]) await scene({ 'index.html': page, 'a.js': '1' }, async (s) => {
  s.f.h.cachedProfile = { ...s.f.h.cachedProfile, activity_kind: 'personal' }; await s.save();
  assert.deepEqual([s.line().text, s.line().note], [text, note]);
  await s.save('nope.html'); assert.equal(s.line().text, '저장하지 못했어요. 다시 눌러 주세요.');
});
// Somebody picks a file that is there, in another folder and without .html: nothing is replaced, the line names the new file.
await scene({}, async (s) => {
  const stick = path.join(s.root, 'USB'); fs.mkdirSync(stick); fs.writeFileSync(path.join(stick, '숙제.html'), 'mine');
  s.dialog = () => ({ scheme: 'file', fsPath: path.join(stick, '숙제') });
  await s.save();
  assert.equal(fs.readFileSync(path.join(stick, '숙제.html'), 'utf8'), 'mine');
  assert.deepEqual([s.line().text, s.line().names], ['‘USB’에 저장했어요:', '숙제 2.html']);
});
// The window is closed: no file, no line, no error, and an earlier line is gone too.
await scene({}, async (s) => {
  await s.save(); s.dialog = () => undefined; await s.save();
  assert.equal(s.line(), null); assert.equal(s.states().at(-1).saving, false); assert.deepEqual(s.written(), ['용암 뛰기.html']);
});
// While the coach writes: no window; the line goes by itself when the turn ends.
await scene({}, async (s) => {
  s.f.h.activeStreams.set('x', {}); await s.save();
  assert.equal(s.line().text, '코치가 아직 고치고 있어요. 끝나면 다시 눌러 주세요.'); assert.equal(s.windows.length, 0);
  s.f.h.activeStreams.clear(); s.f.h.syncCoachEditing(); await settle();
  assert.equal(s.line(), null);
});
// A key by its form, also in a file beside the page, and the learner's own token: nothing is saved. A name is no key.
for (const text of [`const a = "${['sk-', 'ant-api03-', 'Ab1'.repeat(8)].join('')}"`, `const a = "${token}"`]) await scene({ 'index.html': '<title>a</title><script src="engine.js"></script>', 'engine.js': text }, async (s) => {
  await s.save();
  assert.equal(s.line().text, '저장하지 않았어요. 화면 안에 비밀 열쇠 같은 글자가 있어요. 강사에게 말해 주세요.');
  assert.equal(s.windows.length, 0); assert.deepEqual(s.written(), []);
});
// What cannot go in is said before anything is saved: 그만두기 ends it, 그래도 저장 saves.
await scene({ 'index.html': '<title>고양이</title><script>i.src = "img/" + n + ".png"</script>', 'img/고양이.png': 'x' }, async (s) => {
  await s.save();
  assert.deepEqual([s.line().text, s.line().names, s.line().note], ['이 화면에는 파일에 못 넣는 것이 있어요:', '고양이.png', '집에서는 그 부분이 안 나올 수 있어요.']);
  assert.deepEqual(s.line().actions.map((a) => a.label), ['그래도 저장', '그만두기']); assert.equal(s.windows.length, 0);
  const id = s.line().id; await s.press('stop'); assert.equal(s.line(), null);
  await s.press('go', id); assert.equal(s.windows.length, 0, 'an answered line takes no second press');
  await s.save(); await s.press('go'); assert.deepEqual(s.written(), ['고양이.html']);
});
await scene({ 'index.html': '<title>엔진</title><script type="module">import "./a.js"</script>', 'a.js': '1' }, async (s) => {
  await s.save();
  assert.equal(s.line().note, '집에서는 안 움직일 수 있어요. 강사에게 말해 주세요.', 'without a script the page may be dead at home');
});
// Files next to the page that must never go in: a hidden file, a link out of the folder.
await scene({ 'index.html': '<title>a</title><img src=".env.png"><img src="out.png">', '.env.png': 'secret' }, async (s) => {
  fs.writeFileSync(path.join(s.root, 'outside.png'), 'secret'); fs.symlinkSync(path.join(s.root, 'outside.png'), path.join(s.work, 'out.png'));
  await s.save();
  assert.ok(!fs.readFileSync(path.join(s.desktop, 'a.html'), 'utf8').includes(Buffer.from('secret').toString('base64')));
});
// Only a page of a card this learner has: another path, another turn, another folder and an instructor's seat save nothing.
await scene({}, async (s) => {
  fs.writeFileSync(path.join(s.work, 'later.html'), 'x'); fs.writeFileSync(path.join(s.root, 'outside.html'), 'x');
  for (const p of ['../outside.html', 'nope.html', 'later.html']) { await s.save(p); assert.equal(s.line().text, '저장하지 못했어요. 강사에게 말해 주세요.'); }
  s.f.h.resolveCoachCwd = () => s.root; await s.save(); assert.equal(s.line().kind, 'failed');
  s.f.h.resolveCoachCwd = () => s.work;
  const count = s.states().length; s.f.h.instructorSeat = true; await s.save();
  assert.equal(s.states().length, count, 'an instructor seat has no such button'); assert.equal(s.windows.length, 0);
});
// A disk that refuses: the line says so and no half file stays.
await scene({}, async (s) => {
  s.dialog = () => ({ scheme: 'file', fsPath: path.join(s.root, 'nowhere', 'a.html') }); await s.save();
  assert.equal(s.line().text, '저장하지 못했어요. 강사에게 말해 주세요.');
  s.dialog = () => ({ scheme: 'vscode-remote', fsPath: path.join(s.desktop, 'a.html') }); await s.save();
  assert.equal(s.line().kind, 'failed'); assert.deepEqual(s.written(), []);
});
// The title carries the seat code: the file does not. A page from the internet needs it at home as well.
await scene({ 'index.html': '<title>dog-rabbit-07 게임</title><script src="https://cdn.example/x.js"></script>' }, async (s) => {
  await s.save();
  assert.deepEqual([s.line().names, s.line().note], ['내가 만든 화면.html', '집에서는 인터넷이 되는 컴퓨터로 열어요.']);
});
await scene({ 'index.html': '<title>김하늘의 우주 게임</title>' }, async (s) => {
  s.f.h.reflectionAccounts = { view: () => ({ status: 'signedIn', account: { id: 'a', email: 'x@example.org', display_name: '김하늘' } }) };
  await s.save(); assert.equal(s.line().names, '내가 만든 화면.html', "the account's name stays out");
});
// The chat view is built anew: the line comes back. A new message or another page: it is gone.
await scene({}, async (s) => {
  await s.save(); const n = s.states().length;
  await s.f.handle(s.f.scoped({ type: 'previewRecoveryRequest' })); await settle();
  assert.ok(s.states().length > n); assert.equal(s.line().kind, 'saved');
  s.f.h.notePageOpened('load-2'); await settle(); assert.equal(s.line(), null);
  await s.save(); assert.equal(s.line().kind, 'saved');
  s.f.h.activeStreams.clear(); s.f.h.syncCoachEditing(); await settle(); assert.equal(s.line().kind, 'saved', 'the end of a turn leaves the answer');
  s.f.h.activeStreams.set('x', {}); s.f.h.syncCoachEditing(); await settle(); assert.equal(s.line(), null);
});
// Two quick presses open one window. The answer stays with the task it was asked in.
await scene({}, async (s) => {
  let close; s.dialog = () => new Promise((r) => { close = r; });
  const first = s.f.handle(s.f.scoped({ type: 'pageFileSave', turnId: 't1', path: 'index.html' })); await settle();
  assert.deepEqual([s.states().at(-1).view, s.states().at(-1).saving], [null, true]);
  await s.save(); assert.equal(s.windows.length, 1);
  close({ scheme: 'file', fsPath: path.join(s.desktop, 'a.html') }); await first; await settle();
  const { id } = s.line(); s.f.h.turnRequestScope = () => 'another task';
  await s.press('show', id); assert.deepEqual(s.revealed, []);
  s.f.h.pageFileSaver.repost(); await settle(); assert.equal(s.line(), null);
});
console.log(`page file, host: ${cases} scenes passed`);
