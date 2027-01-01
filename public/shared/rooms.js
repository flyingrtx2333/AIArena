import { initialRoomIndex, roomRequest as rooms } from './room-api.js'
import { avatarStyle } from './avatars.js'
import { guestNavigation, loadSummary, restoreList, revealCovers, startNavigation } from './navigation.js'
import { english, localPath, t } from './locale.js'
import { games as icons } from './game-icons.js'
import { escHtml as esc } from './model-text.js'
import { confirmAction, showError } from './dialog.js'
import { newRoom, roomCode, roomPath } from './room-links.js'

const $ = id => document.getElementById(id)
const status = $('hall-status')
const join = $('join-dialog')
const form = $('join-form')
const key = $('join-key')
const details = $('join-details')
const seat = $('join-seat')
const nickname = $('join-name')
const submit = form.querySelector('button')
const arrow = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16m-7-7 7 7-7 7"/></svg>'
const params = new URLSearchParams(location.search)
const hash = new URLSearchParams(location.hash.slice(1))

// Resolve legacy invitations and pasted links locally. Never navigate to an
// arbitrary pasted URL or send a seat token in a query string.
async function invitationPath(id, invite) {
  if (!/^[A-Za-z0-9_-]{16}$/.test(id)) throw Error('邀请链接无效')
  const room = await rooms('read', { id, invite })
  return roomPath({ game: room.game, id }) + (room.invited ? '#invite=' + encodeURIComponent(invite) : '')
}

function resetChoice() {
  $('watch-form').hidden = true
  $('watch-apply').hidden = submit.hidden = false
  details.hidden = details.disabled = true
  seat.replaceChildren()
  submit.textContent = t('加入房间')
  form.querySelector('p').hidden = true
}

function chooseSeat(room) {
  $('watch-apply').hidden = true
  $('join-host').textContent = t(room.title) + ' · ' + t('房主') + ' ' + room.host
  seat.replaceChildren(...room.choices.map(choice => {
    const label = english ? t(choice.position).replace(/^(\d+) 号$/, '#$1') : choice.position
    const option = new Option(label, choice.seat)
    option.dataset.offer = choice.offer
    return option
  }))
  nickname.value = room.nickname
  details.hidden = details.disabled = false
  submit.textContent = t('确认加入')
  if (!nickname.value) nickname.focus()
  else seat.focus()
}

