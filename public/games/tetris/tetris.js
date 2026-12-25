import { layoutBoards, tile, drawWell } from './stage.js'
import { duelCast, drawDuelist, reaction } from './duel.js'
import {
  createModelPicker,
  createProvidersModal,
  describeModel,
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

// prettier-ignore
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
// prettier-ignore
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

const SEAT_COLORS = { A: '#4bd4ff', B: '#ff8068', C: '#b094ff', D: '#4ee4b1' }
const compact = matchMedia('(max-width: 1039px), (max-height: 540px)')
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)')

const shell = document.getElementById('shell')
const canvas = document.getElementById('tetris-canvas')
const ctx = canvas.getContext('2d')

let statusData = {
  id: 0,
  matches: [],
  models: {},
  profiles: {},
  running: false,
  busy: false,
  speed: 1,
  streams: {},
}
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

function setRail(collapsed, remember = true) {
  shell.classList.toggle('rail-collapsed', collapsed)
  document.getElementById('btn-rail').setAttribute('aria-expanded', String(!collapsed))
  if (remember) document.getElementById(collapsed ? 'btn-rail' : 'btn-rail-close').focus({ preventScroll: true })
  if (remember && !compact.matches) localStorage.setItem('arena.tetris.rail', collapsed ? '1' : '0')
}
function syncRail() {
  setRail(compact.matches || localStorage.getItem('arena.tetris.rail') === '1', false)
}
syncRail()
compact.addEventListener('change', syncRail)

let boards = []
let dirty = true
function positionLanes() {
  const seats = activeFrame?.state.seats
  if (!seats) return
  boards = layoutBoards(canvas.clientWidth, canvas.clientHeight, seats.length, cast.some(Boolean))
  document.querySelectorAll('.lane').forEach((lane, i) => {
    const { bx, by, bw, bh, labelWidth, header, footer } = boards[i]
    lane.style.left = `${bx + bw / 2}px`
    lane.style.top = `${by - header}px`
    lane.style.width = `${labelWidth}px`
    lane.style.height = `${header + bh + footer}px`
    lane.querySelector('.seat-line').style.height = `${header}px`
    lane.querySelector('.stats').style.height = `${footer}px`
  })
  dirty = true
}

function resizeCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  canvas.width = Math.round(canvas.clientWidth * dpr)
  canvas.height = Math.round(canvas.clientHeight * dpr)
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  positionLanes()
  drawStage(performance.now())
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
    spawnX: piece === 'O' ? 4 : 3,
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
      place && prevPlayer?.board ? computePlacement(prevPlayer.board, place.piece, place.rot, place.x) : null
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
  ctx.save()
  ctx.globalAlpha *= alpha
  if (glow) {
    ctx.shadowColor = glow + '94'
    ctx.shadowBlur = cell * 0.5
  }
  tile(ctx, bx + x * cell, by + y * cell, cell, color)
  ctx.restore()
}

function drawBoardCells(bx, by, cell, board, offsetY = 0) {
  for (let y = 0; y < 20; y++) {
    for (let x = 0; x < 10; x++) {
      const val = board[y][x]
      if (val) tile(ctx, bx + x * cell, by + y * cell + offsetY, cell, PIECE_COLORS[val])
    }
  }
}

function drawSpawn(bx, by, cell, st, player) {
  if (!player.alive || st.result) return
  const piece = st.queue[st.turn]
  const cells = MINI_SHAPES[piece]
  const col = piece === 'O' ? 4 : 3
  const row = piece === 'I' ? 0 : 1
  if (collidesBoard(player.board, cells, col, row)) return
  const color = PIECE_COLORS[PIECE_IDS[piece]]
  for (const [x, y] of cells) drawCell(bx, by, cell, col + x, row + y, color, 1, color)
}

