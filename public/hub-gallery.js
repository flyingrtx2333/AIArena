import { games } from './shared/game-icons.js'
import { english, localPath, t } from './shared/locale.js'
import { escHtml } from './shared/providers-modal.js'
import { brandSvg, matchModelBrand } from './logos.js'
import { replayLink } from './shared/replay.js'

const byId = id => document.getElementById(id)
const titles = new Map()

function model(raw) {
  const name = raw === 'local' ? '本地引擎' : raw
    .replace(/^gpt-/, 'GPT-').replace(/^glm-/, 'GLM-').replace(/^deepseek-/, 'DeepSeek-')
    .replace(/^gemini-/, 'Gemini ').replace(/-(luna|terra|sol|flash|lite|helium|hydrogen)\b/g,
      (_, part) => ' ' + part[0].toUpperCase() + part.slice(1))
  return `<span class="entrant">${brandSvg(matchModelBrand(raw), 'logo')}<span>${escHtml(name)}</span></span>`
}

function row({ game, id, created, players, turns }) {
  const date = new Date(created * 1000)
  const today = date.toDateString() === new Date().toDateString()
  const pad = n => String(n).padStart(2, '0')
  const stamp = today ? `${pad(date.getHours())}:${pad(date.getMinutes())}` : `${pad(date.getMonth()+1)}/${pad(date.getDate())}`
  const duel = players.length === 2
  const lineup = duel ? players.map(model).join('<em>VS</em>') :
    `<span class="group-logos">${players.map(p => brandSvg(matchModelBrand(p), 'logo')).join('')}</span>
    <span>${players.length} ${game === 'starorbit' ? '国对局' : '人局'}</span>`
  return `<a class="match" href="${replayLink(game, id)}" title="${escHtml(players.join(' / '))} · ${date.toLocaleString(english ? 'en' : 'zh-CN')}">
    <span class="game"><svg viewBox="0 0 24 24" aria-hidden="true">${games[game]}</svg>${escHtml(titles.get(game))}<small>${id < 0 ? (english ? 'Private' : '真人局') : '#' + id}</small></span>
    <span class="pair">${lineup}</span>
    <span class="turns">${turns} ${game === 'mafia' ? '阶段' : game === 'junqi' ? '步' : '回合'}</span>
    <time datetime="${date.toISOString()}">${stamp}</time>
    <span class="watch"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5v14l12-7Z"/></svg>回放</span>
  </a>`
}

function clock(seconds) {
  return [Math.floor(seconds / 60), Math.floor(seconds % 60)].map(x => String(x).padStart(2, '0')).join(':')
}

