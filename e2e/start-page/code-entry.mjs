// The test helper openCodeEntry (fixtures/start-actions.ts) against the built start page in a real browser.
// Since #5189 a code field is on the page while the trial offer is still being read, and goes away when the
// answer comes. The helper must hand back the form that stays, not that early field: v0.1.5 acceptance of
// 4eb301f87 took the early one and then waited 20 s for a field that was gone.
// Needs `npm run build` in extensions/hypeproof-chat/webview-ui first.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openCodeEntry } from '../fixtures/start-actions.ts';

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../extensions/hypeproof-chat/webview-ui/dist');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const server = http.createServer(async (req, res) => {
  try {
    const name = new URL(req.url, 'http://local').pathname.slice(1) || 'index.html';
    if (name.includes('..')) throw Error('outside');
    let body = await fs.readFile(path.join(dist, name));
    if (name === 'index.html') body = String(body).replace('<html', '<html data-surface="start"');
    res.writeHead(200, { 'content-type': types[path.extname(name)] ?? 'application/octet-stream' }).end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch({ headless: true });
const NONE = {}, FREE = { trialOffer: { entry: 'open', claim: '/v1/free/claim', available: true, unit: 'turn', durationHours: 24, requestLimit: 30 }, freeStart: { available: true } };
/** Opens the page, answers the offer after `ms` (never if null), and runs the helper meanwhile. */
async function run(name, kind, first, answer, ms, check) {
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  try {
    await p.addInitScript(([first, answer, ms]) => {
      const send = (state) => window.dispatchEvent(new MessageEvent('message', { data: { type: 'startState', state: { version: 'test', checking: false, ...state } } }));
      window.acquireVsCodeApi = () => ({ postMessage: (m) => { if (m.type !== 'startReady') return; setTimeout(() => send(first), 0); if (ms !== null) setTimeout(() => { send(answer); window.answered = true; }, ms); }, getState: () => undefined, setState: () => {} });
    }, [first, answer, ms]);
    await p.goto(`http://127.0.0.1:${server.address().port}`);
    const started = Date.now(), entry = await openCodeEntry(p.locator('body'), kind), took = Date.now() - started;
    if (ms !== null) await p.waitForFunction(() => window.answered);
    await p.waitForTimeout(300);
    assert.equal(await entry.input.count(), 1, `${name}: the field the helper returned is still there after the answer`);
    await check(p, entry, took);
    console.log(`ok - ${name} (${took} ms)`);
  } finally { await p.close(); }
}
const label = (p) => p.locator('label[for="course-code"]').innerText();
try {
  for (const ms of [0, 50, 400, 1500, 4000]) {
    await run(`no free start, answer after ${ms} ms, trial`, 'trial', { offerPending: true }, NONE, ms, async (p, e) => { assert.equal(await label(p), '체험 참여 코드'); assert.equal(e.free, false); });
    await run(`no free start, answer after ${ms} ms, classroom`, 'classroom', { offerPending: true }, NONE, ms, async (p, e) => { assert.equal(await label(p), '수업 참여 코드'); assert.equal(e.free, false); });
    await run(`free start, answer after ${ms} ms`, 'trial', { offerPending: true }, FREE, ms, async (p, e) => { assert.equal(await label(p), '참여 코드'); assert.equal(e.free, true); });
  }
  await run('the offer cannot be read: the early field stays and counts', 'classroom', { offerUnreadable: true }, NONE, null, async (p, e, took) => { assert.ok(took >= 8000, 'only after the App has given up reading'); assert.equal(e.free, false); await e.input.fill('synthetic-code'); assert.equal(await e.input.inputValue(), 'synthetic-code'); });
  console.log('PASS code entry helper: early code field, choices, free card, unreadable offer');
} finally { await browser.close(); server.close(); }
