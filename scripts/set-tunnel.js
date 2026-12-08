#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
}
const url = process.argv[2];
const adminUrl = process.env.DARKBOARD_ADMIN_URL || 'http://127.0.0.1:3000';
const token = process.env.TUNNEL_ADMIN_TOKEN;
if (!url || !/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(url)) {
  console.error('Использование: npm run set-tunnel -- https://ваш-домен.trycloudflare.com');
  process.exit(2);
}
if (!token) {
  console.error('Сначала задайте TUNNEL_ADMIN_TOKEN в окружении сервера и консоли.');
  process.exit(2);
}
(async () => {
  try {
    const response = await fetch(`${adminUrl.replace(/\/$/, '')}/api/admin/tunnel`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-admin-token': token },
      body: JSON.stringify({ url }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
    console.log(`Адрес сохранён: ${data.apiUrl}`);
    console.log('Проверьте адрес из приватного окна. Для автоматического обновления ссылок у всех нужен стабильный основной домен/конфиг-сервис.');
  } catch (error) {
    console.error(`Не удалось обновить адрес: ${error.message}`);
    process.exitCode = 1;
  }
})();
