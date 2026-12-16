"""Nightly UI shards: one retry on a fresh simulator after a simulator infrastructure failure, never after a
test failure; and jobs that read the build's artifacts by the attempt that built them.

The fixtures under fixtures/ios-infra-retry are the real output of failed shards (README there). The tests
run the real ios-infra-retry.py and ios-infra-retry.sh (with a stand-in ios-verify.sh and xcrun), the real
`ios-sim-observe.py time`, the real ios-collect.sh, and the real nightly-failure-issue.py report.
"""
import copy
import fnmatch
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

NATIVE = Path(__file__).resolve().parents[1]
ROOT = NATIVE.parents[1]
FIXTURES = Path(__file__).resolve().parent / 'fixtures/ios-infra-retry'
sys.path.insert(0, str(Path(__file__).resolve().parent))
import test_ios_ui_shards as base  # noqa: E402  (shard fixtures; a module import adds no test classes here)
import test_ios_ui_sets as sets  # noqa: E402

SPEC = importlib.util.spec_from_file_location('ios_infra_retry', NATIVE / 'scripts/ios-infra-retry.py')
retry = importlib.util.module_from_spec(SPEC); SPEC.loader.exec_module(retry)
issue = sets.issue
NIGHTLY = ROOT / '.github/workflows/studio-native-mobile-nightly.yml'
GATE = ROOT / '.github/workflows/studio-native-mobile.yml'

RUNNER = 'runner-launch-49715168513-shard-3'
PAIR_BOOT = 'devicepair-boot-49715168513-shard-5'
PAIR_WARM = 'devicepair-warmup-probe-49635483285'
TIMEOUT = 'timeout-then-terminate-49715168513-shard-1'
ASSERTION = 'assertion-49696373911-shard-4'
UNKNOWN = 'coresimulator-405-48497776328-shard-2'
SLOW = 'TeamEntryUITests/testIntakeFailedSummarySaveKeepsExportAndBlocksPublication()'


def fixture(name):
    directory = FIXTURES / name
    log = (directory / 'shard-output.txt').read_text()
    documents = [directory / f'xcresult-{kind}.json' for kind in ('summary', 'tests')]
    if not all(path.is_file() for path in documents):
        return log, None, None
    return (log, *(json.loads(path.read_text()) for path in documents))


def steps(name):
    return [json.loads(line) for line in (FIXTURES / name / 'simulator-steps.jsonl').read_text().splitlines()]


def judge(log, summary=None, tests=None, *, rows=None, tool_exits=(0, 0)):
    return retry.classify(log, summary, tests, bundle=summary is not None or tests is not None, steps=rows, tool_exits=tool_exits)


def nodes(tests):
    found = []

    def walk(node):
        found.append(node)
        for child in node.get('children', []):
            walk(child)
    for node in tests['testNodes']:
        walk(node)
    return found


class RealShards(unittest.TestCase):
    """One fixture per signature, and the negative controls, from real failed shards."""

    def test_the_test_runner_that_did_not_launch_is_retried(self):
        result = judge(*fixture(RUNNER))
        self.assertEqual((result['retry'], result['signature']), (True, 'test-runner-launch'))
        self.assertIn('Mach error -308 - (ipc/mig) server died', result['reason'])

    def test_simctl_devicepair_crash_of_the_boot_step_is_retried(self):
        log, summary, _ = fixture(PAIR_BOOT)
        self.assertIsNone(summary, 'simctl crashed before xcodebuild: no result bundle')
        result = judge(log, rows=steps(PAIR_BOOT))
        self.assertEqual((result['retry'], result['signature']), (True, 'simctl-devicepair'))
        self.assertEqual(result['reason'], 'xcrun simctl bootstatus crashed (exit -6, devicePair) at boot; no test ran')

    def test_the_same_crash_after_the_boot_step_passed_is_not_retried(self):
        log, _, _ = fixture(PAIR_WARM)
        self.assertIn(retry.DEVICE_PAIR, log)
        result = judge(log, rows=steps(PAIR_WARM))
        self.assertEqual((result['retry'], result['signature']), (False, None))
        self.assertIn('(warm-up: xcrun simctl launch, exit -6) is not a failed simulator boot', result['reason'])

    def test_failed_to_terminate_after_a_test_over_its_time_allowance_is_not_retried(self):
        # The case filed as "Failed to terminate": the result bundle's only failure is the previous test's timeout.
        log, summary, tests = fixture(TIMEOUT)
        self.assertIn('Failed to terminate ai.hypeproof.studio.mobile', log)
        self.assertEqual([row['testIdentifierString'] for row in summary['testFailures']], [SLOW])
        result = judge(log, summary, tests)
        self.assertFalse(result['retry'])
        self.assertIn('Test exceeded execution time allowance of 3 minutes', result['reason'])

    def test_negative_controls_an_assertion_and_an_unknown_error_are_not_retried(self):
        result = judge(*fixture(ASSERTION))
        self.assertFalse(result['retry'])
        self.assertIn('XCTAssertTrue failed', result['reason'])
        log, summary, _ = fixture(UNKNOWN)
        self.assertIsNone(summary)
        self.assertIn('CoreSimulator.SimError, code=405', log)
        for rows in (None, steps(PAIR_WARM)[:2]):
            with self.subTest(rows=rows is not None):
                result = judge(log, rows=rows)
                self.assertEqual((result['retry'], result['signature']), (False, None))


