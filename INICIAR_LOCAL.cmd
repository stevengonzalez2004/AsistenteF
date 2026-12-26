@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0local.ps1" local
if errorlevel 1 pause
