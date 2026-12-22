// One browser per smoke. A source checkout uses the Node ChildProcess directly.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { stopHeadless } from './stop-headless.mjs';

export function sessionRunner(root) {
  if (!['linux', 'darwin'].includes(process.platform)) return;
  try {
    if (root === undefined) {
      // The TSX runner bundles this module into a temporary CommonJS file.
      // Without a source URL there is no checkout-relative binary to trust.
      if (typeof import.meta.url !== 'string') return;
      root = fileURLToPath(new URL('../../../../scripts/studio-quiet/', import.meta.url));
    }
    for (const part of ['', 'src', 'target', 'target/release']) {
      if (!lstatSync(join(root, part)).isDirectory()) return;
    }
    const file = join(root, 'target/release/studio-quiet');
    const stat = lstatSync(file, { bigint: true });
    if (!stat.isFile() || !(stat.mode & 0o111n)) return;
    for (const name of ['Cargo.toml', 'Cargo.lock', 'src/main.rs', 'src/headless.rs']) {
      const src = lstatSync(join(root, name), { bigint: true });
      if (!src.isFile() || src.mtimeNs >= stat.mtimeNs) return;
    }
    return file;
  } catch { return; }
}

async function nativeSession(runner, bin, flags) {
  const child = spawn(runner, ['--headless-session', bin, ...flags], { stdio: ['pipe', 'pipe', 'inherit'] });
  // The runner publishes one port. Only a cold start timeout permits a retry.
  let error;
  child.once('error', e => { error = e; });
  const done = new Promise(resolve => child.once('close', resolve));
  const lines = createInterface({ input: child.stdout });
  const first = await new Promise(resolve => {
    lines.once('line', resolve);
    lines.once('close', () => resolve(''));
  });
  lines.close();
  const port = Number(first);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    child.stdin.end();
    if (await done === 75) return;
    throw error ?? new Error('headless browser did not report a port');
  }
  return { port, async close() {
    child.stdin.end();
    if (await done !== 0) throw error ?? new Error('headless browser cleanup failed');
  } };
}

// Chromium helpers can finish a write after the browser leader exits. Retrying
// rmdir alone cannot remove that file. Walk the same private tree again.
export async function removeProfile(profile, original, remove = rmSync) {
  for (let attempt = 0; ; attempt++) {
    const now = lstatSync(profile, { bigint: true, throwIfNoEntry: false });
    if (!now) return;
    if (!now.isDirectory() || now.dev !== original.dev || now.ino !== original.ino) {
      throw new Error('refusing to remove a replaced browser profile');
    }
    try {
      remove(profile, { recursive: true, force: true });
      return;
    } catch (err) {
      if (!['ENOTEMPTY', 'EBUSY', 'EPERM'].includes(err.code) || attempt >= 7) throw err;
      await new Promise(resolve => setTimeout(resolve, 75 * (attempt + 1)));
    }
  }
}

async function sourceSession(bin, flags) {
  // The browser's singleton socket goes under TMPDIR. Keep it private and
  // short enough for the Linux Unix-domain socket path.
  const root = process.platform === 'linux' && Buffer.byteLength(tmpdir()) > 37 ? '/tmp' : tmpdir();
  const profile = mkdtempSync(join(root, 'hp-headless-'));
  const data = join(profile, 'data');
  const original = lstatSync(profile, { bigint: true });
  let child;
  async function close() {
    if (child) await stopHeadless(child);
    await removeProfile(profile, original);
  }
  try {
    mkdirSync(data);
    child = spawn(bin, [...flags, '--user-data-dir=' + data, 'about:blank'], {
      stdio: 'ignore', env: { ...process.env, TMPDIR: profile },
    });
    await once(child, 'spawn');
    for (let i = 0; i < 300; i++) {
      await new Promise(resolve => setTimeout(resolve, 100));
      if (child.exitCode !== null || child.signalCode !== null) throw new Error('headless browser exited early');
      let text;
      try { text = readFileSync(join(data, 'DevToolsActivePort'), 'utf8'); }
      catch (e) { if (e.code === 'ENOENT') continue; throw e; }
      const port = Number(text.split('\n')[0]);
      if (text.includes('\n') && Number.isInteger(port) && port > 0 && port <= 65535) return { port, close };
    }
  } catch (err) {
    await close();
    throw err;
  }
  await close();
}

export async function startSession(bin, args) {
  if (args.some(arg => arg.startsWith('--user-data-dir'))) throw new Error('browser profile is private');
  const headless = /chrome-headless-shell$/.test(bin) ? [] : ['--headless=new'];
  const flags = [...headless, '--remote-debugging-port=0', '--no-sandbox', '--disable-gpu', ...args];
  const runner = sessionRunner();
  return runner ? nativeSession(runner, bin, flags) : sourceSession(bin, flags);
}
