import { english, localPath, t } from './shared/locale.js'
import { escHtml, shortModelName } from '/shared/providers-modal.js'
import { matchModelBrand, brandSvg } from './logos.js'
import { createShowcase } from './hub-scenes.js'
import { mountGallery } from './hub-gallery.js'
import { publicSnapshot } from './hub-snapshot.js'
import { LB_TABS, loadSummary, mountNavigation, openLeaderboard } from './shared/navigation.js'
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
    tab.onpointerenter = tab.onfocus = () => showcase.preload(g.id)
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
  const live = summary.live[g.id] || {}
  const locked = g.status !== 'live' || !g.route
  const archived = summary.spectator && !live.running && summary.recent?.find(m => m.game === g.id)
  const demo = ['bubble', 'tiandao'].includes(g.id) && summary.spectator && !live.running && !live.latest && !archived
  const play = g.id === 'tycoon' && !live.running && !archived
  const unavailable = summary.spectator && g.id === 'strike'
  dock.querySelectorAll('.dock-card').forEach((el, i) => {
    el.classList.toggle('active', i === activeIdx)
    el.setAttribute('aria-pressed', String(i === activeIdx))
  })
  alignSelection(animate)
  byId('hero-title').textContent = g.title
  byId('hero-title').removeAttribute('aria-busy')
  byId('tele-state').textContent = locked ? '即将推出' : demo ? '本地演示' : play ? '可试玩' : live.running ? '对战进行中'
    : archived ? (archived.id < 0 ? '真人局回放' : `最新完赛 #${archived.id}`) : summary.spectator ? '暂无比赛' : '已就绪'
  byId('tele-players').textContent = g.players
  byId('tele-matches').textContent = locked || unavailable || demo ? '' : g.id === 'strike' ? '本机实时' : `${live.matches || 0} 场`
  byId('btn-hero-lb').hidden = unavailable
  byId('btn-hero-lb').textContent = g.id === 'strike' ? '本机回放' : '查看战绩'
  launch.disabled = locked || unavailable
  launch.querySelector('span').textContent = locked ? '敬请期待' : unavailable ? '暂无回放'
    : demo || play ? '进入游戏' : archived ? '观看回放' : live.running || summary.spectator ? '进入观战' : '进入游戏'
  launch.dataset.route = archived ? replayLink(g.id, archived.id) : g.route
  if (summary.preview && !locked && !unavailable) {
    byId('tele-state').textContent = ''
    byId('tele-matches').textContent = live.matches == null ? '' : `${live.matches} 场`
    launch.querySelector('span').textContent = t('进入游戏')
    launch.dataset.route = g.route
  }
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

