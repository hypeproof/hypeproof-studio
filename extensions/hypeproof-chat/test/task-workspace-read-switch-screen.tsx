// Mounted production TaskWorkspace on the minimal DOM; the owner task's run and error come in as props
// exactly as App passes them, the host's taskReadOnly arrives as a window message.
import { click, mountPoint } from './fixtures/mini-dom.mjs';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { TaskWorkspace } from '../webview-ui/src/TaskWorkspace';
for (const name of ['Node', 'Element', 'HTMLElement']) (globalThis as any)[name] ??= (window as any).Element;

const view = {
  scope: 's', revision: 1, activeTaskId: 't1', sourceSelection: null,
  tasks: [
    { id: 't1', title: '실행 작업', createdAt: 1, updatedAt: 2, messageCount: 2 },
    { id: 't2', title: '읽을 작업', createdAt: 1, updatedAt: 1, messageCount: 2 },
  ],
};
const taskReadOnly = { type: 'taskReadOnly', scope: 's', ownerTaskId: 't1', task: { id: 't2', title: '읽을 작업', draft: { text: '질문', images: [], queued: null },
  messages: [{ id: 'q', role: 'user', content: '분수 질문', createdAt: 1 }, { id: 'a', role: 'assistant', content: '분모를 확인해요.', createdAt: 2 }] } };

export async function mountWorkspace(initial: { busy: boolean; runState: string | null; error: string | null }) {
  const host: any = mountPoint(), root = createRoot(host);
  let state = { ...initial };
  const draw = () => root.render(<TaskWorkspace view={view as any} messages={[]} busy={state.busy} error={state.error} runState={state.runState as any}
    onDismissError={() => { state = { ...state, error: null }; draw(); }}><div /></TaskWorkspace>);
  await act(async () => draw());
  const all = (selector: string) => host.querySelectorAll(selector);
  return {
    all,
    set: (next: Partial<typeof state>) => act(async () => { state = { ...state, ...next }; draw(); }),
    openRead: () => act(async () => { window.dispatchEvent({ type: 'message', data: taskReadOnly, bubbles: false } as any); }),
    click: (el: any) => act(async () => { if (!el) throw Error('missing control'); click(el); }),
    close: async () => { await act(async () => root.unmount()); host.remove(); },
  };
}
