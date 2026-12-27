import { escHtml as esc } from '/shared/providers-modal.js'
import { localPath, t } from '/shared/locale.js'
import { portrait } from '/shared/room-players.js'
import { replayLink } from '/shared/replay.js'
import { specialNames } from './lobby.js'

const $ = id => document.getElementById(id)
const store = (key, value) => {
  try {
    if (value === undefined) return JSON.parse(sessionStorage.getItem(key))
    if (value === null) sessionStorage.removeItem(key)
    else sessionStorage.setItem(key, JSON.stringify(value))
  } catch { return null }
}
const prefix = r => 'mafia.' + r.match + '.' + r.me + '.'
const speech = r => r.state.phase === 'day_speech' && r.prompt?.limit === 260
const others = r => Object.keys(r.seats).filter(s => s !== r.me)
const seatOptions = r => others(r).map(s =>
  `<option translate="no" value="${s}">${esc(r.seats[s].name)}</option>`).join('')

function dialog(id, title, html) {
  $(id)?.close()
  const el = document.createElement('dialog')
  el.className = 'council-dialog'
  el.id = id
  el.setAttribute('aria-labelledby', id + '-title')
  el.innerHTML = `<header><h2 id="${id}-title">${title}</h2>
    <button type="button" aria-label="关闭">×</button></header>${html}`
  el.querySelector('button').onclick = () => el.close()
  el.onclose = () => el.remove()
  document.body.append(el)
  el.showModal()
  return el
}

function notes(r, seat) {
  const key = prefix(r) + 'notes'
  const data = store(key) || {}
  const options = ['未判断','可信','可疑','狼人','村民',...r.lineup.specials.map(s => specialNames[s])]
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
    data[row.dataset.player] = { guess: row.querySelector('select').value, note: row.querySelector('input').value }
    store(key, data)
  }
  if (seat) panel.querySelector('[data-player="'+seat+'"] input')?.focus()
}

function thread(rows, names, seats = {}, me = '') {
  if (!rows.length) return '<li class="chat-empty"><b>赛后圆桌</b><span>这局最想问谁？直接开口，相关选手会接话</span></li>'
  return rows.map(row => {
    const person = seats[row.seat], mine = row.seat === me
    const directed = row.to ? [row.to] : row.responders || []
    return `<li class="chat-message ${mine ? 'mine' : ''} ${row.error ? 'failed' : ''}">
      <span class="chat-avatar">${person ? portrait(person) : esc((names[row.seat] || '?').slice(0, 1))}</span>
      <div class="chat-message-main"><div class="chat-meta"><strong translate="no">${person && !mine ? '<button type="button" class="chat-mention" data-chat-target="'+row.seat+'" title="追问此玩家">'+esc(names[row.seat] || '未知')+'</button>' : esc(names[row.seat] || '未知')}</strong>
        ${person ? '<em>'+ (person.human ? '真人' : 'AI') +'</em>' : ''}
        ${directed.length ? '<small translate="no"> → '+esc(directed.map(s => names[s]).filter(Boolean).join('、'))+'</small>' : ''}
        ${row.local ? '<em>本地记录</em>' : row.assisted ? '<em>备用模型</em>' : ''}</div>
        <div class="chat-bubble">${esc(row.text)}</div></div></li>`
  }).join('')
}

export function archivedDiscussion(rows, names) {
  dialog('council-chat', '赛后讨论记录', `<p class="chat-intro">本局已归档 · 保留真实的赛后对话</p><ol>${thread(rows, names)}</ol>`)
}

