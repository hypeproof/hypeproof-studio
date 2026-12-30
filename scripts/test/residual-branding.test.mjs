// #3553: the residual "codium" rule (REQ-J4) used to run only in build-mac on a release tag, so #3484's
// `vscodium-base` method comment merged green and broke v2026.1105.0-rc.2 a day later. The rule now lives
// in scripts/check-residual-branding.sh; verify-branding.sh (build-mac) and studio-pr-ci's
// "extension / shipped branding" job both run it. These controls plant known answers in fixture trees.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CHECK = path.join(ROOT, 'scripts/check-residual-branding.sh');
const VERIFY = path.join(ROOT, 'scripts/verify-branding.sh');

// The shipped shape of the bundled extension: what inject-builtin-extensions.sh copies.
function shippedExtension(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hps-residual-'));
  const all = {
    'package.json': JSON.stringify({name: 'hypeproof-chat', version: '1.0.0'}),
    'dist/extension.js': '"use strict";\nclass ChatPanelProvider {\n  /** Opens a learner link. */\n  async openLearnerLink(raw) {}\n}\n',
    'webview-ui/dist/index.html': '<!doctype html><title>HypeProof Studio</title>',
    'media/icon.svg': '<svg/>',
    ...files,
  };
  for (const [rel, body] of Object.entries(all)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), {recursive: true});
    fs.writeFileSync(path.join(dir, rel), body);
  }
  return dir;
}
const check = (...args) => spawnSync('bash', [CHECK, ...args], {encoding: 'utf8'});
const shippedRoots = dir => ['package.json', 'dist', 'media', 'webview-ui/dist'].map(p => path.join(dir, p));

// The comment #3484 shipped, as esbuild kept it on the class member (reverted by #3552).
const COMMENT_3484 = '  /**\n   * Opens a learner link. The persist:hp-safe core patch is not\n   * in the pinned vscodium-base, so this host check is the only allowlist enforcement.\n   */\n';

