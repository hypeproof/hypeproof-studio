// REQ-H17 — a child's seat has no problem report: no offer, form, command or send. An adult class, the free start and
// personal work are the controls. Runs the real provider and the real fallback command; vscode and the network are scripted.
//   node --experimental-strip-types test/child-seat-report.smoke.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

const require = createRequire(import.meta.url), extension = fileURLToPath(new URL('..', import.meta.url));
const bundle = await build({ stdin: { contents: `export {ChatPanelProvider} from './src/chatPanelProvider'; export {ProblemTracker} from './src/problemReport';
  export {runReportProblemCommand} from './src/reportProblem'; export {SAVED_LINK_SAFETY_KEY, savedLinkSafetyFrom, linkSeatKey} from './src/browserSafetyHelpers';`, resolveDir: extension, loader: 'ts' },
  bundle: true, platform: 'node', format: 'cjs', write: false, external: ['vscode'], logLevel: 'error' });

const LINE = '손을 들고 가까운 어른을 불러 주세요.', TOKEN = 'synthetic-test-token', TYPED = '내 이름은 가나다';
const CHILD = { profile_id: 'kids', activity_kind: 'classroom', minor_cohort: true };
const ADULTS = {
  'an adult class': { profile_id: 'adult', activity_kind: 'classroom', minor_cohort: false, game: { template_tier: 'website' } },
  'the free start (tier not known)': { profile_id: 'studio-open-trial', activity_kind: 'trial' },
  'personal work': { profile_id: 'own', activity_kind: 'personal' },
};
const tick = () => new Promise(r => setTimeout(r, 5));

function seat(profile, { saved, token = TOKEN } = {}) {
  const s = { token };
  const posts = [], toasts = [], requests = [], boxes = [];
  const vscode = { env: { appName: 'HypeProof Studio', language: 'ko' }, version: '1', ProgressLocation: { Notification: 15 },
    workspace: { getConfiguration: () => ({ get: (_k, fallback) => fallback }) },
    commands: { executeCommand: async () => undefined },
    window: { createOutputChannel: () => ({ appendLine() {} }), tabGroups: { activeTabGroup: {} },
      showInformationMessage: async text => { toasts.push(text); }, showWarningMessage: async text => { toasts.push(text); },
      showInputBox: async () => { boxes.push('input'); return TYPED + ' 화면이 멈췄어요'; }, showQuickPick: async items => { boxes.push('pick'); return items[0]; },
      withProgress: async (_o, task) => task({ report() {} }) },
    Uri: { file: fsPath => ({ fsPath }) } };
  const module = { exports: {} };
  vm.runInNewContext(bundle.outputFiles[0].text, { module, exports: module.exports, require: id => id === 'vscode' ? vscode : require(id), console, process,
    Buffer, URL, TextEncoder, TextDecoder, AbortController, AbortSignal, DOMException, crypto: globalThis.crypto, setTimeout, clearTimeout,
    fetch: async (url, init) => { requests.push({ url: String(url), ...init }); return { ok: true, status: String(url).endsWith('/auto') ? 204 : 200, json: async () => ({ report_id: 'r1' }), text: async () => '{}' }; } });
  const M = module.exports, state = new Map();
  if (saved) state.set(M.SAVED_LINK_SAFETY_KEY, M.savedLinkSafetyFrom(saved, M.linkSeatKey(TOKEN), 1));
  const context = { extension: { packageJSON: { version: '2026.1230.0' } }, secrets: { get: async () => s.token },
    globalState: { get: (k, fb) => state.has(k) ? state.get(k) : fb, update: async (k, v) => { state.set(k, v); } } };
  const h = Object.create(M.ChatPanelProvider.prototype);
  Object.assign(h, { context, cachedProfile: profile, problemTracker: new M.ProblemTracker(), coachLine() {}, coachLog: { text: () => '' }, view: { visible: true },
    getHistorySnapshot: () => [], post: async m => { posts.push(JSON.parse(JSON.stringify(m))); return true; } });
  return { h, M, context, state, setToken: v => { s.token = v; }, posts, toasts, requests, boxes, offers: () => posts.filter(p => p.type === 'problemReportOffer' && p.offer), forms: () => posts.filter(p => p.type === 'problemReportForm' && p.form) };
}
const fault = { step: 'chat', status: 500, code: 'upstream_error', requestId: 'abcd1234' };

test('a child\'s seat: every way in shows the sentence and opens nothing', async () => {
  for (const reason of ['manual', 'error', 'crash', 'repeat', 'frustration']) {
    const s = seat(CHILD);
    // A form that does open waits for its answer: end it, so a failure here is a failure and not a hang.
    const opened = s.h.openProblemReport(reason); await tick(); s.h.problemForm?.finish(null);
    assert.equal(await opened, true, `${reason}: handled, so no fallback to the input boxes`);
    assert.deepEqual(s.toasts, [LINE], reason); assert.equal(s.forms().length, 0, reason);
  }
});

