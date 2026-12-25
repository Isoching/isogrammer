param([string]$NodePath, [switch]$ServiceOnly)

$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Run this script on the Windows PC where Word is installed.' }

$project = Split-Path -Parent $PSScriptRoot
$manifest = Join-Path $project 'manifest.xml'
$sample = Join-Path $project 'Isogrammer Windows Acceptance.docx'
$statusUrl = 'https://localhost:3000/api/status'
$headers = @{ 'X-Isogrammer' = '1' }

function Test-Isogrammer {
    try {
        $status = Invoke-RestMethod $statusUrl -Headers $headers -TimeoutSec 8 -UseBasicParsing
        return ($null -ne $status.corpus -and $null -ne $status.usage)
    } catch { return $false }
}

# Personal acceptance documents are optional in a source checkout.

$portableOllama = Join-Path $env:LOCALAPPDATA 'Isogrammer\ollama'
$ollama = Join-Path $portableOllama 'bin\ollama.exe'
$projectSettings = Join-Path $project '.env'
if ((Test-Path -LiteralPath $ollama -PathType Leaf) -and (Test-Path -LiteralPath $projectSettings -PathType Leaf) -and
    (Select-String -LiteralPath $projectSettings -Pattern '^\s*OLLAMA_MODEL\s*=\s*[^\s#]+' -Quiet) -and
    -not (Get-NetTCPConnection -LocalPort 11434 -State Listen -ErrorAction SilentlyContinue)) {
    $env:OLLAMA_NO_CLOUD = '1'
    $env:OLLAMA_HOST = '127.0.0.1:11434'
    $env:OLLAMA_MODELS = Join-Path $portableOllama 'models'
    Start-Process -FilePath $ollama -ArgumentList 'serve' -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $portableOllama 'serve.log') `
        -RedirectStandardError (Join-Path $portableOllama 'serve.err.log')
}

if (-not (Test-Isogrammer)) {
    if (Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue) {
        throw 'Port 3000 is already open but Isogrammer could not verify HTTPS. Check the local certificate and the server on that port.'
    }
    if (-not $NodePath) {
        $nodeCommand = Get-Command node.exe -ErrorAction SilentlyContinue
        if (-not $nodeCommand) { throw 'Install Node.js 24 or later, or pass the portable node.exe path using -NodePath.' }
        $NodePath = $nodeCommand.Source
    }
    $node = (Resolve-Path -LiteralPath $NodePath).Path
    & $node -e 'process.exit(Number(process.versions.node.split(".")[0]) < 24 ? 1 : 0)'
    if ($LASTEXITCODE -ne 0) { throw 'Install Node.js 24 or later.' }
    if (-not (Test-Path -LiteralPath (Join-Path $project 'node_modules\citeproc'))) { throw 'Run npm ci in the project folder first.' }

    $logDirectory = Join-Path $project '.data'
    New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null
    $server = Start-Process -FilePath $node -ArgumentList 'src/server.js' -WorkingDirectory $project -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $logDirectory 'windows-server.log') `
        -RedirectStandardError (Join-Path $logDirectory 'windows-server-error.log')
    $ready = $false
    for ($attempt = 0; $attempt -lt 10; $attempt++) {
        if ($server.HasExited) { break }
        if (Test-Isogrammer) { $ready = $true; break }
        Start-Sleep -Milliseconds 350
    }
    if (-not $ready) { throw 'The local HTTPS service did not become ready. Check .data/windows-server-error.log and run npm run certs if necessary.' }
}

if ($ServiceOnly) { return }
[xml]$manifestXml = Get-Content -LiteralPath $manifest -Raw
$developerKey = 'HKCU:\Software\Microsoft\Office\16.0\WEF\Developer'
if (-not (Test-Path -LiteralPath $developerKey)) { New-Item -Path $developerKey -Force | Out-Null }
New-ItemProperty -Path $developerKey -Name $manifestXml.OfficeApp.Id -Value $manifest -PropertyType String -Force | Out-Null
if (Test-Path -LiteralPath $sample -PathType Leaf) { Start-Process -FilePath $sample -WindowStyle Normal }
else { Write-Output "Start Word and open a blank document, then choose Home > Add-ins > Isogrammer." }
