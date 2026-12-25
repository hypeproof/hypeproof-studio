"""The daily TestFlight start: when it uploads, and that the upload workflow accepts exactly what it sends."""
import datetime
import importlib.util
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[3]
SCRIPTS = ROOT / 'apps/studio-native/scripts'


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace('-', '_'), SCRIPTS / f'{name}.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


daily, gate = load('testflight-daily'), load('verify-native-candidate')
OLD, NEW, CONTROL = 'a' * 40, 'b' * 40, 'c' * 40
APP = 'apps/studio-native/ios/App/StudioModel.swift'


NOW = datetime.datetime(2026, 12, 25, 12, tzinfo=datetime.timezone.utc)
DAILY = f'studio-testflight:daily-{NEW[:12]}:x'
NO_MAC = {'name': 'upload (ios)', 'conclusion': 'cancelled', 'runner_name': '', 'steps': []}
REFUSED = {'name': 'upload (ios)', 'conclusion': 'failure', 'runner_name': 'xcode-27-1', 'steps': [{'name': 'Archive'}]}


def upload(id=1, conclusion='success', status='completed', title='', hours=48):
    return {'id': id, 'conclusion': conclusion, 'status': status, 'display_title': title, 'html_url': f'https://example.invalid/{id}',
            'created_at': (NOW - datetime.timedelta(hours=hours)).isoformat().replace('+00:00', 'Z')}


class Decide(unittest.TestCase):
    def decide(self, green={'head_sha': NEW}, uploads=None, names=(f'studio-testflight-ios-{OLD}',), files=(APP,), status='ahead', jobs=(NO_MAC,)):
        return daily.decide(green, [upload()] if uploads is None else uploads, lambda run: list(names),
                            lambda old, new: {'status': status, 'files': [{'filename': f} for f in files]},
                            lambda run: list(jobs), NOW)

    def test_a_changed_green_app_is_uploaded(self):
        self.assertEqual(self.decide()[0], NEW)

    def test_nothing_new_nothing_older_nothing_outside_the_app(self):
        self.assertIsNone(self.decide(green=None)[0])
        self.assertIsNone(self.decide(green={'head_sha': OLD})[0])
        for status in ('behind', 'diverged', 'identical', None):
            self.assertIsNone(self.decide(status=status)[0])
        self.assertIsNone(self.decide(files=('apps/studio-native/ios/Tests/A.swift', 'apps/studio-native/ios/UITests/B.swift',
                                             'apps/studio-native/android/app/build.gradle', 'scripts/release/create.mjs'))[0])
        self.assertEqual(self.decide(files=('docs/x.md',) * 300)[0], NEW)  # a full page may hide an app file

    def test_one_upload_at_a_time_and_at_most_three_tries_per_source(self):
        self.assertIsNone(self.decide(uploads=[upload(2, None, 'queued'), upload()])[0])
        failed = [upload(i, 'failure', title=DAILY) for i in range(2, 5)]
        self.assertEqual(self.decide(uploads=failed[:2] + [upload()])[0], NEW)
        self.assertIsNone(self.decide(uploads=failed + [upload()])[0])

    def test_a_refused_build_is_not_sent_again(self):
        self.assertIsNone(self.decide(uploads=[upload(2, 'failure', title=DAILY), upload()], jobs=(REFUSED,))[0])
        for odd in ({'steps': None}, {'runner_name': None}, {'runner_name': 'xcode-27-1'}):  # no proof of a missing Mac
            self.assertIsNone(self.decide(uploads=[upload(2, 'failure', title=DAILY), upload()], jobs=({**NO_MAC, **odd},))[0])

    def test_one_start_a_day(self):
        other = 'studio-testflight:daily-aaaaaaaaaaaa:x'
        self.assertIsNone(self.decide(uploads=[upload(2, title=other, hours=19)])[0])
        self.assertEqual(self.decide(uploads=[upload(2, title=other, hours=21)])[0], NEW)
        with self.assertRaises(daily.Unreadable):
            self.decide(uploads=[{**upload(2, title=other), 'created_at': None}])

    def test_an_unknown_last_upload_stops_it(self):
        for kwargs in ({'names': ()}, {'uploads': []}, {'uploads': [upload(1, 'failure')]},
                       {'names': (f'studio-testflight-ios-{OLD}', f'studio-testflight-ios-{NEW}')}, {'green': {'head_sha': 'main'}}):
            with self.assertRaises(daily.Unreadable):
                self.decide(**kwargs)


