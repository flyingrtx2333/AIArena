import { settle } from './settlement.js'
import { pose, defaults } from '../bubble/characters.js'
import { previews, pawn, animateActor } from './pawns.js'

export const colors = { A: '#2663be', B: '#c34b41', C: '#8253af', D: '#107966' }
import * as T from '/three.module.min.js'
import { makeIsland, points, sizeOf } from './island.js'

// Inner districts reuse the matching illustrations on property deeds.
const illustration = (icon) => [2, 9, 14, 0, 8, 6, 10][icon - 16] ?? icon
export const art = (id) => {
  const icon = illustration(id)
  return `<i class="art" aria-hidden="true" style="--x:${((icon % 4) * 100) / 3}%;--y:${(Math.floor(icon / 4) * 100) / 3}%"></i>`
}
export const coin = '<i class="coin" aria-hidden="true"></i>'
export const reduced = matchMedia('(prefers-reduced-motion:reduce)')

export function die(n, spinning = false) {
  const dots = [[], [5], [1, 9], [1, 5, 9], [1, 3, 7, 9], [1, 3, 5, 7, 9], [1, 3, 4, 6, 7, 9]][n]
  return (
    `<span class="die ${spinning ? 'rolling' : ''}" role="img" aria-label="${n} 点">` +
    dots.map((i) => `<i style="grid-area:${Math.ceil(i / 3)}/${((i - 1) % 3) + 1}"></i>`).join('') +
    '</span>'
  )
}

const $ = (id) => document.getElementById(id)
const landingAt = 0.74
const track = $('track'),
  sites = $('sites'),
  canvas = $('actors'),
  c = canvas.getContext('2d')
const camera = new T.PerspectiveCamera(20, 1, 0.18, 110)
const world = $('world')
const gpu = world.getContext('webgl2', { antialias: true, powerPreference: 'high-performance' })
const chart = gpu ? null : world.getContext('2d')
const clamp = (x, a, b) => Math.max(a, Math.min(b, x))
const ease = (t) => t * t * (3 - 2 * t)
const mix = (a, b, t) => a + (b - a) * t
const up = new T.Vector3(0, 1, 0)
let w,
  h,
  bleed = 0,
  dpr,
  st,
  cast,
  island,
  move,
  receipt,
  preview,
  began,
  ms,
  last = 0,
  dirty = true
let opening = true,
  overview = false,
  zoom = 1,
  yaw = 0,
  drag,
  tilt = 0,
  view,
  from,
  changed = 0,
  transition = 0
let lotLayout = [],
  projected = [],
  labels = []
