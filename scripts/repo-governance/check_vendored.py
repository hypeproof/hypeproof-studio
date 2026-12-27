#!/usr/bin/env python3
"""Fail when a file vendored from hypeproof-harness was changed here instead of there.

scripts/sync.sh copies skills, scripts, docs and policy from hypeproof-harness into each
consumer and writes .harness-vendored.sha256: one row per file with the SHA-256 of the
canonical copy, the path here and the path in hypeproof-harness. The next sync overwrites
a direct edit, so a fix made only here silently disappears (hypeproof-studio#4884 and
#4600 did; hypeproof-harness#775 took them back). This check fails on:

- a vendored file whose content differs from the manifest, naming the hypeproof-harness
  path to change instead;
- a vendored file that is missing;
- a file inside a vendored tree (a directory holding a HARNESS_VERSION stamp) that the
  manifest does not list, unless .harness-preserve lists it. This also catches a manifest
  row lost by accident, because the file it described is then unlisted;
- a manifest that is missing, empty or unparsable. Each of these can happen by accident,
  and passing on them would switch the whole check off.

Threat model: accidental regressions, such as an edit made in the wrong repository or a
bad merge. It is not built against deliberate evasion. Someone who edits a file and its
manifest row together passes, and the loose vendored docs and single scripts are covered
only by their rows. sync.sh rewrites the manifest from hypeproof-harness, so such an edit
lasts only until the next sync.

Python bytecode is ignored. The manifest is written only by sync.sh; this check never
changes a file. Run it only in a consumer that sync.sh has vendored into.
"""
from __future__ import annotations

import argparse
import hashlib
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys
from typing import List, Optional

MANIFEST = '.harness-vendored.sha256'
PRESERVE = '.harness-preserve'
STAMP = 'HARNESS_VERSION'
CHECKSUM = re.compile(r'[0-9a-f]{64}')
SOURCE = 'hypeproof-harness'


def checkout_root() -> Path:
    out = subprocess.run(['git', 'rev-parse', '--show-toplevel'], capture_output=True, text=True)
    return Path(out.stdout.strip()) if out.returncode == 0 else Path.cwd()


def safe_path(path: str) -> bool:
    pure = PurePosixPath(path)
    return bool(path) and not pure.is_absolute() and '..' not in pure.parts and '\\' not in path


def read_manifest(path: Path):
    """Rows of the manifest. Raises ValueError for a missing, empty or unparsable one."""
    if not path.is_file():
        raise ValueError(f'{MANIFEST} is missing: consumer-sync writes it with every sync from {SOURCE}')
    entries = []
    for number, line in enumerate(path.read_text().splitlines(), 1):
        if not line or line.startswith('#'):
            continue
        fields = line.split('\t')
        if len(fields) != 3 or not CHECKSUM.fullmatch(fields[0]) \
                or not safe_path(fields[1]) or not safe_path(fields[2]):
            raise ValueError(f'{MANIFEST}:{number}: expected "sha256<TAB>path<TAB>harness path"')
        entries.append(fields)
    if not entries:
        raise ValueError(f'{MANIFEST} lists no vendored file: consumer-sync writes it with every sync from {SOURCE}')
    return entries


def preserved(root: Path) -> set:
    path = root / PRESERVE
    if not path.is_file():
        return set()
    return {line.strip() for line in path.read_text().splitlines() if line.strip() and not line.startswith('#')}


def stamped_trees(root: Path) -> List[str]:
    """Directories holding a HARNESS_VERSION stamp, found on disk rather than in the manifest,
    so a tree whose rows were lost is still checked."""
    out = subprocess.run(['git', '-C', str(root), 'ls-files', '-z', '--cached', '--others', '--exclude-standard',
                          '--', f':(glob)**/{STAMP}'], capture_output=True)
    if out.returncode == 0:
        stamps = [p for p in out.stdout.decode().split('\0') if p]
    else:  # not a git checkout
        stamps = []
        for directory, dirs, files in os.walk(root):
            dirs[:] = [d for d in dirs if d not in ('.git', 'node_modules')]
            if STAMP in files:
                stamps.append((Path(directory) / STAMP).relative_to(root).as_posix())
    return sorted({str(PurePosixPath(p).parent) for p in stamps
                   if (root / p).is_file() and str(PurePosixPath(p).parent) != '.'})


def problems(root: Path):
    """(path, message) for every vendored file that does not match the manifest."""
    entries = read_manifest(root / MANIFEST)
    listed = {path for _, path, _ in entries}
    found = []
    for checksum, path, source in entries:
        target = root / path
        change = (f'change {source} in hypeproof/hypeproof-harness instead; '
                  'consumer-sync brings it here, and the next sync overwrites an edit made here')
        if not target.is_file():
            found.append((path, f'{path} is missing but is vendored from {SOURCE}: {change}'))
        elif hashlib.sha256(target.read_bytes()).hexdigest() != checksum:
            found.append((path, f'{path} differs from the copy synced from {SOURCE}: {change}'))
    keep = preserved(root)
    for tree in stamped_trees(root):
        base = root / tree
        for file in sorted(base.rglob('*')):
            rel = file.relative_to(root).as_posix()
            parts = file.relative_to(base).parts
            if file.is_dir() or '__pycache__' in parts or file.suffix == '.pyc' or parts == (STAMP,) \
                    or rel in listed or rel in keep:
                continue
            found.append((rel, f'{rel} is inside {tree}, which is vendored from {SOURCE}, but {MANIFEST} '
                               f'does not list it: add it in hypeproof/hypeproof-harness, or list it in '
                               f'{PRESERVE} if it belongs here'))
    return len(entries), found


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split('\n\n', 1)[0])
    parser.add_argument('--root', default=None, help='checkout to check (default: the one around the cwd)')
    args = parser.parse_args(argv)
    root = Path(args.root) if args.root else checkout_root()
    try:
        count, found = problems(root)
    except ValueError as error:
        print(f'::error file={MANIFEST}::{error}')
        return 1
    if not found:
        print(f'check_vendored: OK, {count} vendored files match {SOURCE}')
        return 0
    for path, message in found:
        print(f'::error file={path}::{message}')
    print(f'check_vendored: {len(found)} vendored file(s) changed here; make the change in hypeproof-harness',
          file=sys.stderr)
    return 1


if __name__ == '__main__':
    sys.exit(main())
