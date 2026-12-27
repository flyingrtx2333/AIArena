import { voice } from '../../shared/voice.js'
import { showError } from '/shared/dialog.js'
import { thinkingBadge } from '/shared/thinking.js'
import { gameReady, gameFailed, waitForFrame, activityLog, matchPoll } from '/shared/game-loading.js'
import { portraitDialogue } from '/shared/model-names.js'
import { warmPortraits } from '/shared/portraits.js'
import { bindScrub, readStatus, replayId, replayPaused, replayWindow, replayTurn, viewing } from '/shared/replay.js'
import { bindSpeedMenu, liveRates, replayRates } from '/shared/speed-menu.js'
import { english, t } from '/shared/locale.js'
import { gameSound, turnSounds } from './sound.js'
import { PIECE_COLORS, PIECE_IDS, MINI_SHAPES, SHAPES, collidesBoard, computePlacement } from './pieces.js'
import { layoutBoards, tile, drawWell } from './stage.js'
import { duelCast, drawDuelist, drawSeatFace, prepareDuel } from './duel.js'
import { brandSvg, matchModelBrand } from '/logos.js'
import {
  createModelPicker,
  createProvidersModal,
  describeModel,
  escHtml,
  providerIconSvg,
  shortModelName,
} from '/shared/providers-modal.js'
import { createMatchHistory } from '/shared/match-history.js'
import { createUsageModal } from '/shared/usage-modal.js'

const sound = gameSound(document.getElementById('btn-sound'))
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
let deferredLog = false
function loadLog() {
  return refreshLog(statusData.id, callRows, currentMatch()?.usage?.count)
}
let activeFrame = null
let cast = []
let turnAnim = null
let boardCenters = {}
let draftSeats = {}
let draftCount = 4
let draftSeed = 202601
let replayTimer = null
let pausedAt = null
let pausedDuration = 0
const stageTime = (now = performance.now()) => (pausedAt ?? now) - pausedDuration

function resumeStage() {
  if (pausedAt === null) return
  pausedDuration += performance.now() - pausedAt
  pausedAt = null
}

let localSpeed = 1
let frameReqSeq = 0

const providerModal = createProvidersModal({
  limitNote: '默认上限 128 Token，自动推理预留 256。手动开启时使用设定上限。',
  onUpdate: (models, profiles) => {
    statusData.models = models
    statusData.profiles = profiles
    renderRail()
  },
})
const modelPicker = createModelPicker()
const usageModal = createUsageModal({ game: 'tetris', seatColors: SEAT_COLORS })

