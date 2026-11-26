@echo off
title Douyin-live
rem DaFeiYu douyin live - one-click launcher
rem Usage: double-click this file. Fill roomId in config.json first,
rem        or run "node lib\find-room.mjs" while streaming to auto-find it.
rem In Live Companion: add window capture - select the window named
rem        "dafeiyu zhibo jian" (the scene window), audio = desktop sound.
cd /d %~dp0
echo Starting dafeiyu-live module...
echo (Closing this window stops the module. Use stop-all.bat to close everything.)
echo Enabling self-check watchdog (every 1 minute, hidden)...
schtasks /Change /TN DafeiyuLiveSelfCheck /ENABLE >nul
node run-live.mjs %*
echo.
echo ===== Module exited. Press any key to close =====
pause >nul
