const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { Server } = require('socket.io');
const { Chess } = require('chess.js');

// Load a simple .env file without a runtime dependency; shell variables take precedence.
const envFile = path.join(__dirname, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, '');
  }
}

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: true, credentials: true } });
const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;
const STORE_DIR = path.join(ROOT, 'data');
const STORE_FILE = path.join(STORE_DIR, 'store.json');
const COOKIE = 'darkboard_session';
const sessions = new Map();
const queue = { chess: [], checkers: [] };
const games = new Map();
let publicApiUrl = process.env.PUBLIC_API_URL || '';

fs.mkdirSync(STORE_DIR, { recursive: true });
if (!fs.existsSync(STORE_FILE)) fs.writeFileSync(STORE_FILE, JSON.stringify({ users: [] }, null, 2));
function loadStore() {
  try { return JSON.parse(fs.readFileSync(STORE_FILE, 'utf8')); }
  catch { return { users: [] }; }
}
function saveStore(data) { fs.writeFileSync(STORE_FILE, JSON.stringify(data, null, 2), { mode: 0o600 }); }
function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  return new Promise((resolve, reject) => crypto.scrypt(password, salt, 64, (e, key) => e ? reject(e) : resolve(`${salt}:${key.toString('hex')}`)));
}
async function verifyPassword(password, stored) {
  const [salt, expected] = String(stored).split(':');
  if (!salt || !expected) return false;
  const actual = Buffer.from((await hashPassword(password, salt)).split(':')[1], 'hex');
  const wanted = Buffer.from(expected, 'hex');
  return actual.length === wanted.length && crypto.timingSafeEqual(actual, wanted);
}
function cookieValue(req) {
  const raw = req.headers.cookie || '';
  const entry = raw.split(';').map(x => x.trim()).find(x => x.startsWith(COOKIE + '='));
  return entry ? decodeURIComponent(entry.slice(COOKIE.length + 1)) : '';
}
function currentUser(req) {
  const id = sessions.get(cookieValue(req));
  return id ? loadStore().users.find(u => u.id === id) || null : null;
}
function safeUser(user) { return user && { id: user.id, username: user.username, avatar: user.avatar || '' }; }
function auth(req, res, next) {
  const user = currentUser(req);
  if (!user) return res.status(401).json({ error: 'Войдите в аккаунт, чтобы продолжить.' });
  req.user = user; next();
}
app.use((req, res, next) => {
  const origin = req.get('origin');
  if (origin) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Access-Control-Allow-Credentials', 'true'); res.setHeader('Vary', 'Origin'); }
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Admin-Token');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: '2mb' }));
app.get('/api/config', (_req, res) => res.json({ apiUrl: publicApiUrl, maintenance: false }));
app.get('/api/me', (req, res) => res.json({ user: safeUser(currentUser(req)) }));
app.post('/api/register', async (req, res) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  if (!/^[\p{L}\p{N}_-]{3,20}$/u.test(username)) return res.status(400).json({ error: 'Ник: от 3 до 20 букв, цифр, _ или -.' });
  if (password.length < 8 || password.length > 128) return res.status(400).json({ error: 'Пароль должен содержать минимум 8 символов.' });
  const db = loadStore();
  if (db.users.some(u => u.username.toLowerCase() === username.toLowerCase())) return res.status(409).json({ error: 'Такой ник уже занят.' });
  const user = { id: crypto.randomUUID(), username, passwordHash: await hashPassword(password), avatar: '', createdAt: new Date().toISOString() };
  db.users.push(user); saveStore(db);
  const token = crypto.randomBytes(32).toString('hex'); sessions.set(token, user.id);
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=${process.env.NODE_ENV === 'production' ? 'None' : 'Lax'}; Path=/; Max-Age=2592000${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
  res.json({ user: safeUser(user) });
});
app.post('/api/login', async (req, res) => {
  const db = loadStore();
  const user = db.users.find(u => u.username.toLowerCase() === String(req.body.username || '').trim().toLowerCase());
  if (!user || !(await verifyPassword(String(req.body.password || ''), user.passwordHash))) return res.status(401).json({ error: 'Неверный ник или пароль.' });
  const token = crypto.randomBytes(32).toString('hex'); sessions.set(token, user.id);
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=${process.env.NODE_ENV === 'production' ? 'None' : 'Lax'}; Path=/; Max-Age=2592000${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
  res.json({ user: safeUser(user) });
});
app.post('/api/logout', (req, res) => { sessions.delete(cookieValue(req)); res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`); res.json({ ok: true }); });
app.post('/api/avatar', auth, (req, res) => {
  const data = String(req.body.data || '');
  if (!/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(data) || data.length > 1_400_000) return res.status(400).json({ error: 'Выберите изображение до 1 МБ (PNG, JPEG, WEBP или GIF).' });
  const db = loadStore(); const user = db.users.find(u => u.id === req.user.id); user.avatar = data; saveStore(db); res.json({ user: safeUser(user) });
});
// Configure the API endpoint used by this server. Secure this with TUNNEL_ADMIN_TOKEN before exposing it.
app.post('/api/admin/tunnel', (req, res) => {
  if (!process.env.TUNNEL_ADMIN_TOKEN) return res.status(503).json({ error: 'Установите TUNNEL_ADMIN_TOKEN на сервере.' });
  if (req.get('x-admin-token') !== process.env.TUNNEL_ADMIN_TOKEN) return res.status(403).json({ error: 'Нет доступа.' });
  const url = String(req.body.url || '').trim();
  if (url && !/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(url)) return res.status(400).json({ error: 'Нужен HTTPS URL без пути, например https://example.trycloudflare.com' });
  publicApiUrl = url; res.json({ ok: true, apiUrl: publicApiUrl });
});
app.use(express.static(path.join(ROOT, 'public')));
app.get('/ai', (_req, res) => res.sendFile(path.join(ROOT, 'public', 'ai.html')));
app.get('*splat', (_req, res) => res.sendFile(path.join(ROOT, 'public', 'index.html')));

function socketUser(socket) {
  const id = sessions.get(socket.handshake.auth?.token || cookieValue({ headers: { cookie: socket.handshake.headers.cookie || '' } }));
  return id ? loadStore().users.find(u => u.id === id) || null : null;
}
function cleanQueue() { for (const type of Object.keys(queue)) queue[type] = queue[type].filter(x => x.connected && !x.gameId); }
function boardOf(game) { return game.type === 'chess' ? game.chess.board() : game.board; }
function checkersMoves(game, color) {
  const captures = [], normal = [], b = game.board;
  for (let r=0;r<8;r++) for(let c=0;c<8;c++) {
    const p=b[r][c]; if(!p || p.color!==color) continue;
    const dirs=p.king?[-1,1]:(color==='w'?[-1]:[1]);
    for(const dr of dirs) for(const dc of [-1,1]) {
      const nr=r+dr,nc=c+dc;
      if(nr<0||nr>7||nc<0||nc>7) continue;
      if(b[nr][nc] && b[nr][nc].color!==color) {
        const jr=r+dr*2,jc=c+dc*2;
        if(jr>=0&&jr<8&&jc>=0&&jc<8&&!b[jr][jc]) captures.push({from:[r,c],to:[jr,jc],capture:[nr,nc]});
      } else if(!b[nr][nc]) normal.push({from:[r,c],to:[nr,nc]});
    }
  }
  return captures.length ? captures : normal;
}
function legalMoves(game,color) {
  if (game.type === 'chess') return game.chess.moves({ verbose: true }).filter(m => game.turn === color).map(m => ({from:m.from,to:m.to,promotion:m.promotion}));
  return checkersMoves(game,color).map(m => ({ from: `${m.from[0]}${m.from[1]}`, to: `${m.to[0]}${m.to[1]}` }));
}
function stateFor(game) {
  const turn = game.type === 'chess' ? game.chess.turn() : game.turn;
  let status = 'playing', result = '';
  if (game.type === 'chess') {
    if (game.chess.isCheckmate()) { status='finished'; result=`Мат. Победили ${turn==='w'?'чёрные':'белые'}.`; }
    else if(game.chess.isDraw()) { status='finished'; result='Ничья.'; }
    else if(game.chess.isCheck()) result='Шах';
  } else {
    const moves=checkersMoves(game,turn);
    if(!moves.length) {status='finished';result=`Победили ${turn==='w'?'чёрные':'белые'} — ходов больше нет.`;}
    else if(game.piecesLeft.w===0||game.piecesLeft.b===0){status='finished';result=`Победили ${game.piecesLeft.w?'белые':'чёрные'}.`;}
  }
  return { type:game.type, board:boardOf(game), turn, status, result, fen:game.type==='chess'?game.chess.fen():null, legal:status==='playing'?legalMoves(game,turn):[] };
}
function emitState(game) {
  const state=stateFor(game);
  for(const [color,socketId] of Object.entries(game.players)) {
    const socket=io.sockets.sockets.get(socketId); if(socket) socket.emit('game:state',{...state,color,opponent:game.names[color==='w'?'b':'w']});
  }
  if(state.status==='finished') {
    game.finished=true;
    for (const socketId of Object.values(game.players)) {
      const playerSocket = io.sockets.sockets.get(socketId);
      if (playerSocket && playerSocket.gameId === game.id) playerSocket.gameId = null;
    }
  }
}
function createGame(type,a,b,isAi=false) {
  const game={id:crypto.randomUUID(),type,players:{w:a.id,b:b?.id||'AI'},names:{w:a.user.username,b:b?.user.username||'Тёмный бот'},turn:'w',finished:false,isAi,chess:type==='chess'?new Chess():null,board:type==='checkers'?initialCheckers():null,piecesLeft:{w:12,b:12}};
  games.set(game.id,game); a.gameId=game.id; a.join(game.id);
  if(b){b.gameId=game.id;b.join(game.id);}
  for(const [color,socketId] of Object.entries(game.players)){const s=io.sockets.sockets.get(socketId);if(s)s.emit('game:found',{gameId:game.id,type,color,opponent:game.names[color==='w'?'b':'w'],ai:isAi});}
  emitState(game); return game;
}
function initialCheckers(){const b=Array.from({length:8},()=>Array(8).fill(null)); for(let r=0;r<3;r++)for(let c=0;c<8;c++)if((r+c)%2===1)b[r][c]={color:'b',king:false};for(let r=5;r<8;r++)for(let c=0;c<8;c++)if((r+c)%2===1)b[r][c]={color:'w',king:false};return b;}
function checkersMove(game,from,to){
  const fr=Number(from[0]),fc=Number(from[1]),tr=Number(to[0]),tc=Number(to[1]);
  const options=checkersMoves(game,game.turn);const move=options.find(m=>m.from[0]===fr&&m.from[1]===fc&&m.to[0]===tr&&m.to[1]===tc);
  if(!move)return false;
  const piece=game.board[fr][fc];game.board[fr][fc]=null;game.board[tr][tc]=piece;
  if(move.capture){game.board[move.capture[0]][move.capture[1]]=null;game.piecesLeft[piece.color==='w'?'b':'w']--;}
  if((piece.color==='w'&&tr===0)||(piece.color==='b'&&tr===7))piece.king=true;
  game.turn=game.turn==='w'?'b':'w';return true;
}
function doMove(game, socket, data) {
  if (!game || game.finished) return;
  const color=Object.keys(game.players).find(c=>game.players[c]===socket.id);
  if(!color||game.turn!==color)return;
  try {
    if(game.type==='chess') { const move=game.chess.move({from:data.from,to:data.to,promotion:data.promotion||'q'}); if(!move)return; }
    else if(!checkersMove(game,data.from,data.to))return;
  } catch { return; }
  emitState(game);
  if(game.isAi&&!game.finished&&game.turn==='b') setTimeout(()=>aiMove(game),180);
}
function aiMove(game){
  if(game.finished)return;
  if(game.type==='chess'){
    const moves=game.chess.moves({verbose:true});if(!moves.length)return;
    const scored=moves.map(m=>({m,score:(m.captured?3:0)+(m.promotion?8:0)+(m.san.includes('+')?1:0)+Math.random()*1.1})).sort((a,b)=>b.score-a.score);
    game.chess.move(scored[0].m);
  } else {
    const moves=checkersMoves(game,'b');if(!moves.length)return;
    moves.sort((a,b)=>(b.capture?1:0)-(a.capture?1:0));checkersMove(game,`${moves[0].from[0]}${moves[0].from[1]}`,`${moves[0].to[0]}${moves[0].to[1]}`);
  }
  emitState(game);
}
io.on('connection',socket=>{
  const user=socketUser(socket); socket.user=user;
  socket.on('queue:join',({type}={})=>{
    socket.user = socketUser(socket);
    if(!socket.user)return socket.emit('notice',{message:'Войдите в аккаунт, чтобы искать соперника.'});
    if(!['chess','checkers'].includes(type))return;
    if(socket.gameId)return;
    cleanQueue();
    for(const kind of Object.keys(queue))queue[kind]=queue[kind].filter(x=>x.id!==socket.id);
    socket.emit('queue:searching',{type});
    const opponent=queue[type].shift();
    if(opponent&&opponent.connected){createGame(type,opponent,socket);}
    else queue[type].push(socket);
  });
  socket.on('queue:cancel',()=>{for(const k of Object.keys(queue))queue[k]=queue[k].filter(x=>x.id!==socket.id);socket.emit('queue:cancelled');});
  socket.on('ai:start',({type}={})=>{socket.user = socketUser(socket);if(!socket.user)return socket.emit('notice',{message:'Войдите в аккаунт, чтобы играть.'});if(!['chess','checkers'].includes(type))return;createGame(type,socket,null,true);});
  socket.on('game:move',data=>doMove(games.get(socket.gameId),socket,data||{}));
  socket.on('game:leave',()=>{const game=games.get(socket.gameId);if(game&&!game.finished){game.finished=true;const other=Object.values(game.players).find(id=>id!==socket.id&&id!=='AI');const os=io.sockets.sockets.get(other);if(os){os.gameId=null;os.emit('game:ended',{message:'Соперник покинул игру.'});}}socket.gameId=null;});
  socket.on('disconnect',()=>{for(const k of Object.keys(queue))queue[k]=queue[k].filter(x=>x.id!==socket.id);const game=games.get(socket.gameId);if(game&&!game.finished){game.finished=true;const other=Object.values(game.players).find(id=>id!==socket.id&&id!=='AI');const os=io.sockets.sockets.get(other);if(os){os.gameId=null;os.emit('game:ended',{message:'Связь с соперником потеряна.'});}}});
});

server.listen(PORT,'0.0.0.0',()=>console.log(`Darkboard is running on http://0.0.0.0:${PORT}`));