class Controls(unittest.TestCase):
    """Each rule's conditions, one at a time: a near miss is not retried."""

    def assertNoRetry(self, log, summary=None, tests=None, *, bundle=None, rows=None, tool_exits=(0, 0)):
        result = retry.classify(log, summary, tests, bundle=(summary is not None or tests is not None) if bundle is None else bundle,
                                steps=rows, tool_exits=tool_exits)
        self.assertEqual((result['retry'], result['signature']), (False, None), result['reason'])
        return result

    def test_runner_launch_controls(self):
        log, summary, tests = fixture(RUNNER)
        ran = "Test Case '-[HPStudioUITests.ShardWarmUpUITests testWarmUpSystemKeyboardAndAccessibility]' passed (118.126 seconds).\n"
        self.assertNoRetry(log + ran, summary, tests)
        self.assertNoRetry(log, dict(summary, passedTests=1), tests)
        self.assertNoRetry(log, dict(summary, skippedTests=1), tests)
        # The bundle counts a failed test that its failure list does not describe.
        self.assertNoRetry(log, dict(summary, failedTests=2), tests)
        crashed = dict(summary['testFailures'][0], failureText='The test runner crashed while preparing to run tests')
        self.assertNoRetry(log, dict(summary, testFailures=[crashed]), tests)
        assertion = {'testName': 'testX()', 'failureText': 'XCTAssertTrue failed'}
        self.assertNoRetry(log, dict(summary, failedTests=2, testFailures=summary['testFailures'] + [assertion]), tests)
        executed = copy.deepcopy(tests)
        bundle_node = executed['testNodes'][0]['children'][0]
        bundle_node['children'].append({'name': 'StudioJourneyTests', 'nodeType': 'Test Suite', 'result': 'Passed', 'children': [
            {'name': 'testY()', 'nodeIdentifier': 'StudioJourneyTests/testY()', 'nodeType': 'Test Case', 'result': 'Passed'}]})
        self.assertNoRetry(log, summary, executed)
        self.assertNoRetry(log.replace(retry.RUNNER_LAUNCH, 'Failed to launch'), summary, tests)
        # Any Failed node in the tests tree besides the runner error and the nodes that hold it.
        for kind, name in (('Test Suite', 'StudioJourneyTests'), ('Test Suite', 'System Failures 2'), ('Device', 'iPhone'),
                           ('Failure Message', 'XCTAssertTrue failed')):
            with self.subTest(failed=kind):
                failed = copy.deepcopy(tests)
                failed['testNodes'][0]['children'][0]['children'].append({'name': name, 'nodeType': kind, 'result': 'Failed'})
                self.assertNoRetry(log, summary, failed)
        other = copy.deepcopy(tests)
        for node in nodes(other):
            if node.get('nodeType') == 'Failure Message':
                node['name'] = 'Test crashed with signal kill'
        self.assertNoRetry(log, summary, other)
        # xcresulttool must have read both documents.
        for exits in ((1, 0), (0, 1), (70, 70)):
            with self.subTest(exits=exits):
                result = self.assertNoRetry(log, summary, tests, tool_exits=exits)
                self.assertIn('xcresulttool did not read the result bundle', result['reason'])

    def test_devicepair_controls(self):
        log, _, _ = fixture(PAIR_BOOT)
        rows = steps(PAIR_BOOT)
        boot, bootstatus = rows
        self.assertNoRetry(log + "Test Case '-[A b]' started.\n", rows=rows)
        # The run hung before the tests: the step limit stopped bootstatus, so no failed boot step was recorded.
        self.assertNoRetry(log, rows=[boot])
        self.assertNoRetry(log, rows=[])
        self.assertNoRetry(log, rows=None)
        self.assertNoRetry(log, rows=[boot, dict(bootstatus, outcome='exit 0')])
        self.assertNoRetry(log, rows=[boot, dict(bootstatus, outcome='timeout')])
        # devicePair elsewhere in the log, but not in the failed boot step's own output.
        self.assertNoRetry(log, rows=[boot, {key: value for key, value in bootstatus.items() if key != 'output_tail'}])
        self.assertNoRetry(log, rows=[boot, dict(bootstatus, output_tail=bootstatus['output_tail'].replace('devicePair', 'deviceSet'))])
        self.assertNoRetry(log, rows=[boot, dict(bootstatus, output_tail=bootstatus['output_tail'].replace(retry.UNCAUGHT, 'Terminating'))])
        # The failed step is not the boot.
        self.assertNoRetry(log, rows=[boot, dict(bootstatus, step='warm-up')])
        self.assertNoRetry(log, rows=[boot, dict(bootstatus, command='xcrun simctl launch')])
        self.assertNoRetry(log, rows=rows + [{'step': 'warm-up', 'command': 'xcrun simctl launch', 'outcome': 'exit 0'}])
        self.assertNoRetry(log, rows=[boot, 'x'])
        # A result bundle means xcodebuild ran: the bundle rules decide, and they do not match.
        summary, tests = fixture(ASSERTION)[1:]
        self.assertNoRetry(log, summary, tests, rows=rows)

    def test_an_unreadable_result_bundle_is_not_retried(self):
        log, summary, tests = fixture(RUNNER)
        for broken in ((None, tests), (summary, None), ({'failedTests': 'one'}, tests), (summary, {'testNodes': 'x'}),
                       (dict(summary, testFailures=[{'testName': 1}]), tests), (summary, {'testNodes': [{'children': 'x'}]})):
            with self.subTest(broken=str(broken)[:60]):
                result = self.assertNoRetry(log, *broken, bundle=True)
                self.assertIn('could not be read', result['reason'])


