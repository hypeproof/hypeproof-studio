#!/usr/bin/env node
// Launch a prepared MAS app under App Sandbox on a disposable Mac and look at it.
//
// Signs the app ad hoc with the MAS entitlements, starts it with its default user data path, and
// requires over CDP that the workbench and the hypeproof-chat webview render and that the main
// process stays up. Writes a screenshot, the error notifications on screen, the sandbox denials
// and smoke.json. This shows the prepared bytes start inside a container; it is not evidence for
// the Apple-signed package, sign-in or an AI turn.
//
// --require-clean also fails on an error notification: an upload must not greet a learner or an
// App Review tester with one.
//
// Run it only on a CI runner: the bundle id is the real one, so a Mac with another HP Studio
// install would share its container, URL scheme and keychain item.
//
// Usage: node scripts/release/mas-sandbox-smoke.mjs <App.app> <new evidence dir> [--require-clean]
import {execFileSync, spawn, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ENT = path.join(import.meta.dirname, 'macos-entitlements/mas');
const LSREGISTER = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';
const TEAM = 'RZBNT9ZB67', BUNDLE_ID = 'ai.hypeproof.studio';
const CONTAINER = path.join(os.homedir(), 'Library/Containers', BUNDLE_ID);
const PORT = 9339;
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

async function targets() {
  try { return await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); } catch { return []; }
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

async function main() {
  const [appArg, evidence, flag] = process.argv.slice(2);
  if (!appArg || !evidence || flag && flag !== '--require-clean') throw Error('usage: mas-sandbox-smoke.mjs <App.app> <new evidence dir> [--require-clean]');
  if (process.env.GITHUB_ACTIONS !== 'true') throw Error('run only on a disposable CI runner');
  const app = path.resolve(appArg);
  if (fs.existsSync(CONTAINER)) throw Error('this Mac already has an HP Studio container; use a clean runner');
  fs.mkdirSync(evidence, {recursive: false});
  const result = {schema: 'hps-macos-mas-sandbox-smoke/v1', signature: 'ad-hoc', app, checks: {}};
  const main = path.join(app, 'Contents/MacOS/HypeProof Studio');
  let child;
  try {
    sign(app, evidence);
    result.checks.ad_hoc_signature = true;
    const out = fs.openSync(path.join(evidence, 'app.log'), 'w');
    const started = Date.now();
    child = spawn(main, [`--remote-debugging-port=${PORT}`], {stdio: ['ignore', out, out]});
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
      const [shot, errors] = await cdp(workbench, async send => [
        await send('Page.captureScreenshot', {format: 'png'}),
        await send('Runtime.evaluate', {returnByValue: true, expression:
          "[...document.querySelectorAll('.notification-list-item')].filter(n => n.querySelector('.codicon-error')).map(n => n.querySelector('.notification-list-item-message')?.textContent ?? '')"})]);
      fs.writeFileSync(path.join(evidence, 'workbench.png'), Buffer.from(shot.result.data, 'base64'));
      result.error_notifications = errors.result.result.value;
      result.checks.no_error_notification = result.error_notifications?.length === 0;
    }
  } finally {
    if (child?.exitCode === null) {
      child.kill('SIGTERM');
      for (let i = 0; i < 20 && child.exitCode === null && child.signalCode === null; i++) await sleep(500);
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }
    const log = spawnSync('log', ['show', '--last', '10m', '--style', 'compact', '--predicate',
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
    const names = ['ad_hoc_signature', 'main_process_alive', 'container_created', 'workbench', 'chat_webview',
      ...(flag ? ['no_error_notification'] : [])];
    result.status = names.every(n => result.checks[n] === true) ? 'PASS' : 'FAIL';
    fs.writeFileSync(path.join(evidence, 'smoke.json'), JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify(result, null, 2));
  }
  if (result.status !== 'PASS') process.exitCode = 1;
}

if (process.argv[1] && import.meta.filename === fs.realpathSync(process.argv[1])) await main();
