$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$pkg = Get-Content (Join-Path $root "package.json") -Raw | ConvertFrom-Json
$appVersion = [string]$pkg.version
if (-not $appVersion) { $appVersion = "0.3.0" }

$cleanNum = ($appVersion -replace '[^0-9.].*$', '')
$parts = $cleanNum.Split('.') | Where-Object { $_ -ne '' }
while ($parts.Count -lt 4) { $parts += '0' }
$winVersion = ($parts[0..3] -join '.')

$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $csc)) { throw "C# compiler not found at $csc" }

$asmInfoPath = Join-Path ([System.IO.Path]::GetTempPath()) ("BulkMailStudio.AsmInfo." + [guid]::NewGuid().ToString("N") + ".cs")
try {
  $asmContent = @"
using System.Reflection;
[assembly: AssemblyTitle("BulkMail Studio")]
[assembly: AssemblyProduct("BulkMail Studio")]
[assembly: AssemblyDescription("Local-first Bulk Email Hub & Tray Server")]
[assembly: AssemblyVersion("$winVersion")]
[assembly: AssemblyFileVersion("$winVersion")]
[assembly: AssemblyInformationalVersion("$appVersion")]
"@
  Set-Content -Path $asmInfoPath -Value $asmContent -Encoding UTF8

  $outExe = Join-Path $root "BulkMailStudio.exe"
  $launcherCs = Join-Path $root "launcher\BulkMailStudio.cs"

  & $csc /nologo /platform:x64 /target:winexe "/out:$outExe" `
    /r:System.Windows.Forms.dll `
    /r:System.Drawing.dll `
    "$launcherCs" `
    "$asmInfoPath"
  if ($LASTEXITCODE -ne 0) { throw "csc.exe failed compiling BulkMailStudio.exe" }
  Write-Host "Built BulkMailStudio.exe v$appVersion ($winVersion)"
} finally {
  if (Test-Path $asmInfoPath) { Remove-Item -Force $asmInfoPath -ErrorAction SilentlyContinue }
}
