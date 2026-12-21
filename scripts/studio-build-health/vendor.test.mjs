// Offline parity tests for the actual Dev SDK packaging command.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {nativeBuildCheck} from './adapter.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.resolve(here, '../studio-dev-vendor.mjs');
const hash = data => createHash('sha256').update(data).digest('hex');
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-vendor-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  return dir;
}

function sourceCopy(dir) {
  const crate = path.join(dir, 'studio-build-health');
  fs.mkdirSync(crate);
  fs.copyFileSync(path.join(here, 'adapter.mjs'), path.join(crate, 'adapter.mjs'));
  const file = path.join(dir, path.basename(script));
  fs.copyFileSync(script, file);
  return file;
}

// Original receipt algorithm, intentionally independent of both implementations.
function expected(root) {
  const rows = [];
  function visit(dir) {
    for (const name of fs.readdirSync(dir).sort()) {
      const file = path.join(dir, name);
      if (fs.lstatSync(file).isDirectory()) visit(file);
      else rows.push([path.relative(root, file).split(path.sep).join('/'), hash(fs.readFileSync(file))]);
    }
  }
  visit(root);
  return {sha256:hash(JSON.stringify(rows)), file_count:rows.length};
}

for (const mode of ['source', 'Rust']) {
  test(mode + ' preserves the complete receipt and rejects invalid vendor trees', async t => {
    const folder = temp(t);
    const root = path.join(folder, 'SDK files');
    fs.mkdirSync(root);
    const entry = mode === 'Rust' ? script : sourceCopy(folder);
    if (mode === 'Rust' && nativeBuildCheck('vendor-manifest', root) === null) {
      return t.skip('build the release helper for native parity');
    }
    const {vendorManifest} = await import(pathToFileURL(entry));
    assert.deepEqual(vendorManifest(root), expected(root));
    fs.mkdirSync(path.join(root, 'a'));
    // Global path sort, Unicode scalar sort and locale order all differ here.
    for (const name of ['a/x', 'a!', '한글', '😁', '\ue001', 'empty']) {
      fs.writeFileSync(path.join(root, name), name === 'empty' ? '' : name);
    }
    if (process.platform !== 'win32') fs.writeFileSync(path.join(root, 'line\n"\\'), 'escaped');
    const file = path.join(root, 'chunk.js');
    fs.writeFileSync(file, Buffer.alloc(65537, 17));
    const first = vendorManifest(root);
    assert.deepEqual(first, expected(root));
    fs.writeFileSync(file, Buffer.alloc(65537, 18));
    assert.notEqual(vendorManifest(root).sha256, first.sha256);
    fs.truncateSync(file, 50 * 1024 * 1024);
    assert.equal(vendorManifest(root).file_count, first.file_count);
    fs.truncateSync(file, 50 * 1024 * 1024 + 1);
    assert.throws(() => vendorManifest(root), /Oversized SDK vendor file/);
    fs.unlinkSync(file);
    if (process.platform !== 'win32') {
      fs.symlinkSync(root, file);
      assert.throws(() => vendorManifest(root), /symlinks/);
      assert.throws(() => vendorManifest(file), /symlinks/);
      fs.unlinkSync(file);
      assert.equal(spawnSync('mkfifo', [file], {timeout:3000}).status, 0);
      assert.throws(() => vendorManifest(root), /Unsupported vendor file type/);
    }
  });

  test(mode + ' packages synthetic SDK and Zod modules from the lock and refuses mismatches', t => {
    const dir = temp(t);
    const entry = mode === 'Rust' ? script : sourceCopy(dir);
    if (mode === 'Rust' && nativeBuildCheck('vendor-manifest', dir) === null) {
      return t.skip('build the release helper for native packaging');
    }
    const ext = path.join(dir, 'ext');
    const sdk = '@anthropic-ai/claude-agent-sdk';
    const packages = {};
    for (const [name, main, code] of [
      [sdk, 'sdk.mjs', 'export function query(){};export function createSdkMcpServer(){}'],
      ['zod', 'index.js', 'export const z={object(){}}'],
    ]) {
      const folder = path.join(ext, 'node_modules', name);
      fs.mkdirSync(folder, {recursive:true});
      const pkg = {name, main, type:'module', version:'1.0.0'};
      fs.writeFileSync(path.join(folder,'package.json'), JSON.stringify(pkg));
      fs.writeFileSync(path.join(folder, main), code);
      packages['node_modules/'+name] = pkg;
    }
    fs.writeFileSync(path.join(ext,'package.json'), JSON.stringify({dependencies:{[sdk]:'1.0.0'}}));
    const lock = path.join(ext, 'package-lock.json');
    fs.writeFileSync(lock, JSON.stringify({packages}));
    const dest = path.join(dir, 'stage');
    const receipt = path.join(dir, 'receipt.json');
    const run = () => spawnSync(process.execPath, [entry, ext, dest, receipt], {encoding:'utf8',timeout:15000});
    const ok = run();
    assert.equal(ok.status, 0, ok.stderr);
    assert.deepEqual(JSON.parse(fs.readFileSync(receipt)), {
      schema:'hps-dev-sdk-vendor/1', packages:{[sdk]:'1.0.0',zod:'1.0.0'}, ...expected(dest),
    });
    if (process.platform !== 'win32') {
      const link = path.join(dir, 'current');
      fs.symlinkSync(path.dirname(entry), link, 'dir');
      const linked = path.join(link, path.basename(entry));
      const viaLink = path.join(dir, 'via-link');
      const linkedReceipt = path.join(dir, 'via-link.json');
      const invoke = (...args) => spawnSync(process.execPath, [linked, ...args], {encoding:'utf8',timeout:15000});
      const result = invoke(ext, viaLink, linkedReceipt);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(fs.readFileSync(linkedReceipt,'utf8'), fs.readFileSync(receipt,'utf8'));
      assert.deepEqual(expected(viaLink), expected(dest));
      assert.equal(invoke().status, 1);
    }
    fs.unlinkSync(receipt);
    assert.match(run().stderr, /New owned vendor directory/);
    fs.rmSync(dest, {recursive:true});
    packages['node_modules/zod'].version = '2.0.0';
    fs.writeFileSync(lock, JSON.stringify({packages}));
    assert.match(run().stderr, /differs from lockfile/);
    assert.equal(fs.existsSync(receipt), false);
  });
}

test('a rejected or malformed native result is never retried with the source reader',
  {skip:process.platform === 'win32'}, async t => {
    const dir = temp(t);
    const {vendorManifest} = await import(pathToFileURL(sourceCopy(dir)));
    const root = path.join(dir, 'empty');
    fs.mkdirSync(root);
    const crate = path.join(dir, 'studio-build-health');
    fs.mkdirSync(path.join(crate,'src'));
    for (const file of ['Cargo.lock','Cargo.toml','src/main.rs','src/vendor.rs']) {
      fs.writeFileSync(path.join(crate,file), '');
    }
    const bin = path.join(crate, 'target/release/studio-build-health');
    fs.mkdirSync(path.dirname(bin), {recursive:true});
    fs.writeFileSync(bin, '#!/bin/sh\necho rejected >&2\nexit 2\n', {mode:0o700});
    assert.throws(() => vendorManifest(root), /rejected/);
    fs.writeFileSync(bin, '#!/bin/sh\necho "{}"\n');
    assert.throws(() => vendorManifest(root), /Invalid vendor manifest/);
    fs.utimesSync(bin, 1, 1);
    assert.deepEqual(vendorManifest(root), expected(root));
});
