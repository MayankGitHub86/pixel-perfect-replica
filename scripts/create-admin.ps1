<#
.SYNOPSIS
  Securely provisions the initial RecruitFlow administrator account interactively.
  Prompts for email, name, and masked password at runtime without storing credentials.
#>
$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$BackendDir = Join-Path $RepoRoot "backend"

if (-not (Test-Path (Join-Path $BackendDir ".env"))) {
  throw "Missing backend\.env. Configure backend\.env before creating an administrator."
}

$email = (Read-Host "Administrator Email").Trim()
if (-not $email -or $email -notmatch '^[^@\s]+@[^@\s]+\.[^@\s]+$') {
  throw "Please enter a valid administrator email address."
}

$name = (Read-Host "Administrator Name (default: RecruitFlow Admin)").Trim()
if (-not $name) {
  $name = "RecruitFlow Admin"
}

$securePwd = Read-Host "Administrator Password (min 8 chars)" -AsSecureString
$bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePwd)
try {
  $plainPwd = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
  if (-not $plainPwd -or $plainPwd.Length -lt 8) {
    throw "Password must be at least 8 characters."
  }

  $env:ADMIN_EMAIL = $email
  $env:ADMIN_NAME = $name
  $env:ADMIN_PASSWORD = $plainPwd

  Push-Location $BackendDir
  try {
    npm run admin:create
    if ($LASTEXITCODE -ne 0) {
      throw "Admin creation failed."
    }
  } finally {
    Pop-Location
  }
} finally {
  [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  Remove-Item Env:ADMIN_EMAIL -ErrorAction SilentlyContinue
  Remove-Item Env:ADMIN_NAME -ErrorAction SilentlyContinue
  Remove-Item Env:ADMIN_PASSWORD -ErrorAction SilentlyContinue
}
