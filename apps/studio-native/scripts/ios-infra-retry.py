#!/usr/bin/env python3
"""Tell a simulator infrastructure failure of a nightly UI shard from a test failure.

The nightly shard job runs a shard once. When it fails, `classify` decides whether the shard runs once
more on a fresh simulator. The exit code decides nothing. Only four signatures qualify, each measured on
a real run. In the first three no test ran:

  test-runner-launch  The result bundle exists and xcresulttool read both its summary and its tests
                      tree (exit 0). Every failure is "Failed to install or launch the test runner",
                      no test case ran, and the only Failed nodes in the tree are that runner error and
                      the nodes that contain it (run 49715168513 attempt 1, shard 3: Mach error -308).
  test-runner-stalled The runner launched, but its own preparation stalled before the first test. The log and
                      the result bundle hold one failure, the same one: "The test runner crashed while
                      preparing to run tests: HPStudioUITests-Runner at -[XCTWaiter(StallHandling)
                      handleStalledWait:]". The log has no line of a test suite or test case and no
                      restarted test run, and the bundle holds no other test case (run 52222391500 shard 6,
                      where the crash report shows XCTest still loading accessibility; the log of run
                      48959155393 shard 3 has the same line).
  simctl-devicepair   No result bundle and no test case ran. The shard's last recorded step is the
                      simulator boot itself (`xcrun simctl boot` or `bootstatus`, step `boot` in
                      simulator-steps.jsonl), it exited non-zero, and its own output (`output_tail`)
                      holds the "Invalid parameter not satisfying: devicePair" crash (run 49715168513
                      attempt 1, shard 5).
  app-terminate       Tests ran, and every failure of the shard is "Failed to terminate <app>:<pid>: Failed
                      to terminate <app>:0" for the app under test (#4863). The terminate step is the
                      test's own (runs 51861215049 shard 6 and 49724908988 shard 4) or the one that
                      `app.launch()` starts with to stop the app of the step before (run 52870079941
                      shards 2, 4 and 6). In shard 6 of that run the simulator's own log shows the app
                      ended within 2 s of the request, and XCTest still failed more than a minute later. The
                      log and the result bundle must name the same failed cases, each with this one
                      failure. A log with a test over its time allowance, a restarted test run or a line
                      that says our app crashed does not count. An app that hangs every time it quits fails
                      the retry as well, and the retry's result stands; one that hangs only sometimes can
                      pass it. So the record lists each case (`terminated`): which terminate it was, the
                      process, and the longest main-thread stall the app reported during that case. For
                      'launch' the process comes from an earlier launch, often the test before, so the
                      cause can lie there and not in the named case. The record holds one run only; a
                      passed retry in a green run shows in that run's summary and shard artifact.

Anything else is not retried: a failed assertion, a test over its time allowance, a crash outside the
boot step, a run that hung anywhere else (no failed step is recorded), an unknown error, xcresulttool failing, or a
failure of the retry itself (the workflow has one retry step).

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
RUNNER_STALLED = ('The test runner crashed while preparing to run tests: '
                  'HPStudioUITests-Runner at -[XCTWaiter(StallHandling) handleStalledWait:]')
STALLED_RUNNER = re.compile(r'HPStudioUITests-Runner \([1-9][0-9]*\) encountered an error')
RUNNER_ERROR = re.compile(r'-Runner(?: \([0-9]+\))? encountered an error$')
SYSTEM_FAILURES = 'System Failures'
CONTAINERS = ('Test Plan', 'UI test bundle', 'Unit test bundle')
DEVICE_PAIR = "reason: 'Invalid parameter not satisfying: devicePair'"
UNCAUGHT = "Terminating app due to uncaught exception 'NSInternalInconsistencyException'"
BOOT_COMMANDS = ('xcrun simctl boot', 'xcrun simctl bootstatus')
CASE_ANY = re.compile(r"^Test Case '-\[", re.M)
TEST_BEGAN = re.compile(r"^\s*Test (?:Suite|Case) '", re.M)
SIGNATURES = ('test-runner-launch', 'test-runner-stalled', 'simctl-devicepair', 'app-terminate')
APP = 'ai.hypeproof.studio.mobile'
TERMINATE_FAILED = re.compile(rf'Failed to terminate {re.escape(APP)}:([1-9][0-9]*): Failed to terminate {re.escape(APP)}:0')
# A step of the test's own code has one space after its time; a step inside another one is indented further. The
# terminate that `app.launch()` starts with is the first step inside "Launch <app>".
STEP = re.compile(r'^    t = +[0-9]+\.[0-9]+s( +)(.*?)\s*$')
CASE_LINE = re.compile(r"^Test Case '-\[[\w.]*?(\w+) (\w+)\]' (started|passed|failed|skipped|exceeded)\b")
CASE_ERROR = re.compile(r'^<unknown>:0: error: -\[[\w.]*?(\w+) (\w+)\] : (.*?)\s*$')
# "<app> crashed in ...", "HPStudio (123) crashed ..." or "Crash: HPStudio (123): ...", with or without "error:"; not the test runner.
APP_CRASHED = re.compile(rf'(?:{re.escape(APP)}|\bHPStudio)(?![\w.-])[^\n]{{0,40}}\bcrashed\b'
                         rf'|\bCrash: (?:{re.escape(APP)}|HPStudio)(?![\w.-])')
# The app's own report of a main-thread stall (TeamRequestsView.swift), which XCTest logs as a warning of the case.
STALL = re.compile(r'^<unknown>:0: warning: -\[[\w.]*?(\w+) (\w+)\] : HPStudio main stall(?: \(ongoing\))?: ([0-9]+) ms ')
RESTARTED = 'Restarting after unexpected exit, crash, or test timeout'
RECORD = 'infra-retry.json'


def verdict(retry, signature, reason, **more):
    return {'retry': retry, 'signature': signature, 'reason': reason, **more}


def no_retry(reason):
    return verdict(False, None, reason)


def nodes(tests):
    """Every node of an `xcresulttool get test-results tests` document, with the suite that holds it."""
    found = []

    def walk(node, suite):
        if not isinstance(node, dict) or not isinstance(node.get('children', []), list):
            raise ValueError('a test node is not an object')
        found.append((suite, node))
        for child in node.get('children', []):
            walk(child, node.get('name') if node.get('nodeType') == 'Test Suite' else suite)

    roots = tests.get('testNodes') if isinstance(tests, dict) else None
    if not isinstance(roots, list) or not roots:
        raise ValueError('no testNodes list')
    for node in roots:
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


def runner_error(suite, node, expected=lambda message: message.startswith(RUNNER_LAUNCH)):
    """The runner failure as the tests tree records it: by default the launch failure."""
    messages = [child.get('name', '') for child in node.get('children', []) if child.get('nodeType') == 'Failure Message']
    return (node.get('nodeType') == 'Test Case' and suite == SYSTEM_FAILURES and RUNNER_ERROR.search(node.get('name', ''))
            and messages and all(expected(message) for message in messages))


def allowed_failed(suite, node):
    kind = node.get('nodeType')
    return (kind in CONTAINERS or (kind == 'Test Suite' and node.get('name') == SYSTEM_FAILURES)
            or runner_error(suite, node))


def runner_stalled(log, values, failures, tree):
    """The one failure of the shard is XCTest's own stalled wait before the first test, in the log and in the bundle."""
    if (len(failures) != 1 or values != {'failedTests': 1, 'passedTests': 0, 'skippedTests': 0}
            or failures[0]['failureText'] != RUNNER_STALLED or not STALLED_RUNNER.fullmatch(failures[0]['testName'])):
        return False
    name = failures[0]['testName']
    errors = [line.strip() for line in log.splitlines() if 'encountered an error' in line or 'error: ' in line]
    if errors != [f'{name} ({RUNNER_STALLED})'] or TEST_BEGAN.search(log) or RESTARTED in log:
        return False
    cases = [(suite, node) for suite, node in tree if node.get('nodeType') == 'Test Case']
    if len(cases) != 1 or cases[0][1].get('name') != name or not runner_error(*cases[0], RUNNER_STALLED.__eq__):
        return False
    messages = sum(node.get('nodeType') == 'Failure Message' for _, node in tree)
    return messages == 1 and cases[0][1].get('result') == 'Failed' and all(
        node['result'] == 'Failed' and (node is cases[0][1] or allowed_failed(suite, node))
        for suite, node in tree if node.get('result') is not None)


