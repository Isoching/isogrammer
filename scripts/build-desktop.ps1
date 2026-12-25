param([string]$Bundle,[string]$OutputFile,[string]$IconFile)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$compiler = Join-Path $framework 'csc.exe'
if (-not (Test-Path -LiteralPath $compiler)) { throw 'Windows .NET Framework 4.8 is required.' }
$dest = Join-Path $root 'desktop\bin'
New-Item -ItemType Directory -Path $dest -Force | Out-Null
$version = (Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $root 'package.json') | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid version.' }
$target = Join-Path $dest "Isogrammer-$version.exe"
$logo = Join-Path $root 'public\assets\icon-80.png'
$wpf = Join-Path $framework 'WPF'
$refs = @('PresentationCore','PresentationFramework','WindowsBase','UIAutomationClient','UIAutomationTypes') | ForEach-Object { "/reference:$wpf\$_.dll" }
$sources = Get-ChildItem -LiteralPath (Join-Path $root 'desktop') -Filter '*.cs' -File | ForEach-Object { $_.FullName }
$extra=@()
if($Bundle){
    if(-not $OutputFile){throw 'A release output path is required.'}
    $target=$OutputFile
    $extra += "/resource:$Bundle,app.zip"
    if($IconFile){$extra += "/win32icon:$IconFile"}
}
& $compiler /nologo /target:winexe /optimize+ /platform:x64 /codepage:65001 "/out:$target" "/resource:$logo,logo.png" /reference:System.dll,System.Core.dll,System.Net.Http.dll,System.Xaml.dll,System.Drawing.dll,System.Windows.Forms.dll,System.Web.Extensions.dll,System.IO.Compression.dll,System.Security.dll $extra $refs $sources
if ($LASTEXITCODE -ne 0) { throw 'Desktop build failed.' }
Write-Output $target
