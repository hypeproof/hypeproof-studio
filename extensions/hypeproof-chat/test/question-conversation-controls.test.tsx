// #5030: in the question conversation every visible control does what its label says.
// Real App/bridge -> real chat host -> real task files. Only VS Code presentation and HTTP are fixtures.
import React, { act } from 'react';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const { JSDOM } = createRequire(process.cwd() + '/package.json')('jsdom');
const dom = new JSDOM('<div id="root"></div>', { url: 'https://studio.invalid', pretendToBeVisual: true });
let fixture: any, pending: Promise<unknown>[] = [], sent: any[] = [];
Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window), requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window), cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true });
dom.window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) as any;
dom.window.HTMLElement.prototype.scrollIntoView = () => {};
(globalThis as any).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
(window as any).acquireVsCodeApi = () => ({ postMessage(message: any) {
  sent.push(message);
  if (fixture) pending.push(message.type === 'ready' ? fixture.current.h.postConfig() : fixture.send(message));
}, getState: () => undefined, setState() {} });
let root: import('react-dom/client').Root;
const LAST_TEXT = '요즘 사람을 가르쳐요.';
const NEW_QUESTION = '요즘 가장 마음에 남은 일은 무엇인가요?';
/** Every turn body the synthetic server received; a request lost to the network never arrives. */
const turns: any[] = [];
/** 'offline': every reflection request fails at the network. 'busy': the next turn is refused with reflection_busy. */
let network: 'ok' | 'offline' | 'busy' = 'ok';
/** The code the service answers with when `network` is 'busy' (the next turn is refused once). */
let refusal = 'reflection_busy';

