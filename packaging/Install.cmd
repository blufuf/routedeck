@echo off
chcp 65001 >nul
title RouteDeck - установка
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
if errorlevel 1 (
  echo.
  echo Установка завершилась с ошибкой. Прочитайте сообщение выше.
  pause
)
