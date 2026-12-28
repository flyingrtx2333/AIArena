import { escHtml as esc } from '/shared/providers-modal.js'
import { english, localPath, t } from '/shared/locale.js'
import { portrait } from '/shared/room-players.js'
import { replayLink } from '/shared/replay.js'
import { icon } from './icons.js'
import { defaultLineup, specialNames } from './lobby.js'

const $ = id => document.getElementById(id)
const store = (key, value) => {
  try {
    if (value === undefined) return JSON.parse(sessionStorage.getItem(key))
    if (value === null) sessionStorage.removeItem(key)
    else sessionStorage.setItem(key, JSON.stringify(value))
  } catch { return null }
}
const prefix = r => 'mafia.' + r.match + '.' + r.me + '.'
const speech = r => r.state.phase === 'day_speech' && !!r.prompt?.text
const others = r => Object.keys(r.seats).filter(s => s !== r.me)
const seatOptions = r => others(r).map(s =>
  `<option translate="no" value="${s}">${esc(r.seats[s].name)}</option>`).join('')

function dialog(id, title, html, meta = '') {
  $(id)?.close()
  const el = document.createElement('dialog')
  el.className = 'council-dialog'
  el.id = id
  el.setAttribute('aria-labelledby', id + '-title')
  el.innerHTML = `<header><h2 id="${id}-title">${title}</h2>${meta}
    <button type="button" aria-label="关闭">×</button></header>${html}`
  el.querySelector('button').onclick = () => el.close()
  el.onclose = () => el.remove()
  document.body.append(el)
  el.showModal()
  return el
}

function guesses(r) {
  const deck = r.lineup || defaultLineup(Object.keys(r.seats).length)
  return ['未判断','可信','可疑','狼人','村民',...deck.specials.map(s => specialNames[s])]
}
const markKey = r => prefix(r) + 'notes'
const marks = r => store(markKey(r)) || {}

function updateNote(r, seat, patch) {
  const data = marks(r)
  data[seat] = { ...data[seat], ...patch }
  store(markKey(r), data)
  const button = document.querySelector(`#table-seats [data-mark-seat="${seat}"]`)
  if (button) paintMark(button, r, data[seat])
}

function paintMark(button, r, { guess = '未判断', note } = {}) {
  const seat = button.dataset.markSeat
  const label = r.seats[seat].name + ' · ' + t('身份猜测') + ' · ' + t(guess)
  button.setAttribute('aria-label', label)
  button.title = label
  button.dataset.markValue = guess
  button.toggleAttribute('data-written', !!note?.trim())
  button.textContent = ({未判断:'?',可信:'信',可疑:'疑',女巫:'巫',村民:'民'})[guess] || guess[0]
}

