// How mas-sandbox-smoke.mjs looks into the packaged app and at the Mac it runs on.
//
// watchApp() writes what must not show into the gate the moment it shows, from the start of the app until
// its process has ended. The other functions give an observation or throw. None turns "could not look" into
// an empty or a negative answer. The names with "maybe" are the exception, for polling until something
// shows up that must be there.
// extensions/hypeproof-chat/test/mas-sandbox-watch.smoke.mjs runs this against a real browser and a
// real Node inspector, over the same DevTools protocol as the packaged app.
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {nativeBuildCheck} from '../studio-build-health/adapter.mjs';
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
// Runs before the first line of every page of a window and of a webview, and reports what shows in it when it is drawn.
// It first says that the page is watched, and what was there before that: nothing, at the first line of a page. The frame
// in which VS Code writes the chat keeps its script context for its first page, the empty fake.html, so nothing runs by
// itself there. The page around it puts the watch in, after that page has come and before VS Code writes into it. Text
// in fake.html is not from Studio: Electron can serve it with other bytes around it.
const WATCH = `(() => {
  const watch = view => {
    const page = view.document;
    if (view.__hpsSmokeWatch === page) return;
    const seen = new Set(), report = (kind, value) => view.${REPORT}(JSON.stringify({kind, value}));
    const once = (kind, value) => { if (!seen.has(kind + value)) { seen.add(kind + value); report(kind, value); } };
    const look = () => {
      for (const item of page.querySelectorAll('.notification-list-item')) {
        if (item.querySelector('.codicon-error')) once('error', item.querySelector('.notification-list-item-message')?.textContent ?? '');
      }
      if (page.querySelector('.terminal-outer-container, .integrated-terminal, .terminal-wrapper')) once('terminal', 'a terminal is in the window');
      if (page.querySelector('[data-folder-full]')) once('question', 'Studio asks what its AI may do in the folder');
      if (page.querySelector('textarea')) once('input', 'a message box');
      for (const frame of page.querySelectorAll('iframe')) inner(frame);
    };
    report('page', !page.documentElement || /\\/fake\\.html(\\?|$)/.test(page.URL) ? '' : page.documentElement.outerHTML.slice(0, 200));
    new view.MutationObserver(look).observe(page, {subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class']});
    view.__hpsSmokeWatch = page; // the watch is on
    look();
  };
  const inner = frame => {
    const view = frame.contentWindow;
    try { if (!view?.document || view.__hpsSmokeFrame) return; } catch { return; } // from another site: it is watched on its own
    view.__hpsSmokeFrame = true;
    view.addEventListener('DOMContentLoaded', () => watch(view)); // VS Code writes after this event
    watch(view);
  };
  watch(window);
})()`;

// The pages that are Studio's: its windows, and the webviews in them, in which it draws the chat. Nobody knows what an
// error looks like in any other window of VS Code. A page from elsewhere inside a webview, as in the preview, is not
// Studio's. A window of the web is not one only when `isPreview` says that it is the saved page (previewOf()).
export const KINDS = {
  window: url => url.includes('workbench.html'),
  webview: url => url.startsWith('vscode-webview://'),
};
// Every new window, webview and worker is stopped before its first line, until it is told to go on.
const STOP = {autoAttach: true, waitForDebuggerOnStart: true, flatten: true};
const isEmpty = url => ['', ':', 'about:blank'].includes(url);

/**
 * Watches one start of the app, from its first window until its process has ended. `gate` is that start's watch in
 * mas-sandbox-gate.mjs: everything that must not show, and everything that was not covered, is written there at once.
 *
 * No time is allowed in which nobody looks (the limits that remain are in docs/dev/macos-mas.md). The browser stops every new window and webview before its first
 * line, and it goes on when the watch is in it. These are gaps: a window that was open before, a page that showed
 * something or went away before it was watched, a window that is still open when it is not reported any more, and a
 * connection that ends before all windows have closed, or while the process still runs (`hasEnded` says whether it does).
 */
