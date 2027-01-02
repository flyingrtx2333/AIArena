import { voice } from '../../shared/voice.js'
import { clearLineupUndo, lineupRows, openLineupPicker, validateLineup } from '/shared/lineup.js'
import { showError } from '/shared/dialog.js'
import { gameReady, gameFailed, waitForFrame, activityLog, matchPoll } from '/shared/game-loading.js'
import { portraitDialogue, routeKey } from '/shared/model-names.js'
import { bindScrub, readStatus, replayId, replayPaused, replayTurn, replayWindow, viewing } from '/shared/replay.js'
import { bindSpeedMenu, liveRates, replayRates } from '/shared/speed-menu.js'
import { warmPortraits } from '/shared/portraits.js'
import { t } from '/shared/locale.js'
import { cuesFor, playCue, silence } from './sound.js'
import {
  animateCommanders,
  tickProgramClocks,
  cleanThought,
  formatActionSummary,
  programOrder,
  programReceipt,
  programEffort,
  portraitInfoFor,
  renderCommanders,
  seatThinkingMeta,
} from './commanders.js'
import { brandSvg } from '/logos.js'
import { drawArena, effectDuration } from './ricochet.js'
import { portraitFor } from '/shared/portraits.js'
import {
  createModelPicker,
  createProvidersModal,
  escHtml,
  modelLogoSvg,
  shortModelName,
} from '/shared/providers-modal.js'
import { createMatchHistory } from '/shared/match-history.js'
import { createUsageModal } from '/shared/usage-modal.js'

const SEAT_COLORS = {
  A: '#38bdf8', B: '#f43f5e', C: '#a855f7', D: '#10b981',
  E: '#f59e0b', F: '#06b6d4', G: '#e642ae', H: '#94a3b8',
}
const SEATS = Object.keys(SEAT_COLORS)
const DIR_ANGLES = { E: 0, S: Math.PI / 2, W: Math.PI, N: -Math.PI / 2 }
const ACTION_LABELS = {
  move_n: '向北推进',
  move_s: '向南推进',
  move_e: '向东推进',
  move_w: '向西推进',
  fire_n: '向北开火',
  fire_s: '向南开火',
  fire_e: '向东开火',
  fire_w: '向西开火',
  hold: '原地警戒',
}
const PU_META = {
  repair: { label: '+HP', color: '#10b981' },
  shield: { label: '盾', color: '#38bdf8' },
  rapid: { label: '连', color: '#f59e0b' },
}

const params = new URLSearchParams(location.search)
const cupHall = params.has('cup') && !params.has('duel')
const cupDuel = params.has('cup') && params.has('duel')
const cupId = Number(params.get('cup'))
const duelAPI = '/api/games/tank/cups?id=' + cupId + '&duel=' + Number(params.get('duel'))
const shell = document.getElementById('shell')
const canvas = document.getElementById('tank-canvas')
const ctx = canvas.getContext('2d')

let statusData = { id: 0, matches: [], models: {}, profiles: {}, running: false, busy: false, speed: 1, streams: {} }
let draftCount = 2
let draftTeam = false
let draftMode = 'program'
let opening, openingTimer, launching
let queuedTurn = null
let motionStart = -Infinity
let destructionTimes = new Map()
let duration = 650
let animActive = false
let animProgress = 1
let lastDrawNow = 0
let holdUntil = 0
let directorMode = localStorage.getItem('arena.tank.director') === '1'
let showTrails = localStorage.getItem('arena.tank.trails') === '1'
let killCam = null
let manualFocus = null
let killBannerTimer = null
let cutinTimer = null
let recHintTimer = null
let replayTimerPending = false
let frameRequest = 0
let cues = []
let flashes = []
let needsDraw = true
let viewTurn = 0
let followLive = true
let frameCache = new Map()
let inFlightFrames = new Map()
let callRows = []
let deferredLog = false
let canReadDetails = false
function loadLog() {
  return refreshLog(statusData.id, callRows, currentMatch()?.usage?.count)
}
let activeFrame = null
let effects = []
let killfeed = []
let draftSeats = {}
let draftSeed = 8842
let replayTimer = null
let localSpeed = 1
let openThoughtSeat = null

const providerModal = createProvidersModal({
  onUpdate: (models, profiles) => {
    statusData.models = models
    statusData.profiles = profiles
    if (!document.getElementById('new-modal').hidden) validateDraft()
    renderRail()
  },
})
const modelPicker = createModelPicker()
const usageModal = createUsageModal({ game: 'tank', seatColors: SEAT_COLORS })

function usageContext() {
  const match = currentMatch()
  return {
    match, matches: statusData.matches, calls: callRows, models: statusData.models,
    loadDetail: canReadDetails && match ? async (seq, signal) => {
      const res = await fetch(`/api/games/tank/traces?id=${match.id}&seq=${seq}`, { cache: 'no-store', signal })
      if (!res.ok) throw new Error(res.status === 403 ? '仅站长可查看' : '读取调用详情失败，请检查对局是否已切换')
      return res.json()
    } : null,
  }
}

