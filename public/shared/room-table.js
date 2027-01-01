import { privacyLabel, reviewPrivacy } from './room-privacy.js'
import { roomRequest as request } from './room-api.js'
import { claimText, creditNumber, offerLabel } from './credits.js'
import { confirmAction, confirmReset } from './dialog.js'
import { roomSocial } from './room-social.js'
import { gameReady } from './game-loading.js'
import { english, localPath, t } from '/shared/locale.js'
import { escHtml as esc } from '/shared/model-text.js'
import { avatarStyle } from '/shared/avatars.js'
import { roomPlayers, logo } from '/shared/room-players.js'
import { newRoom, roomCode } from './room-links.js'

const $ = (id) => document.getElementById(id)
const params = new URLSearchParams(location.search)
const invitation = new URLSearchParams(location.hash.slice(1)).get('invite')

// Only explicit actions should animate. Background polls share the same queue.
async function withButton(button, task) {
  if (!button) return task()
  if (button.hasAttribute('aria-busy')) return
  button.setAttribute('aria-busy', 'true')
  button.disabled = true
  try {
    await task()
  } finally {
    button.removeAttribute('aria-busy')
    button.disabled = false
  }
}

export function createRoomTable({
  game,
  guard,
  notice,
  update,
  picker,
  manage,
  fixedSeats = false,
  relation = (s, me) => (s === me ? '我' : ''),
  startLabel = '开始游戏',
  invitationText = (next) => english ? 'play ' + t(next.title) : '参加 ' + next.title,
}) {
  const url = localPath('/games/' + game)
  const path = (id) => url + '?room=' + encodeURIComponent(id)
  const wing = (s) => people[s].position
  const panel = $('room-panel')
  const errorDialog = $('room-error')
  errorDialog.oncancel = () => location.replace(url)
  const reconnect = document.createElement('button')
  reconnect.type = 'button'
  reconnect.textContent = t('重新连接')
  reconnect.hidden = true
  reconnect.onclick = () => withButton(reconnect, () => poll(undefined, true))
  errorDialog.querySelector('a').before(reconnect)
  let id = params.get('room'),
    data,
    people,
    hostNickname
  async function privacy() {
    const info = data.aiPrivacy
    if (!info || !await reviewPrivacy(info)) return
    if (data.aiPrivacy?.scope !== info.scope || data.aiPrivacy.accountScope !== info.accountScope ||
        data.aiPrivacy.allowed !== info.allowed) return
    await guard(() => send('ai_consent', {scope: info.scope, accountScope: info.accountScope, allow: !info.allowed}))
  }
  const social = roomSocial(request, () => ({ ...data, seats: people }), notice, privacy)
  function seatRow(s) {
    const p = people[s]
    const label = wing(s)
    const ai = !p.human && data.owner
    const tag = ai ? 'button' : 'div'
    const subtitle = p.reserved
      ? p.byCode ? '等待房号加入' : '等待好友加入'
      : p.human
        ? p.host
          ? p.name === '房主'
            ? '已入座'
            : '房主'
          : p.ready
            ? '已准备'
            : '未准备'
        : p.detail
    const info = `<${tag} class="seat-choice" ${ai ? `data-model="${s}" aria-haspopup="dialog" title="选择${label}模型"` : ''}>
      <i style="${avatarStyle(p.avatar || p.art)}"></i>
      <span><b${p.human && !p.reserved ? ' translate="no"' : ''}>${logo(p)}${esc(p.reserved ? '真人' : p.name)}${ai ? '<em>⌄</em>' : ''}</b>
      ${subtitle ? `<small title="${esc(subtitle)}">${esc(subtitle)}${p.human && !p.reserved ? '<span class="presence"></span>' : ''}</small>` : ''}</span>
    </${tag}>`
    let buttons = ''
    if (s === data.me && (data.owner || game === 'junqi')) {
      buttons = '<button data-room="rename">改昵称</button>'
    } else if (data.owner && !fixedSeats) {
      if (ai) buttons = (data.code ? `<button data-room="reserve-code" aria-label="${label} 房号邀请">房号邀请</button>` : '') +
        `<button data-room="reserve" aria-label="邀请真人加入${label}">链接邀请</button>`
      else if (p.reserved)
        buttons = `<button data-room="copy">${p.byCode ? '复制房号' : '复制链接'}</button><button data-room="cancel_invite" aria-label="${label}换回 AI">换回 AI</button>`
      else buttons = `<button data-room="transfer">转让房主</button><button data-room="remove" aria-label="移出${label}玩家">移出</button>`
    }
    return `<div class="chair" data-side="${s}"><strong>${label}<small>${relation(s, data.me)}</small></strong>${info}<div class="seat-actions">${buttons}</div></div>`
  }
  function lobby() {
    const sides = Object.keys(people)
    if (data.invited) {
      panel.innerHTML = `<form id="take-seat">
        <h2>加入${esc(data.position)}</h2>
        <p><span translate="no">${esc(data.host)}</span> ${english ? 'invites you to ' : '邀请你'}${esc(t(invitationText(data, people)))}</p>
        <label>你的昵称<input name="name" required maxlength="12" autocomplete="off" placeholder="输入昵称" value="${esc(data.nickname)}"></label>
        <button class="primary-action" id="room-go">确认加入</button></form>`
      return
    }
    const { credit } = data
    const players = Object.values(people)
    const disabled = data.owner && Object.values(data.models).some(k =>
      !k || (!data.canManageModels && k === 'local') || !Object.hasOwn(data.options, k))
    const waiting = players.some((p) => p.human && !p.ready)
    const pending = players.some((p) => p.reserved)
    const free = players.filter(p => !p.human || p.byCode).length
    const open = players.filter(p => p.byCode).length
    const fill = open && data.canFill && players.every(p => !p.human || p.ready || p.byCode)
    const prompt = fixedSeats ? '请选择模型' : !data.canManageModels ? '请选择 AI 形象或邀请真人' : game === 'mafia' ? '请选择大模型或邀请真人' : '请更换已停用模型'
    const waitingConsent = data.owner && data.aiPrivacy?.allowed && data.aiPrivacy.waiting > 0
    const title = disabled ? prompt : pending ? '等待好友加入' : waiting ? '等待好友准备' : startLabel
    const billing = credit?.noCharge ? (english ? 'No credit charge' : '暂不扣积分') : (english ? 'Pay per use' : '按量计费')
    const goLabel = waitingConsent && !disabled ? privacyLabel(data.aiPrivacy)
      : data.owner ? fill && !disabled ? 'AI 补齐并开始' : title
      : people[data.me].ready ? '取消准备' : '准备'
    const blocked = data.owner && ((waiting && !fill) || disabled || credit?.error || waitingConsent)
    panel.innerHTML = `<div class="room-top"><h2>真人 VS AI <small translate="no">${esc(roomCode(data))}</small></h2>
      ${data.aiPrivacy && !data.aiPrivacy.allowed ? `<button class="ai-access" data-room="privacy" aria-haspopup="dialog" aria-label="${privacyLabel(data.aiPrivacy)}">${english ? 'AI access' : 'AI 授权'}</button>` : ''}
      <button data-room="members">成员</button><button data-room="${data.owner ? 'close' : 'leave'}">${data.owner ? '解散房间' : '离开房间'}</button></div>
      ${
        data.sizes?.length > 1
          ? `<div class="room-sizes">${[...data.sizes]
              .sort((a, b) => a - b)
              .map((n) => `<button data-size="${n}" aria-pressed="${n === sides.length}">${n} 人</button>`)
              .join('')}</div>`
          : ''
      }
      ${data.owner && !fixedSeats && free ? `<div class="room-friends"><label>房号邀请
        <select aria-label="房号邀请人数" id="room-count">${Array.from({length: free + 1}, (_, i) =>
          `<option value="${i}" ${i === open ? 'selected' : ''}>${i} 人</option>`).join('')}</select></label>
        ${open ? '<button data-room="copy-code">复制房号</button>' : ''}</div>` : ''}
      <div class="chairs">${sides.map(seatRow).join('')}</div>
      ${credit ? `<div class="room-credit" aria-live="polite">
        <span>${credit.pro ? 'Pro · ' : ''}${english?'Balance ':'余额 '}${creditNumber(credit.balance)}</span>
        ${credit.reward ? `<button type="button" data-room="claim">${claimText(credit)}</button>` : ''}
        ${credit.error ? '<strong>' + esc(credit.error) + '</strong>' : credit.points ? '<span>' + (english?'1 credit minimum':'满 1 分可开局') + '</span>' : ''}
      </div>` : ''}
      <input hidden readonly aria-label="邀请链接" id="room-link">
      <button id="room-go" class="primary-action" data-room="${data.owner ? fill ? 'fill' : 'start' : 'ready'}" ${blocked ? 'disabled' : ''}>${goLabel}${credit?.points && !disabled && !waitingConsent ? ' · ' + billing : ''}</button>`
  }
  const claim = btn => withButton(btn, () => guard(async () => {
      const response = await fetch('/api/member/credits', {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({operation:'claim'}),
      })
      if (!response.ok) throw Error((await response.json()).error || '领取失败，请重试')
      await send('read')
    }))
  async function apply(next) {
    if (next.unchanged) return
    if (next.left) return location.replace(url)
    if (next.game !== game) throw Error('请使用对应游戏的邀请链接')
    // A live room on an older server may already have the account photo but
    // still send the original placeholder. Never substitute a login identifier.
    const host = next.seats?.[next.me]
    if (next.owner && host?.host && host.avatar && host.name === '房主' && !host.alias) {
      hostNickname ??= fetch('/api/hub/navigation', { cache: 'no-store', signal: AbortSignal.timeout(3000) })
        .then(res => res.json()).then(({ account }) => account?.name).catch(() => '')
      const nick = await hostNickname
      if (nick && !Object.values(next.seats).some(p => p.name.toLowerCase() === nick.toLowerCase())) host.name = nick
    }
    const old = data
    if (!old) {
      const back = document.querySelector('a:is([href="/"], [href="/en/"], [href="/zh-hant/"])[aria-label]')
      if (back) {
        back.href = localPath('/rooms#lobby')
        back.title = '房间大厅'
        back.setAttribute('aria-label', back.title)
      }
    }
    data = next
    id = next.id || id
    if (next.invited) data.me = next.seat
    else if (!old || old.invited) window.history.replaceState(null, '', path(id))
    people = roomPlayers(next.seats, next.canManageModels)
    if (next.offers) for (const [s, model] of Object.entries(next.models)) {
      const offer = next.offers[model]
      if (offer) people[s].detail = offerLabel(offer)
      else if (model && !Object.hasOwn(next.options, model)) people[s].detail = english ? 'Choose again' : '请重新选择'
    }
    if (old?.ticket !== next.ticket || JSON.stringify(old?.offers) !== JSON.stringify(next.offers)) picker.close()
    panel.hidden = !!next.state
    if (!panel.hidden) {
      const scroll = panel.querySelector('.chairs')?.scrollTop || 0
      const editor = panel.querySelector('#rename-seat')
      lobby()
      const list = panel.querySelector('.chairs')
      if (list) list.scrollTop = scroll
      if (editor && (next.owner || game === 'junqi') && next.me === old.me && people[next.me].name === old.seats[old.me].name) {
        panel.querySelector('[data-side="' + next.me + '"]').replaceChildren(editor)
        editor.elements.name.focus({ preventScroll: true })
      }
    }
    social.update(next)
    await update(next, old)
    document.getElementById('live-credits')?.remove()
    const usage = next.usageCredit
    if (usage && next.owner) {
      const line = document.createElement('div')
      line.id = 'live-credits'
      line.classList.toggle('low', usage.low)
      line.innerHTML = '<span>' + (english ? 'Balance ' : '余额 ') + creditNumber(usage.balance) + '</span>' +
        '<span>' + (english ? 'Used ' : '本局消耗 ') + creditNumber(usage.spent) + '</span>' +
        (usage.reward ? '<button type="button">' + (english ? 'Claim' : '领取') + '</button>' :
          usage.low ? '<strong>' + (english ? 'Low balance' : '余额不足 5 分') + '</strong>' : '')
      line.querySelector('button')?.addEventListener('click', e => claim(e.currentTarget))
      panel.after(line)
    }
    gameReady()
  }
  async function enter() {
    if (!id && params.get('play') === 'new') {
      const index = await request('index', { game })
      if (!index.owner) return false
      await apply(await request('create', newRoom(index, game)))
      return true
    }
    if (id) await poll()
    else {
      try {
        const table = await request('enter', { game })
        if (table.choose) {
          location.replace(localPath('/rooms?choose=' + game + '#lobby'))
          return true
        }
        if (!table.id) return false
        await apply(table)
      } catch (e) {
        // A previous server can still be finishing a live game while new
        // assets are served. It rejects the unrecognized action with 403.
        if (!e.forbidden || e.code) throw e
        const index = await request('index', { game })
        const matches = (index.rooms || []).filter(r => r.game === game)
        if (matches.length > 1) {
          location.replace(localPath('/rooms?choose=' + game + '#lobby'))
          return true
        }
        id = matches[0]?.id || index.joined
        if (id) await poll()
        else if (index.owner) await apply(await request('create', { game, size: index.games[game].sizes[0], name: '房主' }))
        else return false
      }
    }
    return true
  }
  // Interactive games can keep input live during the network read. Only the
  // application of a changed snapshot needs to serialize with the renderer.
  let reading
  async function snapshot(read, reconnecting) {
    // Recheck the seat with a full read. Never replay a move, join or chat.
    const body = { id, invite: data ? undefined : invitation, seen: reconnecting ? undefined : data?.stamp }
    const delays = [350, 1000]
    for (let attempt = 0; reading === read; attempt++) {
      try {
        return await request('read', body, read.signal)
      } catch (e) {
        if (!e.forbidden || attempt >= delays.length ||
            ['room_unavailable', 'invite_invalid'].includes(e.code)) throw e
        delete body.seen
        await new Promise(resolve => setTimeout(resolve, delays[attempt]))
      }
    }
  }
  async function poll(commit = fn => fn(), reconnecting = false) {
    if (!id || data?.invited || (errorDialog.open && !reconnecting)) return
    const read = new AbortController()
    reading = read
    try {
      const next = await snapshot(read, reconnecting)
      if (reading !== read || next.unchanged) return
      await commit(() => {
        if (reading !== read) return
        if (reconnecting) errorDialog.close()
        return apply(next)
      })
    } catch (e) {
      if (reading !== read) return
      if (!e.forbidden && !reconnecting) throw e
      social.stop()
      picker.close()
      errorDialog.querySelector('p').textContent = t(e.forbidden ? e.message : '无法读取房间')
      reconnect.hidden = false
      gameReady()
      if (!errorDialog.open) errorDialog.showModal()
    } finally {
      if (reading === read) reading = null
    }
  }
  async function send(action, extras = {}) {
    reading?.abort()
    reading = null
    await apply(await request(action, { id, ticket: data.ticket, closeVersion: data.closeVersion, ...extras }))
  }
  function choose(s) {
    if (!data.owner || !Object.hasOwn(data.models || {}, s)) return
    const ticket = data.ticket
    const live = game === 'mafia' && data.phase === 'playing'
    const set = (model, all = false) => {
      if (data.ticket !== ticket) return notice('座位已变化，请重新选择')
      guard(async () => {
        await send('model', { seat: s, model, all, ticket })
        if (live) notice(wing(s) + ' · ' + t('模型已更换'))
      })
    }
    picker.open({
      title: live ? t('更换本局模型') + ' · ' + wing(s) + ' ' + people[s].name : '选择' + wing(s) + '选手',
      seatActions: fixedSeats || live || data.paused ? [] : [
        { label: '我坐' + wing(s), run: () => guard(() => send('swap', { seat: s, ticket })) },
        { label: '链接邀请', run: () => guard(() => send('reserve', { seat: s, ticket })) },
        ...(data.code ? [{ label: '房号邀请', run: () => guard(() => send('reserve', { seat: s, ticket, byCode: true })) }] : []),
      ],
      current: data.models[s],
      models: data.options,
      offers: data.offers, pro: data.credit?.pro,
      localName: data.canManageModels && Object.hasOwn(data.options, 'local') ? undefined : '',
      assignments: game === 'mafia' ? Object.entries(data.models).map(([seat, key]) => ({
        key, position: wing(seat), name: people[seat].name, current: seat === s,
      })) : [],
      pick: set,
      pickAll: !live && !data.paused && Object.keys(data.models).length > 1 ? (k) => set(k, true) : null,
      applyAllLabel: '应用到全部 AI',
      owner: Boolean(data.canManageModels),
      onManage: data.canManageModels ? manage : null,
    })
  }
  async function copy(seat) {
    const byCode = people[seat].byCode
    const value = byCode ? data.code : (data.origin || location.origin) + path(id) + '#invite=' + data.invites[seat]
    try {
      await navigator.clipboard.writeText(value)
      notice(byCode ? t('房号已复制') : wing(seat) + '邀请链接已复制')
    } catch {
      const input = $('room-link')
      if (input) {
        input.hidden = false
        input.setAttribute('aria-label', t(byCode ? '房间号' : '邀请链接'))
        input.value = value
        input.select()
      }
    }
  }
  panel.onchange = e => {
    if (e.target.id !== 'room-count') return
    const ticket = data.ticket, count = Number(e.target.value)
    guard(async () => {
      // A pending seat count can change the quote and invalidate a transfer.
      panel.inert = true
      try { await send('openSeats', { count, ticket }) }
      finally { panel.inert = false }
    })
  }
  panel.onclick = async (e) => {
    const btn = e.target.closest('button')
    if (!btn) return
    if (btn.dataset.size) {
      if (+btn.dataset.size !== Object.keys(people).length)
        withButton(btn, () => guard(() => send('size', { size: +btn.dataset.size })))
      return
    }
    if (btn.dataset.model) return choose(btn.dataset.model)
    const action = btn.dataset.room
    if (!action) return
    const seat = btn.closest('[data-side]')?.dataset.side
    if (action === 'claim') return claim(btn)
    if (action === 'privacy') return privacy()
    if (data.aiPrivacy && !data.aiPrivacy.allowed &&
        (action === 'start' || action === 'fill' || (action === 'ready' && !people[data.me].ready))) return privacy()
    if (action === 'members') return social.show()
    if (action === 'copy-code') return copy(Object.keys(people).find(s => people[s].byCode))
    if (action === 'copy') return copy(seat)
    if (action === 'reserve-code') {
      const ticket = data.ticket
      return withButton(btn, () => guard(() => send('reserve', { seat, ticket, byCode: true })))
    }
    if (action === 'rename') {
      const chair = btn.closest('.chair')
      const editor = document.createElement('form')
      editor.id = 'rename-seat'
      editor.innerHTML = `<input name="name" value="${esc(people[data.me].name)}" maxlength="12" aria-label="你的昵称" required><button>保存</button><button type="button">取消</button>`
      // Preserve game-specific lobby controls, including the selected script.
      const cancel = () => { editor.closest('.chair').outerHTML = seatRow(data.me) }
      editor.querySelector('button[type=button]').onclick = cancel
      editor.onkeydown = (event) => {
        if (event.key === 'Escape') cancel()
      }
      chair.replaceChildren(editor)
      editor.elements.name.select()
      return
    }
    const { ticket, closeVersion } = data
    const points = data.credit?.points, rateVersion = data.credit?.version
    if (action === 'transfer' && !await confirmAction({
      title: t('转让房主') + ' · ' + people[seat].name,
      message: game === 'mafia' ? '对方将可以管理座位、开局和解散房间。已选模型将清空。' : '对方将可以管理座位、开局和解散房间。云端模型将改为本地策略。', action: '转让房主',
    })) return
    if (action === 'fill' && !await confirmAction({
      title: 'AI 补齐并开始？', message: '未入座的房号邀请将失效。', action: '开始游戏',
    })) return
    if (action === 'close' && !await confirmAction({
      title: '解散房间？', message: '所有玩家将离开房间，邀请链接立即失效。', action: '解散房间',
    })) return
    if (action === 'remove' && !await confirmAction({
      title: english ? 'Remove ' + people[seat].name + '?' : '移出「' + people[seat].name + '」？',
      message: '该座位将由 AI 接替。', action: '移出玩家',
    })) return
    if (ticket !== data.ticket) return notice(t('座位已变化，请确认最新房间'))
    if (action === 'fill') return withButton(btn, () => guard(() => send('start', { ticket, fill: true, points, rateVersion })))
    withButton(btn, () => guard(() => send(action, { seat, ticket, closeVersion, rateVersion, points: action === 'start' ? points : undefined, ready: !people[data.me].ready })))
  }
  panel.onsubmit = (e) => {
    e.preventDefault()
    const name = e.target.elements.name.value
    const rename = e.target.id === 'rename-seat'
    withButton(e.submitter || e.target.querySelector('button'), () => guard(() =>
      rename ? send('rename', { name }) : send('join', { invite: invitation, name, seat: data.seat })))
  }
  function pollDelay(active = 650) {
    if (!id || data?.invited || errorDialog.open) return 0
    if (data?.phase === 'finished') return game === 'mafia' ? 2000 : 8000
    if (game === 'mafia' && data?.state?.phase === 'day_speech' && !data.paused && !data.prompt &&
        !data.thinking && !data.seats[data.state.speaker]?.human) return Math.min(active, 300)
    // A host with an all-AI roster is the only possible source of seat changes.
    // Reserving a seat immediately restores the multiplayer cadence.
    if (data?.phase === 'lobby' && data.owner &&
        !Object.values(data.seats).some(p => p.human && !p.host)) return 5000
    return active
  }
  return {
    enter,
    poll,
    pollDelay,
    choose,
    send,
    query: (action, fields = {}) => request(action, { id, match: data.match, ...fields }),
    configure(action, fields, ticket) {
      return guard(() => send(action, { ...fields, ticket }))
    },
    get people() {
      return people
    },
    get data() {
      return data
    },
    get id() {
      return id
    },
    act: (choice, text = '') => send('act', { choice, text, ticket: data.prompt.ticket }),
  }
}