const temp = new T.Vector3()
function project(p, dy = 0) {
  temp.copy(p).addScaledVector(up, dy).project(camera)
  return [((1 + temp.x) * (w + bleed)) / 2, ((1 - temp.y) * h) / 2]
}
function siteButton(t, i) {
  const b = sites.children[i] || document.createElement('button')
  const { name, price, detail, level, rent, pair, owner } = t
  b.dataset.pos = i
  b.className = 'site' + (price ? '' : ' event') + (owner ? ' owned' : '')
  b.style.setProperty('--seat', colors[owner] || '')
  b.title =
    name +
    ' · ' +
    (owner
      ? `${st.labels?.[owner] || owner} 的地产 · ${level} 级 · 租金 ${rent}${pair ? ' · 连街' : ''}`
      : price
        ? '售价 ' + price
        : detail)
  b.setAttribute('aria-label', b.title)
  const amount = owner ? `${st.labels ? '' : owner + ' · '}租 ${rent}` : `售价 ${price}`
  b.classList.toggle('linked', pair)
  const partner = price && st.board.findIndex((other, j) => i !== j && other.icon === t.icon)
  const signal = (on) => {
    if (price && partner >= 0) labels[partner].classList.toggle('partner', on)
  }
  b.onpointerenter = b.onfocus = () => signal(true)
  b.onpointerleave = b.onblur = () => signal(false)
  b.innerHTML = `${owner ? '' : art(t.icon)}<b>${name}</b>${price ? `<small>${amount}</small>` : ''}`
  if (!b.isConnected) sites.append(b)
  return b
}
function invalidate() {
  dirty = true
}
const light = $('light')
light.hidden = !gpu
function setNight(value) {
  light.setAttribute('aria-pressed', String(value))
  $('sea').classList.toggle('night', value)
  invalidate()
}
let daylight = false
try {
  daylight = localStorage.getItem('tycoon.lighting') === 'day'
} catch {}
setNight(!!gpu && !daylight)
light.onclick = () => {
  const enabled = light.getAttribute('aria-pressed') !== 'true'
  setNight(enabled)
  try {
    localStorage.setItem('tycoon.lighting', enabled ? 'night' : 'day')
  } catch {}
}
function reframe(duration) {
  from = view
  changed = performance.now()
  transition = reduced.matches ? 0 : duration
  invalidate()
}
function selectMode(mode) {
  opening = false
  overview = mode
  for (const id of ['wide', 'follow']) {
    $(id).setAttribute('aria-pressed', String((id === 'wide') === mode))
  }
  zoom = 1
  tilt = yaw = 0
  reframe(530)
}
$('wide').onclick = $('map').onclick = () => selectMode(true)
$('follow').onclick = () => selectMode(false)
function magnify(factor) {
  zoom = clamp(zoom * factor, overview ? 0.77 : 0.69, overview ? 1.37 : 1.74)
  reframe(155)
}
$('closer').onclick = () => magnify(1.23)
$('farther').onclick = () => magnify(1 / 1.23)
track.addEventListener(
  'wheel',
  (e) => {
    if (e.ctrlKey || !st) return
    e.preventDefault()
    magnify(Math.exp(clamp(-e.deltaY * 0.002, -0.2, 0.2)))
  },
  { passive: false },
)
track.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || e.target.closest('#viewbar,#console,#prize,#map')) return
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, yaw, tilt }
})
track.addEventListener('pointermove', (e) => {
  if (drag?.id !== e.pointerId) return
  const dx = e.clientX - drag.x,
    dy = e.clientY - drag.y
  if (!drag.moved && Math.hypot(dx, dy) < 6) return
  if (!drag.moved) track.setPointerCapture(e.pointerId)
  drag.moved = true
  yaw = drag.yaw - dx * 0.007
  tilt = clamp(drag.tilt + dy * 0.005, -0.28, 0.41)
  transition = 0
  invalidate()
})
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture'])
  track.addEventListener(event, (e) => {
    if (drag?.id === e.pointerId) drag = null
  })
function resize() {
  w = canvas.clientWidth
  h = canvas.clientHeight
  bleed = world.clientWidth - w
  dpr = Math.min(devicePixelRatio, 2)
  canvas.width = Math.round(w * dpr)
  canvas.height = Math.round(h * dpr)
  c.setTransform(dpr, 0, 0, dpr, 0, 0)
  if (chart) {
    world.width = Math.round((w + bleed) * dpr)
    world.height = canvas.height
    chart.setTransform(dpr, 0, 0, dpr, 0, 0)
  }
  island?.resize(w + bleed, h, Math.min(dpr, 1.6))
  transition = 0
  invalidate()
}
new ResizeObserver(resize).observe(canvas)
reduced.addEventListener('change', invalidate)
document.addEventListener('visibilitychange', invalidate)

