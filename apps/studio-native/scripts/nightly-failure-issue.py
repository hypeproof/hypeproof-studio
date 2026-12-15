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

One post per run ID (review g148): a rerun keeps its run ID. A confirmed post records its Discord
message id on the issue in a hidden ALERT marker, and a rerun that finds that marker on a bot
comment does not post again. A post that may or may not have arrived (no answer, or no message
id) is recorded as uncertain and fails the job; a rerun then posts again and says it may repeat.
A post that surely failed records nothing, so a rerun simply tries again.
"""
from __future__ import annotations
import argparse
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
ALERT_SEEN = re.compile(r'<!-- hps-native-nightly-alert:v1 run=([0-9]+) (message=[0-9]+|uncertain) -->')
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


def find_open(call, repository):
    """The oldest open issue this workflow opened, or None. Pull requests are not issues here."""
    found = []
    for page in range(1, MAX_PAGES + 1):
        rows = call('GET', f'/repos/{repository}/issues?state=open&creator={BOT.replace("[", "%5B").replace("]", "%5D")}'
                           f'&per_page=100&page={page}')
        if not isinstance(rows, list):
            raise ValueError('Malformed issue list')
        found += [row for row in rows if isinstance(row, dict) and 'pull_request' not in row
                  and (row.get('user') or {}).get('login') == BOT and MARKER in (row.get('body') or '')]
        if len(rows) < 100:
            break
    return min(found, key=lambda row: row['number']) if found else None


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


def alert_receipt(call, repository, issue, run_id):
    """'posted' when the issue holds a confirmed #alerts receipt for this run ID, 'uncertain' when only an uncertain
    one, else None. Only the bot's own issue body and comments count: anyone else could write a marker."""
    texts = [issue.get('body') or '']
    for page in range(1, MAX_PAGES + 1):
        rows = call('GET', f'/repos/{repository}/issues/{issue["number"]}/comments?per_page=100&page={page}')
        if not isinstance(rows, list):
            raise ValueError('Malformed comment list')
        texts += [row.get('body') or '' for row in rows if isinstance(row, dict) and (row.get('user') or {}).get('login') == BOT]
        if len(rows) < 100:
            break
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
    issue = find_open(call, repository)
    if issue is not None:
        receipt = alert_receipt(call, repository, issue, run_id) if run_id is not None else None
        body = 'The nightly set failed again.\n\n' + text
        created = call('POST', f'/repos/{repository}/issues/{issue["number"]}/comments', {'body': body})
        return {'action': 'commented', 'number': issue['number'], 'since': str(issue.get('created_at') or '')[:10],
                'receipt': receipt, 'target': f'/repos/{repository}/issues/comments/{created.get("id")}', 'body': body}
    body = (MARKER + '\n'
            'The nightly iOS UI set failed. These cases are not in the PR and main gate (ios-ui-sets.json, #4432).\n'
            'Every later failure is added here as a comment while this issue is open.\n\n' + text)
    created = call('POST', f'/repos/{repository}/issues', {'title': TITLE, 'body': body})
    return {'action': 'opened', 'number': created['number'], 'since': '', 'receipt': None,
            'target': f'/repos/{repository}/issues/{created["number"]}', 'body': body}


def mark(call, outcome, run_id, state):
    """Append the #alerts receipt for this run to the comment (or new issue) this attempt wrote."""
    call('PATCH', outcome['target'], {'body': outcome['body'] + '\n\n' + ALERT.format(run=run_id, state=state)})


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


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def post_alert(webhook, text, opener=None):
    """(state, note, message_id). state is 'posted' only when Discord answers 2xx with a message id (?wait=true);
    'uncertain' when the post may have arrived (no answer after sending, or 2xx without a readable id); 'failed' when it
    surely did not. The note is a fixed sentence or an HTTP status, never anything from the address or the response."""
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
        return 'failed', f'HTTP {status}', None
    except urllib.error.URLError as e:
        if isinstance(e.reason, (ConnectionRefusedError, socket.gaierror)):  # nothing was sent
            return 'failed', 'the request to Discord could not be sent', None
        return 'uncertain', 'no answer from Discord; the post may have arrived', None
    except Exception:  # noqa: BLE001  (a timeout or a cut connection after sending; no error text: it can carry the address)
        return 'uncertain', 'no answer from Discord; the post may have arrived', None
    if not 200 <= status < 300:
        return 'failed', f'HTTP {status}', None
    if message_id and re.fullmatch(r'[0-9]{1,25}', message_id):
        return 'posted', f'HTTP {status}, message id present', message_id
    return 'uncertain', f'HTTP {status}, no message id', None


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--results', required=True, help='JSON object: job name to result')
    args = parser.parse_args(argv)
    repository = os.environ['GITHUB_REPOSITORY']
    run_url = f'{os.environ["GITHUB_SERVER_URL"]}/{repository}/actions/runs/{os.environ["GITHUB_RUN_ID"]}'
    results = json.loads(args.results)
    run_id = os.environ['GITHUB_RUN_ID']
    call = api(os.environ['GITHUB_TOKEN'])
    outcome = record(call, repository, run_url, os.environ['GITHUB_SHA'], results, run_id, os.environ.get('GITHUB_RUN_ATTEMPT'))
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
    state, note, message_id = post_alert(os.environ.get('ALERTS_WEBHOOK', ''), text)
    if state == 'failed':
        print(f'::error::#alerts was not told that the nightly is red: {note}. The issue was written.', file=sys.stderr)
        return 1
    try:
        mark(call, outcome, run_id, f'message={message_id}' if state == 'posted' else 'uncertain')
    except Exception as e:  # noqa: BLE001
        print(f'::error::#alerts: {state} ({note}), but the receipt could not be recorded on issue #{outcome["number"]} '
              f'({type(e).__name__}); a rerun may post again.', file=sys.stderr)
        return 1
    if state == 'posted':
        print(f'#alerts: posted ({note}); receipt recorded on issue #{outcome["number"]}')
        return 0
    print(f'::error::#alerts delivery is uncertain: {note}. Recorded on issue #{outcome["number"]}; a rerun posts again '
          'and says it may repeat.', file=sys.stderr)
    return 1


if __name__ == '__main__':
    raise SystemExit(main())
