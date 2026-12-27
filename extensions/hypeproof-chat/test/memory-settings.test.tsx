// Drive 대화 메뉴 → 설정 → Studio가 기억하는 나, with the production host client and only HTTP/storage substituted.
import assert from 'node:assert/strict';
import { act as reactAct, createElement } from 'react';
import { click, mountPoint } from './fixtures/mini-dom.mjs';
import './fixtures/memory-bridge.mjs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { webcrypto } from 'node:crypto';
import { createRoot } from 'react-dom/client';
import { ChatPanel } from '../webview-ui/src/ChatPanel';
import { TaskWorkspaceFrame } from '../webview-ui/src/TaskWorkspace';
import type { ChatConfig } from '../src/protocol';
import { memoryHarness, memoryItem, serviceMemory, deferred, ID_A, ID_B, ID_C, ID_D, ITEM_PATH } from './fixtures/memory-service';
import type { MemoryCommand } from '../src/memoryClient';
for (const name of ['Node', 'Element']) (globalThis as any)[name] ??= (window as any)[name];
(globalThis as any).HTMLElement ??= (window as any).Element;
const act = reactAct as unknown as (fn: () => unknown) => Promise<void>;
const g = globalThis as unknown as { __posted: Array<Record<string, any>> };
type El = { tagName: string; localName: string; textContent: string; open?: boolean; disabled?: boolean;
  getAttribute(n: string): string | null; findAll(f: (e: El) => boolean): El[]; focus(): void };
const hostSays = (data: unknown) => act(() => window.dispatchEvent({ type: 'message', data, bubbles: false } as any));
const press = (el: El) => { assert.ok(el, 'reachable button'); return act(() => { el.focus(); click(el as never); }); };
const tests: Array<[string, () => Promise<void>]> = [];
const test = (name: string, fn: () => Promise<void>) => tests.push([name, fn]);
const noop = () => {};
const PROPS = {
  streaming: false, streamingId: null, error: null, errorRequestId: null, errorRunbookUrl: null, canRetryLast: false,
  pageNotice: null, aiNotice: null, stopNotice: null, openWorldId: null, publish: null, incomingImage: null,
  onSend: noop, onRetry: noop, onRetryLast: noop, onDismissError: noop, onCancel: noop, onClear: noop,
  onSetToken: noop, onSettings: noop, onRunCode: noop, onNamingRitual: noop, onSaveCoach: noop,
  onReportProblem: noop, onInstallUpdate: noop, onDismissUpdate: noop, onPublish: noop,
};
const UX = {
  coach: { naming_mode: "fixed" as const, fallback_name: "HypeProof", naming_prompt_md: "", personality_prompt_md: "" },
  suggestions: { initial: [], follow_up: [] },
  hints: { short_input: { enabled: false, min_chars: 0, message_md: "" }, roll_input_button: { enabled: false, label: "", probe_md: "" } },
  retry_button: { enabled: false, show_counter: false },
};
const TASKS = { scope: "s", revision: 1, activeTaskId: "t1", tasks: [{ id: "t1", title: "첫 작업", createdAt: 1, updatedAt: 1, messageCount: 0 }], sourceSelection: null };
const PERSONAL = {
  model: "claude-sonnet-5", hasToken: true, proxyUrl: "http://localhost:8787",
  coach: { name: "HypeProof", personality: "", configured: true },
  profile: { profile_id: "p", activity_kind: "personal", observation: null, lesson: null, rehearsal: null, welcome: { greeting_md: "안녕하세요" }, model_selection: null, ux: UX, input: { image_paste: true } },
  activity: { id: "p1", name: "내 작업", kind: "personal", workspace: "/synthetic/p", verified: true },
  accountSignedIn: true, taskWorkspace: TASKS, access: { status: "unknown" },
} as unknown as ChatConfig;

async function openSettings(h = memoryHarness(), signedIn = true, dispatch?: (message: MemoryCommand) => Promise<void>) {
  g.__posted.length = 0;
  const host = mountPoint() as unknown as El;
  const root = createRoot(host as unknown as HTMLElement);
  await act(() => root.render(createElement(TaskWorkspaceFrame, { view: TASKS as never, messages: [], busy: false, error: null, onDismissError: noop },
    createElement(ChatPanel as never, { ...PROPS, onEditResend: () => true, config: { ...PERSONAL, accountSignedIn: signedIn }, instructor: false, messages: [] }))));
  const buttons = (label: string) => host.findAll(e => e.tagName === 'BUTTON' && e.textContent.trim() === label);
  assert.equal(g.__posted.filter(m => m.type === 'memoryRecall').length, 0, 'closed settings do not read memory');
  await press(host.findAll(e => e.getAttribute('aria-label') === '대화 메뉴')[0]);
  await press(host.findAll(e => e.getAttribute('role') === 'menuitem' && e.textContent.trim() === '설정')[0]);
  assert.ok(host.findAll(e => (e.getAttribute('class') ?? '').split(/\s+/).includes('hps-preferences'))[0]?.open);
  const posted = (action?: string) => g.__posted.filter(m => m.type === 'memoryRecall' && (!action || m.action === action)) as MemoryCommand[];
  const serve = async (message = posted().at(-1)!) => {
    assert.ok(message, 'screen sends a memory request');
    if (dispatch) { await dispatch(message); return; }
    const reply = await h.client.handle(message);
    await hostSays({ type: 'memoryRecallState', requestId: message.requestId, action: message.action, reply });
    return reply;
  };
  const section = () => host.findAll(e => e.getAttribute('aria-labelledby') === 'hps-memory-recall-entry')[0];
  const text = () => section()?.textContent ?? '';
  const button = (label: string) => section()?.findAll(e => e.tagName === 'BUTTON' && e.textContent.trim() === label)[0];
  const open = async () => { await press(buttons('Studio가 기억하는 나')[0]); };
  return { h, host, posted, serve, open, text, button, buttons, section,
    accountChanged: () => h.client.accountChanged(hostSays),
    unmount: () => act(() => root.unmount()) };
}
const SINGLE = '지웠어요. 이 내용은 질문에 다시 쓰지 않아요';
const ALL = '계정에 저장된 기억을 모두 지웠어요. 방금 나눈 대화는 조금 뒤 남을 수 있어요';
const PAUSED = '계정에 저장하는 기억을 멈췄어요. 방금 나눈 대화는 조금 뒤 남을 수 있어요';
const SCOPE = '계정에 저장된 기억이에요. 이 컴퓨터에 저장된 작업 기억은 여기서 바뀌지 않아요';

