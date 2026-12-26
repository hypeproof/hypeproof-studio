#Requires -Version 5.1
<#
    install.ps1 - HypeProof Windows one-line bootstrap.

    Usage (one-liner):
        gh api repos/hypeproof/hypeproof-studio/contents/scripts/install.ps1 -H "Accept: application/vnd.github.raw" | Out-File "$env:TEMP/hps-bootstrap.ps1" -Encoding utf8
        if ($LASTEXITCODE -eq 0) { & "$env:TEMP/hps-bootstrap.ps1" }

    With flags (download first, then run):
        iwr -useb https://.../install.ps1 -OutFile install.ps1
        powershell -ExecutionPolicy Bypass -File .\install.ps1 -y

    This is the Windows sibling of install.sh (macOS). BOTH read ONE versioned
    dependency manifest (hypeproof-deps.yaml, schema 1) as the single source of
    truth, and `hps doctor` re-verifies that exact same manifest. The manifest is
    transcribed inline below (EMBEDDED_MANIFEST) so the script runs standalone via
    `irm | iex`; the volatile version fields are refreshed from the remote YAML
    when reachable, so the pinned SoT stays authoritative.

    What it does, in order:
      1. Detect OS / arch / existing tools.
      2. Ensure winget (App Installer); fallback to winget-cli msixbundle.
      3. Install every REAL runtime dependency from the manifest via winget.
         Git is the exception: one that is here is used, else the portable
         package of its maker is unpacked for this account. It brings Git Bash,
         the POSIX shell of the bundled bash-based skills.
      4. Ensure a POSIX shell (Git Bash, else WSL) is present and on PATH.
      5. Configure git: core.autocrlf=false + core.longpaths=true.
      6. Download + install the Studio app (per-user, no admin, SmartScreen bypass).
      7. Seed the native SDK binary (claude.exe) - NOW automated for win32.
      8. Record a receipt so re-runs are idempotent upgrades (grep-before-append
         every PATH / rc edit).
      9. Fail-closed `hps doctor`: re-verify the manifest, exit non-zero on any miss.

    Unattended:
      -y / -NonInteractive  or  env HPS_NONINTERACTIVE=1   -> no prompts.
      -NoModifyPath         or  env INSTALLER_NO_MODIFY_PATH -> never touch PATH.
      -SkipStudio           or  env HPS_SKIP_STUDIO=1 -> skip the Studio APP
                            install (it is already here). Deps, the SDK seed and
                            the doctor's SDK check all still run - a
                            click-installed Studio ships no claude.exe, so this
                            flag must not be the thing that keeps it missing.

    Class kit (docs/INSTALL-CLASS-KIT.ko.md):
      -KitDir <folder>      or  env HPS_KIT_DIR -> take the Studio installer and
                            the SDK seeder from this folder (built by
                            scripts/make-class-kit.sh) instead of GitHub. No
                            GitHub login is used.
#>

[CmdletBinding()]
param(
    [Alias('y')]
    [switch]$Yes,
    [switch]$NonInteractive,
    [switch]$NoModifyPath,
    [switch]$DoctorOnly,
    # "The Studio APP is already here - don't reinstall it." Needed when this
    # script runs from INSIDE a running Studio (the coach's shell):
    # Install-Studio would try to replace the very app executing it.
    #
    # Scope is the app and nothing else. The SDK seed and the doctor's SDK check
    # deliberately run anyway: a click-installed (.exe) Studio arrives WITHOUT
    # claude.exe, so folding the seed into this flag left the coach's own
    # "환경 세팅 점검" unable to supply the one piece those participants lacked,
    # and made doctor pass on a machine that would silently run proxy-only.
    # install.sh still gates both behind its flag (install.sh:477,512); that is
    # a known divergence, tracked separately - macOS never reaches this path
    # because workshop-setup only runs the installer on Windows.
    [switch]$SkipStudio,
    # Remote manifest refresh is best-effort (falls back to the embedded pins).
    [string]$ManifestUrl = 'https://raw.githubusercontent.com/hypeproof/hypeproof-studio/main/dependencies.yaml',
    # Raw base for the bootstrap (irm | iex) path, where no sibling script exists.
    # It must point at a tree that ACTUALLY hosts scripts/seed-sdk-binary.ps1:
    # this repo, not the releases repo (Studio binaries only). Deriving it from
    # $ManifestUrl gave a 404 seeder URL, which is fail-closed on Windows.
    [string]$ScriptsBaseUrl = 'https://raw.githubusercontent.com/hypeproof/hypeproof-studio/main/scripts/',
    # Class kit folder (instructor hand-off for participants who are not
    # organization members). Empty = the normal member install from GitHub.
    [string]$KitDir = ''
)

# ----------------------------------------------------------------------------
# 0. Strict mode + globals
# ----------------------------------------------------------------------------
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference     = 'SilentlyContinue'   # speeds up Invoke-WebRequest hugely

# Honor env-var forms of the unattended switches.
if ($env:HPS_NONINTERACTIVE -eq '1' -or $env:HPS_NONINTERACTIVE -eq 'true') { $NonInteractive = $true }
if ($Yes) { $NonInteractive = $true }
if ($env:INSTALLER_NO_MODIFY_PATH) { $NoModifyPath = $true }
if ($env:HPS_SKIP_STUDIO -eq '1') { $SkipStudio = $true }
$script:KitDir = if ($KitDir) { $KitDir } elseif ($env:HPS_KIT_DIR) { $env:HPS_KIT_DIR } else { '' }

# Is it safe to call `exit` when we finish?
#
# The published entry point is `irm <url> | iex`, and `iex` runs this code in
# the CALLER's session -- it is not a child script. So a top-level `exit` does
# not end "the script", it ends the participant's PowerShell window. On the
# success path that makes the window vanish the instant setup finishes; on the
# failure path it also takes away the very output the last line tells them to
# read ("Setup incomplete - see doctor failures above"). Measured: with `exit`,
# a statement after `Invoke-Expression` never runs; without it, it does.
#
# Exiting IS correct when we own the process:
#   - launched as `powershell -File install.ps1` ($PSCommandPath is set), or
#   - unattended, i.e. the workshop-setup skill's dedicated hidden process,
#     which sets HPS_NONINTERACTIVE=1 and needs the code to propagate.
# Otherwise we set $LASTEXITCODE and return, leaving the prompt alive.
$script:OwnsProcess = [bool]$PSCommandPath -or $NonInteractive

$script:ExitCode = 0
$script:AppData  = if ($env:APPDATA) { $env:APPDATA } else { Join-Path $env:USERPROFILE 'AppData\Roaming' }
$script:HpsHome  = Join-Path $script:AppData 'HypeProof-Studio'
$script:ReceiptPath = Join-Path $script:HpsHome 'receipt.json'
$script:TempRoot = Join-Path ([System.IO.Path]::GetTempPath()) ('hps-install-' + [Guid]::NewGuid().ToString('N').Substring(0,8))

# ----------------------------------------------------------------------------
# 1. Logging / progress helpers
# ----------------------------------------------------------------------------
# The language of the messages: HPS_LANG=ko|en, else Korean when Korean stands anywhere in the person's own language list,
# as a language or as a keyboard (0412), or when Windows does not say, else English.
# Each message is written as '<Korean>' '<English>', side by side. The start scripts of the website have the same rule.
function Get-MessageLanguage {
    if ($env:HPS_LANG -in @('ko', 'en')) { return $env:HPS_LANG }
    $list = @((Get-UICulture).Name)
    # Not on every Windows; without it the display language decides alone.
    try { $list += @(Get-WinUserLanguageList -ErrorAction Stop | ForEach-Object { $_.LanguageTag; if ($_.InputMethodTips -match '^0412:') { 'ko' } }) } catch { }
    $list = @($list | Where-Object { $_ })
    if (-not $list.Count -or ($list -match '^ko(-|$)')) { 'ko' } else { 'en' }
}
$script:English = (Get-MessageLanguage) -eq 'en'
# A text given alone is shown in both languages.
function Select-Text([string]$ko, [string]$en) {
    if ($script:English -and $en) { $en } else { $ko }
}

$script:Step = 0
function Write-Head([string]$m, [string]$en) {
    $script:Step++
    Write-Host ''
    Write-Host ("==> [{0}] {1}" -f $script:Step, (Select-Text $m $en)) -ForegroundColor Cyan
}
function Write-Info([string]$m, [string]$en)  { Write-Host ("    {0}" -f (Select-Text $m $en)) -ForegroundColor Gray }
function Write-Ok([string]$m, [string]$en)    { Write-Host ("    OK  {0}" -f (Select-Text $m $en)) -ForegroundColor Green }
function Write-Warn2([string]$m, [string]$en) { Write-Host ("    !!  {0}" -f (Select-Text $m $en)) -ForegroundColor Yellow }
function Write-Err2([string]$m, [string]$en)  { Write-Host ("    XX  {0}" -f (Select-Text $m $en)) -ForegroundColor Red }

function Confirm-Or([string]$prompt, [string]$promptEn, [bool]$default = $true) {
    if ($NonInteractive) { return $default }
    $suffix = if ($default) { '(Y/n, 그냥 Enter = 예)' } else { '(y/N, 그냥 Enter = 아니오)' }
    if ($script:English) { $suffix = if ($default) { '(Y/n, Enter = yes)' } else { '(y/N, Enter = no)' } }
    for ($tries = 1; $tries -le 3; $tries++) {
        $ans = Read-Host ("    {0} {1}" -f (Select-Text $prompt $promptEn), $suffix)
        switch (Get-ConfirmAnswer $ans) {
            'empty' { return $default }
            'yes'   { return $true }
            'no'    { return $false }
        }
        # Not understood: ask again, and after three tries take the safe answer (no).
        if ($tries -lt 3) {
            Write-Host (Select-Text "    '예' 또는 '아니요'로 답해 주세요." "    Please answer 'yes' or 'no'.")
        }
    }
    Write-Host (Select-Text "    답을 알아듣지 못해서 '아니요'로 처리합니다." "    That was not a yes or no, so it is taken as 'no'.")
    return $false
}

# Get-ConfirmAnswer <reply> -> 'yes' / 'no' / 'empty' / 'unknown'.
# The prompt is Korean, so learners answer in Korean, and a learner with the
# Korean IME on who presses y or n types the jamo on that key (y -> ㅛ, n -> ㅜ).
# Kept in sync with confirm_answer in install.sh; scripts/test-installer-answers.sh
# tests both. -match is case-insensitive.
function Get-ConfirmAnswer([string]$reply) {
    $a = ([string]$reply) -replace '\s', ''
    $a = $a -replace '[.!?~]$', ''
    if ($a -eq '') { return 'empty' }
    if ($a -match '^(y|yes|ㅛ|ㅛㄷㄴ|네|넵|넹|예|응|ㅇ|ㅇㅇ)$') { return 'yes' }
    if ($a -match '^(n|no|ㅜ|ㅜㅐ|아니.*|ㄴ|ㄴㄴ|싫어.*)$') { return 'no' }
    return 'unknown'
}

