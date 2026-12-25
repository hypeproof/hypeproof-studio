// Terminal integration coverage for REQ-1085..1089. No installed app is changed.
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const doctor = path.resolve(here, '../../../scripts/hps-doctor.sh');
const defaultApp = '/Applications/HypeProof Studio.app/Contents/Resources/app';
const names = ['html-language-features', 'json-language-features', 'markdown-language-features'];
const quote = (s) => `'${s.replaceAll("'", "'\\''")}'`;
const python = spawnSync('sh', ['-c', 'command -v python3'], { encoding: 'utf8' }).stdout.trim();
assert.ok(python, 'These terminal integration tests require Python 3, like the dependency manifest');

function fixture(t) {
  // Keep all temporary files inside the worktree, including the doctor's mktemp.
  const root = mkdtempSync(path.join(here, '.doctor-language-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = path.join(root, 'bin');
  mkdirSync(bin);
  const write = (p, data) => {
    mkdirSync(path.dirname(p), { recursive: true });
    writeFileSync(p, typeof data === 'string' ? data : JSON.stringify(data));
  };
  const executable = (name, body) => writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  executable('uname', 'printf "%s\\n" "${DOCTOR_TEST_OS:-Linux}"');
  executable('gh', 'exit 1'); // Never consult the developer's login.
  const manifest = path.join(root, 'dependencies.yaml');
  const healthyManifest = 'tools:\n  - id: git\n    tier: required\n    min_version: "1.0.0"\n    check: "git --version"\n    install:\n      brew: git\n      winget: Git.Git\n    platforms: [macos, linux, windows]\n';
  write(manifest, healthyManifest);
  const sdk = path.join(root, 'config/HypeProof-Studio/sdk/1.0.0/claude');
  write(sdk, 'synthetic-sdk');
  write(`${sdk}.verified.json`, { sdkVersion: '1.0.0', size: 13, tarballSha512: 'sha512-synthetic' });
  const app = path.join(root, 'Studio App/resources/app');
  const product = (version, target = app) => write(path.join(target, 'product.json'), { version });
  const pkg = (name, range, target = app) => write(path.join(target, 'extensions', name, 'package.json'), {
    publisher: 'vscode', name, engines: { vscode: range },
  });
  const populate = (version, ranges = ['^1.91.0', '^1.91.0', '^1.67.0'], target = app) => {
    product(version, target);
    names.forEach((name, i) => pkg(name, ranges[i], target));
  };
  populate('1.91.0');
  const env = {
    ...process.env, PATH: `${bin}:${process.env.PATH}`, TMPDIR: root,
    XDG_CONFIG_HOME: path.join(root, 'config'), XDG_DATA_HOME: path.join(root, 'data'),
    HPS_STUDIO_APP_PATH: app, HPS_SKIP_STUDIO: '0', HPS_CHECK_PIP: '0', HPS_DEBUG: '0',
  };
  const run = (args = [], overrides = {}) => {
    const result = spawnSync(doctor, ['--manifest', manifest, ...args], {
      env: { ...env, ...overrides }, encoding: 'utf8', timeout: 20_000,
    });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    return { status: result.status, output: result.stdout + result.stderr };
  };
  return { root, app, manifest, healthyManifest, write, executable, product, pkg, populate, run };
}

function verdict(result, status) {
  assert.equal(result.status, status, result.output);
}
function extensionLine(result, name, status) {
  const line = result.output.split('\n').find((line) => line.includes(`vscode.${name}:`));
  assert.ok(line, `Missing extension diagnostic for ${name}:\n${result.output}`);
  assert.match(line, status === 'ok' ? /\bok\s/ : /\bFAIL\s/);
  return line;
}
function compatible(result) {
  verdict(result, 0);
  for (const name of names) assert.match(extensionLine(result, name, 'ok'), /호환/);
}

// TC-1113 is proved by the actual CLI output, not a helper or source match.
test('test_tc_1113_reports_each_builtin_version_mismatch', (t) => {
  const f = fixture(t);
  const ranges = ['^1.77.0', '^1.91.0', '^1.67.0'];
  f.populate('0.1.27', ranges);
  const before = readFileSync(path.join(f.app, 'product.json'), 'utf8');
  const result = f.run();
  verdict(result, 1);
  names.forEach((name, i) => {
    const line = extensionLine(result, name, 'fail');
    assert.ok(line.includes('0.1.27') && line.includes(ranges[i]), line);
    assert.match(line, /버전 불일치/);
    assert.match(line, /VS Code.*(범위|버전)/);
    assert.match(line, /활성화/);
  });
  assert.equal(readFileSync(path.join(f.app, 'product.json'), 'utf8'), before);
});

test('test_tc_1114_excludes_caret_upper_bound_and_obeys_semver_ranges', (t) => {
  const f = fixture(t);
  f.populate('2.0.0', names.map(() => '^1.91.0'));
  const result = f.run();
  verdict(result, 1);
  for (const name of names) {
    const line = extensionLine(result, name, 'fail');
    assert.ok(line.includes('2.0.0') && line.includes('^1.91.0'), line);
    assert.match(line, /버전 불일치/);
  }
  // General SemVer ranges must not degrade to a minimum-only comparison.
  for (const [version, range, expected] of [
    ['0.2.9', '^0.2.3', 0], ['0.3.0', '^0.2.3', 1],
    ['0.0.4', '^0.0.3', 1], ['1.91.9', '~1.91.0', 0], ['1.92.0', '~1.91.0', 1],
    ['1.91.0', '>=1.90.0 <2.0.0', 0], ['2.0.0', '>=1.90.0 <2.0.0', 1],
    ['2.0.0', '^1.91.0 || ^2.0.0', 0], ['1.92.0', '1.91.x', 1],
    ['1.91.0', '1.90.0 - 1.91.0', 0], ['1.91.1', '1.90.0 - 1.91.0', 1],
    ['1.91.0-insider', '^1.91.0', 1], ['1.91.0+build.1', '^1.91.0', 0],
    ['1.91.0-beta.2', '>=1.91.0-beta.1 <2.0.0', 0], ['1.92.0-beta.2', '>=1.91.0-beta.1 <2.0.0', 1],
  ]) {
    f.populate(version, names.map(() => range));
    const checked = f.run();
    verdict(checked, expected);
    for (const name of names) extensionLine(checked, name, expected ? 'fail' : 'ok');
  }
});

test('test_tc_1115_aggregates_one_extension_failure_and_rechecks_after_repair', (t) => {
  const f = fixture(t);
  f.pkg(names[0], '^1.92.0');
  const result = f.run();
  verdict(result, 1);
  assert.match(extensionLine(result, names[0], 'fail'), /버전 불일치/);
  for (const name of names.slice(1)) extensionLine(result, name, 'ok');
  assert.match(result.output, /1 hard failure/);
  f.pkg(names[0], '^1.91.0');
  compatible(f.run());
  // Healthy languages cannot erase an existing required tool failure.
  f.write(f.manifest, f.healthyManifest.replace('"1.0.0"', '"99999.0.0"'));
  const failedTool = f.run();
  verdict(failedTool, 1);
  assert.match(failedTool.output, /FAIL\s+git:.*below/);
  for (const name of names) extensionLine(failedTool, name, 'ok');
  f.write(f.manifest, f.healthyManifest);
  compatible(f.run());
});

test('test_tc_1116_accepts_exact_lower_bounds_with_other_required_checks_passing', (t) => {
  const f = fixture(t);
  f.populate('1.91.0', names.map(() => '^1.91.0'));
  const result = f.run();
  compatible(result);
  assert.doesNotMatch(result.output, /FAIL/);
  for (const name of names) {
    const line = extensionLine(result, name, 'ok');
    assert.ok(line.includes('1.91.0') && line.includes('^1.91.0'), line);
  }
});

test('test_tc_1117_reports_unreadable_metadata_paths_and_reasons_then_retries', (t) => {
  const f = fixture(t);
  for (const relative of ['product.json', ...names.map((name) => `extensions/${name}/package.json`)]) {
    const target = path.join(f.app, relative);
    const isProduct = relative === 'product.json';
    for (const [contents, reason] of [
      [null, /없/], ['{broken', /JSON/], ['{}', isProduct ? /version/ : /engines.vscode/],
      [JSON.stringify(isProduct ? { version: 191 } : { engines: { vscode: 191 } }), /문자열/],
      [JSON.stringify(isProduct ? { version: '1.91' } : { engines: { vscode: '^not-a-version' } }), /SemVer/],
      [JSON.stringify(isProduct ? { version: '' } : { engines: { vscode: '' } }), /비어|빈/],
    ]) {
      f.populate('1.91.0');
      if (contents === null) rmSync(target); else f.write(target, contents);
      const result = f.run();
      verdict(result, 1);
      const line = result.output.split('\n').find((line) => line.includes(target) && /검사 불가/.test(line));
      assert.ok(line, result.output);
      assert.match(line, /FAIL/);
      assert.match(line, reason);
      if (!isProduct) {
        const damaged = path.basename(path.dirname(target));
        extensionLine(result, damaged, 'fail');
        for (const name of names.filter((name) => name !== damaged)) extensionLine(result, name, 'ok');
      }
      f.populate('1.91.0');
      compatible(f.run());
    }
  }
});

test('test_tc_1118_no_studio_flag_skips_missing_app', (t) => {
  const f = fixture(t);
  const result = f.run(['--no-studio'], { HPS_STUDIO_APP_PATH: path.join(f.root, 'missing app') });
  verdict(result, 0);
  assert.doesNotMatch(result.output, /vscode\.(html|json|markdown)-language-features|검사 불가|FAIL/);
});

test('test_tc_1119_skip_studio_environment_skips_missing_app', (t) => {
  const f = fixture(t);
  const result = f.run([], { HPS_SKIP_STUDIO: '1', HPS_STUDIO_APP_PATH: path.join(f.root, 'missing app') });
  verdict(result, 0);
  assert.doesNotMatch(result.output, /vscode\.(html|json|markdown)-language-features|검사 불가|FAIL/);
});

test('test_tc_1120_explicit_app_with_spaces_overrides_healthy_macos_default', (t) => {
  const f = fixture(t);
  const defaultFixture = path.join(f.root, 'default-app');
  f.populate('1.91.0', undefined, defaultFixture);
  // Virtualize only /Applications metadata reads; execute the real CLI and
  // Python implementation. Never install or alter an app on the test host.
  const redirect = `import builtins, os, sys
original_open = builtins.open
def fixture_open(file, *args, **kwargs):
    if isinstance(file, str) and file.startswith(${JSON.stringify(defaultApp + '/')}):
        file = os.environ['DOCTOR_TEST_DEFAULT_APP'] + file[${defaultApp.length}:]
    return original_open(file, *args, **kwargs)
builtins.open = fixture_open
sys.argv = sys.argv[1:]
exec(compile(sys.stdin.read(), '<doctor>', 'exec'))`;
  f.executable('python3', `if [ "$1" = --version ]; then exec ${quote(python)} --version; fi\nexec ${quote(python)} -c ${quote(redirect)} "$@"`);
  const platform = { DOCTOR_TEST_OS: 'Darwin', DOCTOR_TEST_DEFAULT_APP: defaultFixture };
  const defaultResult = f.run([], { ...platform, HPS_STUDIO_APP_PATH: '' });
  compatible(defaultResult);
  assert.ok(defaultResult.output.includes(defaultApp), defaultResult.output);
  f.product('0.1.27');
  const selected = f.run([], platform);
  verdict(selected, 1);
  assert.ok(selected.output.includes(f.app), selected.output);
  for (const name of names) {
    const line = extensionLine(selected, name, 'fail');
    assert.ok(line.includes('0.1.27'), line);
  }
  f.product('1.91.0');
  compatible(f.run([], platform));
});
