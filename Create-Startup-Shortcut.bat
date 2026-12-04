@echo off
setlocal
cd /d "%~dp0"

if exist "%~dp0node\node.exe" set "PATH=%~dp0node;%PATH%"
if exist "E:\pc\programs\node-v26.13.1-win-x64\node.exe" set "PATH=E:\pc\programs\node-v26.13.1-win-x64;%PATH%"

if not exist "BulkMailStudio.exe" (
  echo Compiling BulkMailStudio.exe...
  call npm.cmd run build:exe
  if errorlevel 1 (
    echo Failed to build BulkMailStudio.exe.
    pause
    exit /b 1
  )
)

if /i "%~1"=="remove" (
  "%~dp0BulkMailStudio.exe" --remove-shortcuts
  echo Removed Desktop and Windows Startup shortcuts for BulkMail Studio.
  echo.
  pause
  exit /b 0
)

"%~dp0BulkMailStudio.exe" --install-shortcuts
if errorlevel 1 (
  echo Could not create shortcuts.
  pause
  exit /b 1
)

echo Created shortcuts cleanly:
echo   1. Desktop:          "%USERPROFILE%\Desktop\BulkMail Studio.lnk"
echo   2. Windows Startup:  "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\BulkMail Studio Background.lnk"
echo.
echo Tip: Run "Create-Startup-Shortcut.bat remove" anytime to delete both shortcuts.
pause