class TimedStep(unittest.TestCase):
    """ios-sim-observe.py time keeps a failed step's own output for the devicePair rule."""

    def run_time(self, script):
        temp = tempfile.TemporaryDirectory(prefix='studio-timed-step-'); self.addCleanup(temp.cleanup)
        evidence = Path(temp.name)
        result = subprocess.run([sys.executable, str(NATIVE / 'scripts/ios-sim-observe.py'), 'time', '--evidence', str(evidence),
                                 '--step', 'boot', '--', sys.executable, '-c', script], capture_output=True, timeout=60)
        return result, json.loads((evidence / 'simulator-steps.jsonl').read_text())

    def test_a_failed_step_keeps_the_end_of_its_output_and_both_streams_pass_through(self):
        result, row = self.run_time('import sys; print("x" * 5000); print("on stdout"); '
                                    'sys.stdout.flush(); print("crash on stderr", file=sys.stderr); sys.exit(3)')
        self.assertEqual(result.returncode, 3)
        self.assertIn(b'on stdout', result.stdout)
        self.assertNotIn(b'crash on stderr', result.stdout)
        self.assertEqual(result.stderr, b'crash on stderr\n')
        self.assertEqual((row['step'], row['outcome']), ('boot', 'exit 3'))
        # The last 4000 characters of each stream, stdout then stderr: the long stdout keeps only its end and
        # never pushes the crash on stderr out.
        self.assertEqual(row['output_tail'], ('x' * 5000 + '\non stdout\n')[-4000:] + 'crash on stderr\n')

    def test_a_passing_step_keeps_no_output(self):
        result, row = self.run_time('print("ok")')
        self.assertEqual((result.returncode, result.stdout), (0, b'ok\n'))
        self.assertEqual(row['outcome'], 'exit 0')
        self.assertNotIn('output_tail', row)


