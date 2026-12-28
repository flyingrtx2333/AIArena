import { english, t } from '/shared/locale.js'
import { escHtml as esc } from '/shared/providers-modal.js'
import { icon } from './icons.js'
import { boardName, defaultLineup, specialNames, winRules } from './lobby.js'

const nightTitles = english ? {
  dusk: 'Night falls', wolf: 'Waiting for wolves', seer: 'Waiting for seer',
  witch: 'Witch phase', dawn: 'Waiting for dawn',
} : {
  dusk: '天黑请闭眼', wolf: '等待狼人行动', seer: '等待预言家行动',
  witch: '女巫行动阶段', dawn: '等待天亮',
}

export function nightStatus(view) {
  if (!view.me || !view.playing || view.recorded || view.action || view.state.phase !== 'night') return null
  if (view.prompt) return { title: english ? 'Your turn' : '轮到你行动', detail: view.promptTitle }
  if (view.state.dark) return { title: english ? 'Waiting for night actions' : '等待夜间行动' }
  return { title: nightTitles[view.nightStage] || (english ? 'Night in progress' : '等待夜间行动') }
}

// Measure only this viewer's wait. No server timestamps or private deadlines.
function createNightTimer() {
  const elapsed = document.getElementById('night-elapsed')
  let key, start, timer
  function tick() {
    const seconds = Math.floor((performance.now() - start) / 1000)
    elapsed.textContent = english ? 'Waiting ' + seconds + 's' : '已等待 ' + seconds + ' 秒'
  }
  return view => {
    const next = document.getElementById('council-stage').hasAttribute('data-night-wait')
      ? [view.match.id, view.state.day, view.nightStage].join('/') : null
    if (key === next) return
    key = next
    clearInterval(timer)
    elapsed.hidden = !key
    if (!key) return
    start = performance.now()
    tick()
    timer = setInterval(tick, 1000)
  }
}

// Always show the public starting deck, never a count of surviving hidden roles.
function lineupCard({ state, match, people, me }, rule) {
  const { seats, players } = state
  const size = seats.length
  const deck = state.lineup || defaultLineup(size)
  const preset = boardName(size, deck)
  const rules = [
    state.double_save && '首夜双药自救',
    size === 12 && '警长竞选 · 放逐票计 1.5 票',
  ].filter(Boolean)
  return `<header><strong>${preset || (english ? 'Custom · ' + size + ' players' : size + ' 人自定义局')}</strong>
    <b>${rule.name}</b></header>
    <div class="deck-counts">
      <span>${icon('wolf')}<span>狼人</span><b>${deck.wolves}</b></span>
      <span>${icon('people')}<span>村民</span><b>${deck.villagers}</b></span>
      <span>${icon('moon')}<span>神职</span><b>${deck.specials.length}</b></span>
    </div>
    ${deck.specials.length ? '<p class="deck-roles">' + deck.specials.map(r => specialNames[r]).join(' · ') + '</p>' : ''}
    <p>${rule.goal}</p>
    ${rules.map(text => '<p>' + text + '</p>').join('')}
    <ol>${seats.map((s, i) => {
      const out = !players[s].alive
      const name = people?.[s].reserved ? '待加入' : match.names[s]
      return `<li${out ? ' class="out"' : ''}${s === me ? ' aria-current="true"' : ''}>
        <b>${i + 1}</b><span${people?.[s].human && !people[s].reserved ? ' translate="no"' : ''}>${esc(name)}</span>
        ${out ? '<small>已出局</small>' : s === me ? '<small>我</small>' : ''}
      </li>`
    }).join('')}</ol>`
}

function tablePopup(button, card, markup) {
  let current, content, hideTimer, pinned = false
  function close() {
    clearTimeout(hideTimer)
    pinned = false
    card.hidden = true
    button.setAttribute('aria-expanded', 'false')
  }
  function refreshCard() {
    const html = markup(current)
    if (html !== content) {
      card.innerHTML = content = html
    }
  }
  function open() {
    if (!current || button.hidden) return
    for (const other of document.querySelectorAll('.stage-head [aria-expanded=true]')) {
      if (other !== button) other.dispatchEvent(new Event('dismiss'))
    }
    clearTimeout(hideTimer)
    refreshCard()
    card.hidden = false
    button.setAttribute('aria-expanded', 'true')
  }
  for (const node of [button, card]) {
    node.onpointerenter = e => { if (e.pointerType === 'mouse') open() }
    node.onpointerleave = e => {
      if (!pinned && e.pointerType === 'mouse') hideTimer = setTimeout(close, 180)
    }
  }
  button.addEventListener('dismiss', close)
  button.onclick = () => {
    if (pinned) return close()
    pinned = true
    open()
  }
  const dismiss = e => {
    if (!card.hidden && !card.contains(e.target) && !button.contains(e.target)) close()
  }
  document.addEventListener('pointerdown', dismiss)
  document.addEventListener('focusin', dismiss)
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || card.hidden) return
    e.preventDefault()
    if (card.contains(document.activeElement)) button.focus()
    close()
  })

  return view => {
    if (current?.match.id !== view.match.id || button.hidden) close()
    current = view
    if (!card.hidden) refreshCard()
  }
}

