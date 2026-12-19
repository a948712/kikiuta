@echo off
rem Build the Kikiuta browser extension into dist\edge, dist\chrome, dist\firefox
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js not found. Please install it from https://nodejs.org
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

node build.js %*
if errorlevel 1 (
  echo.
  echo [ERROR] Build failed. Please take a screenshot of this window.
)
pause
