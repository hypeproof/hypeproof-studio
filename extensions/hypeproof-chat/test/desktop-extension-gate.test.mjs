// The desktop-extension gate's own steps, run against this checkout: webview build (tsc -b + vite build), extension
// typecheck, extension bundle and the companion-workspace tests. Build output goes to a temp folder, never dist/.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const extension = fileURLToPath(new URL('..', import.meta.url)), webview = path.join(extension, 'webview-ui');
const run = (cwd, args) => {
  const r = spawnSync(process.execPath, args, { cwd, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' }, maxBuffer: 64 * 1024 * 1024 });
  return { status: r.status, out: `${r.stdout ?? ''}\n${r.stderr ?? ''}`.slice(-4000) };
};

// TC-0691
test('test_tc_0691_desktop_extension_gate_builds_webview_typechecks_bundles_and_passes_companion_workspace', async t => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'hps-gate-webview-'));
  t.after(() => fs.rmSync(out, { recursive: true, force: true }));

  const webviewTypes = run(webview, [path.join(webview, 'node_modules', 'typescript', 'bin', 'tsc'), '-b']);
  assert.equal(webviewTypes.status, 0, `webview tsc -b:\n${webviewTypes.out}`);
  const webviewBuild = run(webview, [path.join(webview, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--outDir', out, '--emptyOutDir', '--logLevel', 'error']);
  assert.equal(webviewBuild.status, 0, `webview vite build:\n${webviewBuild.out}`);
  assert.ok(fs.existsSync(path.join(out, 'index.html')) && fs.readdirSync(path.join(out, 'assets')).some(name => name.endsWith('.js')), 'the webview bundle is produced');

  const typecheck = run(extension, [path.join(extension, 'node_modules', 'typescript', 'bin', 'tsc'), '--noEmit', '-p', extension]);
  assert.equal(typecheck.status, 0, `extension typecheck:\n${typecheck.out}`);

  // build:extension's options, kept in memory.
  const bundled = await build({ entryPoints: [path.join(extension, 'src', 'extension.ts')], bundle: true, platform: 'node', target: 'node18', external: ['vscode'], write: false, logLevel: 'silent' });
  assert.deepEqual(bundled.errors, [], 'extension bundle errors');
  assert.ok(bundled.outputFiles[0].text.length > 0, 'the extension bundle is produced');

  const companion = run(extension, ['--experimental-strip-types', '--test', 'test/companion-workspace.test.mjs', 'test/companion-workspace-host.test.mjs']);
  assert.equal(companion.status, 0, `companion-workspace tests:\n${companion.out}`);
});
