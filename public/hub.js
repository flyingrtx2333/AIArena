import { english, localPath, t } from './shared/locale.js'
import { escHtml, shortModelName } from '/shared/model-text.js'
import { matchModelBrand, brandSvg } from './logos.js'
import { createShowcase } from './hub-scenes.js'
import { mountGallery } from './hub-gallery.js'
import { gameLeaders } from './shared/standings.js'
import { publicSnapshot } from './hub-snapshot.js'
import { loadSummary, mountNavigation, openLeaderboard, revealCovers } from './shared/navigation.js'
import { replayLink } from './shared/replay.js'
import categories from './shared/game-categories.json' with { type: 'json' }

const modelLogoSvg = (label) => brandSvg(matchModelBrand(label), 'model-logo')
const byId = (id) => document.getElementById(id)
const dock = byId('hub-dock')
const indicator = byId('selection')
const launch = byId('btn-launch')
const showcase = createShowcase(byId('hero-canvas'))
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
let summary = { catalog: [], models: {}, profiles: {}, live: {}, leaders: {} }
let activeIdx = 0
let failed = false

const tabs = [...dock.querySelectorAll('.dock-card')]
const directory = byId('all-games')
revealCovers(directory)

// Filter the original links in place. Permissions, live badges and focus stay
// on the same elements when the full summary arrives after the public preview.
const search = byId('game-search')
const categoryButtons = [...directory.querySelectorAll('#game-categories button')]
const empty = byId('game-empty')
const normalize = text => text.normalize('NFKC').toLowerCase().replace(/[\s_-]+/g, '')
let category = ''
let games = []

function filterGames() {
  const query = normalize(search.value)
  for (const button of categoryButtons) button.setAttribute('aria-pressed', String(button.value === category))
  let count = 0
  for (const { card, terms, groups } of games) {
    card.hidden = (category && !groups.includes(category)) || !terms.some(term => term.includes(query))
    if (!card.hidden) count++
  }
  empty.hidden = count > 0
}

function indexGames(catalog, roomGames) {
  const byGame = new Map(catalog.map(game => [game.id, game]))
  games = [...directory.querySelectorAll('[data-game]')].map(card => {
    const id = card.dataset.game
    const { title, en_title, genre, players } = byGame.get(id) || {}
    const groups = Object.keys(categories).filter(key => categories[key].includes(id))
    if (roomGames ? roomGames.includes(id) : players?.includes('真人')) groups.push('rooms')
    const terms = [id, title, t(title), en_title, genre, t(genre)]
    for (const button of categoryButtons) {
      if (groups.includes(button.value)) terms.push(button.textContent)
    }
    return { card, groups, terms: terms.filter(Boolean).map(normalize) }
  })
  filterGames()
}

search.oninput = filterGames
for (const button of categoryButtons) button.onclick = () => {
  category = button.value
  filterGames()
}
empty.querySelector('button').onclick = () => {
  category = search.value = ''
  filterGames()
  search.focus()
}