test('test_tc_1194_settings_separates_own_words_interpretation_and_rejects_invalid_lists', async () => {
  for (const state of ['paused', 'on', 'none']) {
    const c = await openSettings(memoryHarness(serviceMemory(state)));
    try {
      await c.serve(); await c.open();
      for (const word of [SCOPE, '내가 한 말', '그림을 좋아해요', '색칠이 즐거워요', 'Studio의 해석', '시각 표현을 선호함']) assert.ok(c.text().includes(word), word);
      assert.ok(c.button(state === 'paused' ? '다시 기억하기' : '기억 멈추기'));
      const dl = c.host.findAll(e => e.tagName === 'DL')[0];
      assert.ok(dl);
      assert.deepEqual(dl.findAll(e => e.tagName === 'DT').map(e => e.textContent), ['내가 한 말', 'Studio의 해석']);
      assert.deepEqual(dl.findAll(e => e.tagName === 'DD').map(e => e.textContent), ['그림을 좋아해요색칠이 즐거워요', '시각 표현을 선호함']);
    } finally { await c.unmount(); }
  }
  for (const bad of [{ items: {} }, { state: 'unknown' }]) {
    const h = memoryHarness(); h.world.getBody = { ...serviceMemory(), ...bad };
    const c = await openSettings(h);
    try {
      await c.serve(); await c.open();
      assert.match(c.text(), /불러오지 못/); assert.ok(c.button('다시 시도'));
      assert.ok(!c.button('기억 멈추기')); assert.ok(!c.text().includes('아직 저장된 기억이 없어요'));
      h.world.getBody = undefined;
      await press(c.button('다시 시도')!); await c.serve();
      assert.ok(c.text().includes('그림을 좋아해요'));
    } finally { await c.unmount(); }
  }
});

test('test_tc_1194_an_item_with_a_null_title_is_listed_without_a_title', async () => {
  const nulled = { ...memoryItem(ID_B), title: null, kind: null, key: null, status: null, updated_at: null, own_words: ['제목 없는 말'] };
  const c = await openSettings(memoryHarness(serviceMemory('on', [memoryItem(), nulled])));
  try {
    await c.serve(); await c.open();
    assert.doesNotMatch(c.text(), /불러오지 못/);
    assert.ok(c.text().includes('그림 취향')); assert.ok(c.text().includes('제목 없는 말'));
    assert.ok(!c.text().includes('null') && !c.text().includes('undefined'));
    assert.equal(c.host.findAll(e => e.tagName === 'BUTTON' && e.textContent.trim() === '이 기억 지우기').length, 2);
    assert.ok(c.button('기억 멈추기'));
  } finally { await c.unmount(); }
});

test('test_tc_1195_single_delete_keeps_item_until_success_and_keeps_it_after_failure', async () => {
  const c = await openSettings();
  try {
    await c.serve(); await c.open();
    await press(c.button('이 기억 지우기')!);
    assert.equal(c.posted('delete').length, 1); assert.ok(c.text().includes('그림을 좋아해요')); assert.ok(!c.text().includes(SINGLE));
    await press(c.button('이 기억 지우기')!); assert.equal(c.posted('delete').length, 1);
    c.h.world.failMutation = 1; await c.serve();
    assert.match(c.text(), /지우지 못/); assert.ok(c.text().includes('그림을 좋아해요')); assert.ok(!c.text().includes(SINGLE));
    c.h.world.failMutation = 0;
    await press(c.button('이 기억 지우기')!); await c.serve();
    assert.ok(c.text().includes(SINGLE));
    assert.equal(c.host.findAll(e => e.tagName === 'BUTTON' && e.textContent.trim() === '이 기억 지우기').length, 1);
    assert.deepEqual(c.h.calls.filter(call => call.method === 'DELETE'), [
      { method: 'DELETE', path: ITEM_PATH + ID_A }, { method: 'DELETE', path: ITEM_PATH + ID_A }]);
  } finally { await c.unmount(); }
});

test('test_tc_1195_a_delete_sent_to_any_other_route_is_a_404_and_the_item_stays', async () => {
  const c = await openSettings();
  try {
    await c.serve(); await c.open();
    await press(c.button('이 기억 지우기')!);
    const message = c.posted('delete').at(-1)!;
    assert.equal(message.id, ID_A);
    // The screen's request, answered by the fake Service, must hit the Service's item route and succeed.
    await c.serve(message);
    assert.equal(c.h.calls.at(-1)?.path, `/v1/me/memory/items/${ID_A}`);
    assert.ok(c.text().includes(SINGLE));
    // The same request against the old route answers 404 in the fake Service.
    const before = c.h.calls.length;
    const wrong = await fetchLike(c.h, `/v1/me/memory/${ID_B}`);
    assert.equal(wrong, 404); assert.equal(c.h.calls.length, before + 1);
    assert.deepEqual(c.h.world.response.items.map((i: { id: string }) => i.id), [ID_B], 'the 404 deleted nothing');
  } finally { await c.unmount(); }
});
// Call the fake Service through the session the way a mistaken client would.
async function fetchLike(h: ReturnType<typeof memoryHarness>, path: string): Promise<number> {
  try { await (h.accounts as any).call(path.replace('/v1', ''), undefined, 'token', undefined, 'DELETE'); return 200; }
  catch (error) { return (error as { code?: string }).code === 'not_found' ? 404 : 0; }
}

