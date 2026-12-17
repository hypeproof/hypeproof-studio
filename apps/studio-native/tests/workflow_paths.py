"""Reads a workflow's push trigger and decides whether a path starts it, without a YAML library (tests only).

GitHub reads `paths` in order, and the last pattern that matches a file decides: a `!` pattern excludes the
file, a later plain pattern includes it again. `*` matches within one path segment, `**` across segments.
"""
import re


def push_filter(text):
    """(branches or None, paths or None) of a workflow's `on: push:`; flow lists (also over several lines) or
    block lists."""
    lines = text.splitlines()
    if 'on:' not in lines:
        return None, None
    event = key = None
    found, flow = {}, None
    for line in lines[lines.index('on:') + 1:]:
        if flow is not None:  # a flow list that continues on this line
            flow += ' ' + line.strip()
            if ']' in line:
                found[key], flow = flow_items(flow), None
            continue
        if line.strip() == '' or line.lstrip().startswith('#'):
            continue
        if not line.startswith(' '):
            break
        indent = len(line) - len(line.lstrip())
        stripped = line.strip()
        if indent == 2:
            event, key = stripped.rstrip(':').split(':')[0], None
        elif indent == 4 and event == 'push':
            key, _, value = stripped.partition(':')
            value = value.strip()
            if value.startswith('[') and ']' not in value:
                flow = value
            else:
                found[key] = flow_items(value) if value else []
        elif indent >= 6 and event == 'push' and key in found and stripped.startswith('- '):
            found[key].append(stripped[2:].strip().strip('\'"'))
    return found.get('branches'), found.get('paths')


def flow_items(value):
    return [item.strip().strip('\'"') for item in value.strip().strip('[]').split(',') if item.strip()]


def glob_match(pattern, path):
    if re.search(r'[?+\[\]!]', pattern):
        raise AssertionError(f'paths pattern {pattern!r} uses syntax this check does not read; extend glob_match')
    regex = re.sub(r'\\\*\\\*|\\\*', lambda m: '.*' if m.group(0) == r'\*\*' else '[^/]*', re.escape(pattern))
    return re.fullmatch(regex, path) is not None


def watches(patterns, path):
    """Whether a push touching `path` starts a workflow with these `paths` (the last matching pattern decides)."""
    watched = False
    for pattern in patterns:
        negated = pattern.startswith('!')
        if glob_match(pattern[1:] if negated else pattern, path):
            watched = not negated
    return watched
