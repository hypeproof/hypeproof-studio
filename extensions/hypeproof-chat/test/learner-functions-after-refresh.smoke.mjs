// REQ-STUDIO-DECIDED-SEAT: which functions are open after the real seat refresh, for each kind of seat.
// The refresh, the instructor check and the gates are the real ones; only the Service answers are made up.
// A stub such as `_instructorMode = { isInstructor: false }` cannot see this: the refresh empties that value every time.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTaskHarness } from './task-workspace-harness.mjs';
import { InstructorModeManager } from '../src/instructorMode.ts';

const TOKEN = 'hypeproofChat.workshopToken', ISSUER = 'hypeproofChat.issuerToken', URL_ = 'http://service.invalid/v1';
const adult = { profile_id: 'made-up-adult', game: { template_tier: 'website' }, voice: { dictation: true, policy_version: 'hps-voice-policy/1' } };
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'decided-seat-'));
const realFetch = globalThis.fetch;
let whoami = async () => new Response('{}', { status: 200 });
globalThis.fetch = async (url, init) => { assert.match(String(url), /\/admin\/chalk\/whoami$/, 'only the instructor check asks'); return whoami(init); };
const held = () => { let answer; const wait = new Promise(r => { answer = r; }); whoami = () => wait; return status => answer(new Response('{}', { status })); };
const until = async (what, done) => { for (let i = 0; i < 200; i++) { if (done()) return; await new Promise(r => setTimeout(r, 5)); } assert.fail('never: ' + what); };

async function seat(kind, { profile = {}, token = 'made-up-token', issuer, account = { kind: 'signedOut' }, choice } = {}) {
  const f = await createTaskHarness(fs.mkdtempSync(path.join(top, 'seat-')), undefined, { configureVscode: v => {
    // Every function of this list is switched on, so a closed one is closed by the seat and by nothing else.
    v.workspace.getConfiguration = () => ({ get: (key, fallback) => ({ artifactHistoryEnabled: true, activityTrashEnabled: true, workTakeawayEnabled: true, proxyUrl: URL_ })[key] ?? fallback });
  } });
  const secrets = new Map([[TOKEN, token], [ISSUER, issuer]].filter(([, v]) => v));
  const h = f.h; f.activity.kind = kind;
  const store = { get: async k => secrets.get(k), store: async (k, v) => { secrets.set(k, v); }, delete: async k => { secrets.delete(k); }, onDidChange: () => ({ dispose() {} }) };
  Object.assign(h.context.secrets, store);
  if (kind === 'classroom') h.taskWorkspace = undefined;
  if (choice) await h.context.globalState.update('hypeproofChat.instructorSeatChoice.v1', { choice, accountId: account.accountId });
  Object.assign(h, { _instructorMode: new InstructorModeManager(), cachedProfile: { ...adult, activity_kind: kind, ...profile }, lastProfileFailure: null, instructorSeatGen: 0,
    accountStatusSource: () => account, accountIdSource: () => account.accountId, syncChalkContract() {}, resolveCoachCwd: () => f.activity.workspace, turnRequestScope: () => 'scope', profileGeneration: 1 });
  const refresh = async () => { const seatGen = ++h.instructorSeatGen; return h.refreshInstructorSeat({ token: secrets.get(TOKEN), issuerToken: secrets.get(ISSUER), profile: h.cachedProfile, seatGen, proxyUrl: URL_ }); };
  const open = async () => {
    const on = [];
    if (h.temporaryTaskAllowed()) on.push('without a record');
    if (h.artifactHistoryEnabled()) on.push('changed files');
    if (h.activityTrashBinding) on.push('trash');
    // The offer to save a point is drawn only for a seat that may have one.
    const posts = []; h.post = async m => { posts.push(m); return true; };
    h.turnReview = { taskKey: h.turnRestoreTaskKey(), view: { files: [], state: 'open', checkpoint: { suggestion: 'x' } } }; h.postTurnReview(); h.turnReview = null;
    if (posts.find(m => m.type === 'turnReviewState')?.view?.checkpoint) on.push('checkpoints');
    // Without a sign-in token dictation stops at the next step, so no sound is sent here.
    const answers = [], kept = secrets.get(TOKEN); secrets.delete(TOKEN);
    await h.voiceTranscribe({ type: 'voiceTranscribe', requestId: 'r1', mime: 'audio/webm', seconds: 1, audio: '' }, { postMessage: async m => { answers.push(m); } });
    if (kept) secrets.set(TOKEN, kept);
    if (answers[0].kind === 'auth') on.push('dictation'); else assert.equal(answers[0].kind, 'class_off');
    // Taking the own work along and memory between conversations are changes of their own and stay closed for every seat.
    assert.equal(await h.takeMyWork(), false, 'taking the own work along'); assert.equal(h.isInstructor, null, 'the refresh leaves no answer they could take for a no');
    assert.equal(h.activityMemoryBinding, undefined); assert.equal(h.memoryStateView, undefined); assert.equal(h.taskMemoryView(), undefined); assert.equal(h.activityMemoryOverviewTasks, null);
    return on;
  };
  return { ...f, h, refresh, open, secrets };
}
const ALL = ['without a record', 'changed files', 'trash', 'checkpoints', 'dictation'], TRIAL = ALL.slice(1), CLASS = TRIAL.filter(f => f !== 'checkpoints');
let failed = 0;
const t = async (name, fn) => { try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + String(e.message).replace(/\n/g, '\n     ')); } };
const known = { kind: 'signedIn', accountId: 'made-up-account' };

