#!/usr/bin/env bash
# The installers speak the language of the computer: Korean on a Korean one, English on every other one, and HPS_LANG
# decides when it is set. A computer that does not say gets Korean, as before.
# Nothing is installed: install.sh is loaded with HPS_LIB_ONLY=1, and of install.ps1 only the message part runs.
set -uo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.." || exit 1
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
fail=0
check() { if [ "$2" = "$3" ]; then printf '  ok   %s\n' "$1"; else printf '  FAIL %s: want %s, got %s\n' "$1" "$2" "$3"; fail=1; fi; }

mkdir "$WORK/bin"
printf '#!/bin/sh\ncase "${1:-}" in -m) echo arm64 ;; *) echo "$STUB_OS" ;; esac\n' > "$WORK/bin/uname"
# What `defaults read -g AppleLanguages` prints; it fails where the setting does not exist.
printf '#!/bin/sh\n[ -n "${STUB_LANGUAGES:-}" ] || exit 1\nprintf "(\\n"; for l in $STUB_LANGUAGES; do printf "    \\"%%s\\",\\n" "$l"; done; printf ")\\n"\n' > "$WORK/bin/defaults"
printf '#!/bin/sh\nexit 1\n' > "$WORK/bin/dscl"
chmod +x "$WORK/bin/"*
sh_lang() {  # sh_lang <NAME=value>... -> the language install.sh takes
  env -i HOME="$WORK" PATH="$WORK/bin:/usr/bin:/bin:/usr/sbin:/sbin" HPS_LIB_ONLY=1 "$@" \
    bash -c '. "$0" >/dev/null; printf "%s" "$UI_LANG"' scripts/install.sh 2>&1
}
echo "=== install.sh ==="
check "Mac in Korean"                      ko "$(sh_lang STUB_OS=Darwin STUB_LANGUAGES='ko-KR en-KR')"
check "Mac in English, Korean second"      en "$(sh_lang STUB_OS=Darwin STUB_LANGUAGES='en-KR ko-KR')"
check "Mac in Vietnamese"                  en "$(sh_lang STUB_OS=Darwin STUB_LANGUAGES=vi-VN)"
check "Mac that does not say"              ko "$(sh_lang STUB_OS=Darwin LANG=en_US.UTF-8)"
check "Mac in Korean, English asked for"   en "$(sh_lang STUB_OS=Darwin STUB_LANGUAGES=ko-KR HPS_LANG=en)"
check "Mac in English, Korean asked for"   ko "$(sh_lang STUB_OS=Darwin STUB_LANGUAGES=en-US HPS_LANG=ko)"
check "an unknown HPS_LANG is ignored"     ko "$(sh_lang STUB_OS=Darwin STUB_LANGUAGES=ko-KR HPS_LANG=fr)"
check "Linux in Korean"                    ko "$(sh_lang STUB_OS=Linux LANG=ko_KR.UTF-8)"
check "Linux in English"                   en "$(sh_lang STUB_OS=Linux LANG=en_US.UTF-8)"
check "Linux without a language"           ko "$(sh_lang STUB_OS=Linux LC_ALL=C.UTF-8)"

echo "=== install.ps1 ==="
if command -v pwsh >/dev/null 2>&1; then
  cat > "$WORK/language.ps1" <<'PS1'
param([string]$Installer, [string]$Culture)
$ErrorActionPreference = 'Stop'; Set-StrictMode -Version Latest
function Get-UICulture { [Globalization.CultureInfo]::GetCultureInfo($Culture) }
$src = Get-Content -Raw -Encoding utf8 -LiteralPath $Installer
$ast = [System.Management.Automation.Language.Parser]::ParseInput($src, [ref]$null, [ref]$null)
# The real line that decides, and the real functions that print.
$line = @($ast.EndBlock.Statements | Where-Object { $_.Extent.Text.StartsWith('$script:English = ') })
if ($line.Count -ne 1) { throw 'the line that chooses the language was not found' }
. ([scriptblock]::Create($line[0].Extent.Text))
foreach ($fn in $ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -in 'Select-Text', 'Confirm-Or', 'Get-ConfirmAnswer', 'Write-Info' }, $false)) { . ([scriptblock]::Create($fn.Extent.Text)) }
$NonInteractive = $false; $script:asked = ''
function Read-Host($p) { $script:asked = $p; '' }
$yes = Confirm-Or '질문' 'Question' $true; $no = Confirm-Or '질문' 'Question' $false
$alone = (Write-Info 'Git 2.56' 6>&1 | Out-String).Trim()
'{0}|{1}|{2}|{3}|{4}' -f (Select-Text 'ko' 'en'), $yes, $no, $script:asked.Trim(), $alone
PS1
  ps_lang() { local culture="$1"; shift; env "$@" pwsh -NoProfile -File "$WORK/language.ps1" -Installer scripts/install.ps1 -Culture "$culture" 2>&1; }
  KO='ko|True|False|질문 (y/N, 그냥 Enter = 아니오)|Git 2.56'; EN='en|True|False|Question (y/N, Enter = no)|Git 2.56'
  check "Windows in Korean"                    "$KO" "$(ps_lang ko-KR HPS_LANG=)"
  check "Windows in English"                   "$EN" "$(ps_lang en-US HPS_LANG=)"
  check "Windows in Vietnamese"                "$EN" "$(ps_lang vi-VN HPS_LANG=)"
  check "Windows in Korean, English asked for" "$EN" "$(ps_lang ko-KR HPS_LANG=en)"
  check "Windows in English, Korean asked for" "$KO" "$(ps_lang en-US HPS_LANG=ko)"
elif [ -n "${CI:-}" ]; then echo "  FAIL pwsh is missing on a CI machine"; fail=1
else echo "  SKIP pwsh is not installed"; fi

if [ "$fail" -eq 0 ]; then echo "PASS test-installer-language"; else echo "FAIL test-installer-language"; fi
exit "$fail"
