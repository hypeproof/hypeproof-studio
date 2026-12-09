// REQ-0459..0467 — scripts/visual-states.mjs draws the chat's named states as screenshots for Foundry's visual check.
// The parser, the unknown-state and bad-line paths need no browser; the drawing cases are skipped without Chromium
// (default ~/.cache/ms-playwright) or without the built webview (webview-ui/dist).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { FIXTURE_NAME, fixtureNames, isValidFixtureName, parseStates, run as runStates } from '../scripts/visual-states.mjs';

const script = fileURLToPath(new URL('../scripts/visual-states.mjs', import.meta.url));
const dist = fileURLToPath(new URL('../webview-ui/dist/index.html', import.meta.url));
const SIX = ['chat-empty', 'chat-history', 'chat-streaming', 'chat-question-card', 'chat-approval', 'task-sidebar'];

function canDraw() {
  if (!existsSync(dist)) return 'webview-ui/dist is not built';
  try {
    const { chromium } = createRequire(new URL('../../../e2e/package.json', import.meta.url))('@playwright/test');
    return existsSync(chromium.executablePath()) ? false : 'no Chromium in ~/.cache/ms-playwright';
  } catch { return 'Playwright is not installed in e2e/node_modules'; }
}
const noBrowser = canDraw();

function run(states) {
  const dir = mkdtempSync(join(tmpdir(), 'visual-states-'));
  const file = join(dir, 'states.txt');
  const out = join(dir, 'out');
  writeFileSync(file, states);
  const r = spawnSync(process.execPath, [script, file, out], { encoding: 'utf8', timeout: 170_000 });
  return { ...r, out, files: existsSync(out) ? readdirSync(out).sort() : [], all: `${r.stdout}\n${r.stderr}` };
}
const pngSize = path => { const b = readFileSync(path); return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) }; };

test('test_tc_0506_parser_reads_state_and_size_and_reports_a_bad_line', () => {
  const ok = parseStates('chat-empty 800x600\n');
  assert.equal(ok.errors.length, 0);
  assert.equal(ok.entries.length, 1);
  assert.deepEqual([ok.entries[0].state, ok.entries[0].width, ok.entries[0].height], ['chat-empty', 800, 600]);

  const bad = parseStates('chat-empty 800\n');
  assert.equal(bad.entries.length, 0);
  assert.equal(bad.errors.length, 1);
  assert.equal(bad.errors[0].line, 1);
  assert.equal(bad.errors[0].text, 'chat-empty 800');
  assert.ok(bad.errors[0].reason.length > 0);

  const mixed = parseStates('chat-empty 800x600\n\nchat-empty 800\ntask-sidebar 1000x700');
  assert.deepEqual(mixed.entries.map(e => [e.state, e.width, e.height]), [['chat-empty', 800, 600], ['task-sidebar', 1000, 700]]);
  assert.deepEqual(mixed.errors.map(e => e.line), [3]);
});

test('test_tc_0507_unknown_state_exits_nonzero_names_known_states_and_lands_in_unknown_states', () => {
  const r = run('no-such 800x600\n');
  assert.notEqual(r.status, 0);
  for (const name of SIX) assert.ok(r.stderr.includes(name), `stderr lists known state ${name}`);
  assert.equal(readFileSync(join(r.out, '.unknown-states'), 'utf8').trim(), 'no-such');
  assert.deepEqual(r.files, ['.unknown-states'], 'nothing but .unknown-states is written, no PNG');
});

test('test_tc_0508_every_fixture_name_uses_only_letters_digits_dot_underscore_dash', () => {
  const names = fixtureNames();
  for (const name of SIX) assert.ok(names.includes(name), `fixture ${name} exists`);
  for (const name of names) assert.match(name, FIXTURE_NAME);
  assert.equal(isValidFixtureName('chat-empty'), true);
  assert.equal(isValidFixtureName('chat empty'), false);
  assert.equal(isValidFixtureName('a/b'), false);

  // The script itself rejects such a name as a bad line: no image, no .unknown-states, a non-zero exit with the reason.
  const r = run('a/b 800x600\n');
  assert.notEqual(r.status, 0);
  assert.ok(r.all.includes('a/b 800x600'), 'the output names the line');
  assert.ok(r.all.includes("letters, digits, '.', '_' and '-'"), 'the output says why');
  assert.deepEqual(r.files, []);
  assert.deepEqual(parseStates('a/b 800x600\n').entries, []);
});