function discuss(r, room, target = '') {
  const panel = dialog('council-chat', '赛后讨论', `<p class="chat-intro">赛后自由聊 · 和本局选手一起复盘</p>
    <ol aria-live="polite" aria-label="讨论记录"></ol>
    <div class="chat-status"><small role="status"></small><small class="chat-budget"></small></div>
    <form><div class="chat-routing"><label>回复对象 <select aria-label="提问对象"><option value="">智能接话</option>${seatOptions(r)}</select></label>
      <span>每次最多 2 位 AI</span></div>
      <div class="chat-ballot" hidden></div>
      <input required maxlength="260" placeholder="开局为什么要打我？" autocomplete="off" aria-label="讨论内容">
      <button class="gold">发送</button></form>`)
  const form = panel.querySelector('form'), text = form.querySelector('input'), to = form.querySelector('select')
  const button = form.querySelector('button'), list = panel.querySelector('ol'), label = panel.querySelector('[role=status]')
  const names = Object.fromEntries(Object.entries(r.seats).map(([s,p]) => [s,p.name]))
  const draft = prefix(r) + 'discussion'
  const save = () => store(draft, { to: to.value, text: text.value })
  const saved = store(draft)
  to.value = target || saved?.to || ''
  text.value = saved?.text || ''
  let timer, seq = 0, pending = [], error = '', count = -1, remaining = 12, sending = false, requestId = '', requestKey = ''
  function paint() {
    const p = r.seats[to.value]
    const ballot = panel.querySelector('.chat-ballot')
    ballot.hidden = !p
    if (p) {
      const votes = r.state.log.filter(row => row.seat === to.value && row.type === 'vote' && !row.secret)
        .map(row => 'D' + row.day + ' → ' + (names[row.target] || t('弃票')))
      ballot.textContent = [names[to.value], t(r.state.players[to.value].role_name), ...votes].join(' · ')
    }
    button.textContent = t(!p || p.human ? '发送' : p.model === 'local' ? '查记录' : '提问')
    label.textContent = error || (pending.length ? pending.map(s => names[s]).join('、') + ' ' + t('正在回答…') :
      p?.model === 'local' ? t('本地选手仅展示本局公开记录') : t('同桌可见，随私人回放保存'))
    panel.querySelector('.chat-budget').textContent = '剩余 AI 回复 ' + remaining + ' 次'
    button.disabled = sending || pending.length > 0
    panel.classList.toggle('chat-waiting', pending.length > 0)
  }
  form.oninput = () => { save(); error = ''; paint() }
  list.onclick = e => {
    const target = e.target.closest('[data-chat-target]')?.dataset.chatTarget
    if (!target) return
    to.value = target
    save()
    paint()
    text.focus()
  }
  panel.addEventListener('close', () => clearTimeout(timer))
  async function refresh(post = false) {
    clearTimeout(timer)
    const n = ++seq
    const value = text.value, selected = to.value
    if (post) {
      const key = selected + '\n' + value
      if (key !== requestKey || !requestId) {
        requestKey = key
        requestId = crypto.randomUUID()
      }
      sending = true
      paint()
    }
    try {
      const result = await room.query(post ? 'discuss' : 'discussion', { match: r.match,
        ...(post ? { to: selected, text: value, request_id: requestId } : {}) })
      if (n !== seq || !panel.open) return
      const near = list.scrollHeight - list.clientHeight - list.scrollTop < 60
      if (count !== result.messages.length) {
        count = result.messages.length
        list.innerHTML = thread(result.messages, names, r.seats, r.me)
        if (near || post) list.scrollTop = list.scrollHeight
      }
      store(prefix(r) + 'read', result.messages.length)
      markDiscussion(0)
      pending = result.pending_seats || (result.pending ? [result.pending] : [])
      remaining = result.remaining ?? remaining
      if (post) {
        requestId = requestKey = ''
        if (text.value === value) text.value = ''
        error = ''
        save()
        text.focus()
      }
    } catch (e) {
      if (n === seq) error = t(e.message)
    } finally {
      if (n === seq && panel.open) {
        sending = false
        paint()
        timer = setTimeout(refresh, pending.length ? 1100 : 3000)
      }
    }
  }
  paint()
  refresh()
  text.focus()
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
  } else if (input && speech(r)) {
    const queued = store(prefix(r) + 'question')
    if (queued?.day === r.state.day) input.value = queued.text
    store(prefix(r) + 'question', null)
  }
  form.addEventListener('input', () => store(key, { ticket:r.prompt.ticket,
    choice:form.elements.choice?.value, text:input?.value || '' }))
  input?.dispatchEvent(new Event('input', { bubbles:true }))
}

export function privateControls(r, room) {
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
  const available = r.state.phase === 'day_speech' && alive && (r.floor || writing || r.requested)
  const action = $('room-actions')
  const form = $('move')
  if (form?.dataset.ticket) restore(form, r)
  else store(prefix(r) + 'move', null)
  if (r.state.phase !== 'day_speech') store(prefix(r) + 'question', null)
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
    } else {
      const key = prefix(r) + 'question'
      store(key, { day:r.state.day, text:name })
      if (!r.requested) room.change('raise', { match:r.match, floor:r.floor })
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
  } else if (available && !writing && !r.requested) {
    const button = document.createElement('button')
    button.id = 'raise-hand'
    button.textContent = t('举手发言')
    button.onclick = () => room.change('raise', { match:r.match, floor:r.floor })
    action.append(button)
  }
}
