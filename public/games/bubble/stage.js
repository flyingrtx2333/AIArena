import { colors, box, oval, path, ring, sprite, gradient } from './art.js'
import { create, depth, edge, footprint, W, H } from './practice.js'
import { defaults, drawActor, loadActor, pose } from './characters.js'

const tau = Math.PI * 2
const xy = pos => [pos % W + .5, Math.floor(pos / W) + .5]
const wave = (a, b) => Math.sin(a * 13.21 + b * 52.31)
const clamp = n => Math.max(0, Math.min(1, n))
function sea(c, w, h, t) {
  c.fillStyle = gradient(c, 0, h, '#067ba7', '#10bfca', '#0393b5')
  c.fillRect(0, 0, w, h)
  c.lineCap = 'round'
  const unit = Math.max(26, Math.min(w, h) / 14)
  c.save()
  c.scale(unit, unit)
  for (let y = -1; y < h / unit + 1; y++) {
    for (let x = -1; x < w / unit + 1; x++) {
      const a = wave(x, y), b = wave(y, x)
      const u = x + .4 * a + Math.cos(t + a * 5) * .12
      const v = y + .3 * b + Math.sin(t + b * 4) * .07
      oval(c, u, v + .3, .56 + .22 * a, .17 + .09 * b, '#035b8a15', .1)
      box(c, u, v, .23 + .17 * b, .04, .02, '#bcfff55c')
      if (b > .5) {
        box(c, u - .15, v + .1, .18, .034, .02, '#bcfff568')
        const k = .08 * (1 + Math.sin(t * 2.3 + x * 3 + y))
        oval(c, u + .62, v, k, .018, '#fffcca')
        oval(c, u + .62, v, .018, k, '#fffcca')
      }
    }
  }
  for (let j = 0; j < 6; j++) {
    const x = ((t * .42 + j * 9) % (w / unit + 4)) - 2
    const y = (h / unit) * (j + .36) / 6 + Math.sin(t + j) * .14
    c.save()
    c.translate(x, y)
    for (let f = 0; f < 3; f++) {
      oval(c, 0, 0, .31, .11, '#064e7152')
      path(c, 'M-.21 0L-.45 -.13L-.42 .13Z', '#064e7152')
      c.translate(-.63, f ? -.65 : .32)
    }
    c.restore()
  }
  c.restore()
}
function buoy(c, x, y, t) {
  y += .06 * Math.sin(t * 2 + x)
  oval(c, x, y + .14, .53, .43, '#00517f69')
  ring(c, x, y + .065, .34, '#a54130', .25)
  ring(c, x, y, .34, '#fffad9', .25)
  for (let n = 0; n < 4; n++) {
    const a = Math.sin(t) * .3 + n * tau / 4
    ring(c, x, y, .34, '#ff693c', .25, a, a + .64)
  }
}
function island(c, st, t) {
  const d = depth(st.turn, st.max_turns)
  const w = W - 2 * d, h = H - 2 * d
  const shore = (r, dy, color) => box(c, d - r, d - r + dy, w + r * 2, h + r * 2, r + .25, color)
  shore(.53 + .06 * Math.sin(t * 2.1), .07, '#b3fff73d')
  shore(.37 + .045 * Math.sin(t * 2.1), .07, '#dbfffa90')
  shore(.24, .13, '#fffee5')
  shore(.18, .16, '#ad623e')
  shore(.18, .095, '#f5a957')
  shore(.18, 0, '#fff1ba')
  shore(.04, 0, '#e4bb78')
  for (let i = 0; i < st.grid.length; i++) {
    if (st.grid[i] === '~') continue
    const a = wave(i, 1), b = wave(i, 2)
    const [x, y] = xy(i)
    box(c, x - .493, y - .493, .986, .986, .08, i % 2 ? '#ffe1a0' : '#ffecb6')
    box(c, x - .39, y - .465, .78, .028, .014, '#fff6c9')
    for (const v of [0, 1, 2]) {
      oval(c, x + .22 * a + v * .073, y + .31 * b + .055 * (v % 2), .028, .018, '#c575344f')
    }
    if (a > .75 && b > .5) {
      c.save()
      c.translate(x - .18, y - .12)
      for (let j = 0; j < 5; j++) {
        oval(c, 0, -.07, .043, .104, '#ed99507c')
        c.rotate(tau / 5)
      }
      c.restore()
    }
    if (edge(i) < depth(st.turn + 4, st.max_turns)) {
      c.globalAlpha = .28 + Math.sin(t * 7) * .13
      box(c, x - .5, y - .5, 1, 1, 0, '#ff483d')
      c.globalAlpha = 1
    }
  }
  for (const [x, y, k] of [[-1.3, 1.9, 2.4], [W + 1.7, H - 1.7, 2.8], [W + .9, H - .52, 1.62],
    [-.8, .38, 1.38], [W + 2.8, 1.08, 2.05], [-2.68, H - .32, 2.25]]) {
    sprite(c, 'palm', x, y, k, .3 * x + .06 * Math.sin(t * 1.4 + k))
  }
  buoy(c, -1.2, H - 2.2, t)
  buoy(c, W + 1.3, 2.5, t)
}
function bubble(c, b, t) {
  const [x, y] = xy(b.pos)
  const k = 1 + .065 * Math.sin(t * (b.fuse === 1 ? 15 : 6))
  oval(c, x, y + .29, .36, .13, '#a7654655')
  sprite(c, 'bomb', x, y - .03, k)
  ring(c, x, y - .03, .448 * k, b.fuse === 1 ? '#ff4e44' : colors[b.owner], .055)
  c.font = '1000 .46px sans-serif'
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.strokeStyle = '#fff'
  c.lineWidth = .075
  c.strokeText(b.fuse, x, y)
  c.fillStyle = b.fuse === 1 ? '#db143c' : '#10376a'
  c.fillText(b.fuse, x, y)
}
function effect(c, event, progress) {
  const k = clamp((progress - .19) / .81)
  if (!k || k >= 1 || event.pos == null) return
  const [x, y] = xy(event.pos)
  c.save()
  c.globalAlpha = Math.min(1, (1 - k) * 2)
  if (event.type === 'burst') {
    for (const [color, width] of [['#027fdb', .86], ['#41e5ff', .75], ['#c3ffff', .45], ['#fff', .2]]) {
      c.lineWidth = width * (1 - k * .37)
      c.strokeStyle = color
      c.beginPath()
      for (const cell of event.cells) {
        const [a, b] = xy(cell)
        c.moveTo(x, y)
        c.lineTo(x + (a - x) * clamp(k * 4), y + (b - y) * clamp(k * 4))
      }
      c.stroke()
    }
    ring(c, x, y, k * 1.18, '#fff', .09 * (1 - k))
  }
  if (['break', 'ko', 'burst', 'guard', 'pickup'].includes(event.type)) {
    const tone = event.type === 'break' ? '#ff962a' : colors[event.seat]
    for (let j = 0; j < 11; j++) {
      const a = j * 2.4, radius = (.6 + Math.abs(Math.sin(j * 22)) * .8) * k
      const u = x + radius * Math.sin(a), v = y + radius * Math.cos(a) - 2 * k * (1 - k)
      oval(c, u, v, .105 * (1 - .6 * k), .08, j % 2 ? tone : '#fff', a)
    }
  }
  c.restore()
}
// Plant at the old position, move, then react to the resolved square.
export function turnMotion(frame, prev, seat, progress, t, danger) {
  const st = frame.state, p = st.players[seat]
  const old = prev?.players[seat]
  const moving = old && old.pos !== p.pos
  const start = p.dropped ? .25 : 0
  const r = moving ? clamp((progress - start) / (.63 - start)) : 1
  const at = t && t + (seat.charCodeAt(0) - 65) * .73
  let action = 'idle'
  if (old?.alive && p.dropped && progress < .25) action = 'plant'
  else if (r < 1) action = p.move
  else if (!p.alive) action = 'ko'
  else if (st.winner === seat) action = t % 2.6 > 1.7 ? 'cheer' : 'win'
  else if (frame.events.some(e => e.seat === seat && e.type === 'guard')) action = 'guard'
  else if (frame.events.some(e => e.seat === seat && e.type === 'pickup')) action = 'cheer'
  else if (danger) action = 'alert'
  else if (p.dropped) action = progress < .45 || !old ? 'plant' : 'throw'
  else if (frame.events.some(e => e.seat === seat && e.type === 'burst')) action = 'throw'
  else if (st.turn && p.move === 'S' && !st.result) action = 'think'
  const motion = pose(action, action === 'plant' ? 0 : r < 1 ? r * .48 : at)
  return { ...motion, travel: r * r * (3 - 2 * r) }
}

