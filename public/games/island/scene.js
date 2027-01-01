// The chart uses the engine's node ids. The shoreline, trails and vegetation are
// cached separately from the crew, remaining supplies, camps and weather.
export const legend = [['#ffdb70', '食物'], ['#ff9b59', '木材'], ['#e4f4ff', '交易路线']]

const W = 900, H = 675, TAU = Math.PI * 2
const POINTS = [
  [450, 88], [714, 140], [818, 336], [710, 536],
  [446, 593], [181, 531], [86, 330], [187, 139],
  [450, 190], [604, 224], [668, 338], [605, 451],
  [451, 486], [286, 450], [228, 330], [292, 218],
  [533, 275], [532, 404], [367, 404], [367, 273], [450, 339],
]
const SIN = Math.sin, COS = Math.cos
const atlas = new WeakMap()

function oval(c, x, y, w, h, fill, angle = 0) {
  c.beginPath()
  c.ellipse(x, y, w, h, angle, 0, TAU)
  c.fillStyle = fill
  c.fill()
}
function path(c, points) {
  c.beginPath()
  c.moveTo(points[0], points[1])
  for (let i = 2; i < points.length; i += 2) c.lineTo(points[i], points[i + 1])
}
function poly(c, fill, ...points) {
  path(c, points)
  c.closePath()
  c.fillStyle = fill
  c.fill()
}
function line(c, stroke, width, ...points) {
  path(c, points)
  c.strokeStyle = stroke
  c.lineWidth = width
  c.stroke()
}
function panel(c, x, y, width, height, r, fill) {
  c.beginPath()
  c.roundRect(x, y, width, height, r)
  c.fillStyle = fill
  c.fill()
}
function text(c, value, x, y, size, fill) {
  c.font = 'bold ' + size + 'px system-ui, sans-serif'
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.fillStyle = fill
  c.fillText(value, x, y)
}

function palm(c, x, y, size, lean) {
  c.save()
  c.translate(x, y)
  c.scale(size * lean, size)
  oval(c, 6, -1, 19, 5, '#22492456')
  poly(c, '#714124', -4, 0, -5, -17, 4, -34, 9, -34, 1, -16, 4, 0)
  line(c, '#d78d40', 2, -2, -4, -3, -16, 5, -31)
  for (let i = 0; i < 7; i++) {
    c.save()
    c.translate(6, -34)
    c.scale(i % 2 ? -1 : 1, 1)
    c.rotate([-0.6, -0.3, 0.1, 0.23, 0.65, 0.76, 1.14][i])
    poly(c, '#125b36', -1, 2, 6, -7, 18, -5, 25, 1, 29, 10, 22, 6, 21, 2, 19, 5, 9, 1)
    poly(c, i < 3 ? '#b9dc4a' : '#61b543', -1, 0, 6, -8, 16, -7, 24, -2, 28, 6, 17, -1, 10, -3)
    c.restore()
  }
  oval(c, 5, -30, 3.5, 4, '#a6521e')
  oval(c, 9, -31, 3, 3, '#ffbb3b')
  c.restore()
}

function bush(c, x, y, scale, fruit = false) {
  c.save()
  c.translate(x, y)
  c.scale(scale, scale)
  oval(c, 3, 1, 22, 7, '#314d2680')
  for (const [a, b, r] of [[0, -15, 15], [-12, -8, 10], [10, -8, 12], [0, -5, 9]]) {
    oval(c, a, b, r, r * 0.9, '#216334')
    oval(c, a - 1, b - 3, r * 0.9, r * 0.8, '#519c30')
    oval(c, a - 4, b - r / 1.5, r * 0.6, r * 0.35, '#a4c83f', -0.35)
    if (fruit) {
      oval(c, a + 4, b, 4.5, 5, '#c9481e')
      oval(c, a + 3.5, b - 2, 4, 4, '#ff9d2d')
      oval(c, a + 2, b - 3, 1.6, 1.4, '#ffec7d')
    }
  }
  c.restore()
}

function rocks(c, x, y, scale) {
  c.save()
  c.translate(x, y)
  c.scale(scale, scale)
  oval(c, 4, 0, 17, 6, '#18323c4a')
  poly(c, '#627a75', -14, -3, -9, -12, 1, -16, 8, -12, 13, 0, 0, 3)
  poly(c, '#c1caac', -14, -3, -9, -12, 1, -16, 8, -12, -2, -9, -7, 0)
  poly(c, '#91a68c', -5, -1, 0, -9, 8, -12, 3, -2)
  oval(c, 11, 1, 6, 4, '#91a68c')
  oval(c, 10, -1, 4, 2, '#c1caac')
  c.restore()
}