test('test_tc_1196_confirmed_delete_all_recovers_real_list_and_state_at_each_failure', async () => {
  for (const state of ['paused', 'on', 'none']) {
    for (let failure = 0; failure <= (state === 'paused' ? 2 : 3); failure++) {
      const c = await openSettings(memoryHarness(serviceMemory(state)));
      try {
        await c.serve(); await c.open();
        await press(c.button('기억 모두 지우기')!);
        assert.equal(c.posted('deleteAll').length, 0);
        await press(c.button('취소')!); assert.equal(c.posted('deleteAll').length, 0);
        assert.ok(c.text().includes('그림을 좋아해요'));
        await press(c.button('기억 모두 지우기')!); await press(c.button('모두 지우기 확인')!);
        assert.equal(c.posted('deleteAll').length, 1); assert.ok(!c.text().includes(ALL));
        c.h.world.failMutation = failure; await c.serve();
        assert.equal(c.text().includes(ALL), failure === 0);
        const paused = failure ? state === 'paused' || failure > 1 : state === 'paused';
        assert.ok(c.button(paused ? '다시 기억하기' : '기억 멈추기'));
        if (paused) assert.match(c.text(), /기억이 멈춰 있어요/);
        if (failure) assert.match(c.text(), /지우지 못/);
        if (!failure || failure === 3) {
          assert.ok(!c.text().includes('그림을 좋아해요')); assert.match(c.text(), /아직 저장된 기억이 없어요/);
        } else assert.ok(c.text().includes('그림을 좋아해요'));
        if (failure === 3) {
          await press(c.button('다시 기억하기')!); await c.serve();
          assert.ok(c.button('기억 멈추기')); assert.ok(!c.text().includes(ALL));
        }
      } finally { await c.unmount(); }
    }
  }
});

test('test_tc_g218_delete_all_keeps_a_memory_paused_on_another_device_paused_and_resumes_one_resumed_there', async () => {
  for (const [loaded, now] of [['on', 'paused'], ['paused', 'on']] as const) {
    const c = await openSettings(memoryHarness(serviceMemory(loaded)));
    try {
      await c.serve(); await c.open();
      assert.ok(c.button(loaded === 'paused' ? '다시 기억하기' : '기억 멈추기'));
      c.h.world.response.state = now; // the other device changes it after this list loaded
      await press(c.button('기억 모두 지우기')!); await press(c.button('모두 지우기 확인')!); await c.serve();
      assert.ok(!c.text().includes('그림을 좋아해요')); assert.match(c.text(), /아직 저장된 기억이 없어요/);
      assert.ok(c.text().includes(ALL));
      const puts = c.h.calls.filter(call => call.method === 'PUT').map(call => call.body);
      if (now === 'paused') {
        assert.deepEqual(puts, [{ enabled: false }], 'the paused memory is not turned back on');
        assert.match(c.text(), /계정 기억이 멈춰 있어요/); assert.ok(c.button('다시 기억하기'));
        assert.ok(!c.button('기억 멈추기'));
        assert.equal(c.h.world.response.state, 'paused');
      } else {
        assert.deepEqual(puts, [{ enabled: false }, { enabled: true }]);
        assert.match(c.text(), /계정 기억이 켜져 있어요/); assert.ok(c.button('기억 멈추기'));
        assert.ok(!c.button('다시 기억하기'));
        assert.equal(c.h.world.response.state, 'on');
      }
    } finally { await c.unmount(); }
  }
});

test('test_tc_g218_delete_all_with_a_failed_fresh_read_sends_no_write_and_keeps_the_list', async () => {
  const c = await openSettings();
  try {
    await c.serve(); await c.open();
    c.h.world.offline = true;
    await press(c.button('기억 모두 지우기')!); await press(c.button('모두 지우기 확인')!); await c.serve();
    assert.ok(c.text().includes('기억을 모두 지우지 못했어요. 목록과 멈춤 상태를 다시 확인해 주세요.'));
    assert.ok(c.button('다시 시도')); assert.ok(!c.text().includes(ALL));
    assert.deepEqual(c.h.calls.filter(call => call.method !== 'GET'), []);
    assert.equal(c.h.world.response.items.length, 2);
  } finally { await c.unmount(); }
});

// TC-1301
test('test_tc_1301_a_failed_fresh_read_keeps_showing_the_existing_items_with_the_error', async () => {
  const c = await openSettings();
  try {
    await c.serve(); await c.open();
    assert.ok(c.text().includes('그림을 좋아해요'));
    c.h.world.offline = true;
    await press(c.button('기억 모두 지우기')!); await press(c.button('모두 지우기 확인')!); await c.serve();
    assert.ok(c.text().includes('기억을 모두 지우지 못했어요. 목록과 멈춤 상태를 다시 확인해 주세요.'));
    assert.ok(c.text().includes('그림을 좋아해요'), 'the list is not emptied');
    assert.ok(!c.text().includes('아직 저장된 기억이 없어요'));
    assert.ok(c.button('다시 시도'));
    assert.deepEqual(c.h.calls.filter(call => call.method !== 'GET'), []);
  } finally { await c.unmount(); }
});

test('test_tc_1197_account_change_clears_list_confirmation_and_ignores_old_answers', async () => {
  const c = await openSettings();
  try {
    await c.serve(); await c.open();
    await press(c.button('기억 모두 지우기')!);
    const before = c.posted('load').length;
    c.h.switchAccount('session-b');
    c.h.world.response = serviceMemory('paused', [{ ...memoryItem(ID_B), own_words: ['합성 B의 말'] }]);
    await c.accountChanged();
    assert.ok(!c.text().includes('그림을 좋아해요')); assert.ok(!c.button('모두 지우기 확인'));
    assert.equal(c.posted('load').length, before + 1);
    await c.serve(); assert.ok(c.text().includes('합성 B의 말'));
    const hold = deferred(); c.h.world.beforeReply = () => hold.promise;
    await press(c.button('다시 기억하기')!);
    const old = c.posted().at(-1)!; const pending = c.h.client.handle(old);
    await new Promise(resolve => setImmediate(resolve));
    c.h.switchAccount('session-c'); c.h.world.beforeReply = undefined;
    c.h.world.response = serviceMemory('on', [{ ...memoryItem(ID_C), own_words: ['합성 C의 말'] }]);
    await c.accountChanged(); await c.serve();
    hold.resolve(); const reply = await pending;
    await hostSays({ type: 'memoryRecallState', requestId: old.requestId, action: old.action, reply });
    assert.ok(c.text().includes('합성 C의 말')); assert.ok(!c.text().includes('합성 B의 말'));
    await press(c.button('기억 모두 지우기')!);
    assert.ok(c.button('모두 지우기 확인'));
    const loads = c.posted('load').length;
    c.h.switchAccount(); await c.accountChanged();
    assert.equal(c.buttons('Studio가 기억하는 나').length, 0);
    assert.equal(c.posted('load').length, loads, 'logout does not reread');
    assert.ok(!c.button('모두 지우기 확인'));
  } finally { await c.unmount(); }
});

