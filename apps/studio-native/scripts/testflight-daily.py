#!/usr/bin/env python3
"""Once a day: send the newest green iPhone source on main to TestFlight, for internal testers only.

Android does this on every main change; the iPhone upload was started by hand and changes waited a median of 81 hours. This only starts studio-apple-testflight.yml with an exact
source. That workflow keeps every check it has: a successful native CI run for this source, the signed-in journey, the
signing rules. External testers and the App Store stay deliberate steps: the audience is always `internal`.

It starts an upload only when all of this holds:
  - the newest successful `Studio native mobile` push run on main names a source other than the last uploaded one, and
    the last uploaded source is its ancestor (never backwards);
  - a file that goes into the iPhone app changed between the two (APP_PATHS);
  - no upload is queued or running;
  - this script started no upload in the last DAY_HOURS hours;
  - no upload job of this source ran and failed: when Apple refuses a build, it refuses it again. A try that never got a
    Mac may be repeated, MAX_TRIES times in all.
How the last upload ended is read at the next daily start (`report`): a failed one goes on one open issue, once, and the
next successful upload closes it. The next change of the app is a new source and is tried again.
Anything it cannot read stops it with an error; it never guesses.

  GH_TOKEN=... python3 testflight-daily.py plan    # reads only
  GH_TOKEN=... python3 testflight-daily.py start   # the same decision, then the start
  GH_TOKEN=... python3 testflight-daily.py report  # the last finished upload: writes or closes the one issue
"""
from __future__ import annotations
import datetime
import hashlib
import json
import os
import re
import subprocess
import sys

REPOSITORY = 'hypeproof/hypeproof-studio'
NATIVE = 'studio-native-mobile.yml'
UPLOAD = 'studio-apple-testflight.yml'
MAX_TRIES = 3
DAY_HOURS = 20  # one a day; GitHub starts a schedule hours late, never the same number of hours
MARKER = '<!-- hps-testflight-daily-failure:v1 -->'
TITLE = 'The daily iPhone upload to TestFlight failed'
# What xcodebuild archives. The test targets are not in the app.
APP_PATHS = 'apps/studio-native/ios/'
NOT_APP = ('apps/studio-native/ios/Tests/', 'apps/studio-native/ios/UITests/')
ARTIFACT = re.compile(r'studio-testflight-ios-([0-9a-f]{40})')
SHA = re.compile(r'[0-9a-f]{40}')


class Unreadable(ValueError):
    pass


def api(path, *args):
    return json.loads(subprocess.check_output(['gh', 'api', f'repos/{REPOSITORY}/{path}', *args], text=True) or 'null')


def full_sha(value):
    if not isinstance(value, str) or not SHA.fullmatch(value):
        raise Unreadable('expected a full Git SHA')
    return value


def started(run):
    try:
        return datetime.datetime.fromisoformat(run['created_at'].replace('Z', '+00:00'))
    except (KeyError, AttributeError, ValueError) as exc:
        raise Unreadable('an upload run has no readable start') from exc


def app_files(files):
    return [f for f in files if f.startswith(APP_PATHS) and not f.startswith(NOT_APP)]


def operation(source):
    return 'daily-' + full_sha(source)[:12]


def last_uploaded(runs, artifacts_of):
    """Source of the newest successful upload. The run's own head is the control commit, so the artifact names it."""
    for run in runs:
        if run.get('conclusion') != 'success':
            continue
        found = {m[1] for m in (ARTIFACT.fullmatch(name) for name in artifacts_of(run['id'])) if m}
        if len(found) != 1:
            raise Unreadable(f"upload run {run['id']} does not name exactly one source")
        return found.pop()
    raise Unreadable('no successful upload among the runs that were read')


def upload_job(jobs):
    """'refused' when the upload job had a Mac and did not succeed, 'no-mac' when it never got one, else 'not-started'."""
    for job in jobs:
        if job.get('name', '').startswith('upload') and job.get('conclusion') not in (None, 'success', 'skipped'):
            # Both fields as GitHub lists them for a job that never got a runner; a missing one proves nothing.
            return 'no-mac' if job['conclusion'] == 'cancelled' and job.get('runner_name') == '' and job.get('steps') == [] else 'refused'
    return 'not-started'


def is_daily(run):
    return ':daily-' in (run.get('display_title') or '')


