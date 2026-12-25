// REQ-STUDIO-DOCTOR: the check's quiet line is said once a day, and a day counts only when the line was really on the screen.
// The check runs by itself about a minute after the start, often before anybody has opened a chat. The shipped App in headless
// Chromium, the shipped provider's message handling and the shipped check, wired to each other; the clock and vscode are stand-ins.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { chatConfig } from './sx-screen-fixtures.mjs';
import { findChromium, launch } from './lib/headless-chromium.mjs';
import { DOCTOR_CLASS_SDK_TEXT, DOCTOR_TEXT } from '../src/studioDoctor.ts';

const bin = findChromium();
if (!bin) {
  if (process.env.FOCUS_REQUIRE_BROWSER === '1') throw Error('Chromium required');
  console.log('NOT RUN doctor-line-seen-browser: no Chromium');
  process.exit(0);
}
const require = createRequire(import.meta.url);
const here = fileURLToPath(new URL('..', import.meta.url));
const app = await build({ entryPoints: [here + 'webview-ui/src/main.tsx'], bundle: true, platform: 'browser', format: 'iife', outdir: 'seen-assets', write: false, loader: { '.svg': 'dataurl' }, logLevel: 'silent' });
const css = app.outputFiles.find(f => f.path.endsWith('.css')).text, script = app.outputFiles.find(f => f.path.endsWith('.js')).text;
const host = await build({ stdin: { contents: "export { ChatPanelProvider } from './src/chatPanelProvider'; export { StudioDoctorHost } from './src/studioDoctorHost';", resolveDir: here, loader: 'ts' }, bundle: true, platform: 'node', format: 'cjs', external: ['vscode'], write: false, logLevel: 'silent' });

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hps-line-seen-')), broken = path.join(tmp, process.platform === 'win32' ? 'tool.cmd' : 'tool');
fs.writeFileSync(broken, process.platform === 'win32' ? '@exit /b 1' : '#!/bin/sh\nexit 1\n', { mode: 0o755 });
/** A tool that answers `--version`, or one that fails. */
const toolWorks = ok => { settings.sdkBinaryPath = ok ? process.execPath : broken; };
const server = http.createServer((_q, r) => { r.setHeader('content-type', 'application/json'); r.end('{}'); });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const settings = { sdkBinaryPath: broken, proxyUrl: `http://127.0.0.1:${server.address().port}/v1` };
const vscode = { env: { appName: 'HypeProof Studio' }, workspace: { getConfiguration: () => ({ get: (key, fallback) => settings[key] ?? fallback }) }, commands: { executeCommand: async () => {} }, window: {} };
let clock = Date.parse('2026-12-25T01:00:00Z');
class Clock extends Date { constructor(...a) { super(...(a.length ? a : [clock])); } static now() { return clock; } }
const mod = { exports: {} };
vm.runInNewContext(host.outputFiles[0].text, { module: mod, exports: mod.exports, require: id => (id === 'vscode' ? vscode : require(id)), console, process, Buffer, URL, fetch, AbortSignal, setTimeout, clearTimeout, Date: Clock });

const browser = await launch(bin);
const delay = ms => new Promise(r => setTimeout(r, ms));
const send = async data => { await browser.evaluate(`window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(data)}}))`); return true; };
const folded = chatConfig(3), tall = structuredClone(folded);
for (const step of tall.profile.lesson.content.steps) delete step.ui; // the page is taller than the window: the line above can be scrolled away
const words = Array.from({ length: 8 }, (_, n) => ({ id: `m${n}`, role: n % 2 ? 'assistant' : 'user', content: '고쳤어요. 눌러 보세요. '.repeat(12), createdAt: n }));

