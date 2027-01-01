import { cupIcon, games } from './shared/game-icons.js'
import { english, localPath, t } from './shared/locale.js'
import { escHtml } from './shared/model-text.js'
import { brandSvg, matchModelBrand } from './logos.js'
import { replayLink } from './shared/replay.js'
import { filmCover, revealCovers } from './shared/navigation.js'

const byId = id => document.getElementById(id)
const titles = new Map()

function model(raw) {
  const name = raw === 'local' ? '本地引擎' : raw
    .replace(/^gpt-/, 'GPT-').replace(/^glm-/, 'GLM-').replace(/^deepseek-/, 'DeepSeek-')
    .replace(/^gemini-/, 'Gemini ').replace(/-(luna|terra|sol|flash|lite|helium|hydrogen)\b/g,
      (_, part) => ' ' + part[0].toUpperCase() + part.slice(1))
  return `<span class="entrant">${brandSvg(matchModelBrand(raw), 'logo')}<span>${escHtml(name)}</span></span>`
}

const cupStates = { live: ['进行中', 'Live'], paused: ['已暂停', 'Paused'], finished: ['已完赛', 'Finished'],
  failed: ['待处理', 'On hold'], waiting: ['待确认', 'Pending'] }

function row(entry) {
  const { game, id, created, players, turns } = entry
  const date = new Date(created * 1000)
  const today = date.toDateString() === new Date().toDateString()
  const pad = n => String(n).padStart(2, '0')
  const stamp = today ? `${pad(date.getHours())}:${pad(date.getMinutes())}` : `${pad(date.getMonth()+1)}/${pad(date.getDate())}`
  if (entry.cup) {
    const { name, maps, status, done, total } = entry
    const label = english ? 'Tank Cup' : t('坦克锦标赛')
    const size = english ? `${players.length} models · ${maps} map${maps === 1 ? '' : 's'}` : t(`${players.length} 个模型 · ${maps} 张地图`)
    const progress = (status === 'finished' ? total : done + '/' + total) + (english ? ' games' : ' 局')
    const state = english ? cupStates[status][1] : t(cupStates[status][0])
    return `<a class="match cup" href="${localPath('/games/tank?cup=' + id)}" title="${escHtml([name, size, progress].filter(Boolean).join(' · '))}">
      <span class="game"><svg viewBox="0 0 24 24" aria-hidden="true">${cupIcon}</svg>${label}<small>#${id}</small></span>
      <span class="pair">${name ? '<bdi>' + escHtml(name) + '</bdi>' : ''}<small>${size}</small></span>
      <span class="turns">${progress}</span>
      <time datetime="${date.toISOString()}">${stamp}</time>
      <span class="watch" data-status="${status}">${state} ↗</span>
    </a>`
  }
  const href = entry.cupName ? localPath('/games/moto?cup=' + id) : replayLink(game, id)
  const duel = players.length === 2
  const lineup = duel ? players.map(model).join('<em>VS</em>') :
    `<span class="group-logos">${players.map(p => brandSvg(matchModelBrand(p), 'logo')).join('')}</span>
    <span>${players.length} ${game === 'starorbit' ? '国对局' : '人局'}</span>`
  return `<a class="match" href="${href}" title="${escHtml(players.join(' / '))} · ${date.toLocaleString(english ? 'en' : 'zh-CN')}">
    <span class="game"><svg viewBox="0 0 24 24" aria-hidden="true">${games[game]}</svg>${escHtml(titles.get(game))}<small>${id < 0 ? (english ? 'Private' : '真人局') : '#' + id}</small></span>
    <span class="pair">${entry.cupName ? `<bdi>${escHtml(entry.cupName)}</bdi>` : lineup}</span>
    <span class="turns">${turns} ${game === 'moto' ? (english ? 'stages' : '站') : game === 'mafia' ? '阶段' : game === 'junqi' ? '步' : '回合'}</span>
    <time datetime="${date.toISOString()}">${stamp}</time>
    <span class="watch"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5v14l12-7Z"/></svg>回放</span>
  </a>`
}

function clock(seconds) {
  return [Math.floor(seconds / 60), Math.floor(seconds % 60)].map(x => String(x).padStart(2, '0')).join(':')
}