# ----------------------------------------------------------------------------
# 2. EMBEDDED MANIFEST (transcription of hypeproof-deps.yaml, schema 1)
#    The SAME set of checks used by install.sh and `hps doctor`.
# ----------------------------------------------------------------------------
$EMBEDDED_MANIFEST = [ordered]@{
    schema = 1
    studio = [ordered]@{
        releases_repo = 'hypeproof/hypeproof-studio-releases'
        # 'latest' resolves from the releases API at run time. A hard pin goes
        # stale the moment a release ships (it sat at 0.1.33 while the repo
        # served v0.1.34). Override with -StudioVersion / HPS_STUDIO_VERSION.
        version       = $(if ($env:HPS_STUDIO_VERSION) { $env:HPS_STUDIO_VERSION } else { 'latest' })
        # Windows asset glob + fallback glob.
        asset_glob    = '*UserSetup-x64-*.exe'
        asset_glob_fallback = '*Setup-x64-*.exe'
    }
    sdk = [ordered]@{
        # SDK seeding is delegated to the canonical scripts/seed-sdk-binary.ps1 -
        # the single source of truth for the platform package, the pinned version
        # (0.3.207), the sha512 table, and the runtime-trusted marker schema
        # (sdkVersion/size/tarballSha512, checked by isSeededBinaryTrusted).
        # Do NOT re-pin a version or package here; that only drifts.
        seed_script = 'seed-sdk-binary.ps1'
    }
    # REAL runtime tools only. Build-time-only tools are intentionally excluded.
    # required 는 "**제품이 이것 없이 돌지 않는가**" 만 뜻한다. "있으면 좋다" 가
    # 아니다. fail-closed doctor 가 이 플래그를 그대로 읽어 설치를 중단시키므로,
    # 여기에 과하게 표시하면 **멀쩡히 쓸 수 있는 기기를 설치 실패로 만든다.**
    #
    # 2026-08-21 기업 고객 현장이 그 사고였다. gh·node·python·jq 가 사내망
    # TLS 검사 때문에 winget 설치에 실패했고 doctor 가 "Setup incomplete" 를
    # 냈는데, 정작 Studio·SDK·git 은 13대 전부 정상 설치돼 있었다. 즉 수업은
    # 돌 수 있는 상태였는데 설치기가 아니라고 말한 것이다.
    #
    # 아동 트랙은 코치에게 셸을 주지 않는다 (프로필 execute_shell:false,
    # sdk_tools: read/write 만). 그래서 이 네 도구는 수업 중 **호출될 경로 자체가
    # 없다.** SDK 코치도 node 가 아니라 네이티브 claude.exe 를 띄운다.
    #
    # 하드 요구로 남는 것 (없으면 실제로 못 돈다):
    #   git   Git Bash 를 함께 깔아 POSIX shell 요구를 충족시킨다
    #   curl  다운로드 경로. Windows 10+ 기본 탑재
    # 나머지는 optional -- doctor 가 경고는 하되 설치를 막지 않는다.
    tools = @(
        [ordered]@{ id='git';    winget='Git.Git';             cmd='git';     args='--version'; min='2.30'; required=$true;  post='' }
        [ordered]@{ id='gh';     winget='GitHub.cli';          cmd='gh';      args='--version'; min='2.40'; required=$false; post='gh_auth' }
        [ordered]@{ id='node';   winget='OpenJS.NodeJS.LTS';   cmd='node';    args='--version'; min='18.0'; required=$false; post='' }
        [ordered]@{ id='python'; winget='Python.Python.3.11';  cmd='python';  args='--version'; min='3.11'; required=$false; post='' }
        [ordered]@{ id='jq';     winget='jqlang.jq';           cmd='jq';      args='--version'; min='1.6';  required=$false; post='' }
        [ordered]@{ id='curl';   winget='';                    cmd='curl';    args='--version'; min='';     required=$true;  post='preinstalled' }
    )
}

# Try to refresh the volatile version fields from the remote manifest so the
# pinned SoT wins even if this embedded copy has drifted. Best-effort only.
# Authenticate only our source repository; custom mirrors get no credentials.
function Get-PrivateSourceText([string]$url) {
    $prefix = 'https://raw.githubusercontent.com/hypeproof/hypeproof-studio/main/'
    if ($url.StartsWith($prefix)) {
        $path = $url.Substring($prefix.Length)
        if ($path -notmatch '^(scripts/)?[A-Za-z0-9._-]+$') { throw 'Invalid private source path' }
        $raw = & gh api "repos/hypeproof/hypeproof-studio/contents/$path" -H 'Accept: application/vnd.github.raw'
        if ($LASTEXITCODE -ne 0) { throw 'Private source access failed; run gh auth login with a member account.' }
        return ($raw -join "`n")
    }
    return (Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 15).Content
}

function Sync-ManifestVersions {
    param($manifest, [string]$url)
    try {
        $raw = Get-PrivateSourceText $url
        $sv = [regex]::Match($raw, '(?ms)^studio:.*?^\s*version:\s*"?([0-9][^"\r\n]*)"?')
        if ($sv.Success) { $manifest.studio.version = $sv.Groups[1].Value.Trim() }
        # The SDK version is owned entirely by seed-sdk-binary.ps1 (pinned there);
        # nothing to sync here.
        Write-Info ("Manifest versions synced from remote: studio {0}" -f $manifest.studio.version)
    } catch {
        Write-Info 'Remote manifest unreachable; using embedded pinned versions.'
    }
}

# ----------------------------------------------------------------------------
# 2b. Class kit (-KitDir / HPS_KIT_DIR)
# ----------------------------------------------------------------------------
# A kit folder, built by scripts/make-class-kit.sh, carries what this script
# otherwise takes from the private repositories: the Studio installer and the
# SDK seeder. Every kit file is checked against the kit's SHA256SUMS before it
# is used. That catches a damaged or half-copied kit. It does not authenticate
# the person who handed the folder over: whoever can change a file can change
# SHA256SUMS too.

# SHA256SUMS as an ordered map: file name -> lowercase hex digest.
function Read-KitSums([string]$dir) {
    $path = Join-Path $dir 'SHA256SUMS'
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        throw "Class kit: SHA256SUMS not found in $dir - this folder is not a class kit"
    }
    $sums = [ordered]@{}
    foreach ($line in @(Get-Content -LiteralPath $path)) {
        if ([string]::IsNullOrWhiteSpace($line)) { continue }
        $m = [regex]::Match($line, '^([0-9a-f]{64})[ \t]+([A-Za-z0-9._-]+)[ \t]*$')
        if (-not $m.Success -or $sums.Contains($m.Groups[2].Value)) { throw 'Class kit: SHA256SUMS is malformed' }
        $sums[$m.Groups[2].Value] = $m.Groups[1].Value
    }
    return $sums
}

# Full path of a kit file, after checking it against the kit's SHA256SUMS.
function Get-KitFile([string]$name) {
    if ($name -notmatch '^[A-Za-z0-9._-]+$') { throw "Class kit: invalid file name '$name'" }
    $sums = Read-KitSums $script:KitDir
    if (-not $sums.Contains($name)) { throw "Class kit: $name is not listed in SHA256SUMS" }
    $path = Join-Path $script:KitDir $name
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Class kit: $name is missing from the kit folder" }
    if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $sums[$name]) {
        throw "Class kit: SHA-256 mismatch for $name - the copy is damaged. Ask your instructor for the kit again."
    }
    return $path
}

# The Studio installer in the kit, shaped like a release API asset (name and
# digest) so Install-Studio runs the same checks on it.
function Resolve-KitStudioAsset($manifest) {
    $sums = Read-KitSums $script:KitDir
    foreach ($g in @($manifest.studio.asset_glob, $manifest.studio.asset_glob_fallback)) {
        foreach ($name in @($sums.Keys)) {
            if ($name -like $g) { return [pscustomobject]@{ name = $name; digest = 'sha256:' + $sums[$name] } }
        }
    }
    throw 'Class kit: no Studio installer for Windows in the kit (it was built without win32-x64).'
}

# Check the whole kit before anything is installed, then pin the Studio version
# it holds. A damaged kit should stop here, not after the dependency installs.
function Use-ClassKit($manifest) {
    if (-not (Test-Path -LiteralPath $script:KitDir -PathType Container)) {
        throw "Class kit folder not found: $script:KitDir"
    }
    $script:KitDir = (Resolve-Path -LiteralPath $script:KitDir).ProviderPath
    $sums = Read-KitSums $script:KitDir
    foreach ($name in @($sums.Keys)) { Get-KitFile $name | Out-Null }
    $version = $null
    foreach ($line in @(Get-Content -LiteralPath (Get-KitFile 'kit-info.txt'))) {
        if ($line -match '^studio_version=(\S+)\s*$') { $version = $Matches[1]; break }
    }
    if (-not $version -or $version -notmatch '^[0-9]+(\.[0-9]+)+(-[0-9A-Za-z.]+)?$') {
        throw 'Class kit: kit-info.txt has no usable studio_version'
    }
    # The kit holds exactly one Studio version, so it decides (HPS_STUDIO_VERSION is ignored).
    $manifest.studio.version = $version
    Write-Ok ("Class kit verified: Studio {0}, {1} file(s) match SHA256SUMS" -f $version, $sums.Count)
}

# ----------------------------------------------------------------------------
# 3. Receipt (idempotency ledger)
# ----------------------------------------------------------------------------
# Windows PowerShell 5.1's ConvertFrom-Json deserializes EVERY JSON object into
# a PSCustomObject and has NO -AsHashtable (that switch is 6.0+; 5.1's parameter
# set is InputObject + common params only). The receipt's `installed` member is
# used as a dictionary -- `$receipt.installed[$tool.id] = ...` in Ensure-Tool --
# and a PSObject has no set_Item, so that assignment throws
#   "Unable to index into an object of type System.Management.Automation.PSObject"
# Result: the FIRST run (fresh `installed = @{}` hashtable) worked and EVERY
# re-run died on the first manifest tool (git), before winget, before the Studio
# install, before the SDK seed and before the doctor -- i.e. the installer's own
# advertised remedy ("Re-run this installer (idempotent)", Invoke-Doctor) was a
# dead end, because the doctor writes a receipt on every exit path including
# -DoctorOnly. (-DoctorOnly never calls Ensure-Tool, which is why it kept
# working and hid this.)
#
# Same shape mismatch, second face: a legacy/partial receipt deserializes to a
# PSCustomObject that simply LACKS a member, and under `Set-StrictMode -Version
# Latest` even reading `$receipt.installed` throws PropertyNotFoundStrict, while
# `$receipt.arch = $arch` (Main) throws "The property 'arch' cannot be found".
#
# So normalize ONCE, here, into exactly the shape the fresh receipt has, instead
# of type-testing at every use site (:274,:290,:383,:409,:531,:552,:594,:637,:744).
function ConvertTo-ReceiptMap($value) {
    $map = @{}
    if ($null -eq $value) { return $map }
    if ($value -is [System.Collections.IDictionary]) {
        foreach ($k in @($value.Keys)) { $map[[string]$k] = $value[$k] }
        return $map
    }
    foreach ($p in @($value.PSObject.Properties)) { $map[$p.Name] = $p.Value }
    return $map
}