class Shell(unittest.TestCase):
    """The real ios-infra-retry.sh with a stand-in ios-verify.sh and xcrun."""

    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix='studio-infra-retry-'); self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.native = self.root / 'apps/studio-native'
        (self.native / 'scripts').mkdir(parents=True)
        (self.native / 'evidence').mkdir()
        for name in ('ios-infra-retry.sh', 'ios-infra-retry.py'):
            shutil.copyfile(NATIVE / 'scripts' / name, self.native / 'scripts' / name)
        (self.native / 'evidence/ios-ui-shard-plan.json').write_text('{}\n')
        self.bin = self.root / 'bin'; self.bin.mkdir()
        self.out = self.root / 'output.txt'; self.summary = self.root / 'summary.md'

    def verify(self, name, status, bundle=False, test_exit=None):
        """ios-verify.sh stand-in: prints a fixture's output, leaves its simulator step rows, a result bundle if
        asked and shard-result.json with test_exit if given, and exits with status."""
        lines = ['#!/bin/bash', f'cat {FIXTURES / name / "shard-output.txt"}']
        if (FIXTURES / name / 'simulator-steps.jsonl').is_file():
            lines.append(f'cp {FIXTURES / name / "simulator-steps.jsonl"} "$(dirname "$0")/../evidence/simulator-steps.jsonl"')
        if bundle:
            lines.append('mkdir -p "$(dirname "$0")/../evidence/Studio.xcresult"')
        if test_exit is not None:
            lines.append(f'echo \'{{"shard": 5, "test_exit": {test_exit}, "attachment_exit": 0}}\' > "$(dirname "$0")/../evidence/shard-result.json"')
        lines.append(f'exit {status}')
        (self.native / 'scripts/ios-verify.sh').write_text('\n'.join(lines) + '\n')
        (self.bin / 'xcrun').write_text(
            '#!/bin/bash\n'
            f'[ "$4" = summary ] && exec cat {FIXTURES / name / "xcresult-summary.json"}\n'
            f'[ "$4" = tests ] && exec cat {FIXTURES / name / "xcresult-tests.json"}\n'
            'exit 64\n')
        (self.bin / 'xcrun').chmod(0o755)

    def run_step(self, *args):
        env = dict(os.environ, PATH=f'{self.bin}:{os.environ["PATH"]}', RUNNER_TEMP=str(self.root),
                   GITHUB_OUTPUT=str(self.out), GITHUB_STEP_SUMMARY=str(self.summary))
        return subprocess.run(['bash', str(self.native / 'scripts/ios-infra-retry.sh'), *args], cwd=self.root, env=env,
                              capture_output=True, text=True, timeout=60)

    def test_an_infra_failure_moves_the_first_run_aside_and_the_retry_writes_fresh_evidence(self):
        evidence = self.native / 'evidence'
        self.verify(PAIR_BOOT, 250)
        first = self.run_step('run', '5')
        self.assertEqual(first.returncode, 250)
        self.assertEqual((evidence / 'shard-output.log').read_text(), (FIXTURES / PAIR_BOOT / 'shard-output.txt').read_text())
        self.assertEqual((evidence / 'shard-exit.txt').read_text(), '250\n')
        judged = self.run_step('classify', '5')
        self.assertEqual(judged.returncode, 0, judged.stderr)
        self.assertIn('retry=yes\nsignature=simctl-devicepair\n', self.out.read_text())
        self.assertIn('infra retry: simctl-devicepair', self.summary.read_text())
        self.assertIn('::notice title=Shard 5::infra retry: simctl-devicepair', judged.stdout)
        record = json.loads((evidence / 'infra-retry.json').read_text())
        self.assertEqual((record['shard'], record['first_exit'], record['signature']), (5, 250, 'simctl-devicepair'))
        self.assertEqual(sorted(p.name for p in evidence.iterdir()), ['infra-retry-1', 'infra-retry.json', 'ios-ui-shard-plan.json'])
        self.assertEqual(sorted(p.name for p in (evidence / 'infra-retry-1').iterdir()),
                         ['shard-exit.txt', 'shard-output.log', 'simulator-steps.jsonl'])
        self.verify(ASSERTION, 0)
        again = self.run_step('run', '5')
        self.assertEqual(again.returncode, 0)
        self.assertEqual((evidence / 'shard-exit.txt').read_text(), '0\n')
        self.assertIn('XCTAssertTrue', (evidence / 'shard-output.log').read_text())

    def test_a_result_bundle_is_read_through_xcresulttool_and_kept_with_the_first_run(self):
        evidence = self.native / 'evidence'
        self.verify(RUNNER, 65, bundle=True)
        self.assertEqual(self.run_step('run', '3').returncode, 65)
        judged = self.run_step('classify', '3')
        self.assertEqual(judged.returncode, 0, judged.stderr)
        self.assertIn('retry=yes\nsignature=test-runner-launch\n', self.out.read_text())
        kept = sorted(p.name for p in (evidence / 'infra-retry-1').iterdir())
        self.assertEqual(kept, ['Studio.xcresult', 'shard-exit.txt', 'shard-output.log', 'xcresult-summary.json', 'xcresult-tests.json'])
        self.assertFalse((evidence / 'Studio.xcresult').exists(), 'the retry needs a free -resultBundlePath')

    def test_a_test_failure_is_left_exactly_as_it_was(self):
        evidence = self.native / 'evidence'
        self.verify(ASSERTION, 65, bundle=True)
        self.assertEqual(self.run_step('run', '4').returncode, 65)
        before = sorted(p.name for p in evidence.iterdir())
        judged = self.run_step('classify', '4')
        self.assertEqual(judged.returncode, 0, judged.stderr)
        self.assertIn('retry=no\nsignature=\n', self.out.read_text())
        self.assertIn('No infra retry: 1 failed test(s)', self.summary.read_text())
        self.assertEqual(sorted(p.name for p in evidence.iterdir()), before)
        self.assertFalse((evidence / 'infra-retry.json').exists())

    def test_an_xcresulttool_failure_is_not_retried(self):
        self.verify(RUNNER, 65, bundle=True)
        (self.bin / 'xcrun').write_text('#!/bin/bash\necho broken >&2\nexit 1\n')
        self.run_step('run', '3')
        judged = self.run_step('classify', '3')
        self.assertIn('::warning::xcresulttool get test-results summary failed (exit 1): broken', judged.stdout)
        self.assertIn('::warning::xcresulttool get test-results tests failed (exit 1): broken', judged.stdout)
        self.assertIn('retry=no\n', self.out.read_text())
        self.assertIn('xcresulttool did not read the result bundle (exit 1 and 1)', judged.stdout)

    def test_the_retry_passed_only_when_the_whole_retry_step_passed(self):
        evidence = self.native / 'evidence'
        for status, test_exit, expected in ((1, 0, 'the retry failed (exit 1)'), (0, 0, 'the retry passed'),
                                            (65, 65, 'the retry failed (exit 65)')):
            with self.subTest(status=status):
                shutil.rmtree(evidence); evidence.mkdir()
                (evidence / 'ios-ui-shard-plan.json').write_text('{}\n')
                self.verify(PAIR_BOOT, 250)
                self.run_step('run', '5'); self.run_step('classify', '5')
                # The retry's tests passed (test_exit 0) but a later check in the same step, such as the attachment
                # export or the signature check, can still fail it.
                self.verify(ASSERTION, status, test_exit=test_exit)
                self.assertEqual(self.run_step('run', '5').returncode, status)
                self.assertEqual([retry.line(row) for row in retry.collect(self.native)],
                                 [f'Shard 5: infra retry: simctl-devicepair; {expected}'])
        # A retry step that never finished (the step limit stopped it) wrote no exit.
        (evidence / 'shard-exit.txt').unlink()
        self.assertEqual(retry.collect(self.native)[0]['result'], 'the retry failed (no exit recorded)')

    def test_usage(self):
        for args in (('run',), ('run', '10'), ('retry', '1'), ('classify', 'x')):
            with self.subTest(args=args):
                self.assertEqual(self.run_step(*args).returncode, 2)


