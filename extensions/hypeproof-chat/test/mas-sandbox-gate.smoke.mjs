// REQ-STUDIO-MAS-PACKAGE — the verdict of the packaged store check (scripts/release/mas-sandbox-smoke.mjs). A Mac App
// Store upload depends on it. The three rules of mas-sandbox-gate.mjs are held here, on the real journey():
//
// 1. Could not look = fail. Every observation and every step is made to fail, one at a time: with an error, with no
//    answer, and an observation also with an empty answer and with the answer "no".
// 2. Seen once = stays. What speaks against a check is noted once, at every moment of the journey, and everything after
//    it is fine. It must still fail.
// 3. Watched until the exit. A start that was not watched until the process of the app had ended is not a pass.
//
// The app is a stand-in that answers as a good one does. How the real one is read: mas-sandbox-watch.smoke.mjs.
// Run: node --experimental-strip-types test/mas-sandbox-gate.smoke.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CHECKS, createGate, FINAL, STARTS, WATCHED } from '../../../scripts/release/mas-sandbox-gate.mjs';
import { inspect, pngSize, screenshot, STORE_SHOT } from '../../../scripts/release/mas-sandbox-smoke.mjs';

const LIMIT = 40; // every time limit, in ms
const names = Object.keys(CHECKS);

/** An app with which everything is fine. `fault(call, watch)` may note something, and replace the answer of the call; `calls` lists them all. `ends(n, exit)` is how start n ends. */
function goodApp(fault = () => undefined, ends = (n, exit) => exit) {
  const calls = [], claims = [], chats = [], exits = [], proven = [];
  let watch, picked = false, clock = 1000;
  const ok = { list: 'ok', write: 'ok', child: 'ok' }, refused = { list: 'EPERM', write: 'EPERM', child: 'EPERM' };
  const answers = {
    sign: () => 'verified', start(w) { watch = w; }, workbench: () => true, chat: () => true, container: () => true, picture() {}, screen() {}, storeShot() {},
    folderAccess: () => (picked ? ok : refused), useService() {}, prove() { proven.push(proven.length === exits.length); }, answerAge() {}, folderPanel: () => 'AXSheet',
    quit() { const exit = { by: 'Cmd+Q', code: 0, signal: null }; exits.push(exit); watch.ended(ends(exits.length, exit)); },
    claims: () => [...claims], pickFolder() { const at = clock++; claims.push(clock++); picked = true; return at; }, trustFolder() {},
    send() { if (chats.length) chats.push({ at: clock++, edition: 'mas' }); }, consent: () => '보내지 않기, 동의하고 보내기',
    chats: () => [...chats], agree() { const at = clock++; chats.push({ at: clock++, edition: 'mas' }); return at; },
    pageSaved: () => true, pageShows: () => false, folderRemembered: () => true, askForTerminal: () => ({ keys: 1, terminals: 0 }), stop() {}, atFailure() {},
    exits: () => [...exits], provenErrors: () => [...proven], chatsWatched: () => [0, 1, 1], crashReports: () => [],
  };
  const app = Object.fromEntries(Object.entries(answers).map(([name, answer]) => [name, (...args) => {
    const n = calls.filter((call) => call.startsWith(`${name}#`)).length + 1, call = `${name}#${n}`;
    calls.push(call);
    const value = answer(...args), replaced = fault(call, watch);
    return replaced ? replaced.with() : value;
  }]));
  return { app, calls };
}

async function run(fault, ends) {
  const { app, calls } = goodApp(fault, ends), gate = createGate({ limit: LIMIT });
  await inspect(app, gate, async () => {});
  return { report: gate.report(true), plain: gate.report(false), calls };
}
const only = (name, answer) => (call) => (call === name ? { with: answer } : undefined);

