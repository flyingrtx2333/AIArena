import { confirmAction } from './dialog.js'
import { english, localPath, t } from './locale.js'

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
  const action = (text, task, parent) => {
    const button = element('button', text, parent)
    button.type = 'button'
    button.onclick = () => run(button, task)
    return button
  }
  if (page === 'login' || page === 'password-login') {
    const form = content.querySelector('form')
    const { web } = await api('member/me')
    if (!web || !form?.isConnected) return
    const panel = document.createElement('section')
    panel.className = 'member-cloud'
    content.append(panel)
    action('使用 Apple 账户继续', async () => {
      const flow = await api('member/apple-start', { web: true })
      sessionStorage.setItem(ticketKey, flow.ticket)
      location.assign('https://appleid.apple.com/auth/authorize?' + new URLSearchParams({
        client_id: flow.client, redirect_uri: flow.redirect, response_type: 'code id_token',
        scope: 'email', response_mode: 'form_post', state: flow.state, nonce: flow.nonce,
      }))
    }, panel)
    return
  }
  if (page !== 'home') return
  const rooms = content.querySelector('#my-rooms')
  const panel = content.querySelector('.member-cloud')
  const list = panel.querySelector('article')
  const tabs = content.querySelectorAll('[data-library]')
  let active = content.querySelector('[data-library][aria-pressed=true]')
  let rows, ref
  const sync = (changes = [], clear = 0) => api('member/sync', { ref, changes, clear })
  for (const tab of tabs) tab.onclick = () => {
    active.setAttribute('aria-pressed', 'false')
    active = tab
    active.setAttribute('aria-pressed', 'true')
    rooms.hidden = tab.dataset.library !== 'rooms'
    panel.hidden = !rooms.hidden
    if (rows && rooms.hidden) render()
  }
  try {
    const me = await api('member/me')
    if (!panel.isConnected) return
    if (!me.ref) throw Error(t('请重新登录'))
    ref = me.ref
    if (me.apple) {
      const status = content.querySelector('.apple-linked')
      status.hidden = false
      status.textContent = english ? 'Apple linked' : 'Apple 已绑定'
    }
    rows = (await sync()).rows
  } catch (error) {
    list.textContent = error.message
    return
  } finally {
    list.removeAttribute('aria-busy')
  }
  function render() {
    const saved = active.dataset.library === 'saved'
    list.scrollTop = 0
    list.replaceChildren()
    for (const item of rows) {
      const { replay: m, position } = item
      if (saved ? !item.saved : position === null) continue
      const row = element('div', '', list)
      row.className = 'replay-entry'
      const link = element('a', '', row)
      const cover = element('img', '', link)
      cover.alt = ''
      cover.src = '/game-previews/' + m.game + '.webp'
      const detail = element('span', t(titles[m.game]) + ' #' + m.id, link)
      const params = new URLSearchParams({ match: m.id, replay: '', [m.game === 'mafia' ? 'node' : 'turn']: position || 0 })
      link.href = localPath('/games/' + m.game + '?' + params)
      element('small', (position === null ? '' : (english ? 'Step ' : '进度 ') + position + ' · ') + m.players.join(' / '), detail)
      const star = action(item.saved ? '★' : '☆', async () => {
        rows = (await sync([{ replay: m, saved: !item.saved }])).rows
        render()
      }, row)
      star.setAttribute('aria-label', english ? (item.saved ? 'Unsave' : 'Save') : (item.saved ? '取消收藏' : '收藏对局'))
    }
    if (!list.children.length) {
      const text = english ? (saved ? 'No saved matches' : 'No history yet') : (saved ? '暂无收藏' : '暂无观看记录')
      const empty = element('div', text, list)
      empty.className = 'library-empty'
      empty.prepend(active.querySelector('svg').cloneNode(true))
    } else if (!saved) action(english ? 'Clear history' : '清空观看记录', async () => {
      if (!await confirmAction({
        title: english ? 'Clear history?' : '清空观看记录？',
        message: english ? 'Clear progress on all devices? Saved matches will stay.' : '所有设备的观看进度将一起清空，收藏会保留。',
        action: t('清空'),
      })) return
      rows = (await sync([], Date.now())).rows
      render()
    }, list)
  }
  if (rooms.hidden) render()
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
