#!/usr/bin/env node
// Launch a prepared MAS app under App Sandbox on a disposable Mac and look at it.
//
// Signs the app ad hoc with the MAS entitlements, starts it with its default user data path, and
// requires over CDP that the workbench and the hypeproof-chat webview render and that the main
// process stays up. Then it does what a new person does, against a stand-in Service on this Mac
// (mas-stand-in-service.mjs): answers the age question, picks a folder in the real open panel,
// sends a message, agrees to the AI providers, and gets a page saved in that folder. It quits,
// starts the app again, reads and writes the folder from the extension host, where the chat works,
// and gets a second page. It also asks for a terminal, which the store edition must not give.
// Writes screenshots, the error notifications on screen, the sandbox denials and smoke.json. This
// shows the prepared bytes work inside a container; it is not evidence for the Apple-signed
// package, sign-in or an AI turn.
//
// --require-clean also fails on an error notification, on a crash report (macOS says the app "quit
// unexpectedly", also for a child process), on a folder that is not stored or is lost after the
// relaunch, and on a terminal: an upload must not greet a person or an App Review tester with one. Releases
// made before the core patch (hps-mas-sandbox.patch) fail these.
//
// Run it only on a CI runner: the bundle id is the real one, so a Mac with another HP Studio
// install would share its container, URL scheme and keychain item.
//
// Usage: node scripts/release/mas-sandbox-smoke.mjs <App.app> <new evidence dir> [--require-clean]
import {execFileSync, spawn, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pageTitle, standInService} from './mas-stand-in-service.mjs';

const ENT = path.join(import.meta.dirname, 'macos-entitlements/mas');
const LSREGISTER = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';
const TEAM = 'RZBNT9ZB67', BUNDLE_ID = 'ai.hypeproof.studio';
const CONTAINER = path.join(os.homedir(), 'Library/Containers', BUNDLE_ID);
const CRASH_REPORTS = path.join(os.homedir(), 'Library/Logs/DiagnosticReports');
const PORT = 9339, EXTENSION_HOST_PORT = 9340;
const sleep = ms => new Promise(r => setTimeout(r, ms));

export function machObjects(app, isMachO = file => execFileSync('file', ['-b', file], {encoding: 'utf8'}).startsWith('Mach-O')) {
  const found = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && /^(cffaedfe|feedfacf|cafebabe|bebafeca)/.test(head(full)) && isMachO(full)) found.push(full);
    }
  };
  walk(path.join(app, 'Contents'));
  return found;
}

function head(file) {
  const fd = fs.openSync(file, 'r');
  try { const b = Buffer.alloc(4); fs.readSync(fd, b, 0, 4, 0); return b.toString('hex'); } finally { fs.closeSync(fd); }
}

function sign(app, scratch) {
  // The mas runtime registers its Mach ports under "<team>.<bundle id>", which the sandbox allows
  // only with ElectronTeamID and the matching app group. macos-sign-mas.py adds both, so do the
  // same here. The other team-bound keys need an Apple profile and stay out.
  const buddy = (file, ...commands) => execFileSync('/usr/libexec/PlistBuddy', [...commands.flatMap(c => ['-c', c]), file], {stdio: 'pipe'});
  buddy(path.join(app, 'Contents/Info.plist'), `Add :ElectronTeamID string ${TEAM}`);
  const main = path.join(scratch, 'app.entitlements.plist');
  fs.copyFileSync(path.join(ENT, 'app.plist'), main);
  buddy(main, 'Add :com.apple.security.application-groups array',
    `Add :com.apple.security.application-groups:0 string ${TEAM}.${BUNDLE_ID}`);
  const codesign = (target, plist) => execFileSync('codesign',
    ['--force', '--timestamp=none', '--sign', '-', ...(plist ? ['--entitlements', path.resolve(ENT, plist)] : []), target], {stdio: 'pipe'});
  // Bundle executables are signed with their bundle; everything else first, deepest code first.
  for (const file of machObjects(app).filter(f => !f.includes('/MacOS/'))) {
    codesign(file, /\.(dylib|node|so)$/.test(file) || file.includes('.framework/Versions/') && !file.includes('/Helpers/') ? null : 'inherit.plist');
  }
  const frameworks = path.join(app, 'Contents/Frameworks');
  for (const name of fs.readdirSync(frameworks).filter(n => n.endsWith('.framework'))) codesign(path.join(frameworks, name));
  for (const name of fs.readdirSync(frameworks).filter(n => n.endsWith('.app'))) codesign(path.join(frameworks, name), 'inherit.plist');
  codesign(app, main);
  execFileSync('codesign', ['--verify', '--deep', '--strict', app], {stdio: 'pipe'});
}

