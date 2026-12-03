// REQ-0409 — scripts/visual-states.mjs in headless Chromium against the built webview (webview-ui/dist):
// every first state is drawn at exactly the requested size, an unknown state beside real ones leaves the real images
// and lands alone in .unknown-states, and drawing the same commit twice gives the same bytes for every state.
// Without Playwright in e2e/node_modules it checks the run fails naming every state and the reason, with no image.
// Prints NOT RUN when the webview is not built or no browser is installed.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChromium } from './lib/headless-chromium.mjs';

const script = fileURLToPath(new URL('../scripts/visual-states.mjs', import.meta.url));
const dist = fileURLToPath(new URL('../webview-ui/dist/index.html', import.meta.url));
if (!existsSync(dist) || !findChromium()) {
  if (process.env.FOCUS_REQUIRE_BROWSER === '1') throw Error('built webview and Chromium required');
  console.log('NOT RUN: visual-states needs webview-ui/dist and a Chromium');
  process.exit(0);
}
let playwright = true;
try { createRequire(new URL('../../../e2e/package.json', import.meta.url)).resolve('@playwright/test'); } catch { playwright = false; }

const STATES = ['chat-empty', 'chat-history', 'chat-streaming', 'chat-question-card', 'chat-approval', 'task-sidebar'];
const work = mkdtempSync(join(tmpdir(), 'visual-states-browser-'));
const statesFile = join(work, 'states.txt');
// 390x844 is the narrow layout: the task list starts closed there, so task-sidebar must open it to be drawn.
const NARROW = ['chat-history', 'task-sidebar'];
writeFileSync(statesFile, [...STATES.map((s) => `${s} 1000x700`), ...NARROW.map((s) => `${s} 390x844`), 'not-a-screen 800x600'].join('\n') + '\n');
const draw = (dir) => spawnSync(process.execPath, [script, statesFile, dir], { encoding: 'utf8', timeout: 300000 });
if (!playwright) {
  if (process.env.FOCUS_REQUIRE_BROWSER === '1') throw Error('@playwright/test in e2e/node_modules required');
  try {
    const r = draw(join(work, 'a'));
    assert.notEqual(r.status, 0, 'a state that could not be drawn fails the run');
    for (const key of [...STATES.map((s) => `${s}@1000x700`), ...NARROW.map((s) => `${s}@390x844`)]) {
      assert.match(r.stderr, new RegExp(`visual-states: ${key}: could not be drawn: .*@playwright/test`), `${key} is named with the reason: ${r.stderr}`);
    }
    assert.deepEqual(readdirSync(join(work, 'a')), ['.unknown-states'], 'no image, the unknown state still listed');
    assert.equal(readFileSync(join(work, 'a', '.unknown-states'), 'utf8'), 'not-a-screen\n');
    console.log('NOT RUN: drawing needs @playwright/test in e2e/node_modules; PASS: without it every state fails by name with the reason');
  } finally { rmSync(work, { recursive: true, force: true }); }
  process.exit(0);
}
try {
  const a = draw(join(work, 'a')), b = draw(join(work, 'b'));
  for (const r of [a, b]) {
    assert.notEqual(r.status, 0, 'an unknown state fails the run');
    assert.match(r.stderr, /not-a-screen/);
    assert.doesNotMatch(r.stderr, /could not be drawn/, r.stderr);
  }
  const files = readdirSync(join(work, 'a')).sort();
  assert.deepEqual(files, ['.unknown-states', ...[...STATES.map((s) => `${s}@1000x700.png`), ...NARROW.map((s) => `${s}@390x844.png`)].sort()].sort());
  assert.equal(readFileSync(join(work, 'a', '.unknown-states'), 'utf8'), 'not-a-screen\n');
  for (const f of files.filter((n) => n.endsWith('.png'))) {
    const [, w, h] = /@(\d+)x(\d+)\.png$/.exec(f);
    const png = readFileSync(join(work, 'a', f));
    assert.equal(png.readUInt32BE(16), Number(w), `${f}: width`);
    assert.equal(png.readUInt32BE(20), Number(h), `${f}: height`);
    assert.ok(png.equals(readFileSync(join(work, 'b', f))), `${f}: the same pixels on a second drawing`);
  }
  assert.ok(!readFileSync(join(work, 'a', 'chat-empty@1000x700.png')).equals(readFileSync(join(work, 'a', 'chat-history@1000x700.png'))), 'different states look different');
  console.log(`PASS visual-states-browser: ${files.length - 1} images, exact sizes, identical on a second drawing, unknown state listed alone`);
} finally { rmSync(work, { recursive: true, force: true }); }
