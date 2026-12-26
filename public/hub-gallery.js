import { escHtml } from './shared/providers-modal.js'
import { brandSvg, matchModelBrand } from './logos.js'
import { replayLink } from './shared/replay.js'

const byId = id => document.getElementById(id)
const titles = new Map()
const games = {
  junqi: '<path d="M4 22V3" stroke="#f3d991" stroke-width="2"/><path d="M5 3h16l-4 6 4 6H5z" fill="#ca4840"/><path fill="#ffdf8a" d="m11 5 1 3h3l-2.5 2 1 3L11 11l-2.5 2 1-3L7 8h3z"/>',
  bubble: '<circle cx="10" cy="14" r="8" fill="#44ddd8"/><circle cx="18" cy="5" r="4" fill="#68cfff"/><circle cx="7" cy="11" r="2" fill="white"/>',
  tetris: '<path fill="#9789ff" d="M9 5h6v6H9z"/><path fill="#50d9fc" d="M2 12h6v6H2z"/><path fill="#53e1af" d="M9 12h6v6H9z"/><path fill="#fa9862" d="M16 12h6v6h-6z"/>',
  tank: '<g fill="#f5b455"><rect x="2" y="5" width="4" height="15" rx="1.5"/><rect x="18" y="5" width="4" height="15" rx="1.5"/><path d="M7.5 9h9v9h-9zM11 2h2v6h-2z"/></g>',
  mafia: '<path fill="#fa7e84" fill-rule="evenodd" d="M2 5q10 5 20 0l-2 11-8 4-8-4zm4 5 1 3 4 1-1-3zm12 0-1 3-4 1 1-3z"/>',
  starorbit: '<circle cx="12" cy="12" r="6" fill="#5fc7ff"/><ellipse cx="12" cy="12" rx="11" ry="4" transform="rotate(-35 12 12)" stroke="#5fc7ff" stroke-width="1.7" fill="none"/>',
}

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
  return `<a class="match" href="${replayLink(game, id)}" title="${escHtml(players.join(' / '))} · ${date.toLocaleString('zh-CN')}">
    <span class="game"><svg viewBox="0 0 24 24" aria-hidden="true">${games[game]}</svg>${escHtml(titles.get(game))}<small>#${id}</small></span>
    <span class="pair">${lineup}</span>
    <span class="turns">${turns} ${game === 'mafia' ? '阶段' : game === 'junqi' ? '步' : '回合'}</span>
    <time datetime="${date.toISOString()}">${stamp}</time>
    <span class="watch"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5v14l12-7Z"/></svg>回放</span>
  </a>`
}

function clock(seconds) {
  return [Math.floor(seconds / 60), Math.floor(seconds % 60)].map(x => String(x).padStart(2, '0')).join(':')
}

function movies(films) {
  const modal = byId('cinema')
  const video = modal.querySelector('video')
  const list = byId('chapters')
  const play = () => video.play().catch(() => {}) // Keep native controls if autoplay is blocked.
  function openFilm(src, { title, episode, chapters, game = '俄罗斯方块' }) {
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
    function select(seconds) {
      const index = chapters.findLastIndex(([start]) => start <= seconds)
      if (index === current) return
      buttons[current]?.removeAttribute('aria-current')
      buttons[index]?.setAttribute('aria-current', 'true')
      current = index
    }
    buttons.forEach((button, i) => {
      button.onclick = () => {
        video.currentTime = chapters[i][0]
        play()
      }
    })
    video.ontimeupdate = () => select(video.currentTime)
    select(0)
    modal.showModal()
    modal.querySelector('aside').scrollTop = 0
    video.src = src
    play()
  }

  for (const film of films) {
    const { src, cover, title, episode, duration, game = '俄罗斯方块' } = film
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'episode'
    button.setAttribute('aria-haspopup', 'dialog')
    button.setAttribute('aria-label', `播放${game}${episode}，${title}，${clock(duration)}`)
    button.innerHTML = `
      <span class="cover"><img src="${escHtml(cover)}" width="640" height="360" alt=""/></span>
      <span class="caption">
        <small>${escHtml(game)} <span>·</span> ${escHtml(episode)}</small>
        <b>${escHtml(title)}</b>
        <span class="movie-play">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4v16l14-8Z"/></svg>
          <time datetime="PT${duration}S">${clock(duration)}</time>
        </span>
      </span>`
    button.onclick = () => openFilm(src, film)
    byId('episodes').append(button)
    byId('highlights').hidden = false
  }
  modal.addEventListener('close', () => {
    video.ontimeupdate = null
    video.pause()
    video.removeAttribute('src')
    video.load()
  })
}

