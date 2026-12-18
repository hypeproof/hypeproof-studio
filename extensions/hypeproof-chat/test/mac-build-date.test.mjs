// Offline packaging integration: execute the real release/repack entry point.
// Only the clock and macOS-only PlistBuddy are simulated; jq, branding,
// privacy descriptions and Korean shell installation run normally.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const upstreamDate = '2026-04-15T00:00:00Z';
const commit = '0123456789abcdef0123456789abcdef01234567';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(root, 'extensions/hypeproof-chat/test/.mac-build-date-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const app = path.join(dir, 'Fixture.app');
  const resources = path.join(app, 'Contents/Resources/app');
  const media = path.join(resources, 'out/media');
  fs.mkdirSync(media, { recursive: true });
  for (const variant of ['dark', 'light', 'hcDark', 'hcLight']) {
    fs.writeFileSync(path.join(media, `letterpress-${variant}.svg`), '<svg/>');
  }
  const shell = JSON.parse(fs.readFileSync(path.join(root, 'scripts/patches/core/korean/shell-fixture.json'), 'utf8'));
  fs.writeFileSync(path.join(resources, 'out/nls.keys.json'), JSON.stringify(shell.keys));
  fs.writeFileSync(path.join(resources, 'out/nls.messages.json'), JSON.stringify(shell.messages));
  fs.writeFileSync(path.join(app, 'Contents/Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>CFBundleShortVersionString</key><string>1.116.0</string>
<key>CFBundleVersion</key><string>1.116.06953</string></dict></plist>`);
  const productFile = path.join(resources, 'product.json');
  const initial = {
    version: '1.116.0', date: upstreamDate, commit: 'a'.repeat(40),
    nameLong: 'HypeProof Studio', checksums: { 'out/vs/fixture.js': 'fixture-checksum' },
    releaseNotesUrl: 'https://example.invalid/upstream-notes',
  };
  fs.writeFileSync(productFile, JSON.stringify(initial));
  const bashEnv = path.join(dir, 'simulator.bash');
  fs.writeFileSync(bashEnv, `
# Override only jq's clock builtin, retaining the real filters and UTC formatter.
jq() {
  local args=()
  while [[ "$1" == --arg || "$1" == --argjson ]]; do
    args+=("$1" "$2" "$3")
    shift 3
  done
  command jq "\${args[@]}" 'def now: env.STUDIO_TEST_EPOCH | tonumber; '"$1" "\${@:2}"
}
/usr/libexec/PlistBuddy() {
  python3 - "$@" <<'PLIST'
import plistlib, sys
assert sys.argv[1] == '-c'
command, key, value = sys.argv[2].split(' ', 2)
assert command == 'Set' and key == ':CFBundleShortVersionString'
with open(sys.argv[3], 'rb') as f:
    data = plistlib.load(f)
data[key[1:]] = value
with open(sys.argv[3], 'wb') as f:
    plistlib.dump(data, f)
PLIST
}
`);
  return {
    read: () => JSON.parse(fs.readFileSync(productFile, 'utf8')),
    run(clock, sourceCommit, timezone = 'UTC') {
      const env = { ...process.env, BASH_ENV: bashEnv, TMPDIR: dir,
        HPS_VERSION: 'v2026.1029.0', TZ: timezone,
        STUDIO_TEST_EPOCH: String(Date.parse(clock) / 1000) };
      delete env.BUILD_SOURCEVERSION;
      if (sourceCommit !== undefined) env.BUILD_SOURCEVERSION = sourceCommit;
      const result = spawnSync('bash', ['scripts/stamp-mac-app.sh', app], {
        cwd: root, env, encoding: 'utf8', timeout: 30_000,
      });
      assert.equal(result.status, 0, `${result.error ?? ''}\n${result.stdout}\n${result.stderr}`);
      const product = this.read();
      assert.deepEqual(product.checksums, initial.checksums);
      assert.equal(product.nameLong, initial.nameLong);
      assert.equal(product.releaseNotesUrl, undefined);
      assert.equal(fs.statSync(productFile).mode & 0o777, 0o644);
      assert.ok(fs.existsSync(path.join(resources, 'out/nls.messages.ko.json')));
      return product;
    },
  };
}

function assertBuildDate(product, expected) {
  assert.match(product.date, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/, 'UTC ISO 8601');
  assert.equal(Date.parse(product.date), Date.parse(expected));
  assert.notEqual(product.date, upstreamDate, 'the upstream date must not remain the About date');
}

test('test_tc_1066_full_build_replaces_upstream_date_with_studio_build_time', t => {
  const bundle = fixture(t);
  assert.equal(bundle.read().date, '2026-04-15T00:00:00Z');
  const product = bundle.run('2026-10-29T12:00:00Z', commit);
  assertBuildDate(product, '2026-10-29T12:00:00Z');
  assert.equal(product.commit, commit);
});

test('test_tc_1067_repack_without_source_commit_stamps_utc_across_seoul_midnight', t => {
  const bundle = fixture(t);
  assert.equal(bundle.read().date, '2026-04-15T00:00:00Z');
  const product = bundle.run('2026-10-30T00:30:00+09:00', undefined, 'Asia/Seoul');
  assertBuildDate(product, '2026-10-29T15:30:00Z');
  assert.equal(product.commit, 'a'.repeat(40), 'repack retains the existing commit');
});

test('test_tc_1068_same_product_has_studio_version_and_build_date', t => {
  const bundle = fixture(t);
  assert.equal(bundle.read().version, '1.116.0');
  assert.equal(bundle.read().date, '2026-04-15T00:00:00Z');
  const product = bundle.run('2026-10-29T12:00:00Z');
  assert.equal(product.version, '2026.1029.0');
  assertBuildDate(product, '2026-10-29T12:00:00Z');
  // Existing-data/retry control: re-stamping the same bundle must use the new clock.
  const restamped = bundle.run('2026-11-01T01:02:03Z');
  assert.equal(restamped.version, '2026.1029.0');
  assertBuildDate(restamped, '2026-11-01T01:02:03Z');
});