# Strict-mode-safe field read: returns $default when the receipt on disk is
# missing that member (legacy/partial file) or stored it as null.
function Get-ReceiptField($obj, [string]$name, $default) {
    if ($null -eq $obj) { return $default }
    $prop = $obj.PSObject.Properties[$name]
    if (-not $prop -or $null -eq $prop.Value) { return $default }
    return $prop.Value
}

function Read-Receipt {
    $raw = $null
    if (Test-Path $script:ReceiptPath) {
        try { $raw = (Get-Content -Raw -LiteralPath $script:ReceiptPath | ConvertFrom-Json) } catch { $raw = $null }
    }
    return [pscustomobject]@{
        schema     = (Get-ReceiptField $raw 'schema' 1)
        first_run  = (Get-ReceiptField $raw 'first_run' ((Get-Date).ToString('o')))
        last_run   = (Get-ReceiptField $raw 'last_run' $null)
        os         = (Get-ReceiptField $raw 'os' 'win32')
        arch       = (Get-ReceiptField $raw 'arch' $null)
        installed  = (ConvertTo-ReceiptMap (Get-ReceiptField $raw 'installed' $null))   # id -> version
        path_edits = @(Get-ReceiptField $raw 'path_edits' @())                          # PATH fragments we have added
        git        = (Get-ReceiptField $raw 'git' $null)                                # our own portable Git: version, path
        studio     = (Get-ReceiptField $raw 'studio' $null)                             # installed studio version
        sdk        = (Get-ReceiptField $raw 'sdk' $null)                                # seeded sdk version
    }
}
function Write-Receipt($r) {
    $r.last_run = (Get-Date).ToString('o')
    $dir = Split-Path -Parent $script:ReceiptPath
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    ($r | ConvertTo-Json -Depth 8) | Set-Content -Encoding UTF8 -LiteralPath $script:ReceiptPath
}

# ----------------------------------------------------------------------------
# 4. Detection helpers
# ----------------------------------------------------------------------------
function Get-Arch {
    $a = $env:PROCESSOR_ARCHITECTURE
    if ($env:PROCESSOR_ARCHITEW6432) { $a = $env:PROCESSOR_ARCHITEW6432 }
    switch -Regex ($a) {
        'ARM64' { return 'arm64' }
        'AMD64' { return 'x64' }
        'x86'   { return 'x86' }
        default { return $a.ToLower() }
    }
}

# Resolve a tool name to a REAL executable, never an alias/function/cmdlet.
# Windows PowerShell 5.1 ships `curl` as an alias for Invoke-WebRequest, so a
# bare Get-Command matched the alias: step 3 printed "curl present" while the
# doctor's `& curl --version` threw a WebException and read as NOT FOUND. Every
# Test-Command call site here is an executable (winget/wsl/git/$tool.cmd), so
# restricting to Application is the correct contract.
#
# Two properties of -CommandType Application this relies on:
#   - It still resolves Windows app-execution aliases (the 0-byte ReparsePoint
#     stub at %LOCALAPPDATA%\Microsoft\WindowsApps\winget.exe), which is what
#     Ensure-Winget depends on.
#   - Some names resolve to several applications (e.g. wsl.exe in System32 plus
#     a WindowsApps alias); @(...)[0] takes the one PATH order would run.
function Resolve-ToolCommand([string]$name) {
    $app = Get-Command $name -CommandType Application -ErrorAction SilentlyContinue
    if ($app) { return @($app)[0] }
    return $null
}

function Test-Command([string]$name) {
    return [bool](Resolve-ToolCommand $name)
}

# Compare dotted versions: returns $true when $have >= $min.
function Test-VersionAtLeast([string]$have, [string]$min) {
    if ([string]::IsNullOrWhiteSpace($min)) { return $true }
    $h = ([regex]::Match($have, '\d+(\.\d+)+')).Value
    $m = ([regex]::Match($min,  '\d+(\.\d+)+')).Value
    if (-not $h) { return $false }
    try {
        $hv = [version]([string]::Join('.', ($h.Split('.')[0..([Math]::Min(3,$h.Split('.').Count-1))])))
        $mv = [version]([string]::Join('.', ($m.Split('.')[0..([Math]::Min(3,$m.Split('.').Count-1))])))
        return ($hv -ge $mv)
    } catch { return $true }
}

# Run a tool's check command and return the raw version string (or $null).
function Get-ToolVersion($tool) {
    $cmd = Resolve-ToolCommand $tool.cmd
    if (-not $cmd) { return $null }
    try {
        # Invoke the resolved PATH, not the bare name: `& 'curl'` would still
        # pick the Invoke-WebRequest alias (alias beats application in
        # PowerShell's command precedence) and fail with a WebException.
        $out = & $cmd.Source $tool.args.Split(' ') 2>&1 | Out-String
        return $out.Trim()
    } catch { return $null }
}

# ----------------------------------------------------------------------------
# 5. PATH management (dedup via receipt + live env; honor -NoModifyPath)
# ----------------------------------------------------------------------------
function Add-ToUserPath {
    param([string]$dir, $receipt)
    if ([string]::IsNullOrWhiteSpace($dir)) { return }
    if (-not (Test-Path $dir)) { return }
    $dir = (Resolve-Path $dir).Path

    # Always make it live for THIS process so later verify steps see it.
    if (($env:Path -split ';') -notcontains $dir) {
        $env:Path = "$dir;$env:Path"
    }

    if ($NoModifyPath) {
        Write-Info "PATH not modified (-NoModifyPath): $dir"
        return
    }

    # The account's real PATH decides, not the receipt: the receipt travels with a roaming profile to
    # computers whose PATH never got the entry, and a PATH can be reset.
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    if (-not $userPath) { $userPath = '' }
    $parts = $userPath -split ';' | Where-Object { $_ -ne '' }
    if ($parts -notcontains $dir) {
        $new = if ($userPath.TrimEnd(';')) { ($userPath.TrimEnd(';') + ';' + $dir) } else { $dir }
        [Environment]::SetEnvironmentVariable('Path', $new, 'User')
        Write-Ok "PATH += $dir (user)"
        # Only what we added: an entry that was there is not ours to remove.
        $receipt.path_edits = @($receipt.path_edits + $dir | Select-Object -Unique)
    } else {
        Write-Info "PATH already contains: $dir"
    }
}