async function targets(port = PORT) {
  try { return await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); } catch { return []; }
}

async function until(seconds, probe, every = 1000) {
  for (const end = Date.now() + seconds * 1000; ;) {
    const value = await probe();
    if (value || Date.now() > end) return value;
    await sleep(every);
  }
}

async function cdp(target, calls) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = m => { const d = JSON.parse(m.data); pending.get(d.id)?.(d); pending.delete(d.id); };
  const send = (method, params = {}) => new Promise(r => { pending.set(++id, r); ws.send(JSON.stringify({id, method, params})); });
  try { return await calls(send); } finally { ws.close(); }
}

const workbenchTarget = async () => (await targets()).find(t => t.url.includes('workbench.html') && t.webSocketDebuggerUrl);
const inWorkbench = async calls => cdp(await until(60, workbenchTarget), calls);
const screenshot = (evidence, name) => inWorkbench(async send => {
  const shot = await send('Page.captureScreenshot', {format: 'png'});
  fs.writeFileSync(path.join(evidence, name), Buffer.from(shot.result.data, 'base64'));
});

function start(main, log) {
  const child = spawn(main, [`--remote-debugging-port=${PORT}`, `--inspect-extensions=${EXTENSION_HOST_PORT}`, '--force-device-scale-factor=2'], {stdio: ['ignore', log, log]});
  child.gone = () => child.exitCode !== null || child.signalCode !== null;
  return child;
}

// System Events sends real key presses to the app, so the open panel is used the way a learner does.
function press(child, ...steps) {
  const run = spawnSync('osascript', [
    `tell application "System Events" to set frontmost of (first process whose unix id is ${child.pid}) to true`, 'delay 1',
    ...steps.flatMap(step => [`tell application "System Events" to ${step}`, 'delay 1'])].flatMap(line => ['-e', line]), {encoding: 'utf8'});
  if (run.status !== 0) throw Error(`key press failed: ${run.stderr.trim()}`);
}

async function stop(child) {
  for (const how of [() => press(child, 'keystroke "q" using command down'), () => child.kill('SIGTERM'), () => child.kill('SIGKILL')]) {
    if (child.gone()) return;
    try { how(); } catch (error) { console.error(String(error)); }
    await until(15, () => child.gone(), 500);
  }
}

async function inExtensionHost(expression) {
  const host = await until(60, async () => {
    for (let port = EXTENSION_HOST_PORT; port < EXTENSION_HOST_PORT + 10; port++) {
      const found = (await targets(port)).find(t => t.webSocketDebuggerUrl);
      if (found) return found;
    }
  });
  if (!host) throw Error('no extension host to ask');
  const reply = await cdp(host, send => send('Runtime.evaluate', {expression, returnByValue: true}));
  return reply.result.result.value ?? {error: JSON.stringify(reply).slice(0, 400)};
}

// Runs in the extension host: the process in which hypeproof-chat reads and writes a learner's files.
const folderAccess = (folder, name) => inExtensionHost(`(() => {
    const fs = process.getBuiltinModule('fs'), {spawnSync} = process.getBuiltinModule('child_process');
    const attempt = work => { try { return work(); } catch (error) { return error.code ?? String(error); } };
    const file = ${JSON.stringify(path.join(folder, name))};
    return {
      list: attempt(() => fs.readdirSync(${JSON.stringify(folder)}).length >= 0 && 'ok'),
      write: attempt(() => { fs.writeFileSync(file, 'written'); return fs.readFileSync(file, 'utf8') === 'written' && 'ok'; }),
      child: attempt(() => spawnSync('/bin/ls', [${JSON.stringify(folder)}]).status === 0 ? 'ok' : 'refused'),
    };
  })()`);

// Whether the app stored its access. A readable folder after the relaunch does not show that: in one
// of four runs of a release without the core patch it was readable too (2026-12-13, cause unknown).
// Asked from inside the app, because macOS guards its container from other processes.
const folderRemembered = folder => inExtensionHost(`(() => {
  const fs = process.getBuiltinModule('fs'), root = ${JSON.stringify(path.join(CONTAINER, 'Data/Library/Application Support'))};
  const files = fs.readdirSync(root).map(name => root + '/' + name + '/hpsFolderAccess.json').filter(file => fs.existsSync(file));
  return files.some(file => JSON.parse(fs.readFileSync(file, 'utf8')).some(f => f.path === ${JSON.stringify(folder)} && !!f.bookmark));
})()`);
const usable = access => access?.list === 'ok' && access.write === 'ok' && access.child === 'ok';

