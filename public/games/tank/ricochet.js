import { BRAND_SVGS, matchModelBrand } from '/logos.js'

const logos = new Map()
function logo(label) {
  const id = matchModelBrand(label)
  if (!id) return null
  if (!logos.has(id)) {
    const img = new Image()
    img.src =
      'data:image/svg+xml,' +
      encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="${BRAND_SVGS[id].viewBox}" fill="white" fill-rule="evenodd">${BRAND_SVGS[id].body}</svg>`,
      )
    logos.set(id, img)
  }
  return logos.get(id)
}

const TAU = 2 * Math.PI
const colors = { A: '#125bff', B: '#fe253b', C: '#853cfe', D: '#00ae7a' }
export function effectDuration(kind) {
  return kind === 'destroy' ? 860 : kind === 'fire' ? 155 : 205
}

const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const isDark = () => document.documentElement.dataset.theme !== 'light'

function gradient(g, colors) {
  colors.forEach((c, i) => g.addColorStop(i / (colors.length - 1), c))
  return g
}

function vertical(c, y, h, ...tones) {
  return gradient(c.createLinearGradient(0, y, 0, y + h), tones)
}

function box(c, x, y, w, h, r, fill) {
  c.fillStyle = fill
  c.beginPath()
  c.roundRect(x, y, w, h, r)
  c.fill()
}

function disc(c, x, y, r, fill) {
  c.fillStyle = fill
  c.beginPath()
  c.arc(x, y, r, 0, TAU)
  c.fill()
}

function glow(c, x, y, radius, color) {
  const g = c.createRadialGradient(x, y, 0, x, y, radius)
  disc(c, x, y, radius, gradient(g, [color, color.slice(0, 7) + '00']))
}

function stroke(c, x, y, u, v, width, color) {
  c.strokeStyle = color
  c.lineWidth = width
  c.beginPath()
  c.moveTo(x, y)
  c.lineTo(u, v)
  c.stroke()
}

function screw(c, x, y, dark) {
  disc(c, x, y + 0.01, 0.122, dark ? '#0b0f18' : '#fff')
  disc(c, x, y, 0.119, vertical(c, y - 0.12, 0.24, ...(dark ? ['#4f5c78', '#1f2738'] : ['#838799', '#fcfdff'])))
  disc(c, x, y, 0.092, vertical(c, y - 0.09, 0.18, ...(dark ? ['#5e6c88', '#333d54', '#181e2c'] : ['#e8e8e6', '#989ba3', '#4d4f60'])))
  const slot = dark ? '#0c1018' : '#232735'
  stroke(c, x - 0.044, y, x + 0.044, y, 0.026, slot)
  stroke(c, x, y - 0.044, x, y + 0.044, 0.026, slot)
}

function rail(c, [x, y, u, v], dark) {
  const horizontal = y === v
  const g = horizontal
    ? c.createLinearGradient(x, y - 0.065, x, y + 0.065)
    : c.createLinearGradient(x - 0.065, y, x + 0.065, y)
  stroke(c, x, y + 0.016, u, v + 0.016, 0.147, dark ? '#070a12' : '#151928')
  stroke(
    c, x, y, u, v, 0.128,
    gradient(g, dark ? ['#2d374d', '#7a89a8', '#4b5873', '#2a3347', '#171d2b'] : ['#292d41', '#656a80', '#404458', '#272939', '#181a2b']),
  )
  stroke(c, x - 0.016, y - 0.036, u - 0.016, v - 0.036, 0.011, dark ? '#cbd5e166' : '#b9bed278')
}

// All drawing coordinates below are in simulation units. The bevels and
// ambient shadows stay on a cached high-DPI layer beneath the moving pieces.
function tabletop(c, st, scale, dark) {
  const w = st.width,
    h = st.height
  c.lineCap = 'round'
  if (dark) {
    box(c, -0.49, -0.49, w + 0.98, h + 0.98, 0.4, vertical(c, -0.49, h + 0.98, '#2c354c', '#1c2233', '#121724'))
    box(c, -0.48, -0.46, w + 0.96, h + 0.89, 0.38, vertical(c, -0.46, h + 0.9, '#252d42', '#171d2c', '#1e2638'))
    box(c, -0.44, -0.405, w + 0.88, h + 0.81, 0.35, vertical(c, -0.4, h + 0.8, '#181e2e', '#20283d', '#141a28'))
    for (const x of [-0.255, w + 0.255]) for (const y of [-0.235, h + 0.235]) screw(c, x, y, true)
    for (const y of [-0.25, h + 0.25]) {
      for (let i = -1; i <= 1; i++) {
        const x = w / 2 + i * 0.18
        stroke(c, x - 0.034, y + 0.068, x + 0.034, y - 0.044, 0.044, '#0c101b')
        stroke(c, x - 0.034, y + 0.054, x + 0.034, y - 0.058, 0.041, '#3f4b66')
      }
    }
    box(c, -0.122, -0.122, w + 0.244, h + 0.244, 0.24, '#323c54')
    box(c, -0.096, -0.096, w + 0.192, h + 0.192, 0.222, '#0c101a')
    box(c, 0, 0, w, h, 0.13, vertical(c, 0, h, '#151c2c', '#1a2336', '#131928'))
    for (let x = 1; x < w * 3; x++) for (let y = 1; y < h * 3; y++) disc(c, x / 3, y / 3, 0.014, '#33415c')
  } else {
    box(c, -0.49, -0.49, w + 0.98, h + 0.98, 0.4, vertical(c, -0.49, h + 0.98, '#ffffff', '#e7eafa', '#aaaec4'))
    box(c, -0.48, -0.46, w + 0.96, h + 0.89, 0.38, vertical(c, -0.46, h + 0.9, '#fff', '#e7eaf4', '#fafaff'))
    box(c, -0.44, -0.405, w + 0.88, h + 0.81, 0.35, vertical(c, -0.4, h + 0.8, '#e8eaf5', '#f9fbff', '#eceef8'))
    for (const x of [-0.255, w + 0.255]) for (const y of [-0.235, h + 0.235]) screw(c, x, y, false)
    for (const y of [-0.25, h + 0.25]) {
      for (let i = -1; i <= 1; i++) {
        const x = w / 2 + i * 0.18
        stroke(c, x - 0.034, y + 0.068, x + 0.034, y - 0.044, 0.044, '#fff')
        stroke(c, x - 0.034, y + 0.054, x + 0.034, y - 0.058, 0.041, '#999eb6')
      }
    }
    box(c, -0.122, -0.122, w + 0.244, h + 0.244, 0.24, '#c8cede')
    box(c, -0.096, -0.096, w + 0.192, h + 0.192, 0.222, '#272937')
    box(c, 0, 0, w, h, 0.13, vertical(c, 0, h, '#f4f6ff', '#f9faff', '#f1f3fc'))
    for (let x = 1; x < w * 3; x++) for (let y = 1; y < h * 3; y++) disc(c, x / 3, y / 3, 0.014, '#bcc5df')
  }
  c.save()
  c.shadowColor = dark ? '#04070fdd' : '#1a1a3666'
  c.shadowBlur = scale * 0.1
  c.shadowOffsetY = scale * 0.072
  c.strokeStyle = dark ? '#111622' : '#28293a'
  c.lineWidth = 0.133
  c.beginPath()
  c.roundRect(0, 0, w, h, 0.13)
  for (const [x, y, u, v] of st.walls.slice(4)) {
    c.moveTo(x, y)
    c.lineTo(u, v)
  }
  c.stroke()
  c.restore()
  c.strokeStyle = dark ? '#5b6b8c' : '#383b4e'
  c.lineWidth = 0.13
  c.beginPath()
  c.roundRect(0, 0, w, h, 0.13)
  c.stroke()
  for (const wall of st.walls.slice(4)) rail(c, wall, dark)
  for (const y of [0, h]) rail(c, [0.13, y, w - 0.13, y], dark)
  for (const x of [0, w]) rail(c, [x, 0.13, x, h - 0.13], dark)
}

let table
function backdrop(ctx, st, unit, left, top, zoomed = false, dark = false) {
  const { width, height } = ctx.canvas
  const key = [width, height, unit, st.seed, st.walls.length, dark ? 'd' : 'l'].join('/')
  if (table?.key !== key) {
    const layer = document.createElement('canvas')
    layer.width = width
    layer.height = height
    const c = layer.getContext('2d')
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    c.setTransform(dpr, 0, 0, dpr, 0, 0)
    c.translate(left, top)
    c.scale(unit, unit)
    tabletop(c, st, c.getTransform().a, dark)
    table = { key, layer }
  }
  ctx.save()
  if (!zoomed) {
    ctx.resetTransform()
    ctx.drawImage(table.layer, 0, 0)
  } else {
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    ctx.drawImage(table.layer, 0, 0, width / dpr, height / dpr)
  }
  ctx.restore()
}

function tank(c, s, t, paint, img, duplicate, x, y, recoil, hull, wheel, dark) {
  const angle = (t.angle * Math.PI) / 180
  c.save()
  c.translate(x, y)
  glow(c, 0.02, 0.11, 0.49, '#18204668')
  c.save()
  c.translate(-Math.cos(angle) * recoil * 0.035, -Math.sin(angle) * recoil * 0.035)
  c.save()
  c.rotate(hull)
  box(c, -0.27, -0.19, 0.54, 0.38, 0.065, '#171729')
  for (const side of [-0.253, 0.132]) {
    box(c, -0.3, side, 0.6, 0.121, 0.05, '#101221')
    box(c, -0.284, side + 0.012, 0.565, 0.094, 0.036, vertical(c, side, 0.108, '#868b96', '#252738', '#161725'))
    for (let j = 0; j < 8; j++) {
      const offset = (j + wheel) % 8
      box(c, -0.271 + offset * 0.065, side + 0.013, 0.04, 0.09, 0.01, '#0a0c17')
      box(c, -0.264 + offset * 0.065, side + 0.02, 0.032, 0.036, 0.009, '#505567')
    }
  }
  box(c, -0.275, -0.176, 0.535, 0.352, 0.05, paint)
  box(c, -0.275, -0.176, 0.535, 0.352, 0.05, vertical(c, -0.176, 0.352, '#fff9', '#fff0', '#040e4770'))
  for (const y of [-0.13, 0.095]) box(c, 0.21, y, 0.043, 0.036, 0.01, '#fffad0')
  c.restore()
  c.rotate(angle)
  c.translate(-0.081 * recoil, 0)
  box(c, 0.12, -0.075, 0.367, 0.15, 0.02, '#181929')
  box(c, 0.15, -0.06, 0.295, 0.12, 0.009, paint)
  box(c, 0.15, -0.06, 0.295, 0.12, 0.009, vertical(c, -0.06, 0.12, '#0e123433', '#fff9', '#fff0', '#09103a95'))
  box(c, 0.384, -0.081, 0.117, 0.162, 0.02, vertical(c, -0.081, 0.162, '#191a2a', '#7b8397', '#16192e'))
  box(c, 0.405, -0.073, 0.064, 0.146, 0.008, paint)
  box(c, 0.412, -0.054, 0.053, 0.025, 0.005, '#ffffffaa')
  c.restore()
  disc(c, 0, 0.027, 0.222, '#08102c99')
  disc(c, 0, 0, 0.217, '#131938')
  disc(c, 0, -0.009, 0.204, paint)
  const sheen = c.createRadialGradient(-0.056, -0.154, 0, 0, -0.018, 0.213)
  disc(c, 0, -0.009, 0.204, gradient(sheen, ['#ffffff99', '#ffffff09', '#00042612', '#04093377']))
  stroke(c, -0.078, -0.167, 0.006, -0.188, 0.015, '#ffffffa0')
  if (img?.naturalWidth) {
    c.drawImage(img, -0.175, -0.184, 0.35, 0.35)
    // Identical team liveries need a call sign outside the hull.
    if (duplicate) {
      c.textAlign = 'center'
      c.font = 'bold .25px sans-serif'
      c.lineWidth = 0.065
      c.strokeStyle = dark ? '#0f172a' : '#fff'
      c.strokeText(s, 0.34, -0.28)
      c.fillStyle = dark ? '#f1f5f9' : '#1e293b'
      c.fillText(s, 0.34, -0.28)
    }
  } else {
    c.textAlign = 'center'
    c.fillStyle = 'white'
    c.font = 'bold .28px sans-serif'
    c.fillText(s, 0, 0.09)
  }
  c.restore()
}

function projectile(c, x, y, color, points) {
  // Offset both sides of the sampled path, tapering to a point. A
  // single filled ribbon keeps translucent joints from turning into dots.
  if (points.length > 1) {
    const left = [],
      right = []
    for (let j = 0; j < points.length; j++) {
      const [px, py] = points[j]
      const [u, v] = points[j - 1] || points[j]
      const [a, b] = points[j + 1] || points[j]
      const width = 0.069 * (1 - j / (points.length - 1))
      const k = width / (Math.hypot(a - u, b - v) || 1)
      left.push([px + (b - v) * k, py - (a - u) * k])
      right.push([px - (b - v) * k, py + (a - u) * k])
    }
    const g = c.createRadialGradient(x, y, 0, x, y, 1.03)
    c.fillStyle = gradient(g, [color + 'ce', color + '69', color + '0a'])
    c.beginPath()
    for (const point of left) c.lineTo(...point)
    for (const point of right.reverse()) c.lineTo(...point)
    c.fill()
  }
  glow(c, x, y + 0.073, 0.18, '#20264752')
  glow(c, x, y, 0.185, color + '4a')
  disc(c, x, y, 0.117, '#ffffffdf')
  disc(c, x, y, 0.106, color)
  const g = c.createRadialGradient(x - 0.031, y - 0.047, 0, x, y, 0.109)
  disc(c, x, y, 0.106, gradient(g, ['#fff', '#ffffff3a', '#ffffff00', '#00043073', '#0b0724a0']))
  disc(c, x - 0.029, y - 0.044, 0.025, 'white')
}

// Follow the actual path, including wall slides. Reverse the tracks instead
// of spinning the hull through 180 degrees when backing out of a corridor.
function hullPoses(st, frames, previous) {
  const poses = []
  for (const [, positions] of frames) {
    const row = {}
    for (const [seat, [x, y]] of Object.entries(positions)) {
      const prev = poses.at(-1)?.[seat] || previous?.[seat]
      let angle = prev?.angle ?? (st.tanks[seat].angle * Math.PI) / 180
      let wheel = poses.length && prev ? prev.wheel : 0
      if (prev && poses.length) {
        const dx = x - prev.x, dy = y - prev.y
        const length = Math.hypot(dx, dy)
        if (length > 0.001) {
          const reverse = dx * Math.cos(angle) + dy * Math.sin(angle) < -1e-6
          const target = Math.atan2(dy, dx) + (reverse ? Math.PI : 0)
          const turn = Math.atan2(Math.sin(target - angle), Math.cos(target - angle))
          angle += Math.max(-0.62, Math.min(0.62, turn))
          wheel += (reverse ? length : -length) / 0.065
        }
      }
      row[seat] = { x, y, angle, wheel }
    }
    poses.push(row)
  }
  return poses
}

// Keep the previous turn's samples for tails that cross a decision boundary.
let tracks, lastState, hulls
function trails(st, frames) {
  if (lastState === st) return tracks
  const consecutive = lastState?.seed === st.seed && lastState.turn + 1 === st.turn
  const tail = consecutive ? lastState.motion?.slice(-6, -1) || [] : []
  tracks = [...tail, ...frames].map((row) => new Map(row[2].map(([id, , x, y]) => [id, [x, y]])))
  hulls = hullPoses(st, frames, consecutive ? hulls.at(-1) : null)
  lastState = st
  return tracks
}

function burst(c, cue, now) {
  const explosion = cue.kind === 'destroy'
  const muzzle = cue.kind === 'fire'
  const age = Math.min(1, (now - cue.start) / effectDuration(cue.kind))
  const radius = explosion ? 1.15 : muzzle ? 0.46 : 0.4
  const travel = radius * (1 - 0.72 * (1 - age) ** 3)
  c.save()
  c.translate(cue.x, cue.y)
  c.globalAlpha = 1 - age
  if (cue.expired) {
    // A spent shell breaks into short, cool sparks instead of an explosion.
    for (let j = 0; j < 7; j++) {
      const a = j * TAU / 7 + cue.id
      const dx = Math.cos(a) * travel, dy = Math.sin(a) * travel
      stroke(c, dx * age, dy * age, dx, dy, 0.04, j % 2 ? '#fff' : '#64748b')
    }
    c.restore()
    return
  }
  if (explosion) {
    c.beginPath()
    c.arc(0, 0, travel, 0.01, TAU)
    c.lineWidth = 0.082 * (1 - age)
    c.strokeStyle = '#ff9528'
    c.stroke()
    c.beginPath()
    c.arc(0, 0, travel * 1.28, 0.01, TAU)
    c.lineWidth = 0.036 * (1 - age)
    c.strokeStyle = '#ffe999'
    c.stroke()
    for (let j = 0; j < 12; j++) {
      const a = j * 2.4
      const r = travel * (0.28 + 0.34 * (j % 2))
      disc(c, Math.cos(a) * r, Math.sin(a) * r - age * 0.32, 0.14 + age * 0.18, j % 2 ? '#5d677d99' : '#394052b8')
    }
  }
  glow(c, 0, 0, radius * (1 - age) * (explosion ? 1.15 : 0.82) + 0.06, '#ffae00fa')
  const count = explosion ? 32 : 9
  for (let j = 0; j < count; j++) {
    const a = j * 2.4 + cue.x
    const dist = travel * (0.55 + 0.52 * Math.sin(j * 31) ** 2)
    const dx = Math.cos(a) * dist,
      dy = Math.sin(a) * dist
    const size = (explosion ? 0.082 : 0.042) * (1 - age * 0.72)
    stroke(c, dx * 0.45, dy * 0.45, dx, dy, size, j % 3 ? '#ff8313' : '#ffd224')
    stroke(c, dx * 0.48, dy * 0.48, dx * 0.86, dy * 0.86, size * 0.48, '#fff9b3')
    if (explosion && j % 2) {
      const y = dy + age * age * 0.56
      stroke(c, dx, y, dx + 0.055, y + 0.038, 0.052, '#171c35')
    }
  }
  const core = radius * (explosion ? 0.62 : 0.22) * (1 - age) ** 1.8
  disc(c, 0, 0, core, '#ff7e0b')
  disc(c, 0, 0, core * 0.76, '#ffe32d')
  disc(c, 0, 0, core * 0.52, '#fffde7')
  c.restore()
}

export function drawArena(ctx, st, w, h, progress, label, flashes, now, camera = null) {
  const unit = Math.min(w / (st.width + 1), h / (st.height + 1.28))
  const left = (w - st.width * unit) / 2,
    top = (h - st.height * unit) / 2
  const zoom = camera?.zoom || 1
  const zoomed = zoom > 1.001
  ctx.save()
  if (zoomed) {
    const fx = left + (camera.x ?? st.width / 2) * unit
    const fy = top + (camera.y ?? st.height / 2) * unit
    ctx.translate(w / 2 + (camera.shakeX || 0), h / 2 + (camera.shakeY || 0))
    ctx.scale(zoom, zoom)
    ctx.translate(-fx, -fy)
  }
  const dark = isDark()
  backdrop(ctx, st, unit, left, top, zoomed, dark)
  const frames = st.motion || [
    [0, Object.fromEntries(st.seats.map((s) => [s, [st.tanks[s].x, st.tanks[s].y]])), []],
  ]
  const paintFor = s => st.seats.length === 8 ? st.tanks[s].color : colors[s] || st.tanks[s].color
  const tick = progress * frames.at(-1)[0]
  const i = frames.findLastIndex((frame) => frame[0] <= tick)
  const [start, positions, shots] = frames[i]
  const [end, next] = frames[i + 1] || frames[i]
  const f = (tick - start) / (end - start || 1)
  const mix = (a, b = a) => a + (b - a) * f
  const history = trails(st, frames)
  const head = history.length - frames.length + i
  const showTrails = Boolean(camera?.showTrails)
  const trailLen = showTrails ? 14 : 5
  const highlightSet = camera?.highlightShells
  ctx.save()
  ctx.translate(left, top)
  ctx.scale(unit, unit)
  ctx.lineCap = 'round'
  for (const e of st.events) {
    if (e.type !== 'kill' || tick < e.tick) continue
    glow(ctx, e.x, e.y, 0.56, dark ? '#101828aa' : '#453b3480')
    const mark = dark ? '#94a3b8' : '#3d3845'
    stroke(ctx, e.x - 0.11, e.y - 0.11, e.x + 0.11, e.y + 0.11, 0.045, mark)
    stroke(ctx, e.x + 0.11, e.y - 0.11, e.x - 0.11, e.y + 0.11, 0.045, mark)
  }
  for (const [id, s, x, y] of shots) {
    const target = history[head + 1]?.get(id)
    const impact = !target && st.impacts?.find(e => e.expired && e.id === id && e.tick === end)
    const a = mix(x, target?.[0] ?? impact?.x),
      b = mix(y, target?.[1] ?? impact?.y)
    const points = [[a, b]]
    for (let j = head; j >= 0 && j > head - trailLen; j--) {
      const point = history[j].get(id)
      if (!point) break
      points.push(point)
    }
    const paint = paintFor(s)
    const isHighlight = highlightSet && highlightSet.has(id)
    if (showTrails && points.length > 1) {
      ctx.save()
      ctx.strokeStyle = isHighlight ? '#ffba08ee' : (paint || '#64748b') + '66'
      ctx.lineWidth = isHighlight ? 0.065 : 0.03
      ctx.setLineDash([0.14, 0.12])
      ctx.beginPath()
      ctx.moveTo(points[0][0], points[0][1])
      for (let j = 1; j < points.length; j++) ctx.lineTo(points[j][0], points[j][1])
      ctx.stroke()
      ctx.restore()
    }
    projectile(ctx, a, b, isHighlight ? '#ffaa00' : paint, points)
  }
  const marks = Object.fromEntries(st.seats.map(s => [s, logo(label(s))]))
  for (const [s, [x, y]] of Object.entries(positions)) {
    const fire = flashes.find((e) => e.kind === 'fire' && e.seat === s)
    const recoil = fire && !reduced.matches ? Math.sin((Math.PI * (now - fire.start)) / 155) : 0
    const pose = hulls[i][s], endPose = hulls[i + 1]?.[s]
    const duplicate = st.teams && st.seats.some(other =>
      s !== other && st.teams[s] === st.teams[other] && marks[s] === marks[other])
    tank(ctx, s, st.tanks[s], paintFor(s), marks[s], duplicate, mix(x, next[s]?.[0]), mix(y, next[s]?.[1]),
      recoil, mix(pose.angle, endPose?.angle), (mix(pose.wheel, endPose?.wheel) + 20) % 1, dark)
  }
  if (!reduced.matches) for (const cue of flashes) burst(ctx, cue, now)
  ctx.restore()
  ctx.restore()
  if (zoomed || (camera?.vignette || 0) > 0.01) {
    const vAlpha = Math.max(0, Math.min(0.62, camera?.vignette ?? (zoom - 1) * 0.45))
    if (vAlpha > 0.01) {
      ctx.save()
      const vg = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.25, w / 2, h / 2, Math.max(w, h) * 0.72)
      vg.addColorStop(0, 'rgba(10, 14, 28, 0)')
      vg.addColorStop(1, `rgba(10, 14, 28, ${vAlpha.toFixed(3)})`)
      ctx.fillStyle = vg
      ctx.fillRect(0, 0, w, h)
      ctx.restore()
    }
  }
  return [...logos.values()].every((img) => img.complete)
}
