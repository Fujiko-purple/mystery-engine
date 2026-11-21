@echo off
setlocal
title Mystery Engine
cd /d "%~dp0"

set "PORT=5173"
set "BASE=http://localhost:%PORT%"
set "HEALTH=%BASE%/api/health"

rem ----- diagnostics: run this file with the word check to only report state -----
if /i "%~1"=="check" goto checkOnly

rem ----- 1. reuse a server that is already running (never start a second one) -----
call :checkServer
if "%STATE%"=="ours" goto ready
if "%STATE%"=="other" goto portTaken

rem ----- 2. start the server minimized: this launcher stays the only visible window -----
where node >nul 2>nul
if errorlevel 1 goto noNode
echo Starting game server...
start "Mystery Engine Server - keep this window open" /min cmd /k "title Mystery Engine Server & npm run dev"

rem ----- 3. wait until it really answers, then open the browser -----
set /a TRIES=0
:wait
call :checkServer
if "%STATE%"=="ours" goto ready
set /a TRIES+=1
if %TRIES% GEQ 40 goto noAnswer
timeout /t 1 /nobreak >nul
goto wait

:ready
start "" "%BASE%/"
echo.
echo Game is running: %BASE%/
echo To stop it, close the "Mystery Engine Server" window (minimized in the taskbar).
echo You can close this window.
echo.
pause
exit /b 0

:portTaken
echo.
echo Port %PORT% is used by something that is NOT this game.
echo Close that program (or its server window), then run this again.
echo If it is this project's own dev server started before this update, press Ctrl+C there first.
echo.
pause
exit /b 1

:noAnswer
echo.
echo The server did not answer on port %PORT% within 40 seconds.
echo Read the "Mystery Engine Server" window for the real error.
echo.
pause
exit /b 1

:noNode
echo.
echo Node.js was not found on this computer.
echo Install the LTS version from https://nodejs.org , then run this again.
echo.
pause
exit /b 1

:checkOnly
call :checkServer
echo STATE=%STATE%
exit /b 0

rem ----- helper: sets STATE to ours / other / none -----
:checkServer
set "STATE=none"
netstat -ano | findstr /c:":%PORT% " | findstr /c:"LISTENING" >nul
if errorlevel 1 exit /b 0
curl -s --max-time 2 "%HEALTH%" 2>nul | findstr /c:"mystery-engine" >nul
if errorlevel 1 (set "STATE=other") else (set "STATE=ours")
exit /b 0