# Refresh $env:Path from Machine+User so freshly-installed tools resolve.
# Refresh $env:Path so a tool winget just installed becomes resolvable in THIS
# process, without losing anything the process already had.
#
# The first version replaced $env:Path with registry Machine+User. Registry is
# the authority for what was *just installed*, but it is NOT a superset of the
# live process PATH: a freshly-imaged Windows profile can have an empty or short
# User PATH while the process still inherits
# %LOCALAPPDATA%\Microsoft\WindowsApps -- the directory that holds winget's
# app-execution alias stub, which Resolve-ToolCommand explicitly depends on.
#
# Overwriting therefore deleted winget from PATH mid-run. Ensure-Tool calls this
# after every install, so the damage landed right after the FIRST tool: git
# (manifest order #1) installed fine, then `& winget` was unresolvable and
# gh/node/python/jq all failed with "NOT FOUND". That is the the corporate customer
# 2026-08-21 field report -- 6 of 13 identically-imaged machines, always the
# same four tools, always after git.
#
# So: union, never replace. Registry entries come first (a just-installed tool
# must win over a stale inherited entry), then whatever the process already had.
# WindowsApps is re-asserted explicitly because it is the one entry whose loss
# breaks the installer's ability to install anything at all.
function Update-ProcessPath {
    $sources = @(
        [Environment]::GetEnvironmentVariable('Path', 'Machine'),
        [Environment]::GetEnvironmentVariable('Path', 'User'),
        $env:Path
    )
    if ($env:LOCALAPPDATA) {
        # 문자열 결합으로 붙인다. Join-Path 는 PSDrive 를 해석하려 들어서 드라이브가
        # 없는 호스트(예: 검증용 macOS pwsh)에서 던진다 -- PATH 를 고치는 함수가
        # 스스로 던지는 것은 이 함수가 존재하는 이유와 정면으로 어긋난다.
        $sources += ($env:LOCALAPPDATA.TrimEnd('\') + '\Microsoft\WindowsApps')
    }

    $seen = @{}
    $out  = New-Object System.Collections.Generic.List[string]
    foreach ($src in $sources) {
        if (-not $src) { continue }
        foreach ($p in $src.Split(';')) {
            $t = $p.Trim()
            if (-not $t) { continue }
            $k = $t.TrimEnd('\').ToLowerInvariant()
            if ($seen.ContainsKey($k)) { continue }
            $seen[$k] = $true
            $out.Add($t)
        }
    }
    $env:Path = ($out -join ';')
}

# ----------------------------------------------------------------------------
# 6. winget bootstrap (App Installer); fallback msixbundle
# ----------------------------------------------------------------------------
# Fixed addresses: GitHub's API answers only 60 questions an hour per internet address, and a class shares one.
$script:WingetRelease = 'https://github.com/microsoft/winget-cli/releases/latest/download/'

# There, and it runs: for an account without a licence for it, winget.exe is found but refuses to start.
function Test-Winget {
    if (-not (Test-Command 'winget')) { return $false }
    try { $null = & winget --version 2>&1; return ($LASTEXITCODE -eq 0) } catch { return $false }
}

# The frameworks winget needs (Windows App Runtime, VCLibs) for this processor. The bundle does not carry
# them: its release ships them in one zip, and without them Add-AppxPackage stops with 0x80073CF3.
# Nothing here may stop the caller: Windows may already have them.
function Get-WingetFrameworks {
    try {
        $zipPath = Join-Path $script:TempRoot 'DesktopAppInstaller_Dependencies.zip'
        Invoke-WebRequest -UseBasicParsing -Uri ($script:WingetRelease + 'DesktopAppInstaller_Dependencies.zip') -OutFile $zipPath
        $depsDir = Join-Path $script:TempRoot 'winget-dependencies'
        Expand-Archive -LiteralPath $zipPath -DestinationPath $depsDir -Force
        return @(Get-ChildItem -LiteralPath (Join-Path $depsDir (Get-Arch)) -Filter '*.appx' -ErrorAction Stop | ForEach-Object { $_.FullName })
    } catch {
        Write-Warn2 "winget frameworks could not be prepared: $($_.Exception.Message)"
        return @()
    }
}

function Ensure-Winget {
    if (Test-Winget) {
        Write-Ok 'winget present.'
        return $true
    }
    Write-Warn2 'winget (App Installer) not found - attempting to provision it.'

    try {
        New-Item -ItemType Directory -Force -Path $script:TempRoot | Out-Null
        $bundleName = 'Microsoft.DesktopAppInstaller_8wekyb3d8bbwe.msixbundle'
        $bundlePath = Join-Path $script:TempRoot $bundleName
        Write-Info "Downloading $bundleName ..."
        Invoke-WebRequest -UseBasicParsing -Uri ($script:WingetRelease + $bundleName) -OutFile $bundlePath

        $deps = @(Get-WingetFrameworks)
        $provisionDeps = @{}
        $packageDeps = @{}
        if ($deps.Count) { $provisionDeps['DependencyPackagePath'] = $deps; $packageDeps['DependencyPath'] = $deps }

        # For all accounts: needs administrator rights, so it may fail. The step for this account follows anyway.
        try {
            $rel = Invoke-RestMethod -UseBasicParsing -Uri 'https://api.github.com/repos/microsoft/winget-cli/releases/latest' -Headers (Get-GhHeaders)
            $lic = $rel.assets | Where-Object { $_.name -like '*License*.xml' } | Select-Object -First 1
            if ($lic) {
                $licPath = Join-Path $script:TempRoot $lic.name
                Invoke-WebRequest -UseBasicParsing -Uri $lic.browser_download_url -OutFile $licPath
                Add-AppxProvisionedPackage -Online -PackagePath $bundlePath -LicensePath $licPath @provisionDeps -ErrorAction SilentlyContinue | Out-Null
            }
        } catch { Write-Info "winget for all accounts: skipped ($($_.Exception.Message))" }
        Add-AppxPackage -Path $bundlePath @packageDeps
        Start-Sleep -Seconds 2
        Update-ProcessPath
    } catch {
        Write-Err2 "Could not auto-install winget: $($_.Exception.Message)"
    }

    if (Test-Winget) {
        Write-Ok 'winget provisioned.'
        return $true
    }
    Write-Err2 'winget unavailable. Install "App Installer" from the Microsoft Store, then re-run.'
    return $false
}

function Get-GhHeaders {
    $h = @{ 'User-Agent' = 'hypeproof-installer'; 'Accept' = 'application/vnd.github+json' }
    if ($env:GITHUB_TOKEN) { $h['Authorization'] = "Bearer $($env:GITHUB_TOKEN)" }
    return $h
}

# ----------------------------------------------------------------------------
# 7. Install one tool via winget (with optional direct-download fallback)
# ----------------------------------------------------------------------------
function Install-WingetPackage {
    param([string]$id)
    # `--source winget` 은 선택이 아니라 필수다.
    #
    # 소스를 안 고르면 winget 은 등록된 소스를 **전부** 뒤진다. 기업망에서 TLS 를
    # 검사(SSL inspection)하면 msstore 소스의 인증서 고정이 깨지고, winget 은 그
    # 소스 하나 때문에 명령 전체를 실패로 끝낸다 -- 정작 패키지는 winget 소스에
    # 멀쩡히 있는데도:
    #
    #     Failed when searching source: msstore
    #     0x8a15005e : The server certificate did not match any of the expected values.
    #     The following packages were found among the working sources.
    #     Please specify one of them using the --source option to proceed.
    #       Node.js (LTS)  OpenJS.NodeJS.LTS  winget
    #
    # 기업 고객 2026-08-21 현장이 정확히 이것이었다. 13대 중 6대에서 gh·node·
    # python·jq 가 전부 실패했고, git 만 통과한 것은 이미 설치돼 있어 winget 을
    # 타지 않았기 때문이다. 기기 차이가 아니라 **그 망에서 나가는 경로** 차이다.
    #
    # winget 이 스스로 알려준 해법("--source 로 지정하라")을 그대로 박아 둔다.
    # 우리 매니페스트의 도구는 전부 커뮤니티 winget 소스에 있으므로 msstore 를
    # 뒤질 이유가 애초에 없다.
    $wingetArgs = @(
        'install', '--id', $id, '--exact', '--source', 'winget',
        '--accept-package-agreements', '--accept-source-agreements',
        '--silent', '--disable-interactivity',
        '--scope', 'user'
    )
    # winget 자체가 사라졌을 때 원인을 이름 붙여 찍는다. 없으면 현장은 서로
    # 무관해 보이는 "NOT FOUND" 네 줄을 보고 "패키지 4개가 깨졌다"로 읽는다 --
    # 실제로는 원인 하나가 네 번 잘못된 어휘로 보고된 것이다. 2026-08-21 현장이
    # 그 오독으로 반나절을 태웠다(그때의 진짜 원인은 위의 msstore 인증서였다).
    if (-not (Test-Command 'winget')) {
        Write-Err2 "winget is no longer resolvable on PATH - cannot install $id."
        Write-Info  'This is an installer fault, not a package fault. Re-run in a new terminal.'
        return $false
    }
    Write-Info "winget install $id ..."
    & winget @wingetArgs 2>&1 | ForEach-Object { Write-Host "      $_" -ForegroundColor DarkGray }
    $code = $LASTEXITCODE
    # winget: 0 ok; -1978335189 == already installed / no applicable update.
    if ($code -eq 0 -or $code -eq -1978335189) { return $true }
    # Retry without user scope (some packages are machine-scope only).
    # --source winget 은 여기서도 유지한다. 뺐다가는 재시도가 다시 msstore 를
    # 뒤져서, 첫 시도와 같은 인증서 오류로 죽는다.
    Write-Info "retry (machine scope) ..."
    & winget install --id $id --exact --source winget --accept-package-agreements --accept-source-agreements --silent --disable-interactivity 2>&1 |
        ForEach-Object { Write-Host "      $_" -ForegroundColor DarkGray }
    return ($LASTEXITCODE -eq 0 -or $LASTEXITCODE -eq -1978335189)
}

# Ids of the required tools this computer does not have in a usable version.
function Get-MissingRequiredTools($manifest) {
    foreach ($tool in $manifest.tools) {
        if (-not $tool.required) { continue }
        $ver = Get-ToolVersion $tool
        if (-not ($ver -and (Test-VersionAtLeast $ver $tool.min))) { $tool.id }
    }
}

# Git: one that is here and new enough is used. Otherwise the portable package of its maker, for this
# account only, administrator or not. It only unpacks into a folder of ours: no registry, no PATH change
# by itself, and no other Git is touched. Fixed version and checksum. To remove it, see docs/INSTALL.md.
$script:GitDirect = @{
    base    = 'https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.2/'
    version = '2.56.1.2'
    x64     = @{ name = 'PortableGit-2.56.1.2-64-bit.7z.exe'; sha256 = '61c3b2828a05e801c8b0f70abfd6df3d8af8c25dfd117d96aadb28f6f326f391' }
    arm64   = @{ name = 'PortableGit-2.56.1.2-arm64.7z.exe'; sha256 = '6f417e0941afd7fb2db81ffea2984bb77b8df23e595cb183bc38fb3b6d43e30e' }
}
# 'none' | 'old' | 'blocked' | 'ok'. A virus scanner can hold a new file for some seconds: asked three times.
function Get-GitState([string]$exe, [string]$min) {
    if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { return 'none' }
    for ($i = 0; $i -lt 3; $i++) {
        if ($i) { Start-Sleep -Seconds 2 }
        try {
            $v = (& $exe --version 2>$null | Out-String).Trim()
            if ($v -match '\d+\.\d+') { if (Test-VersionAtLeast $v $min) { return 'ok' } else { return 'old' } }
        } catch { }
    }
    return 'blocked'
}
# Our folder counts only with its marker, which is written before the folder gets its final name.
function Test-OwnGit([string]$dir, [string]$min) {
    return ((Test-Path -LiteralPath (Join-Path $dir '.hps-complete')) -and (Get-GitState (Join-Path (Join-Path $dir 'cmd') 'git.exe') $min) -eq 'ok')
}
function Move-Folder([string]$from, [string]$to) {
    for ($i = 0; ; $i++) {
        try { [System.IO.Directory]::Move($from, $to); return } catch { if ($i -ge 2) { throw }; Start-Sleep -Seconds 2 }
    }
}
function Get-AccountId { [Security.Principal.WindowsIdentity]::GetCurrent().User.Value }
# One install per account at a time asks "is it finished?" and replaces the folder. Held only for that moment.
function Enter-GitLock {
    $lock = New-Object System.Threading.Mutex($false, ('Global\HypeProof-Studio-git-' + (Get-AccountId)))
    # The other install was closed while it held the lock: it is ours now, and the folder is looked at again anyway.
    try { $mine = $lock.WaitOne(120000) } catch [System.Threading.AbandonedMutexException] { $mine = $true }
    if (-not $mine) { $lock.Dispose(); throw (Select-Text '다른 설치가 아직 진행 중입니다. 끝난 뒤 다시 실행하세요' 'Another installation is still running. Run this again when it is finished') }
    return $lock
}
function Install-GitDirect {
    param([string]$min, $receipt)
    $blocked = Select-Text 'Git을 지금 실행할 수 없습니다(백신 프로그램이 검사하는 중일 수 있습니다): {0}. 잠시 뒤 다시 실행하세요.' 'Git cannot be started right now (an antivirus program may be checking it): {0}. Run this again in a moment.'
    # An older Git on PATH is somebody's choice, and one for all accounts comes before ours: it stays as it is.
    $there = Resolve-ToolCommand 'git'
    if ($there) {
        switch (Get-GitState $there.Source $min) {
            'ok'    { return $true }
            'old'   { Write-Err2 "Git 버전이 낮습니다($min 이상 필요): $($there.Source). Git을 업데이트하거나 컴퓨터 관리자에게 요청한 뒤 다시 실행하세요." "This Git is too old ($min or newer is needed): $($there.Source). Update Git, or ask whoever looks after this computer, and run this again." }
            default { Write-Err2 ($blocked -f $there.Source) }
        }
        return $false
    }
    $staging = $null
    try {
        # Here, only not on PATH: use it.
        $exe = @(Get-GitBashCandidates) | ForEach-Object { $_ -replace '\\bin\\bash\.exe$', '\cmd\git.exe' } | Where-Object { (Get-GitState $_ $min) -eq 'ok' } | Select-Object -First 1
        if (-not $exe) {
            $file = $script:GitDirect[(Get-Arch)]
            if (-not $file) { throw (Select-Text "이 컴퓨터($(Get-Arch))에 맞는 Git 파일이 없습니다" "There is no Git file for this computer ($(Get-Arch))") }
            # Not in HpsHome: school networks copy the roaming folder at every sign-in.
            $base = $env:LOCALAPPDATA.TrimEnd('\') + '\HypeProof-Studio\git'
            $dir = "$base\$($script:GitDirect.version)"
            $exe = Join-Path (Join-Path $dir 'cmd') 'git.exe'
            if (-not (Test-OwnGit $dir $min)) {
                New-Item -ItemType Directory -Force -Path $script:TempRoot, $base | Out-Null
                # What an interrupted run left a day ago or earlier.
                Get-ChildItem -LiteralPath $base -Directory -Filter 'new-*' | Where-Object { $_.CreationTime -lt (Get-Date).AddDays(-1) } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
                $archive = Join-Path $script:TempRoot $file.name
                Write-Info "Downloading $($file.name) (Git for this account) ..."
                Invoke-WebRequest -UseBasicParsing -Uri ($script:GitDirect.base + $file.name) -OutFile $archive
                if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $file.sha256) { throw (Select-Text '내려받은 파일이 원본과 다릅니다. 다시 실행하세요' 'The downloaded file is not the original. Run this again') }
                # Two installs at the same time each unpack into their own folder; the first one that is ready stays (Enter-GitLock).
                $staging = "$base\new-" + [Guid]::NewGuid().ToString('N').Substring(0, 8)
                $p = Start-Process -FilePath $archive -ArgumentList '-y', "-o`"$staging`"" -Wait -PassThru
                if ($p.ExitCode -ne 0) { throw (Select-Text "압축을 풀지 못했습니다(코드 $($p.ExitCode))" "The file could not be unpacked (code $($p.ExitCode))") }
                $new = Join-Path (Join-Path $staging 'cmd') 'git.exe'
                if ((Get-GitState $new $min) -ne 'ok') { throw ($blocked -f $new) }
                Set-Content -LiteralPath (Join-Path $staging '.hps-complete') -Value $script:GitDirect.version
                $lock = Enter-GitLock
                try {
                    if (-not (Test-OwnGit $dir $min)) {
                        # A folder without a finished Git: out of the way first, and deleted with the other leftovers.
                        if (Test-Path -LiteralPath $dir) { Move-Folder $dir ("$base\new-" + [Guid]::NewGuid().ToString('N').Substring(0, 8)) }
                        Move-Folder $staging $dir
                    }
                } finally { $lock.ReleaseMutex(); $lock.Dispose() }
            }
            $receipt.git = @{ version = $script:GitDirect.version; path = $dir }
        }
        # Keeps -NoModifyPath, and the receipt records the entry when it is new.
        Add-ToUserPath (Split-Path -Parent $exe) $receipt
        return $true
    } catch {
        Write-Err2 "Git을 이 계정에 설치하지 못했습니다: $($_.Exception.Message)" "Git could not be installed for this account: $($_.Exception.Message)"
        return $false
    } finally {
        if ($staging -and (Test-Path -LiteralPath $staging)) { Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue }
    }
}

function Ensure-Tool {
    param($tool, $receipt)

    $ver = Get-ToolVersion $tool
    if ($ver -and (Test-VersionAtLeast $ver $tool.min)) {
        Write-Ok ("{0} present ({1})" -f $tool.id, (($ver -split "`n")[0]).Trim())
        $receipt.installed[$tool.id] = (($ver -split "`n")[0]).Trim()
        Invoke-ToolPost $tool
        return $true
    }

    if ($tool.post -eq 'preinstalled' -and -not (Test-Command $tool.cmd)) {
        Write-Warn2 ("{0} expected preinstalled but missing (Windows 10+ ships it)." -f $tool.id)
    }

    if ([string]::IsNullOrWhiteSpace($tool.winget)) {
        if (Test-Command $tool.cmd) { Write-Ok ("{0} present." -f $tool.id); return $true }
        Write-Err2 ("{0} missing and no winget package defined." -f $tool.id)
        return (-not $tool.required)
    }

    # Git never comes from winget: that could need an administrator, or change a Git that is already here.
    if ($tool.id -eq 'git') {
        $ok = Install-GitDirect $tool.min $receipt
        if ($ok) { $receipt.installed['git'] = Get-ToolVersion $tool }
        elseif (-not $tool.required) { Write-Info 'Git 없이 계속합니다. 수업에는 필요하지 않습니다.' 'Going on without Git. A class does not need it.' }
        return ($ok -or -not $tool.required)
    }

    if ($script:HasWinget -eq $false) {
        Write-Warn2 ("{0} skipped: not present, and there is no winget to install it." -f $tool.id)
        return (-not $tool.required)
    }

    Write-Info ("{0}: not present or below min {1} - installing {2}" -f $tool.id, $tool.min, $tool.winget)
    $ok = Install-WingetPackage $tool.winget
    Update-ProcessPath
    if (-not $ok) {
        Write-Err2 ("winget failed for {0} ({1})." -f $tool.id, $tool.winget)
        return (-not $tool.required)
    }

    $ver2 = Get-ToolVersion $tool
    if ($ver2 -and -not (Test-VersionAtLeast $ver2 $tool.min)) {
        Write-Err2 ("{0}: still {1}, below min {2}" -f $tool.id, (($ver2 -split "`n")[0]).Trim(), $tool.min)
        return (-not $tool.required)
    }
    if ($ver2) {
        Write-Ok ("{0} installed ({1})" -f $tool.id, (($ver2 -split "`n")[0]).Trim())
        $receipt.installed[$tool.id] = (($ver2 -split "`n")[0]).Trim()
        Invoke-ToolPost $tool
        return $true
    }
    Write-Warn2 ("{0} installed but not yet on PATH (may need a new shell)." -f $tool.id)
    return $true
}

function Invoke-ToolPost($tool) {
    switch ($tool.post) {
        'gh_auth' {
            # Class kit: a participant needs no GitHub login to install, so do not ask for one.
            if ($script:KitDir) { break }
            try {
                & gh auth status 1>$null 2>$null
                if ($LASTEXITCODE -ne 0) {
                    Write-Warn2 "gh is not authenticated. Run: gh auth login   (warning only, not fatal)"
                }
            } catch { Write-Warn2 'gh auth status could not be checked.' }
        }
        default { }
    }
}

# ----------------------------------------------------------------------------
# 8. POSIX shell guarantee (Git Bash, else WSL)
# ----------------------------------------------------------------------------
#
# Where Git Bash can live. Install-WingetPackage asks for USER scope first, and a
# user-scope Git.Git lands in %LOCALAPPDATA%\Programs\Git, not Program Files.
# Checking only C:\Program Files\Git sent those participants into the WSL
# install prompt (admin + reboot) on a machine that already had Git Bash
# (trial diagnosis I11, PRA-12). The git.exe on PATH covers a custom install dir.
# C:\Windows\System32\bash.exe is the WSL launcher, not Git Bash, and is never a
# candidate. String concatenation, not Join-Path: Join-Path resolves PSDrives
# and throws on a host without the drive (see Update-ProcessPath).
function Get-GitBashCandidates {
    $c = New-Object System.Collections.Generic.List[string]
    foreach ($root in @($env:ProgramFiles, $env:ProgramW6432, ${env:ProgramFiles(x86)})) {
        if ($root) { $c.Add($root.TrimEnd('\') + '\Git\bin\bash.exe') }
    }
    if ($env:LOCALAPPDATA) {
        $c.Add($env:LOCALAPPDATA.TrimEnd('\') + '\Programs\Git\bin\bash.exe')
    }
    $git = Resolve-ToolCommand 'git'
    if ($git -and $git.Source) {
        $m = [regex]::Match([string]$git.Source, '^(?<root>.+?)\\(cmd|bin|mingw64\\bin)\\git\.exe$', 'IgnoreCase')
        if ($m.Success) { $c.Add($m.Groups['root'].Value + '\bin\bash.exe') }
    }
    $c.Add('C:\Program Files\Git\bin\bash.exe')
    $seen = @{}
    foreach ($p in $c) {
        $k = $p.ToLowerInvariant()
        if ($seen.ContainsKey($k)) { continue }
        $seen[$k] = $true
        $p
    }
}

function Find-GitBash {
    foreach ($p in @(Get-GitBashCandidates)) {
        if (Test-Path -LiteralPath $p -PathType Leaf) { return $p }
    }
    return $null
}

# Installed WSL distributions. The inbox wsl.exe exists on every Windows 10/11
# machine; with no distro, `wsl -l -q` prints help text and exits non-zero. So
# "wsl resolves" is not a shell, and non-empty output is not a distro list
# unless the exit code is 0. Output is UTF-16; Windows PowerShell 5.1 keeps the
# NULs, which are stripped before comparing.
function Get-WslDistroNames {
    $wsl = Resolve-ToolCommand 'wsl'
    if (-not $wsl) { return @() }
    try {
        $global:LASTEXITCODE = 0
        $out = & $wsl.Source -l -q 2>$null
        if ($LASTEXITCODE -ne 0) { return @() }
    } catch { return @() }
    return @($out | ForEach-Object { ([string]$_ -replace "`0", '').Trim() } | Where-Object { $_ })
}

function Test-WslDistro {
    return (@(Get-WslDistroNames).Count -gt 0)
}

function Ensure-PosixShell {
    param($receipt)
    $gitBash = Find-GitBash
    if ($gitBash) {
        Write-Ok "POSIX shell available: Git Bash ($gitBash)"
        Add-ToUserPath ($gitBash.Substring(0, $gitBash.LastIndexOf('\'))) $receipt
        # Sanity: the bundled skills need real bash idioms ([[ ]], set -euo pipefail).
        try {
            $v = & $gitBash -c 'echo $BASH_VERSION'
            Write-Info "Git Bash version: $($v.Trim())"
        } catch { }
        return $true
    }

    if ($script:KitDir) { Write-Info 'Git Bash 없이 계속합니다. 수업에는 필요하지 않습니다.' 'Going on without Git Bash. A class does not need it.'; return $true }

    Write-Warn2 'Git Bash not found (Git should have provided it).'
    # WSL fallback - heavier; only if Git Bash truly unavailable.
    if (Test-Command 'wsl') {
        if (Test-WslDistro) {
            Write-Ok 'WSL present with a distro - POSIX shell available via wsl.'
            return $true
        }
        if (Confirm-Or 'Git Bash를 찾지 못했습니다. 대신 WSL에 Ubuntu를 설치할까요?' 'Git Bash was not found. Install Ubuntu in WSL instead?' $false) {
            & wsl --install -d Ubuntu 2>&1 | ForEach-Object { Write-Host "      $_" -ForegroundColor DarkGray }
            Write-Warn2 'WSL/Ubuntu 설치를 마치려면 컴퓨터를 다시 시작해야 할 수 있습니다.' 'The computer may have to be restarted to finish installing WSL/Ubuntu.'
            return $true
        }
    }
    Write-Err2 'No POSIX shell (Git Bash or WSL). Bundled bash skills will not run. Re-run after Git installs.'
    return $false
}

# ----------------------------------------------------------------------------
# 9. git configuration (CRLF + long paths) - idempotent by nature
# ----------------------------------------------------------------------------
function Configure-Git {
    if (-not (Test-Command 'git')) { Write-Warn2 'git not on PATH yet; skipping git config.'; return }
    & git config --global core.autocrlf false
    & git config --global core.longpaths true
    Write-Ok 'git configured: core.autocrlf=false, core.longpaths=true (global)'
    # Enable Win32 long paths at the OS level if we can (best-effort, needs admin).
    try {
        $k = 'HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem'
        $cur = (Get-ItemProperty -Path $k -Name 'LongPathsEnabled' -ErrorAction SilentlyContinue).LongPathsEnabled
        if ($cur -ne 1) {
            Set-ItemProperty -Path $k -Name 'LongPathsEnabled' -Value 1 -Type DWord -ErrorAction Stop
            Write-Ok 'Win32 LongPathsEnabled=1 (registry).'
        }
    } catch {
        Write-Info 'Could not set HKLM LongPathsEnabled (needs admin) - git core.longpaths still covers git ops.'
    }
}

# ----------------------------------------------------------------------------
# 10. Studio app download + install (per-user, no admin)
# ----------------------------------------------------------------------------
# One release API answer as an object, or $null when gh fails or answers nothing.
function Get-StudioReleaseJson([string]$url) {
    try {
        $raw = & gh api $url
        if ($LASTEXITCODE -eq 0 -and $raw) { return (($raw -join "`n") | ConvertFrom-Json) }
    } catch { }
    return $null
}

# The release's Windows installer by the manifest globs, in glob order, or $null.
# Probes members instead of dereferencing them: Main runs under StrictMode.
function Select-StudioWindowsAsset($rel, $globs) {
    if (-not $rel -or -not $rel.PSObject.Properties['assets']) { return $null }
    foreach ($g in $globs) {
        $a = @($rel.assets) | Where-Object { $_ -and $_.PSObject.Properties['name'] -and ([string]$_.name) -like $g } | Select-Object -First 1
        if ($a) { return $a }
    }
    return $null
}

# Newest release that carries a Windows installer. Releases can be macOS only
# (config/release-platforms.json, docs/dev/fast-mac-release.md), so /releases/latest
# is not enough: when it has no Windows installer, walk the published releases and
# take the newest one that has. Drafts and prereleases are skipped, as
# /releases/latest skips them. Returns @{ release; asset; latest_tag } or throws.
function Find-WindowsStudioRelease([string]$repo, $globs) {
    $latest = Get-StudioReleaseJson "https://api.github.com/repos/$repo/releases/latest"
    $latestTag = if ($latest -and $latest.PSObject.Properties['tag_name']) { [string]$latest.tag_name } else { '' }
    $asset = Select-StudioWindowsAsset $latest $globs
    if ($asset) { return @{ release = $latest; asset = $asset; latest_tag = $latestTag } }

    $published = @()
    $read = $false
    for ($page = 1; $page -le 10; $page++) {
        $list = Get-StudioReleaseJson "https://api.github.com/repos/$repo/releases?per_page=100&page=$page"
        if ($null -eq $list) { break }
        $read = $true
        # foreach, not @(): Windows PowerShell 5.1 emits a parsed JSON array as one object.
        $items = @(); foreach ($x in $list) { $items += $x }
        foreach ($r in $items) {
            if (-not $r -or -not $r.PSObject.Properties['tag_name']) { continue }
            if ($r.PSObject.Properties['draft'] -and $r.draft) { continue }
            if ($r.PSObject.Properties['prerelease'] -and $r.prerelease) { continue }
            $published += $r
        }
        if ($items.Count -lt 100) { break }
    }
    if (-not $latest -and -not $read) {
        throw "Could not read the releases of $repo. Run gh auth login with an organization member account."
    }
    # /releases/latest orders by created_at; use the same order here.
    $sorted = @($published | Sort-Object -Property @{ Expression = { if ($_.PSObject.Properties['created_at']) { [string]$_.created_at } else { '' } } } -Descending)
    foreach ($r in $sorted) {
        $a = Select-StudioWindowsAsset $r $globs
        if ($a) { return @{ release = $r; asset = $a; latest_tag = $latestTag } }
    }
    throw "No Studio release in $repo has a Windows installer (looked for [$($globs -join ', ')]). Ask the operator for a Windows build."
}

function Resolve-StudioAsset {
    param($manifest)
    # Class kit: the installer is in the kit folder, so the release API is not asked.
    if ($script:KitDir) { return (Resolve-KitStudioAsset $manifest) }
    $repo = $manifest.studio.releases_repo
    if ($repo -eq 'jayleekr/hypeproof-studio-releases') { $repo = 'hypeproof/hypeproof-studio-releases' }
    if ($repo -ne 'hypeproof/hypeproof-studio-releases') { throw 'Untrusted Studio release repository' }
    $globs = @($manifest.studio.asset_glob, $manifest.studio.asset_glob_fallback)
    $ver  = [string]$manifest.studio.version
    $rel = $null
    $asset = $null

    # A pinned version installs exactly that release. If it has no Windows
    # installer that is an error, not a reason to install something else.
    if ($ver -and $ver -ne 'latest') {
        $rel = Get-StudioReleaseJson "https://api.github.com/repos/$repo/releases/tags/v$ver"
        if ($rel) {
            $asset = Select-StudioWindowsAsset $rel $globs
            if (-not $asset) {
                throw "Studio $ver has no Windows installer (looked for [$($globs -join ', ')]). Pin a version that has Windows packages, or unset HPS_STUDIO_VERSION to get the newest one."
            }
        } else {
            Write-Warn2 "Studio release v$ver was not found; using the newest release that has a Windows installer."
        }
    }
    if (-not $rel) {
        $found = Find-WindowsStudioRelease $repo $globs
        $rel = $found.release
        $asset = $found.asset
        if ($found.latest_tag -and $found.latest_tag -ne [string]$rel.tag_name) {
            Write-Info ("The newest release {0} is macOS only; installing {1}, the newest release with a Windows installer." -f $found.latest_tag, $rel.tag_name)
        }
    }

    # Write the tag we actually resolved back into the manifest. With
    # version='latest' (or a fallback) the receipt and the idempotent-skip compare
    # would otherwise keep seeing the literal string 'latest' and reinstall on every run.
    if ($rel.tag_name) { $manifest.studio.version = ($rel.tag_name -replace '^v', '') }
    return $asset
}

# Is the Studio APP actually on this machine? Presence only - never the receipt.
#
# receipt.json is a marker WE wrote; it is not synchronized with the app. Once
# `studio` is recorded it keeps reading "installed" after the user uninstalls,
# so a re-bootstrap skipped step 6 and the doctor still printed ALL CHECKS
# PASSED on a machine with no app and no Start-menu entry (#514). Every other
# doctor check looks at the artifact - tools run --version, the POSIX shell is
# Test-Path'd, git config is read back, the SDK seed goes through Get-SeededSdk.
# The Studio check was the last one resting on a marker, which is the same shape
# of defect as #476.
#
# Presence, not version, on purpose: the uninstall entry records the Inno
# installer's version (1.116.x), while the manifest and the receipt speak the
# product version (0.1.x). Those are two different numbering schemes for the
# same release, so the registry cannot answer "which version". It can only
# answer "is anything here", which is exactly the question the receipt cannot
# be trusted on. The receipt keeps owning the version claim.
function Test-StudioInstalled {
    $uninstallRoots = @(
        'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
        'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
        'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
    )
    # Most uninstall keys carry a DisplayName; plenty do not (patch and
    # component keys). Under `Set-StrictMode -Version Latest` reading the
    # missing property throws PropertyNotFoundStrict and takes the whole doctor
    # down, so probe the property rather than dereferencing it.
    $entries = @(Get-ItemProperty $uninstallRoots -ErrorAction SilentlyContinue |
        Where-Object {
            $prop = $_.PSObject.Properties['DisplayName']
            $prop -and $prop.Value -and ([string]$prop.Value) -like 'HypeProof Studio*'
        })
    if ($entries.Count -gt 0) { return $true }

    # Fallback: a per-user install whose uninstall entry was removed by hand.
    # Both scopes, because /VERYSILENT UserSetup lands in LOCALAPPDATA while an
    # admin-scope setup lands in Program Files.
    foreach ($root in @($env:LOCALAPPDATA, $env:ProgramFiles, ${env:ProgramFiles(x86)})) {
        if (-not $root) { continue }
        foreach ($rel in @('Programs\HypeProof Studio\HypeProof Studio.exe',
                           'HypeProof Studio\HypeProof Studio.exe')) {
            if (Test-Path -LiteralPath (Join-Path $root $rel)) { return $true }
        }
    }
    return $false
}

# The native SDK binary version the installed Studio app loads. The build vendors the
# Agent SDK package into the bundled extension (scripts/inject-builtin-extensions.sh);
# its optionalDependencies name the native package for each platform with the exact
# version. $null when no app is installed or the file is missing.
function Get-AppSdkVersion {
    $rel = 'resources\app\extensions\hypeproof-chat\dist\vendor\node_modules\@anthropic-ai\claude-agent-sdk\package.json'
    foreach ($root in @($env:LOCALAPPDATA, $env:ProgramFiles, ${env:ProgramFiles(x86)})) {
        if (-not $root) { continue }
        foreach ($dir in @('Programs\HypeProof Studio', 'HypeProof Studio')) {
            $pkg = Join-Path (Join-Path $root $dir) $rel
            if (-not (Test-Path -LiteralPath $pkg)) { continue }
            $m = [regex]::Match([IO.File]::ReadAllText($pkg), '"@anthropic-ai/claude-agent-sdk-win32-x64"\s*:\s*"([0-9][0-9A-Za-z.-]*)"')
            if ($m.Success) { return $m.Groups[1].Value }
        }
    }
    return $null
}

function Install-Studio {
    param($manifest, $receipt)
    # Resolve BEFORE the idempotent-skip compare: with version='latest' there is
    # nothing meaningful to compare against until the tag is known.
    try {
        $asset = Resolve-StudioAsset $manifest
    } catch {
        Write-Err2 "Studio asset resolution failed: $($_.Exception.Message)"
        return $false
    }
    # Skip only when the receipt's claim is corroborated by an app that is
    # actually here. A stale receipt must cause a reinstall, not a skip.
    if ($receipt.studio -eq $manifest.studio.version) {
        if (Test-StudioInstalled) {
            Write-Ok "Studio $($manifest.studio.version) already installed (idempotent skip)."
            return $true
        }
        Write-Warn2 "Receipt records Studio $($manifest.studio.version) but the app is not on this machine - reinstalling."
    }
    New-Item -ItemType Directory -Force -Path $script:TempRoot | Out-Null
    $exe = Join-Path $script:TempRoot $asset.name
    Write-Info "Downloading $($asset.name) ..."
    if ($asset.name -notmatch '^[A-Za-z0-9._-]+$') { throw 'Invalid asset name' }
    if ($asset.digest -notmatch '^sha256:[a-fA-F0-9]{64}$') { throw 'Missing release SHA-256' }
    if ($script:KitDir) {
        # Class kit: copy the installer out of the kit folder. The SHA-256 check
        # below then compares the copied bytes with the kit's SHA256SUMS, where
        # the member path compares the download with the release API digest.
        Copy-Item -LiteralPath (Join-Path $script:KitDir $asset.name) -Destination $exe -Force
    } else {
        & gh release download "v$($manifest.studio.version)" --repo 'hypeproof/hypeproof-studio-releases' --pattern $asset.name --dir $script:TempRoot --clobber
        if ($LASTEXITCODE -ne 0) { throw 'Private release download failed' }
    }
    if ((Get-FileHash $exe -Algorithm SHA256).Hash -ne ($asset.digest -replace '^sha256:', '')) { throw 'Release SHA-256 mismatch' }

    # Unblock the download (bypass the MOTW/SmartScreen prompt for our own signed setup).
    try { Unblock-File -LiteralPath $exe } catch { }

    Write-Info 'Running Studio UserSetup (per-user, silent, no admin) ...'
    # Inno Setup silent flags used by VSCodium-family UserSetup installers.
    $p = Start-Process -FilePath $exe -ArgumentList @(
        '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART',
        '/MERGETASKS=!runcode'
    ) -Wait -PassThru
    # A failed setup must not be reported as installed: the receipt would claim
    # a version that is not on the machine.
    if ($p.ExitCode -ne 0) { throw "Studio setup exited with code $($p.ExitCode)" }
    $receipt.studio = $manifest.studio.version
    Write-Ok "Studio $($manifest.studio.version) installed."
    return $true
}

# ----------------------------------------------------------------------------
# 11. Seed the native SDK binary (claude.exe) - NOW automated for win32
# ----------------------------------------------------------------------------
# Locate the canonical SDK seed produced by seed-sdk-binary.ps1:
#   %APPDATA%\HypeProof-Studio\sdk\<version>\claude.exe(+ .verified.json)
# Returns @{ version; bin; marker; size } for the newest trusted marker, or $null.
# The trust test mirrors the runtime's isSeededBinaryTrusted: marker.sdkVersion
# present, marker.size == on-disk size, and size >= the SDK binary floor.
function Get-SeededSdk {
    $sdkRoot = Join-Path $script:HpsHome 'sdk'
    if (-not (Test-Path $sdkRoot)) { return $null }
    $minBytes = 150 * 1024 * 1024   # SDK_BINARY_MIN_BYTES, matches seed-sdk-binary.ps1
    $markers = Get-ChildItem -Path $sdkRoot -Recurse -Filter 'claude.exe.verified.json' -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending
    foreach ($mk in $markers) {
        $bin = $mk.FullName -replace '\.verified\.json$', ''
        if (-not (Test-Path -LiteralPath $bin)) { continue }
        try { $j = Get-Content -Raw -LiteralPath $mk.FullName | ConvertFrom-Json } catch { continue }
        $size = (Get-Item -LiteralPath $bin).Length
        if ($j.sdkVersion -and ([int64]$j.size -eq $size) -and ($size -ge $minBytes)) {
            return [ordered]@{ version = $j.sdkVersion; bin = $bin; marker = $mk.FullName; size = $size }
        }
    }
    return $null
}

function Seed-Sdk {
    param($manifest, $receipt)
    # Delegate to the canonical scripts/seed-sdk-binary.ps1. That script is the
    # single source of truth for the platform package, the pinned SDK version and
    # sha512 table, and the runtime-trusted marker schema. An earlier inline copy
    # here drifted (wrong package/version, and a marker schema the Studio runtime
    # would NOT trust), so we always defer to the canonical seeder instead.

    # Already seeded + trusted from a prior run -> idempotent skip.
    $existing = Get-SeededSdk
    if ($existing) {
        $receipt.sdk = $existing.version
        Write-Ok "SDK $($existing.version) already seeded + verified (idempotent skip)."
        return $true
    }

    $seedName = $manifest.sdk.seed_script

    # 1) Local sibling (repo checkout, or install.ps1 fetched with -OutFile).
    $seedScript = $null
    if ($PSScriptRoot) {
        $sib = Join-Path $PSScriptRoot $seedName
        if (Test-Path $sib) { $seedScript = $sib }
    }
    # Class kit: always the kit's seeder, checked against the kit's SHA256SUMS
    # first. This replaces whatever the sibling lookup found (when the kit's own
    # install.ps1 runs, that sibling is the same file, but not yet verified).
    if ($script:KitDir) { $seedScript = Get-KitFile $seedName }
    # 2) Bootstrap path (irm | iex): fetch the seeder from the scripts raw base.
    #    NOT derived from $ManifestUrl - the manifest and the seeders do not live
    #    in the same tree, and deriving it produced a 404. The seeder self-verifies
    #    the tarball sha512 against its own pinned table (fail-closed), so no extra
    #    integrity step is needed here.
    if (-not $seedScript) {
        $base = $ScriptsBaseUrl.TrimEnd('/') + '/'
        $seedUrl = $base + $seedName
        New-Item -ItemType Directory -Force -Path $script:TempRoot | Out-Null
        $seedScript = Join-Path $script:TempRoot $seedName
        try {
            Get-PrivateSourceText $seedUrl | Out-File -FilePath $seedScript -Encoding utf8
        } catch {
            Write-Err2 "Could not fetch $seedName from $seedUrl : $($_.Exception.Message)"
            return $false
        }
    }

    Write-Info "Seeding native SDK binary via $seedName (canonical) ..."
    $psExe = try { (Get-Process -Id $PID).Path } catch { $null }
    if (-not $psExe) { $psExe = 'powershell' }
    # Out-Host: the seeder's progress belongs on screen (the download takes
    # minutes) and must not become part of this function's return value.
    # Seed the SDK version the installed app loads, not the seeder's own pin: the
    # seeder can come from main, which may pin a newer SDK than the latest release
    # (after #1634 main pinned 0.3.299 while v0.1.56 loads 0.3.207), and a seeded
    # binary of another version is never found. A non-pinned version's integrity
    # comes from the npm registry.
    $seedArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $seedScript)
    $sdkVersion = Get-AppSdkVersion
    if ($sdkVersion) {
        Write-Info "SDK version the installed app loads: $sdkVersion"
        $seedArgs += @('-Version', $sdkVersion)
    }
    & $psExe @seedArgs | Out-Host
    if ($LASTEXITCODE -ne 0) {
        Write-Err2 "seed-sdk-binary.ps1 failed (exit $LASTEXITCODE)."
        return $false
    }

    # Read back the canonical marker so the receipt/doctor track the real version.
    $seeded = Get-SeededSdk
    if ($seeded) {
        $receipt.sdk = $seeded.version
        Write-Ok "SDK $($seeded.version) seeded + verified (canonical marker)."
        return $true
    }
    Write-Warn2 'Seed script reported success but no trusted marker was found.'
    return $false
}

# ----------------------------------------------------------------------------
# 12. Fail-closed doctor: re-verify the exact same manifest
# ----------------------------------------------------------------------------
function Invoke-Doctor {
    param($manifest, $receipt)
    Write-Head '마지막 점검 (doctor)' 'Last check (doctor)'
    Update-ProcessPath
    $fail = @()
    $missingOptional = @()

    foreach ($tool in $manifest.tools) {
        $ver = Get-ToolVersion $tool
        if (-not $ver) {
            if ($tool.required) { $fail += "$($tool.id): NOT FOUND ($($tool.cmd) missing)" }
            else { $missingOptional += $tool.id; Write-Warn2 "$($tool.id): not found (optional)" }
            continue
        }
        if (-not (Test-VersionAtLeast $ver $tool.min)) {
            $line = (($ver -split "`n")[0]).Trim()
            # An old optional tool is reported like a missing one: the app and the
            # coach do not depend on it, so it must not fail the whole install.
            if ($tool.required) { $fail += "$($tool.id): $line below min $($tool.min)" }
            else { $missingOptional += "$($tool.id) (older than $($tool.min))"; Write-Warn2 "$($tool.id): $line below min $($tool.min) (optional)" }
            continue
        }
        Write-Ok ("{0}: {1}" -f $tool.id, (($ver -split "`n")[0]).Trim())
    }

    # POSIX shell must exist: Git Bash in any scope, or WSL with a distro. The
    # inbox wsl.exe stub alone is not a shell (PRA-12).
    $gitBash = Find-GitBash
    if ($gitBash) {
        Write-Ok "POSIX shell: Git Bash ($gitBash)"
    } elseif (Test-WslDistro) {
        Write-Ok 'POSIX shell: WSL distro'
    } elseif ($script:KitDir) {
        Write-Warn2 'POSIX shell: not found (optional for a class)'
    } else {
        $fail += 'POSIX shell: no Git Bash and no WSL distro (wsl.exe without a distro is not a shell)'
    }

    # git config.
    if (Test-Command 'git') {
        $ac = (& git config --global --get core.autocrlf) 2>$null
        $lp = (& git config --global --get core.longpaths) 2>$null
        if ($ac -ne 'false')  { $fail += "git core.autocrlf is '$ac' (want false)" } else { Write-Ok 'git core.autocrlf=false' }
        if ($lp -ne 'true')   { $fail += "git core.longpaths is '$lp' (want true)" } else { Write-Ok 'git core.longpaths=true' }
    }

    if ($SkipStudio) {
        # deps-only pass: the Studio APP is the caller's concern - the coach runs
        # this from inside a running Studio that click-install already provided.
        # The SDK seed is NOT skipped with it (see below).
        Write-Info 'Studio app check skipped (HPS_SKIP_STUDIO=1 - deps-only pass)'
    } else {
        # Studio app: the machine is the authority, the receipt is only the
        # version claim. Reporting "installed" off the marker alone is what let
        # a machine with no app at all reach ALL CHECKS PASSED (#514).
        if (-not (Test-StudioInstalled)) {
            if ($receipt.studio -eq $manifest.studio.version) {
                $fail += "Studio: receipt records $($manifest.studio.version) but no install is present on this machine"
            } else {
                $fail += "Studio $($manifest.studio.version): not installed"
            }
        } elseif ($receipt.studio -eq $manifest.studio.version) {
            Write-Ok "Studio $($manifest.studio.version): installed"
        } else {
            # Present, but not the version this manifest pins. Not a hard
            # failure - the app runs - but the participant is on an old build
            # and the in-app updater is the thing that should have moved them.
            Write-Warn2 "Studio: installed, but the receipt does not record $($manifest.studio.version) (receipt: $(if ($receipt.studio) { $receipt.studio } else { 'none' }))"
        }
    }

    # SDK seed + verification marker (canonical seed-sdk-binary.ps1 convention:
    # sdk\<version>\claude.exe + claude.exe.verified.json, trusted via marker).
    #
    # Checked in BOTH passes on purpose. This used to sit inside the else-branch,
    # resting on "click-install already provided a Studio that self-seeds its
    # SDK" - a premise nothing implements: the native claude.exe is deliberately
    # excluded from the app bundle (verify-branding.sh fails the build if it
    # leaks in). The in-app on-demand seeder (sdkSeedFetch.ts, REQ-M46) runs only
    # when it is switched on for the seat and the learner confirms it, so it is
    # not a reason to skip this check either. So a participant who
    # installed via the .exe and then ran the coach's "환경 세팅 점검"
    # (workshop-setup skill -> HPS_SKIP_STUDIO=1) got "doctor: ALL CHECKS PASSED"
    # on a machine with no claude.exe. Studio then fell back to the proxy coach
    # - no file/shell tools, an 8-iteration browser-loop cap instead of 60 SDK
    # turns - silently (#476). Nobody in the room could tell.
    $seeded = Get-SeededSdk
    if ($seeded) {
        Write-Ok "SDK $($seeded.version): seeded + verified"
    } else {
        $fail += 'SDK: missing seed or untrusted claude.exe.verified.json marker'
    }

    Write-Host ''
    if ($fail.Count -eq 0) {
        # 빠진 optional 을 조용히 삼키지 않는다. "ALL CHECKS PASSED" 만 찍으면
        # 없는 도구를 있는 것처럼 읽게 되고, 그건 이 설치기가 이미 한 번 저지른
        # 실패다(#476 — 앱도 SDK 도 없는 기기가 초록을 받았다). 필수는 다 됐다는
        # 것과 전부 깔렸다는 것은 다른 말이고, 화면에서도 달라야 한다.
        if ($missingOptional.Count -gt 0) {
            Write-Host ((Select-Text '==> 점검(doctor): 필수 항목 통과 (없는 선택 도구: {0})' '==> Check (doctor): everything required passed (optional tools missing: {0})') -f ($missingOptional -join ', ')) -ForegroundColor Green
            Write-Info '수업 진행에는 문제가 없습니다 - 위 도구는 학생 트랙에서 쓰이지 않습니다.' 'This is fine for a class: learners do not use the tools above.'
            Write-Info '나중에 필요해지면 이 설치기를 다시 돌리면 됩니다(멱등).' 'If you need them later, run this installer again.'
        } else {
            Write-Host (Select-Text '==> 점검(doctor): 모든 항목 통과' '==> Check (doctor): everything passed') -ForegroundColor Green
        }
        return 0
    }
    Write-Host (Select-Text '==> 점검(doctor): 해결되지 않은 항목이 있습니다' '==> Check (doctor): something is still not right') -ForegroundColor Red
    foreach ($f in $fail) { Write-Err2 $f }
    Write-Host ''
    Write-Host (Select-Text '    해결 방법:' '    What to do:') -ForegroundColor Yellow
    Write-Host (Select-Text '      - 새 터미널을 열어 방금 설치한 도구가 PATH에 잡히게 한 뒤 다시 실행하세요.' '      - Open a new terminal, so that the tools just installed are found, and run this again.') -ForegroundColor Yellow
    Write-Host (Select-Text '      - 이 설치기는 다시 실행해도 안전합니다(끝난 단계는 건너뜁니다): irm .../install.ps1 | iex' '      - Running this installer again is safe (it skips what is done): irm .../install.ps1 | iex') -ForegroundColor Yellow
    Write-Host (Select-Text '      - gh 오류라면 `gh auth login` 을 실행하세요.' '      - If the error is about gh, run `gh auth login`.') -ForegroundColor Yellow
    return 1
}

# ----------------------------------------------------------------------------
# 13. Main
# ----------------------------------------------------------------------------
function Main {
    Write-Host ''
    Write-Host (Select-Text 'HypeProof 설치 (Windows, install.ps1)' 'Installing HypeProof (Windows, install.ps1)') -ForegroundColor Magenta
    Write-Host '=========================================' -ForegroundColor Magenta

    $arch = Get-Arch
    $receipt = Read-Receipt
    $receipt.arch = $arch
    $manifest = $EMBEDDED_MANIFEST

    Write-Head '이 컴퓨터 확인' 'Checking this computer'
    Write-Info ("OS   : Windows {0}" -f [Environment]::OSVersion.Version)
    Write-Info ("Arch : {0}" -f $arch)
    Write-Info ("PS   : {0}" -f $PSVersionTable.PSVersion)
    Write-Info ("Mode : {0}" -f ($(if ($NonInteractive) {'non-interactive'} else {'interactive'})))
    Write-Info ("Home : {0}" -f $script:HpsHome)
    if ($arch -notin @('x64','arm64')) {
        Write-Warn2 "Arch '$arch' is unusual; win32-x64 assets will be used (may run under emulation on arm64)."
    }

    if ($script:KitDir) {
        # Class kit: the kit pins the Studio version. The remote manifest is read
        # for nothing else, so it is not fetched (it would need a GitHub login).
        Write-Head '수업 키트 확인' 'Checking the class kit'
        Use-ClassKit $manifest
        # The coach answers, builds and shows pages without Git (its own programs do not need it); only skills with bash scripts do.
        foreach ($tool in $manifest.tools) { if ($tool.id -eq 'git') { $tool.required = $false } }
    } else {
        Sync-ManifestVersions $manifest $ManifestUrl
    }

    if ($DoctorOnly) {
        $script:ExitCode = Invoke-Doctor $manifest $receipt
        Write-Receipt $receipt
        return
    }

    Write-Head '설치 도구 준비 (winget)' 'Preparing the install tool (winget)'
    $script:HasWinget = Ensure-Winget
    if (-not $script:HasWinget) {
        # winget only brings missing tools. A computer that has every required one can go on.
        $missing = @(Get-MissingRequiredTools $manifest)
        $git = $manifest.tools | Where-Object { $_.id -eq 'git' } | Select-Object -First 1
        if ($missing -contains 'git' -and (Install-GitDirect $git.min $receipt)) { $missing = @(Get-MissingRequiredTools $manifest) }
        if ($missing.Count) {
            Write-Err2 ((Select-Text 'winget 없이는 계속할 수 없습니다. 없는 도구: {0}' 'This cannot go on without winget. Missing tools: {0}') -f ($missing -join ', '))
            $script:ExitCode = 2
            return
        }
        Write-Warn2 '꼭 필요한 도구는 이미 있어서 winget 없이 계속합니다.' 'The tools that are needed are already here, so this goes on without winget.'
    }

    Write-Head '필요한 도구 확인과 설치' 'Checking and installing the tools it needs'
    $anyRequiredFailed = $false
    foreach ($tool in $manifest.tools) {
        $ok = Ensure-Tool $tool $receipt
        if (-not $ok -and $tool.required) { $anyRequiredFailed = $true }
    }

    Write-Head '명령 실행 환경 준비 (Git Bash)' 'Preparing the command shell (Git Bash)'
    Ensure-PosixShell $receipt | Out-Null

    Write-Head 'git 설정 (줄바꿈, 긴 경로)' 'Setting up git (line endings, long paths)'
    Configure-Git

    if ($SkipStudio) {
        Write-Head 'HypeProof Studio 앱 설치' 'Installing the HypeProof Studio app'
        Write-Warn2 'HPS_SKIP_STUDIO=1 - skipping the Studio app install (deps only)'
    } else {
        Write-Head 'HypeProof Studio 앱 설치' 'Installing the HypeProof Studio app'
        try { Install-Studio $manifest $receipt | Out-Null }
        catch { Write-Err2 "Studio install error: $($_.Exception.Message)" }
    }

    # The SDK seed runs in BOTH passes. HPS_SKIP_STUDIO means "the app is already
    # here" - it does NOT mean the native claude.exe is: a click-installed
    # (.exe) Studio ships without it, on purpose (verify-branding.sh fails the
    # build if the native package leaks into the bundle) and nothing seeds it
    # afterwards. Bundling the seed into the skip made the coach's own
    # "환경 세팅 점검" (workshop-setup skill, which runs this with
    # HPS_SKIP_STUDIO=1) the one path that could never fix the one thing those
    # participants were missing. Seed-Sdk is idempotent - an already-seeded
    # machine short-circuits on the trusted marker, so re-running stays cheap
    # and safe, which is what the skill promises participants.
    Write-Head '코치 도구(SDK) 준비' "Preparing the coach's tools (SDK)"
    try { Seed-Sdk $manifest $receipt | Out-Null }
    catch { Write-Err2 "SDK seed error: $($_.Exception.Message)" }

    Write-Receipt $receipt
    Write-Ok "Receipt written: $script:ReceiptPath"

    # Fail-closed verify pass.
    $script:ExitCode = Invoke-Doctor $manifest $receipt

    Write-Host ''
    if ($script:ExitCode -eq 0) {
        Write-Host (Select-Text 'HypeProof 준비가 끝났습니다. 시작 메뉴에서 "HypeProof Studio"를 여세요.' 'HypeProof is ready. Open "HypeProof Studio" from the Start menu.') -ForegroundColor Green
    } else {
        Write-Host (Select-Text '설치가 끝나지 않았습니다. 위 점검 결과를 확인하고 새 터미널을 열어 다시 실행하세요.' 'The installation is not finished. Read the check above, open a new terminal and run this again.') -ForegroundColor Red
    }
}

try {
    Main
} catch {
    Write-Err2 "Fatal: $($_.Exception.Message)"
    Write-Host $_.ScriptStackTrace -ForegroundColor DarkGray
    $script:ExitCode = 1
} finally {
    # Also after an early stop, or downloads pile up with every try.
    try { if (Test-Path $script:TempRoot) { Remove-Item -Recurse -Force $script:TempRoot -ErrorAction SilentlyContinue } } catch { }
}

# See $script:OwnsProcess above: `exit` here would close the participant's
# window when this ran through `irm | iex`, hiding the output above it.
$global:LASTEXITCODE = $script:ExitCode
if ($script:OwnsProcess) { exit $script:ExitCode }

