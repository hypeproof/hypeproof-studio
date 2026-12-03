#!/usr/bin/env node
// Draws the chat's named screens as PNGs for the visual check.
//   node extensions/hypeproof-chat/scripts/visual-states.mjs <states-file> <out-dir>
// states-file: one "<state> <width>x<height>" per line. Each line writes <out-dir>/<state>@<width>x<height>.png, a viewport
// screenshot (not the full page) at device scale factor 1 of the built webview (webview-ui/dist) in headless Chromium.
// A state is a synthetic fixture in test/visual-states/<state>.json: the host messages that bring the real webview to that
// screen, an optional "after" list of clicks ({ "click": selector, "ifVisible": true to skip it where hidden }), and "expect", a selector that proves the screen was reached.
// A state without a fixture gets no image; its name goes to <out-dir>/.unknown-states, one per line, and the run fails.
// Any other failure (malformed line, a request outside the local server, a page error, a state that could not be drawn)
// fails the run naming the state and the reason, after every image that could be drawn was written.
// Playwright comes from e2e/node_modules, browsers from the default ~/.cache/ms-playwright.
import http from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { THEMES } from '../test/lib/vscode-default-themes.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const extensionRoot = resolve(here, '..');
const repoRoot = resolve(extensionRoot, '..', '..');
const distDir = join(extensionRoot, 'webview-ui', 'dist');
const fixtureDir = join(extensionRoot, 'test', 'visual-states');
// The fixed clock every state is drawn at: 2025-12-03T01:00:00Z.
const NOW = 1764723600000;
const LINE = /^([A-Za-z0-9._-]+) ([1-9][0-9]{0,4})x([1-9][0-9]{0,4})$/;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.map': 'application/json' };

const knownStates = () => (existsSync(fixtureDir) ? readdirSync(fixtureDir) : []).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -'.json'.length)).sort();

/** The lines of a states file: draws (state, width, height), and the malformed lines with their number. */
export function parseStates(text) {
  const draws = [], bad = [], seen = new Set();
  text.split(/\r?\n/).forEach((raw, i) => {
    if (raw.trim() === '') return;
    const m = LINE.exec(raw);
    if (!m) { bad.push({ n: i + 1, line: raw }); return; }
    const key = `${m[1]}@${m[2]}x${m[3]}`;
    if (seen.has(key)) return;
    seen.add(key);
    draws.push({ state: m[1], width: Number(m[2]), height: Number(m[3]), key });
  });
  return { draws, bad };
}

const themeVars = () => Object.entries(THEMES['Dark+']).filter(([k, v]) => typeof v === 'string' && !['kind', 'file'].includes(k))
  .map(([k, v]) => `--vscode-${k.replaceAll('.', '-')}:${v}`).join(';')
  + ';--vscode-font-family:sans-serif;--vscode-font-size:13px;--vscode-font-weight:normal;--vscode-editor-font-family:monospace;--vscode-editor-font-size:12px';

/** The built index.html as the VS Code host would hand it over: theme variables, theme class, the webview API, no motion. */
function pageHtml() {
  const stub = `<script>window.__posted=[];window.acquireVsCodeApi=function(){return{postMessage:function(m){window.__posted.push(m)},getState:function(){return undefined},setState:function(){}}};</script>`
    + `<style>*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}</style>`;
  return readFileSync(join(distDir, 'index.html'), 'utf8')
    .replace(/<html([^>]*)>/, (_m, attrs) => `<html${attrs} style="${themeVars()}">`)
    .replace(/<body([^>]*)>/, (_m, attrs) => `<body${attrs} class="vscode-dark" data-vscode-theme-kind="vscode-dark">`)
    .replace(/<head([^>]*)>/, (_m, attrs) => `<head${attrs}>${stub}`);
}

