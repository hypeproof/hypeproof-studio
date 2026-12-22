import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch } from './lib/headless-chromium.mjs';
import { sessionRunner } from './lib/headless-session.mjs';

if (['darwin', 'linux'].includes(process.platform)) {
  const root = mkdtempSync(join(tmpdir(), 'hp-session-'));
  const previous = process.env.TMPDIR;
  process.env.TMPDIR = root;
  try {
    const runner = join(root, 'target/release/studio-quiet');
    for (const dir of ['src', 'target/release']) mkdirSync(join(root, dir), {recursive:true});
    for (const name of ['Cargo.toml', 'Cargo.lock', 'src/main.rs', 'src/headless.rs']) {
      writeFileSync(join(root, name), '');
      utimesSync(join(root, name), 1, 1);
    }
    writeFileSync(runner, '', {mode:0o700});
    assert.equal(sessionRunner(root), runner);
    utimesSync(runner, 1, 1);
    assert.equal(sessionRunner(root), undefined);
    rmSync(runner);
    symlinkSync(process.execPath, runner);
    assert.equal(sessionRunner(root), undefined);

    await assert.rejects(launch(join(root, 'missing')));
    await assert.rejects(launch('/bin/false'));
    await assert.rejects(launch('/bin/false', 1, {args:['--user-data-dir=/tmp']}), /private/);
    const stub = join(root, '시작 실패');
    writeFileSync(stub, `#!/bin/sh
set -eu
for arg do
  case "$arg" in --user-data-dir=*) dir=\${arg#*=} ;; esac
done
echo started >> "$TMPDIR/count"
printf '1\\n/fixture\\n' > "$dir/DevToolsActivePort"
exec sleep 10
`, {mode:0o700});
    await assert.rejects(launch(stub), /fetch failed/);
    assert.equal(readFileSync(join(root, 'count'), 'utf8'), 'started\n', 'no retry after attachment fails');
    assert.deepEqual(readdirSync(root).filter(s => s.startsWith('hp-headless-')), []);
  } finally {
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
    rmSync(root, {recursive:true, force:true});
  }
}
console.log('headless-session.smoke: ok');
