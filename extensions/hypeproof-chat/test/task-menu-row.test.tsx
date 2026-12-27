// sidebar-row-inline-task-menu: the real row → menu → title form → host acknowledgment path.
import { click, mountPoint } from './fixtures/mini-dom.mjs';
import './fixtures/posted-bridge.mjs';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import assert from 'node:assert/strict';
import { TaskWorkspace } from '../webview-ui/src/TaskWorkspace';
import type { TaskWorkspaceView } from '../src/taskWorkspaceContract';
for (const name of ['Node', 'Element']) (globalThis as any)[name] ??= (window as any)[name];
(globalThis as any).HTMLElement ??= (window as any).Element;
const posted = () => (globalThis as any).__posted as Array<Record<string, any>>;
const hostSays = (data: unknown) => act(() => (window as any).dispatchEvent({ type: 'message', data, bubbles: false }));
const event = (type: string) => ({ type, bubbles: true, cancelable: true, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} });

async function test_tc_1060_inactive_row_rename_waits_for_its_host_and_retries_safely() {
  const host = mountPoint(), root = createRoot(host);
  let view: TaskWorkspaceView = { scope: 'row-rename', revision: 1, activeTaskId: 'a', sourceSelection: null, tasks: [
    { id: 'a', title: '첫 작업', createdAt: 1, updatedAt: 2, messageCount: 1 },
    { id: 'b', title: '둘째 작업', createdAt: 1, updatedAt: 1, messageCount: 0 },
  ] };
  const move = { allowed: true as const, destinations: [{ ref: 'draw', name: '그림 연습' }, { ref: 'page', name: '<b>홈페이지</b>' }] };
  const render = () => act(() => root.render(<TaskWorkspace view={view} messages={[]} busy={false} error={null} runState={null} taskMove={move} onDismissError={() => {}}><p>대화</p></TaskWorkspace>));
  const config = () => hostSays({ type: 'config', config: { taskWorkspace: view } });
  const input = (): any => host.querySelector('.tw-rename input');
  const titles = () => [...host.querySelectorAll('.tw-task-title')].map((e: any) => e.textContent);
  const start = posted().length;
  const saves = () => posted().slice(start).filter(m => m.type === 'taskRename');
  const openRenameB = async () => {
    await act(() => click(host.querySelectorAll('.tw-task-menu-toggle')[1]));
    const items = host.querySelectorAll('[role="menuitem"]');
    assert.deepEqual([...items].map((e: any) => e.textContent), ['이름 변경', '그림 연습', '<b>홈페이지</b>', '삭제']);
    await act(() => click(items[0]));
  };
  const submit = () => act(() => host.querySelector('.tw-rename').dispatchEvent(event('submit')));
  const realTimeout = globalThis.setTimeout;
  let expire: (() => void) | undefined;
  // Advance only the rename reply deadline; React's scheduling and focus timers remain real.
  globalThis.setTimeout = ((fn: () => void, delay?: number, ...args: unknown[]) => {
    if (delay === 15000) { expire = fn; return realTimeout(() => {}, 15000); }
    return realTimeout(fn, delay, ...args);
  }) as typeof setTimeout;
  try {
    await config(); await render();
    await openRenameB();
    assert.equal(posted().at(-1)?.type, 'taskSelect');
    assert.equal(posted().at(-1)?.id, 'b');
    assert.equal(input(), null, 'delayed selection never edits A');
    assert.deepEqual(titles(), ['첫 작업', '둘째 작업']);
    assert.equal(saves().length, 0);
    // A refused selection must not leave a rename queued for an unrelated later visit.
    await hostSays({ type: 'taskWorkspaceError', error: '작업을 열지 못했어요. 다시 시도해 주세요.' });
    view = { ...view, activeTaskId: 'b', revision: 2 };
    await config(); await render();
    assert.equal(input(), null, 'failed selection cancels the queued editor');
    view = { ...view, activeTaskId: 'a', revision: 3 };
    await config(); await render();
    await openRenameB();
    assert.equal(input(), null);
    view = { ...view, activeTaskId: 'b', revision: 4 };
    await render(); // Workspace acknowledgment precedes bridge config, as in production.
    assert.equal(input().value, '둘째 작업');
    // mini-dom does not reflect an input's default type; React needs it to handle typing.
    input().type = 'text';
    await act(() => { input().value = '새 이름'; input().dispatchEvent(event('input')); });
    await submit();
    assert.equal(saves().length, 1, 'the rename form sends exactly one save');
    const first = saves()[0];
    assert.equal(first.taskId, 'b', 'explicit target survives delayed bridge config');
    assert.equal(first.title, '새 이름');
    assert.deepEqual(titles(), ['첫 작업', '둘째 작업'], 'no optimistic title mutation');
    await config();
    await hostSays({ type: 'taskRenameResult', requestId: first.requestId, taskId: 'b', saved: false });
    assert.equal(input().value, '새 이름');
    assert.match(host.querySelector('#task-rename-error').textContent, /다시 시도/);
    await submit();
    const lost = saves()[1];
    assert.notEqual(lost.requestId, first.requestId);
    assert.ok(expire, 'the pending save has a reply deadline');
    await act(() => expire!());
    assert.equal(input().value, '새 이름');
    assert.match(host.querySelector('#task-rename-error').textContent, /확인하지 못.*다시 시도/);
    await submit();
    const retry = saves()[2];
    assert.notEqual(retry.requestId, lost.requestId);
    assert.equal(retry.taskId, 'b');
    assert.equal(retry.title, '새 이름');
    await hostSays({ type: 'taskRenameResult', requestId: lost.requestId, taskId: 'b', saved: true });
    await hostSays({ type: 'taskRenameResult', requestId: retry.requestId, taskId: 'a', saved: true });
    assert.ok(input(), 'late and foreign-task replies cannot close the current editor');
    assert.equal(input().value, '새 이름');
    assert.deepEqual(titles(), ['첫 작업', '둘째 작업']);
    await submit();
    assert.equal(saves().length, 3, 'pending save suppresses duplicate submission');
    view = { ...view, revision: 5, tasks: view.tasks.map(t => t.id === 'b' ? { ...t, title: retry.title } : t) };
    await config(); await render();
    await hostSays({ type: 'taskRenameResult', requestId: retry.requestId, taskId: 'b', saved: true });
    assert.equal(input(), null);
    assert.deepEqual(titles(), ['첫 작업', '새 이름'], 'only host-acknowledged B changes');
  } finally {
    globalThis.setTimeout = realTimeout;
    await act(() => root.unmount());
  }
}

test_tc_1060_inactive_row_rename_waits_for_its_host_and_retries_safely().then(() => {
  console.log('PASS ' + test_tc_1060_inactive_row_rename_waits_for_its_host_and_retries_safely.name);
  process.exit(0);
}, error => { console.error(error); process.exit(1); });