class Report(unittest.TestCase):
    def report(self, runs, jobs, issues):
        calls = []

        def gh(*args):
            calls.append(args)
            return daily.json.dumps(issues)
        keep = daily.api, daily.gh
        daily.api, daily.gh = lambda path: {'jobs': jobs}, gh
        try:
            daily.report(runs if isinstance(runs, list) else [runs])
        finally:
            daily.api, daily.gh = keep
        return [' '.join(c[:3]) if c[1] != 'create' else 'issue create' for c in calls if c[1] != 'list']

    def test_one_issue_for_failures_closed_by_a_success(self):
        ours = [{'number': 9, 'title': daily.TITLE, 'body': daily.MARKER, 'state': 'OPEN', 'comments': []}]
        failed = upload(7, 'failure', title=DAILY)
        self.assertEqual(self.report(failed, [REFUSED], []), ['issue create'])
        self.assertEqual(self.report(failed, [REFUSED], ours), ['issue comment 9'])
        self.assertEqual(self.report(failed, [REFUSED], [{'number': 8, 'title': daily.TITLE, 'body': 'by hand', 'state': 'OPEN', 'comments': []}]), ['issue create'])
        self.assertEqual(self.report(upload(7), [], ours), ['issue close 9'])
        self.assertEqual(self.report(upload(7), [], []), [])
        self.assertEqual(self.report(upload(7, 'failure', title='by hand'), [REFUSED], ours), [])
        self.assertEqual(self.report([], [], ours), [])

    def test_the_last_finished_upload_is_written_once(self):
        failed = upload(7, 'failure', title=DAILY)
        text = daily.report_text(failed, [REFUSED])
        issue = {'number': 9, 'title': daily.TITLE, 'body': text, 'state': 'OPEN', 'comments': []}
        self.assertEqual(self.report(failed, [REFUSED], [issue]), [])
        self.assertEqual(self.report(failed, [REFUSED], [{**issue, 'body': daily.MARKER, 'comments': [{'body': text}]}]), [])
        self.assertEqual(self.report(failed, [REFUSED], [{**issue, 'state': 'CLOSED'}]), [])  # closed by somebody: not opened again
        self.assertEqual(self.report(upload(70, 'failure', title=DAILY), [REFUSED], [issue]), ['issue comment 9'])  # 70 is not 7
        self.assertEqual(self.report(upload(70, 'failure', title=DAILY), [REFUSED], [{**issue, 'state': 'CLOSED'}]), ['issue create'])
        self.assertEqual(self.report(upload(70), [], [{**issue, 'state': 'CLOSED'}]), [])

    def test_which_upload_counts_as_the_last(self):
        failed = upload(7, 'failure', title=DAILY)
        for newer in (upload(8, None, 'in_progress', title=DAILY), upload(8, 'failure', title='by hand')):
            self.assertEqual(daily.last_finished([newer, failed])['id'], 7)
        self.assertEqual(daily.last_finished([upload(8, title='by hand'), failed])['id'], 8)
        self.assertIsNone(daily.last_finished([]))

    def test_the_text_says_what_happens_next(self):
        self.assertIn('not tried again', daily.report_text(upload(7, 'failure', title=DAILY), [REFUSED]))
        self.assertIn('never got a Mac', daily.report_text(upload(7, 'failure', title=DAILY), [NO_MAC]))
        self.assertIn('did not pass', daily.report_text(upload(7, 'failure', title=DAILY), [{'name': 'native-candidate', 'conclusion': 'failure'}]))


class Request(unittest.TestCase):
    def test_the_upload_workflow_accepts_the_request_as_an_internal_build_of_that_source(self):
        fields = daily.request(NEW, CONTROL)
        environ = {'NATIVE_EXPECTED_SHA': fields['expected_sha'], 'NATIVE_EXPECTED_WORKFLOW_SHA': fields['expected_workflow_sha'],
                   'NATIVE_OPERATION_ID': fields['operation_id'], 'NATIVE_REQUEST_DIGEST': fields['request_digest'],
                   'NATIVE_DISTRIBUTION_AUDIENCE': fields['distribution_audience'], 'GITHUB_SHA': CONTROL,
                   'GITHUB_WORKFLOW_SHA': CONTROL, 'GITHUB_REF': 'refs/heads/main', 'GITHUB_EVENT_NAME': 'workflow_dispatch',
                   'GITHUB_WORKFLOW_REF': f'{gate.REPOSITORY}/{gate.RELEASE_WORKFLOW}@refs/heads/main'}
        self.assertEqual(gate.deployment_request(environ, NEW)['expected_sha'], NEW)
        self.assertEqual(gate.distribution_audience(environ), 'internal')
        with self.assertRaises(gate.Refused):  # main moved before the start
            gate.deployment_request({**environ, 'GITHUB_SHA': OLD}, NEW)

    def test_names_match_the_workflows(self):
        flow = (ROOT / '.github/workflows' / daily.UPLOAD).read_text()
        for field in daily.request(NEW, CONTROL):
            self.assertIn(f'      {field}:', flow)
        self.assertIn("name: studio-testflight-${{ matrix.platform }}-${{ inputs.expected_sha || github.sha }}", flow)
        self.assertIn("format('studio-testflight:{0}:{1}', inputs.operation_id", flow)
        ours = (ROOT / '.github/workflows/studio-testflight-daily.yml').read_text()
        self.assertNotIn('\n  workflow_run:', ours)  # not sent for a run the workflow token started
        self.assertIn('testflight-daily.py report\n', ours)
        self.assertNotIn('secrets.', ours)


if __name__ == '__main__':
    unittest.main()
