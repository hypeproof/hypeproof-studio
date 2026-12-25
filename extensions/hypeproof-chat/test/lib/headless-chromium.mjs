// Headless Chromium over CDP, for smokes that must read computed styles (the cascade), not
// declarations. Never opens a window and never touches the desktop: chrome-headless-shell only,
// a throwaway profile, pseudo-classes forced through the DevTools protocol (no synthetic input).
import { startSession } from './headless-session.mjs';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';

export function findChromium() {
  for (const env of [process.env.HEADLESS_CHROMIUM, process.env.CHROME_PATH]) if (env && existsSync(env)) return env;
  const roots = [join(homedir(), 'Library/Caches/ms-playwright'), join(homedir(), '.cache/ms-playwright')];
  for (const root of roots) {
    if (!existsSync(root)) continue;
    const dirs = readdirSync(root).filter((d) => d.startsWith('chromium_headless_shell-')).sort().reverse();
    for (const d of dirs) {
      try {
        const out = execFileSync('find', [join(root, d), '-name', 'chrome-headless-shell', '-type', 'f'], { encoding: 'utf8' }).trim().split('\n')[0];
        if (out) return out;
      } catch { /* try the next one */ }
    }
  }
  // CI runners (ubuntu-latest) ship Google Chrome on PATH; `--headless=new` is applied by launch().
  for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
    for (const dir of (process.env.PATH ?? '').split(delimiter)) {
      const candidate = join(dir, name);
      if (dir && existsSync(candidate)) return candidate;
    }
  }
  return null;
}

// For load(html, { appReady }): a script placed before the page's first <script> that wraps the page's own
// acquireVsCodeApi stub, so every message type the page posts is recorded in window.__hpsPosted (a Set) whatever the stub
// does with its messages. load() then waits for the surface's ready type: `ready` for the App, `startReady` for StartPage.
const READY_PROBE = `<script>(()=>{let f;window.__hpsPosted=new Set();Object.defineProperty(window,'acquireVsCodeApi',{configurable:true,get:()=>f&&(()=>{const api=f();const post=api.postMessage;return {...api,getState:(...a)=>api.getState(...a),setState:(...a)=>api.setState(...a),postMessage:(m)=>{if(m&&typeof m.type==='string')window.__hpsPosted.add(m.type);return post.call(api,m);}};}),set:(v)=>{f=v;}});})();</script>`;
/** The ready message each surface posts once its host-message listener is registered. */
export const READY_TYPES = { app: 'ready', start: 'startReady' };
export function withReadyProbe(html) {
  const at = html.indexOf('<script');
  if (at < 0) throw new Error('appReady load: the page has no <script> to mount the App');
  return html.slice(0, at) + READY_PROBE + html.slice(at);
}

// A cold Chrome start on a busy CI runner can take longer than a warm local one: wait up to
// 30 s, then retry once with a fresh profile before failing.
// `args`: extra Chromium flags (e.g. --site-per-process and --host-resolver-rules for real cross-site origins).
export async function launch(bin, attempt = 1, { args = [] } = {}) {
  const session = await startSession(bin, args);
  if (!session) {
    if (attempt < 2) return launch(bin, attempt + 1, { args });
    throw new Error('headless Chromium did not start');
  }
  const { port } = session;
  let ws, closing;
  const close = () => closing ??= (async () => {
    try { ws?.close(); } catch { /* gone */ }
    await session.close();
  })();
  try {
    const tabs = await (await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(15000) })).json();
    ws = new WebSocket(tabs.find(t => t.type === 'page').webSocketDebuggerUrl);
    let timer;
    try {
      return await Promise.race([attach(ws, port, close), new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('headless browser connection timed out')), 15000);
      })]);
    } finally { clearTimeout(timer); }
  } catch (error) {
    await close();
    throw error;
  }
}

