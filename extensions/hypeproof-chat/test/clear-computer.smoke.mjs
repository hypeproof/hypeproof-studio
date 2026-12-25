// REQ-STUDIO-CLEAR-CLASS-COMPUTER: when "이 컴퓨터 비우기" refuses, what it takes along, and what it says. The dialogs run in
// a vm with a stub vscode over real folders; the deletion itself is in clear-computer-helper.smoke.mjs.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import fs from 'node:fs';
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
const REH = path.join(top, 'rehearsal-seat'), rec = (over = {}) => ({ key: 'hps.activity.credential.' + Math.random(), value: JSON.stringify({ version: 1, id: 'a', name: '키즈 1회차', kind: 'classroom', workspace: path.join(top, 'A'), token: 't', ...over }) });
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
put(path.join(top, 's/2026-01-01/a/events.jsonl')); put(path.join(top, 's/2026-01-01/b/events.jsonl')); put(path.join(top, 's/2026-01-01/b/sent.json')); put(path.join(top, 's/2026-01-01/c/other')); assert.equal(unsentRecords(path.join(top, 's'), 'sent.json'), 1); assert.equal(unsentRecords(path.join(top, 'no'), 'x'), 0);
put(path.join(top, 'ud/Backups/w1/file/1')); put(path.join(top, 'ud/Backups/w1/untitled/2')); put(path.join(top, 'ud/Backups/workspaces.json')); assert.equal(unsavedFiles(path.join(top, 'ud')), 2);
console.log('ok - folders, files, records not sent and unsaved text are counted');

// ── the dialogs ──
const store = path.join(top, 'data/User/globalStorage/hypeproof.hypeproof-chat'); fs.mkdirSync(store, { recursive: true });
const built = await build({ entryPoints: [root + 'src/clearComputerHost.ts'], bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false, logLevel: 'silent' });
const home = path.join(top, 'home'), exe = path.join(top, 'HypeProof Studio.app/Contents/MacOS/HypeProof Studio'), ext = path.join(top, 'ext'); put(exe); put(path.join(ext, 'dist/clearComputer.js'));
const macOs = { ...os, homedir: () => home, tmpdir: () => path.join(top, 'tmp') };
function host({ answers = [], word, secrets = [rec()], folders = [made('A')], activity = { turnRunning: false, queuedUnsent: false }, dirty = false, pid = 41, said, zips = {}, state = [] } = {}) {
  const seen = { modals: [], jobs: [], commands: [], saved: [], inputs: [] }, result = path.join(home, 'Library/Application Support/HypeProof-Studio/cleared.json');
  fs.rmSync(result, { force: true }); if (said) put(result, JSON.stringify(said));
  const modal = async (title, options, ...buttons) => { seen.modals.push({ title, detail: options?.detail, buttons }); return answers.shift(); };
  const vscode = { window: { showWarningMessage: modal, showInformationMessage: modal, showInputBox: async o => { seen.inputs.push(o); return word; } }, commands: { executeCommand: async (...a) => { seen.commands.push(a); } }, workspace: { textDocuments: [{ isDirty: dirty }], getConfiguration: () => ({ get: () => undefined }) }, env: {} };
  const mod = { exports: {} }, proc = { platform: 'darwin', env: { VSCODE_PID: '40' }, ppid: 40, pid: 42, execPath: path.join(top, 'HypeProof Studio.app/Contents/Frameworks/Helper.app/Contents/MacOS/Helper'), argv: ['node', 'x'], kill: () => { throw Object.assign(Error(), { code: 'ESRCH' }); } };
  vm.runInNewContext(built.outputFiles[0].text, { module: mod, exports: mod.exports, require: id => id === 'vscode' ? vscode : id === 'node:os' || id === 'os' ? macOs : require(id), process: proc, Buffer, URL, setTimeout: (f, ms) => setTimeout(f, Math.min(ms, 5)), clearTimeout, console });
  const context = { globalStorageUri: { fsPath: store }, extensionPath: ext, globalState: { get: () => ({ v: 2, folders }), keys: () => ['hypeproofChat.studioCreatedFolders', ...state] } };
  const map = new Map(secrets.map(s => [s.key, s.value]));
  const deps = { secrets: { get: async k => map.get(k), keys: async () => [...map.keys()] }, activity: () => activity, save: async f => { seen.saved.push(f); return zips[path.basename(f)]; }, handoff: async start => { seen.start = start; if (typeof pid === 'number' && said === undefined) put(result, JSON.stringify({ v: 1, state: 'not-closed', at: Date.now() + 1000, pid, files: 0, folders: 0, skipped: [], left: [], ms: {} })); return pid; }, sentMark: 'uploaded.json' };
  return { seen, result, run: () => mod.exports.clearComputer(context, deps), start: () => mod.exports.clearResultAtStart(context), offered: () => mod.exports.clearComputerOffered(context, deps.secrets) };
}
const one = async (options, pattern) => { const h = host(options); await h.run(); assert.equal(h.seen.modals.length, 1); assert.match(h.seen.modals[0].title, pattern); assert.equal(h.seen.start, undefined, 'nothing was started'); assert.deepEqual(h.seen.commands, []); };
await one({ secrets: [rec(), { key: 'hypeproofChat.personalAccount.v1', value: '{}' }] }, /개인 계정이 로그인돼 있어서 비울 수 없어요/); await one({ state: ['hypeproofChat.instructorSeatAccount.v1'] }, /개인 계정으로 로그인한 적이 있어서 비울 수 없어요/); await one({ secrets: [rec(), rec({ id: 'p', kind: 'personal' })] }, /개인 작업도 있어서 비울 수 없어요/); await one({ activity: { turnRunning: true, queuedUnsent: false } }, /아직 답하고 있어요/); await one({ activity: { turnRunning: false, queuedUnsent: true } }, /보내지 않은 메시지/); await one({ dirty: true }, /저장하지 않은 파일이 열려/);
{ const h = host({ answers: ['파일로 저장하기', '계속'], word: '비우기' }); await h.run();
  assert.equal(h.seen.modals[0].title, '이 컴퓨터의 수업 작업을 모두 지울까요?'); assert.match(h.seen.modals[0].detail, /수업 자리 1개/); assert.match(h.seen.modals[0].detail, /A: 파일 3개/); assert.match(h.seen.modals[0].detail, /작품을 파일로 저장했는지 먼저 확인해 주세요\.$/); assert.deepEqual(J(h.seen.modals[0].buttons), ['파일로 저장하기', '계속']);
  assert.deepEqual(h.seen.saved, [path.join(top, 'A')]); assert.equal(h.seen.modals[1].title, h.seen.modals[0].title, 'after saving, the question comes again'); assert.equal(h.seen.inputs[0].validateInput('비우'), '‘비우기’라고 똑같이 써 주세요. 그만두려면 Esc를 눌러 주세요.'); assert.equal(h.seen.inputs[0].validateInput('비우기'), undefined);
  assert.equal(typeof h.seen.start, 'function'); assert.deepEqual(J(h.seen.commands), [['workbench.action.quit']]); assert.match(h.seen.modals.at(-1).detail, /Studio가 닫히지 않아서 아무것도 지우지 않았어요/); assert.ok(!fs.existsSync(h.result), 'said once'); }
