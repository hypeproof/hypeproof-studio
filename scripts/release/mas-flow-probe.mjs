#!/usr/bin/env node
// Launch a prepared MAS app under App Sandbox on a disposable Mac and look at it.
//
// Signs the app ad hoc with the MAS entitlements, starts it with its default user data path, and
// requires over CDP that the workbench and the hypeproof-chat webview render and that the main
// process stays up. Then it picks a folder in the real open panel, quits, starts the app again and
// reads and writes that folder from the extension host, where the chat works. It also asks for a
// terminal, which the store edition must not give. Writes screenshots, the error notifications on
// screen, the sandbox denials and smoke.json. This shows the prepared bytes work inside a
// container; it is not evidence for the Apple-signed package, sign-in or an AI turn.
//
// --require-clean also fails on an error notification, on a crash report (macOS says the app "quit
// unexpectedly", also for a child process), on a folder that is not stored or is lost after the
// relaunch, and on a terminal: an upload must not greet a learner or an App Review tester with one. Releases
// made before the core patch (hps-mas-sandbox.patch) fail these.
//
// Run it only on a CI runner: the bundle id is the real one, so a Mac with another HP Studio
// install would share its container, URL scheme and keychain item.
//
// Usage: node scripts/release/mas-sandbox-smoke.mjs <App.app> <new evidence dir> [--require-clean]
import {execFileSync, spawn, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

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
  const child = spawn(main, [`--remote-debugging-port=${PORT}`, `--inspect-extensions=${EXTENSION_HOST_PORT}`], {stdio: ['ignore', log, log]});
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

async function pickFolder(child, folder, evidence) {
  press(child, 'keystroke "o" using command down');
  await sleep(4000);
  spawnSync('screencapture', ['-x', path.join(evidence, 'open-panel.png')]);
  press(child, 'keystroke "g" using {command down, shift down}', `keystroke ${JSON.stringify(folder)}`, 'key code 36', 'key code 36');
  await sleep(15_000); // the window opens the folder and starts a new extension host
}

// Ctrl+Shift+` is New Terminal. The direct download opens one.
async function terminalOpens(child) {
  press(child, 'key code 50 using {control down, shift down}');
  await sleep(5000);
  return inWorkbench(async send => (await send('Runtime.evaluate', {returnByValue: true, expression:
    "document.querySelector('.terminal-outer-container, .integrated-terminal, .terminal-wrapper') !== null"})).result.result.value);
}

const SERVICE_PORT = 18991;
const service = {claims: 0, chats: 0, distributions: [], seen: []};
function standInService() {
  const PROFILE = {"activity_id": "538fd713531e3679c776d98a861d1800f7dcb67dba435283152921efa94759f5", "activity_kind": "trial", "profile_id": "studio-open-trial", "model_selection": {"revision": "hps-model-selection/1", "runtime": "agent-sdk", "provider": "anthropic", "choices": [{"alias": "claude-haiku-5-5", "id": "claude-haiku-5-5", "label": "Claude Haiku 5.5", "effort": {"default": "medium", "allowed": ["low", "medium"]}}, {"alias": "claude-sonnet-5-5", "id": "claude-sonnet-5-5", "label": "Claude Sonnet 5.5", "effort": {"default": "medium", "allowed": ["low", "medium"]}}], "default": "claude-haiku-5-5", "source": "profile"}, "observation": {"format": "hps-observation/1", "scope": "e364f265606a70b0481f552b1def347984076f9acbba8300c9dd9b9a1b4726bd", "assess": true}, "module": {"version": "compiled:42207bfc03ff", "source": "compiled", "fallback": null}, "display_name": "Studio · 내 삶에 AI 더하기", "language": "ko", "series_index": 1, "series_total": 1, "assets_focus": ["taste", "intent_clarity", "context_design", "verification_reflex", "delegation_judgment", "iteration_reflex", "ownership"], "welcome": {"greeting_md": "지금 해결하거나 더 낫게 만들고 싶은 일이 있나요? 이미 하고 싶은 일이 분명하면 바로 말해주세요. 아직 막연하다면 아래 상황 중 가까운 것을 골라도 좋아요.\n\n이 앱 버전은 작업 관찰 화면을 지원하지 않습니다. 기존 작업은 계속할 수 있으며, 관찰하려면 Studio를 업데이트해 주세요.", "example_prompts": ["해야 할 일은 있는데 어디서 시작할지 모르겠어", "이미 하고 있는 일이 있는데 더 잘하고 싶어", "AI에게 맡기고 싶은데 어디까지 맡겨야 할지 모르겠어"]}, "ux": {"coach": {"naming_mode": "fixed", "fallback_name": "코치", "naming_prompt_md": "", "personality_prompt_md": "", "revisit_on_entry": false}, "suggestions": {"initial": [{"text": "해야 할 일은 있는데 어디서 시작할지 모르겠어", "style": "good", "caption": "시작이 막막해"}, {"text": "이미 하고 있는 일이 있는데 더 잘하고 싶어", "style": "good", "caption": "지금 일을 개선"}, {"text": "AI에게 맡기고 싶은데 어디까지 맡겨야 할지 모르겠어", "style": "good", "caption": "위임 범위 고민"}], "follow_up": []}, "hints": {"short_input": {"enabled": false, "min_chars": 1, "message_md": ""}, "roll_input_button": {"enabled": false, "label": "✨ 한 번 더 다듬어보기", "probe_md": "좋아요! 한 가지만 더 — 이 화면으로 환자가 하길 바라는 *행동*(전화·예약·약도)은 뭔가요?"}}, "retry_button": {"enabled": true, "show_counter": false}}, "publishing": {"enabled": false, "strategy": "local_only"}, "analytics": {"upload_session_logs": false}, "preview": {"type": "live_server", "auto_start": false}, "workspace_root": "~/HypeProofTrial", "workspace_start": "empty", "input": {"page_context": true, "image_paste": true}, "browser_control": {"enabled": true, "max_iterations": 8}, "curriculum_runtime": {"enabled": false}, "learning_wiki": {"enabled": false}, "browser_session": {"mode": "browse", "allowlist": []}, "minor_cohort": false, "game": {"template_tier": "website"}, "tools": {"web_search": true}, "sdk_tools": {"read": true, "write": true, "browser": true, "subagents": false, "shell": true}, "coach_runtime": "agent-sdk"};
  const code = 'stand-in-seat-token-000000000000000000';
  return http.createServer((req, res) => {
    let body = ''; req.on('data', c => { body += c; });
    req.on('end', () => {
      const route = req.url.split('?')[0];
      service.seen.push(`${req.method} ${route}${req.headers['x-hps-distribution'] ? ' dist=' + req.headers['x-hps-distribution'] : ''}`);
      const json = (status, value) => { res.writeHead(status, {'content-type': 'application/json'}); res.end(JSON.stringify(value)); };
      if (route === '/v1/trial/offer') return json(200, {entry: 'open', duration_hours: 24, unit: 'turn', bound: 'cost', claim: '/v1/free/claim', min_app_version: '2026.1020.2', available: true, refills: 'daily_kst_midnight'});
      if (route === '/v1/free/claim') { service.claims++; return json(200, {outcome: 'granted', code, profile: 'studio-open-trial', expires_at: Date.now() + 8 * 3600e3, refills_at: Date.now() + 8 * 3600e3}); }
      if (req.headers.authorization === `Bearer ${code}`) {
        if (route === '/v1/profile') return json(200, {...PROFILE, trial: {state: 'active', ends_at: new Date(Date.now() + 8 * 3600e3).toISOString(), request_limit: 10, requests_used: service.chats, bound: 'cost', refills_at: Date.now() + 8 * 3600e3}});
        if (route === '/v1/activity') return json(200, {activity_id: PROFILE.activity_id});
        if (route === '/v1/chat/completions') {
          service.chats++; service.distributions.push(req.headers['x-hps-distribution'] ?? null);
          const page = '페이지를 만들었어요.\n\n```html\n<!doctype html>\n<html lang="ko"><head><meta charset="utf-8"><title>내 소개</title></head><body><h1>STAND-IN PAGE' + (service.chats > 1 ? ' 2' : '') + '</h1></body></html>\n```\n';
          res.writeHead(200, {'content-type': 'text/event-stream'});
          for (const part of page.match(/[\s\S]{1,60}/g)) res.write(`data: ${JSON.stringify({id: 'x', object: 'chat.completion.chunk', model: 'claude-haiku-5-5', choices: [{index: 0, delta: {content: part}, finish_reason: null}]})}\n\n`);
          res.write(`data: ${JSON.stringify({id: 'x', object: 'chat.completion.chunk', model: 'claude-haiku-5-5', choices: [{index: 0, delta: {}, finish_reason: 'stop'}]})}\n\n`);
          return res.end('data: [DONE]\n\n');
        }
      }
      json(404, {error: {message: 'not found', type: 'not_found'}});
    });
  }).listen(SERVICE_PORT, '127.0.0.1');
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
  const folder = path.join(os.homedir(), 'hp-mas-folder');
  let child;
  const server = standInService();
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
      const [shot, errors] = await cdp(workbench, async send => [
        await send('Page.captureScreenshot', {format: 'png'}),
        await send('Runtime.evaluate', {returnByValue: true, expression:
          "[...document.querySelectorAll('.notification-list-item')].filter(n => n.querySelector('.codicon-error')).map(n => n.querySelector('.notification-list-item-message')?.textContent ?? '')"})]);
      fs.writeFileSync(path.join(evidence, 'workbench.png'), Buffer.from(shot.result.data, 'base64'));
      result.error_notifications = errors.result.result.value;
      result.checks.no_error_notification = result.error_notifications?.length === 0;

      // ---- free start against a stand-in Service on this Mac ----
      fs.mkdirSync(folder);
      const steps = result.steps = [];
      const dump = async name => {
        const views = [];
        for (const t of (await targets()).filter(t => t.url.startsWith('vscode-webview://') && t.webSocketDebuggerUrl)) {
          const v = await Promise.race([cdp(t, send => send('Runtime.evaluate', {returnByValue: true, expression: `(() => { const d = document.querySelector('iframe#active-frame')?.contentDocument ?? document; return {text: (d.body?.innerText ?? '').slice(0, 900), buttons: [...d.querySelectorAll('button')].map(b => (b.getAttribute('aria-label') ?? b.innerText).trim().slice(0, 60) + (b.disabled ? ' [off]' : '')).slice(0, 40)}; })()`})).catch(e => ({error: String(e)})), sleep(8000).then(() => ({error: 'timeout'}))]);
          views.push(v.result?.result?.value ?? v);
        }
        const bench = await inWorkbench(send => send('Runtime.evaluate', {returnByValue: true, expression: `({dialog: [...document.querySelectorAll('.monaco-dialog-box')].map(d => d.innerText.slice(0, 600)), notes: [...document.querySelectorAll('.notification-list-item-message')].map(n => n.textContent.slice(0, 300)), title: document.title})`})).then(r => r.result.result.value).catch(e => String(e));
        steps.push({name, at: Date.now() - started, service: service.seen.splice(0), bench, views: views.filter(v => v?.text || v?.error)});
        spawnSync('screencapture', ['-x', path.join(evidence, `${String(steps.length).padStart(2, '0')}-${name}.png`)]);
      };
      const inView = async expression => {
        for (const t of (await targets()).filter(t => t.url.startsWith('vscode-webview://') && t.webSocketDebuggerUrl)) {
          const r = await Promise.race([cdp(t, send => send('Runtime.evaluate', {returnByValue: true, userGesture: true, expression: `((d) => { ${expression} })(document.querySelector('iframe#active-frame')?.contentDocument ?? document)`})).catch(() => null), sleep(8000)]);
          if (r?.result?.result?.value) return r.result.result.value;
        }
        return false;
      };
      const click = label => until(40, () => inView(`const b = [...d.querySelectorAll('button')].find(b => !b.disabled && (b.getAttribute('aria-label') ?? b.innerText).includes(${JSON.stringify(label)})); if (!b) return false; b.click(); return true;`));
      const benchClick = label => inWorkbench(send => send('Runtime.evaluate', {returnByValue: true, expression: `(() => { const b = [...document.querySelectorAll('.monaco-dialog-box .monaco-button')].find(b => b.textContent.includes(${JSON.stringify(label)})); if (!b) return false; b.click(); return true; })()`})).then(r => r.result.result.value);
      const userDir = await inExtensionHost(`(() => { const fs = process.getBuiltinModule('fs'), root = ${JSON.stringify(path.join(CONTAINER, 'Data/Library/Application Support'))};
        const dir = fs.readdirSync(root).map(n => root + '/' + n).find(d => fs.existsSync(d + '/User')); if (!dir) return fs.readdirSync(root);
        fs.writeFileSync(dir + '/User/settings.json', JSON.stringify({'hypeproofChat.proxyUrl': ${JSON.stringify(`http://127.0.0.1:${SERVICE_PORT}/v1`)}})); return dir; })()`);
      result.user_dir = userDir;
      await stop(child); child = start(main, out);
      await until(120, workbenchTarget); await sleep(20_000);
      await dump('start');
      result.flow = {age: await click('네, 만 14세 이상')};
      await sleep(3000); await dump('age-answered');
      result.flow.free = await click('로그인 없이 무료로 시작하기');
      await sleep(5000); await dump('folder-panel');
      result.flow.claims_before_pick = service.claims;
      press(child, 'keystroke "g" using {command down, shift down}', `keystroke ${JSON.stringify(folder)}`, 'key code 36'); await sleep(2000);
      spawnSync('screencapture', ['-x', path.join(evidence, 'folder-chosen.png')]);
      press(child, 'key code 36');
      await sleep(25_000); await dump('folder-picked');
      result.flow.claims_after_pick = service.claims;
      for (const label of ['예, 작성자를 신뢰', '신뢰', 'Yes, I trust']) if (await benchClick(label).catch(() => false)) { result.flow.trust = label; break; }
      await sleep(8000); await dump('after-trust');
      const type = text => inView(`const t = d.querySelector('textarea:not([disabled])'); if (!t) return false; t.focus(); Object.getOwnPropertyDescriptor(d.defaultView.HTMLTextAreaElement.prototype, 'value').set.call(t, ${JSON.stringify(text)}); t.dispatchEvent(new d.defaultView.Event('input', {bubbles: true})); return true;`);
      result.flow.typed = await until(40, () => type('내 소개 홈페이지 만들어 줘'));
      await sleep(1500);
      result.flow.sent = await click('메시지 보내기');
      await sleep(6000); await dump('consent-question');
      result.flow.chats_before_consent = service.chats;
      press(child, 'key code 36');
      await sleep(8000); await dump('after-consent');
      result.flow.folder_consent = await inView(`const b = d.querySelector('[data-folder-full]'); if (!b) return false; b.click(); return true;`);
      await sleep(12_000); await dump('answer');
      const page = path.join(folder, 'index.html');
      result.flow.files = fs.readdirSync(folder);
      result.flow.page_saved = fs.existsSync(page) && fs.readFileSync(page, 'utf8').includes('STAND-IN PAGE');
      result.flow.chat_distributions = service.distributions;
      await stop(child); child = start(main, out);
      await until(120, workbenchTarget); await sleep(25_000); await dump('relaunched');
      result.flow.typed_again = await until(40, () => type('제목을 바꿔 줘')); await sleep(1500);
      result.flow.sent_again = await click('메시지 보내기'); await sleep(12_000); await dump('second-answer');
      result.flow.second_page_saved = fs.existsSync(page) && fs.readFileSync(page, 'utf8').includes('STAND-IN PAGE 2');
      result.flow.chats = service.chats;
    }
  } catch (error) {
    result.error = String(error?.stack ?? error);
  } finally {
    if (child) await stop(child);
    server.close(); server.closeAllConnections();
    fs.rmSync(folder, {recursive: true, force: true});
    // A child that crashes does not stop the app, but macOS shows its crash window over it.
    result.crash_reports = fs.existsSync(CRASH_REPORTS) ? fs.readdirSync(CRASH_REPORTS).filter(n => n.startsWith('HypeProof Studio')) : [];
    result.checks.no_crash_report = result.crash_reports.length === 0;
    for (const name of result.crash_reports) fs.copyFileSync(path.join(CRASH_REPORTS, name), path.join(evidence, name));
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
      ...(flag ? ['no_error_notification', 'no_crash_report', 'folder_remembered', 'folder_after_relaunch', 'no_terminal'] : [])];
    result.status = !result.error && names.every(n => result.checks[n] === true) ? 'PASS' : 'FAIL';
    fs.writeFileSync(path.join(evidence, 'smoke.json'), JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify(result, null, 2));
  }
  if (result.status !== 'PASS') process.exitCode = 1;
}

if (process.argv[1] && import.meta.filename === fs.realpathSync(process.argv[1])) await main();