for (const [kind, want] of [['personal', ALL], ['trial', TRIAL], ['classroom', CLASS]]) await t(`${kind} seat after the refresh`, async () => {
  const s = await seat(kind); assert.deepEqual(await s.open(), [], 'before the first decision everything is closed');
  await s.refresh(); assert.deepEqual(await s.open(), want); await s.refresh(); assert.deepEqual(await s.open(), want, 'and after the next refresh');
});
await t('an adult class: no private question and no checkpoint, whichever side names the class', async () => { // until after 24 January 2027, #5208
  for (const [record, served] of [['classroom', 'classroom'], ['classroom', undefined], ['personal', 'classroom']]) {
    const s = await seat(record, { profile: { activity_kind: served } }); await s.refresh(); const on = await s.open();
    assert.ok(!on.includes('checkpoints') && !on.includes('without a record'), `${record}, ${served}: ${on}`); assert.ok(on.includes('dictation'), 'the seat itself is a decided learner');
  }
});
await t('a child in a personal activity: no private question, no checkpoint', async () => {
  const s = await seat('personal', { profile: { minor_cohort: true } }); await s.refresh(); assert.deepEqual(await s.open(), ['changed files', 'trash', 'dictation']);
});
await t("an instructor's seat: closed, and its view is the notice of the Chalk tab", async () => {
  whoami = async () => new Response('{}', { status: 200 });
  const s = await seat('personal', { issuer: 'made-up-issuer', account: known, choice: 'instructor' }), d = await s.refresh();
  assert.deepEqual([d.panelMode, d.instructorSeat, d.chalkInstructorTab.chalkInstructorTab], ['instructor', true, true]); assert.equal(d.isInstructor, false); assert.equal(s.h.isInstructor, null); assert.equal(s.h.learnerSurfaceClosed(), true);
  assert.deepEqual(await s.open(), []);
});
await t('a slow answer: closed while it waits, also for a seat that was a learner before', async () => {
  const s = await seat('personal', { account: known }); await s.refresh(); assert.deepEqual(await s.open(), ALL);
  s.secrets.set(ISSUER, 'made-up-issuer'); await s.h.context.globalState.update('hypeproofChat.instructorSeatChoice.v1', { choice: 'instructor', accountId: known.accountId });
  let asked = false; const answer = held(), wait = whoami; whoami = () => { asked = true; return wait(); };
  const run = s.refresh(); await until('the question', () => asked); assert.deepEqual(await s.open(), []); answer(200); await run; assert.deepEqual(await s.open(), []);
});
await t('an answer that never comes decides nothing', async () => {
  for (const no of [async () => { throw Error('offline'); }, async () => new Response('{}', { status: 503 })]) {
    whoami = no; const s = await seat('personal', { issuer: 'made-up-issuer', account: known, choice: 'instructor' }), d = await s.refresh();
    assert.equal(d.panelMode, 'student', 'the learner view for this refresh, as today'); assert.deepEqual(await s.open(), []);
  }
});
await t('a refused instructor credential is a clear no', async () => {
  whoami = async () => new Response('{}', { status: 403 }); const s = await seat('personal', { issuer: 'made-up-issuer', account: known, choice: 'instructor' });
  await s.refresh(); assert.deepEqual(await s.open(), ALL);
});
await t('the learner seat picked by a person who also teaches', async () => {
  const s = await seat('personal', { issuer: 'made-up-issuer', account: known, choice: 'learner' }); await s.refresh(); assert.deepEqual(await s.open(), ALL);
});
await t('an account that is not known yet decides nothing where a credential lies ready', async () => {
  const s = await seat('personal', { issuer: 'made-up-issuer', account: { kind: 'unknown' } }); await s.refresh(); assert.deepEqual(await s.open(), []);
  const none = await seat('personal', { account: { kind: 'unknown' } }); await none.refresh(); assert.deepEqual(await none.open(), ALL, 'without a credential nobody can be an instructor');
});
await t('after a change of the seat the old decision is gone, and an older refresh cannot bring it back', async () => {
  const s = await seat('personal'); await s.refresh(); const profile = s.h.cachedProfile;
  const old = s.h.instructorSeatGen; s.h.invalidateProfile(); s.h.cachedProfile = profile; assert.deepEqual(await s.open(), []);
  await s.h.refreshInstructorSeat({ token: 'made-up-token', issuerToken: undefined, profile, seatGen: old, proxyUrl: URL_ }); assert.deepEqual(await s.open(), []);
  await s.refresh(); assert.deepEqual(await s.open(), ALL);
});
globalThis.fetch = realFetch; fs.rmSync(top, { recursive: true, force: true });
if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log('functions after the seat refresh: ok');
