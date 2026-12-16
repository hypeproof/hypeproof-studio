"""Nightly UI shards: one retry on a fresh simulator after a simulator infrastructure failure, never after a
test failure; and jobs that read the build's artifacts by the attempt that built them.

The fixtures under fixtures/ios-infra-retry are the real output of failed shards (README there). The tests
run the real ios-infra-retry.py and ios-infra-retry.sh (with a stand-in ios-verify.sh and xcrun), the real
ios-collect.sh, and the real nightly-failure-issue.py report.
"""
import copy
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


def judge(log, summary=None, tests=None):
    return retry.classify(log, summary, tests, bundle=summary is not None or tests is not None)


def nodes(tests):
    found = []

    def walk(node):
        found.append(node)
        for child in node.get('children', []):
            walk(child)
    for node in tests['testNodes']:
        walk(node)
    return found


def recovered():
    """Shard 1 of run 49715168513 without its time-allowance failure: the "Failed to terminate" case the
    rule is for. No real shard had it alone: in 37 failed nightly shards (12-07 to 12-16) every
    "Failed to terminate" came after a test over its 3-minute allowance."""
    log, summary, tests = fixture(TIMEOUT)
    log = '\n'.join(line for line in log.splitlines() if 'exceeded execution time allowance' not in line)
    log = log.replace('Failing tests:\n\tTeamEntryUITests.testIntakeFailedSummarySaveKeepsExportAndBlocksPublication()\n', '')
    summary = dict(summary, failedTests=0, passedTests=summary['passedTests'] + 1, testFailures=[], result='Passed')
    tests = copy.deepcopy(tests)
    for node in nodes(tests):
        if node.get('nodeIdentifier') == SLOW:
            node['result'] = 'Passed'
            node['children'] = [child for child in node['children'] if child['nodeType'] != 'Failure Message']
        elif node.get('result') == 'Failed':
            node['result'] = 'Passed'
    return log, summary, tests


class RealShards(unittest.TestCase):
    """One fixture per signature, and the two negative controls, from real failed shards."""

    def test_the_test_runner_that_did_not_launch_is_retried(self):
        result = judge(*fixture(RUNNER))
        self.assertEqual((result['retry'], result['signature']), (True, 'test-runner-launch'))
        self.assertIn('Mach error -308 - (ipc/mig) server died', result['reason'])

    def test_simctl_devicepair_crash_at_boot_and_at_warm_up_is_retried(self):
        for name, step in ((PAIR_BOOT, 'boot'), (PAIR_WARM, 'warm-up')):
            with self.subTest(name=name):
                log, summary, tests = fixture(name)
                self.assertIsNone(summary, 'simctl crashed before xcodebuild: no result bundle')
                result = judge(log)
                self.assertEqual((result['retry'], result['signature']), (True, 'simctl-devicepair'))
                self.assertIn(f'during the simulator {step}', result['reason'])

    def test_failed_to_terminate_after_a_test_over_its_time_allowance_is_not_retried(self):
        # The case filed as "Failed to terminate": the result bundle's only failure is the previous test's timeout.
        log, summary, tests = fixture(TIMEOUT)
        self.assertIn('Failed to terminate ai.hypeproof.studio.mobile', log)
        self.assertEqual([row['testIdentifierString'] for row in summary['testFailures']], [SLOW])
        result = judge(log, summary, tests)
        self.assertFalse(result['retry'])
        self.assertIn('Test exceeded execution time allowance of 3 minutes', result['reason'])

    def test_failed_to_terminate_alone_where_the_test_passed_after_the_restart_is_retried(self):
        result = judge(*recovered())
        self.assertEqual((result['retry'], result['signature']), (True, 'app-terminate-recovered'))
        self.assertIn('testTextHistoryLatestQuestionUnknownRecoveryAndConflictChoice passed after xcodebuild restarted', result['reason'])

    def test_negative_controls_an_assertion_and_an_unknown_error_are_not_retried(self):
        result = judge(*fixture(ASSERTION))
        self.assertFalse(result['retry'])
        self.assertIn('XCTAssertTrue failed', result['reason'])
        log, summary, _ = fixture(UNKNOWN)
        self.assertIsNone(summary)
        self.assertIn('CoreSimulator.SimError, code=405', log)
        result = judge(log)
        self.assertEqual((result['retry'], result['signature']), (False, None))