test('test_tc_1198_signed_out_network_retry_and_pause_resume_copy_match_actions', async () => {
  const h = memoryHarness(); h.switchAccount();
  const signedOut = await openSettings(h, false);
  try {
    assert.equal(signedOut.buttons('Studio가 기억하는 나').length, 0);
    assert.equal(signedOut.posted().length, 0);
  } finally { await signedOut.unmount(); }
  // A stale signed-in config must also disappear when the host finds no session.
  const out = await openSettings(h);
  try {
    await out.serve(); assert.equal(out.buttons('Studio가 기억하는 나').length, 0);
    assert.equal(out.button('다시 시도'), undefined); assert.deepEqual(h.calls, []);
  } finally { await out.unmount(); }
  const c = await openSettings();
  try {
    c.h.world.offline = true; await c.serve(); await c.open();
    assert.match(c.text(), /불러오지 못/); assert.ok(c.button('다시 시도'));
    c.h.world.offline = false; await press(c.button('다시 시도')!); await c.serve();
    assert.ok(c.text().includes(SCOPE));
    await press(c.button('기억 멈추기')!); assert.equal(c.posted('pause').length, 1);
    assert.ok(!c.text().includes(PAUSED)); await c.serve();
    assert.ok(c.text().includes(PAUSED)); assert.match(c.text(), /기억이 멈춰 있어요/);
    await press(c.button('다시 기억하기')!); assert.equal(c.posted('resume').length, 1); await c.serve();
    assert.ok(c.button('기억 멈추기')); assert.ok(!c.button('다시 기억하기'));
    assert.deepEqual(c.h.calls.filter(r => r.method === 'PUT').map(r => r.body), [{ enabled: false }, { enabled: true }]);
  } finally { await c.unmount(); }
});

test('test_tc_1230_a_revoked_session_removes_the_section_and_repeats_nothing', async () => {
  const c = await openSettings();
  try {
    await c.serve(); await c.open();
    c.h.world.unauthorized = 1;
    const calls = c.h.calls.length;
    await press(c.button('기억 멈추기')!); await c.serve();
    assert.equal(c.h.calls.length, calls + 1, 'the 401 is not repeated');
    assert.equal(c.h.storedSession(), undefined);
    // The host tells the screen the login is gone; no section and no retry button remain.
    await c.accountChanged();
    assert.equal(c.buttons('Studio가 기억하는 나').length, 0);
    assert.equal(c.button('다시 시도'), undefined);
    assert.ok(!c.text().includes('그림을 좋아해요'));
  } finally { await c.unmount(); }
});

let providerPrototypePromise: Promise<any> | undefined;
function providerPrototype(): Promise<any> {
  return providerPrototypePromise ??= (async () => {
    const require = createRequire(process.cwd() + '/package.json');
    const { build } = require('esbuild');
    const vscode = {
      workspace: { getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }) },
      window: { createOutputChannel: () => ({ appendLine() {} }) },
      commands: { executeCommand: async () => {} },
    };
    const bundle = await build({ stdin: { contents: "export {ChatPanelProvider} from './src/chatPanelProvider';", resolveDir: process.cwd(), loader: 'ts' },
      bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false, logLevel: 'silent' });
    const mod: any = { exports: {} };
    vm.runInNewContext(bundle.outputFiles[0].text, { module: mod, exports: mod.exports,
      require: (id: string) => id === 'vscode' ? vscode : require(id), console, Buffer, process, URL, TextEncoder, TextDecoder,
      AbortSignal, crypto: webcrypto, structuredClone, setTimeout, clearTimeout, setInterval, clearInterval, performance });
    return mod.exports.ChatPanelProvider.prototype;
  })();
}

test('test_tc_1200_real_host_routes_account_memory_without_local_stores_traces_or_persistence', async () => {
  const h = memoryHarness();
  const host = Object.create(await providerPrototype());
  const sideEffects: string[] = [];
  const deny = (name: string) => () => { sideEffects.push(name); throw Error('Unexpected local access'); };
  const source = { postMessage: async (message: unknown) => { await hostSays(message); return true; } };
  Object.assign(host, { accountMemory: h.client, reflectionAccounts: h.accounts,
    currentTaskStore: deny('task store'), perfTraceObserver: deny('trace'),
    context: new Proxy({}, { get: deny('local context') }),
    folderConsentRequest: { invalidateIfScopeChanged: deny('local memory consent') },
    view: { webview: source }, editorChat: { webview: { postMessage: async () => true } },
  });
  const c = await openSettings(h, true, message => host.handleMessage(message, source));
  try {
    await c.serve(); await c.open(); assert.ok(c.text().includes('그림을 좋아해요'));
    for (const label of ['기억 멈추기', '다시 기억하기', '이 기억 지우기']) {
      await press(c.button(label)!); await c.serve();
    }
    await press(c.button('기억 모두 지우기')!); await press(c.button('모두 지우기 확인')!); await c.serve();
    assert.ok(c.text().includes(ALL));
    h.world.offline = true;
    await press(c.button('기억 멈추기')!); await c.serve();
    assert.match(c.text(), /바꾸지 못/);
    await press(c.button('다시 시도')!); await c.serve();
    assert.match(c.text(), /불러오지 못/);
    assert.ok(!c.text().includes('시각 표현을 선호함'));
    // Actual provider delivery broadcasts resets without reading an activity or invoking its trace observer.
    await host.post({ type: 'memoryRecallReset', signedIn: false });
    assert.equal(c.buttons('Studio가 기억하는 나').length, 0);
    assert.deepEqual(sideEffects, []); assert.deepEqual(h.writes, []);
    const persisted = JSON.stringify((globalThis as any).__memoryPersisted);
    for (const word of [...memoryItem().own_words, memoryItem().interpretation]) assert.ok(!persisted.includes(word));
  } finally { await c.unmount(); }
});