class Collect(unittest.TestCase):
    """The merge job's list of retried shards, and the nightly failure issue that shows it."""

    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix='studio-infra-collect-'); self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)

    def shard(self, index, record=None, step_exit=None):
        directory = self.root / f'shard-{index}'; directory.mkdir()
        if record is not None:
            (directory / 'infra-retry.json').write_text(json.dumps(record))
        if step_exit is not None:
            (directory / 'shard-exit.txt').write_text(f'{step_exit}\n')
        # The tests' own exit does not decide the line: the whole retry step does.
        (directory / 'shard-result.json').write_text(json.dumps({'shard': index, 'test_exit': 0, 'attachment_exit': 0}))

    def test_lines_for_every_retried_shard_and_the_retry_result(self):
        self.shard(5, {'shard': 5, 'signature': 'simctl-devicepair'})
        self.shard(3, {'shard': 3, 'signature': 'test-runner-launch'}, step_exit=0)
        self.shard(1, {'shard': 1, 'signature': 'test-runner-launch'}, step_exit=1)
        self.shard(6, {'shard': 6, 'signature': 'simctl-devicepair'}, step_exit='x')
        self.shard(2, None, step_exit=0)
        self.shard(4, {'shard': 4, 'signature': 'app-terminate-recovered'})
        lines = [retry.line(row) for row in retry.collect(self.root)]
        self.assertEqual(lines, ['Shard 1: infra retry: test-runner-launch; the retry failed (exit 1)',
                                 'Shard 3: infra retry: test-runner-launch; the retry passed',
                                 'Shard 5: infra retry: simctl-devicepair; the retry failed (no exit recorded)',
                                 'Shard 6: infra retry: simctl-devicepair; the retry failed (unreadable exit)',
                                 'infra retry: unreadable record in shard-4'])
        out, summary = self.root / 'out.txt', self.root / 'summary.md'
        env = dict(os.environ, GITHUB_OUTPUT=str(out), GITHUB_STEP_SUMMARY=str(summary))
        result = subprocess.run([sys.executable, str(NATIVE / 'scripts/ios-infra-retry.py'), 'collect', '--artifacts', str(self.root)],
                                env=env, capture_output=True, text=True, timeout=30)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.splitlines(), lines)
        name, value = out.read_text().rstrip('\n').split('=', 1)
        self.assertEqual((name, json.loads(value)), ('infra_retries', lines))
        self.assertIn('### Infra retries\n\n- Shard 1: infra retry: test-runner-launch; the retry failed (exit 1)', summary.read_text())
        # The report job passes that output to the nightly failure issue.
        old = os.environ.get('NIGHTLY_INFRA_RETRIES')
        self.addCleanup(lambda: os.environ.pop('NIGHTLY_INFRA_RETRIES', None) if old is None else os.environ.update(NIGHTLY_INFRA_RETRIES=old))
        os.environ['NIGHTLY_INFRA_RETRIES'] = value
        text = issue.report('https://example.test/run/1', base.SHA, {'ios': 'failure'})
        self.assertTrue(text.endswith('\n' + '\n'.join(f'- {line}' for line in lines)), text)

    def test_no_retries_leave_an_empty_output_and_no_issue_lines(self):
        self.shard(2, None, step_exit=0)
        out = self.root / 'out.txt'
        result = subprocess.run([sys.executable, str(NATIVE / 'scripts/ios-infra-retry.py'), 'collect', '--artifacts', str(self.root)],
                                env=dict(os.environ, GITHUB_OUTPUT=str(out)), capture_output=True, text=True, timeout=30)
        self.assertEqual((result.returncode, result.stdout, out.read_text()), (0, '', 'infra_retries=\n'))
        self.assertEqual(issue.infra_retries(''), [])
        for garbage in ('{', '{"a": 1}', '["rm -rf"]', '[1]', json.dumps(['Shard 3: infra retry: x\nmore'])):
            with self.subTest(garbage=garbage):
                self.assertEqual(issue.infra_retries(garbage), ['- Infra retries: the record could not be read'])