let closeMark
function quickNote(r, button) {
  if (button.getAttribute('aria-expanded') === 'true') return closeMark()
  closeMark?.()
  const seat = button.dataset.markSeat
  const { guess = '未判断', note = '' } = marks(r)[seat] || {}
  const menu = document.createElement('section')
  menu.id = 'quick-note'
  menu.setAttribute('role','dialog')
  menu.setAttribute('aria-labelledby','mark-name')
  menu.setAttribute('popover','manual')
  menu.innerHTML = `<header><b translate="no" id="mark-name">${esc(r.seats[seat].name)}</b>
    <small>仅自己可见</small><button aria-label="关闭">×</button></header>
    <div>${guesses(r).map(o => `<button data-mark="${o}" aria-pressed="${o === guess}">${o === '未判断' && o !== guess ? '清除标记' : o}</button>`).join('')}</div>
    <input maxlength="160" aria-label="笔记" placeholder="记下发言或票型">`
  const listeners = new AbortController()
  const { signal } = listeners
  function close() {
    listeners.abort()
    menu.remove()
    button.setAttribute('aria-expanded','false')
    closeMark = null
  }
  closeMark = close
  function place() {
    const box = button.getBoundingClientRect()
    if (!box.width) return close()
    const { offsetLeft:left, offsetTop:top, width, height } = window.visualViewport
    const w = menu.offsetWidth, h = menu.offsetHeight
    const x = box.left < left + width/2 ? box.right + 6 : box.left - w - 6
    const y = box.top + (box.height - h)/2
    const px = Math.max(left+6, Math.min(x, left+width-w-6))
    let py = Math.max(top+6, Math.min(y, top+height-h-6))
    // Keep the current line readable while noting what a speaker said.
    const bubble = $('speech-bubble')?.getBoundingClientRect()
    if (bubble?.width && px < bubble.right && px+w > bubble.left && py < bubble.bottom && py+h > bubble.top) {
      const above = Math.min(bubble.top,box.top) - h - 6
      const below = Math.max(bubble.bottom,box.bottom) + 6
      if (above >= top+6 && (box.top < bubble.top || below+h > top+height-6)) py = above
      else if (below+h <= top+height-6) py = below
    }
    menu.style.left = px+'px'
    menu.style.top = py+'px'
  }
  const input = menu.querySelector('input')
  input.value = note
  input.oninput = () => updateNote(r, seat, { note:input.value })
  menu.onclick = e => {
    const item = e.target.closest('button')
    if (!item) return
    if (item.dataset.mark) updateNote(r, seat, { guess:item.dataset.mark })
    close()
    button.focus({preventScroll:true})
  }
  menu.onkeydown = e => {
    e.stopPropagation()
    if (e.key === 'Escape' || (e.key === 'Enter' && e.target === input && !e.isComposing)) {
      e.preventDefault()
      close()
      button.focus({preventScroll:true})
    }
  }
  document.addEventListener('pointerdown', e => {
    if (!menu.contains(e.target) && !button.contains(e.target)) close()
  }, {signal, capture:true})
  menu.onfocusout = e => { if (e.relatedTarget && e.relatedTarget !== button && !menu.contains(e.relatedTarget)) close() }
  window.visualViewport.addEventListener('resize',place,{signal})
  window.visualViewport.addEventListener('scroll',place,{signal})
  button.setAttribute('aria-expanded','true')
  document.body.append(menu)
  menu.showPopover?.()
  place()
  menu.querySelector('[aria-pressed=true]').focus({preventScroll:true})
}

// Separate buttons keep marking independent of seat inspection and model repair.
function seatMarks(r) {
  const table = $('table-seats')
  const layer = $('private-marks')
  if (r?.state && !r.state.result && layer?.dataset.key === markKey(r)) return
  closeMark?.()
  layer?.remove()
  if (!table || !r?.state || r.state.result) return
  const group = document.createElement('div')
  group.id = 'private-marks'
  group.dataset.key = markKey(r)
  const data = marks(r)
  for (const node of table.querySelectorAll('.seat-node:not(.mine)')) {
    const seat = node.dataset.seat
    const button = document.createElement('button')
    button.type = 'button'
    button.dataset.markSeat = seat
    button.setAttribute('aria-haspopup','dialog')
    button.setAttribute('aria-expanded','false')
    for (const axis of ['--x','--y']) button.style.setProperty(axis,node.style.getPropertyValue(axis))
    paintMark(button, r, data[seat])
    button.onclick = () => quickNote(r, button)
    group.append(button)
  }
  table.append(group)
}

function notes(r, seat) {
  const data = marks(r)
  const options = guesses(r)
  const panel = dialog('my-notes', '我的笔记', `<div class="notes-list">${others(r).map(s => {
    const p = r.seats[s]
    return `<label data-player="${s}">${portrait(p)}<b translate="no">${esc(p.name)}</b>
      ${r.state.result ? '<em>'+esc(r.state.players[s].role_name)+'</em>' : ''}
      <select aria-label="身份猜测">${options.map(o => `<option value="${o}" ${data[s]?.guess === o ? 'selected' : ''}>${o}</option>`).join('')}</select>
      <input maxlength="160" placeholder="记下发言或票型" value="${esc(data[s]?.note || '')}"></label>`
  }).join('')}</div>`)
  panel.oninput = event => {
    const row = event.target.closest('[data-player]')
    if (!row) return
    updateNote(r, row.dataset.player, { guess: row.querySelector('select').value, note: row.querySelector('input').value })
  }
  if (seat) panel.querySelector('[data-player="'+seat+'"] input')?.focus()
}