export function highlight(route) {
  preview = route
  zoom = 1
  reframe(420)
}
export function board(state, team, duration = 0) {
  if (st?.board.length !== state.board.length) {
    island?.dispose()
    island = gpu ? makeIsland(world, state, colors) : null
    track.dataset.renderer = island ? '3d' : 'plan'
    sites.replaceChildren()
    resize()
  }
  if (!state.turn && st?.turn) opening = true
  st = state
  cast = team
  labels = state.board.map(siteButton)
  island?.update(st)
  preview = null
  move = duration && !reduced.matches ? state.log[0] : null
  receipt = move
  ms = duration
  began = performance.now()
  if (move) {
    // Older replays predate recorded paths and only ever used the coastal ring.
    if (!move.path)
      move = { ...move, path: Array.from({ length: move.steps + 1 }, (_, i) => (move.pos - move.steps + i + 28) % 28) }
    animateActor(team[move.seat]).then(invalidate)
  }
  reframe(move ? ms * 0.24 : 0)
  previews().then(invalidate)
}
function location(now) {
  const progress = move ? clamp((now - began) / ms, 0, 1) : 1
  const seat = move?.seat || st.active || st.winner || st.log[0]?.seat
  const p = points[st.players[seat].pos].clone()
  let action = 'idle'
  if (move && progress < landingAt) {
    const u = clamp((progress - 0.19) / (landingAt - 0.19), 0, 0.99999) * move.steps
    const n = Math.floor(u),
      k = u - n,
      a = points[move.path[n]],
      b = points[move.path[n + 1]]
    p.lerpVectors(a, b, k)
    p.y += Math.sin(Math.PI * k) * 0.232
    if (u > 0) {
      const [x1, y1] = project(a),
        [x2, y2] = project(b)
      action = Math.abs(x2 - x1) > Math.abs(y2 - y1) ? (x1 < x2 ? 'R' : 'L') : y1 < y2 ? 'D' : 'U'
    }
  } else if (move) action = move.cost ? 'cheer' : move.fee ? 'alert' : 'idle'
  return { p, action, seat, progress }
}
function framing(now, actor) {
  const aspect = w / h
  const wide = overview || (opening && !st.turn && !move && !preview) || (!move && !!st.result)
  // Square up for choosing a route. Wide desktops can fit an oblique
  // view of the whole archipelago without shrinking the names on each plot.
  const panoramic = wide && !preview && w > 733
  const azimuth = panoramic ? yaw - 0.485 : yaw
  let span = 0,
    target = actor.p.clone(),
    angle = 0.787,
    offset = 0.023
  if (wide) {
    const a = Math.abs(Math.cos(azimuth)),
      b = Math.abs(Math.sin(azimuth))
    angle = panoramic ? 0.83 : 0.943
    const tiltAngle = clamp(angle + tilt, 0.62, 1.37)
    const room = Math.max(0.52, (h - (w < 600 ? 116 : 167)) / h)
    span = Math.max((20.35 * a + 13.4 * b) / aspect, ((12.15 * a + 17.85 * b) * Math.sin(tiltAngle)) / room)
    if (panoramic) offset = 0.051
    target.set(0, 0.49, 0.19)
    if (preview) {
      const bottom = $('deal').offsetTop
      const top = w < 600 ? 73 : 80
      span = Math.max(span, ((12.4 * a + 18 * b) * Math.sin(tiltAngle) * h) / Math.max(90, bottom - top - 10))
      offset = 0.5 - (top + bottom - 10) / (2 * h)
    }
  } else if (preview) {
    // Fit both ends of the route *above* the transaction sheet. In perspective
    // the near end can be much larger than the far end after a camera rotation.
    const path = (preview.path || [st.players[st.active].pos, preview.pos]).map((i) => points[i])
    target = new T.Box3().setFromPoints(path).getCenter(new T.Vector3())
    const top = 65,
      bottom = Math.max(top + 90, $('deal').offsetTop - 13)
    offset = 0.5 - (top + bottom) / 2 / h
    angle = 1.035
    const phi = clamp(angle + tilt, 0.53, 1.4),
      az = yaw
    const f = 2 * Math.tan((camera.fov * Math.PI) / 360)
    span = 7.05
    for (const pt of path) {
      const { x, y, z } = pt.clone().sub(target)
      const right = x * Math.cos(az) - z * Math.sin(az)
      const radial = x * Math.sin(az) + z * Math.cos(az)
      const dy = y * Math.cos(phi) - radial * Math.sin(phi)
      const depth = y * Math.sin(phi) + radial * Math.cos(phi)
      const sx = ((Math.abs(right) + 1.1) * h) / (w / 2 - 12)
      const sy = (Math.max(1.48 + dy, 1.18 - dy) * h) / ((bottom - top) / 2 - 9)
      span = Math.max(span, Math.max(sx, sy) + depth * f)
    }
  } else {
    span = Math.max(8.25, 6.72 / aspect)
    // Ease toward the next seat once a move has settled. The camera follows
    // world-space waypoints through corners, including elevated bridge segments.
    target.y = move ? mix(points[move.path[0]].y, points[move.pos].y, actor.progress) + 0.32 : target.y + 0.32
  }
  const dest = {
    target,
    angle: clamp(angle + tilt, 0.53, 1.4),
    yaw: azimuth,
    span: span / zoom,
    offset,
  }
  const t = from && transition ? ease(clamp((now - changed) / transition, 0, 1)) : 1
  if (t === 1) view = dest
  else {
    view = { target: from.target.clone().lerp(target, t) }
    for (const key of ['angle', 'yaw', 'span', 'offset']) view[key] = mix(from[key], dest[key], t)
    view.span += Math.sin(Math.PI * t) * from.target.distanceTo(target) * 0.42
  }
  const d = view.span / (2 * Math.tan((camera.fov * Math.PI) / 360))
  camera.setViewOffset(w, h, 0, h * view.offset, w + bleed, h)
  camera.position.setFromSphericalCoords(d, Math.PI / 2 - view.angle, view.yaw).add(view.target)
  camera.lookAt(view.target)
  camera.updateMatrixWorld()
  if (track.dataset.focus !== actor.seat) track.dataset.focus = actor.seat
  const mode = wide ? 'wide' : preview ? 'path' : 'follow'
  if (track.dataset.camera !== mode) track.dataset.camera = mode
}
function mark(x, y, r, color) {
  c.beginPath()
  c.ellipse(x, y, r, r * Math.sin(view.angle), 0, 0, Math.PI * 2)
  c.fillStyle = color
  c.fill()
}
function units(i) {
  const { x, y, z } = points[i]
  const right = new T.Vector3().setFromMatrixColumn(camera.matrixWorld, 0)
  return project(right.add(new T.Vector3(x, y, z)))[0] - project(points[i])[0]
}
function routeAt(progress) {
  return preview || (progress < landingAt ? move : null)
}
function drawRoute(time, path) {
  if (!path) return
  const stops = path.map((i) => projected[i])
  const unit = h / view.span
  const r = clamp(unit * 0.149, 7, 18)
  c.save()
  if (preview) {
    c.fillStyle = '#0a344524'
    c.fillRect(0, 0, w, h)
  }
  const line = (color, d) => {
    c.beginPath()
    stops.forEach(([x, y], n) => (n ? c.lineTo(x, y) : c.moveTo(x, y)))
    c.strokeStyle = color
    c.lineCap = c.lineJoin = 'round'
    c.lineWidth = d
    c.stroke()
  }
  line('#704222', r * 0.89)
  line('#ffb92e', r * 0.68)
  function disc(x, y, size, fill) {
    c.fillStyle = fill
    c.beginPath()
    c.arc(x, y, size, 0, 2 * Math.PI)
    c.fill()
  }
  for (let i = 1; i < path.length; i++) {
    const [x, y] = stops[i]
    const last = i === path.length - 1
    const radius = last ? r * 1.1 : r
    if (last && preview) {
      const outer = radius * (1.22 + 0.073 * Math.cos(time * 5))
      disc(x, y, outer + 2, '#965623')
      disc(x, y, outer, '#ffe088')
    }
    disc(x, y, radius + 1.8, '#fffaf0')
    disc(x, y, radius, last ? '#ffbc36' : '#153858')
    c.fillStyle = last ? '#232e40' : '#fff'
    c.font = 'bold ' + Math.round(radius * 1.25) + 'px sans-serif'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillText(i, x, y + 0.8)
  }
  c.restore()
}

