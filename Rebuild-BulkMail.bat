@echo off
setlocal
cd /d "%~dp0"

if exist "%~dp0node\node.exe" set "PATH=%~dp0node;%PATH%"
if exist "E:\pc\programs\node-v26.13.1-win-x64\node.exe" set "PATH=E:\pc\programs\node-v26.13.1-win-x64;%PATH%"

echo Stopping any running BulkMailStudio tray launcher...
taskkill /IM BulkMailStudio.exe /F >nul 2>&1

echo.
echo [1/2] Building BulkMail Studio server and client...
call npm.cmd run build
if errorlevel 1 (
  echo.
  echo Production build failed.
  pause
  exit /b 1
)

echo.
echo [2/2] Compiling BulkMailStudio.exe launcher...
call npm.cmd run build:exe
if errorlevel 1 (
  echo.
  echo EXE build failed.
  pause
  exit /b 1
)

echo.
echo Built BulkMailStudio.exe and dist\ successfully!
echo If an old terminal dev server is still open on port 3000, close it before launching.
start "" "%~dp0BulkMailStudio.exe"
exit /b 0
