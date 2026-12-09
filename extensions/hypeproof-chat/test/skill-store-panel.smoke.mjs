// Epic #3418 policy v2 (#3761): the store panel host registers the seller's partner/instructor choice once,
// right before the first publication, and sends the payout account straight to the Service without keeping it.
// The real skillStorePanel.ts is bundled with a `vscode` stand-in; the Service is a fetch stub.
//
// Run: node --experimental-strip-types test/skill-store-panel.smoke.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const dir = mkdtempSync(join(tmpdir(), 'hps-store-panel-'));
const out = join(dir, 'panel.cjs');
// The stand-in lives on globalThis so the test can drive the commands and panels it records.
const commands = new Map(); const panels = [];
globalThis.__vscodeStub = {
  __commands: commands, __panels: panels,
  ViewColumn: { Active: -1 },
  Uri: { joinPath: (...p) => ({ path: p.map((x) => (typeof x === 'string' ? x : x.path)).join('/') }), file: (p) => ({ path: p }), parse: (s) => ({ toString: () => s }) },
  env: { machineId: 'machine-1', opened: [], async openExternal(u) { this.opened.push(String(u)); return true; } },
  workspace: { getConfiguration: () => ({ get: (_k, d) => 'https://service.test/v1' }), workspaceFolders: [{ uri: { path: '/work' } }], written: [], fs: { async writeFile(uri, bytes) { globalThis.__vscodeStub.workspace.written.push({ path: uri.path, text: new TextDecoder().decode(bytes) }); } } },
  commands: { registerCommand: (id, fn) => { commands.set(id, fn); return { dispose() {} }; }, executeCommand: async () => {} },
  window: {
    showInformationMessage: async () => undefined, showWarningMessage: async () => undefined,
    saveDialogs: [], saveAnswer: undefined, async showSaveDialog(o) { this.saveDialogs.push(o); return this.saveAnswer; },
    createWebviewPanel: () => {
      const p = { posted: [], handler: null, webview: { html: '', postMessage: async (m) => { p.posted.push(JSON.parse(JSON.stringify(m))); return true; }, onDidReceiveMessage: (h) => { p.handler = h; } },
        reveal() {}, onDidChangeViewState() {}, onDidDispose(h) { p.disposeHandler = h; } };
      panels.push(p); return p;
    },
  },
};
const STUB = 'module.exports = globalThis.__vscodeStub;';
await build({
  entryPoints: [fileURLToPath(new URL('../src/skillStorePanel.ts', import.meta.url))], outfile: out, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent',
  plugins: [{ name: 'vscode-stub', setup(b) { b.onResolve({ filter: /^vscode$/ }, () => ({ path: 'vscode', namespace: 'stub' })); b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: STUB, loader: 'js' })); } }],
});
const mod = createRequire(import.meta.url)(out);
const stubModule = globalThis.__vscodeStub;