test('positive control: a clean shipped extension passes', () => {
  const dir = shippedExtension();
  try {
    const r = check(...shippedRoots(dir));
    assert.equal(r.status, 0, r.stdout + r.stderr);
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('negative control: the #3484 `vscodium-base` method comment in dist/extension.js fails and is named', () => {
  const dir = shippedExtension({
    'dist/extension.js': `"use strict";\nclass ChatPanelProvider {\n${COMMENT_3484}  async openLearnerLink(raw) {}\n}\n`,
  });
  try {
    const r = check(...shippedRoots(dir));
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /Residual 'codium' found in:/);
    assert.match(r.stdout, /dist\/extension\.js/);
    assert.match(r.stdout, /pinned vscodium-base/, 'the offending context is printed');
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

// esbuild writes a raw NUL inside a regex character class (the real dist/extension.js has one), which made
// GNU grep -I treat the whole bundle as binary and skip it: the Linux PR job passed the #3484 bundle.
test('negative control: a bundle containing a raw NUL byte is still scanned', () => {
  for (const [label, body] of [
    ['NUL before the comment', `var CONTROL_CHARS_RE = /[\u0000-\u001f]+/g;\nclass A {\n${COMMENT_3484}  m() {}\n}\n`],
    ['NUL after the comment', `class A {\n${COMMENT_3484}  m() {}\n}\n${'x=1;\n'.repeat(200000)}var R = /[\u0000-\u001f]+/g;\n`],
  ]) {
    const dir = shippedExtension({'dist/extension.js': body});
    try {
      const r = check(...shippedRoots(dir));
      assert.equal(r.status, 1, `${label}: ${r.stdout}`);
      assert.match(r.stdout, /dist\/extension\.js/, label);
    } finally { fs.rmSync(dir, {recursive: true, force: true}); }
  }
  // A real binary (not a text extension) stays skipped, as before (.node addons, tunnel executable).
  const dir = shippedExtension({'dist/addon.node': Buffer.from('\u0000\u0001ELF codium linker string\u0000')});
  try { assert.equal(check(...shippedRoots(dir)).status, 0); } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('negative controls: "VSCodium" in the webview bundle or the extension manifest fails', () => {
  for (const [rel, body] of [
    ['webview-ui/dist/assets/index-abc.js', 'const t="Welcome to VSCodium";'],
    ['package.json', JSON.stringify({displayName: 'Codium Chat'})],
  ]) {
    const dir = shippedExtension({[rel]: body});
    try {
      const r = check(...shippedRoots(dir));
      assert.equal(r.status, 1, `${rel}: ${r.stdout}`);
      assert.match(r.stdout, new RegExp(rel.replace(/[.]/g, '\\.')));
    } finally { fs.rmSync(dir, {recursive: true, force: true}); }
  }
});

test('legal attribution, excluded paths and benign contexts pass (positive controls, same rule as build-mac)', () => {
  const dir = shippedExtension({
    'dist/THIRD-PARTY-NOTICES.txt': 'Portions from VSCodium (MIT).',
    'dist/LICENSE': 'VSCodium',
    'dist/vendor/node_modules/x/index.js': 'detect("vscodium")',
    'webview-ui/dist/node_modules/y.js': 'codium',
    'dist/a.js': '//# sourceMappingURL=https://github.com/VSCodium/sourcemaps/x.map',
    'dist/b.js': 'require("@vscodium/policy-watcher")',
    'dist/c.js': '{"author":{"name":"VSCodium"}}',
    'dist/d.js': 'i("VSCodium",this.productName)',
    'media/upstream.json': '{"author":"VSCodium"}',
  });
  try {
    const r = check('--exclude-file', path.join(dir, 'media/upstream.json'), ...shippedRoots(dir));
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const unexcluded = check(...shippedRoots(dir));
    assert.equal(unexcluded.status, 1, '--exclude-file is what lets media/upstream.json through');
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('the #356 reload toast warns but does not fail; a usage error is exit 2', () => {
  const dir = shippedExtension({'dist/toast.js': 'msg("Please reload VSCodium to enable this extension.")'});
  try {
    const r = check(...shippedRoots(dir));
    assert.equal(r.status, 0, r.stdout);
    assert.match(r.stdout, /Known reload-toast leak/);
    assert.equal(check().status, 2);
    assert.equal(check(path.join(dir, 'missing')).status, 2);
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

// build-mac runs verify-branding.sh; its check 5 must be this script, and its last lines must name what failed.
function syntheticApp(dir, extJs) {
  const app = path.join(dir, 'HypeProof Studio.app');
  const ext = path.join(app, 'Contents/Resources/app/extensions/hypeproof-chat');
  fs.mkdirSync(path.join(ext, 'dist'), {recursive: true});
  fs.writeFileSync(path.join(ext, 'dist/extension.js'), extJs);
  fs.writeFileSync(path.join(ext, 'package.json'), JSON.stringify({version: '1.0.0'}));
  fs.writeFileSync(path.join(app, 'Contents/Resources/app/package.json'), '{"author":"VSCodium"}');
  return app;
}
const verify = (app, env = {}) => {
  const r = spawnSync('bash', [VERIFY, app], {encoding: 'utf8', env: {...process.env, HOME: path.dirname(app), GITHUB_ACTIONS: '', ...env}});
  return {...r, out: (r.stdout + r.stderr).replace(/\x1b\[[0-9;]*m/g, '')};
};

test('verify-branding.sh check 5 runs the shared script on the app (red with the #3484 comment, green without)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hps-verify-'));
  try {
    const red = verify(syntheticApp(path.join(dir, 'red'), `class A {\n${COMMENT_3484}  m() {}\n}\n`));
    assert.match(red.out, /✗ Residual 'codium' found/);
    assert.match(red.out, /pinned vscodium-base/);
    const green = verify(syntheticApp(path.join(dir, 'green'), 'class A {\n  /** pinned fork base */\n  m() {}\n}\n'));
    assert.match(green.out, /✓ No residual branding in Resources\//, 'Resources/app/package.json stays excluded');
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('verify-branding.sh ends with the failed items, and one ::error annotation on Actions', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hps-verify-'));
  try {
    const app = syntheticApp(dir, `class A {\n${COMMENT_3484}  m() {}\n}\n`);
    const r = verify(app, {GITHUB_ACTIONS: 'true'});
    assert.equal(r.status, 1);
    const tail = r.out.slice(r.out.lastIndexOf('Result:'));
    assert.match(tail, /verify-branding FAILED items:/);
    assert.match(tail, /  - Residual 'codium' found/);
    assert.match(tail, /  - product\.json not found inside \.app/);
    assert.match(tail, /::error title=verify-branding\.sh failed \(\d+ item\(s\)\)::.*Residual 'codium' found/);
    assert.doesNotMatch(verify(app).out, /::error/, 'no annotation outside Actions');
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('studio-pr-ci runs the shared script on the bundled extension and webview', () => {
  const wf = fs.readFileSync(path.join(ROOT, '.github/workflows/pr-ci.yml'), 'utf8');
  const job = wf.slice(wf.indexOf('extension-branding:'), wf.indexOf('\n  extension-test-shard:'));
  assert.match(job, /name: extension \/ shipped branding/);
  assert.match(job, /npm run build:extension/);
  assert.match(job, /working-directory: extensions\/hypeproof-chat\/webview-ui\n\s+run: npm run build/);
  assert.match(job, /bash scripts\/check-residual-branding\.sh/);
  for (const p of ['package.json', 'dist', 'media', 'webview-ui/dist']) {
    assert.ok(job.includes(`extensions/hypeproof-chat/${p}`), `scans ${p}`);
  }
  assert.match(job, /node --test scripts\/test\/residual-branding\.test\.mjs/);
});

test('evaluate every occurrence, even next to a permitted one in minified JS', () => {
  const allowed = ['@vscodium/policy', 'Please reload VSCodium to enable',
    'github.com/VSCodium/sourcemaps/x', '"author":{"name":"VSCodium"}', 'i("VSCodium",this.productName)'];
  for (const part of allowed) {
    for (const line of [part + ';say("Codium")', 'say("codium");' + part]) {
      const dir = shippedExtension({'dist/test.js': line});
      try {
        const r = check(...shippedRoots(dir));
        assert.equal(r.status, 1, JSON.stringify({line, output: r.stdout, err: r.stderr}));
        assert.match(r.stdout, /test\.js/);
      } finally { fs.rmSync(dir, {recursive:true,force:true}); }
    }
  }
});

test('newlines in filenames do not hide a leak or inject another diagnostic', () => {
  const dir = shippedExtension({'dist/line\nbreak.js': 'Say VSCodium'});
  try {
    const r = check(...shippedRoots(dir));
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stdout, /line\\nbreak.js/);
    assert.doesNotMatch(r.stdout, /line\nbreak.js/);
  } finally { fs.rmSync(dir, {recursive:true,force:true}); }
});

test('scan across a read boundary, preserve raw NUL text and report each path once', () => {
  const dir = shippedExtension({
    'dist/one.js': 'x'.repeat(65533)+'VSCodium\x00',
    'dist/two.js': 'x'.repeat(65529)+'@vscodium/pkg',
    'dist/three.js': 'x'.repeat(65536-64-2)+'CoDiUm',
    'dist/vendor/ignored.js': 'VSCodium',
    'dist/notice.txt': 'VSCodium',
    'dist/policies/ignored.js': 'VSCodium',
  });
  try {
    const r = check(...shippedRoots(dir), path.join(dir,'dist'));
    assert.equal(r.status, 1, r.stderr);
    const list = r.stdout.split("Residual 'codium' found in:").pop();
    assert.equal(list.trim().split('\n').length, 2);
    assert.match(list,/one\.js/);
    assert.match(list,/three\.js/);
    assert.doesNotMatch(r.stdout,/ignored|two\.js|notice/);
  } finally { fs.rmSync(dir, {recursive:true,force:true}); }
});

test('skip a stale or linked release helper, but never repeat a rejected check', {skip:process.platform==='win32'}, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hps-brand-route-'));
  try {
    const crate = path.join(dir,'studio-build-health');
    const exe = path.join(crate,'target/release/studio-build-health');
    const entry = path.join(dir,'check-residual-branding.sh');
    fs.mkdirSync(path.dirname(exe),{recursive:true});
    fs.mkdirSync(path.join(crate,'src'));
    fs.copyFileSync(CHECK,entry);
    for (const rel of ['branding.json','branding.mjs','src/main.rs','src/branding.rs','Cargo.toml','Cargo.lock']) {
      fs.copyFileSync(path.join(ROOT,'scripts/studio-build-health',rel),path.join(crate,rel));
    }
    const file = path.join(dir,'input.js');
    fs.writeFileSync(file,'Open Codium');
    const run = () => spawnSync('bash',[entry,file],{encoding:'utf8'});
    assert.equal(run().status,1);
    const stub = path.join(dir,'stub');
    fs.writeFileSync(stub,'#!/bin/sh\n[ "$1" = branding ] && exit 2\nexit 3\n',{mode:0o755});
    const fresh = new Date(Date.now()+5000);
    fs.utimesSync(stub,fresh,fresh);
    fs.symlinkSync(stub,exe);
    assert.equal(run().status,1);
    fs.unlinkSync(exe);
    fs.renameSync(stub,exe);
    assert.equal(run().status,2);
    fs.utimesSync(exe,new Date(1000),new Date(1000));
    assert.equal(run().status,1);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

// The Mac app icon: up to v2026.1228.0 its large images were JPEG 2000, and recent macOS showed an empty icon.
const ICNS = path.join(ROOT, 'assets/brand/hp-studio-app.icns');
const checkIcon = file => spawnSync('python3', [path.join(ROOT, 'scripts/check-icns.py'), file], {encoding: 'utf8'});

test('the app icon holds all ten sizes; one missing, in JPEG 2000 or cut off is named', () => {
  assert.equal(checkIcon(ICNS).status, 0, checkIcon(ICNS).stdout);
  const good = fs.readFileSync(ICNS), at = good.indexOf('ic08'), size = good.readUInt32BE(at + 4);
  const without = Buffer.concat([good.subarray(0, at), good.subarray(at + size)]);
  without.writeUInt32BE(without.length, 4);
  const jpeg = Buffer.from(good);
  Buffer.from([0, 0, 0, 0x0c, 0x6a, 0x50, 0x20, 0x20]).copy(jpeg, at + 8);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hps-icon-'));
  try {
    for (const [data, words] of [[without, /ic08 \(256 px\) is missing/], [jpeg, /ic08 \(256 px\) is not a PNG/], [good.subarray(0, 900), /not a complete icon file/]]) {
      const file = path.join(dir, 'a.icns');
      fs.writeFileSync(file, data);
      const run = checkIcon(file);
      assert.equal(run.status, 1);
      assert.match(run.stdout, words);
    }
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('verify-branding.sh refuses an app with another icon or none; the build installs this one', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hps-icon-app-'));
  try {
    const app = path.join(dir, 'HypeProof Studio.app'), res = path.join(app, 'Contents/Resources');
    fs.mkdirSync(res, {recursive: true});
    const verify = () => spawnSync('bash', [VERIFY, app], {encoding: 'utf8', env: {...process.env, HOME: dir}}).stdout;
    const plist = icon => fs.writeFileSync(path.join(app, 'Contents/Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>CFBundleName</key><string>HypeProof Studio</string>${icon === undefined ? '' : `<key>CFBundleIconFile</key><string>${icon}</string>`}</dict></plist>`);
    assert.match(verify(), /✗.* App icon unknown/, 'no Info.plist');
    plist(undefined);
    assert.match(verify(), /✗.* App icon unknown/, 'no CFBundleIconFile');
    plist('HypeProof Studio.icns');
    assert.match(verify(), /✗.* App icon file missing: Contents\/Resources\/HypeProof Studio\.icns/);
    fs.copyFileSync(ICNS, path.join(res, 'HypeProof Studio.icns'));
    assert.match(verify(), /✓.* App icon is assets\/brand\/hp-studio-app\.icns/);
    assert.match(verify(), /✓.* App icon: all ten sizes/);
    fs.writeFileSync(path.join(res, 'HypeProof Studio.icns'), 'icns');
    assert.match(verify(), /✗.* App icon is not assets/);
    assert.match(verify(), /✗.* App icon cannot be shown by macOS/);
    // A real app has an icon for each file type beside its own. Only the one Info.plist names counts.
    const types = ['bat', 'c', 'Code', 'config', 'default', 'go', 'html', 'java', 'javascript', 'json', 'python', 'shell', 'typescript', 'yaml'];
    const typeIcons = data => types.forEach(name => fs.writeFileSync(path.join(res, `${name}.icns`), data));
    typeIcons(fs.readFileSync(ICNS));
    assert.match(verify(), /✗.* App icon is not assets/, 'the right icon in the type files does not excuse a wrong app icon');
    fs.rmSync(path.join(res, 'HypeProof Studio.icns'));
    assert.match(verify(), /✗.* App icon file missing/, 'a type icon never stands in for a missing app icon');
    typeIcons('icns');
    fs.copyFileSync(ICNS, path.join(res, 'HypeProof Studio.icns'));
    for (const name of ['HypeProof Studio.icns', 'HypeProof Studio']) {
      plist(name);
      assert.match(verify(), /✓.* App icon is assets\/brand\/hp-studio-app\.icns/, name);
      assert.doesNotMatch(verify(), /✗.* App icon/, name);
    }
    // The real installer, in a copy of the folders it needs.
    for (const rel of ['scripts/install-brand-assets.sh', 'scripts/check-icns.py', 'assets/brand']) fs.cpSync(path.join(ROOT, rel), path.join(dir, 'repo', rel), {recursive: true});
    for (const rel of ['icons/stable', 'src/stable/resources/darwin']) fs.mkdirSync(path.join(dir, 'repo/vscodium-base', rel), {recursive: true});
    const install = spawnSync('bash', [path.join(dir, 'repo/scripts/install-brand-assets.sh')], {encoding: 'utf8'});
    assert.equal(install.status, 0, install.stderr);
    assert.ok(fs.readFileSync(path.join(dir, 'repo/vscodium-base/src/stable/resources/darwin/code.icns')).equals(fs.readFileSync(ICNS)));
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});