for (const [name, profile] of Object.entries(ADULTS)) test(`control, ${name}: the form opens as before`, async () => {
  const s = seat(profile);
  const open = s.h.openProblemReport('error');
  for (let i = 0; i < 100 && !s.forms().length; i++) await tick();
  assert.equal(s.forms().length, 1); assert.deepEqual(s.toasts, []);
  s.h.problemForm.finish(null); assert.equal(await open, true);
});

test('repeated fault and "왜 안 돼": a child reads the sentence, an adult gets the offer', async () => {
  for (const [profile, instead] of [[CHILD, LINE], ...Object.values(ADULTS).map(p => [p, undefined])]) {
    const s = seat(profile);
    s.h.noteProblem(fault); await tick(); assert.equal(s.offers().length, 0, 'the first fault offers nothing');
    s.h.noteProblem(fault); await tick();
    await s.h.offerProblemReport('frustration');
    assert.deepEqual(s.offers().map(o => [o.offer.reason, o.offer.instead]), [['repeat', instead], ['frustration', instead]], profile.profile_id);
  }
});

test('no profile loaded: what this seat was last served decides; an unknown seat keeps the form', async () => {
  assert.equal(await seat(null, { saved: { minor_cohort: true } }).h.reportInstead(), LINE);
  assert.equal(await seat(null, { saved: { minor_cohort: false } }).h.reportInstead(), null);
  assert.equal(await seat(null).h.reportInstead(), null);
  assert.equal(await seat(ADULTS['an adult class'], { saved: { minor_cohort: true } }).h.reportInstead(), null, 'a loaded profile decides before the copy');
});

test('after 연결 해제 and before an activity is chosen: this computer\'s last seat decides, until another profile is served', async () => {
  const s = seat(null);
  await s.h.rememberLinkSafety(CHILD, TOKEN);
  s.setToken(undefined); s.state.delete(s.M.SAVED_LINK_SAFETY_KEY); // what a disconnect leaves
  assert.equal(await s.h.reportInstead(null), LINE);
  assert.equal(await s.h.openProblemReport('manual'), true); assert.equal(s.forms().length, 0);
  for (const adult of Object.values(ADULTS)) {
    await s.h.rememberLinkSafety(CHILD, TOKEN); await s.h.rememberLinkSafety(adult, TOKEN);
    assert.equal(await s.h.reportInstead(null), null, `control: ${adult.profile_id} was served last`);
  }
  assert.equal(await seat(null, { token: undefined }).h.reportInstead(null), null, 'control: a computer that never had a child\'s seat');
});

test('the seat becomes a child\'s while the form is open: the answer is not sent', async () => {
  const answer = { description: TYPED, contact: '', includeRecentTurns: false, includeLogs: false };
  const s = seat(ADULTS['an adult class']);
  const open = s.h.openProblemReport('manual');
  for (let i = 0; i < 100 && !s.forms().length; i++) await tick();
  s.h.cachedProfile = CHILD;
  s.h.problemForm.finish(answer); await open;
  assert.deepEqual(s.requests, []); assert.deepEqual(s.toasts, [LINE]);
});

test('the input-box fallback asks again before it sends', async () => {
  const run = async profile => { const s = seat(profile); let asked = 0;
    await s.M.runReportProblemCommand({ context: s.context, getLastRequestId: () => undefined, getProfileId: () => undefined, getRecentTurns: () => [], refused: async () => { asked++; return s.h.refuseReport(); } }).catch(() => undefined);
    return { ...s, asked }; };
  const child = await run(CHILD);
  assert.equal(child.asked, 1); assert.deepEqual(child.requests, []); assert.deepEqual(child.toasts, [LINE]);
  const adult = await run(ADULTS['an adult class']);
  assert.equal(adult.asked, 1); assert.ok(!adult.toasts.includes(LINE), 'control: an adult is not stopped here');
});

test('the automatic signal of a child\'s seat carries fixed technical fields and nothing typed', async () => {
  const s = seat(CHILD);
  s.h.noteProblem({ ...fault, code: TYPED, type: TYPED, kind: TYPED, requestId: TYPED }); await tick();
  assert.equal(s.requests.length, 1); const [r] = s.requests;
  assert.match(r.url, /\/problems\/auto$/); assert.deepEqual(Object.keys(r.headers), ['content-type'], 'no seat or account goes with it');
  assert.deepEqual(Object.keys(JSON.parse(r.body)).sort(), ['app_version', 'code', 'fingerprint', 'http_status', 'os', 'step']);
  assert.ok(!r.body.includes('가나다')); assert.equal(JSON.parse(r.body).code, 'http_500');
});

test('the palette hides the command on a child\'s seat', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.deepEqual(pkg.contributes.menus.commandPalette.filter(c => c.command === 'hypeproof-chat.reportProblem').map(c => c.when), ['!hypeproof-chat.reportInstead']);
  assert.match(readFileSync(new URL('../src/chatPanelProvider.ts', import.meta.url), 'utf8'), /"setContext", "hypeproof-chat\.reportInstead", reportInstead !== null/);
});
