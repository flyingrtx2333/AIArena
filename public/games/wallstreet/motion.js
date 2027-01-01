import { closeup, attention } from './seats.js'
import { signed, tone } from './market.js'
import { portrait } from '/shared/room-players.js'
import { characters } from '/shared/model-names.js'
import { escHtml as esc } from '/shared/model-text.js'

const $ = id => document.getElementById(id)
const stage = $('broadcast')
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const toggle = $('btn-camera')
let auto = !reduced.matches
let state, cast, me, pending = [], clips = [], index = 0, timer, receiptTimer
let skipped = false

function updateToggle() {
  toggle.setAttribute('aria-pressed', String(auto))
  toggle.title = auto ? '关闭自动特写（快捷键 C）' : '开启自动特写（快捷键 C）'
  toggle.setAttribute('aria-label', auto ? '关闭自动特写' : '开启自动特写')
  const span = toggle.querySelector('span')
  if (span) span.textContent = auto ? '特写 开' : '特写 关'
}
updateToggle()

function flipAuto() {
  auto = !auto
  updateToggle()
  if (!auto) skip()
  else if (state) {
    skipped = false
    const rows = state.log.filter(r => r.day === state.day)
    start(rows)
  }
}
toggle.onclick = flipAuto
document.addEventListener('keydown', e => {
  if (e.key.toLowerCase() !== 'c' || e.metaKey || e.ctrlKey || e.altKey) return
  const tag = document.activeElement?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !state) return
  flipAuto()
})
reduced.addEventListener('change', () => {
  auto = !reduced.matches
  updateToggle()
  if (!auto) skip()
})

function stop() {
  clearTimeout(timer)
  clips = []
  if (!stage.hidden) {
    stage.hidden = true
    $('shot').replaceChildren()
    closeup(null)
  }
}
function skip() {
  skipped = true
  stop()
}
$('shot-skip').onclick = skip
$('shot-prev').onclick = () => show((index + clips.length - 1) % clips.length)
$('shot-next').onclick = () => show((index + 1) % clips.length)

function show(i) {
  clearTimeout(timer)
  index = i
  const shot = clips[i], person = cast[shot.seat]
  const actor = person.avatar || person.art
  const waiting = shot.kind === 'thinking'
  const talking = !!shot.speech
  const seconds = talking ? Math.max(2.2, Math.min(6, 1.05 + shot.speech.length * .15)) : 2.65
  const name = esc(person.name)
  const stock = shot.stock && state.stocks[shot.stock]
  const topic = waiting ? (state.phase === 'news' ? '盘前发言' : '同步交易') :
    shot.kind === 'dm' ? '私聊给你' : stock ? stock.name + ' · ' + ({ bull: '利好', bear: '利空', flat: '中性' })[shot.side] : shot.label
  const fig = characters[actor] ? '<canvas width="288" height="390" aria-hidden="true"></canvas>' : portrait(person)
  const wave = waiting ? '<i></i><i></i><i></i>' : ''
  stage.hidden = false
  stage.style.setProperty('--actor', characters[actor]?.color || '#e9b85c')
  stage.style.setProperty('--hold', seconds + 's')
  stage.dataset.kind = shot.kind
  $('shot').innerHTML = `<div class="lens">${fig}</div>
    <div class="statement">
      <div><b translate="no">${name}</b><span class="${shot.kind === 'dm' ? 'private' : shot.side || ''}">${esc(topic)}</span></div>
      <p class="bubble ${waiting ? 'pensive' : ''}" translate="no">${esc(shot.speech || shot.text)}${wave}</p>
    </div><div class="shot-progress"></div>`
  $('shot-number').textContent = waiting ? '等待 ' + pending.length + ' 席' : clips.length > 1 ? (i + 1) + ' / ' + clips.length : ''
  $('shot-prev').hidden = $('shot-next').hidden = waiting || clips.length === 1
  closeup(shot, $('shot').querySelector('canvas'))
  if (waiting && pending.length === 1 || reduced.matches) return
  timer = setTimeout(() => {
    if (waiting) return think((index + 1) % pending.length)
    if (i + 1 < clips.length) show(i + 1)
    else {
      stop()
      if (pending.length && !skipped && auto) think(0)
    }
  }, seconds * 1000)
}

function think(i) {
  clips = pending.map(seat => ({ seat, kind: 'thinking', text: '思考中' }))
  if (clips.length) show(i)
  else stop()
}

export function waitingFor(seats) {
  pending = seats
  attention(pending)
  if (!auto || skipped) return
  if (!stage.hidden && stage.dataset.kind !== 'thinking') return
  const existing = pending.indexOf(clips[index]?.seat)
  if (existing < 0) think(0)
  else {
    $('shot-number').textContent = '等待 ' + pending.length + ' 席'
    clips = clips.filter(shot => pending.includes(shot.seat))
    index = existing
  }
}

function spoken(row) {
  return row.seat !== me && (row.kind === 'news' || row.kind === 'dm' && row.to === me)
}
export function replayLine(row) {
  if (!spoken(row)) return
  clips = [{ ...row, speech: row.text }]
  show(0)
}

