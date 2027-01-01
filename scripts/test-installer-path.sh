#!/usr/bin/env bash
# 회귀 TC — install.ps1 의 Update-ProcessPath 가 **PATH 를 잃지 않는가**.
#
# 왜 이게 필요한가 (2026-08-21, 기업 고객 헬프데스크 실기기 13대 중 6대):
#   Update-ProcessPath 가 $env:Path 를 레지스트리 Machine+User 로 **덮어썼다**.
#   레지스트리는 "방금 설치된 것"의 권위이지 살아있는 프로세스 PATH 의 상위집합이
#   아니다. 갓 이미징한 Windows 프로필은 User PATH 가 비어 있을 수 있고, 그때
#   프로세스가 물려받은 %LOCALAPPDATA%\Microsoft\WindowsApps 가 통째로 날아간다.
#   그 폴더에 winget 의 앱 실행 별칭 스텁이 있다 — 즉 이 한 줄이 winget 을 지웠다.
#
#   Ensure-Tool 은 도구를 설치할 때마다 이 함수를 부른다. 그래서 피해가 **첫 번째
#   도구 직후**에 떨어진다: git(매니페스트 1번)은 깔리고, 그 뒤 gh·node·python·jq
#   가 전부 "NOT FOUND". 현장 로그가 정확히 그 모양이었고, 무작위가 아니라 늘
#   같은 네 개였다.
#
#   현장은 이것을 "winget 패키지 4개가 깨졌다"로 읽었다. 실제로는 PATH 항목 하나가
#   사라진 것이고, 그게 네 번 잘못된 어휘로 보고된 것이다.
#
# 대조군을 둘 다 돌린다 (rules/verification.md §2):
#   음성 — 옛 구현이 WindowsApps 를 **잃어야** 한다. 안 잃으면 진단이 틀린 것이고
#          이 TC 는 아무것도 지키지 못한다
#   양성 — 현재 구현이 WindowsApps 를 **지켜야** 한다
#
# macOS/Linux 의 pwsh 는 'Machine'/'User' 타겟에 $null 을 돌려준다. 그게 마침
# "User PATH 가 비어 있는 신선한 프로필"과 같은 모양이라, Windows 기기 없이
# 실물 조건을 재현할 수 있다. 실제 설치는 하지 않는다(네트워크·디스크 0).

set -euo pipefail
cd "$(dirname "$0")/.."

if ! command -v pwsh >/dev/null 2>&1; then
    echo "SKIP: pwsh 없음 (brew install powershell)"
    exit 0
fi

SCRIPT=scripts/install.ps1
[ -f "$SCRIPT" ] || { echo "FAIL: $SCRIPT 없음"; exit 1; }

# 임시 파일을 리포 안에 만든다. Git Bash for Windows 에서 `mktemp -t` 는 bash 식
# 경로를 돌려주고 pwsh 는 그것을 작업 디렉토리로 오해해 경고를 뱉는다. 상대 경로로
# 두면 bash 와 pwsh 가 같은 것을 가리킨다.
TMP=.hps-pathtest.ps1
trap 'rm -f "$TMP"' EXIT

cat > "$TMP" <<'PS1'
param([string]$ScriptPath)

$WINAPPS = 'C:\Users\SKBP\AppData\Local\Microsoft\WindowsApps'
$env:LOCALAPPDATA = 'C:\Users\SKBP\AppData\Local'
$env:Path = "C:\Windows;$WINAPPS"

# 2026-07-29 ~ 2026-08-21 사이 실제로 배포됐던 구현. 음성 대조군이다.
function Update-ProcessPath-OLD {
    $m = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $u = [Environment]::GetEnvironmentVariable('Path', 'User')
    $env:Path = (($m, $u) -join ';')
}

# 현재 구현은 파일에서 그대로 읽어와 정의한다 — 복붙 사본이 드리프트하면
# TC 가 실물이 아니라 자기 사본을 검사하게 된다.
$src = Get-Content $ScriptPath -Raw
$match = [regex]::Match($src, '(?ms)^function Update-ProcessPath \{.*?^\}')
if (-not $match.Success) {
    Write-Host 'FAIL: install.ps1 에서 Update-ProcessPath 를 못 찾았다 (이름이 바뀌었나?)'
    exit 1
}
Invoke-Expression $match.Value