function drawCallout(cx, cy, text, color, alpha = 1) {
  ctx.save()
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha))
  ctx.font = '800 13px sans-serif'
  const tw = ctx.measureText(text).width
  const pw = Math.min(tw + 18, boards[0].bw + 6)
  const ph = 24
  drawRoundedRect(cx - pw / 2, cy - ph / 2, pw, ph, 12)
  ctx.fillStyle = 'rgba(7, 11, 22, 0.9)'
  ctx.fill()
  ctx.lineWidth = 1.4
  ctx.strokeStyle = color
  ctx.stroke()
  ctx.fillStyle = color
  ctx.textAlign = 'center'
  ctx.fillText(text, cx, cy + 4.5, pw - 12)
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
    pAnim = Math.max(0, (now - turnAnim.start) / turnAnim.dur)
    if (pAnim >= 1) {
      turnAnim = null
      pAnim = 1
    }
  }

  const st = activeFrame.state
  const seats = st.seats || []
  const wing = boards[0].bx
  const { castHeight, header } = boards[0]
  const showCast = castHeight || (wing >= 110 && h >= 360)
  boardCenters = {}

  seats.forEach((seat, idx) => {
    const p = st.players[seat]
    const sa = turnAnim?.seats?.[seat] || null
    const { bw, bh, cell } = boards[idx]
    let { bx, by } = boards[idx]
    const accent = SEAT_COLORS[seat]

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

    ctx.save()
    const flash = sa && sa.garbageIn > 0 && pAnim >= 0.8 && pAnim < 1
    drawWell(ctx, bx, by, bw, bh, flash ? '#ff514d' : p.alive ? accent : '#676770')

    // Clipped board rendering for smooth 4-phase choreography
    ctx.save()
    ctx.beginPath()
    ctx.rect(bx, by, bw, bh)
    ctx.clip()

    if (!sa || pAnim >= 1) {
      drawBoardCells(bx, by, cell, p.board)
      drawSpawn(bx, by, cell, st, p)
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
        const curY = (pl.piece === 'I' ? 0 : 1) * (1 - t1) + pl.spawnY * t1
        for (const [cx, cy] of curCells) {
          drawCell(bx, by, cell, curX + cx, curY + cy, pColor, 1, pColor)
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
        const labelMap = { 1: '单消', 2: '双消!', 3: '三连消!!', 4: '四连消！' }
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
          drawCallout(bx + bw / 2, by + bh * 0.49 - ct * 18, `抵消 ${sa.canceled} 行`, '#4ade80', 1 - ct * 0.65)
        }
      }
      if (pAnim >= 0.78 && sa.garbageIn > 0) {
        const gt = (pAnim - 0.78) / 0.22
        drawCallout(bx + bw / 2, by + bh * 0.72 - gt * 16, `干扰 +${sa.garbageIn} 行`, '#f87171', 1 - gt * 0.35)
      }
    }

    if (p.garbage_pending > 0 && p.alive && !st.result) {
      const gh = Math.min(bh, p.garbage_pending * cell)
      ctx.fillStyle = '#ff645e'
      ctx.fillRect(bx - 7, by + bh - gh, 3, gh)
      if (!sa) drawCallout(bx + bw / 2, by + bh * 0.44, `待压 +${p.garbage_pending}`, '#ff918a')
    }

    const beforeLock = sa && pAnim < 0.56
    const portrait =
      showCast &&
      cast[idx] &&
      drawDuelist(
        ctx,
        cast[idx],
        beforeLock ? 1 : reaction(st, seat, followLive && statusData.busy && !statusData.streams?.[seat]?.ready),
        beforeLock || castHeight ? '' : p.taunt,
        castHeight ? bx + bw / 2 : idx ? w - wing / 2 : wing / 2,
        castHeight ? by - header - castHeight / 2 : by + bh / 2,
        castHeight ? bw : wing - 8,
        castHeight ? castHeight * 1.42 : h,
        now,
        pAnim,
      )
    if (p.taunt && (!portrait || castHeight) && !sa && p.alive && !st.result && bw >= 140) {
      const limit = Math.floor((bw - 24) / 13)
      const text = p.taunt.length > limit ? p.taunt.slice(0, limit) + '…' : p.taunt
      drawCallout(bx + bw / 2, by + bh * 0.28, text, accent)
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
      const tx = to.bx + 8
      const ty = to.by + to.bh - 18
      const mx = (fx + tx) / 2
      const my = Math.min(fy, ty) - Math.min(96, from.bh * 0.3)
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
      const label = `攻击 +${atk.amount}`
      ctx.font = '800 11px sans-serif'
      const lw = ctx.measureText(label).width + 14
      const cx = Math.max(lw / 2 + 2, Math.min(w - lw / 2 - 2, px))
      drawRoundedRect(cx - lw / 2, py - 24, lw, 20, 10)
      ctx.fillStyle = 'rgba(15, 23, 42, 0.94)'
      ctx.fill()
      ctx.lineWidth = 1.2
      ctx.strokeStyle = '#fbbf24'
      ctx.stroke()
      ctx.fillStyle = '#fef08a'
      ctx.textAlign = 'center'
      ctx.textAlign = 'center'
      ctx.fillText(label, cx, py - 10)
      ctx.restore()
    }
  }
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