async function main() {
  const { createRoot } = await import('react-dom/client');
  root = createRoot(document.getElementById('root')!);
  const { personalEntryFixture } = await import(pathToFileURL(process.cwd() + '/test/personal-entry-harness.mjs').href);
  const { App } = await import('../webview-ui/src/App');
  let snapshot: any, server: any;
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
  fixture = await personalEntryFixture({ publish: (data: any) => window.dispatchEvent(new dom.window.MessageEvent('message', { data })),
    responseFor: async (route: string, options: any) => {
      if (!snapshot || !/\/me\/reflection(\/turns)?$/.test(route)) return undefined;
      if (network === 'offline') throw new TypeError('synthetic network down');
      server ??= structuredClone(snapshot.state);
      if (route.endsWith('/me/reflection')) return json({ ...snapshot, state: server });
      const body = JSON.parse(String(options.body)); turns.push(body);
      if (network === 'busy') { network = 'ok'; return json({ error: refusal }, 409); }
      // Idempotent like the service: the same id is answered once.
      if (!server.messages.some((m: any) => m.id === body.id)) server = { ...server, revision: server.revision + 1, messages: [...server.messages,
        { id: body.id, role: 'user', content: body.text, created_at: server.messages.length + 1 }, { id: body.id + '-answer', role: 'assistant', content: NEW_QUESTION, created_at: server.messages.length + 2 }] };
      return json({ ...snapshot, state: server, acknowledged_id: body.id });
    } });
  snapshot = fixture.snapshot;
  await fixture.current.page.openPersonalReflectionEntry(); await fixture.login(); fixture.useChatSurface();
  const { h, connections } = fixture.current, store = h.currentTaskStore();
  const reflection = store.getView().activeTaskId;
  h.postConfig = async () => h.post({ type: 'config', config: {
    proxyUrl: 'http://127.0.0.1:31999/v1', model: 'fixture-no-model', hasToken: true,
    activity: { ...connections.current, verified: true }, taskWorkspace: store.getView(), activityDraft: store.getDraft(),
    coach: { name: 'HP Studio', personality: '', configured: true },
    profile: { ...fixture.profile, input: { image_paste: true }, ux: { coach: { naming_mode: 'fixed', fallback_name: 'HP Studio' }, suggestions: { initial: [], follow_up: [] }, hints: { short_input: { enabled: false }, roll_input_button: { enabled: false } }, retry_button: { enabled: true } } },
  } });
  const drain = async () => { while (pending.length) { const batch = pending; pending = []; await Promise.all(batch); } };
  const settle = async (work: () => unknown) => act(async () => { await work(); await drain(); });
  const rejected = () => fixture.posts.filter((p: any) => p.type === 'inputRejected');
  const q = (selector: string) => document.querySelector<HTMLElement>(selector);
  const textarea = () => document.querySelector('textarea') as HTMLTextAreaElement;
  const userLines = () => [...document.querySelectorAll('.hps-msg-user')].map(el => el.textContent ?? '');
  /** Every message, composer and banner control the person can press in this conversation right now. */
  const CONTROLS = ['.hps-msg-retry', '.hps-edit-prompt', '.hps-tool-trigger', '.hps-error-banner-retry', '[aria-label="메시지 보내기"]'];
  const visibleControls = () => CONTROLS.filter(selector => { const el = q(selector) as HTMLButtonElement | null; return !!el && !el.disabled; });
  const press = async (selector: string) => { const el = q(selector); assert(el, `${selector} is on screen`); await settle(() => el!.click()); };
  const type = async (text: string) => settle(() => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea(), text);
    textarea().dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  });
  await settle(() => root.render(<App />)); await settle(() => h.postHistory());
  assert(textarea(), 'the real App composer must mount');

  // TC-1231
  async function test_tc_1231_question_conversation_hides_edit_and_attach() {
    assert(q('.hps-msg-retry'), 'the answer still shows 다시 받기, so the screen under test is the real conversation');
    assert.equal(q('.hps-edit-prompt'), null, 'no 수정 on the last text');
    assert.equal(q('.hps-tool-trigger'), null, 'no + tool menu in the composer');
    assert.equal(q('input[type="file"]'), null, 'no image picker behind the +');
    assert.equal(document.querySelector('[aria-label="도구 열기"]'), null);
    console.log('PASS test_tc_1231_question_conversation_hides_edit_and_attach');
  }
  await test_tc_1231_question_conversation_hides_edit_and_attach();

  // TC-1232
  async function test_tc_1232_question_retry_asks_for_a_different_question() {
    const before = turns.length;
    await settle(() => q('.hps-msg-retry')!.click());
    assert.notEqual(textarea().value, LAST_TEXT, 'the last text is not put back into the input');
    assert.equal(textarea().value, '');
    assert.equal(turns.length, before + 1, 'one request for another question was sent');
    assert.notEqual(turns.at(-1).text, LAST_TEXT);
    assert.match(turns.at(-1).text, /다른 질문/);
    assert(document.body.textContent!.includes(NEW_QUESTION), 'the new question is shown');
    assert.equal(userLines().filter(text => text.includes(LAST_TEXT)).length, 1, 'the last text is not drawn again as if it were sent anew');
    assert.equal(rejected().length, 0);
    console.log('PASS test_tc_1232_question_retry_asks_for_a_different_question');
  }
  await test_tc_1232_question_retry_asks_for_a_different_question();

  // TC-1233
  async function test_tc_1233_no_visible_question_control_ends_in_input_rejected() {
    const pressed: string[] = [];
    const pressAllVisible = async () => { for (const selector of visibleControls()) { const el = q(selector); if (el && !(el as HTMLButtonElement).disabled) { pressed.push(selector); await settle(() => el.click()); } } };
    // 1. The conversation as it normally is.
    await type('조금 더 이야기해 볼게요.');
    await pressAllVisible();
    // 2. A send lost to the network leaves an uncertain pending turn and the error banner: every control
    //    on screen then (다시 받기 and the banner's 다시 보내기 included) is pressed while still offline, then online.
    const lost = '연결이 끊긴 사이에 보낸 글이에요.';
    network = 'offline';
    await type(lost); await press('[aria-label="메시지 보내기"]');
    assert(q('.hps-error-banner-retry'), 'the failed send ends in the error banner with 다시 보내기');
    assert.equal(textarea().value, '', 'the failed text is not put back into the input');
    await pressAllVisible();
    assert(q('.hps-error-banner-retry'), 'still offline: the banner offers 다시 보내기 again');
    network = 'ok';
    await pressAllVisible();
    assert(pressed.includes('.hps-error-banner-retry') && pressed.includes('.hps-msg-retry'), `pressed: ${pressed.join(', ')}`);
    assert.equal(turns.at(-1).text, lost, 'the held send itself finally went out');
    assert(fixture.current.h.reflectionBinding()?.pending === undefined, 'nothing is left uncertain');
    assert.equal(q('.hps-error-banner'), null);
    // an image pasted or dropped into the composer is not accepted by the view either
    const paste = new dom.window.Event('paste', { bubbles: true, cancelable: true }) as any;
    paste.clipboardData = { items: [{ kind: 'file', type: 'image/png', getAsFile: () => new dom.window.File([new Uint8Array([1])], 'a.png', { type: 'image/png' }) }], getData: () => '' };
    await settle(() => { textarea().dispatchEvent(paste); });
    assert.equal(document.querySelectorAll('.hps-attachment').length, 0, 'no thumbnail from a pasted image');
    await settle(() => q('[aria-label="메시지 보내기"]')?.click());
    assert.equal(rejected().length, 0, JSON.stringify(rejected()));
    assert(!sent.some(m => m.type === 'sendMessage' && (m.images?.length || m.attachments?.length || m.editOf)));
    console.log('PASS test_tc_1233_no_visible_question_control_ends_in_input_rejected');
  }
  await test_tc_1233_no_visible_question_control_ends_in_input_rejected();

  // Scenario review:49519:REQ-1186:1
  async function test_question_banner_resend_after_network_loss_sends_the_persons_text() {
    const rejectedBefore = rejected().length;
    network = 'offline';
    await type(LAST_TEXT); await press('[aria-label="메시지 보내기"]');
    assert.equal(fixture.current.h.reflectionBinding()?.pending?.text, LAST_TEXT, 'the uncertain send stays pending');
    assert(q('.hps-error-banner-retry'), '다시 보내기 is on the error banner');
    network = 'ok';
    const before = turns.length;
    await press('.hps-error-banner-retry');
    assert.equal(turns.length, before + 1);
    assert.equal(turns.at(-1).text, LAST_TEXT, 'the last body the server received is the person\'s text');
    assert.notEqual(turns.at(-1).text, '다른 질문으로 다시 물어봐 주세요.');
    assert.equal(rejected().length - rejectedBefore, 0, JSON.stringify(rejected()));
    assert.equal(fixture.current.h.reflectionBinding()?.pending, undefined);
    assert(document.body.textContent!.includes(NEW_QUESTION));
    console.log('PASS test_question_banner_resend_after_network_loss_sends_the_persons_text');
  }
  await test_question_banner_resend_after_network_loss_sends_the_persons_text();

  // Scenario review:49519:REQ-1186:2
  async function test_question_banner_resend_after_busy_refusal_sends_the_persons_text() {
    const rejectedBefore = rejected().length;
    network = 'busy';
    await type(LAST_TEXT); await press('[aria-label="메시지 보내기"]');
    assert.equal(fixture.current.h.reflectionBinding()?.pending, undefined, 'reflection_busy clears the pending send');
    // The one inputRejected is what puts the cleared words back; it is not a refusal of anything the person pressed.
    assert.deepEqual(rejected().slice(rejectedBefore).map((p: any) => p.text), [LAST_TEXT]);
    const rejectedAfterRestore = rejected().length;
    assert(q('.hps-error-banner-retry'), 'the refreshed history does not take the banner away');
    assert(userLines().at(-1)?.includes(LAST_TEXT), 'the unsent words stay on screen');
    // #5030 follow-up: the cleared words come back to the input box and the saved draft.
    assert.equal(textarea().value, LAST_TEXT);
    assert.equal(store.getDraft(reflection).text, LAST_TEXT);
    const before = turns.length;
    await press('.hps-error-banner-retry');
    assert.equal(turns.length, before + 1);
    assert.equal(turns.at(-1).text, LAST_TEXT, '다시 보내기 sends the person\'s text, not a request for another question');
    assert.notEqual(turns.at(-1).text, '다른 질문으로 다시 물어봐 주세요.');
    assert.equal(rejected().length - rejectedAfterRestore, 0, JSON.stringify(rejected()));
    console.log('PASS test_question_banner_resend_after_busy_refusal_sends_the_persons_text');
  }
  await test_question_banner_resend_after_busy_refusal_sends_the_persons_text();
  // The resent words are still in the input box (they were put back there); the person clears them.
  await type('');

  async function test_question_failed_retry_request_never_fills_the_input() {
    const rejectedBefore = rejected().length;
    network = 'offline';
    await press('.hps-msg-retry');
    assert.equal(fixture.current.h.reflectionBinding()?.pending?.text, '다른 질문으로 다시 물어봐 주세요.', 'the lost request for another question stays pending');
    assert.equal(textarea().value, '', 'neither the request nor the last text is put into the input');
    network = 'ok';
    await settle(() => h.refreshPersonalReflection());
    assert.equal(textarea().value, '', 'a later refresh does not put the held request into the input');
    assert.equal(store.getDraft(reflection).text, '');
    const before = turns.length;
    await press('.hps-msg-retry');
    assert.equal(turns.length, before + 1, 'the next 다시 받기 is sent, not refused');
    assert.match(turns.at(-1).text, /다른 질문/);
    assert.equal(rejected().length - rejectedBefore, 0, JSON.stringify(rejected()));
    console.log('PASS test_question_failed_retry_request_never_fills_the_input');
  }
  await test_question_failed_retry_request_never_fills_the_input();

  // TC-1334
  async function test_tc_1334_new_text_after_an_unsettled_send_is_never_lost() {
    const A = '연결이 끊겨 확인 중인 첫 글이에요.', B = '그 뒤에 새로 쓴 두 번째 글이에요.';
    network = 'offline';
    await type(A); await press('[aria-label="메시지 보내기"]');
    assert.equal(fixture.current.h.reflectionBinding()?.pending?.text, A, 'A is held as unsettled');
    const turnsBefore = turns.length;
    await type(B); await press('[aria-label="메시지 보내기"]');
    // Still offline: nothing is sent, and B is not dropped.
    assert.equal(turns.length, turnsBefore);
    assert.equal(textarea().value, B, 'B stays in the input box');
    assert.equal(fixture.current.h.reflectionBinding()?.pending?.text, A);
    network = 'ok';
    await press('[aria-label="메시지 보내기"]');
    const texts = turns.slice(turnsBefore).map((t: any) => t.text);
    assert.deepEqual(texts, [A, B], 'A is settled first, then B is sent');
    assert.equal(textarea().value, '');
    assert.equal(fixture.current.h.reflectionBinding()?.pending, undefined);
    console.log('PASS test_tc_1334_new_text_after_an_unsettled_send_is_never_lost');
  }
  await test_tc_1334_new_text_after_an_unsettled_send_is_never_lost();

  // TC-1335
  async function test_tc_1335_cleared_pending_text_returns_to_input_and_draft() {
    for (const code of ['reflection_busy', 'reflection_changed', 'invalid_reflection_turn']) {
      const A = `${code} 때문에 보내지 못한 글이에요.`;
      refusal = code; network = 'busy';
      await type(A); await press('[aria-label="메시지 보내기"]');
      assert.equal(fixture.current.h.reflectionBinding()?.pending, undefined, `${code} clears the pending send`);
      assert.equal(textarea().value, A, `${code}: the input box has the text back`);
      assert.equal(store.getDraft(reflection).text, A, `${code}: the saved draft has the text back`);
      await type('');
    }
    refusal = 'reflection_busy';
    console.log('PASS test_tc_1335_cleared_pending_text_returns_to_input_and_draft');
  }
  await test_tc_1335_cleared_pending_text_returns_to_input_and_draft();

  // TC-1336
  async function test_tc_1336_retry_with_pending_text_draws_what_the_host_sends() {
    const A = '확인 중으로 남은 글이에요.', NOTICE = '다른 질문으로 다시 물어봐 주세요.';
    const noticeLines = () => userLines().filter(text => text.includes(NOTICE)).length, noticeBefore = noticeLines();
    network = 'offline';
    await type(A); await press('[aria-label="메시지 보내기"]');
    assert.equal(fixture.current.h.reflectionBinding()?.pending?.text, A);
    // Offline: nothing is sent, so the screen does not claim the request for another question was sent.
    const offlineBefore = turns.length;
    await press('.hps-msg-retry');
    assert.equal(turns.length, offlineBefore);
    assert.equal(noticeLines(), noticeBefore, 'an unsent request is not drawn');
    network = 'ok';
    const before = turns.length;
    await press('.hps-msg-retry');
    const sentTexts = turns.slice(before).map((t: any) => t.text);
    assert.deepEqual(sentTexts, [A], 'the host sends the held text');
    assert.equal(noticeLines(), noticeBefore, 'the screen does not draw the request that was not sent');
    assert.equal(userLines().filter(text => text.includes(A)).length, 1, 'the sent text is drawn once');
    assert.equal(fixture.current.h.reflectionBinding()?.pending, undefined);
    console.log('PASS test_tc_1336_retry_with_pending_text_draws_what_the_host_sends');
  }
  await test_tc_1336_retry_with_pending_text_draws_what_the_host_sends();

  // TC-1234
  async function test_tc_1234_work_conversation_keeps_retry_edit_and_attach() {
    await settle(() => h.handleTaskMessage({ type: 'taskCreate', taskId: reflection }));
    const work = store.getView().activeTaskId; assert.notEqual(work, reflection);
    await store.append(work, [{ id: 'w-user', role: 'user', content: '안내문을 만들어 줘.', createdAt: 1 }, { id: 'w-answer', role: 'assistant', content: '초안을 적어 보았어요.', createdAt: 2 }]);
    await settle(() => h.postConfig()); await settle(() => h.postHistory());
    assert(q('.hps-msg-retry'), '다시 받기 stays in a work conversation');
    assert(q('.hps-edit-prompt'), '수정 stays');
    assert(q('.hps-tool-trigger'), 'the + menu stays');
    assert(q('input[type="file"]'), 'the image picker stays');
    const turnsBefore = turns.length, rejectedBefore = rejected().length;
    // The host sends none of these to the question conversation, and does not refuse them as one.
    const base = { activityId: connections.current.id, history: [] };
    for (const message of [{ type: 'retryMessage', prompt: '안내문을 만들어 줘.' }, { ...base, type: 'sendMessage', text: '고친 글', editOf: 'w-user' }, { ...base, type: 'sendMessage', text: '사진', images: ['data:image/png;base64,AAAA'] }])
      try { await settle(() => fixture.send(message)); } catch { /* the model call itself is not part of this check */ }
    assert.equal(turns.length, turnsBefore, 'nothing reached the question conversation');
    assert.equal(rejected().slice(rejectedBefore).filter((p: any) => String(p.notice ?? '').includes('이 질문 대화는')).length, 0);
    console.log('PASS test_tc_1234_work_conversation_keeps_retry_edit_and_attach');
  }
  await test_tc_1234_work_conversation_keeps_retry_edit_and_attach();
}
main().then(async () => { await act(async () => root.unmount()); fixture?.close(); dom.window.close(); process.exit(0); }, e => { console.error(e); fixture?.close(); dom.window.close(); process.exit(1); });
