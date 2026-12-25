import {
  createModelPicker,
  createProvidersModal,
  escHtml,
  modelLogoSvg,
  shortModelName,
} from '/shared/providers-modal.js'

const SEAT_COLORS = { A: '#38bdf8', B: '#f43f5e', C: '#a855f7', D: '#10b981' }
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

const shell = document.getElementById('shell')
const canvas = document.getElementById('tank-canvas')
const ctx = canvas.getContext('2d')

let statusData = { id: 0, matches: [], models: {}, profiles: {}, running: false, busy: false, speed: 1, streams: {} }
let viewTurn = 0
let followLive = true
let frameCache = new Map()
let callRows = []
let lastSeq = 0
let activeFrame = null
let effects = []
let killfeed = []
let draftSeats = {}
let draftSeed = 8842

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
  setTimeout(resizeCanvas, 240)
}
setRail(localStorage.getItem('arena.tank.rail') === '1')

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
  ctx.clearRect(0, 0, w, h)
  if (!activeFrame?.state) {
    ctx.fillStyle = '#94a3b8'
    ctx.font = '600 14px sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText('正在载入钢铁防线…', w / 2, h / 2)
    return
  }

  const st = activeFrame.state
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
      const t = st.tanks[seat]
      const stream = statusData.streams?.[seat]
      const last = latestCallFor(seat)
      const label = seatModelLabel(seat)
      const isLocal = (currentMatch()?.config?.models?.[seat] || 'local') === 'local'
      let badge = `<span class="st-badge idle">待命</span>`
      if (!t.alive) badge = `<span class="st-badge dead">已摧毁</span>`
      else if (stream) badge = `<span class="st-badge live"><i class="spin-dot"></i>思考中…</span>`
      else if (last?.failed) badge = `<span class="st-badge err">! 降级</span>`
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
            <div class="seat-logo">${isLocal ? '⚡' : modelLogoSvg(label)}</div>
            <div class="seat-title">
              <div class="seat-name">${seat} 号坦克</div>
              <div class="seat-model" title="${escHtml(label)}">${escHtml(shortModelName(label))}</div>
            </div>
            <div class="seat-stat">HP ${t.hp}/${t.max_hp}</div>
          </div>
          <div class="seat-status-row">
            ${badge}
            <span style="color:var(--dim);font-family:var(--mono)">击杀 ${t.kills} · ${t.score}分</span>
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

function renderKillfeed() {
  const el = document.getElementById('killfeed')
  el.innerHTML = killfeed
    .slice(-5)
    .map((item) => `<div class="kf-item ${item.cls || ''}">${escHtml(item.text)}</div>`)
    .join('')
}

function updateFooter() {
  const m = currentMatch()
  const maxT = m?.config?.max_turns || 80
  const latest = m?.latest || 0
  document.getElementById('turn-label').textContent = `回合 ${viewTurn} / ${maxT}`
  document.getElementById('state-label').textContent = m?.result
    ? m.result
    : statusData.running
      ? statusData.busy
        ? 'AI 思考中…'
        : '激战中'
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

async function ensureFrame(turn, emitFx = false) {
  const mid = statusData.id
  if (!mid) return
  const key = `${mid}:${turn}`
  let data = frameCache.get(key)
  if (!data) {
    data = await apiGet(`/api/games/tank/frame?id=${mid}&turn=${turn}`)
    frameCache.set(key, data)
  }
  activeFrame = data
  if (emitFx && data.events) {
    const now = performance.now()
    for (const ev of data.events) {
      if (ev.type === 'brick') {
        effects.push({ x: ev.x, y: ev.y, color: '#f59e0b', scale: 0.7, dur: 380, start: now })
      } else if (ev.type === 'hit') {
        effects.push({ x: ev.x, y: ev.y, color: '#ef4444', scale: 0.9, dur: 460, start: now })
      } else if (ev.type === 'kill') {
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
  renderRail()
  updateFooter()
}

async function poll() {
  try {
    const prevId = statusData.id
    const prevLatest = currentMatch()?.latest || 0
    statusData = await apiGet('/api/games/tank/status')
    providerModal.setProfiles(statusData.profiles)
    if (statusData.spectator) {
      document.getElementById('btn-providers').hidden = true
      document.getElementById('btn-new').hidden = true
    }
    if (statusData.id !== prevId) {
      frameCache.clear()
      callRows = []
      killfeed = []
      lastSeq = 0
      followLive = true
      renderKillfeed()
    }
    const callsRes = await apiGet(`/api/games/tank/calls?id=${statusData.id}&after=${lastSeq}`)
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
    // Silent retry
  }
}

function openNewModal() {
  const cur = currentMatch()?.config?.models || {}
  const cloud = Object.keys(statusData.models).filter((k) => k.includes('|'))
  draftSeats = {}
  ;['A', 'B', 'C', 'D'].forEach((s, i) => {
    draftSeats[s] = cur[s] || (cloud.length ? cloud[i % cloud.length] : 'local')
  })
  draftSeed = Math.floor(Math.random() * 900000 + 100000)
  renderNewModal()
  document.getElementById('new-modal').hidden = false
}

function renderNewModal() {
  const body = document.getElementById('new-body')
  body.innerHTML = `
    <div style="display:flex;gap:12px;margin-bottom:14px;align-items:center">
      <span style="font-size:12px;color:var(--muted)">4 AI 战术混战 · 13×13 地图</span>
      <label style="font-size:12px;color:var(--muted);margin-left:auto">种子</label>
      <input class="ar-input" id="nm-seed" type="number" style="width:120px" value="${draftSeed}" />
    </div>
    <div class="setup-grid">
      ${['A', 'B', 'C', 'D']
        .map((s) => {
          const k = draftSeats[s] || 'local'
          const lbl = k === 'local' ? '本地启发式引擎' : statusData.models[k] || k
          return `
            <div class="setup-seat">
              <div class="setup-seat-tag">
                <i class="setup-dot" style="background:${SEAT_COLORS[s]}"></i>
                ${s} 号坦克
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
  body.querySelector('#nm-seed').onchange = (e) => {
    draftSeed = Number(e.target.value) || 8842
  }
  body.querySelectorAll('[data-pick-seat]').forEach((btn) => {
    btn.onclick = () => {
      const s = btn.dataset.pickSeat
      modelPicker.open({
        title: `为 ${s} 号坦克选择模型`,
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
  document.getElementById('thought-title').textContent = `${seat} 号坦克 · 思考记录（${rows.length} 条）`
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
        // Ignore if ended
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
  ;['A', 'B', 'C', 'D'].forEach((s) => (models[s] = draftSeats[s] || 'local'))
  await apiPost({ action: 'new', models, seed: draftSeed, max_turns: 80 })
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
        title: `切换 ${seat} 号坦克模型`,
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
