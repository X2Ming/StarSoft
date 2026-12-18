@echo off
chcp 65001 >nul
title StarSoft 星点柔焦 · 一键安装到 Photoshop
echo 正在启动 StarSoft 自动安装程序...
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0installer\install.ps1"
echo.
pause