export function watchApp(port, gate, {hasEnded, isPreview = () => false, ms = 30_000, every = 50, proof = 20, kinds = KINDS}) {
  // A view is a window, or a webview with a process of its own. It has its pages by their frame, and the frames by their
  // script context. `opened`: another page opened it.
  const views = new Map(), all = [], asked = new Set(); // by their session; all of them; the ids that detached() asks
  const seen = {proven: false, windows: 0, pages: 0, inputs: 0, errors: []}; // windows: how many the app says it has made
  const kindOf = url => Object.keys(kinds).find(kind => kinds[kind](url));
  const previews = new Map(), preview = url => { if (!previews.has(url)) previews.set(url, isPreview(url) === true); return previews.get(url); };
  const isStudio = view => kindOf(view.url) || view.type !== 'iframe' && !preview(view.url); // or nobody knows what it is
  const open = () => all.filter(view => view.closed === undefined && isStudio(view));
  const windows = () => all.filter(view => kindOf(view.url) === 'window');
  const nameOf = view => kindOf(view.url) ?? (view.type === 'iframe' ? 'webview' : 'window');
  const gap = (kind, why) => kind === 'webview' ? gate.unknown(why, ['no_folder_question']) : gate.unknown(why); // a webview can show only the question
  let app, stopped = false, lost;

  const left = (view, frame) => {
    const page = view.pages.get(frame);
    if (page?.kind && !page.watched) gap(page.kind, `a page of a ${page.kind} was gone before it was watched`);
    view.pages.delete(frame);
  };
  const contextOf = (view, frame) => [...view.contexts].findLast(([, its]) => its === frame)?.[0];

  function attached({sessionId, targetInfo: {targetId: id, type, url, canAccessOpener}, waitingForDebugger}) {
    if (asked.has(id) && !waitingForDebugger) return; // by detached()
    const view = {id, type, url, opened: canAccessOpener !== false, pages: new Map(), contexts: new Map()};
    view.send = (method, params) => app.send(method, params, ms, sessionId);
    const go = () => view.send('Runtime.runIfWaitingForDebugger');
    if (/work(er|let)$/.test(type)) return void go().catch(() => {}); // it shows nothing
    views.set(sessionId, view);
    all.push(view);
    if (!waitingForDebugger && isStudio(view)) gap(nameOf(view), `a ${nameOf(view)} was open before it was watched`);
    // All at once; they are done in this order, so the first line of the page comes after the watch.
    view.installed = Promise.all([
      view.send('Page.enable'), view.send('Runtime.enable'), view.send('Runtime.addBinding', {name: REPORT}),
      view.send('Page.addScriptToEvaluateOnNewDocument', {source: WATCH}), view.send('Target.setAutoAttach', STOP), go(),
    ]).catch(error => { if (!view.closed && !lost) gap(nameOf(view), `a ${nameOf(view)} could not be watched (${error.message})`); });
  }

  function detached(view) {
    for (const frame of [...view.pages.keys()]) left(view, frame);
    // An empty window shows only what the page that opened it draws in it.
    if (!view.paged && isStudio(view) && !(isEmpty(view.url) && !view.opened)) gap(nameOf(view), `a ${nameOf(view)} without a page`);
    view.detached = true;
    asked.add(view.id);
    stillOpen(view).then(open => { if (open) gap(nameOf(view), `the app stopped reporting a ${nameOf(view)} that was open`); });
  }

  // Nobody looks at this view any more. It has closed, and soon the app says so. Or it is still open: then its page still
  // answers. The webview of a frame goes away when the frame gets another page. For a moment that page answers for it.
  async function stillOpen(view) {
    const settled = () => view.closed || lost; // lost: see onClose
    for (; !settled(); await sleep(every)) {
      try {
        const {sessionId} = await app.send('Target.attachToTarget', {targetId: view.id, flatten: true}, ms);
        if (await evaluate((method, params) => app.send(method, params, ms, sessionId), WATCHED)) return !settled();
      } catch { return !settled(); }
    }
    return false;
  }

  function onReport(view, context, {kind, value}) {
    const frame = view.contexts.get(context), page = view.pages.get(frame);
    if (kind === 'page') {
      if (!page?.kind) return; // an empty page, or not Studio's
      page.watched = true;
      seen.pages++;
      if (value !== '') gap(page.kind, `a page of a ${page.kind} showed something before it was watched: ${value}`);
      return;
    }
    if (page ? !page.kind : preview(view.url)) return; // not Studio's
    if (kind === 'error') {
      seen.errors.push(value);
      if (value.includes(CONTROL)) seen.proven = true; else gate.against('no_error_notification', value);
    } else if (kind === 'terminal') gate.against('no_terminal', value);
    else if (kind === 'question') {
      gate.against('no_folder_question', value);
      // It is written down. Now it is answered, to see the rest.
      evaluate(view.send, "document.querySelector('[data-folder-full]')?.click()", {contextId: context, userGesture: true}).catch(() => {});
    } else if (kind === 'input' && page?.kind === 'webview') seen.inputs++;
  }

  function onEvent({method, params, sessionId}) {
    if (method === 'Target.attachedToTarget') return attached(params);
    if (method === 'Target.detachedFromTarget') { const view = views.get(params.sessionId); if (view) detached(view); return; }
    if (method === 'Target.targetDestroyed') { for (const view of all) if (view.id === params.targetId) view.closed ??= Date.now(); return; }
    if (method === 'Target.targetInfoChanged') { for (const view of all) if (view.id === params.targetInfo.targetId && !view.detached) view.url = params.targetInfo.url; return; }
    const view = views.get(sessionId);
    if (!view) return;
    if (method === 'Runtime.executionContextCreated') { if (params.context.auxData?.isDefault) view.contexts.set(params.context.id, params.context.auxData.frameId); }
    else if (method === 'Runtime.executionContextDestroyed') view.contexts.delete(params.executionContextId);
    else if (method === 'Runtime.executionContextsCleared') view.contexts.clear();
    else if (method === 'Runtime.bindingCalled') { if (params.name === REPORT) onReport(view, params.executionContextId, JSON.parse(params.payload)); }
    else if (method === 'Page.frameDetached') left(view, params.frameId);
    else if (method === 'Page.frameNavigated') {
      const {id, parentId, url} = params.frame, kind = kindOf(url);
      left(view, id);
      if (view.type !== 'iframe' && !parentId) {
        view.url = url;
        if (!kind && !isEmpty(url) && !preview(url)) gate.unknown(`another window was open: ${url}`);
      }
      if (isEmpty(url)) return;
      view.pages.set(id, {kind, watched: false});
      if (id === view.id) view.paged = true;
    }
  }

  function onClose() {
    lost = Date.now();
    for (const view of open()) gap(nameOf(view), `the connection to the app was lost while a ${nameOf(view)} was open`);
    let ended;
    try { ended = hasEnded(); } catch (error) { ended = error.message; }
    if (ended !== true) gate.unknown(`the connection to the app was lost while its process still ran${ended ? ` (${ended})` : ''}`);
  }

  const linked = (async () => {
    for (; !app && !stopped; await sleep(every)) {
      const version = await ask(port, 'version').catch(() => undefined);
      const link = version && await connect(version, onEvent, onClose).catch(() => null);
      if (!link) continue;
      app = link;
      await Promise.all([app.send('Target.setDiscoverTargets', {discover: true}, ms), app.send('Target.setAutoAttach', STOP, ms)])
        .catch(error => gate.unknown(`the windows are not known (${error.message})`));
    }
  })();

  return {
    seen,
    /**
     * Call it before the app quits, with what it can be asked to do. `show` makes it show an error with this text, and
     * it must be seen: that this version of VS Code draws a notification the way WATCH looks for it is proven, not
     * assumed. `list` opens the list of notifications: VS Code puts an error only there when several come at once.
     * `terminals` gives their number, also of those that are not on screen. The watch goes on.
     */
    async prove({show, list, terminals}) {
      const count = await Promise.resolve().then(terminals).catch(error => error.message);
      if (!Number.isInteger(count)) gate.unknown(`the number of terminals at the quit: ${count}`, ['no_terminal']);
      else if (count > 0) gate.against('no_terminal', `${count} at the quit`);
      try {
        if (!app) throw Error('the app did not answer');
        await show(CONTROL);
        if (!await until(proof, () => seen.proven, 100)) throw Error('an error that was shown on purpose was not seen');
        let missing;
        await until(proof, async () => !(missing = await unwatched()), 100); // a page may be changing just now
        if (missing) throw Error(missing);
        await list();
        const listed = async () => {
          for (const view of open()) if (kindOf(view.url) === 'window' && await evaluate(view.send, LISTED).catch(() => false) === true) return true;
        };
        if (!await until(proof, listed, 100)) throw Error('the list of notifications did not open');
      } catch (error) { gate.unknown(error.message); }
    },
    /** Call it when the process of the app has ended, with its exit: {code, signal, at}. Only this ends the watch in the gate. */
    async ended(exit) {
      stopped = true;
      await linked;
      const {at} = exit;
      if (!Number.isFinite(at)) throw Error('the time of the exit is not known');
      if (!seen.proven) gate.unknown('the app quit without the proof that an error is seen');
      if (!app) gate.unknown('the app did not answer');
      else if (!await until(5, () => lost, 50)) gate.unknown('the connection is still open after the app');
      gate.ended(exit);
      // In ms before the exit; null for a window that did not close.
      return {windows_closed: windows().map(view => view.closed ? at - view.closed : null), connection_lost: lost ? at - lost : null};
    },
    close() { stopped = true; app?.close(); },
  };

  // What is missing for every page that is open now to be watched.
  async function unwatched() {
    const {targetInfos} = await app.send('Target.getTargets', {}, ms);
    for (const {targetId, type, url} of targetInfos) {
      if (!/work(er|let)$/.test(type) && (type !== 'iframe' || kindOf(url)) && !all.some(view => view.id === targetId && !view.detached)) return `a ${kindOf(url) ?? 'window'} that nobody looks into`;
    }
    const views = open().filter(view => !view.detached);
    if (!views.some(view => kindOf(view.url) === 'window')) return 'there is no window to look at';
    for (const view of views) {
      await view.installed;
      for (const [frame, page] of view.pages) {
        if (!page.kind) continue;
        const watched = await evaluate(view.send, WATCHED, {contextId: contextOf(view, frame)}).catch(error => error.message);
        if (view.pages.get(frame) === page && (!page.watched || watched !== true)) return `a page of a ${page.kind} has no watch${watched ? ` (${watched})` : ''}`;
      }
      if (kindOf(view.url) === 'window') {
        // The app numbers its windows from 1 on. So one that came and went before the app was connected is known too.
        const number = await evaluate(view.send, 'window.vscodeWindowId').catch(error => error.message);
        if (!Number.isInteger(number)) return `the number of a window is not known (${number})`;
        seen.windows = Math.max(seen.windows, number);
        if (number > windows().length) return `the app has made ${number} windows, and ${windows().length} were watched`;
      }
    }
  }
}

