param([switch]$CheckOnly, [switch]$UseSignedInAccount)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$node = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe'
if (-not (Test-Path -LiteralPath $node -PathType Leaf)) { $node = (Get-Command node.exe -ErrorAction Stop).Source }
$cli = Join-Path $root '.data\remote-tools\devtunnel.exe'
if (-not (Test-Path -LiteralPath $cli -PathType Leaf)) {
    throw 'Microsoft Dev Tunnels CLI is missing. See REMOTE.md for the official download.'
}
$signature = Get-AuthenticodeSignature -LiteralPath $cli
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '(?:^|, )O=Microsoft Corporation(?:,|$)') {
    throw 'Unable to verify the Microsoft signature on the Dev Tunnels CLI.'
}
& (Join-Path $PSScriptRoot 'open-windows.ps1') -ServiceOnly -NodePath $node
$entry = Join-Path $root 'remote\start.mjs'
if ($CheckOnly) {
    & $node --use-system-ca $entry --check
} elseif ($UseSignedInAccount) {
    $Host.UI.RawUI.WindowTitle = 'Isogrammer Remote - Mac Word 1.2'
    & $node --use-system-ca $entry --signed-in
} else {
    & $node --use-system-ca $entry
}
if ($LASTEXITCODE -ne 0) { throw 'Isogrammer remote did not start.' }