// Use the provider's production subscription and message/reply routes. Only the VS Code
// storage, webview delivery and HTTP boundary are substituted; no reset callback is invented.
async function openHostSettings(h = memoryHarness()) {
  const host = Object.create(await providerPrototype());
  const subscriptions: Array<{ dispose(): void }> = [];
  const delivered = new Set<string>();
  const resets: unknown[] = [];
  let delivery = Promise.resolve();
  const source = { postMessage: async (message: any) => {
    if (message.type === 'memoryRecallReset') resets.push(message);
    delivery = delivery.then(() => hostSays(message));
    await delivery; return true;
  } };
  const context = { secrets: h.secrets, subscriptions };
  Object.assign(host, { context, reflectionAccounts: h.accounts, view: { webview: source } });
  host.registerSecretChanges(context);
  const c = await openSettings(h, true, async message => {
    delivered.add(message.requestId);
    await host.handleMessage(message, source);
  });
  return { ...c, resets,
    flushLoads: async () => {
      // A regressed reset may schedule GET before the held mutation completes. Deliver it
      // through the real handler so its stale server snapshot cannot conceal a lost result.
      for (let turn = 0; turn < 4; turn++) {
        await new Promise(resolve => setImmediate(resolve));
        await delivery;
        for (const message of c.posted('load')) {
          if (!delivered.has(message.requestId)) await c.serve(message);
        }
      }
    },
    unmount: async () => { for (const sub of subscriptions) sub.dispose(); await c.unmount(); },
  };
}

type HostSettings = Awaited<ReturnType<typeof openHostSettings>>;
const DELETE_ALL_STEPS = [
  { method: 'PUT', path: '/v1/me/memory/settings', body: { enabled: false } },
  { method: 'DELETE', path: '/v1/me/memory', body: { pause: true } },
  { method: 'PUT', path: '/v1/me/memory/settings', body: { enabled: true } },
];

async function refreshedAction(action: 'delete' | 'deleteAll' | 'pause' | 'resume', step: number,
  fail: boolean, verify: (c: HostSettings) => Promise<void> | void) {
  const h = memoryHarness(serviceMemory(action === 'resume' ? 'paused' : 'on', [
    memoryItem(), { ...memoryItem(ID_B), own_words: ['다른 합성 기억'] },
  ]));
  const c = await openHostSettings(h);
  const entered = deferred(), release = deferred();
  let pending: Promise<unknown> | undefined;
  try {
    await c.serve(); await c.open();
    assert.ok(c.text().includes('그림을 좋아해요'));
    h.world.failMutation = fail ? step : 0;
    h.world.beforeReply = async call => {
      if (call.method !== 'GET' && h.world.mutations === step - 1) h.advanceToRefresh();
    };
    h.world.beforeMutation = async () => {
      if (h.world.mutations + 1 === step) { entered.resolve(); await release.promise; }
    };
    if (step === 1) h.advanceToRefresh();
    if (action === 'deleteAll') {
      await press(c.button('기억 모두 지우기')!);
      await press(c.button('모두 지우기 확인')!);
    } else await press(c.button(action === 'delete' ? '이 기억 지우기' : action === 'pause' ? '기억 멈추기' : '다시 기억하기')!);
    assert.equal(c.posted(action).length, 1);
    pending = c.serve();
    await Promise.race([entered.promise, pending.then(() => { throw Error('Mutation ended before the requested refresh step'); })]);
    await c.flushLoads();
    assert.equal(h.refreshes(), 1, 'AccountSession performed the real refresh at the chosen step');
    assert.equal(h.notifications(), 1, 'refresh save emitted the shared storage event before the mutation reply');
    assert.ok(!c.text().includes(SINGLE) && !c.text().includes(ALL) && !c.text().includes(PAUSED));
    release.resolve(); await pending; await c.flushLoads();
    await verify(c);
    assert.deepEqual(c.resets, [], 'same login must not abandon the in-flight request or its confirmation');
    assert.equal(c.posted('load').length, 1, 'refresh alone must not schedule a competing load');
    if (action === 'deleteAll' && step === 2 && !fail) {
      await press(c.host.findAll(e => e.getAttribute('aria-label') === '대화 설정 닫기')[0]);
      await press(c.host.findAll(e => e.getAttribute('aria-label') === '대화 메뉴')[0]);
      await press(c.host.findAll(e => e.getAttribute('role') === 'menuitem' && e.textContent.trim() === '설정')[0]);
      await c.serve(); await c.open();
      assert.equal(c.posted('load').length, 2);
      assert.match(c.text(), /아직 저장된 기억이 없어요/);
      assert.match(c.text(), /계정 기억이 켜져 있어요/);
      assert.ok(c.button('기억 멈추기'));
      assert.equal(h.world.response.state, 'on');
    }
    if (fail) {
      const mutations = h.world.mutations;
      await press(c.button('다시 시도')!); await c.serve();
      assert.equal(c.posted().at(-1)?.action, 'load');
      assert.equal(h.world.mutations, mutations, 'retry only reads the actual server state');
      assert.ok(!c.text().includes('못했어요'));
      assert.ok(c.button(h.world.response.state === 'paused' ? '다시 기억하기' : '기억 멈추기'));
      assert.equal(c.text().includes('그림을 좋아해요'), h.world.response.items.length > 0);
    }
  } finally { release.resolve(); try { await pending; } finally { await c.unmount(); } }
}

// Scenario review:47337:REQ-1148:1
test('test_tc_1195_refresh_during_single_delete_preserves_success', async () => {
  await refreshedAction('delete', 1, false, c => {
    assert.ok(!c.text().includes('그림을 좋아해요'));
    assert.ok(c.text().includes('다른 합성 기억'));
    assert.ok(c.text().includes(SINGLE));
    assert.deepEqual(c.h.calls.filter(call => call.method !== 'GET'), [{ method: 'DELETE', path: ITEM_PATH + ID_A }]);
  });
});

// Scenario review:47337:REQ-1148:2
test('test_tc_1195_refresh_during_single_delete_preserves_error', async () => {
  await refreshedAction('delete', 1, true, c => {
    assert.ok(c.text().includes('그림을 좋아해요'));
    assert.ok(c.text().includes('다른 합성 기억'));
    assert.match(c.text(), /이 기억을 지우지 못했어요/);
    assert.ok(c.button('다시 시도'));
    assert.ok(!c.text().includes(SINGLE));
  });
});

