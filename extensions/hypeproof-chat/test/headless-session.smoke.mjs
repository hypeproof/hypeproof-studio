import assert from 'node:assert/strict';
import { lstatSync, renameSync, readFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { findChromium, launch } from './lib/headless-chromium.mjs';
import { keep, removeProfile, sessionRunner, startSession } from './lib/headless-session.mjs';

if (['darwin', 'linux'].includes(process.platform)) {
  const root = mkdtempSync(join(tmpdir(), 'hp-session-'));
  const previous = process.env.TMPDIR;
  process.env.TMPDIR = root;
  try {
    const profile = join(root, 'late-write');
    mkdirSync(join(profile, 'Default'), { recursive: true });
    const original = lstatSync(profile, { bigint: true });
    let walks = 0;
    await removeProfile(profile, original, (folder, options) => {
      if (++walks === 1) {
        writeFileSync(join(folder, 'Default/late'), 'late');
        throw Object.assign(new Error('late write'), { code: 'ENOTEMPTY' });
      }
      rmSync(folder, options);
    });
    assert.equal(walks, 2);
    assert.ok(!readdirSync(root).includes('late-write'));
    mkdirSync(profile);
    await assert.rejects(removeProfile(profile, lstatSync(profile, { bigint: true }), () => {
      renameSync(profile, join(root, 'old'));
      mkdirSync(profile);
      writeFileSync(join(profile, 'other'), 'keep');
      throw Object.assign(new Error('changed'), { code: 'ENOTEMPTY' });
    }), /replaced/);
    assert.equal(readFileSync(join(profile, 'other'), 'utf8'), 'keep');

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
test "$dir" = "$TMPDIR/data"
echo started >> "$(dirname "$0")/count"
echo temporary > "$TMPDIR/SingletonSocket"
printf '1\\n/fixture\\n' > "$dir/DevToolsActivePort"
exec sleep 10
`, {mode:0o700});
    await assert.rejects(launch(stub), /fetch failed/);
    assert.equal(readFileSync(join(root, 'count'), 'utf8'), 'started\n', 'no retry after attachment fails');
    assert.deepEqual(readdirSync(root).filter(s => s.startsWith('hp-headless-')), []);

    // However a smoke ends, its browser and its profile go with it. A stand-in for the browser on every computer, and the real
    // one where there is one.
    const standIn = (name, first = '') => {
      writeFileSync(join(root, name), `#!/bin/sh
${first}
for arg do case "$arg" in --user-data-dir=*) dir=\${arg#*=} ;; esac; done
printf '1\\n/fixture\\n' > "$dir/DevToolsActivePort"
while :; do sleep 1; done
`, {mode:0o700});
      return `(await import(${lib('headless-session.mjs')})).startSession(${JSON.stringify(join(root, name))}, [])`;
    };
    const lib = name => JSON.stringify(new URL(`./lib/${name}`, import.meta.url).href);
    const running = part => execFileSync('ps', ['-axww', '-o', 'pid=,args='], {encoding:'utf8', maxBuffer: 1 << 26}).split('\n').filter(l => l.includes(part));
    const until = async done => { for (let i = 0; i < 150 && !done(); i++) await new Promise(r => setTimeout(r, 100)); };
    async function ends(what, start, end) {
      const own = mkdtempSync(join(root, 'e-')), left = () => running(`${own}/hp-headless-`); // every process of this run names its folder
      const smoke = spawn(process.execPath, ['--input-type=module', '-e', `await ${start}; console.log('up'); await new Promise(r => setTimeout(r, 100)); ${end}`],
        {env: {...process.env, TMPDIR: own}, stdio: ['ignore', 'pipe', 'ignore'], detached: true, timeout: 20000});
      let said = '';
      smoke.stdout.on('data', d => { said += d; });
      await once(smoke, 'close');
      if (!end) assert.equal(smoke.exitCode, 0, `${what}: the smoke ends by itself`);
      try {
        assert.equal(said, 'up\n', `${what}: ${end}: it had started`);
        await until(() => !left().length && !readdirSync(own).length);
        assert.deepEqual([left(), readdirSync(own)], [[], []], `${what}: ${end}: nothing stays behind`);
      } finally {
        for (const line of left()) try { process.kill(Number(line.trim().split(' ')[0]), 'SIGKILL'); } catch { /* gone */ }
      }
    }
    // A thrown error, an exit in the middle, and the two ways a runner ends a smoke that takes too long: alone, or with its group.
    const middle = ["throw Error('in the middle')", 'process.exit(1)', "process.kill(process.pid, 'SIGTERM')", "process.kill(-process.pid, 'SIGKILL')"];
    const plain = standIn('stand-in');
    const runs = await Promise.allSettled([...middle.map(end => ends('stand-in', plain, end)),
      ends('a browser that does not listen', standIn('deaf', "trap '' TERM"), middle[0]),
      // A helper of the browser writes once more after the browser ended.
      ends('a browser with a late helper', standIn('late', '(trap "" TERM HUP; while kill -0 $$ 2>/dev/null; do sleep 0.05; done; sleep 0.5; mkdir -p "$TMPDIR/data/late") &'), middle[0]),
      // The browser ends by itself and nobody closes it: the smoke ends too, as before.
      ends('a browser that quit', standIn('quits', '(sleep 1; kill $$) &'), '')]);
    for (const run of runs) if (run.status === 'rejected') throw run.reason;
    const session = await startSession(join(root, 'stand-in'), []);
    await session.close();
    await until(() => !running(`${root}/hp-headless-`).length);
    assert.deepEqual(running(`${root}/hp-headless-`), [], 'after the normal close nothing waits any longer');
    const real = findChromium();
    if (real) for (const end of middle) await ends('browser', `(await import(${lib('headless-chromium.mjs')})).launch(${JSON.stringify(real)})`, end);

    // The browser ended before, and its number belongs to another process now: that one goes on.
    const other = spawn('sleep', ['60'], {stdio: 'ignore'}), gone = join(root, 'hp-headless-gone');
    try {
      mkdirSync(join(gone, 'data'), {recursive: true});
      const keeper = keep(other, gone);
      keeper.stdin.end();
      await until(() => !readdirSync(root).includes('hp-headless-gone'));
      assert.ok(!readdirSync(root).includes('hp-headless-gone'));
      assert.deepEqual([other.exitCode, other.signalCode], [null, null], 'a process of somebody else is not touched');
    } finally { other.kill('SIGKILL'); }
  } finally {
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
    rmSync(root, {recursive:true, force:true});
  }
}
console.log('headless-session.smoke: ok');
