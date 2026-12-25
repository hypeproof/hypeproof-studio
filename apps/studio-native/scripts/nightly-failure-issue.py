#!/usr/bin/env python3
"""Record a failed nightly iOS UI run on one open issue (#4432 stage 3), and tell #alerts (#4838).

The nightly workflow runs the cases that are not in the PR and main gate. When it fails, this
script adds a comment to the one open issue that carries MARKER, or opens that issue when none
is open. It never opens a second issue while one is open. It uses only the job's GITHUB_TOKEN.

A failed scheduled run on main then posts once to #alerts, naming the issue: the iOS nightly set
was red every day from 12-09 and nobody saw it (#4838). The post counts only when Discord
answers with a message id; a missing webhook or a failed post fails this job after the issue is
written. A dispatched run writes the issue only. The webhook address is a credential: it is read
from ALERTS_WEBHOOK, only Discord's own webhook addresses are used, a redirect is refused, and
only a fixed sentence or an HTTP status is ever printed.

One post per run ID (review g148, #4844): a rerun keeps its run ID. Before posting, this attempt
writes a pending ALERT marker on its own issue comment; a confirmed post replaces it with the
Discord message id. A rerun reads the markers on every failure issue this workflow opened, open
or closed, and does not post again when one confirms the run. A post that may have arrived (no
answer, an HTTP 5xx, or no message id), or a pending marker that was never replaced, makes the
rerun post again with a note that it may repeat, and fails the job. A post that surely failed
(nothing sent, or an HTTP 4xx) removes the pending marker, so a rerun simply tries again.

A run that never got a macOS runner tested nothing (run 49659202758: the build job was cancelled after 15 minutes with
no runner and no steps, the shards were skipped, and the merge job failed on that). It is not a test failure, and it
writes nothing: no issue, no comment, no #alerts post, only a ::warning:: in this job's log. S5 counts such a run
neither red nor green (s5-candidate-ci.mjs). Each attempt must prove it on its own (review g170): at least one macOS
job never started, no macOS job got a runner, and the only other failure is the merge job, which then had nothing to
merge. One attempt that does not prove it keeps the run red, so a no-runner rerun of a red attempt still makes or
retries the run's #alerts post.
An issue or comment listing that fills MAX_PAGES pages was not read to the end: the job fails with ::error:: and posts
nothing, because a receipt beyond the last page would be missed (review g168).
"""
from __future__ import annotations
import argparse
from datetime import datetime, timedelta, timezone
import json
import os
import re
import socket
import sys
import urllib.error
import urllib.parse
import urllib.request

MARKER = '<!-- hps-native-nightly-failure:v1 -->'
TITLE = 'Studio native nightly: iOS UI nightly set failed'
BOT = 'github-actions[bot]'
API = 'https://api.github.com'
MAX_PAGES = 10
ALERT = '<!-- hps-native-nightly-alert:v1 run={run} {state} -->'
ALERT_SEEN = re.compile(r'<!-- hps-native-nightly-alert:v1 run=([0-9]+) (message=[0-9]+|uncertain|pending) -->')
RERUN_DAYS = 31  # GitHub re-runs a workflow run only within 30 days of it, so every receipt for a run is newer
# The runner label of the nightly's macOS jobs (runs-on); test_ios_ui_sets checks it against the workflow.
MAC_LABEL = 'xcode-27'
NO_RUNNER = 'no runner (capacity)'
# The Linux job that merges the macOS jobs' evidence (name:); test_ios_ui_sets checks it against the workflow. When no
# macOS job got a runner, it has nothing to merge, so its failure follows from that.
MERGE_JOB = 'iOS nightly set'
WEBHOOK_HOSTS = {'discord.com', 'discordapp.com'}
USER_AGENT = 'hypeproof-studio-nightly/1 (+https://github.com/hypeproof/hypeproof-studio)'


def api(token):
    def call(method, path, body=None):
        request = urllib.request.Request(API + path, method=method,
                                         data=None if body is None else json.dumps(body).encode(),
                                         headers={'Authorization': 'Bearer ' + token,
                                                  'Accept': 'application/vnd.github+json',
                                                  'X-GitHub-Api-Version': '2022-11-28'})
        with urllib.request.urlopen(request, timeout=30) as response:
            return json.loads(response.read() or b'null')
    return call