let activeFilms
export function movies(films, posters = {}) {
  const signature = JSON.stringify(films)
  if (signature === activeFilms) return
  byId('episodes').replaceChildren()
  const first = !activeFilms
  activeFilms = signature
  byId('highlights').hidden = !films.length
  byId('highlights').removeAttribute('aria-busy')
  const modal = byId('cinema')
  const video = modal.querySelector('video')
  const list = byId('chapters')
  const play = () => video.play().catch(() => {}) // Keep native controls if autoplay is blocked.
  function openFilm(src, { title, episode, chapters, cover, game = '俄罗斯方块' }) {
    byId('film-episode').textContent = game + ' · ' + episode
    byId('film-title').textContent = title
    video.setAttribute('aria-label', episode + ' ' + title)
    list.innerHTML = chapters.map(([start, a, b], i) => `
      <button type="button">
        <small>${b ? '第 ' + (i+1) + ' 轮' : '结尾'}<time>${clock(start)}</time></small>
        <span>${b ? model(a) + model(b) : escHtml(a)}</span>
      </button>`).join('')
    const buttons = Array.from(list.children)
    let current = -1
    let issued = Date.now()
    let resumeAt = 0
    function select(seconds) {
      const index = chapters.findLastIndex(([start]) => start <= seconds)
      if (index === current) return
      buttons[current]?.removeAttribute('aria-current')
      buttons[index]?.setAttribute('aria-current', 'true')
      current = index
    }
    buttons.forEach((button, i) => {
      button.onclick = () => {
        resumeAt = chapters[i][0]
        video.currentTime = chapters[i][0]
        play()
      }
    })
    video.ontimeupdate = () => {
      if (!video.error && video.readyState) resumeAt = video.currentTime
      select(video.currentTime)
    }
    // A paused browser may try a new range on an expired redirect target.
    // Renew once per URL lifetime, preserving the current chapter.
    video.onerror = () => {
      if (!modal.open || Date.now() - issued < 540000) return
      issued = Date.now()
      const at = resumeAt
      video.onloadedmetadata = () => {
        video.onloadedmetadata = null
        video.currentTime = at
        play()
      }
      // preload="none" would wait for another click before loadedmetadata.
      // A new lobby URL also discards the browser's expired media redirect.
      video.preload = 'metadata'
      video.src = src + '?renew=' + issued
      play()
    }
    select(0)
    video.poster = posters[cover] || cover
    modal.showModal()
    modal.querySelector('aside').scrollTop = 0
    video.src = src
    play()
  }

  for (const film of films) {
    const { src, cover, duration } = film
    const game = t(film.game || '俄罗斯方块')
    const title = t(film.title)
    const episode = t(film.episode)
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'episode'
    button.setAttribute('aria-haspopup', 'dialog')
    button.setAttribute('aria-label', english ? `Play ${game} · ${episode}, ${title}, ${clock(duration)}` : `播放${game}${episode}，${title}，${clock(duration)}`)
    button.innerHTML = `
      <span class="cover"><img src="${escHtml(posters[cover] || cover)}" width="640" height="360" alt=""/></span>
      <span class="caption">
        <small>${escHtml(game)} <span>·</span> ${escHtml(episode)}</small>
        <b>${escHtml(title)}</b>
        <span class="movie-play">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4v16l14-8Z"/></svg>
          <time datetime="PT${duration}S">${clock(duration)}</time>
        </span>
      </span>`
    button.onclick = () => openFilm(src, { ...film, title, episode, game })
    byId('episodes').append(button)
    byId('highlights').hidden = false
  }
  if (!first) return
  modal.addEventListener('close', () => {
    video.ontimeupdate = null
    video.onerror = video.onloadedmetadata = null
    video.pause()
    video.removeAttribute('poster')
    video.preload = 'none'
    video.removeAttribute('src')
    video.load()
  })
}

let count = 5
let visibleRows
export function mountGallery(summary, posters = {}) {
  byId('gallery').hidden = false
  movies(summary.films || [], posters)
  byId('recent').setAttribute('aria-busy', String(!summary.recent))
  byId('game-filter').disabled = !summary.recent
  if (!summary.recent) return
  if (new URLSearchParams(location.search).has('missing-replay')) {
    byId('missing-replay').hidden = false
    byId('missing-replay').scrollIntoView({ block: 'center' })
    history.replaceState(null, '', localPath('/'))
  }
  const filter = byId('game-filter')
  const more = byId('more')
  const recent = summary.recent
  const selected = filter.value
  const available = new Set(recent.map(m => m.game))
  const options = []
  for (const g of summary.catalog) {
    titles.set(g.id, g.title)
    if (available.has(g.id)) options.push(new Option(g.title, g.id))
  }
  filter.replaceChildren(filter.options[0], ...options)
  if (available.has(selected)) filter.value = selected
  function render() {
    const rows = recent.filter(m => !filter.value || m.game === filter.value)
    const visible = rows.slice(0, count)
    // Preserve focused replay links when the live data confirms the preview.
    const signature = JSON.stringify(visible, ['game', 'id', 'turns', 'created', 'players'])
    if (signature !== visibleRows) {
      byId('recent').innerHTML = visible.map(row).join('') || '<p>暂无已完赛对局</p>'
      visibleRows = signature
    }
    more.hidden = rows.length <= count
  }
  more.onclick = () => { count += 8; render() }
  filter.onchange = () => { count = 5; render() }
  render()
}
