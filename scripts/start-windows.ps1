<#
.SYNOPSIS
  Starts RecruitFlow infrastructure (Postgres/Redis), backend (:3000), and frontend (:8080).
#>
$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path

$backendEnv = Join-Path $RepoRoot "backend\.env"
$frontendEnv = Join-Path $RepoRoot "frontend\.env"
if (-not (Test-Path $backendEnv) -or -not (Test-Path $frontendEnv)) {
  throw "Missing backend\.env or frontend\.env. Run .\scripts\setup-windows.ps1 first."
}

Push-Location $RepoRoot
try {
  docker compose --env-file backend\.env up -d postgres redis
  if ($LASTEXITCODE -ne 0) { throw "Failed to start Docker Postgres/Redis." }
} finally {
  Pop-Location
}

$backendDir = Join-Path $RepoRoot "backend"
$frontendDir = Join-Path $RepoRoot "frontend"

Write-Host "Starting RecruitFlow backend in new window..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit", "-Command", "Set-Location '$backendDir'; npm run dev"

Write-Host "Starting RecruitFlow frontend in new window..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit", "-Command", "Set-Location '$frontendDir'; npm run dev"

Write-Host "Waiting for backend readiness at http://localhost:3000/api/ready ..."
for ($i = 0; $i -lt 30; $i++) {
  try {
    $res = Invoke-RestMethod -Uri "http://localhost:3000/api/ready" -TimeoutSec 2
    if ($res.status -eq "ready") {
      Write-Host "Backend ready! Database: $($res.checks.database) | Redis: $($res.checks.redis)" -ForegroundColor Green
      Write-Host "Frontend URL: http://localhost:8080" -ForegroundColor Green
      exit 0
    }
  } catch {
    Start-Sleep -Seconds 2
  }
}
Write-Warning "Backend did not respond at /api/ready within 60s; check the backend terminal window."