/** One computer: what it remembers of the day, one check, one chat surface that is closed until open() is called. */
function computer(config = folded, inClass = true) {
  const memory = new Map(), globalState = { get: (k, d) => (memory.has(k) ? memory.get(k) : d), update: async (k, v) => { memory.set(k, v); }, keys: () => [...memory.keys()] };
  const h = Object.create(mod.exports.ChatPanelProvider.prototype), said = [], errors = [];
  let open = false;
  Object.assign(h, {
    context: { globalState, secrets: { get: async () => undefined } }, activeStreams: new Map(), doctorShown: null,
    currentTaskStore: () => null, ensureProfile: async () => config.profile, aiDisclosure: { noticeForReady: () => null }, writeApprovalRequest: { cancel() {} },
    post: async m => { if (m.type === 'doctorNotice') said.push(m.notice); if (m.type === 'taskWorkspaceError') errors.push(m); return open ? send(m) : undefined; },
    postConfig: async () => { await send({ type: 'config', config }); await send({ type: 'history', messages: words }); h.doctor.syncSeat(); },
  });
  for (const other of ['observeLiveProcess', 'postInbox', 'postTurnReview', 'postPageCards', 'recoverUnfinishedDownload', 'postHistory', 'postAccuracyEducation', 'postLearningState', 'postAnnotations', 'turnRequestScope']) h[other] = async () => {};
  h.elementQueue = { queued: false };
  h.doctor = new mod.exports.StudioDoctorHost({ globalState, extension: { packageJSON: { version: '0.0.0' } } }, {
    workFolder: () => tmp, sdkRequired: () => false, classSeat: () => inClass && open, // the seat is known once a chat is open
    hasActiveStream: () => false, refreshProfile: async () => true, reseedSdk: async () => true, reopenSignIn: async () => true,
    showNotice: notice => { h.doctorShown = notice; return h.post({ type: 'doctorNotice', notice }); }, token: async () => undefined,
  });
  const c = {
    h, said, errors, day: () => memory.get('hypeproof.doctor.lineShown')?.sdk,
    check: async () => { await h.doctor.autoRun(); await c.settle(); },
    /** Everything the page says reaches the host, until both are quiet. */
    settle: async () => {
      for (let quiet = 0; quiet < 6;) {
        const msgs = open ? await browser.evaluate('posted.splice(0)') : [];
        for (const m of msgs) if (['ready', 'doctorNoticeSeen', 'doctorNoticeAnswer'].includes(m.type)) { quiet = 0; await h.handleMessage(m, h.view.webview); }
        quiet++; await delay(60);
      }
    },
    openChat: async (visible = true) => {
      h.view = { visible, webview: { postMessage: send } };
      await browser.load(`<html lang="ko"><style>${css}</style><body class="vscode-dark"><div id="root"></div><script>
        window.posted=[];window.acquireVsCodeApi=()=>({postMessage:m=>posted.push(m),getState:()=>undefined,setState:()=>{}});
        </script><script>${script}</script></body></html>`, { width: 1200, height: 800, dark: true, appReady: true });
      open = true; await c.settle();
    },
    closeChat: () => { open = false; h.view = undefined; },
    line: () => browser.evaluate(`document.querySelector('[data-doctor-notice] span')?.textContent ?? null`),
    pressClose: async () => { await browser.evaluate(`document.querySelector('[data-doctor-notice] button:last-child').click()`); await c.settle(); },
    done: () => h.doctor.dispose(),
  };
  return c;
}

