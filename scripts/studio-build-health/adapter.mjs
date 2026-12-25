// Optional release helper. Keep fresh checkouts working and never retry a rejected operation.
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const executable = path.join(root, 'target', 'release', process.platform === 'win32' ? 'studio-build-health.exe' : 'studio-build-health');

export function nativeBuildCheck(command, argument, input) {
  const binary = fs.lstatSync(executable, {throwIfNoEntry:false});
  if (!binary?.isFile()) return null;
  const inputs = ['src/main.rs', 'Cargo.lock', 'Cargo.toml'];
  if (command === 'vendor-manifest') inputs.push('src/vendor.rs');
  if (command === 'seed-manifest' || command === 'seed-check') inputs.push('src/seed.rs','src/vendor.rs');
  for (const name of inputs) {
    const source = fs.statSync(path.join(root, name), {throwIfNoEntry:false});
    if (!source?.isFile() || source.mtimeMs > binary.mtimeMs) return null;
  }
  const result = spawnSync(executable, [command, String(argument)], {
    input, encoding:'utf8', stdio:[input === undefined ? 'ignore' : 'pipe','pipe','pipe'], timeout:10_000,
  });
  if (result.error || result.status !== 0) throw Error(result.error?.message ?? result.stderr);
  return result.stdout.trim();
}