// Evaluates `expression` (with `d`, the page's document) in the app's own pages until one gives a truthy value.
const inPage = (seconds, expression) => until(seconds, async () => {
  for (const target of (await targets()).filter(t => t.url.startsWith('vscode-webview://') && t.webSocketDebuggerUrl)) {
    const reply = await Promise.race([sleep(8000), cdp(target, send => send('Runtime.evaluate', {returnByValue: true, userGesture: true,
      expression: `(d => { ${expression} })(document.querySelector('iframe#active-frame')?.contentDocument ?? document)`})).catch(() => null)]);
    if (reply?.result?.result?.value) return reply.result.result.value;
  }
  return false;
});
const clickButton = (seconds, label) => inPage(seconds, `const b = [...d.querySelectorAll('button')].find(b => !b.disabled && (b.getAttribute('aria-label') ?? b.innerText).includes(${JSON.stringify(label)}));
  if (!b) return false; b.click(); return true;`);
const need = (done, what) => { if (!done) throw Error(`free start: ${what}`); };

// The settings file is inside the container, so the app writes it itself.
const useService = url => inExtensionHost(`(() => {
  const fs = process.getBuiltinModule('fs'), root = ${JSON.stringify(path.join(CONTAINER, 'Data/Library/Application Support'))};
  const user = fs.readdirSync(root).map(name => root + '/' + name + '/User').find(dir => fs.existsSync(dir));
  if (!user) return false;
  fs.writeFileSync(user + '/settings.json', JSON.stringify({'hypeproofChat.proxyUrl': ${JSON.stringify(url)}})); return true;
})()`);

async function typeAndSend(text) {
  need(await inPage(60, `const t = d.querySelector('textarea:not([disabled])'); if (!t) return false; t.focus();
    Object.getOwnPropertyDescriptor(d.defaultView.HTMLTextAreaElement.prototype, 'value').set.call(t, ${JSON.stringify(text)});
    t.dispatchEvent(new d.defaultView.Event('input', {bubbles: true})); return true;`), 'no message box');
  need(await clickButton(20, '메시지 보내기'), 'the message cannot be sent');
}
const pageSaved = (folder, answer) => until(60, () => {
  try { return fs.readFileSync(path.join(folder, 'index.html'), 'utf8').includes(pageTitle(answer)); } catch { return false; }
});

const storePicture = (evidence, name, prepare = null) => inWorkbench(async send => {
  await send('Emulation.setDeviceMetricsOverride', {width: 1440, height: 900, deviceScaleFactor: 2, mobile: false});
  await sleep(5000);
  if (prepare) { console.log(name, 'prepared', await prepare()); await sleep(1500); }
  const shot = await send('Page.captureScreenshot', {format: 'png'});
  fs.writeFileSync(path.join(evidence, name), Buffer.from(shot.result.data, 'base64'));
  await send('Emulation.clearDeviceMetricsOverride');
});

// The question a person typed, in view below the sticky line.
const showQuestion = () => inPage(5, "const e = [...d.querySelectorAll('main *, body *')].filter(e => e.children.length === 0 && e.textContent.trim() === '내 소개 홈페이지 만들어 줘').pop(); if (!e) return false; e.scrollIntoView({block: 'center'}); let s = e; while ((s = s.parentElement)) if (s.scrollHeight > s.clientHeight + 20 && /auto|scroll/.test(d.defaultView.getComputedStyle(s).overflowY)) { s.scrollTop += 170; break; } return e.tagName + ' ' + (e.className || '');");