function shapeIcon(piece) {
  const cells = MINI_SHAPES[piece]
  const left = (3 - Math.max(...cells.map(([x]) => x))) / 2
  const top = piece === 'I' ? -0.5 : 0
  const blocks = cells.map(
    ([x, y]) => `<rect x="${(left + x) * 10}" y="${(top + y) * 10}" width="9" height="9" rx="1.6"/>`,
  )
  return `<svg viewBox="0 0 40 20" class="shape" role="img" aria-label="${piece} 型" fill="${PIECE_COLORS[PIECE_IDS[piece]]}">${blocks.join('')}</svg>`
}

function renderLineup(st) {
  const seats = st.seats
  const names = seats.map((seat) => seatModelLabel(seat))
  const lineup = document.getElementById('lineup')
  const lineupKey = JSON.stringify([statusData.id, seats, names, cast.some(Boolean)])
  if (lineup.dataset.key !== lineupKey) {
    lineup.dataset.key = lineupKey
    lineup.innerHTML = seats
      .map(
        (seat, i) => `
      <section class="lane" style="--seat-color:${SEAT_COLORS[seat]}" aria-label="${seat} 号选手">
        <div class="seat-line">
          <span class="seat-id">${seat}</span>
          <span class="lane-name" title="${escHtml(names[i])}">${names[i] === '本地启发式' ? '本地<span>启发式</span>' : escHtml(shortModelName(names[i]))}</span>
          <strong title="得分"></strong>
        </div>
        <div class="stats"><span>消行<b></b></span><span>攻击<b></b></span><span>连击<b></b></span></div>
      </section>`,
      )
      .join('')
    positionLanes()
  }
  seats.forEach((seat, i) => {
    const lane = lineup.children[i]
    const player = st.players[seat]
    lane.classList.toggle('dead', !player.alive)
    lane.classList.toggle('winner', st.winner === seat)
    lane.querySelector('strong').textContent = player.score.toLocaleString('en-US')
    const numbers = lane.querySelectorAll('b')
    numbers[0].textContent = player.lines
    numbers[1].textContent = player.garbage_sent
    numbers[2].textContent = player.combo
    numbers[2].parentElement.classList.toggle('combo', player.combo >= 2)
  })
  document.getElementById('format').textContent = { 2: '双人对决', 3: '三人混战', 4: '四人混战' }[seats.length]
  document.getElementById('match-id').textContent = '#' + statusData.id
  const pieces = st.queue.slice(st.turn + 1, Math.min(st.turn + 4, st.max_turns))
  document.getElementById('queue').hidden = !!st.result
  const next = document.getElementById('next-pieces')
  if (next.dataset.pieces !== pieces.join('')) {
    next.dataset.pieces = pieces.join('')
    next.innerHTML = pieces.map(shapeIcon).join('') || '最后一块'
  }
}

