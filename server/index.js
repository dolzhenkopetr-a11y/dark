'use strict';
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const express = require('express');
const WebSocket = require('ws');
const { Chess } = require('chess.js');
const Checkers = require('../public/js/checkers.js');

const db = require('./db');
const auth = require('./auth');
const { readConfig, writeConfig } = require('./config');
const ai = require('./ai');

const PORT = process.env.PORT || 3000;
const ADMIN_KEY = process.env.ADMIN_KEY || 'darkadmin';

const app = express();
app.use(express.json({ limit: '6mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

/* ----------------------------- REST API ----------------------------- */

app.post('/api/register', (req, res) => {
  const { login, password } = req.body || {};
  const r = db.createUser(login, password);
  if (r.error) return res.status(400).json({ error: r.error });
  const token = auth.makeToken(r.user.id);
  res.json({ token, user: r.user });
});

app.post('/api/login', (req, res) => {
  const { login, password } = req.body || {};
  const user = db.verify(login, password);
  if (!user) return res.status(401).json({ error: 'Неверный логин или пароль' });
  const token = auth.makeToken(user.id);
  res.json({ token, user });
});

function restAuth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  const id = auth.verifyToken(token);
  const user = id ? db.getUserById(id) : null;
  if (!user) return res.status(401).json({ error: 'unauthorized' });
  req.user = user;
  next();
}

app.get('/api/me', restAuth, (req, res) => res.json({ user: req.user }));

app.post('/api/avatar', restAuth, (req, res) => {
  const { dataUrl } = req.body || {};
  const m = /^data:(image\/\w+);base64,(.+)$/.exec(dataUrl || '');
  if (!m) return res.status(400).json({ error: 'bad image' });
  const ext = m[1].split('/')[1] === 'jpeg' ? 'jpg' : m[1].split('/')[1];
  if (!['png', 'jpg', 'gif', 'webp'].includes(ext)) return res.status(400).json({ error: 'bad type' });
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 3 * 1024 * 1024) return res.status(400).json({ error: 'too big' });
  const dir = path.join(__dirname, '..', 'public', 'avatars');
  fs.mkdirSync(dir, { recursive: true });
  const fpath = path.join(dir, req.user.id + '.' + ext);
  fs.writeFileSync(fpath, buf);
  const url = '/avatars/' + req.user.id + '.' + ext;
  const user = db.setAvatar(req.user.id, url);
  res.json({ url, user });
});

app.get('/api/config', (req, res) => res.json(readConfig()));

app.post('/api/admin/config', express.json(), (req, res) => {
  if (req.headers['x-admin-key'] !== ADMIN_KEY)
    return res.status(403).json({ error: 'bad admin key' });
  const cur = readConfig();
  const { wsUrl, status, message } = req.body || {};
  if (typeof wsUrl === 'string') cur.wsUrl = wsUrl;
  if (typeof status === 'string' && ['online', 'maintenance'].includes(status)) cur.status = status;
  if (typeof message === 'string') cur.message = message;
  writeConfig(cur);
  res.json(cur);
});

/* ----------------------------- Game core ----------------------------- */

const games = new Map(); // id -> game
const queues = { chess: new Set(), checkers: new Set() };

function send(ws, obj, onFlush) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    const data = JSON.stringify(obj);
    try {
      ws.send(data, (err) => {
        if (err) console.error('[SEND ERR]', err && err.message);
        else if (onFlush) onFlush();
      });
    } catch (e) {
      console.error('[SEND THROW]', e && e.message);
    }
  }
}

function broadcast(game, obj, onFlush) {
  for (const c of ['w', 'b']) {
    const ws = game.players[c];
    if (ws) send(ws, obj, c === 'w' ? onFlush : null);
  }
}
function randomId() {
  return crypto.randomBytes(8).toString('hex');
}
function eq(a, b) {
  if (Array.isArray(a) && Array.isArray(b)) return a[0] === b[0] && a[1] === b[1];
  return a === b;
}

function getState(game) {
  if (game.type === 'chess') {
    const legal = game.chess.moves({ verbose: true }).map((m) => ({
      from: m.from,
      to: m.to,
      promotion: m.promotion || null,
    }));
    return { fen: game.chess.fen(), turn: game.chess.turn(), legal, mustContinueFrom: null };
  }
  const legal = Checkers.legalMoves(game.board, game.turn, null).map((m) => ({
    from: m.from,
    to: m.to,
    capture: m.capture,
  }));
  return { board: game.board, turn: game.turn, legal, mustContinueFrom: game.mustContinueFrom };
}