def terminate_place(before, step, pid):
    """Which terminate of the app the step is: the 'test' asked for it, or 'launch' did as its first step."""
    if not step or step[2] != f'Terminate {APP}:{pid}':
        return None
    if step[1] == ' ':
        return 'test'
    return 'launch' if before and before[2] == f'Launch {APP}' and len(before[1]) + 4 == len(step[1]) else None


def terminate_failures_in_log(log):
    """{'Class/test()': (pid, 'test' or 'launch')} of the cases that failed only because the app could not be
    terminated, at the test's own terminate step or at the one inside `app.launch()`; None if the log holds any
    other failure."""
    if RESTARTED in log or APP_CRASHED.search(log):
        return None
    case, before, step, errors, failed = None, None, None, {}, []
    for line in log.splitlines():
        event = CASE_LINE.match(line)
        if event:
            name = f'{event[1]}/{event[2]}()'
            if event[3] == 'exceeded':
                return None
            if event[3] == 'failed':
                failed.append(name)
            case, before, step = (name if event[3] == 'started' else None), None, None
            continue
        if STEP.match(line):
            before, step = step, STEP.match(line)
            continue
        if 'error: ' not in line:
            continue
        error = CASE_ERROR.match(line)
        message = error and TERMINATE_FAILED.fullmatch(error[3])
        place = message and terminate_place(before, step, message[1])
        if not (place and f'{error[1]}/{error[2]}()' == case and case not in errors):
            return None
        errors[case] = (message[1], place)
    return errors if errors and sorted(failed) == sorted(errors) else None