// From the start page to a saved page, the way a new person goes.
async function freeStart(child, folder, evidence, seen) {
  const screen = name => spawnSync('screencapture', ['-x', path.join(evidence, name)]);
  await inPage(60, "return [...d.querySelectorAll('button')].some(b => b.innerText.includes('네, 만 14세 이상입니다'))");
  await storePicture(evidence, 'store-1-start.png');
  need(await clickButton(60, '네, 만 14세 이상입니다'), 'no age question');
  await sleep(6000);
  screen('folder-panel.png');
  const claimsBeforePick = seen.claims;
  press(child, 'keystroke "g" using {command down, shift down}', `keystroke ${JSON.stringify(folder)}`, 'key code 36', 'key code 36');
  need(await until(60, () => seen.claims > 0, 500), 'no seat was asked for after the folder was picked');
  await sleep(20_000); // the window opens the folder and starts a new extension host
  // VS Code asks whether the folder's authors are trusted.
  await inWorkbench(send => send('Runtime.evaluate', {expression: "[...document.querySelectorAll('.monaco-dialog-box .monaco-button')].find(b => b.textContent.startsWith('예, '))?.click()"}));
  await sleep(5000);
  await typeAndSend('내 소개 홈페이지 만들어 줘');
  await sleep(6000);
  screen('ai-consent.png');
  const chatsBeforeConsent = seen.chats.length;
  press(child, 'key code 36'); // 동의하고 보내기
  // The picked folder is empty, so Studio must not ask what its AI may do there. Answered if it does, to see the rest.
  const askedAboutFolder = await inPage(30, "const b = d.querySelector('[data-folder-full]'); if (!b) return false; b.click(); return true;");
  const saved = await pageSaved(folder, 1);
  await sleep(3000);
  screen('first-page.png');
  await storePicture(evidence, 'store-2-answer.png', showQuestion);
  const opened = await clickButton(20, '미리보기');
  await sleep(10_000);
  console.log('preview opened', opened, JSON.stringify((await targets()).map(t => [t.type, t.url.slice(0, 120)])));
  await storePicture(evidence, 'store-3-preview.png', showQuestion);
  return {claims_before_pick: claimsBeforePick, claims: seen.claims, chats_before_consent: chatsBeforeConsent, asked_about_folder: askedAboutFolder === true, page_saved: saved};
}

const errorNotifications = () => inWorkbench(async send => (await send('Runtime.evaluate', {returnByValue: true, expression:
  "[...document.querySelectorAll('.notification-list-item')].filter(n => n.querySelector('.codicon-error')).map(n => n.querySelector('.notification-list-item-message')?.textContent ?? '')"})).result.result.value);

// Ctrl+Shift+` is New Terminal. The direct download opens one.
async function terminalOpens(child) {
  press(child, 'key code 50 using {control down, shift down}');
  await sleep(5000);
  return inWorkbench(async send => (await send('Runtime.evaluate', {returnByValue: true, expression:
    "document.querySelector('.terminal-outer-container, .integrated-terminal, .terminal-wrapper') !== null"})).result.result.value);
}

