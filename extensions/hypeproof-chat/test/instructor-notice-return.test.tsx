import React, { act } from 'react';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { flushSync } from 'react-dom';
const { JSDOM } = createRequire(process.cwd() + '/package.json')('jsdom');
const dom = new JSDOM('<div id="root"></div>', { url: 'https://studio.invalid' });
const posted: any[] = [];
Object.assign(globalThis, {
  window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true,
  HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node,
  KeyboardEvent: dom.window.KeyboardEvent, MouseEvent: dom.window.MouseEvent, FocusEvent: dom.window.FocusEvent,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  // The header menu focuses its first item after a frame; jsdom has no animation frames, so a timeout stands in.
  requestAnimationFrame: (cb: (t: number) => void) => setTimeout(() => cb(Date.now()), 0),
  cancelAnimationFrame: (id: number) => clearTimeout(id),
});
(window as any).acquireVsCodeApi = () => ({ postMessage: (m: any) => posted.push(m), getState: () => undefined, setState: () => {} });

const noop = () => {};
const PROPS = {
  messages: [], streaming: false, streamingId: null, error: null, errorRequestId: null, errorRunbookUrl: null, canRetryLast: false,
  pageNotice: null, aiNotice: null, stopNotice: null, openWorldId: null, publish: null, incomingImage: null,
  onSend: noop, onRetry: noop, onRetryLast: noop, onDismissError: noop, onCancel: noop, onClear: noop,
  onSetToken: noop, onSettings: noop, onRunCode: noop, onNamingRitual: noop, onSaveCoach: noop,
  onReportProblem: noop, onInstallUpdate: noop, onDismissUpdate: noop, onPublish: noop,
  onEditResend: () => true,
} as any;

// The instructor seat as the host now sends it: the Chalk tab flag, the seat label and the return flag.
const instructorSeat = (extra: Record<string, unknown> = {}) => ({
  chalkInstructorTab: true,
  instructorSeatLabel: '강사 모드',
  ...extra,
}) as any;

/** Same real-click helper as start-page-single-sign-in.test.tsx: the click runs through React's event path. */
const realClick = async (button: Element) => {
  const flush = () => flushSync(() => {});
  button.addEventListener('click', flush, { once: true });
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = false;
  try { (button as HTMLButtonElement).click(); } finally { (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; }
  await act(async () => {});
};
const label = (b: Element) => b.textContent?.replace(/→/g, '').trim() ?? '';
const buttonsNamed = (text: string) => [...document.querySelectorAll('button')].filter((b) => label(b) === text);
const returnedCount = () => posted.filter((m) => m?.type === 'returnToLearnerSeat').length;

async function main() {
  const { createRoot } = await import('react-dom/client');
  const { ChatPanel } = await import('../webview-ui/src/ChatPanel');
  const root = createRoot(document.getElementById('root')!);
  const draw = async (config: any) => act(async () => root.render(<ChatPanel {...PROPS} config={config} instructor={false} />));

  // 1. The instructor seat draws the band: the seat label and the 학생 모드로 돌아가기 button.
  await draw(instructorSeat({ instructorReturn: true }));
  const band = document.querySelector('.hps-instructor-band');
  assert.ok(band, 'the instructor band is drawn on the 강사 모드 tab (instructorReturn: true)');
  assert.equal(document.querySelector('[data-testid="instructor-seat"]')?.textContent, '강사 모드', 'the band shows the seat label');
  const back = buttonsNamed('학생 모드로 돌아가기');
  assert.equal(back.length, 1, 'the band has one 학생 모드로 돌아가기 button, found ' + back.length);

  // 2. A real click on the button posts returnToLearnerSeat exactly once.
  const before = returnedCount();
  await realClick(back[0]!);
  assert.equal(returnedCount() - before, 1, 'the band button posts returnToLearnerSeat once');

  // 3. The … menu opens and its one item posts returnToLearnerSeat once.
  const toggle = document.querySelector('button[aria-label="대화 메뉴"]');
  assert.ok(toggle, 'the … menu toggle is drawn in the band');
  await realClick(toggle!);
  const item = [...document.querySelectorAll('[role="menuitem"]')].filter((b) => label(b) === '학생 모드로 돌아가기');
  assert.equal(item.length, 1, 'the … menu has one 학생 모드로 돌아가기 item, found ' + item.length);
  const beforeMenu = returnedCount();
  await realClick(item[0]!);
  assert.equal(returnedCount() - beforeMenu, 1, 'the menu item posts returnToLearnerSeat once');

  // 4. Without the return flag the band is not drawn (the field is the only switch).
  await draw(instructorSeat());
  assert.equal(document.querySelector('.hps-instructor-band'), null, 'no instructorReturn: no band');
  assert.equal(buttonsNamed('학생 모드로 돌아가기').length, 0, 'no instructorReturn: no return button');

  console.log('PASS instructor notice band returns to the learner seat');
  await act(async () => root.unmount());
  dom.window.close();
}
main().then(() => process.exit(0), (error) => {
  console.error(error);
  dom.window.close();
  process.exit(1);
});