def longest_stalls(log):
    """{'Class/test()': ms} of the longest main-thread stall the app reported during each case."""
    stalls = {}
    for line in log.splitlines():
        found = STALL.match(line)
        if found:
            case = f'{found[1]}/{found[2]}()'
            stalls[case] = max(stalls.get(case, 0), int(found[3]))
    return stalls


def terminate_failures(log, values, failures, tree):
    """The same cases if the result bundle agrees with the log: those cases failed, each with that one message,
    and nothing else did."""
    found = terminate_failures_in_log(log)
    if not found or values['failedTests'] != len(failures) or len(failures) != len(found):
        return None

    def expected(case, text):
        message = TERMINATE_FAILED.fullmatch(text) if isinstance(text, str) else None
        return bool(message) and case in found and found[case][0] == message[1]

    if ({row.get('testIdentifierString') for row in failures} != set(found)
            or not all(expected(row['testIdentifierString'], row['failureText']) for row in failures)):
        return None
    suites, cases = {case.split('/')[0] for case in found}, []
    messages = sum(node.get('nodeType') == 'Failure Message' for _, node in tree)
    for _, node in tree:
        if node.get('result') in ('Passed', 'Skipped', None):
            continue
        kind, name = node.get('nodeType'), node.get('name')
        if node['result'] == 'Failed' and (kind in CONTAINERS or (kind == 'Test Suite' and name in suites)):
            continue
        texts = [child.get('name') for child in node.get('children', []) if child.get('nodeType') == 'Failure Message']
        if not (node['result'] == 'Failed' and kind == 'Test Case' and len(texts) == 1
                and expected(node.get('nodeIdentifier'), texts[0])):
            return None
        cases.append(node['nodeIdentifier'])
    return found if sorted(cases) == sorted(found) and messages == len(found) else None


