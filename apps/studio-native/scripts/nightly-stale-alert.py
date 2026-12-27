#!/usr/bin/env python3
"""Tell #alerts once a day when no iOS nightly on main ran tests within 36 h (#4868).

From 2026-12-09 to 12-15 the nightly ran no tests and nobody noticed for six days. The release cut's S5 already stops
a cut in that state, but only when someone cuts. This reads the verdict that scripts/release/nightly-stale.mjs prints
(S5's own reading: s5-candidate-ci.mjs nightlyStale) and posts one sentence to #alerts when it is stale.

It keeps no state. Only the first attempt of the scheduled run on main posts, and that workflow is scheduled once a
day, so it posts at most once a day; a dispatched run, a run on another branch or a rerun prints what it would post.
The post counts only when Discord answers with a message id (post_alert in nightly-failure-issue.py, with its webhook
rules). A post that failed or may have arrived fails the job and is not retried: the next day's run asks again.
"""
from __future__ import annotations
import argparse
import importlib.util
import json
import os
import re
import sys
from pathlib import Path

_spec = importlib.util.spec_from_file_location('nightly_failure_issue', Path(__file__).with_name('nightly-failure-issue.py'))
_issue = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_issue)
post_alert = _issue.post_alert

STATES = {'fresh', 'stale'}


def verdicts_of(text):
    """The verdicts nightly-stale.mjs printed, or ValueError: a list of {workflow, maxAgeH, state, detail, lastTested}."""
    rows = json.loads(text)
    if not isinstance(rows, list) or not rows:
        raise ValueError('no verdict')
    for row in rows:
        if not (isinstance(row, dict) and isinstance(row.get('workflow'), str)
                and re.fullmatch(r'[A-Za-z0-9_.-]+\.ya?ml', row['workflow'])
                and isinstance(row.get('maxAgeH'), int) and not isinstance(row['maxAgeH'], bool) and row['maxAgeH'] > 0
                and row.get('state') in STATES and isinstance(row.get('detail'), str) and row['detail']):
            raise ValueError('malformed verdict')
    return rows


def alert_text(stale, run_url):
    hours = max(row['maxAgeH'] for row in stale)
    details = '; '.join(row['detail'] for row in stale)
    return (f'iOS nightly has not run tests on main within {hours} h: {details}. A release cut stops at S5 until a '
            f'nightly on main runs tests. Run: {run_url}')[:1900]


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    p.add_argument('--verdict', required=True, help='the file nightly-stale.mjs wrote')
    args = p.parse_args(argv)
    try:
        rows = verdicts_of(Path(args.verdict).read_text())
    except (OSError, ValueError) as e:
        print(f'::error::The staleness verdict could not be read ({type(e).__name__}); nothing was posted to #alerts.',
              file=sys.stderr)
        return 1
    stale = [row for row in rows if row['state'] == 'stale']
    if not stale:
        print('The nightly on main ran tests within the window: ' + '; '.join(row['detail'] for row in rows))
        return 0
    run_url = (f"{os.environ.get('GITHUB_SERVER_URL', 'https://github.com')}/{os.environ.get('GITHUB_REPOSITORY', '')}"
               f"/actions/runs/{os.environ.get('GITHUB_RUN_ID', '')}")
    text = alert_text(stale, run_url)
    event, ref, attempt = (os.environ.get(k, '') for k in ('GITHUB_EVENT_NAME', 'GITHUB_REF', 'GITHUB_RUN_ATTEMPT'))
    if (event, ref) != ('schedule', 'refs/heads/main'):
        print(f'::warning::Stale, but only the scheduled run on main posts ({event or "no event"} on {ref or "no ref"}). '
              f'It would post: {text}')
        return 0
    if attempt != '1':
        print(f'::warning::Stale, but attempt {attempt or "?"} is a rerun: only the first attempt posts, so #alerts is told '
              f'at most once a day. It would post: {text}')
        return 0
    state, note, _ = post_alert(os.environ.get('ALERTS_WEBHOOK', ''), text)
    if state == 'posted':
        print(f'#alerts: posted that the nightly has not run tests ({note}).')
        return 0
    print(f'::error::#alerts was not told that the nightly has not run tests: {state} ({note}). Not retried today; '
          'tomorrow\'s run asks again.', file=sys.stderr)
    return 1


if __name__ == '__main__':
    raise SystemExit(main())
