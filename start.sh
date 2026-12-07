#!/usr/bin/env bash
# Запуск сервера + cloudflared одной командой (Linux/macOS)
set -e
cd "$(dirname "$0")"
echo "Запуск сервера..."
npm start &
SERVER_PID=$!
sleep 2
echo "Запуск cloudflared. Скопируй адрес https://....trycloudflare.com и отправь людям!"
cloudflared tunnel --url http://localhost:3000
kill $SERVER_PID 2>/dev/null || true