const completed = (c: HostSettings) => {
  assert.deepEqual(c.h.calls.slice(1), [{ method: 'GET', path: '/v1/me/memory' }, ...DELETE_ALL_STEPS]);
  assert.equal(c.h.world.response.state, 'on');
  assert.equal(c.h.world.response.items.length, 0);
  assert.match(c.text(), /아직 저장된 기억이 없어요/);
  assert.match(c.text(), /계정 기억이 켜져 있어요/);
  assert.ok(c.button('기억 멈추기'));
  assert.ok(!c.button('다시 기억하기'));
  assert.ok(c.text().includes(ALL));
};
// Scenario review:47337:REQ-1149:1
test('test_tc_1196_refresh_at_delete_all_step_1_preserves_completion', async () => { await refreshedAction('deleteAll', 1, false, completed); });
// Scenario review:47337:REQ-1149:2
test('test_tc_1196_refresh_at_delete_all_step_2_preserves_completion', async () => { await refreshedAction('deleteAll', 2, false, completed); });
// Scenario review:47337:REQ-1149:3
test('test_tc_1196_refresh_at_delete_all_step_3_preserves_completion', async () => { await refreshedAction('deleteAll', 3, false, completed); });

// Scenario review:47337:REQ-1149:4
test('test_tc_1196_refresh_at_delete_all_step_1_preserves_failure_recovery', async () => {
  await refreshedAction('deleteAll', 1, true, c => {
    assert.deepEqual(c.h.calls.slice(1), [{ method: 'GET', path: '/v1/me/memory' }, ...DELETE_ALL_STEPS.slice(0, 1), { method: 'GET', path: '/v1/me/memory' }]);
    assert.equal(c.h.world.response.state, 'on');
    assert.ok(c.text().includes('그림을 좋아해요'));
    assert.match(c.text(), /계정 기억이 켜져 있어요/);
    assert.ok(c.button('기억 멈추기'));
    assert.match(c.text(), /기억을 모두 지우지 못했어요/);
    assert.ok(c.button('다시 시도'));
    assert.ok(!c.text().includes(ALL));
  });
});

// Scenario review:47337:REQ-1149:5
test('test_tc_1196_refresh_at_delete_all_step_2_preserves_failure_recovery', async () => {
  await refreshedAction('deleteAll', 2, true, c => {
    assert.deepEqual(c.h.calls.slice(1), [{ method: 'GET', path: '/v1/me/memory' }, ...DELETE_ALL_STEPS.slice(0, 2), { method: 'GET', path: '/v1/me/memory' }]);
    assert.equal(c.h.world.response.state, 'paused');
    assert.ok(c.text().includes('그림을 좋아해요'));
    assert.match(c.text(), /계정 기억이 멈춰 있어요/);
    assert.ok(c.button('다시 기억하기'));
    assert.match(c.text(), /기억을 모두 지우지 못했어요/);
    assert.ok(c.button('다시 시도'));
    assert.ok(!c.text().includes(ALL));
  });
});

// Scenario review:47337:REQ-1149:6
test('test_tc_1196_refresh_at_delete_all_step_3_preserves_failure_recovery', async () => {
  await refreshedAction('deleteAll', 3, true, c => {
    assert.deepEqual(c.h.calls.slice(1), [{ method: 'GET', path: '/v1/me/memory' }, ...DELETE_ALL_STEPS.slice(0, 3), { method: 'GET', path: '/v1/me/memory' }]);
    assert.equal(c.h.world.response.state, 'paused');
    assert.match(c.text(), /아직 저장된 기억이 없어요/);
    assert.match(c.text(), /계정 기억이 멈춰 있어요/);
    assert.ok(c.button('다시 기억하기'));
    assert.match(c.text(), /기억을 모두 지우지 못했어요/);
    assert.ok(c.button('다시 시도'));
    assert.ok(!c.text().includes(ALL));
  });
});

// Scenario review:47337:REQ-1151:1
test('test_tc_1198_refresh_during_pause_preserves_confirmed_state', async () => {
  await refreshedAction('pause', 1, false, c => {
    assert.deepEqual(c.h.calls.filter(call => call.method !== 'GET'), [{ method: 'PUT', path: '/v1/me/memory/settings', body: { enabled: false } }]);
    assert.equal(c.h.world.response.state, 'paused');
    assert.match(c.text(), /계정 기억이 멈춰 있어요/);
    assert.ok(c.button('다시 기억하기'));
    assert.ok(!c.button('기억 멈추기'));
    assert.ok(c.text().includes(PAUSED));
  });
});

// Scenario review:47337:REQ-1151:2
test('test_tc_1198_refresh_during_resume_preserves_confirmed_state', async () => {
  await refreshedAction('resume', 1, false, c => {
    assert.deepEqual(c.h.calls.filter(call => call.method !== 'GET'), [{ method: 'PUT', path: '/v1/me/memory/settings', body: { enabled: true } }]);
    assert.equal(c.h.world.response.state, 'on');
    assert.match(c.text(), /계정 기억이 켜져 있어요/);
    assert.ok(c.button('기억 멈추기'));
    assert.ok(!c.button('다시 기억하기'));
    assert.ok(c.text().includes('계정에 다시 기억해요'));
  });
});

// Scenario review:47337:REQ-1151:3
test('test_tc_1198_refresh_during_pause_preserves_error', async () => {
  await refreshedAction('pause', 1, true, c => {
    assert.deepEqual(c.h.calls.filter(call => call.method !== 'GET'), [{ method: 'PUT', path: '/v1/me/memory/settings', body: { enabled: false } }]);
    assert.equal(c.h.world.response.state, 'on');
    assert.match(c.text(), /계정 기억이 켜져 있어요/);
    assert.ok(c.button('기억 멈추기'));
    assert.ok(!c.button('다시 기억하기'));
    assert.match(c.text(), /기억 설정을 바꾸지 못했어요/);
    assert.ok(c.button('다시 시도'));
    assert.ok(!c.text().includes(PAUSED) && !c.text().includes('계정에 다시 기억해요'));
  });
});