// What the calls are for. A call that is not in this list is a step: without it the run stops.
const OBSERVED = {
  'sign#1': 'ad_hoc_signature', 'workbench#1': 'workbench', 'chat#1': 'chat_webview', 'container#1': 'container_created', 'folderAccess#1': 'folder_needs_pick',
  'pageSaved#1': 'free_start', 'claims#1': 'free_start', 'chats#1': 'consent_before_sending', 'folderAccess#2': 'folder_picked',
  'folderRemembered#1': 'folder_remembered', 'chats#3': 'page_after_relaunch', 'claims#2': 'page_after_relaunch', 'folderAccess#3': 'folder_after_relaunch', 'pageSaved#2': 'page_after_relaunch', 'askForTerminal#1': 'no_terminal',
  'exits#1': 'main_process_alive', 'provenErrors#1': 'no_error_notification', 'chatsWatched#1': 'no_folder_question', 'chats#4': 'names_store_edition', 'crashReports#1': 'no_crash_report',
};
// Answers of each observation that say the app is not fine.
const exit = { by: 'Cmd+Q', code: 0, signal: null };
const BAD = {
  'sign#1': ['unsigned'], 'workbench#1': [false], 'chat#1': [false], 'container#1': [false], 'pageSaved#1': [false], 'claims#1': [[], [1001, 1002], [1]],
  'folderAccess#1': [{ list: 'ok', write: 'ok', child: 'ok' }, { list: 'EACCES', write: 'EPERM', child: 'EPERM' }, { list: 'EPERM', write: 'ENOSPC', child: 'EPERM' }, { list: 'EPERM', write: 'EPERM' }],
  'folderAccess#2': [{ list: 'ok', write: 'EPERM', child: 'ok' }], 'folderAccess#3': [{ list: 'ok', write: 'ok', child: 'EPERM' }], 'folderRemembered#1': [false], 'pageSaved#2': [false],
  'chats#1': [[], [{ at: 1, edition: 'mas' }], [{ at: 1, edition: 'mas' }, { at: 1e9, edition: 'mas' }]], 'chats#3': [[], [{ at: 1, edition: 'mas' }]], 'claims#2': [[], [1, 2]], 'chats#4': [[], [{ edition: 'mas' }, { edition: null }]],
  'askForTerminal#1': [{ keys: 1, terminals: 1 }, { keys: 0, terminals: 0 }], 'provenErrors#1': [[true, true], [true, false, true]], 'chatsWatched#1': [[1, 0, 1], [1, 1, 0], [1, 1]], 'crashReports#1': [['HypeProof Studio Helper.ips']],
  'exits#1': [[exit, exit], [exit, { ...exit, by: 'itself' }, exit], [exit, { ...exit, by: 'SIGTERM' }, exit], [exit, exit, { ...exit, code: 1 }], [{ by: 'SIGKILL', code: null, signal: 'SIGKILL' }, exit, exit]],
};
const good = await run();

test('control: an app with which everything is fine passes, and every check was made', () => {
  assert.equal(good.report.status, 'PASS', JSON.stringify(good.report));
  assert.deepEqual(good.report.checks, Object.fromEntries(names.map((name) => [name, 'pass'])));
  assert.equal(good.report.errors, undefined);
  assert.deepEqual([...new Set(Object.values(OBSERVED))].sort(), [...names].sort(), 'a new check needs its faults here');
  assert.deepEqual(Object.keys(BAD).sort(), Object.keys(OBSERVED).sort(), 'and its bad answers');
  for (const call of Object.keys(OBSERVED)) assert.ok(good.calls.includes(call), `${call} is not made any more`);
  for (const name of names.filter((check) => check.startsWith('no_'))) assert.ok(WATCHED.includes(name) || FINAL.includes(name), `${name}: what must not be there is watched until the exit, or looked for after it`);
});

// ---- 1. Could not look = fail ----

const boom = () => { throw Error('INJECTED'); };
for (const [what, fault] of Object.entries({
  'an error': boom, 'a rejected promise': () => Promise.reject(Error('INJECTED')), 'no answer in time': () => new Promise(() => {}),
})) {
  test(`${what} in any observation or step stops the upload`, async () => {
    for (const call of good.calls.filter((name) => !name.startsWith('atFailure'))) {
      const { report, plain } = await run(only(call, fault)), check = OBSERVED[call];
      for (const result of [report, plain]) assert.equal(result.status, 'FAIL', call);
      const words = what === 'no answer in time' ? /no answer in \d+ ms/ : /INJECTED/;
      if (check) {
        assert.equal(report.checks[check], 'unknown', `${call}: ${check}`);
        assert.match(report.observed[check].unknown.join(), words);
        for (const other of names) if (other !== check) assert.equal(report.checks[other], 'pass', `${call} must not change ${other}`);
      } else assert.match(report.errors.join(), words, call);
    }
  });
}