const unavailable = {
  timeout:'回复超时', rate:'请求受限', limit:'回复未完成', empty:'未收到回复',
  invalid:'回复格式异常', disabled:'模型已停用',
}

function thread(rows, { seats, state, me }, archived = false) {
  if (!rows.length) return `<li class="chat-empty">${icon('chat')}<span>聊聊这局，或点名追问</span>
    <small>智能接话每次最多邀请 2 位 AI</small></li>`
  const name = s => esc(s === me ? t('你') : seats[s]?.name || t('未知'))
  let question
  return rows.map((row, index) => {
    const person = seats[row.seat], mine = row.seat === me
    if (row.error) {
      const refill = !archived && row.to === me && question != null && rows[question].seat === me
      return `<li class="chat-failure">${person ? portrait(person) : ''}<span><b translate="no">${name(row.seat)}</b> ${t(unavailable[row.cause] || '未能回复')} · ${t('未扣次数')}</span>
        ${refill ? '<button type="button" data-refill="'+question+'" data-chat-target="'+row.seat+'">填回问题</button>' : ''}</li>`
    }
    if (person?.human) question = index
    const player = state.players[row.seat]
    const directed = row.to ? [row.to] : row.responders || []
    const author = person && !mine && !archived
      ? '<button type="button" class="chat-mention" data-chat-target="'+row.seat+'" title="'+t('点名追问')+'">'+name(row.seat)+'</button>'
      : name(row.seat)
    return `<li class="chat-message${mine ? ' mine' : ''}">
      ${person ? portrait(person) : ''}
      <div class="chat-content"><div class="chat-meta"><strong translate="no">${author}</strong>
        ${player?.role_name ? '<span class="chat-role '+player.role+'">'+esc(t(player.role_name))+'</span>' : ''}
        ${person?.human && !mine ? '<em>真人</em>' : ''}
        ${directed.length ? '<small translate="no">→ '+directed.map(s => (seats[s] ? portrait(seats[s]) : '') + name(s)).join('、')+'</small>' : ''}
        ${row.local ? '<em>本地记录</em>' : row.assisted ? '<em>备用模型</em>' : ''}</div>
        <div class="chat-text" translate="no">${esc(row.text)}</div></div></li>`
  }).join('')
}

export function archivedDiscussion({ state, people, me }) {
  dialog('council-chat', icon('history') + t('赛后讨论记录'),
    `<ol aria-label="讨论记录">${thread(state.discussion, { seats:people, state, me }, true)}</ol>`)
}