function opponentInfo(game, color) {
  const opp = game.players[color === 'w' ? 'b' : 'w'];
  if (!opp) return { login: 'ИИ (бот)', avatar: null, color: color === 'w' ? 'b' : 'w' };
  return {
    login: opp.user ? opp.user.login : 'Игрок',
    avatar: opp.user ? opp.user.avatar : null,
    color: color === 'w' ? 'b' : 'w',
  };
}

function sendStart(ws, game, color) {
  send(ws, {
    type: 'start',
    game: game.type,
    gameId: game.id,
    color,
    orientation: color,
    isAi: !!game.isAi,
    state: getState(game),
    opponent: opponentInfo(game, color),
  });
}

function startGame(type, a, b) {
  const id = randomId();
  const aColor = Math.random() < 0.5 ? 'w' : 'b';
  const bColor = aColor === 'w' ? 'b' : 'w';
  const game = {
    id,
    type,
    players: { [aColor]: a, [bColor]: b },
    chess: type === 'chess' ? new Chess() : null,
    board: type === 'checkers' ? Checkers.newGame() : null,
    turn: 'w',
    mustContinueFrom: null,
    over: false,
    isAi: false,
  };
  games.set(id, game);
  a.gameId = id;
  a.color = aColor;
  b.gameId = id;
  b.color = bColor;
  queues.chess.delete(a);
  queues.chess.delete(b);
  queues.checkers.delete(a);
  queues.checkers.delete(b);
  sendStart(a, game, aColor);
  sendStart(b, game, bColor);
}

function startAiGame(ws) {
  const id = randomId();
  const game = {
    id,
    type: 'chess',
    players: { w: ws, b: null },
    chess: new Chess(),
    turn: 'w',
    over: false,
    isAi: true,
    aiColor: 'b',
  };
  games.set(id, game);
  ws.gameId = id;
  ws.color = 'w';
  sendStart(ws, game, 'w');
}

function findMatch(ws, type) {
  queues.chess.delete(ws);
  queues.checkers.delete(ws);
  const q = queues[type];
  q.add(ws);
  if (q.size >= 2) {
    const [a, b] = [...q];
    q.delete(a);
    q.delete(b);
    startGame(type, a, b);
  } else {
    send(ws, { type: 'queued', game: type });
  }
}

function cancelMatch(ws, type) {
  if (queues[type]) queues[type].delete(ws);
  send(ws, { type: 'canceled' });
}

function scheduleAi(game) {
  if (game.over) return;
  setTimeout(() => {
    if (game.over) return;
    const best = ai.chooseMove(game.chess, game.aiColor);
    if (!best) {
      game.over = true;
      send(game.players.w, { type: 'game_over', winner: 'w', result: 'ИИ не может сходить — вы победили!' });
      return;
    }
    const move = game.chess.move(best);
    if (!move) {
      game.over = true;
      send(game.players.w, { type: 'game_over', winner: 'w', result: 'ИИ ошибся — вы победили!' });
      return;
    }
    afterChessMove(game, move);
  }, 350);
}

function afterChessMove(game, move, onFlushed) {
  game.turn = game.chess.turn(); // keep game.turn in sync so turn checks & AI trigger work
  const over = game.chess.game_over();
  let winner = null;
  let result = null;
  if (over) {
    game.over = true;
    if (game.chess.in_checkmate()) {
      winner = game.chess.turn() === 'w' ? 'b' : 'w';
      result = (winner === 'w' ? 'Белые' : 'Чёрные') + ' победили матом';
    } else if (game.chess.in_stalemate()) {
      result = 'Ничья (пат)';
    } else {
      result = 'Ничья';
    }
  }
  broadcast(
    game,
    {
      type: 'move',
      from: move.from,
      to: move.to,
      promotion: move.promotion || null,
      san: move.san,
      fen: game.chess.fen(),
      turn: game.chess.turn(),
      legal: over
        ? []
        : game.chess.moves({ verbose: true }).map((m) => ({ from: m.from, to: m.to, promotion: m.promotion || null })),
      winner,
      result,
      over,
    },
    onFlushed
  );
  if (over) broadcast(game, { type: 'game_over', winner, result });
}