// Scenario review:47337:REQ-1151:4
test('test_tc_1198_refresh_during_resume_preserves_error', async () => {
  await refreshedAction('resume', 1, true, c => {
    assert.deepEqual(c.h.calls.filter(call => call.method !== 'GET'), [{ method: 'PUT', path: '/v1/me/memory/settings', body: { enabled: true } }]);
    assert.equal(c.h.world.response.state, 'paused');
    assert.match(c.text(), /계정 기억이 멈춰 있어요/);
    assert.ok(c.button('다시 기억하기'));
    assert.ok(!c.button('기억 멈추기'));
    assert.match(c.text(), /기억 설정을 바꾸지 못했어요/);
    assert.ok(c.button('다시 시도'));
    assert.ok(!c.text().includes(PAUSED) && !c.text().includes('계정에 다시 기억해요'));
  });
});

test('test_tc_1197_real_storage_replacement_resets_confirmation_and_discards_late_reply', async () => {
  const h = memoryHarness();
  const c = await openHostSettings(h);
  const entered = deferred(), release = deferred();
  let pending: Promise<unknown> | undefined;
  try {
    await c.serve(); await c.open();
    await press(c.button('기억 모두 지우기')!);
    h.world.response = serviceMemory('paused', [{ ...memoryItem(ID_B), own_words: ['합성 B의 말'] }]);
    h.switchAccount('session-b', true); await c.flushLoads();
    assert.ok(!c.button('모두 지우기 확인'));
    assert.ok(!c.text().includes('그림을 좋아해요'));
    assert.ok(c.text().includes('합성 B의 말'));
    assert.ok(c.button('다시 기억하기'));
    assert.equal(c.posted('load').length, 2);
    h.world.beforeReply = async call => {
      if (call.method === 'PUT') { entered.resolve(); await release.promise; }
    };
    await press(c.button('다시 기억하기')!); pending = c.serve();
    await entered.promise;
    h.world.response = serviceMemory('paused', [{ ...memoryItem(ID_C), own_words: ['합성 C의 말'] }]);
    h.switchAccount('session-c', true); await c.flushLoads();
    assert.ok(c.text().includes('합성 C의 말'));
    release.resolve(); await pending;
    assert.ok(c.text().includes('합성 C의 말'));
    assert.ok(!c.text().includes('합성 B의 말'));
    assert.ok(c.button('다시 기억하기'));
    assert.ok(!c.text().includes('계정에 다시 기억해요'));
    await press(c.button('기억 모두 지우기')!);
    const loads = c.posted('load').length;
    h.switchAccount(undefined, true); await c.flushLoads();
    assert.equal(c.buttons('Studio가 기억하는 나').length, 0);
    assert.ok(!c.button('모두 지우기 확인'));
    assert.equal(c.posted('load').length, loads);
    assert.equal(c.resets.length, 5, 'two replacements clear/reload; logout only clears');
  } finally { release.resolve(); try { await pending; } finally { await c.unmount(); } }
});

test('test_tc_1194_first_settings_load_can_refresh_without_resetting_itself', async () => {
  for (const response of [serviceMemory('on'), serviceMemory('none'), serviceMemory('paused'),
    { ...serviceMemory(), items: {} }, serviceMemory('unknown')]) {
    const h = memoryHarness(); h.world.getBody = response;
    h.advanceToRefresh();
    const c = await openHostSettings(h);
    try {
      await c.serve(); await c.open(); await c.flushLoads();
      assert.equal(h.refreshes(), 1); assert.equal(h.notifications(), 1);
      assert.equal(c.posted('load').length, 1); assert.deepEqual(c.resets, []);
      if (!Array.isArray(response.items) || response.state === 'unknown') {
        assert.match(c.text(), /불러오지 못/); assert.ok(c.button('다시 시도'));
        assert.ok(!c.button('기억 멈추기') && !c.button('다시 기억하기'));
        assert.ok(!c.text().includes('아직 저장된 기억이 없어요'));
      } else {
        for (const word of ['내가 한 말', '그림을 좋아해요', '색칠이 즐거워요', 'Studio의 해석', '시각 표현을 선호함']) assert.ok(c.text().includes(word));
        assert.ok(c.text().includes(response.state === 'paused' ? '계정 기억이 멈춰 있어요' : '계정 기억이 켜져 있어요'));
        assert.ok(c.button(response.state === 'paused' ? '다시 기억하기' : '기억 멈추기'));
      }
    } finally { await c.unmount(); }
  }
});

function fakeClock() {
  let now = 0, sequence = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const realSet = globalThis.setTimeout, realClear = globalThis.clearTimeout;
  globalThis.setTimeout = ((fn: () => void, ms?: number, ...args: unknown[]) => {
    if (ms !== 20_000) return realSet(fn, ms, ...args);
    const id = ++sequence; timers.set(id, { at: now + ms, fn }); return id;
  }) as typeof setTimeout;
  globalThis.clearTimeout = ((id: any) => { if (!timers.delete(id)) realClear(id); }) as typeof clearTimeout;
  return {
    advance: (ms: number) => act(() => { now += ms; for (const [id, timer] of timers) if (timer.at <= now) { timers.delete(id); timer.fn(); } }),
    restore: () => { globalThis.setTimeout = realSet; globalThis.clearTimeout = realClear; },
  };
}
test('test_tc_1199_twenty_second_boundary_retries_only_load_and_ignores_late_success', async () => {
  for (const action of ['load', 'delete', 'pause', 'resume', 'deleteAll'] as const) {
    const clock = fakeClock(); const c = await openSettings(memoryHarness(serviceMemory(action === 'resume' ? 'paused' : 'on')));
    try {
      if (action !== 'load') { await c.serve(); await c.open(); }
      else await c.open();
      if (action === 'delete') await press(c.button('이 기억 지우기')!);
      if (action === 'pause') await press(c.button('기억 멈추기')!);
      if (action === 'resume') await press(c.button('다시 기억하기')!);
      if (action === 'deleteAll') {
        await press(c.button('기억 모두 지우기')!); await clock.advance(30_000);
        assert.ok(!c.text().includes('결과를 확인하지 못했어요'));
        await press(c.button('모두 지우기 확인')!);
      }
      const old = c.posted().at(-1)!;
      await clock.advance(19_999);
      assert.ok(!c.text().includes('결과를 확인하지 못했어요'));
      assert.ok(c.host.findAll(e => e.tagName === 'BUTTON' && e.getAttribute('disabled') !== null).length > 0);
      await clock.advance(1);
      assert.match(c.text(), /결과를 확인하지 못했어요/);
      assert.ok(c.button('다시 시도') && c.button('다시 시도')!.getAttribute('disabled') === null);
      const count = c.posted().length;
      await press(c.button('다시 시도')!);
      assert.equal(c.posted().length, count + 1); assert.equal(c.posted().at(-1)?.action, 'load');
      c.h.world.response = serviceMemory('paused', [{ ...memoryItem(ID_D), own_words: ['새로 확인한 기억'] }]);
      await c.serve();
      await hostSays({ type: 'memoryRecallState', requestId: old.requestId, action: old.action,
        reply: { state: 'ready', view: { items: [], paused: false } } });
      assert.ok(c.text().includes('새로 확인한 기억')); assert.ok(c.button('다시 기억하기'));
      assert.ok(!c.text().includes(ALL)); assert.ok(!c.text().includes(SINGLE));
    } finally { await c.unmount(); clock.restore(); }
  }
});