class Incomplete(ValueError):
    """A listing filled MAX_PAGES pages, so it was not read to the end. Never read as "nothing more there"."""


def failure_issues(call, repository, state='open', since=None):
    """The issues this workflow opened (bot-authored, with MARKER). Pull requests are not issues. Incomplete when the
    listing fills MAX_PAGES pages."""
    found = []
    for page in range(1, MAX_PAGES + 1):
        rows = call('GET', f'/repos/{repository}/issues?state={state}&creator={BOT.replace("[", "%5B").replace("]", "%5D")}'
                           + (f'&since={since}&sort=updated&direction=desc' if since else '') + f'&per_page=100&page={page}')
        if not isinstance(rows, list):
            raise ValueError('Malformed issue list')
        found += [row for row in rows if isinstance(row, dict) and 'pull_request' not in row
                  and (row.get('user') or {}).get('login') == BOT and MARKER in (row.get('body') or '')]
        if len(rows) < 100:
            break
    else:
        raise Incomplete(f'the issues opened by {BOT} fill {MAX_PAGES} pages, so the list was not read to the end')
    return found


def find_open(call, repository):
    """The oldest open issue this workflow opened, or None."""
    found = failure_issues(call, repository)
    return min(found, key=lambda row: row['number']) if found else None


def run_jobs(call, repository, run_id):
    """The jobs of every attempt of the run, as GitHub lists them; ValueError when they are not all on one page."""
    data = call('GET', f'/repos/{repository}/actions/runs/{run_id}/jobs?filter=all&per_page=100')
    jobs = data.get('jobs') if isinstance(data, dict) else None
    if not isinstance(jobs, list) or data.get('total_count') != len(jobs):
        raise ValueError('Malformed or incomplete job list')
    return jobs


def never_started(job):
    """Cancelled before any runner took it: an empty runner name and an empty step list, both present as GitHub lists
    them for such a job (run 49659202758). A missing or null field is not evidence that nothing ran (review g168)."""
    return job.get('conclusion') == 'cancelled' and job.get('runner_name') == '' and job.get('steps') == []


def no_runner_attempt(jobs):
    """One attempt tested nothing for want of a macOS runner: at least one macOS job never started, every macOS job
    never started or was skipped (none got a runner), and every other failure is the merge job's, which then had
    nothing to merge. A job still running has no conclusion and is not a failure."""
    mac = [job for job in jobs if MAC_LABEL in job['labels']]
    other_red = [job for job in jobs if job not in mac and job.get('conclusion') not in (None, 'success', 'skipped', 'neutral')]
    return (any(never_started(job) for job in mac)
            and all(never_started(job) or job.get('conclusion') == 'skipped' for job in mac)
            and all(job.get('name') == MERGE_JOB for job in other_red))


def jobs_readable(jobs):
    """A job list that proves something either way: a non-empty list of jobs that each carry an integer run_attempt and
    a label list (reviews g172, g173). Without its labels a macOS job cannot be told from the merge job.
    s5-candidate-ci.mjs (jobsReadable) applies the same rule."""
    return (isinstance(jobs, list) and bool(jobs)
            and all(isinstance(job, dict) and isinstance(job.get('run_attempt'), int)
                    and not isinstance(job.get('run_attempt'), bool) and isinstance(job.get('labels'), list) for job in jobs))


def no_runner(jobs):
    """True when the list is readable and every attempt of the run proves on its own that it tested nothing for want of a
    macOS runner (review g170): a no-runner rerun never hides an earlier attempt's red, whether a test failed or only the
    merge did. A list that is not readable proves nothing, so the run is a test failure. s5-candidate-ci.mjs (noRunner)
    applies the same rule."""
    if not jobs_readable(jobs):
        return False
    attempts = {}
    for job in jobs:
        attempts.setdefault(job['run_attempt'], []).append(job)
    return all(no_runner_attempt(group) for group in attempts.values())


