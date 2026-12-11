#!/usr/bin/env python3
"""Owned, bounded live iOS capture. Credentials arrive through the test runner environment."""
import importlib.util
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import time

ROOT = Path(os.environ['GITHUB_WORKSPACE'])
OUT = Path(os.environ['RUNNER_TEMP']) / 'store-media-private'
OUT.mkdir(exist_ok=True)
OWNER = 'codex:01a263e7-15c3-70d2-abfe-e6b2ceed4582'
credentials = {'email': os.environ['TEST_RUNNER_HP_REVIEW_EMAIL'], 'password': os.environ['TEST_RUNNER_HP_REVIEW_PASSWORD']}
assert all(credentials.values()), 'Review credentials unavailable'
env = os.environ.copy()
env['TEST_RUNNER_HP_REVIEW_EMAIL'] = credentials['email']
env['TEST_RUNNER_HP_REVIEW_PASSWORD'] = credentials['password']
spec = importlib.util.spec_from_file_location('scrub', ROOT / 'apps/studio-native/scripts/scrub-signin-log.py')
scrub = importlib.util.module_from_spec(spec)
spec.loader.exec_module(scrub)
values = list(credentials.values())
receipt = {'owner': OWNER, 'app_source': '6b96720f395262119da367fbb60ecd906ab23a60', 'capture_source': os.environ['GITHUB_SHA'], 'devices': [], 'cleanup': []}
active = video = None
device = None

def command(args, check=True):
    return subprocess.run(args, text=True, capture_output=True, check=check)

def stop(proc):
    if proc and proc.poll() is None:
        proc.send_signal(signal.SIGINT)
        try:
            proc.wait(timeout=20)
        except subprocess.TimeoutExpired:
            proc.terminate()
            proc.wait(timeout=15)

def interrupted(signum, frame):
    raise InterruptedError('Capture interrupted')

signal.signal(signal.SIGTERM, interrupted)
signal.signal(signal.SIGINT, interrupted)
failed = False
try:
    selection = subprocess.run(['python3', str(ROOT / 'apps/studio-native/scripts/select-ios-simulator.py'), command(['xcrun', '--sdk', 'iphonesimulator', '--show-sdk-version']).stdout.strip()], input=command(['xcrun', 'simctl', 'list', 'runtimes', '--json']).stdout, text=True, capture_output=True, check=True).stdout.split()
    for label, kind in [('iphone', selection[0])]:
        dest = OUT / label
        dest.mkdir(exist_ok=True)
        markers = dest / 'markers'
        markers.mkdir(exist_ok=True)
        if list(markers.iterdir()):
            raise RuntimeError('Existing capture markers: refuse to overwrite an earlier run')
        device = command(['xcrun', 'simctl', 'create', 'HP Store Media 01a263e7 ' + label,
                          kind, selection[1]]).stdout.strip()
        row = {'device': label, 'uuid': device, 'captures': [], 'test_exit': None}
        receipt['devices'].append(row)
        (OUT / 'capture-receipt.json').write_text(json.dumps(receipt, indent=2))
        command(['xcrun', 'simctl', 'boot', device])
        command(['xcrun', 'simctl', 'bootstatus', device, '-b'])
        command(['xcrun', 'simctl', 'status_bar', device, 'override', '--time', '9:41',
                 '--batteryState', 'charged', '--batteryLevel', '100'], check=False)
        env['TEST_RUNNER_HP_MEDIA_MARKERS'] = str(markers)
        raw = dest / 'private-xctest.log'
        result = dest / 'private.xcresult'
        with raw.open('w') as log:
            raw.chmod(0o600)
            active = subprocess.Popen(['xcodebuild', 'test-without-building', '-xctestrun',
                str(next((Path(os.environ['HPS_MEDIA_DERIVED']) / 'Build/Products').glob('*.xctestrun'))),
                '-destination', 'platform=iOS Simulator,id=' + device,
                '-only-testing:HPStudioUITests/StudioSignInBoundaryTests/testSystemBrowserOpensLiveSignInPageAndCancelReturnsToApp',
                '-only-testing:HPStudioUITests/StudioStoreMediaTests/testCaptureStoreMedia',
                '-parallel-testing-enabled', 'NO', '-resultBundlePath', str(result)],
                env=env, stdout=log, stderr=subprocess.STDOUT)
            deadline = time.monotonic() + 720
            while active.poll() is None:
                if time.monotonic() > deadline:
                    raise TimeoutError('Owned capture exceeded 12 minutes')
                for name in ['01-welcome', '01-review-form', '01-email-focus', '02-conversation', 'rec-start', '03-ai-consent', '04-live-reply', 'rec-stop']:
                    marker = markers / name
                    if not marker.exists() or (markers / (name + '.done')).exists():
                        continue
                    if name == 'rec-start':
                        video = subprocess.Popen(['xcrun', 'simctl', 'io', device, 'recordVideo',
                            '--codec=h264', str(dest / 'live-conversation.mp4')],
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                        time.sleep(1)
                    elif name == 'rec-stop':
                        stop(video)
                        video = None
                    else:
                        time.sleep(3)
                        command(['xcrun', 'simctl', 'io', device, 'screenshot', str(dest / (name + '.png'))])
                        row['captures'].append(name)
                    (markers / (name + '.done')).touch()
                time.sleep(0.2)
            row['test_exit'] = active.returncode
            active = None
        stop(video)
        video = None
        text = raw.read_text(errors='replace')
        diagnostics = [line for line in text.splitlines() if any(tag in line for tag in ['error:', 'Assertion Failure', 'Failed to']) and not scrub.leaks(line, values) and not scrub.TYPED.search(line)]
        (dest / 'failure-diagnostics.log').write_text('\n'.join(diagnostics) + '\n')
        safe = scrub.scrub(text, values)
        (dest / 'test-result.log').write_text(safe)
        row['credential_prefix_scan'] = not any(len(v) >= 4 and v[:4] in safe for v in values)
        row['test_pass'] = row['test_exit'] == 0 and 'passed' in safe and '04-live-reply' in row['captures']
        raw.unlink()
        if result.exists():
            shutil.rmtree(result)
        command(['xcrun', 'simctl', 'shutdown', device], check=False)
        deleted = command(['xcrun', 'simctl', 'delete', device], check=False)
        receipt['cleanup'].append({'simulator': device, 'deleted': deleted.returncode == 0})
        device = None
        if not row['test_pass'] or not row['credential_prefix_scan']:
            failed = True
            break
except BaseException as error:
    failed = True
    receipt['error'] = type(error).__name__
finally:
    stop(active)
    stop(video)
    if device:
        command(['xcrun', 'simctl', 'shutdown', device], check=False)
        deleted = command(['xcrun', 'simctl', 'delete', device], check=False)
        receipt['cleanup'].append({'simulator': device, 'deleted': deleted.returncode == 0})
    for label in ['iphone', 'ipad']:
        dest = OUT / label
        raw = dest / 'private-xctest.log'
        if raw.exists():
            safe = scrub.scrub(raw.read_text(errors='replace'), values)
            (dest / 'test-result.log').write_text(safe)
            raw.unlink()
        result = dest / 'private.xcresult'
        if result.exists():
            shutil.rmtree(result)
    receipt['status'] = 'FAIL' if failed else 'PASS'
    (OUT / 'capture-receipt.json').write_text(json.dumps(receipt, indent=2) + '\n')
    print(json.dumps({'status': receipt['status'], 'test_exit': [d['test_exit'] for d in receipt['devices']]}))
sys.exit(1 if failed else 0)
