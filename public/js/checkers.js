/* Shared English draughts (checkers) engine.
   Works in Node (module.exports) and in the browser (window.Checkers). */
(function (global) {
  'use strict';

  const SIZE = 8;

  function inBounds(r, c) {
    return r >= 0 && r < SIZE && c >= 0 && c < SIZE;
  }
  function isDark(r, c) {
    return (r + c) % 2 === 1;
  }

  // board[row][col]; row 0 = top. piece = { c:'w'|'b', k:bool } or null
  function newGame() {
    const board = [];
    for (let r = 0; r < SIZE; r++) {
      const row = [];
      for (let c = 0; c < SIZE; c++) row.push(null);
      board.push(row);
    }
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < SIZE; c++) if (isDark(r, c)) board[r][c] = { c: 'b', k: false };
    for (let r = 5; r < 8; r++)
      for (let c = 0; c < SIZE; c++) if (isDark(r, c)) board[r][c] = { c: 'w', k: false };
    return board;
  }

  function cloneBoard(board) {
    return board.map((row) => row.map((p) => (p ? { c: p.c, k: p.k } : null)));
  }

  function manDirs(color) {
    return color === 'w' ? [[-1, -1], [-1, 1]] : [[1, -1], [1, 1]];
  }
  function kingDirs() {
    return [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  }

  function pieceCaptures(board, r, c) {
    const p = board[r][c];
    if (!p) return [];
    const dirs = p.k ? kingDirs() : manDirs(p.c);
    const res = [];
    for (const [dr, dc] of dirs) {
      const mr = r + dr;
      const mc = c + dc;
      const tr = r + 2 * dr;
      const tc = c + 2 * dc;
      if (!inBounds(tr, tc)) continue;
      const mid = board[mr][mc];
      const land = board[tr][tc];
      if (mid && mid.c !== p.c && !land) res.push({ to: [tr, tc], captured: [mr, mc] });
    }
    return res;
  }

  function pieceSteps(board, r, c) {
    const p = board[r][c];
    if (!p) return [];
    const dirs = p.k ? kingDirs() : manDirs(p.c);
    const res = [];
    for (const [dr, dc] of dirs) {
      const tr = r + dr;
      const tc = c + dc;
      if (inBounds(tr, tc) && !board[tr][tc]) res.push({ to: [tr, tc] });
    }
    return res;
  }

  // All legal moves for `color`. If `onlyFrom` is set, only moves of that piece are returned
  // (used to enforce a multi-jump continuation). Mandatory capture is enforced.
  function legalMoves(board, color, onlyFrom) {
    const captures = [];
    const steps = [];
    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE; c++) {
        const p = board[r][c];
        if (!p || p.c !== color) continue;
        if (onlyFrom && (onlyFrom[0] !== r || onlyFrom[1] !== c)) continue;
        const caps = pieceCaptures(board, r, c);
        for (const cap of caps)
          captures.push({ from: [r, c], to: cap.to, capture: true, captured: cap.captured });
        if (!onlyFrom) {
          const st = pieceSteps(board, r, c);
          for (const s of st) steps.push({ from: [r, c], to: s.to, capture: false });
        }
      }
    }
    if (captures.length > 0) return captures;
    return steps;
  }

  function pieceCanCapture(board, r, c) {
    return pieceCaptures(board, r, c).length > 0;
  }

  // Apply a single jump or step. Returns { board, promoted, continueCapture }.
  function applyMove(board, from, to) {
    const nb = cloneBoard(board);
    const [fr, fc] = from;
    const [tr, tc] = to;
    const p = nb[fr][fc];
    nb[fr][fc] = null;
    const dr = Math.sign(tr - fr);
    const dc = Math.sign(tc - fc);
    let r = fr + dr;
    let c = fc + dc;
    let captured = false;
    while (r !== tr || c !== tc) {
      if (nb[r][c]) {
        nb[r][c] = null;
        captured = true;
      }
      r += dr;
      c += dc;
    }
    let promoted = false;
    if (!p.k) {
      if ((p.c === 'w' && tr === 0) || (p.c === 'b' && tr === SIZE - 1)) {
        p.k = true;
        promoted = true;
      }
    }
    nb[tr][tc] = p;
    const cont = captured && pieceCanCapture(nb, tr, tc);
    return { board: nb, promoted, continueCapture: cont };
  }

  // Returns winner 'w' | 'b' | null (for the side that should move next).
  function getWinner(board, turn) {
    let w = 0;
    let b = 0;
    for (let r = 0; r < SIZE; r++)
      for (let c = 0; c < SIZE; c++) {
        const p = board[r][c];
        if (p) p.c === 'w' ? w++ : b++;
      }
    if (w === 0) return 'b';
    if (b === 0) return 'w';
    if (legalMoves(board, turn).length === 0) return turn === 'w' ? 'b' : 'w';
    return null;
  }

  const Checkers = {
    SIZE,
    newGame,
    cloneBoard,
    legalMoves,
    pieceCaptures,
    applyMove,
    getWinner,
    isDark,
    pieceCanCapture,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Checkers;
  else global.Checkers = Checkers;
})(typeof window !== 'undefined' ? window : globalThis);