def warn_no_runner(jobs):
    """A run that tested nothing writes nothing; the job log says why."""
    names = ', '.join(sorted({str(job.get('name') or 'a job') for job in jobs if MAC_LABEL in (job.get('labels') or [])
                              and never_started(job)}))
    print(f'::warning::The nightly did not run: {NO_RUNNER}; never started: {names}. No test ran, so this is not a test '
          'failure: no issue or comment is written and nothing is posted to #alerts. S5 counts this run neither red nor green.')
    return 0


def report(run_url, sha, results, attempt=None):
    lines = [f'- Run: {run_url}' + (f' (attempt {attempt})' if attempt else ''), f'- Source: `{sha}`', '- Jobs:']
    lines += [f'  - `{name}`: {result}' for name, result in sorted(results.items())]
    lines += infra_retries(os.environ.get('NIGHTLY_INFRA_RETRIES', ''))
    return '\n'.join(lines)


INFRA_RETRY = re.compile(r'(Shard [1-9]: )?infra retry: [^\n]{1,300}')


def infra_retries(text):
    """The shards that ran once more after a simulator failure (ios-infra-retry.py collect, the ios job's output)."""
    if not text.strip():
        return []
    try:
        rows = json.loads(text)
    except ValueError:
        rows = None
    if not isinstance(rows, list) or not all(isinstance(row, str) and INFRA_RETRY.fullmatch(row) for row in rows):
        return ['- Infra retries: the record could not be read']
    return [f'- {row}' for row in rows]


def alert_receipt(call, repository, run_id, now=None):
    """'posted' when a failure issue this workflow opened, open or closed, holds a confirmed #alerts receipt for this
    run ID; 'uncertain' when it holds only an uncertain or pending one; else None. Only the bot's own issue bodies and
    comments count: anyone else could write a marker. Only issues and comments updated in the last RERUN_DAYS are
    read: a receipt is written while its run can still be re-run."""
    since = ((now or datetime.now(timezone.utc)) - timedelta(days=RERUN_DAYS)).strftime('%Y-%m-%dT%H:%M:%SZ')
    texts = []
    for issue in failure_issues(call, repository, 'all', since):
        texts.append(issue.get('body') or '')
        for page in range(1, MAX_PAGES + 1):
            rows = call('GET', f'/repos/{repository}/issues/{issue["number"]}/comments?since={since}&per_page=100&page={page}')
            if not isinstance(rows, list):
                raise ValueError('Malformed comment list')
            texts += [row.get('body') or '' for row in rows
                      if isinstance(row, dict) and (row.get('user') or {}).get('login') == BOT]
            if len(rows) < 100:
                break
        else:
            raise Incomplete(f'the comments on issue #{issue["number"]} fill {MAX_PAGES} pages, so they were not read to the end')
    states = {state for text in texts for run, state in ALERT_SEEN.findall(text) if run == str(run_id)}
    return 'posted' if any(state.startswith('message=') for state in states) else 'uncertain' if states else None


def record(call, repository, run_url, sha, results, run_id=None, attempt=None):
    if not re.fullmatch(r'[0-9a-f]{40}', sha):
        raise ValueError('A full source SHA is required')
    if not isinstance(results, dict) or not all(isinstance(k, str) and isinstance(v, str) for k, v in results.items()):
        raise ValueError('Job results must map job names to results')
    if run_id is not None and not re.fullmatch(r'[0-9]+', str(run_id)):
        raise ValueError('A numeric run ID is required')
    text = report(run_url, sha, results, attempt)
    receipt = alert_receipt(call, repository, run_id) if run_id is not None else None
    issue = find_open(call, repository)
    if issue is not None:
        body = 'The nightly set failed again.\n\n' + text
        created = call('POST', f'/repos/{repository}/issues/{issue["number"]}/comments', {'body': body})
        return {'action': 'commented', 'number': issue['number'], 'since': str(issue.get('created_at') or '')[:10],
                'receipt': receipt, 'target': f'/repos/{repository}/issues/comments/{created.get("id")}', 'body': body}
    body = (MARKER + '\n'
            'The nightly iOS UI set failed. These cases are not in the PR and main gate (ios-ui-sets.json, #4432).\n'
            'Every later failure is added here as a comment while this issue is open.\n\n' + text)
    created = call('POST', f'/repos/{repository}/issues', {'title': TITLE, 'body': body})
    return {'action': 'opened', 'number': created['number'], 'since': '', 'receipt': receipt,
            'target': f'/repos/{repository}/issues/{created["number"]}', 'body': body}


