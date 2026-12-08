'use strict';
// Runtime configuration: current backend URL (cloudflared tunnel), status and maintenance message.
// This is what lets the operator push a NEW temporary cloudflared IP to every visitor.
const fs = require('fs');
const path = require('path');

const CONFIG_PATH = path.join(__dirname, '..', 'data', 'config.json');

const DEFAULT = {
  // 'auto' means "use the same origin the page was loaded from" (best when the
  // whole site + api + websocket are served through the same cloudflared tunnel).
  wsUrl: 'auto',
  status: 'online', // 'online' | 'maintenance'
  message:
    'Сайт сейчас на технических работах. Актуальный cloudflared IP: https://guest-hopefully-rap-next.trycloudflare.com',
};

function ensure() {
  const dir = path.dirname(CONFIG_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(CONFIG_PATH)) {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(DEFAULT, null, 2));
  }
}

function readConfig() {
  try {
    ensure();
    const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    return Object.assign({}, DEFAULT, cfg);
  } catch (e) {
    return Object.assign({}, DEFAULT);
  }
}

function writeConfig(cfg) {
  ensure();
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2));
}

module.exports = { readConfig, writeConfig, DEFAULT, CONFIG_PATH };
