import { markLabel, markText } from './marks.js'
import { english, t } from '/shared/locale.js'

export const names = { A: '南', B: '西', C: '北', D: '东' }
export const colors = { A: '#639aff', B: '#ff8c7e', C: '#50d7bd', D: '#b595ff' }
const traceColors = { A: '#2255ce', B: '#c43337', C: '#037666', D: '#6932ca' }
export const rank = (p) => (p.slice(1) === '旗' ? '军旗' : p.slice(1) === '?' ? '暗子' : p.slice(1))
const $ = (id) => document.getElementById(id)
const crest =
  '<svg viewBox="-22 -22 44 44" aria-hidden="true"><path d="M0-20 5-7 19-5 8 4 11 18 0 11-11 18-8 4-19-5-5-7Z" fill="currentColor"/></svg>'

export function createBoard(map, onCell) {
  const pos = (i) => map.points[i].map((n) => 100 * n)
  const curved = (a, b) => map.curves.some(([i, j]) => (i === a && j === b) || (i === b && j === a))
  const outer = (p, q) => (Math.abs(p) > Math.abs(q) ? p : q)
  const path = (a, b) => {
    const [x, y] = pos(a),
      [u, v] = pos(b)
    return curved(a, b) ? `M${x} ${y} Q${outer(x, u)} ${outer(y, v)} ${u} ${v}` : `M${x} ${y}L${u} ${v}`
  }
  const rail = [...map.rails, ...map.curves].map((e) => path(...e)).join('')
  const roads = map.roads.map((e) => path(...e)).join('')
  // The outer curve of the inlay leaves a channel for each corner railway.
  const outline =
    'M-225-871 H225 Q269-871 269-827 V-371 Q269-269 371-269 H827 Q871-269 871-225 V225 Q871 269 827 269 H371 Q269 269 269 371 V827 Q269 871 225 871 H-225 Q-269 871-269 827 V371 Q-269 269-371 269 H-827 Q-871 269-871 225 V-225 Q-871-269-827-269 H-371 Q-269-269-269-371 V-827 Q-269-871-225-871Z'
  function station(i) {
    const [x, y] = pos(i)
    let glyph = '<circle r="13" stroke="#6080b0" stroke-width="3" fill="#e9f3ff"/><circle r="6" fill="#7a91c0"/>'
    if (i >= 120)
      glyph = `<circle r="26" fill="#f7fbff" stroke="#506992" stroke-width="4"/><circle r="20" fill="url(#inlay)" stroke="#bdcef7" stroke-width="2"/><path fill="#ffffff" d="M0-16 4-5 16-5 6 2 10 14 0 7-10 14-6 2-16-5-4-5Z"/>`
    if (i === 124)
      glyph = `<circle r="42" fill="#d6e3fc" stroke="#677da7" stroke-width="4"/><circle r="34" fill="url(#inlay)" stroke="#96aada" stroke-width="3"/><path fill="#fff8ce" d="M0 -31 6 -9 18 -18 9 -6 31 0 9 6 18 18 6 9 0 31 -6 9 -18 18 -9 6 -31 0 -9 -6 -18 -18 -6 -9Z"/><path d="M0-10 10 0 0 10-10 0Z" fill="#2563eb"/>`
    if (map.camps.includes(i))
      glyph =
        '<circle r="41" stroke="#28617a" fill="#f5feff" stroke-width="4"/><circle r="34" stroke="#8cbfcf" fill="#d5f0f6" stroke-width="2"/>'
    if (map.bases.includes(i))
      glyph = '<path d="M-40 30V-15L0-36 40-15V30Z" stroke="#7190ba" fill="#e7f4ff" stroke-width="4"/><text>本</text>'
    return `<g transform="translate(${x} ${y})">${glyph}</g>`
  }
  $('network').innerHTML = `<defs>
    <linearGradient id="surface" x2=".3" y2="1">
     <stop stop-color="#f9fcff"/><stop offset=".45" stop-color="#f1f6ff"/><stop offset="1" stop-color="#ccdeff"/>
    </linearGradient>
    <linearGradient id="turn-surface" x2=".3" y2="1">
     <stop stop-color="#fff5c9"/><stop offset=".45" stop-color="#ffe6a0"/><stop offset="1" stop-color="#ffcd73"/>
    </linearGradient>
    <linearGradient id="rim" x2=".8" y2="1">
     <stop stop-color="#abc4f8"/><stop offset=".42" stop-color="#7490d5"/><stop offset="1" stop-color="#4764ad"/>
    </linearGradient>
    <linearGradient id="inlay" x2=".4" y2="1"><stop stop-color="#829de1"/><stop offset="1" stop-color="#4664a6"/></linearGradient>
    <path id="shape" d="${outline}"/>
  </defs>
  <g fill="none" stroke-linejoin="round">
    <use href="#shape" transform="translate(0 17)" fill="#4a5e97" stroke="#425d9d" stroke-width="43"/>
    <use href="#shape" transform="translate(0 10)" stroke="#7895db" stroke-width="45"/>
    <use href="#shape" stroke="url(#rim)" stroke-width="45"/>
    <use href="#shape" stroke="#fff" stroke-width="34"/>
    <use href="#shape" stroke="#c1d4f6" stroke-width="19"/>
    <use href="#shape" fill="url(#surface)" stroke="#97b2e1" stroke-width="4"/>
    <use class="turn-face" href="#shape" fill="url(#turn-surface)" stroke="#ffb631" stroke-width="19"/>
  </g>
  <path d="${roads}" stroke="#7f9cc4" stroke-width="4.2" opacity=".86"/>
  <g fill="none">
    <path d="${rail}" stroke="#8099c0" stroke-width="25" stroke-dasharray="5 12" />
    <path d="${rail}" stroke="#495f91" stroke-width="17"/>
    <path d="${rail}" stroke="#f3faff" stroke-width="9" stroke-dasharray="11 6"/>
  </g>
  ${map.points.map((_, i) => station(i)).join('')}`
  let previews, previewSeat
  function preview(i) {
    if (previews) trail(previews[i] ? { seat: previewSeat, path: previews[i] } : null)
  }
  const cells = map.points.map(([x, y], i) => {
    const el = document.createElement('button')
    el.className = 'cell'
    el.style.left = ((x + 8.5) / 17) * 100 + '%'
    el.style.top = ((y + 8.5) / 17) * 100 + '%'
    el.dataset.index = i
    // The camp belongs to the square, never to a travelling piece.
    if (map.camps.includes(i)) el.dataset.camp = ''
    el.onclick = () => onCell(i, el.dataset.token)
    let hold, held = false
    el.oncontextmenu = e => {
      if (!el.dataset.token) return
      e.preventDefault()
      clearTimeout(hold)
      held = true
      onCell(i, el.dataset.token, true)
    }
    el.onpointerdown = e => {
      held = false
      const token = el.dataset.token
      if (!token || e.pointerType === 'mouse') return
      hold = setTimeout(() => {
        held = true
        onCell(i, token, true)
      }, 460)
    }
    el.onpointerup = el.onpointercancel = el.onlostpointercapture = () => clearTimeout(hold)
    // The compatibility click after lifting a finger would hit the new backdrop.
    el.addEventListener('touchend', e => {
      if (held && e.cancelable) e.preventDefault()
    }, { passive: false })
    el.onpointerenter = (e) => {
      if (e.pointerType === 'mouse') preview(i)
    }
    el.onpointerleave = el.onblur = () => preview(-1)
    el.onfocus = () => preview(i)
    $('cells').append(el)
    return el
  })
  function trail(event) {
    $('trail').innerHTML = event?.path.length
      ? `<path d="${event.path
          .slice(1)
          .map((v, i) => path(event.path[i], v))
          .join(
            '',
          )}" stroke="${traceColors[event.seat]}" fill="none" stroke-width="14" stroke-linecap="round" /><circle cx="${pos(event.path[0])[0]}" cy="${pos(event.path[0])[1]}" r="19" fill="${traceColors[event.seat]}"/>`
      : ''
  }
  function draw(st, selected, legal, seat, event, setup) {
    previewSeat = seat
    previews = legal[selected]
    trail(selected === null ? event : null)
    cells.forEach((el, i) => {
      let p = st.board[i]
      if (p && seat && p[0] !== seat && !(p.slice(1) === '旗' && st.players[p[0]].revealed)) p = p[0] + '?'
      const hidden = p.endsWith('?')
      const guess = hidden && (st.marks?.[i] || st.marksBySeat?.[seat]?.[i])
      const editable = hidden && st.markHints && !st.result
      if (editable) el.dataset.token = p[0] + (st.markHints[i]?.origin ?? i)
      else delete el.dataset.token
      const camp = el.hasAttribute('data-camp')
      const role = camp ? '行营' : map.bases.includes(i) ? '大本营' : ''
      const mark = !!legal[selected]?.[i],
        mine = !!seat && p[0] === seat
      const can = mark || (mine && (setup || !!legal[i]))
      const label = [
        p ? t(names[p[0]] + '军') + (english ? ' ' : '') + t(rank(p)) : t(role || '空位'),
        guess ? markLabel(guess) : '',
        camp && p ? t('行营内，受保护') : '',
        mark ? t(p ? '可进攻' : '可到达') : editable ? t('暗子标注') : '',
      ].filter(Boolean).join(' · ')
      el.setAttribute('aria-label', label)
      el.setAttribute('aria-pressed', selected === i)
      el.title = label
      el.tabIndex = can || editable || guess ? 0 : -1
      el.className = [
        'cell',
        p ? 'occupied' : '',
        hidden ? 'concealed' : p.endsWith('旗') ? 'flag' : '',
        guess ? 'suspected' : '',
        selected === i ? 'selected' : '',
        can ? 'possible' : '',
        mark ? 'move' : '',
        selected === null && event?.path.at(-1) === i ? 'arrived' : '',
        map.bases.includes(i) ? 'hq' : '',
      ].join(' ')
      const text = guess ? markText(guess) : ''
      if (el.dataset.piece !== p || (el.dataset.guess || '') !== text) {
        el.dataset.piece = p
        el.dataset.side = p[0] || ''
        if (guess) {
          el.dataset.guess = text
          const chip = document.createElement('span')
          chip.className = 'piece' + (text.length >= 3 ? ' compact' : '')
          chip.textContent = text
          chip.translate = false
          el.replaceChildren(chip)
        } else {
          delete el.dataset.guess
          el.innerHTML = p ? `<span class="piece">${hidden ? crest : rank(p)}</span>` : ''
        }
      }
    })
  }
  async function animate(e, duration, onLand, confirmation) {
    previews = null
    if (!e) return
    if (!duration && !confirmation) return onLand?.()
    const chip = cells[e.path[0]].querySelector('.piece')
    if (!chip) return
    const light = document.createElement('span')
    light.className = 'flight ' + chip.parentElement.className
    light.dataset.side = e.seat
    light.replaceChildren(chip.cloneNode(true))
    $('cells').append(light)
    chip.style.visibility = 'hidden'
    trail(e)
    const steps = []
    // Each cell is one board unit. Translate the chip without laying out
    // the board on every frame, even on a long railway path.
    const [x0, y0] = map.points[e.path[0]]
    light.style.left = cells[e.path[0]].style.left
    light.style.top = cells[e.path[0]].style.top
    const step = (x, y) => ({
      transform: `translate(${(x - x0) * 100 - 50}%, ${(y - y0) * 100 - 50}%)`,
    })
    for (const [j, i] of e.path.entries()) {
      const prev = e.path[j - 1]
      if (j && curved(i, prev)) {
        const mid = (v, w) => (v + w + 2 * outer(v, w)) / 4
        const [x, y] = map.points[i],
          [u, v] = map.points[prev]
        steps.push(step(mid(x, u), mid(y, v)))
      }
      steps.push(step(...map.points[i]))
    }
    try {
      if (duration) await light.animate(steps, { duration, easing: 'ease-out', fill: 'forwards' }).finished
      else light.style.transform = steps.at(-1).transform
      // Hold the travelling piece at its destination until adjudication.
      // A rejection removes only the preview, leaving the source untouched.
      const landed = confirmation ? await confirmation : e
      if (!landed) return
      onLand?.(landed)
      if (e.enemy && duration) {
        const target = cells[e.path.at(-1)]
        const flash = target.animate([{ filter: 'brightness(2.4)' }, { filter: 'none' }], duration * 0.38)
        // Reveal the confirmed result immediately under the impact flash.
        if (!confirmation) await flash.finished
      }
    } finally {
      chip.style.visibility = ''
      light.remove()
    }
  }
  return { draw, animate, trail }
}