// Use the projected tile corners for hit testing. The text itself stays level
// as the camera rotates, so neighbouring hit areas must not follow the text.
const corners = points.map((p, i) => {
  const { dx, dz } = sizeOf(i)
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([x, z]) => p.clone().add(new T.Vector3(x * dx * 0.491, 0.026, z * dz * 0.491)))
})
function renderLabels(occupied, progress) {
  const path = routeAt(progress)?.path
  const close = track.dataset.camera === 'follow' && !move
  const cos = Math.abs(Math.cos(view.yaw)),
    sin = Math.abs(Math.sin(view.yaw))
  for (const [i, b] of labels.entries()) {
    const [x, y] = projected[i]
    const unit = units(i)
    const { dx, dz } = sizeOf(i)
    const width = unit * (dx * cos * cos + dz * sin * sin)
    const height = unit * (dx * sin * sin + dz * cos * cos) * Math.sin(view.angle)
    const inner = i >= 28
    // On the narrow sides, reserve a column for the pawn instead of
    // extending its head over the name of the tile directly behind it.
    const standing = occupied.has(i)
    const group = st.seats.filter((s) => st.players[s].alive && st.players[s].pos === i).length > 1
    const landing = move?.pos === i && progress >= landingAt
    const share = !!(
      island &&
      st.board[i].owner &&
      standing &&
      width >= 93 &&
      height >= 55 &&
      !group &&
      !path?.includes(i)
    )
    const lateral =
      !share &&
      !group &&
      i >= 32 &&
      cos > 0.82 &&
      width >= 58 &&
      height > 30 &&
      occupied.has(i) &&
      !move &&
      !path?.includes(i)
    const beside = width >= (inner ? 58 : close ? 72 : 115) && height > 32
    const scale = beside ? (inner || width < 115 ? 0.73 : 0.915) : inner ? 0.61 : 0.92
    const offset = share ? 0.495 : beside ? 0.425 : width < 55 ? 0 : inner ? 0.144 : 0.235
    const growth = landing && move.cost ? ease(clamp((progress - landingAt) / 0.19, 0.01, 1)) : 1
    lotLayout[i] = { beside, offset, scale: share ? 0.74 : scale, lateral, share, growth, yaw: view.yaw }
    b.classList.toggle('along', !!path?.includes(i))
    b.hidden = x < 0 || y < 0 || x > w || y > h
    if (b.hidden) continue
    const outline = corners[i].map((pt) => {
      const [u, v] = project(pt)
      return `calc(50% + ${(u - x).toFixed(2)}px) calc(50% + ${(v - y).toFixed(2)}px)`
    })
    b.style.setProperty('--bounds', `polygon(${outline.join(',')})`)
    b.style.left = x + 'px'
    b.style.top = y + 'px'
    b.style.width = Math.max(20, width * 0.96) + 'px'
    b.style.height = Math.max(20, height * 0.95) + 'px'
    const textWidth = lateral || (st.board[i].owner && beside && !occupied.has(i)) ? width * 0.462 : width
    const font = clamp(Math.min(textWidth / 3.17, height * (width >= 58 ? 0.303 : 0.48)), 10, close ? 21 : 17)
    b.style.fontSize = font + 'px'
    b.classList.toggle('standing', standing)
    b.classList.toggle('illustrated', width > 65 && height > 42)
    b.style.setProperty('--picture', Math.floor(Math.min(height * 0.56, width * 0.452, 79)) + 'px')
    b.classList.toggle('beside', beside)
    b.classList.toggle('lateral', lateral)
    b.classList.toggle('group', group)
    b.classList.toggle('crowded', standing && !lateral && height < 48)
    b.style.setProperty('--pad', Math.max(2, height * 0.081) + 'px')
    b.classList.toggle('tiny', width < 58 || height < 32)
    b.classList.toggle('micro', width < 33 || height < 16)
    b.classList.toggle('detail', close && width > 94 && height > 61)
    b.classList.toggle(
      'here',
      preview &&
        path?.includes(i) &&
        height > 83 &&
        path.every((j) => j === i || Math.abs(projected[j][0] - x) > width * 0.36 || projected[j][1] < y + 14),
    )
  }
}
function actors(actor, time) {
  const seats = st.seats.filter((s) => st.players[s].alive || s === move?.seat)
  const groups = new Map()
  for (const s of seats) {
    const key = move?.seat === s && actor.progress < landingAt ? 'moving' : st.players[s].pos
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(s)
  }
  let focus
  const items = []
  for (const [i, seats] of groups) {
    const active = seats.includes(actor.seat)
    const seat = active ? actor.seat : seats[0]
    const place = active ? actor.p : points[i]
    const [x, y] = project(place, 0.064)
    const unit = project(place.clone().add(new T.Vector3().setFromMatrixColumn(camera.matrixWorld, 0)), 0.064)[0] - x
    if (!active && routeAt(actor.progress)?.path?.includes(i)) continue
    const share = lotLayout[i]?.share
    const size = clamp(
      unit * (share ? (active ? 1.02 : 0.802) : active ? (i >= 28 ? 1.07 : 1.21) : i >= 28 ? 0.74 : 0.96),
      25,
      136,
    )
    const remaining = seats.filter((s) => s !== seat)
    const lateral = lotLayout[i]?.lateral && !remaining.length
    const item = {
      seat,
      x: x + (share ? unit * 0.404 : lateral ? -unit * 0.421 : 0),
      y: y + size * (lateral ? 0.303 : i >= 28 ? -0.098 : -0.061),
      size,
      active,
      remaining,
      lateral,
    }
    items.push(item)
    if (active) focus = item
  }
  for (const { seat, x, y, size, active, remaining } of items.sort((a, b) => a.y - b.y)) {
    if (x < -size || x > w + size || y < -size || y > h + size) continue
    const action = st.winner === seat ? 'win' : active ? actor.action : 'idle'
    c.save()
    c.shadowColor = '#0a2a4f66'
    c.shadowBlur = size * 0.089
    c.translate(x, y)
    c.scale(1, 0.5)
    mark(0, 5, size * 0.361, active ? '#ad6c1f' : '#344961')
    mark(0, 0, size * 0.365, active ? '#ffb02c' : '#ffffff')
    mark(0, 0, size * 0.303, colors[seat])
    c.setTransform(dpr, 0, 0, dpr, 0, 0)
    c.shadowOffsetY = 2
    c.shadowBlur = 3
    pawn(c, cast[seat] || defaults[seat], seat, x, y, size, pose(action, time))
    c.restore()
    // Co-located pawns share one base. Identifiers stay readable at small scales.
    if (remaining.length) {
      const r = clamp(size * 0.14, 6, 11)
      c.save()
      c.font = 'bold ' + Math.round(r * 1.36) + 'px sans-serif'
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      remaining.forEach((s, n) => {
        const dx = x + (n - (remaining.length - 1) / 2) * (2 * r + 2)
        const dy = y + 0.17 * size + r * 0.32
        c.beginPath()
        c.arc(dx, dy, r, 0, Math.PI * 2)
        c.fillStyle = colors[s]
        c.fill()
        c.strokeStyle = '#fff'
        c.lineWidth = 1.5
        c.stroke()
        c.fillStyle = '#fff'
        if (st.labels) {
          c.save()
          c.clip()
          pawn(c, cast[s], s, dx, dy + r * 1.85, r * 2.86)
          c.restore()
        } else c.fillText(s, dx, dy + 0.5)
      })
      c.restore()
    }
  }
  const tag = $('beacon')
  tag.hidden = !focus || !!st.result
  if (!tag.hidden) {
    const { seat, x, y, size, lateral } = focus
    const label = st.labels?.[seat] || seat
    if (tag.textContent !== label) tag.textContent = label
    const right = x < w - 1.05 * size
    tag.style.left = clamp(x + (right ? 1 : -1) * (size * 0.38 + 3), 14, w - 14) + 'px'
    tag.style.top = Math.max(18, y - size * (lateral ? 0.865 : 0.753)) + 'px'
    tag.style.setProperty('--seat', colors[seat])
  }
}

