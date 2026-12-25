import {
  createModelPicker,
  createProvidersModal,
  escHtml,
  modelLogoSvg,
  shortModelName,
} from '/shared/providers-modal.js'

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
let activeArcs = []
let boardCenters = {}
let draftSeats = {}
let draftCount = 4
let draftSeed = 202601

const providerModal = createProvidersModal({
  onUpdate: (models, profiles) => {
    statusData.models = models
    statusData.profiles = profiles
    renderRail()
  },
})
const modelPicker = createModelPicker()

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

  const st = activeFrame.state
  const seats = st.seats || []
  const n = seats.length
  const gap = n >= 4 ? 22 : 44
  const padTop = 58
  const padBot = 28
  const maxBoardH = h - padTop - padBot
  const cellFromH = Math.floor(maxBoardH / 20)
  const maxPerSlotW = (w - 36 - gap * (n - 1)) / n
  const cellFromW = Math.floor((maxPerSlotW - 58) / 10)
  const cell = Math.max(11, Math.min(28, cellFromH, cellFromW))
  const bw = cell * 10
  const bh = cell * 20
  const slotW = bw + 56
  const totalW = n * slotW + (n - 1) * gap
  const startX = (w - totalW) / 2
  const startY = padTop + (maxBoardH - bh) / 2

  boardCenters = {}

  seats.forEach((seat, idx) => {
    const p = st.players[seat]
    const sx = startX + idx * (slotW + gap)
    const bx = sx + 14
    const by = startY
    const accent = p.color || SEAT_COLORS[seat] || '#38bdf8'
    boardCenters[seat] = { x: bx + bw / 2, y: by + bh / 2, color: accent }

    // Board glow frame
    ctx.save()
    drawRoundedRect(bx - 4, by - 4, bw + 8, bh + 8, 8)
    ctx.fillStyle = 'rgba(10, 14, 26, 0.92)'
    ctx.fill()
    ctx.lineWidth = p.alive ? 1.8 : 1
    ctx.strokeStyle = p.alive ? `${accent}88` : 'rgba(100,116,139,0.35)'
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

    // Cells
    for (let y = 0; y < 20; y++) {
      const row = p.board[y]
      for (let x = 0; x < 10; x++) {
        const val = row[x]
        if (!val) continue
        const col = PIECE_COLORS[val] || '#94a3b8'
        const cx = bx + x * cell + 1
        const cy = by + y * cell + 1
        const cs = cell - 2
        ctx.fillStyle = col
        ctx.fillRect(cx, cy, cs, cs)
        // Top highlight bevel
        ctx.fillStyle = 'rgba(255,255,255,0.26)'
        ctx.fillRect(cx, cy, cs, Math.max(2, cs * 0.18))
        ctx.fillStyle = 'rgba(0,0,0,0.22)'
        ctx.fillRect(cx, cy + cs - Math.max(2, cs * 0.18), cs, Math.max(2, cs * 0.18))
      }
    }

    // Incoming garbage meter (left bar)
    const gMeterX = bx - 12
    drawRoundedRect(gMeterX, by, 5, bh, 3)
    ctx.fillStyle = 'rgba(255,255,255,0.07)'
    ctx.fill()
    if (p.garbage_pending > 0) {
      const gh = Math.min(bh, (p.garbage_pending / 10) * bh)
      drawRoundedRect(gMeterX, by + bh - gh, 5, gh, 3)
      ctx.fillStyle = '#ef4444'
      ctx.shadowColor = '#ef4444'
      ctx.shadowBlur = 10
      ctx.fill()
      ctx.shadowBlur = 0
    }

    // Header nameplate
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
      const pid = { I: 1, O: 2, T: 3, S: 4, Z: 5, J: 6, L: 7 }[piece] || 1
      ctx.fillStyle = PIECE_COLORS[pid]
      const oy = by + 18 + k * (mini * 3.8)
      for (const [px, py] of pts) {
        ctx.fillRect(nx + px * mini, oy + py * mini, mini - 1, mini - 1)
      }
    }

    // Sent garbage badge
    if (p.garbage_sent > 0) {
      ctx.fillStyle = '#fbbf24'
      ctx.font = '700 10px ui-monospace, monospace'
      ctx.fillText(`↑${p.garbage_sent}`, nx, by + bh - 6)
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

  // Garbage attack glowing arcs
  const aliveArcs = []
  for (const arc of activeArcs) {
    const t = (now - arc.start) / 680
    if (t >= 1) continue
    aliveArcs.push(arc)
    const from = boardCenters[arc.from]
    const to = boardCenters[arc.to]
    if (!from || !to) continue
    const mx = (from.x + to.x) / 2
    const my = Math.min(from.y, to.y) - 90
    const px = (1 - t) * (1 - t) * from.x + 2 * (1 - t) * t * mx + t * t * to.x
    const py = (1 - t) * (1 - t) * from.y + 2 * (1 - t) * t * my + t * t * to.y
    ctx.save()
    ctx.strokeStyle = from.color
    ctx.globalAlpha = (1 - t) * 0.55
    ctx.lineWidth = 2.5
    ctx.beginPath()
    ctx.moveTo(from.x, from.y)
    ctx.quadraticCurveTo(mx, my, to.x, to.y)
    ctx.stroke()
    ctx.globalAlpha = 1
    ctx.fillStyle = '#fde68a'
    ctx.shadowColor = '#f59e0b'
    ctx.shadowBlur = 16
    ctx.beginPath()
    ctx.arc(px, py, 6, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }
  activeArcs = aliveArcs
}

function latestCallFor(seat) {
  for (let i = callRows.length - 1; i >= 0; i--) {
    if (callRows[i].seat === seat) return callRows[i]
  }
  return null
}

function renderRail() {
  const list = document.getElementById('rail-list')
  const st = activeFrame?.state
  if (!st) return
  list.innerHTML = st.seats
    .map((seat) => {
      const p = st.players[seat]
      const stream = statusData.streams?.[seat]
      const last = latestCallFor(seat)
      const label = seatModelLabel(seat)
      const isLocal = (currentMatch()?.config?.models?.[seat] || 'local') === 'local'
      let badge = `<span class="st-badge idle">待命</span>`
      if (!p.alive) badge = `<span class="st-badge dead">已淘汰</span>`
      else if (stream) badge = `<span class="st-badge live"><i class="spin-dot"></i>思考中…</span>`
      else if (last?.failed) badge = `<span class="st-badge err">! 降级</span>`
      else if (last) badge = `<span class="st-badge done">✓ ${last.seconds}s</span>`

      const thoughtText = stream?.thought || last?.thought || p.plan || '等待首回合决策'
      const act = p.last_action
      const chips = []
      if (act) chips.push(`<span class="seat-chip accent">落 ${act.piece} · 旋${act.rot} 列${act.x}</span>`)
      if (act?.lines > 0) chips.push(`<span class="seat-chip warn">消 ${act.lines} 行</span>`)
      if (p.garbage_pending > 0) chips.push(`<span class="seat-chip danger">待受 +${p.garbage_pending}</span>`)
      if (p.taunt) chips.push(`<span class="seat-chip">“${escHtml(p.taunt)}”</span>`)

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
            <span style="color:var(--dim);font-family:var(--mono)">${p.lines}行 · ↑${p.garbage_sent}</span>
          </div>
          <div class="seat-thought">${escHtml(thoughtText)}</div>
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
  document.getElementById('state-label').textContent = m?.result
    ? m.result
    : statusData.running
      ? statusData.busy
        ? 'AI 思考中…'
        : '运行中'
      : '已暂停'
  const scrub = document.getElementById('scrub')
  scrub.max = String(latest)
  scrub.value = String(viewTurn)
  document.getElementById('btn-play').textContent = statusData.running ? '⏸' : '▶'
  document.getElementById('btn-speed').textContent = `${statusData.speed || 1}×`
  const banner = document.getElementById('banner')
  if (m?.result) {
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

async function ensureFrame(turn, emitArcs = false) {
  const mid = statusData.id
  if (!mid) return
  const key = `${mid}:${turn}`
  let data = frameCache.get(key)
  if (!data) {
    data = await apiGet(`/api/games/tetris/frame?id=${mid}&turn=${turn}`)
    frameCache.set(key, data)
  }
  activeFrame = data
  if (emitArcs && data.events) {
    const now = performance.now()
    for (const ev of data.events) {
      if (ev.type === 'clear' && ev.garbage > 0 && ev.target) {
        activeArcs.push({ from: ev.seat, to: ev.target, start: now })
      }
    }
  }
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
      frameCache.clear()
      callRows = []
      lastSeq = 0
      followLive = true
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
        current: draftSeats[s],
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
          <div class="thought-log-body">${escHtml(r.thought || '（无思考内容）')}</div>
          ${r.response ? `<div class="thought-log-resp">${escHtml(r.response)}</div>` : ''}
        </div>`
        )
        .join('')
    : '<div style="text-align:center;color:var(--muted);padding:32px 0">暂无思考记录</div>'
  document.getElementById('thought-modal').hidden = false
}

function openMatches() {
  const body = document.getElementById('matches-body')
  body.innerHTML = (statusData.matches || [])
    .map(
      (m) => `
      <div class="setup-seat" style="margin-bottom:8px">
        <div>
          <strong>对局 #${m.id}</strong>
          <span style="font-size:11px;color:var(--muted);margin-left:8px">种子 ${m.seed} · ${m.latest} 回合 ${m.result ? '· ' + escHtml(m.result) : '· 进行中'}</span>
        </div>
        <button class="ar-btn" data-resume="${m.id}">${m.id === statusData.id ? '当前' : '切换'}</button>
      </div>`
    )
    .join('')
  body.querySelectorAll('[data-resume]').forEach((btn) => {
    btn.onclick = async () => {
      try {
        await apiPost({ action: 'resume', target: Number(btn.dataset.resume) })
      } catch (e) {
        // Finished matches still switch view on pause
      }
      document.getElementById('matches-modal').hidden = true
      await poll()
    }
  })
  document.getElementById('matches-modal').hidden = false
}

// Events
document.getElementById('btn-rail').onclick = () => setRail(!shell.classList.contains('rail-collapsed'))
document.getElementById('btn-rail-close').onclick = () => setRail(true)
document.getElementById('btn-rail-tab').onclick = () => setRail(false)
document.getElementById('btn-providers').onclick = () => providerModal.open(statusData.profiles)
document.getElementById('btn-new').onclick = openNewModal
document.getElementById('btn-matches').onclick = openMatches

document.getElementById('btn-start-match').onclick = async () => {
  const models = {}
  ;['A', 'B', 'C', 'D'].slice(0, draftCount).forEach((s) => (models[s] = draftSeats[s] || 'local'))
  await apiPost({ action: 'new', models, seed: draftSeed, count: draftCount, max_turns: 120 })
  document.getElementById('new-modal').hidden = true
  followLive = true
  await poll()
}

document.getElementById('btn-play').onclick = async () => {
  await apiPost({ action: statusData.running ? 'pause' : 'play' })
  await poll()
}
document.getElementById('btn-step').onclick = async () => {
  followLive = true
  await apiPost({ action: 'step' })
  await poll()
}
document.getElementById('btn-first').onclick = async () => {
  followLive = false
  viewTurn = 0
  await ensureFrame(0)
}
document.getElementById('btn-prev').onclick = async () => {
  followLive = false
  viewTurn = Math.max(0, viewTurn - 1)
  await ensureFrame(viewTurn)
}
document.getElementById('btn-live').onclick = async () => {
  followLive = true
  viewTurn = currentMatch()?.latest || 0
  await ensureFrame(viewTurn)
}
document.getElementById('scrub').oninput = async (e) => {
  followLive = false
  viewTurn = Number(e.target.value)
  await ensureFrame(viewTurn)
}
document.getElementById('btn-speed').onclick = async () => {
  const speeds = [0.5, 1, 2, 4]
  const next = speeds[(speeds.indexOf(statusData.speed || 1) + 1) % speeds.length]
  await apiPost({ action: 'speed', speed: next })
  await poll()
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
        current: currentMatch()?.config?.models?.[seat] || 'local',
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
