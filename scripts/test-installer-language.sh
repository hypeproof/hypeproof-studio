#!/usr/bin/env bash
# The installers speak Korean when Korean stands anywhere in the person's own language list, English only when it does not,
# and HPS_LANG decides when it is set. A computer that does not say gets Korean, as before.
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
check "Mac in English, Korean second"      ko "$(sh_lang STUB_OS=Darwin STUB_LANGUAGES='en-KR ko-KR')"
check "Mac in English, Korean third"       ko "$(sh_lang STUB_OS=Darwin STUB_LANGUAGES='en-US ja-JP ko')"
check "Mac in Korean, region USA"          ko "$(sh_lang STUB_OS=Darwin STUB_LANGUAGES=ko-US)"
check "Mac in English"                     en "$(sh_lang STUB_OS=Darwin STUB_LANGUAGES=en-US)"
check "Mac in English, region Korea"       en "$(sh_lang STUB_OS=Darwin STUB_LANGUAGES=en-KR)"
check "Mac in Japanese, English second"    en "$(sh_lang STUB_OS=Darwin STUB_LANGUAGES='ja-JP en')"
check "Mac in Konkani (kok)"               en "$(sh_lang STUB_OS=Darwin STUB_LANGUAGES='kok-IN en')"
check "Mac in Vietnamese"                  en "$(sh_lang STUB_OS=Darwin STUB_LANGUAGES=vi-VN)"
check "Mac that does not say"              ko "$(sh_lang STUB_OS=Darwin LANG=en_US.UTF-8)"
check "Mac in Korean, English asked for"   en "$(sh_lang STUB_OS=Darwin STUB_LANGUAGES=ko-KR HPS_LANG=en)"
check "Mac in English, Korean asked for"   ko "$(sh_lang STUB_OS=Darwin STUB_LANGUAGES=en-US HPS_LANG=ko)"
check "an unknown HPS_LANG is ignored"     ko "$(sh_lang STUB_OS=Darwin STUB_LANGUAGES=ko-KR HPS_LANG=fr)"
check "Linux in Korean"                    ko "$(sh_lang STUB_OS=Linux LANG=ko_KR.UTF-8)"
check "Linux in English"                   en "$(sh_lang STUB_OS=Linux LANG=en_US.UTF-8)"
check "Linux in English, LANGUAGE has ko"  ko "$(sh_lang STUB_OS=Linux LANG=en_US.UTF-8 LANGUAGE=en_US:ko)"
check "Linux in English, LANGUAGE has not" en "$(sh_lang STUB_OS=Linux LANG=en_US.UTF-8 LANGUAGE=en_US:en)"
check "Linux without a language"           ko "$(sh_lang STUB_OS=Linux LC_ALL=C.UTF-8)"

echo "=== install.ps1 ==="
if command -v pwsh >/dev/null 2>&1; then
  cat > "$WORK/language.ps1" <<'PS1'
param([string]$Installer, [string]$Culture, [string]$UserLanguages)
$ErrorActionPreference = 'Stop'; Set-StrictMode -Version Latest
function Get-UICulture { [Globalization.CultureInfo]::GetCultureInfo($Culture) }
# The person's language list, "<language>/<keyboard>" each; "none": the command does not exist; "fails": it throws.
if ($UserLanguages -eq 'fails') { function Get-WinUserLanguageList { [CmdletBinding()] param() throw 'no list here' } }
elseif ($UserLanguages -ne 'none') {
  # The real command hands over one list object, not its entries one by one.
  function Get-WinUserLanguageList {
    [CmdletBinding()] param()
    $all = [Collections.Generic.List[object]]::new()
    foreach ($l in $UserLanguages.Split(' ')) { $all.Add([pscustomobject]@{ LanguageTag = $l.Split('/')[0]; InputMethodTips = [Collections.Generic.List[string]]@($l.Split('/')[1]) }) }
    Write-Output -NoEnumerate $all
  }
}
$src = Get-Content -Raw -Encoding utf8 -LiteralPath $Installer
$ast = [System.Management.Automation.Language.Parser]::ParseInput($src, [ref]$null, [ref]$null)
# The real function and line that decide, and the real functions that print.
. ([scriptblock]::Create($ast.Find({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Get-MessageLanguage' }, $false).Extent.Text))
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
  ps_lang() { local culture="$1" list="$2"; shift 2; env "$@" pwsh -NoProfile -File "$WORK/language.ps1" -Installer scripts/install.ps1 -Culture "$culture" -UserLanguages "$list" 2>&1; }
  KO='ko|True|False|질문 (y/N, 그냥 Enter = 아니오)|Git 2.56'; EN='en|True|False|Question (y/N, Enter = no)|Git 2.56'
  check "Windows in Korean"                    "$KO" "$(ps_lang ko-KR 'ko/0412:00000412' HPS_LANG=)"
  check "Windows in English"                   "$EN" "$(ps_lang en-US 'en-US/0409:00000409' HPS_LANG=)"
  check "Windows in English, Korean in list"   "$KO" "$(ps_lang en-US 'en-US/0409:00000409 ko/0412:00000412' HPS_LANG=)"
  check "Windows in English, Korean keyboard"  "$KO" "$(ps_lang en-US 'en-US/0412:00000412' HPS_LANG=)"
  check "Windows in Vietnamese"                "$EN" "$(ps_lang vi-VN 'vi-VN/042A:0000042A en-US/0409:00000409' HPS_LANG=)"
  check "Windows with Konkani in the list"     "$EN" "$(ps_lang en-US 'en-US/0409:00000409 kok-IN/0457:00000439' HPS_LANG=)"
  check "Windows in Korean, no list command"   "$KO" "$(ps_lang ko-KR none HPS_LANG=)"
  check "Windows in English, no list command"  "$EN" "$(ps_lang en-US none HPS_LANG=)"
  check "Windows in Korean, the list fails"    "$KO" "$(ps_lang ko-KR fails HPS_LANG=)"
  check "Windows in English, the list fails"   "$EN" "$(ps_lang en-US fails HPS_LANG=)"
  check "Windows in Korean, English asked for" "$EN" "$(ps_lang ko-KR 'ko/0412:00000412' HPS_LANG=en)"
  check "Windows in English, Korean asked for" "$KO" "$(ps_lang en-US 'en-US/0409:00000409' HPS_LANG=ko)"
elif [ -n "${CI:-}" ]; then echo "  FAIL pwsh is missing on a CI machine"; fail=1
else echo "  SKIP pwsh is not installed"; fi

if [ "$fail" -eq 0 ]; then echo "PASS test-installer-language"; else echo "FAIL test-installer-language"; fi
exit "$fail"