def decide(green, uploads, artifacts_of, compare, jobs_of, now):
    """Pure. (source or None, reason). green: newest successful native push run on main; uploads: newest first."""
    if green is None:
        return None, 'no successful native run on main'
    source = full_sha(green.get('head_sha'))
    if any(run.get('status') != 'completed' for run in uploads):
        return None, 'an upload is already queued or running'
    uploaded = last_uploaded(uploads, artifacts_of)
    if source == uploaded:
        return None, f'{source[:9]} is already uploaded'
    for run in uploads:
        if is_daily(run) and (now - started(run)).total_seconds() < DAY_HOURS * 3600:
            return None, f'an upload was started in the last {DAY_HOURS} hours'
    tries = [run for run in uploads if f':{operation(source)}:' in (run.get('display_title') or '')]
    if any(upload_job(jobs_of(run['id'])) == 'refused' for run in tries):
        return None, f'the upload of {source[:9]} ran and failed; waiting for a new source'
    if len(tries) >= MAX_TRIES:
        return None, f'{source[:9]} was started {len(tries)} times without success'
    proof = compare(uploaded, source)
    if proof.get('status') != 'ahead':
        return None, f'{source[:9]} is not newer than the uploaded {uploaded[:9]}'
    files = [f['filename'] for f in proof.get('files', [])]
    changed = app_files(files)
    # The compare answer ends at 300 files. A full page may hide an app file, so it counts as a change.
    if not changed and len(files) < 300:
        return None, f'no iPhone app file changed since {uploaded[:9]}'
    return source, f'{len(changed)} iPhone app file(s) changed since {uploaded[:9]}'


def request(source, workflow):
    body = {'expected_sha': full_sha(source), 'expected_workflow_sha': full_sha(workflow),
            'operation_id': operation(source), 'distribution_audience': 'internal'}
    digest = hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()
    return {**body, 'request_digest': digest}


def report_text(run, jobs):
    """Pure. The text for the one issue."""
    what = {'refused': 'The upload job ran and failed. This source is not tried again; the next change of the app is.',
            'no-mac': f'The upload never got a Mac. It is tried again on the next days, {MAX_TRIES} times in all.',
            'not-started': f'The checks before the upload did not pass. Tried {MAX_TRIES} times in all.'}[upload_job(jobs)]
    return f"{MARKER}\n{what}\n\nRun: {run['html_url']}\n\nWhat starts it and when: `apps/studio-native/scripts/testflight-daily.py`."


def gh(*args):
    return subprocess.check_output(['gh', *args], text=True)


def last_finished(uploads):
    """The newest finished upload that counts: any success, or our own failure. A failure by hand is its starter's."""
    return next((run for run in uploads if run.get('status') == 'completed'
                 and (run.get('conclusion') == 'success' or is_daily(run))), None)


def report(uploads):
    run = last_finished(uploads)
    if run is None:
        return
    # Only the issue this script opened: by its marker and by the author it has here. A user cannot set that author.
    found = json.loads(gh('issue', 'list', '--repo', REPOSITORY, '--state', 'all', '--author', 'app/github-actions',
                          '--search', f'"{TITLE}" in:title', '--limit', '20', '--json', 'number,title,body,state,comments'))
    ours = [i for i in found if i['title'] == TITLE and MARKER in i['body']]
    open_ones = [i['number'] for i in ours if i['state'] == 'OPEN']
    if run['conclusion'] == 'success':
        for number in open_ones:
            gh('issue', 'close', str(number), '--repo', REPOSITORY, '--comment', f"A later upload succeeded: {run['html_url']}")
        return
    # The same run is read at every start until the next upload. Written once, also when somebody closed the issue since.
    line = f"Run: {run['html_url']}\n"
    if any(line in text + '\n' for i in ours for text in (i['body'], *(c['body'] for c in i['comments']))):
        return
    text = report_text(run, api(f"actions/runs/{run['id']}/jobs?per_page=100")['jobs'])
    if open_ones:
        gh('issue', 'comment', str(open_ones[0]), '--repo', REPOSITORY, '--body', text)
    else:
        gh('issue', 'create', '--repo', REPOSITORY, '--title', TITLE, '--body', text)


def main(argv):
    if argv not in (['plan'], ['start'], ['report']):
        raise SystemExit('usage: testflight-daily.py plan|start|report')
    uploads = api(f'actions/workflows/{UPLOAD}/runs?per_page=50')['workflow_runs']
    if argv == ['report']:
        return report(uploads)
    greens = api(f'actions/workflows/{NATIVE}/runs?branch=main&event=push&status=success&per_page=1')['workflow_runs']
    source, reason = decide(
        greens[0] if greens else None, uploads,
        lambda run: [a['name'] for a in api(f'actions/runs/{run}/artifacts?per_page=100')['artifacts']],
        lambda old, new: api(f'compare/{old}...{new}'),
        lambda run: api(f'actions/runs/{run}/jobs?per_page=100')['jobs'],
        datetime.datetime.now(datetime.timezone.utc))
    line = f"{'upload ' + source if source else 'nothing to upload'}: {reason}"
    print(line)
    if os.environ.get('GITHUB_STEP_SUMMARY'):
        with open(os.environ['GITHUB_STEP_SUMMARY'], 'a') as summary:
            summary.write(line + '\n')
    if source and argv == ['start']:
        # The upload workflow refuses when main moved between this read and its start; the next day tries again.
        fields = request(source, api('git/ref/heads/main')['object']['sha'])
        subprocess.run(['gh', 'workflow', 'run', UPLOAD, '--repo', REPOSITORY, '--ref', 'main',
                        *(part for key, value in fields.items() for part in ('-f', f'{key}={value}'))], check=True)


if __name__ == '__main__':
    main(sys.argv[1:])
