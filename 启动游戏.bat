@echo off
title Mystery Engine Launcher
echo ==========================================
echo   Mystery Engine - AI Mystery Game
echo ==========================================
echo.
echo Starting game server...

REM %~dp0 = this script's own folder, works on any machine
cd /d "%~dp0"

REM Start dev server in a minimized background window
start /min cmd /c "npm run dev"

REM Wait for server to boot, then open browser
timeout /t 5 /nobreak >nul
REM 通过已存在的 Explorer 打开浏览器：即使本窗口是管理员权限，也不会把浏览器拉成高权限实例
start "" explorer.exe "http://localhost:5173"

echo.
echo Game is running! Browser will open automatically.
echo You can close this window to stop the server.
echo.
pause