test('an empty answer, or one of another kind, is not an observation', async () => {
  for (const [call, check] of Object.entries(OBSERVED)) for (const value of [undefined, null, '', 'true', 1, {}, [], [1, 1, 1], [{}, {}, {}]]) {
    if (call === 'crashReports#1' && Array.isArray(value) && !value.length || call === 'chatsWatched#1' && value?.[0] === 1) continue; // a good answer
    const { report, plain } = await run(only(call, () => value));
    assert.notEqual(report.checks[check], 'pass', `${call} ${JSON.stringify(value)}`);
    assert.equal(report.status, 'FAIL');
    if (value === undefined || value === null) if (!call.startsWith('pageSaved')) {
      assert.equal(report.checks[check], 'unknown', `${call} ${value}`);
      assert.equal(plain.status, 'FAIL');
    }
  }
});

test('the answer "no" fails; without --require-clean only for what an older release may lack', async () => {
  for (const [call, answers] of Object.entries(BAD)) for (const bad of answers) {
    const check = OBSERVED[call], { report, plain } = await run(only(call, () => bad));
    assert.equal(report.checks[check], 'fail', `${call} ${JSON.stringify(bad)}`);
    assert.equal(report.status, 'FAIL', call);
    assert.equal(plain.status, CHECKS[check] === 'upload' ? 'PASS' : 'FAIL', call);
  }
});

test('the second page must be the answer to the second message, with the seat of the day before', async () => {
  const name = 'page_after_relaunch';
  assert.equal((await run(only('pageShows#1', () => true))).report.checks[name], 'fail', 'it was there already');
  for (const [call, value] of [['chats#3', [{ at: 1, edition: 'mas' }]], ['claims#2', [1, 2]], ['claims#2', []]]) assert.equal((await run(only(call, () => value))).report.checks[name], 'fail', `${call} ${JSON.stringify(value)}`);
  for (const value of [undefined, null]) assert.notEqual((await run(only('pageShows#1', () => value))).report.checks[name], 'pass');
  for (const [call, value] of [['chats#3', 'ab'], ['claims#2', 'a']]) assert.equal((await run(only(call, () => value))).report.checks[name], 'unknown', 'only a list can be counted');
});

test('"before the consent" and "before the pick" need the question and its moment', async () => {
  for (const [call, value] of [['consent#1', '보내지 않기'], ['consent#1', undefined], ['agree#1', undefined], ['agree#1', null]]) {
    assert.notEqual((await run(only(call, () => value))).report.checks.consent_before_sending, 'pass', `${call} ${value}`);
  }
  for (const value of [undefined, null, 'soon']) assert.equal((await run(only('pickFolder#1', () => value))).report.checks.free_start, 'unknown');
});

// ---- 2. Seen once = stays ----

test('what was seen once stays, at whatever moment, and whatever the later looks say', async () => {
  const moments = good.calls.slice(good.calls.indexOf('start#1')); // also while the app quits, and after it
  assert.ok(moments.includes('quit#3') && moments.includes('crashReports#1'));
  for (const moment of moments) for (const name of WATCHED) {
    const seen = await run((call, watch) => { if (call === moment) watch.against(name, 'INJECTED'); });
    assert.equal(seen.report.checks[name], 'fail', `${name} at ${moment}`);
    assert.match(seen.report.observed[name].against.join(), /^start [123]: INJECTED$/);
    assert.equal(seen.report.status, 'FAIL');
    assert.equal(seen.plain.status, 'PASS', 'control: nothing else is wrong with this run');

    const blind = await run((call, watch) => { if (call === moment) watch.unknown('INJECTED', [name]); });
    assert.equal(blind.report.checks[name], 'unknown', `${name} at ${moment}`);
    for (const result of [blind.report, blind.plain]) assert.equal(result.status, 'FAIL');
    for (const other of names) if (other !== name) assert.equal(blind.report.checks[other], 'pass');
  }
  const all = await run((call, watch) => { if (call === 'quit#2') watch.unknown('the connection to the app was lost'); });
  assert.deepEqual(names.filter((name) => all.report.checks[name] === 'unknown'), [...WATCHED].sort((a, b) => names.indexOf(a) - names.indexOf(b)), 'a gap is a gap for everything that is watched');
});

