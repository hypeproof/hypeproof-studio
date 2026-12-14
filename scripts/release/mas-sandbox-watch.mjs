// How mas-sandbox-smoke.mjs looks into the packaged app and at the Mac it runs on.
//
// watchApp() writes what must not show into the gate the moment it shows, from the start of the app until
// its process has ended. The other functions give an observation or throw. None turns "could not look" into
// an empty or a negative answer. The names with "maybe" are the exception, for polling until something
// shows up that must be there.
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
  let id = 0, opened = false;
  ws.onclose = () => { for (const call of pending.values()) call.reject(Error('the page went away')); pending.clear(); if (opened) onClose(); };
  const send = (method, params = {}, ms = 30_000, sessionId) => within(ms, new Promise((resolve, reject) => {
    if (ws.readyState !== WebSocket.OPEN) return reject(Error('the page went away'));
    pending.set(++id, {resolve, reject});
    ws.send(JSON.stringify({id, method, params, sessionId}));
  }), method);
  try {
    await within(10_000, new Promise((resolve, reject) => { ws.onopen = () => { opened = true; resolve(); }; ws.onerror = () => reject(Error('no DevTools connection')); }), 'DevTools');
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

const REPORT = 'hpsSmokeReport', CONTROL = 'HPS smoke control', WATCHED = 'window.__hpsSmokeWatch === document';
const LISTED = `[...document.querySelectorAll('.notifications-center .notification-list-item-message')].some(message => message.textContent.includes(${JSON.stringify(CONTROL)}))`;
// Runs first in every page of a window and of a webview, and reports what shows in it when it is drawn. It first
// reports the age of the page, so that a page without a watch, or with a late one, is known. The frame of the chat is
// empty for a moment and keeps its window for the next document, so the watch belongs to the document.
const WATCH = `(() => {
  if (window.__hpsSmokeWatch === document) return;
  const replaced = !!window.__hpsSmokeWatch; // the document before it was watched; the age of the window says nothing then
  const seen = new Set(), report = (kind, value) => window.${REPORT}(JSON.stringify({kind, value}));
  const once = (kind, value) => { if (!seen.has(kind + value)) { seen.add(kind + value); report(kind, value); } };
  const look = () => {
    for (const item of document.querySelectorAll('.notification-list-item')) {
      if (item.querySelector('.codicon-error')) once('error', item.querySelector('.notification-list-item-message')?.textContent ?? '');
    }
    if (document.querySelector('.terminal-outer-container, .integrated-terminal, .terminal-wrapper')) once('terminal', 'a terminal is in the window');
    if (document.querySelector('[data-folder-full]')) once('question', 'Studio asks what its AI may do in the folder');
    if (document.querySelector('textarea')) once('input', 'a message box');
  };
  report('page', replaced ? 0 : performance.now());
  new MutationObserver(look).observe(document, {subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class']});
  look();
  window.__hpsSmokeWatch = document; // the last step: the watch is on
})()`;

// What is watched in the app: its windows, and the webviews in them, in which Studio draws the chat. Nobody looks into
// any other window that VS Code has.
const KINDS = {
  window: target => target.type === 'page' && target.url.includes('workbench.html'),
  webview: target => target.url.startsWith('vscode-webview://') && !target.type.includes('worker'),
  other: target => target.type === 'page',
};

/**
 * Watches one start of the app, from its first window until its process has ended. `gate` is that start's watch in
 * mas-sandbox-gate.mjs: everything that must not show, and everything that was not covered, is written there at once.
 *
 * The rule: nothing can be on screen for longer than `brief` ms and be missed without a gap. So every page is watched
 * within that time after it began, the app is asked all the time what is open (when it is busy it does not report every
 * webview by itself), and the connection to the app ends at most that time before its process. VS Code shows an error for
 * 15 seconds, and the question stays until it is answered or the folder changes. `brief` is twice the longest time that
 * was measured: in 57 starts on the CI Mac (2026-12-14) a window was watched after 0.8 s and a webview after 1.7 s at the
 * latest, and for 2.0 s at most the app did not say what is open. `oldest` and `unknown_for` in `seen` show it for each start.
 */
export function watchApp(port, gate, {brief = 4000, ms = 30_000, every = 100, proof = 20, kinds = KINDS} = {}) {
  const views = new Map(), all = [], sessions = new Map(), others = new Map();
  const seen = {proven: false, pages: 0, inputs: 0, errors: [], oldest: {window: 0, webview: 0}, unknown_for: 0};
  const kindOf = target => Object.keys(kinds).find(kind => kinds[kind](target));
  const waiting = view => [...view.pages.values()].some(page => !page.reported);
  const gap = (kind, why) => kind === 'webview' ? gate.unknown(why, ['no_folder_question']) : gate.unknown(why); // a webview can show only the question
  let app, stopped = false, lost, from; // `from`: the last time when nothing was open that is not known

  // `it` is a page, or the window or webview itself. VS Code makes webview pages that are gone again at once.
  const gone = (view, it, what) => {
    if (!it.reported) console.log('measure gone', view.kind, what, Date.now() - it.seen, 'ms', view.url.slice(0, 90), 'armed', !!view.armed, it.frame);
    if (!it.reported && (view.kind === 'window' || Date.now() - it.seen > brief)) gap(view.kind, `${what} was gone before it was watched`);
  };
  const left = (view, id) => { const page = view.pages.get(id); if (page) gone(view, page, `a page of a ${view.kind}`); view.pages.delete(id); };
  const ends = view => {
    gone(view, view, `a ${view.kind}`);
    for (const id of [...view.pages.keys()]) left(view, id);
  };
  const other = (id, url) => {
    const page = others.get(id);
    if (page && url === undefined) console.log('measure other', Date.now() - page.seen, 'ms', page.url); if (!page && url !== undefined) console.log('measure other opens', JSON.stringify(url));
    if (page && !page.said && Date.now() - page.seen > brief) { page.said = true; gate.unknown(`another window was open: ${page.url}`); }
    if (url === undefined) others.delete(id); else others.set(id, {seen: from, ...page, url});
  };
  // Every window and webview that was open for longer than `brief` is in one of two answers that are not further apart.
  const known = (until, next) => {
    const ms = until - from;
    seen.unknown_for = Math.max(seen.unknown_for, ms);
    if (ms > brief) gate.unknown(`what was open is not known for ${ms} ms`);
    from = next;
  };
  async function list() {
    const asked = Date.now(), {targetInfos} = await app.send('Target.getTargets', {}, ms);
    for (const targetInfo of targetInfos) onEvent({method: 'Target.targetCreated', params: {targetInfo}});
    known(Date.now(), Math.max(from, asked));
    return targetInfos;
  }

  async function install(view) {
    try {
      const {sessionId} = await app.send('Target.attachToTarget', {targetId: view.id, flatten: true}, ms);
      sessions.set(sessionId, view);
      view.send = (method, params) => app.send(method, params, ms, sessionId);
      await Promise.all([ // at once, because the page is already running; they are done in this order
        view.send('Page.enable'), view.send('Runtime.enable'), view.send('Runtime.addBinding', {name: REPORT}),
        view.send('Page.addScriptToEvaluateOnNewDocument', {source: WATCH}), // the window reloads when it opens a folder
      ]);
      view.armed = true;
      await Promise.all([...view.pages.keys()].map(contextId => evaluate(view.send, WATCH, {contextId}).catch(error => { view.trouble = error.message; })));
    } catch (error) { view.trouble = error.message; } // its pages have then not reported in
  }

  // A frame with another document in the same window: it has reported in when the watch is on that document.
  async function again(view, contextId, page) {
    gone(view, page, 'a page of a webview'); // the document before this one
    Object.assign(page, {seen: Date.now(), reported: false});
    if (await evaluate(view.send, `${WATCH}; ${WATCHED}`, {contextId}).catch(() => false) !== true) return;
    gone(view, page, 'a page of a webview'); // it took longer than it may
    page.reported = true;
  }

  // What is missing for every open page of it to be watched now.
  async function unwatched(view) {
    for (const contextId of [undefined, ...view.pages.keys()]) {
      if (view.closed) return;
      if (!view.pages.size || waiting(view)) return `a page has not reported in (${view.kind}${view.trouble ? `: ${view.trouble}` : ''})`;
      if (contextId === undefined) continue;
      const watched = await evaluate(view.send, WATCHED, {contextId}).catch(error => error.message);
      if (watched !== true && view.pages.has(contextId) && !view.closed) return `a page has lost its watch (${view.kind}${watched ? `: ${watched}` : ''})`;
    }
  }

  function onReport(view, contextId, {kind, value}) {
    if (kind === 'error') {
      seen.errors.push(value);
      if (value.includes(CONTROL)) seen.proven = true; else gate.against('no_error_notification', value);
    } else if (kind === 'terminal') gate.against('no_terminal', value);
    else if (kind === 'question') {
      gate.against('no_folder_question', value);
      // It is written down. Now it is answered, to see the rest.
      evaluate(view.send, "document.querySelector('[data-folder-full]')?.click()", {contextId, userGesture: true}).catch(() => {});
    } else if (kind === 'input') { if (view.kind === 'webview') seen.inputs++; } else {
      const page = view.pages.get(contextId), began = Date.now() - value;
      seen.pages++;
      seen.oldest[view.kind] = Math.max(seen.oldest[view.kind], Math.round(value));
      view.pages.set(contextId, {...page, seen: began, reported: true});
      console.log('measure page', view.kind, Math.round(value), 'ms old', 'first', !view.first, 'after opening', Math.round(began - view.seen), 'frame', page?.frame === view.id, view.url.slice(0, 40));
      if (!(value <= brief)) gap(view.kind, `the watch of a ${view.kind} began ${Math.round(value)} ms after its page`);
      // The first page that is watched must be the one that was open when the window or webview was first there.
      if (!view.first && page?.frame === view.id) {
        view.first = true;
        if (!(began - view.seen <= brief)) gap(view.kind, `a ${view.kind} changed its page before it was watched`);
      }
      view.reported = true;
    }
  }

  function onEvent({method, params, sessionId}) {
    if (method === 'Target.targetCreated' || method === 'Target.targetInfoChanged') {
      const {targetId: id, url} = params.targetInfo, kind = kindOf(params.targetInfo);
      if (!kind || views.has(id) && !views.get(id).closed) return;
      if (kind === 'other') return other(id, url);
      other(id); // it was one until now
      const view = {id, kind, url, seen: from, pages: new Map()}; // the pages by their script context
      views.set(id, view);
      all.push(view);
      view.installed = install(view);
      return;
    }
    if (method === 'Target.targetDestroyed') {
      const view = views.get(params.targetId);
      other(params.targetId);
      if (!view || view.closed) return;
      view.closed = Date.now();
      console.log('measure closed', view.kind, 'detached before', view.detached ? view.closed - view.detached : null, 'reported', view.pages.size, view.url.slice(0, 60));
      ends(view);
      return;
    }
    if (method === 'Target.detachedFromTarget') { const view = sessions.get(params.sessionId); if (view) view.detached ??= Date.now(); return; }
    const view = sessions.get(sessionId);
    if (!view) return;
    if (method === 'Runtime.bindingCalled') { if (params.name === REPORT) onReport(view, params.executionContextId, JSON.parse(params.payload)); } // also when it has closed since
    else if (view.closed) return;
    else if (method === 'Runtime.executionContextCreated') {
      const {id, origin, auxData} = params.context;
      // '://' is the empty page before the first one. A page from elsewhere, as in the preview, is not Studio's.
      if (auxData?.isDefault && origin !== '://' && view.url.startsWith(origin) && (view.kind === 'webview' || auxData.frameId === view.id)) {
        view.pages.set(id, {seen: view.armed ? Date.now() : view.seen, reported: false, frame: auxData.frameId});
        if (view.armed) evaluate(view.send, WATCH, {contextId: id}).catch(() => {}); // an empty frame does not run the script by itself
      }
    } else if (view.kind === 'webview' && view.armed && (method === 'Page.frameNavigated' || method === 'Page.documentOpened')) {
      for (const [id, page] of view.pages) if (page.frame === params.frame.id) again(view, id, page);
    } else if (method === 'Runtime.executionContextDestroyed') left(view, params.executionContextId);
    else if (method === 'Runtime.executionContextsCleared') for (const id of [...view.pages.keys()]) left(view, id);
  }

  function onClose() {
    lost = Date.now();
    const t = process.hrtime.bigint(), ps = spawnSync('/bin/ps', ['-axo', 'pid=,ppid=,stat=,comm='], {encoding: 'utf8', maxBuffer: 1 << 26}).stdout.split('\n').filter(l => l.includes('HypeProof Studio'));
    console.log('measure lost', 'open', JSON.stringify(all.filter(v => !v.closed).map(v => [v.kind, v.url.slice(0, 60)])), 'others', others.size, 'list', Date.now() - from, 'ps took', Number(process.hrtime.bigint() - t) / 1e6, JSON.stringify(ps.map(l => l.trim().replace(/\S*Contents/, ''))));
    known(lost, lost);
    for (const view of all) if (!view.closed) ends(view);
    for (const id of [...others.keys()]) other(id);
  }

  const linked = (async () => {
    from = Date.now();
    for (; !app && !stopped; await sleep(every)) {
      const version = await ask(port, 'version').catch(() => undefined);
      if (version === null) from = Date.now(); // the app has not come so far that it could open a window
      if (!version) continue;
      const link = await connect(version, onEvent, onClose).catch(() => null);
      if (!link) continue;
      app = link;
      await app.send('Target.setDiscoverTargets', {discover: true}, ms).catch(error => gate.unknown(`the windows are not known (${error.message})`));
    }
    (async () => { for (; app && !lost; await sleep(every)) await list().catch(() => {}); })(); // without an answer, the time goes on
  })();

  return {
    seen,
    /**
     * Call it before the app quits, with what it can be asked to do. `show` makes it show an error with this text, and
     * it must be seen: that this version of VS Code draws a notification the way WATCH looks for it is proven, not
     * assumed. `list` opens the list of notifications: VS Code puts an error only there when several come at once.
     * `terminals` gives their number, also of those that are not on screen. The watch goes on.
     */
    async prove({show, list: showList, terminals}) {
      const open = await Promise.resolve().then(terminals).catch(error => error.message);
      if (!Number.isInteger(open)) gate.unknown(`the number of terminals at the quit: ${open}`, ['no_terminal']);
      else if (open > 0) gate.against('no_terminal', `${open} at the quit`);
      try {
        if (!app) throw Error('the app did not answer');
        await show(CONTROL);
        if (!await until(proof, () => seen.proven, 100)) throw Error('an error that was shown on purpose was not seen');
        await list();
        const open = all.filter(view => !view.closed);
        if (!open.some(view => view.kind === 'window')) throw Error('there is no window to look at');
        for (const view of open) {
          await view.installed;
          let missing;
          await until(proof, async () => !(missing = await unwatched(view)), 100); // a page may be changing just now
          if (missing) throw Error(missing);
        }
        await showList();
        const listed = async () => {
          for (const view of open) if (view.kind === 'window' && await evaluate(view.send, LISTED).catch(() => false) === true) return true;
        };
        if (!await until(proof, listed, 100)) throw Error('the list of notifications did not open');
      } catch (error) { gate.unknown(error.message); }
    },
    /** Call it when the process of the app has ended, with its exit: {code, signal, at}. Only this ends the watch in the gate. */
    async ended(exit) {
      stopped = true;
      await linked;
      if (app && !lost) await until(brief / 1000, () => lost, 50);
      const {at} = exit;
      console.log('measure exit', 'lost before', at - lost, 'ms');
      if (!Number.isFinite(at)) throw Error('the time of the exit is not known');
      if (!seen.proven) gate.unknown('the app quit without the proof that an error is seen');
      if (!lost) gate.unknown(app ? 'the connection is still open after the app' : 'the app did not answer');
      else if (at - lost > brief) gate.unknown(`the connection to the app was lost ${at - lost} ms before its exit`);
      for (const view of all) if (view.detached && (view.closed ?? at) - view.detached > brief) gap(view.kind, `the app stopped reporting a ${view.kind} that was open`);
      gate.ended(exit);
      // In ms before the exit; null for a window that was open when the connection ended.
      return {windows_closed: all.filter(view => view.kind === 'window').map(view => view.closed ? at - view.closed : null), connection_lost: lost ? at - lost : null};
    },
    close() { stopped = true; app?.close(); },
  };
}

const inPage = expression => `(d => { ${expression} })(document.querySelector('iframe#active-frame')?.contentDocument ?? document)`;

/** Evaluates `expression` (with `d`, the page's document) in the app's own pages. The first true value, or false: not there, or not readable. */
export async function maybeInPages(port, expression) {
  for (const target of (await maybeTargets(port)).filter(KINDS.webview)) {
    const value = await cdp(target, send => evaluate(send, inPage(expression), {userGesture: true, ms: 5000})).catch(() => null);
    if (value) return value;
  }
  return false;
}

/**
 * Presses the keys of New Terminal. Gives the number of presses that reached the window, and of terminals after them.
 * The window also gets the keys that are pressed in the chat.
 */
export async function askForTerminal(inWorkbench, pressKeys, count, wait = 5000) {
  await inWorkbench(send => evaluate(send, `window.__hpsKeys = 0;
    addEventListener('keydown', e => { if (e.ctrlKey && e.shiftKey && !['Control', 'Shift'].includes(e.key)) window.__hpsKeys++; }, true)`));
  await pressKeys();
  await sleep(wait);
  const keys = await inWorkbench(send => evaluate(send, 'window.__hpsKeys')), terminals = await count();
  if (!(keys > 0)) throw Error('the keys of New Terminal did not reach the app, so it is not known');
  if (!Number.isInteger(terminals)) throw Error(`the number of terminals is not known: ${terminals}`);
  return {keys, terminals};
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

/** Makes the app open its list of notifications. */
export const listNotifications = (ports, extension) => inNode(ports, `void ${API(extension)}.commands.executeCommand('notifications.showList')`);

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
 * The app's crash reports, `quiet` seconds after the app has ended: on a clean Mac the first report of the app came 24
 * seconds after the crash. "None" counts only if this Mac writes reports at all: `crash` crashes another program, named
 * `control`, and its report must come.
 */
export async function crashesOf(dir, prefix, {control, crash, seconds = 90, quiet = 60}) {
  const wait = sleep(quiet * 1000);
  await crash();
  if (!await until(seconds, () => crashReports(dir, control).length > 0)) throw Error(`macOS wrote no crash report for ${control}, so it is not known whether ${prefix} crashed`);
  await wait;
  return crashReports(dir, prefix);
}