function site(c, kind) {
  if (kind === 'grove') {
    palm(c, -15, 4, 0.83, -1)
    palm(c, 5, 4, 1.18, 1)
    for (let i = 0; i < 3; i++) {
      const x = i === 0 ? 0 : -6 + i * 4, y = i === 0 ? -7 : i * 5 - 4
      line(c, '#753d23', 8, x - 17, y - 4, x + 4, y)
      line(c, '#dc8742', 3, x - 17, y - 6, x + 4, y - 2)
      oval(c, x + 4, y, 4, 4, '#ffcf82')
      oval(c, x + 4, y, 2, 2, '#ab6236')
    }
  } else if (kind === 'fruit') {
    bush(c, -12, -1, 0.87, true)
    bush(c, 5, -2, 1.25, true)
    bush(c, -3, 7, 0.7, true)
  } else if (kind === 'wreck') {
    oval(c, 0, 0, 38, 12, '#449688')
    oval(c, 0, -3, 30, 10, '#5ee2cf')
    c.save()
    c.rotate(0.18)
    line(c, '#543524', 4, -5, -3, -5, -54)
    poly(c, '#ff6340', -5, -55, 16, -50, -5, -46)
    poly(c, '#e8c997', -8, -44, -28, -16, -8, -18)
    poly(c, '#fff6d5', -2, -44, 19, -37, 22, -19, 13, -21, 10, -16, 6, -19, -2, -17)
    poly(c, '#6c3926', -35, -16, -10, -11, 7, -13, 13, -7, 17, -14, 33, -18, 20, 3, -18, 4)
    line(c, '#cc7e41', 4, -33, -15, -6, -10, 5, -12)
    line(c, '#cf8642', 3, -24, -8, -9, -5, 16, -5)
    c.restore()
  } else {
    oval(c, -1, -2, 31, 16, '#f0e19d')
    oval(c, -1, -3, 28, 14, '#3bceb9')
    oval(c, 0, -6, 24, 10, '#157f91')
    line(c, '#adefd7', 2, -12, 3, -5, 4, 2, 3)
    if (kind === 'spring') {
      rocks(c, -14, -10, 1.1)
      rocks(c, -4, -20, 1)
      palm(c, 10, -10, 0.73, 1)
      poly(c, '#5eddec', -9, -21, 0, -21, 5, -3, -13, -3)
      line(c, '#e1ffff', 2, -5, -21, -7, -6)
      oval(c, -4, -4, 10, 3, '#d8fbdf')
      bush(c, -21, -1, 0.5, true)
    } else {
      line(c, '#6b462f', 4, -23, 3, -23, -19, -9, -27, -9, -7)
      for (let j = 0; j < 5; j++) {
        line(c, '#c48948', 4, -29, 5 - j * 4, -13, 5 - j * 4)
      }
      poly(c, '#e7ffff', 1, -8, 11, -20, 17, -21, 22, -17, 17, -10, 10, -8, 4, -4, 5, -9)
      oval(c, 17, -17, 1.7, 1.7, '#145470')
      oval(c, 2, -4, 3, 1.5, '#b1f5db')
    }
  }
}

