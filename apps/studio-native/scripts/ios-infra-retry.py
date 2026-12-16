#!/usr/bin/env python3
"""Tell a simulator infrastructure failure of a nightly UI shard from a test failure.

The nightly shard job runs a shard once. When it fails, `classify` reads the shard's whole output
and, when the run left one, its result bundle (`xcresulttool get test-results summary` and `tests`).
The exit code decides nothing. A shard is run once more, on a fresh simulator, only when no test
failed and the output carries one of these signatures, each measured on real runs:

  test-runner-launch       "Failed to install or launch the test runner" is the only failure in the
                           result bundle and no test case ran (run 49715168513 attempt 1, shard 3:
                           Mach error -308, (ipc/mig) server died).
  simctl-devicepair        simctl crashed with "Invalid parameter not satisfying: devicePair"
                           before any test ran and no result bundle exists (run 49715168513 attempt 1,
                           shard 5, at boot; probe run 49635483285 attempt 1, at warm-up).
  app-terminate-recovered  every error is "Failed to terminate <app>", each such test passed after
                           xcodebuild restarted, and the result bundle has no failed test.

Anything else is not retried: a failed assertion, a test over its time allowance, an unknown error,
an unreadable result bundle, or a failure of the retry itself (the workflow has one retry step).

`collect` reads the record each retried shard left (infra-retry.json) for the merge job's summary
and for the nightly failure issue.
"""
from __future__ import annotations
import argparse
import json
import os
from pathlib import Path
import re
import sys

RUNNER_LAUNCH = 'Failed to install or launch the test runner'
RUNNER_ERROR = re.compile(r'-Runner(?: \([0-9]+\))? encountered an error$')
DEVICE_PAIR = "reason: 'Invalid parameter not satisfying: devicePair'"
UNCAUGHT = "Terminating app due to uncaught exception 'NSInternalInconsistencyException'"
RESTART = 'Restarting after unexpected exit, crash, or test timeout'
ALLOWANCE = 'exceeded execution time allowance'
CASE_END = re.compile(r"^Test Case '-\[(\S+) (\S+)\]' (passed|failed|skipped) \(", re.M)
CASE_ANY = re.compile(r"^Test Case '-\[", re.M)
ERROR = re.compile(r'^.*: error: .*$', re.M)
TERMINATE = re.compile(r"^<unknown>:0: error: -\[(\S+) (\S+)\] : Failed to terminate [A-Za-z0-9.-]+:[0-9]+: "
                       r"Failed to terminate [A-Za-z0-9.-]+:[0-9]+$")
STEP = re.compile(r'^native verification: (.+)$', re.M)
SIGNATURES = ('test-runner-launch', 'simctl-devicepair', 'app-terminate-recovered')
RECORD = 'infra-retry.json'


def verdict(retry, signature, reason):
    return {'retry': retry, 'signature': signature, 'reason': reason}


def no_retry(reason):
    return verdict(False, None, reason)


def test_cases(tests):
    """Test Case nodes of an `xcresulttool get test-results tests` document, with their suite names."""
    found = []

    def walk(node, suite):
        if not isinstance(node, dict):
            raise ValueError('test node is not an object')
        kind = node.get('nodeType')
        if kind == 'Test Case':
            found.append((suite, node))
        for child in node.get('children', []):
            walk(child, node.get('name') if kind == 'Test Suite' else suite)

    nodes = tests.get('testNodes') if isinstance(tests, dict) else None
    if not isinstance(nodes, list):
        raise ValueError('no testNodes list')
    for node in nodes:
        walk(node, None)
    return found


def counts(summary):
    values = {key: summary.get(key) for key in ('failedTests', 'passedTests', 'skippedTests')}
    failures = summary.get('testFailures')
    if not all(isinstance(value, int) and value >= 0 for value in values.values()) or not isinstance(failures, list):
        raise ValueError('summary lacks test counts or testFailures')
    if not all(isinstance(row, dict) and isinstance(row.get('testName'), str) and isinstance(row.get('failureText'), str)
               for row in failures):
        raise ValueError('a test failure lacks testName or failureText')
    return values, failures


def without_bundle(log):
    if CASE_ANY.search(log):
        return no_retry('test cases ran but the shard left no result bundle')
    if DEVICE_PAIR in log and UNCAUGHT in log:
        crash = log.index(DEVICE_PAIR)
        steps = STEP.findall(log[:crash])
        where = f' during the simulator {steps[-1].removeprefix("simulator ")}' if steps else ''
        return verdict(True, 'simctl-devicepair', f'simctl crashed (devicePair){where}; no test ran')
    return no_retry('no result bundle and no known simulator failure in the output')


def runner_launch(log, values, failures, cases):
    if not failures or values['passedTests'] or values['skippedTests'] or values['failedTests'] != len(failures):
        return None
    if not all(RUNNER_ERROR.search(row['testName']) and row['failureText'].startswith(RUNNER_LAUNCH) for row in failures):
        return None
    if any(suite != 'System Failures' for suite, _ in cases) or CASE_ANY.search(log) or RUNNER_LAUNCH not in log:
        return None
    cause = re.search(r'\((Mach error [^()]*(?:\([^()]*\)[^()]*)*)\)', failures[0]['failureText'])
    detail = f' ({cause[1].strip()})' if cause else ''
    return verdict(True, 'test-runner-launch', f'the test runner did not launch{detail}; no test ran')


