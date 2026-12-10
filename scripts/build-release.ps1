param(
  [string]$NodePath = ""
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

if (-not $NodePath) {
  $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($cmd) {
    $NodePath = $cmd.Source
  } elseif (Test-Path "E:\pc\programs\node-v26.13.1-win-x64\node.exe") {
    $NodePath = "E:\pc\programs\node-v26.13.1-win-x64\node.exe"
  } else {
    throw "Could not locate node.exe. Pass -NodePath <path-to-node.exe>."
  }
}

$nodeDir = Split-Path -Parent $NodePath
if ($env:PATH -notlike "*$nodeDir*") {
  $env:PATH = "$nodeDir;$env:PATH"
}

$pkg = Get-Content (Join-Path $root "package.json") -Raw | ConvertFrom-Json
$appVersion = [string]$pkg.version
if (-not $appVersion) { $appVersion = "0.3.0" }
$cleanNum = ($appVersion -replace '[^0-9.].*$', '')
$parts = $cleanNum.Split('.') | Where-Object { $_ -ne '' }
while ($parts.Count -lt 4) { $parts += '0' }
$winVersion = ($parts[0..3] -join '.')

Write-Host "[1/5] Building BulkMail Studio v$appVersion server & client..."
& npm.cmd run build
if ($LASTEXITCODE -ne 0) { throw "npm run build failed" }

Write-Host "[2/5] Compiling BulkMailStudio.exe tray launcher (v$appVersion)..."
& npm.cmd run build:exe
if ($LASTEXITCODE -ne 0) { throw "npm run build:exe failed" }

$releaseDir = Join-Path $root "release"
New-Item -ItemType Directory -Force -Path $releaseDir | Out-Null
$stageRoot = Join-Path $releaseDir ".stage"
if (Test-Path $stageRoot) { Remove-Item -Recurse -Force $stageRoot }
New-Item -ItemType Directory -Force -Path $stageRoot | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $stageRoot "node") | Out-Null

Write-Host "[3/5] Staging production runtime, docs, version & portable Node.js..."
Copy-Item (Join-Path $root "BulkMailStudio.exe") $stageRoot
Copy-Item (Join-Path $root "BulkMailStudio.ini") $stageRoot
Copy-Item (Join-Path $root "Start-BulkMail.bat") $stageRoot
Copy-Item (Join-Path $root "Create-Startup-Shortcut.bat") $stageRoot
Copy-Item (Join-Path $root "package.json") $stageRoot
Copy-Item (Join-Path $root "package-lock.json") $stageRoot
foreach ($docFile in @("LICENSE", "TERMS.md", "PRIVACY.md", "README.md")) {
  $srcDoc = Join-Path $root $docFile
  if (Test-Path $srcDoc) { Copy-Item $srcDoc $stageRoot }
}
Set-Content -Path (Join-Path $stageRoot "version.txt") -Value $appVersion -Encoding ASCII
Copy-Item (Join-Path $root "dist") (Join-Path $stageRoot "dist") -Recurse
Copy-Item $NodePath (Join-Path $stageRoot "node\node.exe")

Push-Location $stageRoot
try {
  & npm.cmd ci --omit=dev --ignore-scripts --prefer-offline --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw "npm ci --omit=dev failed" }
} finally {
  Pop-Location
}

Write-Host "[4/5] Packaging portable bundle ZIP (v$appVersion)..."
$versionedZipPath = Join-Path $releaseDir "BulkMailStudio-Portable-v$appVersion.zip"
$latestZipPath = Join-Path $releaseDir "BulkMailStudio-Portable.zip"
if (Test-Path $versionedZipPath) { Remove-Item -Force $versionedZipPath }
if (Test-Path $latestZipPath) { Remove-Item -Force $latestZipPath }
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory(
  $stageRoot,
  $versionedZipPath,
  [System.IO.Compression.CompressionLevel]::Optimal,
  $false
)
Copy-Item $versionedZipPath $latestZipPath -Force

Write-Host "[5/5] Compiling standalone BulkMailStudio-Setup-v$appVersion.exe (Installer / Updater)..."
$versionedSetupExe = Join-Path $releaseDir "BulkMailStudio-Setup-v$appVersion.exe"
$latestSetupExe = Join-Path $releaseDir "BulkMailStudio-Setup.exe"
$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $csc)) { throw "C# compiler not found at $csc" }

$asmInfoPath = Join-Path ([System.IO.Path]::GetTempPath()) ("BulkMailInstaller.AsmInfo." + [guid]::NewGuid().ToString("N") + ".cs")
try {
  $asmContent = @"
using System.Reflection;
[assembly: AssemblyTitle("BulkMail Studio Setup & Updater")]
[assembly: AssemblyProduct("BulkMail Studio")]
[assembly: AssemblyDescription("Standalone Installer and In-Place Updater for BulkMail Studio v$appVersion")]
[assembly: AssemblyVersion("$winVersion")]
[assembly: AssemblyFileVersion("$winVersion")]
[assembly: AssemblyInformationalVersion("$appVersion")]
"@
  Set-Content -Path $asmInfoPath -Value $asmContent -Encoding UTF8

  $installerCs = Join-Path $root "launcher\BulkMailInstaller.cs"
  & $csc /nologo /platform:x64 /target:winexe "/out:$versionedSetupExe" `
    /r:System.Windows.Forms.dll `
    /r:System.Drawing.dll `
    /r:System.IO.Compression.dll `
    /r:System.IO.Compression.FileSystem.dll `
    "/resource:$versionedZipPath,BulkMailPayload.zip" `
    "$installerCs" `
    "$asmInfoPath"
  if ($LASTEXITCODE -ne 0) { throw "csc.exe failed compiling Setup EXE" }
} finally {
  if (Test-Path $asmInfoPath) { Remove-Item -Force $asmInfoPath -ErrorAction SilentlyContinue }
}

Copy-Item $versionedSetupExe $latestSetupExe -Force
Remove-Item -Recurse -Force $stageRoot

Write-Host ""
Write-Host "Release v$appVersion artifacts built:"
Get-Item $versionedZipPath, $versionedSetupExe, $latestZipPath, $latestSetupExe | Select-Object Name, Length, LastWriteTime
