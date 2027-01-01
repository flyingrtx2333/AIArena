import { escHtml as esc } from '/shared/model-text.js'

const $ = id => document.getElementById(id)
const node = $('chart')
export const money = n => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const signed = n => (n > 0 ? '+' : '') + money(n)
export const tone = n => n > 0 ? 'bull' : n < 0 ? 'bear' : 'flat'
export const delta = s => 100 * (s.price / s.history.at(-2) - 1)
const extent = values => [Math.min(...values), Math.max(...values)]
const path = (prices, x, y) => prices.map((p, i) => (i ? 'L' : 'M') + x(i) + ',' + y(p)).join(' ')

function buzzText(st, code) {
  let bull = 0, bear = 0
  for (const r of st.log) {
    if (r.day === st.day && r.kind === 'news' && r.stock === code) {
      if (r.side === 'bull') bull++
      else if (r.side === 'bear') bear++
    }
  }
  if (!bull && !bear) return ''
  const parts = []
  if (bull) parts.push(`<span class="bull">多 ${bull}</span>`)
  if (bear) parts.push(`<span class="bear">空 ${bear}</span>`)
  return `<span class="buzz">${parts.join(' · ')}</span>`
}

export function quoteButtons(st, selected) {
  return Object.entries(st.stocks).map(([k, s]) => {
    const change = delta(s), held = st.mine?.positions?.[k]
    const [lo, hi] = extent(s.history)
    const spark = path(s.history, i => i * 80 / (s.history.length - 1), p => 30 - 28 * (p - lo) / (hi - lo || 1))
    const pos = st.mine
      ? `<span class="position ${tone(held)}">${held ? (held > 0 ? '多 ' : '空 ') + Math.abs(held) + ' 股' : '空仓'}</span>`
      : ''
    const tag = s.profile || s.sector || ''
    return `<button data-stock="${k}" aria-pressed="${selected === k}">
      <span class="q-head"><b>${esc(s.name)}</b><small>${k}</small></span>
      <strong class="${tone(change)}">${money(s.price)} <i>${signed(change)}%</i></strong>
      <span class="q-meta">${pos}${tag ? `<em class="sector-tag">${esc(tag)}</em>` : ''}${buzzText(st, k)}</span>
      <svg class="spark ${tone(change)}" viewBox="0 0 80 32" aria-hidden="true"><path d="${spark}"/></svg>
    </button>`
  }).join('')
}

let stock, type = 'bars', cursor
const dayFor = (index) => {
  const start = stock.bars.findIndex(b => b.net != null)
  const n = index - (start < 0 ? stock.bars.length : start) + 1
  return n > 0 ? '第 ' + n + ' 日' : n === 0 ? '开局前' : '盘前 ' + (1 - n)
}
function showBar(i) {
  const b = stock.bars[i]
  cursor = i
  $('readout').textContent = `${dayFor(i)}　开 ${money(stock.history[i])}　高 ${money(b.high)}　低 ${money(b.low)}　收 ${money(stock.history[i + 1])}`
  const cross = $('cursor')
  if (cross) cross.setAttribute('transform', 'translate(' + (i + .5) * +cross.dataset.dx + ',0)')
}

function draw() {
  if (!stock || !node.clientWidth) return
  const w = node.clientWidth, h = node.clientHeight, right = w - 59, pad = 13, floor = h - 23
  const { bars, history, price } = stock
  const [lo, hi] = extent(bars.flatMap(b => [b.high, b.low]))
  const dx = right / bars.length, x = i => dx * (i + .5)
  const y = p => pad + (hi - p) / (hi - lo || 1) * (floor - pad)
  const color = tone(delta(stock))
  const line = path(history.slice(1), x, y)
  const ticks = h > 190 ? 5 : 3
  const svg = []
  for (let j = 0; j <= ticks; j++) {
    const p = hi - (hi - lo) * j / ticks, row = y(p)
    svg.push(`<path class="guide" d="M0 ${row}H${right}"/>`)
    if (Math.abs(row - y(price)) > 16) svg.push(`<text x="${w - 4}" y="${row + 4}" text-anchor="end">${money(p)}</text>`)
  }
  const stride = Math.ceil(bars.length / Math.max(3, Math.floor(w / 90)))
  for (let i = bars.length - 1; i >= 0; i -= stride) {
    svg.push(`<path class="guide" d="M${x(i)} 0V${floor}"/>`)
    if (x(i) > 22) svg.push(`<text text-anchor="middle" x="${Math.min(right - 18, x(i))}" y="${h - 4}">${dayFor(i)}</text>`)
  }
  const start = bars.findIndex(b => b.net != null)
  if (start >= 0) svg.push(`<path class="start" d="M${dx * start} 0V${floor}"/>`)
  if (type === 'line') {
    svg.push(`<defs><linearGradient id="shade" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".25"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>
      <path fill="url(#shade)" d="${line} L${x(bars.length - 1)},${floor} H${x(0)} Z"/>
      <path d="${line}" fill="none" stroke="currentColor" stroke-width="2.4"/>`)
  } else bars.forEach((b, i) => {
    const open = history[i], close = history[i + 1], width = .62 * dx
    svg.push(`<g class="${tone(close - open)}"><path d="M${x(i)} ${y(b.low)}V${y(b.high)}" stroke="currentColor" stroke-width="1.3"/>
      <rect fill="currentColor" x="${x(i) - width / 2}" y="${Math.min(y(open), y(close))}" width="${width}" height="${Math.max(1.4, Math.abs(y(open) - y(close)))}" rx="1"/></g>`)
  })
  svg.push(`<path id="cursor" data-dx="${dx}" d="M0 0V${floor}"/>
    <path stroke="currentColor" stroke-dasharray="4 4" opacity=".75" d="M0 ${y(price)}H${right}"/>
    <rect x="${right}" y="${y(price) - 10}" width="59" height="20" rx="2" fill="currentColor"/>
    <text class="last" text-anchor="middle" x="${right + 29}" y="${y(price) + 4}">${money(price)}</text>`)
  node.innerHTML = `<svg class="${color}" viewBox="0 0 ${w} ${h}" aria-hidden="true">${svg.join('')}</svg>`
  showBar(bars.length - 1)
}
node.onpointermove = event => {
  if (!stock) return
  const i = Math.floor((event.clientX - node.getBoundingClientRect().left) / +$('cursor').dataset.dx)
  showBar(Math.max(0, Math.min(stock.bars.length - 1, i)))
}
node.onpointerleave = () => showBar(stock.bars.length - 1)
node.onkeydown = event => {
  const d = ({ ArrowLeft: -1, ArrowRight: 1 })[event.key]
  if (d && stock.bars[cursor + d]) showBar(cursor + d)
}
new ResizeObserver(draw).observe(node)
for (const button of document.querySelectorAll('[data-chart]')) button.onclick = () => {
  type = button.dataset.chart
  for (const item of document.querySelectorAll('[data-chart]')) item.setAttribute('aria-pressed', item === button)
  draw()
}
export function chart(next) {
  stock = next
  const label = stock.profile || stock.sector
  $('symbol').innerHTML = `${esc(stock.name)}${label ? ` <small class="sector-tag">${esc(label)}</small>` : ''}`
  node.setAttribute('aria-label', stock.name + ' 每日行情，方向键查看开高低收')
  draw()
}
