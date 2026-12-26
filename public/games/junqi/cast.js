import { cast, defaults, characterFor, pose, drawActor, loadActor } from '../bubble/characters.js'
import { brandSvg } from '../../logos.js'
import { escHtml as esc } from '/shared/providers-modal.js'
import { names } from './board.js'

const preference = 'junqi.cast'
const skins = { ...defaults }
try {
  const saved = JSON.parse(localStorage.getItem(preference))
  for (const seat of Object.keys(skins)) if (Object.hasOwn(cast, saved?.[seat])) skins[seat] = saved[seat]
} catch {}

export function identity(seat, model, label = '') {
  if (!model) return skins[seat]
  if (model === 'local') return defaults[seat]
  return characterFor(model, label)
}

// The first row of the arena portrait sheets contains idle, thinking and cheering.
function spotlight(st, people, setup) {
  const winners = st.winner?.split(',') || []
  const last = st.log[0]?.seat
  const seat = winners.includes(last) ? last : winners[0] || st.active || last || 'A'
  const { id, label } = people.find((p) => p.s === seat)
  const art = document.getElementById('lead-art')
  const name = document.getElementById('lead-name')
  const state = st.winner ? 'win' : setup || st.result ? 'idle' : 'think'
  document.getElementById('spotlight').dataset.side = seat
  if (art.dataset.id !== id || name.title !== label) {
    art.dataset.id = id
    art.style.backgroundImage = id ? `url("/games/tetris/${id}.webp")` : 'url("/mark.svg")'
    name.title = label
    name.innerHTML = brandSvg(id, 'brand', 'currentColor') + '<strong>' + esc(label) + '</strong>'
  }
  art.dataset.pose = state
}

const figures = new Set()
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const drawing = new WeakMap()
function paint(canvas, id, seat, motion) {
  if (!id || !canvas.isConnected) return
  const key = id + '-' + motion.index
  if (drawing.get(canvas) === key) return
  const c = canvas.getContext('2d')
  c.clearRect(0, 0, canvas.width, canvas.height)
  drawActor(c, id, seat, 160, 307, 268, motion)
  drawing.set(canvas, key)
}
export function previewFigures(root) {
  for (const canvas of root.querySelectorAll('canvas[data-actor]')) {
    const id = canvas.dataset.actor
    loadActor(id, false).then(() => paint(canvas, id, 'A', pose('idle')))
  }
}

function reaction(st, seat) {
  if (!st.players[seat].alive) return 'ko'
  if (st.winner) return st.winner.split(',').includes(seat) ? 'win' : 'ko'
  const event = st.log[0]
  if (event?.enemy) {
    if (event.seat === seat) return event.outcome === '夺旗' ? 'win' : event.outcome === '攻克' ? 'cheer' : 'alert'
    if (event.enemy === seat) return event.outcome === '失利' ? 'guard' : 'alert'
  }
  return st.active === seat && st.turn > 0 ? 'think' : 'idle'
}

export function createCast(root, onPick) {
  let picking,
    roster = [],
    stamp = ''
  const panel = document.getElementById('cast-dialog')
  const gallery = document.getElementById('cast-list')
  const open = (s) => {
    picking = s
    document.getElementById('cast-title').textContent = '更换' + names[s] + '军形象'
    gallery.innerHTML = Object.entries(cast)
      .map(
        ([id, actor]) =>
          `<button data-choose="${id}" aria-pressed="${skins[s] === id}"><canvas width="320" height="320" aria-hidden="true" data-actor="${id}"></canvas>${esc(actor.name)}</button>`,
      )
      .join('')
    panel.showModal()
    previewFigures(gallery)
  }
  gallery.onclick = (e) => {
    const id = e.target.closest('[data-choose]')?.dataset.choose
    if (!id) return
    skins[picking] = id
    try {
      localStorage.setItem(preference, JSON.stringify(skins))
    } catch {}
    panel.close()
    onPick()
  }
  document.getElementById('cast-close').onclick = () => panel.close()
  panel.onclick = (e) => {
    if (e.target === panel) panel.close()
  }
  const draw = (t) => {
    for (const [i, person] of roster.entries()) {
      const { canvas, id, s, action } = person
      const motion = pose(action)
      if (!reduced.matches && ['idle', 'think'].includes(action) && (t + i * 870) % 3720 < 145) motion.index = 6
      paint(canvas, id, s, motion)
    }
  }
  // Pose sheets contain hand-drawn gestures. Only redraw when the pose changes.
  const interval = setInterval(() => {
    if (document.hidden || reduced.matches) return
    draw(performance.now())
  }, 110)
  window.addEventListener('pagehide', (e) => {
    if (!e.persisted) clearInterval(interval)
  })
  function render(st, people, setup, human, perspective) {
    spotlight(st, people, setup)
    const next = JSON.stringify([people, st.active, st.players, st.winner, setup, human, perspective])
    const changed = next !== stamp
    if (changed) {
      stamp = next
      const focus = root.contains(document.activeElement)
        ? document.activeElement.closest('[data-side]')?.dataset.side
        : null
      root.innerHTML = people
        .map(({ s, id, label, role, local }) => {
          const p = st.players[s],
            active = st.active === s,
            chosen = !human && perspective === s
          const action = setup ? '更换' + names[s] + '军形象' : chosen ? '恢复全局明棋' : '切换' + names[s] + '军视角'
          const hint = names[s] + '军 · ' + label + ' · ' + role + (local ? ' · 本地电脑' : '')
          const tag = setup || !human ? 'button' : 'div'
          const badge = !p.alive ? '出局' : p.revealed ? '亮旗' : p.flags ? '夺旗 ×' + p.flags : ''
          return `<div class="player ${active ? 'active' : ''} ${!p.alive ? 'out' : ''}" data-side="${s}" title="${esc(hint)}">
        <${tag} class="portrait" ${tag === 'button' ? `aria-label="${action}" title="${action}" aria-pressed="${chosen}"` : ''}>
        ${id ? '<canvas width="320" height="320" aria-hidden="true"></canvas>' : '<span class="unknown">AI</span>'}
        ${setup ? '<span class="change" aria-hidden="true">⇄</span>' : ''}</${tag}>
        <div class="nameplate">${brandSvg(id, 'brand', 'currentColor')}<strong>${esc(label)}</strong></div>
        <div class="tally"><em>${names[s]}军${role ? ' · ' + role : ''}</em><span>余子 ${p.count}</span><span>战果 ${p.score}</span></div>
        ${badge ? '<small>' + badge + '</small>' : ''}</div>`
        })
        .join('')
      if (focus) root.querySelector(`[data-side="${focus}"] button`)?.focus({ preventScroll: true })
    }
    roster = people
      .filter((p) => p.id)
      .map((person) => {
        const { s, id } = person
        const canvas = root.querySelector(`[data-side="${s}"] canvas`)
        if (!figures.has(id)) {
          figures.add(id)
          loadActor(id).then(() => {
            for (const actor of roster) if (actor.id === id) drawing.delete(actor.canvas)
            draw(500)
          })
        }
        return { ...person, canvas, action: reaction(st, s) }
      })
    draw(performance.now())
  }
  return { open, render }
}
