$ErrorActionPreference = 'Continue'
$repoRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $repoRoot

Write-Host 'Stopping the existing local Supabase stack...'
& npx supabase stop --no-backup
if ($LASTEXITCODE -ne 0) {
    Write-Warning "supabase stop exited with code $LASTEXITCODE; continuing to start."
}

Write-Host 'Starting Supabase and writing output to start.log...'
& npx supabase start *> start.log
$startExitCode = $LASTEXITCODE
$startLog = @(Get-Content -LiteralPath 'start.log')

Write-Host "`nLast two migration lines:"
$migrationLines = @($startLog | Select-String -Pattern 'Applying migration')
if ($migrationLines.Count -eq 0) {
    Write-Host '(none found)'
} else {
    $migrationLines | Select-Object -Last 2 | ForEach-Object { Write-Host $_.Line }
}

Write-Host "`nErrors with three lines of context:"
$errorMatches = @($startLog | Select-String -Pattern 'ERROR' -Context 3,3)
if ($errorMatches.Count -eq 0) {
    Write-Host '(none found)'
} else {
    $errorMatches | ForEach-Object { $_ | Out-String | Write-Host }
}

if ($startExitCode -ne 0) {
    Write-Host "Supabase start failed with exit code $startExitCode; SQL and app checks were not run."
    exit $startExitCode
}

$failed = 0
$sqlFiles = @(Get-ChildItem -LiteralPath 'supabase/tests' -Filter '*.sql' -File | Sort-Object Name)
foreach ($sqlFile in $sqlFiles) {
    Write-Host "Running SQL test $($sqlFile.Name)..."
    Get-Content -LiteralPath $sqlFile.FullName -Raw |
        & docker exec -i supabase_db_hevkurreqyubqvpykisf psql -U postgres -d postgres -v ON_ERROR_STOP=1
    $sqlExitCode = $LASTEXITCODE
    if ($sqlExitCode -eq 0) {
        Write-Host "PASS $($sqlFile.Name)"
    } else {
        Write-Host "FAIL $($sqlFile.Name) (exit $sqlExitCode)"
        $failed++
    }
}

$checks = @(
    @{ Label = 'Gym Vitest'; Command = 'npx'; Arguments = @('vitest', 'run', 'src/features/gym') },
    @{ Label = 'npm test'; Command = 'npm'; Arguments = @('test') },
    @{ Label = 'npm run build'; Command = 'npm'; Arguments = @('run', 'build') }
)
foreach ($check in $checks) {
    Write-Host "`nRunning $($check.Label)..."
    $arguments = $check.Arguments
    & $check.Command @arguments
    if ($LASTEXITCODE -ne 0) {
        Write-Host "FAIL $($check.Label) (exit $LASTEXITCODE)"
        $failed++
    } else {
        Write-Host "PASS $($check.Label)"
    }
}

if ($failed -gt 0) {
    Write-Host "`nLocal checks completed with $failed failure(s)."
    exit 1
}
Write-Host "`nAll local checks passed."
