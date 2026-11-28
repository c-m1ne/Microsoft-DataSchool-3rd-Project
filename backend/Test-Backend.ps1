# 2026-11-28(Sat) [VSTest can finish without executing a suite] check the TRX counters.
param(
    [string]$Configuration = 'Release',
    [switch]$NoRestore,
    [string]$ResultsDirectory = (Join-Path ([IO.Path]::GetTempPath()) ("maps-backend-" + [guid]::NewGuid()))
)

$ErrorActionPreference = 'Stop'
$project = Join-Path $PSScriptRoot 'tests/Maps.Api.Tests/Maps.Api.Tests.csproj'
$fileName = "backend-$([guid]::NewGuid()).trx"
$argsForTest = @('test', $project, '--configuration', $Configuration, '--results-directory', $ResultsDirectory,
    '--logger', "trx;LogFileName=$fileName")
if ($NoRestore) { $argsForTest += '--no-restore' }
$argsForTest += @('--', 'RunConfiguration.TreatNoTestsAsError=true')
dotnet @argsForTest
$testExit = $LASTEXITCODE
$report = Join-Path $ResultsDirectory $fileName
if (!(Test-Path -LiteralPath $report -PathType Leaf)) {
    throw "VSTest did not produce a TRX report (exit $testExit)."
}
[xml]$result = Get-Content -Raw -LiteralPath $report
$counters = $result.TestRun.ResultSummary.Counters
if (!$counters -or [int]$counters.executed -eq 0) {
    throw "VSTest executed zero tests. TRX: $report"
}
Write-Host "Backend tests: total=$($counters.total) executed=$($counters.executed) passed=$($counters.passed) failed=$($counters.failed) skipped=$($counters.notExecuted)"
if ($testExit -ne 0 -or [int]$counters.failed -gt 0 -or [int]$counters.passed -ne [int]$counters.executed) {
    throw "Backend tests did not pass (exit $testExit). TRX: $report"
}
