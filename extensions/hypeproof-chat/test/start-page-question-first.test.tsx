// The signed-out start screen asks the first question (#5031). It draws the real StartPage and drives the
// real startState message and the real button press; the host message is read from the webview's own post.
import React, { act } from 'react';
import assert from 'node:assert/strict';
import { describe, test as nodeTest, before, after } from 'node:test';
import { createRoot } from 'react-dom/client';
import { createRequire } from 'node:module';
const { JSDOM } = createRequire(process.cwd() + '/package.json')('jsdom');
const dom = new JSDOM('<div id="root"></div>', { url: 'https://studio.invalid', pretendToBeVisual: true });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, requestAnimationFrame: dom.window.requestAnimationFrame, cancelAnimationFrame: dom.window.cancelAnimationFrame, IS_REACT_ACT_ENVIRONMENT: true });
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
dom.window.HTMLDialogElement.prototype.close = function () { this.open = false; };
const posts: any[] = [];
(window as any).acquireVsCodeApi = () => ({ postMessage: (m: any) => posts.push(m), getState: () => undefined, setState: () => {} });

const QUESTION = '오늘 어떤 일을 먼저 풀어볼까요?';
const OLD_HEADLINE = '생각을 현실로';
const ENTRY = '[data-testid="personal-reflection-entry"]';
const signedOut: any = { checking: false, version: 'test', account: { status: 'signedOut' }, freeStart: { age: '14+' } };
const member = { id: 'account-a', display_name: '테스트 사용자', email: 'fixture@example.test' };
const signedIn: any = { ...signedOut, account: { status: 'signedIn', account: member, passes: [] } };

let root: ReturnType<typeof createRoot>;
const update = async (state: any) => act(async () => window.dispatchEvent(new dom.window.MessageEvent('message', { data: { type: 'startState', state } })));
const h1 = () => document.querySelector('h1')!;
const compact = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, '');
const stepTitles = () => [...document.querySelectorAll('.studio-process > div')].map(d => `${d.querySelector('span')!.textContent} ${d.querySelector('strong')!.textContent}`);
const entry = () => document.querySelector<HTMLButtonElement>(ENTRY);

// A failing test is remembered so the explicit exit below keeps a failing exit code.
let failed = false;
const test = (name: string, fn: () => Promise<void>) => nodeTest(name, async () => {
  try { await fn(); } catch (error) { failed = true; throw error; }
});

