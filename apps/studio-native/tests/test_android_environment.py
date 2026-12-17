"""Synthetic readiness controls; an observed ready state is not an application test pass."""
import gzip
import importlib.util
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess
import tempfile
import time
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location("android_environment", Path(__file__).parents[1] / "scripts/android-environment.py")
module = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(module)
AWAKE = "POWER MANAGER\n  mWakefulness=Awake\n"
WINDOW = "  mCurrentFocus=Window{123 u0 com.google.android.apps.nexuslauncher/.NexusLauncherActivity}\n  isKeyguardShowing=false\n"


class AndroidEnvironment(unittest.TestCase):
    def test_awake_unlocked_focus_is_ready_only_for_starting_tests(self):
        self.assertEqual(module.inspect(WINDOW, AWAKE)["status"], "ready")

    def test_observed_ci_launcher_anr_remains_not_ready(self):
        # Exact foreground value from failed CI43137056162/1. No raw user data.
        window = WINDOW.replace("com.google.android.apps.nexuslauncher/.NexusLauncherActivity", "Application Not Responding: com.google.android.apps.nexuslauncher")
        result = module.inspect(window, AWAKE)
        self.assertEqual((result["status"], result["reason"]), ("not_ready", "foreign_anr"))

    def test_studio_anr_is_not_misclassified_as_foreign_failure(self):
        for package in ["ai.hypeproof.studio.mobile", "ai.hypeproof.studio.mobile.preview"]:
            result = module.inspect(WINDOW.replace("com.google.android.apps.nexuslauncher/.NexusLauncherActivity", "Application Not Responding: " + package), AWAKE)
            self.assertEqual((result["status"], result["reason"]), ("not_ready", "studio_anr"))

    def test_background_anr_text_cannot_override_current_foreground(self):
        self.assertEqual(module.inspect(WINDOW + "  oldWindow=Application Not Responding: old.package\n", AWAKE)["status"], "ready")

    def test_unknown_missing_or_null_state_never_passes(self):
        for window, power in [("", AWAKE), (WINDOW, ""), (WINDOW.replace("isKeyguardShowing", "unknownFormat"), AWAKE), ("mCurrentFocus=null\nisKeyguardShowing=false\n", AWAKE), ("mCurrentFocus=unrecognized\nisKeyguardShowing=false\n", AWAKE)]:
            self.assertEqual(module.inspect(window, power)["status"], "not_ready")

    def test_sleep_and_keyguard_are_distinct_preconditions(self):
        self.assertEqual(module.inspect(WINDOW, AWAKE.replace("Awake", "Asleep"))["reason"], "display_not_awake")
        self.assertEqual(module.inspect(WINDOW.replace("false", "true"), AWAKE)["reason"], "keyguard_showing")

    def test_foreground_error_dialog_is_not_ready(self):
        self.assertEqual(module.inspect(WINDOW.replace("com.google.android.apps.nexuslauncher/.NexusLauncherActivity", "Application Error: fixture.package"), AWAKE)["reason"], "foreground_error_dialog")

    def script_case(self, ready, serial="emulator-5554", phase=None, prebuilt=False, failure=None):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            scripts = root / "scripts"; scripts.mkdir()
            (root / "android").mkdir()
            commands = root / "commands"; commands.mkdir()
            for name in ["android-verify.sh", "android-environment.py"]:
                shutil.copyfile(Path(__file__).parents[1] / "scripts" / name, scripts / name)
            fixtures = {
                "gradle": "#!/bin/sh\nprintf '%s\\n' \"$*\" >> \"$FIXTURE_GRADLE\"\nmkdir -p app/build/outputs/apk/debug app/build/outputs/apk/androidTest/debug\nprintf fixture-not-apk > app/build/outputs/apk/debug/app-debug.apk\nprintf fixture-not-apk > app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk\n",
                "git": "#!/bin/sh\ncase \"$*\" in *rev-parse*) printf '%s\\n' aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa;; esac\n",
                "sleep": "#!/bin/sh\nexit 0\n",
                "adb": """#!/usr/bin/env python3
import json,os,sys
args=sys.argv[3:]
with open(os.environ['FIXTURE_CALLS'],'a') as f:f.write(json.dumps(args)+'\\n')
if args==['shell','getprop','ro.kernel.qemu']:print('1')
elif args==['shell','dumpsys','window']:print(os.environ['FIXTURE_WINDOW'])
elif args==['shell','dumpsys','power']:print('  mWakefulness=Awake')
elif args[:3]==['shell','am','instrument']:print('OK (1 test)')
""",
            }
            if failure == "build":
                fixtures["gradle"] = "#!/bin/sh\nexit 23\n"
            if failure == "artifacts":
                fixtures["adb"] += "\nif args[:1]==['pull']:sys.exit(24)\n"
            for name, content in fixtures.items():
                file = commands / name; file.write_text(content); file.chmod(0o755)
            window = WINDOW if ready else WINDOW.replace("com.google.android.apps.nexuslauncher/.NexusLauncherActivity", "Application Not Responding: com.google.android.apps.nexuslauncher")
            calls = root / "calls.jsonl"; gradle = root / "gradle-calls"
            env = dict(os.environ, PATH=str(commands) + os.pathsep + os.environ["PATH"], ANDROID_SERIAL=serial, FIXTURE_CALLS=str(calls), FIXTURE_WINDOW=window, FIXTURE_GRADLE=str(gradle))
            if prebuilt:
                build = subprocess.run(["bash", str(scripts / "android-verify.sh"), "build"], env=env, capture_output=True, text=True, timeout=15)
                self.assertEqual(build.returncode, 0, build.stdout + build.stderr)
                gradle.unlink()
            result = subprocess.run(["bash", str(scripts / "android-verify.sh"), *([phase] if phase else [])], env=env, capture_output=True, text=True, timeout=15)
            observed = [json.loads(line) for line in calls.read_text().splitlines()] if calls.exists() else []
            diagnostics = root / "evidence/android/failure-environment.json"
            receipt_path = root / "evidence/android/verification.json"
            self.verification = json.loads(receipt_path.read_text()) if receipt_path.exists() else None
            self.gradle_runs = len(gradle.read_text().splitlines()) if gradle.exists() else 0
            return result, observed, json.loads(diagnostics.read_text()) if diagnostics.exists() else None

    def test_actual_shell_will_not_start_instrumentation_behind_foreign_anr(self):
        result, calls, diagnostic = self.script_case(False)
        self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
        self.assertFalse(any(call[:3] == ["shell", "am", "instrument"] for call in calls))
        self.assertEqual(diagnostic["reason"], "foreign_anr")
        self.assertTrue(all("force-stop" not in call for call in calls))
        self.assertEqual(self.verification["phases"], {"build": "PASS", "readiness": "FAIL", "instrumentation": "NOT_RUN", "artifacts": "NOT_RUN"})

    def test_ready_fixture_starts_instrumentation_once_without_retry(self):
        result, calls, diagnostic = self.script_case(True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(sum(call[:3] == ["shell", "am", "instrument"] for call in calls), 1)
        self.assertIsNone(diagnostic)
        self.assertTrue(all(value == "PASS" for value in self.verification["phases"].values()))

    def test_build_failure_and_post_test_failure_remain_separate(self):
        result, calls, _ = self.script_case(True, failure="build")
        self.assertEqual(result.returncode, 23); self.assertEqual(calls, [])
        self.assertEqual(self.verification["phases"]["build"], "FAIL")
        self.assertEqual(self.verification["phases"]["instrumentation"], "NOT_RUN")
        result, calls, _ = self.script_case(True, failure="artifacts")
        self.assertEqual(result.returncode, 24)
        self.assertEqual(self.verification["phases"]["instrumentation"], "PASS")
        self.assertEqual(self.verification["phases"]["artifacts"], "FAIL")
        self.assertEqual(sum(call[:3] == ["shell", "am", "instrument"] for call in calls), 1)

    def test_physical_serial_is_refused_before_device_mutation(self):
        result, calls, _ = self.script_case(True, serial="physical-fixture-only")
        self.assertEqual(result.returncode, 2)
        self.assertEqual(calls, [])

    def test_build_phase_builds_once_and_never_touches_a_device(self):
        result, calls, diagnostic = self.script_case(True, serial="", phase="build")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(self.gradle_runs, 1)
        self.assertEqual(calls, [])
        self.assertIsNone(diagnostic)

    def test_device_phase_tests_prebuilt_apks_without_rebuilding(self):
        result, calls, _ = self.script_case(True, phase="device", prebuilt=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(self.gradle_runs, 0)
        self.assertEqual(sum(call[:3] == ["shell", "am", "instrument"] for call in calls), 1)

    def test_device_phase_refuses_missing_build_before_device_mutation(self):
        result, calls, _ = self.script_case(True, phase="device")
        self.assertEqual(result.returncode, 2)
        self.assertIn("Prebuilt input missing", result.stderr)
        self.assertEqual((self.gradle_runs, calls), (0, []))

    def test_unknown_phase_is_refused(self):
        result, calls, _ = self.script_case(True, phase="install")
        self.assertEqual(result.returncode, 2)
        self.assertEqual((self.gradle_runs, calls), (0, []))

    def test_device_phase_still_blocks_on_foreign_anr(self):
        result, calls, diagnostic = self.script_case(False, phase="device", prebuilt=True)
        self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
        self.assertFalse(any(call[:3] == ["shell", "am", "instrument"] for call in calls))
        self.assertEqual(diagnostic["reason"], "foreign_anr")


FIXTURE = Path(__file__).parent / "fixtures/android-compositing-loss-45814588860.txt"
LOST = ("ai.hypeproof.studio.UiSync$DeviceFocusLost: device focus lost (device state, not a product result): {test}: "
        "Espresso found no root with window focus [at failure, before teardown: WM mCurrentFocus=Window{{ac7efa7 u0 app.pkg/app.Main}}; "
        "mFocusedApp=ActivityRecord{{dc57819 u0 app.pkg/app.Main t23}} | InputDispatcher FocusedWindows: <none> | "
        "FocusRequests: displayId=0, name='ac7efa7 app.pkg/app.Main' result='{request}' | "
        "app input windows: 7: name={name} app.pkg/app.Main, id=460, displayId=0, inputConfig={config}, alpha={alpha}]")


def run(*tests):
    """`am instrument -r` output; each test is (name, code, first stack line or None)."""
    lines = []
    for number, (name, code, stack) in enumerate(tests, 1):
        head = ["INSTRUMENTATION_STATUS: class=ai.hypeproof.studio.JourneyTest", f"INSTRUMENTATION_STATUS: current={number}",
                f"INSTRUMENTATION_STATUS: test={name}"]
        lines += head + ["INSTRUMENTATION_STATUS_CODE: 1"] + head
        if stack is not None:
            lines += ["INSTRUMENTATION_STATUS: stack=" + stack, "\tat ai.hypeproof.studio.UiSync$1.evaluate(UiSync.java:481)"]
        lines.append(f"INSTRUMENTATION_STATUS_CODE: {code}")
    return "\n".join(lines) + "\n"


def lost(test, request="NOT_VISIBLE", name="ac7efa7", config="NOT_VISIBLE", alpha="0"):
    return LOST.format(test=test, request=request, name=name, config=config, alpha=alpha)


class CompositingLoss(unittest.TestCase):
    """Reporting only: the classification never changes a test result or the exit code."""

    def test_real_run_45814588860_excerpt_is_observed_from_test_7(self):
        result = module.compositing_loss(FIXTURE.read_text())
        self.assertEqual(result["state"], "observed")
        self.assertEqual(result["onset"], {"test": "QuestionJourneyTest#guestDictationAndBackgroundPreserveWordsWithoutAnAccountOrSend",
                                           "window": "ai.hypeproof.studio.mobile.preview/ai.hypeproof.studio.QuestionActivity"})
        self.assertEqual(result["same_cause_tests"], ["QuestionJourneyTest#guestDictationAndBackgroundPreserveWordsWithoutAnAccountOrSend",
                                                      "QuestionJourneyTest#deniedLoginAndCorruptGuestFileRemainLocalAndIntact"])
        self.assertEqual((result["failed_tests"], result["other_failed_tests"]), (2, []))

    def test_passing_run_is_not_observed(self):
        result = module.compositing_loss(run(("a", 0, None), ("b", 0, None)))
        self.assertEqual((result["state"], result["failed_tests"], result["same_cause_tests"]), ("not_observed", 0, []))

    def test_each_part_of_the_signature_is_required(self):
        for stack in [lost("t", alpha="1"), lost("t", alpha="0.5"), lost("t", request="OK"),
                      lost("t", config="NOT_FOCUSABLE"), lost("t", name="b701fe1"),
                      lost("t").replace("device focus lost (device state, not a product result)", "assertion failed"),
                      lost("t").split(" | app input windows:")[0] + "]",
                      # The pre-#4448 message (run 44994131331) has only the focus after teardown.
                      "ai.hypeproof.studio.UiSync$DeviceFocusLost: device focus lost (device state, not a product result): t: Espresso found no root "
                      "with window focus [mCurrentFocus=Window{562be39 u0 com.google.android.apps.nexuslauncher/.NexusLauncherActivity}]"]:
            with self.subTest(stack=stack[-90:]):
                result = module.compositing_loss(run(("t", -2, stack)))
                self.assertEqual((result["state"], result["other_failed_tests"]), ("not_observed", ["JourneyTest#t"]))

    def test_not_visible_among_other_flags_matches(self):
        result = module.compositing_loss(run(("t", -2, lost("t", config="NOT_VISIBLE | NOT_FOCUSABLE"))))
        self.assertEqual(result["same_cause_tests"], ["JourneyTest#t"])

    def test_other_failures_stay_separate_before_and_after_onset(self):
        result = module.compositing_loss(run(("early", -2, "java.lang.AssertionError: draft changed"),
                                             ("onset", -2, lost("onset")), ("pass", 0, None),
                                             ("later", -1, "java.lang.IllegalStateException: boom"),
                                             ("same", -2, lost("same"))))
        self.assertEqual(result["onset"]["test"], "JourneyTest#onset")
        self.assertEqual(result["same_cause_tests"], ["JourneyTest#onset", "JourneyTest#same"])
        self.assertEqual(result["other_failed_tests"], ["JourneyTest#early", "JourneyTest#later"])
        self.assertEqual(result["failed_tests"], 4)

    def test_ignored_and_assumption_results_are_not_failures(self):
        result = module.compositing_loss(run(("ignored", -3, None), ("assumed", -4, lost("assumed"))))
        self.assertEqual((result["failed_tests"], result["state"]), (0, "not_observed"))


RETRY_FIXTURE = Path(__file__).parent / "fixtures/android-compositing-loss-49941788468.txt"
SCREEN_FIXTURE = Path(__file__).parent / "fixtures/android-compositing-loss-49941788468-screen.raw.gz"


def prefixes(log):
    """The log as the runner reads it while it grows: cut after each finished test."""
    lines, cuts = log.splitlines(), []
    for index, line in enumerate(lines):
        if line.startswith("INSTRUMENTATION_STATUS_CODE: ") and line != "INSTRUMENTATION_STATUS_CODE: 1":
            cuts.append("\n".join(lines[:index + 1]) + "\n")
    return cuts


class FailedTests(unittest.TestCase):
    """What the runner's job-log summary lists: run order, with each failure's exception class."""

    def test_real_run_49941788468_lists_seven_device_losses_in_order(self):
        result = module.failed_tests(RETRY_FIXTURE.read_text())
        self.assertEqual((result["finished"], len(result["failed"])), (10, 7))
        self.assertEqual(result["failed"][0], {"test": "ConversationHistoryTest#queuedLayoutKeepsActualKeyboardScrollBeforeTraversal",
                                               "exception": "UiSync$DeviceFocusLost"})

    def test_exception_class_is_the_simple_name_on_the_first_stack_line(self):
        for stack, expected in [("java.lang.AssertionError: draft changed\n\tat x.y(Z.java:1)", "AssertionError"),
                                ("androidx.test.espresso.NoMatchingViewException: No views in hierarchy", "NoMatchingViewException"),
                                ("java.lang.IllegalStateException", "IllegalStateException"), ("", "no stack"),
                                ("::warning title=x::y", "unknown")]:
            with self.subTest(expected=expected):
                self.assertEqual(module.exception_class(stack), expected)

    def test_a_long_stack_parses_in_linear_time_for_the_summary_and_the_classifier(self):
        """600,000 short stack lines. Joined by repeated string concatenation, this
        takes tens of seconds; collected as a list and joined once, well under one.
        The classifier reads the whole stack; the summary keeps its first line."""
        log = ("INSTRUMENTATION_STATUS: class=ai.hypeproof.studio.JourneyTest\nINSTRUMENTATION_STATUS: test=t\n"
               "INSTRUMENTATION_STATUS: stack=java.lang.AssertionError: y\n" + "\tat a.b\n" * 600_000
               + "INSTRUMENTATION_STATUS_CODE: -2\n")
        started = time.monotonic()
        [result] = module.instrumentation_results(log)
        self.assertLess(time.monotonic() - started, 5)
        self.assertEqual(result["stack"].count("\n"), 600_000)
        self.assertEqual(module.instrumentation_results(log, stack_lines=1)[0]["stack"], "java.lang.AssertionError: y")

    def test_passes_ignored_and_assumption_results_are_not_listed(self):
        result = module.failed_tests(run(("a", 0, None), ("b", -3, None), ("c", -4, "x"), ("d", -1, "java.lang.Error: e")))
        self.assertEqual(result, {"finished": 4, "failed": [{"test": "JourneyTest#d", "exception": "Error"}]})


class PersistentLoss(unittest.TestCase):
    """The runner's one retry: only a loss that persists, with no failure of another cause."""

    def test_real_run_49941788468_fires_first_at_the_fifth_loss_in_a_row(self):
        cuts = prefixes(RETRY_FIXTURE.read_text())
        self.assertEqual(len(cuts), 10)
        # Two passes, two losses, a clipboard pass, then losses: tests that need no window pass
        # after the onset, so "every test failed" would never fire on this run.
        self.assertEqual([module.persistent_loss(cut) for cut in cuts[:9]], [None] * 9)
        self.assertEqual(module.persistent_loss(cuts[9]),
                         {"onset": "ConversationHistoryTest#queuedLayoutKeepsActualKeyboardScrollBeforeTraversal",
                          "streak": 5, "failed_tests": 7, "finished_tests": 10})

    def test_four_losses_in_a_row_are_not_enough(self):
        losses = [(f"t{n}", -2, lost(f"t{n}")) for n in range(5)]
        self.assertIsNone(module.persistent_loss(run(*losses[:4])))
        self.assertEqual(module.persistent_loss(run(*losses))["streak"], 5)

    def test_a_pass_or_a_non_failure_ends_the_streak(self):
        losses = [(f"t{n}", -2, lost(f"t{n}")) for n in range(4)]
        for between in [("pass", 0, None), ("ignored", -3, None), ("assumed", -4, None)]:
            with self.subTest(between=between[0]):
                self.assertIsNone(module.persistent_loss(run(*losses, between, ("last", -2, lost("last")))))

    def test_one_failure_with_another_cause_is_never_retried(self):
        losses = [(f"t{n}", -2, lost(f"t{n}")) for n in range(6)]
        for other in [("draft", -2, "java.lang.AssertionError: draft changed"),
                      ("crash", -1, "java.lang.IllegalStateException: boom"),
                      ("partial", -2, lost("partial", alpha="1"))]:
            with self.subTest(other=other[0]):
                self.assertIsNone(module.persistent_loss(run(other, *losses)))
                self.assertIsNone(module.persistent_loss(run(*losses[:3], other, *losses[3:])))

    def test_no_failure_is_not_a_loss(self):
        self.assertIsNone(module.persistent_loss(""))
        self.assertIsNone(module.persistent_loss(run(("a", 0, None), ("b", 0, None))))

    def test_a_normal_end_still_counts_but_a_crash_or_failed_run_never_does(self):
        log = RETRY_FIXTURE.read_text()
        self.assertEqual(module.persistent_loss(log + NORMAL_END)["streak"], 5)
        for name, end in ENDINGS.items():
            with self.subTest(end=name):
                self.assertIsNone(module.persistent_loss(log + end))

    def test_a_product_failure_after_the_streak_is_never_retried(self):
        # The complete log the runner reads after stopping the verifier (review g194).
        self.assertIsNone(module.persistent_loss(RETRY_FIXTURE.read_text() + PRODUCT_FAILURE))


# How AndroidJUnitRunner ends `am instrument -w -r`: a normal run, then three abnormal ends.
NORMAL_END = ("INSTRUMENTATION_RESULT: stream=\n\nTime: 512.3\n\nFAILURES!!!\nTests run: 10,  Failures: 7\n\n\n"
              "INSTRUMENTATION_CODE: -1\n")
ENDINGS = {
    "process crashed": "INSTRUMENTATION_RESULT: shortMsg=Process crashed.\nINSTRUMENTATION_CODE: 0\n",
    "long message": "INSTRUMENTATION_RESULT: longMsg=java.lang.RuntimeException: boom\nINSTRUMENTATION_CODE: 0\n",
    "never started": "INSTRUMENTATION_FAILED: ai.hypeproof.studio.mobile.preview.test/androidx.test.runner.AndroidJUnitRunner\n",
    "crash reported in a test": ("INSTRUMENTATION_STATUS: class=ai.hypeproof.studio.JourneyTest\nINSTRUMENTATION_STATUS: test=next\n"
                                 "INSTRUMENTATION_STATUS: stack=Test failed to run to completion. Reason: "
                                 "'Instrumentation run failed due to 'Process crashed.''\nINSTRUMENTATION_STATUS_CODE: -2\n"),
    "stream with another code": "INSTRUMENTATION_RESULT: stream=\nOK (10 tests)\nINSTRUMENTATION_CODE: 0\n",
}
PRODUCT_FAILURE = ("INSTRUMENTATION_STATUS: class=ai.hypeproof.studio.mobile.ConversationHistoryTest\n"
                   "INSTRUMENTATION_STATUS: test=draftSurvivesRotation\nINSTRUMENTATION_STATUS_CODE: 1\n"
                   "INSTRUMENTATION_STATUS: class=ai.hypeproof.studio.mobile.ConversationHistoryTest\n"
                   "INSTRUMENTATION_STATUS: test=draftSurvivesRotation\n"
                   "INSTRUMENTATION_STATUS: stack=java.lang.AssertionError: draft changed after rotation\n"
                   "INSTRUMENTATION_STATUS_CODE: -2\n")


class InstrumentationEnd(unittest.TestCase):
    def test_running_completed_and_abnormal(self):
        log = RETRY_FIXTURE.read_text()
        self.assertEqual(module.instrumentation_end(log), {"state": "running"})
        self.assertEqual(module.instrumentation_end(log + NORMAL_END), {"state": "completed"})
        self.assertEqual(module.instrumentation_end(log + "INSTRUMENTATION_RESULT: stream=\nTime: 1\n"), {"state": "running"})
        reasons = {name: module.instrumentation_end(log + end) for name, end in ENDINGS.items()}
        self.assertEqual({name: result["state"] for name, result in reasons.items()}, dict.fromkeys(ENDINGS, "abnormal"))
        self.assertEqual(reasons["process crashed"]["reason"], "process_crashed")
        self.assertEqual(reasons["long message"]["reason"], "result_longMsg")
        self.assertEqual(reasons["never started"]["reason"], "instrumentation_failed")
        self.assertEqual(reasons["stream with another code"]["reason"], "code_0")
        self.assertEqual(module.instrumentation_end(log + NORMAL_END + NORMAL_END)["state"], "abnormal")


def screencap(width, height, lit=(), level=200, header=16, pixel_format=1):
    """A raw screencap: black RGBA with alpha 255, and `lit` (x, y) pixels at `level`."""
    pixels = bytearray(b"\0\0\0\xff" * width * height)
    for x, y in lit:
        pixels[(y * width + x) * 4] = level
    fields = (width, height, pixel_format, 0)[:header // 4]
    return struct.pack("<" + "I" * len(fields), *fields) + bytes(pixels)


class DarkScreen(unittest.TestCase):
    def test_real_screen_of_run_49941788468_is_dark_with_its_lit_navigation_handle(self):
        raw = gzip.decompress(SCREEN_FIXTURE.read_bytes())
        self.assertEqual(module.dark_screen(raw), {"state": "dark", "width": 1080, "height": 2400,
                                                   "rows_checked": 2280, "lit_values": 0, "brightest": 0})
        # The handle is lit in the rows left out; checking every row would call it lit.
        with patch.object(module, "NAVIGATION_SHARE", 0):
            self.assertEqual(module.dark_screen(raw)["state"], "lit")

    def test_one_lit_value_above_the_navigation_rows_is_lit(self):
        self.assertEqual(module.dark_screen(screencap(10, 100))["state"], "dark")
        self.assertEqual(module.dark_screen(screencap(10, 100, lit=[(3, 94)]))["state"], "lit")
        self.assertEqual(module.dark_screen(screencap(10, 100, lit=[(3, 95)]))["state"], "dark")
        self.assertEqual(module.dark_screen(screencap(10, 100, lit=[(0, 0)], level=17))["brightest"], 17)
        self.assertEqual(module.dark_screen(screencap(10, 100, lit=[(0, 0)], level=16))["state"], "dark")

    def test_every_colour_channel_counts_and_alpha_does_not(self):
        for channel in range(3):
            raw = bytearray(screencap(4, 40))
            raw[16 + 4 * 9 + channel] = 90
            self.assertEqual(module.dark_screen(bytes(raw))["state"], "lit")
        self.assertEqual(module.dark_screen(screencap(4, 40))["lit_values"], 0)

    def test_older_twelve_byte_header_reads_and_anything_else_is_unreadable_never_dark(self):
        self.assertEqual(module.dark_screen(screencap(4, 40, header=12))["state"], "dark")
        for raw in [b"", b"retained diagnostic fixture\n", screencap(4, 40)[:-1], screencap(4, 40, pixel_format=4),
                    screencap(0, 0), b"\x89PNG\r\n\x1a\n" + bytes(64)]:
            with self.subTest(size=len(raw)):
                self.assertEqual(module.dark_screen(raw)["state"], "unreadable")


if __name__ == "__main__":
    unittest.main()
