import { createAnimatedSeats } from '/shared/animated-seats.js'
import { dialogue } from '/shared/actors/performance.js'
import { characters } from '/shared/model-names.js'
import { logo, portrait } from '/shared/room-players.js'
import { escHtml as esc } from '/shared/model-text.js'
import { money, signed, tone } from './market.js'

const strip = document.getElementById('traders')
const animate = createAnimatedSeats(document.getElementById('floor'))
const sideLabel = { bull: '利好', flat: '中性', bear: '利空' }
let actors = [], state, moment, take = 0, thinking = [], subject

export function rank(st, seat) {
  return 1 + Object.values(st.players).filter(p => p.equity > st.players[seat].equity).length
}

function stanceBadge(st, seat, me) {
  const sentDm = me && st.log.some(r => r.day === st.day && r.kind === 'dm' && r.seat === seat && r.to === me)
  const claim = [...st.log].reverse().find(r => r.day === st.day && r.kind === 'news' && r.seat === seat)
  const parts = []
  if (claim && st.stocks[claim.stock]) {
    const label = sideLabel[claim.side]
    parts.push(`<span class="stance ${claim.side}" title="${esc(st.stocks[claim.stock].name)} · ${label}">${esc(claim.stock)} · ${label}</span>`)
  }
  if (sentDm) {
    parts.push(`<span class="dm-badge">私聊你</span>`)
  }
  if (!parts.length) return ''
  return `<span class="badges">${parts.join('')}</span>`
}

export function drawSeats(st, people, me, key, recipient = '', godView = false) {
  state = st
  moment = key + ':' + st.turn
  subject = null
  thinking = st.thinking || []
  const traders = me ? st.seats.filter(s => s !== me) : [...st.seats]
  strip.style.setProperty('--seats', String(traders.length))
  strip.innerHTML = traders.map(s => {
    const p = people[s] || { name: st.players[s].name, detail: '' }
    const { equity, alive } = st.players[s], profit = (equity / st.capital - 1) * 100
    const name = p.avatar || p.art
    const style = characters[name]?.color || '#e9b85c'
    const detail = p.detail || ''
    const isTarget = me && st.phase === 'news' && s === recipient
    const isSpeaker = st.phase === 'news' && st.speaker === s
    const isInsider = godView && !me && !st.result && !!st.insiders?.includes(s)
    return `<button type="button" data-seat="${s}" style="--actor:${style}" class="${alive ? '' : 'out'}${isTarget ? ' dm-target' : ''}${isSpeaker ? ' is-speaker' : ''}"
        aria-label="${esc(p.name)}${detail ? ' · ' + esc(detail) : ''} · 净资产 ${money(equity)}" title="${esc(p.name)}${detail ? ' ' + esc(detail) : ''}">
      <span class="rank">#${rank(st, s)}</span>
      ${isInsider ? '<span class="insider-flag" aria-hidden="true">内幕</span>' : ''}
      <span class="figure">${characters[name] ? `<canvas width="160" height="217" aria-hidden="true" data-actor="${name}"></canvas>` : portrait(p)}</span>
      <span class="trader-data">
        <span class="trader-head"><b translate="no">${p.model && p.model !== 'local' ? logo(p) : ''}${esc(p.name)}</b></span>
        <strong>${Math.round(equity).toLocaleString('en-US')}</strong>
        <small class="${tone(profit)}">${alive ? signed(profit) + '%' : '爆仓'}</small>
        ${stanceBadge(st, s, me)}
        <span class="thinking">思考中<i></i><i></i><i></i></span>
      </span>
      <span class="dm-flag" aria-hidden="true">私聊对象</span>
    </button>`
  }).join('')
  actors = traders.map((seat, i) => {
    const panel = strip.children[i].querySelector('canvas')
    return { seat, name: panel?.dataset.actor, panel, side: i >= traders.length / 2 ? 1 : 0, node: strip.children[i] }
  })
  paint()
}

export function markRecipient(recipient) {
  for (const el of strip.querySelectorAll('[data-seat]')) {
    el.classList.toggle('dm-target', !!recipient && el.dataset.seat === recipient)
  }
}

export function attention(pending) {
  thinking = pending
  paint()
}

export function closeup(shot, canvas) {
  subject = shot && { ...shot, canvas }
  take++
  paint()
}

function paint() {
  const speaker = subject?.seat
  const line = dialogue(subject?.speech || '', 5)
  const cast = actors.map(a => {
    const featured = speaker === a.seat
    const waiting = thinking.includes(a.seat) && !(featured && line.text)
    a.node.classList.toggle('is-thinking', waiting)
    a.node.classList.toggle('on-air', featured)
    return { ...a, thinking: waiting, feature: featured ? subject.canvas : null, cueKey: moment + ':' + take }
  })
  animate(cast, moment, (seat, now) => {
    const player = state.players[seat]
    const gain = state.phase === 'trade' ? 0 : player.change
    const speaking = seat === speaker && !!line.text
    const listening = !speaking && subject?.kind === 'news'
    const effect = gain > 0 ? 'clear' : gain < 0 ? 'hit' : ''
    return {
      turn: state.turn, start: now, rate: 1, impact: 0, power: .65,
      line: speaking ? line : dialogue(), reply: listening ? line : dialogue(),
      sight: listening ? [.6 * Math.sign(state.seats.indexOf(speaker) - state.seats.indexOf(seat)), 0] : undefined,
      effect: speaking ? subject.side === 'bear' ? 'attack' : '' : subject?.kind === 'thinking' ? '' : effect,
      outcome: state.winner === seat ? 'win' : !player.alive ? 'loss' : '',
      reaction: speaking ? subject.side === 'bull' ? 'smug' : 'wary' : gain > 0 ? 'smug' : gain < 0 ? 'wary' : '',
    }
  })
}
