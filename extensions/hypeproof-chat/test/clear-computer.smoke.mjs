// REQ-STUDIO-CLEAR-CLASS-COMPUTER: when "이 컴퓨터 비우기" refuses, what it takes along, and what it says. The dialogs run in
// a vm with a stub vscode over real folders; the deletion itself is in clear-computer-helper.smoke.mjs.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
const require = createRequire(import.meta.url), root = new URL('..', import.meta.url).pathname;
const { ACCOUNT_SEEN_KEY, classSeats, clearRoots, countFiles, forgottenFolders, planFolders, unsavedFiles, unsentRecords, userDataOf } = await import('../src/clearComputer.ts');
const J = v => JSON.parse(JSON.stringify(v));
const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hps-clear-ui-')));
const put = (file, text = 'x') => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
process.on('exit', () => fs.rmSync(top, { recursive: true, force: true }));

// ── places: a keep-list in Studio's own folders ──
const mac = clearRoots({ platform: 'darwin', home: '/Users/a', env: {}, tmp: '/tmp/a', userData: '/Users/a/Library/Application Support/HypeProof Studio' });
assert.deepEqual(mac, { result: '/Users/a/Library/Application Support/HypeProof-Studio/cleared.json', roots: [
  { path: '/Users/a/Library/Application Support/HypeProof Studio', keep: [] }, { path: '/Users/a/.hypeproof-studio', keep: [] }, { path: '/tmp/a/hypeproof-studio-staged-images', keep: [] },
  { path: '/Users/a/Library/Application Support/HypeProof-Studio', keep: ['sdk', 'cleared.json'] }] });
const pc = clearRoots({ platform: 'win32', home: 'C:\\Users\\가', env: { APPDATA: 'C:\\Users\\가\\AppData\\Roaming', LOCALAPPDATA: 'C:\\Users\\가\\AppData\\Local' }, tmp: 'C:\\T', userData: 'C:\\Users\\가\\AppData\\Roaming\\HypeProof Studio' });
assert.deepEqual(pc.roots.slice(1), [{ path: 'C:\\Users\\가\\.hypeproof-studio', keep: [] }, { path: 'C:\\T\\hypeproof-studio-staged-images', keep: [] },
  { path: 'C:\\Users\\가\\AppData\\Roaming\\HypeProof-Studio', keep: ['sdk', 'cleared.json'] }, { path: 'C:\\Users\\가\\AppData\\Local\\HypeProof-Studio', keep: ['git'] }]);
assert.equal(clearRoots({ platform: 'linux', home: '/h', env: {}, tmp: '/t', userData: '/u' }), undefined);
assert.equal(userDataOf('/a/HypeProof Studio/User/globalStorage/hypeproof.hypeproof-chat', path.posix), '/a/HypeProof Studio');
assert.equal(userDataOf('/a/User/profiles/x/globalStorage/hypeproof.hypeproof-chat', path.posix), undefined, 'an unusual layout is not guessed');
// The places named here are the ones the app writes to.
const source = f => fs.readFileSync(root + 'src/' + f, 'utf8');
assert.match(source('attachedImages.ts'), /"hypeproof-studio-staged-images"/); assert.match(source('sdkCoachHelpers.ts'), /"HypeProof-Studio", "sdk", version/); assert.match(source('sessionSpool.ts'), /"HypeProof-Studio", "logs", "sessions"/);
console.log('ok - the places, on macOS and Windows');