function chart(state) {
  const canvas = document.createElement('canvas')
  canvas.width = W * 2
  canvas.height = H * 2
  const c = canvas.getContext('2d')
  c.scale(2, 2)
  c.lineCap = c.lineJoin = 'round'
  let seed = state.seed | 0
  const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296)
  const ocean = c.createRadialGradient(450, 320, 160, 450, 320, 570)
  ocean.addColorStop(0, '#19bfba')
  ocean.addColorStop(0.65, '#0a8d9d')
  ocean.addColorStop(1, '#063f65')
  c.fillStyle = ocean
  c.fillRect(0, 0, W, H)
  const coast = []
  for (let i = 0; i < 300; i++) {
    const a = i / 300 * TAU
    // Eight low headlands around recessed coves.
    const r = 1 + 0.041 * COS(8 * a) + 0.017 * SIN(17 * a) + 0.009 * SIN(39 * a) + rand() * 0.013
    coast.push([388 * r * COS(a), 277 * r * SIN(a)])
  }
  function contour(factor, y, fill) {
    c.beginPath()
    for (const [x, h] of coast) c.lineTo(W / 2 + x * factor, H / 2 + h * factor + y)
    c.closePath()
    c.fillStyle = fill
    c.fill()
  }
  for (const [r, dy, color] of [
    [1.18, 9, '#16beb05e'], [1.13, 10, '#13ceb691'], [1.09, 9, '#66e2c9'],
    [1.055, 9, '#b1f7dc'], [1.04, 8, '#f0fff2'], [1.014, 9, '#b38150'],
    [1.013, 3, '#eaba6d'], [1.01, 0, '#fff1bc'], [0.98, 0, '#f4d88e'],
    [0.89, 0, '#deb26b'], [0.88, -7, '#4f792f'], [0.866, -9, '#a3ca54'], [0.81, -9, '#88b340'],
  ]) contour(r, dy, color)

  for (let i = 0; i < 2400; i++) {
    const x = rand() * W, y = rand() * H
    const d = Math.hypot((x - 450) / 390, (y - 337) / 278)
    if (d < 0.82) {
      oval(c, x, y, 1 + rand() * 8, 1 + rand() * 3, i % 2 ? '#f5e96535' : '#418d3440', rand() - 0.5)
    } else if (d < 0.96) {
      oval(c, x, y, 0.5 + rand() * 2, 1, '#ba8a3d61')
    } else if (d > 1.06) {
      oval(c, x, y, 1 + rand() * 10, 1 + rand() * 2, i % 3 ? '#9cf9ea30' : '#105a7645')
    }
  }
  for (const [x, y, scale] of [[80, 173, 1.5], [106, 152, 0.8], [797, 97, 1], [855, 454, 1.3], [817, 554, 0.55], [84, 504, 1.1], [126, 578, 0.55], [544, 27, 0.66]]) {
    oval(c, x, y + 4, 23 * scale, 6 * scale, '#8ce3dc')
    rocks(c, x, y, scale)
  }
  for (const node of state.nodes) {
    const [x, y] = POINTS[node.id]
    for (const j of node.links) {
      if (node.id > j) continue
      const [u, v] = POINTS[j]
      line(c, '#7351274d', 12, x, y + 2, u, v + 2)
      line(c, '#dbb96e', 10, x, y, u, v)
      c.setLineDash([4, 6])
      line(c, '#fff3ae', 3, x, y, u, v)
      c.setLineDash([])
    }
  }
  // Plant in small groves outside the paths, preserving sight lines.
  const vegetation = []
  for (let i = 0; i < 230; i++) {
    const x = rand() * W, y = rand() * H
    if (Math.hypot((x - 450) / 390, (y - 337) / 278) > 0.88) continue
    if (POINTS.some(([u, v]) => Math.hypot((x - u) * 0.8, y - v - 6) < 54)) continue
    vegetation.push([x, y, rand() * 0.48 + 0.36, i])
  }
  for (const [x, y, size, i] of vegetation.sort((a, b) => a[1] - b[1])) {
    if (i % 3 === 1) palm(c, x, y, size, i % 2 ? -1 : 1)
    else if (i % 5 === 0) rocks(c, x, y, size)
    else bush(c, x, y, size)
  }
  for (const node of state.nodes) {
    const [x, y] = POINTS[node.id]
    c.save()
    c.translate(x, y)
    oval(c, 0, 3, 35, 18, '#71592e80')
    oval(c, 0, 0, 35, 18, '#ffe8a2')
    site(c, node.kind)
    c.restore()
  }
  return canvas
}

function camp(c, color, t) {
  oval(c, 2, 1, 27, 8, '#4a3f3380')
  poly(c, '#432f29', -23, 3, -9, -25, 8, -24, 24, -2, 8, 6)
  poly(c, color, -9, -25, 7, -25, 22, -3, 7, 3)
  poly(c, '#fff2c8', -22, 2, -9, -25, 6, 3)
  poly(c, '#4a3930', -15, 2, -10, -16, -5, 2)
  line(c, '#754320', 2, -8, -23, -8, -41)
  poly(c, color, -7, -41, 10, -36, -7, -32)
  oval(c, -25, 2, 6, 3, '#794625')
  oval(c, -25, -3, 4, 5 + SIN(t * 0.02), '#ff693b')
  oval(c, -25, -2, 2, 3, '#fff17f')
  for (let i = 0; i < 3; i++) {
    const f = (t / 1500 + i / 3) % 1
    oval(c, -25 + 3 * SIN(f * 5), -9 - f * 20, 2 + 3 * f, 2 + f, 'rgba(255,255,245,' + (1 - f) / 2 + ')')
  }
}

