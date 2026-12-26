import { english, localPath, t } from './shared/locale.js'
import { escHtml, shortModelName } from '/shared/providers-modal.js'
import { matchModelBrand, brandSvg } from './logos.js'
import { createShowcase } from './hub-scenes.js'
import { mountGallery } from './hub-gallery.js'
import { replayLink } from './shared/replay.js'

const modelLogoSvg = (label) => brandSvg(matchModelBrand(label), 'model-logo')
const byId = (id) => document.getElementById(id)
const dock = byId('hub-dock')
const indicator = byId('selection')
const launch = byId('btn-launch')
const showcase = createShowcase(byId('hero-canvas'))
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
let summary = { catalog: [], models: {}, profiles: {}, live: {}, leaderboard: [] }
let activeIdx = 0
let failed = false

byId('login').addEventListener('models-updated', updateModelPill)

function updateModelPill() {
  const count = Object.keys(summary.models).filter((k) => k.includes('|')).length
  const pill = byId('model-count-pill')
  pill.hidden = summary.spectator
  pill.textContent = count ? `${count} 个云模型` : '本地模式'
  pill.classList.add('ready')
}

function renderDock() {
  summary.catalog.forEach((g, i) => {
    const tab = document.createElement('button')
    tab.className = 'dock-card'
    tab.dataset.game = g.id
    tab.title = g.genre
    if (g.status === 'soon') {
      tab.classList.add('soon')
      tab.setAttribute('aria-label', g.title + (english ? ', coming soon' : '，即将推出'))
      tab.innerHTML =
        '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="8" width="14" height="10" rx="2"/><path d="M6 8V6a4 4 0 0 1 8 0v2M10 12v2"/></svg>'
    }
    tab.append(g.title)
    tab.onclick = () => (i === activeIdx ? launchActive() : selectGame(i))
    dock.append(tab)
  })
}

function alignSelection(animate = false) {
  const tab = dock.querySelector('.active')
  if (!tab) return
  indicator.hidden = false
  indicator.style.transition = animate ? '' : 'none'
  indicator.style.width = tab.offsetWidth + 'px'
  indicator.style.transform = `translateX(${tab.offsetLeft}px)`
  dock.scrollTo({
    left: tab.offsetLeft + (tab.offsetWidth - dock.clientWidth) / 2,
    behavior: animate && !reduced.matches ? 'smooth' : 'instant',
  })
}

