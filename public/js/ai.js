'use strict';
/* DARK • ИИ — play chess vs the server-side bot. */

let game = null;
let selected = null;

const $ = (id) => document.getElementById(id);

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2600);
}
function eq(a, b) {
  if (Array.isArray(a) && Array.isArray(b)) return a[0] === b[0] && a[1] === b[1];
  return a === b;
}

function chessView(fen) {
  const fb = BoardUI.parseFen(fen);
  return fb.map((row) => row.map((p) => (p ? { glyph: BoardUI.chessGlyph(p.piece, p.color), color: p.color } : null)));
}
function highlightsForSelected() {
  const set = new Set();
  if (!selected || !game) return set;
  for (const m of game.state.legal) if (eq(m.from, selected)) set.add(m.to[0] + ',' + m.to[1]);
  return set;
}
function renderBoard() {
  if (!game) return;
  const selRC = selected ? BoardUI.squareToRC(selected) : null;
  BoardUI.render($('board'), {
    view: chessView(game.state.fen),
    orientation: 'w',
    highlights: highlightsForSelected(),
    selected: selRC,
    lastMove: game.lastMove || null,
    onClick: onCellClick,
  });
  renderBanner();
}
function renderBanner() {
  const b = $('turn-banner');
  if (game.over) {
    b.textContent = game.resultText || 'Игра окончена';
    return;
  }
  b.innerHTML = game.state.turn === 'w' ? '<span style="color:var(--ok)">Твой ход</span>' : 'ИИ думает…';
}
function renderStatus(text) {
  $('ai-status').textContent = text;
}

function onCellClick(r, c) {
  if (!game || game.over) return;
  if (game.state.turn !== 'w') return; // only human (white) moves
  const key = BoardUI.rcToSquare(r, c);
  if (selected) {
    const isTarget = game.state.legal.some((m) => eq(m.from, selected) && eq(m.to, key));
    if (isTarget) {
      doMove(selected, key);
      return;
    }
  }
  const hasMoves = game.state.legal.some((m) => eq(m.from, key));
  selected = hasMoves ? key : null;
  renderBoard();
}

function doMove(from, to) {
  const promos = game.state.legal
    .filter((m) => eq(m.from, from) && eq(m.to, to) && m.promotion)
    .map((m) => m.promotion);
  selected = null;
  if (promos.length) {
    showPromo((p) => App.send({ type: 'move', from, to, promotion: p }));
  } else {
    App.send({ type: 'move', from, to });
  }
  renderStatus('ИИ думает…');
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

function onMessage(m) {
  switch (m.type) {
    case 'start':
      game = {
        type: m.game,
        color: m.color,
        state: m.state,
        lastMove: null,
        over: false,
        resultText: null,
      };
      selected = null;
      renderStatus('ИИ готов');
      renderBoard();
      break;
    case 'move':
      if (!game) return;
      game.state.fen = m.fen;
      game.state.turn = m.turn;
      game.state.legal = m.legal || [];
      game.lastMove = [BoardUI.squareToRC(m.from), BoardUI.squareToRC(m.to)];
      selected = null;
      if (m.over) {
        game.over = true;
        game.resultText = m.result;
      }
      renderStatus(game.over ? 'Игра окончена' : 'Твой ход');
      renderBoard();
      break;
    case 'game_over':
      if (game) {
        game.over = true;
        game.resultText = m.result || 'Игра окончена';
        renderBanner();
      }
      toast(m.result || 'Игра окончена');
      break;
    case 'error':
      toast(m.message);
      break;
  }
}

function newGame() {
  game = null;
  selected = null;
  renderStatus('Подключение…');
  App.send({ type: 'ai' });
}

function init() {
  $('new-btn').addEventListener('click', newGame);
  $('home-btn').addEventListener('click', () => (location.href = '/'));
  App.init({ onMessage });
  newGame();
}

document.addEventListener('DOMContentLoaded', init);
