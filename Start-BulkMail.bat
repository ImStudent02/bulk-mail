@echo off
setlocal
cd /d "%~dp0"

if exist "%~dp0node\node.exe" set "PATH=%~dp0node;%PATH%"
if exist "E:\pc\programs\node-v26.13.1-win-x64\node.exe" set "PATH=E:\pc\programs\node-v26.13.1-win-x64;%PATH%"

if not exist "dist\server\index.js" (
  echo Building BulkMail Studio for first run...
  call npm.cmd run build
  if errorlevel 1 (
    echo.
    echo Build failed. Make sure Node.js is installed and run: npm install
    pause
    exit /b 1
  )
)

if not exist "BulkMailStudio.exe" (
  call npm.cmd run build:exe >nul 2>&1
)

if exist "BulkMailStudio.exe" (
  start "" "%~dp0BulkMailStudio.exe"
  exit /b 0
)

where node >nul 2>&1
if %errorlevel%==0 (
  if not defined PORT set "PORT=45730"
  node "dist\server\index.js"
) else (
  echo Node.js was not found. Please install Node.js LTS from https://nodejs.org/
  pause
  exit /b 1
)