def mark(call, outcome, run_id, state):
    """Set the #alerts receipt for this run on the comment or new issue this attempt wrote, replacing any earlier one
    from this attempt; state None removes it."""
    call('PATCH', outcome['target'], {'body': outcome['body'] + ('' if state is None else '\n\n' + ALERT.format(run=run_id, state=state))})


def alert_text(repository, outcome, run_url, results):
    """The #alerts message: one per red run, whatever number of jobs failed."""
    red = ', '.join(f'{name}: {result}' for name, result in sorted(results.items()) if result != 'success')
    issue_url = f'https://github.com/{repository}/issues/{outcome["number"]}'
    told = (f'failed again; the issue has been open since {outcome["since"]}' if outcome['action'] == 'commented' and outcome['since']
            else 'failed again' if outcome['action'] == 'commented' else 'failed; issue opened')
    return (f'Studio native nightly is red on main ({red or "no job result"}): {told}. A release cut stops while the '
            f'latest nightly on main is red or older than 36 h (S5). {issue_url} Run: {run_url}')[:1900]


def webhook_of(text):
    """The webhook as a parsed URL when it is one of Discord's, else None. Nothing of it is ever printed."""
    try:
        url = urllib.parse.urlsplit(text or '')
        ok = (url.scheme == 'https' and url.hostname in WEBHOOK_HOSTS and url.path.startswith('/api/webhooks/')
              and not url.username and not url.password and url.port is None)
    except ValueError:
        return None
    return url if ok else None


def gave_up(status):
    """A non-2xx answer: a 5xx may have come after Discord accepted the post; anything else was not accepted."""
    if status >= 500:
        return 'uncertain', f'HTTP {status}; the post may have arrived', None
    return 'failed', f'HTTP {status}', None


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def post_alert(webhook, text, opener=None):
    """(state, note, message_id). state is 'posted' only when Discord answers 2xx with a message id (?wait=true);
    'uncertain' when the post may have arrived (no answer after sending, an HTTP 5xx, which a gateway can return after
    Discord accepted the post, or 2xx without a readable id); 'failed' when it surely did not (nothing sent, or another
    status). The note is a fixed sentence or an HTTP status, never anything from the address or the response."""
    if not webhook:
        return 'failed', 'ALERTS_WEBHOOK is not set', None
    url = webhook_of(webhook)
    if url is None:
        return 'failed', 'ALERTS_WEBHOOK is not a Discord webhook address', None
    query = urllib.parse.urlencode([*urllib.parse.parse_qsl(url.query), ('wait', 'true')])
    request = urllib.request.Request(urllib.parse.urlunsplit(url._replace(query=query)), method='POST',
                                     data=json.dumps({'content': text, 'allowed_mentions': {'parse': []}}).encode(),
                                     headers={'Content-Type': 'application/json', 'User-Agent': USER_AGENT})
    opener = opener or urllib.request.build_opener(NoRedirect)
    status, message_id = 0, None
    try:
        with opener.open(request, timeout=15) as response:
            status = int(getattr(response, 'status', 0) or 0)
            try:
                message_id = str((json.loads(response.read() or b'null') or {}).get('id') or '')
            except (ValueError, AttributeError, OSError):
                message_id = None
    except urllib.error.HTTPError as e:
        status = int(e.code or 0)
        e.close()
        return gave_up(status)
    except urllib.error.URLError as e:
        if isinstance(e.reason, (ConnectionRefusedError, socket.gaierror)):  # nothing was sent
            return 'failed', 'the request to Discord could not be sent', None
        return 'uncertain', 'no answer from Discord; the post may have arrived', None
    except Exception:  # noqa: BLE001  (a timeout or a cut connection after sending; no error text: it can carry the address)
        return 'uncertain', 'no answer from Discord; the post may have arrived', None
    if not 200 <= status < 300:
        return gave_up(status)
    if message_id and re.fullmatch(r'[0-9]{1,25}', message_id):
        return 'posted', f'HTTP {status}, message id present', message_id
    return 'uncertain', f'HTTP {status}, no message id', None


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--results', required=True, help='JSON object: job name to result')
    args = parser.parse_args(argv)
    try:
        return handle(args)
    except Incomplete as e:
        print(f'::error::Nothing was posted to #alerts: {e}. A receipt beyond it would be missed (review g168).', file=sys.stderr)
        return 1


