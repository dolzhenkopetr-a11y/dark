/* Shared board UI: parses FEN, renders an 8x8 grid with highlights.
   A `view` is an 8x8 array where each cell is { glyph, color:'w'|'b' } or null. */
const BoardUI = (function () {
  'use strict';

  const CHESS = {
    p: ['♟', '♙'],
    n: ['♞', '♘'],
    b: ['♝', '♗'],
    r: ['♜', '♖'],
    q: ['♛', '♕'],
    k: ['♚', '♔'],
  };

  function chessGlyph(piece, color) {
    const g = CHESS[piece];
    return color === 'w' ? g[1] : g[0];
  }

  function parseFen(fen) {
    const placement = fen.split(' ')[0];
    const rows = placement.split('/');
    const board = [];
    for (const rowStr of rows) {
      const row = [];
      for (const ch of rowStr) {
        if (ch >= '1' && ch <= '8') {
          const n = +ch;
          for (let i = 0; i < n; i++) row.push(null);
        } else {
          row.push({ piece: ch.toLowerCase(), color: ch === ch.toUpperCase() ? 'b' : 'w' });
        }
      }
      board.push(row);
    }
    return board; // board[0] = rank 8 (top), board[7] = rank 1 (bottom)
  }

  function squareToRC(sq) {
    const col = sq.charCodeAt(0) - 97; // a=0
    const rank = +sq[1];
    return [8 - rank, col];
  }
  function rcToSquare(r, c) {
    return String.fromCharCode(97 + c) + (8 - r);
  }

  // opts: { view, orientation:'w'|'b', highlights:Set("r,c"), selected:[r,c]|null, lastMove:[[r,c],[r,c]]|null, onClick(r,c) }
  function render(container, opts) {
    const { view, orientation, highlights, selected, lastMove, onClick } = opts;
    container.innerHTML = '';
    container.className = 'board ' + (orientation === 'b' ? 'flipped' : '');
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const cell = document.createElement('div');
        const dark = (r + c) % 2 === 1;
        cell.className = 'cell ' + (dark ? 'dark' : 'light');
        cell.dataset.r = r;
        cell.dataset.c = c;
        const piece = view[r][c];
        if (piece) {
          const span = document.createElement('span');
          span.className = 'piece ' + (piece.color === 'w' ? 'white' : 'black');
          span.textContent = piece.glyph;
          cell.appendChild(span);
        }
        if (selected && selected[0] === r && selected[1] === c) cell.classList.add('selected');
        if (highlights && highlights.has(r + ',' + c)) {
          // capture target if there is a piece on it
          cell.classList.add(piece ? 'capture-target' : 'move-target');
        }
        if (lastMove) {
          for (const [mr, mc] of lastMove) if (mr === r && mc === c) cell.classList.add('lastmove');
        }
        cell.addEventListener('click', () => onClick(r, c));
        container.appendChild(cell);
      }
    }
  }

  return { chessGlyph, parseFen, squareToRC, rcToSquare, render, CHESS };
})();