launch.onclick = launchActive
byId('btn-hero-lb').onclick = () => {
  const g = summary.catalog[activeIdx]
  if (g?.id === 'strike') {
    location.href = g.route + '?replays'
    return
  }
  openLeaderboard(g?.status === 'live' ? g.id : 'all')
}
const gallery = byId('gallery')
let onScreen = true
function updateMotion() {
  showcase.pause(!onScreen || !byId('lb-modal').hidden || !!document.querySelector('dialog[open]'))
}
new IntersectionObserver(([entry]) => {
  onScreen = entry.isIntersecting
  updateMotion()
}).observe(byId('visual'))
window.addEventListener('keydown', (e) => {
  if (e.target.closest?.('.hub-search')) return
  if (document.querySelector('dialog[open]') || document.getElementById('arena-languages')?.getClientRects().length || gallery.contains(e.target)) return
  if (!byId('lb-modal').hidden) return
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

const requestedGame = new URLSearchParams(location.hash.slice(1)).get('game')
const initial = byId('arena-public')
const snapshotKey = 'arena.hub.public.v1'

function readSnapshot() {
  const now = Date.now()
  try {
    const data = JSON.parse(localStorage.getItem(snapshotKey) || 'null')
    if (Number.isFinite(data?.at) && data.at > now - 86400000 && data.at <= now + 60000)
      return publicSnapshot(data, data.at)
  } catch { /* Storage may be unavailable or contain an older schema. */ }
}

function showLeader() {
  const leader = summary.leaderboard[0]
  byId('tele-leader-wrap').hidden = !(leader?.wins > 0)
  byId('tele-leader').innerHTML = leader?.wins > 0
    ? `${modelLogoSvg(leader.label)}<span>${escHtml(shortModelName(leader.label))}</span>` : ''
}
function localize(catalog) {
  for (const game of catalog) {
    game.title = t(game.title)
    game.genre = t(game.genre)
    game.players = t(game.players)
    if (game.route) game.route = localPath(game.route)
  }
}
function activate(game) {
  if (dock.querySelectorAll('.dock-card').length !== summary.catalog.length ||
      summary.catalog.some((g,i) => dock.children[i + 1]?.dataset.game !== g.id)) {
    dock.replaceChildren(indicator)
    renderDock()
  }
  selectGame(Math.max(0, summary.catalog.findIndex(g => g.id === game)), false)
}
async function load() {
  byId('account').setAttribute('aria-busy', 'true')
  if (failed) {
    dock.hidden = false
    byId('tele-state').textContent = ''
    byId('visual').setAttribute('aria-busy', 'true')
    byId('hero-title').setAttribute('aria-busy', 'true')
    byId('highlights').hidden = false
    byId('highlights').setAttribute('aria-busy', 'true')
  }
  if (!summary.preview) launch.disabled = true
  try {
    const data = await loadSummary()
    if (!data.catalog?.length) throw Error()
    // Reuse the leaderboard label when the running server has an older catalog.
    const blocks = data.catalog.find((game) => game.id === 'tetris')
    if (blocks) blocks.title = LB_TABS.find((tab) => tab.id === blocks.id).label
    // The real-time client is playable even on servers predating the coach endpoint.
    if (!data.catalog.some(g => g.id === 'strike')) {
      data.catalog.splice(data.catalog.findIndex(g => g.id === 'chess'), 0, {
        id: 'strike', title: '巅峰格斗', genre: '街机格斗 · 单挑与三人接力',
        status: 'live', route: '/games/strike/index.html', players: '1v1 · 3v3',
      })
    }
    localize(data.catalog)
    const selected = summary.catalog[activeIdx]?.id || requestedGame
    summary = data
    activate(selected)
  } catch {
    byId('account').removeAttribute('aria-busy')
    if (summary.preview) {
      byId('tele-state').textContent = t('未连接')
      if (!summary.recent) {
        byId('recent').removeAttribute('aria-busy')
        byId('recent').innerHTML = `<p><a href="">${t('未连接')} · ${t('重新加载')}</a></p>`
      }
      setTimeout(load, 5000)
      return
    }
    failed = true
    dock.hidden = true
    byId('tele-state').textContent = t('未连接')
    byId('visual').removeAttribute('aria-busy')
    byId('hero-title').removeAttribute('aria-busy')
    byId('highlights').removeAttribute('aria-busy')
    byId('highlights').hidden = true
    byId('hero-title').textContent = '竞技场加载失败'
    byId('model-count-pill').textContent = '未连接'
    launch.querySelector('span').textContent = '重新加载'
    launch.disabled = false
    return
  }
  failed = false
  showLeader()
  mountNavigation(summary, updateMotion)
  mountGallery(summary)
  try {
    localStorage.setItem(snapshotKey, JSON.stringify(publicSnapshot(summary)))
  } catch { /* A blocked/full store must not prevent sign-in. */ }
  if (['?login=junqi', '?login=rooms'].includes(location.search) && summary.can_login) {
    if (summary.canCreateRooms && !summary.account?.setup) {
      if (location.search === '?login=junqi') return location.replace(localPath('/games/junqi'))
      const game = new URLSearchParams(location.hash.slice(1)).get('game')
      return location.replace(localPath(summary.roomGames?.includes(game) ? '/games/' + game + '?play' : '/rooms'))
    }
    byId('account').click()
  }
  byId('btn-hero-lb').disabled = false
}

// Never derive permissions, live game state or launch URLs from a snapshot.
load()
if (initial) {
  const { catalog, films, recent } = JSON.parse(initial.textContent)
  localize(catalog)
  Object.assign(summary, readSnapshot(), { catalog, films, spectator: true, preview: true })
  // The server embeds only the first page. Keep cached filters and pagination
  // when its public match IDs are still current.
  if (recent && !recent.every((m, i) => {
    const cached = summary.recent?.[i]
    return cached?.game === m.game && cached.id === m.id && cached.created === m.created
  })) summary.recent = recent
  activate(requestedGame)
  showLeader()
  mountGallery(summary)
}
