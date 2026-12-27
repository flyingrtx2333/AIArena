import { L, R, U, D, J, K, H, I, E, S } from './moves.js'
const bits = [L, R, U, D, J, K, H, I, E, S]
const codes = [
  'KeyA KeyD KeyW KeyS KeyJ KeyK KeyU KeyI KeyL KeyO',
  'ArrowLeft ArrowRight ArrowUp ArrowDown Digit1 Digit2 Digit4 Digit5 Digit3 Digit6',
]
export function controls() {
  const tapped = [0, 0]
  const keys = new Set(),
    touch = new Map(),
    stick = document.querySelector('#stick')
  const nub = stick.querySelector('b')
  let owner = null
  function clear() {
    tapped.fill(0)
    owner = null
    touch.clear()
    keys.clear()
    nub.style.transform = ''
    document.querySelectorAll('.held').forEach((el) => el.classList.remove('held'))
  }
  const map = new Map()
  codes.forEach((line, side) =>
    line.split(' ').forEach((code, n) => {
      map.set(code, [side, bits[n]])
      if (code.startsWith('Digit')) map.set(code.replace('Digit', 'Numpad'), [side, bits[n]])
    }),
  )
  function key(e, down) {
    if (!map.has(e.code)) return false
    e.preventDefault()
    if (down) {
      const [i, bit] = map.get(e.code)
      if (!e.repeat) tapped[i] |= bit
      keys.add(e.code)
    } else keys.delete(e.code)
    return true
  }
  function move(e) {
    if (e.pointerId !== owner) return
    const r = stick.getBoundingClientRect()
    let x = e.clientX - r.x - r.width / 2,
      y = e.clientY - r.y - r.height / 2
    const size = Math.max(1, Math.hypot(x, y) / 38)
    x /= size
    y /= size
    touch.set(owner, (x > 13 ? R : x < -13 ? L : 0) | (y > 13 ? D : y < -13 ? U : 0))
    nub.style.transform = 'translate(' + x + 'px,' + y + 'px)'
  }
  stick.onpointerdown = (e) => {
    if (owner !== null) return
    owner = e.pointerId
    stick.setPointerCapture(owner)
    move(e)
  }
  stick.onpointermove = move
  stick.onlostpointercapture = (e) => {
    if (owner === e.pointerId) {
      touch.delete(owner)
      owner = null
      nub.style.transform = ''
    }
  }
  for (const btn of document.querySelectorAll('[data-mask]')) {
    btn.onpointerdown = (e) => {
      btn.setPointerCapture(e.pointerId)
      btn.classList.add('held')
      tapped[0] |= +btn.dataset.mask
      touch.set(e.pointerId, +btn.dataset.mask)
    }
    btn.onlostpointercapture = (e) => {
      btn.classList.remove('held')
      touch.delete(e.pointerId)
    }
  }
  function get() {
    const out = tapped.slice()
    tapped.fill(0)
    for (const code of keys) {
      const [i, mask] = map.get(code)
      out[i] |= mask
    }
    for (const m of touch.values()) out[0] |= m
    return out
  }
  return { key, get, clear }
}

export function dummyInput(kind, sim) {
  const p = sim.players[1]
  const back = p.face === 1 ? L : R
  if (kind === 1) return back
  if (kind === 2) return back | D
  if (kind === 3) return p.t % 32 < 11 ? U : 0
  return 0
}