def with_bundle(log, summary, tests):
    try:
        values, failures = counts(summary)
        tree = nodes(tests)
    except (AttributeError, ValueError) as error:
        return no_retry(f'the result bundle could not be read ({error})')
    cases = [(suite, node) for suite, node in tree if node.get('nodeType') == 'Test Case']
    launch = (failures and not values['passedTests'] and not values['skippedTests'] and values['failedTests'] == len(failures)
              and all(RUNNER_ERROR.search(row['testName']) and row['failureText'].startswith(RUNNER_LAUNCH) for row in failures)
              and cases and all(runner_error(suite, node) for suite, node in cases)
              and all(allowed_failed(suite, node) for suite, node in tree if node.get('result') == 'Failed')
              and RUNNER_LAUNCH in log and not CASE_ANY.search(log))
    if launch:
        cause = re.search(r'\((Mach error [^()]*(?:\([^()]*\)[^()]*)*)\)', failures[0]['failureText'])
        detail = f' ({cause[1].strip()})' if cause else ''
        return verdict(True, 'test-runner-launch', f'the test runner did not launch{detail}; no test ran')
    if runner_stalled(log, values, failures, tree):
        return verdict(True, 'test-runner-stalled', 'the test runner stalled while it prepared to run tests; no test ran')
    terminated = terminate_failures(log, values, failures, tree)
    if terminated:
        stalls = longest_stalls(log)
        rows = [{'case': case, 'step': place, 'pid': int(pid), 'longest_stall_ms': stalls.get(case, 0)}
                for case, (pid, place) in sorted(terminated.items())]
        return verdict(True, 'app-terminate', f'the simulator could not terminate the app ({", ".join(sorted(terminated))}); '
                                              f'no other failure', terminated=rows)
    if failures:
        first = failures[0]
        more = f' and {len(failures) - 1} more' if len(failures) > 1 else ''
        return no_retry(f'{values["failedTests"]} failed test(s) in the result bundle: '
                        f'{first["testName"]}: {first["failureText"][:200]}{more}')
    return no_retry('no failed test in the result bundle and no known simulator failure')


def last_step(steps):
    if not isinstance(steps, list) or not steps or not all(isinstance(row, dict) for row in steps):
        return None
    return steps[-1]


def without_bundle(log, steps):
    if CASE_ANY.search(log):
        return no_retry('test cases ran but the shard left no result bundle')
    row = last_step(steps)
    if row is None:
        return no_retry('no result bundle and no recorded simulator step')
    status = re.fullmatch(r'exit (-?[0-9]+)', str(row.get('outcome', '')))
    output = row.get('output_tail') if isinstance(row.get('output_tail'), str) else ''
    if not (row.get('step') == 'boot' and row.get('command') in BOOT_COMMANDS and status and int(status[1]) != 0):
        return no_retry(f'no result bundle, and the last recorded step ({row.get("step")}: {row.get("command")}, '
                        f'{row.get("outcome")}) is not a failed simulator boot')
    if DEVICE_PAIR not in output or UNCAUGHT not in output:
        return no_retry(f'{row["command"]} failed ({row["outcome"]}) without the devicePair crash in its output')
    return verdict(True, 'simctl-devicepair', f'{row["command"]} crashed ({row["outcome"]}, devicePair) at boot; no test ran')


def classify(log, summary=None, tests=None, *, bundle=False, steps=None, tool_exits=(0, 0)):
    """The retry verdict for one failed shard: its output, its result bundle documents and the exit codes of
    the xcresulttool calls that wrote them if it left a bundle, and its simulator-steps.jsonl rows."""
    if bundle:
        if any(code != 0 for code in tool_exits):
            return no_retry(f'xcresulttool did not read the result bundle (exit {" and ".join(map(str, tool_exits))})')
        return with_bundle(log, summary, tests)
    return without_bundle(log, steps)


