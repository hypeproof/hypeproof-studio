"""The CI Android SDK install retries once after a truncated or corrupt download, and only then.

The tests run the real scripts/ci/sdk-install-retry.sh against a stand-in sdkmanager. The stand-in replays the
real output of run 49865308430 attempt 2 (fixtures/sdk-install-retry) for a corrupt download, leaves partial
state where sdkmanager keeps it, and records whether that state was still there when it was called again.
A stand-in tee covers an output copy that fails. The last test reads every workflow's push paths filter.
"""
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import textwrap
import unittest

NATIVE = Path(__file__).resolve().parents[1]
ROOT = NATIVE.parents[1]
SCRIPT_PATH = 'apps/studio-native/scripts/ci/sdk-install-retry.sh'
SCRIPT = ROOT / SCRIPT_PATH
FIXTURES = Path(__file__).resolve().parent / 'fixtures/sdk-install-retry'
FIXTURE = FIXTURES / 'zipfile-49865308430-attempt-2.txt'
MIXED = FIXTURES / 'mixed-zipfile-and-disk-full.txt'
WORKFLOWS = ROOT / '.github/workflows'
WORKFLOW = WORKFLOWS / 'studio-native-mobile.yml'
PACKAGES = ['platform-tools', 'platforms;android-35', 'platforms;android-36', 'build-tools;35.0.0', 'emulator',
            'system-images;android-35;google_apis;x86_64']
PARTIAL = ('.temp', '.downloadIntermediates')

# Each call takes the next outcome from plan.txt and appends one line to calls.txt:
# "<partial state present at start: yes|no>\t<arguments>".
FAKE_SDKMANAGER = textwrap.dedent('''\
    #!/usr/bin/env python3
    import os, sys
    from pathlib import Path
    sdk = Path(os.environ['ANDROID_HOME']); state = Path(os.environ['FAKE_STATE'])
    calls = state / 'calls.txt'
    seen = calls.read_text().splitlines() if calls.exists() else []
    partial = 'yes' if any((sdk / name).exists() for name in ('.temp', '.downloadIntermediates')) else 'no'
    with calls.open('a') as handle:
        handle.write(partial + '\\t' + ' '.join(sys.argv[1:]) + '\\n')
    plan = (state / 'plan.txt').read_text().split()
    outcome = plan[len(seen)] if len(seen) < len(plan) else 'unplanned'
    if outcome in ('corrupt', 'mixed', 'trace'):
        fixture = os.environ['FAKE_MIXED'] if outcome == 'mixed' else os.environ['FAKE_FIXTURE']
        sys.stdout.write(Path(fixture).read_text())
        if outcome == 'trace':
            print('java.io.IOException: Stream closed')
        operation = sdk / '.temp' / 'PackageOperation01'
        operation.mkdir(parents=True, exist_ok=True)
        (operation / '.installData').write_text('Path=system-images;android-35;google_apis;x86_64\\n')
        (sdk / '.downloadIntermediates').mkdir(exist_ok=True)
        (sdk / '.downloadIntermediates' / 'x86_64-35_r09.zip').write_bytes(b'PK\\x03\\x04truncated')
        sys.exit(1)
    if outcome == 'missing':
        print("Warning: Failed to find package 'system-images;android-35;google_apis;x86_64'")
        sys.exit(3)
    if outcome == 'ok':
        image = sdk / 'system-images' / 'android-35' / 'google_apis' / 'x86_64'
        image.mkdir(parents=True, exist_ok=True)
        (image / 'package.xml').write_text('<package/>\\n')
        print('[=======================================] 100% Unzipping... x86_64/system.img')
        sys.exit(0)
    print('fake sdkmanager: no outcome planned for call', len(seen) + 1)
    sys.exit(97)
''')

# A tee that passes everything on and copies it whole, then reports a write error (for example a full disk).
FAILING_TEE = textwrap.dedent('''\
    #!/usr/bin/env python3
    import sys
    data = sys.stdin.read()
    sys.stdout.write(data)
    open(sys.argv[1], 'w').write(data)
    sys.stderr.write('tee: write error: No space left on device\\n')
    sys.exit(1)
''')