$before = $env:Path
Update-ProcessPath-OLD
$old = $env:Path
$env:Path = $before
Update-ProcessPath
$new = $env:Path

$oldHas = (($old -split ';') -contains $WINAPPS)
$newHas = (($new -split ';') -contains $WINAPPS)

Write-Host ("  OLD -> '{0}'" -f $old)
Write-Host ("        WindowsApps 보존: {0}" -f $oldHas)
Write-Host ("  NEW -> '{0}'" -f $new)
Write-Host ("        WindowsApps 보존: {0}" -f $newHas)
Write-Host ''

if ($oldHas) {
    Write-Host 'FAIL (음성 대조군): 옛 구현이 버그를 재현하지 않는다.'
    Write-Host '  진단이 틀렸거나 재현 조건이 어긋났다. 이 TC 는 지금 아무것도 못 지킨다.'
    exit 1
}
if (-not $newHas) {
    Write-Host 'FAIL (양성 대조군): 현재 구현이 WindowsApps 를 잃는다.'
    Write-Host '  winget 이 PATH 에서 사라져 첫 도구 이후 전부 NOT FOUND 가 된다 (#664 현장 결함).'
    exit 1
}

# 프로세스가 원래 갖고 있던 것도 잃지 않아야 한다.
if (($new -split ';') -notcontains 'C:\Windows') {
    Write-Host 'FAIL: 레지스트리에 없는 기존 PATH 항목(C:\Windows)이 사라졌다.'
    exit 1
}

Write-Host 'PASS: 옛 구현은 winget 을 잃고, 현재 구현은 지킨다.'
PS1