const inPage = expression => `(d => { ${expression} })(document.querySelector('iframe#active-frame')?.contentDocument ?? document)`;

/** Evaluates `expression` (with `d`, the page's document) in the app's own pages. The first true value, or false: not there, or not readable. */
export async function maybeInPages(port, expression) {
  for (const target of (await maybeTargets(port)).filter(target => KINDS.webview(target.url) && !target.type.includes('worker'))) {
    const value = await cdp(target, send => evaluate(send, inPage(expression), {userGesture: true, ms: 5000})).catch(() => null);
    if (value) return value;
  }
  return false;
}

/**
 * Presses the keys of New Terminal: Ctrl+Shift+`, and no other key with them. Gives the number of these presses that reached the window, and of
 * terminals after them. The window also gets the keys that are pressed in the chat.
 */
export async function askForTerminal(inWorkbench, pressKeys, count, wait = 5000) {
  await inWorkbench(send => evaluate(send, `window.__hpsKeys = 0;
    addEventListener('keydown', e => { if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && e.code === 'Backquote') window.__hpsKeys++; }, true)`));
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

/** Whether a process has ended or is being ended by the system (Z, or E on a Mac): it runs no line of its own any more. */
export function processEnded(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0 || pid > 2147483647) throw Error('ps did not answer: invalid PID');
  if (process.platform === 'darwin') {
    const answer = nativeBuildCheck('ended', pid);
    if (answer === 'true') return true;
    if (answer === 'false') return false;
    if (answer !== null) throw Error('unexpected native process state');
  }
  const {status, stdout, stderr, error} = spawnSync('/bin/ps', ['-o', 'stat=', '-p', String(pid)], {encoding: 'utf8', timeout: 10_000});
  if (error || stderr || ![0, 1].includes(status)) throw Error(`ps did not answer: ${error?.message ?? stderr}`);
  return stdout.trim() === '' || /^Z|E/.test(stdout.trim());
}

