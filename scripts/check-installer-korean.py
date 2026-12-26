#!/usr/bin/env python3
"""Learner-facing installer prompts and step headers must be Korean (PRA-13, I9), with English beside them.

A learner answers the installer's questions and follows its step headers. The
rest of the install was already Korean, so an English question in the middle
(the Homebrew consent, the WSL "[y/N]") stopped people halfway. This check reads
both installers and fails when a learner-facing literal carries no Hangul:

  install.sh   confirm "<q>", step "<header>", the confirm() answer hint, and
               any ok/warn/die literal that reports the doctor verdict
  install.ps1  Confirm-Or '<q>', Read-Host '<q>', Write-Head '<header>', the
               Confirm-Or answer hints, and every Write-Host '==> ...' verdict

Tool names (Homebrew, WSL, Ubuntu) may stay inside a Korean sentence. Package
manager output and debug/log lines are not checked. A literal that is only a
format placeholder ("{0} {1}") carries no copy of its own and is skipped; its
parts are checked where they are written.

On a computer in another language the installers speak English. Each text is written as "<Korean>" "<English>", side
by side, so a Korean text without its English one, or with Korean letters in it, fails here too, whatever command
prints it (install.sh, install.ps1, seed-sdk-binary.sh).

Usage: check-installer-korean.py [install.sh] [install.ps1] [seed-sdk-binary.sh]
"""
import pathlib
import re
import sys

HANGUL = re.compile(r"[가-힣]")

# A quoted literal: "..." (sh/ps1, backslash or backtick escapes) or '...' (no escapes in
# sh; '' doubles a quote in ps1).
_DQ = r'"((?:[^"\\`]|\\.|`.)*)"'
_SQ = r"'((?:[^']|'')*)'"
_LIT = rf"(?:{_DQ}|{_SQ})"

SH_CALLS = re.compile(rf"(?<![\w-])(confirm|step)\s+{_LIT}")
SH_VERDICT = re.compile(rf"(?<![\w-])(ok|warn|die)\s+{_LIT}")
PS_CALLS = re.compile(rf"(?<![\w-])(Confirm-Or|Read-Host|Write-Head)\s+\(?\s*{_LIT}")
PS_VERDICT = re.compile(rf"(?<![\w-])(Write-Host)\s+\({{0,2}}\s*(?:Select-Text\s+)?{_LIT}")

# The commands that print a message, in both languages of script.
SAYS = re.compile(r"(?<![\w$-])(?:step|info|ok|warn|die|confirm|msg|say|Write-(?:Head|Info|Ok|Warn2|Err2)|Confirm-Or|Select-Text)[ ]+")
# Korean that is not a message: what a learner may type as an answer, and the hint of the question (its English form is
# on the same or the next line).
NOT_A_MESSAGE = re.compile(r"\) echo (?:yes|no) ;;|-match '\^|\(Y/n, 그냥 Enter = 예\)")


def has_hangul(text):
    return bool(HANGUL.search(text))


def _placeholder_only(text):
    """True when nothing but format placeholders and punctuation is left: no copy."""
    return not re.search(r"[^\W\d_]", re.sub(r"\{\d+\}|%s", "", text))


def _function_body(text, opener):
    """Lines of the function whose definition line starts with `opener`."""
    lines = text.splitlines()
    for i, line in enumerate(lines):
        if line.lstrip().startswith(opener):
            body = []
            for nxt in lines[i:]:
                body.append(nxt)
                if nxt.startswith("}"):
                    break
            return "\n".join(body)
    return None


def sh_targets(text):
    """(line number, kind, literal) for every learner-facing literal in install.sh."""
    out = []
    for n, line in enumerate(text.splitlines(), 1):
        # Comments and function definition lines ("confirm() {  # confirm \"q\"") are not output.
        if line.lstrip().startswith("#") or re.match(r"\s*[\w-]+\(\)\s*\{", line):
            continue
        for m in SH_CALLS.finditer(line):
            out.append((n, m.group(1), m.group(2) if m.group(2) is not None else m.group(3)))
        for m in SH_VERDICT.finditer(line):
            lit = m.group(2) if m.group(2) is not None else m.group(3)
            if "doctor" in lit:
                out.append((n, m.group(1) + " (doctor verdict)", lit))
    body = _function_body(text, "confirm()")
    if body is not None:
        hints = re.findall(r"printf\s+" + _SQ, body)
        out.append((0, "confirm() answer hint", hints[0] if hints else ""))
    return out