let undecided = true;
let failPublish = 1;
let identityPolls = 0;
let sellerUnverified = false;
let courseBlocked = false;
const calls = [];
globalThis.fetch = async (url, init = {}) => {
  const path = new URL(url).pathname.replace('/v1/store', '');
  const body = init.body ? JSON.parse(init.body) : undefined;
  calls.push({ method: init.method ?? 'GET', path, body });
  const reply = (status, json) => new Response(JSON.stringify(json), { status, headers: { 'content-type': 'application/json' } });
  if (path === '/items' && (init.method ?? 'GET') === 'GET') return reply(200, { items: [] });
  if (path === '/me') return reply(200, { age_group: 'adult', installs: [], can_buy_paid: true });
  if (path === '/seller') return reply(200, { course_blocked: courseBlocked, tier: sellerUnverified ? 'none' : 'new', cap_krw: sellerUnverified ? 0 : 100000, identity_verified: true, attribution: { decided: !undecided, partner: null, instructor: null, source: undecided ? null : 'seller', seller_editable: false, consent_version: 'store-referral-2026-11-12', consent_given: null }, items: [], sales: [], totals: { refund_window: 0, payout_hold: 0, payable: 15456, refunded: 0, pending: 0, rolls_over: false, payout_min_krw: 10000 }, payout_account: { state: 'due', prompt_at_krw: 10000, holder: 'self', linked_adult_required: false }, payout: 'not_started', policy_version: 'v2' });
  if (path === '/attribution/resolve') return reply(200, { partner: { name: '세바시' }, instructor: { name: '김강사', partner_name: '세바시' } });
  if (path === '/attribution') { if (!undecided) return reply(409, { error: 'attribution_already_set' }); undecided = false; return reply(200, { decided: true, partner: { name: '세바시' }, instructor: { name: '김강사' }, source: 'seller', seller_editable: false }); }
  if (path === '/items' && init.method === 'POST' && courseBlocked) return reply(403, { error: 'course_store_blocked' });
  if (path === '/items' && init.method === 'POST') { if (failPublish-- > 0) return reply(503, { error: 'unavailable' }); return reply(201, { id: 'ski_' + 'a'.repeat(32), status: 'listed', tier: 'new', cap_krw: 100000 }); }
  if (path === '/identity/start') return reply(201, { session_id: 'idv_' + 'd'.repeat(32), verify_url: 'https://service.test/v1/store/identity/verify?session=idv_' + 'd'.repeat(32), sandbox: true });
  if (path.startsWith('/identity/idv_')) { identityPolls++; if (identityPolls >= 2) sellerUnverified = false; return reply(200, { state: identityPolls >= 2 ? 'verified' : 'pending' }); }
  if (path === '/seller/payout-account') return reply(200, { masked: '국민은행 ****9012', holder: 'self', holder_check: 'sandbox_matched', linked_adult_required: false, updated_at: 1 });
  // #4636 Phase 1 export: the free item answers its Markdown; a paid one is refused by the Service.
  if (path === '/items/ski_free/export') return reply(200, { item_id: 'ski_free', version: 2, filename: '../교류 증명.md', markdown: '---\ntitle: "교류 증명"\n---\n\n지침' });
  if (path === '/items/ski_paid/export') return reply(403, { error: 'export_not_allowed' });
  return reply(404, { error: 'not_found' });
};

const context = { extensionUri: { path: '/ext' }, subscriptions: [] };
mod.registerSkillStore(context, {
  render: () => '<html></html>',
  accountToken: async () => 'acct-token',
  seat: async () => 'personal',
  questOffer: () => ({ draft: { title: '서류 제출 요청', summary: '안내 메일', steps: [] }, pkg: (meta) => ({ ...meta, tools: [], outputs: ['mail_draft'], steps: [] }) }),
});
const settle = () => new Promise((r) => setTimeout(r, 20));
await stubModule.__commands.get('hypeproof-chat.skillStore.publishQuest')();
await settle();
const panel = stubModule.__panels[0];
// The webview asks for its first state when it mounts.
await panel.handler({ type: 'storeLoad' });
await settle();
const last = () => panel.posted.filter((m) => m.type === 'storeState').at(-1).state;
assert.equal(last().seller.attribution.decided, false);

// Check the codes: names come back, nothing is registered yet.
await panel.handler({ type: 'storeResolveCodes', partnerCode: '', instructorCode: 'I-ABCDE-FGHJK' });
await settle();
assert.deepEqual(last().attributionPreview, { partnerCode: '', instructorCode: 'I-ABCDE-FGHJK', partner: { name: '세바시' }, instructor: { name: '김강사', partner_name: '세바시' } });
assert.equal(calls.some((c) => c.path === '/attribution'), false);

// Publish: the choice is registered first, then the item. The publish fails once (Service hiccup).
const ATTR = { instructor_code: 'I-ABCDE-FGHJK', consent: { version: 'store-referral-2026-11-12', granted: true } };
await panel.handler({ type: 'storePublishQuest', title: '서류 제출 요청', summary: '안내 메일', price_krw: 5000, attribution: ATTR });
await settle();
const writes = () => calls.filter((c) => c.method !== 'GET' && c.path !== '/attribution/resolve').map((c) => c.path);
assert.deepEqual(writes(), ['/attribution', '/items']);
assert.deepEqual(calls.find((c) => c.path === '/attribution').body, ATTR, 'the consent goes with the codes');
assert.ok(last().error, 'the failed publish is shown');
// The retry publishes without registering a second time.
await panel.handler({ type: 'storePublishQuest', title: '서류 제출 요청', summary: '안내 메일', price_krw: 5000, attribution: ATTR });
await settle();
assert.deepEqual(writes(), ['/attribution', '/items', '/items']);
assert.equal(last().notice, '스토어에 올렸어요.');
assert.equal(last().attributionPreview, undefined);
console.log('PASS first publication registers the choice once, then publishes');

