# Stop the DMS stack.  Usage: .\down.ps1 [-Clean]   (-Clean also deletes DB/uploads volumes)
param([switch]$Clean)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$envFile = if (Test-Path .env) { ".env" } else { ".env.dev" }
if ($Clean) {
    docker compose --env-file $envFile down -v --remove-orphans
    Write-Host 'Stopped and removed volumes (database reset to demo data on next up).'
} else {
    docker compose --env-file $envFile down --remove-orphans
    Write-Host 'Stopped. Data volumes kept.'
}
