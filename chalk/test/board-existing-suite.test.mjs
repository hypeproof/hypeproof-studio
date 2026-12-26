// The six board tests that existed before the /board screen-reader change still pass
// against the changed board.html. Each file runs unmodified in its own Node process,
// the way `npm test` and the changed-tests gate run it, from chalk/.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const chalkDir = fileURLToPath(new URL('..', import.meta.url));
const existing = [
  'test/board-asof.browser.mjs',
  'test/board-recovery.browser.mjs',
  'test/board-contract.test.mjs',
  'test/board-status.test.mjs',
  'test/board-status-css.test.mjs',
  'test/board-threshold.test.mjs',
];

// TC-0304
function test_tc_0304_existing_six_board_tests_pass_at_head() {
  assert.equal(existing.length, 6, 'all six existing board test files are listed');
  for (const file of existing) {
    assert.ok(existsSync(new URL('../' + file, import.meta.url)), file + ' still exists');
    const run = spawnSync(process.execPath, ['--experimental-strip-types', '--experimental-sqlite', file], {
      cwd: chalkDir, env: process.env, encoding: 'utf8', timeout: 240000,
    });
    const output = (run.stdout || '') + (run.stderr || '');
    assert.equal(run.error, undefined, file + ' started: ' + run.error);
    assert.equal(run.status, 0, file + ' exited ' + run.status + '\n' + output.slice(-4000));
    if (process.env.FOCUS_REQUIRE_BROWSER) assert.doesNotMatch(run.stdout, /NOT RUN/, file + ' actually ran in the browser');
    console.log('    passed ' + file);
  }
}

for (const test of [test_tc_0304_existing_six_board_tests_pass_at_head]) {
  console.log('  run  chalk/test/board-existing-suite.test.mjs#' + test.name);
  test();
  console.log('  ok  ' + test.name);
}