async function apiGet(path) {
  if (deferredLog && path.includes('/frame?') && !path.endsWith('&turn=0')) path += '&rail=1'
  const res = await fetch(path, { cache: path.includes('/frame?') ? 'default' : 'no-store' })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

async function apiPost(body) {
  const res = await fetch('/api/games/tank/control', {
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
  localStorage.setItem('arena.tank.rail', collapsed ? '1' : '0')
  document.getElementById('btn-rail').textContent = collapsed ? '展开 AI 席位' : '收起 AI 席位'
  requestAnimationFrame(resizeCanvas)
}
setRail(localStorage.getItem('arena.tank.rail') === '1')

function resizeCanvas() {
  const rect = canvas.parentElement.getBoundingClientRect()
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const mini = shell.classList.contains('mini')
  const w = Math.max(1, Math.floor(rect.width - (mini ? 0 : 28)))
  const h = Math.max(1, Math.floor(rect.height - (mini ? 0 : 28)))
  if (canvas.width === Math.round(w*dpr) && canvas.height === Math.round(h*dpr) && canvas.clientWidth === w) return
  needsDraw = true
  canvas.style.width = `${w}px`
  canvas.style.height = `${h}px`
  canvas.width = Math.round(w * dpr)
  canvas.height = Math.round(h * dpr)
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
}

function drawTile(type, px, py, cs, time) {
  if (type === 0) {
    ctx.fillStyle = '#12151e'
    ctx.fillRect(px, py, cs, cs)
    ctx.strokeStyle = 'rgba(255,255,255,0.035)'
    ctx.strokeRect(px, py, cs, cs)
  } else if (type === 1) {
    // Brick wall
    ctx.fillStyle = '#92400e'
    ctx.fillRect(px + 1, py + 1, cs - 2, cs - 2)
    ctx.fillStyle = '#b45309'
    const hh = (cs - 4) / 2
    ctx.fillRect(px + 2, py + 2, cs - 4, hh - 1)
    ctx.fillRect(px + 2, py + 2 + hh, (cs - 6) / 2, hh - 1)
    ctx.fillRect(px + 3 + (cs - 6) / 2, py + 2 + hh, (cs - 6) / 2, hh - 1)
    ctx.strokeStyle = '#451a03'
    ctx.strokeRect(px + 1, py + 1, cs - 2, cs - 2)
  } else if (type === 2) {
    // Steel cover
    const grad = ctx.createLinearGradient(px, py, px + cs, py + cs)
    grad.addColorStop(0, '#64748b')
    grad.addColorStop(1, '#334155')
    ctx.fillStyle = grad
    ctx.fillRect(px + 1, py + 1, cs - 2, cs - 2)
    ctx.fillStyle = '#94a3b8'
    ctx.fillRect(px + 4, py + 4, cs - 8, cs - 8)
    ctx.fillStyle = '#1e293b'
    ctx.beginPath()
    ctx.arc(px + 6, py + 6, 1.5, 0, Math.PI * 2)
    ctx.arc(px + cs - 6, py + 6, 1.5, 0, Math.PI * 2)
    ctx.arc(px + 6, py + cs - 6, 1.5, 0, Math.PI * 2)
    ctx.arc(px + cs - 6, py + cs - 6, 1.5, 0, Math.PI * 2)
    ctx.fill()
  } else if (type === 3) {
    // Water
    ctx.fillStyle = '#0c4a6e'
    ctx.fillRect(px, py, cs, cs)
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)'
    ctx.lineWidth = 1.4
    const wave = Math.sin(time * 3 + px * 0.05) * 3
    ctx.beginPath()
    ctx.moveTo(px + 4, py + cs * 0.35 + wave * 0.4)
    ctx.quadraticCurveTo(px + cs / 2, py + cs * 0.35 - wave, px + cs - 4, py + cs * 0.35)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(px + 4, py + cs * 0.72 - wave * 0.4)
    ctx.quadraticCurveTo(px + cs / 2, py + cs * 0.72 + wave, px + cs - 4, py + cs * 0.72)
    ctx.stroke()
  } else if (type === 4) {
    // Base floor under bush
    ctx.fillStyle = '#12151e'
    ctx.fillRect(px, py, cs, cs)
  }
}

function drawBush(px, py, cs) {
  ctx.save()
  ctx.globalAlpha = 0.72
  ctx.fillStyle = '#14532d'
  ctx.beginPath()
  ctx.arc(px + cs * 0.35, py + cs * 0.45, cs * 0.3, 0, Math.PI * 2)
  ctx.arc(px + cs * 0.65, py + cs * 0.42, cs * 0.28, 0, Math.PI * 2)
  ctx.arc(px + cs * 0.5, py + cs * 0.68, cs * 0.27, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#22c55e'
  ctx.beginPath()
  ctx.arc(px + cs * 0.42, py + cs * 0.38, cs * 0.16, 0, Math.PI * 2)
  ctx.arc(px + cs * 0.62, py + cs * 0.58, cs * 0.14, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

function drawTank(t, ox, oy, cs) {
  const cx = ox + (t.x + 0.5) * cs
  const cy = oy + (t.y + 0.5) * cs
  const ang = DIR_ANGLES[t.dir] ?? 0
  const col = t.color || SEAT_COLORS[t.seat] || '#38bdf8'

  ctx.save()
  ctx.translate(cx, cy)
  if (t.shield > 0) {
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.8)'
    ctx.lineWidth = 2.5
    ctx.beginPath()
    ctx.arc(0, 0, cs * 0.48, 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.rotate(ang)
  const r = cs * 0.36
  // Treads
  ctx.fillStyle = '#1e293b'
  ctx.fillRect(-r, -r, r * 2, r * 0.48)
  ctx.fillRect(-r, r * 0.52, r * 2, r * 0.48)
  // Hull
  ctx.fillStyle = col
  ctx.beginPath()
  ctx.roundRect(-r * 0.85, -r * 0.72, r * 1.7, r * 1.44, 4)
  ctx.fill()
  // Turret & Barrel
  ctx.fillStyle = '#0f172a'
  ctx.fillRect(0, -r * 0.16, r * 1.32, r * 0.32)
  ctx.fillStyle = '#f8fafc'
  ctx.fillRect(r * 0.9, -r * 0.16, r * 0.42, r * 0.32)
  ctx.fillStyle = col
  ctx.beginPath()
  ctx.arc(0, 0, r * 0.44, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = '#ffffff88'
  ctx.lineWidth = 1.2
  ctx.stroke()
  ctx.restore()

  // Name & HP bar above tank
  ctx.save()
  const barW = cs * 0.78
  const bx = cx - barW / 2
  const by = oy + t.y * cs - 7
  ctx.fillStyle = 'rgba(0,0,0,0.75)'
  ctx.fillRect(bx, by, barW, 4)
  ctx.fillStyle = col
  ctx.fillRect(bx, by, barW * (t.hp / t.max_hp), 4)
  ctx.fillStyle = '#f8fafc'
  ctx.font = '800 10px sans-serif'
  ctx.textAlign = 'center'
  ctx.fillText(t.seat, cx, by - 3)
  ctx.restore()
}

function drawStage(now) {
  const w = canvas.clientWidth
  const h = canvas.clientHeight
  if (!w || !h) return
  // A paused table is static once the last visual effect has disappeared.
  if (activeFrame?.state.mode === 'ricochet' && !needsDraw && !flashes.length && !animActive && !manualFocus && !killCam) return
  needsDraw = false
  ctx.clearRect(0, 0, w, h)
  if (!activeFrame?.state) return

  const st = activeFrame.state
  if (st.mode === 'ricochet') {
    const dt = lastDrawNow ? Math.min(80, Math.max(0, now - lastDrawNow)) : 0
    lastDrawNow = now

    let rawProgress = animProgress
    if (animActive && st.motion) {
      if (now < holdUntil) {
        // Brief dramatic hit-stop freeze frame
      } else {
        let rate = 1
        if (killCam) {
          const distToHit = killCam.hitAt - animProgress
          if (distToHit > -0.04 && distToHit < 0.22) rate = 0.22
          else if (distToHit >= 0.22 && distToHit < 0.34) rate = 0.55
        }
        rawProgress = animProgress + (dt / duration) * rate
        animProgress = Math.min(1, rawProgress)
      }
      while (cues.length && cues[0].at <= animProgress) {
        const cue = cues.shift()
        playCue(cue, st.width)
        if (cue.kind !== 'win') flashes.push({ ...cue, start: now })
        if (cue.kind === 'destroy') destructionTimes.set(cue.event.seat, now)
        if (cue.kind === 'destroy' && killCam) {
          killCam.impactAt = now
          holdUntil = now + (killCam.holdMs || 680)
          showKillBanner(cue.event)
        }
      }
    }

    flashes = flashes.filter((c) => now - c.start < effectDuration(c.kind))

    let camera = null
    let camActive = false
    if (killCam && (animActive || now < (killCam.releaseAt || 0))) {
      const distToHit = killCam.hitAt - animProgress
      let zoom = 1
      if (distToHit < 0.26 && now < (killCam.impactAt ? killCam.impactAt + 1150 : Infinity)) {
        zoom = 2.1
      } else if (killCam.impactAt) {
        const fade = Math.max(0, 1 - (now - (killCam.impactAt + 1150)) / 380)
        zoom = 1 + 1.1 * fade
      }
      let shakeX = 0, shakeY = 0
      if (killCam.impactAt && now - killCam.impactAt < 420) {
        const s = (1 - (now - killCam.impactAt) / 420) * 11
        shakeX = Math.sin(now * 0.085) * s
        shakeY = Math.cos(now * 0.097) * s
      }
      camera = {
        zoom,
        x: killCam.x,
        y: killCam.y,
        shakeX,
        shakeY,
        vignette: (zoom - 1) * 0.42,
        showTrails: showTrails || zoom > 1.2,
        highlightShells: zoom > 1.2 ? killCam.shells : null,
      }
      camActive = zoom > 1.01 || Boolean(killCam.impactAt && now < killCam.impactAt + 1530)
    } else if (manualFocus && now < manualFocus.until) {
      const t = st.tanks[manualFocus.seat]
      if (t) {
        const remain = manualFocus.until - now
        const enter = Math.min(1, (2000 - remain) / 260)
        const exit = Math.min(1, remain / 340)
        const k = Math.min(enter, exit)
        camera = {
          zoom: 1 + 0.85 * k,
          x: t.x,
          y: t.y,
          vignette: 0.28 * k,
          showTrails,
        }
        camActive = true
      }
    } else if (showTrails) {
      camera = { zoom: 1, showTrails: true }
    }

    const ready = drawArena(ctx, st, w, h, animProgress, seatModelLabel, flashes, now, camera)
    needsDraw = !ready || animActive || camActive || now < holdUntil
    if (animActive && animProgress >= 1 && now >= holdUntil && !(replayTimer && voice.busy)) {
      animActive = false
      motionStart = -Infinity
      if (killCam) {
        killCam.releaseAt = killCam.impactAt ? killCam.impactAt + 1450 : now
      }
      if (replayTimer && !camActive) {
        const latest = currentMatch()?.latest || 0
        if (viewTurn >= latest) {
          stopReplay()
          renderRail()
          updateFooter()
        } else {
          const nextTurn = viewTurn + 1
          const nextData = frameCache.get(`${statusData.id}:${nextTurn}`)
          if (nextData) {
            const overflow = Math.max(0, Math.min(0.25, rawProgress - 1))
            viewTurn = nextTurn
            applyFrame(nextTurn, nextData, true, overflow)
            needsDraw = true
          } else {
            renderRail()
            updateFooter()
            scheduleReplayNext(0)
          }
        }
      } else {
        renderRail()
        updateFooter()
      }
    } else if (!animActive && !camActive && killCam && now >= killCam.releaseAt) {
      killCam = null
      if (!replayTimer) return
      const latest = currentMatch()?.latest || 0
      if (viewTurn >= latest) {
        stopReplay()
      } else {
        scheduleReplayNext(0)
      }
    }
    return
  }
  const sz = st.size || 13
  const pad = 42
  const cs = Math.max(22, Math.floor(Math.min((w - pad) / sz, (h - pad) / sz)))
  const mapW = cs * sz
  const ox = Math.floor((w - mapW) / 2)
  const oy = Math.floor((h - mapW) / 2)
  const time = now * 0.001

  // Outer frame
  ctx.save()
  ctx.fillStyle = 'rgba(8, 11, 18, 0.95)'
  ctx.fillRect(ox - 6, oy - 6, mapW + 12, mapW + 12)
  ctx.strokeStyle = 'rgba(245, 158, 11, 0.35)'
  ctx.lineWidth = 2
  ctx.strokeRect(ox - 6, oy - 6, mapW + 12, mapW + 12)

  // Tiles
  for (let y = 0; y < sz; y++) {
    for (let x = 0; x < sz; x++) {
      drawTile(st.grid[y][x], ox + x * cs, oy + y * cs, cs, time)
    }
  }

  // Storm danger overlay
  const inset = st.storm_inset || 0
  if (inset > 0) {
    ctx.fillStyle = `rgba(239, 68, 68, ${0.18 + Math.sin(time * 4) * 0.06})`
    for (let y = 0; y < sz; y++) {
      for (let x = 0; x < sz; x++) {
        if (x < inset || x > sz - 1 - inset || y < inset || y > sz - 1 - inset) {
          ctx.fillRect(ox + x * cs, oy + y * cs, cs, cs)
        }
      }
    }
    ctx.strokeStyle = '#ef4444'
    ctx.lineWidth = 2.5
    ctx.strokeRect(ox + inset * cs, oy + inset * cs, (sz - inset * 2) * cs, (sz - inset * 2) * cs)
  }

  // Powerups
  for (const pu of st.powerups || []) {
    const meta = PU_META[pu.kind] || { label: '+', color: '#10b981' }
    const cx = ox + (pu.x + 0.5) * cs
    const cy = oy + (pu.y + 0.5) * cs
    ctx.save()
    ctx.fillStyle = meta.color
    ctx.shadowColor = meta.color
    ctx.shadowBlur = 12
    ctx.beginPath()
    ctx.roundRect(cx - cs * 0.28, cy - cs * 0.28, cs * 0.56, cs * 0.56, 6)
    ctx.fill()
    ctx.shadowBlur = 0
    ctx.fillStyle = '#05080f'
    ctx.font = '800 10px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(meta.label, cx, cy)
    ctx.restore()
  }

  // Tanks
  for (const seat of st.seats) {
    const t = st.tanks[seat]
    if (t.alive) drawTank(t, ox, oy, cs)
  }

  // Shells
  for (const sh of st.shells || []) {
    const cx = ox + (sh.x + 0.5) * cs
    const cy = oy + (sh.y + 0.5) * cs
    ctx.save()
    ctx.fillStyle = '#fde047'
    ctx.shadowColor = '#f59e0b'
    ctx.shadowBlur = 12
    ctx.beginPath()
    ctx.arc(cx, cy, Math.max(4, cs * 0.14), 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }

  // Bushes on top for camouflage feel
  for (let y = 0; y < sz; y++) {
    for (let x = 0; x < sz; x++) {
      if (st.grid[y][x] === 4) drawBush(ox + x * cs, oy + y * cs, cs)
    }
  }

  // Explosions & impact rings
  const aliveFx = []
  for (const fx of effects) {
    const p = (now - fx.start) / fx.dur
    if (p >= 1) continue
    aliveFx.push(fx)
    const cx = ox + (fx.x + 0.5) * cs
    const cy = oy + (fx.y + 0.5) * cs
    ctx.save()
    ctx.globalAlpha = 1 - p
    ctx.strokeStyle = fx.color
    ctx.lineWidth = 3 * (1 - p)
    ctx.beginPath()
    ctx.arc(cx, cy, cs * (0.2 + p * fx.scale), 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()
  }
  effects = aliveFx
  ctx.restore()
}

function matchesSeat(row, seat) {
  const config = currentMatch()?.config
  return config?.decision_mode === 'program'
    ? row.model === routeKey(config.models[seat])
    : row.seat === seat
}

function latestCallFor(seat) {
  const rows = callRows.length ? callRows : activeFrame?.activity || []
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]
    if (!matchesSeat(row, seat)) continue
    if (row.turn <= viewTurn) return row
    if (followLive && !statusData.running && !statusData.busy && row.turn === viewTurn + 1 &&
      (currentMatch()?.config.decision_mode === 'program' ||
        (row.cast_model || row.model) === currentMatch()?.config.models[seat])) return row
  }
  return null
}

function renderRail(emitFx = false) {
  const list = document.getElementById('rail-list')
  const st = activeFrame?.state
  if (!st) return
  if (st.mode === 'ricochet') {
    const motion = Number.isFinite(motionStart) ? { start: motionStart, duration, replay: !!replayTimer, destructionTimes } : null
    renderCommanders(list, st, currentMatch(), statusData, seatModelLabel, latestCallFor, followLive, motion)
    return
  }
  const speak = portraitDialogue(currentMatch())
  list.classList.remove('squad')
  const portraits = Array.from(list.children, card => card.querySelector('.tank-avatar'))
  list.innerHTML = st.seats
    .map((seat, index) => {
      const t = st.tanks[seat]
      const stream = followLive && statusData.streams?.[seat]
      const last = latestCallFor(seat)
      const label = seatModelLabel(seat)
      const portrait = portraitFor(currentMatch()?.config?.models?.[seat], label, index)
      let badge = `<span class="st-badge idle">待命</span>`
      if (!t.alive) badge = `<span class="st-badge dead">已摧毁</span>`
      else if (stream) badge = `<span class="st-badge live"><i class="spin-dot"></i>思考中…</span>`
      else if (last?.failed) badge = `<span class="st-badge err">! 指令失败</span>`
      else if (last) badge = `<span class="st-badge done">✓ ${last.seconds}s</span>`

      const thoughtText = stream?.thought || last?.thought || t.plan || '等待战术指令'
      const actLabel = ACTION_LABELS[t.last_action] || t.last_action
      const chips = [`<span class="seat-chip accent">${escHtml(actLabel)}</span>`]
      if (t.shield > 0) chips.push(`<span class="seat-chip warn">护盾 ${t.shield}</span>`)
      if (t.rapid > 0) chips.push(`<span class="seat-chip warn">连发 ${t.rapid}</span>`)
      if (t.radio) chips.push(`<span class="seat-chip">“${escHtml(t.radio)}”</span>`)

      return `
        <div class="seat-card ${t.alive ? '' : 'dead'}" style="--seat-color:${escHtml(t.color || SEAT_COLORS[seat])}" data-seat="${seat}">
          <div class="seat-top">
            ${portrait ? '<canvas class="tank-avatar" width="144" height="195" aria-hidden="true"></canvas>' : modelLogoSvg(label)}
            <div class="seat-title">
              <div class="seat-name">${escHtml(speak(seat))}</div>
              <div class="seat-model" title="${escHtml(label)}">${escHtml(shortModelName(label))}</div>
            </div>
            <div class="seat-stat">HP ${t.hp}/${t.max_hp}</div>
          </div>
          <div class="seat-status-row">
            ${badge}
            <span style="color:var(--dim);font-family:var(--mono)">击杀 ${t.kills} · ${t.score}分</span>
          </div>
          <div class="seat-thought">${escHtml(speak(thoughtText))}</div>
          <div class="seat-chips">${chips.join('')}</div>
          <div class="seat-actions">
            ${statusData.spectator ? '' : `<button class="seat-mini-btn" data-act="switch" data-seat="${seat}">换模型</button>`}
            <button class="seat-mini-btn" data-act="history" data-seat="${seat}">思考记录</button>
          </div>
        </div>`
    })
    .join('')
  portraits.forEach((prior, i) => {
    if (prior) list.children[i]?.querySelector('.tank-avatar')?.replaceWith(prior)
  })
  animateCommanders(list, st, currentMatch(), statusData, followLive, null, emitFx)
}

function renderKillfeed() {
  const el = document.getElementById('killfeed')
  el.innerHTML = killfeed
    .slice(-5)
    .map((item) => `<div class="kf-item ${item.cls || ''}">${escHtml(item.text)}</div>`)
    .join('')
}

function updateFooter() {
  const m = currentMatch()
  const finished = viewTurn === m?.latest && !Number.isFinite(motionStart) && m?.result
  const maxT = m?.config?.max_turns || 80
  const coding = m?.config?.decision_mode === 'program'
  const phases = Object.values(statusData.program_progress || {}).map(s => s.phase)
  const stage = phases.includes('repairing') ? '正在修复策略'
    : phases.includes('writing') ? '正在编写策略' : m?.latest ? '策略运行中' : '准备中'
  const latest = m?.latest || 0
  const frame = activeFrame?.state
  const speed = frame?.muzzle_speed > frame?.shell_speed ? ` · 弹速 ${frame.muzzle_speed.toFixed(1)}` : ''
  document.getElementById('turn-label').textContent = `回合 ${viewTurn} / ${maxT}${speed}`
  document.getElementById('state-label').textContent = replayTimer
    ? finished
      ? `${m.result} · 回放中`
      : '回放中'
    : finished
      ? m.result
      : statusData.running
        ? statusData.busy
          ? coding ? t(stage) : 'AI 思考中…'
          : '激战中'
        : '已暂停'
  const scrub = document.getElementById('scrub')
  scrub.max = String(latest)
  scrub.value = String(viewTurn)
  const pending = !statusData.running && !statusData.busy && !m?.result && viewTurn === latest &&
    !replayTimer && callRows.some(row => row.turn === latest + 1)
  const retry = pending && !statusData.spectator
  if (pending) document.getElementById('state-label').textContent = retry ? '等待重试' : '已暂停'
  const play = document.getElementById('btn-play')
  play.title = retry ? '重试未完成的指令' : '播放/暂停'
  play.disabled = statusData.spectator && !latest
  document.getElementById('btn-step').disabled = statusData.spectator && viewTurn >= latest
  const playing = Boolean(replayTimer || (followLive && statusData.running && !statusData.spectator))
  scrub.dataset.playing = String(playing)
  play.classList.toggle('playing', playing)
  play.setAttribute('aria-label', playing ? '暂停' : retry ? '重试未完成的指令' : '播放')
  document.getElementById('round-no').textContent = t(coding ? '编程赛' : '实时决策赛') + ' · ' + String(viewTurn).padStart(2, '0')
  scrub.style.setProperty('--played', (100 * viewTurn / (latest || 1)) + '%')
  document.getElementById('btn-speed').textContent = `${localSpeed || statusData.speed || 1}×`
  const banner = document.getElementById('banner')
  if (finished) {
    banner.hidden = false
    banner.textContent = portraitDialogue(m)(m.result)
  } else {
    banner.hidden = true
  }
  const errBar = document.getElementById('err-bar')
  if ((statusData.error || retry) && !replayTimer && viewTurn === latest) {
    errBar.hidden = false
    errBar.textContent = statusData.error || `第 ${latest + 1} 回合未结算 · 点播放重试`
  } else {
    errBar.hidden = true
  }
}

const replayFrames = replayWindow(
  (mid, turn) => apiGet(cupDuel ? duelAPI + '&turn=' + turn : `/api/games/tank/frame?id=${mid}&turn=${turn}`),
  { game: cupDuel ? null : 'tank', speed: () => localSpeed, rail: () => deferredLog, maxFrames: 8 },
)

function prefetchFrames(mid, startTurn, count = 3) {
  if (!mid || document.hidden || navigator.connection?.saveData) return
  const latest = currentMatch()?.latest || 0
  if (mid === replayId) {
    if (frameCache.has(`${mid}:${startTurn}`)) return
    replayFrames.warm(mid, startTurn, latest)
    // Promote only the immediate next frame for the animation loop.
    count = 1
  }
  for (let t = startTurn; t < startTurn + count && t <= latest; t++) {
    const key = `${mid}:${t}`
    if (frameCache.has(key) || inFlightFrames.has(key)) continue
    const req = replayFrames.read(mid, t)
      .then((data) => {
        if (statusData.id === mid) frameCache.set(key, data)
        return data
      })
      .catch(() => null)
      .finally(() => inFlightFrames.delete(key))
    inFlightFrames.set(key, req)
  }
}

function applyFrame(turn, data, emitFx = false, initialProgress = 0) {
  needsDraw = true
  if (data !== activeFrame) {
    if (manualFocus) closeCutIn()
    const speak = portraitDialogue(currentMatch(), data.activity || callRows, turn)
    for (const tank of Object.values(data.state.tanks)) {
      if (tank.radio) tank.radio = speak(tank.radio)
    }
    // Flush any unfinished destroy cues from the previous turn so late-tick kills always explode!
    if (emitFx && cues.length) {
      const prevSt = activeFrame?.state
      const nowFlush = performance.now()
      for (const cue of cues) {
        if (cue.kind === 'destroy') {
          playCue(cue, prevSt?.width || 12)
          flashes.push({ ...cue, start: nowFlush })
        }
      }
    }
    voice.setSpeed(replayTimer ? localSpeed : statusData.speed || 1)
    if (!emitFx) voice.cancel()
    const liveMillis = currentMatch()?.config?.decision_mode === 'program' ? 1000 : 940
    duration = (replayTimer ? 680 : liveMillis) / localSpeed
    const animate = Boolean(emitFx && data.state.motion)
    animActive = animate
    animProgress = animate ? initialProgress : 1
    lastDrawNow = animate ? performance.now() : 0
    holdUntil = 0
    motionStart = animate ? performance.now() : -Infinity
    destructionTimes = new Map()
    killCam = null
    document.getElementById('kill-banner').hidden = true
    if (!animate) {
      silence()
      flashes = []
    }
    cues = animate
      ? cuesFor(data.state, activeFrame?.turn === turn - 1 ? activeFrame.state : null).sort((a, b) => a.at - b.at)
      : []
    if (animate && directorMode) {
      // Keep the battlefield unobstructed. Commander cut-ins are manual only.
      const kills = (data.events || []).filter((e) => e.type === 'kill')
      const killEv = kills[0]
      if (killEv && data.state.motion?.length) {
        const endTick = data.state.motion.at(-1)[0] || 80
        killCam = {
          x: killEv.x,
          y: killEv.y,
          hitAt: killEv.tick / endTick,
          shells: new Set(kills.map(e => e.shell_id)),
          holdMs: 680,
          impactAt: 0,
          releaseAt: Infinity,
        }
      }
    }
    const wantMini = data.state.mode === 'ricochet'
    if (shell.classList.contains('mini') !== wantMini) {
      shell.classList.toggle('mini', wantMini)
      resizeCanvas()
    }
  }
  activeFrame = data
  if (emitFx && data.events) {
    const now = performance.now()
    for (const ev of data.events) {
      if (ev.type === 'brick') {
        effects.push({ x: ev.x, y: ev.y, color: '#f59e0b', scale: 0.7, dur: 380, start: now })
      } else if (ev.type === 'hit') {
        effects.push({ x: ev.x, y: ev.y, color: '#ef4444', scale: 0.9, dur: 460, start: now })
      } else if (ev.type === 'kill' && !data.state.motion) {
        effects.push({ x: ev.x, y: ev.y, color: '#fde047', scale: 1.5, dur: 700, start: now })
        killfeed.push({
          cls: 'kill',
          text: ev.cause === 'storm' ? `${ev.seat} 被电磁风暴摧毁` : `${ev.owner || '?'} 击毁了 ${ev.seat}`,
        })
      } else if (ev.type === 'pickup') {
        killfeed.push({ cls: 'pickup', text: `${ev.seat} 拾取补给 (${ev.kind})` })
      }
    }
    renderKillfeed()
  }
  renderRail(emitFx)
  if (openThoughtSeat && !document.getElementById('thought-modal').hidden) renderThoughtHistory(openThoughtSeat)
  updateFooter()
  if (replayTimer) prefetchFrames(statusData.id, turn + 1, 3)
}

// Fetch ahead without tying the poll or controls to requestAnimationFrame.
// The animation clock owns the transition, even when a result arrives early.
function playQueuedTurn() {
  if (!queuedTurn || animActive || killCam || !followLive || replayTimer) return
  if (voice.liveTurn(viewTurn, queuedTurn.turn) === viewTurn) return
  const data = queuedTurn
  queuedTurn = null
  viewTurn = data.turn
  applyFrame(viewTurn, data, true)
}

async function ensureFrame(turn, emitFx = false, queueLive = false) {
  if (!queueLive) queuedTurn = null
  const mid = statusData.id
  if (!mid) return
  const request = ++frameRequest
  const key = `${mid}:${turn}`
  let data = frameCache.get(key)
  if (!data) {
    const pending = inFlightFrames.get(key)
    data = await waitForFrame(pending || replayFrames.read(mid, turn))
    if (data && statusData.id === mid) frameCache.set(key, data)
  }
  if (!data || request !== frameRequest) return
  if (queueLive) {
    if (!followLive || replayTimer || statusData.id !== mid) return
    queuedTurn = data
    playQueuedTurn()
  } else {
    applyFrame(turn, data, emitFx, 0)
  }
  gameReady()
}

const refreshLog = activityLog('tank', added => {
  if (added) {
    renderRail()
    updateFooter()
  }
  usageModal.update(usageContext())
  if (openThoughtSeat && !document.getElementById('thought-modal').hidden) {
    renderThoughtHistory(openThoughtSeat)
  }
})

async function readMatch() {
  if (launching) return
  try {
    const prevId = statusData.id
    const raw = cupDuel ? await apiGet(duelAPI) : await readStatus(() => apiGet('/api/games/tank/status'))
    // viewing() also sets spectator for an owner watching a read-only replay.
    if (canReadDetails !== (raw.spectator === false)) {
      if (canReadDetails) usageModal.close()
      canReadDetails = raw.spectator === false
      callRows = []
    }
    deferredLog = !cupDuel && replayId !== null && raw.spectator
    if (launching || statusData.id !== prevId) return
    statusData = cupDuel ? raw : viewing(raw)
    if (!document.getElementById('new-modal').hidden) validateDraft()
    if (prevId !== statusData.id) warmPortraits(currentMatch(), statusData.models)
    providerModal.setProfiles(statusData.profiles)
    if (statusData.id !== prevId) {
      stopReplay()
      frameCache.clear()
      inFlightFrames.clear()
      callRows = []
      killfeed = []
      followLive = true
      renderKillfeed()
    }
    if (controlsSpeed() && statusData.speed) {
      localSpeed = statusData.speed
    }
    const latest = currentMatch()?.latest || 0
    if (cupDuel && !prevId && (currentMatch().result || params.has('turn'))) {
      viewTurn = Math.max(0, Math.min(latest, parseInt(params.get('turn'), 10) || 0))
      followLive = false
      await ensureFrame(viewTurn)
      if (viewTurn < latest && params.get('paused') !== '1') await startReplay()
    } else if (!cupDuel && replayId !== null && followLive) {
      viewTurn = replayTurn(latest)
      followLive = false
      await ensureFrame(viewTurn)
      if (!replayPaused && viewTurn < latest) await startReplay()
    } else if (followLive) {
      voice.setSpeed(statusData.speed || 1)
      const same = statusData.id === prevId && activeFrame
      const target = same ? voice.liveTurn(viewTurn, latest) : latest
      const advanced = same && target > viewTurn
      if (same && activeFrame.turn === viewTurn && currentMatch()?.config?.decision_mode === 'program' && target - viewTurn <= 3) {
        if (advanced && !queuedTurn) await ensureFrame(viewTurn + 1, true, true)
        else {
          renderRail()
          updateFooter()
        }
      } else {
        viewTurn = target
        await ensureFrame(viewTurn, advanced)
      }
    } else if (!replayTimer) {
      renderRail()
      updateFooter()
    }
    if (!cupDuel && !deferredLog) loadLog()
  } catch (e) {
    gameFailed()
    console.error('tank poll error:', e)
  }
}

// Ask the engine for the exact opening while the owner chooses a lineup.
// A missing preview never prevents creation or starts a second match.
function prepareOpening() {
  clearTimeout(openingTimer)
  if (draftMode !== 'program' || !Number.isSafeInteger(Number(draftSeed))) return
  const url = `/api/games/tank/opening?seed=${Number(draftSeed)}&count=${draftCount}&team_mode=${Number(draftTeam)}`
  if (opening?.url !== url) opening = { url, state: apiGet(url).catch(() => null) }
  return opening.state
}

function showOpening(state, models) {
  const config = { models, decision_mode: 'program', team_mode: !!state.teams, max_turns: 80 }
  const match = { id: 0, latest: 0, config }
  statusData = { ...statusData, id: 0, matches: [match], error: '', streams: {},
    program_progress: null, running: true, busy: true }
  callRows = []
  killfeed = []
  renderKillfeed()
  followLive = true
  viewTurn = 0
  applyFrame(0, { turn: 0, state, events: [] })
}

function randomSeed() {
  return Math.floor(Math.random() * 900000 + 100000)
}

function openNewModal() {
  clearLineupUndo()
  const cur = currentMatch()?.config?.models || {}
  const cloud = Object.keys(statusData.models).filter((k) => k.includes('|'))
  const count = Object.keys(cur).length
  draftCount = [2, 4, 8].includes(count) ? count : 4
  draftTeam = !!currentMatch()?.config.team_mode
  draftSeats = {}
  SEATS.forEach((s, i) => {
    draftSeats[s] = cur[s] || (cloud.length ? cloud[i % cloud.length] : 'local')
  })
  draftMode = 'program'
  draftSeed = randomSeed()
  document.getElementById('setup-error').hidden = true
  renderNewModal()
  document.getElementById('new-modal').hidden = false
}

function validateDraft() {
  return validateLineup(draftSeats, statusData, key => {
    if (draftMode !== 'program' || key === 'local') return
    const effort = programEffort(statusData.program_models?.[key])
    return effort?.warning || effort?.request || t('档位未记录')
  })
}

function renderNewModal() {
  const seats = SEATS.slice(0, draftCount)
  const teams = draftTeam ? [
    { id: 'blue', label: t('蓝队'), seats: seats.slice(0, 4), color: SEAT_COLORS.A },
    { id: 'red', label: t('红队'), seats: seats.slice(4), color: SEAT_COLORS.B },
  ] : []
  const lineup = draftTeam ? teams.map(({ id, label, seats: ids, color }) => {
    const colors = Object.fromEntries(ids.map(id => [id, color]))
    return `<section style="--team:${color}">
      <h4><button type="button" data-pick-team="${id}" aria-haspopup="dialog">
        ${label}<span>${t('全队设置')} <i aria-hidden="true">›</i></span>
      </button></h4>
      ${lineupRows(ids, draftSeats, statusData, colors)}
    </section>`
  }).join('') : lineupRows(seats, draftSeats, statusData, SEAT_COLORS)
  const body = document.getElementById('new-body')
  const rules = statusData.new_match_rules
  const pace = rules?.accelerate_after
    ? `弹速 ${Number(rules.shell_speed)} → ${Number(rules.speed_cap)} 格/回合 · 第 ${Number(rules.accelerate_after) + 1} 回合起加速`
    : rules ? `弹速 ${Number(rules.shell_speed)} 格/回合` : ''
  body.innerHTML = `
    <div class="tank-settings">
      <div class="tank-modes" role="radiogroup" aria-label="${t('比赛模式')}">
        <label title="${t('模型在开局时编写策略，之后由代码自动对战。')}">
          <input type="radio" name="decision-mode" value="program">
          <span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7-5 5 5 5M17 7l5 5-5 5M14 4l-4 16"/></svg>${t('编程赛')}</span>
        </label>
        <label title="${t('模型每回合读取战场，直接提交一次行动。')}">
          <input type="radio" name="decision-mode" value="realtime">
          <span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12h5l3-9 4 18 3-9h5"/></svg>${t('实时决策赛')}</span>
        </label>
      </div>
      <select class="ar-select" id="nm-count" aria-label="${t('赛制')}">
        <option value="2">${t('双人对决')}</option><option value="4">${t('四人混战')}</option>
        <option value="8">${t('八人混战')}</option><option value="4v4">${t('4v4 团队战')}</option>
      </select>
      <div class="tank-seed">
        <label for="nm-seed">${t('种子')}</label>
        <input id="nm-seed" type="number" required value="${escHtml(draftSeed)}" />
        <button type="button" aria-label="${t('随机种子')}" title="${t('随机种子')}">
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4"/><path stroke-width="3" d="M8 8h.01M12 12h.01M16 16h.01"/></svg>
        </button>
      </div>
    </div>
    <div class="tank-setup-rules">
      ${rules ? `${pace} · ` : ''}<span style="white-space:nowrap">${rules ? `最多反弹 ${Number(rules.max_bounces)} 次 · ` : ''}一击淘汰</span>
    </div>
    <div class="setup-grid${draftCount === 8 ? ' eight-lineup' : ''}">${lineup}</div>
  `
  const note = document.getElementById('mode-note')
  const describeMode = () => {
    const routes = seats.map(s => routeKey(draftSeats[s])).filter(key => key !== 'local')
    const unique = new Set(routes).size
    const coding = draftMode === 'program'
    note.textContent = !unique ? t('本地策略') : coding ? `${t('初始请求')} × ${unique}` : t('逐回合决策')
    note.title = coding && unique ? t('同模型共用脚本，技术错误可自修一次。') : ''
  }
  for (const option of body.querySelectorAll('[name="decision-mode"]')) {
    option.checked = option.value === draftMode
    option.onchange = () => {
      draftMode = option.value
      validateDraft()
      prepareOpening()
      describeMode()
    }
  }
  describeMode()
  prepareOpening()
  const count = body.querySelector('#nm-count')
  count.value = draftTeam ? '4v4' : String(draftCount)
  count.onchange = () => {
    clearLineupUndo()
    draftTeam = count.value === '4v4'
    draftCount = draftTeam ? 8 : Number(count.value)
    renderNewModal()
    body.querySelector('#nm-count').focus({ preventScroll: true })
  }
  validateDraft()
  const seed = body.querySelector('#nm-seed')
  body.querySelector('.tank-seed button').onclick = () => {
    seed.value = randomSeed()
    seed.dispatchEvent(new Event('input', { bubbles: true }))
  }
  seed.oninput = () => {
    draftSeed = seed.value
    clearTimeout(openingTimer)
    openingTimer = setTimeout(prepareOpening, 140)
    validateDraft()
  }
  body.querySelector('.setup-grid').onclick = (event) => {
    const seat = event.target.closest('[data-pick-seat]')?.dataset.pickSeat
    const teamId = event.target.closest('[data-pick-team]')?.dataset.pickTeam
    const team = teams.find(item => item.id === teamId)
    if (!seat && !team) return
    openLineupPicker({
      picker: modelPicker, title: team ? `${team.label} · ${t('全队设置')}` : `为 ${seat} 号坦克选择模型`,
      seat, team, seats: team?.seats ?? seats, draft: draftSeats, status: statusData, render: renderNewModal,
      manage: statusData.spectator ? null : () => providerModal.open(statusData.profiles),
    })
  }
}

function renderThoughtHistory(seat) {
  const match = currentMatch()
  const coding = match?.config.decision_mode === 'program'
  const speak = portraitDialogue(match)
  const state = activeFrame?.state
  const order = coding ? programOrder(state, seat) : ''
  const orderHtml = order ? `
    <div class="thought-log-item tank-order">
      <div class="thought-log-head">${t('回合')} ${state.turn} · ${escHtml(seat)} · ${t('策略指令')}</div>
      <div class="thought-log-resp">${escHtml(order)}</div>
    </div>` : ''
  const rows = callRows.filter((r) => matchesSeat(r, seat)).slice().reverse()
  const stream = followLive ? statusData.streams?.[seat] : null
  const last = rows[0] || null
  const meta = seatThinkingMeta(seat, match, statusData, last, stream)
  const titleEl = document.getElementById('thought-title')
  titleEl.innerHTML = `${escHtml(speak(seat))} · ${escHtml(shortModelName(seatModelLabel(seat)))} <span class="pilot-pill ${meta.cls}" title="${escHtml(meta.title)}">${escHtml(meta.text)}</span>`

  const liveHtml =
    stream && !stream.done
      ? (() => {
          const elapsed = stream.started
            ? Math.max(0, Math.round((Date.now() / 1000 - stream.started) * 10) / 10).toFixed(1)
            : ''
          return `
        <div class="thought-log-item thought-log-live">
          <div class="thought-log-head">
            <span><i class="live-dot"></i>回合 ${stream.turn} · ${coding ? t(stream.repairing ? '正在修复策略' : stream.thought === '正在编写策略' ? '正在编写策略' : '策略运行中') : t('实时思考中')}</span>
            <span>${elapsed ? `${elapsed}s` : ''}</span>
          </div>
          <div class="thought-log-body live-scroll">${escHtml(speak(cleanThought(stream.thought, '等待模型响应…')) || '等待模型响应…')}</div>
        </div>`
        })()
      : ''

  const rowsHtml = rows
    .map((r) => {
      const tokTag =
        typeof r.reasoning_tokens === 'number'
          ? ` <span class="thought-tok-tag">思考 ${r.reasoning_tokens} tok</span>`
          : ''
      const actionLine = coding || r.failed ? '' : formatActionSummary(r.response) || r.response
      const repair = coding && programReceipt(r)?.repair
      const thought = coding ? (r.failed ? '' : t(repair ? '策略修复成功' : '策略已生成')) : speak(cleanThought(r.thought)) || '（无思考内容）'
      return `
        <div class="thought-log-item">
          <div class="thought-log-head">
            <span>${r.seat !== seat ? t('共用策略') + ' · ' : ''}${repair ? t('技术自修') + ' · ' : ''}${t('回合')} ${r.turn} · ${escHtml(shortModelName(statusData.models[r.model] || r.model))}${tokTag}</span>
            <span>${r.failed ? '⚠ ' + escHtml(r.failed) : `${r.seconds}s`}</span>
          </div>
          ${thought ? `<div class="thought-log-body">${escHtml(thought)}</div>` : ''}
          ${actionLine ? `<div class="thought-log-resp">${escHtml(actionLine)}</div>` : ''}
        </div>`
    })
    .join('')

  const bodyEl = document.getElementById('thought-body')
  const html = liveHtml + orderHtml + rowsHtml || '<div style="text-align:center;color:var(--muted);padding:32px 0">暂无思考记录</div>'
  if (bodyEl._lastHtml !== html) {
    bodyEl._lastHtml = html
    bodyEl.innerHTML = html
    const liveBody = bodyEl.querySelector('.live-scroll')
    if (liveBody) liveBody.scrollTop = liveBody.scrollHeight
  }
}

async function openThoughtHistory(seat) {
  if (deferredLog) await waitForFrame(loadLog())
  openThoughtSeat = seat
  renderThoughtHistory(seat)
  document.getElementById('thought-modal').hidden = false
}

const openMatches = createMatchHistory({
  game: 'tank',
  colors: SEAT_COLORS,
  status: () => statusData,
  async act(action, target) {
    stopReplay()
    await apiPost({ action, target })
    followLive = true
    await poll()
  },
})

function showKillBanner(ev) {
  const el = document.getElementById('kill-banner')
  const trade = ev.owner !== ev.seat && activeFrame.state.events.find(e =>
    e.type === 'kill' && e.tick === ev.tick && e.owner === ev.seat && e.seat === ev.owner)
  if (trade && ev.owner > ev.seat) return
  const killerInfo = portraitInfoFor(ev.owner, currentMatch(), statusData)
  const victimInfo = portraitInfoFor(ev.seat, currentMatch(), statusData)
  const tag = trade ? '同时击毁' : ev.owner === ev.seat ? '反弹自伤' : ev.bounces ? `反弹 ${ev.bounces} 次击毁` : '直射击毁'
  el.innerHTML = `
    <span class="kb-side" style="--c:${killerInfo.color}">${killerInfo.brand ? brandSvg(killerInfo.brand, 'kb-logo') : ''}<b>${escHtml(killerInfo.title)}</b></span>
    <span class="kb-tag">${escHtml(tag)}</span>
    <span class="kb-side${trade ? '' : ' victim'}" style="--c:${victimInfo.color}">${victimInfo.brand ? brandSvg(victimInfo.brand, 'kb-logo') : ''}<b>${escHtml(victimInfo.title)}</b></span>
  `
  el.hidden = false
  clearTimeout(killBannerTimer)
  killBannerTimer = setTimeout(() => { el.hidden = true }, 2400)
}

function closeCutIn() {
  clearTimeout(cutinTimer)
  const el = document.getElementById('cutin-overlay')
  el.hidden = true
  el.classList.remove('play')
  manualFocus = null
  needsDraw = true
}

function triggerCutIn(seat) {
  const st = activeFrame?.state
  if (!st || !st.tanks[seat]) return
  const info = portraitInfoFor(seat, currentMatch(), statusData)
  const list = document.getElementById('rail-list')
  const card = list.children[st.seats.indexOf(seat)]
  const line = portraitDialogue(currentMatch())(st.tanks[seat].plan || cleanThought(latestCallFor(seat)?.thought, '战术推演中…'))
  const quote = card?.querySelector('.pilot-line em')?.textContent
  const el = document.getElementById('cutin-overlay')
  if (el) {
    el.style.setProperty('--cutin-color', info.color)
    el.innerHTML = `
      <div class="cutin-band">
        ${card?.querySelector('canvas') ? `<div class="cutin-art"><canvas data-seat="${escHtml(seat)}" width="432" height="586" aria-hidden="true"></canvas></div>` : ''}
        <div class="cutin-text">
          <div class="cutin-top">${info.brand ? brandSvg(info.brand, 'cutin-logo') : ''}<b>${escHtml(info.title)}</b><span>${escHtml(info.label)}</span></div>
          <div class="cutin-line">${escHtml(line)}</div>
          ${quote ? `<div class="cutin-quote">“${escHtml(quote)}”</div>` : ''}
        </div>
      </div>`
    el.hidden = false
    // Attach the second canvas to the running pose without restarting speech.
    animateCommanders(list, st, currentMatch(), statusData, followLive, null, false)
    el.classList.remove('play')
    void el.offsetWidth
    el.classList.add('play')
    clearTimeout(cutinTimer)
    cutinTimer = setTimeout(closeCutIn, 2000)
  }
  manualFocus = { seat, until: performance.now() + 2000 }
  needsDraw = true
}

function replayKillCam() {
  if (!activeFrame?.state?.events?.some((e) => e.type === 'kill')) return
  const prevDirector = directorMode
  directorMode = true
  const turn = viewTurn
  activeFrame = null
  ensureFrame(turn, true).finally(() => {
    directorMode = prevDirector
  })
}

function syncDirectorButtons() {
  const db = document.getElementById('btn-director')
  if (db) {
    db.textContent = directorMode ? '导演 开' : '导演 关'
    db.classList.toggle('active', directorMode)
    db.setAttribute('aria-pressed', String(directorMode))
  }
  const tb = document.getElementById('btn-trails')
  if (tb) {
    tb.textContent = showTrails ? '弹道 开' : '弹道 关'
    tb.classList.toggle('active', showTrails)
    tb.setAttribute('aria-pressed', String(showTrails))
  }
}

function toggleRecordingMode() {
  const on = shell.classList.toggle('recording')
  const hint = document.getElementById('rec-hint')
  if (hint) {
    hint.hidden = !on
    clearTimeout(recHintTimer)
    if (on) recHintTimer = setTimeout(() => { hint.hidden = true }, 2400)
  }
  requestAnimationFrame(resizeCanvas)
}

function stopReplay() {
  queuedTurn = null
  voice.cancel()
  if (replayTimer) {
    clearTimeout(replayTimer)
    replayTimer = null
  }
  replayTimerPending = false
  updateFooter()
}

function scheduleReplayNext(delay = 0) {
  if (!replayTimer || replayTimerPending) return
  replayTimerPending = true
  clearTimeout(replayTimer)
  replayTimer = setTimeout(async () => {
    replayTimerPending = false
    if (!replayTimer) return
    if (voice.busy) return scheduleReplayNext(50)
    const latest = currentMatch()?.latest || 0
    if (viewTurn >= latest) {
      stopReplay()
      return
    }
    viewTurn += 1
    await ensureFrame(viewTurn, true)
    if (!replayTimer) return
    if (viewTurn >= latest && !animActive && !voice.busy) {
      stopReplay()
      return
    }
    if (!animActive && !killCam) scheduleReplayNext(0)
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
  prefetchFrames(statusData.id, viewTurn + 1, 4)
  replayTimer = setTimeout(() => scheduleReplayNext(0), 0)
  updateFooter()
}

// Events
document.getElementById('btn-director').onclick = () => {
  directorMode = !directorMode
  if (!directorMode) {
    closeCutIn()
    document.getElementById('kill-banner').hidden = true
    if (killCam && !animActive && replayTimer) scheduleReplayNext(0)
    killCam = null
    holdUntil = 0
  }
  localStorage.setItem('arena.tank.director', directorMode ? '1' : '0')
  syncDirectorButtons()
}
document.getElementById('btn-trails').onclick = () => {
  showTrails = !showTrails
  localStorage.setItem('arena.tank.trails', showTrails ? '1' : '0')
  syncDirectorButtons()
  needsDraw = true
}
syncDirectorButtons()

document.getElementById('btn-rail').onclick = () => setRail(!shell.classList.contains('rail-collapsed'))
document.getElementById('btn-rail-close').onclick = () => setRail(true)
document.getElementById('btn-rail-tab').onclick = () => setRail(false)
document.getElementById('btn-usage').onclick = async () => {
  if (deferredLog) await waitForFrame(loadLog())
  usageModal.open(usageContext())
}
document.getElementById('btn-providers').onclick = () => providerModal.open(statusData.profiles)
document.getElementById('btn-new').onclick = openNewModal
document.getElementById('btn-rules').onclick = () => {
  const modal = document.getElementById('rules-modal')
  modal.hidden = false
  modal.querySelector('.ar-modal-body').scrollTop = 0
}
document.getElementById('btn-matches').onclick = openMatches

document.getElementById('btn-start-match').onclick = async () => {
  await providerModal.settled()
  if (document.getElementById('new-modal').hidden || !validateDraft()) return
  stopReplay()
  const models = {}
  SEATS.slice(0, draftCount).forEach((s) => (models[s] = draftSeats[s] || 'local'))
  const submit = document.getElementById('btn-start-match')
  const error = document.getElementById('setup-error')
  error.hidden = true
  submit.disabled = true
  submit.setAttribute('aria-busy', 'true')
  const modal = document.getElementById('new-modal')
  const previous = { statusData, activeFrame, viewTurn, followLive, callRows, killfeed }
  launching = previous
  frameRequest++
  modal.hidden = true
  for (const el of shell.querySelectorAll('.arena-foot, .arena-rail, .bar-right')) el.inert = true
  prepareOpening()?.then(state => {
    if (state && launching === previous) showOpening(state, models)
  })
  try {
    await apiPost({ action: 'new', models, decision_mode: draftMode, team_mode: draftTeam, seed: Number(draftSeed), max_turns: 80 })
  } catch (e) {
    ;({ statusData, viewTurn, followLive, callRows, killfeed } = previous)
    if (previous.activeFrame) applyFrame(viewTurn, previous.activeFrame)
    renderKillfeed()
    error.hidden = false
    error.textContent = e.message
    modal.hidden = false
    return
  } finally {
    launching = null
    for (const el of shell.querySelectorAll('.arena-foot, .arena-rail, .bar-right')) el.inert = false
    submit.removeAttribute('aria-busy')
    validateDraft()
  }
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
  await apiPost({ action: statusData.running ? 'pause' : 'play' })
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
bindScrub(document.getElementById('scrub'), async turn => {
  followLive = false
  viewTurn = Math.min(turn, currentMatch()?.latest || 0)
  await ensureFrame(viewTurn)
}, stopReplay)
const controlsSpeed = () => followLive && !statusData.spectator && !currentMatch()?.result
bindSpeedMenu(document.getElementById('btn-speed'), () => localSpeed, async (next) => {
  // The animation loop advances the turn when the current shot has landed.
  if (animActive) {
    duration *= localSpeed / next
    motionStart = performance.now() - animProgress * duration
  }
  voice.setSpeed(next)
  localSpeed = next
  updateFooter()
  if (controlsSpeed()) {
    await apiPost({ action: 'speed', speed: next }).catch((e) => showError(e.message))
    await poll()
  }
}, () => controlsSpeed() ? liveRates : replayRates)

document.getElementById('rail-list').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-act]')
  if (btn) {
    const seat = btn.dataset.seat
    if (btn.dataset.act === 'cutin') {
      triggerCutIn(seat)
      return
    }
    if (btn.dataset.act === 'history') openThoughtHistory(seat)
    if (btn.dataset.act === 'switch') {
      modelPicker.open({
        title: `切换 ${seat} 号坦克模型`,
        models: statusData.models,
        profiles: statusData.profiles,
        current: currentMatch()?.config?.models?.[seat] || 'local',
        owner: !statusData.spectator,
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
  if (card) openThoughtHistory(card.dataset.seat)
})

document.querySelectorAll('[data-close]').forEach((btn) => {
  btn.onclick = () => {
    const id = btn.dataset.close
    document.getElementById(id).hidden = true
    if (id === 'thought-modal') openThoughtSeat = null
  }
})
document.querySelectorAll('.ar-modal').forEach((m) => {
  m.addEventListener('click', (e) => {
    if (e.target === m) {
      m.hidden = true
      if (m.id === 'thought-modal') openThoughtSeat = null
    }
  })
})

const menu = document.querySelector('.tank-menu')
document.addEventListener('click', e => {
  if (!e.target.closest('.tank-menu summary')) menu.open = false
})
document.addEventListener('keydown', e => {
  if (cupHall || launching || e.defaultPrevented || e.isComposing || document.querySelector('dialog[open], .ar-modal:not([hidden])')) return
  if (e.key === 'Escape') {
    menu.open = false
    closeCutIn()
  }
  if (e.target.closest('input, textarea, select')) return
  const k = e.key.toLowerCase()
  if (k === 'd') document.getElementById('btn-director').click()
  else if (k === 't') document.getElementById('btn-trails').click()
  else if (k === 'h') toggleRecordingMode()
  else if (k === 'k') replayKillCam()
  else if (/^[1-8]$/.test(e.key)) {
    const seat = activeFrame?.state?.seats?.[Number(e.key) - 1]
    if (seat) triggerCutIn(seat)
  } else if (e.key === ',' || e.key === 'ArrowLeft') {
    document.getElementById('btn-prev').click()
  } else if (e.key === '.' || e.key === 'ArrowRight') {
    if (!statusData.running) document.getElementById('btn-step').click()
  }
})

function raf(now) {
  drawStage(now)
  playQueuedTurn()
  if (followLive && statusData.program_progress) tickProgramClocks(now)
  requestAnimationFrame(raf)
}

const poll = matchPoll(readMatch, () => {
  if (activeFrame && (cupDuel ? currentMatch()?.result : replayId !== null)) return 0
  if (followLive && currentMatch()?.config?.decision_mode === 'program' && (statusData.running || queuedTurn)) {
    if (!viewTurn) return 300
    const remaining = queuedTurn && animActive ? (1 - animProgress) * duration : 0
    return Math.max(100, remaining + (animActive ? 500 : 200) / localSpeed)
  }
  if (followLive && viewTurn < currentMatch()?.latest) return 280
  if (!statusData.running && !statusData.busy && currentMatch()?.result && activeFrame) return 10000
  return statusData.busy ? 350 : 750
})
if (cupHall) {
  shell.hidden = true
  import('./cups.js').then(({ openCups }) => openCups(usageModal)).catch(() => {
    shell.hidden = false
    gameFailed()
  })
} else {
  if (cupDuel) {
    const back = document.getElementById('btn-cups')
    back.href = '?cup=' + cupId
    back.querySelector('span').textContent = '返回锦标赛'
    document.getElementById('btn-usage').hidden = true
    document.getElementById('btn-matches').hidden = true
  }
  new ResizeObserver(resizeCanvas).observe(canvas.parentElement)
  window.addEventListener('resize', resizeCanvas)
  window.addEventListener('arena-theme-change', () => {
    needsDraw = true
    drawStage(performance.now())
  })
  resizeCanvas()
  requestAnimationFrame(raf)
  poll()
  voice.install()
}
