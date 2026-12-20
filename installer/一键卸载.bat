@echo off
chcp 65001 >nul
title StarSoft 星点柔焦 · 一键卸载
set "sd=%~dp0installer"
if exist "%~dp0common.ps1" set "sd=%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%sd%\uninstall.ps1"
echo.
set "rc=%errorlevel%"
pause
exit /b %rc%
