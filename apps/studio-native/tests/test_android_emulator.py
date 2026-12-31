"""Actual bootstrap subprocess controls with a stateful SDK boundary, not Android acceptance."""
import gzip
import json
import importlib.util
import os
from pathlib import Path
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
FIXTURES = Path(__file__).resolve().parent / "fixtures"
RETRY_FIXTURE = FIXTURES / "android-compositing-loss-49941788468.txt"
# A product failure that finishes after the five losses of RETRY_FIXTURE.
PRODUCT_FAILURE = ("INSTRUMENTATION_STATUS: class=ai.hypeproof.studio.mobile.ConversationHistoryTest\n"
                   "INSTRUMENTATION_STATUS: test=draftSurvivesRotation\nINSTRUMENTATION_STATUS_CODE: 1\n"
                   "INSTRUMENTATION_STATUS: class=ai.hypeproof.studio.mobile.ConversationHistoryTest\n"
                   "INSTRUMENTATION_STATUS: test=draftSurvivesRotation\n"
                   "INSTRUMENTATION_STATUS: stack=java.lang.AssertionError: draft changed after rotation\n"
                   "INSTRUMENTATION_STATUS_CODE: -2\n")
SCREEN_FIXTURE = FIXTURES / "android-compositing-loss-49941788468-screen.raw.gz"
MOCK = r'''#!/usr/bin/env python3
import json,os,pathlib,signal,socket,subprocess,sys,time
s=pathlib.Path(os.environ['MOCK_STATE']); mode=os.environ['MOCK_MODE']
tool=pathlib.Path(sys.argv[0]).name; args=sys.argv[1:]
with (s/'calls.jsonl').open('a') as f: f.write(json.dumps([tool,*args])+'\n')
def publish(name,value,delay=0):
 temporary=s/(name+'.publishing'); temporary.write_text(value); time.sleep(delay); os.replace(temporary, s/name)
if args in [['version'],['-version']]:print('synthetic SDK fixture 1');sys.exit(0)
if tool=='adb' and args[:1]==['-L']:
 if mode=='adb_early_exit':sys.exit(7)
 assert args[1].startswith('tcp:') and args[1].count(':')==1 and args[2:]==['nodaemon','server']
 port=int(args[1].split(':')[1]);listener=socket.socket()
 listener.bind(('0.0.0.0' if mode=='adb_wildcard' else '127.0.0.1',port))
 publish('adb-pid',str(os.getpid()));publish('adb-port',str(port))
 listener.listen()
 while True:time.sleep(.02)
if tool=='avdmanager':
 name=args[args.index('--name')+1]; p=pathlib.Path(os.environ['ANDROID_AVD_HOME'])/(name+'.avd');p.mkdir()
 (p/'config.ini').write_text('fixture=1\n')
elif tool=='emulator':
 assert os.environ['ANDROID_ADB_SERVER_PORT']==(s/'adb-port').read_text()
 assert os.environ['ADB_SERVER_SOCKET']=='tcp:127.0.0.1:'+(s/'adb-port').read_text()
 publish('pid',str(os.getpid()))
 if mode=='held_name_publication':
  (s/'name.publishing').write_text('')
  deadline=time.monotonic()+2
  while not (s/'name-read-before-publish').exists():
   if time.monotonic()>deadline:sys.exit(8)
   time.sleep(.01)
 publish('name',args[args.index('-avd')+1],float(os.environ.get('MOCK_NAME_DELAY','0')))
 def stop(*_):
  if (s/'keep-port').exists() and not (s/'port-kept').exists():
   # The port outlives the first emulator, outside its process group.
   port=int(args[args.index('-port')+1])+1
   child=subprocess.Popen([sys.executable,'-c',"import os,pathlib,socket,sys,time; s=pathlib.Path(os.environ['MOCK_STATE']); k=socket.socket(); k.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1); k.bind(('127.0.0.1',int(sys.argv[1]))); k.listen(); (s/'port-kept').touch(); time.sleep(float((s/'keep-port').read_text()))",str(port)],start_new_session=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
   (s/'child-pid').write_text(str(child.pid))
   while not (s/'port-kept').exists() and child.poll() is None:time.sleep(.01)
  (s/'stopped').write_text('owned emulator terminated');sys.exit(0)
 signal.signal(signal.SIGTERM,stop)
 if mode in ['resistant_child','leader_already_exited']:
  child=subprocess.Popen([sys.executable,'-c',"import signal,time,pathlib,os; signal.signal(signal.SIGTERM,signal.SIG_IGN); pathlib.Path(os.environ['MOCK_STATE'],'child-ready').touch(); time.sleep(60)"])
  (s/'child-pid').write_text(str(child.pid))
  while not (s/'child-ready').exists():time.sleep(.01)
  if mode=='leader_already_exited':sys.exit(7)
 if mode=='child_exit': time.sleep(.1);sys.exit(7)
 while True:time.sleep(.02)
elif tool=='adb':
 assert os.environ['ADB_SERVER_SOCKET']=='tcp:127.0.0.1:'+(s/'adb-port').read_text()
 assert os.environ['ANDROID_ADB_SERVER_PORT']==(s/'adb-port').read_text()
 os.kill(int((s/'adb-pid').read_text()),0)
 args=args[2:]
 if not (s/'name').exists():
  if mode=='held_name_publication':(s/'name-read-before-publish').touch()
  sys.exit(1)
 if mode=='failed_test_hung_diagnostics' and (s/'verification').exists():
  (s/'diagnostic-started').touch()
  print('partial failure diagnostic',flush=True);time.sleep(60)
 if args==['emu','avd','name']:print('foreign-avd' if mode=='foreign_serial' else (s/'name').read_text());print('OK')
 elif args==['shell','getprop','ro.kernel.qemu']:print('0' if mode=='not_emulator' else '1')
 elif args==['shell','getprop','sys.boot_completed']:
  if mode=='hung_adb':print('partial adb observation',flush=True);time.sleep(60)
  print('0' if mode=='boot_timeout' else '1')
 elif args==['shell','dumpsys','window']:
  n=int((s/'windows').read_text())+1 if (s/'windows').exists() else 1;(s/'windows').write_text(str(n))
  focus='Window{123 u0 launcher/.Home}'
  if mode=='no_focus' or (mode=='unstable' and n in [1,3]):focus='null'
  if mode=='foreign_anr':focus='Window{123 u0 Application Not Responding: com.google.android.apps.nexuslauncher}'
  if mode=='studio_anr':focus='Window{123 u0 Application Not Responding: ai.hypeproof.studio.mobile.preview}'
  print('mCurrentFocus='+focus+'\nisKeyguardShowing=false')
 elif args==['shell','dumpsys','power']:print('mWakefulness=Awake')
 elif args==['shell','getprop','ro.build.fingerprint']:print('fixture fingerprint')
 elif args==['shell','device_config','set_sync_disabled_for_tests','persistent']:
  if mode!='sync_not_disabled':(s/'sync').write_text('persistent')
 elif args==['shell','device_config','get_sync_disabled_for_tests']:print((s/'sync').read_text() if (s/'sync').exists() else 'none')
 elif args[:1]==['logcat'] and '-d' not in args:
  (s/'logcat-pid').write_text(str(os.getpid()))
  print('11-26 11:58:57.000 552 572 V WindowManager: stream line before tests',flush=True)
  if mode=='logcat_exits':sys.exit(3)
  while not (s/'verification').exists():time.sleep(.01)
  print('11-26 11:59:02.000 552 572 V WindowManager: stream line during tests',flush=True)
  if (s/'logcat-extra').exists():print((s/'logcat-extra').read_text(),end='',flush=True)
  while True:time.sleep(.02)
 elif args[:3]==['shell','pm','disable-user']:
  pkg=args[-1]
  if mode=='messaging_absent':print('Exception occurred while executing \'disable-user\':\njava.lang.IllegalArgumentException: Unknown package: '+pkg);sys.exit(255)
  elif mode=='disable_fails':print('Error: java.lang.SecurityException: Shell cannot change component state');sys.exit(1)
  else:print('Package '+pkg+' new state: disabled-user')
 elif args==['exec-out','screencap'] and (s/'screen.raw').exists():
  (s/'screencaps').open('a').write('raw\n');sys.stdout.buffer.write((s/'screen.raw').read_bytes());sys.stdout.flush()
 else:print('retained diagnostic fixture')
'''
VERIFY = r'''#!/bin/bash
printf 'started %s\n' "$*" >> "$MOCK_STATE/phases"
if [ "${1:-}" = build ]; then exit 0; fi
printf 'started %s\n' "$*" >> "$MOCK_STATE/verification"
if [ "$MOCK_MODE" = compositing ]; then
  # Attempt N reads native-ui-N.log; hold-N keeps it running so only the runner can stop it.
  attempt=$(grep -c 'started device' "$MOCK_STATE/verification")
  if [ -f "$MOCK_STATE/native-ui-$attempt.log" ]; then
    log="$(dirname "$0")/../evidence/android/native-ui.log"
    mkdir -p "$(dirname "$log")"; cp "$MOCK_STATE/native-ui-$attempt.log" "$log"
    # on-term-N.log: lines the instrumentation wrote after the runner read the log, while it
    # took its screencap. They reach the log as the runner stops the verifier.
    if [ -f "$MOCK_STATE/on-term-$attempt.log" ]; then
      trap 'cat "$MOCK_STATE/on-term-'"$attempt"'.log" >> "$log"; exit 143' TERM
    fi
    if [ -f "$MOCK_STATE/hold-$attempt" ]; then sleep 60; fi
    exit 1
  fi
  exit 0
fi
if [ "$MOCK_MODE" = verify_failure ] || [ "$MOCK_MODE" = failed_test_hung_diagnostics ]; then exit 23; fi
if [ -f "$MOCK_STATE/native-ui.log" ]; then
  mkdir -p "$(dirname "$0")/../evidence/android"; cp "$MOCK_STATE/native-ui.log" "$(dirname "$0")/../evidence/android/native-ui.log"
fi
if [ "$MOCK_MODE" = verify_ui_failure ]; then sleep .3; exit 1; fi
if [ "$MOCK_MODE" = emulator_dies_in_test ]; then kill -TERM "$(cat "$MOCK_STATE/pid")"; sleep 2; fi
if [ "$MOCK_MODE" = adb_dies_in_test ]; then kill -TERM "$(cat "$MOCK_STATE/adb-pid")"; sleep 2; fi
if [ "$MOCK_MODE" = native_and_adb_fail ]; then kill -TERM "$(cat "$MOCK_STATE/adb-pid")"; exit 23; fi
if [ "$MOCK_MODE" = native_term ]; then kill -TERM $$; fi
if [ "$MOCK_MODE" = interrupt_test ] || [ "$MOCK_MODE" = test_timeout ]; then sleep 60; fi
exit 0
'''