function handleMove(ws, msg) {
  const game = games.get(ws.gameId);
  if (!game || game.over) return;
  const me = ws.color;
  if (game.turn !== me) {
    send(ws, { type: 'error', message: 'Сейчас не ваш ход' });
    return;
  }

  if (game.type === 'chess') {
    const legal = game.chess.moves({ verbose: true });
    const mv = legal.find(
      (m) => m.from === msg.from && m.to === msg.to && (m.promotion || null) === (msg.promotion || null)
    );
    if (!mv) {
      send(ws, { type: 'error', message: 'Недопустимый ход' });
      return;
    }
    const move = game.chess.move(mv);
    afterChessMove(game, move, () => {
      // trigger the AI only after the player's move echo has been flushed
      if (game.isAi && !game.over && game.turn === game.aiColor) scheduleAi(game);
    });
  } else {
    // checkers
    if (game.mustContinueFrom && !eq(game.mustContinueFrom, msg.from)) {
      send(ws, { type: 'error', message: 'Сначала завершите взятие' });
      return;
    }
    const legal = Checkers.legalMoves(game.board, game.turn, game.mustContinueFrom);
    const mv = legal.find(
      (m) => eq(m.from, msg.from) && eq(m.to, msg.to)
    );
    if (!mv) {
      send(ws, { type: 'error', message: 'Недопустимый ход' });
      return;
    }
    const res = Checkers.applyMove(game.board, msg.from, msg.to);
    game.board = res.board;
    if (res.continueCapture) {
      game.mustContinueFrom = msg.to;
    } else {
      game.mustContinueFrom = null;
      game.turn = game.turn === 'w' ? 'b' : 'w';
    }
    const winner = Checkers.getWinner(game.board, game.turn);
    broadcast(game, {
      type: 'move',
      from: msg.from,
      to: msg.to,
      capture: mv.capture,
      board: game.board,
      turn: game.turn,
      mustContinueFrom: game.mustContinueFrom,
      legal: Checkers.legalMoves(game.board, game.turn, game.mustContinueFrom).map((m) => ({
        from: m.from,
        to: m.to,
        capture: m.capture,
      })),
      winner: winner || null,
      over: !!winner,
    });
    if (winner) {
      game.over = true;
      broadcast(game, {
        type: 'game_over',
        winner,
        result: (winner === 'w' ? 'Белые' : 'Чёрные') + ' победили',
      });
    }
  }
}

function handleResign(ws) {
  const game = games.get(ws.gameId);
  if (!game || game.over) return;
  const me = ws.color;
  const winner = me === 'w' ? 'b' : 'w';
  game.over = true;
  broadcast(game, {
    type: 'game_over',
    winner,
    result: (me === 'w' ? 'Белые' : 'Чёрные') + ' сдались',
  });
}

function handleMessage(ws, msg) {
  switch (msg.type) {
    case 'auth': {
      const id = auth.verifyToken(msg.token);
      if (id) {
        const user = db.getUserById(id);
        if (user) {
          ws.user = user;
          send(ws, { type: 'auth_ok', user });
          return;
        }
      }
      send(ws, { type: 'auth_error' });
      break;
    }
    case 'find':
      if (ws.user) findMatch(ws, msg.game);
      else send(ws, { type: 'error', message: 'Войдите в аккаунт, чтобы играть' });
      break;
    case 'cancel':
      cancelMatch(ws, msg.game);
      break;
    case 'move':
      handleMove(ws, msg);
      break;
    case 'resign':
      handleResign(ws);
      break;
    case 'ai':
      // AI mode works without an account (casual). Online matchmaking still requires login.
      startAiGame(ws);
      break;
    case 'ping':
      send(ws, { type: 'pong' });
      break;
  }
}

/* ----------------------------- WebSocket ----------------------------- */

const server = http.createServer(app);
const wss = new WebSocket.Server({ server, path: '/ws' });

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => (ws.isAlive = true));
  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch (e) {
      return;
    }
    handleMessage(ws, msg);
  });
  ws.on('close', () => {
    queues.chess.delete(ws);
    queues.checkers.delete(ws);
    const game = games.get(ws.gameId);
    if (game && !game.over) {
      game.over = true;
      const opp = game.players[ws.color === 'w' ? 'b' : 'w'];
      if (opp && opp !== ws) {
        send(opp, { type: 'opponent_left' });
        broadcast(game, { type: 'game_over', winner: ws.color === 'w' ? 'b' : 'w', result: 'Соперник вышел' });
      }
    }
  });
});

// keepalive
setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) return ws.terminate();
    ws.isAlive = false;
    try {
      ws.ping();
    } catch (e) {}
  });
}, 30000);

server.listen(PORT, () => {
  console.log('DARK server listening on http://localhost:' + PORT);
  console.log('WebSocket path: /ws');
});