const pawnSize = 1.19
const cellSize = (w, h) => Math.min(w / (W + 1.16), h / (H + 1.02))
export const pawnHeight = (w, h) => cellSize(w, h) * pawnSize

export function paint(c, w, h, frame, prev, t, progress, hints = true, playing = false, hero = false, available = w, team = defaults) {
  const st = frame.state
  const motions = {}
  c.save()
  sea(c, w, h, t)
  const unit = hero ? Math.min(w / 8.45, h / 3.55) : cellSize(available, h)
  c.translate(w / 2, h / 2)
  c.scale(unit, unit)
  if (hero) c.rotate(-.105 + .018 * Math.sin(t * .6))
  c.translate(-W / 2, -H / 2)
  island(c, st, t)
  if (!hero && h / unit - H > 4) {
    const pad = (h / unit - H) / 4
    sprite(c, 'palm', .3, -pad, 3.4, .1 * Math.sin(t))
    sprite(c, 'palm', 1.65, -pad - .6, 1.9, .3)
    sprite(c, 'palm', W - .3, H + pad, 3.3, .12 * Math.sin(t))
    buoy(c, 2.5, H + pad, t)
    buoy(c, W - 2.4, -pad, t)
  }
  const threats = new Set()
  if (hints) {
    const imminent = new Set(st.bombs.filter(b => b.fuse <= 2))
    for (const b of imminent) {
      for (const i of footprint(st.grid, b.pos, b.reach)) threats.add(i)
      for (const other of st.bombs) if (threats.has(other.pos)) imminent.add(other)
    }
    for (const i of threats) {
      const [x, y] = xy(i)
      box(c, x - .47, y - .47, .94, .94, .13, '#ff57424a')
      ring(c, x, y, .13 + .035 * Math.sin(t * 9), '#ef412e', .05)
    }
  }
  for (let i = 0; i < st.grid.length; i++) {
    const [x, y] = xy(i)
    const tile = st.grid[i]
    if (tile === '+' || tile === '#') {
      box(c, x - .46, y - .2, .96, .75, .13, '#92512855')
      sprite(c, tile, x, y, .94)
    } else if (st.items[i]) {
      sprite(c, st.items[i], x, y + .05 * Math.sin(t * 4 + i), 1)
    }
  }
  for (const b of st.bombs) bubble(c, b, t)
  for (const seat of st.seats) {
    const p = st.players[seat]
    const motion = hero ? pose(frame.actions[seat], t) : turnMotion(frame, prev, seat, progress, t, threats.has(p.pos))
    motions[seat] = motion
    if (!p.alive && (!prev?.players[seat]?.alive || progress >= 1)) continue
    const [x, y] = xy(p.pos)
    const [u, v] = xy(prev?.players[seat]?.pos ?? p.pos)
    const ease = motion.travel ?? 1
    const a = u + (x - u) * ease, b = v + (y - v) * ease
    c.save()
    if (!p.alive) c.globalAlpha = clamp((1 - progress) * 5)
    if (hero) {
      oval(c, a, b + .72, .67, .17, '#5b433752')
    } else {
      oval(c, a, b + .33, .43, .15, '#5b43374f')
      oval(c, a, b + .32, .43, .115, '#fff')
      oval(c, a, b + .32, .39, .085, colors[seat])
    }
    if (p.shield) {
      oval(c, a, b, .58, .58, '#b393ff45')
      ring(c, a, b, .57, '#a864ff', .055)
      ring(c, a, b, .53, 'white', .032, 3.4, 5.3)
    }
    const onBomb = ease === 1 && st.bombs.find(bomb => bomb.pos === p.pos)
    const size = hero ? 1.93 : onBomb ? .98 : pawnSize
    const feet = b + (hero ? .75 : onBomb ? .07 : .36)
    drawActor(c, team[seat], seat, a, feet, size, motion)
    if (onBomb) {
      oval(c, x, y + .22, .235, .235, onBomb.fuse === 1 ? '#d82046' : '#0d3870')
      c.fillStyle = '#fff'
      c.font = '900 .36px sans-serif'
      c.fillText(onBomb.fuse, x, y + .235)
    }
    if (playing && seat === 'A' && p.alive) {
      c.translate(a, feet - size * (1 + (motion.lift || 0)) - .025)
      path(c, 'M-.15 -.13H.15L0 .04Z', '#fff', '#083765', .05)
    }
    c.restore()
  }
  for (const e of frame.events) effect(c, e, progress)
  c.restore()
  return motions
}

