@echo off
rem Kikiuta web version: build and deploy to Cloudflare Workers
cd /d "%~dp0"
where node >/dev/null 2>/dev/null || (echo Node.js not found. Please install Node.js first. & pause & exit /b 1)
call npm install || (pause & exit /b 1)
call npx wrangler whoami | find "You are logged in" >/dev/null || call npx wrangler login
call npm run deploy
pause
