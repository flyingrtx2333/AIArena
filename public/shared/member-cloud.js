import { confirmAction } from './dialog.js'
import { localPath } from './locale.js'

const ticketKey = 'arena.apple.request'
const titles = { mafia: '狼人杀', junqi: '四国军棋', tank: '坦克大战', starorbit: '星海博弈',
  bubble: '泡岛突围', tycoon: '海湾大富翁', tiandao: '天道争锋', tetris: '俄罗斯方块', sanguo: '三国烽火' }

function element(tag, text, parent) {
  const node = document.createElement(tag)
  node.textContent = text
  parent.append(node)
  return node
}

export function finishApple(api, button, reload, message) {
  if (location.hash !== '#apple-complete') return
  history.replaceState(null, '', location.pathname + location.search)
  const ticket = sessionStorage.getItem(ticketKey)
  sessionStorage.removeItem(ticketKey)
  if (ticket) api('member/apple', { ticket }).then(() => reload(true)).catch(e => {
    button.click()
    message(e.message)
  })
}

export async function mountCloud({ page, content, api, reload, run }) {
  const panel = document.createElement('section')
  panel.className = 'member-cloud'
  const action = (text, task, parent = panel) => {
    const button = element('button', text, parent)
    button.type = 'button'
    button.onclick = () => run(button, task)
    return button
  }
  if (page === 'login') {
    content.append(panel)
    const row = element('div', '', panel)
    const input = element('input', '', row)
    input.placeholder = 'App 个人中心的登录码'
    input.setAttribute('aria-label', 'App 登录码')
    input.autocomplete = 'one-time-code'
    input.maxLength = 16
    const redeem = action('登录', async () => {
      await api('member/pass-login', { pass: input.value })
      input.value = ''
      reload(true)
    }, row)
    input.onkeydown = event => {
      if (event.key === 'Enter') { event.preventDefault(); redeem.click() }
    }
    const { web } = await api('member/me')
    if (web && panel.isConnected) action('使用 Apple 账户继续', async () => {
      const flow = await api('member/apple-start', { web: true })
      sessionStorage.setItem(ticketKey, flow.ticket)
      location.assign('https://appleid.apple.com/auth/authorize?' + new URLSearchParams({
        client_id: flow.client, redirect_uri: flow.redirect, response_type: 'code id_token',
        scope: 'email', response_mode: 'form_post', state: flow.state, nonce: flow.nonce,
      }))
    })
    return
  }
  if (page !== 'home') return
  content.querySelector('#my-rooms').before(panel)
  const { ref, apple } = await api('member/me')
  if (!ref || !panel.isConnected) return
  const sync = (changes = [], clear = 0) => api('member/sync', { ref, changes, clear })
  const heading = element('h3', '云端回放', panel)
  if (apple) element('small', 'Apple 已绑定', heading)
  const tabs = element('div', '', panel)
  const list = element('article', '', panel)
  let saved = true
  const stars = action('收藏', () => { saved = true; render() }, tabs)
  const recent = action('观看记录', () => { saved = false; render() }, tabs)
  let { rows } = await sync()
  function render() {
    stars.setAttribute('aria-pressed', String(saved))
    recent.setAttribute('aria-pressed', String(!saved))
    list.replaceChildren()
    for (const item of rows) {
      const { replay: m, position } = item
      if (saved ? !item.saved : position === null) continue
      const row = element('div', '', list)
      const link = element('a', titles[m.game] + ' #' + m.id, row)
      const params = new URLSearchParams({ match: m.id, replay: '', [m.game === 'mafia' ? 'node' : 'turn']: position || 0 })
      link.href = localPath('/games/' + m.game + '?' + params)
      element('small', (position === null ? '' : '进度 ' + position + ' · ') + m.players.join(' / '), link)
      const star = action(item.saved ? '★' : '☆', async () => {
        rows = (await sync([{ replay: m, saved: !item.saved }])).rows
        render()
      }, row)
      star.setAttribute('aria-label', item.saved ? '取消收藏' : '收藏对局')
    }
    if (!list.children.length) element('small', saved ? '暂无收藏' : '暂无观看记录', list)
    else if (!saved) action('清空观看记录', async () => {
      if (!await confirmAction({ title: '清空观看记录？', message: '所有设备的观看进度将一起清空，收藏会保留。', action: '清空' })) return
      rows = (await sync([], Date.now())).rows
      render()
    }, list)
  }
  render()
}

// Ignore private rooms, local practice and the live feed. Bind every change
// to the player who opened the replay, even when another tab changes accounts.
let watching = false
export async function watchCloud(match) {
  const game = location.pathname.match(/\/games\/([a-z]+)\/?$/)?.[1]
  if (watching || !Object.hasOwn(titles, game) || !match?.created || match.id < 1 || match.roomSeats) return
  watching = true
  const models = match.config.models
  const players = (match.config.seats || Object.keys(models)).map(s => String(models[s] || s).split(/[|/:]/).pop())
  const replay = { game, id: match.id, created: match.created, turns: match.latest, players }
  const post = async (action, body, keepalive = false) => {
    const response = await fetch('/api/member/' + action, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive,
    })
    if (!response.ok) throw Error('同步失败')
    return response.json()
  }
  const { ref } = await post('me', {})
  if (!ref) return
  const sync = (changes, keepalive) => post('sync', { ref, changes }, keepalive)
  const scrub = document.getElementById('scrub') || document.getElementById('seek')
  const anchor = document.getElementById('btn-matches')
  const { rows } = await sync([])
  if (anchor) {
    const button = document.createElement('button')
    button.id = 'cloud-star'
    button.type = 'button'
    button.className = anchor.className
    let saved = rows.some(r => r.saved && r.replay.game === game && r.replay.id === match.id && r.replay.created === match.created)
    function update() {
      button.textContent = saved ? '★' : '☆'
      button.title = saved ? '取消收藏' : '收藏对局'
      button.setAttribute('aria-label', button.title)
      button.setAttribute('aria-pressed', String(saved))
      button.style.color = saved ? '#ffd487' : 'inherit'
    }
    update()
    button.onclick = async () => {
      button.disabled = true
      try {
        await sync([{ replay, saved: !saved }])
        saved = !saved
        update()
      } catch { button.textContent = '重试' }
      finally { button.disabled = false }
    }
    anchor.before(button)
  }
  if (!scrub) return
  let sent, pending
  function save(keepalive = false) {
    if (!Number(scrub.max)) return
    const position = Number(scrub.dataset.cloudNode ?? scrub.value)
    if (position === sent || position === pending || !Number.isInteger(position)) return
    pending = position
    sync([{ replay, position, at: Date.now() }], keepalive).then(() => { sent = position })
      .catch(() => {}).finally(() => { pending = undefined })
  }
  setInterval(() => { if (!document.hidden) save() }, 5000)
  window.addEventListener('pagehide', () => save(true))
  document.addEventListener('visibilitychange', () => { if (document.hidden) save(true) })
}
