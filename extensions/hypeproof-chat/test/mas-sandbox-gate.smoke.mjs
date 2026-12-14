// REQ-STUDIO-MAS-PACKAGE — the verdict of the packaged store check (scripts/release/mas-sandbox-smoke.mjs) fails
// closed. A Mac App Store upload depends on it. Every observation and every step of the real journey() is made to fail
// here, one at a time: with an error, with no answer, with an empty answer and with the answer "no". None of them may
// end in PASS, and an observation that was not made must show as "unknown", with or without --require-clean.
//
// The app is a stand-in that answers as a good one does. How the real one is read: mas-sandbox-watch.smoke.mjs.
// Run: node --experimental-strip-types test/mas-sandbox-gate.smoke.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CHECKS, createGate } from '../../../scripts/release/mas-sandbox-gate.mjs';
import { inspect } from '../../../scripts/release/mas-sandbox-smoke.mjs';

const LIMIT = 40; // every time limit, in ms
const names = Object.keys(CHECKS);

/** An app with which everything is fine. `fault(call)` replaces the answer of one call; `calls` lists them all. */
function goodApp(fault = () => undefined) {
  const calls = [], state = { claims: 0, chats: [], quits: 0, picked: false };
  const ok = { list: 'ok', write: 'ok', child: 'ok' }, refused = { list: 'EPERM', write: 'EPERM', child: 'EPERM' };
  const answers = {
    sign: () => 'verified', start() {}, workbench: () => true, chat: () => true, container: () => true, picture() {}, screen() {},
    folderAccess: () => (state.picked ? ok : refused), useService() {}, quit() { state.quits++; }, answerAge() {}, folderPanel: () => 'AXSheet',
    claims: () => state.claims, pickFolder() { state.claims++; state.picked = true; }, trustFolder() {}, send(text) { if (state.chats.length) state.chats.push('mas'); return void text; },
    consent: () => '보내지 않기, 동의하고 보내기', chats: () => [...state.chats], agree() { state.chats.push('mas'); }, folderQuestion: () => false,
    pageSaved: () => true, folderRemembered: () => true, terminal: () => false, stop() {}, atFailure() {},
    alive: () => Array(state.quits).fill(true), notifications: () => [], crashReports: () => [],
  };
  const app = Object.fromEntries(Object.entries(answers).map(([name, answer]) => [name, (...args) => {
    const n = calls.filter((call) => call.startsWith(`${name}#`)).length + 1, call = `${name}#${n}`;
    calls.push(call);
    const value = answer(...args), replaced = fault(call);
    return replaced ? replaced.with() : value;
  }]));
  return { app, calls };
}

async function run(fault, { requireClean = true } = {}) {
  const { app, calls } = goodApp(fault), gate = createGate({ limit: LIMIT });
  await inspect(app, gate, async () => {});
  return { report: gate.report(requireClean), plain: gate.report(false), calls };
}
const only = (name, answer) => (call) => (call === name ? { with: answer } : undefined);

// What the calls are for. A call that is not in this list is a step: without it the run stops.
const OBSERVED = {
  'sign#1': 'ad_hoc_signature', 'workbench#1': 'workbench', 'chat#1': 'chat_webview', 'container#1': 'container_created', 'folderAccess#1': 'folder_needs_pick',
  'folderQuestion#1': 'no_folder_question', 'pageSaved#1': 'free_start', 'claims#2': 'free_start', 'chats#2': 'consent_before_sending', 'folderAccess#2': 'folder_picked',
  'folderRemembered#1': 'folder_remembered', 'folderAccess#3': 'folder_after_relaunch', 'pageSaved#2': 'page_after_relaunch', 'chats#3': 'names_store_edition',
  'terminal#1': 'no_terminal', 'alive#1': 'main_process_alive', 'notifications#1': 'no_error_notification', 'crashReports#1': 'no_crash_report',
};
// The answer of each observation that says the app is not fine.
const BAD = {
  sign: () => 'unsigned', workbench: () => false, chat: () => false, container: () => false, folderQuestion: () => true, pageSaved: () => false, claims: () => 2,
  folderRemembered: () => false, terminal: () => true, alive: () => [true, false, true], notifications: () => ['저장하지 못했어요'], crashReports: () => ['HypeProof Studio Helper.ips'],
};
const good = await run();

test('control: an app with which everything is fine passes, and every check was made', () => {
  assert.equal(good.report.status, 'PASS', JSON.stringify(good.report));
  assert.deepEqual(good.report.checks, Object.fromEntries(names.map((name) => [name, 'pass'])));
  assert.equal(good.report.error, undefined);
  assert.deepEqual([...new Set(Object.values(OBSERVED))].sort(), [...names].sort(), 'a new check needs its faults here');
  for (const call of Object.keys(OBSERVED)) assert.ok(good.calls.includes(call), `${call} is not made any more`);
});