function discuss(r, room, target = '') {
  const panel = dialog('council-chat', icon('chat') + t('赛后讨论'), `
    <ol aria-live="polite" aria-label="讨论记录"></ol>
    <form>
      <div class="chat-status" role="status"></div>
      <select aria-label="提问对象" title="智能接话每次最多邀请 2 位 AI"><option value="">智能接话</option>${seatOptions(r)}</select>
      <input required maxlength="260" placeholder="聊聊这局，或点名追问" autocomplete="off" aria-label="讨论内容">
      <button class="gold">发送</button>
    </form>`, '<small class="chat-privacy">同桌可见，随私人回放保存</small><small class="chat-budget"></small>')
  const form = panel.querySelector('form'), text = form.querySelector('input'), to = form.querySelector('select')
  const button = form.querySelector('button'), list = panel.querySelector('ol'), label = panel.querySelector('[role=status]')
  const budget = panel.querySelector('.chat-budget')
  const names = Object.fromEntries(Object.entries(r.seats).map(([s,p]) => [s,p.name]))
  const draft = prefix(r) + 'discussion'
  const save = () => store(draft, { to: to.value, text: text.value,
    requestId: requestKey === to.value + '\n' + text.value ? requestId : '' })
  const saved = store(draft)
  to.value = target || saved?.to || ''
  text.value = saved?.text || ''
  let timer, seq = 0, pending = [], error = '', fetchError = '', messages, sending = false
  let requestId = saved?.requestId || '', requestKey = requestId ? saved.to + '\n' + saved.text : ''
  let follow = true, width, height
  list.onscroll = () => {
    // Resizing or wrapping text can move the scroll offset before the observer runs.
    if (width === list.clientWidth && height === list.clientHeight)
      follow = list.scrollHeight - height - list.scrollTop < 12
  }
  const stick = () => { if (follow) list.scrollTop = list.scrollHeight }
  const resize = new ResizeObserver(() => {
    width = list.clientWidth
    height = list.clientHeight
    stick()
  })
  resize.observe(list)
  // Mobile keyboards can shrink only the visual viewport, leaving a modal
  // centered behind the keyboard even with dvh units.
  const viewport = window.visualViewport
  function fit() {
    panel.style.setProperty('--chat-top', viewport.offsetTop + 'px')
    panel.style.setProperty('--chat-height', viewport.height + 'px')
  }
  if (viewport) {
    fit()
    viewport.addEventListener('resize', fit)
    viewport.addEventListener('scroll', fit)
  }
  panel.addEventListener('close', () => {
    clearTimeout(timer)
    resize.disconnect()
    viewport?.removeEventListener('resize', fit)
    viewport?.removeEventListener('scroll', fit)
  })
  function paint() {
    const p = r.seats[to.value]
    button.textContent = sending ? t('发送中…') : t(!p || p.human ? '发送' : '提问')
    button.disabled = sending || pending.length > 0 || !text.value.trim()
    panel.classList.toggle('chat-waiting', pending.length > 0)
    let status = error || fetchError
    panel.classList.toggle('chat-error', !!status)
    if (!status && pending.length) status = pending.map(s => names[s]).join('、') + ' ' + t('正在回答…')
    if (!status && p) {
      const votes = r.state.log.filter(row => row.seat === to.value && row.type === 'vote' && !row.secret)
        .map(row => '第' + row.day + '天' + ' → ' + (names[row.target] || t('弃票')))
      status = [t(r.state.players[to.value].role_name), ...votes].join(' · ')
    }
    label.classList.toggle('quiet', !status)
    const info = status || t('同桌可见，随私人回放保存')
    const faces = error || fetchError ? [] : pending.length ? pending : p ? [to.value] : []
    const markup = faces.map(s => r.seats[s] ? portrait(r.seats[s]) : '').join('') + esc(info)
    if (label.dataset.markup !== markup) {
      label.dataset.markup = markup
      label.innerHTML = markup
    }
    for (const retry of list.querySelectorAll('[data-refill]')) retry.disabled = !!text.value || sending
  }
  form.oninput = () => { save(); error = ''; paint() }
  list.onclick = e => {
    const control = e.target.closest('[data-chat-target]')
    if (!control) return
    to.value = control.dataset.chatTarget
    if (control.hasAttribute('data-refill')) text.value = messages[control.dataset.refill].text
    save()
    error = ''
    paint()
    text.focus()
  }
  async function refresh(post = false) {
    clearTimeout(timer)
    const n = ++seq
    const value = text.value, selected = to.value
    try {
      if (post) {
        const key = selected + '\n' + value
        if (key !== requestKey || !requestId) {
          // LAN HTTP has getRandomValues but no randomUUID. Reuse the ID on uncertain delivery.
          const bytes = crypto.getRandomValues(new Uint8Array(16))
          requestId = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
          requestKey = key
          save()
        }
        sending = true
        error = fetchError = ''
        paint()
      }
      const result = await room.query(post ? 'discuss' : 'discussion', { match: r.match,
        ...(post ? { to: selected, text: value, request_id: requestId } : {}) })
      if (n !== seq || !panel.open) return
      fetchError = ''
      if (messages?.length !== result.messages.length) {
        messages = result.messages
        list.innerHTML = thread(messages, r)
        stick()
      }
      store(prefix(r) + 'read', messages.length)
      markDiscussion(0)
      pending = result.pending_seats || (result.pending ? [result.pending] : [])
      budget.textContent = t('AI 回复剩余 {n} 次').replace('{n}', result.remaining)
      // A response can be lost after the server stored the question.
      if (post || (requestId && messages.some(row => row.seat === r.me && row.request_id === requestId))) {
        follow = true
        if (requestKey === to.value + '\n' + text.value) text.value = ''
        requestId = requestKey = ''
        error = ''
        save()
        if (post) text.focus()
      }
    } catch (e) {
      if (n !== seq) return
      if (post) error = t(e.message || '发送失败，请重试')
      else fetchError = t(e.message)
    } finally {
      if (n === seq && panel.open) {
        sending = false
        paint()
        if (post) stick()
        timer = setTimeout(refresh, pending.length ? 1100 : 3000)
      }
    }
  }
  paint()
  refresh()
  if (matchMedia('(pointer:fine)').matches) text.focus()
  form.onsubmit = e => { e.preventDefault(); if (!button.disabled) refresh(true) }
}