class NewestAttempt(unittest.TestCase):
    """ios-collect.sh: the nightly merges only the shards of the build it merges (IOS_SHARD_BUILD), each shard's
    newest attempt of that build; the gate's names, without a build attempt, keep working."""

    def run_collect(self, folders, build=None):
        """folders: shard index -> [(name suffix after the run id, test_exit)]; one passing folder by default."""
        temp = tempfile.TemporaryDirectory(prefix='studio-ios-collect-attempts-'); self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        native = root / 'apps/studio-native'
        (native / 'scripts').mkdir(parents=True); (native / 'ios').mkdir(); (native / 'evidence').mkdir()
        for name in ('ios-collect.sh', 'ios-ui-shards.py', 'collect-native-journeys.py', 'collect-signin-journey.py'):
            shutil.copyfile(NATIVE / 'scripts' / name, native / 'scripts' / name)
        (native / 'evidence/device-build.log').write_text('** BUILD SUCCEEDED **\n')
        doc = sets.real_plan('nightly')
        (native / 'evidence/ios-ui-shard-plan.json').write_text(json.dumps(doc))
        artifacts = root / 'artifacts'
        for row in doc['shards']:
            for suffix, test_exit in folders.get(row['index'], [(f'{build}-{build}' if build else '1', 0)]):
                directory = base.write_shard(artifacts, row['index'], row['cases'], test_exit=test_exit)
                (directory / 'attempt.txt').write_text(f'{suffix}\n')
                directory.rename(artifacts / f'studio-ios-ui-shard-{row["index"]}-77-{suffix}')
        env = dict(os.environ, GITHUB_SHA=base.SHA, NATIVE_SOURCE_HEAD=base.SHA, GITHUB_RUN_ID='77', GITHUB_RUN_ATTEMPT='2',
                   IOS_BUILD_RESULT='success', IOS_UI_RESULT='success', IOS_SHARD_ARTIFACTS=str(artifacts))
        env.pop('IOS_VOICE_RESULT', None)
        env.pop('IOS_SHARD_BUILD', None)
        if build:
            env['IOS_SHARD_BUILD'] = build
        result = subprocess.run(['bash', str(native / 'scripts/ios-collect.sh')], cwd=root, env=env,
                                capture_output=True, text=True, timeout=60)
        return result, native / 'evidence'

    def kept(self, evidence, index):
        return (evidence / f'shards/shard-{index}/attempt.txt').read_text().strip()

    def verdict(self, evidence):
        return json.loads((evidence / 'ios-ui-shards.json').read_text())['verdict']

    def test_a_rerun_shard_replaces_its_failed_first_attempt_of_the_same_build(self):
        result, evidence = self.run_collect({3: [('1-1', 65), ('1-2', 0)], 5: [('1-9', 65), ('1-10', 0)]}, build='1')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(self.verdict(evidence), 'PASS')
        self.assertEqual((self.kept(evidence, 3), self.kept(evidence, 5), self.kept(evidence, 1)), ('1-2', '1-10', '1-1'),
                         'attempts compare as numbers')

    def test_a_newer_failed_attempt_is_the_result(self):
        result, evidence = self.run_collect({3: [('1-1', 0), ('1-2', 65)]}, build='1')
        self.assertEqual(result.returncode, 65, result.stdout)
        self.assertEqual(self.kept(evidence, 3), '1-2')

    def test_a_shard_of_another_build_is_never_merged_and_a_missing_shard_is_red(self):
        # Full rerun (build attempt 2): shard 3 has only build 1's result, which passed.
        result, evidence = self.run_collect({3: [('1-1', 0)]}, build='2')
        self.assertNotEqual(result.returncode, 0, result.stdout)
        self.assertIn('Shard artifact studio-ios-ui-shard-3-77-1-1 ran build attempt 1, not 2; not merged', result.stdout)
        self.assertNotEqual(self.verdict(evidence), 'PASS')
        self.assertFalse((evidence / 'shards/shard-3').exists())
        # A later attempt of another build does not replace this build's shard either.
        result, evidence = self.run_collect({4: [('2-2', 0), ('1-3', 65)]}, build='2')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(self.kept(evidence, 4), '2-2')

    def test_the_gate_names_without_a_build_attempt(self):
        result, evidence = self.run_collect({3: [('1', 65), ('2', 0)]})
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(self.kept(evidence, 3), '2')

    def test_an_unexpected_folder_name_stops_the_merge(self):
        for build, suffix in ((None, 'x'), ('1', '1-x'), ('1', '1'), (None, '1-1')):
            with self.subTest(build=build, suffix=suffix):
                result, _ = self.run_collect({3: [(suffix, 0)]}, build=build)
                self.assertEqual(result.returncode, 2)
                self.assertIn(f'Unexpected shard artifact studio-ios-ui-shard-3-77-{suffix}', result.stderr)


