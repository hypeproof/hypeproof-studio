// How mas-sandbox-smoke.mjs looks into the packaged app and at the Mac it runs on.
//
// Each function here gives an observation or throws. None turns "could not look" into an empty or a
// negative answer; mas-sandbox-gate.mjs then stops the upload. The names with "maybe" are the
// exception, for polling until something shows up.
// extensions/hypeproof-chat/test/mas-sandbox-watch.smoke.mjs runs this against a real browser and a
// real Node inspector, over the same DevTools protocol as the packaged app.
import fs from 'node:fs';
import {within} from './mas-sandbox-gate.mjs';

export const sleep = ms => new Promise(r => setTimeout(r, ms));

// Nothing listens on the port: null. Any other trouble throws.
async function ask(port, what) {
  let response;
  try { response = await fetch(`http://127.0.0.1:${port}/json/${what}`, {signal: AbortSignal.timeout(5000)}); } catch (error) {
    if (error.cause?.code === 'ECONNREFUSED') return null;
    throw error;
  }
  if (!response.ok) throw Error(`DevTools ${what}: HTTP ${response.status}`);
  return response.json();
}

/** The pages that can be debugged on this port. Nothing listens there: none. Any other trouble throws. */
export const targets = async port => (await ask(port, 'list') ?? []).filter(t => t.webSocketDebuggerUrl);
export const maybeTargets = port => targets(port).catch(() => []);

export async function until(seconds, probe, every = 1000) {
  for (const end = Date.now() + seconds * 1000; ;) {
    const value = await probe();
    if (value || Date.now() > end) return value;
    await sleep(every);
  }
}