async function apiGet(path) {
  if (deferredLog && path.includes('/frame?') && !path.endsWith('&turn=0')) path += '&rail=1'
  const res = await fetch(path, { cache: path.includes('/frame?') ? 'default' : 'no-store' })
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

function seatLogoHtml(label) {
  if (label === '本地启发式') return providerIconSvg('local')
  const brand = matchModelBrand(label)
  return brand ? brandSvg(brand, `model-logo mark-${brand}`) : providerIconSvg('other')
}

function seatThinkingMeta(seat, last) {
  const key = currentMatch()?.config?.models?.[seat] || 'local'
  if (key === 'local') {
    return { cls: 'off', text: '本地启发式', title: '本地启发式引擎' }
  }
  return thinkingBadge(key, statusData.profiles, last?.reasoning_tokens)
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
    const { bx, by, bw, bh, labelWidth, header, footer, portrait } = boards[i]
    lane.style.left = `${bx + bw / 2}px`
    lane.style.top = `${by - header}px`
    lane.style.width = `${labelWidth}px`
    lane.style.height = `${header + bh + footer}px`
    lane.querySelector('.seat-line').style.height = `${header}px`
    lane.querySelector('.stats').style.height = `${footer}px`
    boards[i].face = lane.querySelector('.seat-face')
    lane.classList.toggle('has-portrait', !!portrait)
    if (portrait) {
      const label = lane.querySelector('.lane-identity')
      label.classList.toggle('inline', portrait.inline)
      label.style.left = `${portrait.cx - bx - bw / 2 + labelWidth / 2}px`
      label.style.top = `${portrait.top + portrait.h - by + header}px`
      label.style.setProperty('--caption-width', `${portrait.space}px`)
    }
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
    sounds: turnSounds(list, nextState.result),
    start: stageTime(),
    dur: Math.round(640 / localSpeed),
    resultAt: nextState.result && nextState.seats.length === 2
      ? list.some(e => e.type === 'garbage_in') ? .8 : .56
      : 0,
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
  const lines = Array.isArray(text) ? text : [text]
  const tw = Math.max(...lines.map(line => ctx.measureText(line).width))
  const pw = Math.min(tw + 18, boards[0].bw + 6)
  const ph = 24 + (lines.length - 1) * 17
  drawRoundedRect(cx - pw / 2, cy - ph / 2, pw, ph, 12)
  ctx.fillStyle = 'rgba(7, 11, 22, 0.9)'
  ctx.fill()
  ctx.lineWidth = 1.4
  ctx.strokeStyle = color
  ctx.stroke()
  ctx.fillStyle = color
  ctx.textAlign = 'center'
  lines.forEach((line, i) => ctx.fillText(line, cx, cy - ph / 2 + 16.5 + i * 17, pw - 12))
  ctx.restore()
}

function drawStage(now) {
  const w = canvas.clientWidth
  const h = canvas.clientHeight
  if (!w || !h) return
  ctx.clearRect(0, 0, w, h)
  if (!activeFrame?.state) return

  let pAnim = 1
  if (turnAnim) {
    pAnim = Math.max(0, (now - turnAnim.start) / turnAnim.dur)
    while (turnAnim.sounds.length && turnAnim.sounds[0].at <= pAnim) sound.play(turnAnim.sounds.shift())
    if (turnAnim.resultAt && pAnim >= turnAnim.resultAt) {
      turnAnim.resultAt = 0
      renderLineup(activeFrame.state)
      updateFooter()
    }
    if (pAnim >= 1) {
      turnAnim = null
      pAnim = 1
    }
  }

  const st = activeFrame.state
  const seats = st.seats || []
  if (boards[0].portrait || (seats.length > 2 && cast.some(Boolean))) {
    const width = boards[0].portrait ? boards[0].portrait.width * Math.max(1.7, ctx.getTransform().a) : 320
    prepareDuel(cast, now, width, followLive ? statusData : null, () => { dirty = true })
  }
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

    if (boards[idx].face && cast[idx]) drawSeatFace(boards[idx].face, cast[idx])
    const portrait = boards[idx].portrait && cast[idx] && drawDuelist(ctx, cast[idx], boards[idx].portrait)
    if (p.taunt && !portrait && !sa && p.alive && !st.result && bw >= 140) {
      // Leave room for the punchline on narrow boards.
      const chars = Array.from(p.taunt)
      const limit = Math.floor((bw - 14) / 13)
      const lines = [chars.slice(0, limit).join('')]
      if (chars.length > limit) {
        lines.push(chars.length > 2 * limit ? chars.slice(limit, 2 * limit - 1).join('') + '…' : chars.slice(limit).join(''))
      }
      drawCallout(bx + bw / 2, by + bh * 0.28, lines, accent)
    }

    // KO overlay
    if (!p.alive && !turnAnim?.resultAt) {
      drawRoundedRect(bx, by, bw, bh, 6)
      ctx.fillStyle = 'rgba(5, 8, 15, 0.72)'
      ctx.fill()
      ctx.fillStyle = '#ef4444'
      ctx.font = '900 24px sans-serif'
      ctx.textAlign = 'center'
      ctx.fillText('K.O.', bx + bw / 2, by + bh / 2)
      ctx.fillStyle = '#cbd5e1'
      ctx.font = '600 11px sans-serif'
      const turn = p.ko_turn || st.turn
      ctx.fillText(english ? `Turn ${turn}` : `第 ${turn} 回合`, bx + bw / 2, by + bh / 2 + 22)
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
  const rows = callRows.length ? callRows : activeFrame?.activity || []
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i]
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
  const lineupKey = JSON.stringify([statusData.id, seats, names, cast.map(Boolean)])
  if (lineup.dataset.key !== lineupKey) {
    lineup.dataset.key = lineupKey
    const titles = names.map(shortModelName)
    lineup.innerHTML = seats
      .map(
        (seat, i) => `
      <section class="lane${seats.length === 2 ? ' duel' : ''}" style="--seat-color:${SEAT_COLORS[seat]}" aria-label="${seat} 号选手">
        <div class="seat-line">
          <span class="lane-identity">
            ${seats.length > 2 && cast[i]
              ? '<canvas class="seat-face" width="180" height="180" aria-hidden="true"></canvas>'
              : `<span class="seat-logo">${seatLogoHtml(names[i])}</span>`}
            <span class="lane-name${titles[i].length > 22 ? ' long' : ''}" title="${escHtml(names[i])}">${names[i] === '本地启发式' ? '本地<span>启发式</span>' : escHtml(titles[i])}</span>
          </span>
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
    lane.classList.toggle('dead', !turnAnim?.resultAt && !player.alive)
    lane.classList.toggle('winner', !turnAnim?.resultAt && st.winner === seat)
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
  const speak = portraitDialogue(currentMatch(), activeFrame.activity || callRows, st.turn)
  // Keep buttons mounted as streams arrive so focus and touch targets survive polling.
  const key = JSON.stringify([st.seats, statusData.spectator])
  if (list.dataset.key !== key) {
    list.dataset.key = key
    list.innerHTML = st.seats
      .map(
        (seat) => `
      <article class="seat-card" style="--seat-color:${SEAT_COLORS[seat]}" data-seat="${seat}">
        <div class="seat-line">
          <span class="seat-logo"></span><span class="pilot"></span>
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
        <div class="think-meta"></div>
        <div class="decision"></div>
        <p class="brief"></p><p class="quote"></p>
      </article>`,
      )
      .join('')
  }
  st.seats.forEach((seat, i) => {
    const card = list.children[i]
    const player = st.players[seat]
    const waiting = followLive && !statusData.busy && player.alive && !statusData.spectator
      ? callRows.findLast(r => r.turn === viewTurn + 1 && r.seat === seat &&
          r.model === currentMatch()?.config.models[seat])
      : null
    const pending = followLive && statusData.busy && player.alive
    const stream = pending ? statusData.streams?.[seat] : null
    const last = callForTurn(seat, viewTurn)
    const label = seatModelLabel(seat)
    card.classList.toggle('dead', !player.alive)
    const pilot = card.querySelector('.pilot')
    if (pilot.title !== label) {
      pilot.title = label
      card.querySelector('.seat-logo').innerHTML = seatLogoHtml(label)
      pilot.textContent = shortModelName(label)
    }
    const thinkMeta = seatThinkingMeta(seat, last)
    const thinkEl = card.querySelector('.think-meta')
    if (thinkEl) {
      const thinkKey = `${thinkMeta.cls}|${thinkMeta.text}|${thinkMeta.title}`
      if (thinkEl.dataset.key !== thinkKey) {
        thinkEl.dataset.key = thinkKey
        thinkEl.innerHTML = `<span class="think-pill ${thinkMeta.cls}" title="${escHtml(thinkMeta.title)}">${escHtml(thinkMeta.text)}</span>`
      }
    }
    const time = card.querySelector('time')
    if (waiting) {
      time.className = waiting.failed ? 'failed' : ''
      time.textContent = waiting.failed ? '待重试' : '决策已保留'
    } else if (pending) {
      time.className = stream?.failed || stream?.retry ? 'failed' : 'thinking'
      if (stream?.retry) {
        time.textContent = `重试 ${stream.retry}/${stream.retries}`
      } else if (stream?.failed) {
        time.textContent = '决策失败'
      } else if (stream?.ready) {
        time.textContent = '已决策 · ' + stream.seconds + 's'
      } else {
        time.textContent = (stream?.thought ? '接收中' : '等待中') + ' · ' + statusData.elapsed + 's'
      }
    } else {
      time.className = last?.failed ? 'failed' : ''
      time.textContent = !player.alive
        ? '已淘汰'
        : last?.failed
          ? '历史代打'
          : !last
            ? '待命'
            : last.model === 'local'
              ? ''
              : last.seconds + 's'
    }
    const act = player.last_action
    const decision = card.querySelector('.decision')
    decision.hidden = !act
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
    if (waiting) {
      text = waiting.failed || waiting.thought || '等待其他选手'
    } else if (pending) {
      const live = stream?.thought?.trim()
      if (live && !live.startsWith('{')) {
        text = live
      } else if (last?.failed) {
        text = '上回合调用失败 · ' + last.failed
      } else if (player.plan && statusData.elapsed < 30) {
        text = '上回合 · ' + player.plan
      } else {
        text = statusData.elapsed >= 30 ? '响应较慢，仍在等待本回合结果' : '等待本回合决策'
      }
    } else if (last?.failed) {
      text = last.failed
    } else {
      text = last?.model === 'local' && player.plan
        ? player.plan
        : cleanThought(last?.thought, player.plan, last?.response)
    }
    if (!waiting?.failed && !last?.failed) text = speak(text)
    const receiving = !!stream?.thought && !stream.ready && !stream.retry && !stream.failed
    brief.classList.toggle('receiving', receiving)
    if (brief.textContent !== text) {
      brief.textContent = text
      if (receiving) brief.scrollTop = brief.scrollHeight
    }
    const quote = card.querySelector('.quote')
    quote.hidden = !player.taunt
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
  const retrying = Object.values(statusData.streams || {}).some(s => s.retry)
  const retry = !historical && !statusData.spectator && !statusData.busy && !finished &&
    callRows.some(r => r.turn === latest + 1 && r.failed)
  document.getElementById('turn-label').textContent = `回合 ${viewTurn} / ${maxT}`
  const state = document.getElementById('state-label')
  state.textContent = replayTimer
    ? '回放中'
    : historical
      ? '查看历史'
      : finished
        ? '已结束'
        : statusData.busy
          ? retrying ? '重试中' : '等待决策'
          : retry ? '待重试'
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
  scrub.dataset.playing = String(playing)
  play.classList.toggle('playing', playing)
  const label = playing ? '暂停' : retry ? '重试本回合' : m?.result || historical || statusData.spectator ? '回放' : '播放'
  play.title = label + ' (空格)'
  play.setAttribute('aria-label', label)
  play.disabled = !m || (statusData.spectator && !latest)
  document.getElementById('btn-first').disabled = document.getElementById('btn-prev').disabled = !viewTurn
  document.getElementById('btn-step').disabled = !m || !!finished || (statusData.spectator && !historical)
  document.getElementById('btn-live').disabled = followLive
  document.getElementById('btn-speed').textContent = `${localSpeed || statusData.speed || 1}×`
  const banner = document.getElementById('banner')
  banner.hidden = !finished || !!turnAnim?.resultAt
  if (finished) {
    const result = portraitDialogue(m)(m.result)
    if (banner.querySelector('b').textContent !== result) banner.querySelector('b').textContent = result
  }
  const errBar = document.getElementById('err-bar')
  errBar.hidden = !statusData.error
  errBar.textContent = statusData.error || ''
}

const replayFrames = replayWindow(
  (mid, turn) => apiGet(`/api/games/tetris/frame?id=${mid}&turn=${turn}`),
  { game: 'tetris', speed: () => localSpeed, rail: () => deferredLog, maxFrames: 8 },
)

// Clean legacy speech for portraits, board callouts and the rail without rewriting the archive.
async function fetchFrame(mid, turn) {
  const frame = await waitForFrame(replayFrames.read(mid, turn))
  const speak = portraitDialogue(statusData.matches.find(m => m.id === mid), frame.activity || callRows, turn)
  for (const player of Object.values(frame.state.players)) {
    if (!player.taunt) continue
    player.taunt = speak(player.taunt
      .replace(/\s*[(（【\[]\s*[A-D](?:号|席)?\s*[)）】\]]/g, '')
      .replace(/^[，,、：:\s]+/, ''))
  }
  return frame
}

async function ensureFrame(turn, animate = false) {
  const mid = statusData.id
  if (!mid) return
  const reqId = ++frameReqSeq
  const key = `${mid}:${turn}`
  let data = frameCache.get(key)
  if (!data) {
    data = await fetchFrame(mid, turn)
    frameCache.set(key, data)
  }
  let prevFrame = null
  if (animate && turn > 0) {
    const prevKey = `${mid}:${turn - 1}`
    prevFrame = frameCache.get(prevKey)
    if (!prevFrame) {
      prevFrame = await fetchFrame(mid, turn - 1)
      frameCache.set(prevKey, prevFrame)
    }
  }
  if (reqId !== frameReqSeq) return
  if (activeFrame !== data) {
    resumeStage()
    if (!animate) sound.silence()
    else if (reduceMotion.matches) {
      for (const cue of turnSounds(data.events || [], data.state.result)) {
        if (!['drop', 'send'].includes(cue.clip)) sound.play(cue)
      }
    }
  }
  if (activeFrame !== data || cast.some(Boolean)) dirty = true
  const changed = activeFrame !== data
  activeFrame = data
  if (!reduceMotion.matches && animate && prevFrame?.state && data?.state) {
    turnAnim = buildTurnAnim(prevFrame.state, data.state, data.events || [])
  } else if (turnAnim?.frame !== data) {
    turnAnim = null
  }
  if (turnAnim) turnAnim.frame = data
  cast = duelCast(data, currentMatch()?.config?.models || {}, statusData.models, cast, {
    id: mid, animation: turnAnim, replay: !!replayTimer,
  })
  if (changed) {
    voice.setSpeed(replayTimer ? localSpeed : statusData.speed || 1)
    if (animate) voice.play(mid + ':' + turn, cast, (turnAnim?.dur || 0) * .00056)
    else voice.cancel()
  }
  renderRail()
  updateFooter()
  gameReady()
}

const refreshLog = activityLog('tetris', added => {
  if (added) {
    renderRail()
    updateFooter()
  }
  usageModal.update({
    match: currentMatch(),
    matches: statusData.matches,
    calls: callRows,
    models: statusData.models,
  })
})

let busySince = 0
async function readMatch() {
  try {
    const prevId = statusData.id
    const prevLatest = currentMatch()?.latest || 0
    const raw = await readStatus(() => apiGet('/api/games/tetris/status'))
    deferredLog = replayId !== null && raw.spectator
    statusData = viewing(raw)
    if (prevId !== statusData.id && Object.keys(currentMatch()?.config.models || {}).length === 2)
      warmPortraits(currentMatch(), statusData.models)
    // An already running server may not report per-turn timing until its next restart.
    if (!statusData.busy || prevId !== statusData.id || prevLatest !== currentMatch()?.latest) busySince = 0
    if (statusData.busy) {
      busySince ||= performance.now()
      statusData.elapsed ??= Math.floor((performance.now() - busySince) / 1000)
    }
    providerModal.setProfiles(statusData.profiles)
    if (statusData.id !== prevId) {
      stopReplay()
      frameCache.clear()
      callRows = []
      followLive = true
    }
    if (controlsSpeed() && statusData.speed) {
      localSpeed = statusData.speed
    }
    const latest = currentMatch()?.latest || 0
    if (replayId !== null && followLive) {
      viewTurn = replayTurn(latest)
      followLive = false
      await ensureFrame(viewTurn)
      if (!replayPaused && viewTurn < latest) await startReplay()
    } else if (followLive) {
      voice.setSpeed(statusData.speed || 1)
      const same = statusData.id === prevId && activeFrame
      const target = same ? voice.liveTurn(viewTurn, latest) : latest
      const advanced = same && target > viewTurn
      viewTurn = target
      await ensureFrame(viewTurn, advanced)
    } else {
      renderRail()
      updateFooter()
    }
    if (!deferredLog) loadLog()
  } catch (e) {
    gameFailed()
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

async function openThoughtHistory(seat) {
  if (deferredLog) await waitForFrame(loadLog())
  const speak = portraitDialogue(currentMatch())
  const rows = callRows.filter((r) => r.seat === seat).reverse()
  document.getElementById('thought-title').textContent = `${speak(seat)} · 思考记录（${rows.length} 条）`
  document.getElementById('thought-body').innerHTML = rows.length
    ? rows
        .map(
          (r) => `
        <div class="thought-log-item">
          <div class="thought-log-head">
            <span>回合 ${r.turn} · ${escHtml(shortModelName(modelLabelForKey(r.model)))}</span>
            <span>${r.failed ? escHtml(r.failed) : r.model === 'local' ? '' : `${r.seconds}s`}</span>
          </div>
          <div class="thought-log-body">${escHtml(speak(cleanThought(r.thought, '', r.response)) || '（无思考内容）')}</div>
          ${r.response ? `<div class="thought-log-resp">${escHtml(r.response)}</div>` : ''}
        </div>`,
        )
        .join('')
    : '<div style="text-align:center;color:var(--muted);padding:32px 0">暂无思考记录</div>'
  document.getElementById('thought-modal').hidden = false
}

function modelLabelForKey(key) {
  if (!key || key === 'local') return '本地启发式'
  return statusData.models?.[key] || key
}

const openMatches = createMatchHistory({
  game: 'tetris',
  colors: SEAT_COLORS,
  status: () => statusData,
  async act(action, target) {
    stopReplay()
    await apiPost({ action, target })
    followLive = true
    await poll()
  },
})

function stopReplay(finished = false) {
  if (!finished) voice.cancel()
  if (replayTimer) {
    clearTimeout(replayTimer)
    replayTimer = null
  }
  updateFooter()
}

function scheduleReplayTick(delay = Math.round(720 / localSpeed)) {
  if (!frameCache.has(`${statusData.id}:${viewTurn + 1}`))
    replayFrames.warm(statusData.id, viewTurn + 1, currentMatch()?.latest)
  const timer = setTimeout(async () => {
    if (timer !== replayTimer) return
    if (voice.busy) return scheduleReplayTick(50)
    const latest = currentMatch()?.latest || 0
    if (viewTurn >= latest) {
      stopReplay(true)
      return
    }
    viewTurn += 1
    await ensureFrame(viewTurn, true)
    if (timer !== replayTimer) return
    if (viewTurn >= latest) {
      stopReplay(true)
      return
    }
    scheduleReplayTick()
  }, delay)
  replayTimer = timer
}

async function startReplay() {
  const latest = currentMatch()?.latest || 0
  if (!latest) return
  stopReplay()
  resumeStage()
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
document.getElementById('btn-usage').onclick = async () => {
  if (deferredLog) await waitForFrame(loadLog())
  usageModal.open({
    match: currentMatch(),
    matches: statusData.matches,
    calls: callRows,
    models: statusData.models,
  })
}
document.getElementById('btn-providers').onclick = () => providerModal.open(statusData.profiles)
document.getElementById('btn-new').onclick = openNewModal
document.getElementById('btn-matches').onclick = openMatches

document.getElementById('btn-start-match').onclick = async () => {
  stopReplay()
  const models = {}
  ;['A', 'B', 'C', 'D'].slice(0, draftCount).forEach((s) => (models[s] = draftSeats[s] || 'local'))
  const submit = document.getElementById('btn-start-match')
  submit.disabled = true
  submit.setAttribute('aria-busy', 'true')
  try {
    await apiPost({ action: 'new', models, seed: draftSeed, count: draftCount, max_turns: 120 })
  } catch (e) {
    const error = document.getElementById('setup-error')
    error.hidden = false
    error.textContent = e.message
    return
  } finally {
    submit.disabled = false
    submit.removeAttribute('aria-busy')
  }
  document.getElementById('new-modal').hidden = true
  followLive = true
  await poll()
}

document.getElementById('btn-play').onclick = async () => {
  const m = currentMatch()
  const latest = m?.latest || 0
  if (replayTimer) {
    sound.silence()
    pausedAt = performance.now()
    stopReplay()
    return
  }
  if (statusData.spectator || m?.result || (!followLive && viewTurn < latest)) {
    await startReplay()
    return
  }
  followLive = true
  await apiPost({ action: statusData.running ? 'pause' : 'play' }).catch((e) => showError(e.message))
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
  await apiPost({ action: 'step' }).catch((e) => showError(e.message))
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
bindScrub(document.getElementById('scrub'), async turn => {
  followLive = false
  viewTurn = Math.min(turn, currentMatch()?.latest || 0)
  await ensureFrame(viewTurn)
}, stopReplay)
const controlsSpeed = () => followLive && !statusData.spectator && !currentMatch()?.result
bindSpeedMenu(document.getElementById('btn-speed'), () => localSpeed, async (next) => {
  voice.setSpeed(next)
  localSpeed = next
  updateFooter()
  if (replayTimer) {
    clearTimeout(replayTimer)
    scheduleReplayTick()
  }
  if (controlsSpeed()) {
    await apiPost({ action: 'speed', speed: next }).catch((e) => showError(e.message))
    await poll()
  }
}, () => controlsSpeed() ? liveRates : replayRates)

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
            await showError(err.message)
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
  if (reduceMotion.matches) {
    turnAnim = null
    if (activeFrame) renderLineup(activeFrame.state)
    updateFooter()
  }
  dirty = true
})

let lastPaint = -Infinity
function raf(now) {
  const moving = !reduceMotion.matches && cast.some(Boolean) && now - lastPaint >= 1000 / 30 - 1
  if (dirty || (pausedAt === null && (turnAnim || moving))) {
    drawStage(stageTime(now))
    lastPaint = now
    dirty = false
  }
  requestAnimationFrame(raf)
}
requestAnimationFrame(raf)

const poll = matchPoll(readMatch, () => {
  if (replayId !== null && activeFrame) return 0
  if (followLive && viewTurn < currentMatch()?.latest) return 280
  if (!statusData.running && !statusData.busy && currentMatch()?.result && activeFrame) return 10000
  return 750
})
poll()

voice.install()
