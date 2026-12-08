'use strict';
/* DARK — main site client (auth, lobby, matchmaking, online play). */

let me = null; // { id, login, avatar }
let mode = 'chess';
let game = null; // active game state
let selected = null; // chess: square string; checkers: [r,c]

const $ = (id) => document.getElementById(id);

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2600);
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function eq(a, b) {
  if (Array.isArray(a) && Array.isArray(b)) return a[0] === b[0] && a[1] === b[1];
  return a === b;
}

/* ---------------- Profile / auth UI ---------------- */

function showSection(name) {
  $('auth-section').classList.toggle('hidden', name !== 'auth');
  $('lobby-section').classList.toggle('hidden', name !== 'lobby');
  $('game-section').classList.toggle('hidden', name !== 'game');
}

function renderProfile() {
  const el = $('profile');
  if (!me) {
    el.innerHTML = '<span class="badge">гость</span>';
    return;
  }
  const av = me.avatar
    ? `<img class="avatar show" id="av-img" src="${me.avatar}" alt="avatar">`
    : `<div class="avatar-fallback" id="av-img">${escapeHtml(me.login[0].toUpperCase())}</div>`;
  el.innerHTML =
    av +
    `<span class="small">${escapeHtml(me.login)}</span>` +
    `<button class="btn ghost small" id="logout-btn">выйти</button>` +
    `<input type="file" id="av-file" accept="image/*" style="display:none">`;
  $('av-img').addEventListener('click', () => $('av-file').click());
  $('av-file').addEventListener('change', onAvatarChange);
  $('logout-btn').addEventListener('click', logout);
}

async function loadMe() {
  const token = App.getToken();
  if (!token) {
    me = null;
    renderProfile();
    showSection('auth');
    return;
  }
  try {
    const r = await fetch('/api/me', { headers: { Authorization: 'Bearer ' + token } });
    if (!r.ok) throw 0;
    const data = await r.json();
    me = data.user;
    renderProfile();
    showSection('lobby');
  } catch (e) {
    App.setToken(null);
    me = null;
    renderProfile();
    showSection('auth');
  }
}

async function onAvatarChange(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    const token = App.getToken();
    try {
      const r = await fetch('/api/avatar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ dataUrl: reader.result }),
      });
      const data = await r.json();
      if (data.user) {
        me = data.user;
        renderProfile();
        toast('Аватар обновлён');
      } else toast(data.error || 'Ошибка');
    } catch (err) {
      toast('Не удалось загрузить аватар');
    }
  };
  reader.readAsDataURL(file);
}

function logout() {
  App.setToken(null);
  me = null;
  game = null;
  renderProfile();
  showSection('auth');
}

async function doRegister() {
  const login = $('reg-login').value.trim();
  const password = $('reg-pass').value;
  const r = await fetch('/api/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login, password }),
  });
  const data = await r.json();
  if (data.token) {
    App.setToken(data.token);
    me = data.user;
    renderProfile();
    showSection('lobby');
    toast('Аккаунт создан');
  } else toast(data.error || 'Ошибка регистрации');
}

async function doLogin() {
  const login = $('login-login').value.trim();
  const password = $('login-pass').value;
  const r = await fetch('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login, password }),
  });
  const data = await r.json();
  if (data.token) {
    App.setToken(data.token);
    me = data.user;
    renderProfile();
    showSection('lobby');
    toast('Добро пожаловать, ' + data.user.login);
  } else toast(data.error || 'Ошибка входа');
}

/* ---------------- Lobby ---------------- */

function selectMode(m) {
  mode = m;
  document.querySelectorAll('.mode-card').forEach((c) => c.classList.toggle('active', c.dataset.mode === m));
}

function startSearch() {
  $('play-btn').disabled = true;
  $('searching').classList.remove('hidden');
  App.send({ type: 'find', game: mode });
}
function cancelSearch() {
  $('searching').classList.add('hidden');
  $('play-btn').disabled = false;
  App.send({ type: 'cancel', game: mode });
}

/* ---------------- Game rendering ---------------- */

