export const PIECE_COLORS = {
  0: null,
  1: '#22d3ee', // I
  2: '#facc15', // O
  3: '#c084fc', // T
  4: '#4ade80', // S
  5: '#fb7185', // Z
  6: '#60a5fa', // J
  7: '#fb923c', // L
  8: '#64748b', // Garbage
}

// prettier-ignore
export const MINI_SHAPES = {
  I: [[0, 1], [1, 1], [2, 1], [3, 1]],
  O: [[0, 0], [1, 0], [0, 1], [1, 1]],
  T: [[1, 0], [0, 1], [1, 1], [2, 1]],
  S: [[1, 0], [2, 0], [0, 1], [1, 1]],
  Z: [[0, 0], [1, 0], [1, 1], [2, 1]],
  J: [[0, 0], [0, 1], [1, 1], [2, 1]],
  L: [[2, 0], [0, 1], [1, 1], [2, 1]],
}

// Exact SRS rotation tables matching games/tetris/engine.py
// prettier-ignore
export const SHAPES = {
  I: [
    [[0, 1], [1, 1], [2, 1], [3, 1]],
    [[2, 0], [2, 1], [2, 2], [2, 3]],
  ],
  O: [
    [[0, 0], [1, 0], [0, 1], [1, 1]],
  ],
  T: [
    [[1, 0], [0, 1], [1, 1], [2, 1]],
    [[1, 0], [1, 1], [2, 1], [1, 2]],
    [[0, 1], [1, 1], [2, 1], [1, 2]],
    [[1, 0], [0, 1], [1, 1], [1, 2]],
  ],
  S: [
    [[1, 0], [2, 0], [0, 1], [1, 1]],
    [[1, 0], [1, 1], [2, 1], [2, 2]],
  ],
  Z: [
    [[0, 0], [1, 0], [1, 1], [2, 1]],
    [[2, 0], [1, 1], [2, 1], [1, 2]],
  ],
  J: [
    [[0, 0], [0, 1], [1, 1], [2, 1]],
    [[1, 0], [2, 0], [1, 1], [1, 2]],
    [[0, 1], [1, 1], [2, 1], [2, 2]],
    [[1, 0], [1, 1], [0, 2], [1, 2]],
  ],
  L: [
    [[2, 0], [0, 1], [1, 1], [2, 1]],
    [[1, 0], [1, 1], [1, 2], [2, 2]],
    [[0, 1], [1, 1], [2, 1], [0, 2]],
    [[0, 0], [1, 0], [1, 1], [1, 2]],
  ],
}

export const PIECE_IDS = { I: 1, O: 2, T: 3, S: 4, Z: 5, J: 6, L: 7 }

export function collidesBoard(board, cells, ox, oy) {
  for (const [cx, cy] of cells) {
    const nx = ox + cx
    const ny = oy + cy
    if (nx < 0 || nx >= 10 || ny >= 20) return true
    if (ny >= 0 && board[ny][nx] !== 0) return true
  }
  return false
}

export function computePlacement(board, piece, rotIdx, ox) {
  const rots = SHAPES[piece]
  if (!rots || !board) return null
  const spawnCells = rots[0]
  const cells = rots[((rotIdx % rots.length) + rots.length) % rots.length]
  const pid = PIECE_IDS[piece] || 1
  const minCy = Math.min(...cells.map((c) => c[1]))
  const spawnY = -minCy
  if (collidesBoard(board, cells, ox, spawnY)) return null
  let landY = spawnY
  while (!collidesBoard(board, cells, ox, landY + 1)) {
    landY += 1
  }
  const preClearBoard = board.map((row) => row.slice())
  const landedCells = []
  for (const [cx, cy] of cells) {
    const nx = ox + cx
    const ny = landY + cy
    if (ny >= 0 && ny < 20 && nx >= 0 && nx < 10) {
      preClearBoard[ny][nx] = pid
      landedCells.push([nx, ny])
    }
  }
  const clearedRows = []
  for (let y = 0; y < 20; y++) {
    if (preClearBoard[y].every((v) => v !== 0)) clearedRows.push(y)
  }
  return {
    piece,
    pid,
    spawnCells,
    cells,
    spawnX: piece === 'O' ? 4 : 3,
    ox,
    spawnY,
    landY,
    preClearBoard,
    landedCells,
    clearedRows,
  }
}