class Controls(unittest.TestCase):
    """Each rule's conditions, one at a time: a near miss is not retried."""

    def assertNoRetry(self, log, summary=None, tests=None, *, bundle=None):
        result = retry.classify(log, summary, tests, bundle=(summary is not None or tests is not None) if bundle is None else bundle)
        self.assertEqual((result['retry'], result['signature']), (False, None), result['reason'])
        return result

    def test_runner_launch_controls(self):
        log, summary, tests = fixture(RUNNER)
        ran = "Test Case '-[HPStudioUITests.ShardWarmUpUITests testWarmUpSystemKeyboardAndAccessibility]' passed (118.126 seconds).\n"
        self.assertNoRetry(log + ran, summary, tests)
        self.assertNoRetry(log, dict(summary, passedTests=1), tests)
        self.assertNoRetry(log, dict(summary, skippedTests=1), tests)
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

    def test_devicepair_controls(self):
        for name in (PAIR_BOOT, PAIR_WARM):
            log, _, _ = fixture(name)
            with self.subTest(name=name):
                self.assertNoRetry(log + "Test Case '-[A b]' started.\n")
                self.assertNoRetry(log.replace(retry.UNCAUGHT, 'Terminating'))
                self.assertNoRetry(log.replace('devicePair', 'deviceSet'))
                # A result bundle means xcodebuild ran: the bundle rules decide, and they do not match.
                summary, tests = fixture(ASSERTION)[1:]
                self.assertNoRetry(log, summary, tests)

    def test_failed_to_terminate_controls(self):
        log, summary, tests = recovered()
        stop = re.search(r'^<unknown>:0: error: .*$', log, re.M)[0]
        after = "Test Case '-[HPStudioUITests.TeamEntryUITests testTextHistoryLatestQuestionUnknownRecoveryAndConflictChoice]' passed"
        self.assertNoRetry(log.replace(retry.RESTART, 'Continuing'), summary, tests)
        self.assertNoRetry(log.replace(after, after.replace('passed', 'failed')), summary, tests)
        self.assertNoRetry(log + '\n/x/StudioShellTests.swift:1: error: -[HPStudioUITests.A b] : XCTAssertTrue failed\n', summary, tests)
        self.assertNoRetry(log.replace(stop, stop + '\n' + stop.replace('Failed to terminate', 'Failed to launch')), summary, tests)
        self.assertNoRetry(log + "\nTest Case '-[HPStudioUITests.A b]' exceeded execution time allowance of 3 minutes.\n", summary, tests)
        # The output says another test failed, though no error line says why and the bundle disagrees.
        self.assertNoRetry(log + "\nTest Case '-[HPStudioUITests.A b]' failed (1.000 seconds).\n", summary, tests)
        self.assertNoRetry(log, dict(summary, failedTests=1), tests)
        failed = copy.deepcopy(tests)
        for node in nodes(failed):
            if node.get('nodeIdentifier', '').startswith('TeamEntryUITests/testTextHistory'):
                node['result'] = 'Failed'
        self.assertNoRetry(log, summary, failed)
        self.assertNoRetry('\n'.join(line for line in log.splitlines() if 'Failed to terminate' not in line), summary, tests)

    def test_an_unreadable_result_bundle_is_not_retried(self):
        log, summary, tests = fixture(RUNNER)
        for broken in ((None, tests), (summary, None), ({'failedTests': 'one'}, tests), (summary, {'testNodes': 'x'}),
                       (dict(summary, testFailures=[{'testName': 1}]), tests)):
            with self.subTest(broken=str(broken)[:60]):
                result = self.assertNoRetry(log, *broken, bundle=True)
                self.assertIn('could not be read', result['reason'])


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

    def verify(self, name, status, bundle=False):
        """ios-verify.sh stand-in: prints a fixture's output, leaves a result bundle if asked, exits with status."""
        lines = ['#!/bin/bash', f'cat {FIXTURES / name / "shard-output.txt"}']
        if bundle:
            lines.append('mkdir -p "$(dirname "$0")/../evidence/Studio.xcresult"')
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
        self.assertEqual(sorted(p.name for p in (evidence / 'infra-retry-1').iterdir()), ['shard-exit.txt', 'shard-output.log'])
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
        self.assertIn('::warning::xcresulttool get test-results summary failed: broken', judged.stdout)
        self.assertIn('retry=no\n', self.out.read_text())
        self.assertIn('could not be read', judged.stdout)

    def test_usage(self):
        for args in (('run',), ('run', '10'), ('retry', '1'), ('classify', 'x')):
            with self.subTest(args=args):
                self.assertEqual(self.run_step(*args).returncode, 2)


