@echo off
REM One-click danmaku collector -> digital-human bridge (ASCII wrapper)
title Danmaku collector - digital human
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0danmaku\start-dh-collector.ps1"
echo.
echo   (Close this window or press Ctrl+C in the collector to stop)
if errorlevel 1 pause
exit /b %ERRORLEVEL%
