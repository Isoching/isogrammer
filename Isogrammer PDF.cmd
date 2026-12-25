@echo off
powershell.exe -NoProfile -File "%~dp0scripts\start-desktop.ps1" -Pdf
if errorlevel 1 pause
