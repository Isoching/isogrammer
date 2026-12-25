param([string]$NodePath, [switch]$CheckOnly, [switch]$Pdf)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$version = (Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid version.' }
$exe = Join-Path $root "desktop\bin\Isogrammer-$version.exe"
if (-not $Pdf -and -not (Test-Path -LiteralPath $exe)) { & (Join-Path $PSScriptRoot 'build-desktop.ps1') }
$portable = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe'
if (-not $NodePath -and (Test-Path -LiteralPath $portable)) { $NodePath = $portable }
& (Join-Path $PSScriptRoot 'open-windows.ps1') -NodePath $NodePath -ServiceOnly
$release = Invoke-RestMethod -Uri 'https://localhost:3000/api/version' -Headers @{ 'X-Isogrammer' = '1' } -TimeoutSec 5
if ([version]$release.version -lt [version]$version) { throw "The local service on port 3000 needs to be updated to Isogrammer $version." }
if ($CheckOnly) { Write-Output "Isogrammer Desktop $version, local service $($release.version)"; return }
if ($Pdf) {
    Start-Process -FilePath 'https://localhost:3000/pdf' -WindowStyle Normal
    return
}
Start-Process -FilePath $exe -WorkingDirectory $root -WindowStyle Normal