let alerts
function discussionSignal() {
  alerts?.abort()
  alerts = new AbortController()
  return alerts.signal
}

function markDiscussion(count) {
  for (const id of ['report-chat', 'room-discuss']) {
    const button = $(id)
    if (button) button.classList.toggle('unread', count > 0)
  }
}

export function finished(r, room) {
  const guests = Object.entries(r.seats).filter(([,p]) => p.human && !p.host)
  const again = r.again || []
  const agreed = again.includes(r.me)
  const missing = guests.filter(([s]) => !again.includes(s))
  const label = r.owner ? missing.length ? '等好友再战' : '再来一局' : agreed ? '取消再战' : '我想再来一局'
  $('room-actions').innerHTML = `<h3>${esc(r.state.result)}</h3>
    ${guests.length ? '<small>'+t('再战意愿')+' '+again.length+' / '+guests.length+'</small>' : ''}
    <div class="room-finished"><button id="room-again" class="gold" ${r.owner && missing.length ? 'disabled' : ''}>${label}</button>
      ${r.owner ? '<button id="room-lineup">更换阵容</button>' : ''}
      <button id="room-discuss">赛后讨论</button>
      ${r.replay_id ? '<button id="room-replay">查看回放</button>' : ''}
      <button id="room-report">终局复盘</button>
      <button id="room-home">返回大厅</button></div>`
  document.addEventListener('room-discussion', function check({ detail }) {
    if (detail.match !== r.match || !$('room-discuss')) {
      document.removeEventListener('room-discussion', check)
      return
    }
    markDiscussion(detail.count - (store(prefix(r) + 'read') || 0))
  }, { signal: discussionSignal() })
  $('room-report').onclick = () => $('report-open').click()
  if (r.replay_id) $('room-replay').onclick = () => location.assign(replayLink('mafia',r.replay_id))
  $('room-home').onclick = () => location.assign(localPath('/rooms#lobby'))
  $('room-discuss').onclick = () => discuss(r, room)
  $('room-again').onclick = () => r.owner ? room.change('rematch', { closeVersion:r.closeVersion })
    : room.change('again', { ready: !agreed, match:r.match })
  if (r.owner) $('room-lineup').onclick = () => room.change('reset', { closeVersion:r.closeVersion })
  const report = $('report-again')
  if (report) {
    report.disabled = !!(r.owner && missing.length)
    report.textContent = t(label)
  }
}

// Keep preparation separate from the submitted form, including wolf chat and last words.
const draftKey = r => prefix(r) + 'night.' + r.state.day

export function nightDraft(r) {
  const key = draftKey(r)
  if ($('night-draft')?.dataset.key === key) return
  const title = english ? 'Draft a speech' : '预写发言'
  const hint = english ? 'Private · Use on your turn' : '仅自己可见，发言时可插入'
  $('room-actions').innerHTML = `<div id="night-draft" class="speech-editor">
    <label for="night-text">${title}</label><span class="speech-count"></span>
    <textarea id="night-text" rows="2" maxlength="${r.state.speech_limit}" placeholder="${hint}"></textarea></div>`
  const panel = $('night-draft'), input = $('night-text')
  panel.dataset.key = key
  input.value = store(key) || ''
  const count = panel.querySelector('.speech-count')
  input.oninput = () => {
    count.textContent = input.value.length + ' / ' + input.maxLength
    store(key, input.value || null)
  }
  input.oninput()
}

