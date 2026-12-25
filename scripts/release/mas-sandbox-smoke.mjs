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
// Writes screenshots, the error notifications of all three starts, the sandbox denials and smoke.json. This
// shows the prepared bytes work inside a container; it is not evidence for the Apple-signed
// package, sign-in or an AI turn.
//
// --require-clean also fails on an error notification, on a crash report (macOS says the app "quit
// unexpectedly", also for a child process), on a question about the empty folder just picked, on a folder
// that is not stored or is lost after the relaunch, and on a terminal: an upload must not greet a person or
// an App Review tester with one. Releases made before the core patch (hps-mas-sandbox.patch) fail these.
//
// Every result goes through mas-sandbox-gate.mjs: what could not be observed fails every run, what was seen
// once stays, and each start is watched until the app has ended. journey() is the order of the checks;
// packagedApp() is how each thing is observed on the Mac.
//
// Run it only on a CI runner: the bundle id is the real one, so a Mac with another HP Studio
// install would share its container, URL scheme and keychain item.
//
// Usage: node scripts/release/mas-sandbox-smoke.mjs <App.app> <new evidence dir> [--require-clean]
import {execFile, execFileSync, spawn, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {promisify} from 'node:util';
import {createGate, STARTS} from './mas-sandbox-gate.mjs';
import {askForTerminal, cdp, crashesOf, crashReports, crashReportsIn, evaluate, exists, folderAccess, folderRemembered, inNode, listNotifications, maybeInPages, maybeTargets, previewOf, processEnded, showError, sleep, terminals, until, watchApp} from './mas-sandbox-watch.mjs';
import {pageTitle, standInService} from './mas-stand-in-service.mjs';

const ENT = path.join(import.meta.dirname, 'macos-entitlements/mas');
const LSREGISTER = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';
const TEAM = 'RZBNT9ZB67', BUNDLE_ID = 'ai.hypeproof.studio';
const CONTAINER = path.join(os.homedir(), 'Library/Containers', BUNDLE_ID);
const CRASH_REPORTS = path.join(os.homedir(), 'Library/Logs/DiagnosticReports');
// App Store Connect takes a Mac screenshot only in a few sizes. This is 1440 x 900 points on a 2x screen.
export const STORE_SHOT = {width: 2880, height: 1800, scale: 2, dir: 'store-screenshots'};
const PORT = 9339, EXTENSION_HOST_PORT = 9340, EXTENSION_HOST_PORTS = Array.from({length: 10}, (_, i) => EXTENSION_HOST_PORT + i);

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

/** The pixel size of a PNG, from its header. Anything else is an error, not a size. */
export function pngSize(png) {
  const signature = '89504e470d0a1a0a';
  if (png.length < 24 || png.subarray(0, 8).toString('hex') !== signature || png.subarray(12, 16).toString('latin1') !== 'IHDR') throw Error('not a PNG');
  return {width: png.readUInt32BE(16), height: png.readUInt32BE(20)};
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

// The journey of a new person, on `app`. Each check says what it must see; mas-sandbox-gate.mjs turns an observation
// that fails, hangs or is empty into "unknown", which is never a pass.
export async function journey(app, gate, pause = sleep) {
  const {check, step} = gate;
  const refused = access => access.list === 'EPERM' && access.write === 'EPERM' && access.child === 'EPERM';
  const usable = access => access.list === 'ok' && access.write === 'ok' && access.child === 'ok';
  const yes = saw => saw === true;
  const start = what => { const watch = gate.watch(); return step(what, () => app.start(watch)); };
  // The watch goes on while the app quits. Only the exit of its process ends it.
  const quit = async what => {
    await step(`before ${what}`, () => app.prove(), 300_000);
    await step(what, () => app.quit());
  };
  const count = list => { if (!Array.isArray(list)) throw Error('no list to count'); return list.length; };
  // How many came before that moment. Without the moment nobody knows.
  const before = (times, moment, what) => {
    if (!Number.isFinite(moment) || !times.every(Number.isFinite)) throw Error(`the time of ${what} is not known`);
    return times.filter(at => at <= moment).length;
  };

  // 1. As it comes: it starts, and it cannot use a folder that nobody picked.
  await check('ad_hoc_signature', () => app.sign(), saw => saw === 'verified', 600_000);
  await start('the first start');
  await check('workbench', () => app.workbench(), yes, 200_000);
  await check('chat_webview', () => app.chat(), yes, 200_000);
  await step('the start page', () => pause(15_000)); // it draws, and a late crash shows
  await check('container_created', () => app.container(), yes);
  await step('a picture', () => app.picture('workbench.png'));
  await step('a store picture', () => app.storeShot('1-start.png'));
  await check('folder_needs_pick', () => app.folderAccess('before.txt'), refused, 120_000);
  await step('the stand-in Service', () => app.useService());
  await quit('the first quit');

  // 2. From the start page to a saved page, the way a new person goes.
  await start('the second start');
  await step('the age question', () => app.answerAge(), 200_000);
  await step('the folder panel', () => app.folderPanel());
  await step('the panel', () => pause(3000));
  await step('a picture', () => app.screen('folder-panel.png'));
  const picked = await step('the folder', () => app.pickFolder());
  await step('the new window', () => pause(20_000)); // it opens the folder and starts a new extension host
  await step('the trust question', () => app.trustFolder());
  await step('the chat', () => pause(5000));
  await step('a message', () => app.send('내 소개 홈페이지 만들어 줘'));
  const consent = await step('the AI consent', () => app.consent());
  await step('a request that does not wait for the answer', () => pause(3000));
  await step('a picture', () => app.screen('ai-consent.png'));
  const agreed = await step('the answer', () => app.agree());
  await check('free_start', async () => {
    const saved = await app.pageSaved(1), claims = await app.claims();
    return {claims_before_pick: before(claims, picked, 'the pick'), claims: count(claims), page_saved: saved};
  }, saw => saw.claims_before_pick === 0 && saw.claims === 1 && saw.page_saved === true, 120_000);
  // "None before the consent" says something only if it was asked for, and if a message went out after it.
  await check('consent_before_sending', async () => {
    const chats = await app.chats();
    return {asked: consent, before: before(chats.map(chat => chat.at), agreed, 'the consent'), after: count(chats)};
  }, saw => saw.asked.includes('동의하고 보내기') && saw.before === 0 && saw.after > 0);
  await step('the page', () => pause(3000));
  await step('a picture', () => app.screen('first-page.png'));
  await step('a store picture', () => app.storeShot('2-first-page.png'));
  await check('folder_picked', () => app.folderAccess('picked.txt'), usable, 120_000);
  await check('folder_remembered', () => app.folderRemembered(), yes, 120_000);
  await quit('the second quit');

  // 3. The next day: the folder still works, and there is no terminal.
  await start('the third start');
  await step('the window', async () => { if (await app.workbench() !== true) throw Error('no window after the third start'); }, 200_000);
  await step('the chat', () => pause(20_000));
  await check('folder_after_relaunch', () => app.folderAccess('relaunched.txt'), usable, 120_000);
  // Only the answer to this message may bring the second page, and the seat is still the one from the day before.
  const already = await step('the page of the day before', () => app.pageShows(2)), sent = count(await step('the messages of the day before', () => app.chats()));
  await step('a second message', () => app.send('제목을 바꿔 줘'));
  await check('page_after_relaunch', async () => {
    const saved = await app.pageSaved(2);
    return {already, saved, messages: count(await app.chats()) - sent, claims: count(await app.claims())};
  }, saw => saw.already === false && saw.saved === true && saw.messages === 1 && saw.claims === 1, 120_000);
  // What shows on its own is written down by the watch. Here somebody asks for a terminal.
  await check('no_terminal', () => app.askForTerminal(), saw => saw.keys > 0 && saw.terminals === 0, 200_000);
  await step('a picture', () => app.picture('folder-relaunched.png'));
  await step('a store picture', () => app.storeShot('3-next-day.png'));
  await quit('the last quit');
}

/** The journey, and the checks on all of it, which are made also after a step that failed. */
export async function inspect(app, gate, pause = sleep) {
  const {check, step} = gate, everyStart = (saw, good) => Array.isArray(saw) && saw.length === STARTS && saw.every(good);
  try { await journey(app, gate, pause); } catch (error) {
    gate.stopped(error);
    await step('the evidence of the failure', () => app.atFailure()).catch(() => {});
  }
  await step('the end of the app', () => app.stop()).catch(gate.stopped);
  // It ran until it was asked to quit the way a person does, and that ended it.
  await check('main_process_alive', () => app.exits(), saw => everyStart(saw, exit => exit.by === 'Cmd+Q' && exit.code === 0));
  // The watch has written down each error that showed. Here it must have seen the one that was shown on purpose.
  await check('no_error_notification', () => app.provenErrors(), saw => everyStart(saw, proven => proven === true));
  // The question would be in the chat. The watch must have seen the chat in both starts with a folder.
  await check('no_folder_question', () => app.chatsWatched(), saw => everyStart(saw, Number.isInteger) && saw[1] > 0 && saw[2] > 0);
  await check('names_store_edition', () => app.chats(), saw => saw.length > 0 && saw.every(chat => chat.edition === 'mas'));
  await check('no_crash_report', () => app.crashReports(), saw => Array.isArray(saw) && saw.length === 0, 200_000);
}

// System Events sends real key presses to the app, so the open panel is used the way a learner does.
// Gives the moment before the last one, which is the one that answers.
async function press(child, ...steps) {
  const run = lines => promisify(execFile)('osascript', lines.flatMap(line => ['-e', line]), {timeout: 60_000});
  const tell = step => `tell application "System Events" to ${step}`;
  await run([tell(`set frontmost of (first process whose unix id is ${child.pid}) to true`), 'delay 1', ...steps.slice(0, -1).flatMap(step => [tell(step), 'delay 1'])]);
  const at = Date.now();
  await run([tell(steps.at(-1)), 'delay 1']);
  return at;
}

// Waits for a macOS sheet (the open panel, a question) over the app's window and reads `what` from it.
async function sheet(child, what, shows) {
  let last = 'no sheet';
  const read = async () => (await promisify(execFile)('osascript', ['-e',
    `tell application "System Events" to get ${what} of sheet 1 of window 1 of (first process whose unix id is ${child.pid})`], {timeout: 30_000})).stdout.trim();
  const found = await until(60, async () => { try { last = await read(); return shows(last) && last; } catch (error) { last = String(error.stderr ?? error); } });
  if (!found) throw Error(`the sheet did not show: ${last}`);
  return found;
}

const inContainer = path.join(CONTAINER, 'Data/Library/Application Support');

/** The app on this Mac. Every method observes or acts, and throws if it could not. */
function packagedApp({bundle, evidence, folder, service}) {
  const main = path.join(bundle, 'Contents/MacOS/HypeProof Studio'), log = fs.openSync(path.join(evidence, 'app.log'), 'w');
  const extension = path.join(bundle, 'Contents/Resources/app/extensions/hypeproof-chat/dist/extension.js'), watches = [], exits = [];
  let child, watch;
  const running = () => child !== undefined && child.exitCode === null && child.signalCode === null;
  const workbenchTarget = async () => (await maybeTargets(PORT)).find(t => t.url.includes('workbench.html'));
  const inWorkbench = async calls => {
    const target = await until(60, workbenchTarget);
    if (!target) throw Error('no window of the app');
    return cdp(target, calls);
  };
  // A page of the app that can be debugged, or false if the app quit or did not show it.
  const shows = matches => until(180, async () => !running() || (await maybeTargets(PORT)).some(matches), 2000).then(found => found === true && running());
  const need = (done, what) => { if (done !== true) throw Error(what); };
  const clickButton = (seconds, label) => until(seconds, () => maybeInPages(PORT, `const b = [...d.querySelectorAll('button')].find(b => !b.disabled && (b.getAttribute('aria-label') ?? b.innerText).includes(${JSON.stringify(label)}));
    if (!b) return false; b.click(); return true;`));
  async function stop() {
    for (const [by, how] of [['Cmd+Q', () => press(child, 'keystroke "q" using command down')], ['SIGTERM', () => child.kill('SIGTERM')], ['SIGKILL', () => child.kill('SIGKILL')]]) {
      if (!running()) return;
      exits.at(-1).by = by;
      try { await how(); } catch (error) { console.error(String(error)); }
      await until(30, () => !running(), 100);
    }
    if (running()) throw Error('the app did not quit');
  }
  return {
    watches,
    sign() { sign(bundle, evidence); return 'verified'; },
    start(gate) {
      if (running()) throw Error('the app still runs');
      const exit = {by: 'itself'};
      exits.push(exit);
      child = spawn(main, [`--remote-debugging-port=${PORT}`, `--inspect-extensions=${EXTENSION_HOST_PORT}`], {stdio: ['ignore', log, log]});
      child.once('exit', (code, signal) => Object.assign(exit, {code, signal, at: Date.now()}));
      const {pid} = child;
      watch = watchApp(PORT, gate, {hasEnded: () => processEnded(pid), isPreview: previewOf(folder)});
      watches.push(watch);
    },
    workbench: () => shows(t => t.url.includes('workbench.html')),
    chat: () => shows(t => t.url.startsWith('vscode-webview://') && /hypeproof/i.test(t.url)),
    container: () => exists(path.join(CONTAINER, 'Data')),
    // What showed cannot be seen after the quit, so the watch is proven before it.
    prove: () => watch.prove({
      show: text => showError(EXTENSION_HOST_PORTS, extension, text),
      list: () => listNotifications(EXTENSION_HOST_PORTS, extension),
      terminals: () => terminals(EXTENSION_HOST_PORTS, extension),
    }),
    async quit() {
      await stop();
      const exit = exits.at(-1);
      Object.assign(exit, await watch.ended(exit));
    },
    stop,
    exits: () => exits,
    provenErrors: () => watches.map(watch => watch.seen.proven),
    chatsWatched: () => watches.map(watch => watch.seen.inputs),
    crashReports: () => crashesOf(CRASH_REPORTS, 'HypeProof Studio', {control: 'sleep', crash: () => { spawn('/bin/sleep', ['60'], {stdio: 'ignore'}).kill('SIGSEGV'); }}),

    // In the extension host: the process in which hypeproof-chat reads and writes a learner's files.
    folderAccess: name => folderAccess(EXTENSION_HOST_PORTS, folder, name),
    // A readable folder after the relaunch does not show that the app stored its access: in one of four runs
    // of a release without the core patch it was readable too (2026-12-13, cause unknown).
    folderRemembered: () => folderRemembered(EXTENSION_HOST_PORTS, inContainer, folder),
    // The settings file is inside the container, so the app writes it itself.
    async useService() {
      need(await inNode(EXTENSION_HOST_PORTS, `(() => {
        const fs = process.getBuiltinModule('fs'), root = ${JSON.stringify(inContainer)};
        const user = fs.readdirSync(root).map(name => root + '/' + name + '/User').find(dir => fs.statSync(dir, {throwIfNoEntry: false})?.isDirectory());
        if (!user) return false;
        fs.writeFileSync(user + '/settings.json', JSON.stringify({'hypeproofChat.proxyUrl': ${JSON.stringify(service.url)}})); return true;
      })()`), 'the stand-in Service could not be set');
    },
    claims: () => [...service.seen.claims],
    chats: () => [...service.seen.chats],

    answerAge: async () => need(await clickButton(120, '네, 만 14세 이상입니다'), 'no age question'),
    folderPanel: () => sheet(child, 'role', role => role === 'AXSheet'),
    async pickFolder() {
      const at = await press(child, 'keystroke "g" using {command down, shift down}', `keystroke ${JSON.stringify(folder)}`, 'key code 36', 'key code 36');
      need(await until(60, () => service.seen.claims.length > 0, 500), 'no seat was asked for after the folder was picked');
      return at;
    },
    // VS Code asks whether the folder's authors are trusted.
    trustFolder: () => inWorkbench(send => evaluate(send, "[...document.querySelectorAll('.monaco-dialog-box .monaco-button')].find(b => b.textContent.startsWith('예, '))?.click()")),
    async send(text) {
      need(await until(60, () => maybeInPages(PORT, `const t = d.querySelector('textarea:not([disabled])'); if (!t) return false; t.focus();
        Object.getOwnPropertyDescriptor(d.defaultView.HTMLTextAreaElement.prototype, 'value').set.call(t, ${JSON.stringify(text)});
        t.dispatchEvent(new d.defaultView.Event('input', {bubbles: true})); return true;`)), 'no message box');
      need(await clickButton(20, '메시지 보내기'), 'the message cannot be sent');
    },
    // The names of the buttons of the question about the AI providers.
    consent: () => sheet(child, 'name of every button', names => names.includes('동의하고 보내기')),
    agree: () => press(child, 'key code 36'), // 동의하고 보내기
    pageShows(answer) {
      const page = path.join(folder, 'index.html');
      return exists(page) && fs.readFileSync(page, 'utf8').includes(pageTitle(answer));
    },
    pageSaved(answer) { return until(60, () => this.pageShows(answer)); },
    askForTerminal: () => askForTerminal(inWorkbench, () => press(child, 'key code 50 using {control down, shift down}'), // Ctrl+Shift+`
      () => terminals(EXTENSION_HOST_PORTS, extension)),

    picture: name => inWorkbench(async send => {
      const {data} = await send('Page.captureScreenshot', {format: 'png'});
      fs.writeFileSync(path.join(evidence, name), Buffer.from(data, 'base64'));
    }),
    screen: name => screenshot(path.join(evidence, name)),
    // The window drawn at the store size, so its layout is the one a person sees on such a screen. The window gets its
    // own size back afterwards, also when the picture failed. A picture of another size is not kept.
    storeShot: name => inWorkbench(async send => {
      const {width, height, scale, dir} = STORE_SHOT;
      await send('Emulation.setDeviceMetricsOverride', {width: width / scale, height: height / scale, deviceScaleFactor: scale, mobile: false});
      try {
        await sleep(2000); // it lays out again
        const png = Buffer.from((await send('Page.captureScreenshot', {format: 'png'})).data, 'base64'), size = pngSize(png);
        if (size.width !== width || size.height !== height) throw Error(`the store picture is ${size.width} x ${size.height}, not ${width} x ${height}`);
        fs.mkdirSync(path.join(evidence, dir), {recursive: true});
        fs.writeFileSync(path.join(evidence, dir, name), png);
      } finally {
        await send('Emulation.clearDeviceMetricsOverride', {});
      }
    }),
    async atFailure() {
      this.screen('failure.png');
      // What the chat offered at that moment: controls and their state, no typed text.
      const controls = await maybeInPages(PORT, `const c = [...d.querySelectorAll('textarea, button, dialog[open]')].map(e =>
        [e.tagName, (e.getAttribute('aria-label') ?? e.getAttribute('placeholder') ?? e.innerText ?? '').slice(0, 60), e.disabled === true, e.value?.length ?? 0]);
        return c.some(e => e[0] === 'TEXTAREA') && c;`);
      fs.writeFileSync(path.join(evidence, 'controls-at-failure.json'), JSON.stringify(controls, null, 2) + '\n');
    },
  };
}

/** A picture of the whole screen. A picture that macOS did not take stops the step. */
export function screenshot(file) {
  const {status, signal, error, stderr} = spawnSync('screencapture', ['-x', file], {timeout: 30_000, encoding: 'utf8'});
  if (error || status !== 0 || !(fs.statSync(file, {throwIfNoEntry: false})?.size > 0)) throw Error(`the screen could not be taken: ${error?.message ?? signal ?? stderr ?? status}`);
}

function sandboxDenials() {
  const log = spawnSync('log', ['show', '--last', '15m', '--style', 'compact', '--predicate',
    'sender == "Sandbox" AND eventMessage CONTAINS "HypeProof"'], {encoding: 'utf8', maxBuffer: 64 << 20, timeout: 300_000});
  const denials = {};
  for (const line of (log.stdout ?? '').split('\n')) {
    const hit = /deny\(\d+\) (.+)$/.exec(line);
    if (hit) denials[hit[1]] = (denials[hit[1]] ?? 0) + 1;
  }
  return denials;
}

async function main() {
  const [appArg, evidence, flag] = process.argv.slice(2);
  if (!appArg || !evidence || flag && flag !== '--require-clean') throw Error('usage: mas-sandbox-smoke.mjs <App.app> <new evidence dir> [--require-clean]');
  if (process.env.GITHUB_ACTIONS !== 'true') throw Error('run only on a disposable CI runner');
  const bundle = path.resolve(appArg);
  if (exists(CONTAINER)) throw Error('this Mac already has an HP Studio container; use a clean runner');
  fs.mkdirSync(evidence, {recursive: false});
  // Outside the container: the app may touch it only after the learner picks it.
  const folder = path.join(os.homedir(), 'hp-mas-folder');
  fs.mkdirSync(folder);
  const service = await standInService(), gate = createGate(), app = packagedApp({bundle, evidence, folder, service});
  let denials, reports;
  try {
    await inspect(app, gate);
    denials = sandboxDenials(); // this takes a while: time for a crash report that comes late
    // The last list decides, and the same list is kept. A list that cannot be made stops the check. The report on purpose
    // showed that macOS has made the folder, so now a folder that is not there stops the check too.
    reports = crashReportsIn(CRASH_REPORTS, 'HypeProof Studio');
    const counted = gate.report(true).observed.no_crash_report.saw ?? [], late = reports.filter(name => !counted.includes(name));
    if (late.length) throw Error(`crash reports that came after the check: ${late}`);
  } catch (error) { gate.stopped(error); } finally {
    for (const watch of app.watches) watch.close();
    service.close();
    fs.rmSync(folder, {recursive: true, force: true});
    // A child that crashes does not stop the app, but macOS shows its crash window over it. When the check stopped
    // before its last list, it has failed already, and a list is made here only for the evidence.
    try {
      reports ??= crashReports(CRASH_REPORTS, 'HypeProof Studio');
      for (const name of reports) fs.copyFileSync(path.join(CRASH_REPORTS, name), path.join(evidence, name));
    } catch (error) { gate.stopped(error); }
    spawnSync(LSREGISTER, ['-u', bundle], {timeout: 60_000});
    fs.rmSync(bundle, {recursive: true, force: true});
  }
  const result = {schema: 'hps-macos-mas-sandbox-smoke/v3', signature: 'ad-hoc', app: bundle, require_clean: flag !== undefined, ...gate.report(flag !== undefined),
    watched: app.watches.map(watch => watch.seen),
    sandbox_denials: denials, cleanup: {app_absent: !exists(bundle)}};
  fs.writeFileSync(path.join(evidence, 'smoke.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
  if (result.status !== 'PASS') process.exitCode = 1;
}

if (process.argv[1] && import.meta.filename === fs.realpathSync(process.argv[1])) await main();
