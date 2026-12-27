"""A push to main starts the Play upload (studio-android-play.yml) only when the uploaded bundle can change.

The release build runs only :app:bundleRelease, so instrumented tests, JVM unit tests and the native CI's
emulator scripts are excluded from the workflow's push paths. Every scripts/android-* file must be classified
here, so a new one is a decision, not an accident.
"""
from pathlib import Path
import re
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
from workflow_paths import glob_match, push_filter, watches  # noqa: E402

ROOT = Path(__file__).resolve().parents[3]
PLAY = ROOT / '.github/workflows/studio-android-play.yml'
SCRIPTS = 'apps/studio-native/scripts/'
TESTS = 'apps/studio-native/android/app/src/'
# Run by the upload: directly by the workflow, or by android-release.sh.
RELEASE_SCRIPTS = {'android-bundletool.sh', 'android-release.sh', 'android-release-verify.py'}
# Run only by studio-native-mobile.yml: the emulator runner, its readiness checks, the build-and-test driver.
TEST_ONLY_SCRIPTS = {'android-emulator.py', 'android-environment.py', 'android-verify.sh'}
# The files of #4895 (the history menu tap retry): a test-only change that must start no upload.
PR_4895 = [TESTS + 'androidTest/java/ai/hypeproof/studio/ConversationHistoryTest.java',
           TESTS + 'androidTest/java/ai/hypeproof/studio/TapRetry.java',
           TESTS + 'androidTest/java/ai/hypeproof/studio/TapRetryTest.java',
           SCRIPTS + 'android-emulator.py',
           'apps/studio-native/tests/test_android_emulator.py']


class AndroidPlayUploadPaths(unittest.TestCase):
    def setUp(self):
        branches, self.paths = push_filter(PLAY.read_text())
        self.assertEqual(branches, ['main'])
        self.assertIsNotNone(self.paths)

    def test_the_exclusions_are_exactly_the_test_only_paths(self):
        self.assertEqual(sorted(p[1:] for p in self.paths if p.startswith('!')),
                         sorted([TESTS + 'androidTest/**', TESTS + 'test/**'] + [SCRIPTS + n for n in TEST_ONLY_SCRIPTS]))

    def test_the_tap_retry_change_starts_no_upload(self):
        self.assertEqual([path for path in PR_4895 if watches(self.paths, path)], [])

    def test_test_only_changes_start_no_upload(self):
        for path in [TESTS + 'androidTest/java/ai/hypeproof/studio/StudioJourneyTest.java',
                     TESTS + 'test/java/ai/hypeproof/studio/StudioStateTest.java',
                     *(SCRIPTS + name for name in sorted(TEST_ONLY_SCRIPTS)),
                     SCRIPTS + 'ci/sdk-install-retry.sh']:
            with self.subTest(path=path):
                self.assertFalse(watches(self.paths, path))

    def test_app_and_release_changes_still_start_an_upload(self):
        for path in [TESTS + 'main/java/ai/hypeproof/studio/QuestionActivity.java',
                     TESTS + 'main/res/values/strings.xml', TESTS + 'main/AndroidManifest.xml',
                     'apps/studio-native/android/app/build.gradle', 'apps/studio-native/android/build.gradle',
                     'apps/studio-native/android/gradle.properties', 'apps/studio-native/android/settings.gradle',
                     *(SCRIPTS + name for name in sorted(RELEASE_SCRIPTS)),
                     SCRIPTS + 'play-upload.py', '.github/workflows/studio-android-play.yml',
                     # A new android-* script uploads until it is classified (see the next test).
                     SCRIPTS + 'android-new-step.sh']:
            with self.subTest(path=path):
                self.assertTrue(watches(self.paths, path))

    def test_every_android_script_is_classified(self):
        self.assertEqual({path.name for path in (ROOT / SCRIPTS).glob('android-*')}, RELEASE_SCRIPTS | TEST_ONLY_SCRIPTS)

    def test_the_upload_runs_only_release_scripts(self):
        # What the workflow and android-release.sh name; a test-only script there would ship unnoticed changes.
        text = PLAY.read_text().split('\njobs:', 1)[1] + (ROOT / SCRIPTS / 'android-release.sh').read_text()
        self.assertEqual(set(re.findall(r'android-[a-z-]+\.(?:sh|py)', text)), RELEASE_SCRIPTS)
        self.assertIn(':app:bundleRelease', (ROOT / SCRIPTS / 'android-release.sh').read_text())

    def test_reader_control_the_last_matching_pattern_decides(self):
        paths = ['a/**', '!a/b/**', 'a/b/keep']
        self.assertEqual([watches(paths, p) for p in ('a/x', 'a/b/y', 'a/b/keep', 'c/x')], [True, False, True, False])
        self.assertFalse(watches(['!a/**'], 'a/x'))
        self.assertTrue(glob_match('a/*', 'a/x') and not glob_match('a/*', 'a/b/x'))
        with self.assertRaises(AssertionError):
            glob_match('a/?', 'a/x')


if __name__ == '__main__':
    unittest.main()
