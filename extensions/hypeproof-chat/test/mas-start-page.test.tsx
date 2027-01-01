// REQ-STUDIO-MAS-DISTRIBUTION: the store build's start page offers nothing that can only refuse. The direct page is the control.
import React, { act } from 'react';
import assert from 'node:assert/strict';
import { createRoot } from 'react-dom/client';
import { createRequire } from 'node:module';
const { JSDOM } = createRequire(process.cwd() + '/package.json')('jsdom');
const dom = new JSDOM('<div id="root"></div>', { url: 'https://studio.invalid', pretendToBeVisual: true });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, requestAnimationFrame: dom.window.requestAnimationFrame, cancelAnimationFrame: dom.window.cancelAnimationFrame, IS_REACT_ACT_ENVIRONMENT: true });
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
dom.window.HTMLDialogElement.prototype.close = function () { this.open = false; };
// React asks a focused field for these in jsdom.
(dom.window.HTMLElement.prototype as any).attachEvent = () => {}; (dom.window.HTMLElement.prototype as any).detachEvent = () => {};
const posts: any[] = [];
(window as any).acquireVsCodeApi = () => ({ postMessage: (m: any) => posts.push(m), getState: () => undefined, setState: () => {} });

async function main() {
  const { StartPage } = await import('../webview-ui/src/StartPage');
  const root = createRoot(document.getElementById('root')!);
  const update = async (state: any) => act(async () => window.dispatchEvent(new dom.window.MessageEvent('message', { data: { type: 'startState', state } })));
  const button = (label: RegExp) => [...document.querySelectorAll('button')].find(b => label.test(b.textContent ?? ''));
  const direct: any = { checking: false, version: 'test', account: { status: 'signedOut' }, freeStart: { age: '14+' } };
  const store = { ...direct, codeEntry: false, accountActivation: false, aiConsent: 'needed' };
  const SEAT_ENTRY = '[data-testid="personal-reflection-entry"]', CODE = /참여 코드가 있어요/, CONSENT = /AI 제공자와 동의 보기/, DELETE = /^계정 삭제$/, FREE = /로그인 없이 무료로 시작하기/;
  try {
    await act(async () => root.render(<StartPage />));
    await update(direct);
    assert.ok(document.querySelector(SEAT_ENTRY)); assert.ok(button(CODE)); assert.ok(button(FREE));
    assert.equal(button(CONSENT), undefined); assert.equal(button(DELETE), undefined);
    assert.match(document.body.textContent!, /받은 이용권/, 'control: the direct page explains passes');

    await update(store);
    assert.equal(document.querySelector(SEAT_ENTRY), null, 'needs an account seat'); assert.equal(button(CODE), undefined, 'no code entry');
    assert.doesNotMatch(document.body.textContent!, /받은 이용권/, 'no pass to connect');
    assert.ok(button(FREE), 'the way in stays'); assert.ok(button(CONSENT)); assert.equal(button(DELETE), undefined, 'signed out');
    // REQ-STUDIO-MAS-FREE-START: the card says a folder comes first only while none is held.
    const FOLDER_FIRST = /시작하면 작업을 저장할 폴더를 먼저 골라요\./;
    assert.doesNotMatch(document.body.textContent!, FOLDER_FIRST);
    await update({ ...store, freeStart: { age: '14+', pickFolder: true } });
    assert.match(document.body.textContent!, FOLDER_FIRST); assert.ok(button(FREE));
    await act(async () => button(FREE)!.click());
    assert.deepEqual(posts.at(-1), { type: 'freeStartClaim' }, 'the same message; the host opens the panel');
    // "Under 14" and no answer about the offer: there is no code field here, so the under-14 card stays, without a sign-in.
    await update({ ...store, freeStart: undefined, offerUnreadable: true });
    assert.match(document.body.textContent!, /Google/, 'control: without that answer the sign-in is there');
    await update({ ...store, freeStart: undefined, offerUnreadable: true, under14: true });
    assert.match(document.body.textContent!, /보호자와 함께 시작해 주세요/); assert.ok(button(/보호자 안내 보기/)); assert.ok(button(/나이를 잘못 눌렀어요/));
    assert.doesNotMatch(document.body.textContent!, /Google/); assert.equal(button(CODE), undefined);

    // Signing out from the account view after "under 14": the view was opened with a sign-in and must not outlive it.
    const signedIn = { status: 'signedIn', account: { id: 'a', display_name: '테스트', email: 'fixture@example.test' }, passes: [] };
    const LOGOUT = /^로그아웃$/, ACCOUNT = /^내 계정 · 이용권$/, NO_GOOGLE = 'no Google sign-in on the way out';
    for (const [name, young] of [['with the offer', { freeStart: { age: 'under14' }, under14: true }], ['without an answer about it', { freeStart: undefined, offerUnreadable: true, under14: true }]] as const) {
      await act(async () => root.render(<StartPage key={name} />));
      await update({ ...direct, ...young, account: signedIn });
      await act(async () => button(ACCOUNT)!.click());
      assert.match(document.body.textContent!, /내 계정으로 시작하기/, `${name}: the account view`); assert.ok(button(LOGOUT), `${name}: the account view is open`);
      await act(async () => button(LOGOUT)!.click());
      assert.deepEqual(posts.at(-1), { type: 'accountSignOut' });
      for (const account of [{ status: 'signedOut' }, { status: 'waiting' }, { status: 'signedOut' }]) {
        await update({ ...direct, ...young, account });
        assert.doesNotMatch(document.body.textContent!, /Google/, `${name}: ${NO_GOOGLE}`); assert.equal(document.querySelector('.studio-google'), null, `${name}: ${NO_GOOGLE}`);
        assert.ok(button(CODE) || document.querySelector('#course-code'), `${name}: the class code is there`);
      }
      // The old choice is gone: taking the age back shows the plain start page, not the account view.
      await update({ ...direct, freeStart: { age: '14+' } });
      assert.ok(button(FREE), `${name}: the start page is back`); assert.ok(button(CODE));
      // Control: an account that signs out without that answer still finds the sign-in.
      await update({ ...direct, account: signedIn }); await act(async () => button(ACCOUNT)!.click());
      await act(async () => button(LOGOUT)!.click()); await update(direct);
      assert.match(document.body.textContent!, /Google/, 'control: 14 and older signs in again');
    }
    await act(async () => root.render(<StartPage key="store" />));

    await update(store);
    await act(async () => button(CONSENT)!.click());
    assert.deepEqual(posts.at(-1), { type: 'aiConsentReview' });

    await update({ ...store, aiConsent: 'agreed', account: { status: 'signedIn', account: { id: 'a', display_name: '테스트', email: 'fixture@example.test' }, passes: [] } });
    await act(async () => button(DELETE)!.click());
    assert.deepEqual(posts.at(-1), { type: 'accountDelete' });
    // An open project hides the account area; one header button brings it back.
    await update({ ...store, started: true, account: { status: 'signedIn', account: { id: 'a', display_name: '테스트', email: 'fixture@example.test' }, passes: [] }, profile: { kind: 'trial', free: true, id: 'p', name: '무료 체험', coach: '코치', series: '1', workspace: '/w' } });
    if (!button(DELETE)) await act(async () => button(/내 계정 · 이용권/)!.click());
    assert.ok(button(DELETE), 'reachable from the header');

    // The folder question: the store edition runs no programs, and the folder is one the person picked.
    const { FolderConsentDialog } = await import('../webview-ui/src/FolderConsentDialog');
    const question = async (prompt: any) => { await act(async () => root.render(<FolderConsentDialog key={prompt.id} prompt={prompt} onAnswer={() => {}} />)); return document.body.textContent!; };
    const FOREIGN = /작업 폴더가 아니에요/, PROGRAMS = /실행/;
    const asked = await question({ id: 'direct', folder: '/w' }); assert.match(asked, FOREIGN); assert.match(asked, PROGRAMS);
    const inStore = await question({ id: 'store', folder: '/w', storeEdition: true }); assert.doesNotMatch(inStore, FOREIGN); assert.doesNotMatch(inStore, PROGRAMS); assert.match(inStore, /고치기: 파일을 만들고 바꿔요/);
    console.log('PASS store start page: no dead entries, consent and deletion reachable; direct page unchanged');
  } finally { await act(async () => root.unmount()); dom.window.close(); }
}
main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
