@echo off
chcp 65001 >nul
title Sbornik statey
echo ========================================
echo   Sbornik statey - zapusk
echo ========================================
echo.
echo 1) Zapusk servera (okno ostanetsya otkrytym)...
start "Sbornik: server" cmd /c "npm start"
echo 2) Ozhidaem 2 sek...
timeout /t 2 /nobreak >nul
echo 3) Zapusk cloudflared...
echo    Skopiruy adres https://....trycloudflare.com i otprav lyudyam!
cloudflared tunnel --url http://localhost:3000
pause
