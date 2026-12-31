import { createAnimatedSeats } from '/shared/animated-seats.js'
import { dialogue } from '/shared/actors/performance.js'
import { characters } from '/shared/model-names.js'
import { logo, portrait } from '/shared/room-players.js'
import { escHtml as esc } from '/shared/model-text.js'
import { money, signed, tone } from './market.js'

const strip = document.getElementById('traders')
const animate = createAnimatedSeats(strip)
export function rank(st, seat) {
  return 1 + Object.values(st.players).filter(p => p.equity > st.players[seat].equity).length
}

export function drawSeats(st, people, me, key, pending) {
  const traders = st.seats.filter(s => s !== me)
  strip.innerHTML = traders.map(s => {
    const p = people[s], {equity,alive} = st.players[s], profit = (equity/st.capital-1)*100
    const name = p.avatar || p.art
    const style = characters[name]?.color || '#e9b85c'
    const detail = p.model !== 'local' ? p.detail : ''
    return `<button type="button" data-seat="${s}" style="--actor:${style}" class="${alive?'':'out'}"
        aria-label="${esc(p.name)} · ${esc(detail)} · 净资产 ${money(equity)}" title="${esc(p.name)} ${esc(detail)}">
      <span class="figure">${characters[name] ? `<canvas width="160" height="217" aria-hidden="true" data-actor="${name}"></canvas>` : portrait(p)}</span>
      <span class="trader-data">
        <b translate="no">${logo(p)}${esc(p.name)}</b>
        <strong>${Math.round(equity).toLocaleString('en-US')}</strong>
        <small class="${tone(profit)}">${alive ? signed(profit)+'%' : '爆仓'}</small>
        <span class="rank">#${rank(st,s)}</span>
      </span>
    </button>`
  }).join('')
  const actors = traders.map((seat,i) => {
    const panel = strip.children[i].querySelector('canvas')
    return {seat, name:panel?.dataset.actor, panel, side:i>2 ? 1 : 0, thinking:pending && st.players[seat].alive}
  })
  animate(actors,key+':'+st.turn,(seat,now) => {
    const player = st.players[seat]
    const text = st.phase === 'trade' && st.log.find(r => r.day===st.day && r.kind==='news' && r.seat===seat)?.text
    const gain = st.phase === 'trade' ? 0 : player.change
    return {
      turn:st.turn, start:now, rate:1, impact:0, power:.65,
      line:dialogue(text || ''), reply:dialogue(),
      effect:gain>0 ? 'clear' : gain<0 ? 'hit' : '',
      outcome:st.winner===seat ? 'win' : !player.alive ? 'loss' : '',
      reaction:gain>0 ? 'smug' : gain<0 ? 'wary' : '',
    }
  })
}
