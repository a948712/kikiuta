@echo off
rem Build the Kikiuta browser extension into dist\edge, dist\chrome, dist\firefox
cd /d "%~dp0"
node build.js %*
if errorlevel 1 (
  echo.
  echo Build failed. If kuromoji is missing, run: npm install
)
pause