const orderTitle = english ? 'Speaking order' : '发言顺序'

function orderCard({ state, match, me, index }) {
  const order = state.speech_order
  return `<header><strong>${orderTitle}</strong><b>${index+1} / ${order.length}</b></header>
    <ol>${order.map((s,i) => {
      const label = i === index ? (english ? 'Now' : '当前') : i === index + 1 ? (english ? 'Next' : '下一位') : ''
      return `<li${i === index ? ' aria-current="step"' : i < index ? ' class="past"' : ''}>
        <b>${i+1}</b><span translate="no">${esc(match.names[s])}${s === me ? (english ? ' (you)' : '（我）') : ''}</span>
        <small>${i < index ? '✓' : label}</small></li>`
    }).join('')}</ol>`
}

function createOrder() {
  const button = document.getElementById('floor-toggle')
  const popup = tablePopup(button, document.getElementById('floor-order'), orderCard)
  return view => {
    const { state, speech, match, action } = view
    const order = state.speech_order || []
    let index = order.indexOf(speech?.seat || state.speaker)
    // The room may still be listening after a short bubble has faded. Use
    // only this frame's public cursor, never future speeches from the replay.
    if (!speech && !state.speaker && order.length && state.phase === 'day_speech') {
      const last = state.log.at(-1)
      index = last?.phase === 'day_speech' && last.type === 'speech' ? order.indexOf(last.seat)
        : last?.phase === 'day_speech' && last.type === 'pass' ? order.indexOf(last.seat) + 1 : 0
    }
    button.hidden = !order[index] || !!action || !!state.result || !!speech?.secret ||
      (state.phase !== 'day_speech' && !(speech && state.phase === 'day_vote'))
    if (!button.hidden) {
      const next = order[index+1]
      const hint = next && next === view.me ? (english ? 'You’re next' : '下一个是你')
        : next ? (english ? 'Next · ' : '下一位 · ') + match.names[next] : (english ? 'Last' : '末位')
      button.innerHTML = icon('speech') + '<span>' + orderTitle + '</span><b>' + (index+1) + '/' + order.length +
        '</b><small translate="no">' + esc(hint) + '</small>'
      button.setAttribute('aria-label', [orderTitle, (index+1) + '/' + order.length, match.names[order[index]], hint].join(' · '))
    }
    popup({...view, index})
  }
}

export function createTableStatus() {
  const button = document.getElementById('core-stats')
  const updateLineup = tablePopup(button, document.getElementById('table-lineup'),
    view => lineupCard(view, winRules[view.state.win_rule] || winRules.parity))
  const updateOrder = createOrder()
  const updateTurn = createTurnMarker()
  const updateNight = createNightTimer()
  return view => {
    updateNight(view)
    updateOrder(view)
    const { state, lobby, people } = view
    const rule = winRules[state.win_rule] || winRules.parity
    const count = lobby
      ? Object.values(people).filter(p => p.human && !p.reserved).length + ' 位真人'
      : state.seats.filter(s => state.players[s].alive).length + ' / ' + state.seats.length
    button.innerHTML = (lobby ? '' : '<span>' + rule.name + ' ·</span>') + icon('people') + count
    button.setAttribute('aria-label', t('本局阵容') + ' · ' + t(rule.name) + ' · ' + count)
    updateLineup(view)
    updateTurn(view)
  }
}

// Only this viewer's own actionable prompt can produce a marker.
function createTurnMarker() {
  const marker = document.createElement('span')
  marker.id = 'seat-turn'
  let tick
  function clear() {
    clearTimeout(tick)
    marker.parentElement?.removeAttribute('aria-describedby')
    marker.remove()
  }
  function count(until) {
    const ms = until - performance.now()
    if (ms <= 0) return clear()
    const seconds = Math.ceil(ms / 1000)
    marker.classList.toggle('urgent', seconds <= 3)
    marker.innerHTML = icon('clock') + seconds + (english ? 's' : ' 秒')
    tick = setTimeout(() => count(until), ms - (seconds - 1) * 1000)
  }
  return view => {
    if (!view.prompt || !view.playing || view.recorded) return clear()
    const seat = document.querySelector('#table-seats .mine')
    if (!seat) return clear()
    if (marker.parentElement !== seat) {
      clear()
      seat.append(marker)
      seat.setAttribute('aria-describedby', marker.id)
    } else clearTimeout(tick)
    if (view.listenUntil == null) {
      marker.removeAttribute('role')
      marker.classList.remove('urgent')
      marker.textContent = english ? 'Your turn' : '轮到你'
      return
    }
    marker.setAttribute('role', 'timer')
    count(view.listenUntil)
  }
}