# --- a Windows user whose folder has a Korean name --------------------------------------------------
# tar.exe reads arguments in the system code page: on an English Windows a full path below
# C:\Users\<Korean name> reaches it as question marks. Runs the real seeder below such a folder with a
# small archive (only its size floor, pinned checksum and tar are replaced), then three bad archives.
SEED_TEST=.hps-seedtest.ps1
trap 'rm -f "$TMP" "$SEED_TEST"' EXIT
cat > "$SEED_TEST" <<'PS1'
param([string]$SeedPath)
$ErrorActionPreference = 'Stop'; $PSNativeCommandUseErrorActionPreference = $false
$windows = $env:OS -eq 'Windows_NT'
$tar = if ($windows) { Join-Path $env:SystemRoot 'System32\tar.exe' } else { (Get-Command tar -CommandType Application | Select-Object -First 1).Source }
$root = Join-Path (Get-Location).Path ('.hps-seed-' + [guid]::NewGuid())
$korean = Join-Path $root (-join ([char]0xAE40, [char]0xBBFC, [char]0xC218))
function Check($ok, $what) { if (-not $ok) { Write-Host "FAIL: $what"; exit 1 } }
try {
    New-Item -ItemType Directory -Path "$root/src/package", "$korean/temp", "$korean/old" | Out-Null
    'bytes' | Set-Content "$root/src/package/claude.exe"
    Push-Location "$root/src"; & $tar -czf kit.tgz package; Pop-Location
    $kit = "$korean/kit.tgz"; Copy-Item "$root/src/kit.tgz" $kit

    $text = Get-Content -Raw -LiteralPath $SeedPath
    foreach ($swap in @('$minBytes = 150 * 1024 * 1024', '$minBytes = 1'), @('$expectedSha = $PinnedSha512[$Platform]', '$expectedSha = $env:HPS_TEST_SHA'),
        @('$sysTar = Join-Path $env:SystemRoot "System32\tar.exe"', '$sysTar = $env:HPS_TEST_TAR'),
        @('$ErrorActionPreference = "Stop"', '$ErrorActionPreference = "Stop"; if ($env:HPS_TEST_SPOIL) { function Copy-Item { param($LiteralPath, $Destination) "other" | Set-Content -LiteralPath $Destination } }')) {
        Check (($text.Split([string[]]@($swap[0]), 'None').Count - 1) -eq 1) "the seeder no longer has exactly one: $($swap[0])"
        $text = $text.Replace($swap[0], $swap[1])
    }
    [IO.File]::WriteAllText("$root/seed.ps1", $text, (New-Object Text.UTF8Encoding($true)))
    # A tar that unpacks and then reports an error, like one that ran out of disk.
    if ($windows) { $badTar = "$root\bad-tar.cmd"; "@`"$tar`" %*`r`n@exit /b 1" | Set-Content $badTar }
    else { $badTar = "$root/bad-tar"; "#!/bin/sh`n'$tar' `"`$@`"`nexit 1" | Set-Content $badTar; & chmod +x $badTar }
    $sha = [Security.Cryptography.SHA512]::Create()
    $sri = 'sha512-' + [Convert]::ToBase64String($sha.ComputeHash([IO.File]::ReadAllBytes($kit)))

    $shell = if ($windows) { 'powershell' } else { 'pwsh' }
    $n = 0
    foreach ($case in @('a good archive', $sri, $tar, '', $true), @('an archive with another checksum', 'sha512-AAAA', $tar, '', $false),
        @('a tar that reports an error', $sri, $badTar, '', $false), @('a copy that differs from the original', $sri, $tar, '1', $false)) {
        $n++; $env:APPDATA = "$korean/data$n"; $env:TEMP = "$korean/temp"; $env:HPS_TEST_SHA = $case[1]; $env:HPS_TEST_TAR = $case[2]; $env:HPS_TEST_SPOIL = $case[3]
        New-Item -ItemType Directory -Path $env:APPDATA | Out-Null
        $said = & $shell -NoProfile -ExecutionPolicy Bypass -File "$root/seed.ps1" -Tarball $kit -Platform win32-x64 2>&1 | Out-String
        $code = $LASTEXITCODE
        $files = @(Get-ChildItem -Recurse -File $env:APPDATA | ForEach-Object { $_.Name } | Sort-Object)
        if ($case[4]) { Check ($code -eq 0 -and ($files -join ',') -eq 'claude.exe,claude.exe.verified.json') "$($case[0]): exit $code, files '$($files -join ',')'`n$said" }
        else { Check ($code -ne 0 -and $files.Count -eq 0) "$($case[0]) was accepted: exit $code, files '$($files -join ',')'`n$said" }
        Check (@(Get-ChildItem "$korean/temp").Count -eq 0) "$($case[0]): temporary files stay behind"
    }
    if ($windows) {
        & $tar -xzf "$korean\kit.tgz" -C "$korean\old" 'package/claude.exe' 2>$null
        Write-Host ("  a full Korean path given to tar.exe on this machine: {0}" -f $(if (Test-Path "$korean/old/package/claude.exe") { 'works, so this machine does not show the old fault' } else { 'fails, as reported' }))
    }
} finally { Remove-Item -Recurse -Force $root -ErrorAction SilentlyContinue }
Write-Host 'PASS: the coach program unpacks below a Korean user name; bad archives leave nothing behind'
exit 0
PS1
pwsh -NoProfile -File "$SEED_TEST" -SeedPath scripts/seed-sdk-binary.ps1

# --- winget 소스 고정 ------------------------------------------------------
# 기업망 TLS 검사에서 msstore 소스의 인증서 검증이 깨지면, 소스를 안 고른 winget
# 은 그 소스 하나 때문에 명령 전체를 실패로 끝낸다(0x8a15005e). 기업 고객
# 2026-08-21 현장이 이것이었다. install 경로 **둘 다**(user scope, machine scope
# 재시도) 소스가 고정돼 있어야 한다 -- 재시도에서 빠뜨리면 반만 고친 것이 된다.
installs=$(grep -c "^\s*'install', '--id'\|& winget install --id" "$SCRIPT")
pinned=$(grep -c "'--source', 'winget'\|--source winget" "$SCRIPT")
if [ "$pinned" -lt "$installs" ]; then
    echo "FAIL: winget install 경로 ${installs}개 중 ${pinned}개만 --source 가 고정됐다"
    exit 1
fi
echo "PASS: winget install 경로 ${installs}개 전부 --source winget 고정"

# --- 하드 요구 집합 --------------------------------------------------------
# required=$true 는 "제품이 이것 없이 돌지 않는가" 만 뜻한다. 여기에 과하게
# 표시하면 fail-closed doctor 가 멀쩡한 기기를 설치 실패로 만든다(같은 현장).
for t in gh node python jq; do
    if grep -qE "id='$t';.*required=\\\$true" "$SCRIPT"; then
        echo "FAIL: '$t' 가 하드 요구로 표시됐다."
        echo "  아동 트랙은 코치에게 셸을 주지 않아(execute_shell:false) 이 도구가 호출될 경로가 없다."
        echo "  정말 필요해졌다면 프로필 쪽 근거를 먼저 확인하고 이 TC 를 같이 고쳐라."
        exit 1
    fi
done
for t in git curl; do
    if ! grep -qE "id='$t';.*required=\\\$true" "$SCRIPT"; then
        echo "FAIL: '$t' 는 하드 요구여야 한다 (git 은 Git Bash = POSIX shell 을 같이 깐다)."
        exit 1
    fi
done
echo "PASS: 하드 요구 = git·curl, 나머지는 optional"
echo ''

echo "test-installer-path: Update-ProcessPath 대조군"
pwsh -NoProfile -File "$TMP" -ScriptPath "$SCRIPT"

# 문법 게이트 — 이 파일은 전 참가자가 실행한다. 파싱이 깨지면 설치가 전멸한다.
#
# 경로는 **pwsh 가 직접 해석하게** 한다. bash 쪽에서 "$PWD/$SCRIPT" 로 조립하면
# Git Bash for Windows 의 $PWD 가 `/d/a/...` 라 `D:\d\a\...` 가 되어 파일을 못 찾는다
# (2026-08-21 CI 에서 실제로 이렇게 죽었다 — 계측기 결함이지 제품 결함이 아니었다).
cat > "$TMP" <<'PS1'
param([string]$ScriptPath)
$full = (Resolve-Path -LiteralPath $ScriptPath).Path
$errs = $null
[System.Management.Automation.Language.Parser]::ParseFile($full, [ref]$null, [ref]$errs) | Out-Null
if ($errs -and $errs.Count) {
    Write-Host "FAIL: 파싱 오류 $($errs.Count) 건 ($full)"
    $errs | Select-Object -First 5 | ForEach-Object {
        Write-Host ('  line {0}: {1}' -f $_.Extent.StartLineNumber, $_.Message)
    }
    exit 1
}
Write-Host 'PASS: install.ps1 파싱 0 오류'
PS1
pwsh -NoProfile -File "$TMP" -ScriptPath "$SCRIPT"

# --- computers without winget (Windows Server images, trimmed or old Windows 10) ------------------
# Measured 2026-12-24 on a fresh windows-2022 machine: the bundle alone stops with 0x80073CF3 because
# its frameworks are missing, and the installer then gave up although git and curl were present.
cat > "$TMP" <<'PS1'
param([string]$ScriptPath)
$ErrorActionPreference = 'Stop'
$full = (Resolve-Path -LiteralPath $ScriptPath).Path
$ast = [System.Management.Automation.Language.Parser]::ParseFile($full, [ref]$null, [ref]$null)
# Every function of the real installer, then stand-ins for what touches Windows or the network.
foreach ($fn in $ast.FindAll({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $false)) {
    . ([scriptblock]::Create($fn.Extent.Text))
}
Set-StrictMode -Version Latest
$script:English = $false # the messages below are compared in Korean
foreach ($n in 'Write-Ok', 'Write-Info', 'Write-Warn2', 'Write-Err2', 'Write-Head', 'Update-ProcessPath', 'Invoke-ToolPost', 'Sync-ManifestVersions',
    'Write-Receipt', 'Ensure-PosixShell', 'Configure-Git', 'Seed-Sdk') { Set-Item "function:$n" { } }
function Get-GhHeaders { @{} }
function Start-Sleep { }
function Check($ok, $what) { if (-not $ok) { Write-Host "FAIL: $what"; exit 1 } }

# Not the system temp folder: this script's own TMP variable replaces it on Windows.
$root = Join-Path (Get-Location).Path ('.hps-winget-' + [guid]::NewGuid())
try {
    foreach ($a in 'x64', 'arm64') { New-Item -ItemType Directory -Path "$root/src/$a" | Out-Null; 'x' | Set-Content "$root/src/$a/Framework.$a.appx" }
    $fixture = "$root/fixture.zip"
    Compress-Archive -Path "$root/src/*" -DestinationPath $fixture

    function Test-Command($n) { return $script:added }
    # Found but not allowed to run: what an account without a licence for it gets.
    function winget { if ($script:refuses) { throw 'No applicable app licenses found' }; $global:LASTEXITCODE = 0; 'v1' }
    function Invoke-WebRequest { param([switch]$UseBasicParsing, $Uri, $OutFile)
        if ($script:broken -and $Uri -match $script:broken) { throw 'download failed' }
        if ($Uri -like '*.zip') { Copy-Item $fixture $OutFile } else { 'x' | Set-Content $OutFile } }
    function Add-AppxProvisionedPackage { throw 'The requested operation requires elevation.' }
    # Windows refuses the bundle when its frameworks are neither installed nor passed along.
    function Add-AppxPackage { param($Path, $DependencyPath)
        $script:tried++
        if (-not $script:frameworksThere -and -not $DependencyPath) { throw '0x80073CF3' }
        $script:gotDeps = @($DependencyPath); $script:added = $true }
    function Invoke-RestMethod { if (-not $script:lookup) { throw '(403) Forbidden' }; [pscustomobject]@{ assets = @('App.msixbundle', 'x_License1.xml', 'DesktopAppInstaller_Dependencies.zip' |
        ForEach-Object { [pscustomobject]@{ name = $_; browser_download_url = "https://example.invalid/$_" } }) } }
    $script:refuses = $false; $script:lookup = $true; $script:WingetRelease = 'https://example.invalid/'
    $n = 0
    function Try-Winget($arch, $broken, $there) {
        $script:added = $false; $script:tried = 0; $script:gotDeps = @(); $script:broken = $broken; $script:frameworksThere = $there
        $script:n++; $script:TempRoot = "$root/t$($script:n)"; $env:PROCESSOR_ARCHITECTURE = $arch; $env:PROCESSOR_ARCHITEW6432 = ''
        return (Ensure-Winget)
    }
    Check (Try-Winget 'AMD64' '' $false) 'winget was not provisioned although the release ships its frameworks'
    Check ($script:gotDeps.Count -eq 1 -and $script:gotDeps[0] -like '*Framework.x64.appx') 'x64 must get only the x64 frameworks'
    Check (Try-Winget 'ARM64' '' $false) 'winget was not provisioned on ARM64'
    Check ($script:gotDeps.Count -eq 1 -and $script:gotDeps[0] -like '*Framework.arm64.appx') 'ARM64 must get only the arm64 frameworks'
    Check (Try-Winget 'AMD64' 'Dependencies|License' $true) 'a failed side download must not stop the install for this account'
    Check (-not (Try-Winget 'AMD64' 'Dependencies' $false) -and $script:tried -eq 1) 'without frameworks it is tried once and reported as no winget'

    $script:lookup = $false
    Check (Try-Winget 'AMD64' '' $false) 'a refused lookup at GitHub (one class, one address) must not stop it'
    $script:lookup = $true; $script:refuses = $true
    Check (-not (Try-Winget 'AMD64' '' $false)) 'a winget that refuses to run counts as no winget'

    # The real Main, with and without the required tools.
    function Read-Receipt { @{ installed = @{}; arch = ''; studio = $null } }
    function Ensure-Winget { return $false }
    function Get-ToolVersion($t) { $script:have[$t.id] }
    function Install-WingetPackage { throw 'winget must not be called when there is none' }
    function Install-Studio { $script:studio++ }
    $script:gitWorks = $false; $script:gitTried = 0
    function Install-GitDirect { $script:gitTried++; if ($script:gitWorks) { $script:have['git'] = 'git version 2.56.1' }; return $script:gitWorks }
    function Invoke-Doctor { return 0 }
    $script:KitDir = $null; $script:HpsHome = 'test'; $script:ReceiptPath = 'test'; $script:HasWinget = $null
    $DoctorOnly = $false; $NonInteractive = $true; $SkipStudio = $false; $ManifestUrl = ''
    $EMBEDDED_MANIFEST = @{ tools = @(foreach ($t in @('git', '2.30', $true), @('curl', '', $true), @('node', '18.0', $false)) {
        @{ id = $t[0]; cmd = $t[0]; min = $t[1]; required = $t[2]; winget = $t[0]; post = '' } }) }
    foreach ($case in @(@{ git = 'git version 2.56.1'; curl = 'curl 8.21.0' }, 0, 1), @(@{ curl = 'curl 8.21.0' }, 2, 0),
        @(@{ git = 'git version 2.56.1' }, 2, 0), @(@{ git = 'git version 2.10.0'; curl = 'curl 8.21.0' }, 2, 0)) {
        $script:have = $case[0]; $script:ExitCode = -1; $script:studio = 0
        Main 6>$null
        Check ($script:ExitCode -eq $case[1] -and $script:studio -eq $case[2]) "no winget, tools '$($case[0].Values -join ', ')': exit $($script:ExitCode), Studio installs $($script:studio)"
    }
    # Git never comes from winget: not when there is one, not when there is none.
    $script:gitWorks = $true
    foreach ($winget in $false, $true) {
        $script:have = @{ curl = 'curl 8.21.0'; node = 'v22.24.0' }; $script:ExitCode = -1; $script:studio = 0; $script:gitTried = 0
        Set-Item function:Ensure-Winget ([scriptblock]::Create("return `$$winget"))
        function Install-WingetPackage($id) { throw "winget was asked for $id" }
        Main 6>$null
        Check ($script:ExitCode -eq 0 -and $script:studio -eq 1 -and $script:gitTried -eq 1) "Git directly, winget ${winget}: exit $($script:ExitCode), tried $($script:gitTried)"
    }
    # A class kit goes on without Git; everybody else is told and gets no success.
    $script:gitWorks = $false; $realDoctor = ($ast.FindAll({ param($x) $x -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $x.Name -eq 'Invoke-Doctor' }, $true) | Select-Object -First 1).Extent.Text
    function Use-ClassKit { }
    foreach ($kit in $true, $false) {
        $script:have = @{ curl = 'curl 8.21.0'; node = 'v22.24.0' }; $script:KitDir = if ($kit) { 'kit' } else { $null }; $script:studio = 0
        foreach ($t in $EMBEDDED_MANIFEST.tools) { if ($t.id -eq 'git') { $t.required = $true } }
        Main 6>$null
        Check ($script:studio -eq 1 -and ($EMBEDDED_MANIFEST.tools[0].required -eq (-not $kit))) "without Git, class kit ${kit}: Studio installs $($script:studio)"
        . ([scriptblock]::Create($realDoctor.Replace('Invoke-Doctor', 'Real-Doctor')))
        function Find-GitBash { $null }; function Test-WslDistro { $false }; function Test-StudioInstalled { $true }; function Test-Command { $false }; function Get-SeededSdk { [pscustomobject]@{ version = '1'; path = 'x' } }
        $SkipStudio = $true; $code = Real-Doctor $EMBEDDED_MANIFEST @{ installed = @{}; studio = $null; sdk = '1' } 6>$null; $SkipStudio = $false
        Check (($code -eq 0) -eq $kit) "the last check without Git, class kit ${kit}: exit $code"
    }
    $script:KitDir = $null

    # The real step, with real folders. Stand-ins only for the download, the archive that unpacks itself, and running git.exe.
    foreach ($n in 'Install-GitDirect', 'Test-Command', 'Add-ToUserPath') { . ([scriptblock]::Create(($ast.FindAll({ param($x) $x -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $x.Name -eq $n }, $true) | Select-Object -First 1).Extent.Text)) }
    function Get-FileHash($LiteralPath, $Algorithm) { [pscustomobject]@{ Hash = $script:hash } }
    function Resolve-ToolCommand { $script:onPath }
    function Get-GitBashCandidates { $script:known }
    function Write-Err2($m) { $script:said += "$m" }
    # A git.exe is a file that says its version; "blocked" is one that a virus scanner holds.
    function Get-GitState($exe, $min) { if (-not (Test-Path -LiteralPath $exe)) { return 'none' }; $v = "$(Get-Content -Raw -LiteralPath $exe)".Trim()
        if ($v -eq 'blocked') { 'blocked' } elseif (Test-VersionAtLeast $v $min) { 'ok' } else { 'old' } }
    function Start-Process { param($FilePath, $ArgumentList, [switch]$Wait, [switch]$PassThru)
        $script:ran += "$FilePath $ArgumentList"; $to = ($ArgumentList[1] -replace '^-o', '').Trim('"')
        New-Item -ItemType Directory -Force -Path "$to/cmd" | Out-Null; $script:unpacks | Set-Content -LiteralPath "$to/cmd/git.exe"
        # Another install finishes while this one unpacks.
        if ($script:meanwhile -in 'ready', 'half') { New-Item -ItemType Directory -Force -Path "$own/cmd" | Out-Null; 'git version 2.56.1 other' | Set-Content -LiteralPath "$own/cmd/git.exe"; if ($script:meanwhile -eq 'ready') { 'x' | Set-Content -LiteralPath "$own/.hps-complete" } }
        [pscustomobject]@{ ExitCode = 0 } }
    $NoModifyPath = $true; $path0 = $env:Path; $script:TempRoot = "$root/git"; $env:LOCALAPPDATA = "$root/홍 길동"
    # .NET takes a backslash for a letter on this host; PowerShell's own commands do not.
    function Move-Folder($from, $to) { $script:moves++; [System.IO.Directory]::Move($from.Replace('\', '/'), $to.Replace('\', '/')) }
    function Get-AccountId { "test-$PID" }
    $base = $env:LOCALAPPDATA + '\HypeProof-Studio\git'; $own = "$base\1"
    function Fresh { Remove-Item -Recurse -Force $root/홍* -ErrorAction SilentlyContinue; $env:Path = $path0; $script:ran = @(); $script:said = @(); $script:onPath = $null; $script:known = @(); $script:unpacks = 'git version 2.56.1'; $script:hash = 'right'; $script:meanwhile = ''; $script:moves = 0; @{ path_edits = @(); git = $null } }
    function Left { @(Get-ChildItem -Path $root -Directory -Recurse | Where-Object { $_.Name -like '*new-*' }).Count }
    foreach ($arch in @('AMD64', 'x64'), @('ARM64', 'arm64')) {
        $env:PROCESSOR_ARCHITECTURE = $arch[0]
        $script:GitDirect = @{ base = 'https://example.invalid/'; version = '1'; x64 = @{ name = 'x64.exe'; sha256 = 'right' }; arm64 = @{ name = 'arm64.exe'; sha256 = 'right' } }
        $r = Fresh; $script:hash = 'wrong'
        Check (-not (Install-GitDirect '2.30' $r) -and $script:ran.Count -eq 0) 'a Git file with another checksum was run'
        $r = Fresh; $script:unpacks = 'blocked'
        Check (-not (Install-GitDirect '2.30' $r) -and "$($script:said)" -like '*잠시 뒤 다시*' -and -not (Test-Path -LiteralPath $own) -and (Left) -eq 0) 'a Git that cannot be started was kept, or called too old'
        $r = Fresh
        Check ((Install-GitDirect '2.30' $r) -and $script:ran.Count -eq 1 -and $script:ran[0] -like "*$($arch[1]).exe -y -o*홍 길동*") "$($arch[1]): Git was not unpacked for this account"
        Check ((Test-Path -LiteralPath "$own/.hps-complete") -and $r.git.path -eq $own -and $r.git.version -eq '1' -and (Left) -eq 0) 'the folder, its place in the receipt, or leftovers'
        Check ((Install-GitDirect '2.30' $r) -and $script:ran.Count -eq 1) 'a second run unpacked Git again'
        Remove-Item -Force -LiteralPath "$own/.hps-complete"
        Check ((Install-GitDirect '2.30' $r) -and $script:ran.Count -eq 2 -and (Test-Path -LiteralPath "$own/.hps-complete")) 'a folder without its marker was taken for a finished one'
    }
    # Two installs at the same time: the finished one stays, an unfinished one is replaced, and nobody deletes the other's folder half way.
    $r = Fresh; $script:meanwhile = 'ready'
    Check ((Install-GitDirect '2.30' $r) -and (Get-Content -Raw -LiteralPath "$own/cmd/git.exe") -like '*other*' -and (Left) -eq 0) 'the Git of the install that was ready first must stay'
    # Another program holds the real lock, with a half folder in place, and finishes it before it lets go or is closed:
    # this install waits, looks again, and moves nothing.
    foreach ($end in 'released', 'closed') {
        $r = Fresh; $script:meanwhile = 'half'; $held = "$root/held-$end"
        $other = Start-Job -ArgumentList $own, $held, "Global\HypeProof-Studio-git-test-$PID", $end { param($own, $held, $name, $end)
            $lock = New-Object System.Threading.Mutex($false, $name); [void]$lock.WaitOne(); 'x' | Set-Content -LiteralPath $held
            Start-Sleep -Seconds 4
            New-Item -ItemType Directory -Force -Path "$own/cmd" | Out-Null; 'git version 2.56.1 other' | Set-Content -LiteralPath "$own/cmd/git.exe"; 'x' | Set-Content -LiteralPath "$own/.hps-complete"
            if ($end -eq 'released') { $lock.ReleaseMutex() } else { [Environment]::Exit(0) } }
        for ($i = 0; $i -lt 100 -and -not (Test-Path -LiteralPath $held); $i++) { [Threading.Thread]::Sleep(200) }
        Check (Test-Path -LiteralPath $held) 'the other install never got the lock'
        $done = Install-GitDirect '2.30' $r
        # Only tidying up: on Windows the pipe to a helper that is just ending can break while it is removed.
        [void]($other | Wait-Job -Timeout 30); try { $other | Remove-Job -Force } catch { "  helper not removed: $_" }
        Check ($done -and $script:moves -eq 0 -and (Get-Content -Raw -LiteralPath "$own/cmd/git.exe") -like '*other*' -and (Test-Path -LiteralPath "$own/.hps-complete") -and (Left) -eq 0) "the lock was ${end}: a finished Git was moved away ($($script:moves) moves)"
    }
    $r = Fresh; $script:meanwhile = 'half'
    Check ((Install-GitDirect '2.30' $r) -and (Get-Content -Raw -LiteralPath "$own/cmd/git.exe") -notlike '*other*' -and (Test-Path -LiteralPath "$own/.hps-complete")) 'an unfinished folder must give way to a finished one'
    # Every Git that is here comes first and stays as it is.
    foreach ($case in @('git version 2.40.0', $true, ''), @('git version 2.10.0', $false, '*버전이 낮습니다*'), @('blocked', $false, '*잠시 뒤 다시*')) {
        $r = Fresh; $case[0] | Set-Content "$root/own.exe"; $script:onPath = [pscustomobject]@{ Source = "$root/own.exe" }
        Check ((Install-GitDirect '2.30' $r) -eq $case[1] -and $script:ran.Count -eq 0 -and (-not $case[2] -or "$($script:said)" -like $case[2])) "a Git on PATH, '$($case[0])': $($script:said)"
    }
    $r = Fresh; 'git version 2.40.0' | Set-Content "$root/own.exe"; $script:known = @("$root/own.exe")
    Check ((Install-GitDirect '2.30' $r) -and $script:ran.Count -eq 0 -and -not $r.git) 'a Git that is there but not on PATH was not used'

    # PATH: an old receipt says nothing about this computer, and only what was added is recorded.
    $addSource = (Get-Item function:Add-ToUserPath).ScriptBlock.ToString()
    $script:userPath = 'C:\here'; $script:written = 0; $env:Path = $path0; $NoModifyPath = $false
    . ([scriptblock]::Create("function Add-Checked { " + $addSource.Replace("[Environment]::GetEnvironmentVariable('Path', 'User')", '$script:userPath').Replace("[Environment]::SetEnvironmentVariable('Path', `$new, 'User')", '$script:userPath = $new; $script:written++') + " }"))
    $git = (Resolve-Path $root).Path; $r = @{ path_edits = @($git) }
    Add-Checked $git $r; Check ($script:written -eq 1 -and $script:userPath -eq "C:\here;$git") 'a receipt from another computer kept Git out of PATH'
    Add-Checked $git $r; Check ($script:written -eq 1) 'an entry that is there was added again'
    $r = @{ path_edits = @() }; Add-Checked $git $r; Check ($r.path_edits.Count -eq 0) 'an entry that was there is not ours to record'
} finally { Remove-Item -Recurse -Force $root -ErrorAction SilentlyContinue }
Write-Host 'PASS: no winget: the right frameworks are passed along, side failures do not stop it, and present required tools are enough'
exit 0
PS1
pwsh -NoProfile -File "$TMP" -ScriptPath "$SCRIPT"