// #3763: the registration commits but its answer is lost. The retry gets attribution_already_set, reads the
// recorded choice back and goes on to publish instead of stopping at 「이미 정했어요」.
undecided = true;
await panel.handler({ type: 'storeLoad', tab: 'sell' });
await settle();
assert.equal(last().seller.attribution.decided, false);
const fetchBefore = globalThis.fetch;
let dropAnswer = true;
globalThis.fetch = async (url, init) => {
  const r = await fetchBefore(url, init);
  if (dropAnswer && new URL(url).pathname.endsWith('/attribution')) { dropAnswer = false; throw new TypeError('fetch failed'); }
  return r;
};
calls.length = 0;
await panel.handler({ type: 'storePublishQuest', title: '서류 제출 요청', summary: '안내 메일', price_krw: 5000, attribution: ATTR });
await settle();
assert.equal(undecided, false, 'the first try committed on the Service');
assert.deepEqual(writes(), ['/attribution']);
await panel.handler({ type: 'storePublishQuest', title: '서류 제출 요청', summary: '안내 메일', price_krw: 5000, attribution: ATTR });
await settle();
globalThis.fetch = fetchBefore;
assert.deepEqual(writes(), ['/attribution', '/attribution', '/items'], 'the retry publishes');
assert.equal(last().seller.attribution.decided, true);
assert.notEqual(last().error, '파트너·강사 코드는 이미 정했어요. 바꾸려면 운영팀에 문의해 주세요.');
console.log('PASS a lost registration answer does not block the publish');

// The payout account goes to the Service as typed and never into the panel state.
await panel.handler({ type: 'storeSavePayoutAccount', bankCode: '004', accountNumber: '123456789012', holderName: '홍길동' });
await settle();
const put = calls.find((c) => c.method === 'PUT');
assert.deepEqual([put.path, put.body], ['/seller/payout-account', { bank_code: '004', account_number: '123456789012', holder_name: '홍길동' }]);
assert.equal(last().notice, '지급 계좌를 저장했어요.');
assert.equal(/123456789012|홍길동/.test(JSON.stringify(panel.posted)), false, 'no posted state carries the account');
console.log('PASS payout account sent once, not kept in panel state');
// #3770: the verification opens the Service's page in the browser and waits for the Service's outcome.
sellerUnverified = true; // an unverified seller: tier none, cap 0
await panel.handler({ type: 'storeLoad', tab: 'sell' });
await settle();
assert.equal(last().seller.cap_krw, 0);
await panel.handler({ type: 'storeVerifyIdentity' });
await settle();
assert.equal(stubModule.env.opened.at(-1), 'https://service.test/v1/store/identity/verify?session=idv_' + 'd'.repeat(32));
assert.equal(last().identity.sessionId, 'idv_' + 'd'.repeat(32));
// The seller moves to another tab while waiting: the notice still names the new cap from a fresh seller view.
await panel.handler({ type: 'storeLoad', tab: 'browse' });
await new Promise((r) => setTimeout(r, 6600));
assert.equal(identityPolls, 2, 'polled until verified');
assert.equal(last().tab, 'browse', 'the tab the seller is on stays');
assert.equal(last().identity, undefined);
assert.match(last().notice, /^본인인증을 마쳤어요\. 이제 한 개당 최대 100,000원까지 올릴 수 있어요\.$/);
console.log('PASS identity verification opened, polled, reflected');