async function main() {
  const [appArg, evidence, flag] = process.argv.slice(2);
  if (!appArg || !evidence || flag && flag !== '--require-clean') throw Error('usage: mas-sandbox-smoke.mjs <App.app> <new evidence dir> [--require-clean]');
  if (process.env.GITHUB_ACTIONS !== 'true') throw Error('run only on a disposable CI runner');
  const app = path.resolve(appArg);
  if (fs.existsSync(CONTAINER)) throw Error('this Mac already has an HP Studio container; use a clean runner');
  fs.mkdirSync(evidence, {recursive: false});
  const result = {schema: 'hps-macos-mas-sandbox-smoke/v1', signature: 'ad-hoc', app, checks: {}};
  const main = path.join(app, 'Contents/MacOS/HypeProof Studio');
  // Outside the container: the app may touch it only after the learner picks it.
  const folder = path.join(os.homedir(), 'my-homepage');
  const service = await standInService();
  let child;
  try {
    sign(app, evidence);
    result.checks.ad_hoc_signature = true;
    const out = fs.openSync(path.join(evidence, 'app.log'), 'w');
    const started = Date.now();
    child = start(main, out);
    result.pid = child.pid;
    let exit = null;
    child.on('exit', (code, signal) => { exit = {code, signal}; });
    let workbench, chat;
    for (; Date.now() - started < 180_000 && !exit && !(workbench && chat); await sleep(2000)) {
      const list = await targets();
      workbench ??= list.find(t => t.url.includes('workbench.html') && t.webSocketDebuggerUrl);
      chat ??= list.find(t => t.url.startsWith('vscode-webview://') && /hypeproof/i.test(t.url));
    }
    await sleep(15_000); // let the start page draw, and catch a late crash
    result.targets = (await targets()).map(t => ({type: t.type, url: t.url.slice(0, 160)}));
    result.exit = exit;
    result.checks.main_process_alive = exit === null;
    result.checks.container_created = fs.existsSync(path.join(CONTAINER, 'Data'));
    result.checks.workbench = !!workbench;
    result.checks.chat_webview = !!chat;
    if (workbench && !exit) {
      await screenshot(evidence, 'workbench.png');
      result.error_notifications = await errorNotifications();

      fs.mkdirSync(folder);
      result.folder = {before_pick: await folderAccess(folder, 'before.txt')};
      if (await useService(service.url) !== true) throw Error('the stand-in Service could not be set');
      await stop(child);
      child = start(main, out);
      await until(120, workbenchTarget);
      result.free_start = await freeStart(child, folder, evidence, service.seen);
      result.folder.after_pick = await folderAccess(folder, 'picked.txt');
      result.folder.remembered = await folderRemembered(folder);
      await stop(child);
      child = start(main, out);
      await until(120, workbenchTarget);
      await sleep(20_000);
      result.folder.after_relaunch = await folderAccess(folder, 'relaunched.txt');
      await typeAndSend('제목을 바꿔 줘');
      result.free_start.page_saved_after_relaunch = await pageSaved(folder, 2);
      result.free_start.editions = service.seen.chats;
      result.terminal_opens = await terminalOpens(child);
      await screenshot(evidence, 'folder-relaunched.png');
      result.error_notifications.push(...await errorNotifications());
      result.checks.no_error_notification = result.error_notifications.length === 0;
      result.checks.folder_needs_pick = !usable(result.folder.before_pick);
      result.checks.folder_picked = usable(result.folder.after_pick);
      result.checks.folder_remembered = result.folder.remembered === true;
      result.checks.folder_after_relaunch = usable(result.folder.after_relaunch);
      result.checks.no_terminal = result.terminal_opens === false;
      const {claims_before_pick, claims, chats_before_consent, asked_about_folder, page_saved, page_saved_after_relaunch, editions} = result.free_start;
      result.checks.free_start = claims_before_pick === 0 && claims === 1 && page_saved === true;
      result.checks.consent_before_sending = chats_before_consent === 0;
      result.checks.no_folder_question = asked_about_folder === false;
      result.checks.names_store_edition = editions.length > 0 && editions.every(edition => edition === 'mas');
      result.checks.page_after_relaunch = page_saved_after_relaunch === true;
    }
  } catch (error) {
    result.error = String(error?.stack ?? error);
    spawnSync('screencapture', ['-x', path.join(evidence, 'failure.png')]);
    // What the chat offered at that moment: controls and their state, no typed text.
    result.controls_at_failure = await inPage(5, `const c = [...d.querySelectorAll('textarea, button, dialog[open]')].map(e =>
      [e.tagName, (e.getAttribute('aria-label') ?? e.getAttribute('placeholder') ?? e.innerText ?? '').slice(0, 60), e.disabled === true, e.value?.length ?? 0]);
      return c.some(e => e[0] === 'TEXTAREA') && c;`).catch(() => null);
  } finally {
    if (child) await stop(child);
    service.close();
    fs.rmSync(folder, {recursive: true, force: true});
    // A child that crashes does not stop the app, but macOS shows its crash window over it.
    result.crash_reports = fs.existsSync(CRASH_REPORTS) ? fs.readdirSync(CRASH_REPORTS).filter(n => n.startsWith('HypeProof Studio')) : [];
    result.checks.no_crash_report = result.crash_reports.length === 0;
    for (const name of result.crash_reports) fs.copyFileSync(path.join(CRASH_REPORTS, name), path.join(evidence, name));
    const log = spawnSync('log', ['show', '--last', '15m', '--style', 'compact', '--predicate',
      'sender == "Sandbox" AND eventMessage CONTAINS "HypeProof"'], {encoding: 'utf8', maxBuffer: 64 << 20});
    const denials = {};
    for (const line of (log.stdout ?? '').split('\n')) {
      const hit = /deny\(\d+\) (.+)$/.exec(line);
      if (hit) denials[hit[1]] = (denials[hit[1]] ?? 0) + 1;
    }
    result.sandbox_denials = denials;
    spawnSync(LSREGISTER, ['-u', app]);
    fs.rmSync(app, {recursive: true, force: true});
    result.cleanup = {app_absent: !fs.existsSync(app)};
    const names = ['ad_hoc_signature', 'main_process_alive', 'container_created', 'workbench', 'chat_webview', 'folder_needs_pick', 'folder_picked',
      'free_start', 'consent_before_sending', 'names_store_edition',
      ...(flag ? ['no_error_notification', 'no_crash_report', 'no_folder_question', 'folder_remembered', 'folder_after_relaunch', 'page_after_relaunch', 'no_terminal'] : [])];
    result.status = !result.error && names.every(n => result.checks[n] === true) ? 'PASS' : 'FAIL';
    fs.writeFileSync(path.join(evidence, 'smoke.json'), JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify(result, null, 2));
  }
  if (result.status !== 'PASS') process.exitCode = 1;
}

if (process.argv[1] && import.meta.filename === fs.realpathSync(process.argv[1])) await main();
