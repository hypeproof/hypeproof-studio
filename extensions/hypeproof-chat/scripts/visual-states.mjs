// Draws the chat's named states as screenshots for Foundry's visual check.
//   node scripts/visual-states.mjs <states-file> <out-dir>
// The states file has one `<state> <width>x<height>` line per screenshot. Each state is a synthetic fixture in
// test/visual-states/ (the host messages that bring the real, built webview to that screen); the page is
// webview-ui/dist served from its own local server in headless Chromium, with a fixed clock, the dark VS Code
// theme variables, and animations and the caret off. A state without a fixture gets no image: its name goes to
// <out-dir>/.unknown-states. Any other failure is named with its reason after every drawable image is written.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { THEMES } from '../test/lib/vscode-default-themes.mjs';
import { NOW } from '../test/lib/visual-states-base.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const defaultFixtureDir = join(root, 'test', 'visual-states');
const distDir = join(root, 'webview-ui', 'dist');

export const FIXTURE_NAME = /^[A-Za-z0-9._-]+$/;
export const isValidFixtureName = name => typeof name === 'string' && FIXTURE_NAME.test(name);

/** The states that have a fixture at this commit. */
export function fixtureNames(fixtureDir = defaultFixtureDir) {
  return readdirSync(fixtureDir).filter(f => f.endsWith('.mjs')).map(f => f.slice(0, -4)).sort();
}

/** `<state> <width>x<height>` lines → entries; a line in any other form is an error naming its number and text. */
export function parseStates(text) {
  const entries = [], errors = [];
  String(text).split(/\r?\n/).forEach((raw, index) => {
    const line = index + 1, trimmed = raw.trim();
    if (!trimmed) return;
    const m = /^(\S+)\s+(\d+)x(\d+)$/.exec(trimmed);
    if (!m) { errors.push({ line, text: trimmed, reason: 'expected "<state> <width>x<height>"' }); return; }
    if (!isValidFixtureName(m[1])) { errors.push({ line, text: trimmed, reason: "a state name uses only letters, digits, '.', '_' and '-'" }); return; }
    const width = Number(m[2]), height = Number(m[3]);
    if (width < 1 || height < 1 || width > 10000 || height > 10000) { errors.push({ line, text: trimmed, reason: 'width and height must be between 1 and 10000' }); return; }
    entries.push({ state: m[1], width, height, line });
  });
  return { entries, errors };
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };

const themeVars = Object.entries(THEMES['Dark+'])
  .filter(([k, v]) => typeof v === 'string' && !['kind', 'file'].includes(k))
  .map(([k, v]) => `--vscode-${k.replaceAll('.', '-')}:${v}`).join(';');

// The VS Code bridge stub and the fixed clock run before the module bundle; the style turns animation, caret and smooth scrolling off.
const head = `<script>window.__posted=[];window.acquireVsCodeApi=()=>({postMessage:m=>window.__posted.push(m),getState:()=>undefined,setState:()=>{}});`
  + `(()=>{const T=${NOW},D=Date;class F extends D{constructor(...a){a.length?super(...a):super(T)}static now(){return T}}window.Date=F})();</script>`
  + `<style>:root{${themeVars};color-scheme:dark}*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}</style>`;

function shellHtml() {
  return readFileSync(join(distDir, 'index.html'), 'utf8')
    .replace(/<head[^>]*>/i, m => m + head)
    .replace(/<body[^>]*>/i, '<body class="vscode-dark" data-vscode-theme-kind="vscode-dark">');
}