/** One DevTools connection. `send` rejects on a protocol error, after `ms`, and when the page goes away. */
export async function connect({webSocketDebuggerUrl}, onEvent = () => {}, onClose = () => {}) {
  const ws = new WebSocket(webSocketDebuggerUrl), pending = new Map();
  ws.onmessage = message => {
    const reply = JSON.parse(message.data);
    if (reply.method) return onEvent(reply);
    const call = pending.get(reply.id);
    pending.delete(reply.id);
    if (reply.error) call?.reject(Error(reply.error.message)); else call?.resolve(reply.result);
  };
  ws.onclose = () => { for (const call of pending.values()) call.reject(Error('the page went away')); pending.clear(); onClose(); };
  let id = 0;
  const send = (method, params = {}, ms = 30_000, sessionId) => within(ms, new Promise((resolve, reject) => {
    if (ws.readyState !== WebSocket.OPEN) return reject(Error('the page went away'));
    pending.set(++id, {resolve, reject});
    ws.send(JSON.stringify({id, method, params, sessionId}));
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

const REPORT = 'hpsSmokeReport', CONTROL = 'HPS smoke control';
// Runs in every document of a window. It reports each error notification when it is drawn, so one that is closed
// again, or that a reload or a quit takes away, is kept. It first reports the age of the document at that moment.
const WATCH = `(() => {
  if (window !== top || window.__hpsSmokeWatch) return;
  window.__hpsSmokeWatch = true;
  const seen = new Set(), report = (kind, value) => window.${REPORT}(JSON.stringify({kind, value}));
  const look = () => {
    for (const item of document.querySelectorAll('.notification-list-item')) {
      if (!item.querySelector('.codicon-error')) continue;
      const text = item.querySelector('.notification-list-item-message')?.textContent ?? '';
      if (!seen.has(text)) { seen.add(text); report('error', text); }
    }
  };
  report('document', performance.now());
  new MutationObserver(look).observe(document, {subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class']});
  look();
})()`;

/**
 * Records the error notifications of one start of the app, from its first window to its quit.
 *
 * The app itself reports each window that it opens or closes, and each page in it. What was not covered
 * is kept here and not in the page, so a reload, another window or a quit cannot take it away: every page
 * of every window must have reported in, and early enough. VS Code keeps an error on screen for 15
 * seconds (`late`). `blind` is how long the app may take to answer after its DevTools port opened.
 * At the end the app shows one error on purpose. It must be recorded within `proof` seconds: that this
 * version of VS Code draws a notification the way WATCH looks for it is seen, not assumed.
 */
let hpsStarts = 0;
export function watchNotifications(port, {late = 15_000, blind = 5000, ms = 30_000, every = 100, proof = 20} = {}) {
  const errors = [], gaps = new Set(), windows = new Map(), sessions = new Map();
  const isWorkbench = target => target.type === 'page' && target.url.includes('workbench.html');
  let app, documents = 0, stopped = false, finished = false, closed = false;
  const gap = text => { if (!finished && !closed) gaps.add(text); };
  const isControl = text => text.includes(CONTROL);
  const reported = window => window.reported && [...window.pages.values()].every(Boolean);
  const left = (window, id) => { if (window.pages.get(id) === false) gap('a page was gone before it was watched'); window.pages.delete(id); };

  async function install(targetId, window) {
    try {
      const {sessionId} = await app.send('Target.attachToTarget', {targetId, flatten: true}, ms);
      sessions.set(sessionId, window);
      window.send = (method, params) => app.send(method, params, ms, sessionId);
      await window.send('Page.enable');
      if ((await window.send('Page.getFrameTree')).frameTree.frame.id !== targetId) throw Error('the window has another main frame');
      await window.send('Runtime.enable');
      await window.send('Runtime.addBinding', {name: REPORT});
      await window.send('Page.addScriptToEvaluateOnNewDocument', {source: WATCH}); // the window reloads when it opens a folder
      await evaluate(window.send, WATCH);
    } catch (error) { window.trouble = error.message; } // its page has then not reported in, which is a gap
  }

  function onEvent({method, params, sessionId}) {
    if (method === 'Target.targetCreated' || method === 'Target.targetInfoChanged') {
      const {targetId} = params.targetInfo;
      if (!isWorkbench(params.targetInfo) || windows.has(targetId)) return;
      const window = {id: targetId, seen: Date.now(), pages: new Map()}; // the script contexts of its pages: has the page reported in?
      windows.set(targetId, window);
      window.installed = install(targetId, window);
    } else if (method === 'Target.targetDestroyed') {
      const window = windows.get(params.targetId);
      if (window && (!reported(window) || Date.now() - window.detached > 1000)) gap('a window was gone before it was watched');
    } else if (method === 'Target.detachedFromTarget' && sessions.has(params.sessionId)) sessions.get(params.sessionId).detached = Date.now(); // the window closes now, or finish() finds it open
    const window = sessions.get(sessionId);
    if (!window) return;
    if (method === 'Runtime.executionContextCreated') {
      const {id, origin, auxData} = params.context;
      if (auxData?.isDefault && auxData.frameId === window.id && origin !== '://') window.pages.set(id, false); // '://' is the empty page before the first one
    } else if (method === 'Runtime.executionContextDestroyed') left(window, params.executionContextId);
    else if (method === 'Runtime.executionContextsCleared') for (const id of [...window.pages.keys()]) left(window, id);
    else if (method === 'Runtime.bindingCalled' && params.name === REPORT) {
      const {kind, value} = JSON.parse(params.payload);
      if (kind === 'error') return errors.push(value);
      documents++;
      window.pages.set(params.executionContextId, true);
      if (!(value <= late)) gap(`the watch began ${Math.round(value)} ms after the page`);
      // The first page that is watched must be the one that was open when the window was first seen.
      if (!window.reported && Date.now() - value > window.seen + 250) gap('a window changed its page before it was watched');
      window.reported = true;
    }
  }

  const hpsLate = ++hpsStarts === 2 ? 22_000 : 0;
  const linked = (async () => {
    await sleep(hpsLate);
    for (let shut = Date.now(); !app && !stopped; await sleep(every)) {
      const version = await ask(port, 'version').catch(() => undefined);
      if (version === null) shut = Date.now(); // the app has not come so far that it could open a window
      if (!version) continue;
      const link = await connect(version, onEvent, () => gap('the connection to the app was lost')).catch(() => null);
      if (!link) continue;
      app = link;
      await app.send('Target.setDiscoverTargets', {discover: true}, ms).catch(error => gap(`the windows are not known (${error.message})`));
      if (Date.now() - shut > blind) gap(`the windows were not known for ${Date.now() - shut} ms`);
    }
  })();

  return {
    errors,
    get documents() { return documents; },
    /** Call it while the app still runs. `show` makes the app show an error with this text; then every open window is looked at once more. */
    async finish(show) {
      stopped = true;
      await linked;
      try {
        if (!app) throw Error('the app did not answer');
        await show(CONTROL);
        if (!await until(proof, () => errors.some(isControl), 100)) throw Error('an error that was shown on purpose was not recorded');
        const open = (await app.send('Target.getTargets', {}, ms)).targetInfos.filter(isWorkbench);
        if (!open.length) throw Error('there is no window to look at');
        for (const {targetId} of open) {
          const window = windows.get(targetId);
          await window?.installed;
          if (!window || window.detached || !window.pages.size || !reported(window) || await evaluate(window.send, 'window.__hpsSmokeWatch === true') !== true) throw Error(window?.trouble ?? 'a page has not reported in');
        }
      } catch (error) { gap(`a window was not watched to the end (${error.message})`); }
      finished = true;
    },
    /** The error notifications of this start, with those of its quit. It throws unless all of it was watched. */
    result() {
      const missing = finished ? [...gaps] : [...gaps, 'a start was not watched to its end'];
      if (missing.length) throw Error(`error notifications: ${missing.join('; ')}`);
      return errors.filter(text => !isControl(text));
    },
    close() { stopped = closed = true; app?.close(); },
  };
}

/**
 * Looks for something that should not show for `seconds`. `read` gives {ready, found}; `ready` says that the page on
 * which it would show was read. Returns what was found, or false if it was not there. Throws if no ready page
 * answered for `blind` ms: then nobody knows.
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

const isWebview = target => target.url.startsWith('vscode-webview://') && !target.type.includes('worker');
const inPage = expression => `(d => { ${expression} })(document.querySelector('iframe#active-frame')?.contentDocument ?? document)`;

/** Evaluates `expression` (with `d`, the page's document) in the app's own pages. The first true value, or false: not there, or not readable. */
export async function maybeInPages(port, expression) {
  for (const target of (await maybeTargets(port)).filter(isWebview)) {
    const value = await cdp(target, send => evaluate(send, inPage(expression), {userGesture: true, ms: 5000})).catch(() => null);
    if (value) return value;
  }
  return false;
}

/** Whether Studio asks what its AI may do in the folder. It answers the question, to see the rest. */
export function folderQuestion(port, {seconds = 30, isPage = isWebview, ms = 5000, ...times} = {}) {
  const question = inPage("const b = d.querySelector('[data-folder-full]'); b?.click(); return {ready: !!d.querySelector('textarea'), found: !!b};");
  return watchFor(async () => {
    const looks = []; // one page that does not answer could be the one with the question
    for (const target of (await targets(port)).filter(isPage)) looks.push(await cdp(target, send => evaluate(send, question, {userGesture: true, ms})));
    return {ready: looks.some(look => look.ready), found: looks.some(look => look.found)};
  }, {seconds, what: 'the question about the folder', ...times});
}

/**
 * Whether the keys of New Terminal open one: `count` gives the number of terminals, and the window must not show one.
 * The window also gets the keys that are pressed in the chat.
 */
export async function terminalOpens(inWorkbench, pressKeys, count, wait = 5000) {
  await inWorkbench(send => evaluate(send, `window.__hpsKeys = 0;
    addEventListener('keydown', e => { if (e.ctrlKey && e.shiftKey && !['Control', 'Shift'].includes(e.key)) window.__hpsKeys++; }, true)`));
  await pressKeys();
  await sleep(wait);
  const [opens, keys] = await inWorkbench(send => evaluate(send,
    "[document.querySelector('.terminal-outer-container, .integrated-terminal, .terminal-wrapper') !== null, window.__hpsKeys]"));
  const open = await count();
  if (!Number.isInteger(open)) throw Error(`the number of terminals is not known: ${open}`);
  if (opens || open > 0) return true;
  if (!(keys > 0)) throw Error('the keys of New Terminal did not reach the app, so it is not known');
  return false;
}

/** The value of an expression in a Node process that listens on one of these inspector ports. */
export async function inNode(ports, expression, {seconds = 60, ms} = {}) {
  const host = await until(seconds, async () => {
    for (const port of ports) { const [found] = await maybeTargets(port); if (found) return found; }
  });
  if (!host) throw Error('no extension host to ask');
  return cdp(host, send => evaluate(send, expression, {ms}));
}

/**
 * What a Node process of the app, and a program that it starts, can do in a folder: 'ok', or the error code of a
 * refusal. 'EPERM' is the sandbox. A program that did not run, or failed for another reason, throws.
 */
export const folderAccess = (ports, folder, name, options) => inNode(ports, `(() => {
  const fs = process.getBuiltinModule('fs'), {spawnSync} = process.getBuiltinModule('child_process');
  const folder = ${JSON.stringify(folder)}, file = folder + '/' + ${JSON.stringify(name)};
  const attempt = work => { try { return work(); } catch (error) { if (error.code && error.syscall) return error.code; throw error; } };
  const list = attempt(() => { fs.readdirSync(folder); return 'ok'; });
  const write = attempt(() => { fs.writeFileSync(file, 'written'); return fs.readFileSync(file, 'utf8') === 'written' ? 'ok' : 'lost'; });
  const ls = spawnSync('/bin/ls', [folder], {encoding: 'utf8', env: {LC_ALL: 'C'}, timeout: 20000});
  const child = ls.status === 0 ? 'ok' : ls.status > 0 && ls.stderr.includes('Operation not permitted') ? 'EPERM' : undefined;
  if (!child) throw Error('ls did not answer: ' + (ls.error ?? ls.signal ?? ls.stderr));
  return {list, write, child};
})()`, options);

/** Whether the app stored its access to a folder below its own data folder `root`. macOS lets only the app look there. */
export const folderRemembered = (ports, root, folder, options) => inNode(ports, `(() => {
  const fs = process.getBuiltinModule('fs'), root = ${JSON.stringify(root)};
  return fs.readdirSync(root).some(name => {
    let stored;
    try { stored = fs.readFileSync(root + '/' + name + '/hpsFolderAccess.json', 'utf8'); } catch (error) { if (['ENOENT', 'ENOTDIR'].includes(error.code)) return false; throw error; }
    return JSON.parse(stored).some(f => f.path === ${JSON.stringify(folder)} && !!f.bookmark);
  });
})()`, options);

// VS Code's API, as the extension in this file gets it.
const API = extension => `process.getBuiltinModule('module')._load('vscode', {filename: ${JSON.stringify(extension)}}, false)`;

/** Makes the app show an error notification. */
export const showError = (ports, extension, text) => inNode(ports, `void ${API(extension)}.window.showErrorMessage(${JSON.stringify(text)})`);

/** How many terminals the app has, also those that are not on screen. */
export const terminals = (ports, extension) => inNode(ports, `${API(extension)}.window.terminals.length`);

/** Whether a path is there. Only ENOENT says no: a path that cannot be looked at throws. */
export function exists(file) {
  try { fs.statSync(file); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

/** The names of the crash reports for `prefix`. macOS makes the folder with the first report; a folder that cannot be read throws. */
export function crashReports(dir, prefix) {
  return exists(dir) ? fs.readdirSync(dir).filter(name => name.startsWith(prefix)) : [];
}

/**
 * The app's crash reports, after the app has ended. "None" counts only if this Mac writes reports at all: `crash`
 * crashes another program, named `control`, and its report must come.
 */
export async function crashesOf(dir, prefix, {control, crash, seconds = 90}) {
  await crash();
  if (!await until(seconds, () => crashReports(dir, control).length > 0)) throw Error(`macOS wrote no crash report for ${control}, so it is not known whether ${prefix} crashed`);
  return crashReports(dir, prefix);
}
