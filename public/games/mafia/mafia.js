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
  A: '#38bdf8',
  B: '#f43f5e',
  C: '#a855f7',
  D: '#10b981',
  E: '#f59e0b',
  F: '#6366f1',
  G: '#ec4899',
  H: '#14b8a6',
}
const SEATS_ALL = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']
const PHASE_LABELS = {
  night: '黑夜行动',
  day_speech: '白天发言',
  day_vote: '放逐投票',
  done: '已结束',
}

const shell = document.getElementById('shell')
const stageEl = document.getElementById('council-stage')
const phasePill = document.getElementById('phase-pill')
const btnGodview = document.getElementById('btn-godview')

let statusData = {
  id: 0,
  matches: [],
  models: {},
  profiles: {},
  running: false,
  busy: false,
  speed: 1,
  streams: {},
  live_speeches: [],
}
let godView = localStorage.getItem('arena.mafia.godview') !== '0'
let viewTurn = 0
let followLive = true
let frameCache = new Map()
let callRows = []
let lastSeq = 0
let activeFrame = null
let draftCount = 6
let draftSeed = 4041
let draftSeats = {}
let replayTimer = null
let localSpeed = 1
let feedSig = ''

const providerModal = createProvidersModal({
  gameLimit: 320,
  onUpdate: (models, profiles) => {
    statusData.models = models
    statusData.profiles = profiles
    renderAll()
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
  const res = await fetch('/api/games/mafia/control', {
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

function seatModelKey(seat) {
  return currentMatch()?.config?.models?.[seat] || 'local'
}

function seatModelLabel(seat) {
  const key = seatModelKey(seat)
  if (key === 'local') return '本地启发式'
  return statusData.models?.[key] || key
}

function seatDisplayName(seat) {
  return shortModelName(seatModelLabel(seat))
}

function setRail(collapsed) {
  shell.classList.toggle('rail-collapsed', collapsed)
  localStorage.setItem('arena.mafia.rail', collapsed ? '1' : '0')
  document.getElementById('btn-rail').textContent = collapsed ? '展开席位' : '收起席位'
}
setRail(localStorage.getItem('arena.mafia.rail') === '1')

function updateGodviewBtn() {
  btnGodview.classList.toggle('active', godView)
  btnGodview.textContent = godView ? '上帝视角' : '迷雾视角'
  document.getElementById('feed-hint').textContent = godView
    ? '上帝视角 · 显示夜间密语与身份'
    : '迷雾视角 · 仅显示公开信息与已出局身份'
}
updateGodviewBtn()

function roleVisible(player, state) {
  return godView || !player.alive || state.phase === 'done'
}

function renderTable(state) {
  if (!state) return
  const phase = state.phase || 'night'
  const phaseText = PHASE_LABELS[phase] || phase
  stageEl.dataset.phase = phase
  phasePill.dataset.phase = phase
  phasePill.textContent = `第 ${state.day} 天 · ${phaseText}`
  document.getElementById('core-day').textContent = `DAY ${String(state.day).padStart(2, '0')}`
  document.getElementById('core-phase').textContent = phaseText

  const seats = state.seats || []
  const aliveList = seats.filter((s) => state.players[s]?.alive)
  const aliveWolves = aliveList.filter((s) => state.players[s]?.team === 'wolf').length
  const aliveGood = aliveList.length - aliveWolves
  document.getElementById('core-stats').textContent = godView || phase === 'done'
    ? `存活 ${aliveList.length} · 狼 ${aliveWolves} · 好 ${aliveGood}`
    : `存活 ${aliveList.length} / ${seats.length}`

  const potWrap = document.getElementById('core-potions')
  if (godView || phase === 'done') {
    const pot = state.witch_potions || {}
    potWrap.innerHTML = `
      <span class="potion-tag ${pot.heal ? '' : 'used'}">解药 ${pot.heal ? '可用' : '已用'}</span>
      <span class="potion-tag ${pot.poison ? '' : 'used'}">毒药 ${pot.poison ? '可用' : '已用'}</span>`
  } else {
    potWrap.innerHTML = ''
  }

  const votes = state.last_votes || {}
  const liveSpeeches = statusData.busy ? statusData.live_speeches || [] : []
  const speakingSeat = liveSpeeches.length ? liveSpeeches[liveSpeeches.length - 1].seat : ''
  const streamingSeats = new Set(Object.keys(statusData.streams || {}))

  const wrap = document.getElementById('table-seats')
  const n = seats.length
  const radius = n >= 8 ? 44 : 42
  wrap.innerHTML = seats
    .map((seat, i) => {
      const p = state.players[seat]
      const angle = (Math.PI * 2 * i) / n - Math.PI / 2
      const x = 50 + Math.cos(angle) * radius
      const y = 50 + Math.sin(angle) * radius
      const showRole = roleVisible(p, state)
      const roleClass = showRole ? p.role : 'hidden-role'
      const roleLabel = showRole ? p.role_name : '身份未知'
      const voteTarget = votes[seat]
      const active = seat === speakingSeat || (followLive && streamingSeats.has(seat) && statusData.busy)
      const modelKey = seatModelKey(seat)
      const logo = modelKey === 'local' ? '' : modelLogoSvg(seatModelLabel(seat))
      return `
        <button type="button" class="seat-node ${p.alive ? '' : 'dead'} ${active ? 'speaking' : ''}"
          style="--x:${x.toFixed(2)}%;--y:${y.toFixed(2)}%;--seat:${SEAT_COLORS[seat] || '#94a3b8'}"
          data-act="history" data-seat="${seat}" title="查看 ${seat} 号思考记录">
          ${!p.alive ? `<span class="death-stamp">${escHtml(p.death_cause || '出局')}</span>` : ''}
          <div class="seat-node-top">
            <span class="seat-dot">${seat}</span>
            ${logo}
          </div>
          <span class="seat-model">${escHtml(seatDisplayName(seat))}</span>
          <span class="role-badge ${roleClass}">${escHtml(roleLabel)}</span>
          ${voteTarget ? `<span class="vote-chip">投 ${voteTarget === 'abstain' ? '弃票' : `${escHtml(voteTarget)}号`}</span>` : ''}
        </button>`
    })
    .join('')

  const callout = document.getElementById('live-callout')
  if (followLive && liveSpeeches.length && statusData.busy) {
    const last = liveSpeeches[liveSpeeches.length - 1]
    callout.innerHTML = `<b>${escHtml(last.seat)} · ${escHtml(seatDisplayName(last.seat))}</b>${escHtml(last.text)}`
    callout.hidden = false
  } else if (state.last_speeches?.length && phase === 'day_vote') {
    const last = state.last_speeches[state.last_speeches.length - 1]
    callout.innerHTML = `<b>最后发言 · ${escHtml(last.seat)} 号</b>${escHtml(last.text)}`
    callout.hidden = false
  } else {
    callout.hidden = true
  }
}

function renderFeed(state) {
  if (!state) return
  const liveSpeeches = followLive && statusData.busy ? statusData.live_speeches || [] : []
  const logs = (state.log || []).filter((row) => godView || state.phase === 'done' || !row.secret)
  const sig = `${statusData.id}:${state.turn}:${godView}:${logs.length}:${liveSpeeches.length}`
  if (sig === feedSig) return
  feedSig = sig

  const list = document.getElementById('feed-list')
  const items = logs.map((row) => {
    const cls = [row.type, row.secret ? 'secret' : ''].filter(Boolean).join(' ')
    if (row.type === 'system' || row.type === 'death' || row.type === 'hunter') {
      return `<div class="feed-item ${cls}">${escHtml(row.text)}</div>`
    }
    const seat = row.seat || ''
    const modelKey = seatModelKey(seat)
    const logo = modelKey === 'local' ? '' : modelLogoSvg(seatModelLabel(seat))
    const tag = row.secret
      ? `<span class="feed-tag">密语</span>`
      : row.type === 'speech' && row.target
        ? `<span class="feed-tag suspect">怀疑 ${escHtml(row.target)} 号</span>`
        : row.type === 'vote'
          ? `<span class="feed-tag pub">投票</span>`
          : ''
    return `
      <div class="feed-item ${cls}">
        <div class="feed-meta">
          <span class="seat-dot" style="--seat:${SEAT_COLORS[seat] || '#94a3b8'};width:16px;height:16px;font-size:9px">${escHtml(seat)}</span>
          ${logo}
          <strong>${escHtml(seatDisplayName(seat))}</strong>
          <span>D${row.day}</span>
          ${tag}
        </div>
        <div class="feed-text">${escHtml(row.text)}</div>
      </div>`
  })

  for (const sp of liveSpeeches) {
    const seat = sp.seat
    const modelKey = seatModelKey(seat)
    const logo = modelKey === 'local' ? '' : modelLogoSvg(seatModelLabel(seat))
    items.push(`
      <div class="feed-item speech">
        <div class="feed-meta">
          <span class="seat-dot" style="--seat:${SEAT_COLORS[seat] || '#94a3b8'};width:16px;height:16px;font-size:9px">${escHtml(seat)}</span>
          ${logo}
          <strong>${escHtml(seatDisplayName(seat))}</strong>
          <span>发言中</span>
          ${sp.suspect ? `<span class="feed-tag suspect">怀疑 ${escHtml(sp.suspect)} 号</span>` : ''}
        </div>
        <div class="feed-text">${escHtml(sp.text)}</div>
      </div>`)
  }

  list.innerHTML = items.length ? items.join('') : '<div class="feed-empty">暂无记录</div>'
  list.scrollTop = list.scrollHeight
}

function renderRail() {
  const state = activeFrame?.state
  if (!state) return
  const streams = statusData.streams || {}
  const lastThought = {}
  for (const r of callRows) {
    if (r.seat) lastThought[r.seat] = r.thought || r.response || ''
  }
  const rail = document.getElementById('rail-list')
  rail.innerHTML = (state.seats || [])
    .map((seat) => {
      const p = state.players[seat]
      const showRole = roleVisible(p, state)
      const modelKey = seatModelKey(seat)
      const logo = modelKey === 'local' ? '' : modelLogoSvg(seatModelLabel(seat))
      const liveText = followLive && statusData.busy && streams[seat] ? streams[seat] : ''
      const thought = liveText || (godView || state.phase === 'done' ? lastThought[seat] || '等待行动…' : p.alive ? '身份与思考已隐藏' : '已出局')
      return `
        <div class="mf-seat-card ${p.alive ? '' : 'dead'}" style="--seat:${SEAT_COLORS[seat] || '#94a3b8'}">
          <div class="mf-seat-head">
            <span class="seat-dot">${seat}</span>
            ${logo}
            <div class="mf-seat-title">
              <b>${seat} 号 · ${escHtml(seatDisplayName(seat))}</b>
              <small>${showRole ? escHtml(p.role_name) : '未知身份'} · ${p.alive ? '存活' : escHtml(p.death_cause || '出局')}</small>
            </div>
          </div>
          <div class="mf-thought">${escHtml(thought)}</div>
          <div class="seat-actions">
            <button class="seat-mini-btn" data-act="switch" data-seat="${seat}">换模型</button>
            <button class="seat-mini-btn" data-act="history" data-seat="${seat}">思考记录</button>
          </div>
        </div>`
    })
    .join('')
}

function renderFoot() {
  const m = currentMatch()
  const maxTurn = m?.latest || 0
  const scrub = document.getElementById('scrub')
  scrub.max = String(maxTurn)
  scrub.value = String(Math.min(viewTurn, maxTurn))
  document.getElementById('turn-label').textContent = `阶段 ${viewTurn} / ${maxTurn}`
  document.getElementById('state-label').textContent = statusData.busy
    ? 'AI 推演中…'
    : statusData.running
      ? '自动进行中'
      : m?.result
        ? m.result
        : replayTimer
          ? '回放中'
          : '就绪'
  const playBtn = document.getElementById('btn-play')
  playBtn.textContent = statusData.running || replayTimer ? '❚❚' : '▶'
  document.getElementById('btn-speed').textContent = `${statusData.speed || localSpeed}×`

  const banner = document.getElementById('banner')
  if (activeFrame?.state?.result) {
    banner.textContent = `对局结束 · ${activeFrame.state.result}`
    banner.hidden = false
  } else {
    banner.hidden = true
  }

  const errBar = document.getElementById('err-bar')
  if (statusData.error) {
    errBar.textContent = statusData.error
    errBar.hidden = false
  } else {
    errBar.hidden = true
  }
}

function renderAll() {
  renderTable(activeFrame?.state)
  renderFeed(activeFrame?.state)
  renderRail()
  renderFoot()
}

async function ensureFrame(mid, turn) {
  const key = `${mid}:${turn}`
  if (frameCache.has(key)) return frameCache.get(key)
  const data = await apiGet(`/api/games/mafia/frame?id=${mid}&turn=${turn}`)
  frameCache.set(key, data)
  if (frameCache.size > 160) frameCache.delete(frameCache.keys().next().value)
  return data
}

async function syncCalls(mid) {
  try {
    const res = await apiGet(`/api/games/mafia/calls?id=${mid}&after=${lastSeq}`)
    const rows = res.rows || []
    if (rows.length) {
      callRows.push(...rows)
      lastSeq = rows[rows.length - 1].seq
    }
  } catch (e) {
    // ignore transient call fetch error
  }
}

let lastMatchId = 0
async function poll() {
  try {
    const next = await apiGet('/api/games/mafia/status')
    const switched = next.id !== lastMatchId
    statusData = next
    if (switched) {
      lastMatchId = next.id
      frameCache.clear()
      callRows = []
      lastSeq = 0
      feedSig = ''
      followLive = true
      stopReplay()
    }
    const m = currentMatch()
    if (m) {
      if (followLive) viewTurn = m.latest
      activeFrame = await ensureFrame(m.id, Math.min(viewTurn, m.latest))
      await syncCalls(m.id)
      renderAll()
    }
  } catch (e) {
    // ignore transient poll error
  } finally {
    setTimeout(poll, statusData.busy || statusData.running ? 650 : 1800)
  }
}

function stopReplay() {
  if (replayTimer) {
    clearInterval(replayTimer)
    replayTimer = null
  }
}

function startReplay() {
  stopReplay()
  const m = currentMatch()
  if (!m || !m.latest) return
  if (viewTurn >= m.latest) viewTurn = 0
  followLive = false
  replayTimer = setInterval(async () => {
    const cur = currentMatch()
    if (!cur || viewTurn >= cur.latest) {
      stopReplay()
      renderFoot()
      return
    }
    viewTurn += 1
    activeFrame = await ensureFrame(cur.id, viewTurn)
    renderAll()
  }, Math.max(450, 1400 / localSpeed))
  renderFoot()
}

function openThoughtHistory(seat) {
  const modal = document.getElementById('thought-modal')
  document.getElementById('thought-title').textContent = `${seat} 号 · ${seatDisplayName(seat)} 思考记录`
  const rows = callRows.filter((r) => r.seat === seat).reverse()
  const body = document.getElementById('thought-body')
  if (!godView && activeFrame?.state?.phase !== 'done' && activeFrame?.state?.players?.[seat]?.alive) {
    body.innerHTML = '<div class="feed-empty">迷雾视角下暂隐藏存活玩家的私密思考，切换为「上帝视角」即可查看。</div>'
  } else if (!rows.length) {
    body.innerHTML = '<div class="feed-empty">暂无调用记录</div>'
  } else {
    body.innerHTML = rows
      .map(
        (r) => `
      <div class="feed-item" style="margin-bottom:8px">
        <div class="feed-meta">
          <strong>阶段 #${r.turn}</strong>
          <span>${Number(r.seconds || 0).toFixed(2)}s</span>
          ${r.failed ? `<span class="feed-tag">${escHtml(r.failed)}</span>` : ''}
        </div>
        <div class="feed-text">${escHtml(r.thought || '')}</div>
        <div class="pm-url" style="margin-top:4px">${escHtml(r.response || '')}</div>
      </div>`,
      )
      .join('')
  }
  modal.hidden = false
}

function renderNewModal() {
  const seats = SEATS_ALL.slice(0, draftCount)
  const models = statusData.models || {}
  const body = document.getElementById('new-body')
  body.innerHTML = `
    <div class="mf-new-top">
      <label>人数
        <select class="ar-select" id="nm-count">
          <option value="6" ${draftCount === 6 ? 'selected' : ''}>6 AI 经典局（2狼 预 女 2民）</option>
          <option value="8" ${draftCount === 8 ? 'selected' : ''}>8 AI 猎人局（2狼 预 女 猎 3民）</option>
        </select>
      </label>
      <label>种子
        <input class="ar-input" id="nm-seed" type="number" min="1" max="2147483647" value="${draftSeed}" style="width:110px" />
      </label>
    </div>
    <div class="mf-seat-list">
      ${seats
        .map((s) => {
          const k = draftSeats[s] || 'local'
          const label = k === 'local' ? '本地启发式' : shortModelName(models[k] || k)
          return `
          <div class="mf-seat-pick">
            <span style="display:inline-flex;align-items:center;gap:8px;font-weight:600">
              <span class="seat-dot" style="--seat:${SEAT_COLORS[s]}">${s}</span> ${s} 号席位
            </span>
            <button class="ar-btn mf-pick-btn" data-pick-seat="${s}">${escHtml(label)}</button>
          </div>`
        })
        .join('')}
    </div>`

  body.querySelector('#nm-count').onchange = (e) => {
    draftCount = Number(e.target.value)
    renderNewModal()
  }
  body.querySelector('#nm-seed').onchange = (e) => {
    draftSeed = Math.max(1, Number(e.target.value) || 4041)
  }
  body.querySelectorAll('[data-pick-seat]').forEach((btn) => {
    btn.onclick = () => {
      const seat = btn.dataset.pickSeat
      modelPicker.open({
        title: `选择 ${seat} 号席位模型`,
        current: draftSeats[seat] || 'local',
        models: statusData.models || {},
        profiles: statusData.profiles || {},
        onManage: () => providerModal.open(statusData.profiles),
        pick: (key) => {
          draftSeats[seat] = key
          renderNewModal()
        },
      })
    }
  })
}

const matchHistory = createMatchHistory({
  game: 'mafia',
  colors: SEAT_COLORS,
  status: () => statusData,
  act: async (body) => {
    await apiPost(body)
    if (body.action === 'replay') {
      const cur = currentMatch()
      if (body.target && cur?.id !== body.target) {
        await apiPost({ action: 'select', target: body.target })
      }
      viewTurn = 0
      followLive = false
      startReplay()
    }
    const next = await apiGet('/api/games/mafia/status')
    statusData = next
    lastMatchId = 0
    await pollNow()
  },
})

async function pollNow() {
  const next = await apiGet('/api/games/mafia/status')
  statusData = next
  const m = currentMatch()
  if (m) {
    if (m.id !== lastMatchId) {
      lastMatchId = m.id
      frameCache.clear()
      callRows = []
      lastSeq = 0
      feedSig = ''
      followLive = true
    }
    if (followLive) viewTurn = m.latest
    activeFrame = await ensureFrame(m.id, Math.min(viewTurn, m.latest))
    await syncCalls(m.id)
    renderAll()
  }
}

// Event bindings
btnGodview.onclick = () => {
  godView = !godView
  localStorage.setItem('arena.mafia.godview', godView ? '1' : '0')
  feedSig = ''
  updateGodviewBtn()
  renderAll()
}
document.getElementById('btn-rail').onclick = () => setRail(!shell.classList.contains('rail-collapsed'))
document.getElementById('btn-rail-close').onclick = () => setRail(true)
document.getElementById('btn-rail-tab').onclick = () => setRail(false)
document.getElementById('btn-providers').onclick = () => providerModal.open(statusData.profiles)
document.getElementById('btn-matches').onclick = () => matchHistory.open()
document.getElementById('btn-usage').onclick = () =>
  usageModal.open({
    match: currentMatch(),
    matches: statusData.matches || [],
    calls: callRows,
    models: statusData.models || {},
  })

document.getElementById('btn-new').onclick = () => {
  const m = currentMatch()
  draftCount = m?.config?.seats?.length === 8 ? 8 : 6
  draftSeed = Math.floor(Math.random() * 900000) + 1000
  draftSeats = {}
  const avail = Object.keys(statusData.models || {}).filter((k) => k.includes('|'))
  SEATS_ALL.forEach((s, i) => {
    draftSeats[s] = m?.config?.models?.[s] || (avail.length ? avail[i % avail.length] : 'local')
  })
  renderNewModal()
  document.getElementById('new-modal').hidden = false
}

document.getElementById('btn-start-match').onclick = async () => {
  const seats = SEATS_ALL.slice(0, draftCount)
  const models = {}
  seats.forEach((s) => {
    models[s] = draftSeats[s] || 'local'
  })
  await apiPost({ action: 'new', count: draftCount, seed: draftSeed, models, max_days: 8 })
  document.getElementById('new-modal').hidden = true
  followLive = true
  stopReplay()
  lastMatchId = 0
  await pollNow()
}

document.getElementById('btn-first').onclick = async () => {
  stopReplay()
  followLive = false
  viewTurn = 0
  const m = currentMatch()
  if (m) {
    activeFrame = await ensureFrame(m.id, 0)
    renderAll()
  }
}
document.getElementById('btn-prev').onclick = async () => {
  stopReplay()
  followLive = false
  viewTurn = Math.max(0, viewTurn - 1)
  const m = currentMatch()
  if (m) {
    activeFrame = await ensureFrame(m.id, viewTurn)
    renderAll()
  }
}
document.getElementById('btn-live').onclick = async () => {
  stopReplay()
  followLive = true
  const m = currentMatch()
  if (m) {
    viewTurn = m.latest
    activeFrame = await ensureFrame(m.id, viewTurn)
    renderAll()
  }
}
document.getElementById('btn-step').onclick = async () => {
  stopReplay()
  followLive = true
  await apiPost({ action: 'step' })
  await pollNow()
}
document.getElementById('btn-play').onclick = async () => {
  const m = currentMatch()
  if (!m) return
  if (m.result) {
    if (replayTimer) {
      stopReplay()
      renderFoot()
    } else {
      startReplay()
    }
    return
  }
  await apiPost({ action: statusData.running ? 'pause' : 'play' })
  await pollNow()
}
document.getElementById('scrub').oninput = async (e) => {
  stopReplay()
  const m = currentMatch()
  if (!m) return
  viewTurn = Number(e.target.value)
  followLive = viewTurn >= m.latest
  activeFrame = await ensureFrame(m.id, viewTurn)
  renderAll()
}
document.getElementById('btn-speed').onclick = async () => {
  const speeds = [0.5, 1, 2, 4]
  const cur = statusData.speed || localSpeed
  const next = speeds[(speeds.indexOf(cur) + 1) % speeds.length]
  localSpeed = next
  try {
    await apiPost({ action: 'speed', speed: next })
  } catch (e) {
    // spectator mode keeps local speed
  }
  if (replayTimer) startReplay()
  renderFoot()
}

document.addEventListener('click', (e) => {
  const closeId = e.target.closest('[data-close]')?.dataset?.close
  if (closeId) document.getElementById(closeId).hidden = true
  if (e.target.classList.contains('ar-modal')) e.target.hidden = true

  const actBtn = e.target.closest('[data-act]')
  if (!actBtn) return
  const { act, seat } = actBtn.dataset
  if (act === 'history') {
    openThoughtHistory(seat)
  } else if (act === 'switch') {
    modelPicker.open({
      title: `更换 ${seat} 号席位模型`,
      current: seatModelKey(seat),
      models: statusData.models || {},
      profiles: statusData.profiles || {},
      onManage: () => providerModal.open(statusData.profiles),
      pick: async (key) => {
        await apiPost({ action: 'seat_model', seat, model: key })
        await pollNow()
      },
    })
  }
})

poll()
