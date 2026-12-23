@echo off
REM One-click: bridge + console + danmaku (ASCII wrapper)
title Xiaoyu full stack
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0启动-全链路.ps1" %*
exit /b %ERRORLEVEL%
