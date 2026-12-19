@echo off
rem Kikiuta web version: build and deploy to Cloudflare Workers
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js not found. Please install Node.js first. & pause & exit /b 1)
call npm install || (pause & exit /b 1)
call npx wrangler whoami | find "You are logged in" >nul || call npx wrangler login
call npm run deploy
pause
