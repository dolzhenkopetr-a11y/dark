/* Shared client runtime: loads config, connects WebSocket with auto-reconnect,
   polls for a new cloudflared URL, and shows the maintenance overlay. */
const App = (function () {
  'use strict';

  let ws = null;
  let token = localStorage.getItem('dark_token') || null;
  let handlers = {};
  let cfg = { wsUrl: 'auto', status: 'online', message: '' };
  let reconnectTimer = null;
  let pollTimer = null;
  let intentionalClose = false;
  let overlay = null;

  async function fetchConfig() {
    try {
      const r = await fetch('/api/config', { cache: 'no-store' });
      if (r.ok) return await r.json();
    } catch (e) {}
    return {
      wsUrl: 'auto',
      status: 'maintenance',
      message:
        'Сайт сейчас на технических работах. Актуальный cloudflared IP: https://guest-hopefully-rap-next.trycloudflare.com',
    };
  }

  function resolveWsUrl(c) {
    if (c && c.wsUrl && c.wsUrl !== 'auto') {
      return c.wsUrl.replace(/^http/i, 'ws');
    }
    return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host;
  }

  function buildOverlay() {
    if (overlay) return overlay;
    overlay = document.createElement('div');
    overlay.className = 'overlay hidden';
    overlay.innerHTML =
      '<div class="box">' +
      '<div class="spinner"></div>' +
      '<h2>Переподключение…</h2>' +
      '<p class="muted" id="maint-msg"></p>' +
      '<button class="btn primary" id="maint-retry">Обновить</button>' +
      '</div>';
    document.body.appendChild(overlay);
    overlay.querySelector('#maint-retry').addEventListener('click', () => {
      hideMaintenance();
      reconnect();
    });
    return overlay;
  }

  function showMaintenance(message) {
    const o = buildOverlay();
    o.querySelector('#maint-msg').textContent = message || cfg.message || '';
    o.classList.remove('hidden');
  }
  function hideMaintenance() {
    if (overlay) overlay.classList.add('hidden');
  }

  async function connect() {
    cfg = await fetchConfig();
    const url = resolveWsUrl(cfg);
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      try { ws.close(); } catch (e) {}
    }
    ws = new WebSocket(url);
    ws.onopen = () => {
      hideMaintenance();
      if (handlers.onOpen) handlers.onOpen();
      if (token) send({ type: 'auth', token });
    };
    ws.onmessage = (e) => {
      let m;
      try { m = JSON.parse(e.data); } catch (err) { return; }
      if (handlers.onMessage) handlers.onMessage(m);
    };
    ws.onclose = () => {
      if (intentionalClose) return;
      if (handlers.onClose) handlers.onClose(cfg);
      showMaintenance(cfg.message);
      scheduleReconnect();
    };
    ws.onerror = () => {
      try { ws.close(); } catch (e) {}
    };
  }

  function scheduleReconnect() {
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connect, 4000);
  }

  function send(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
  }

  function startPolling() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(async () => {
      const newCfg = await fetchConfig();
      const oldUrl = resolveWsUrl(cfg);
      const newUrl = resolveWsUrl(newCfg);
      cfg = newCfg;
      // If the operator pushed a new cloudflared URL, reconnect everyone immediately.
      if (newUrl !== oldUrl) {
        showMaintenance(cfg.message);
        connect();
      } else if (cfg.status === 'maintenance' && (!ws || ws.readyState !== WebSocket.OPEN)) {
        showMaintenance(cfg.message);
      }
    }, 15000);
  }

  function init(h) {
    handlers = h || {};
    connect();
    startPolling();
  }

  return {
    init,
    send,
    fetchConfig,
    resolveWsUrl,
    showMaintenance,
    hideMaintenance,
    getToken: () => token,
    setToken: (t) => {
      token = t;
      if (t) localStorage.setItem('dark_token', t);
      else localStorage.removeItem('dark_token');
    },
    getConfig: () => cfg,
  };
})();
