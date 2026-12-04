@echo off
setlocal
cd /d "%~dp0"

if exist "E:\pc\programs\node-v26.13.1-win-x64\node.exe" set "PATH=E:\pc\programs\node-v26.13.1-win-x64;%PATH%"

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\build-release.ps1"
if errorlevel 1 (
  echo.
  echo Installer build failed.
  pause
  exit /b 1
)

echo.
echo Open release\ folder to share BulkMailStudio-Setup.exe or BulkMailStudio-Portable.zip!
explorer "%~dp0release"
pause
