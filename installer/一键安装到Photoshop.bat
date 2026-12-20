@echo off
chcp 65001 >nul
title StarSoft 星点柔焦 · 一键安装到 Photoshop
echo 正在启动 StarSoft 自动安装程序...
echo.
set "sd=%~dp0installer"
if exist "%~dp0common.ps1" set "sd=%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%sd%\install.ps1"
echo.
set "rc=%errorlevel%"
pause
exit /b %rc%
