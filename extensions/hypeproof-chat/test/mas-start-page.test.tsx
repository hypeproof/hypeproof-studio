// REQ-STUDIO-MAS-DISTRIBUTION: the store build's start page offers nothing that can only refuse. The direct page is the control.
import React, { act } from 'react';
import assert from 'node:assert/strict';
import { createRoot } from 'react-dom/client';
import { createRequire } from 'node:module';
const { JSDOM } = createRequire(process.cwd() + '/package.json')('jsdom');
const dom = new JSDOM('<div id="root"></div>', { url: 'https://studio.invalid', pretendToBeVisual: true });
Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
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

    await update(store);
    assert.equal(document.querySelector(SEAT_ENTRY), null, 'needs an account seat'); assert.equal(button(CODE), undefined, 'no code entry');
    assert.ok(button(FREE), 'the way in stays'); assert.ok(button(CONSENT)); assert.equal(button(DELETE), undefined, 'signed out');
    await act(async () => button(CONSENT)!.click());
    assert.deepEqual(posts.at(-1), { type: 'aiConsentReview' });

    await update({ ...store, aiConsent: 'agreed', account: { status: 'signedIn', account: { id: 'a', display_name: '테스트', email: 'fixture@example.test' }, passes: [] } });
    await act(async () => button(DELETE)!.click());
    assert.deepEqual(posts.at(-1), { type: 'accountDelete' });
    // An open project hides the account area; one header button brings it back.
    await update({ ...store, started: true, account: { status: 'signedIn', account: { id: 'a', display_name: '테스트', email: 'fixture@example.test' }, passes: [] }, profile: { kind: 'trial', free: true, id: 'p', name: '무료 체험', coach: '코치', series: '1', workspace: '/w' } });
    if (!button(DELETE)) await act(async () => button(/내 계정 · 이용권/)!.click());
    assert.ok(button(DELETE), 'reachable from the header');
    console.log('PASS store start page: no dead entries, consent and deletion reachable; direct page unchanged');
  } finally { await act(async () => root.unmount()); dom.window.close(); }
}
main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