const map = $('map'),
  ink = map.querySelector('canvas').getContext('2d')
function bearings(actor) {
  map.hidden = track.dataset.camera !== 'follow' || !!st.result
  if (map.hidden) return
  // On phones keep the inset over open water on the near side of the board.
  if (w <= 600 && !move) {
    const near = actor.p.z * Math.cos(view.yaw) + actor.p.x * Math.sin(view.yaw)
    map.classList.toggle('lower', near > 1.5)
  }
  ink.setTransform(1, 0, 0, 1, 160, 131)
  ink.clearRect(-160, -131, 320, 262)
  function dot(p, r, color) {
    ink.beginPath()
    ink.arc(p.x * 17.6, p.z * 19, r, 0, 2 * Math.PI)
    ink.fillStyle = color
    ink.fill()
  }
  ink.lineWidth = 6
  for (const [a, b] of Object.entries(st.bridges || {})) {
    ink.strokeStyle = +a < 28 ? '#ffb352' : '#59f8c0'
    ink.beginPath()
    ink.moveTo(points[a].x * 17.6, points[a].z * 19)
    ink.lineTo(points[b].x * 17.6, points[b].z * 19)
    ink.stroke()
  }
  st.board.forEach((site, i) => dot(points[i], 8, site.owner ? colors[site.owner] : i < 28 ? '#ccefff' : '#8cf1e1'))
  for (const s of st.seats) {
    if (s === actor.seat || !st.players[s].alive) continue
    const p = points[st.players[s].pos]
    dot(p, 13, '#fff')
    dot(p, 10, colors[s])
  }
  dot(actor.p, 20, '#ffca32')
  dot(actor.p, 14, 'white')
  dot(actor.p, 10, colors[actor.seat])
}
function outline(a, b, color, lw) {
  chart.beginPath()
  chart.moveTo(...a)
  chart.lineTo(...b)
  chart.strokeStyle = color
  chart.lineWidth = lw
  chart.lineCap = 'round'
  chart.stroke()
}
function plan(occupied) {
  // Draw the same physical spaces and bridge arrows beneath the HTML labels.
  const c = chart
  c.clearRect(0, 0, w + bleed, h)
  const unit = h / view.span
  for (const [a, b] of Object.entries(st.bridges || {})) {
    const start = projected[a],
      end = projected[b]
    outline(start, end, '#e5c595', unit * 0.82)
    c.save()
    c.translate((start[0] + end[0]) / 2, (start[1] + end[1]) / 2)
    c.rotate(Math.atan2(end[1] - start[1], end[0] - start[0]))
    for (const side of [-1, 1]) outline([-unit * 0.08, side * unit * 0.2], [unit * 0.08, 0], '#214c5c', unit * 0.066)
    c.restore()
  }
  for (const [i, [x, y]] of projected.entries()) {
    const { dx, dz } = sizeOf(i)
    c.beginPath()
    for (const side of [-1, 1]) {
      for (const sign of [-1, 1]) {
        const p = points[i].clone()
        p.x += side * dx * 0.483
        p.z += side * sign * dz * 0.483
        c.lineTo(...project(p, 0.026))
      }
    }
    c.closePath()
    c.fillStyle = i < 28 ? '#fff3de' : '#bae8cf'
    c.fill()
    const { owner } = st.board[i]
    if (owner && !occupied.has(i)) {
      const { beside } = lotLayout[i]
      c.beginPath()
      c.arc(x - (beside ? unit * 0.45 : 0), y - (beside ? 0 : unit * 0.22), unit * 0.245, 0, Math.PI * 2)
      c.fillStyle = colors[owner]
      c.fill()
    }
  }
}
function paint(now) {
  requestAnimationFrame(paint)
  if (!st || !w || !h || document.hidden) return
  const moving = !!move || now - changed < transition || drag?.moved
  if (!dirty && (reduced.matches || now - last < (moving || receipt ? 14 : 48))) return
  last = now
  const t = reduced.matches ? 0 : now * 0.001
  const actor = location(now)
  framing(now, actor)
  projected = st.board.map((_, i) => project(points[i], 0.026))
  c.clearRect(0, 0, w, h)
  const occupied = new Set(
    st.seats.filter((s) => st.players[s].alive && s !== move?.seat).map((s) => st.players[s].pos),
  )
  if (move) occupied.add(move.pos)
  for (const i of routeAt(actor.progress)?.path || []) occupied.add(i)
  if (dirty || moving || transition) renderLabels(occupied, actor.progress)
  if (island) island.paint(camera, t, occupied, lotLayout, light.getAttribute('aria-pressed') === 'true')
  else plan(occupied)
  if (now - changed >= transition) transition = 0
  dirty = false
  drawRoute(t, routeAt(actor.progress)?.path)
  actors(actor, t)
  if (receipt) {
    const u = (now - began - landingAt * ms) / Math.min(615, ms * 0.56)
    if (u >= 1 || reduced.matches) receipt = null
    else if (u >= 0) {
      const i = receipt.pos
      settle(c, receipt, ...projected[i], units(i), u, w)
    }
  }
  bearings(actor)
  if (move && actor.progress === 1) {
    move = null
    reframe(ms * 0.395)
  }
}
requestAnimationFrame(paint)
