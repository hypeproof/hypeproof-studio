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
PARTS = {'App': '1' * 40, 'Sources': '2' * 40, 'Tests': '3' * 40, 'UITests': '4' * 40, 'docs': '5' * 40, 'NOTES.md': '6' * 40}


NOW = datetime.datetime(2026, 12, 25, 12, tzinfo=datetime.timezone.utc)
DAILY = f'studio-testflight:daily-{NEW[:12]}:x'
NO_MAC = {'name': 'upload (ios)', 'conclusion': 'cancelled', 'runner_name': '', 'steps': []}
REFUSED = {'name': 'upload (ios)', 'conclusion': 'failure', 'runner_name': 'xcode-27-1', 'steps': [{'name': 'Archive'}]}


def folder(**changed):
    return [{'name': name, 'sha': sha} for name, sha in {**PARTS, **changed}.items()]


def named(source, platform='ios'):
    return {'name': f'upload ({platform}) {source}', 'conclusion': 'success', 'runner_name': 'xcode-27-1', 'steps': [{}]}


def upload(id=1, conclusion='success', status='completed', title='', hours=48):
    return {'id': id, 'conclusion': conclusion, 'status': status, 'display_title': title, 'html_url': f'https://example.invalid/{id}',
            'created_at': (NOW - datetime.timedelta(hours=hours)).isoformat().replace('+00:00', 'Z')}


class Decide(unittest.TestCase):
    def decide(self, green={'head_sha': NEW}, uploads=None, names=(f'studio-testflight-ios-{OLD}',), new=None, status='ahead', jobs=(NO_MAC,), files=()):
        sources = {OLD: folder(), NEW: folder(App='9' * 40) if new is None else new}
        return daily.decide(green, [upload()] if uploads is None else uploads, lambda run: list(names),
                            lambda old, new: {'status': status, 'files': [{'filename': f} for f in files]},
                            lambda run: list(jobs), sources.__getitem__, NOW)

    def test_a_changed_green_app_is_uploaded(self):
        self.assertEqual(self.decide()[0], NEW)

    def test_nothing_new_nothing_older_nothing_outside_the_app(self):
        self.assertIsNone(self.decide(green=None)[0])
        self.assertIsNone(self.decide(green={'head_sha': OLD})[0])
        for status in ('behind', 'diverged', 'identical', None):
            self.assertIsNone(self.decide(status=status)[0])
        self.assertIsNone(self.decide(new=folder())[0])
        self.assertIsNone(self.decide(new=folder(**{name: '8' * 40 for name in ('Tests', 'UITests', 'docs', 'NOTES.md')}))[0])

    def test_a_long_file_list_neither_makes_nor_hides_an_app_change(self):
        other = tuple(f'docs/{n}.md' for n in range(300))
        self.assertIsNone(self.decide(files=other, new=folder())[0])
        source, reason = self.decide(files=other, new=folder(Sources='9' * 40))
        self.assertEqual(source, NEW); self.assertIn('Sources', reason)
        self.assertEqual(self.decide(new=folder(Added='9' * 40))[0], NEW)
        self.assertEqual(self.decide(new=[e for e in folder() if e['name'] != 'App'])[0], NEW)

    def test_an_app_folder_that_cannot_be_read_in_full_stops_it(self):
        for entries in ({'message': 'Not Found'}, [], folder()[2:], folder() * 200, [{'name': 'App', 'sha': None}]):
            with self.assertRaises(daily.Unreadable):
                self.decide(new=entries)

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

    def test_the_last_source_is_known_after_its_artifact_has_expired(self):
        quiet = [upload(hours=24 * 40)]
        with self.assertRaises(daily.Unreadable):  # a run from before the job name, with its artifact gone
            self.decide(uploads=quiet, names=(), jobs=({'name': 'upload (ios)', 'conclusion': 'success'},))
        self.assertEqual(self.decide(uploads=quiet, names=(), jobs=(named(OLD),))[0], NEW)
        self.assertIsNone(self.decide(uploads=quiet, names=(), jobs=(named(NEW),))[0])
        self.assertIsNone(self.decide(uploads=quiet, jobs=(named(NEW),))[0])  # the job name wins over the artifact
        with self.assertRaises(daily.Unreadable):
            self.decide(uploads=quiet, names=(), jobs=(named(OLD), named(NEW)))
        # Recovery from that stop: one later upload by hand names its source again.
        self.assertEqual(daily.last_uploaded([upload(2), *quiet], lambda run: [named(NEW)] if run == 2 else [], lambda run: []), NEW)

    def test_the_last_upload_before_the_job_name_is_known(self):
        (run, source), = daily.BEFORE_JOB_NAMES.items()
        self.assertEqual(daily.last_uploaded([upload(run)], lambda run: [{'name': 'upload (ios)'}], lambda run: []), source)

    def test_a_job_that_names_its_source_still_counts_as_refused_or_without_a_mac(self):
        for job, answer in ((REFUSED, 'refused'), (NO_MAC, 'no-mac')):
            self.assertEqual(daily.upload_job([{**job, 'name': named(NEW)['name']}]), answer)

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