// ── refusal: a closed list of what may be there ──
const REH = path.join(top, 'rehearsal-seat'), rec = (over = {}) => ({ key: 'hps.activity.credential.' + Math.random(), value: JSON.stringify({ version: 1, id: 'a', name: '키즈 1회차', kind: 'classroom', workspace: path.join(top, 'A'), service: 'https://made-up.invalid/v1', token: 't', ...over }) });
const why = (secrets, bindings = []) => classSeats(secrets, bindings, REH).refuse;
assert.deepEqual(classSeats([rec(), rec(), rec({ id: 'b', name: '키즈 2회차', workspace: path.join(top, 'B'), left: true, service: 'https://other' }), { key: 'hypeproofChat.installId.v1', value: 'x' }, { key: 'hypeproof.classroomOps.credential', value: 'x' }],
  [{ id: 'a', ref: 'r' }, { id: 'b' }], REH), { seats: [{ id: 'a', name: '키즈 1회차', workspace: path.join(top, 'A') }, { id: 'b', name: '키즈 2회차', workspace: path.join(top, 'B') }] }, 'a seat that was left and one of another server count too');
for (const [secret, expected] of [
  [{ key: 'hypeproofChat.personalAccount.v1', value: '{}' }, 'account'],
  [rec({ id: 'p', kind: 'personal' }), 'personal'], [rec({ id: 'p', kind: 'trial' }), 'personal'], [rec({ id: 'p', kind: undefined }), 'personal'],
  [rec({ id: 'p', pass: true }), 'personal'], [rec({ id: 'p', free: true }), 'personal'], [rec({ id: 'p', accountPass: {} }), 'personal'],
  [{ key: 'hps.google.apps-script.v1', value: 'x' }, 'personal'], [{ key: 'hps.email-automation.x.sheet', value: 'x' }, 'personal'], [{ key: 'hypeproofChat.pendingPurchase', value: 'x' }, 'personal'],
  [{ key: 'hypeproofChat.instructorAccountIssuer.accountId.v1', value: 'x' }, 'accountBefore'],
  [{ key: 'hypeproofChat.issuerToken', value: 'x' }, 'teacher'], [{ key: 'chalk.rehearsal.returnIssuer', value: 'x' }, 'teacher'], [rec({ id: 'r', workspace: path.join(REH, 'x') }), 'teacher'],
  [{ key: 'hypeproofChat.workshopToken', value: 'x' }, 'unknown'], [{ key: 'hypeproofChat.addedNextYear', value: 'x' }, 'unknown'], [{ key: 'hps.activity.credential.z', value: 'broken' }, 'unknown'], [{ key: 'hps.activity.credential.z', value: undefined }, 'unknown'],
]) assert.equal(why([rec(), secret], [{ id: 'a' }]), expected, `${secret.key} ${secret.value}`);
assert.equal(why([rec()], [{ id: 'a' }, { id: 'somebody', ref: 'gone' }]), 'unknown', 'a folder whose activity is not on record any more');
assert.equal(why([rec()], [{ id: 'a' }, { id: 'f', free: true }]), 'personal'); assert.equal(why([rec()], [undefined]), 'unknown'); assert.equal(why([]), 'none');
// An account that signed out again leaves no secret, but its traces in Studio's state: the mark, and what earlier versions leave.
for (const key of [ACCOUNT_SEEN_KEY, 'hypeproofChat.instructorSeatAccount.v1', 'hypeproof.productEvents.acc_1', 'hypeproof.questionFocus.acc_1', 'hypeproof.memberApproval.v1.YQ.1']) assert.equal(classSeats([rec()], [{ id: 'a' }], REH, ['hypeproofChat.textSize', key]).refuse, 'accountBefore', key);
assert.ok(classSeats([rec()], [{ id: 'a' }], REH, ['hypeproofChat.textSize', 'hypeproofChat.studioCreatedFolders', 'hypeproofChat.instructorSeatChoice.v1']).seats, 'a computer without an account');
assert.match(source('instructorSeatChoice.ts'), /SEAT_ACCOUNT_KEY = "hypeproofChat\.instructorSeatAccount\.v1"/); assert.match(source('extension.ts'), /status === 'signedIn' && !context\.globalState\.get\(ACCOUNT_SEEN_KEY\)\) void context\.globalState\.update\(ACCOUNT_SEEN_KEY, true\)/);
// Every key the extension keeps in the secret store is known here by name, so a new one is a decision and not an accident.
const keys = new Set(fs.readdirSync(root + 'src').filter(f => f.endsWith('.ts') && f !== 'clearComputer.ts').flatMap(f => { const text = source(f); return /secrets?\b/i.test(text) ? [...text.matchAll(/(?:secrets?|original)\.store\(\s*([A-Za-z_.]+)/g)].map(m => m[1]) : []; }));
assert.deepEqual([...keys].sort(), ['ACCOUNT_ISSUER_ACCOUNT_KEY', 'ACCOUNT_ISSUER_EXP_KEY', 'ACCOUNT_ISSUER_HASH_KEY', 'ACCOUNT_SECRET_KEY', 'APPS_SCRIPT_REVOCATION_KEY', 'APPS_SCRIPT_TOKEN_KEY', 'CREDENTIAL_KEY', 'INSTALL_ID_KEY', 'ISSUER_TOKEN_KEY', 'PENDING_PURCHASE_KEY',
  'REHEARSAL_REPORT_SENT_KEY', 'REHEARSAL_RETURN_KEY', 'REHEARSAL_SEAT_KEY', 'TOKEN_KEY', 'active.ref', 'desktopClientKey', 'key', 'prefix', 'ref', 'sheetKey'], 'a new saved key: decide in clearComputer.ts whether it may be there, then name it here');
console.log('ok - it runs only where everything is a class seat');

// ── what goes ──
for (const f of ['A/index.html', 'A/img/a.png', 'B/x.txt', 'C/x.txt', 'D/x.txt', 'outside/1', 'outside/2']) put(path.join(top, f)); fs.symlinkSync(path.join(top, 'outside'), path.join(top, 'A', 'link'), 'junction');
assert.deepEqual(countFiles(path.join(top, 'A')), { files: 3, more: false }, 'a link counts as one and is not followed'); assert.deepEqual(countFiles(path.join(top, 'A'), 2), { files: 2, more: true });
const seat = (id, name) => ({ id, name: '수업 ' + id, workspace: path.join(top, name) }), made = name => ({ path: path.join(top, name), birth: 7 });
const plan = planFolders([seat('a', 'A'), seat('b', 'A'), seat('c', 'C'), seat('g', 'Gone')], [made('A'), made('D'), made('Gone')]);
assert.deepEqual(plan.folders, [made('A')]); assert.deepEqual(plan.shown.map(f => [f.name, f.files, f.seats]), [['A', 3, ['수업 a', '수업 b']]]); assert.deepEqual(plan.stay, [path.join(top, 'C'), path.join(top, 'D')], 'a chosen folder without a record, and a made folder without a seat');
// Folders Studio does not remember are found by name, next to a seat's folder and in the home folder. Empty ones and others are not.
for (const f of ['h/HypeProofKidsWorkshop/index.html', 'h/HypeProofKidsWorkshop-2/index.html', 'h/HypeProofKidsWorkshop-3/x', 'h/HypeProofGames/x', 'h/HypeProof notes/x', 'h/Documents/x', 'w/Class (1)/x', 'w/Class (1)-2/x', 'w/Class 1/x']) put(path.join(top, f)); fs.mkdirSync(path.join(top, 'h/HypeProofKidsWorkshop-4')); fs.symlinkSync(path.join(top, 'outside'), path.join(top, 'h/HypeProofKidsWorkshop-5'), 'junction');
assert.deepEqual(forgottenFolders([seat('a', 'h/HypeProofKidsWorkshop-2'), seat('b', 'w/Class (1)')], path.join(top, 'h'), [path.join(top, 'h/HypeProofKidsWorkshop-2'), path.join(top, 'w/Class (1)')]).map(f => path.relative(top, f).split(path.sep).join('/')).sort(), ['h/HypeProofGames', 'h/HypeProofKidsWorkshop', 'h/HypeProofKidsWorkshop-3', 'w/Class (1)-2']);
// As many folders as one class may get on one computer (activityConnections.ts): every one Studio made goes, up to the last. One nobody remembers is named, whatever its number.
{ const { withStudioFolder } = await import('../src/studioFolderTrust.ts'), most = Number(/CLASS_FOLDER_COUNT = (\d+);/.exec(source('activityConnections.ts'))[1]); assert.equal(most, 200);
  const name = n => path.join(top, 'many', 'Class' + (n > 1 ? '-' + n : '')), all = Array.from({ length: most }, (_, i) => name(i + 1)); let record; for (const p of all) record = withStudioFolder(record, { path: p, birth: 7 });
  const many = all.map((workspace, i) => ({ id: 's' + i, name: '수업', workspace })), whole = planFolders(many, record.folders, () => true); assert.deepEqual(whole.folders.map(f => f.path), all, 'from the first to -200'); assert.deepEqual(whole.stay, []);
  for (const n of [21, 150, 200]) put(path.join(name(n), 'index.html')); assert.deepEqual(forgottenFolders([many[0]], path.join(top, 'no-home'), [name(1), name(150)]).sort(), [name(200), name(21)].sort(), 'forgotten folders above -20 are named'); }
put(path.join(top, 's/2026-01-01/a/events.jsonl')); put(path.join(top, 's/2026-01-01/b/events.jsonl')); put(path.join(top, 's/2026-01-01/b/sent.json')); put(path.join(top, 's/2026-01-01/c/other')); assert.equal(unsentRecords(path.join(top, 's'), 'sent.json'), 1); assert.equal(unsentRecords(path.join(top, 'no'), 'x'), 0);
put(path.join(top, 'ud/Backups/w1/file/1')); put(path.join(top, 'ud/Backups/w1/untitled/2')); put(path.join(top, 'ud/Backups/workspaces.json')); assert.equal(unsavedFiles(path.join(top, 'ud')), 2);
console.log('ok - folders, files, records not sent and unsaved text are counted');

// ── the dialogs ──
const store = path.join(top, 'data/User/globalStorage/hypeproof.hypeproof-chat'); fs.mkdirSync(store, { recursive: true });
const built = await build({ entryPoints: [root + 'src/clearComputerHost.ts'], bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false, logLevel: 'silent' });
const home = path.join(top, 'home'), exe = path.join(top, 'HypeProof Studio.app/Contents/MacOS/HypeProof Studio'), ext = path.join(top, 'ext'); put(exe); put(path.join(ext, 'dist/clearComputer.js'));
const macOs = { ...os, homedir: () => home, tmpdir: () => path.join(top, 'tmp') };
function host({ answers = [], word, secrets = [rec()], folders = [made('A')], activity = { turnRunning: false, queuedUnsent: false }, dirty = false, pid = 41, said, zips = {}, state = [], session = () => 'closed', exe: runs = path.join(top, 'HypeProof Studio.app/Contents/Frameworks/Helper.app/Contents/MacOS/Helper'), readOnly = false } = {}) {
  const seen = { modals: [], jobs: [], commands: [], saved: [], inputs: [] }, result = path.join(home, 'Library/Application Support/HypeProof-Studio/cleared.json');
  fs.rmSync(result, { force: true }); if (said) put(result, JSON.stringify(said));
  const modal = async (title, options, ...buttons) => { seen.modals.push({ title, detail: options?.detail, buttons }); return answers.shift(); };
  const vscode = { window: { showWarningMessage: modal, showInformationMessage: modal, showInputBox: async o => { seen.inputs.push(o); return word; }, withProgress: async (o, task) => { seen.progress = o.title; return task(); } }, ProgressLocation: { Notification: 15 }, commands: { executeCommand: async (...a) => { seen.commands.push(a); } }, workspace: { textDocuments: [{ isDirty: dirty }], getConfiguration: () => ({ get: () => undefined }) }, env: {} };
  const mod = { exports: {} }, proc = { platform: 'darwin', env: { VSCODE_PID: '40' }, ppid: 40, pid: 42, execPath: runs, argv: ['node', 'x'], kill: () => { throw Object.assign(Error(), { code: 'ESRCH' }); } };
  vm.runInNewContext(built.outputFiles[0].text, { module: mod, exports: mod.exports, require: id => id === 'vscode' ? vscode : id === 'node:os' || id === 'os' ? macOs : id === 'node:fs' && readOnly ? { ...fs, accessSync: () => { throw Object.assign(Error(), { code: 'EROFS' }); } } : require(id), process: proc, Buffer, URL, setTimeout: (f, ms) => setTimeout(f, Math.min(ms, 5)), clearTimeout, console });
  const context = { globalStorageUri: { fsPath: store }, extensionPath: ext, globalState: { get: () => ({ v: 2, folders }), keys: () => ['hypeproofChat.studioCreatedFolders', ...state] } };
  const map = new Map(secrets.map(s => [s.key, s.value]));
  const deps = { secrets: { get: async k => map.get(k), keys: async () => [...map.keys()] }, session: async (service, token) => { (seen.asked ??= []).push(token); return session(token, seen); }, activity: () => activity, save: async f => { seen.saved.push(f); return zips[path.basename(f)]; }, handoff: async start => { seen.start = start; if (typeof pid === 'number' && said === undefined) put(result, JSON.stringify({ v: 1, state: 'not-closed', at: Date.now() + 1000, pid, files: 0, folders: 0, skipped: [], left: [], ms: {} })); return pid; }, sentMark: 'uploaded.json' };
  return { seen, result, run: () => mod.exports.clearComputer(context, deps), start: () => mod.exports.clearResultAtStart(context), offered: () => mod.exports.clearComputerOffered(context, deps.secrets) };
}
const one = async (options, pattern) => { const h = host(options); await h.run(); assert.equal(h.seen.modals.length, 1); assert.match(h.seen.modals[0].title, pattern); assert.equal(h.seen.start, undefined, 'nothing was started'); assert.deepEqual(h.seen.commands, []); };
await one({ secrets: [rec(), { key: 'hypeproofChat.personalAccount.v1', value: '{}' }] }, /개인 계정이 로그인돼 있어서 비울 수 없어요/); await one({ state: ['hypeproofChat.instructorSeatAccount.v1'] }, /개인 계정으로 로그인한 적이 있어서 비울 수 없어요/); await one({ secrets: [rec(), rec({ id: 'p', kind: 'personal' })] }, /개인 작업도 있어서 비울 수 없어요/); await one({ activity: { turnRunning: true, queuedUnsent: false } }, /아직 답하고 있어요/); await one({ activity: { turnRunning: false, queuedUnsent: true } }, /보내지 않은 메시지/); await one({ dirty: true }, /저장하지 않은 파일이 열려/);
// ── not while the class is open ──
const OPEN = '수업이 아직 열려 있어요. 선생님이 수업을 끝낸 뒤에 비울 수 있어요. 아무것도 지우지 않았어요.', UNREAD = '수업이 끝났는지 확인하지 못했어요.';
const two = [rec({ token: 'past' }), rec({ id: 'b', workspace: path.join(top, 'B'), token: 'today', left: true }), rec({ id: 'c', token: 'past' })];
await one({ session: () => 'open' }, new RegExp('^' + OPEN + '$')); await one({ secrets: two, session: t => t === 'today' ? 'open' : 'unknown' }, new RegExp('^' + OPEN + '$')); // one open seat is enough, also one that was left
{ const h = host({ secrets: two, answers: [undefined], session: () => 'closed' }); await h.run(); assert.deepEqual(h.seen.asked, ['past', 'today'], 'every code is asked once'); assert.doesNotMatch(h.seen.modals[0].detail, /확인하지 못했어요/); assert.match(h.seen.modals[0].detail, /^여러 사람이 돌려 쓰는 수업 컴퓨터를 비우는 버튼이에요\. 혼자 쓰는 컴퓨터라면 ‘취소’를 눌러 주세요\.\n/); }
for (const session of [t => t === 'today' ? 'unknown' : 'closed', () => { throw Error('offline'); }]) { const h = host({ secrets: two, answers: ['계속'], word: '비우기', session }); await h.run(); assert.ok(h.seen.modals[0].detail.startsWith(UNREAD + '\n'), 'the first question says so'); assert.equal(typeof h.seen.start, 'function', 'and clearing stays possible'); }
{ const h = host({ answers: ['계속'], word: '비우기', session: (t, seen) => seen.inputs.length ? 'open' : 'closed' }); await h.run(); assert.equal(h.seen.modals.at(-1).title, OPEN, 'opened while the question was on the screen'); assert.equal(h.seen.start, undefined); assert.deepEqual(h.seen.commands, []); }
{ const activity = { turnRunning: false, queuedUnsent: false }; await one({ activity, session: () => { activity.turnRunning = true; return 'closed'; } }, /아직 답하고 있어요/); } // begun while the Service was asked
{ const h = host({ secrets: [rec(), rec({ id: 'p', kind: 'personal' })] }); await h.run(); assert.equal(h.seen.asked, undefined, 'a refusal that needs no Service asks none'); }
// What the Service answers, over a real connection.
{ let reply; const server = http.createServer((q, a) => { if (!reply) return; assert.equal(`${q.method} ${q.url} ${q.headers.authorization}`, 'GET /v1/activity Bearer code'); a.writeHead(reply[0]); a.end(typeof reply[1] === 'string' ? reply[1] : JSON.stringify(reply[1])); });
  await new Promise(r => server.listen(0, '127.0.0.1', r)); const url = `http://127.0.0.1:${server.address().port}/v1`, no = (status, type, code) => [status, { error: { type, code, message: 'x' } }];
  const { readClassSession } = await import('../src/proxyClient.ts');
  for (const [answer, is] of [[[200, { activity_id: 'a' }], 'open'], [no(503, 'class_paused'), 'open'], [no(503, 'cohort_paused'), 'open'], [no(403, 'not_in_roster'), 'open'], [no(403, 'lesson_binding', 'binding_unreadable'), 'open'], [no(409, 'config', 'lesson_unavailable'), 'open'],
    [no(403, 'session_inactive'), 'closed'], [no(403, 'session_window'), 'closed'], [no(403, 'session_window', 'opening_not_started'), 'closed'], [no(403, 'session_window', 'opening_expired'), 'closed'],
    [no(401, 'auth', 'expired'), 'unknown'], [no(401, 'auth', 'revoked'), 'unknown'], [no(403, 'other'), 'unknown'], [no(429, 'rate'), 'unknown'], [no(500, 'x'), 'unknown'], [[200, '<html>Wi-Fi login</html>'], 'unknown'], [[200, 'null'], 'unknown'], [[502, ''], 'unknown']]) { reply = answer; assert.equal(await readClassSession(url + '/', 'code'), is, JSON.stringify(answer)); }
  reply = undefined; assert.equal(await readClassSession(url, 'code', 50), 'unknown', 'no answer in time'); server.closeAllConnections(); await new Promise(r => server.close(r)); assert.equal(await readClassSession(url, 'code'), 'unknown', 'offline'); }
assert.match(source('extension.ts'), /session: readClassSession,/);
// An app that is not where it was, or that runs from a disk image: nothing starts.
await one({ exe: path.join(top, 'Moved.app/Contents/Frameworks/Helper.app/Contents/MacOS/Helper') }, /이 컴퓨터에서는 비우기를 쓸 수 없어요/); await one({ readOnly: true }, /이 컴퓨터에서는 비우기를 쓸 수 없어요/);
console.log('ok - not while a class is open; when nobody can say, the question says so');

{ const h = host({ answers: ['파일로 저장하기', '계속'], word: '비우기' }); await h.run();
  assert.equal(h.seen.modals[0].title, '이 컴퓨터의 수업 작업을 모두 지울까요?'); assert.match(h.seen.modals[0].detail, /수업 자리 1개/); assert.match(h.seen.modals[0].detail, /A: 파일 3개/); assert.match(h.seen.modals[0].detail, /작품을 파일로 저장했는지 먼저 확인해 주세요\.$/); assert.deepEqual(J(h.seen.modals[0].buttons), ['파일로 저장하기', '계속']);
  assert.deepEqual(h.seen.saved, [path.join(top, 'A')]); assert.equal(h.seen.modals[1].title, h.seen.modals[0].title, 'after saving, the question comes again'); assert.equal(h.seen.inputs[0].validateInput('비우'), '‘비우기’라고 똑같이 써 주세요. 그만두려면 Esc를 눌러 주세요.'); assert.equal(h.seen.inputs[0].validateInput('비우기'), undefined);
  assert.equal(typeof h.seen.start, 'function'); assert.deepEqual(J(h.seen.commands), [['workbench.action.quit']]); assert.match(h.seen.modals.at(-1).detail, /Studio가 닫히지 않아서 아무것도 지우지 않았어요/); assert.ok(!fs.existsSync(h.result), 'said once'); }
// What a file leaves out goes with the next press, so the question itself says it, not only a notice at the edge.
for (const [zips, has, not] of [
  [{}, [/아직 파일로 저장하지 않은 폴더: A, B/, /작품을 파일로 저장했는지 먼저 확인해 주세요\.$/], [/모두 파일로 저장했어요/]],
  [{ A: { leftOut: [], chat: true } }, [/아직 파일로 저장하지 않은 폴더: B/, /먼저 확인해 주세요\.$/], [/모두 파일로 저장했어요/, /대화는/]],
  [{ A: { leftOut: [], chat: true }, B: { leftOut: [{ name: 'a.txt', login: true }, { name: 'game.html', login: true }], chat: false } }, [/저장한 파일에 빠진 것이 있어요: game\.html \(B\), a\.txt \(B\)\. 이유는 ZIP 안의 ‘내보내기-안내\.txt’에/, /빠진 화면이 필요하면 ‘취소’를 누르고, 이 컴퓨터의 작업 폴더에서 그 파일을 직접 복사해 주세요\./, /대화는 지금 열린 작업의 것만 파일에 들어 있어요/, /먼저 확인해 주세요\.$/], [/모두 파일로 저장했어요/, /아직 파일로/]],
  [{ A: { leftOut: ['1', '2', '', 'big.html'].map(name => ({ name, login: false })), chat: true }, B: { leftOut: ['5', '6', '7'].map(name => ({ name, login: true })), chat: true } }, [/big\.html \(A\), 5 \(B\), 1 \(A\), 6 \(B\), 2 \(A\) 외 2개\./], [/빠진 화면이/, /7 \(B\)/]],
  [{ A: { leftOut: [], chat: true }, B: { leftOut: [], chat: false } }, [/작업 폴더를 모두 파일로 저장했어요\.\n대화는 지금 열린 작업의 것만/], [/먼저 확인해 주세요/, /빠진 것/]],
]) { const h = host({ answers: ['파일로 저장하기', undefined], folders: [made('A'), made('B')], secrets: [rec(), rec({ id: 'b', workspace: path.join(top, 'B') })], zips }); await h.run(); const [first, second] = h.seen.modals.map(m => m.detail); assert.doesNotMatch(first, /모두 파일로 저장했어요|아직 파일로 저장하지/, 'nothing is said before a try'); for (const x of has) assert.match(second, x); for (const x of not) assert.doesNotMatch(second, x); assert.equal(h.seen.start, undefined); }
for (const [answers, word] of [[[undefined]], [['계속'], undefined], [['계속'], '비우'], [['계속'], '']]) { const h = host({ answers, word }); await h.run(); assert.equal(h.seen.start, undefined, `${answers} ${word}`); assert.deepEqual(h.seen.commands, []); }
{ const old = path.join(home, 'HypeProofKidsWorkshop-3'); put(path.join(old, 'index.html')); const h = host({ answers: [undefined] }); await h.run(); assert.match(h.seen.modals[0].detail, /그대로 두는 폴더.*HypeProofKidsWorkshop-3/, 'a folder Studio does not remember is named before'); fs.rmSync(old, { recursive: true }); }
for (const [pid, text] of [['busy', /업데이트를 설치하는 중/], [undefined, /비우기를 시작하지 못했어요/]]) { const h = host({ answers: ['계속'], word: '비우기', pid: pid ?? null }); await h.run(); assert.match(h.seen.modals.at(-1).title, text); assert.deepEqual(h.seen.commands, [], 'Studio stays open'); }
console.log('ok - two steps and the word; nothing starts without them');

// ── what the next start says ──
const res = over => ({ v: 1, state: 'done', at: 1, pid: 1, files: 9, folders: 1, skipped: [], left: [], ms: { wait: 0, move: 0, remove: 0 }, ...over });
{ const h = host({ said: res() }); await h.start(); assert.equal(h.seen.modals[0].title, '다 비웠어요'); assert.match(h.seen.modals[0].detail, /따로 저장한 파일\(보통 바탕 화면이나 다운로드 폴더\), 터미널에 직접 친 글의 기록은 여기서 지워지지 않아요/); assert.ok(!fs.existsSync(h.result)); await h.start(); assert.equal(h.seen.modals.length, 1, 'said once'); }
{ const h = host({ said: res({ state: 'in-use', held: { path: '/x/file', why: 'EPERM' } }) }); await h.start(); assert.equal(h.seen.modals[0].title, '비우지 않았어요'); assert.match(h.seen.modals[0].detail, /쓰고 있는 곳: \/x\/file/); }
{ const h = host({ said: res({ skipped: [{ path: '/x/Mine', why: 'another folder with the same name' }] }) }); await h.start(); assert.equal(h.seen.modals[0].title, '그대로 둔 폴더가 있어요', 'not "all of it"'); assert.match(h.seen.modals[0].detail, /직접 확인하고 지워 주세요/); assert.match(h.seen.modals[0].detail, /그대로 둔 폴더.*\/x\/Mine/); }
{ const moved = path.join(top, 'M.hps-clearing-0123456789ab'); put(path.join(moved, 'x')); const h = host({ answers: ['다시 비우기'], said: res({ state: 'deleting', moved: [moved] }) }); await h.start(); assert.match(h.seen.modals[0].title, /중간에 멈췄어요/); assert.equal(h.seen.modals[1].title, '다 비웠어요'); assert.ok(!fs.existsSync(moved)); assert.ok(!fs.existsSync(h.result)); }
{ const moved = path.join(top, 'N.hps-clearing-0123456789ab'); put(path.join(moved, 'x')); const h = host({ answers: ['다시 비우기'], said: res({ state: 'deleting', partial: true, moved: [moved] }) }); await h.start(); assert.equal(h.seen.modals[1].title, '남은 것을 지웠어요', 'a run cut off between two moves has not cleared the computer'); }
{ const h = host({ answers: [undefined], said: res({ state: 'left', left: ['/x/y'], moved: [] }) }); await h.start(); assert.equal(h.seen.modals[0].title, '다 지우지 못했어요'); assert.ok(fs.existsSync(h.result), 'asked again at the next start'); }
assert.equal(await host({}).offered(), true); assert.equal(await host({ secrets: [rec({ kind: 'personal' })] }).offered(), false); assert.equal(await host({ secrets: [rec({ left: true })] }).offered(), true, 'a seat that was left still has its traces here');
console.log('ok - the next start says what happened, and "다 비웠어요" only after a clean second look');