def job(text, name):
    return base.PrebootCache.job_block(text, name)


def resolve(expression, context):
    """GitHub's `a || b` over the two operands these workflow lines use: a context path or a string."""
    def value(operand):
        operand = operand.strip()
        current = context
        for part in operand.split('.'):
            current = current.get(part) if isinstance(current, dict) else None
        return current
    for operand in expression.split('||'):
        found = value(operand)
        if found not in (None, ''):
            return str(found)
    return ''


def render(line, context):
    return re.sub(r'\$\{\{ (.+?) \}\}', lambda match: resolve(match[1], context), line)


class Workflow(unittest.TestCase):
    text = NIGHTLY.read_text()

    def test_the_shard_job_runs_once_judges_a_failure_and_retries_at_most_once(self):
        block = job(self.text, 'ios-ui')
        steps = re.findall(r'^      - (?:name: (.+)|uses: (.+))$', block, re.M)
        names = [name or uses for name, uses in steps]
        first = names.index('Native simulator journeys for one shard')
        self.assertEqual(names[first:first + 4], ['Native simulator journeys for one shard', 'Judge the failure from the output and the result bundle',
                                                 'Infra retry, once, on a fresh simulator', 'A failed shard that was not retried fails the job'])
        self.assertEqual(names[first + 4], 'actions/upload-artifact@v4')
        self.assertEqual(block.count('ios-infra-retry.sh run ${{ matrix.shard }}'), 2)
        self.assertEqual(block.count('ios-verify.sh'), 0, 'the shard runs only through ios-infra-retry.sh')
        self.assertIn("        id: first\n        # A failure is judged by the next step; only a simulator infrastructure failure runs again.\n"
                      "        continue-on-error: true\n        timeout-minutes: 35\n", block)
        self.assertIn("        if: ${{ !cancelled() && steps.first.outcome == 'failure' }}\n"
                      "        run: bash apps/studio-native/scripts/ios-infra-retry.sh classify ${{ matrix.shard }}\n", block)
        self.assertIn("        if: ${{ !cancelled() && steps.classify.outputs.retry == 'yes' }}\n        timeout-minutes: 35\n", block)
        self.assertIn("        if: ${{ !cancelled() && steps.first.outcome == 'failure' && steps.classify.outputs.retry != 'yes' }}\n", block)
        limit = int(re.search(r'^    timeout-minutes: ([0-9]+)$', block, re.M)[1])
        self.assertGreaterEqual(limit, 2 * sets.JOB_LIMIT_MIN + 3, 'both runs and the setup fit the job')
        self.assertEqual(sets.JOB_LIMIT_MIN, 35, "the shard budget is the first run's step limit")

    def test_the_merge_lists_retries_and_the_issue_receives_them(self):
        ios = job(self.text, 'ios')
        self.assertIn('    outputs:\n      infra_retries: ${{ steps.retries.outputs.infra_retries }}\n', ios)
        self.assertIn('        id: retries\n        if: ${{ !cancelled() }}\n'
                      '        run: python3 apps/studio-native/scripts/ios-infra-retry.py collect --artifacts apps/studio-native/evidence/shards\n', ios)
        self.assertLess(ios.index('ios-collect.sh'), ios.index('ios-infra-retry.py collect'))
        self.assertIn('          NIGHTLY_INFRA_RETRIES: ${{ needs.ios.outputs.infra_retries }}\n', job(self.text, 'report'))

    def test_the_gate_does_not_retry(self):
        self.assertNotIn('ios-infra-retry', GATE.read_text())

    def artifact_names(self):
        uploads, downloads = {}, {}
        for name in ('ios-build', 'ios-ui', 'ios'):
            for kind, key, value in re.findall(r'uses: actions/(upload|download)-artifact@v4\n(?:.*\n)*?\s+(name|pattern): (.+)\n', job(self.text, name)):
                (uploads if kind == 'upload' else downloads).setdefault(name, []).append((key, value))
        return uploads, downloads

    def test_build_artifacts_are_read_by_the_attempt_that_built_them(self):
        self.assertIn('    outputs:\n', job(self.text, 'ios-build'))
        self.assertIn('      attempt: ${{ github.run_attempt }}\n', job(self.text, 'ios-build'))
        uploads, downloads = self.artifact_names()
        self.assertEqual(uploads['ios-build'], [('name', 'studio-ios-test-products-${{ github.run_id }}-${{ github.run_attempt }}'),
                                                ('name', 'studio-ios-build-${{ github.run_id }}-${{ github.run_attempt }}')])
        built = '${{ github.run_id }}-${{ needs.ios-build.outputs.attempt || github.run_attempt }}'
        self.assertEqual(uploads['ios-ui'], [('name', f'studio-ios-ui-shard-${{{{ matrix.shard }}}}-{built}-${{{{ github.run_attempt }}}}')])
        self.assertEqual(downloads['ios-ui'], [('name', f'studio-ios-test-products-{built}')])
        self.assertEqual(downloads['ios'], [('name', f'studio-ios-build-{built}'), ('pattern', f'studio-ios-ui-shard-*-{built}-*')])
        self.assertIn('          IOS_SHARD_BUILD: ${{ needs.ios-build.outputs.attempt || github.run_attempt }}\n', job(self.text, 'ios'))

    def test_dry_check_a_shard_only_rerun_reads_attempt_1_and_a_full_rerun_its_own_build(self):
        # GitHub keeps a job that "Re-run failed jobs" did not rerun, with its outputs: probe run 49728038526 read
        # "built in attempt 1" in attempt 2 (failed jobs only) and "built in attempt 3" in attempt 3 (all jobs).
        uploads, downloads = self.artifact_names()
        products_up, products_down = uploads['ios-build'][0][1], downloads['ios-ui'][0][1]
        build_up, build_down = uploads['ios-build'][1][1], downloads['ios'][0][1]
        shard_up, shard_pattern = uploads['ios-ui'][0][1], downloads['ios'][1][1]
        output = job(self.text, 'ios-build').split('attempt: ')[1].split('\n')[0]
        env = re.search(r'IOS_SHARD_BUILD: (.+)\n', job(self.text, 'ios'))[1]
        run = '49715168513'
        # (scenario, attempt that built, this attempt, shard artifacts already uploaded by earlier attempts)
        for scenario, build_attempt, attempt, earlier in (
                ('first run', 1, 1, []),
                ('re-run failed jobs', 1, 2, [(1, 1)]),
                ('re-run all jobs', 2, 2, [(1, 1)]),
                ('re-run failed jobs after a full rerun', 2, 3, [(1, 1), (2, 2)])):
            with self.subTest(scenario=scenario):
                built = {'github': {'run_id': run, 'run_attempt': build_attempt}}
                rerun = {'github': {'run_id': run, 'run_attempt': attempt},
                         'needs': {'ios-build': {'outputs': {'attempt': render(output, built)}}}, 'matrix': {'shard': 3}}
                self.assertEqual(render(products_down, rerun), render(products_up, built))
                self.assertEqual(render(build_down, rerun), render(build_up, built))
                self.assertEqual(render(products_down, rerun), f'studio-ios-test-products-{run}-{build_attempt}')
                self.assertEqual(render(env, rerun), str(build_attempt))
                mine = render(shard_up, rerun)
                self.assertEqual(mine, f'studio-ios-ui-shard-3-{run}-{build_attempt}-{attempt}')
                pattern = render(shard_pattern, rerun)
                self.assertTrue(fnmatch.fnmatchcase(mine, pattern))
                for old_build, old_attempt in earlier:
                    name = f'studio-ios-ui-shard-3-{run}-{old_build}-{old_attempt}'
                    self.assertEqual(fnmatch.fnmatchcase(name, pattern), old_build == build_attempt, name)
                self.assertFalse(fnmatch.fnmatchcase(f'studio-ios-ui-shard-3-{run}-{build_attempt}1-{attempt}', pattern))
        # Without the output (a GitHub that dropped it) the names fall back to the job's own attempt, as before.
        bare = {'github': {'run_id': '7', 'run_attempt': 2}, 'needs': {'ios-build': {'outputs': {}}}, 'matrix': {'shard': 1}}
        self.assertEqual(render(products_down, bare), 'studio-ios-test-products-7-2')
        self.assertEqual(render(shard_up, bare), 'studio-ios-ui-shard-1-7-2-2')


if __name__ == '__main__':
    unittest.main()