class ReportStart(unittest.TestCase):
    def run_report(self, result, issues=()):
        calls = []

        def gh(*args):
            calls.append(args)
            return daily.json.dumps(list(issues))
        keep, daily.gh = daily.gh, gh
        try:
            daily.report_start(result, 'https://example.invalid/run')
        finally:
            daily.gh = keep
        return [c for c in calls if c[1] != 'list']

    def test_one_issue_while_starts_fail_closed_by_one_that_works(self):
        ours = {'number': 5, 'title': daily.START_TITLE, 'body': daily.START_MARKER, 'state': 'OPEN', 'comments': []}
        for result in ('failure', 'cancelled'):
            created, = self.run_report(result)
            self.assertEqual(created[:2], ('issue', 'create')); self.assertIn('https://example.invalid/run', created[-1])
            self.assertEqual(self.run_report(result, [ours]), [])
            self.assertEqual(self.run_report(result, [{**ours, 'state': 'CLOSED'}])[0][:2], ('issue', 'create'))
            self.assertEqual(self.run_report(result, [{**ours, 'body': 'by hand'}])[0][:2], ('issue', 'create'))
        self.assertEqual([c[:3] for c in self.run_report('success', [ours])], [('issue', 'close', '5')])
        self.assertEqual(self.run_report('success'), [])
        self.assertEqual(self.run_report('skipped', [ours]), [])

    def test_a_start_failure_is_written_even_when_the_uploads_cannot_be_read(self):
        done = []

        def broken(path):
            raise daily.subprocess.CalledProcessError(1, 'gh')
        keep = daily.report_start, daily.api, dict(daily.os.environ)
        daily.report_start, daily.api = lambda *args: done.append(args), broken
        daily.os.environ.update(START_RESULT='failure', RUN_URL='url')
        try:
            with self.assertRaises(daily.subprocess.CalledProcessError):
                daily.main(['report'])
        finally:
            daily.report_start, daily.api = keep[:2]
            daily.os.environ.clear(); daily.os.environ.update(keep[2])
        self.assertEqual(done, [('failure', 'url')])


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
        self.assertIn("    name: upload (${{ matrix.platform }}) ${{ inputs.expected_sha || github.sha }}\n", flow)
        self.assertEqual(daily.UPLOAD_JOB.fullmatch(f'upload (ios) {NEW}')[1], NEW)
        ours = (ROOT / '.github/workflows/studio-testflight-daily.yml').read_text()
        self.assertIn("    needs: start\n    if: always() && github.ref == 'refs/heads/main'\n", ours)
        self.assertIn('START_RESULT: ${{ needs.start.result }}\n', ours)
        self.assertNotIn('\n  workflow_run:', ours)  # not sent for a run the workflow token started
        self.assertIn('testflight-daily.py report\n', ours)
        self.assertNotIn('secrets.', ours)


if __name__ == '__main__':
    unittest.main()