// What a file leaves out goes with the next press, so the question itself says it, not only a notice at the edge.
for (const [zips, has, not] of [
  [{}, [/아직 파일로 저장하지 않은 폴더: A, B/, /작품을 파일로 저장했는지 먼저 확인해 주세요\.$/], [/모두 파일로 저장했어요/]],
  [{ A: { leftOut: [], chat: true } }, [/아직 파일로 저장하지 않은 폴더: B/, /먼저 확인해 주세요\.$/], [/모두 파일로 저장했어요/, /대화는/]],
  [{ A: { leftOut: [], chat: true }, B: { leftOut: [{ name: 'a.txt', login: true }, { name: 'game.html', login: true }], chat: false } }, [/저장한 파일에 빠진 것이 있어요: game\.html \(B\), a\.txt \(B\)\. 이유는 ZIP 안의 ‘내보내기-안내\.txt’에/, /빠진 화면은 ‘취소’를 누르고 그 작업을 열어, 위에 ‘내가 만든 화면 파일로 저장’이 보이면/, /대화는 지금 열린 작업의 것만 파일에 들어 있어요/, /먼저 확인해 주세요\.$/], [/모두 파일로 저장했어요/, /아직 파일로/]],
  [{ A: { leftOut: ['1', '2', '', 'big.html'].map(name => ({ name, login: false })), chat: true }, B: { leftOut: ['5', '6', '7'].map(name => ({ name, login: true })), chat: true } }, [/big\.html \(A\), 5 \(B\), 1 \(A\), 6 \(B\), 2 \(A\) 외 2개\./], [/빠진 화면은/, /7 \(B\)/]],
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
