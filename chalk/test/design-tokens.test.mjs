import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import '@hypeproof/service-testkit/test/harness/loader.mjs';
import { checkTransport, tokenCss } from '../../scripts/sync-design-tokens.mjs';
const { default: app } = await import('../src/index.ts');
checkTransport();
const expected = tokenCss();
for (const route of ['/console','/start','/issuer','/board','/authoring','/manage','/budgets','/sharing','/learn']) {
  const response = await app.fetch(new Request('https://chalk.test'+route), { ENVIRONMENT:'test' });
  assert.equal(response.status,200,route);
  assert.match(response.headers.get('content-type'),/text\/html/);
  const html=await response.text();
  assert.equal(html.match(/<style data-design-tokens>/g)?.length,1,route);
  assert.equal(html.match(/<style data-design-tokens>([\s\S]*?)<\/style>/)?.[1],expected,route);
  assert.ok(html.indexOf('<style data-design-tokens>')<html.indexOf('<style>',html.indexOf('</style>')),route+' ordering');
  // Served page, after every CSS module a route injects: no colour literal outside the token block.
  const local=html.replace(/<style data-design-tokens>[\s\S]*?<\/style>/,'');
  for (const m of local.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>|\bstyle\s*=\s*"([^"]*)"/gi)) assert.doesNotMatch((m[1]??m[2]).replace(/\/\*[\s\S]*?\*\//g,''),/#[\da-f]{3,8}\b|(?<![\w-])(?:rgba?|hsla?)\s*\(/i,route+': colour literal in served page CSS');
}
console.log('design-tokens: all nine real Chalk routes serve canonical CSS before local rules');

