"""#4868: the daily "the nightly has not run tests" alert posts at most once a day, only with S5's verdict."""
from __future__ import annotations
import contextlib
import importlib.util
import inspect
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest import mock

NATIVE = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location('nightly_stale_alert', NATIVE / 'scripts/nightly-stale-alert.py')
alert = importlib.util.module_from_spec(SPEC); SPEC.loader.exec_module(alert)

HOOK = 'https://discord.com/api/webhooks/1/secret-token-value'
STALE = {'workflow': 'studio-native-mobile-nightly.yml', 'maxAgeH': 36, 'state': 'stale',
         'detail': 'studio-native-mobile-nightly.yml: no run on main completed within 36 h; the latest ended 50 h ago: '
                   'https://github.com/hypeproof/hypeproof-studio/actions/runs/1 (abcdef12)',
         'lastTested': {'url': 'https://github.com/hypeproof/hypeproof-studio/actions/runs/1',
                        'endedAt': '2026-12-14T22:00:00Z', 'conclusion': 'success'}}
FRESH = {**STALE, 'state': 'fresh', 'detail': 'studio-native-mobile-nightly.yml green on main 5 h ago'}
MAIN = {'GITHUB_EVENT_NAME': 'schedule', 'GITHUB_REF': 'refs/heads/main', 'GITHUB_RUN_ATTEMPT': '1',
        'GITHUB_SERVER_URL': 'https://github.com', 'GITHUB_REPOSITORY': 'hypeproof/hypeproof-studio', 'GITHUB_RUN_ID': '90',
        'ALERTS_WEBHOOK': HOOK}


class NightlyStaleAlert(unittest.TestCase):
    def run_main(self, verdict, env=MAIN, answer=('posted', 'HTTP 200, message id present', '77'), raw=None):
        posted, out = [], io.StringIO()
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'nightly-stale.json'
            if raw is not None or verdict is not None:
                path.write_text(raw if raw is not None else json.dumps(verdict))
            with mock.patch.dict(os.environ, env, clear=True), \
                    mock.patch.object(alert, 'post_alert', lambda hook, text: posted.append((hook, text)) or answer), \
                    contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
                rc = alert.main(['--verdict', str(path)])
        return rc, posted, out.getvalue()

    def test_it_posts_through_the_nightly_failure_posts_function(self):
        """One post rule for #alerts: a message id, Discord addresses only, no redirect (nightly-failure-issue.py)."""
        self.assertTrue(inspect.getsourcefile(alert.post_alert).endswith('nightly-failure-issue.py'))
        self.assertEqual(alert.post_alert.__name__, 'post_alert')

    def test_fresh_posts_nothing(self):
        rc, posted, out = self.run_main([FRESH])
        self.assertEqual((rc, posted), (0, []))
        self.assertIn('ran tests within the window: studio-native-mobile-nightly.yml green on main 5 h ago', out)

    def test_stale_posts_once_from_the_first_attempt_of_the_scheduled_run_on_main(self):
        rc, posted, out = self.run_main([STALE])
        self.assertEqual(rc, 0)
        [(hook, text)] = posted
        self.assertEqual(hook, HOOK)
        self.assertEqual(text, 'iOS nightly has not run tests on main within 36 h: ' + STALE['detail'] + '. A release cut '
                         'stops at S5 until a nightly on main runs tests. Run: '
                         'https://github.com/hypeproof/hypeproof-studio/actions/runs/90')
        self.assertIn('#alerts: posted that the nightly has not run tests (HTTP 200, message id present).', out)
        self.assertNotIn('secret-token-value', out)

    def test_a_post_that_failed_or_may_have_arrived_fails_the_run_and_is_not_retried(self):
        for answer in (('failed', 'HTTP 404', None), ('uncertain', 'no answer from Discord; the post may have arrived', None),
                       ('uncertain', 'HTTP 200, no message id', None)):
            with self.subTest(answer=answer):
                rc, posted, out = self.run_main([STALE], answer=answer)
                self.assertEqual((rc, len(posted)), (1, 1))
                self.assertIn(f'::error::#alerts was not told that the nightly has not run tests: {answer[0]} ({answer[1]}). '
                              "Not retried today; tomorrow's run asks again.", out)

    def test_only_the_first_attempt_of_the_scheduled_run_on_main_posts(self):
        """Stateless: the workflow is scheduled once a day, so this is at most one post a day."""
        for change, why in (({'GITHUB_EVENT_NAME': 'workflow_dispatch'}, 'workflow_dispatch on refs/heads/main'),
                            ({'GITHUB_REF': 'refs/heads/feature'}, 'schedule on refs/heads/feature'),
                            ({'GITHUB_REF': 'refs/heads/Main'}, 'schedule on refs/heads/Main'),
                            ({'GITHUB_RUN_ATTEMPT': '2'}, 'attempt 2 is a rerun'),
                            ({'GITHUB_RUN_ATTEMPT': ''}, 'attempt ? is a rerun')):
            with self.subTest(why=why):
                rc, posted, out = self.run_main([STALE], env={**MAIN, **change})
                self.assertEqual((rc, posted), (0, []))
                self.assertIn(why, out)
                self.assertIn('It would post: iOS nightly has not run tests on main within 36 h', out)
                self.assertNotIn('secret-token-value', out)

    def test_a_verdict_it_cannot_read_posts_nothing_and_fails(self):
        bad = [None, [], {}, [STALE, 'x'], [{**STALE, 'state': 'unreadable'}], [{**STALE, 'state': None}],
               [{**STALE, 'detail': ''}], [{k: v for k, v in STALE.items() if k != 'detail'}], [{**STALE, 'maxAgeH': True}],
               [{**STALE, 'maxAgeH': '36'}], [{**STALE, 'maxAgeH': 0}], [{**STALE, 'workflow': '../x.yml'}],
               [{**STALE, 'workflow': 'x.sh'}]]
        for verdict in bad:
            with self.subTest(verdict=verdict):
                rc, posted, out = self.run_main(verdict, raw=json.dumps(verdict))
                self.assertEqual((rc, posted), (1, []))
                self.assertIn('::error::The staleness verdict could not be read', out)
        for raw in ('', 'not json'):
            with self.subTest(raw=raw):
                self.assertEqual(self.run_main(None, raw=raw)[:2], (1, []))
        self.assertEqual(self.run_main(None)[:2], (1, []), 'no file')

    def test_the_real_post_function_never_prints_a_webhook_that_is_not_discords(self):
        out = io.StringIO()
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'v.json'
            path.write_text(json.dumps([STALE]))
            env = {**MAIN, 'ALERTS_WEBHOOK': 'https://evil.example/api/webhooks/1/secret-token-value'}
            with mock.patch.dict(os.environ, env, clear=True), contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
                rc = alert.main(['--verdict', str(path)])
        self.assertEqual(rc, 1)
        self.assertIn('failed (ALERTS_WEBHOOK is not a Discord webhook address)', out.getvalue())
        self.assertNotIn('secret-token-value', out.getvalue())
        self.assertNotIn('evil.example', out.getvalue())

    def test_a_long_detail_is_cut_to_discords_limit(self):
        rc, posted, _ = self.run_main([{**STALE, 'detail': 'x' * 3000}])
        self.assertEqual((rc, len(posted[0][1])), (0, 1900))


if __name__ == '__main__':
    unittest.main()