try {
  toolWorks(false);
  // The check comes first, the chat opens 90 seconds later: the line is there, it comes once, and not again that day.
  let c = computer(); await c.check();
  assert.equal(c.said.length, 1, 'found'); assert.equal(c.day(), undefined, 'nobody could read it: the day is not used up');
  clock += 90_000; await c.openChat();
  assert.equal(await c.line(), DOCTOR_CLASS_SDK_TEXT, 'the chat opened: the line is there'); assert.equal(c.day(), '2026-12-25', 'on the screen: said today');
  const before = c.said.length; await c.check(); assert.equal(c.said.length, before, 'the next check says it no second time'); assert.equal(await c.line(), DOCTOR_CLASS_SDK_TEXT, 'and leaves it standing');
  await c.pressClose(); assert.equal(await c.line(), null);
  await c.check(); assert.equal(await c.line(), null, 'closed once: not again that day');
  c.closeChat(); await c.openChat(); await c.check(); assert.equal(await c.line(), null, 'nor in a chat opened later');
  clock += 24 * 3600_000; await c.check(); assert.equal(await c.line(), DOCTOR_CLASS_SDK_TEXT, 'the next day it is said again'); c.done();

  // On an own computer, too: its words are the same before and after the chat opens.
  c = computer(folded, false); await c.check(); clock += 90_000; await c.openChat();
  assert.equal(await c.line(), DOCTOR_TEXT.sdk_not_runnable, 'own computer: the line is there'); assert.ok(c.day()); c.done();

  // It was repaired before the chat opened: nothing untrue is said, and the day is still free.
  c = computer(); await c.check(); toolWorks(true); await c.openChat();
  assert.equal(await c.line(), null, 'repaired meanwhile'); assert.equal(c.day(), undefined); assert.equal(c.said.at(-1), null); c.done();
  toolWorks(false);

  // Entering a class takes the line of the start page away. Nobody had read it: the chat of the new seat checks again.
  toolWorks(true); const online = settings.proxyUrl; settings.proxyUrl = 'http://127.0.0.1:9/v1';
  c = computer(); await c.check(); assert.equal(c.said.at(-1)?.check, 'service'); c.h.doctor.withdrawLine(); assert.equal(c.said.at(-1), null);
  await c.openChat(); assert.equal(await c.line(), c.said[0].text, 'the new seat reads it'); assert.ok(c.h.context.globalState.get('hypeproof.doctor.lineShown').service); c.done();
  settings.proxyUrl = online; toolWorks(false);

  // A collapsed chat keeps drawing: the line counts when the chat can be looked at.
  c = computer(); await c.openChat(false); await c.check();
  assert.equal(await c.line(), DOCTOR_CLASS_SDK_TEXT); assert.equal(c.day(), undefined, 'drawn in a collapsed chat: not said yet');
  c.h.view.visible = true; await c.h.flushLessonLinesShown(); assert.ok(c.day(), 'the chat is shown: said'); c.done();

  // Scrolled out of the window, or behind the report form: not said yet.
  c = computer(tall); await c.openChat();
  await browser.evaluate(`{const s=document.createElement('div');s.id='pad';s.style.height='900px';document.body.append(s);document.scrollingElement.scrollTop=1e6}`);
  await c.check(); assert.equal(await c.line(), DOCTOR_CLASS_SDK_TEXT);
  assert.ok(await browser.evaluate(`document.querySelector('[data-doctor-notice]').getBoundingClientRect().bottom<0`), 'the line is above the window'); assert.equal(c.day(), undefined, 'scrolled away: not said yet');
  await browser.evaluate(`document.scrollingElement.scrollTop=0`); await c.settle(); assert.ok(c.day(), 'scrolled back: said'); c.done();
  c = computer(); await c.openChat();
  await send({ type: 'problemReportForm', form: { id: 'f1', reason: 'manual', details: [], contactPrompt: '연락처', contactPlaceholder: '', recentTurns: 0, autoReport: true, logs: { available: false, checked: false, errorCount: 0 } } });
  await c.check(); assert.equal(await c.line(), null); assert.equal(c.day(), undefined, 'the report form is open: not said yet');
  await c.h.handleMessage({ type: 'doctorNoticeSeen', id: 'another' }, c.h.view.webview); assert.equal(c.day(), undefined, 'another line was seen, not this one');
  await browser.evaluate(`document.querySelector('[data-problem-cancel]').click()`); await c.settle();
  assert.equal(await c.line(), DOCTOR_CLASS_SDK_TEXT); assert.ok(c.day(), 'the form is closed: said'); c.done();

  // The view reports by itself, also before it knows its task: that is no mistake of the learner's to be told about.
  c = computer(); await c.openChat(); await c.check(); const errorsBefore = c.errors.length;
  c.h.currentTaskStore = () => ({ getView: () => ({ activeTaskId: 't1' }) }); await c.h.handleMessage({ type: 'doctorNoticeSeen', id: c.said.at(-1).id }, c.h.view.webview);
  assert.equal(c.errors.length, errorsBefore, 'no error on the screen'); c.done();

  // An answer is proof enough.
  c = computer(); await c.check(); assert.equal(c.day(), undefined);
  await c.h.handleMessage({ type: 'doctorNoticeAnswer', id: c.said[0].id, fix: false }); assert.ok(c.day(), 'closed: said'); c.done();
} finally { await browser.close(); server.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
console.log('doctor-line-seen-browser: a line counts for the day only when it was on the screen; found early, it waits for the chat');