function renderRail() {
  const list = document.getElementById('rail-list')
  const st = activeFrame?.state
  if (!st) return
  renderLineup(st)
  // Keep buttons mounted as streams arrive so focus and touch targets survive polling.
  const key = JSON.stringify([st.seats, statusData.spectator])
  if (list.dataset.key !== key) {
    list.dataset.key = key
    list.innerHTML = st.seats
      .map(
        (seat) => `
      <article class="seat-card" style="--seat-color:${SEAT_COLORS[seat]}" data-seat="${seat}">
        <div class="seat-line">
          <span class="seat-id">${seat}</span><span class="pilot"></span>
          <time></time>
          <div class="insight-actions">
          <button title="思考记录" data-act="history" data-seat="${seat}" aria-label="${seat} 席思考记录">
            <svg viewBox="0 0 24 24"><path d="M4 4h16v13H9l-5 4zM8 9h8m-8 4h4"/></svg>
          </button>
          ${
            statusData.spectator
              ? ''
              : `<button title="换模型" data-act="switch" data-seat="${seat}" aria-label="${seat} 席换模型">
            <svg viewBox="0 0 24 24"><path d="M3 7h17l-4-4M21 17H4l4 4"/></svg>
          </button>`
          }
          </div>
        </div>
        <div class="decision"></div>
        <p class="brief"></p><p class="quote"></p>
      </article>`,
      )
      .join('')
  }
  st.seats.forEach((seat, i) => {
    const card = list.children[i]
    const player = st.players[seat]
    const pending = followLive && statusData.busy && player.alive
    const stream = pending ? statusData.streams?.[seat] : null
    const last = callForTurn(seat, viewTurn)
    const label = seatModelLabel(seat)
    card.classList.toggle('dead', !player.alive)
    const pilot = card.querySelector('.pilot')
    if (pilot.title !== label) {
      pilot.title = label
      const icon = label === '本地启发式' ? '' : modelLogoSvg(label)
      pilot.innerHTML = icon + escHtml(shortModelName(label))
    }
    const time = card.querySelector('time')
    if (pending) {
      time.className = stream?.failed ? 'failed' : 'thinking'
      if (stream?.ready) {
        time.textContent = (stream.failed ? '已降级' : '已决策') + ' · ' + stream.seconds + 's'
      } else {
        time.textContent = (stream?.thought ? '接收中' : '等待中') + ' · ' + statusData.elapsed + 's'
      }
    } else {
      time.className = last?.failed ? 'failed' : ''
      time.textContent = !player.alive
        ? '已淘汰'
        : last?.failed
          ? '已降级'
          : !last
            ? '待命'
            : last.model === 'local'
              ? ''
              : last.seconds + 's'
    }
    const act = player.last_action
    const decision = card.querySelector('.decision')
    decision.hidden = !act || pending
    if (act && decision.dataset.turn !== `${statusData.id}:${viewTurn}`) {
      decision.dataset.turn = `${statusData.id}:${viewTurn}`
      const rotation = SHAPES[act.piece][act.rot]
      const column = act.x + Math.min(...rotation.map(([x]) => x)) + 1
      decision.innerHTML = `${shapeIcon(act.piece)} 第 ${column} 列 · 旋转 ${act.rot * 90}°
        ${act.lines ? `<span class="clear">消 ${act.lines} 行</span>` : ''}
        ${player.garbage_pending ? `<span class="alert">待压 +${player.garbage_pending}</span>` : ''}`
    }
    const brief = card.querySelector('.brief')
    let text
    if (pending) {
      const live = stream?.thought?.trim()
      if (live && !live.startsWith('{')) {
        text = live
      } else {
        text = statusData.elapsed >= 30 ? '响应较慢，仍在等待本回合结果' : '等待本回合决策'
      }
    } else {
      text = last?.model === 'local' && player.plan
        ? player.plan
        : cleanThought(last?.thought, player.plan, last?.response)
    }
    if (brief.textContent !== text) brief.textContent = text
    const quote = card.querySelector('.quote')
    quote.hidden = !player.taunt || pending
    quote.textContent = player.taunt ? `“${player.taunt}”` : ''
  })
}