def handle(args):
    repository = os.environ['GITHUB_REPOSITORY']
    run_url = f'{os.environ["GITHUB_SERVER_URL"]}/{repository}/actions/runs/{os.environ["GITHUB_RUN_ID"]}'
    results = json.loads(args.results)
    run_id = os.environ['GITHUB_RUN_ID']
    call = api(os.environ['GITHUB_TOKEN'])
    attempt = os.environ.get('GITHUB_RUN_ATTEMPT')
    try:  # every attempt: a no-runner rerun of a red run stays red, so its alert is made or retried (review g168)
        jobs = run_jobs(call, repository, run_id)
    except Exception as e:  # noqa: BLE001  (unreadable jobs: record a test failure, as before this check existed)
        print(f'::warning::The jobs of this run could not be read ({type(e).__name__}); it is recorded as a test failure.')
        jobs = []
    if no_runner(jobs):
        return warn_no_runner(jobs)
    outcome = record(call, repository, run_url, os.environ['GITHUB_SHA'], results, run_id, attempt)
    print(f'Nightly failure {outcome["action"]} issue #{outcome["number"]}')
    if (os.environ.get('GITHUB_EVENT_NAME'), os.environ.get('GITHUB_REF')) != ('schedule', 'refs/heads/main'):
        print('Not a scheduled run on main: no #alerts post')
        return 0
    if outcome['receipt'] == 'posted':
        print(f'#alerts: already told about run {run_id} (message id recorded on issue #{outcome["number"]}); not posting again')
        return 0
    text = alert_text(repository, outcome, run_url, results)
    if outcome['receipt'] == 'uncertain':
        text = ('This may repeat an earlier post for this run, whose delivery was not confirmed. ' + text)[:1900]
    return deliver(call, outcome, run_id, text)


def deliver(call, outcome, run_id, text):
    """Pending receipt, post, final receipt, on the comment or issue this attempt wrote (review g148, #4844)."""
    what = 'that the nightly is red'
    try:  # recorded before posting: if the final receipt cannot be written, a rerun still sees this one
        mark(call, outcome, run_id, 'pending')
    except Exception as e:  # noqa: BLE001
        print(f'::error::#alerts was not told {what}: the pending receipt could not be written on issue '
              f'#{outcome["number"]} ({type(e).__name__}). The issue was written; a rerun tries again.', file=sys.stderr)
        return 1
    state, note, message_id = post_alert(os.environ.get('ALERTS_WEBHOOK', ''), text)
    if state == 'failed':
        try:  # nothing was accepted: a rerun should not say it may repeat
            mark(call, outcome, run_id, None)
        except Exception:  # noqa: BLE001  (a pending receipt left behind only adds a "may repeat" note to the rerun)
            pass
        print(f'::error::#alerts was not told {what}: {note}. The issue was written.', file=sys.stderr)
        return 1
    try:
        mark(call, outcome, run_id, f'message={message_id}' if state == 'posted' else 'uncertain')
    except Exception as e:  # noqa: BLE001
        print(f'::error::#alerts: {state} ({note}), but the receipt could not be recorded on issue #{outcome["number"]} '
              f'({type(e).__name__}); the pending receipt stays, so a rerun posts again and says it may repeat.',
              file=sys.stderr)
        return 1
    if state == 'posted':
        print(f'#alerts: posted ({note}); receipt recorded on issue #{outcome["number"]}')
        return 0
    print(f'::error::#alerts delivery is uncertain: {note}. Recorded on issue #{outcome["number"]}; a rerun posts again '
          'and says it may repeat.', file=sys.stderr)
    return 1

if __name__ == '__main__':
    raise SystemExit(main())