let featured = []
tabs.forEach((tab, i) => {
  tab.onpointerenter = tab.onfocus = () => showcase.preload(tab.dataset.game)
  tab.onclick = () => (i === activeIdx ? launchActive() : selectGame(i))
})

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
  const len = featured.length
  if (!len) return
  activeIdx = (index + len) % len
  const g = featured[activeIdx]
  if (!g) return
  const live = summary.live[g.id] || {}
  const locked = g.status !== 'live' || !g.route
  const archived = summary.spectator && !live.running && summary.recent?.find(m => m.game === g.id)
  tabs.forEach((el, i) => {
    el.classList.toggle('active', i === activeIdx)
    el.setAttribute('aria-pressed', String(i === activeIdx))
  })
  alignSelection(animate)
  byId('hero-title').textContent = g.title
  byId('hero-title').removeAttribute('aria-busy')
  byId('tele-state').textContent = locked ? t('敬请期待') : live.running ? '对战进行中'
    : archived ? (archived.id < 0 ? '真人局回放' : `最新完赛 #${archived.id}`) : summary.spectator ? '暂无比赛' : '已就绪'
  const [players, mode] = g.players.split(' · ')
  showLeader(locked ? null : summary.leaders[g.id])
  byId('tele-players').textContent = players.replaceAll(' / ', '/')
  byId('tele-mode').textContent = mode || ''
  byId('tele-matches').textContent = locked ? '' : `${live.matches || 0} 场`
  launch.disabled = locked
  launch.querySelector('span').textContent = locked ? '敬请期待' : archived ? '观看回放'
    : live.running || summary.spectator ? '进入观战' : '进入游戏'
  launch.dataset.route = archived ? replayLink(g.id, archived.id) : g.route
  if (summary.preview && !locked) {
    byId('tele-state').textContent = summary.starting ? (english ? 'Loading games…' : '游戏启动中…') : ''
    if (summary.starting) launch.disabled = true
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
  const g = featured[activeIdx]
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
  if (document.querySelector('dialog[open]') || document.getElementById('arena-languages')?.getClientRects().length || gallery.contains(e.target) || directory.contains(e.target)) return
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
const initial = JSON.parse(byId('arena-public')?.textContent || 'null')
const snapshotKey = 'arena.hub.public.v1'

function readSnapshot() {
  const now = Date.now()
  try {
    const data = JSON.parse(localStorage.getItem(snapshotKey) || 'null')
    if (Number.isFinite(data?.at) && data.at > now - 86400000 && data.at <= now + 60000)
      return publicSnapshot(data, data.at)
  } catch { /* Storage may be unavailable or contain an older schema. */ }
}

function showLeader(label) {
  byId('tele-leader-wrap').hidden = !label
  byId('tele-leader').innerHTML = label
    ? `${modelLogoSvg(label)}<span>${escHtml(shortModelName(label))}</span>` : ''
}

function updateCard(card, game, leader) {
  const art = card.querySelector('.game-art')
  let count = art.querySelector('.game-players')
  if (!count) {
    count = document.createElement('span')
    count.className = 'game-players'
    art.append(count)
  }
  const players = game.id === 'strike' ? game.players : game.players.split(' · ')[0]
  count.textContent = players.replaceAll(' / ', '/')
  count.title = game.players
  card.querySelector('.game-leader')?.remove()
  if (!leader) return
  const badge = document.createElement('span')
  badge.className = 'game-leader'
  const name = shortModelName(leader)
  badge.title = `${t('榜首')} ${name}`
  badge.innerHTML = `<svg viewBox="0 0 24 24" role="img" aria-label="${t('榜首')}"><path d="M3 6l5 5 4-8 4 8 5-5-2 11H5zM6 21h12"/></svg><bdi>${escHtml(name)}</bdi>`
  card.append(badge)
}

function prepareCatalog(catalog, roomGames) {
  indexGames(catalog, roomGames)
  for (const game of catalog) {
    game.title = t(game.title)
    game.genre = t(game.genre)
    game.players = t(game.players)
    if (game.route) game.route = localPath(game.route)
  }
}
function activate(game) {
  // The dock is curated. Gallery filters and navigation still use the complete catalog.
  featured = tabs.map(tab => summary.catalog.find(g => g.id === tab.dataset.game))
  tabs.forEach((tab, i) => {
    tab.disabled = !featured[i]
    if (featured[i]) tab.title = featured[i].genre
  })
  const index = featured.findIndex(g => g?.id === game)
  selectGame(Math.max(0, index), false)
  // Old #game links can point outside the featured games.
  if (index < 0 && game && !location.search) {
    const card = [...directory.querySelectorAll('[data-game]')].find(el => el.dataset.game === game)
    card?.focus()
  }
  for (const { card } of games) {
    const id = card.dataset.game
    const game = summary.catalog.find(g => g.id === id)
    if (!game || game.status !== 'live' || !game.route) {
      card.removeAttribute('href')
      card.setAttribute('aria-disabled', 'true')
      card.querySelectorAll('small, .game-leader, .game-players').forEach(el => el.remove())
      const badge = document.createElement('small')
      badge.textContent = t('敬请期待')
      card.querySelector('.game-art').append(badge)
      continue
    }
    if (!summary.preview && !card.hasAttribute('href')) {
      card.href = game.route
      card.removeAttribute('aria-disabled')
      card.querySelector('small')?.remove()
    }
    updateCard(card, game, summary.leaders[id])
    if (summary.preview) continue
    if (summary.live[id]?.running) {
      const badge = document.createElement('small')
      badge.className = 'live'
      badge.textContent = t('直播中')
      card.querySelector('.game-art').append(badge)
    }
  }
}
async function load(guest) {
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
    const data = guest ? { ...guest, spectator: true, models: {}, profiles: {} } : await loadSummary()
    if (!data.catalog?.length) throw Error()
    if (data.starting) {
      // Keep the public directory and current selection. Do not persist a
      // partial response or mount account controls before authentication.
      summary.starting = true
      selectGame(activeIdx)
      setTimeout(load, 1200)
      return
    }
    prepareCatalog(data.catalog, data.roomGames)
    const selected = featured[activeIdx]?.id || requestedGame
    summary = { ...data, leaders: gameLeaders(data.leaderboard || []) }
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

// Only the current server response can replace the summary request. A stored
// preview never grants permissions or determines live game state.
load(initial?.guest ? initial : null)
if (initial && !initial.guest) {
  const { catalog, films, recent, cups } = initial
  prepareCatalog(catalog)
  Object.assign(summary, readSnapshot(), { catalog, films, cups, spectator: true, preview: true })
  summary.recent = summary.recent?.filter(m => catalog.some(g => g.id === m.game && g.status === 'live'))
  // The server embeds only the first page. Keep cached filters and pagination
  // when its public match IDs are still current.
  if (recent && !recent.every((m, i) => {
    const cached = summary.recent?.[i]
    return cached?.game === m.game && cached.id === m.id && cached.created === m.created
  })) summary.recent = recent
  activate(requestedGame)
  mountGallery(summary)
}