// hype-verify 1673a021: a double start opens the browser once; closing the panel stops waiting for good.
identityPolls = 0;
const before = stubModule.env.opened.length;
let slow = false;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => { if (slow && String(url).includes('/identity/idv_')) await new Promise((r) => setTimeout(r, 1500)); return realFetch(url, init); };
await Promise.all([panel.handler({ type: 'storeVerifyIdentity' }), panel.handler({ type: 'storeVerifyIdentity' })]);
await settle();
assert.equal(stubModule.env.opened.length - before, 1, 'one browser tab for a double start');
slow = true;
await new Promise((r) => setTimeout(r, 3200)); // a poll is now in flight
const disposed = panel.disposeHandler;
disposed();
const pollsAtClose = identityPolls;
await new Promise((r) => setTimeout(r, 7000));
assert.ok(identityPolls <= pollsAtClose + 1, `no polling after close (${identityPolls - pollsAtClose} more)`);
globalThis.fetch = realFetch;
console.log('PASS identity: one start at a time, no polling after the panel closes');

// #3795: a seller whose course does not sell, arriving from the quest completion card, gets no quest prefill notice.
courseBlocked = true;
stubModule.__panels.length = 0;
await stubModule.__commands.get('hypeproof-chat.skillStore.publishQuest')();
await settle();
const panel2 = stubModule.__panels[0];
await panel2.handler({ type: 'storeLoad' });
await settle();
const blockedState = panel2.posted.filter((m) => m.type === 'storeState').at(-1).state;
assert.equal(blockedState.seller.course_blocked, true);
assert.equal(blockedState.notice, undefined, 'no 「가격만 정하면 올릴 수 있어요」 next to the block');
assert.equal(blockedState.questDraft, undefined);
console.log('PASS course block: no quest prefill offered');

// A publish refused because the course stopped selling while the panel was open reloads into the block view:
// no stale form and no second, older message next to it.
await panel2.handler({ type: 'storePublish', draft: { title: '정리', summary: '요약', body: '지침', tools: [], price_krw: 0 } });
await settle();
const refused = panel2.posted.filter((m) => m.type === 'storeState').at(-1).state;
assert.equal(refused.seller.course_blocked, true);
assert.equal(refused.error, undefined);
assert.equal(refused.busy, false);
console.log('PASS course block: a refused publish shows the block view');

// #4636 Phase 1: 「.md로 내보내기」 asks the Service first, then saves only where the user picks.
{
  const win = stubModule.window, ws = stubModule.workspace;
  const lastState = () => panel2.posted.filter((m) => m.type === 'storeState').at(-1).state;
  // Cancelled save dialog: nothing written, nothing announced.
  win.saveAnswer = undefined;
  await panel2.handler({ type: 'storeExport', itemId: 'ski_free' });
  await settle();
  assert.equal(win.saveDialogs.length, 1);
  assert.equal(win.saveDialogs[0].defaultUri.path, '/work/교류 증명.md', 'the suggested name loses its folder part');
  assert.deepEqual(win.saveDialogs[0].filters, { Markdown: ['md'] });
  assert.equal(ws.written.length, 0);
  assert.equal(lastState().busy, false);
  assert.equal(lastState().notice, undefined);
  // Picked a file: exactly the Service's Markdown goes there.
  win.saveAnswer = { path: '/picked/my-skill.md' };
  await panel2.handler({ type: 'storeExport', itemId: 'ski_free' });
  await settle();
  assert.deepEqual(ws.written, [{ path: '/picked/my-skill.md', text: '---\ntitle: "교류 증명"\n---\n\n지침' }]);
  assert.equal(lastState().notice, '「my-skill.md」로 내보냈어요. 다른 AI 도구에서도 열어 쓸 수 있어요.');
  // Refused (paid): the Service's reason, no dialog, no file.
  const dialogs = win.saveDialogs.length;
  await panel2.handler({ type: 'storeExport', itemId: 'ski_paid' });
  await settle();
  assert.equal(win.saveDialogs.length, dialogs, 'no save dialog for a refused export');
  assert.equal(ws.written.length, 1);
  assert.equal(lastState().error, '유료 스킬은 .md로 내보낼 수 없어요.');
  assert.equal(lastState().busy, false);
  console.log('PASS export: Service first, then the picked file only; a refusal writes nothing');
}
rmSync(dir, { recursive: true, force: true });
