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
const turns: any[] = [];

async function main() {
  const { createRoot } = await import('react-dom/client');
  root = createRoot(document.getElementById('root')!);
  const { personalEntryFixture } = await import(pathToFileURL(process.cwd() + '/test/personal-entry-harness.mjs').href);
  const { App } = await import('../webview-ui/src/App');
  let snapshot: any;
  fixture = await personalEntryFixture({ publish: (data: any) => window.dispatchEvent(new dom.window.MessageEvent('message', { data })),
    responseFor: async (route: string, options: any) => {
      if (!route.endsWith('/me/reflection/turns')) return undefined;
      const body = JSON.parse(String(options.body)); turns.push(body);
      const base = snapshot.state;
      return new Response(JSON.stringify({ ...snapshot, state: { ...base, revision: base.revision + 1, messages: [...base.messages,
        { id: body.id, role: 'user', content: body.text, created_at: 3 }, { id: body.id + '-answer', role: 'assistant', content: NEW_QUESTION, created_at: 4 }] }, acknowledged_id: body.id }), { status: 200 });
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
    assert.equal(rejected().length, 0);
    console.log('PASS test_tc_1232_question_retry_asks_for_a_different_question');
  }
  await test_tc_1232_question_retry_asks_for_a_different_question();

  // TC-1233
  async function test_tc_1233_no_visible_question_control_ends_in_input_rejected() {
    const visible = ['.hps-msg-retry', '.hps-edit-prompt', '.hps-tool-trigger', '[aria-label="메시지 보내기"]'];
    await type('조금 더 이야기해 볼게요.');
    for (const selector of visible) { const el = q(selector); if (el && !(el as HTMLButtonElement).disabled) await settle(() => el.click()); }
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