class AndroidEmulatorBootstrap(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.native = self.root / "native"
        scripts = self.native / "scripts"; scripts.mkdir(parents=True)
        for name in ("android-emulator.py", "android-environment.py"):
            shutil.copyfile(SCRIPTS / name, scripts / name)
        (scripts / "android-verify.sh").write_text(VERIFY)
        self.sdk = self.root / "sdk"
        for name in ("cmdline-tools/latest/bin/avdmanager", "emulator/emulator", "platform-tools/adb"):
            p = self.sdk / name; p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(MOCK); p.chmod(0o755)
        self.state = self.root / "state"; self.state.mkdir()
        self.children = []
        self.port = None
        for port in range(5554, 5682, 2):
            with socket.socket() as first, socket.socket() as second:
                try:
                    first.bind(("127.0.0.1", port)); second.bind(("127.0.0.1", port + 1))
                    self.port = port; break
                except OSError:
                    continue
        self.assertIsNotNone(self.port)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0)); self.adb_port = sock.getsockname()[1]

    def tearDown(self):
        for child in self.children:
            if child.poll() is None:
                child.terminate(); child.wait(timeout=8)
        if (self.state / "child-pid").exists():
            try: os.kill(int((self.state / "child-pid").read_text()), signal.SIGKILL)
            except ProcessLookupError: pass
        self.temp.cleanup()

    def start(self, mode, boot=3, test=3, routing=None, injection=None, adapter_timeout=None, adapter_source=None, name_delay=0):
        entry = self.native / "scripts/android-emulator.py"
        if injection:
            driver = self.root / "inject.py"
            driver.write_text("import importlib.util\ns=importlib.util.spec_from_file_location('bootstrap'," + repr(str(entry)) + ")\nm=importlib.util.module_from_spec(s);s.loader.exec_module(m)\n" + injection + "\nraise SystemExit(m.main())\n")
            entry = driver
        if adapter_timeout:
            driver = self.root / "adapter-driver.py"
            driver.write_text("import importlib.util,pathlib,sys\ns=importlib.util.spec_from_file_location('adapter'," + repr(str(adapter_source or SCRIPTS / 'foundry-native-acceptance.py')) + ")\nm=importlib.util.module_from_spec(s);s.loader.exec_module(m)\nr=m.invoke([sys.executable," + repr(str(entry)) + ",*sys.argv[1:]],pathlib.Path(" + repr(str(self.root)) + "),pathlib.Path(" + repr(str(self.root / 'outer.log')) + ")," + str(adapter_timeout) + ")\nraise SystemExit(r['exit_code'])\n")
            entry = driver
        env = dict(os.environ, MOCK_STATE=str(self.state), MOCK_MODE=mode, MOCK_NAME_DELAY=str(name_delay),
                   PYTHONDONTWRITEBYTECODE="1")
        for key in ("ADB_SERVER_SOCKET", "ANDROID_ADB_SERVER_PORT", "ANDROID_ADB_SERVER_ADDRESS"):
            env.pop(key, None)
        env.update(routing or {})
        p = subprocess.Popen([sys.executable, str(entry),
                              "--sdk-root", str(self.sdk), "--work-dir", str(self.root / "work"),
                              "--adb-port", str(self.adb_port),
                              "--port", str(self.port), "--boot-timeout", str(boot),
                              "--test-timeout", str(test), "--poll-interval", ".01"],
                             env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        self.children.append(p)
        return p

    def finish(self, process, timeout=10):
        stdout, stderr = process.communicate(timeout=timeout)
        self.output = stdout.decode() + stderr.decode()
        self.stdout = stdout.decode()
        path = self.native / "evidence/android/bootstrap/receipt.json"
        self.assertTrue(path.exists(), (stdout + stderr).decode())
        receipt = json.loads(path.read_text())
        path = self.state / "calls.jsonl"
        calls = [json.loads(s) for s in path.read_text().splitlines()] if path.exists() else []
        self.assertFalse(any("82" in c or "KEYCODE_MENU" in c or "force-stop" in c for c in calls))
        self.assertTrue(receipt["emulator_reaped"])
        self.assertTrue(receipt["adb_server_reaped"])
        if (self.state / "adb-pid").exists():
            with self.assertRaises(ProcessLookupError): os.kill(int((self.state / "adb-pid").read_text()), 0)
        if (self.state / "pid").exists():
            with self.assertRaises(ProcessLookupError): os.kill(int((self.state / "pid").read_text()), 0)
        return process.returncode, receipt, calls

    def test_ready_requires_stable_focus_then_runs_existing_verifier_once(self):
        code, receipt, calls = self.finish(self.start("unstable"))
        self.assertEqual(code, 0)
        self.assertGreaterEqual(int((self.state / "windows").read_text()), 6)
        self.assertTrue(receipt["verification_started"])
        self.assertEqual((self.state / "verification").read_text(), "started device\n")
        self.assertEqual((self.state / "phases").read_text(), "started build\nstarted device\n")
        self.assertEqual(receipt["build"], "PASS")
        self.assertEqual(receipt["stable_focus_observations"], 3)
        self.assertEqual(receipt["adb_listener"]["address"], "127.0.0.1")
        self.assertEqual(receipt["adb_listener"]["pid"], receipt["adb_server_pid"])
        self.assertTrue(all(value == "PASS" for value in receipt["phases"].values()))
        self.assertTrue((self.state / "stopped").exists())
        self.assertIn(["adb", "-s", f"emulator-{self.port}", "shell", "input", "keyevent", "KEYCODE_WAKEUP"], calls)

    def test_sdk_fixture_publishes_complete_identity_after_an_early_read(self):
        code, receipt, _ = self.finish(self.start("held_name_publication"))
        self.assertEqual(code, 0)
        self.assertTrue((self.state / "name-read-before-publish").exists())
        self.assertEqual((self.state / "name").read_text(), receipt["avd"])
        self.assertTrue(receipt["verification_started"])
        self.assertEqual((self.state / "verification").read_text(), "started device\n")

    def test_prebuilt_inputs_skip_the_second_build(self):
        evidence = self.native / "evidence/android"
        evidence.mkdir(parents=True)
        (evidence / "build.log").write_text("prebuilt\n")
        for relative in ("android/app/build/outputs/apk/debug/app-debug.apk",
                         "android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk"):
            path = self.native / relative
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b"not-an-apk")
        code, receipt, _ = self.finish(self.start("unstable"))
        self.assertEqual(code, 0)
        self.assertEqual(receipt["build"], "prebuilt")
        self.assertEqual((self.state / "phases").read_text(), "started device\n")

    def test_device_config_sync_is_frozen_and_read_back_before_tests(self):
        code, receipt, calls = self.finish(self.start("unstable"))
        self.assertEqual(code, 0)
        self.assertEqual(receipt["device_config_sync_disabled"], "persistent")
        adb = [c[3:] for c in calls if c[:1] == ["adb"]]
        freeze = adb.index(["shell", "device_config", "set_sync_disabled_for_tests", "persistent"])
        self.assertLess(freeze, adb.index(["shell", "device_config", "get_sync_disabled_for_tests"]))
        self.assertLess(adb.index(["shell", "settings", "put", "global", "animator_duration_scale", "0.0"]), freeze)

    def test_unconfirmed_device_config_freeze_never_starts_tests(self):
        code, receipt, calls = self.finish(self.start("sync_not_disabled"))
        self.assertNotEqual(code, 0)
        self.assertEqual(receipt["device_config_sync_disabled"], "none")
        self.assertFalse(receipt["verification_started"])
        self.assertFalse((self.state / "verification").exists())

    def disabled(self, receipt):
        return [(r["package"], r["result"]) for r in receipt["disabled_packages"]]

    def test_messaging_is_disabled_after_first_observation_and_before_tests(self):
        code, receipt, calls = self.finish(self.start("unstable"))
        self.assertEqual(code, 0)
        self.assertEqual(self.disabled(receipt), [("com.google.android.apps.messaging", "disabled")])
        disable = ["adb", "-s", f"emulator-{self.port}", "shell", "pm", "disable-user", "--user", "0", "com.google.android.apps.messaging"]
        self.assertEqual(calls.count(disable), 1)
        window = ["adb", "-s", f"emulator-{self.port}", "shell", "dumpsys", "window"]
        self.assertLess(calls.index(window), calls.index(disable))
        self.assertEqual(receipt["recipe"]["target"], "google_apis")

    def test_absent_messaging_is_recorded_and_tests_still_run(self):
        code, receipt, _ = self.finish(self.start("messaging_absent"))
        self.assertEqual(code, 0)
        self.assertEqual(self.disabled(receipt), [("com.google.android.apps.messaging", "not_installed")])
        self.assertTrue(receipt["verification_started"])

    def test_failed_disable_is_recorded_not_hidden_or_retried(self):
        code, receipt, calls = self.finish(self.start("disable_fails"))
        self.assertEqual(code, 0)
        [entry] = receipt["disabled_packages"]
        self.assertEqual((entry["result"], entry["exit_code"]), ("failed", 1))
        self.assertIn("SecurityException", entry["output"])
        self.assertEqual(sum(c[4:6] == ["pm", "disable-user"] for c in calls), 1)

    def test_foreign_anr_before_disable_still_blocks(self):
        code, receipt, calls = self.finish(self.start("foreign_anr"))
        self.assertEqual((code, receipt["reason"]), (2, "foreign_anr"))
        self.assertFalse(any("disable-user" in c for c in calls))

    def test_slow_emulator_name_write_is_not_read_as_another_avd(self):
        code, receipt, _ = self.finish(self.start("no_focus", boot=.7, name_delay=.2))
        self.assertEqual(code, 124)
        self.assertTrue(receipt["reason"].startswith(("boot_or_focus_timeout", "command_timeout")), receipt["reason"])

    def test_absent_focus_blocks_tests_and_retains_observations(self):
        code, receipt, _ = self.finish(self.start("no_focus", boot=.7))
        self.assertEqual(code, 124)
        self.assertFalse(receipt["verification_started"])
        self.assertFalse((self.state / "verification").exists())
        self.assertTrue(list((self.native / "evidence/android/bootstrap").glob("readiness-*-window.txt")))

    def test_anr_blocks_before_preparation_and_preserves_diagnostics(self):
        code, receipt, calls = self.finish(self.start("foreign_anr"))
        self.assertEqual(code, 2); self.assertEqual(receipt["reason"], "foreign_anr")
        self.assertFalse(any("keyevent" in c for c in calls))
        self.assertFalse((self.state / "verification").exists())
        self.assertTrue((self.native / "evidence/android/bootstrap/failure-screen.png").exists())

    def test_studio_anr_is_not_waived(self):
        code, receipt, _ = self.finish(self.start("studio_anr"))
        self.assertEqual(code, 2); self.assertEqual(receipt["reason"], "studio_anr")
        self.assertFalse(receipt["verification_started"])

    def test_boot_deadline_never_starts_tests(self):
        code, receipt, _ = self.finish(self.start("boot_timeout", boot=.4))
        self.assertEqual(code, 124); self.assertFalse(receipt["verification_started"])

    def test_emulator_exit_during_boot_never_starts_tests(self):
        code, receipt, _ = self.finish(self.start("child_exit"))
        self.assertEqual(code, 2); self.assertIn("emulator_exited", receipt["reason"])
        self.assertFalse(receipt["verification_started"])

    def test_hung_adb_is_bounded_and_partial_output_is_retained(self):
        code, receipt, _ = self.finish(self.start("hung_adb", boot=.6))
        self.assertEqual(code, 124); self.assertFalse(receipt["verification_started"])
        logs = list((self.native / "evidence/android/bootstrap").glob("command-timeout-*.log"))
        self.assertEqual(len(logs), 1)
        self.assertIn("partial adb observation", logs[0].read_text())

    def test_another_avd_on_serial_is_never_prepared(self):
        code, receipt, calls = self.finish(self.start("foreign_serial"))
        self.assertEqual(code, 2); self.assertEqual(receipt["reason"], "serial_owned_by_another_avd")
        self.assertFalse(any(c[0] == "adb" and "shell" in c for c in calls))

    def test_non_emulator_cannot_be_prepared(self):
        code, receipt, calls = self.finish(self.start("not_emulator", boot=.4))
        self.assertNotEqual(code, 0); self.assertFalse(receipt["verification_started"])
        self.assertFalse(any("keyevent" in c for c in calls))

    def test_native_failure_is_preserved(self):
        code, receipt, _ = self.finish(self.start("verify_failure"))
        self.assertEqual(code, 23); self.assertEqual(receipt["state"], "native_verification_failed")

    def test_emulator_exit_during_tests_cannot_pass(self):
        code, receipt, _ = self.finish(self.start("emulator_dies_in_test"))
        self.assertEqual(code, 2); self.assertIn("emulator_exited", receipt["reason"])

    def test_test_timeout_reaps_owned_process(self):
        code, receipt, _ = self.finish(self.start("test_timeout", test=.2))
        self.assertEqual(code, 124); self.assertEqual(receipt["reason"], "native_verification_timeout")
        self.assertGreaterEqual(receipt["verification_seconds"], .2)
        self.assertIn("::warning title=android suite time::", self.stdout)

    def test_a_suite_close_to_its_limit_warns_and_still_passes(self):
        code, receipt, _ = self.finish(self.start("ready", injection="m.SUITE_WARNING = 0"))
        self.assertEqual((code, receipt["state"]), (0, "passed"))
        self.assertEqual(self.stdout.count("::warning title=android suite time::"), 1)

    def test_a_suite_far_from_its_limit_does_not_warn(self):
        code, receipt, _ = self.finish(self.start("ready", test=60))
        self.assertEqual(code, 0); self.assertLess(receipt["verification_seconds"], 45)
        self.assertNotIn("android suite time", self.stdout)

    def test_term_preserves_failure_and_does_not_kill_peer(self):
        peer = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
        self.children.append(peer)
        process = self.start("interrupt_test")
        deadline = time.monotonic() + 5
        while not (self.state / "verification").exists() and time.monotonic() < deadline:
            time.sleep(.01)
        self.assertTrue((self.state / "verification").exists())
        process.send_signal(signal.SIGTERM)
        code, receipt, _ = self.finish(process)
        self.assertEqual(code, 143); self.assertEqual(receipt["reason"], "signal_15")
        self.assertIsNone(peer.poll())

    def test_busy_port_is_not_taken_over(self):
        with socket.socket() as peer:
            peer.bind(("127.0.0.1", self.port)); peer.listen()
            code, receipt, _ = self.finish(self.start("ready"))
        self.assertEqual(code, 2); self.assertFalse(receipt["verification_started"])
        self.assertFalse((self.state / "pid").exists())

    def test_private_adb_busy_port_is_refused_without_touching_peer(self):
        with socket.socket() as peer:
            peer.bind(("127.0.0.1", self.adb_port)); peer.listen()
            code, receipt, calls = self.finish(self.start("ready"))
            self.assertEqual(peer.getsockname()[1], self.adb_port)
        self.assertEqual(code, 2); self.assertEqual(calls, [])
        self.assertEqual(receipt["phases"]["bootstrap"], "NOT_RUN")

    def test_conflicting_route_refuses_before_any_sdk_command(self):
        code, receipt, calls = self.finish(self.start("ready", routing={"ADB_SERVER_SOCKET": "tcp:127.0.0.1:5037"}))
        self.assertEqual(code, 2); self.assertEqual(calls, [])
        self.assertEqual(receipt["reason"], "conflicting_adb_server_socket")

    def test_dead_or_nonloopback_server_never_launches_emulator(self):
        for mode in ("adb_early_exit", "adb_wildcard"):
            with self.subTest(mode=mode):
                if (self.native / "evidence").exists(): shutil.rmtree(self.native / "evidence")
                code, receipt, calls = self.finish(self.start(mode))
                self.assertEqual(code, 2); self.assertFalse((self.state / "pid").exists())
                self.assertEqual(receipt["phases"]["verification"], "NOT_RUN")

    def test_adb_exit_during_verification_cannot_pass_or_relaunch(self):
        code, receipt, calls = self.finish(self.start("adb_dies_in_test"))
        self.assertEqual(code, 2); self.assertEqual(receipt["reason"], "adb_server_exited")
        self.assertEqual(sum(c[:2] == ["adb", "-L"] for c in calls), 1)

    def test_unexpected_exception_after_child_success_is_terminal_failure(self):
        injection = """original=m.Bootstrap.verify
def fail(self):
 result=original(self)
 assert result==0
 self.receipt['child_returned_zero']=True
 raise RuntimeError('synthetic outer exception after native PASS')
m.Bootstrap.verify=fail"""
        code, receipt, _ = self.finish(self.start("ready", injection=injection))
        self.assertEqual(code, 2); self.assertEqual(receipt["state"], "failed")
        self.assertTrue(receipt["child_returned_zero"])
        self.assertEqual(receipt["phases"]["verification"], "FAIL")
        self.assertEqual((self.state / "verification").read_text(), "started device\n")

    def test_cleanup_exception_after_pass_preserves_verification_but_fails_aggregate(self):
        injection = """original=m.stop_owned
def fail(process):
 original(process)
 if process is not None and '-L' in process.args:
  raise OSError('synthetic cleanup proof failure')
m.stop_owned=fail"""
        code, receipt, _ = self.finish(self.start("ready", injection=injection))
        self.assertEqual(code, 2); self.assertEqual(receipt["state"], "cleanup_failed")
        self.assertEqual(receipt["verification_exit_code"], 0)
        self.assertEqual(receipt["phases"]["verification"], "PASS")
        self.assertEqual(receipt["phases"]["cleanup"], "FAIL")

    def test_native_failure_survives_verifier_cleanup_failure(self):
        injection = """original=m.stop_owned
def fail(process):
 original(process)
 if process is not None and any(str(arg).endswith('android-verify.sh') for arg in process.args):
  raise OSError('synthetic verifier cleanup failure')
m.stop_owned=fail"""
        code, receipt, _ = self.finish(self.start("verify_failure", injection=injection))
        self.assertEqual(code, 23)
        self.assertEqual(receipt["verification_exit_code"], 23)
        self.assertEqual(receipt["phases"]["cleanup"], "FAIL")
        self.assertIn("verifier", receipt["cleanup_errors"])
        self.assertTrue(receipt["verifier_reaped"])

    def test_observed_native_failure_survives_adb_exit(self):
        code, receipt, _ = self.finish(self.start("native_and_adb_fail"))
        self.assertEqual(code, 23)
        self.assertEqual(receipt["verification_exit_code"], 23)
        self.assertEqual(receipt["reason"], "adb_server_exited")

    def test_native_signal_records_raw_status_and_normalized_aggregate(self):
        code, receipt, _ = self.finish(self.start("native_term"))
        self.assertEqual(code, 143)
        self.assertEqual(receipt["verification_exit_code"], -15)
        self.assertEqual(receipt["exit_code"], 143)

    def test_adapter_signal_waits_for_bootstrap_with_hung_diagnostics_and_preserves_peer(self):
        # invoke intentionally sanitizes the environment; inject only these two
        # synthetic SDK controls into its test-owned subprocess environment.
        script = SCRIPTS / "foundry-native-acceptance.py"
        copy = self.root / "adapter-fixture.py"
        copy.write_text(script.read_text().replace('"PATH", "HOME", "TMPDIR"', '"MOCK_STATE", "MOCK_MODE", "PATH", "HOME", "TMPDIR"'))
        peer = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
        self.children.append(peer)
        process = self.start("failed_test_hung_diagnostics", adapter_timeout=30, adapter_source=copy)
        deadline = time.monotonic() + 5
        while not (self.state / "diagnostic-started").exists() and process.poll() is None and time.monotonic() < deadline:
            time.sleep(.01)
        self.assertTrue((self.state / "diagnostic-started").exists(), "fixture never reached diagnostic boundary")
        process.send_signal(signal.SIGTERM)
        code, receipt, _ = self.finish(process, timeout=20)
        self.assertEqual(code, 143, json.dumps(receipt))
        self.assertEqual(receipt["verification_exit_code"], 23)
        self.assertEqual(receipt["exit_code"], 23)
        self.assertEqual(receipt["phases"]["cleanup"], "PASS")
        self.assertIsNone(peer.poll())

    def test_listener_created_during_observation_is_proved_against_fresh_fds(self):
        spec = importlib.util.spec_from_file_location("bootstrap_listener", SCRIPTS / "android-emulator.py")
        module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
        original = Path.read_text
        owned = []
        def observe(path, *args, **kwargs):
            if path == Path("/proc/net/tcp") and not owned:
                listener = socket.socket(); owned.append(listener)
                listener.bind(("127.0.0.1", self.adb_port)); listener.listen()
            return original(path, *args, **kwargs)
        try:
            with patch.object(Path, "read_text", observe):
                proof = module.adb_listener(os.getpid(), self.adb_port)
            self.assertEqual(proof["pid"], os.getpid())
            self.assertEqual(proof["address"], "127.0.0.1")
        finally:
            for listener in owned: listener.close()

    def assert_descendant_stopped(self):
        pid = int((self.state / "child-pid").read_text())
        status = subprocess.run(["ps", "-o", "stat=", "-p", str(pid)], capture_output=True, text=True).stdout.strip()
        # An orphan may briefly await the OS reaper; it must not remain runnable.
        self.assertTrue(not status or status.startswith("Z"), status)

    def test_term_resistant_descendant_is_stopped_after_leader_exits(self):
        code, _, _ = self.finish(self.start("resistant_child"))
        self.assertEqual(code, 0)
        self.assert_descendant_stopped()

    def test_logcat_streams_for_the_whole_verification_and_is_stopped(self):
        code, receipt, calls = self.finish(self.start("unstable"))
        self.assertEqual(code, 0)
        stream = (self.native / "evidence/android/bootstrap/logcat-stream.txt").read_text()
        self.assertIn("stream line before tests", stream)
        self.assertIn("stream line during tests", stream)
        record = receipt["logcat_stream"]
        self.assertEqual((record["file"], record["exited_before_end"], record["bytes"]), ("logcat-stream.txt", False, len(stream.encode())))
        self.assertIn(["adb", "-s", f"emulator-{self.port}", "logcat", "-v", "threadtime", "-b", "main", "-b", "system", "-b", "crash"], calls)
        with self.assertRaises(ProcessLookupError): os.kill(int((self.state / "logcat-pid").read_text()), 0)

    def test_early_logcat_exit_is_recorded_and_changes_no_result(self):
        code, receipt, _ = self.finish(self.start("logcat_exits"))
        self.assertEqual(code, 0)
        self.assertEqual(receipt["state"], "passed")
        self.assertEqual((receipt["logcat_stream"]["exited_before_end"], receipt["logcat_stream"]["exit_code"]), (True, 3))

    def test_compositing_loss_groups_failures_but_the_run_still_fails(self):
        shutil.copyfile(Path(__file__).parent / "fixtures/android-compositing-loss-45814588860.txt", self.state / "native-ui.log")
        code, receipt, _ = self.finish(self.start("verify_ui_failure"))
        self.assertEqual((code, receipt["state"]), (1, "native_verification_failed"))
        summary = receipt["device_compositing"]
        self.assertEqual((summary["state"], summary["failed_tests"], summary["same_cause_tests"], summary["other_failed_tests"]),
                         ("observed", 2, 2, []))
        self.assertEqual(summary["onset"]["test"], "QuestionJourneyTest#guestDictationAndBackgroundPreserveWordsWithoutAnAccountOrSend")
        detail = json.loads((self.native / "evidence/android/bootstrap/device-compositing.json").read_text())
        self.assertEqual(len(detail["same_cause_tests"]), 2)

    def test_other_ui_failure_is_not_grouped(self):
        (self.state / "native-ui.log").write_text("INSTRUMENTATION_STATUS: class=ai.hypeproof.studio.JourneyTest\n"
                                                  "INSTRUMENTATION_STATUS: test=t\nINSTRUMENTATION_STATUS: stack=java.lang.AssertionError: draft\n"
                                                  "INSTRUMENTATION_STATUS_CODE: -2\n")
        code, receipt, _ = self.finish(self.start("verify_ui_failure"))
        self.assertEqual(code, 1)
        self.assertEqual((receipt["device_compositing"]["state"], receipt["device_compositing"]["other_failed_tests"]),
                         ("not_observed", ["JourneyTest#t"]))
        self.assertNotEqual((self.native / "evidence/android/bootstrap/device-compositing.json").read_text(), "")

    def loss_run(self, attempts, hold=(1,), screen="real", injection=None):
        """Attempt N reads native-ui-N.log (a missing log passes); `hold` attempts never exit alone."""
        for number, log in attempts.items():
            (self.state / f"native-ui-{number}.log").write_text(log)
        for number in hold:
            (self.state / f"hold-{number}").touch()
        if screen == "real":
            (self.state / "screen.raw").write_bytes(gzip.decompress(SCREEN_FIXTURE.read_bytes()))
        elif screen == "lit":
            raw = bytearray(gzip.decompress(SCREEN_FIXTURE.read_bytes()))
            raw[16 + (1200 * 1080 + 540) * 4] = 255  # one white value mid-screen
            (self.state / "screen.raw").write_bytes(bytes(raw))
        code, receipt, calls = self.finish(self.start("compositing", test=8, injection=injection), timeout=40)
        started = (self.state / "verification").read_text().count("started device")
        screens = len((self.state / "screencaps").read_text().splitlines()) if (self.state / "screencaps").exists() else 0
        creates = sum(1 for c in calls if c[:3] == ["avdmanager", "create", "avd"])
        return code, receipt, started, screens, creates

    def test_persistent_loss_stops_early_boots_a_new_emulator_and_reruns_once(self):
        code, receipt, started, screens, creates = self.loss_run({1: RETRY_FIXTURE.read_text()})
        # hold-1 never exits: only the runner's early stop avoids the 8 s timeout.
        self.assertEqual((code, receipt["state"], started, screens, creates), (0, "passed", 2, 1, 2))
        retry = receipt["infra_retry"]
        self.assertEqual((retry["reason"], retry["onset"], retry["streak"], retry["failed_tests"], retry["stopped_running_verifier"]),
                         ("device_compositing_lost", "ConversationHistoryTest#queuedLayoutKeepsActualKeyboardScrollBeforeTraversal", 5, 7, True))
        self.assertEqual(retry["screen"]["state"], "dark")
        # Decided again on the complete log once the verifier had stopped.
        self.assertEqual((retry["complete_log"]["loss"]["streak"], retry["complete_log"]["end"]), (5, {"state": "running"}))
        self.assertEqual(retry["first_attempt"]["verification_exit_code"], -signal.SIGTERM)
        self.assertIn("::warning title=android infra retry::Device compositing lost from "
                      "ConversationHistoryTest#queuedLayoutKeepsActualKeyboardScrollBeforeTraversal (5 failed tests in a row", self.output)
        # The first attempt's evidence is kept apart; the second attempt writes its own.
        evidence = self.native / "evidence/android"
        self.assertEqual((evidence / "infra-retry-1/native-ui.log").read_text(), RETRY_FIXTURE.read_text())
        self.assertFalse((evidence / "native-ui.log").exists())
        for name in ("verification.log", "logcat-stream.txt", "avd-create.log", "emulator.log", "readiness-0.json"):
            self.assertTrue((evidence / "infra-retry-1/bootstrap" / name).is_file(), name)
            self.assertTrue((evidence / "bootstrap" / name).is_file(), name)
        self.assertTrue((evidence / "bootstrap/adb-server.log").is_file())
        self.assertNotEqual(receipt["emulator_pid"], retry["first_attempt"]["emulator_pid"])

    def test_the_second_emulator_waits_for_the_port_of_the_first(self):
        (self.state / "keep-port").write_text("3")
        code, receipt, started, _, creates = self.loss_run({1: RETRY_FIXTURE.read_text()})
        self.assertTrue((self.state / "port-kept").exists())
        self.assertEqual((code, receipt["state"], started, creates), (0, "passed", 2, 2), receipt.get("reason"))
        wait = receipt["infra_retry"]["port_wait"]
        self.assertEqual(list(wait["busy_ports"]), [str(self.port + 1)])
        self.assertGreater(wait["seconds"], 0)
        if sys.platform == "linux":
            self.assertIn("LISTEN", wait["busy_ports"][str(self.port + 1)])
        self.assertIn("android infra retry: waited", self.output)

    def test_a_port_that_stays_busy_ends_the_retry_red_and_is_named(self):
        (self.state / "keep-port").write_text("60")
        code, receipt, started, _, _ = self.loss_run({1: RETRY_FIXTURE.read_text()}, injection="m.PORT_WAIT=1")
        self.assertEqual((code, receipt["state"], started), (2, "failed", 1))
        self.assertEqual(receipt["reason"], f"emulator_port_{self.port + 1}_busy_after_1_s")
        self.assertEqual(list(receipt["busy_ports"]), [str(self.port + 1)])
        # The holder is left alone.
        os.kill(int((self.state / "child-pid").read_text()), 0)

    def test_second_loss_fails_the_run_with_its_classification(self):
        log = RETRY_FIXTURE.read_text()
        code, receipt, started, screens, creates = self.loss_run({1: log, 2: log})
        self.assertEqual((code, receipt["state"], started, screens, creates), (1, "native_verification_failed", 2, 1, 2))
        self.assertEqual(receipt["infra_retry"]["first_attempt"]["evidence"], "evidence/android/infra-retry-1")
        self.assertEqual((receipt["device_compositing"]["state"], receipt["device_compositing"]["same_cause_tests"]), ("observed", 7))
        self.assertFalse((self.native / "evidence/android/infra-retry-2").exists())

    def test_a_failure_written_while_the_screen_is_read_is_not_retried(self):
        # The watch decides on the log, then takes a screencap of up to 10 s. A product failure
        # or a crash written in that time is in the complete log only (review g194).
        for name, late in [("product failure", PRODUCT_FAILURE),
                           ("crash", "INSTRUMENTATION_RESULT: shortMsg=Process crashed.\nINSTRUMENTATION_CODE: 0\n")]:
            with self.subTest(late=name):
                if name != "product failure":
                    self.tearDown(); self.setUp()
                (self.state / "on-term-1.log").write_text(late)
                code, receipt, started, screens, creates = self.loss_run({1: RETRY_FIXTURE.read_text()})
                self.assertEqual((code, receipt["state"], started, screens, creates), (1, "native_verification_failed", 1, 1, 1))
                self.assertNotIn("infra_retry", receipt)
                self.assertNotIn("android infra retry", self.output)
                check = receipt["compositing_retry_check"]
                self.assertEqual((check["stopped_running_verifier"], check["declined"], check["complete_log"]["loss"]),
                                 (True, "the complete attempt-1 log does not meet the retry rule", None))
                # The runner stopped the verifier; the tests it ran failed.
                self.assertEqual(receipt["verification_exit_code"], 1)
                self.assertTrue((self.native / "evidence/android/native-ui.log").read_text().endswith(late))
        self.assertEqual(check["complete_log"]["end"], {"state": "abnormal", "reason": "process_crashed"})

    def test_a_product_failure_written_late_is_classified_as_another_cause(self):
        (self.state / "on-term-1.log").write_text(PRODUCT_FAILURE)
        code, receipt, _, _, _ = self.loss_run({1: RETRY_FIXTURE.read_text()})
        self.assertEqual(code, 1)
        self.assertEqual(receipt["device_compositing"]["other_failed_tests"], ["ConversationHistoryTest#draftSurvivesRotation"])

    def test_a_crash_after_five_losses_is_not_retried(self):
        crash = "INSTRUMENTATION_RESULT: shortMsg=Process crashed.\nINSTRUMENTATION_CODE: 0\n"
        code, receipt, started, screens, creates = self.loss_run({1: RETRY_FIXTURE.read_text() + crash}, hold=())
        # The verifier exits by itself; the rule fails on the crash, so not even a screencap is taken.
        self.assertEqual((code, receipt["state"], started, screens, creates), (1, "native_verification_failed", 1, 0, 1))
        self.assertNotIn("infra_retry", receipt)
        self.assertNotIn("compositing_retry_check", receipt)
        self.assertEqual(receipt["verification_exit_code"], 1)

    def test_partial_loss_is_not_retried(self):
        other = ("INSTRUMENTATION_STATUS: class=ai.hypeproof.studio.JourneyTest\nINSTRUMENTATION_STATUS: test=draft\n"
                 "INSTRUMENTATION_STATUS: stack=java.lang.AssertionError: draft changed\nINSTRUMENTATION_STATUS_CODE: -2\n")
        code, receipt, started, screens, creates = self.loss_run({1: other + RETRY_FIXTURE.read_text()}, hold=())
        self.assertEqual((code, receipt["state"], started, screens, creates), (1, "native_verification_failed", 1, 0, 1))
        self.assertNotIn("infra_retry", receipt)
        self.assertEqual(receipt["device_compositing"]["other_failed_tests"], ["JourneyTest#draft"])

    def test_fewer_than_five_losses_in_a_row_are_not_retried(self):
        lines = RETRY_FIXTURE.read_text().splitlines()
        ends = [i for i, line in enumerate(lines) if line.startswith("INSTRUMENTATION_STATUS_CODE: ") and not line.endswith(": 1")]
        code, receipt, started, screens, creates = self.loss_run({1: "\n".join(lines[:ends[8] + 1]) + "\n"}, hold=())
        self.assertEqual((code, started, screens, creates), (1, 1, 0, 1))
        self.assertNotIn("infra_retry", receipt)

    def test_lit_screen_is_not_retried(self):
        code, receipt, started, screens, creates = self.loss_run({1: RETRY_FIXTURE.read_text()}, hold=(), screen="lit")
        self.assertEqual((code, receipt["state"], started, screens, creates), (1, "native_verification_failed", 1, 1, 1))
        self.assertNotIn("infra_retry", receipt)
        self.assertEqual(receipt["compositing_retry_check"]["screen"]["state"], "lit")

    def test_unreadable_screen_is_not_retried(self):
        code, receipt, started, screens, creates = self.loss_run({1: RETRY_FIXTURE.read_text()}, hold=(), screen=None)
        self.assertEqual((code, started, creates), (1, 1, 1))
        self.assertEqual(receipt["compositing_retry_check"]["screen"]["state"], "unreadable")
        self.assertNotIn("infra_retry", receipt)

    def summary(self):
        lines = self.output.splitlines()
        start = [i for i, line in enumerate(lines) if line.startswith("Android failure summary")]
        return lines[start[0]:] if start else []

    def test_failure_summary_names_the_failed_tests_in_the_job_log(self):
        shutil.copyfile(FIXTURES / "android-compositing-loss-45814588860.txt", self.state / "native-ui.log")
        code, receipt, _ = self.finish(self.start("verify_ui_failure"))
        self.assertEqual(code, 1)
        self.assertEqual(self.summary(), [
            "Android failure summary (the job log survives a rerun; the artifact does not)",
            "  reason native_verification_failed exit 1",
            "  compositing observed from QuestionJourneyTest#guestDictationAndBackgroundPreserveWordsWithoutAnAccountOrSend same cause 2 of 2",
            "  tests 4 finished 2 failed",
            "  failed QuestionJourneyTest#guestDictationAndBackgroundPreserveWordsWithoutAnAccountOrSend UiSync$DeviceFocusLost",
            "  failed QuestionJourneyTest#deniedLoginAndCorruptGuestFileRemainLocalAndIntact UiSync$DeviceFocusLost"])
        self.assertNotIn("failure_summary_error", receipt)

    def test_failure_summary_lists_five_failures_then_counts_the_rest(self):
        shutil.copyfile(RETRY_FIXTURE, self.state / "native-ui.log")
        code, _, _ = self.finish(self.start("verify_ui_failure"))
        summary = self.summary()
        self.assertEqual(code, 1)
        self.assertIn("  tests 10 finished 7 failed", summary)
        self.assertEqual(sum(line.startswith("  failed ") for line in summary), 5)
        self.assertEqual(summary[-1], "  and 2 more in native-ui.log")

    def test_failure_summary_of_another_cause_and_of_a_run_without_tests(self):
        (self.state / "native-ui.log").write_text("INSTRUMENTATION_STATUS: class=ai.hypeproof.studio.JourneyTest\n"
                                                  "INSTRUMENTATION_STATUS: test=t\nINSTRUMENTATION_STATUS: stack=java.lang.AssertionError: draft\n"
                                                  "INSTRUMENTATION_STATUS_CODE: -2\n")
        self.finish(self.start("verify_ui_failure"))
        summary = self.summary()
        self.assertIn("  compositing not_observed same cause 0 of 1", summary)
        self.assertEqual(summary[-1], "  failed JourneyTest#t AssertionError")
        self.tearDown(); self.setUp()
        code, receipt, _ = self.finish(self.start("boot_timeout", boot=.3))
        reason, tests = self.summary()[1:]
        self.assertEqual((code, tests), (124, "  tests none finished (no instrumentation log)"))
        # Which deadline expires first (boot or an adb command) varies with timing; the
        # summary prints whichever reason the receipt recorded.
        self.assertIn(receipt["reason"].split(":")[0], ("boot_or_focus_timeout", "command_timeout"))
        # The summary keeps names and paths and drops spaces ("command_timeout: /tmp/..").
        self.assertEqual(reason, "  reason " + receipt["reason"].replace(" ", "") + " exit 124")

    def test_device_text_cannot_start_a_workflow_command_in_the_summary(self):
        (self.state / "native-ui.log").write_text("INSTRUMENTATION_STATUS: class=ai.hypeproof.studio.JourneyTest\n"
                                                  "INSTRUMENTATION_STATUS: test=t\n::error::x\n"
                                                  "INSTRUMENTATION_STATUS: stack=::warning title=x::y: boom %0A\n"
                                                  "INSTRUMENTATION_STATUS_CODE: -2\n")
        self.finish(self.start("verify_ui_failure"))
        self.assertFalse([line for line in self.summary() if "::" in line or "%" in line])

    def test_failure_summary_says_why_a_considered_retry_was_not_taken(self):
        self.loss_run({1: RETRY_FIXTURE.read_text()}, hold=(), screen="lit")
        self.assertIn("  compositing retry not taken: screen lit", self.summary())
        self.tearDown(); self.setUp()
        (self.state / "on-term-1.log").write_text(PRODUCT_FAILURE)
        self.loss_run({1: RETRY_FIXTURE.read_text()})
        self.assertIn("  compositing retry not taken: the complete log does not meet the rule", self.summary())

    def test_passing_run_prints_no_failure_summary(self):
        code, _, _ = self.finish(self.start("unstable"))
        self.assertEqual((code, self.summary()), (0, []))

    def runner(self):
        spec = importlib.util.spec_from_file_location("summary_runner", self.native / "scripts/android-emulator.py")
        module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
        (self.native / "evidence/android").mkdir(parents=True, exist_ok=True)
        return module, self.native / "evidence/android/native-ui.log"

    @staticmethod
    def failed(test, stack):
        return ("INSTRUMENTATION_STATUS: class=ai.hypeproof.studio.JourneyTest\nINSTRUMENTATION_STATUS: test=" + test + "\n"
                "INSTRUMENTATION_STATUS: stack=" + stack + "\nINSTRUMENTATION_STATUS_CODE: -2\n")

    def test_a_large_log_of_short_stack_lines_is_summarised_within_the_budget(self):
        runner, log = self.runner()
        # 8 MB of 8-byte stack lines in one test: joined by repeated string concatenation,
        # this took quadratic time. The early test sits before the last 8 MiB and is not read.
        log.write_text(self.failed("early", "java.lang.IllegalStateException: x") + "noise\n" * 200_000
                       + self.failed("huge", "java.lang.AssertionError: y\n" + "\tat a.b\n" * 1_000_000)
                       + self.failed("last", "java.lang.AssertionError: z"))
        self.assertGreater(log.stat().st_size, runner.SUMMARY_BYTES)
        started = time.monotonic()
        lines = runner.failure_summary({"reason": "native_verification_failed"}, 1)
        self.assertLess(time.monotonic() - started, runner.SUMMARY_SECONDS)
        self.assertEqual(lines[2:], ["  tests 2 finished 2 failed in the log's last 8 MiB",
                                     "  failed JourneyTest#huge AssertionError",
                                     "  failed JourneyTest#last AssertionError"])

    def test_a_summary_past_its_budget_stops_and_says_so(self):
        runner, log = self.runner()
        shutil.copyfile(RETRY_FIXTURE, log)
        # The deadline and the check after reading pass; the parser's own check stops it.
        clock = iter([0.0, 0.0] + [runner.SUMMARY_SECONDS] * 50).__next__
        with self.assertRaises(runner.SummaryBudget):
            runner.failure_summary({"reason": "native_verification_failed"}, 1, clock=clock)
        shutil.copyfile(RETRY_FIXTURE, self.state / "native-ui.log")
        code, receipt, _ = self.finish(self.start("verify_ui_failure", injection="m.SUMMARY_SECONDS = 0"))
        self.assertEqual((code, receipt["exit_code"], receipt["state"]), (1, 1, "native_verification_failed"))
        self.assertEqual(self.summary(), [runner.SUMMARY_TITLE, "  summary skipped: budget"])

    def test_a_summary_that_raises_after_the_receipt_is_written_changes_nothing(self):
        (self.state / "native-ui.log").write_text(self.failed("t", "java.lang.AssertionError: draft"))
        seen = self.state / "receipt-seen-by-summary.json"
        injection = ("import pathlib\n"
                     "def boom(receipt, code, **kwargs):\n"
                     "    pathlib.Path(" + repr(str(seen)) + ").write_text((m.NATIVE / 'evidence/android/bootstrap/receipt.json').read_text())\n"
                     "    raise RuntimeError('boom')\n"
                     "m.failure_summary = boom")
        code, receipt, _ = self.finish(self.start("verify_ui_failure", injection=injection))
        self.assertEqual((code, receipt["exit_code"], receipt["state"]), (1, 1, "native_verification_failed"))
        # The receipt was on disk, with its exit code, before the summary began.
        self.assertEqual(json.loads(seen.read_text()), receipt)
        self.assertEqual(self.summary()[1:], ["  summary skipped: RuntimeError"])

    def test_passing_run_writes_no_classification(self):
        code, receipt, _ = self.finish(self.start("unstable"))
        self.assertEqual(code, 0)
        self.assertNotIn("device_compositing", receipt)
        self.assertNotIn("tap_retries", receipt)
        self.assertNotIn("::warning", self.stdout)

    TAP_RETRY_LOGCAT = ("12-16 14:10:22.582  2881  2881 W StudioTapRetry: history-menu-tap-retry gap_ms=532 long_press_timeout_ms=400\n"
                        "12-16 14:10:23.000  2881  2881 W StudioTapRetry: x::error::forged%0Aline\n"
                        "12-16 14:10:23.100  2881  2881 W OtherTag: history-menu-tap-retry gap_ms=1 long_press_timeout_ms=400\n")
    TAP_RETRIES = ["history-menu-tap-retry gap_ms=532 long_press_timeout_ms=400", "xerrorforged0Aline"]

    def test_a_tap_retry_in_a_passing_run_is_a_job_log_warning_and_the_run_still_passes(self):
        (self.state / "logcat-extra").write_text(self.TAP_RETRY_LOGCAT)
        code, receipt, _ = self.finish(self.start("unstable"))
        self.assertEqual((code, receipt["state"]), (0, "passed"))
        self.assertEqual(receipt["tap_retries"], self.TAP_RETRIES)
        warnings = [line for line in self.stdout.splitlines() if line.startswith("::")]
        self.assertEqual(warnings, ["::warning title=android tap retry::" + line for line in self.TAP_RETRIES])

    def test_a_tap_retry_in_a_failing_run_is_reported_and_the_run_still_fails(self):
        (self.state / "logcat-extra").write_text(self.TAP_RETRY_LOGCAT)
        (self.state / "native-ui.log").write_text("INSTRUMENTATION_STATUS: class=ai.hypeproof.studio.ConversationHistoryTest\n"
                                                  "INSTRUMENTATION_STATUS: test=t\nINSTRUMENTATION_STATUS: stack=java.lang.AssertionError: menu\n"
                                                  "INSTRUMENTATION_STATUS_CODE: -2\n")
        code, receipt, _ = self.finish(self.start("verify_ui_failure"))
        self.assertEqual((code, receipt["state"]), (1, "native_verification_failed"))
        self.assertEqual(receipt["tap_retries"], self.TAP_RETRIES)

    def test_already_exited_leader_does_not_skip_group_cleanup(self):
        code, receipt, _ = self.finish(self.start("leader_already_exited"))
        self.assertEqual(code, 2); self.assertFalse(receipt["verification_started"])
        self.assert_descendant_stopped()


if __name__ == "__main__":
    unittest.main()