function selectGame(index, animate = true) {
  const len = summary.catalog.length
  if (!len) return
  activeIdx = (index + len) % len
  const g = summary.catalog[activeIdx]
  const rooms = byId('btn-rooms')
  const joined = summary.joinedRooms?.[g.id]
  rooms.hidden = !joined && (!summary.canCreateRooms || !summary.roomGames?.includes(g.id))
  const label = joined ? '返回对局' : '真人 VS AI'
  rooms.onclick = () => location.assign(localPath(g.route + (joined ? '?room=' + encodeURIComponent(joined) : '?play')))
  rooms.title = rooms.querySelector('span').textContent = label
  rooms.setAttribute('aria-label',label)
  const live = summary.live[g.id] || {}
  const locked = g.status !== 'live' || !g.route
  const archived = summary.spectator && !live.running && summary.recent?.find(m => m.game === g.id)
  const demo = g.id === 'bubble' && summary.spectator && !live.running && !live.latest && !archived
  const play = g.id === 'tycoon' && !live.running && !archived
  dock.querySelectorAll('.dock-card').forEach((el, i) => {
    el.classList.toggle('active', i === activeIdx)
    el.setAttribute('aria-pressed', String(i === activeIdx))
  })
  alignSelection(animate)
  byId('hero-title').textContent = g.title
  byId('tele-state').textContent = locked ? '即将推出' : demo ? '本地演示' : play ? '可试玩' : live.running ? '对战进行中'
    : archived ? (archived.id < 0 ? '真人局回放' : `最新完赛 #${archived.id}`) : summary.spectator ? '暂无比赛' : '已就绪'
  byId('tele-players').textContent = g.players
  byId('tele-matches').textContent = locked || demo ? '' : `${live.matches || 0} 场`
  byId('btn-hero-lb').hidden = false
  byId('btn-hero-lb').textContent = '查看战绩'
  launch.disabled = locked
  launch.querySelector('span').textContent = locked ? '敬请期待'
    : demo || play ? '进入游戏' : archived ? '观看回放' : live.running || summary.spectator ? '进入观战' : '进入游戏'
  launch.dataset.route = archived ? replayLink(g.id, archived.id) : g.route
  if (animate && !reduced.matches) {
    const details = byId('details')
    details.getAnimations().forEach((a) => a.cancel())
    details.animate(
      [
        { opacity: 0.35, transform: 'translateY(5px)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 285, easing: 'ease-out' },
    )
  }
  showcase.select(g.id)
}

function launchActive() {
  if (failed) return load()
  if (!launch.disabled && launch.dataset.route) location.href = launch.dataset.route
}

const LB_TABS = [
  { id: 'all', label: '总榜' },
  { id: 'starorbit', label: '星海博弈' },
  { id: 'tetris', label: '俄罗斯方块' },
  { id: 'tank', label: '钢铁防线' },
  { id: 'mafia', label: '暗影议会' },
  { id: 'bubble', label: '泡岛突围' },
  { id: 'tycoon', label: '海湾大富翁' },
  { id: 'junqi', label: '四国军棋' },
]
let activeLbTab = 'all'

function formatTokens(n) {
  const num = Number(n) || 0
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}k`
  if (num > 0) return String(num)
  return '—'
}

function lbRowsForTab(tab) {
  const rows = summary.leaderboard || []
  if (tab === 'all') return rows
  return rows
    .map((r) => {
      const wins = r.games_breakdown?.[tab] || 0
      const matches = r.matches_breakdown?.[tab] || 0
      const tokens = r.tokens_breakdown?.[tab] || 0
      return {
        ...r,
        wins,
        matches,
        tokens,
        win_rate: matches ? wins / matches : 0,
      }
    })
    .filter((r) => r.matches > 0)
    .sort(
      (a, b) =>
        b.wins - a.wins ||
        b.win_rate - a.win_rate ||
        b.matches - a.matches ||
        String(a.model_key).localeCompare(String(b.model_key)),
    )
}

function renderLeaderboard(tab = activeLbTab) {
  activeLbTab = tab
  const modal = document.getElementById('lb-modal')
  const titleEl = modal.querySelector('.ar-modal-head h3')
  const body = document.getElementById('lb-body')
  const activeMeta = LB_TABS.find((t) => t.id === tab) || LB_TABS[0]
  if (titleEl) {
    titleEl.textContent = tab === 'all' ? '总排行榜' : `${activeMeta.label} · 排行榜`
  }

  const tabsHtml = `
    <div class="lb-tabs" role="tablist" aria-label="切换排行榜">
      ${LB_TABS.map((t) => {
        const count = lbRowsForTab(t.id).length
        const isActive = t.id === tab
        return `<button type="button" class="lb-tab${isActive ? ' active' : ''}" role="tab" aria-selected="${isActive}" data-lb-tab="${t.id}">
          <span>${escHtml(t.label)}</span><span class="lb-tab-count">${count}</span>
        </button>`
      }).join('')}
    </div>`

  const rows = lbRowsForTab(tab)
  const isAll = tab === 'all'
  const tableHtml = !rows.length
    ? `<div style="text-align:center;padding:40px 0;color:var(--muted)">该榜单暂无已完结对局</div>`
    : `
      <table class="lb-table">
        <thead>
          <tr>
            <th style="width:54px">排名</th>
            <th>模型</th>
            <th style="width:68px">胜场</th>
            <th style="width:74px">总场次</th>
            <th style="width:150px">胜率</th>
            ${isAll ? '<th>分项目胜场</th>' : ''}
          </tr>
        </thead>
        <tbody>
          ${rows
            .map((r, i) => {
              const pct = Math.round((r.win_rate || 0) * 100)
              const b = r.games_breakdown || {}
              const tok = Number(r.tokens) || 0
              const tokHtml =
                tok > 0
                  ? `<span class="lb-tok" title="累计消耗 ${tok.toLocaleString('en-US')} tokens">${formatTokens(tok)} tok</span>`
                  : `<span class="lb-tok muted" title="暂无 token 用量记录">—</span>`
              return `
                <tr>
                  <td style="font-family:var(--mono);font-weight:800;color:${i === 0 ? '#fde68a' : i === 1 ? '#e2e8f0' : i === 2 ? '#fdba74' : 'var(--muted)'}">#${i + 1}</td>
                  <td>
                    <div class="lb-model-cell">
                      ${modelLogoSvg(r.label)}
                      <div class="lb-model-info">
                        <span>${escHtml(shortModelName(r.label))}</span>
                        ${tokHtml}
                      </div>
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
                  ${
                    isAll
                      ? `<td>
                    <span class="lb-pill">星海 ${b.starorbit || 0}</span>
                    <span class="lb-pill">方块 ${b.tetris || 0}</span>
                    <span class="lb-pill">坦克 ${b.tank || 0}</span>
                    <span class="lb-pill">狼人杀 ${b.mafia || 0}</span>
                    <span class="lb-pill">泡岛 ${b.bubble || 0}</span>
                    <span class="lb-pill">军棋 ${b.junqi || 0}</span>
                    <span class="lb-pill">海湾 ${b.tycoon || 0}</span>
                  </td>`
                      : ''
                  }
                </tr>`
            })
            .join('')}
        </tbody>
      </table>
    `

  body.innerHTML = tabsHtml + tableHtml
  body.querySelectorAll('[data-lb-tab]').forEach((btn) => {
    btn.onclick = () => renderLeaderboard(btn.dataset.lbTab)
  })
}

function openLeaderboard(tab = 'all') {
  renderLeaderboard(tab)
  document.getElementById('lb-modal').hidden = false
}

launch.onclick = launchActive
byId('btn-leaderboard').onclick = () => openLeaderboard('all')
byId('btn-hero-lb').onclick = () => {
  const g = summary.catalog[activeIdx]
  openLeaderboard(g?.status === 'live' ? g.id : 'all')
}
const leaderboard = byId('lb-modal')
leaderboard.onclick = (e) => {
  if (e.target === leaderboard || e.target.closest('[data-lb="close"]')) leaderboard.hidden = true
}
const stage = byId('hub-stage')
const gallery = byId('gallery')
let onScreen = true
function updateMotion() {
  showcase.pause(!onScreen || !!currentModal() || !!document.querySelector('dialog[open]'))
}
new IntersectionObserver(([entry]) => {
  onScreen = entry.isIntersecting
  updateMotion()
}).observe(byId('visual'))
let priorFocus
function currentModal() {
  return document.querySelector('.ar-modal:not([hidden])')
}
const modalObserver = new MutationObserver(() => {
  const modal = currentModal()
  gallery.inert = !!modal
  const directory = document.querySelector('.arena-directory')
  if (directory) directory.inert = !!modal
  if (modal) {
    priorFocus = document.activeElement
    stage.inert = true
    modal.querySelector('.ar-modal-close,button')?.focus()
  } else {
    stage.inert = false
    priorFocus?.focus()
  }
  updateMotion()
})
document.querySelectorAll('.ar-modal').forEach((el) => modalObserver.observe(el, { attributeFilter: ['hidden'] }))

window.addEventListener('keydown', (e) => {
  if (e.target.closest?.('.hub-search')) return
  if (document.querySelector('dialog[open]') || document.getElementById('arena-languages')?.getClientRects().length || gallery.contains(e.target)) return
  if (currentModal()) {
    if (e.key === 'Escape') {
      leaderboard.hidden = true
    }
    return
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    e.preventDefault()
    selectGame(activeIdx + (e.key === 'ArrowRight' ? 1 : -1))
    if (dock.contains(document.activeElement)) dock.querySelector('.active')?.focus({ preventScroll: true })
  } else if (e.key === 'Enter' && e.target === document.body) launchActive()
})
let touch
byId('visual').addEventListener(
  'touchstart',
  (e) => {
    touch = e.touches.length === 1 ? e.touches[0] : null
  },
  { passive: true },
)
byId('visual').addEventListener('touchend', (e) => {
  if (!touch) return
  const dx = e.changedTouches[0].clientX - touch.clientX
  const dy = e.changedTouches[0].clientY - touch.clientY
  if (Math.abs(dx) > Math.max(42, Math.abs(dy) * 1.5)) selectGame(activeIdx - Math.sign(dx))
  touch = null
})
new ResizeObserver(() => alignSelection()).observe(dock)

async function load() {
  launch.disabled = true
  try {
    const res = await fetch('/api/hub/summary', { cache: 'no-store' })
    if (!res.ok) throw Error()
    const data = await res.json()
    if (!data.catalog?.length) throw Error()
    // Reuse the leaderboard label when the running server has an older catalog.
    const blocks = data.catalog.find((game) => game.id === 'tetris')
    if (blocks) blocks.title = LB_TABS.find((tab) => tab.id === blocks.id).label
    for (const game of data.catalog) {
      game.title = t(game.title)
      game.genre = t(game.genre)
      game.players = t(game.players)
      if (game.route) game.route = localPath(game.route)
    }
    summary = data
  } catch {
    failed = true
    byId('hero-title').textContent = '竞技场加载失败'
    byId('model-count-pill').textContent = '未连接'
    launch.querySelector('span').textContent = '重新加载'
    launch.disabled = false
    return
  }
  failed = false
  updateModelPill()
  mountGallery(summary, updateMotion)
  if (location.search === '?login=junqi' && summary.can_login) {
    if (summary.canCreateRooms && !summary.account?.setup) return location.replace(localPath('/games/junqi'))
    byId('account').click()
  }
  for (const id of ['btn-leaderboard', 'btn-hero-lb']) byId(id).disabled = false
  const leader = summary.leaderboard[0]
  if (leader?.wins > 0) {
    byId('tele-leader-wrap').hidden = false
    byId('tele-leader').innerHTML =
      `${modelLogoSvg(leader.label)}<span>${escHtml(shortModelName(leader.label))}</span>`
  }
  renderDock()
  const requestedGame = new URLSearchParams(location.hash.slice(1)).get('game')
  selectGame(Math.max(0, summary.catalog.findIndex(g => g.id === requestedGame)), false)
}

load()
window.addEventListener('pageshow', event => {
  if (event.persisted) location.reload()
})
