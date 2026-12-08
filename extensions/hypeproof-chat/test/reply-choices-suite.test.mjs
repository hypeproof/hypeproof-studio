// UX W6 (option A): the ReplyChoices component cases run through the tsx runner, and the design smokes the change
// touched still pass unweakened, each exactly as CI runs it.
//   node --experimental-strip-types --test test/reply-choices-suite.test.mjs   (from extensions/hypeproof-chat)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const extension = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const run = (args) => spawnSync(process.execPath, args, { cwd: extension, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 600_000 });

// TC-0542
test('tc_0542 the tsx runner passes the single send, pencil and keyboard cases of ReplyChoices', () => {
  const r = run(['scripts/run-tsx-tests.mjs', 'reply-choices-send']);
  const out = `${r.stdout}\n${r.stderr}`;
  assert.equal(r.status, 0, `run-tsx-tests reply-choices-send failed:\n${out}`);
  for (const name of [
    'test_tc_0538_two_clicks_send_once_and_enter_sends_once',       // single send (click and Enter)
    'test_tc_0539_pencil_edits_without_sending_and_is_exactly_40px', // pencil path
    'test_tc_0540_digit_keys_move_focus_without_sending',            // digit keys
  ]) assert.match(out, new RegExp(`^PASS ${name}$`, 'm'), `${name} did not pass in the runner:\n${out}`);
  assert.match(out, /run-tsx-tests: 1 render test\(s\) passed/);
});

// TC-0543
test('tc_0543 the type-scale, design-tokens, control-state-layers, hover-pressed-fills, verify-panel and korean-input smokes pass', () => {
  const smokes = ['type-scale', 'design-tokens', 'control-state-layers', 'hover-pressed-fills', 'verify-panel', 'korean-input'];
  const failed = [];
  for (const name of smokes) {
    const r = run(['--experimental-strip-types', `test/${name}.smoke.mjs`]);
    if (r.status !== 0) failed.push(`--- test/${name}.smoke.mjs (exit ${r.status ?? r.signal})\n${r.stdout}\n${r.stderr}`);
  }
  assert.deepEqual(failed, [], failed.join('\n'));
});
