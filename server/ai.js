'use strict';
// Very small but real chess AI: alpha-beta negamax with material evaluation.
// Runs on the server, so the browser never needs a chess engine.
const { Chess } = require('chess.js');

const VALUES = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };

function evaluate(chess) {
  // Returns score from White's perspective (positive = good for White).
  let score = 0;
  const board = chess.board();
  for (const row of board) {
    for (const p of row) {
      if (!p) continue;
      const v = VALUES[p.type] || 0;
      score += p.color === 'w' ? v : -v;
    }
  }
  // tiny mobility bonus
  const mobility = chess.moves().length;
  score += (chess.turn() === 'w' ? 1 : -1) * mobility * 0.5;
  return score;
}

function negamax(chess, depth, alpha, beta, color) {
  // color: +1 when White is to move, -1 when Black is to move.
  if (chess.game_over()) {
    if (chess.in_checkmate()) return -100000; // side to move is mated -> terrible for it
    return 0; // draw / stalemate
  }
  if (depth === 0) return color * evaluate(chess);

  let best = -Infinity;
  const moves = chess.moves({ verbose: true });
  // search captures first for better pruning
  moves.sort((a, b) => (b.flags.includes('c') ? 1 : 0) - (a.flags.includes('c') ? 1 : 0));
  for (const m of moves) {
    chess.move(m);
    const val = -negamax(chess, depth - 1, -beta, -alpha, -color);
    chess.undo();
    if (val > best) best = val;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  return best;
}

function chooseMove(chess, aiColor) {
  const moves = chess.moves({ verbose: true });
  if (moves.length === 0) return null;
  const color = aiColor === 'w' ? 1 : -1;
  moves.sort((a, b) => (b.flags.includes('c') ? 1 : 0) - (a.flags.includes('c') ? 1 : 0));
  let bestMove = null;
  let bestVal = -Infinity;
  for (const m of moves) {
    chess.move(m);
    const val = -negamax(chess, 2, -Infinity, Infinity, -color);
    chess.undo();
    if (val > bestVal) {
      bestVal = val;
      bestMove = m;
    }
  }
  return bestMove; // verbose move { from, to, promotion }
}

module.exports = { chooseMove };