function serveDist() {
  const shell = shellHtml();
  const server = createServer((req, res) => {
    const path = decodeURIComponent((req.url || '/').split('?')[0]);
    if (path === '/' || path === '/index.html') { res.setHeader('content-type', TYPES['.html']); res.end(shell); return; }
    const file = join(distDir, normalize(path));
    if (!file.startsWith(distDir + '/') || !existsSync(file)) { res.statusCode = 404; res.end(); return; }
    res.setHeader('content-type', TYPES[extname(file)] || 'application/octet-stream');
    res.end(readFileSync(file));
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function draw(browser, origin, fixture, { width, height }) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, reducedMotion: 'reduce', locale: 'ko-KR', timezoneId: 'UTC' });
  const problems = [];
  try {
    const page = await context.newPage();
    await page.route('**/*', route => {
      const url = route.request().url();
      if (url.startsWith(origin + '/')) return route.continue();
      problems.push(`external request: ${url}`);
      return route.abort();
    });
    page.on('pageerror', error => problems.push(`page error: ${error.message}`));
    if (fixture.init) await fixture.init(page);
    await page.goto(origin + '/');
    await page.waitForFunction(() => window.__posted.some(m => m.type === 'ready'), null, { timeout: 15_000 });
    const frames = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    for (const message of fixture.messages) {
      await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), message);
      await frames();
    }
    if (fixture.after) { await fixture.after(page); await frames(); }
    if (fixture.expect) await page.waitForFunction(text => document.body.innerText.includes(text), fixture.expect, { timeout: 10_000 });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(300);
    await frames();
    const png = await page.screenshot({ animations: 'disabled', caret: 'hide', scale: 'css', fullPage: false });
    return { png, problems };
  } catch (e) {
    // A wait that fails after a blocked request or a page error is that cause, not just the timeout.
    if (problems.length) throw new Error(`${problems.join('; ')} (then: ${e.message})`);
    throw e;
  } finally { await context.close(); }
}

export async function run(statesFile, outDir, { log = console.log, error = console.error, fixtureDir = defaultFixtureDir } = {}) {
  let text;
  try { text = readFileSync(statesFile, 'utf8'); } catch (e) { error(`cannot read states file ${statesFile}: ${e.message}`); return 1; }
  await mkdir(outDir, { recursive: true });
  const { entries, errors } = parseStates(text);
  const failures = errors.map(e => `line ${e.line} "${e.text}": ${e.reason}`);
  const known = fixtureNames(fixtureDir);
  const unknown = [...new Set(entries.filter(e => !known.includes(e.state)).map(e => e.state))];
  const wanted = entries.filter(e => known.includes(e.state));

  if (unknown.length) {
    await writeFile(join(outDir, '.unknown-states'), unknown.join('\n') + '\n');
    error(`unknown state(s): ${unknown.join(', ')}`);
    error(`known states: ${known.join(', ')}`);
  }

  if (wanted.length) {
    let browser, server;
    try {
      if (!existsSync(join(distDir, 'index.html'))) throw new Error('webview-ui/dist is not built (run the webview build first)');
      const { chromium } = createRequire(new URL('../../../e2e/package.json', import.meta.url))('@playwright/test');
      server = await serveDist();
      browser = await chromium.launch({ headless: true });
      const origin = `http://127.0.0.1:${server.address().port}`;
      const seen = new Set();
      for (const entry of wanted) {
        const name = `${entry.state}@${entry.width}x${entry.height}.png`;
        if (seen.has(name)) continue;
        seen.add(name);
        try {
          const fixture = (await import(pathToFileURL(join(fixtureDir, `${entry.state}.mjs`)).href)).default;
          const { png, problems } = await draw(browser, origin, fixture, entry);
          if (problems.length) failures.push(`${entry.state} ${entry.width}x${entry.height}: ${problems.join('; ')}`);
          else { await writeFile(join(outDir, name), png); log(`wrote ${name}`); }
        } catch (e) { failures.push(`${entry.state} ${entry.width}x${entry.height}: could not be drawn: ${e.message}`); }
      }
    } catch (e) {
      for (const entry of wanted) failures.push(`${entry.state} ${entry.width}x${entry.height}: could not be drawn: ${e.message}`);
    } finally {
      await browser?.close();
      await new Promise(resolve => server ? server.close(resolve) : resolve());
    }
  }

  for (const f of failures) error(`FAILED ${f}`);
  return failures.length || unknown.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [statesFile, outDir] = process.argv.slice(2);
  if (!statesFile || !outDir) { console.error('usage: node scripts/visual-states.mjs <states-file> <out-dir>'); process.exit(2); }
  process.exit(await run(statesFile, outDir));
}