let joining
join.addEventListener('close', () => {
  joining = null
  key.readOnly = submit.disabled = false
  submit.removeAttribute('aria-busy')
})
key.oninput = resetChoice
$('join-room').onclick = () => {
  form.reset()
  resetChoice()
  join.showModal()
}
form.onsubmit = async event => {
  event.preventDefault()
  if (submit.disabled) return
  const attempt = joining = Symbol()
  key.readOnly = submit.disabled = true
  submit.setAttribute('aria-busy', 'true')
  form.querySelector('p').hidden = true
  try {
    const value = key.value.trim()
    const code = value.normalize('NFKC').replace(/^#/, '').replace(/\s/g, '')
    if (/^\d{6}$/.test(code)) {
      const data = details.hidden
        ? await rooms('lookup', {code})
        : await rooms('join', {code, seat: seat.value, offer: seat.selectedOptions[0].dataset.offer, name: nickname.value})
      if (joining !== attempt || !join.open) return
      if (data.id) return location.assign(roomPath(data))
      chooseSeat(data)
      return
    }
    if (!/^https?:\/\//i.test(value)) throw Error('请输入六位房间号或有效邀请链接')
    const url = new URL(value)
    const legacy = /^\/(en\/)?rooms\/?$/.test(url.pathname)
    const id = url.searchParams.get(legacy ? 'id' : 'room')
    const invite = new URLSearchParams(url.hash.slice(1)).get('invite')
    if (url.origin !== location.origin || !invite || (!legacy && !/^\/(en\/)?games\/\w+\/?$/.test(url.pathname)))
      throw Error('邀请链接无效')
    const path = await invitationPath(id, invite)
    if (joining === attempt && join.open) location.assign(path)
  } catch (error) {
    if (joining !== attempt) return
    if (['座位已变化，请重新选择', '房间号无效或暂无开放座位'].includes(error.message)) resetChoice()
    const message = form.querySelector('p')
    message.textContent = t(error.name === 'Error' ? error.message : '无法读取房间')
    message.hidden = false
  } finally {
    if (joining === attempt) {
      key.readOnly = submit.disabled = false
      submit.removeAttribute('aria-busy')
    }
  }
}

const watching = $('watch-room')
let token, watchTimer
$('watch-apply').onclick = () => {
  const code = key.value.normalize('NFKC').replace(/\s/g, '').replace(/^#/, '')
  if (!/^\d{6}$/.test(code)) {
    key.setCustomValidity(t('请输入六位房间号'))
    key.reportValidity()
    key.setCustomValidity('')
    return
  }
  $('watch-form').hidden = false
  submit.hidden = $('watch-apply').hidden = true
  form.querySelector('p').hidden = true
  $('watch-form').elements.nickname.focus()
}
$('watch-form').onsubmit = async e => {
  e.preventDefault()
  const code = key.value.normalize('NFKC').replace(/\s/g, '').replace(/^#/, '')
  const attempt = joining = Symbol()
  e.submitter.disabled = true
  try {
    const result = await rooms('watch_apply', { code, name: $('watch-form').elements.nickname.value })
    if (!join.open || joining !== attempt) return
    token = result.pass
    join.close()
    watching.querySelector('h2').textContent = t('观战') + ' · #' + code
    watching.querySelector('p').textContent = t('等待房主同意')
    watching.querySelector('div:not(.section-heading)').replaceChildren()
    watching.querySelector('ol').replaceChildren()
    watching.showModal()
    follow(token)
  } catch (e) {
    form.querySelector('p').hidden = false
    form.querySelector('p').textContent = t(e.message)
  } finally {
    $('watch-form').querySelector('button').disabled = false
  }
}
watching.querySelector('button').onclick = () => watching.close()
watching.onclose = () => {
  clearTimeout(watchTimer)
  if (token) rooms('watch', { pass: token, leave: true }).catch(() => {})
  token = null
}
async function follow(pass) {
  try {
    const v = await rooms('watch', { pass })
    if (pass !== token) return
    if (!v.waiting) {
      watching.querySelector('h2').textContent = t(v.title)
      watching.querySelector('p').textContent = t(v.label)
      watching.querySelector('div:not(.section-heading)').textContent = v.players.join(' · ')
      const log = watching.querySelector('ol')
      const tail = log.scrollHeight - log.scrollTop - log.clientHeight < 40
      const html = v.events.map(r => '<li><b>'+esc(r.who)+'</b> '+esc(r.text)+'</li>').join('')
      if (html !== log.innerHTML) log.innerHTML = html
      if (tail) log.scrollTop = log.scrollHeight
    }
  } catch (e) {
    if (pass !== token) return
    if (e.forbidden) {
      watching.querySelector('p').textContent = t('观战未获准或已结束')
      token = null
      return
    }
    watching.querySelector('p').textContent = t('正在重新连接')
  }
  watchTimer = setTimeout(() => follow(pass), 2000)
}

function roomTime(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—'
  const date = new Date(seconds * 1000)
  const pad = n => String(n).padStart(2, '0')
  const year = date.getFullYear() === new Date().getFullYear() ? '' : date.getFullYear() + '/'
  const stamp = year + pad(date.getMonth() + 1) + '/' + pad(date.getDate()) + ' ' +
    pad(date.getHours()) + ':' + pad(date.getMinutes())
  return `<time datetime="${date.toISOString()}" title="${esc(date.toLocaleString())}">${stamp}</time>`
}

function renderRooms(list) {
  const choose = params.get('choose')
  if (choose) $('hall-mine-title').textContent = t('我的房间')
  if (choose && list.some(r => r.game === choose)) {
    list = list.filter(r => r.game === choose)
    $('hall-mine-title').innerHTML = t('选择要返回的房间') + ' <a href="' + localPath('/rooms#lobby') + '">' + t('全部房间') + '</a>'
  }
  const weight = { playing: 0, lobby: 1, finished: 2 }
  list.sort((a, b) => weight[a.phase] - weight[b.phase])
  $('hall-mine').hidden = !list.length
  $('room-list').innerHTML = list.map(room => {
    const label = room.paused ? '暂停中' : { lobby: '选人中', playing: '进行中', finished: '已结束' }[room.phase]
    const action = room.phase === 'playing' ? '返回对局' : '返回房间'
    const name = room.hostName && room.hostName !== '房主' ? room.hostName : ''
    const face = room.hostAvatar || !name ? avatarStyle(room.hostAvatar) : ''
    const count = english ? room.count + (room.count === 1 ? ' human' : ' humans') + ' · ' + room.size + ' seats'
      : room.count + ' 位真人 · ' + room.size + ' 席'
    return `<div class="hall-row"><a href="${roomPath(room)}" class="hall-room" data-phase="${room.phase}">
      <svg viewBox="0 0 24 24" aria-hidden="true">${icons[room.game] || ''}</svg>
      <strong>${esc(t(room.title))} <code translate="no">${esc(roomCode(room))}</code></strong>
      <span class="room-host">
        <i aria-hidden="true" ${room.host && !room.hostAvatar ? 'data-own-avatar' : ''} style="${face}">${face ? '' : esc(Array.from(name)[0])}</i>
        <small>${t('房主')}${name ? ' · ' : ''}<span translate="no">${esc(name)}</span></small>
      </span>
      <small class="room-dates">
        <span>${english ? 'Created' : '创建'} ${roomTime(room.createdAt)}</span>
        <span>${english ? 'Last ended' : '上局结束'} ${roomTime(room.lastEndedAt)}</span>
      </small>
      <span class="room-meta"><span class="room-phase">${t(label)}</span>
        <span class="room-count">${count}</span></span>
      <span class="room-action">${t(action)} ${arrow}</span></a>
      ${room.host ? `<button type="button" class="hall-close" aria-haspopup="dialog"
        aria-label="${t('解散房间')} ${esc(t(room.title))} ${esc(roomCode(room))}">${t('解散房间')}</button>` : ''}
      </div>`
  }).join('')
  for (const [i, row] of [...$('room-list').children].entries()) {
    const button = row.querySelector('.hall-close')
    if (button) button.onclick = () => closeRoom(list[i], button)
  }
}

async function closeRoom(room, button) {
  const name = t(room.title) + ' ' + roomCode(room)
  const refund = room.refundPoints ?? room.heldPoints
  const message = room?.usageCredit ? (english ? 'Credits already used will not be refunded.' : '本局按实际用量结算，已消耗积分不退回。') : room.heldPoints ? (room.refundable
    ? (english ? 'Refund ' + refund + ' credits and close the room.' : '本局因故障暂停，解散将退回 ' + refund + ' 积分。')
    : (english ? 'Closing the room costs ' + room.heldPoints + ' credits.' : '主动解散将扣除 ' + room.heldPoints + ' 积分，所有玩家将离开房间。'))
    : room.phase === 'playing' ? '本局进度将丢失，所有玩家将离开房间，邀请链接立即失效。'
    : room.phase === 'finished' ? '邀请链接将失效，已保存的回放会保留。'
    : '所有玩家将离开房间，邀请链接立即失效。'
  if (!await confirmAction({
    title: english ? 'Close ' + name + '?' : '解散「' + name + '」？', message, action: '解散房间',
  })) return
  button.disabled = true
  try {
    await rooms('close', { id: room.id, closeVersion: room.closeVersion })
    button.closest('.hall-row').remove()
    $('hall-mine').hidden = !$('room-list').childElementCount
  } catch (error) {
    button.disabled = false
    await showError(error.name === 'Error' ? error.message : '房间操作失败')
    await refreshRooms()
  }
}

async function refreshRooms() {
  try {
    renderRooms((await rooms('index')).rooms)
  } catch {
    status.hidden = false
    status.innerHTML = `<a href="">${t('无法读取房间')} · ${t('重新加载')}</a>`
  }
}

function renderGames(index) {
  const cards = Object.entries(index.games).map(([game, info]) => {
    const sizes = [...info.sizes].sort((a, b) => a - b).join(' / ') + (english ? ' players' : ' 人')
    const label = index.owner ? '新建房间' : '登录后创建'
    // Reuse the preload's exact selection, including on high-density displays.
    const cover = $('cover-' + game) || document.querySelector(`link[href="/shared/room-${game}.webp"]`)
    const src = cover?.href || `/shared/compact/room-${game}-240.webp`
    const responsive = cover?.imageSrcset ? `srcset="${cover.imageSrcset}" sizes="${cover.imageSizes}"` : ''
    const body = `<img ${responsive} src="${src}" alt="" width="840" height="496">
      <span class="room-caption"><strong>${esc(t(info.title))}</strong>
      <small>${sizes}</small><span class="room-action">${t(label)} ${arrow}</span></span>`
    return `<button type="button" data-game="${game}" ${index.owner ? '' : 'aria-haspopup="dialog" disabled'}>${body}</button>`
  })
  cards.push(
    `<button type="button" data-direct="${localPath('/games/moto?duel=1')}">` +
      `<img src="/game-previews/moto.webp" alt="" width="840" height="496">` +
      `<span class="room-caption"><strong>${esc(english ? 'Sierra Run' : '暴力摩托')}</strong>` +
      `<small>${english ? '1v1 instant race' : '1v1 即开即玩'}</small>` +
      `<span class="room-action">${english ? 'Race now' : '立即对战'} ${arrow}</span></span></button>`,
  )
  $('room-games').innerHTML = cards.join('')
}

function render(index) {
  renderRooms(index.rooms)
  if (!$('room-games').childElementCount) renderGames(index)
  $('room-last')?.remove()
  $('room-quick')?.remove()
  const recent = Object.entries(index.previous || {}).filter(([key]) => index.games[key])
  if (recent.length) {
    const bar = document.createElement('div')
    bar.id = 'room-quick'
    bar.innerHTML = recent.map(([key, size]) =>
      `<button data-quick="${key}">${esc(t(index.games[key].title))} · ${size} ${t('人')} ${arrow}</button>`).join('')
    const heading = $('hall-create-title')
    const button = document.createElement('button')
    button.id = 'room-last'
    button.textContent = t('按上局设置开局') + ' ⌄'
    button.setAttribute('aria-expanded', 'false')
    bar.hidden = true
    heading.append(button)
    heading.after(bar)
    button.onclick = () => {
      bar.hidden = !bar.hidden
      button.setAttribute('aria-expanded', String(!bar.hidden))
    }
    bar.onclick = e => {
      const button = e.target.closest('[data-quick]')
      if (button) createRoom(button, index, button.dataset.quick)
    }
  }
  revealCovers($('room-games'))
  $('hall-create').querySelector('.room-loading')?.remove()
  $('hall-create').removeAttribute('aria-busy')
  $('room-games').onclick = event => {
    const direct = event.target.closest('button[data-direct]')
    if (direct) return location.assign(direct.dataset.direct)
    const button = event.target.closest('button[data-game]')
    if (!button) return
    if (index.owner) return createRoom(button, index)
    history.replaceState(null, '', '#create=' + button.dataset.game)
    $('login').addEventListener('close', () => history.replaceState(null, '', '#lobby'), { once: true })
    $('account').click()
  }
}

async function createRoom(button, index, quick) {
  // An explicit creation is different from the game's quick resume shortcut.
  const game = quick || button.dataset.game
  const cards = $('room-games')
  if (cards.inert) return
  cards.inert = true
  button.setAttribute('aria-busy', 'true')
  try {
    const room = await rooms(quick ? 'quick' : 'create', newRoom(index, game))
    location.assign(roomPath(room))
  } catch (error) {
    button.removeAttribute('aria-busy')
    cards.inert = false
    await showError(error.name === 'Error' ? error.message : '房间操作失败')
    await refreshRooms()
  }
}

function completeHall(index, summary) {
  if (summary?.account?.avatar) {
    for (const face of $('room-list').querySelectorAll('[data-own-avatar]')) {
      face.style.cssText = avatarStyle(summary.account.avatar)
      face.textContent = ''
    }
  }
  if (!index.owner && summary?.can_login) {
    for (const button of $('room-games').querySelectorAll('button')) button.disabled = false
  }
}

async function openHall() {
  const preload = $('room-index') && initialRoomIndex()
  // Older servers return only the index. Keep account access on an index error too.
  const navigation = startNavigation(preload?.then(index => index.navigation, () => null)
    .then(data => data || loadSummary('navigation')))
  let message = ''
  if (params.has('id')) {
    try {
      return location.replace(await invitationPath(params.get('id'), hash.get('invite')))
    } catch (error) {
      message = error.message || '无法读取房间'
      history.replaceState(null, '', localPath('/rooms#lobby'))
    }
  }
  const index = guestNavigation?.games
    ? { owner: false, rooms: [], games: guestNavigation.games }
    : await (preload || initialRoomIndex())
  const game = params.get('game') || hash.get('create')
  // A signed-in host must always be able to reach the creation controls.
  if (!index.owner && index.rooms.length === 1 && index.rooms[0].phase === 'playing' && !location.hash && !location.search)
    return location.replace(roomPath(index.rooms[0]))
  render(index)
  if (game && Object.hasOwn(index.games, game) && index.owner) {
    history.replaceState(null, '', localPath('/rooms#lobby'))
    return createRoom($('room-games').querySelector(`[data-game="${game}"]`), index)
  }
  status.textContent = message
  status.hidden = !message
  const summary = await navigation
  completeHall(index, summary)
  if (!summary && !index.owner && !message) {
    status.innerHTML = `<a href="">${t('未连接')} · ${t('重新加载')}</a>`
    status.hidden = false
  }
}

restoreList(async signal => {
  const response = await fetch('/api/rooms/index?navigation=1', { cache: 'no-store', signal })
  if (!response.ok) throw Error(response.status)
  return response.json()
}, index => {
  // A restored page must never replay an invite, quick start or create action.
  render(index)
  completeHall(index, index.navigation)
  $('hall-create').hidden = false
  status.hidden = true
})

openHall().catch(() => {
  $('hall-create').hidden = true
  $('hall-create').removeAttribute('aria-busy')
  status.hidden = false
  status.innerHTML = `<a href="">${t('无法读取房间')} · ${t('重新加载')}</a>`
})
