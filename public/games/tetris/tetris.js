import { duelCast, drawDuelist, reaction } from './duel.js'
import {
  createModelPicker,
  createProvidersModal,
  escHtml,
  modelLogoSvg,
  shortModelName,
} from '/shared/providers-modal.js'
import { createUsageModal } from '/shared/usage-modal.js'

const PIECE_COLORS = {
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

const MINI_SHAPES = {
  I: [[0, 1], [1, 1], [2, 1], [3, 1]],
  O: [[0, 0], [1, 0], [0, 1], [1, 1]],
  T: [[1, 0], [0, 1], [1, 1], [2, 1]],
  S: [[1, 0], [2, 0], [0, 1], [1, 1]],
  Z: [[0, 0], [1, 0], [1, 1], [2, 1]],
  J: [[0, 0], [0, 1], [1, 1], [2, 1]],
  L: [[2, 0], [0, 1], [1, 1], [2, 1]],
}

// Exact SRS rotation tables matching games/tetris/engine.py
const SHAPES = {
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

const PIECE_IDS = { I: 1, O: 2, T: 3, S: 4, Z: 5, J: 6, L: 7 }

const SEAT_COLORS = { A: '#38bdf8', B: '#f43f5e', C: '#a855f7', D: '#10b981' }

const shell = document.getElementById('shell')
const canvas = document.getElementById('tetris-canvas')
const ctx = canvas.getContext('2d')

let statusData = { id: 0, matches: [], models: {}, profiles: {}, running: false, busy: false, speed: 1, streams: {} }
let viewTurn = 0
let followLive = true
let frameCache = new Map()
let callRows = []
let lastSeq = 0
let activeFrame = null
let cast = []
let turnAnim = null
let boardCenters = {}
let draftSeats = {}
let draftCount = 4
let draftSeed = 202601
let replayTimer = null
let localSpeed = 1
let frameReqSeq = 0

const providerModal = createProvidersModal({
  onUpdate: (models, profiles) => {
    statusData.models = models
    statusData.profiles = profiles
    renderRail()
  },
})
const modelPicker = createModelPicker()
const usageModal = createUsageModal({ seatColors: SEAT_COLORS })

async function apiGet(path) {
  const res = await fetch(path, { cache: 'no-store' })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

async function apiPost(body) {
  const res = await fetch('/api/games/tetris/control', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`)
  return data
}

function currentMatch() {
  return (statusData.matches || []).find((m) => m.id === statusData.id)
}

function seatModelLabel(seat) {
  const key = currentMatch()?.config?.models?.[seat] || 'local'
  if (key === 'local') return '本地启发式'
  return statusData.models?.[key] || key
}

function setRail(collapsed) {
  shell.classList.toggle('rail-collapsed', collapsed)
  localStorage.setItem('arena.tetris.rail', collapsed ? '1' : '0')
  setTimeout(resizeCanvas, 240)
}
setRail(localStorage.getItem('arena.tetris.rail') === '1')

function resizeCanvas() {
  const rect = canvas.parentElement.getBoundingClientRect()
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const w = Math.max(320, Math.floor(rect.width - 28))
  const h = Math.max(320, Math.floor(rect.height - 28))
  canvas.style.width = `${w}px`
  canvas.style.height = `${h}px`
  canvas.width = Math.floor(w * dpr)
  canvas.height = Math.floor(h * dpr)
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
}

function drawRoundedRect(x, y, w, h, r) {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, r)
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3)
}

function easeInQuad(t) {
  return t * t
}

function collidesBoard(board, cells, ox, oy) {
  for (const [cx, cy] of cells) {
    const nx = ox + cx
    const ny = oy + cy
    if (nx < 0 || nx >= 10 || ny >= 20) return true
    if (ny >= 0 && board[ny][nx] !== 0) return true
  }
  return false
}

function computePlacement(board, piece, rotIdx, ox) {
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
    spawnX: 3,
    ox,
    spawnY,
    landY,
    preClearBoard,
    landedCells,
    clearedRows,
  }
}

function buildTurnAnim(prevState, nextState, events) {
  const seats = {}
  const attacks = []
  const list = events || []
  for (const seat of nextState.seats || []) {
    const place = list.find((e) => e.type === 'place' && e.seat === seat)
    const clear = list.find((e) => e.type === 'clear' && e.seat === seat)
    const gIn = list.find((e) => e.type === 'garbage_in' && e.seat === seat)
    const prevPlayer = prevState?.players?.[seat]
    const nextPlayer = nextState?.players?.[seat]
    const placement =
      place && prevPlayer?.board
        ? computePlacement(prevPlayer.board, place.piece, place.rot, place.x)
        : null
    let canceled = 0
    if (clear && prevPlayer?.garbage_pending > 0) {
      const clearPower = { 0: 0, 1: 0, 2: 1, 3: 2, 4: 4 }[clear.lines] ?? clear.lines
      const comboBonus = (clear.combo || 0) >= 2 ? 1 : 0
      canceled = Math.min(prevPlayer.garbage_pending, clearPower + comboBonus)
    }
    seats[seat] = {
      prevBoard: prevPlayer?.board || nextPlayer?.board,
      nextBoard: nextPlayer?.board,
      placement,
      clear: clear || null,
      canceled,
      garbageIn: gIn ? gIn.count : 0,
    }
  }
  for (const ev of list) {
    if (ev.type === 'clear' && ev.garbage > 0 && ev.target) {
      attacks.push({ from: ev.seat, to: ev.target, amount: ev.garbage, lines: ev.lines })
    }
  }
  return {
    start: performance.now(),
    dur: Math.max(260, Math.round(640 / (localSpeed || 1))),
    seats,
    attacks,
  }
}

function drawCell(bx, by, cell, x, y, color, alpha = 1, glow = null) {
  if (y < 0 || y >= 20 || x < 0 || x >= 10) return
  const cx = bx + x * cell + 1
  const cy = by + y * cell + 1
  const cs = cell - 2
  ctx.save()
  ctx.globalAlpha *= alpha
  if (glow) {
    ctx.shadowColor = glow
    ctx.shadowBlur = 10
  }
  ctx.fillStyle = color
  ctx.fillRect(cx, cy, cs, cs)
  ctx.shadowBlur = 0
  ctx.fillStyle = 'rgba(255,255,255,0.26)'
  ctx.fillRect(cx, cy, cs, Math.max(2, cs * 0.18))
  ctx.fillStyle = 'rgba(0,0,0,0.22)'
  ctx.fillRect(cx, cy + cs - Math.max(2, cs * 0.18), cs, Math.max(2, cs * 0.18))
  ctx.restore()
}

function drawBoardCells(bx, by, cell, board, offsetY = 0) {
  for (let y = 0; y < 20; y++) {
    const row = board[y]
    for (let x = 0; x < 10; x++) {
      const val = row[x]
      if (!val) continue
      const col = PIECE_COLORS[val] || '#94a3b8'
      const cx = bx + x * cell + 1
      const cy = by + y * cell + offsetY + 1
      const cs = cell - 2
      ctx.fillStyle = col
      ctx.fillRect(cx, cy, cs, cs)
      ctx.fillStyle = 'rgba(255,255,255,0.26)'
      ctx.fillRect(cx, cy, cs, Math.max(2, cs * 0.18))
      ctx.fillStyle = 'rgba(0,0,0,0.22)'
      ctx.fillRect(cx, cy + cs - Math.max(2, cs * 0.18), cs, Math.max(2, cs * 0.18))
    }
  }
}

function drawCallout(cx, cy, text, color, alpha = 1) {
  ctx.save()
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha))
  ctx.font = '800 13px sans-serif'
  const tw = ctx.measureText(text).width
  const pw = tw + 18
  const ph = 24
  drawRoundedRect(cx - pw / 2, cy - ph / 2, pw, ph, 12)
  ctx.fillStyle = 'rgba(7, 11, 22, 0.9)'
  ctx.fill()
  ctx.lineWidth = 1.4
  ctx.strokeStyle = color
  ctx.stroke()
  ctx.fillStyle = color
  ctx.textAlign = 'center'
  ctx.fillText(text, cx, cy + 4.5)
  ctx.restore()
}

function drawStage(now) {
  const w = canvas.clientWidth
  const h = canvas.clientHeight
  if (!w || !h) return
  ctx.clearRect(0, 0, w, h)
  if (!activeFrame?.state) {
    ctx.fillStyle = '#94a3b8'
    ctx.font = '600 14px sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText('正在载入方块竞技场…', w / 2, h / 2)
    return
  }

  let pAnim = 1
  if (turnAnim) {
    pAnim = (now - turnAnim.start) / turnAnim.dur
    if (pAnim >= 1) {
      turnAnim = null
      pAnim = 1
    }
  }

  const st = activeFrame.state
  const seats = st.seats || []
  const n = seats.length
  const showCast = n === 2 && w >= 696 && h >= 420 && cast.some(Boolean)
  const wing = showCast ? Math.min(300, Math.floor(w * 0.18)) : 18
  const gap = n >= 4 ? 22 : 48
  const padTop = 76
  const padBot = 36
  const maxBoardH = h - padTop - padBot
  const cellFromH = Math.floor(maxBoardH / 20)
  const maxPerSlotW = (w - 2 * wing - gap * (n - 1)) / n
  const cellFromW = Math.floor((maxPerSlotW - 64) / 10)
  const cell = Math.max(11, Math.min(28, cellFromH, cellFromW))
  const bw = cell * 10
  const bh = cell * 20
  const slotW = bw + 62
  const totalW = n * slotW + (n - 1) * gap
  const startX = (w - totalW) / 2
  const startY = padTop + (maxBoardH - bh) / 2

  boardCenters = {}

  seats.forEach((seat, idx) => {
    const p = st.players[seat]
    const sa = turnAnim?.seats?.[seat] || null
    const sx = startX + idx * (slotW + gap)
    let bx = sx + 16
    let by = startY
    const accent = p.color || SEAT_COLORS[seat] || '#38bdf8'

    // Subtle board bounce on lock (phase 3) and shake on garbage push (phase 4)
    if (sa && pAnim < 1) {
      if (sa.placement && pAnim >= 0.56 && pAnim < 0.72) {
        const bt = (pAnim - 0.56) / 0.16
        by += Math.sin(bt * Math.PI) * 3.5
      }
      if (sa.garbageIn > 0 && pAnim >= 0.8) {
        const gt = (pAnim - 0.8) / 0.2
        bx += Math.sin(gt * Math.PI * 5) * (1 - gt) * 4.5
      }
    }

    boardCenters[seat] = { x: bx + bw / 2, y: by + bh / 2, bx, by, bw, bh, cell, color: accent }

    // Board glow frame
    ctx.save()
    drawRoundedRect(bx - 4, by - 4, bw + 8, bh + 8, 8)
    ctx.fillStyle = 'rgba(10, 14, 26, 0.92)'
    ctx.fill()
    const inGarbageFlash = sa && sa.garbageIn > 0 && pAnim >= 0.8 && pAnim < 1
    ctx.lineWidth = p.alive ? 1.8 : 1
    ctx.strokeStyle = inGarbageFlash
      ? '#ef4444'
      : p.alive
        ? `${accent}88`
        : 'rgba(100,116,139,0.35)'
    ctx.stroke()

    // Subtle grid lines
    ctx.strokeStyle = 'rgba(148,163,184,0.06)'
    ctx.lineWidth = 0.75
    for (let x = 1; x < 10; x++) {
      ctx.beginPath()
      ctx.moveTo(bx + x * cell, by)
      ctx.lineTo(bx + x * cell, by + bh)
      ctx.stroke()
    }
    for (let y = 1; y < 20; y++) {
      ctx.beginPath()
      ctx.moveTo(bx, by + y * cell)
      ctx.lineTo(bx + bw, by + y * cell)
      ctx.stroke()
    }

    // Clipped board rendering for smooth 4-phase choreography
    ctx.save()
    ctx.beginPath()
    ctx.rect(bx, by, bw, bh)
    ctx.clip()

    if (!sa || pAnim >= 1) {
      drawBoardCells(bx, by, cell, p.board)
    } else if (pAnim < 0.56 && sa.placement) {
      const pl = sa.placement
      const pColor = PIECE_COLORS[pl.pid] || '#38bdf8'
      drawBoardCells(bx, by, cell, sa.prevBoard)

      // Ghost piece outline at target landing slot
      ctx.save()
      for (const [cx, cy] of pl.cells) {
        const gx = bx + (pl.ox + cx) * cell + 2
        const gy = by + (pl.landY + cy) * cell + 2
        const gs = cell - 4
        ctx.fillStyle = `${pColor}1f`
        ctx.fillRect(gx, gy, gs, gs)
        ctx.strokeStyle = `${pColor}99`
        ctx.lineWidth = 1.2
        ctx.setLineDash([3, 2])
        ctx.strokeRect(gx, gy, gs, gs)
      }
      ctx.restore()

      if (pAnim < 0.34) {
        // Phase 1: spawn + slide horizontally + rotate
        const t1 = easeOutCubic(pAnim / 0.34)
        const curX = pl.spawnX + (pl.ox - pl.spawnX) * t1
        const curCells = t1 >= 0.45 ? pl.cells : pl.spawnCells
        for (const [cx, cy] of curCells) {
          drawCell(bx, by, cell, curX + cx, pl.spawnY + cy, pColor, 1, pColor)
        }
      } else {
        // Phase 2: hard drop with soft vertical light trail
        const t2 = easeInQuad((pAnim - 0.34) / 0.22)
        const curY = pl.spawnY + (pl.landY - pl.spawnY) * t2
        for (const [cx, cy] of pl.cells) {
          const tx = bx + (pl.ox + cx) * cell + 2
          const topY = by + (pl.spawnY + cy) * cell
          const botY = by + (curY + cy) * cell
          if (botY > topY) {
            const grad = ctx.createLinearGradient(0, topY, 0, botY)
            grad.addColorStop(0, 'rgba(255,255,255,0)')
            grad.addColorStop(1, `${pColor}66`)
            ctx.fillStyle = grad
            ctx.fillRect(tx, topY, cell - 4, botY - topY)
          }
        }
        for (const [cx, cy] of pl.cells) {
          drawCell(bx, by, cell, pl.ox + cx, curY + cy, pColor, 1, pColor)
        }
      }
    } else if (pAnim < 0.8 && sa.placement) {
      // Phase 3: lock flash + line clear blast
      const pl = sa.placement
      const t3 = (pAnim - 0.56) / 0.24
      drawBoardCells(bx, by, cell, pl.preClearBoard)
      // White lock highlight fading out
      if (t3 < 0.5) {
        const lockA = (1 - t3 / 0.5) * 0.72
        ctx.fillStyle = `rgba(255,255,255,${lockA})`
        for (const [lx, ly] of pl.landedCells) {
          ctx.fillRect(bx + lx * cell + 1, by + ly * cell + 1, cell - 2, cell - 2)
        }
      }
      // Line clear flash -> gold shrink
      if (pl.clearedRows.length > 0) {
        const flashA = t3 < 0.38 ? 0.95 : Math.max(0, 1 - (t3 - 0.38) / 0.62)
        const hFrac = t3 < 0.38 ? 1 : Math.max(0.1, 1 - (t3 - 0.38) / 0.62)
        for (const ry of pl.clearedRows) {
          const rh = cell * hFrac
          const ryPx = by + ry * cell + (cell - rh) / 2
          ctx.fillStyle = t3 < 0.3 ? `rgba(255,255,255,${flashA})` : `rgba(250,204,21,${flashA})`
          ctx.fillRect(bx, ryPx, bw, rh)
        }
      }
    } else {
      // Phase 4: settled board + rising grey interference rows
      if (sa.garbageIn > 0) {
        const t4 = easeOutCubic(Math.min(1, (pAnim - 0.8) / 0.2))
        const slideY = sa.garbageIn * cell * (1 - t4)
        drawBoardCells(bx, by, cell, sa.nextBoard, slideY)
        const newTop = by + (20 - sa.garbageIn) * cell + slideY
        ctx.save()
        ctx.fillStyle = `rgba(239, 68, 68, ${(1 - t4) * 0.32})`
        ctx.fillRect(bx, newTop, bw, sa.garbageIn * cell)
        ctx.strokeStyle = `rgba(248, 113, 113, ${(1 - t4 * 0.4) * 0.9})`
        ctx.lineWidth = 2
        ctx.strokeRect(bx + 1, newTop + 1, bw - 2, sa.garbageIn * cell - 2)
        ctx.restore()
      } else {
        drawBoardCells(bx, by, cell, sa.nextBoard || p.board)
      }
    }
    ctx.restore()

    // Floating event callouts (phase 3 & phase 4)
    if (sa && pAnim >= 0.56 && pAnim < 1) {
      if (pAnim < 0.88 && sa.clear && sa.clear.lines > 0) {
        const ct = (pAnim - 0.56) / 0.32
        const labelMap = { 1: '单消', 2: '双消!', 3: '三连消!!', 4: '四连消 TETRIS!!!' }
        let txt = labelMap[sa.clear.lines] || `消 ${sa.clear.lines} 行!`
        if (sa.clear.combo >= 2) txt += ` ×${sa.clear.combo}连`
        drawCallout(
          bx + bw / 2,
          by + bh * 0.38 - ct * 22,
          txt,
          sa.clear.lines >= 4 ? '#facc15' : '#38bdf8',
          1 - ct * 0.65,
        )
        if (sa.canceled > 0) {
          drawCallout(
            bx + bw / 2,
            by + bh * 0.49 - ct * 18,
            `🛡 抵消 ${sa.canceled} 排干扰!`,
            '#4ade80',
            1 - ct * 0.65,
          )
        }
      }
      if (pAnim >= 0.78 && sa.garbageIn > 0) {
        const gt = (pAnim - 0.78) / 0.22
        drawCallout(
          bx + bw / 2,
          by + bh * 0.72 - gt * 16,
          `▲ +${sa.garbageIn} 排干扰行顶起!`,
          '#f87171',
          1 - gt * 0.35,
        )
      }
    }

    // Incoming interference meter (left bar)
    const gMeterX = bx - 12
    drawRoundedRect(gMeterX, by, 6, bh, 3)
    ctx.fillStyle = 'rgba(255,255,255,0.08)'
    ctx.fill()
    if (p.garbage_pending > 0) {
      const gh = Math.min(bh, (p.garbage_pending / 10) * bh)
      drawRoundedRect(gMeterX, by + bh - gh, 6, gh, 3)
      ctx.fillStyle = '#ef4444'
      ctx.shadowColor = '#ef4444'
      ctx.shadowBlur = 10
      ctx.fill()
      ctx.shadowBlur = 0
      // Clear pending badge near bottom-left
      const bTxt = `待压+${p.garbage_pending}`
      ctx.font = '700 10px ui-monospace, monospace'
      const btw = ctx.measureText(bTxt).width + 8
      drawRoundedRect(bx - 12 - btw * 0.1, by + bh - gh - 19, btw, 16, 4)
      ctx.fillStyle = 'rgba(127, 29, 29, 0.92)'
      ctx.fill()
      ctx.fillStyle = '#fecaca'
      ctx.textAlign = 'left'
      ctx.fillText(bTxt, bx - 8 - btw * 0.1, by + bh - gh - 7.5)
    }

    const beforeLock = sa && pAnim < 0.56
    const portrait = showCast && cast[idx] && drawDuelist(
      ctx, cast[idx], beforeLock ? 1 : reaction(st, seat, followLive && statusData.streams?.[seat]),
      beforeLock ? '' : p.taunt, idx ? w - startX / 2 : startX / 2, by + bh / 2, startX - 8, h, now, pAnim,
    )
    // Header nameplate
    if (p.taunt && !portrait) {
      const bubbleText = `💬 「${p.taunt.length > 16 ? p.taunt.slice(0, 16) + '…' : p.taunt}」`
      ctx.font = '600 11px sans-serif'
      const tw = ctx.measureText(bubbleText).width
      const pw = tw + 16
      const ph = 22
      const px = bx + bw / 2 - pw / 2
      const py = by - 66
      drawRoundedRect(px, py, pw, ph, 11)
      ctx.fillStyle = 'rgba(15, 23, 42, 0.92)'
      ctx.fill()
      ctx.lineWidth = 1.2
      ctx.strokeStyle = `${accent}aa`
      ctx.stroke()
      ctx.fillStyle = '#f8fafc'
      ctx.textAlign = 'center'
      ctx.fillText(bubbleText, bx + bw / 2, py + 15)
    }
    ctx.fillStyle = accent
    ctx.font = '800 13px sans-serif'
    ctx.textAlign = 'left'
    ctx.fillText(`${seat}`, bx - 2, by - 32)
    ctx.fillStyle = '#f8fafc'
    ctx.font = '600 12px sans-serif'
    const label = shortModelName(seatModelLabel(seat))
    ctx.fillText(label.length > 14 ? label.slice(0, 14) + '…' : label, bx + 14, by - 32)
    ctx.fillStyle = '#94a3b8'
    ctx.font = '500 11px ui-monospace, monospace'
    ctx.fillText(`${p.score}分 · ${p.lines}行${p.combo >= 2 ? ` · ${p.combo}连` : ''}`, bx - 2, by - 14)

    // Next 3 pieces preview on the right
    const nx = bx + bw + 10
    ctx.fillStyle = '#64748b'
    ctx.font = '700 9px sans-serif'
    ctx.fillText('NEXT', nx, by + 9)
    const mini = Math.max(5, Math.floor(cell * 0.36))
    for (let k = 0; k < 3; k++) {
      const piece = st.queue[(st.turn + k) % st.queue.length]
      const pts = MINI_SHAPES[piece] || []
      const pid = PIECE_IDS[piece] || 1
      ctx.fillStyle = PIECE_COLORS[pid]
      const oy = by + 18 + k * (mini * 3.8)
      for (const [px, py] of pts) {
        ctx.fillRect(nx + px * mini, oy + py * mini, mini - 1, mini - 1)
      }
    }

    // Sent interference badge
    if (p.garbage_sent > 0) {
      ctx.fillStyle = '#fbbf24'
      ctx.font = '700 10px ui-monospace, monospace'
      ctx.fillText(`攻↑${p.garbage_sent}`, nx - 2, by + bh - 6)
    }

    // KO overlay
    if (!p.alive) {
      drawRoundedRect(bx, by, bw, bh, 6)
      ctx.fillStyle = 'rgba(5, 8, 15, 0.72)'
      ctx.fill()
      ctx.fillStyle = '#ef4444'
      ctx.font = '900 24px sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText('K.O.', bx + bw / 2, by + bh / 2)
      ctx.fillStyle = '#cbd5e1'
      ctx.font = '600 11px sans-serif'
      ctx.fillText(`第 ${p.ko_turn || st.turn} 回合`, bx + bw / 2, by + bh / 2 + 22)
    }
    ctx.restore()
  })

  // Interference attack glowing beams (0.56 -> 0.94)
  if (turnAnim && pAnim >= 0.56 && pAnim <= 0.95 && turnAnim.attacks.length) {
    const bt = Math.min(1, (pAnim - 0.56) / 0.36)
    const eased = easeOutCubic(bt)
    for (const atk of turnAnim.attacks) {
      const from = boardCenters[atk.from]
      const to = boardCenters[atk.to]
      if (!from || !to) continue
      const fx = from.x
      const fy = from.y
      const tx = to.bx - 9
      const ty = to.by + to.bh - 18
      const mx = (fx + tx) / 2
      const my = Math.min(fy, ty) - 96
      const px = (1 - eased) * (1 - eased) * fx + 2 * (1 - eased) * eased * mx + eased * eased * tx
      const py = (1 - eased) * (1 - eased) * fy + 2 * (1 - eased) * eased * my + eased * eased * ty
      ctx.save()
      ctx.strokeStyle = '#f59e0b'
      ctx.globalAlpha = Math.max(0.15, (1 - bt) * 0.78)
      ctx.lineWidth = 3
      ctx.shadowColor = '#f59e0b'
      ctx.shadowBlur = 10
      ctx.beginPath()
      ctx.moveTo(fx, fy)
      ctx.quadraticCurveTo(mx, my, tx, ty)
      ctx.stroke()

      ctx.globalAlpha = 1
      ctx.fillStyle = '#fde68a'
      ctx.shadowBlur = 18
      ctx.beginPath()
      ctx.arc(px, py, 7, 0, Math.PI * 2)
      ctx.fill()
      ctx.shadowBlur = 0

      // Moving pill label
      const label = `⚡ +${atk.amount} 干扰行`
      ctx.font = '800 11px sans-serif'
      const lw = ctx.measureText(label).width + 14
      drawRoundedRect(px - lw / 2, py - 24, lw, 20, 10)
      ctx.fillStyle = 'rgba(15, 23, 42, 0.94)'
      ctx.fill()
      ctx.lineWidth = 1.2
      ctx.strokeStyle = '#fbbf24'
      ctx.stroke()
      ctx.fillStyle = '#fef08a'
      ctx.textAlign = 'center'
      ctx.fillText(label, px, py - 10)
      ctx.restore()
    }
  }

  // Subtle 1-line rule legend at bottom
  ctx.save()
  ctx.fillStyle = 'rgba(148, 163, 184, 0.72)'
  ctx.font = '500 11px sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText(
    '对战规则：消 2/3/4 行 → 向对手发射 1/2/4 排灰色干扰行（从底部顶起），消行可优先抵消待压底干扰行',
    w / 2,
    h - 10,
  )
  ctx.restore()
}

function cleanThought(raw, plan, response) {
  const s = String(raw || '').trim()
  if (s && !s.startsWith('{')) return s
  const resp = String(response || '').trim()
  if (resp) {
    try {
      const parsed = JSON.parse(resp)
      if (parsed && typeof parsed.plan === 'string' && parsed.plan.trim()) return parsed.plan.trim()
    } catch (e) {
      const m = resp.match(/\{.*\}/s)
      if (m) {
        try {
          const parsed = JSON.parse(m[0])
          if (parsed && typeof parsed.plan === 'string' && parsed.plan.trim()) return parsed.plan.trim()
        } catch (e2) {
          // ignore
        }
      }
    }
  }
  return plan || '等待首回合决策'
}

function callForTurn(seat, turn) {
  if (turn <= 0) return null
  let fallback = null
  for (let i = callRows.length - 1; i >= 0; i--) {
    const r = callRows[i]
    if (r.seat !== seat) continue
    if (r.turn === turn) return r
    if (!fallback && r.turn <= turn) fallback = r
  }
  return fallback
}

function renderRail() {
  const list = document.getElementById('rail-list')
  const st = activeFrame?.state
  if (!st) return
  list.innerHTML = st.seats
    .map((seat) => {
      const p = st.players[seat]
      const stream = followLive ? statusData.streams?.[seat] : null
      const last = callForTurn(seat, viewTurn)
      const label = seatModelLabel(seat)
      const isLocal = (currentMatch()?.config?.models?.[seat] || 'local') === 'local'
      let badge = `<span class="st-badge idle">待命</span>`
      if (!p.alive) badge = `<span class="st-badge dead">已淘汰</span>`
      else if (stream) badge = `<span class="st-badge live"><i class="spin-dot"></i>思考中…</span>`
      else if (last?.failed) badge = `<span class="st-badge err">! 降级</span>`
      else if (last) badge = `<span class="st-badge done">✓ ${last.seconds}s</span>`

      const thoughtText =
        stream?.thought && !stream.thought.trim().startsWith('{')
          ? stream.thought
          : cleanThought(last?.thought, p.plan, last?.response)
      const act = p.last_action
      const chips = []
      if (act) chips.push(`<span class="seat-chip accent">落 ${act.piece} · 旋${act.rot} 列${act.x}</span>`)
      if (act?.lines > 0) chips.push(`<span class="seat-chip warn">消 ${act.lines} 行</span>`)
      if (p.garbage_pending > 0) chips.push(`<span class="seat-chip danger">待压底 +${p.garbage_pending}行</span>`)
      const tauntHtml = p.taunt ? `<div class="seat-taunt">💬 「${escHtml(p.taunt)}」</div>` : ''

      return `
        <div class="seat-card ${p.alive ? '' : 'dead'}" style="--seat-color:${escHtml(p.color || SEAT_COLORS[seat])}" data-seat="${seat}">
          <div class="seat-top">
            <div class="seat-logo">${isLocal ? '⚡' : modelLogoSvg(label)}</div>
            <div class="seat-title">
              <div class="seat-name">${seat} 号席位</div>
              <div class="seat-model" title="${escHtml(label)}">${escHtml(shortModelName(label))}</div>
            </div>
            <div class="seat-stat">${p.score}</div>
          </div>
          <div class="seat-status-row">
            ${badge}
            <span style="color:var(--dim);font-family:var(--mono)">${p.lines}行 · 攻↑${p.garbage_sent}</span>
          </div>
          <div class="seat-thought">${escHtml(thoughtText)}</div>
          ${tauntHtml}
          <div class="seat-chips">${chips.join('')}</div>
          <div class="seat-actions">
            <button class="seat-mini-btn" data-act="switch" data-seat="${seat}">换模型</button>
            <button class="seat-mini-btn" data-act="history" data-seat="${seat}">思考记录</button>
          </div>
        </div>`
    })
    .join('')
}

function updateFooter() {
  const m = currentMatch()
  const maxT = m?.config?.max_turns || 120
  const latest = m?.latest || 0
  document.getElementById('turn-label').textContent = `回合 ${viewTurn} / ${maxT}`
  document.getElementById('state-label').textContent = replayTimer
    ? '回放中'
    : viewTurn < latest
      ? '查看历史'
      : m?.result || (statusData.running ? (statusData.busy ? 'AI 思考中…' : '运行中') : '已暂停')
  const scrub = document.getElementById('scrub')
  scrub.max = String(latest)
  scrub.value = String(viewTurn)
  document.getElementById('btn-play').textContent = replayTimer || statusData.running ? '⏸' : '▶'
  document.getElementById('btn-speed').textContent = `${localSpeed || statusData.speed || 1}×`
  const banner = document.getElementById('banner')
  if (m?.result && viewTurn === latest) {
    banner.hidden = false
    banner.textContent = `🏆 ${m.result}`
  } else {
    banner.hidden = true
  }
  const errBar = document.getElementById('err-bar')
  if (statusData.error) {
    errBar.hidden = false
    errBar.textContent = statusData.error
  } else {
    errBar.hidden = true
  }
}

async function ensureFrame(turn, animate = false) {
  const mid = statusData.id
  if (!mid) return
  const reqId = ++frameReqSeq
  const key = `${mid}:${turn}`
  let data = frameCache.get(key)
  if (!data) {
    data = await apiGet(`/api/games/tetris/frame?id=${mid}&turn=${turn}`)
    frameCache.set(key, data)
  }
  let prevFrame = null
  if (animate && turn > 0) {
    const prevKey = `${mid}:${turn - 1}`
    prevFrame = frameCache.get(prevKey)
    if (!prevFrame) {
      prevFrame = await apiGet(`/api/games/tetris/frame?id=${mid}&turn=${turn - 1}`)
      frameCache.set(prevKey, prevFrame)
    }
  }
  if (reqId !== frameReqSeq) return
  activeFrame = data
  cast = duelCast(data.state.seats, currentMatch()?.config?.models || {}, statusData.models)
  if (animate && prevFrame?.state && data?.state) {
    turnAnim = buildTurnAnim(prevFrame.state, data.state, data.events || [])
  } else if (turnAnim?.frame !== data) {
    turnAnim = null
  }
  if (turnAnim) turnAnim.frame = data
  renderRail()
  updateFooter()
}

async function poll() {
  try {
    const prevId = statusData.id
    const prevLatest = currentMatch()?.latest || 0
    statusData = await apiGet('/api/games/tetris/status')
    providerModal.setProfiles(statusData.profiles)
    if (statusData.spectator) {
      document.getElementById('btn-providers').hidden = true
      document.getElementById('btn-new').hidden = true
    }
    if (statusData.id !== prevId) {
      stopReplay()
      frameCache.clear()
      callRows = []
      lastSeq = 0
      followLive = true
    }
    if (!replayTimer && !currentMatch()?.result && statusData.speed) {
      localSpeed = statusData.speed
    }
    const callsRes = await apiGet(`/api/games/tetris/calls?id=${statusData.id}&after=${lastSeq}`)
    if (callsRes.rows?.length) {
      callRows.push(...callsRes.rows)
      lastSeq = callsRes.rows[callsRes.rows.length - 1].seq
    }
    const latest = currentMatch()?.latest || 0
    if (followLive) {
      const advanced = latest > prevLatest
      viewTurn = latest
      await ensureFrame(viewTurn, advanced)
    } else {
      renderRail()
      updateFooter()
    }
    usageModal.update({
      match: currentMatch(),
      matches: statusData.matches,
      calls: callRows,
      models: statusData.models,
    })
  } catch (e) {
    // Silent retry next tick
  }
}

function openNewModal() {
  const cur = currentMatch()?.config?.models || {}
  const seatIds = ['A', 'B', 'C', 'D']
  draftCount = Object.keys(cur).length === 2 ? 2 : 4
  const cloud = Object.keys(statusData.models).filter((k) => k.includes('|'))
  draftSeats = {}
  seatIds.forEach((s, i) => {
    draftSeats[s] = cur[s] || (cloud.length ? cloud[i % cloud.length] : 'local')
  })
  draftSeed = Math.floor(Math.random() * 900000 + 100000)
  renderNewModal()
  document.getElementById('new-modal').hidden = false
}

function renderNewModal() {
  const seats = ['A', 'B', 'C', 'D'].slice(0, draftCount)
  const body = document.getElementById('new-body')
  body.innerHTML = `
    <div style="display:flex;gap:12px;margin-bottom:14px;align-items:center">
      <label style="font-size:12px;color:var(--muted)">人数</label>
      <select class="ar-select" id="nm-count">
        <option value="2" ${draftCount === 2 ? 'selected' : ''}>2 AI 对决</option>
        <option value="4" ${draftCount === 4 ? 'selected' : ''}>4 AI 混战</option>
      </select>
      <label style="font-size:12px;color:var(--muted);margin-left:auto">种子</label>
      <input class="ar-input" id="nm-seed" type="number" style="width:120px" value="${draftSeed}" />
    </div>
    <div class="setup-grid">
      ${seats
        .map((s) => {
          const k = draftSeats[s] || 'local'
          const lbl = k === 'local' ? '本地启发式引擎' : statusData.models[k] || k
          return `
            <div class="setup-seat">
              <div class="setup-seat-tag">
                <i class="setup-dot" style="background:${SEAT_COLORS[s]}"></i>
                ${s} 号选手
              </div>
              <button class="ar-btn" data-pick-seat="${s}">
                ${k === 'local' ? '⚡' : modelLogoSvg(lbl)}
                <span>${escHtml(shortModelName(lbl))}</span>
              </button>
            </div>`
        })
        .join('')}
    </div>
  `
  body.querySelector('#nm-count').onchange = (e) => {
    draftCount = Number(e.target.value)
    renderNewModal()
  }
  body.querySelector('#nm-seed').onchange = (e) => {
    draftSeed = Number(e.target.value) || 202601
  }
  body.querySelectorAll('[data-pick-seat]').forEach((btn) => {
    btn.onclick = () => {
      const s = btn.dataset.pickSeat
      modelPicker.open({
        title: `为 ${s} 号席位选择模型`,
        models: statusData.models,
        profiles: statusData.profiles,
        current: draftSeats[s],
        onManage: statusData.spectator ? null : () => providerModal.open(statusData.profiles),
        applyAllLabel: '应用到全部席位',
        pickAll: (key) => {
          ;['A', 'B', 'C', 'D'].slice(0, draftCount).forEach((seat) => (draftSeats[seat] = key))
          renderNewModal()
        },
        pick: (key) => {
          draftSeats[s] = key
          renderNewModal()
        },
      })
    }
  })
}

function openThoughtHistory(seat) {
  const rows = callRows.filter((r) => r.seat === seat).slice().reverse()
  document.getElementById('thought-title').textContent = `${seat} 号席位 · 思考记录（${rows.length} 条）`
  document.getElementById('thought-body').innerHTML = rows.length
    ? rows
        .map(
          (r) => `
        <div class="thought-log-item">
          <div class="thought-log-head">
            <span>回合 ${r.turn} · ${escHtml(shortModelName(statusData.models[r.model] || r.model))}</span>
            <span>${r.failed ? '⚠ ' + escHtml(r.failed) : `${r.seconds}s`}</span>
          </div>
          <div class="thought-log-body">${escHtml(cleanThought(r.thought, '', r.response) || '（无思考内容）')}</div>
          ${r.response ? `<div class="thought-log-resp">${escHtml(r.response)}</div>` : ''}
        </div>`
        )
        .join('')
    : '<div style="text-align:center;color:var(--muted);padding:32px 0">暂无思考记录</div>'
  document.getElementById('thought-modal').hidden = false
}

let matchFilter = 'all'

function formatMatchTime(ts) {
  if (!ts) return '—'
  const d = new Date(ts * 1000)
  const now = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const startDay = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const diffDays = Math.round((startToday - startDay) / 86400000)
  if (diffDays === 0) return `今天 ${hm}`
  if (diffDays === 1) return `昨天 ${hm}`
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hm}`
}

function modelLabelForKey(key) {
  if (!key || key === 'local') return '本地启发式'
  return statusData.models?.[key] || key
}

function renderMatchesModal() {
  const body = document.getElementById('matches-body')
  const all = statusData.matches || []
  const doneMatches = all.filter((m) => Boolean(m.result))
  const liveMatches = all.filter((m) => !m.result)

  // Compute win tally across finished matches
  const tally = new Map()
  for (const m of doneMatches) {
    const models = m.config?.models || {}
    const seen = new Set()
    for (const [seat, key] of Object.entries(models)) {
      const k = key || 'local'
      if (!tally.has(k)) tally.set(k, { key: k, wins: 0, played: 0 })
      const entry = tally.get(k)
      if (!seen.has(k)) {
        entry.played += 1
        seen.add(k)
      }
      if (m.winner === seat) entry.wins += 1
    }
  }
  const boardRows = [...tally.values()].sort((a, b) => b.wins - a.wins || b.played - a.played)

  const filtered =
    matchFilter === 'done' ? doneMatches : matchFilter === 'live' ? liveMatches : all

  const boardHtml = boardRows.length
    ? `
      <div class="mh-board">
        <div class="mh-board-label">战绩总览（已完赛 ${doneMatches.length} 场）</div>
        ${boardRows
          .map((row) => {
            const lbl = modelLabelForKey(row.key)
            const icon = row.key === 'local' ? '⚡' : modelLogoSvg(lbl)
            return `<span class="mh-win-pill" title="${escHtml(lbl)}">${icon}<span>${escHtml(shortModelName(lbl))}</span><small>${row.wins}胜 / ${row.played}场</small></span>`
          })
          .join('')}
      </div>`
    : ''

  const listHtml = filtered.length
    ? filtered
        .map((m) => {
          const isActive = m.id === statusData.id
          const models = m.config?.models || {}
          const seats = m.config?.seats || Object.keys(models)
          const maxT = m.config?.max_turns || 120
          const winnerKey = m.winner ? models[m.winner] : null
          const winnerName = m.winner
            ? `${m.winner} · ${shortModelName(modelLabelForKey(winnerKey))}`
            : ''
          let statusPill = `<span class="mh-status idle">⏸ 未开打</span>`
          if (m.result) statusPill = `<span class="mh-status win">🏆 ${escHtml(winnerName || m.result)} 胜出</span>`
          else if (m.latest > 0 || (isActive && statusData.running)) statusPill = `<span class="mh-status live">⚡ 进行中</span>`

          const seatsHtml = seats
            .map((seat) => {
              const key = models[seat] || 'local'
              const lbl = modelLabelForKey(key)
              const sum = m.summary?.[seat]
              const isWinner = m.winner === seat
              const isKo = sum && !sum.alive
              const statsText = sum
                ? `<span>${sum.score}分</span><span>·</span><span>${sum.lines}行</span><span>·</span><span>攻↑${sum.garbage_sent}</span>`
                : '<span>暂无战绩</span>'
              const koTag = isKo ? `<span class="mh-ko-tag">K.O. #${sum.ko_turn || m.latest}</span>` : ''
              return `
                <div class="mh-seat ${isWinner ? 'is-winner' : ''} ${isKo ? 'is-ko' : ''}">
                  <div class="mh-seat-top">
                    <i class="mh-seat-dot" style="background:${SEAT_COLORS[seat] || '#38bdf8'}"></i>
                    <span class="mh-seat-key">${seat}</span>
                    ${key === 'local' ? '<span>⚡</span>' : modelLogoSvg(lbl)}
                    <span class="mh-seat-name" title="${escHtml(lbl)}">${escHtml(shortModelName(lbl))}</span>
                    ${isWinner ? '<span class="mh-crown" title="冠军">👑</span>' : ''}
                  </div>
                  <div class="mh-seat-stats">${statsText}${koTag}</div>
                </div>`
            })
            .join('')

          const replayBtn =
            m.latest > 0
              ? `<button class="ar-btn primary" data-replay="${m.id}">▶ 回放</button>`
              : ''
          const resumeBtn =
            !m.result && !statusData.spectator
              ? `<button class="ar-btn" data-resume="${m.id}">▶ 继续</button>`
              : ''
          const selectBtn = isActive
            ? `<button class="ar-btn" disabled>当前</button>`
            : `<button class="ar-btn" data-select="${m.id}">查看</button>`
          const delBtn = !statusData.spectator
            ? `<button class="ar-btn danger" data-del="${m.id}" title="删除此对局">删除</button>`
            : ''

          return `
            <div class="mh-card ${isActive ? 'is-active' : ''}">
              <div class="mh-head">
                <div class="mh-head-left">
                  <span class="mh-id">#${m.id}</span>
                  ${statusPill}
                </div>
                <span class="mh-meta">${m.latest} / ${maxT} 回合 · 种子 ${m.seed} · ${formatMatchTime(m.created)}${m.usage?.tokens > 0 ? ` · ${m.usage.tokens.toLocaleString()} tok` : ''}</span>
              </div>
              <div class="mh-seats">${seatsHtml}</div>
              <div class="mh-foot">${replayBtn}${resumeBtn}${selectBtn}${delBtn}</div>
            </div>`
        })
        .join('')
    : '<div class="mh-empty">当前筛选下暂无对局记录</div>'

  body.innerHTML = `
    <div class="mh-top">
      <div class="mh-stats">共 <strong>${all.length}</strong> 场 · 已完赛 <strong>${doneMatches.length}</strong> · 未完赛 <strong>${liveMatches.length}</strong></div>
      <div class="mh-filters" role="tablist">
        <button class="mh-filter-btn ${matchFilter === 'all' ? 'active' : ''}" data-filter="all">全部</button>
        <button class="mh-filter-btn ${matchFilter === 'done' ? 'active' : ''}" data-filter="done">已完赛</button>
        <button class="mh-filter-btn ${matchFilter === 'live' ? 'active' : ''}" data-filter="live">未完赛</button>
      </div>
    </div>
    ${boardHtml}
    <div class="mh-list">${listHtml}</div>
  `

  body.querySelectorAll('[data-filter]').forEach((btn) => {
    btn.onclick = () => {
      matchFilter = btn.dataset.filter
      renderMatchesModal()
    }
  })
  body.querySelectorAll('[data-replay]').forEach((btn) => {
    btn.onclick = async () => {
      const target = Number(btn.dataset.replay)
      stopReplay()
      try {
        if (target !== statusData.id) {
          await apiPost({ action: 'select', target })
        }
        document.getElementById('matches-modal').hidden = true
        followLive = false
        await poll()
        viewTurn = 0
        await ensureFrame(0, false)
        await startReplay()
      } catch (e) {
        alert(e.message)
      }
    }
  })
  body.querySelectorAll('[data-resume]').forEach((btn) => {
    btn.onclick = async () => {
      stopReplay()
      try {
        await apiPost({ action: 'resume', target: Number(btn.dataset.resume) })
        document.getElementById('matches-modal').hidden = true
        followLive = true
        await poll()
      } catch (e) {
        alert(e.message)
      }
    }
  })
  body.querySelectorAll('[data-select]').forEach((btn) => {
    btn.onclick = async () => {
      stopReplay()
      try {
        await apiPost({ action: 'select', target: Number(btn.dataset.select) })
        document.getElementById('matches-modal').hidden = true
        followLive = true
        await poll()
      } catch (e) {
        alert(e.message)
      }
    }
  })
  body.querySelectorAll('[data-del]').forEach((btn) => {
    btn.onclick = async () => {
      const target = Number(btn.dataset.del)
      if (!confirm(`确定删除对局 #${target} 及其所有回放与思考记录吗？`)) return
      try {
        await apiPost({ action: 'delete', target })
        await poll()
        renderMatchesModal()
      } catch (e) {
        alert(e.message)
      }
    }
  })
}

function openMatches() {
  renderMatchesModal()
  document.getElementById('matches-modal').hidden = false
}

function stopReplay() {
  if (replayTimer) {
    clearTimeout(replayTimer)
    replayTimer = null
  }
  updateFooter()
}

function scheduleReplayTick() {
  const delay = Math.max(280, Math.round(720 / (localSpeed || 1)))
  replayTimer = setTimeout(async () => {
    if (!replayTimer) return
    const latest = currentMatch()?.latest || 0
    if (viewTurn >= latest) {
      stopReplay()
      return
    }
    viewTurn += 1
    await ensureFrame(viewTurn, true)
    if (!replayTimer) return
    if (viewTurn >= latest) {
      stopReplay()
      return
    }
    scheduleReplayTick()
  }, delay)
}

async function startReplay() {
  const latest = currentMatch()?.latest || 0
  if (!latest) return
  stopReplay()
  followLive = false
  if (viewTurn >= latest) {
    viewTurn = 0
    await ensureFrame(0, false)
  }
  scheduleReplayTick()
  updateFooter()
}

// Events
document.getElementById('btn-rail').onclick = () => setRail(!shell.classList.contains('rail-collapsed'))
document.getElementById('btn-rail-close').onclick = () => setRail(true)
document.getElementById('btn-rail-tab').onclick = () => setRail(false)
document.getElementById('btn-usage').onclick = () =>
  usageModal.open({
    match: currentMatch(),
    matches: statusData.matches,
    calls: callRows,
    models: statusData.models,
  })
document.getElementById('btn-providers').onclick = () => providerModal.open(statusData.profiles)
document.getElementById('btn-new').onclick = openNewModal
document.getElementById('btn-matches').onclick = openMatches

document.getElementById('btn-start-match').onclick = async () => {
  stopReplay()
  const models = {}
  ;['A', 'B', 'C', 'D'].slice(0, draftCount).forEach((s) => (models[s] = draftSeats[s] || 'local'))
  await apiPost({ action: 'new', models, seed: draftSeed, count: draftCount, max_turns: 120 })
  document.getElementById('new-modal').hidden = true
  followLive = true
  await poll()
}

document.getElementById('btn-play').onclick = async () => {
  const m = currentMatch()
  const latest = m?.latest || 0
  if (replayTimer) {
    stopReplay()
    return
  }
  if (m?.result || (!followLive && viewTurn < latest)) {
    await startReplay()
    return
  }
  await apiPost({ action: statusData.running ? 'pause' : 'play' })
  await poll()
}
document.getElementById('btn-step').onclick = async () => {
  const m = currentMatch()
  const latest = m?.latest || 0
  if (m?.result || (!followLive && viewTurn < latest)) {
    stopReplay()
    followLive = false
    viewTurn = Math.min(latest, viewTurn + 1)
    await ensureFrame(viewTurn, true)
    return
  }
  followLive = true
  await apiPost({ action: 'step' })
  await poll()
}
document.getElementById('btn-first').onclick = async () => {
  stopReplay()
  followLive = false
  viewTurn = 0
  await ensureFrame(0)
}
document.getElementById('btn-prev').onclick = async () => {
  stopReplay()
  followLive = false
  viewTurn = Math.max(0, viewTurn - 1)
  await ensureFrame(viewTurn)
}
document.getElementById('btn-live').onclick = async () => {
  stopReplay()
  followLive = true
  viewTurn = currentMatch()?.latest || 0
  await ensureFrame(viewTurn)
}
document.getElementById('scrub').oninput = async (e) => {
  const requested = Number(e.target.value)
  stopReplay()
  followLive = false
  viewTurn = requested
  await ensureFrame(viewTurn)
}
document.getElementById('btn-speed').onclick = async () => {
  const speeds = [0.5, 1, 2, 4]
  const next = speeds[(speeds.indexOf(localSpeed || statusData.speed || 1) + 1) % speeds.length]
  localSpeed = next
  updateFooter()
  if (replayTimer) {
    clearTimeout(replayTimer)
    scheduleReplayTick()
  }
  if (!currentMatch()?.result && !statusData.spectator) {
    await apiPost({ action: 'speed', speed: next })
    await poll()
  }
}

document.getElementById('rail-list').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-act]')
  if (btn) {
    const seat = btn.dataset.seat
    if (btn.dataset.act === 'history') openThoughtHistory(seat)
    if (btn.dataset.act === 'switch') {
      modelPicker.open({
        title: `切换 ${seat} 号席位模型`,
        models: statusData.models,
        profiles: statusData.profiles,
        current: currentMatch()?.config?.models?.[seat] || 'local',
        onManage: statusData.spectator ? null : () => providerModal.open(statusData.profiles),
        pick: async (key) => {
          try {
            await apiPost({ action: 'seat_model', seat, model: key })
            await poll()
          } catch (err) {
            alert(err.message)
          }
        },
      })
    }
    return
  }
  const card = e.target.closest('.seat-card')
  if (card) openThoughtHistory(card.dataset.seat)
})

document.querySelectorAll('[data-close]').forEach((btn) => {
  btn.onclick = () => (document.getElementById(btn.dataset.close).hidden = true)
})
document.querySelectorAll('.ar-modal').forEach((m) => {
  m.addEventListener('click', (e) => {
    if (e.target === m) m.hidden = true
  })
})

window.addEventListener('resize', resizeCanvas)
resizeCanvas()

function raf(now) {
  drawStage(now)
  requestAnimationFrame(raf)
}
requestAnimationFrame(raf)

poll()
setInterval(poll, 750)