class Collect(unittest.TestCase):
    """The merge job's list of retried shards, and the nightly failure issue that shows it."""

    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix='studio-infra-collect-'); self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)

    def shard(self, index, record=None, test_exit=None):
        directory = self.root / f'shard-{index}'; directory.mkdir()
        if record is not None:
            (directory / 'infra-retry.json').write_text(json.dumps(record))
        if test_exit is not None:
            (directory / 'shard-result.json').write_text(json.dumps({'shard': index, 'test_exit': test_exit, 'attachment_exit': 0}))

    def test_lines_for_every_retried_shard_and_the_retry_result(self):
        self.shard(5, {'shard': 5, 'signature': 'simctl-devicepair'})
        self.shard(3, {'shard': 3, 'signature': 'test-runner-launch'}, test_exit=0)
        self.shard(1, {'shard': 1, 'signature': 'app-terminate-recovered'}, test_exit=65)
        self.shard(2, None, test_exit=0)
        self.shard(4, {'shard': 4, 'signature': 'made-up'})
        lines = [retry.line(row) for row in retry.collect(self.root)]
        self.assertEqual(lines, ['Shard 1: infra retry: app-terminate-recovered; the retry failed (exit 65)',
                                 'Shard 3: infra retry: test-runner-launch; the retry passed',
                                 'Shard 5: infra retry: simctl-devicepair; the retry did not reach the tests',
                                 'infra retry: unreadable record in shard-4'])
        out, summary = self.root / 'out.txt', self.root / 'summary.md'
        env = dict(os.environ, GITHUB_OUTPUT=str(out), GITHUB_STEP_SUMMARY=str(summary))
        result = subprocess.run([sys.executable, str(NATIVE / 'scripts/ios-infra-retry.py'), 'collect', '--artifacts', str(self.root)],
                                env=env, capture_output=True, text=True, timeout=30)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.splitlines(), lines)
        name, value = out.read_text().rstrip('\n').split('=', 1)
        self.assertEqual((name, json.loads(value)), ('infra_retries', lines))
        self.assertIn('### Infra retries\n\n- Shard 1: infra retry: app-terminate-recovered', summary.read_text())
        # The report job passes that output to the nightly failure issue.
        old = os.environ.get('NIGHTLY_INFRA_RETRIES')
        self.addCleanup(lambda: os.environ.pop('NIGHTLY_INFRA_RETRIES', None) if old is None else os.environ.update(NIGHTLY_INFRA_RETRIES=old))
        os.environ['NIGHTLY_INFRA_RETRIES'] = value
        text = issue.report('https://example.test/run/1', base.SHA, {'ios': 'failure'})
        self.assertTrue(text.endswith('\n' + '\n'.join(f'- {line}' for line in lines)), text)

    def test_no_retries_leave_an_empty_output_and_no_issue_lines(self):
        self.shard(2, None, test_exit=0)
        out = self.root / 'out.txt'
        result = subprocess.run([sys.executable, str(NATIVE / 'scripts/ios-infra-retry.py'), 'collect', '--artifacts', str(self.root)],
                                env=dict(os.environ, GITHUB_OUTPUT=str(out)), capture_output=True, text=True, timeout=30)
        self.assertEqual((result.returncode, result.stdout, out.read_text()), (0, '', 'infra_retries=\n'))
        self.assertEqual(issue.infra_retries(''), [])
        for garbage in ('{', '{"a": 1}', '["rm -rf"]', '[1]', json.dumps(['Shard 3: infra retry: x\nmore'])):
            with self.subTest(garbage=garbage):
                self.assertEqual(issue.infra_retries(garbage), ['- Infra retries: the record could not be read'])


