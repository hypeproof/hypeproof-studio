// The desktop-extension gate's typecheck and build steps, run against this checkout with the #5030 question conversation
// change (draftRestore in protocol.ts, its ChatPanel handler, the host's settle path). Build output goes to a temp folder.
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

// TC-1385
test('test_tc_1385_desktop_extension_gate_typechecks_and_builds_with_the_question_conversation_change', async t => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'hps-tc1385-webview-'));
  t.after(() => fs.rmSync(out, { recursive: true, force: true }));

  const webviewTypes = run(webview, [path.join(webview, 'node_modules', 'typescript', 'bin', 'tsc'), '-b']);
  assert.equal(webviewTypes.status, 0, `webview tsc -b:\n${webviewTypes.out}`);
  const webviewBuild = run(webview, [path.join(webview, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--outDir', out, '--emptyOutDir', '--logLevel', 'error']);
  assert.equal(webviewBuild.status, 0, `webview vite build:\n${webviewBuild.out}`);
  assert.ok(fs.existsSync(path.join(out, 'index.html')), 'the webview bundle is produced');

  const typecheck = run(extension, [path.join(extension, 'node_modules', 'typescript', 'bin', 'tsc'), '--noEmit', '-p', extension]);
  assert.equal(typecheck.status, 0, `extension typecheck:\n${typecheck.out}`);

  const bundled = await build({ entryPoints: [path.join(extension, 'src', 'extension.ts')], bundle: true, platform: 'node', target: 'node18', external: ['vscode'], write: false, logLevel: 'silent' });
  assert.deepEqual(bundled.errors, [], 'extension bundle errors');
  const text = bundled.outputFiles[0].text;
  assert.ok(text.includes('draftRestore'), 'the built extension carries the draftRestore post');
});
