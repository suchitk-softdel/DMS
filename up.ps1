# Build and start the DMS stack.
# Usage: .\up.ps1 [-Dev] [-NoBuild]     (-Dev uses .env.dev instead of .env)
param([switch]$Dev, [switch]$NoBuild)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

$envFile = if ($Dev) { '.env.dev' } else { '.env' }
if (-not (Test-Path $envFile)) {
    $bytes = New-Object byte[] 32
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $secret = -join ($bytes | ForEach-Object { $_.ToString('x2') })
    $lines = (Get-Content .env.docker.example) -replace '^SESSION_SECRET=.*', "SESSION_SECRET=$secret"
    if ($Dev) { $lines = $lines -replace '^NODE_ENV=.*', 'NODE_ENV=development' }
    $lines | Set-Content -Encoding ascii $envFile
    Write-Host "Created $envFile with a generated SESSION_SECRET."
}

$composeArgs = @('compose', '--env-file', $envFile, 'up', '-d', '--wait')
if (-not $NoBuild) { $composeArgs += '--build' }
& docker @composeArgs
if ($LASTEXITCODE -ne 0) { throw 'docker compose up failed' }

$port = (Select-String -Path $envFile -Pattern '^FRONTEND_PORT=(.*)$').Matches.Groups[1].Value
if (-not $port) { $port = '8080' }
Write-Host "DMS is up ($envFile):  http://localhost:$port   (API: /api)"