const OFF_LINE = '지금은 계정에 기억하지 않아요';
const notRemembering = (c: Awaited<ReturnType<typeof openSettings>>) => {
  assert.ok(c.text().includes(OFF_LINE));
  for (const word of ['계정 기억이 켜져 있어요', '계정 기억이 멈춰 있어요']) assert.ok(!c.text().includes(word), word);
  for (const label of ['기억 멈추기', '다시 기억하기']) assert.ok(!c.button(label), label);
};

test('test_tc_g218_mode_off_or_no_consent_shows_not_remembering_and_keeps_delete_working', async () => {
  for (const body of [{ mode: 'off' }, { consent: false }]) for (const state of ['none', 'on', 'paused']) {
    const c = await openSettings(memoryHarness({ ...serviceMemory(state), ...body }));
    try {
      await c.serve(); await c.open();
      notRemembering(c);
      assert.ok(c.text().includes('그림을 좋아해요'));
      assert.equal(c.host.findAll(e => e.tagName === 'BUTTON' && e.textContent.trim() === '이 기억 지우기').length, 2);
      assert.ok(c.button('기억 모두 지우기'));
      await press(c.button('이 기억 지우기')!); await c.serve();
      assert.ok(c.text().includes(SINGLE)); notRemembering(c);
      assert.equal(c.host.findAll(e => e.tagName === 'BUTTON' && e.textContent.trim() === '이 기억 지우기').length, 1);
      await press(c.button('기억 모두 지우기')!); await press(c.button('모두 지우기 확인')!); await c.serve();
      assert.ok(c.text().includes(ALL)); notRemembering(c);
      assert.match(c.text(), /아직 저장된 기억이 없어요/);
      assert.ok(c.h.calls.some(call => call.method === 'PUT' && call.body?.enabled === true || state === 'paused'), 'the last enable step ran');
    } finally { await c.unmount(); }
  }
});

test('test_tc_g218_mode_on_or_team_with_consent_shows_the_same_on_and_paused_lines_and_buttons', async () => {
  for (const mode of ['on', 'team']) for (const state of ['on', 'none', 'paused']) {
    const c = await openSettings(memoryHarness({ ...serviceMemory(state), mode, consent: true }));
    try {
      await c.serve(); await c.open();
      assert.ok(!c.text().includes(OFF_LINE));
      if (state === 'paused') { assert.ok(c.text().includes('계정 기억이 멈춰 있어요')); assert.ok(c.button('다시 기억하기')); assert.ok(!c.button('기억 멈추기')); }
      else { assert.ok(c.text().includes('계정 기억이 켜져 있어요')); assert.ok(c.button('기억 멈추기')); assert.ok(!c.button('다시 기억하기')); }
    } finally { await c.unmount(); }
  }
});

test('test_tc_g218_a_wrong_mode_or_consent_is_a_load_failure_with_retry_that_recovers', async () => {
  for (const bad of [{ mode: 'personal' }, { mode: undefined }, { consent: null }, { consent: 'yes' }]) {
    const h = memoryHarness(); h.world.getBody = { ...serviceMemory(), ...bad };
    const c = await openSettings(h);
    try {
      await c.serve(); await c.open();
      assert.ok(c.text().includes('기억을 불러오지 못했어요. 다시 시도해 주세요.'));
      assert.ok(c.button('다시 시도'));
      for (const word of [OFF_LINE, '계정 기억이 켜져 있어요', '아직 저장된 기억이 없어요']) assert.ok(!c.text().includes(word), word);
      assert.ok(!c.button('기억 멈추기'));
      h.world.getBody = undefined;
      await press(c.button('다시 시도')!); await c.serve();
      assert.ok(c.text().includes('그림을 좋아해요')); assert.ok(c.text().includes('계정 기억이 켜져 있어요'));
    } finally { await c.unmount(); }
  }
});

test('test_tc_g218_delete_all_failure_with_a_wrong_recovery_read_shows_neither_on_nor_empty', async () => {
  const c = await openSettings();
  try {
    await c.serve(); await c.open();
    await press(c.button('기억 모두 지우기')!); await press(c.button('모두 지우기 확인')!);
    c.h.world.failMutation = 2;
    c.h.world.beforeMutation = async () => { c.h.world.getBody = { ...serviceMemory(), mode: 'personal' }; };
    await c.serve();
    assert.ok(c.text().includes('기억을 모두 지우지 못했어요. 목록과 멈춤 상태를 다시 확인해 주세요.'));
    for (const word of ['계정 기억이 켜져 있어요', '아직 저장된 기억이 없어요', ALL]) assert.ok(!c.text().includes(word), word);
    assert.ok(c.button('다시 시도'));
  } finally { await c.unmount(); }
});

void (async () => {
  let failures = 0;
  for (const [name, fn] of tests) {
    try { await fn(); console.log(`PASS ${name}`); }
    catch (error) { failures++; console.error(`FAIL ${name}: ${(error as Error).stack}`); }
  }
  process.exit(failures ? 1 : 0);
})();