test('no order of looks and notes gives a pass back, and "unknown" is not turned into "no"', async () => {
  const note = { against: (w, name) => w.against(name, 'INJECTED'), unknown: (w, name) => w.unknown('INJECTED', [name]) };
  for (const name of WATCHED) for (const order of [['against', 'good'], ['good', 'against'], ['unknown', 'good'], ['good', 'unknown'], ['against', 'unknown', 'good'], ['unknown', 'against', 'good'], ['bad', 'unknown'], ['unknown', 'bad'], ['error', 'against']]) {
    const gate = createGate({ limit: LIMIT }), watch = gate.watch();
    for (const what of order) {
      if (note[what]) note[what](watch, name);
      else await gate.check(name, what === 'error' ? boom : () => what === 'good', (saw) => saw);
      const before = gate.report(true).observed[name];
      before.against?.splice(0); before.unknown?.splice(0); // a report is a copy
    }
    watch.ended(exit); for (let i = 1; i < STARTS; i++) gate.watch().ended(exit);
    const { checks, status } = gate.report(true);
    assert.equal(checks[name], order.includes('unknown') || order.includes('error') ? 'unknown' : 'fail', `${name} ${order}`);
    assert.equal(status, 'FAIL');
  }
  const gate = createGate();
  assert.deepEqual(Object.keys(gate).sort(), ['check', 'report', 'step', 'stopped', 'watch']);
  assert.deepEqual(Object.keys(gate.watch()).sort(), ['against', 'ended', 'unknown'], 'there is no way to take something back');
  assert.throws(() => gate.watch().against('workbench', ''), /not a check that is watched/);
  assert.throws(() => gate.watch().unknown('', ['no_such_check']), /unknown check/);
});

// ---- 3. Watched until the exit ----

test('only the exit of the process ends a watch', async () => {
  for (const value of [undefined, null, true, {}, { code: null, signal: null }, { by: 'Cmd+Q' }, 'SIGTERM', 0]) for (const start of [1, 2, 3]) {
    const { report, plain } = await run(undefined, (n, good) => (n === start ? value : good));
    for (const name of WATCHED) assert.notEqual(report.checks[name], 'pass', `${name}, quit ${start} gives ${JSON.stringify(value)}`);
    for (const result of [report, plain]) { assert.equal(result.status, 'FAIL'); assert.match(result.errors.join(), /only the exit of the app ends a watch/); }
    assert.ok(report.starts.watched_until_the_exit < STARTS);
  }
});

test('a start that is still watched, or was never watched, is not a pass', async () => {
  const everything = async (gate) => { for (const name of names) await gate.check(name, () => true, (saw) => saw === true); return gate.report(true); };
  for (const [begun, ended] of [[0, 0], [1, 1], [2, 2], [3, 0], [3, 2], [4, 3], [4, 4]]) {
    const gate = createGate(), watches = Array.from({ length: begun }, () => gate.watch());
    for (const watch of watches.slice(0, ended)) { watch.ended(exit); watch.ended(exit); } // twice is once
    const report = await everything(gate);
    assert.equal(report.status, 'FAIL', `${begun} starts, ${ended} until the exit`);
    assert.deepEqual(names.filter((name) => report.checks[name] !== 'pass').sort(), [...WATCHED, ...FINAL].sort());
  }
  const gate = createGate(), watches = Array.from({ length: STARTS }, () => gate.watch());
  for (const watch of watches.slice(1)) watch.ended(exit);
  for (const name of names) await gate.check(name, () => true, (saw) => saw === true);
  watches[0].ended(exit);
  const late = gate.report(true);
  for (const name of FINAL) assert.equal(late.checks[name], 'unknown', `${name} was looked at before the last exit`);
  for (const name of WATCHED) assert.equal(late.checks[name], 'pass', 'control: the watches have ended now');
  watches[0].against(WATCHED[0], 'INJECTED');
  assert.equal(gate.report(true).checks[WATCHED[0]], 'fail', 'what comes after the exit counts too');
});

// ---- The gate itself ----

