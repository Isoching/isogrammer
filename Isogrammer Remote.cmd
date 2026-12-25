@echo off
setlocal
title Isogrammer Remote - Mac Word 1.2
chcp 65001 >nul
powershell.exe -NoLogo -NoProfile -File "%~dp0scripts\start-remote.ps1"
if errorlevel 1 pause