const boom = () => { throw Error('INJECTED'); };
for (const [what, fault] of Object.entries({
  'an error': boom, 'a rejected promise': () => Promise.reject(Error('INJECTED')), 'no answer in time': () => new Promise(() => {}),
})) {
  test(`${what} in any observation or step stops the upload`, async () => {
    for (const call of good.calls.filter((name) => !name.startsWith('atFailure'))) {
      const { report, plain } = await run(only(call, fault)), check = OBSERVED[call];
      for (const result of [report, plain]) assert.equal(result.status, 'FAIL', call);
      if (check) {
        assert.equal(report.checks[check], 'unknown', `${call}: ${check}`);
        assert.match(report.observed[check], what === 'no answer in time' ? /unknown: .*no answer in \d+ ms/ : /unknown: INJECTED/);
        for (const other of names) if (other !== check) assert.equal(report.checks[other], 'pass', `${call} must not change ${other}`);
      } else assert.match(report.error, what === 'no answer in time' ? /no answer in \d+ ms/ : /INJECTED/, call);
    }
  });
}

test('an empty answer, or one of another kind, is not an observation', async () => {
  for (const [call, check] of Object.entries(OBSERVED)) for (const value of [undefined, null, '', 'true', 1, {}, []]) {
    if (call === 'crashReports#1' && Array.isArray(value) || call === 'notifications#1' && Array.isArray(value) || call === 'claims#2' && value === 1) continue; // the good answer
    if (call === 'chats#2' && value === 'true') continue; // the stand-in's own list, never a text
    const { report, plain } = await run(only(call, () => value));
    assert.notEqual(report.checks[check], 'pass', `${call} ${JSON.stringify(value)}`);
    assert.equal(report.status, 'FAIL');
    if (value === undefined || value === null) if (!['claims#2', 'pageSaved#1'].includes(call)) {
      assert.equal(report.checks[check], 'unknown', `${call} ${value}`);
      assert.equal(plain.status, 'FAIL');
    }
  }
});

test('the answer "no" fails; without --require-clean only for what an older release may lack', async () => {
  for (const [call, check] of Object.entries(OBSERVED)) {
    const bad = BAD[call.split('#')[0]] ?? (call.startsWith('chats') ? () => [null] : call === 'folderAccess#1' ? () => ({ list: 'ok', write: 'ok', child: 'ok' }) : () => ({ list: 'ok', write: 'EPERM', child: 'ok' }));
    if (call === 'chats#2') continue; // below
    const { report, plain } = await run(only(call, bad));
    assert.equal(report.checks[check], 'fail', call);
    assert.equal(report.status, 'FAIL', call);
    assert.equal(plain.status, CHECKS[check] === 'upload' ? 'PASS' : 'FAIL', call);
  }
});

test('"before the consent" and "before the pick" need the question, and what comes after it', async () => {
  for (const [call, value] of [['chats#1', ['mas']], ['chats#2', []], ['consent#1', '보내지 않기'], ['consent#1', undefined]]) {
    assert.notEqual((await run(only(call, () => value))).report.checks.consent_before_sending, 'pass', `${call} ${value}`);
  }
  assert.equal((await run(only('claims#1', () => 1))).report.checks.free_start, 'fail');
  assert.equal((await run(only('claims#1', () => undefined))).report.checks.free_start, 'fail');
  for (const refusal of [{ list: 'EACCES', write: 'EPERM', child: 'EPERM' }, { list: 'EPERM', write: 'ENOSPC', child: 'EPERM' }, { list: 'EPERM', write: 'EPERM', child: 'refused' }, { list: 'EPERM', write: 'EPERM' }]) {
    assert.equal((await run(only('folderAccess#1', () => refusal))).report.checks.folder_needs_pick, 'fail', 'another refusal is not the sandbox');
  }
});

test('a check cannot pass without its observation', async () => {
  const gate = createGate({ limit: LIMIT }), all = async (g, except) => { for (const name of names) if (name !== except) await g.check(name, () => true, (saw) => saw === true); };
  assert.equal(gate.report(true).status, 'FAIL', 'nothing was checked');
  assert.deepEqual([...new Set(Object.values(gate.report(true).checks))], ['not made']);
  for (const name of names) {
    const one = createGate();
    await all(one, name);
    for (const requireClean of [true, false]) assert.equal(one.report(requireClean).status, 'FAIL', `${name} was not made`);
    await one.check(name, () => true, () => { throw Error('INJECTED'); });
    assert.equal(one.report(true).checks[name], 'unknown', 'the judgement itself fails');
  }
  await all(gate);
  assert.equal(gate.report(true).status, 'PASS');
  await assert.rejects(gate.check(names[0], () => true, () => true), /made twice/, 'a later look does not replace a result');
  await assert.rejects(gate.check('something_new', () => true, () => true), /unknown check/);
  gate.stopped(undefined);
  assert.equal(gate.report(true).status, 'FAIL', 'a run that was stopped, whatever the error was');
  for (const value of [1, 'yes', {}, undefined, null, Promise.resolve(true)]) {
    const odd = createGate();
    await all(odd, names[0]);
    await odd.check(names[0], () => true, () => value);
    assert.equal(odd.report(true).checks[names[0]], 'unknown', `the judgement gives ${value}`);
  }
});

test('the script has no other way to a verdict', () => {
  const read = (name) => readFileSync(new URL(`../../../scripts/release/mas-sandbox-${name}.mjs`, import.meta.url), 'utf8');
  assert.deepEqual(read('smoke').match(/.*PASS.*/g), ["  if (result.status !== 'PASS') process.exitCode = 1;"]);
  for (const name of ['smoke', 'watch']) assert.doesNotMatch(read(name), /existsSync/, 'it says "not there" also when it could not look');
});