function updateFooter() {
  const m = currentMatch()
  const maxT = m?.config?.max_turns || 120
  const latest = m?.latest || 0
  const finished = m?.result && viewTurn === latest
  const historical = !followLive && viewTurn < latest
  const playing = !!replayTimer || (!historical && statusData.running && !statusData.spectator)
  document.getElementById('turn-label').textContent = `回合 ${viewTurn} / ${maxT}`
  const state = document.getElementById('state-label')
  state.textContent = replayTimer
    ? '回放中'
    : historical
      ? '查看历史'
      : finished
        ? '已结束'
        : statusData.busy
          ? '等待决策'
          : statusData.running
            ? '进行中'
            : latest
              ? '已暂停'
              : '就绪'
  state.classList.toggle('active', !!replayTimer || (!historical && statusData.running))
  const scrub = document.getElementById('scrub')
  // While live the trail shows how much of the match has actually been played.
  const duration = m?.result ? latest : maxT
  scrub.max = String(duration)
  scrub.disabled = !latest
  scrub.value = String(viewTurn)
  scrub.style.setProperty('--progress', (viewTurn / duration) * 100 + '%')
  scrub.style.setProperty('--available', (latest / duration) * 100 + '%')
  scrub.setAttribute('aria-valuetext', '回合 ' + viewTurn)
  const play = document.getElementById('btn-play')
  play.classList.toggle('playing', playing)
  const label = playing ? '暂停' : m?.result || historical || statusData.spectator ? '回放' : '播放'
  play.title = label + ' (空格)'
  play.setAttribute('aria-label', label)
  play.disabled = !m || (statusData.spectator && !latest)
  document.getElementById('btn-first').disabled = document.getElementById('btn-prev').disabled = !viewTurn
  document.getElementById('btn-step').disabled = !m || !!finished || (statusData.spectator && !historical)
  document.getElementById('btn-live').disabled = followLive
  document.getElementById('btn-speed').textContent = `${localSpeed || statusData.speed || 1}×`
  const banner = document.getElementById('banner')
  banner.hidden = !finished
  if (finished && banner.querySelector('b').textContent !== m.result)
    banner.querySelector('b').textContent = m.result
  const errBar = document.getElementById('err-bar')
  errBar.hidden = !statusData.error
  errBar.textContent = statusData.error || ''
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
  if (activeFrame !== data || cast.some(Boolean)) dirty = true
  activeFrame = data
  cast = duelCast(data.state.seats, currentMatch()?.config?.models || {}, statusData.models)
  if (!reduceMotion.matches && animate && prevFrame?.state && data?.state) {
    turnAnim = buildTurnAnim(prevFrame.state, data.state, data.events || [])
  } else if (turnAnim?.frame !== data) {
    turnAnim = null
  }
  if (turnAnim) turnAnim.frame = data
  renderRail()
  updateFooter()
}