function start(rows) {
  const speeches = rows.filter(spoken).map(row => ({ ...row, speech: row.text }))
  const liquidations = rows.filter(r => r.kind === 'liquidation' && r.seat !== me)
    .map(r => ({ seat: r.seat, kind: 'margin', label: '强制平仓', text: r.text, side: 'bear' }))
  clips = [...liquidations, ...speeches]
  if (state.result && state.winner && state.winner !== me) {
    clips.push({ seat: state.winner, kind: 'winner', label: '收盘冠军', text: state.result, side: 'bull' })
  }
  if (clips.length) show(0)
  else if (pending.length) think(0)
}

export function cancelShots(clearFlash = true) {
  skip()
  if (clearFlash) {
    clearTimeout(receiptTimer)
    $('fill-flash').hidden = true
  }
}

export function stageTurn(previous, next, people, human) {
  const sameMatch = previous && !previous.result && next.turn > previous.turn
  cancelShots(!sameMatch)
  state = next
  cast = people
  me = human
  pending = state.thinking || []
  skipped = false
  const advance = previous && !previous.result && next.turn > previous.turn
  const fresh = advance ? next.log.slice(previous.log.length) : []
  if (auto) start(fresh)
  if (!advance || reduced.matches) return
  if (!fresh.some(r => r.kind === 'official' || r.kind === 'market')) {
    const messages = document.querySelectorAll('#tape .msg')
    for (const [i, node] of [...messages].slice(0, 6).entries())
      node.animate([{ opacity: 0, transform: 'translateY(9px)' }, { opacity: 1, transform: 'none' }],
        { duration: 240, delay: i * 45, easing: 'ease-out', fill: 'backwards' })
    return
  }
  settle(fresh)
}

function settle(rows) {
  for (const button of document.querySelectorAll('#quotes [data-stock]')) {
    const stock = state.stocks[button.dataset.stock]
    const up = stock.price > stock.history.at(-2)
    button.animate([{ backgroundColor: up ? '#ff806d50' : '#52d4ab50' }, { backgroundColor: 'transparent' }], { duration: 1050 })
    button.querySelector('strong').animate([{ transform: 'translateY(' + (up ? 5 : -5) + 'px)' }, { transform: 'none' }], { duration: 380 })
  }
  for (const panel of document.querySelectorAll('#traders [data-seat]')) {
    const seat = panel.dataset.seat
    const move = state.players[seat].change
    const margin = rows.some(r => r.kind === 'liquidation' && r.seat === seat)
    if (!move && !margin) continue
    const badge = document.createElement('span')
    badge.className = 'seat-change ' + (margin ? 'margin' : tone(move))
    badge.textContent = margin ? '强平' : signed(move)
    panel.querySelector('.trader-data').append(badge)
    badge.onanimationend = () => badge.remove()
  }
  const fill = me && rows.find(r => r.kind === 'fill' && r.seat === me)
  const margin = me && rows.find(r => r.kind === 'liquidation' && r.seat === me)
  const official = rows.find(r => r.kind === 'official')
  const flash = $('fill-flash')
  const anchor = $('chart').clientWidth ? $('market') : $('pocket')
  anchor.append(flash)
  if (state.mine) {
    const change = state.mine.change
    const summary = margin?.text || (fill ? state.stocks[fill.stock].name + ' · ' + fill.text : '观望')
    const label = state.result ? (state.winner === me ? '收盘夺冠' : '终局结算') : margin ? '风险警报' : fill ? '已成交' : '收盘'
    flash.className = margin ? 'margin' : tone(change)
    flash.dataset.outcome = state.result && state.winner === me ? 'win' : ''
    flash.innerHTML = `<b>${label}</b><span>${esc(summary)}</span><strong>${signed(change)}</strong>`
    $('balance').querySelector('.equity b')?.animate([{ color: 'var(--' + tone(change) + ')' }, { color: 'var(--tint)' }], { duration: 1050 })
  } else {
    const label = state.result ? '终局结算' : '收盘公告'
    const summary = state.result || (official && state.stocks[official.stock] ? state.stocks[official.stock].name + ' · ' + official.text : '第 ' + state.day + ' 日收盘')
    flash.className = official?.side || 'flat'
    flash.dataset.outcome = state.result ? 'win' : ''
    flash.innerHTML = `<b>${label}</b><span>${esc(summary)}</span>`
  }
  flash.hidden = false
  receiptTimer = setTimeout(() => { flash.hidden = true }, 2800)
  const price = $('chart').querySelector('g:last-of-type')
  price?.animate([{ transform: 'scaleY(.05)', opacity: .4 }, { transform: 'scaleY(1)', opacity: 1 }],
    { duration: 480, easing: 'cubic-bezier(.2,.75,.28,1)' })
  const line = $('chart').querySelector('path[stroke-width="2.4"]')
  line?.animate([{ clipPath: 'inset(0 5% 0 0)' }, { clipPath: 'inset(0)' }], { duration: 460, easing: 'ease-out' })
}
