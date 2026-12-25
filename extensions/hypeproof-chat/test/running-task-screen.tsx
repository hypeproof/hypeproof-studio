// Mounted production App; clicks, typing and Enter use React's DOM event path.
import { click, mountPoint } from './fixtures/mini-dom.mjs';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '../webview-ui/src/App';
for (const name of ['Node', 'Element', 'HTMLElement']) (globalThis as any)[name] ??= (window as any).Element;
export async function mountScreen() {
  const host: any = mountPoint(), root = createRoot(host);
  await act(async () => root.render(<App />));
  const visible = (el: any) => {
    for (let p = el; p && p !== host; p = p.parentNode) if (p.hasAttribute?.('hidden') || p.style?.display === 'none') return false;
    return true;
  };
  const all = (selector: string) => host.querySelectorAll(selector).filter(visible);
  return {
    all,
    text: () => all('#task-conversation').map((e: any) => e.findAll((n: any) => visible(n) && n.childNodes.every((c: any) => c.nodeType === 3)).map((n: any) => n.textContent).join('')).join(''),
    title: () => all('.tw-heading h1')[0]?.textContent,
    receive: (data: any) => act(async () => { window.dispatchEvent({ type: 'message', data, bubbles: false } as any); }),
    click: (el: any) => act(async () => { if (!el) throw Error('missing visible control'); click(el); }),
    enter: (el: any) => act(async () => { el.dispatchEvent({ type: 'keydown', key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true, preventDefault() {}, stopPropagation() {} }); }),
    close: async () => { await act(async () => root.unmount()); host.remove(); },
  };
}
