@echo off
chcp 65001 >nul
title RouteDeck - доступ с телефона
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0AllowPhone.ps1" %*
if errorlevel 1 pause
