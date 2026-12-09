<#
.SYNOPSIS
  Safely restores a separately supplied RecruitFlow migration package (e.g. C:\RecruitFlow-Migration)
  into an isolated PostgreSQL database and backend/storage without overwriting existing data.
#>
[CmdletBinding()]
param(
  [string]$MigrationDir = "C:\RecruitFlow-Migration",
  [string]$TargetDb = "recruitment_restored",
  [string]$PostgresContainer = "recruitment-postgres",
  [string]$PostgresUser = "postgres"
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path

if (-not (Test-Path $MigrationDir)) {
  throw "Migration directory not found: $MigrationDir"
}

Write-Host "==> 1. Verifying SHA-256 checksums" -ForegroundColor Cyan
$checksumFile = Join-Path $MigrationDir "verification\checksums.sha256"
if (-not (Test-Path $checksumFile)) {
  throw "Checksum file missing: $checksumFile"
}
foreach ($line in (Get-Content $checksumFile)) {
  if ($line -match '^([A-Fa-f0-9]{64})\s+(.+)$') {
    $expected = $matches[1].ToUpper()
    $rel = $matches[2].Trim()
    $target = Join-Path $MigrationDir $rel
    if (-not (Test-Path $target)) { throw "Missing artifact: $target" }
    $actual = (Get-FileHash $target -Algorithm SHA256).Hash.ToUpper()
    if ($expected -ne $actual) { throw "SHA-256 mismatch for $rel" }
  }
}
Write-Host "All SHA-256 checksums verified."

Write-Host "==> 2. Checking PostgreSQL container ($PostgresContainer)" -ForegroundColor Cyan
$pgVer = docker exec $PostgresContainer psql -U $PostgresUser -d postgres -tAc "SELECT version();"
if ($LASTEXITCODE -ne 0) { throw "Cannot query $PostgresContainer." }
Write-Host "PostgreSQL: $pgVer"

$exists = (docker exec $PostgresContainer psql -U $PostgresUser -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = '$TargetDb';").Trim()
if ($exists -eq "1") {
  throw "Target database '$TargetDb' already exists. Refusing to overwrite existing data; specify a fresh -TargetDb name."
}

$dumpFile = Get-ChildItem (Join-Path $MigrationDir "database\*.dump") | Select-Object -First 1
if (-not $dumpFile) { throw "No .dump file found in $MigrationDir\database" }

Write-Host "==> 3. Creating isolated database '$TargetDb' and restoring $($dumpFile.Name)" -ForegroundColor Cyan
docker exec $PostgresContainer createdb -U $PostgresUser $TargetDb
if ($LASTEXITCODE -ne 0) { throw "createdb failed." }

docker cp $dumpFile.FullName "${PostgresContainer}:/tmp/restore.dump"
docker exec $PostgresContainer pg_restore -U $PostgresUser -d $TargetDb --no-owner /tmp/restore.dump
if ($LASTEXITCODE -ne 0) { throw "pg_restore failed." }
docker exec $PostgresContainer rm -f /tmp/restore.dump

Write-Host "==> 4. Verifying restored record counts" -ForegroundColor Cyan
docker exec $PostgresContainer psql -U $PostgresUser -d $TargetDb -c "SELECT COUNT(*) AS candidates FROM `"Candidate`"; SELECT COUNT(*) AS emails FROM `"EmailMessage`"; SELECT COUNT(*) AS docs FROM `"CandidateDocument`";"

Write-Host "==> 5. Restoring CV attachments to backend/storage/" -ForegroundColor Cyan
$zipFile = Join-Path $MigrationDir "attachments\backend-storage.zip"
if (-not (Test-Path $zipFile)) { throw "Attachment archive not found: $zipFile" }
$storageDir = Join-Path $RepoRoot "backend\storage"
New-Item -ItemType Directory -Force -Path $storageDir | Out-Null
Expand-Archive -Path $zipFile -DestinationPath $storageDir -Force
$restoredFiles = (Get-ChildItem -Recurse $storageDir -File).Count
Write-Host "Restored storage file count: $restoredFiles"

Write-Host "`nRestore complete into isolated database '$TargetDb'. Update DATABASE_URL in backend\.env to point to '$TargetDb' when ready." -ForegroundColor Green