// Keep each column on its own page as the cached lobby gives way to live data.
function pagedList(id, size, draw) {
  let page = 0
  return (items, reset = false) => {
    const bar = byId(id + '-pages')
    if (!bar.childElementCount) {
      bar.innerHTML = `
        <button type="button" aria-controls="${id}" aria-label="${t('上一页')}"></button>
        <span aria-live="polite"></span>
        <button type="button" aria-controls="${id}" aria-label="${t('下一页')}"></button>`
    }
    const [prev, label, next] = bar.children
    const pages = Math.ceil(items.length / size)
    function show(index) {
      page = Math.max(0, Math.min(index, pages - 1))
      bar.hidden = pages < 2
      prev.disabled = page === 0
      next.disabled = page + 1 >= pages
      label.textContent = pages ? `${page + 1} / ${pages}` : ''
      draw(items.slice(page * size, (page + 1) * size))
    }
    prev.onclick = () => show(page - 1)
    next.onclick = () => show(page + 1)
    show(reset ? 0 : page)
  }
}

let activeFilms
function movies(films) {
  byId('highlights').hidden = !films.length
  byId('highlights').removeAttribute('aria-busy')
  const signature = JSON.stringify(films)
  if (signature === activeFilms) return
  const episodes = byId('episodes')
  if (!activeFilms && films.length && episodes.querySelector('a.episode')) {
    // The first page came from the same catalog embedded in this document.
    activeFilms = signature
    revealCovers(episodes)
    return
  }
  episodes.replaceChildren()
  activeFilms = signature
  for (const film of films) {
    const { duration } = film
    const cover = film.thumbnail || filmCover(film)
    const game = t(film.game || '俄罗斯方块')
    const title = t(film.title)
    const episode = t(film.episode)
    const link = document.createElement('a')
    link.href = localPath('/watch/' + film.id)
    link.className = 'episode'
    link.title = title
    link.setAttribute('aria-label', english ? `Play ${game} · ${episode}, ${title}, ${clock(duration)}` : `播放${game}${episode}，${title}，${clock(duration)}`)
    link.innerHTML = `
      <span class="cover"><img loading="lazy" decoding="async" fetchpriority="low" src="${escHtml(cover)}" width="640" height="360" alt=""/></span>
      <span class="caption">
        <small>${escHtml(game)} <span>·</span> ${escHtml(episode)}</small>
        <b>${escHtml(title)}</b>
        <span class="movie-play">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4v16l14-8Z"/></svg>
          <time datetime="PT${duration}S">${clock(duration)}</time>
        </span>
      </span>`
    episodes.append(link)
  }
  revealCovers(episodes)
}

let visibleRows
const showFilms = pagedList('episodes', 2, movies)
const showMatches = pagedList('recent', 5, visible => {
  // Preserve focused replay links when the live data confirms the preview.
  const signature = JSON.stringify(visible)
  if (signature === visibleRows) return
  byId('recent').innerHTML = visible.map(row).join('') || '<p>暂无已完赛对局</p>'
  visibleRows = signature
})

export function mountGallery(summary) {
  byId('gallery').hidden = false
  showFilms(summary.films || [])
  byId('recent').setAttribute('aria-busy', String(!summary.recent))
  byId('game-filter').disabled = !summary.recent
  if (!summary.recent) return
  if (new URLSearchParams(location.search).has('missing-replay')) {
    byId('missing-replay').hidden = false
    byId('missing-replay').scrollIntoView({ block: 'center' })
    history.replaceState(null, '', localPath('/'))
  }
  const filter = byId('game-filter')
  const recent = [...(summary.cups || []), ...summary.recent].sort((a, b) => b.created - a.created)
  const selected = filter.value
  const available = new Set(recent.map(m => m.game))
  const options = []
  for (const g of summary.catalog) {
    titles.set(g.id, g.title)
    if (available.has(g.id)) options.push(new Option(g.title, g.id))
  }
  const cups = recent.filter(m => m.cup || m.cupName)
  if (cups.length) {
    available.add('cup')
    options.push(new Option(t('锦标赛'), 'cup'))
  }
  filter.replaceChildren(filter.options[0], ...options)
  if (available.has(selected)) filter.value = selected
  const filtered = () => filter.value === 'cup' ? cups : recent.filter(m => !filter.value || m.game === filter.value)
  filter.onchange = () => showMatches(filtered(), true)
  showMatches(filtered(), selected !== filter.value)
}
