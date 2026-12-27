import importlib.util
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / 'scripts' / 'scrub-signin-log.py'
spec = importlib.util.spec_from_file_location('scrub_signin_log', SCRIPT)
scrub_signin_log = importlib.util.module_from_spec(spec)
spec.loader.exec_module(scrub_signin_log)

EMAIL = 'planted.reviewer@synthetic.invalid'
PASSWORD = 'Zq7-planted-Passphrase-91x'
CASE = "-[HPStudioUITests.StudioReviewAccountSignInTests testReviewAccountSignsInThroughLabAndLoadsAccount]"
SAMPLE = f"""Test Suite 'Selected tests' started at 2026-12-11 02:54:11.300.
Test Case '{CASE}' started.
    t =    60.10s Tap "심사·테스트 계정으로 로그인" Button
    t =    61.20s Type '{EMAIL[:18]}...' into "이메일" TextField
    t =    61.21s     Find the "이메일" TextField
    t =    63.40s Type '{PASSWORD[:18]}...' into "비밀번호" SecureTextField
    t =    63.41s Type '{PASSWORD}' into "비밀번호" SecureTextField
note: account {EMAIL} signed in
Test Case '{CASE}' passed ({EMAIL[:6]} 70.1 seconds).
Test Case '{CASE}' passed (70.123 seconds).
** TEST SUCCEEDED **
"""


def prefixes(value):
    return [value[:n] for n in range(4, len(value) + 1)]


class ScrubSigninLog(unittest.TestCase):
    def assert_clean(self, text):
        for value in (EMAIL, PASSWORD):
            self.assertEqual([p for p in prefixes(value) if p in text], [])

    def test_no_prefix_of_four_or_more_survives_and_results_stay(self):
        kept = scrub_signin_log.scrub(SAMPLE, [EMAIL, PASSWORD])
        self.assert_clean(kept)
        self.assertIn(f"Test Case '{CASE}' started.", kept.splitlines())
        self.assertIn(f"Test Case '{CASE}' passed (70.123 seconds).", kept.splitlines())
        self.assertIn('** TEST SUCCEEDED **', kept.splitlines())
        self.assertNotIn("Type '", kept)
        self.assertNotIn('t =', kept)

    def test_cli_reads_the_values_from_the_runner_environment(self):
        with tempfile.TemporaryDirectory() as tmp:
            raw, out = Path(tmp, 'raw.log'), Path(tmp, 'kept.log')
            raw.write_text(SAMPLE)
            env = dict(os.environ, TEST_RUNNER_HP_REVIEW_EMAIL=EMAIL, TEST_RUNNER_HP_REVIEW_PASSWORD=PASSWORD)
            subprocess.run([sys.executable, str(SCRIPT), str(raw), str(out)], env=env, check=True)
            kept = out.read_text()
        self.assert_clean(kept)
        self.assertEqual(sum(line.startswith('Test Case') for line in kept.splitlines()), 2)
        self.assertIn('[line withheld', kept)

    def test_collector_still_reads_a_pass_from_the_kept_log(self):
        sys.path.insert(0, str(SCRIPT.parent))
        spec2 = importlib.util.spec_from_file_location('collect', SCRIPT.parent / 'collect-signin-journey.py')
        collect = importlib.util.module_from_spec(spec2)
        spec2.loader.exec_module(collect)
        sample = SAMPLE.replace(f"Test Case '{CASE}' passed ({EMAIL[:6]} 70.1 seconds).\n", '')
        kept = scrub_signin_log.scrub(sample, [EMAIL, PASSWORD])
        self.assertEqual(collect.browser_status(kept, 0, collect.ACCOUNT_TEST), 'PASS')


if __name__ == '__main__':
    unittest.main()