def executable(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    path.chmod(0o755)


class SdkInstallRetry(unittest.TestCase):
    def setUp(self):
        self.work = Path(tempfile.mkdtemp(prefix='sdk-install-'))
        self.addCleanup(shutil.rmtree, self.work, ignore_errors=True)
        self.sdk = self.work / 'sdk'
        self.state = self.work / 'state'
        self.state.mkdir()
        installed = self.sdk / 'platforms' / 'android-35'
        installed.mkdir(parents=True)
        (installed / 'package.xml').write_text('<package/>\n')
        self.fake = self.work / 'bin' / 'sdkmanager'
        executable(self.fake, FAKE_SDKMANAGER)

    def run_install(self, plan, packages=PACKAGES, failing_tee=False):
        (self.state / 'plan.txt').write_text('\n'.join(plan) + '\n')
        env = dict(os.environ, ANDROID_HOME=str(self.sdk), SDKMANAGER=str(self.fake), FAKE_STATE=str(self.state),
                   FAKE_FIXTURE=str(FIXTURE), FAKE_MIXED=str(MIXED), RUNNER_TEMP=str(self.work))
        if failing_tee:
            executable(self.work / 'tee-bin' / 'tee', FAILING_TEE)
            env['PATH'] = f"{self.work / 'tee-bin'}{os.pathsep}{env['PATH']}"
        result = subprocess.run(['bash', str(SCRIPT), *packages], env=env, capture_output=True, text=True, timeout=60)
        return result, result.stdout + result.stderr

    def calls(self):
        path = self.state / 'calls.txt'
        return [line.split('\t') for line in path.read_text().splitlines()] if path.exists() else []

    def assert_not_retried(self, output):
        self.assertEqual(len(self.calls()), 1, output)
        self.assertNotIn('::warning title=sdkmanager retry::', output)
        self.assertNotIn('sdkmanager retry: removing', output)

    def test_fixtures_are_the_real_corrupt_download_and_one_added_line(self):
        real = FIXTURE.read_text().splitlines()
        self.assertEqual(real[0], 'Loading package information...')
        self.assertIn('Warning: An error occurred while preparing SDK package Google APIs Intel x86_64 Atom System '
                      'Image: Error on ZipFile unknown archive.', real)
        mixed = MIXED.read_text().splitlines()
        self.assertEqual([line for line in mixed if line not in real],
                         ['Warning: An error occurred while preparing SDK package Android Emulator: No space left on device.'])
        self.assertEqual(len(mixed), len(real) + 1)

    def test_a_corrupt_download_is_retried_once_after_its_partial_download_is_removed(self):
        result, output = self.run_install(['corrupt', 'ok'])
        self.assertEqual(result.returncode, 0, output)
        arguments = ' '.join(['--install', *PACKAGES, '--channel=0'])
        self.assertEqual(self.calls(), [['no', arguments], ['no', arguments]])
        self.assertIn('Error on ZipFile unknown archive.', output)  # sdkmanager's own output stays in the log
        self.assertIn('::warning title=sdkmanager retry::Google APIs Intel x86_64 Atom System Image arrived truncated '
                      'or corrupt (Error on ZipFile); removing the partial download and retrying the install once', output)
        for name in PARTIAL:
            self.assertIn(f'sdkmanager retry: removing {self.sdk / name}\n', output)
            self.assertFalse((self.sdk / name).exists())
        self.assertIn('sdkmanager retry: the retry installed every package', output)
        self.assertTrue((self.sdk / 'platforms/android-35/package.xml').is_file())  # installed packages stay
        self.assertTrue((self.sdk / 'system-images/android-35/google_apis/x86_64/package.xml').is_file())
        self.assertEqual(list(self.work.glob('sdkmanager-install.*')), [])

    def test_red_control_a_second_corrupt_download_stays_red(self):
        result, output = self.run_install(['corrupt', 'corrupt'])
        self.assertEqual(result.returncode, 1, output)
        self.assertEqual([call[0] for call in self.calls()], ['no', 'no'])
        self.assertEqual(output.count('::warning title=sdkmanager retry::'), 1)
        self.assertIn('::error title=sdkmanager retry::the one retry of sdkmanager --install failed too (exit 1); '
                      'not retried again', output)
        self.assertNotIn('installed every package', output)

    def test_any_other_failure_is_not_retried_and_keeps_its_exit_status(self):
        (self.sdk / '.temp').mkdir()
        result, output = self.run_install(['missing', 'ok'])
        self.assertEqual(result.returncode, 3, output)
        self.assert_not_retried(output)
        self.assertIn('::error title=sdkmanager::sdkmanager --install failed (exit 3) without a download or archive '
                      'error; not retried', output)
        self.assertNotIn('::warning', output)
        self.assertTrue((self.sdk / '.temp').is_dir())  # nothing is removed without a retry

    def test_an_archive_error_next_to_another_failure_is_not_retried(self):
        result, output = self.run_install(['mixed', 'ok'])
        self.assertEqual(result.returncode, 1, output)
        self.assert_not_retried(output)
        self.assertIn('::error title=sdkmanager::sdkmanager --install failed (exit 1) with 1 other error line(s) next '
                      'to the archive error; not retried', output)
        self.assertTrue((self.sdk / '.temp').is_dir())

    def test_an_archive_error_next_to_an_exception_is_not_retried(self):
        result, output = self.run_install(['trace', 'ok'])
        self.assertEqual(result.returncode, 1, output)
        self.assert_not_retried(output)
        self.assertIn('with 1 other error line(s) next to the archive error; not retried', output)

    def test_sdkmanagers_own_status_survives_a_failed_output_copy(self):
        result, output = self.run_install(['missing'], failing_tee=True)
        self.assertEqual(result.returncode, 3, output)  # pipefail alone would report tee's 1
        self.assert_not_retried(output)
        self.assertIn("::warning title=sdkmanager::could not keep a copy of sdkmanager's output (tee exit 1)", output)
        self.assertIn('::error title=sdkmanager::sdkmanager --install failed (exit 3) and its output could not be '
                      'read back; not retried', output)

    def test_a_corrupt_download_is_not_retried_when_the_output_copy_failed(self):
        result, output = self.run_install(['corrupt', 'ok'], failing_tee=True)
        self.assertEqual(result.returncode, 1, output)
        self.assert_not_retried(output)
        self.assertIn('its output could not be read back; not retried', output)

    def test_a_success_stays_a_success_when_the_output_copy_failed(self):
        result, output = self.run_install(['ok'], failing_tee=True)
        self.assertEqual(result.returncode, 0, output)
        self.assertEqual(len(self.calls()), 1)
        self.assertIn("could not keep a copy of sdkmanager's output (tee exit 1)", output)
        self.assertNotIn('::error', output)

    def test_a_first_success_runs_sdkmanager_once(self):
        result, output = self.run_install(['ok'])
        self.assertEqual(result.returncode, 0, output)
        self.assertEqual(len(self.calls()), 1)
        self.assertNotIn('::warning', output)
        self.assertNotIn('::error', output)
        self.assertNotIn('sdkmanager retry', output)

    def test_only_package_names_are_accepted(self):
        for packages in ([], ['--channel=3'], ['emulator', '--uninstall'], ['../emulator'], ['emulator foo']):
            result, output = self.run_install(['ok'], packages)
            self.assertEqual(result.returncode, 2, (packages, output))
            self.assertIn('usage: sdk-install-retry.sh', output)
        self.assertEqual(self.calls(), [])

    def test_the_android_job_installs_through_the_script(self):
        text = WORKFLOW.read_text()
        match = re.search(r'\n      - name: Provision the existing Android 35 emulator recipe\n(.*?)(?=\n      - )', text, re.S)
        self.assertIsNotNone(match)
        step = match.group(1)
        self.assertNotRegex(step, r'sdkmanager"? --install')
        self.assertIn('--licenses', step)
        line = next(line for line in step.splitlines() if 'sdk-install-retry.sh' in line)
        self.assertEqual(line.split(), ['bash', SCRIPT_PATH, *(f"'{package}'" for package in PACKAGES)])
        self.assertEqual(text.count('sdk-install-retry.sh'), 1)

    def test_only_the_native_ci_and_a_read_only_check_watch_these_files_on_main(self):
        # A push to main that matches studio-android-play.yml uploads a signed AAB to Play, so a CI-only change
        # must match no workflow with a paths filter but the native CI. The edited workflow file also matches
        # repo-governance.yml (".github/**"), which only reads the repository (permissions: contents: read).
        files = [SCRIPT_PATH, 'apps/studio-native/tests/test_sdk_install_retry.py',
                 'apps/studio-native/tests/fixtures/sdk-install-retry/README.md',
                 'apps/studio-native/tests/fixtures/sdk-install-retry/zipfile-49865308430-attempt-2.txt',
                 'apps/studio-native/tests/fixtures/sdk-install-retry/mixed-zipfile-and-disk-full.txt',
                 'apps/studio-native/README.md']
        expected = {path: ['studio-native-mobile.yml'] for path in files}
        expected['.github/workflows/studio-native-mobile.yml'] = ['repo-governance.yml', 'studio-native-mobile.yml']
        filters = {path.name: push_filter(path.read_text()) for path in sorted(WORKFLOWS.glob('*.y*ml'))}
        on_main = {name: paths for name, (branches, paths) in filters.items()
                   if paths is not None and (branches is None or 'main' in branches or '**' in branches)}
        # Controls on the reader: the Play upload's filter (one-line list) and the old script path that matched
        # it; the native CI's filter (a list over five lines) to its last item; repo-governance (a block list).
        self.assertIn('apps/studio-native/scripts/android-*', on_main['studio-android-play.yml'])
        self.assertTrue(any(glob_match(pattern, 'apps/studio-native/scripts/android-sdk-install.sh')
                            for pattern in on_main['studio-android-play.yml']))
        native = on_main['studio-native-mobile.yml']
        self.assertEqual((native[0], native[-1]), ('apps/studio-native/**', 'config/release-platforms.json'))
        self.assertEqual(on_main['repo-governance.yml'], ['.github/**', 'SECURITY.md', 'CONTRIBUTING.md'])
        self.assertNotIn('studio-apple-testflight.yml', on_main)  # it runs on a push to the preview branch only
        self.assertIn('permissions:\n  contents: read\n', (WORKFLOWS / 'repo-governance.yml').read_text())
        watched = {path: sorted(name for name, paths in on_main.items() if any(glob_match(p, path) for p in paths))
                   for path in expected}
        self.assertEqual(watched, expected)

def push_filter(text):
    """(branches or None, paths or None) of a workflow's `on: push:`; flow lists (also over several lines) or
    block lists, no YAML library."""
    lines = text.splitlines()
    if 'on:' not in lines:
        return None, None
    event = key = None
    found, flow = {}, None
    for line in lines[lines.index('on:') + 1:]:
        if flow is not None:  # a flow list that continues on this line
            flow += ' ' + line.strip()
            if ']' in line:
                found[key], flow = flow_items(flow), None
            continue
        if line.strip() == '' or line.lstrip().startswith('#'):
            continue
        if not line.startswith(' '):
            break
        indent = len(line) - len(line.lstrip())
        stripped = line.strip()
        if indent == 2:
            event, key = stripped.rstrip(':').split(':')[0], None
        elif indent == 4 and event == 'push':
            key, _, value = stripped.partition(':')
            value = value.strip()
            if value.startswith('[') and ']' not in value:
                flow = value
            else:
                found[key] = flow_items(value) if value else []
        elif indent >= 6 and event == 'push' and key in found and stripped.startswith('- '):
            found[key].append(stripped[2:].strip().strip('\'"'))
    return found.get('branches'), found.get('paths')


def flow_items(value):
    return [item.strip().strip('\'"') for item in value.strip().strip('[]').split(',') if item.strip()]


def glob_match(pattern, path):
    if re.search(r'[?+\[\]!]', pattern):
        raise AssertionError(f'paths pattern {pattern!r} uses syntax this check does not read; extend glob_match')
    regex = re.sub(r'\\\*\\\*|\\\*', lambda m: '.*' if m.group(0) == r'\*\*' else '[^/]*', re.escape(pattern))
    return re.fullmatch(regex, path) is not None


if __name__ == '__main__':
    unittest.main()
