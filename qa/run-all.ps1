# Shared QA runner for this repository (Windows shell).
#
# This is the runner the task DoDs call, because `bash` is not on PATH on the
# Windows machine this job runs on (Git for Windows ships it, but outside PATH).
# qa/run-all.sh is kept as the POSIX twin; both must report the same counts.
#
# Every case under qa/<task-id>/ is a Node-loadable ES module named *.test.mjs.
# Cases run on the Node on PATH and import the app's own pure-logic sources
# directly; there is no on-device test module (see qa/gaps.md G1).
#
# Run from the repository root: pwsh -NoProfile -File qa/run-all.ps1
#
# Suites run in batches of $env:QA_JOBS (default 8) child processes. The count
# went from 130 to 171 suites in job m0-foundation, and one node start per suite
# put the whole run over the release budget (PRD Performance: <= 1.5 x the 19 s
# baseline). Each suite is still a separate process, so sharing the wall clock
# changes no result; it only stops paying 171 process startups one by one.
# Set QA_JOBS=1 for the old one-at-a-time behaviour when a failure's output is
# being read closely.
#
# This file is maintained by the PM, never by a task or by QA: two QA agents
# writing it at once would lose one task's cases and still print a green total.

$ErrorActionPreference = 'Continue'

# Windows PowerShell 5.1 decodes a child process's stdout with the console
# code page, which mangles the check marks node's reporter prints (and the
# per-suite lines then never match). Pin both directions to UTF-8.
try {
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
    $OutputEncoding = New-Object System.Text.UTF8Encoding($false)
} catch {
    Write-Warning "run-all: could not switch the console to UTF-8; per-suite detail lines may be missing"
}
$env:NO_COLOR = '1'

Set-Location -Path (Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path))

$nodeBin = if ($env:NODE) { $env:NODE } else { 'node' }
if (-not (Get-Command $nodeBin -ErrorAction SilentlyContinue)) {
    Write-Error "run-all: no node on PATH (set NODE=/path/to/node)"
    exit 1
}

$jobs = 8
if ($env:QA_JOBS) {
    $parsed = 0
    if ([int]::TryParse($env:QA_JOBS, [ref]$parsed) -and $parsed -ge 1) { $jobs = $parsed }
}

$stopwatch = [System.Diagnostics.Stopwatch]::StartNew()

$suites = 0
$failed = 0
$casePass = 0
$caseFail = 0

$esc = [char]27
$glyphs = '[' + [char]0x2714 + [char]0x2716 + [char]0x2139 + ']'
$detailPattern = '^\s*(' + $glyphs + '|ok \d|not ok \d|# (pass|fail|tests)|# (T-32|G24)\b|tests \d+|pass \d+|fail \d+)'

$testFiles = @(Get-ChildItem -Path 'qa' -Recurse -File -Filter '*.test.mjs' | Sort-Object FullName)

$index = 0
while ($index -lt $testFiles.Count) {
    $batch = @()
    for ($i = $index; $i -lt [Math]::Min($index + $jobs, $testFiles.Count); $i++) {
        $batch += $testFiles[$i]
    }
    $index += $batch.Count

    $runs = @()
    foreach ($testFile in $batch) {
        $relative = $testFile.FullName.Substring((Get-Location).Path.Length + 1) -replace '\\', '/'
        $psi = New-Object System.Diagnostics.ProcessStartInfo
        $psi.FileName = $nodeBin
        $psi.Arguments = '"' + $testFile.FullName + '"'
        $psi.UseShellExecute = $false
        $psi.RedirectStandardOutput = $true
        $psi.RedirectStandardError = $true
        $psi.StandardOutputEncoding = New-Object System.Text.UTF8Encoding($false)
        $psi.StandardErrorEncoding = New-Object System.Text.UTF8Encoding($false)
        $psi.CreateNoWindow = $true
        $proc = [System.Diagnostics.Process]::Start($psi)
        $outTask = $proc.StandardOutput.ReadToEndAsync()
        $errTask = $proc.StandardError.ReadToEndAsync()
        $runs += [pscustomobject]@{ Relative = $relative; Proc = $proc; OutTask = $outTask; ErrTask = $errTask }
    }

    foreach ($run in $runs) {
        $run.Proc.WaitForExit()
        $text = $run.OutTask.Result
        $errText = $run.ErrTask.Result
        if ($errText) { $text = "$text`n$errText" }
        $suites++
        Write-Host "--- $($run.Relative)"
        $plain = $text -replace ($([regex]::Escape($esc)) + '\[[0-9;]*m'), ''
        ($plain -split "`r?`n") | Where-Object { $_ -match $detailPattern } | ForEach-Object { Write-Host "    $($_.TrimStart())" }
        $passMatch = [regex]::Matches($plain, 'pass (\d+)') | Select-Object -Last 1
        $failMatch = [regex]::Matches($plain, 'fail (\d+)') | Select-Object -Last 1
        if ($passMatch) { $casePass += [int]$passMatch.Groups[1].Value }
        if ($failMatch) { $caseFail += [int]$failMatch.Groups[1].Value }
        $suiteBad = $false
        # A suite that registers no assertion exits 0 while proving nothing; the
        # child's exit code alone would call that green.
        if (-not $passMatch -or [int]$passMatch.Groups[1].Value -lt 1) {
            Write-Host "    !! no assertion ran in this suite"
            $suiteBad = $true
        }
        if ($run.Proc.ExitCode -ne 0) { $suiteBad = $true }
        if ($suiteBad) { $failed++ }
    }
}

$stopwatch.Stop()
Write-Host ""
Write-Host "run-all: $suites suite(s), $casePass case(s) passed, $caseFail case(s) failed, $failed suite(s) with a non-zero exit"
Write-Host ("run-all: elapsed {0:0.0}s" -f $stopwatch.Elapsed.TotalSeconds)
if ($failed -ne 0) { exit 1 }
exit 0