let busySince = 0
async function poll() {
  try {
    const prevId = statusData.id
    const prevLatest = currentMatch()?.latest || 0
    statusData = await apiGet('/api/games/tetris/status')
    // An already running server may not report per-turn timing until its next restart.
    if (!statusData.busy || prevId !== statusData.id || prevLatest !== currentMatch()?.latest) busySince = 0
    if (statusData.busy) {
      busySince ||= performance.now()
      statusData.elapsed ??= Math.floor((performance.now() - busySince) / 1000)
    }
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
    if (!replayTimer && !statusData.spectator && !currentMatch()?.result && statusData.speed) {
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
    const bar = document.getElementById('err-bar')
    bar.textContent = '无法同步对局，正在重试…'
    bar.hidden = false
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
    <p id="setup-error" role="alert" hidden></p>
    <div class="setup-options">
      <label for="nm-count">模式</label>
      <select class="ar-select" id="nm-count">
        <option value="2" ${draftCount === 2 ? 'selected' : ''}>双人对决</option>
        <option value="4" ${draftCount === 4 ? 'selected' : ''}>四人混战</option>
      </select>
      <label for="nm-seed">种子</label>
      <input class="ar-input" id="nm-seed" type="number" value="${draftSeed}" />
    </div>
    <div class="setup-grid">
      ${seats
        .map((s) => {
          const k = draftSeats[s] || 'local'
          const lbl = k === 'local' ? '本地启发式引擎' : statusData.models[k] || k
          const info = describeModel(k, statusData.models, statusData.profiles)
          return `
            <div class="setup-seat">
              <div class="setup-seat-tag">
                <span class="seat-id" style="--seat-color:${SEAT_COLORS[s]}">${s}</span> 选手
              </div>
              <button class="ar-btn setup-pick-btn" data-pick-seat="${s}" title="${escHtml(lbl)}">
                ${info.isLocal ? '<svg class="local" viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14" rx="3"/><path d="M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3M10 10h4v4h-4z"/></svg>' : info.icon}
                <span class="setup-pick-meta">
                  <strong>${escHtml(info.model)}</strong>
                  ${info.isLocal ? '' : `<small>${escHtml(info.source ? `${info.providerLabel} · ${info.source}` : info.providerLabel)}</small>`}
                </span>
                <span class="setup-pick-caret" aria-hidden="true">▾</span>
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
  const rows = callRows.filter((r) => r.seat === seat).reverse()
  document.getElementById('thought-title').textContent = `${seat} 号席位 · 思考记录（${rows.length} 条）`
  document.getElementById('thought-body').innerHTML = rows.length
    ? rows
        .map(
          (r) => `
        <div class="thought-log-item">
          <div class="thought-log-head">
            <span>回合 ${r.turn} · ${escHtml(shortModelName(modelLabelForKey(r.model)))}</span>
            <span>${r.failed ? escHtml(r.failed) : r.model === 'local' ? '' : `${r.seconds}s`}</span>
          </div>
          <div class="thought-log-body">${escHtml(cleanThought(r.thought, '', r.response) || '（无思考内容）')}</div>
          ${r.response ? `<div class="thought-log-resp">${escHtml(r.response)}</div>` : ''}
        </div>`,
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

  const filtered = matchFilter === 'done' ? doneMatches : matchFilter === 'live' ? liveMatches : all

  const boardHtml = boardRows.length
    ? `
      <div class="mh-board">
        <div class="mh-board-label">战绩总览（已完赛 ${doneMatches.length} 场）</div>
        ${boardRows
          .map((row) => {
            const lbl = modelLabelForKey(row.key)
            const icon = row.key === 'local' ? '' : modelLogoSvg(lbl)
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
          const winnerName = m.winner ? `${m.winner} · ${shortModelName(modelLabelForKey(winnerKey))}` : ''
          let statusPill = `<span class="mh-status idle">未开始</span>`
          if (m.result) statusPill = `<span class="mh-status win">${escHtml(winnerName || m.result)} 胜出</span>`
          else if (isActive && statusData.running) statusPill = `<span class="mh-status live">进行中</span>`
          else if (m.latest > 0) statusPill = `<span class="mh-status idle">已暂停</span>`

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
                    <span class="seat-id" style="--seat-color:${SEAT_COLORS[seat]}">${seat}</span>
                    ${key === 'local' ? '' : modelLogoSvg(lbl)}
                    <span class="mh-seat-name" title="${escHtml(lbl)}">${escHtml(shortModelName(lbl))}</span>

                  </div>
                  <div class="mh-seat-stats">${statsText}${koTag}</div>
                </div>`
            })
            .join('')

          const replayBtn =
            m.latest > 0 && (isActive || !statusData.spectator)
              ? `<button class="ar-btn primary" data-replay="${m.id}">回放</button>`
              : ''
          const resumeBtn =
            !m.result && !statusData.spectator ? `<button class="ar-btn" data-resume="${m.id}">继续</button>` : ''
          const selectBtn = isActive
            ? `<button class="ar-btn" disabled>当前</button>`
            : statusData.spectator
              ? ''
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
document.getElementById('rail-shade').onclick = () => setRail(true)
document.getElementById('btn-rules').onclick = () => (document.getElementById('rules-modal').hidden = false)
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
  const submit = document.getElementById('btn-start-match')
  submit.disabled = true
  try {
    await apiPost({ action: 'new', models, seed: draftSeed, count: draftCount, max_turns: 120 })
  } catch (e) {
    const error = document.getElementById('setup-error')
    error.hidden = false
    error.textContent = e.message
    return
  } finally {
    submit.disabled = false
  }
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
  if (statusData.spectator || m?.result || (!followLive && viewTurn < latest)) {
    await startReplay()
    return
  }
  followLive = true
  await apiPost({ action: statusData.running ? 'pause' : 'play' }).catch((e) => alert(e.message))
  await poll()
}
document.getElementById('btn-step').onclick = async () => {
  const m = currentMatch()
  const latest = m?.latest || 0
  if (statusData.spectator || m?.result || (!followLive && viewTurn < latest)) {
    stopReplay()
    followLive = false
    viewTurn = Math.min(latest, viewTurn + 1)
    await ensureFrame(viewTurn, true)
    return
  }
  followLive = true
  await apiPost({ action: 'step' }).catch((e) => alert(e.message))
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
  const requested = Math.min(Number(e.target.value), currentMatch()?.latest || 0)
  e.target.value = String(requested)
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
    await apiPost({ action: 'speed', speed: next }).catch((e) => alert(e.message))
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
  if (card && !window.getSelection()?.toString()) openThoughtHistory(card.dataset.seat)
})

document.querySelectorAll('[data-close]').forEach((btn) => {
  btn.onclick = () => (document.getElementById(btn.dataset.close).hidden = true)
})
document.querySelectorAll('.ar-modal').forEach((m) => {
  m.addEventListener('click', (e) => {
    if (e.target === m) m.hidden = true
  })
})

const fullscreen = document.getElementById('btn-fullscreen')
function updateScreenMode() {
  const expanded = !!document.fullscreenElement || shell.classList.contains('focused')
  fullscreen.title = expanded ? '退出全屏' : '全屏'
  fullscreen.setAttribute('aria-label', fullscreen.title)
  fullscreen.setAttribute('aria-pressed', String(expanded))
}
fullscreen.onclick = async () => {
  if (document.fullscreenElement) return document.exitFullscreen()
  if (!shell.classList.contains('focused') && document.fullscreenEnabled) {
    try {
      await document.documentElement.requestFullscreen()
      return
    } catch {
      // Some embedded browsers advertise fullscreen but refuse the request.
    }
  }
  shell.classList.toggle('focused')
  updateScreenMode()
}
document.addEventListener('fullscreenchange', updateScreenMode)

document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.metaKey || e.altKey || e.ctrlKey) return
  const modal = [...document.querySelectorAll('.ar-modal:not([hidden])')].pop()
  if (modal) {
    if (e.key === 'Escape') modal.querySelector('.ar-modal-close')?.click()
    return
  }
  if (e.key === 'Escape' && shell.classList.contains('focused')) {
    fullscreen.click()
    return
  }
  if (compact.matches && !shell.classList.contains('rail-collapsed')) {
    if (e.key === 'Escape') setRail(true)
    return
  }
  if (e.target.closest('input,select,textarea') || (e.key === ' ' && e.target.closest('button,a'))) return
  const id = { ArrowLeft: 'btn-prev', ArrowRight: 'btn-step', ' ': 'btn-play' }[e.key]
  if (id) {
    e.preventDefault()
    if (!e.repeat) document.getElementById(id).click()
  }
})

new ResizeObserver(resizeCanvas).observe(canvas)
reduceMotion.addEventListener('change', () => {
  if (reduceMotion.matches) turnAnim = null
  dirty = true
})

function raf(now) {
  if (dirty || turnAnim || (!reduceMotion.matches && cast.some(Boolean))) {
    drawStage(now)
    dirty = false
  }
  requestAnimationFrame(raf)
}
requestAnimationFrame(raf)

poll()
setInterval(poll, 750)