function provisions(c, node, scale) {
  const food = node.kind !== 'grove', wood = node.kind === 'grove' || node.kind === 'wreck'
  c.save()
  c.translate(0, 21)
  c.scale(scale, scale)
  const half = food && wood ? 34 : 18
  panel(c, -half, -10, half * 2, 20, 10, '#173127ed')
  function count(x, n, color) {
    oval(c, x - 8, 0, 4, 4, n ? color : '#788473')
    text(c, n, x + 5, 1, 14, n ? '#fffde1' : '#adbaa8')
  }
  if (food) count(wood ? -16 : 0, node.food, '#ffdb70')
  if (wood) count(food ? 16 : 0, node.wood, '#ff9b59')
  c.restore()
}

function partyOffsets(state) {
  const groups = new Map()
  for (const seat of state.seats) {
    const p = state.players[seat]
    if (!p.alive) continue
    if (!groups.has(p.at)) groups.set(p.at, [])
    groups.get(p.at).push(seat)
  }
  const result = {}
  for (const [at, group] of groups) {
    const [x, y] = POINTS[at]
    group.forEach((s, i) => {
      const crowded = group.length > 2
      result[s] = crowded
        ? [x - 45 + 30 * (i % 4), y - 12 + 41 * Math.floor(i / 4), 0.8]
        : [x + (i ? -38 : 38), y + 5, 1]
    })
  }
  return result
}

function scout(c, color, x, y, size, walk) {
  c.save()
  c.translate(x, y)
  c.scale(size, size)
  oval(c, 1, 0, 8, 3, '#5037238a')
  line(c, '#49342b', 4, -2, -7, -3 + walk * 2, -1)
  line(c, '#49342b', 4, 2, -7, 3 - walk * 2, -1)
  panel(c, -7, -16, 13, 12, 3, '#2a3741')
  panel(c, -5, -16, 11, 10, 3, color)
  oval(c, 0, -17, 7, 6, '#573526')
  oval(c, 1, -17, 6, 5, '#ffca91')
  oval(c, 4, -17, 1, 1.5, '#3c3224')
  oval(c, 0, -22, 9, 3, '#af6d35')
  oval(c, 0, -23, 9, 2.5, '#ffe196')
  panel(c, -6, -28, 12, 6, 3, '#ffe2a9')
  line(c, color, 2, -5, -23, 5, -23)
  c.restore()
}

function party(c, seat, p, color, time, moving, action, scale) {
  const offset = seat.charCodeAt(0)
  const bounce = SIN(time / (moving ? 73 : 400) + offset)
  for (let i = p.people - 1; i >= 0; i--) {
    const x = i === 0 ? 0 : i === 1 ? -10 : 10
    const y = (i ? -4 : 3) + bounce * (moving || action === 'gather' ? 2 : 0.6)
    scout(c, color, x, y, i ? 0.8 : 1.08, moving ? bounce : 0)
  }
  c.save()
  c.translate(0, -40 + bounce)
  c.scale(scale, scale)
  if (action === 'raid' || action === 'trade') {
    oval(c, 0, 0, 18, 18, action === 'raid' ? '#ed473e' : '#faf7d4')
  }
  oval(c, 0, 1, 15, 15, '#112030')
  oval(c, 0, 0, 13, 13, color)
  text(c, seat, 0, 1, 17, '#0d1c2b')
  c.restore()
}

function exchange(c, [x, y], [u, v], now) {
  c.save()
  c.translate(x, y - 8)
  c.rotate(Math.atan2(v - y, u - x))
  const distance = Math.hypot(u - x, v - y)
  const lift = Math.min(90, distance * 0.23)
  c.beginPath()
  c.moveTo(0, 0)
  c.quadraticCurveTo(distance / 2, -lift, distance, 0)
  c.strokeStyle = '#063349a6'
  c.lineWidth = 5
  c.stroke()
  c.setLineDash([6, 8])
  c.lineWidth = 2
  c.strokeStyle = '#e4f4ff'
  c.stroke()
  const t = (now % 1750) / 1750
  for (const [pos, color] of [[1 - t, '#ffdb70'], [t, '#ff9b59']]) {
    const h = -2 * lift * pos * (1 - pos)
    oval(c, pos * distance, h, 7, 7, '#173127')
    oval(c, pos * distance, h, 5, 5, color)
  }
  c.restore()
}