def read_json(path):
    if path is None or not Path(path).is_file():
        return None
    try:
        return json.loads(Path(path).read_text())
    except (OSError, ValueError):
        return None


def read_steps(path):
    if path is None or not Path(path).is_file():
        return None
    try:
        return [json.loads(line) for line in Path(path).read_text().splitlines() if line.strip()]
    except (OSError, ValueError):
        return None


def append(variable, text):
    target = os.environ.get(variable)
    if target:
        with open(target, 'a') as handle:
            handle.write(text)


def command_classify(args):
    log = Path(args.log).read_text(errors='replace') if Path(args.log).is_file() else ''
    result = classify(log, read_json(args.summary), read_json(args.tests), bundle=args.bundle,
                      steps=read_steps(args.steps), tool_exits=(args.summary_exit, args.tests_exit))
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
    """The whole retry step's result: ios-infra-retry.sh run writes the exit of every check in it."""
    try:
        text = (directory / 'shard-exit.txt').read_text().strip()
    except OSError:
        return 'the retry failed (no exit recorded)'
    if text == '0':
        return 'the retry passed'
    return f'the retry failed (exit {text})' if re.fullmatch(r'[0-9]{1,3}', text) else 'the retry failed (unreadable exit)'


def terminate_count(record):
    """'2 tests, 1 inside launch, longest app stall 22.2 s' for an app-terminate record that lists its cases, else ''."""
    cases = record.get('terminated')
    if not isinstance(cases, list) or not cases or not all(isinstance(row, dict) for row in cases):
        return ''
    stall = max((row['longest_stall_ms'] for row in cases if isinstance(row.get('longest_stall_ms'), int)), default=0)
    return (f'{len(cases)} test{"s" if len(cases) > 1 else ""}, {sum(row.get("step") == "launch" for row in cases)} inside launch'
            + (f', longest app stall {stall / 1000:.1f} s' if stall else ''))


def collect(root: Path):
    rows = []
    for record_path in sorted(root.glob(f'*/{RECORD}')):
        record = read_json(record_path)
        if not isinstance(record, dict) or record.get('signature') not in SIGNATURES or not isinstance(record.get('shard'), int):
            rows.append({'shard': None, 'signature': None, 'result': f'unreadable record in {record_path.parent.name}'})
            continue
        rows.append({'shard': record['shard'], 'signature': record['signature'], 'result': retry_result(record_path.parent),
                     'terminated': terminate_count(record)})
    return sorted(rows, key=lambda row: (row['shard'] is None, row['shard'] or 0))


def line(row):
    if row['shard'] is None:
        return f'infra retry: {row["result"]}'
    count = f' ({row["terminated"]})' if row['terminated'] else ''
    return f'Shard {row["shard"]}: infra retry: {row["signature"]}{count}; {row["result"]}'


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
    one.add_argument('--steps', help="the shard's simulator-steps.jsonl")
    one.add_argument('--bundle', action='store_true', help='the first run left a result bundle')
    one.add_argument('--summary', help='xcresulttool get test-results summary output')
    one.add_argument('--summary-exit', type=int, default=0, help='exit code of that xcresulttool call')
    one.add_argument('--tests', help='xcresulttool get test-results tests output')
    one.add_argument('--tests-exit', type=int, default=0, help='exit code of that xcresulttool call')
    one.add_argument('--record', required=True, help='where a retry writes its record')
    one.set_defaults(run=command_classify)
    every = commands.add_parser('collect', help='list the infra retries of every downloaded shard artifact')
    every.add_argument('--artifacts', required=True)
    every.set_defaults(run=command_collect)
    args = parser.parse_args(argv)
    return args.run(args)


if __name__ == '__main__':
    sys.exit(main())