function chessView(fen) {
  const fb = BoardUI.parseFen(fen);
  return fb.map((row) => row.map((p) => (p ? { glyph: BoardUI.chessGlyph(p.piece, p.color), color: p.color } : null)));
}
function checkersView(board) {
  return board.map((row) =>
    row.map((p) => (p ? { glyph: p.k ? '★' : '●', color: p.c } : null))
  );
}

function highlightsForSelected() {
  const set = new Set();
  if (!selected || !game) return set;
  for (const m of game.state.legal) {
    if (eq(m.from, selected)) set.add(m.to[0] + ',' + m.to[1]);
  }
  return set;
}

function renderBoard() {
  if (!game) return;
  const view = game.type === 'chess' ? chessView(game.state.fen) : checkersView(game.state.board);
  const selRC =
    game.type === 'chess' && selected ? BoardUI.squareToRC(selected) : selected ? selected : null;
  const last = game.lastMove || null;
  BoardUI.render($('board'), {
    view,
    orientation: game.orientation,
    highlights: highlightsForSelected(),
    selected: selRC,
    lastMove: last,
    onClick: onCellClick,
  });
  renderTurnBanner();
}

function renderTurnBanner() {
  const banner = $('turn-banner');
  const yourTurn = game.state.turn === game.color && !game.over;
  const who = game.state.turn === 'w' ? 'Белые' : 'Чёрные';
  if (game.over) {
    banner.textContent = game.resultText || 'Игра окончена';
    return;
  }
  banner.innerHTML = yourTurn
    ? '<span style="color:var(--ok)">Твой ход</span> · ' + who
    : 'Ход соперника · ' + who;
  if (game.type === 'checkers' && game.state.mustContinueFrom && yourTurn) {
    banner.innerHTML += ' <span class="badge">заверши взятие</span>';
  }
}

function renderOpponent() {
  const o = game.opponent;
  const av = o && o.avatar
    ? `<img class="avatar show" src="${o.avatar}">`
    : `<div class="avatar-fallback">${o ? escapeHtml(o.login[0].toUpperCase()) : '?'}</div>`;
  $('opp-info').innerHTML = av + `<div><div>${o ? escapeHtml(o.login) : '—'}</div><div class="muted small">соперник</div></div>`;
}

/* ---------------- Interaction ---------------- */

function onCellClick(r, c) {
  if (!game || game.over) return;
  if (game.state.turn !== game.color) return; // not your turn
  const key = game.type === 'chess' ? BoardUI.rcToSquare(r, c) : [r, c];

  // If a piece is selected and this cell is a legal target -> move
  if (selected) {
    const isTarget = game.state.legal.some((m) => eq(m.from, selected) && eq(m.to, key));
    if (isTarget) {
      doMove(selected, key);
      return;
    }
  }

  // Otherwise try to select this piece (if it has legal moves from here)
  const hasMoves = game.state.legal.some((m) => eq(m.from, key));
  if (hasMoves) {
    selected = key;
    renderBoard();
  } else {
    selected = null;
    renderBoard();
  }
}

function doMove(from, to) {
  const promos = game.state.legal
    .filter((m) => eq(m.from, from) && eq(m.to, to) && m.promotion)
    .map((m) => m.promotion);
  selected = null;
  if (promos.length) {
    showPromo((promotion) => App.send({ type: 'move', from, to, promotion }));
  } else {
    App.send({ type: 'move', from, to });
  }
  renderBoard();
}

function showPromo(cb) {
  const o = document.createElement('div');
  o.className = 'modal';
  o.innerHTML =
    '<div class="box card"><h2>Превращение пешки</h2><div class="promo">' +
    ['q', 'r', 'b', 'n'].map((p) => `<div class="p" data-p="${p}">${BoardUI.chessGlyph(p, 'w')}</div>`).join('') +
    '</div></div>';
  document.body.appendChild(o);
  o.querySelectorAll('.p').forEach((el) =>
    el.addEventListener('click', () => {
      o.remove();
      cb(el.dataset.p);
    })
  );
}

/* ---------------- WebSocket messages ---------------- */