class NewestAttempt(unittest.TestCase):
    """ios-collect.sh after "Re-run failed jobs": each shard's newest attempt is its result."""

    def run_collect(self, artifacts_by_name):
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
            for attempt, test_exit in artifacts_by_name.get(row['index'], {1: 0}).items():
                directory = base.write_shard(artifacts, row['index'], row['cases'], test_exit=test_exit)
                (directory / 'attempt.txt').write_text(f'{attempt}\n')
                directory.rename(artifacts / f'studio-ios-ui-shard-{row["index"]}-77-{attempt}')
        env = dict(os.environ, GITHUB_SHA=base.SHA, NATIVE_SOURCE_HEAD=base.SHA, GITHUB_RUN_ID='77', GITHUB_RUN_ATTEMPT='2',
                   IOS_BUILD_RESULT='success', IOS_UI_RESULT='success', IOS_SHARD_ARTIFACTS=str(artifacts))
        env.pop('IOS_VOICE_RESULT', None)
        result = subprocess.run(['bash', str(native / 'scripts/ios-collect.sh')], cwd=root, env=env,
                                capture_output=True, text=True, timeout=60)
        return result, native / 'evidence'

    def test_a_rerun_shard_replaces_its_failed_first_attempt(self):
        result, evidence = self.run_collect({3: {1: 65, 2: 0}, 5: {9: 65, 10: 0}})
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(json.loads((evidence / 'ios-ui-shards.json').read_text())['verdict'], 'PASS')
        self.assertEqual((evidence / 'shards/shard-3/attempt.txt').read_text(), '2\n')
        self.assertEqual((evidence / 'shards/shard-5/attempt.txt').read_text(), '10\n', 'attempts compare as numbers')
        self.assertEqual((evidence / 'shards/shard-1/attempt.txt').read_text(), '1\n')

    def test_a_newer_failed_attempt_is_the_result(self):
        result, evidence = self.run_collect({3: {1: 0, 2: 65}})
        self.assertEqual(result.returncode, 65, result.stdout)
        self.assertEqual((evidence / 'shards/shard-3/attempt.txt').read_text(), '2\n')

    def test_a_folder_without_an_attempt_number_stops_the_merge(self):
        result, _ = self.run_collect({3: {'x': 0}})
        self.assertEqual(result.returncode, 2)
        self.assertIn('Unexpected shard artifact studio-ios-ui-shard-3-77-x', result.stderr)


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
        self.assertEqual(uploads['ios-ui'], [('name', 'studio-ios-ui-shard-${{ matrix.shard }}-${{ github.run_id }}-${{ github.run_attempt }}')])
        built = '${{ github.run_id }}-${{ needs.ios-build.outputs.attempt || github.run_attempt }}'
        self.assertEqual(downloads['ios-ui'], [('name', f'studio-ios-test-products-{built}')])
        self.assertEqual(downloads['ios'], [('name', f'studio-ios-build-{built}'),
                                            ('pattern', 'studio-ios-ui-shard-*-${{ github.run_id }}-*')])

    def test_dry_check_a_shard_only_rerun_reads_attempt_1_and_a_full_rerun_its_own_build(self):
        # GitHub keeps a job that "Re-run failed jobs" did not rerun, with its outputs (probe run in the PR).
        uploads, downloads = self.artifact_names()
        products_up, products_down = uploads['ios-build'][0][1], downloads['ios-ui'][0][1]
        build_up, build_down = uploads['ios-build'][1][1], downloads['ios'][0][1]
        for scenario, build_attempt, rerun_attempt in (('first run', 1, 1), ('re-run failed jobs', 1, 2), ('re-run all jobs', 2, 2),
                                                       ('re-run failed jobs after a full rerun', 2, 3)):
            with self.subTest(scenario=scenario):
                built = {'github': {'run_id': '49715168513', 'run_attempt': build_attempt}}
                rerun = {'github': {'run_id': '49715168513', 'run_attempt': rerun_attempt},
                         'needs': {'ios-build': {'outputs': {'attempt': render(job(self.text, 'ios-build').split('attempt: ')[1].split('\n')[0], built)}}}}
                self.assertEqual(render(products_down, rerun), render(products_up, built))
                self.assertEqual(render(build_down, rerun), render(build_up, built))
                self.assertEqual(render(products_down, rerun), f'studio-ios-test-products-49715168513-{build_attempt}')
        # Without the output (a GitHub that dropped it) the name falls back to the shard's own attempt, as before.
        bare = {'github': {'run_id': '7', 'run_attempt': 2}, 'needs': {'ios-build': {'outputs': {}}}}
        self.assertEqual(render(products_down, bare), 'studio-ios-test-products-7-2')


if __name__ == '__main__':
    unittest.main()