// The tests sit in one suite so its after hook runs when they finish. A top-level after hook only runs when
// the event loop drains, and the imported screen modules keep it from draining, so the process would never
// end. Like the other start-page tests, the process is ended explicitly once the suite is done.
describe('signed-out start screen asks the first question', () => {
before(async () => {
  try {
    const { StartPage } = await import('../webview-ui/src/StartPage');
    root = createRoot(document.getElementById('root')!);
    await act(async () => root.render(<StartPage />));
  } catch (error) { failed = true; throw error; }
});
after(async () => {
  try { await act(async () => root?.unmount()); } finally { dom.window.close(); }
  setTimeout(() => process.exit(failed ? 1 : 0), 200).unref();
});

// TC-1451
test('test_tc_1451_signed_out_headline_is_the_first_question', async () => {
  await update(signedOut);
  assert.equal(h1().textContent, QUESTION);
  assert.equal(document.querySelectorAll('h1').length, 1);
  assert.ok(!document.body.textContent!.includes(OLD_HEADLINE), 'the making headline is gone');
  assert.ok(!document.body.textContent!.includes('완성은 내 손으로'));
  // Waiting for the browser approval, and a build without an account runtime, show the same headline.
  await update({ ...signedOut, account: { status: 'waiting' } });
  assert.equal(h1().textContent, QUESTION);
  const { account, ...noAccount } = signedOut;
  await update(noAccount);
  assert.equal(h1().textContent, QUESTION);
  assert.ok(!document.body.textContent!.includes(OLD_HEADLINE));
  // The lead text speaks of asking and answering, not of making.
  await update(signedOut);
  const lead = document.querySelector('.studio-lead')!.textContent!;
  assert.match(lead, /질문/); assert.match(lead, /답/);
  assert.doesNotMatch(lead, /만들|작업 공간/);
});

// TC-1452
test('test_tc_1452_signed_out_entry_button_is_the_filled_primary_and_opens_the_question', async () => {
  await update(signedOut);
  const button = entry()!;
  assert.ok(button, 'the entry button is on the screen');
  assert.equal(compact(button.textContent), compact('이 질문에 답하기 →'));
  assert.ok(button.classList.contains('studio-primary'));
  assert.ok(!button.classList.contains('studio-choice'));
  assert.doesNotMatch(document.body.textContent!, /함께 만들기 →|나의 질문/);
  const before = posts.length;
  await act(async () => button.click());
  assert.deepEqual(posts.slice(before).filter(m => m.type === 'openPersonalReflection'), [{ type: 'openPersonalReflection' }]);
  // Checking or opening: the button is off, keeps its name, and a second press sends nothing.
  for (const busy of [{ checking: true }, { personalReflectionPending: true }]) {
    await update({ ...signedOut, ...busy });
    const off = entry()!;
    assert.equal(off.disabled, true);
    assert.equal(compact(off.textContent), compact('이 질문에 답하기 →'));
    const n = posts.length;
    await act(async () => off.click());
    assert.equal(posts.slice(n).filter(m => m.type === 'openPersonalReflection').length, 0);
  }
  // A Mac App Store build has no account seat: the button stays hidden, the new words stay.
  await update({ ...signedOut, accountActivation: false });
  assert.equal(entry(), null);
  assert.equal(h1().textContent, QUESTION);
  assert.deepEqual(stepTitles(), ['01 질문 받기', '02 내 말로 답하기', '03 스스로 정하기']);
});

// TC-1453
test('test_tc_1453_signed_out_three_steps_are_ask_answer_decide', async () => {
  await update(signedOut);
  // The third step is named exactly "스스로 정하기" (the owner's wording), in the text and in the aria-label.
  assert.deepEqual(stepTitles(), ['01 질문 받기', '02 내 말로 답하기', '03 스스로 정하기']);
  assert.equal(document.querySelector('.studio-process')!.getAttribute('aria-label'), '질문 받기, 내 말로 답하기, 스스로 정하기');
  assert.ok(!document.body.textContent!.includes('결정하기'));
  assert.ok(!document.body.textContent!.includes('함께 만들기'));
  assert.ok(!document.body.textContent!.includes('직접 검토하기'));
});

// TC-1454
test('test_tc_1454_signed_in_and_automation_start_screens_keep_their_words', async () => {
  await update(signedIn);
  assert.equal(compact(h1().textContent), compact(QUESTION));
  assert.deepEqual(stepTitles(), ['01 목표 정하기', '02 함께 만들기', '03 직접 검토하기']);
  assert.equal(document.querySelector('.studio-process')!.getAttribute('aria-label'), '목표 정하기, 함께 만들기, 직접 검토하기');
  assert.equal(compact(entry()!.textContent), compact('나의 질문 →'));
  assert.ok(entry()!.classList.contains('studio-primary'));
  await update({ ...signedOut, automationsEnabled: true });
  assert.equal(compact(h1().textContent), compact('어떤 업무를 자동화할까요?'));
  assert.deepEqual(stepTitles(), ['01 업무 설명하기', '02 AI와 스킬 만들기', '03 확인하고 실행하기']);
  // Signing out and in again: the new words, then the old signed-in screen again.
  await update(signedOut);
  assert.equal(h1().textContent, QUESTION);
  await update(signedIn);
  assert.equal(compact(entry()!.textContent), compact('나의 질문 →'));
  assert.deepEqual(stepTitles(), ['01 목표 정하기', '02 함께 만들기', '03 직접 검토하기']);
});
});