function serve() {
  const html = pageHtml();
  const server = http.createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://local').pathname);
    if (path === '/' || path === '/index.html') { res.writeHead(200, { 'content-type': TYPES['.html'] }).end(html); return; }
    const file = resolve(distDir, `.${path}`);
    if (!file.startsWith(distDir + sep) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
  });
  return new Promise((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', () => ok(server)); });
}

const FIXED_CLOCK = `(()=>{const R=Date,t=${NOW};class D extends R{constructor(...a){if(a.length===0)super(t);else super(...a)}static now(){return t}}window.Date=D;performance.now=()=>1000;})()`;

async function draw(browser, origin, fixture, { width, height }, out) {
  const problems = [];
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, reducedMotion: 'reduce', colorScheme: 'dark', locale: 'ko-KR', timezoneId: 'UTC' });
  try {
    await context.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith(origin + '/') || url.startsWith('data:') || url.startsWith('blob:') || url === 'about:blank') return route.continue();
      problems.push(`a request went elsewhere: ${url}`);
      return route.abort();
    });
    await context.addInitScript(FIXED_CLOCK);
    const page = await context.newPage();
    page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
    page.on('response', (r) => { if (r.url().startsWith(origin + '/') && r.status() >= 400 && !r.url().endsWith('/favicon.ico')) problems.push(`local request failed (${r.status()}): ${r.url()}`); });
    await page.goto(origin + '/', { waitUntil: 'load' });
    await page.waitForFunction(() => window.__posted.some((m) => m && m.type === 'ready'), null, { timeout: 15000 });
    for (const message of fixture.messages) await page.evaluate((m) => window.postMessage(m, '*'), message);
    for (const step of fixture.after ?? []) {
      // ifVisible: a control only some widths show (the narrow layout's 작업 목록 열기); skipped where it is hidden.
      if (step.ifVisible && !(await page.isVisible(step.click))) continue;
      await page.click(step.click, { timeout: 10000 });
    }
    await page.waitForSelector(fixture.expect, { state: 'visible', timeout: 10000 });
    await page.mouse.move(0, 0);
    await page.evaluate(async () => { await document.fonts.ready; await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); });
    const png = await page.screenshot({ type: 'png', fullPage: false, animations: 'disabled', caret: 'hide' });
    if (problems.length) throw new Error(problems.join('; '));
    writeFileSync(out, png);
  } catch (e) {
    if (problems.length && !String(e.message).includes(problems[0])) throw new Error(`${problems.join('; ')} (${String(e.message).split('\n')[0]})`);
    throw e;
  } finally { await context.close(); }
}

async function main(argv) {
  if (argv.length !== 2) { console.error('usage: visual-states.mjs <states-file> <out-dir>'); return 1; }
  const [statesFile, outDir] = argv;
  let text;
  try { text = readFileSync(statesFile, 'utf8'); } catch (e) { console.error(`visual-states: cannot read the states file ${statesFile}: ${e.message}`); return 1; }
  const { draws, bad } = parseStates(text);
  let failed = bad.length > 0;
  for (const b of bad) console.error(`visual-states: line ${b.n} "${b.line}": malformed, expected "<state> <width>x<height>" with a state of letters, digits, '.', '_' and '-'`);

  const known = new Set(knownStates());
  const unknown = [...new Set(draws.filter((d) => !known.has(d.state)).map((d) => d.state))];
  const todo = draws.filter((d) => known.has(d.state));
  if (bad.length || unknown.length || todo.length) mkdirSync(outDir, { recursive: true });
  rmSync(join(outDir, '.unknown-states'), { force: true });
  if (unknown.length) {
    writeFileSync(join(outDir, '.unknown-states'), unknown.map((n) => `${n}\n`).join(''));
    for (const n of unknown) console.error(`visual-states: unknown state "${n}" has no fixture here. Known states: ${[...known].join(', ') || '(none)'}`);
    failed = true;
  }
  if (!todo.length) return failed ? 1 : 0;

  const fail = (d, reason) => { console.error(`visual-states: ${d.key}: ${reason}`); failed = true; };
  let server, browser;
  try {
    if (!existsSync(join(distDir, 'index.html'))) throw new Error(`the built webview is missing (${distDir}); build webview-ui first`);
    const { chromium } = createRequire(join(repoRoot, 'e2e', 'package.json'))('@playwright/test');
    server = await serve();
    browser = await chromium.launch({ headless: true, args: ['--force-color-profile=srgb', '--font-render-hinting=none', '--disable-lcd-text'] });
  } catch (e) {
    for (const d of todo) fail(d, `could not be drawn: ${e.message}`);
    if (server) server.close();
    return 1;
  }
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    for (const d of todo) {
      const out = join(outDir, `${d.key}.png`);
      rmSync(out, { force: true });
      try {
        const fixture = JSON.parse(readFileSync(join(fixtureDir, `${d.state}.json`), 'utf8'));
        await draw(browser, origin, fixture, d, out);
        console.log(`visual-states: wrote ${out}`);
      } catch (e) { fail(d, `could not be drawn: ${String(e.message).split('\n')[0]}`); }
    }
  } finally { await browser.close(); server.close(); }
  return failed ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
