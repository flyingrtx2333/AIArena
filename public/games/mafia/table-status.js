import { english, t } from '/shared/locale.js'
import { escHtml as esc } from '/shared/providers-modal.js'
import { icon } from './icons.js'
import { boardName, defaultLineup, specialNames, winRules } from './lobby.js'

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

export function createTableStatus() {
  const button = document.getElementById('core-stats')
  const card = document.getElementById('table-lineup')
  let current, content, hideTimer, pinned = false
  function close() {
    clearTimeout(hideTimer)
    pinned = false
    card.hidden = true
    button.setAttribute('aria-expanded', 'false')
  }
  function refreshCard() {
    const html = lineupCard(current, winRules[current.state.win_rule] || winRules.parity)
    if (html !== content) {
      card.innerHTML = content = html
    }
  }
  function open() {
    if (!current || button.hidden) return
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

  const updateTurn = createTurnMarker()
  return view => {
    if (current?.match.id !== view.match.id || button.hidden) close()
    current = view
    const { state, lobby, people } = view
    const rule = winRules[state.win_rule] || winRules.parity
    const count = lobby
      ? Object.values(people).filter(p => p.human && !p.reserved).length + ' 位真人'
      : state.seats.filter(s => state.players[s].alive).length + ' / ' + state.seats.length
    button.innerHTML = (lobby ? '' : '<span>' + rule.name + ' ·</span>') + icon('people') + count
    button.setAttribute('aria-label', t('本局阵容') + ' · ' + t(rule.name) + ' · ' + count)
    if (!card.hidden) refreshCard()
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
