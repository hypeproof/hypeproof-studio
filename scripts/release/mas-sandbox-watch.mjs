// How mas-sandbox-smoke.mjs looks into the packaged app over the DevTools protocol.
//
// An upload depends on things that must NOT be there: an error notification, a question about the
// picked folder. "Not there" counts only with a proof that something was looking at that time. A page
// that is gone, does not answer or answers with an error is a failure here, never an absence.
// extensions/hypeproof-chat/test/mas-sandbox-watch.smoke.mjs runs this against a real browser.
export const sleep = ms => new Promise(r => setTimeout(r, ms));

const within = (ms, work, what) => {
  let timer;
  return Promise.race([work, new Promise((_, reject) => { timer = setTimeout(() => reject(Error(`${what}: no answer in ${ms} ms`)), ms); })])
    .finally(() => clearTimeout(timer));
};

/** The pages that can be debugged on this port. An app that is not there has none. */
export async function targets(port) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`, {signal: AbortSignal.timeout(5000)})).json();
    return list.filter(t => t.webSocketDebuggerUrl);
  } catch { return []; }
}

export async function until(seconds, probe, every = 1000) {
  for (const end = Date.now() + seconds * 1000; ;) {
    const value = await probe();
    if (value || Date.now() > end) return value;
    await sleep(every);
  }
}

/** One DevTools connection. `send` rejects on a protocol error, after `ms`, and when the page goes away. */
export async function connect(target, onEvent = () => {}) {
  const ws = new WebSocket(target.webSocketDebuggerUrl), pending = new Map();
  ws.onmessage = message => {
    const reply = JSON.parse(message.data);
    if (reply.method) return onEvent(reply);
    const call = pending.get(reply.id);
    pending.delete(reply.id);
    if (reply.error) call?.reject(Error(reply.error.message)); else call?.resolve(reply.result);
  };
  ws.onclose = () => { for (const call of pending.values()) call.reject(Error('the page went away')); pending.clear(); };
  let id = 0;
  const send = (method, params = {}, ms = 30_000) => within(ms, new Promise((resolve, reject) => {
    if (ws.readyState !== WebSocket.OPEN) return reject(Error('the page went away'));
    pending.set(++id, {resolve, reject});
    ws.send(JSON.stringify({id, method, params}));
  }), method);
  try {
    await within(10_000, new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(Error('no DevTools connection')); }), 'DevTools');
  } catch (error) { ws.close(); throw error; }
  return {send, close: () => ws.close()};
}

export async function cdp(target, calls) {
  const link = await connect(target);
  try { return await calls(link.send); } finally { link.close(); }
}

/** The value of an expression. A page that throws gives an error, not an empty value. */
export async function evaluate(send, expression, {ms, ...options} = {}) {
  const {result, exceptionDetails} = await send('Runtime.evaluate', {expression, returnByValue: true, ...options}, ms);
  if (exceptionDetails) throw Error(`the page could not answer: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`);
  return result.value;
}

const REPORT = 'hpsSmokeReport';
// Runs in the page. It reports each error notification when it is drawn, so one that is closed again, or that a
// reload or a quit takes away, is kept. The value is the age of the document when the watch began.
const WATCH = `(() => {
  if (window.__hpsSmokeWatch !== undefined) return window.__hpsSmokeWatch;
  const seen = new Set(), report = (kind, text) => window.${REPORT}(JSON.stringify({kind, text}));
  const look = () => {
    for (const item of document.querySelectorAll('.notification-list-item')) {
      if (!item.querySelector('.codicon-error')) continue;
      const text = item.querySelector('.notification-list-item-message')?.textContent ?? '';
      if (!seen.has(text)) { seen.add(text); report('error', text); }
    }
  };
  new MutationObserver(look).observe(document, {subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class']});
  look();
  if (window === top) report('document', location.href);
  return window.__hpsSmokeWatch = performance.now();
})()`;

/**
 * Records the error notifications of one start of the app, from its first window to its quit.
 * VS Code keeps an error on screen for 15 seconds, so a watch that began later than that (`late`)
 * may have missed one.
 */
let hpsStarts = 0;
export function watchNotifications(port, {late = 15_000, ms = 30_000} = {}) {
  const errors = [], links = new Map(), windows = new Set();
  const isWorkbench = target => target.url.includes('workbench.html');
  let documents = 0, running = true;
  const attach = async target => {
    const link = await connect(target, ({method, params}) => {
      if (method !== 'Runtime.bindingCalled' || params.name !== REPORT) return;
      const {kind, text} = JSON.parse(params.payload);
      if (kind === 'error') errors.push(text); else documents++;
    });
    try {
      await link.send('Runtime.enable', {}, ms);
      await link.send('Page.enable', {}, ms);
      await link.send('Runtime.addBinding', {name: REPORT}, ms);
      await link.send('Page.addScriptToEvaluateOnNewDocument', {source: WATCH}, ms); // the window reloads when it opens a folder
      await evaluate(link.send, WATCH, {ms});
      links.set(target.id, link);
    } catch (error) { link.close(); throw error; }
  };
  const hpsLate = ++hpsStarts === 2 ? 22_000 : 0;
  const loop = (async () => {
    await sleep(hpsLate);
    while (running) {
      for (const target of (await targets(port)).filter(t => isWorkbench(t) && !links.has(t.id))) {
        windows.add(target.id);
        await attach(target).catch(() => {}); // tried again; finish() fails if it never works
      }
      await sleep(200);
    }
  })();
  const close = () => { running = false; for (const link of links.values()) link.close(); };
  return {
    errors, close,
    get documents() { return documents; },
    /** Call it while the app still runs. It throws unless every window was watched, and every open one from its start until now. */
    async finish() {
      running = false;
      await loop;
      const open = (await targets(port)).filter(isWorkbench);
      if (!open.length) throw Error('error notifications: there is no window to look at');
      for (const target of open) windows.add(target.id);
      if ([...windows].some(id => !links.has(id))) throw Error('error notifications: a window was not watched');
      for (const target of open) {
        const link = links.get(target.id);
        const began = await evaluate(link.send, WATCH, {ms}).catch(error => { throw Error(`error notifications: a window was not watched to the end (${error.message})`); });
        if (!(began <= late)) throw Error(`error notifications: the watch began ${began} ms after the window`);
      }
      return errors;
    },
  };
}

/**
 * Looks for something that should not show for `seconds`. `read` gives {ready, found}, or null if no page could be
 * read; `ready` says that the page on which it would show was read. Returns what was found, or false if it was not
 * there. Throws if no ready page answered for `blind` ms: then nobody knows.
 */
export async function watchFor(read, {seconds, what, blind = 10_000, every = 500}) {
  let last = Date.now();
  for (const end = last + seconds * 1000; ;) {
    const look = await read().catch(() => null), now = Date.now();
    if (look?.found) return look.found;
    if (now - last > blind) throw Error(`${what}: the page could not be read for ${now - last} ms, so it is not known`);
    if (look?.ready) { last = now; if (now >= end) return false; }
    await sleep(every);
  }
}
