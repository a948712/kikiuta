@echo off
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js not found. Please install it from https://nodejs.org
  pause
  exit /b 1
)

node -e "const v=process.versions.node.split('.').map(Number);process.exit(v[0]>22||(v[0]===22&&v[1]>=12)?0:1)"
if errorlevel 1 (
  echo [ERROR] Node.js is too old. Please install the latest LTS from https://nodejs.org ^(22.12 or newer^)
  pause
  exit /b 1
)

echo Checking packages...
call npm install --no-audit --no-fund --loglevel=error
if errorlevel 1 (
  echo [ERROR] npm install failed. Please take a screenshot of this window.
  pause
  exit /b 1
)

node setup-electron.js
if errorlevel 1 (
  echo [ERROR] Electron setup failed. Please take a screenshot of this window.
  pause
  exit /b 1
)

echo Starting...
call npm start
if errorlevel 1 pause