async function attach(ws, port, close) {
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const pending = new Map();
  const listeners = new Set();
  ws.onclose = () => {
    for (const [, reject] of pending.values()) reject(new Error('headless browser disconnected'));
    pending.clear();
  };
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.method) for (const fn of [...listeners]) fn(m);
    if (m.id && pending.has(m.id)) { const [res, rej] = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result); }
  };
  // `sessionId` addresses an attached target (an out-of-process iframe); omit it for the page itself.
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
    if (ws.readyState !== WebSocket.OPEN) return rej(new Error('headless browser disconnected'));
    const i = ++id;
    pending.set(i, [res, rej]);
    ws.send(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  // Resolves with the first protocol event for which `match` is true; rejects after `ms`.
  const waitForEvent = (match, what, ms = 15000) => new Promise((res, rej) => {
    const t = setTimeout(() => { listeners.delete(fn); rej(new Error(`timed out after ${ms} ms waiting for ${what}`)); }, ms);
    const fn = (m) => { if (match(m)) { clearTimeout(t); listeners.delete(fn); res(m); } };
    listeners.add(fn);
  });
  await send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
  // A host with no network leaves navigator.onLine false; latency 0 does not change that, latency 1 does.
  await send('Network.emulateNetworkConditions', { offline: false, latency: 1, downloadThroughput: -1, uploadThroughput: -1 });
  await send('Page.enable'); await send('DOM.enable'); await send('CSS.enable'); await send('Runtime.enable');
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'evaluate failed');
    return r.result.value;
  };
  return {
    send, evaluate, waitForEvent,
    // The DevTools port: a test can open the browser-level endpoint too (CGP-SHELL-R-026 root-session popups).
    port,
    onEvent(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    // For a test whose page holds a sandboxed iframe, once before the first load(). A document written into about:blank has
    // no site, and Chrome 159 ends as a whole at such an iframe, even an empty one ("Check failed: has_site_"); the headless
    // shell and Chrome up to 156 do not. Seen as "headless browser disconnected" on the CI runner only (#5109).
    async leaveBlank() {
      const loaded = waitForEvent((m) => m.method === 'Page.loadEventFired', 'the empty start page');
      await send('Page.navigate', { url: 'data:text/html,' });
      await loaded;
    },
    // One document at a time. `forcedColors` and `dark` are media emulation, not class names.
    // `appReady` (true or 'app' for the App, 'start' for StartPage, whose listener posts `startReady` in the same effect):
    // the page mounts the surface (webview-ui/src/main.tsx) and the test then sends it host messages. The App
    // registers its message listener and posts `ready` in the same effect, so a message sent before `ready` is lost, and the
    // App stays on its disconnected screen (CI, #4017). With `appReady`, load() resolves only after the App posted `ready`.
    async load(html, { width = 1420, height = 800, forcedColors = false, dark = true, appReady = false } = {}) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: forcedColors ? 'active' : 'none' }, { name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
      const { frameTree } = await send('Page.getFrameTree');
      await send('Page.setDocumentContent', { frameId: frameTree.frame.id, html: appReady ? withReadyProbe(html) : html });
      await new Promise((r) => setTimeout(r, 50));
      if (appReady) {
        const type = READY_TYPES[appReady === true ? 'app' : appReady];
        if (!type) throw new Error(`appReady: unknown surface ${JSON.stringify(appReady)}`);
        for (const end = Date.now() + 15000; !(await evaluate(`!!window.__hpsPosted && window.__hpsPosted.has(${JSON.stringify(type)})`)); ) {
          if (Date.now() > end) throw new Error(`the page never posted ${type} (appReady load)`);
          await new Promise((r) => setTimeout(r, 20));
        }
      }
    },
    // Matches `selector` and forces :focus-visible on the first hit, then reads computed styles.
    async focusVisibleStyle(selector, props = ['outline-width', 'outline-style', 'outline-color', 'outline-offset'], states = [], focus = true) {
      const { root } = await send('DOM.getDocument', { depth: 0 });
      const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector });
      if (!nodeId) throw new Error(`no element for ${selector}`);
      await send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [...(focus ? ['focus-visible'] : []), ...states] });
      const { object } = await send('DOM.resolveNode', { nodeId });
      const r = await send('Runtime.callFunctionOn', {
        objectId: object.objectId, returnByValue: true,
        functionDeclaration: `function (props) { const s = getComputedStyle(this); const o = {}; for (const p of props) o[p] = p === 'descendant-colors' ? [...this.querySelectorAll('*')].map(e => getComputedStyle(e).color) : s.getPropertyValue(p); return o; }`,
        arguments: [{ value: props }],
      });
      await send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] });
      return r.result.value;
    },
    close,
  };
}