// Games keep their own renderer, sound and input handlers. Serialize polls
// with actions so an older read never replaces a newer move or a seat change.
export function mountRoom({ game, picker, notice, manage, update, exit, fixedSeats }) {
  const home = localPath('/games/' + game)
  let pending = Promise.resolve(),
    active = false, timer, polling = false
  function guard(fn) {
    pending = pending.then(fn).catch((error) => notice(error.message))
    return pending
  }
  function updateRoom(next, old) {
    document.body.dataset.room = next.phase || 'invite'
    $('room-reset').hidden = !next.owner || !next.state
    $('room-resume').hidden = !next.owner || !next.paused
    $('room-exit').hidden = false
    schedule()
    return update(next, old, table)
  }
  const table = createRoomTable({ game, guard, picker, notice, manage, fixedSeats, update: updateRoom })
  $('room-reset').onclick = () => {
    const { phase, closeVersion } = table.data
    return withButton($('room-reset'), () => guard(async () => {
      if (phase === 'finished' || await confirmReset(table.data)) await table.send('reset', { closeVersion })
    }))
  }
  $('room-resume').onclick = () => withButton($('room-resume'), () => guard(() => table.send('resume')))
  $('room-exit').onclick = () => location.assign(home)
  function schedule() {
    clearTimeout(timer)
    const delay = table.pollDelay()
    if (active && !polling && !document.hidden && delay) timer = setTimeout(tick, delay)
  }
  async function tick() {
    if (polling || document.hidden || !active || !table.pollDelay()) return
    polling = true
    try {
      await guard(table.poll)
    } finally {
      polling = false
      schedule()
    }
  }
  window.addEventListener('online', tick)
  window.addEventListener('pageshow', e => { if (e.persisted) tick() })
  document.addEventListener('visibilitychange', () => {
    clearTimeout(timer)
    if (!document.hidden && table.data) tick()
  })
  async function open() {
    if (active) return
    active = true
    try {
      if (!(await table.enter())) {
        active = false
        return exit()
      }
      schedule()
    } catch (e) {
      active = false
      $('room-error').querySelector('p').textContent = e.message
      gameReady()
      $('room-error').showModal()
    }
  }
  return {
    open,
    requested: params.has('play') || params.has('room'),
    get active() {
      return active
    },
    get data() {
      return table.data
    },
    get people() {
      return table.people
    },
    refresh: () => guard(table.poll),
    change(action, extras = {}) {
      const { closeVersion, match } = table.data
      return guard(() => table.send(action, { closeVersion, match, ...extras }))
    },
    query: table.query,
    act(choice, text) {
      const ticket = table.data.prompt?.ticket
      if (!ticket) return
      return guard(() => {
        if (ticket === table.data.prompt?.ticket) return table.act(choice, text)
      })
    },
  }
}
