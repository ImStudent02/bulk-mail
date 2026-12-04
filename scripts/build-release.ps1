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

Write-Host "[1/5] Building BulkMail Studio server & client..."
& npm.cmd run build
if ($LASTEXITCODE -ne 0) { throw "npm run build failed" }

Write-Host "[2/5] Compiling BulkMailStudio.exe tray launcher..."
& npm.cmd run build:exe
if ($LASTEXITCODE -ne 0) { throw "npm run build:exe failed" }

$releaseDir = Join-Path $root "release"
$stageRoot = Join-Path $releaseDir ".stage"
if (Test-Path $stageRoot) { Remove-Item -Recurse -Force $stageRoot }
New-Item -ItemType Directory -Force -Path $stageRoot | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $stageRoot "node") | Out-Null

Write-Host "[3/5] Staging production runtime & portable Node.js..."
Copy-Item (Join-Path $root "BulkMailStudio.exe") $stageRoot
Copy-Item (Join-Path $root "BulkMailStudio.ini") $stageRoot
Copy-Item (Join-Path $root "Start-BulkMail.bat") $stageRoot
Copy-Item (Join-Path $root "Create-Startup-Shortcut.bat") $stageRoot
Copy-Item (Join-Path $root "package.json") $stageRoot
Copy-Item (Join-Path $root "package-lock.json") $stageRoot
Copy-Item (Join-Path $root "dist") (Join-Path $stageRoot "dist") -Recurse
Copy-Item $NodePath (Join-Path $stageRoot "node\node.exe")

Push-Location $stageRoot
try {
  & npm.cmd ci --omit=dev --ignore-scripts --prefer-offline --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw "npm ci --omit=dev failed" }
} finally {
  Pop-Location
}

Write-Host "[4/5] Packaging portable bundle ZIP..."
$zipPath = Join-Path $releaseDir "BulkMailStudio-Portable.zip"
if (Test-Path $zipPath) { Remove-Item -Force $zipPath }
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory(
  $stageRoot,
  $zipPath,
  [System.IO.Compression.CompressionLevel]::Optimal,
  $false
)

Write-Host "[5/5] Compiling standalone BulkMailStudio-Setup.exe..."
$setupExe = Join-Path $releaseDir "BulkMailStudio-Setup.exe"
$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $csc)) { throw "C# compiler not found at $csc" }

& $csc /nologo /platform:x64 /target:winexe /out:$setupExe `
  /r:System.Windows.Forms.dll `
  /r:System.Drawing.dll `
  /r:System.IO.Compression.dll `
  /r:System.IO.Compression.FileSystem.dll `
  "/resource:$zipPath,BulkMailPayload.zip" `
  (Join-Path $root "launcher\BulkMailInstaller.cs")
if ($LASTEXITCODE -ne 0) { throw "csc.exe failed compiling Setup EXE" }

Remove-Item -Recurse -Force $stageRoot

Write-Host ""
Write-Host "Release artifacts built:"
Get-Item $zipPath, $setupExe | Select-Object Name, Length, LastWriteTime
