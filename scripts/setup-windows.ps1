<#
.SYNOPSIS
  Idempotent Windows 11 fresh setup script for RecruitFlow.
  Installs dependencies, validates .env files, starts Docker Postgres/Redis,
  applies Prisma migrations safely, and runs typecheck/build/test checks.
#>
[CmdletBinding()]
param(
  [switch]$SkipTests
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path

function Write-Step([string]$Msg) {
  Write-Host "`n==> $Msg" -ForegroundColor Cyan
}

Write-Step "1. Checking Windows & PowerShell environment"
if ($env:OS -notmatch "Windows") {
  throw "This setup script is intended for Windows 11."
}
Write-Host "PowerShell $($PSVersionTable.PSVersion)"

Write-Step "2. Checking Git, Node.js, npm, and Docker Desktop"
foreach ($cmd in @("git", "node", "npm", "docker")) {
  if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
    throw "Required tool '$cmd' was not found in PATH."
  }
}
$nodeVer = (node -v).Trim()
$nodeMajor = [int]($nodeVer.TrimStart('v').Split('.')[0])
if ($nodeMajor -lt 20) {
  throw "Node.js v20+ is required (v22+ recommended). Found: $nodeVer"
}
Write-Host "Git: $(git --version)"
Write-Host "Node: $nodeVer | npm: $(npm -v)"

docker info --format "{{.ServerVersion}}" | Out-Null
if ($LASTEXITCODE -ne 0) {
  throw "Docker Desktop is not running. Start Docker Desktop and re-run this script."
}

Write-Step "3. Installing frontend and backend dependencies (npm ci)"
Push-Location (Join-Path $RepoRoot "frontend")
try {
  npm ci
  if ($LASTEXITCODE -ne 0) { throw "frontend npm ci failed." }
} finally {
  Pop-Location
}

Push-Location (Join-Path $RepoRoot "backend")
try {
  npm ci
  if ($LASTEXITCODE -ne 0) { throw "backend npm ci failed." }
} finally {
  Pop-Location
}

Write-Step "4. Verifying environment files"
$backendEnv = Join-Path $RepoRoot "backend\.env"
$frontendEnv = Join-Path $RepoRoot "frontend\.env"
$missingEnv = $false

if (-not (Test-Path $backendEnv)) {
  Write-Warning "Missing backend\.env. Create it with: Copy-Item backend\.env.example backend\.env"
  $missingEnv = $true
}
if (-not (Test-Path $frontendEnv)) {
  Write-Warning "Missing frontend\.env. Create it with: Copy-Item frontend\.env.example frontend\.env"
  $missingEnv = $true
}
if ($missingEnv) {
  Write-Host "`nConfigure backend\.env and frontend\.env, then re-run scripts\setup-windows.ps1." -ForegroundColor Yellow
  exit 1
}

Write-Step "5. Starting PostgreSQL and Redis via Docker Compose"
Push-Location $RepoRoot
try {
  docker compose --env-file backend\.env up -d postgres redis
  if ($LASTEXITCODE -ne 0) { throw "Failed to start postgres/redis containers." }

  $maxWaitSec = 60
  $elapsed = 0
  while ($elapsed -lt $maxWaitSec) {
    $pgStatus = (docker inspect --format "{{.State.Health.Status}}" recruitment-postgres 2>$null)
    $rdStatus = (docker inspect --format "{{.State.Health.Status}}" recruitment-redis 2>$null)
    if ($pgStatus -eq "healthy" -and $rdStatus -eq "healthy") {
      Write-Host "PostgreSQL and Redis are healthy."
      break
    }
    Start-Sleep -Seconds 2
    $elapsed += 2
  }
  if ($pgStatus -ne "healthy" -or $rdStatus -ne "healthy") {
    throw "Timed out waiting for PostgreSQL ($pgStatus) and Redis ($rdStatus) health checks."
  }
} finally {
  Pop-Location
}

Write-Step "6. Generating Prisma client & applying existing migrations"
Push-Location (Join-Path $RepoRoot "backend")
try {
  npx prisma generate
  if ($LASTEXITCODE -ne 0) { throw "prisma generate failed." }
  npx prisma validate
  if ($LASTEXITCODE -ne 0) { throw "prisma validate failed." }
  npx prisma migrate deploy
  if ($LASTEXITCODE -ne 0) { throw "prisma migrate deploy failed." }
  npx prisma migrate status
  if ($LASTEXITCODE -ne 0) { throw "prisma migrate status failed." }
} finally {
  Pop-Location
}

Write-Step "7. Running typechecks, builds, and tests"
Push-Location (Join-Path $RepoRoot "backend")
try {
  npm run typecheck
  if ($LASTEXITCODE -ne 0) { throw "backend typecheck failed." }
  npm run build
  if ($LASTEXITCODE -ne 0) { throw "backend build failed." }
  if (-not $SkipTests) {
    npm test
    if ($LASTEXITCODE -ne 0) { throw "backend tests failed." }
  }
} finally {
  Pop-Location
}

Push-Location (Join-Path $RepoRoot "frontend")
try {
  npm run typecheck
  if ($LASTEXITCODE -ne 0) { throw "frontend typecheck failed." }
  npm run build
  if ($LASTEXITCODE -ne 0) { throw "frontend build failed." }
  if (-not $SkipTests) {
    npm test
    if ($LASTEXITCODE -ne 0) { throw "frontend tests failed." }
  }
} finally {
  Pop-Location
}

Write-Host "`nRecruitFlow Windows setup completed successfully." -ForegroundColor Green
Write-Host "Next: run .\scripts\start-windows.ps1 to start backend (:3000) and frontend (:8080)." -ForegroundColor Green