// Where Studio's server puts its live-reload script into a page: after the doctype and the comments before it.
const LEAD = /^﻿?\s*(?:<!--[\s\S]*?-->\s*)*<!doctype[^>]*>/i;
const LIVE_RELOAD = /^<script>\((?:(?!<\/script)[\s\S])*\)\("\/__hp_livereload",(?:(?!<\/script)[\s\S])*\);<\/script>$/;

/**
 * The small picture of the saved page: Studio opens `page` for a moment in VS Code's browser. Such a window of the web
 * is not a window that nobody looks into, but only at one address: where Studio's server on this Mac gives that page from
 * the picked folder, with nothing changed but its live-reload script at its place. The first address that does so is the
 * only one for the rest of the start.
 */
export function previewOf(folder, page = 'index.html') {
  let address;
  return url => {
    if (address !== undefined) return url === address;
    if (!servesPage(folder, page, url)) return false;
    address = url;
    return true;
  };
}

/** Whether `url` gives `page` of `folder` as Studio's server does it. Anything else says no. */
export function servesPage(folder, page, url) {
  let saved;
  try {
    const address = new URL(url);
    if (!address.port || url !== `http://127.0.0.1:${address.port}/${page}`) return false; // the one way to write it
    saved = fs.readFileSync(path.join(folder, page), 'utf8');
  } catch { return false; }
  const {status, stdout: served} = spawnSync('/usr/bin/curl', ['-sS', '--max-time', '5', '--', url], {encoding: 'utf8', maxBuffer: 1 << 26, timeout: 10_000});
  const lead = LEAD.exec(saved)?.[0] ?? '', rest = saved.slice(lead.length);
  if (status !== 0 || served.length < saved.length || !served.startsWith(lead) || !served.endsWith(rest)) return false;
  return LIVE_RELOAD.test(served.slice(lead.length, served.length - rest.length));
}

/** Whether a path is there. Only ENOENT says no: a path that cannot be looked at throws. */
export function exists(file) {
  try { fs.statSync(file); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

/** The names of the crash reports for `prefix`. macOS makes the folder with the first report; a folder that cannot be read throws. */
export function crashReports(dir, prefix) {
  return exists(dir) ? fs.readdirSync(dir).filter(name => name.startsWith(prefix)) : [];
}

/** The same, once macOS has made the folder: now a folder that is not there throws too. */
export function crashReportsIn(dir, prefix) {
  return fs.readdirSync(dir).filter(name => name.startsWith(prefix));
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
  return crashReportsIn(dir, prefix); // the report on purpose showed that macOS made the folder
}