// The lobby uses the same sprites and effects as a match, without network activity.
export function showcase(c, width, height, mask, request) {
  Promise.all(Object.values(defaults).map(id => loadActor(id))).then(request)
  const st = create(10)
  const cells = [42, 44, 45, 46, 48, 55, 57, 58, 59, 61, 67, 68, 69, 70, 71, 72, 73, 74, 75, 81, 83, 84, 85, 87, 97]
  for (const i of cells) st.grid[i] = '.'
  for (const [s, pos] of Object.entries({ A: 68, C: 70, D: 72, B: 74 })) st.players[s].pos = pos
  st.bombs = [{ pos: 71, fuse: 2, owner: 'B' }]
  const events = [{ type: 'burst', pos: 71, seat: 'B', cells: [69, 70, 71, 72, 73, 45, 58, 84, 97] }]
  return time => {
    const k = time % 3
    st.bombs[0].fuse = 3 - Math.floor(k)
    const actions = k < 1 ? { A: 'throw', C: 'plant', D: 'cheer', B: 'think' }
      : k < 2 ? { A: 'R', C: 'alert', D: 'plant', B: 'L' }
        : { A: 'win', C: 'guard', D: 'alert', B: 'cheer' }
    paint(c, width, height, { state: st, events, actions }, null, time, k < 2 ? 0 : k - 2, false, false, true)
    const shade = gradient(c, 0, height, '#000001', '#00000105', '#00000000', '#00000110', '#000001')
    c.fillStyle = shade
    c.fillRect(0, 0, width, height)
  }
}