def terminate_recovered(log, values, failures, cases):
    if values['failedTests'] or failures:
        return None
    errors = ERROR.findall(log)
    stops = [TERMINATE.fullmatch(line) for line in errors]
    if not errors or not all(stops) or any(result == 'failed' for _, _, result in CASE_END.findall(log)):
        return None
    if ALLOWANCE in log:
        return None
    passed = {node.get('nodeIdentifier') for _, node in cases if node.get('result') == 'Passed'}
    for stop in stops:
        cls, test = stop[1].split('.')[-1], stop[2]
        after = log[log.index(stop[0]) + len(stop[0]):]
        restart = after.find(RESTART)
        if restart < 0 or f"Test Case '-[{stop[1]} {test}]' passed (" not in after[restart:]:
            return None
        if f'{cls}/{test}()' not in passed:
            return None
    names = sorted({f'{stop[1].split(".")[-1]}/{stop[2]}' for stop in stops})
    return verdict(True, 'app-terminate-recovered',
                   f'only "Failed to terminate" errors, and {", ".join(names)} passed after xcodebuild restarted; no test failed')


def classify(log, summary=None, tests=None, bundle=False):
    """The retry verdict for one failed shard: its output, and its result bundle documents if it left one."""
    if not bundle:
        return without_bundle(log)
    try:
        values, failures = counts(summary)
        cases = test_cases(tests)
    except (AttributeError, ValueError) as error:
        return no_retry(f'the result bundle could not be read ({error})')
    for rule in (runner_launch, terminate_recovered):
        found = rule(log, values, failures, cases)
        if found:
            return found
    if failures:
        first = failures[0]
        more = f' and {len(failures) - 1} more' if len(failures) > 1 else ''
        return no_retry(f'{values["failedTests"]} failed test(s) in the result bundle: '
                        f'{first["testName"]}: {first["failureText"][:200]}{more}')
    return no_retry('no failed test in the result bundle and no known simulator failure in the output')


def read_json(path):
    if path is None or not Path(path).is_file():
        return None
    try:
        return json.loads(Path(path).read_text())
    except (OSError, ValueError):
        return None


def append(variable, text):
    target = os.environ.get(variable)
    if target:
        with open(target, 'a') as handle:
            handle.write(text)


def command_classify(args):
    log = Path(args.log).read_text(errors='replace') if Path(args.log).is_file() else ''
    result = classify(log, read_json(args.summary), read_json(args.tests), bundle=args.bundle)
    record = {'shard': args.shard, 'first_exit': args.exit, **result}
    if result['retry']:
        Path(args.record).write_text(json.dumps(record, indent=1) + '\n')
        line = f'infra retry: {result["signature"]}'
        print(f'::notice title=Shard {args.shard}::{line}: {result["reason"]}. The shard runs once more on a fresh simulator.')
        append('GITHUB_STEP_SUMMARY', f'### Shard {args.shard}\n\n{line}. {result["reason"]}. '
                                      f'The first run exited {args.exit}; the shard runs once more on a fresh simulator.\n')
    else:
        print(f'Shard {args.shard} failed (exit {args.exit}) and is not retried: {result["reason"]}.')
        append('GITHUB_STEP_SUMMARY', f'### Shard {args.shard}\n\nNo infra retry: {result["reason"]}.\n')
    append('GITHUB_OUTPUT', f'retry={"yes" if result["retry"] else "no"}\n'
                            f'signature={result["signature"] or ""}\n')
    return 0


def retry_result(directory: Path):
    shard = read_json(directory / 'shard-result.json')
    if not isinstance(shard, dict) or not isinstance(shard.get('test_exit'), int):
        return 'the retry did not reach the tests'
    return 'the retry passed' if shard['test_exit'] == 0 else f'the retry failed (exit {shard["test_exit"]})'


def collect(root: Path):
    rows = []
    for record_path in sorted(root.glob(f'*/{RECORD}')):
        record = read_json(record_path)
        if not isinstance(record, dict) or record.get('signature') not in SIGNATURES or not isinstance(record.get('shard'), int):
            rows.append({'shard': None, 'signature': None, 'result': f'unreadable record in {record_path.parent.name}'})
            continue
        rows.append({'shard': record['shard'], 'signature': record['signature'], 'result': retry_result(record_path.parent)})
    return sorted(rows, key=lambda row: (row['shard'] is None, row['shard'] or 0))


def line(row):
    if row['shard'] is None:
        return f'infra retry: {row["result"]}'
    return f'Shard {row["shard"]}: infra retry: {row["signature"]}; {row["result"]}'


def command_collect(args):
    lines = [line(row) for row in collect(Path(args.artifacts))]
    for text in lines:
        print(text)
    if lines:
        append('GITHUB_STEP_SUMMARY', '### Infra retries\n\n' + ''.join(f'- {text}\n' for text in lines))
    # One line of JSON; the nightly failure issue lists these lines (nightly-failure-issue.py).
    append('GITHUB_OUTPUT', f'infra_retries={json.dumps(lines, ensure_ascii=False) if lines else ""}\n')
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest='command', required=True)
    one = commands.add_parser('classify', help='decide whether a failed shard gets its one infra retry')
    one.add_argument('--shard', type=int, required=True)
    one.add_argument('--exit', type=int, required=True, help='exit code of the first run, recorded only')
    one.add_argument('--log', required=True, help="the shard's whole output")
    one.add_argument('--bundle', action='store_true', help='the first run left a result bundle')
    one.add_argument('--summary', help='xcresulttool get test-results summary output')
    one.add_argument('--tests', help='xcresulttool get test-results tests output')
    one.add_argument('--record', required=True, help='where a retry writes its record')
    one.set_defaults(run=command_classify)
    every = commands.add_parser('collect', help='list the infra retries of every downloaded shard artifact')
    every.add_argument('--artifacts', required=True)
    every.set_defaults(run=command_collect)
    args = parser.parse_args(argv)
    return args.run(args)


if __name__ == '__main__':
    sys.exit(main())
