#!/usr/bin/env python3
"""Keep only the result lines of the ios-signin xcodebuild log, with no trace of the review account.

The repository is public and the kept log is uploaded as an artifact. XCTest's activity log writes a
truncated copy of typed text (`Type '<first chars>...' into ...`), so replacing the full values is not
enough. Only `Test Case ...` and `** TEST ...` lines are kept, `Type '...' into` lines are always
dropped, and a kept line that still holds any 4-character prefix of either value is withheld whole.
usage: scrub-signin-log.py RAW_LOG KEPT_LOG (values from TEST_RUNNER_HP_REVIEW_EMAIL/PASSWORD)
"""
import os
import re
import sys

KEEP = re.compile(r"^(Test Case '.*|\*\* TEST .*)$")
TYPED = re.compile(r"Type '.*' into")
MIN_PREFIX = 4
NAMES = ('TEST_RUNNER_HP_REVIEW_EMAIL', 'TEST_RUNNER_HP_REVIEW_PASSWORD')


def leaks(line, values):
    return any(len(v) >= MIN_PREFIX and v[:MIN_PREFIX] in line for v in values)


def scrub(text, values):
    kept = []
    for raw in text.splitlines():
        line = raw.strip()
        if not KEEP.match(line) or TYPED.search(line):
            continue
        kept.append('[line withheld: it held part of the review account]' if leaks(line, values) else line)
    return '\n'.join(kept) + ('\n' if kept else '')


def main(argv):
    values = [os.environ.get(name, '') for name in NAMES]
    with open(argv[1], errors='replace') as source:
        text = scrub(source.read(), [v for v in values if v])
    with open(argv[2], 'w') as kept:
        kept.write(text)


if __name__ == '__main__':
    main(sys.argv)