function onMessage(m) {
  switch (m.type) {
    case 'auth_ok':
      me = m.user;
      renderProfile();
      break;
    case 'queued':
      $('searching').classList.remove('hidden');
      $('play-btn').disabled = true;
      break;
    case 'canceled':
      $('searching').classList.add('hidden');
      $('play-btn').disabled = false;
      break;
    case 'start':
      setupGame(m);
      break;
    case 'move':
      applyMove(m);
      break;
    case 'opponent_left':
      toast('Соперник вышел');
      break;
    case 'game_over':
      if (game) {
        game.over = true;
        game.resultText = m.result || (m.winner ? (m.winner === game.color ? 'Ты победил!' : 'Ты проиграл') : 'Ничья');
        renderTurnBanner();
      }
      toast(m.result || 'Игра окончена');
      break;
    case 'error':
      toast(m.message);
      break;
  }
}

function setupGame(m) {
  game = {
    type: m.game,
    color: m.color,
    orientation: m.orientation,
    isAi: !!m.isAi,
    opponent: m.opponent,
    state: m.state,
    lastMove: null,
    over: false,
    resultText: null,
  };
  selected = null;
  $('searching').classList.add('hidden');
  $('play-btn').disabled = false;
  showSection('game');
  renderOpponent();
  renderBoard();
}

function applyMove(m) {
  if (!game) return;
  if (game.type === 'chess') {
    game.state.fen = m.fen;
    game.state.turn = m.turn;
    game.state.legal = m.legal || [];
    game.lastMove = [BoardUI.squareToRC(m.from), BoardUI.squareToRC(m.to)];
    if (m.over) {
      game.over = true;
      game.resultText = m.result;
    }
  } else {
    game.state.board = m.board;
    game.state.turn = m.turn;
    game.state.legal = m.legal || [];
    game.state.mustContinueFrom = m.mustContinueFrom || null;
    game.lastMove = [m.from, m.to];
    if (m.over) {
      game.over = true;
      game.resultText = m.result;
    }
  }
  selected = null;
  renderBoard();
}

function resign() {
  if (game && !game.over) App.send({ type: 'resign' });
}
function leaveGame() {
  game = null;
  selected = null;
  showSection('lobby');
}

/* ---------------- Admin panel ---------------- */

function openAdmin() {
  const modal = $('admin-modal');
  modal.classList.remove('hidden');
  App.fetchConfig().then((cfg) => {
    $('admin-status').value = cfg.status || 'online';
    $('admin-message').value = cfg.message || '';
    $('admin-url').value = '';
  });
}
async function applyAdmin() {
  const key = $('admin-key').value.trim();
  const url = $('admin-url').value.trim();
  const status = $('admin-status').value;
  const message = $('admin-message').value.trim();
  const body = {};
  if (url) body.wsUrl = url.replace(/\/+$/, '');
  body.status = status;
  if (message) body.message = message;
  try {
    const r = await fetch('/api/admin/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-key': key },
      body: JSON.stringify(body),
    });
    const data = await r.json();
    if (data.wsUrl) toast('URL обновлён: ' + data.wsUrl);
    else toast(data.error || 'Готово');
  } catch (e) {
    toast('Ошибка запроса');
  }
}

/* ---------------- Wire up ---------------- */

function init() {
  $('login-btn').addEventListener('click', doLogin);
  $('reg-btn').addEventListener('click', doRegister);
  $('play-btn').addEventListener('click', startSearch);
  $('cancel-btn').addEventListener('click', cancelSearch);
  $('resign-btn').addEventListener('click', resign);
  $('leave-btn').addEventListener('click', leaveGame);
  document.querySelectorAll('.mode-card').forEach((c) =>
    c.addEventListener('click', () => selectMode(c.dataset.mode))
  );
  $('gearBtn').addEventListener('click', openAdmin);
  $('admin-close').addEventListener('click', () => $('admin-modal').classList.add('hidden'));
  $('admin-apply').addEventListener('click', applyAdmin);
  $('admin-use-origin').addEventListener('click', () => ($('admin-url').value = location.origin));

  App.init({ onMessage, onOpen: () => {}, onClose: () => {} });
  loadMe();
}

document.addEventListener('DOMContentLoaded', init);