function restore(form, r) {
  if (form.dataset.saved) return
  const key = prefix(r) + 'move'
  form.dataset.saved = key
  const draft = store(key)
  const input = form.elements.text
  if (draft?.ticket === r.prompt.ticket) {
    if (input) input.value = draft.text
    const option = [...form.querySelectorAll('input[type=radio]')].find(o => o.value === draft.choice)
    if (option) option.checked = true
  }
  const prepared = speech(r) && input && store(draftKey(r))
  if (prepared) {
    const insert = document.createElement('button')
    insert.type = 'button'
    insert.id = 'insert-draft'
    insert.textContent = english ? 'Use draft' : '插入草稿'
    insert.onclick = () => {
      if (input.value) return
      input.value = prepared
      input.dispatchEvent(new Event('input', { bubbles:true }))
      input.focus()
      store(draftKey(r), null)
      insert.remove()
    }
    form.querySelector('h3 .speech-count').before(insert)
    input.addEventListener('input', () => { insert.hidden = !!input.value })
  }
  form.addEventListener('input', () => store(key, { ticket:r.prompt.ticket,
    choice:form.elements.choice?.value, text:input?.value || '' }))
  input?.dispatchEvent(new Event('input', { bubbles:true }))
}

export function privateControls(r, room) {
  seatMarks(r)
  if (!r?.state) {
    alerts?.abort()
    markDiscussion(0)
    $('my-notes')?.close()
    $('council-chat')?.close()
    return
  }
  const bar = document.querySelector('.seat-journal .lens-bar')
  const stage = $('council-stage')
  const alive = r.state.players[r.me].alive
  const writing = speech(r)
  const available = r.state.phase === 'day_speech' && alive && writing
  const action = $('room-actions')
  const form = $('move')
  if (form?.dataset.ticket) restore(form, r)
  else store(prefix(r) + 'move', null)
  function ask(seat) {
    bar?.querySelector('.lens-close').click()
    if (r.state.result) return discuss(r, room, seat)
    const name = '@'+r.seats[seat].name+' '
    const input = writing && form?.elements.text
    if (input) {
      if (!input.value.includes(name)) {
        if (input.value.length + name.length - (input.selectionEnd-input.selectionStart) > input.maxLength) {
          input.setCustomValidity(t('字数不足，请先缩短发言'))
          input.reportValidity()
          input.setCustomValidity('')
          return
        }
        input.setRangeText(name, input.selectionStart, input.selectionEnd, 'end')
      }
      input.dispatchEvent(new Event('input', { bubbles:true }))
      input.focus()
    }
  }
  const me = $('room-role').querySelector('.my-role')
  const note = document.createElement('button')
  note.textContent = t('笔记')
  note.onclick = () => notes(r)
  me.append(note)
  if (bar) {
    bar.querySelector('.lens-actions')?.remove()
    const tools = document.createElement('div')
    tools.className = 'lens-actions'
    tools.innerHTML = '<button>笔记</button>' + (available || r.state.result ? '<button>点名追问</button>' : '')
    tools.firstElementChild.onclick = () => notes(r, stage.dataset.inspect)
    if (tools.childElementCount > 1) tools.lastElementChild.onclick = () => {
      const seat = stage.dataset.inspect
      if (seat && seat !== r.me) ask(seat)
    }
    bar.querySelector('.lens-close').before(tools)
  }
  if (!r.state.result && !r.paused && !r.prompt && !alive) {
    action.innerHTML = '<div class="after-death"><span>已出局 · 继续观战</span><button>返回大厅</button></div>'
    action.querySelector('button').onclick = () => location.assign(localPath('/rooms#lobby'))
  }
}