test('a check cannot pass without its observation', async () => {
  const ready = () => { const gate = createGate({ limit: LIMIT }); for (let i = 0; i < STARTS; i++) gate.watch().ended(exit); return gate; };
  const all = async (gate, except) => { for (const name of names) if (name !== except) await gate.check(name, () => true, (saw) => saw === true); };
  assert.deepEqual([...new Set(Object.values(ready().report(true).checks))], ['not made']);
  for (const name of names) {
    const gate = ready();
    await all(gate, name);
    for (const requireClean of [true, false]) assert.equal(gate.report(requireClean).status, 'FAIL', `${name} was not made`);
    await gate.check(name, () => true, boom);
    assert.equal(gate.report(true).checks[name], 'unknown', 'the judgement itself fails');
  }
  const gate = ready();
  await all(gate);
  assert.equal(gate.report(true).status, 'PASS');
  await assert.rejects(gate.check(names[0], () => true, () => true), /made twice/, 'a later look does not replace a result');
  await assert.rejects(gate.check('something_new', () => true, () => true), /unknown check/);
  gate.stopped(undefined);
  assert.equal(gate.report(true).status, 'FAIL', 'a run that was stopped, whatever the error was');
  for (const value of [1, 'yes', {}, undefined, null, Promise.resolve(true)]) {
    const odd = ready();
    await all(odd, names[0]);
    await odd.check(names[0], () => true, () => value);
    assert.equal(odd.report(true).checks[names[0]], 'unknown', `the judgement gives ${value}`);
  }
});

test('a step that answers "no", or a picture that was not taken, stops the run', async () => {
  for (const value of [false, undefined, 'yes']) {
    const { report } = await run(only('workbench#2', () => value));
    assert.equal(report.status, 'FAIL', `the window after the third start: ${value}`); assert.match(report.errors.join(), /no window after the third start/);
  }
  assert.throws(() => screenshot('/nonexistent/folder/x.png'), /the screen could not be taken/);
});

test('the three store pictures are steps of the journey, at the size App Store Connect takes', () => {
  assert.deepEqual(good.calls.filter((call) => call.startsWith('storeShot#')), ['storeShot#1', 'storeShot#2', 'storeShot#3']);
  // 1440 x 900 points on a 2x screen: one of the four Mac sizes (1280x800, 1440x900, 2560x1600, 2880x1800).
  assert.deepEqual([STORE_SHOT.width, STORE_SHOT.height, STORE_SHOT.scale], [2880, 1800, 2]);
  const png = (width, height, tag = 'IHDR') => {
    const b = Buffer.alloc(33);
    Buffer.from('89504e470d0a1a0a', 'hex').copy(b, 0); b.writeUInt32BE(13, 8); b.write(tag, 12, 'latin1');
    b.writeUInt32BE(width, 16); b.writeUInt32BE(height, 20); return b;
  };
  assert.deepEqual(pngSize(png(2880, 1800)), { width: 2880, height: 1800 });
  assert.deepEqual(pngSize(png(1024, 684)), { width: 1024, height: 684 });
  for (const bad of [Buffer.alloc(0), png(2880, 1800).subarray(0, 20), Buffer.from('GIF89a' + 'x'.repeat(40)), png(2880, 1800, 'IDAT')]) {
    assert.throws(() => pngSize(bad), /not a PNG/);
  }
});

test('the script has no other way to a verdict', () => {
  const read = (name) => readFileSync(new URL(`../../../scripts/release/mas-sandbox-${name}.mjs`, import.meta.url), 'utf8');
  assert.deepEqual(read('smoke').match(/.*PASS.*/g), ["  if (result.status !== 'PASS') process.exitCode = 1;"]);
  // How the Mac is asked runs only there. These two would be silent if they were left out.
  assert.match(read('smoke'), /crashReports: \(\) => crashesOf\(CRASH_REPORTS, 'HypeProof Studio', \{control: 'sleep'/);
  assert.match(read('smoke'), /if \(late\.length\) throw Error/);
  assert.match(read('smoke'), /isPreview: previewOf\(folder\)\}/, 'only the saved page is a picture, and in each start anew');
  assert.match(read('smoke'), /reports \?\?= crashReports\(CRASH_REPORTS, 'HypeProof Studio'\);\n      for \(const name of reports\) fs\.copyFileSync/);
  assert.match(read('smoke'), /reports = crashReportsIn\(CRASH_REPORTS, 'HypeProof Studio'\);\n    const counted = .*late = reports\.filter/, 'the list that decides is the list that is kept');
  for (const name of ['smoke', 'watch']) assert.doesNotMatch(read(name), /existsSync/, 'it says "not there" also when it could not look');
});
