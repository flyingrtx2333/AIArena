import { startNavigation } from './navigation.js'
import { english, localPath, t } from './locale.js'
import { games as icons } from './game-icons.js'
import { escHtml as esc } from './providers-modal.js'

const $ = id => document.getElementById(id)
const status = $('hall-status')
const join = $('join-dialog')
const form = $('join-form')
const arrow = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16m-7-7 7 7-7 7"/></svg>'
const params = new URLSearchParams(location.search)
const hash = new URLSearchParams(location.hash.slice(1))
const roomPath = room => localPath('/games/' + room.game + '?room=' + encodeURIComponent(room.id))
const playPath = game => localPath('/games/' + game + '?play')

async function rooms(action, extra = {}) {
  const response = await fetch('/api/rooms', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...extra }),
    signal: AbortSignal.timeout(12000),
  })
  if (!response.ok) throw Error(response.status === 403 ? '邀请已失效或你已离开房间' : '无法读取房间')
  return response.json()
}

// Resolve legacy invitations and pasted links locally. Never navigate to an
// arbitrary pasted URL or send a seat token in a query string.
async function invitationPath(id, invite) {
  if (!/^[A-Za-z0-9_-]{16}$/.test(id)) throw Error('邀请链接无效')
  const room = await rooms('read', { id, invite })
  return roomPath({ game: room.game, id }) + (room.invited ? '#invite=' + encodeURIComponent(invite) : '')
}

$('join-room').onclick = () => {
  form.reset()
  form.querySelector('p').hidden = true
  join.showModal()
}
form.onsubmit = async event => {
  event.preventDefault()
  const button = form.querySelector('button')
  if (button.disabled) return
  button.disabled = true
  try {
    const url = new URL(form.querySelector('input').value.trim())
    const legacy = /^\/(en\/)?rooms\/?$/.test(url.pathname)
    const id = url.searchParams.get(legacy ? 'id' : 'room')
    const invite = new URLSearchParams(url.hash.slice(1)).get('invite')
    if (url.origin !== location.origin || !invite || (!legacy && !/^\/(en\/)?games\/\w+\/?$/.test(url.pathname)))
      throw Error('邀请链接无效')
    const path = await invitationPath(id, invite)
    if (join.open) location.assign(path)
  } catch (error) {
    const message = form.querySelector('p')
    message.textContent = error.name === 'Error' ? error.message : '无法读取房间'
    message.hidden = false
  } finally {
    button.disabled = false
  }
}

function render(index, summary) {
  const list = index.rooms
  const weight = { playing: 0, lobby: 1, finished: 2 }
  list.sort((a, b) => weight[a.phase] - weight[b.phase])
  $('hall-mine').hidden = !list.length
  $('room-list').innerHTML = list.map(room => {
    const label = room.paused ? '暂停中' : { lobby: '选人中', playing: '进行中', finished: '已结束' }[room.phase]
    const action = room.phase === 'playing' ? '返回对局' : '返回房间'
    const host = room.hostName && room.hostName !== '房主' ? ' · ' + esc(room.hostName) : ''
    const role = room.host ? t('房主') : t('已加入') + host
    const count = english ? room.count + (room.count === 1 ? ' human' : ' humans') + ' · ' + room.size + ' seats'
      : room.count + ' 位真人 · ' + room.size + ' 席'
    return `<a href="${roomPath(room)}" class="hall-room" data-phase="${room.phase}">
      <svg viewBox="0 0 24 24" aria-hidden="true">${icons[room.game] || ''}</svg>
      <strong>${esc(t(room.title))}</strong><small translate="no">${role}</small>
      <span class="room-count">${count}</span>
      <span class="room-phase">${t(label)}</span>
      <span class="room-action">${t(action)} ${arrow}</span></a>`
  }).join('')

  $('room-games').innerHTML = Object.entries(index.games).map(([game, info]) => {
    const existing = list.find(room => room.game === game && room.host)
    const sizes = [...info.sizes].sort((a, b) => a - b).join(' / ') + (english ? ' players' : ' 人')
    const label = existing ? '返回房间' : index.owner ? '创建房间' : '登录后创建'
    const body = `<img src="/shared/room-${game}.webp" alt="" width="840" height="496">
      <span class="room-caption"><strong>${esc(t(info.title))}</strong>
      <small>${sizes}</small><span class="room-action">${t(label)} ${arrow}</span></span>`
    return index.owner
      ? `<a data-game="${game}" href="${existing ? roomPath(existing) : playPath(game)}">${body}</a>`
      : `<button data-game="${game}" aria-haspopup="dialog" ${summary?.can_login ? '' : 'disabled'}>${body}</button>`
  }).join('')
  $('hall-create').hidden = false
}

$('room-games').onclick = event => {
  const button = event.target.closest('button[data-game]')
  if (!button) return
  history.replaceState(null, '', '#create=' + button.dataset.game)
  $('login').addEventListener('close', () => history.replaceState(null, '', '#lobby'), { once: true })
  $('account').click()
}

async function openHall() {
  const navigation = startNavigation()
  let message = ''
  if (params.has('id')) {
    try {
      return location.replace(await invitationPath(params.get('id'), hash.get('invite')))
    } catch {
      message = '邀请已失效或你已离开房间'
      history.replaceState(null, '', localPath('/rooms#lobby'))
    }
  }
  const index = await rooms('index')
  const game = params.get('game') || hash.get('create')
  if (game && Object.hasOwn(index.games, game) && index.owner) return location.replace(playPath(game))
  // A game links back with #lobby so that leaving the table never
  // immediately redirects the player into the same match.
  const live = index.rooms.filter(room => room.phase === 'playing')
  if (live.length === 1 && !location.hash && !location.search) return location.replace(roomPath(live[0]))
  const summary = await navigation
  render(index, summary)
  if (!summary && !index.owner && !message) {
    status.innerHTML = `<a href="">${t('未连接')} · ${t('重新加载')}</a>`
    return
  }
  status.textContent = message
  status.hidden = !message
}

openHall().catch(() => {
  status.innerHTML = `<a href="">${t('无法读取房间')} · ${t('重新加载')}</a>`
})