function weather(c, day, time, scale) {
  const storm = day > 0 && day % 8 === 0
  if (storm) {
    c.fillStyle = '#123a5a40'
    c.fillRect(0, 0, W, H)
    for (let i = 0; i < 135; i++) {
      const x = ((i * 139.7 - (time * 0.23) % W) + W) % W
      const y = (i * 119.1 + time * 0.6) % H
      line(c, '#c4fbff87', 1.2, x, y, x - 6, y + 16)
    }
  }
  c.save()
  c.translate(15, 14)
  c.scale(scale, scale)
  panel(c, 0, 0, 122, 33, 16, '#063349d9')
  if (storm) {
    poly(c, '#ffdb70', 20, 4, 10, 19, 17, 19, 14, 29, 26, 13, 19, 13)
  } else {
    for (let i = 0; i < 8; i++) {
      const a = i / 8 * TAU
      line(c, '#ffdb70', 2, 19 + COS(a) * 8, 16 + SIN(a) * 8, 19 + COS(a) * 10, 16 + SIN(a) * 10)
    }
    oval(c, 19, 16, 6, 6, '#ffdb70')
  }
  const days = 8 - day % 8
  const label = document.documentElement.lang === 'en'
    ? storm ? 'Storm' : 'Storm in ' + days + 'd'
    : storm ? '风暴过境' : days + ' 天后风暴'
  text(c, label, 75, 17, 15, '#eaffe9')
  c.restore()
}

export function draw(ctx, state, {width, height, now, previous, progress, colors}) {
  const key = state.seed + '/' + state.nodes.map(n => n.kind).join()
  if (atlas.get(ctx)?.key !== key) atlas.set(ctx, {key, canvas: chart(state)})
  ctx.save()
  ctx.scale(width / W, height / H)
  ctx.lineCap = ctx.lineJoin = 'round'
  ctx.drawImage(atlas.get(ctx).canvas, 0, 0, W, H)
  for (let i = 0; i < 130; i++) {
    const x = i * 213.9 % W, y = i * 71.39 % H
    if (Math.hypot((x - 450) / 390, (y - 337) / 278) < 1.08) continue
    const t = now / 720 + i * 7
    oval(ctx, x + SIN(t) * 6, y, 5 + COS(t) * 4, 1.1, '#bdebe97a')
  }
  const scale = Math.max(1, Math.min(1.5, 780 / width))
  for (const node of state.nodes) {
    ctx.save()
    const [x, y] = POINTS[node.id]
    ctx.translate(x, y)
    provisions(ctx, node, scale)
    ctx.restore()
  }
  for (const [s, p] of Object.entries(state.players)) {
    if (p.camp === null) continue
    const [x, y] = POINTS[p.camp]
    ctx.save()
    ctx.translate(x - 28, y - 2)
    camp(ctx, colors[s], now)
    ctx.restore()
  }
  const to = partyOffsets(state)
  const from = previous?.turn === state.turn - 1 ? partyOffsets(previous) : to
  const t = progress * progress * (3 - 2 * progress)
  const positions = {}
  for (const [seat, [x, y, size]] of Object.entries(to)) {
    const [a, b] = from[seat] || to[seat]
    const moving = t < 1 && (x !== a || y !== b)
    positions[seat] = [a + (x - a) * t, b + (y - b) * t - (moving ? SIN(t * Math.PI) * 8 : 0), size, moving]
  }
  for (const [food, wood] of state.swaps || []) {
    if (positions[food] && positions[wood]) exchange(ctx, positions[food], positions[wood], now)
  }
  for (const [seat, [x, y, size, moving]] of Object.entries(positions)) {
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(size, size)
    party(ctx, seat, state.players[seat], colors[seat], now, moving, state.activity[seat], scale)
    ctx.restore()
  }
  weather(ctx, state.turn, now, scale)
  ctx.restore()
}
