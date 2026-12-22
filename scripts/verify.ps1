# Runs every check of this project and prints a PASS/FAIL table. Usage: scripts\verify.ps1 [-Quick]
param([switch]$Quick)
$flags = @(); if ($Quick) { $flags += '--quick' }
& node (Join-Path $PSScriptRoot 'verify.mjs') @flags
exit $LASTEXITCODE