function account({ account: profile, can_login }) {
  const button = byId('account')
  button.hidden = !can_login
  if (!can_login) return
  const modal = byId('login')
  const form = modal.querySelector('form')
  const submit = form.querySelector('[type=submit]')
  const logout = byId('logout')
  const username = byId('login-name')
  const password = byId('login-password')
  const reveal = byId('reveal')
  const next = byId('new-password')
  const confirm = byId('confirm-password')
  const error = form.querySelector('[role=alert]')
  const status = form.querySelector('[role=status]')

  function matchFields() {
    const needed = !!profile?.setup || !!next.value
    byId('confirm-field').hidden = !needed
    confirm.required = needed
    if (!needed) confirm.value = ''
  }
  function render() {
    const title = !profile ? '站主登录' : profile.setup ? '设置站主账号' : '账号设置'
    button.setAttribute('aria-label', title)
    button.querySelector('span').textContent = title
    byId('login-title').textContent = title
    byId('password-label').textContent = !profile ? '密码' : profile.setup ? '初始密码' : '当前密码'
    username.value = profile?.username || ''
    byId('current-field').hidden = !!profile?.setup && !!password.value
    byId('change-password').hidden = byId('change-password').disabled = !profile
    byId('password-hint').hidden = next.required = !!profile?.setup
    submit.textContent = !profile ? '登录' : profile.setup ? '保存并进入大厅' : '保存修改'
    logout.hidden = !profile
    password.type = 'password'
    reveal.setAttribute('aria-pressed', 'false')
    matchFields()
  }
  function message(content, success = false) {
    error.hidden = !content || success
    status.hidden = !content || !success
    const node = success ? status : error
    node.textContent = content
  }
  reveal.onclick = () => {
    const show = password.type === 'password'
    password.type = show ? 'text' : 'password'
    reveal.setAttribute('aria-pressed', String(show))
    password.focus()
  }
  next.oninput = matchFields
  button.onclick = () => {
    render()
    modal.showModal()
  }
  modal.addEventListener('close', () => {
    form.reset()
    message('')
    render()
  })
  async function send(action, body) {
    submit.disabled = logout.disabled = true
    message('')
    try {
      const res = await fetch('/api/' + action, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (res.status === 429) return message('操作频繁，请稍后再试')
      if (res.status === 401) {
        password.value = ''
        byId('current-field').hidden = false
        password.focus()
        return message(profile ? '当前密码不正确' : '账号名或密码不正确')
      }
      if (res.status === 403 && profile) {
        profile = null
        form.reset()
        render()
        return message('登录已过期，请重新登录')
      }
      if (!res.ok || !data.ok) return message(data.error || '操作失败，请重试')
      if (action === 'logout' || (action === 'login' && !data.setup) || profile?.setup) {
        form.reset()
        return location.reload()
      }
      profile = data
      if (!profile.setup) form.reset()
      render()
      if (profile.setup) next.focus()
      else message('已保存，其他设备已退出登录', true)
    } catch {
      message('连接失败，请重试')
    } finally {
      submit.disabled = logout.disabled = false
    }
  }
  logout.onclick = () => send('logout', {})
  form.onsubmit = event => {
    event.preventDefault()
    if (profile && next.value !== confirm.value) {
      confirm.focus()
      return message('两次输入的新密码不一致')
    }
    const body = { username: username.value.trim(), password: password.value }
    if (profile) body.new_password = next.value
    send(profile ? 'account' : 'login', body)
  }
  render()
}

export function mountGallery(summary, pause) {
  account(summary)
  byId('gallery').hidden = false
  if (new URLSearchParams(location.search).has('missing-replay')) {
    byId('missing-replay').hidden = false
    byId('missing-replay').scrollIntoView({ block: 'center' })
    history.replaceState(null, '', '/')
  }
  const filter = byId('game-filter')
  const more = byId('more')
  const recent = summary.recent || []
  for (const g of summary.catalog) {
    titles.set(g.id, g.title)
    if (recent.some(m => m.game === g.id)) filter.add(new Option(g.title, g.id))
  }
  function render(count = 5) {
    const rows = recent.filter(m => !filter.value || m.game === filter.value)
    byId('recent').innerHTML = rows.slice(0, count).map(row).join('') || '<p>暂无已完赛对局</p>'
    more.hidden = rows.length <= count
    more.onclick = () => render(count + 8)
  }
  filter.onchange = () => render()
  render()
  movies(summary.films || [])
  for (const dialog of document.querySelectorAll('dialog')) {
    dialog.querySelector('.dismiss').onclick = () => dialog.close()
    dialog.onclick = e => { if (e.target === dialog) dialog.close() }
    new MutationObserver(() => pause(dialog.open)).observe(dialog, { attributeFilter: ['open'] })
  }
}
