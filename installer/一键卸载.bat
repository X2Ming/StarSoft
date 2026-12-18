@echo off
chcp 65001 >nul
title StarSoft 星点柔焦 · 一键卸载
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0installer\uninstall.ps1"
echo.
pause
