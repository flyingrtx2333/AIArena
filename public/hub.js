import { createProvidersModal, escHtml, modelLogoSvg, shortModelName } from '/shared/providers-modal.js'

const stage = document.getElementById('hub-stage')
const heroEl = document.getElementById('hub-hero')
const canvas = document.getElementById('hero-canvas')
const ctx = canvas.getContext('2d')

let summary = { catalog: [], models: {}, profiles: {}, live: {}, leaderboard: [] }
let activeIdx = 0
let animTime = 0

// Preload StarOrbit deep space backdrop
const deepImg = new Image()
deepImg.src = '/deep.png'

const providerModal = createProvidersModal({
  onUpdate: (models, profiles) => {
    summary.models = models
    summary.profiles = profiles
    updateModelPill()
  },
})

function hexToRgb(hex) {
  const clean = (hex || '#38bdf8').replace('#', '')
  const n = parseInt(clean, 16)
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`
}

function updateModelPill() {
  const cloudCount = Object.keys(summary.models || {}).filter((k) => k.includes('|')).length
  const pill = document.getElementById('model-count-pill')
  pill.textContent = cloudCount ? `已接入 ${cloudCount} 个云模型` : '本地启发式模式'
}

function renderDock() {
  const dock = document.getElementById('hub-dock')
  dock.innerHTML = summary.catalog
    .map((g, i) => {
      const active = i === activeIdx
      const badgeCls = g.badge === 'LIVE' ? 'live' : g.badge === 'NEW' ? 'new' : ''
      const artStyle = g.cover ? `background-image:url('${escHtml(g.cover)}')` : ''
      return `
        <button class="dock-card ${active ? 'active' : ''} ${g.status === 'soon' ? 'soon' : ''}"
                style="--card-accent:${escHtml(g.accent)}"
                data-idx="${i}"
                data-game="${escHtml(g.id)}">
          <div class="dock-art art-${escHtml(g.id)}" style="${artStyle}"></div>
          <div class="dock-shade"></div>
          <span class="dock-badge ${badgeCls}">${escHtml(g.badge)}</span>
          <div class="dock-content">
            <strong>${escHtml(g.title)}</strong>
            <span>${escHtml(g.en_title)}</span>
          </div>
        </button>`
    })
    .join('')
}

function applyHero(animate = true) {
  const g = summary.catalog[activeIdx]
  if (!g) return
  stage.style.setProperty('--accent', g.accent)
  stage.style.setProperty('--accent-rgb', hexToRgb(g.accent))

  const updateText = () => {
    document.getElementById('hero-badge').textContent = `${g.badge} · ${g.genre}`
    document.getElementById('hero-title').textContent = g.title
    document.getElementById('hero-en').textContent = g.en_title
    document.getElementById('hero-desc').textContent = g.desc

    const live = (summary.live || {})[g.id] || {}
    document.getElementById('tele-state').textContent =
      g.status === 'soon' ? '即将推出' : live.running ? '对战进行中' : '就绪待命'
    document.getElementById('tele-matches').textContent =
      g.status === 'soon' ? '—' : `${live.matches || 0} 场`
    document.getElementById('tele-players').textContent = g.players || '—'

    const leader = (summary.leaderboard || [])[0]
    const leaderWrap = document.getElementById('tele-leader-wrap')
    if (leader && leader.wins > 0) {
      leaderWrap.hidden = false
      document.getElementById('tele-leader').innerHTML = `${modelLogoSvg(leader.label)} ${escHtml(shortModelName(leader.label))}`
    } else {
      leaderWrap.hidden = true
    }

    const launchBtn = document.getElementById('btn-launch')
    if (g.status === 'live' && g.route) {
      launchBtn.disabled = false
      launchBtn.textContent = live.running ? '观战进行中 →' : '进入游戏 →'
    } else {
      launchBtn.disabled = true
      launchBtn.textContent = '敬请期待'
    }
  }

  if (animate) {
    heroEl.classList.add('switching')
    setTimeout(() => {
      updateText()
      heroEl.classList.remove('switching')
    }, 120)
  } else {
    updateText()
  }

  document.querySelectorAll('.dock-card').forEach((el, i) => {
    el.classList.toggle('active', i === activeIdx)
  })
}

function selectGame(idx) {
  const len = summary.catalog.length
  if (!len) return
  activeIdx = (idx + len) % len
  applyHero(true)
}

function launchActive() {
  const g = summary.catalog[activeIdx]
  if (g && g.status === 'live' && g.route) {
    location.href = g.route
  }
}

function openLeaderboard() {
  const modal = document.getElementById('lb-modal')
  const body = document.getElementById('lb-body')
  const rows = summary.leaderboard || []
  if (!rows.length) {
    body.innerHTML = `<div style="text-align:center;padding:40px 0;color:var(--muted)">暂无已完结对局记录。进入星海、方块或坦克开启首场 AI 混战吧！</div>`
  } else {
    body.innerHTML = `
      <table class="lb-table">
        <thead>
          <tr>
            <th style="width:54px">排名</th>
            <th>模型</th>
            <th style="width:74px">胜场</th>
            <th style="width:74px">总场次</th>
            <th style="width:150px">胜率</th>
            <th>分项目胜场</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map((r, i) => {
              const pct = Math.round((r.win_rate || 0) * 100)
              const b = r.games_breakdown || {}
              return `
                <tr>
                  <td style="font-family:var(--mono);font-weight:800;color:${i === 0 ? '#fde68a' : i === 1 ? '#e2e8f0' : i === 2 ? '#fdba74' : 'var(--muted)'}">#${i + 1}</td>
                  <td>
                    <div class="lb-model-cell">
                      ${modelLogoSvg(r.label)}
                      <span>${escHtml(shortModelName(r.label))}</span>
                    </div>
                  </td>
                  <td style="font-family:var(--mono);font-weight:700;color:#6ee7b7">${r.wins}</td>
                  <td style="font-family:var(--mono);color:var(--muted)">${r.matches}</td>
                  <td>
                    <div class="lb-bar-wrap">
                      <div class="lb-bar"><i style="width:${pct}%"></i></div>
                      <span style="font-family:var(--mono);font-size:11px">${pct}%</span>
                    </div>
                  </td>
                  <td>
                    <span class="lb-pill">星海 ${b.starorbit || 0}</span>
                    <span class="lb-pill">方块 ${b.tetris || 0}</span>
                    <span class="lb-pill">坦克 ${b.tank || 0}</span>
                  </td>
                </tr>`
            })
            .join('')}
        </tbody>
      </table>
    `
  }
  modal.hidden = false
}

// ---------- Bespoke 60fps Procedural Hero Canvas ----------
const stars = Array.from({ length: 140 }, () => ({
  x: Math.random(),
  y: Math.random(),
  r: 0.6 + Math.random() * 1.8,
  s: 0.008 + Math.random() * 0.025,
}))

const tetPieces = [
  { shape: [[0,0],[1,0],[2,0],[3,0]], c: '#38bdf8' },
  { shape: [[0,0],[1,0],[0,1],[1,1]], c: '#facc15' },
  { shape: [[1,0],[0,1],[1,1],[2,1]], c: '#a855f7' },
  { shape: [[0,0],[1,0],[1,1],[2,1]], c: '#f43f5e' },
  { shape: [[1,0],[2,0],[0,1],[1,1]], c: '#10b981' },
  { shape: [[0,0],[0,1],[1,1],[2,1]], c: '#f59e0b' },
]
const falling = Array.from({ length: 18 }, (_, i) => ({
  x: 0.42 + (i * 0.067) % 0.56,
  y: Math.random(),
  spd: 0.03 + Math.random() * 0.045,
  size: 18 + (i % 3) * 10,
  p: tetPieces[i % tetPieces.length],
  alpha: 0.25 + Math.random() * 0.35,
}))

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  canvas.width = Math.floor(window.innerWidth * dpr)
  canvas.height = Math.floor(window.innerHeight * dpr)
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
}

function drawStarOrbit(w, h, t) {
  if (deepImg.complete && deepImg.naturalWidth) {
    const scale = Math.max(w / deepImg.naturalWidth, h / deepImg.naturalHeight) * 1.06
    const iw = deepImg.naturalWidth * scale
    const ih = deepImg.naturalHeight * scale
    const dx = (w - iw) / 2 + Math.sin(t * 0.12) * 18
    const dy = (h - ih) / 2 + Math.cos(t * 0.09) * 10
    ctx.drawImage(deepImg, dx, dy, iw, ih)
  } else {
    ctx.fillStyle = '#050814'
    ctx.fillRect(0, 0, w, h)
  }
  // Orbital rings on right side
  const cx = w * 0.72
  const cy = h * 0.44
  ctx.save()
  ctx.translate(cx, cy)
  for (let i = 1; i <= 3; i++) {
    ctx.beginPath()
    ctx.ellipse(0, 0, i * 110, i * 44, -0.18, 0, Math.PI * 2)
    ctx.strokeStyle = `rgba(56, 189, 248, ${0.22 - i * 0.04})`
    ctx.lineWidth = 1.2
    ctx.stroke()
    const ang = t * (0.35 / i) + i * 2
    const px = Math.cos(ang) * i * 110
    const py = Math.sin(ang) * i * 44
    ctx.beginPath()
    ctx.arc(px, py, 3.5, 0, Math.PI * 2)
    ctx.fillStyle = '#7dd3fc'
    ctx.fill()
  }
  ctx.restore()
  for (const s of stars) {
    const x = ((s.x + t * s.s * 0.12) % 1) * w
    const y = s.y * h
    ctx.fillStyle = `rgba(224,242,254,${0.35 + Math.sin(t * 2 + s.x * 12) * 0.2})`
    ctx.beginPath()
    ctx.arc(x, y, s.r, 0, Math.PI * 2)
    ctx.fill()
  }
}

function drawTetris(w, h, t) {
  ctx.fillStyle = '#090714'
  ctx.fillRect(0, 0, w, h)
  // Neon perspective grid
  ctx.strokeStyle = 'rgba(168, 85, 247, 0.14)'
  ctx.lineWidth = 1
  const step = 44
  for (let x = 0; x < w; x += step) {
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, h)
    ctx.stroke()
  }
  for (let y = (t * 24) % step; y < h; y += step) {
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(w, y)
    ctx.stroke()
  }
  for (const f of falling) {
    const py = ((f.y + t * f.spd) % 1.25 - 0.15) * h
    const px = f.x * w
    ctx.save()
    ctx.globalAlpha = f.alpha
    ctx.fillStyle = f.p.c
    ctx.shadowColor = f.p.c
    ctx.shadowBlur = 18
    for (const [cx, cy] of f.p.shape) {
      ctx.fillRect(px + cx * f.size, py + cy * f.size, f.size - 2, f.size - 2)
    }
    ctx.restore()
  }
}

function drawTank(w, h, t) {
  ctx.fillStyle = '#0e0b07'
  ctx.fillRect(0, 0, w, h)
  const step = 52
  ctx.strokeStyle = 'rgba(245, 158, 11, 0.1)'
  ctx.lineWidth = 1
  for (let x = 0; x < w; x += step) {
    ctx.beginPath()
    ctx.moveTo(x, 0)
    ctx.lineTo(x, h)
    ctx.stroke()
  }
  for (let y = 0; y < h; y += step) {
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(w, y)
    ctx.stroke()
  }
  // Tactical radar sweep
  const cx = w * 0.72
  const cy = h * 0.44
  const maxR = Math.min(w, h) * 0.36
  ctx.save()
  ctx.translate(cx, cy)
  for (let r = maxR * 0.33; r <= maxR; r += maxR * 0.33) {
    ctx.beginPath()
    ctx.arc(0, 0, r, 0, Math.PI * 2)
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.22)'
    ctx.lineWidth = 1.2
    ctx.stroke()
  }
  const ang = t * 0.85
  const grad = ctx.createRadialGradient(0, 0, 8, 0, 0, maxR)
  grad.addColorStop(0, 'rgba(245, 158, 11, 0.28)')
  grad.addColorStop(1, 'rgba(245, 158, 11, 0)')
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.arc(0, 0, maxR, ang - 0.55, ang)
  ctx.closePath()
  ctx.fillStyle = grad
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.lineTo(Math.cos(ang) * maxR, Math.sin(ang) * maxR)
  ctx.strokeStyle = 'rgba(253, 224, 71, 0.7)'
  ctx.lineWidth = 2
  ctx.stroke()
  // Target blips
  for (let i = 0; i < 4; i++) {
    const ba = i * 1.55 + 0.4
    const br = maxR * (0.42 + (i % 2) * 0.28)
    ctx.fillStyle = ['#38bdf8', '#f43f5e', '#a855f7', '#10b981'][i]
    ctx.beginPath()
    ctx.arc(Math.cos(ba) * br, Math.sin(ba) * br, 5 + Math.sin(t * 4 + i) * 1.5, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}

function drawGeneric(w, h, t, accent) {
  ctx.fillStyle = '#07090f'
  ctx.fillRect(0, 0, w, h)
  const cx = w * 0.72
  const cy = h * 0.44
  const grad = ctx.createRadialGradient(cx, cy, 20, cx, cy, Math.max(w, h) * 0.45)
  grad.addColorStop(0, `rgba(${hexToRgb(accent)}, 0.28)`)
  grad.addColorStop(1, 'rgba(7,9,15,0)')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, w, h)
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate(t * 0.08)
  ctx.strokeStyle = `rgba(${hexToRgb(accent)}, 0.2)`
  ctx.lineWidth = 1.5
  for (let i = 0; i < 3; i++) {
    ctx.strokeRect(-90 - i * 40, -90 - i * 40, (90 + i * 40) * 2, (90 + i * 40) * 2)
  }
  ctx.restore()
}

function frame(now) {
  animTime = now * 0.001
  const w = window.innerWidth
  const h = window.innerHeight
  const g = summary.catalog[activeIdx] || { id: 'starorbit', accent: '#38bdf8' }
  if (g.id === 'starorbit') drawStarOrbit(w, h, animTime)
  else if (g.id === 'tetris') drawTetris(w, h, animTime)
  else if (g.id === 'tank') drawTank(w, h, animTime)
  else drawGeneric(w, h, animTime, g.accent)
  requestAnimationFrame(frame)
}

// ---------- Events ----------
document.getElementById('hub-dock').addEventListener('click', (e) => {
  const card = e.target.closest('.dock-card')
  if (!card) return
  const idx = Number(card.dataset.idx)
  if (idx === activeIdx) launchActive()
  else selectGame(idx)
})

document.getElementById('hub-dock').addEventListener('dblclick', (e) => {
  if (e.target.closest('.dock-card')) launchActive()
})

document.getElementById('btn-launch').onclick = launchActive
document.getElementById('btn-leaderboard').onclick = openLeaderboard
document.getElementById('btn-hero-lb').onclick = openLeaderboard
document.getElementById('btn-providers').onclick = () => providerModal.open(summary.profiles)

document.getElementById('lb-modal').addEventListener('click', (e) => {
  if (e.target.id === 'lb-modal' || e.target.closest('[data-lb="close"]')) {
    document.getElementById('lb-modal').hidden = true
  }
})

window.addEventListener('keydown', (e) => {
  const anyModal = !document.getElementById('lb-modal').hidden || !document.getElementById('shared-providers-modal')?.hidden
  if (anyModal) {
    if (e.key === 'Escape') {
      document.getElementById('lb-modal').hidden = true
      providerModal.close()
    }
    return
  }
  if (e.key === 'ArrowRight') selectGame(activeIdx + 1)
  else if (e.key === 'ArrowLeft') selectGame(activeIdx - 1)
  else if (e.key === 'Enter') launchActive()
})

window.addEventListener('resize', resize)
resize()
requestAnimationFrame(frame)

async function load() {
  try {
    const res = await fetch('/api/hub/summary', { cache: 'no-store' })
    summary = await res.json()
    providerModal.setProfiles(summary.profiles)
    updateModelPill()
    renderDock()
    applyHero(false)
    if (summary.spectator) {
      document.getElementById('btn-providers').hidden = true
    }
  } catch (err) {
    document.getElementById('hero-desc').textContent = '无法加载竞技场数据，请检查本地服务。'
  }
}

load()