test('test_tc_0509_chat_empty_is_drawn_at_exactly_the_requested_viewport', { skip: noBrowser }, () => {
  const r = run('chat-empty 800x600\n');
  assert.equal(r.status, 0, r.all);
  assert.deepEqual(r.files, ['chat-empty@800x600.png']);
  assert.deepEqual(pngSize(join(r.out, 'chat-empty@800x600.png')), { width: 800, height: 600 });
});

test('test_tc_0510_a_malformed_line_is_reported_and_the_valid_line_is_still_drawn', { skip: noBrowser }, () => {
  const r = run('chat-empty 800\nchat-empty 640x480\n');
  assert.notEqual(r.status, 0);
  assert.ok(r.all.includes('chat-empty 800'), 'the output names the bad line');
  assert.ok(r.all.includes('<state> <width>x<height>'), 'the output says why');
  assert.ok(r.files.includes('chat-empty@640x480.png'), 'the valid line was drawn');
  assert.ok(!r.files.includes('.unknown-states'));
});

test('a malformed line alone fails without writing .unknown-states or any image', () => {
  const r = run('chat-empty 800\n');
  assert.notEqual(r.status, 0);
  assert.ok(r.all.includes('chat-empty 800'));
  assert.deepEqual(r.files, []);
});

// A blocked external script and a page error that keep the webview from booting are named, not just the ready timeout,
// and the other state is still drawn.
test('a blocked request and a page error before ready are named after the drawable images are written', { skip: noBrowser, timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'visual-states-boot-'));
  const fixtures = join(dir, 'fixtures');
  mkdirSync(fixtures);
  writeFileSync(join(fixtures, 'chat-empty.mjs'), `export { default } from ${JSON.stringify(new URL('./visual-states/chat-empty.mjs', import.meta.url).href)};\n`);
  writeFileSync(join(fixtures, 'boot-fails.mjs'), `export default {
  messages: [],
  init: page => page.addInitScript(() => {
    const s = document.createElement('script'); s.src = 'https://example.invalid/synthetic-blocked.js';
    document.addEventListener('DOMContentLoaded', () => document.head.appendChild(s));
    Object.defineProperty(window, 'acquireVsCodeApi', { configurable: true, set() {}, get() { throw new Error('synthetic boot failure'); } });
  }),
};\n`);
  const states = join(dir, 'states.txt'), out = join(dir, 'out');
  writeFileSync(states, 'boot-fails 640x480\nchat-empty 640x480\n');
  const lines = [];
  const code = await runStates(states, out, { fixtureDir: fixtures, log: m => lines.push(m), error: m => lines.push(m) });
  const all = lines.join('\n');
  assert.notEqual(code, 0);
  assert.match(all, /FAILED boot-fails 640x480: .*external request: https:\/\/example\.invalid\/synthetic-blocked\.js/, all);
  assert.match(all, /FAILED boot-fails 640x480: .*page error: .*synthetic boot failure/, all);
  assert.deepEqual(readdirSync(out).sort(), ['chat-empty@640x480.png'], 'the drawable state is written, no .unknown-states');
});

test('test_tc_0511_all_six_states_are_drawn_without_an_external_request', { skip: noBrowser }, () => {
  const r = run(SIX.map(s => `${s} 1000x700`).join('\n') + '\n');
  assert.equal(r.status, 0, r.all);
  assert.deepEqual(r.files, SIX.map(s => `${s}@1000x700.png`).sort());
  assert.ok(!/external|page error/i.test(r.all), r.all);
});

test('test_tc_0512_drawing_the_same_states_twice_gives_identical_pixels', { skip: noBrowser }, () => {
  const states = SIX.map(s => `${s} 1000x700`).join('\n') + '\n';
  const a = run(states), b = run(states);
  assert.equal(a.status, 0, a.all);
  assert.equal(b.status, 0, b.all);
  assert.deepEqual(a.files, b.files);
  for (const f of a.files) assert.ok(readFileSync(join(a.out, f)).equals(readFileSync(join(b.out, f))), `${f} is byte-identical`);
});