// Exercise this npm-test caller in a child with real browser discovery but no
// executable paths or cache. Override only the child's home lookup, never HOME.
function runCallerWithoutBrowser(required) {
  const empty = mkdtempSync(fileURLToPath(new URL('./.no-browser-', import.meta.url)));
  const env = { ...process.env, PATH: '' };
  delete env.HEADLESS_CHROMIUM;
  delete env.CHROME_PATH;
  delete env.FOCUS_REQUIRE_BROWSER;
  if (required) env.FOCUS_REQUIRE_BROWSER = '1';
  try {
    return spawnSync(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      import os from 'node:os';
      import { syncBuiltinESMExports } from 'node:module';
      os.homedir = () => ${JSON.stringify(empty)};
      syncBuiltinESMExports();
      const { findChromium } = await import(${JSON.stringify(new URL('../../extensions/hypeproof-chat/test/lib/headless-chromium.mjs', import.meta.url).href)});
      assert.equal(findChromium(), null);
      console.log('NO_BROWSER_CONFIRMED');
      await import(${JSON.stringify(import.meta.url)});
      console.log('CALLER_CONTINUED');
    `], { env, encoding: 'utf8', timeout: 30000 });
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
}

// The child imports this same caller; only direct execution runs its integration
// probes, avoiding recursive subprocesses. All page checks run in both paths.
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  await test('tc_0119_missing_browser_reports_not_run_and_caller_continues', () => {
    const result = runCallerWithoutBrowser(false);
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /NO_BROWSER_CONFIRMED/);
    assert.equal((result.stdout.match(/NOT RUN\s+page-overflow-320\.browser/g) ?? []).length, 1, result.stdout);
    assert.match(result.stdout, /NOT RUN\s+page-overflow-320\.browser[^\n]*\n[\s\S]*CALLER_CONTINUED/);
    assert.doesNotMatch(result.stdout, /PASS page-overflow-320/);
  });

  await test('tc_0120_required_missing_browser_fails_the_actual_caller', () => {
    const result = runCallerWithoutBrowser(true);
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    assert.notEqual(result.status, 0, result.stdout);
    assert.match(result.stdout, /NO_BROWSER_CONFIRMED/);
    assert.match(result.stderr, /page-overflow-320\.browser: no headless Chromium and FOCUS_REQUIRE_BROWSER=1/);
    assert.doesNotMatch(result.stdout, /CALLER_CONTINUED|NOT RUN\s+page-overflow-320|PASS page-overflow-320/);
  });

  // REQ-0041: registration proof belongs to an already registered test module.
  await test('npm_test_adds_exactly_one_unique_file_without_removing_existing_files', () => {
    // Inventory at f0ae3b1e9b83, including npm lifecycle scripts, test:* commands,
    // and the two already imported browser files. No Git history needed at runtime.
    const before = new Set(`
      ../e2e/chalk-contrast-audit.mjs
      test/ai-settings.browser.mjs test/approval-preset-drift.test.mjs test/approval-preset.browser.mjs
      test/artifact-comment.browser.mjs test/assistant-tone-drift.test.mjs test/attention-copy.test.mjs
      test/authoring-assistant.browser.mjs test/authoring-forward.test.mjs test/authoring-save-recovery.browser.mjs
      test/authoring-ui.test.mjs test/boa-distribution-forward.test.mjs test/board-contract.test.mjs
      test/board-status-css.test.mjs test/board-status.test.mjs test/board-threshold.test.mjs
      test/budgets.test.mjs test/checklist-output.browser.mjs test/classroom-ops.test.mjs
      test/classroom.test.mjs test/completion-checklist.test.mjs test/connect.test.mjs
      test/console-duration.browser.mjs test/control-boundary.test.mjs test/copy-feedback.browser.mjs
      test/deploy-isolation.test.mjs test/design-tokens.test.mjs test/elevation.browser.mjs
      test/feedback-loop-forward.test.mjs test/first-run-audience.browser.mjs test/help-notice.browser.mjs
      test/help-triage.browser.mjs test/hover-pressed-fills.test.mjs test/ime-escape.test.mjs
      test/instruction-diff.test.mjs test/instructor-auth-drift.test.mjs test/instructor-console.test.mjs
      test/instructor-names.test.mjs test/issuer-forget.browser.mjs test/join-link.test.mjs
      test/lab-tokens.test.mjs test/latest-release.test.mjs test/list-row-keyboard.test.mjs
      test/list-rows.browser.mjs test/list-rows.test.mjs test/logs-read-path.test.mjs
      test/material-report.test.mjs test/outbound-consent.test.mjs test/plan-section-forward.test.mjs
      test/plan-section.browser.mjs test/recipient-ai-memory.browser.mjs test/roster-csv.test.mjs
      test/row-actions.test.mjs test/safety-signal-css.test.mjs test/safety-signal-route.test.mjs
      test/safety-signal.test.mjs test/seat-version.browser.mjs test/service-read-forward.test.mjs
      test/sharing-draft.browser.mjs test/skill-cards.browser.mjs test/state-forward.test.mjs
      test/status-intents.test.mjs test/step-ui-chip.browser.mjs test/step-ui-params.browser.mjs
      test/tabular-figures.browser.mjs test/team-members.browser.mjs test/team-members.test.mjs
      test/tooltips.test.mjs test/update-freeze-forward.test.mjs test/update-freeze.browser.mjs
    `.trim().split(/\s+/));
    const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    // Explicit later additions must be an append-only suffix, and each must also
    // occur exactly once in the full command/import traversal below. Strip only
    // that checked suffix for the frozen historical script/hash proof.
    const laterFiles = [
      'test/sharing-withdraw.browser.mjs',
      'test/project-preparation.test.mjs',
      'test/budgets-add-allocation.browser.mjs',
      'test/console-empty-states.browser.mjs',
      'test/issuer-form.browser.mjs',
      'test/budgets-save-failure.browser.mjs',
      'test/board-recovery.browser.mjs',
      'test/ops-config-recovery.browser.mjs',
      'test/join-code-recovery.browser.mjs',
      'test/manage-roster-save-network.browser.mjs',
      'test/manage-team-drop.browser.mjs',
      'test/instructor-names-clear.browser.mjs',
      'test/console-session-recovery.browser.mjs',
      'test/roster-file-race.browser.mjs',
      'test/manage-network.browser.mjs',
      'test/authoring-errors.browser.mjs',
      'test/completion-checklist-bundle.test.mjs',
      'test/class-link.browser.mjs',
      'test/class-cost-forward.test.mjs',
      'test/class-cost.browser.mjs',
      'test/manage-materials-list.browser.mjs',
      'test/forced-colors.browser.mjs',
      'test/budgets-focus.browser.mjs',
      'test/console-session-focus.browser.mjs',
      'test/connect-panel.browser.mjs',
      'test/safety-signal-locale.test.mjs',
    ];
    const laterSuffix = laterFiles.map(file => ' && node --experimental-strip-types ' + file).join('');
    function verifyRegistration(candidate) {
      assert.ok(candidate.test.endsWith(laterSuffix), 'later test registrations must be appended in order');
      const testScripts = Object.fromEntries(Object.entries(candidate).filter(([name]) => /^(?:pretest|posttest|test(?::.*)?)$/.test(name)));
      testScripts.test = testScripts.test.slice(0, -laterSuffix.length);
      assert.equal(createHash('sha256').update(JSON.stringify(testScripts)).digest('hex'),
        'e77435052a8cbf2551a9123c3bce10118bf413873cd384acdbc183484e351016',
        'all original npm test commands and their order stay unchanged');
      const files = [];
      // Current scripts use node commands, npm run, and literal test imports.
      // Count registrations before deduplicating so a second caller cannot hide.
      function visit(file) {
        files.push(file);
        assert.equal(files.filter(value => value === file).length, 1, 'duplicate registration: ' + file);
        const source = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
        for (const match of source.matchAll(/(?:\bimport\s*\(\s*|\bfrom\s+|\bimport\s*)['"]([^'"]+\.(?:test|browser)\.mjs)['"]/g)) {
          visit(join(dirname(file), match[1]));
        }
      }
      function commands(name) {
        for (const command of candidate[name].split(' && ')) {
          if (command.startsWith('npm run ')) commands(command.slice(8));
          else {
            const match = command.match(/(?:^|\s)([^\s]+\.mjs)(?:\s|$)/);
            assert.ok(match, 'unrecognized test command: ' + command);
            visit(match[1]);
          }
        }
      }
      for (const name of ['pretest', 'test', 'posttest']) commands(name);
      for (const file of laterFiles) {
        assert.ok(!before.has(file), 'later registration must be a new file: ' + file);
        assert.equal(files.filter(value => value === file).length, 1, 'later file runs exactly once: ' + file);
      }
      // Keep the original +1 page-overflow proof against its original inventory.
      const after = new Set(files.filter(file => !laterFiles.includes(file)));
      assert.deepEqual([...before].filter(file => !after.has(file)), [], 'no existing file removed');
      assert.deepEqual([...after].filter(file => !before.has(file)), ['test/page-overflow-320.browser.mjs']);
      assert.equal(after.size, before.size + 1);
      return files;
    }
    const registered = verifyRegistration(scripts);
    const commands = scripts.test.split(' && ');
    const invalid = {
      'old command removal': commands.slice(1),
      'old command reorder': [commands[1], commands[0], ...commands.slice(2)],
      'old command duplicate': [commands[0], ...commands],
      'new command missing': commands.slice(0, -1),
      'new command duplicate': [...commands, commands.at(-1)],
    };
    for (const [name, changed] of Object.entries(invalid)) {
      assert.throws(() => verifyRegistration({ ...scripts, test: changed.join(' && ') }), assert.AssertionError, name + ' must fail');
    }
    console.log(`PASS npm test registration: historical ${before.size} -> ${before.size + 1} unique files (+1, -0); ${laterFiles.length} checked later addition, ${registered.length} total; removal/reorder/duplicate negative controls`);
  });
}

// The nine served-page style checks also run the real 320px layout regression.
await import('./page-overflow-320.browser.mjs');