def ps_targets(text):
    """(line number, kind, literal) for every learner-facing literal in install.ps1."""
    out = []
    for n, line in enumerate(text.splitlines(), 1):
        if line.lstrip().startswith("#") or re.match(r"\s*function\s", line):
            continue
        for m in PS_CALLS.finditer(line):
            lit = m.group(2) if m.group(2) is not None else m.group(3)
            if not _placeholder_only(lit):
                out.append((n, m.group(1), lit))
        for m in PS_VERDICT.finditer(line):
            lit = m.group(2) if m.group(2) is not None else m.group(3)
            if lit.lstrip().startswith("==>") and not _placeholder_only(lit):
                out.append((n, "Write-Host (verdict)", lit))
    body = _function_body(text, "function Confirm-Or")
    if body is not None:
        m = re.search(r"\$suffix\s*=\s*if\s*\([^)]*\)\s*\{\s*" + _SQ + r"\s*\}\s*else\s*\{\s*" + _SQ, body)
        out.append((0, "Confirm-Or answer hint (default yes)", m.group(1) if m else ""))
        out.append((0, "Confirm-Or answer hint (default no)", m.group(2) if m else ""))
    return out


def offending(targets):
    return [t for t in targets if not has_hangul(t[2])]


def _quoted_end(text, i):
    """End of the quoted text that starts at `i`, or None. "..." may hold $(...) with quotes of its own."""
    if i >= len(text) or text[i] not in "\"'":
        return None
    quote, i = text[i], i + 1
    while i < len(text) and text[i] != quote:
        if quote == '"' and text.startswith("$(", i):
            depth, i = 1, i + 2
            while i < len(text) and depth:
                inner = _quoted_end(text, i)
                if inner:
                    i = inner
                    continue
                depth += {"(": 1, ")": -1}.get(text[i], 0)
                i += 1
            continue
        i += 2 if quote == '"' and text[i] in "\\`" else 1
    return i + 1


def without_english(text):
    """(line number, line) for every message that has Korean and no English beside it."""
    text = re.sub(r"<#.*?#>", lambda m: "\n" * m.group(0).count("\n"), text, flags=re.S)
    lines = ["" if line.lstrip().startswith("#") else re.sub(r"\s#\s[^\"']*$", "", line) for line in text.splitlines()]
    code = "\n".join(lines)
    paired = bytearray(len(code))
    for m in SAYS.finditer(code):
        ko = _quoted_end(code, m.end())
        gap = re.compile(r"[ ]+(?:\\\n\s*)?").match(code, ko) if ko else None
        en = _quoted_end(code, gap.end()) if gap else None
        if en and code[gap.end() + 1:en - 1].strip() and not has_hangul(code[gap.end():en]):
            paired[m.end():en] = b"\1" * (en - m.end())
    bad = {code.count("\n", 0, m.start()) for m in HANGUL.finditer(code) if not paired[m.start()]}
    return [(n + 1, lines[n].strip()) for n in sorted(bad) if not NOT_A_MESSAGE.search(lines[n])]


def main(argv):
    root = pathlib.Path(__file__).resolve().parent
    sh = pathlib.Path(argv[1]) if len(argv) > 1 else root / "install.sh"
    ps = pathlib.Path(argv[2]) if len(argv) > 2 else root / "install.ps1"
    bad = []
    for path, fn in ((sh, sh_targets), (ps, ps_targets)):
        targets = fn(path.read_text(encoding="utf-8-sig"))
        bad += [(path.name, *t) for t in offending(targets)]
        print(f"{path.name}: {len(targets)} learner-facing literal(s) checked")
    seed = pathlib.Path(argv[3]) if len(argv) > 3 else root / "seed-sdk-binary.sh"
    alone = [(path.name, *x) for path in (sh, ps, seed) for x in without_english(path.read_text(encoding="utf-8-sig"))]
    for name, n, line in alone:
        print(f"  {name}:{n}: Korean without English beside it: {line}")
    for name, n, kind, lit in bad:
        print(f"  {name}:{n}: {kind} has no Korean: {lit!r}")
    if bad:
        print("installer copy: learner-facing prompts/headers must be Korean (PRA-13)")
        return 1
    if alone:
        print('installer copy: write each message as "<Korean>" "<English>"')
        return 1
    print("installer copy: every learner-facing prompt and header is Korean, every message has its English text")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
