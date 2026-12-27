import { actor, portrait, loadActor } from './actors.js'
import { clamp, WIDTH, Fight, hurtHeight } from './engine.js'
import { moves } from './moves.js'

const W = 1120,
  H = 630,
  ground = 518
const sides = ['#5dfbff', '#ff8159'],
  gold = '#ffdc5e',
  ink = '#0b1026'
const TAU = 2 * Math.PI
export const harbor = new Image()
harbor.src = '/games/strike/harbor.webp'
function rect(c, x, y, w, h, col) {
  c.fillStyle = col
  c.fillRect(x, y, w, h)
}
function poly(c, pts, col) {
  c.beginPath()
  for (let i = 0; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1])
  c.closePath()
  c.fillStyle = col
  c.fill()
}
function circle(c, x, y, r, color) {
  c.beginPath()
  c.arc(x, y, r, 0, TAU)
  c.fillStyle = color
  c.fill()
}
function glow(c, x, y, r, col) {
  const g = c.createRadialGradient(x, y, 0, x, y, r)
  g.addColorStop(0, col)
  g.addColorStop(1, col.slice(0, 7) + '00')
  rect(c, x - r, y - r, 2 * r, 2 * r, g)
}
function label(c, str, x, y, size, col = 'white', align = 'center', max = 800, italic = true, border = 0) {
  c.save()
  c.translate(x, y)
  if (italic) c.transform(1, 0, -0.15, 1, 0, 0)
  c.font = '900 ' + size + 'px "Avenir Next Condensed","Arial Black","PingFang SC",sans-serif'
  c.textBaseline = 'middle'
  c.textAlign = align
  c.lineJoin = 'round'
  if (border) {
    c.strokeStyle = ink
    c.lineWidth = border
    c.strokeText(str, 0, 2, max)
  }
  c.fillStyle = col
  c.fillText(str, 0, 0, max)
  c.restore()
}
export function city(c, t, center = W / 2) {
  if (!harbor.naturalWidth) {
    rect(c, 0, 0, W, H, ink)
    return
  }
  const off = clamp((center - WIDTH / 2) * 0.16, -37, 37)
  c.drawImage(harbor, -37 - off, -30, 1194, 674)
  const shade = c.createLinearGradient(0, 0, 0, H)
  shade.addColorStop(0, '#08051ede')
  shade.addColorStop(0.3, '#170a390f')
  shade.addColorStop(0.57, '#170c3640')
  shade.addColorStop(0.73, '#190e3868')
  shade.addColorStop(1, '#020419ad')
  rect(c, 0, 0, W, H, shade)
  // Beacon lights and a breeze carrying embers across the platform.
  c.save()
  c.globalCompositeOperation = 'lighter'
  for (let i = 0; i < 5; i++) {
    const x = 48 + 165 * i - off
    glow(c, x, 395, 15 + 6 * Math.sin(t * 3 + i), '#ff782f9a')
    glow(c, x, 517, 30, '#e7431726')
  }
  for (let i = 0; i < 54; i++) {
    const d = (i % 3) + 1,
      x = ((i * 173 + t * d * 13) % 1190) - 30,
      y = 175 + ((i * 169) % 403) + Math.sin(i + t * d * 0.56) * 16
    c.globalAlpha = 0.6 + 0.27 * Math.sin(i + t * 3)
    rect(c, x, y, d * 1.5, d * 0.55, i % 4 ? '#ff965c' : '#7ec6ff')
  }
  const x = 1130 - ((t * 15) % 1230)
  rect(c, x, 133 + 12 * Math.sin(t / 6), 3, 2, '#e5f5ff')
  c.restore()
}
function bar(c, x, y, w, h, p, col) {
  c.save()
  c.translate(x, y)
  c.transform(1, 0, -0.35, 1, 0, 0)
  rect(c, 0, 0, w, h, '#08051add')
  if (p > 0) rect(c, 0, 0, w * clamp(p, 0, 1), h, col)
  c.restore()
}
function hud(c, sim, title) {
  const { players } = sim
  for (const p of players) {
    const i = p.i,
      m = i ? -1 : 1,
      side = sides[i],
      anchor = i ? 'right' : 'left',
      team = title.team?.[i]
    c.save()
    if (i) {
      c.translate(W, 0)
      c.scale(-1, 1)
    }
    poly(c, [15, 17, 481, 17, 515, 47, 502, 88, 81, 88, 67, 99, 5, 99], '#0b0b20ca')
    poly(c, [26, 16, 102, 16, 75, 97, 7, 97], side)
    c.save()
    c.clip()
    rect(c, 0, 0, 100, 100, '#121832')
    if (p.atlas) portrait(c, p.atlas, 56, 60, 96)
    c.restore()
    bar(c, 101, 51, 396, 20, 1, '#451636')
    bar(c, 101, 51, 396, 20, p.white / 1000, '#ff454e')
    const hp = p.hp / 1000
    const grad = c.createLinearGradient(0, 0, 0, 24)
    grad.addColorStop(0, '#fff9c3')
    grad.addColorStop(0.24, hp < 0.24 ? '#ff7744' : '#ffef63')
    grad.addColorStop(0.95, hp < 0.24 ? '#ed2135' : '#ff9b29')
    bar(c, 101 + 396 * (1 - hp), 51, 396 * hp, 20, 1, grad)
    bar(c, 92, 77, 398, 4, p.guard / 100, side)
    if (team) {
      for (let j = 0; j < team.length; j++)
        circle(
          c,
          483 - j * 17,
          34,
          5,
          j < title.index[i] ? '#636177' : j === title.index[i] ? side : '#f2f4ff',
        )
    } else for (let j = 0; j < 2; j++) circle(c, 481 - j * 17, 34, 5, j < title.wins[i] ? gold : '#706580')
    for (let n = 0; n < 3; n++) {
      bar(c, 73 + n * 82, 583, 78, 14, 1, '#17162c')
      bar(c, 73 + n * 82, 583, 78, 14, (p.power - n * 100) / 100, p.power >= (n + 1) * 100 ? gold : side)
      bar(c, 73 + n * 82, 583, 78, 3, (p.power - n * 100) / 100, '#ffffff96')
    }
    if (p.boost) bar(c, 73, 576, 240, 4, p.boost / 300, '#ff628e')
    c.restore()
    const x = (val) => (i ? W - val : val)
    label(c, title.names[i], x(108), 35, 25, 'white', anchor, 308, true)
    label(c, title.roles[i], x(99), 99, 14, side, anchor, 290, false, 3)
    label(c, '×' + Math.floor(p.power / 100), x(29), 589, 29, gold, anchor, 40, true, 4)
    label(
      c,
      p.boost ? 'MAX MODE' : p.power >= 300 ? 'MAX' : 'POWER',
      x(70),
      566,
      14,
      p.boost ? gold : side,
      anchor,
    )
    if (p.show && p.chain.length > 1) {
      label(c, p.chain.length + ' HIT', x(49), 166, 55, gold, anchor, 194, true, 8)
      label(
        c,
        p.chain
          .filter((name, i) => name !== p.chain[i - 1])
          .slice(-2)
          .join('  ›  '),
        x(53),
        210,
        20,
        'white',
        anchor,
        222,
        false,
        4,
      )
    }
  }
  poly(c, [504, 18, 616, 18, 604, 82, 560, 92, 516, 82], ink)
  label(
    c,
    sim.training ? '∞' : String(Math.ceil(sim.time / 60)).padStart(2, '0'),
    560,
    51,
    58,
    sim.time < 600 ? '#ff5656' : gold,
  )
  label(c, 'ROUND ' + title.round, 560, 102, 15, '#fff', 'center', 150, true, 4)
  if (sim.training) {
    const p = players[0]
    label(
      c,
      p.log
        .slice(-5)
        .map((a) => a.name)
        .join('  ›  '),
      560,
      140,
      22,
      '#fff',
      'center',
      490,
      false,
      5,
    )
    label(c, '伤害 ' + p.damage + '     最高连击 ' + p.high, 560, 169, 16, gold, 'center', 380, false, 4)
    if (title.boxes) {
      const move = moves[p.act]
      if (move?.rank) {
        const text =
          move.name +
          '   第 ' +
          p.t +
          ' / ' +
          move.total +
          ' 帧   ' +
          (p.t < move.start ? '起手' : p.t < move.hits.at(-1).to ? '攻击' : '收招')
        label(c, text, 560, 197, 16, '#7dffed', 'center', 428, false, 4)
      }
    }
  }
  for (const p of players) {
    if (!p.log.length) continue
    const last = p.log.at(-1)
    if (sim.frame - last.at < 36)
      label(
        c,
        (last.cancel ? 'CANCEL  ·  ' : '') + last.name,
        p.i ? W - 328 : 328,
        590,
        19,
        last.cancel ? gold : 'white',
        p.i ? 'right' : 'left',
        220,
        false,
        4,
      )
  }
}
function streak(c, x, y, r, color, angle, span) {
  c.save()
  c.translate(x, y)
  c.rotate(angle)
  c.globalCompositeOperation = 'lighter'
  for (let i = 0; i < 3; i++) {
    c.beginPath()
    c.arc(0, 0, r - i * 4, -span, 0)
    c.arc(0, 0, r - i * 4, 0, -span * 0.75, true)
    c.lineTo(r - 17, 0)
    c.closePath()
    c.fillStyle = i === 0 ? '#ffffffc0' : color + '75'
    c.fill()
  }
  c.restore()
}
function projectile(c, x, y, dir, color, age, superMove) {
  c.save()
  c.translate(x, y)
  c.scale(dir, 1)
  c.globalCompositeOperation = 'lighter'
  if (superMove) c.scale(1.45, 1.45)
  if (y > -60) {
    glow(c, 0, 0, 76, '#37b5ff85')
    for (let i = 0; i < 4; i++) {
      const u = 14 * i,
        h = 22 + Math.sin(age * 34 + i * 7) * 9 - i * 3
      poly(c, [-u, 16, -u + 25, -h, -u + 22, 12, -u + 9, 21], i % 2 ? '#78ebff' : '#6077ef')
      poly(c, [-u, 16, -u + 25, -h, -u + 14, 6], '#eeffff')
    }
    c.restore()
    return
  }
  glow(c, 0, 0, 76, color + 'ba')
  for (let j = 0; j < 6; j++) {
    const h = Math.sin(j + age * 17) * 20
    poly(c, [-117 + 15 * j, h, 0, -23, 9, 0, -22, 22], color + '34')
  }
  circle(c, 0, 0, 22, color)
  circle(c, 4, 1, 14, 'white')
  streak(c, 0, 0, 30, '#fffdaa', age * 18, 4)
  c.restore()
}
const words = {
  block: '防御',
  break: '破防',
  perfect: '精准防御',
  counter: '反击',
  tech: '解围',
  boost: '极限强化',
  throw: '投技',
  escape: '防反',
}
function impact(c, e, t) {
  const color = e.type === 'hit' ? (e.heavy ? '#ff7428' : '#ffe971') : '#74faff'
  const y =
    -e.y -
    (e.type === 'dust' ? 4 : ['super', 'counter', 'boost', 'escape', 'tech'].includes(e.type) ? 120 : 0)
  c.save()
  c.translate(e.x, y)
  c.globalAlpha = 1 - t
  c.globalCompositeOperation = 'lighter'
  if (e.type === 'dust') {
    for (let i = 0; i < 8; i++) circle(c, (i - 4) * t * 17, -t * ((i * 23) % 31), 5 + 6 * t, '#c7befe3c')
  } else {
    const r = (e.heavy ? 125 : 84) * (0.39 + t * 0.8)
    glow(c, 0, 0, r, color + 'cd')
    for (let k = 0; k < 15; k++) {
      c.rotate(2.4)
      const d = (0.6 + ((k * 31) % 11) * 0.072) * r
      poly(c, [d * t, -7 * (1 - t), d, 0, d * t, 6 * (1 - t)], k % 3 ? color : '#ffffff')
    }
    c.strokeStyle = color
    c.lineWidth = 4 * (1 - t)
    c.beginPath()
    c.arc(0, 0, 10 + t * 85, 0, TAU)
    c.stroke()
  }
  c.restore()
}
// Composite a fighter once so lighting follows the final silhouette instead of
// outlining individual layers or joints. Reuse the pixels for the motion trail.
const layers = new WeakMap()
function sprite(c, p, t, outcome) {
  let ctx = layers.get(c)
  if (!ctx) {
    const surface = document.createElement('canvas')
    surface.width = 768
    surface.height = 628
    ctx = surface.getContext('2d')
    ctx.setTransform(2, 0, 0, 2, 384, 552)
    layers.set(c, ctx)
  }
  ctx.clearRect(-192, -276, 384, 314)
  actor(ctx, p, t, outcome)
  return ctx.canvas
}
function drawPlayer(c, p, t, outcome) {
  const color = sides[p.i],
    m = moves[p.act]
  c.save()
  c.translate(p.x, 0)
  c.save()
  c.scale(1, 0.18)
  const radius = 108 - p.y * 0.14
  const g = c.createRadialGradient(0, 0, 0, 0, 0, radius)
  g.addColorStop(0, '#030119')
  g.addColorStop(0.75, '#08041d80')
  g.addColorStop(1, '#06041c00')
  circle(c, 0, 0, radius, g)
  c.restore()
  c.translate(0, -p.y)
  if (p.boost || p.power === 300) glow(c, 0, -100, 164, p.boost ? '#ff3c8975' : color + '40')
  const frame = sprite(c, p, t, outcome)
  const paint = () => c.drawImage(frame, -192, -276, 384, 314)
  if ((Math.abs(p.vx) > 6 || p.act === 'roll') && outcome === null) {
    c.save()
    c.globalAlpha = 0.22
    c.translate(-p.vx * 3, 0)
    paint()
    c.restore()
  }
  c.save()
  const k = Math.abs(c.getTransform().a)
  c.shadowColor = '#0c062cda'
  c.shadowBlur = 6 * k
  c.shadowOffsetY = k * 1.5
  paint()
  c.shadowOffsetX = k * (p.x < WIDTH / 2 ? 1 : -1) * 0.83
  c.shadowOffsetY = -0.82 * k
  c.shadowColor = '#ffd1afad'
  c.shadowBlur = 1.35 * k
  paint()
  c.restore()
  if (p.blink) glow(c, 0, -118, 97, '#ffdd9975')
  if (m?.rank && outcome === null && !m.shot && !m.counter && m.pose !== 'throw') {
    const hit = m.hits.find((h) => p.t >= h.from - 1 && p.t < h.to + 4)
    if (hit) {
      const u = (p.t - hit.from + 1) / (hit.to - hit.from + 5)
      c.save()
      c.scale(p.face, 1)
      c.globalAlpha = 1 - u * 0.8
      const kick = ['arc', 'spin', 'rise', 'high', 'upper'].includes(m.pose)
      if (kick || m.rank > 2)
        streak(
          c,
          14,
          -hit.y,
          Math.min(136, hit.range * 0.86),
          color,
          kick ? 1.5 - u * 1.45 : 0.08 + u * 1.15,
          kick ? 1.25 : 0.85,
        )
      else glow(c, hit.range, -hit.y, 31, color + 'be')
      c.restore()
    }
  }
  c.restore()
}
function boxes(c, sim) {
  function box(x, y, w, h, ink) {
    rect(c, x, y, w, h, ink + '38')
    c.lineWidth = 1.75
    c.strokeStyle = ink
    c.strokeRect(x, y, w, h)
  }
  for (const p of sim.players) {
    const height = hurtHeight(p)
    box(p.x - 34, -p.y - height, 68, height - 6, '#66ffbf')
    const move = moves[p.act]
    if (!move || move.shot || move.counter) continue
    for (const hit of move.hits) {
      if (p.t < hit.from || p.t >= hit.to) continue
      box(p.x, -p.y - hit.y - hit.height, p.face * hit.range, hit.height * 2, '#ff4949')
    }
  }
  for (const shot of sim.shots) box(shot.x - 22, -shot.y - shot.h.height, 44, shot.h.height * 2, '#ff4949')
}
export class Stage {
  constructor(canvas) {
    this.canvas = canvas
    this.c = canvas.getContext('2d', { alpha: false })
    this.fx = []
    this.center = WIDTH / 2
    this.zoom = 1
    this.reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
  }
  reset() {
    this.fx = []
    this.center = WIDTH / 2
    this.zoom = 1
  }
  feed(sim) {
    for (const e of sim.events) {
      if (
        [
          'super',
          'hit',
          'counter',
          'perfect',
          'clash',
          'dust',
          'block',
          'throw',
          'boost',
          'tech',
          'break',
          'escape',
        ].includes(e.type)
      )
        this.fx.push({ ...e, start: sim.frame })
    }
    this.fx = this.fx.filter((e) => sim.frame - e.start < 42)
  }
  render(sim, title) {
    const c = this.c,
      [a, b] = sim.players
    const t = sim.frame / 60
    const fin = this.fx.find((e) => e.type === 'super' && sim.frame - e.start < 20)
    // The same scale applies to the sprites and their contact volumes.
    const room = Math.min(1.31, 940 / (Math.abs(a.x - b.x) + 170), 414 / (Math.max(a.y, b.y) + 228))
    const desired = this.reduce ? 1 : clamp(room, 0.95, sim.training ? 1.26 : 1.31)
    this.zoom += (desired - this.zoom) * (desired < this.zoom ? 0.2 : 0.084)
    const limit = Math.min(522, 538 / this.zoom)
    const target = clamp((a.x + b.x) / 2, limit, WIDTH - limit)
    this.center += (target - this.center) * 0.14
    const margin = 490 / this.zoom
    this.center = clamp(this.center, Math.max(a.x, b.x) - margin, Math.min(a.x, b.x) + margin)
    const strike = this.fx.find((e) => e.type === 'hit' && sim.frame - e.start < 7)
    c.setTransform(this.canvas.width / W, 0, 0, this.canvas.height / H, 0, 0)
    city(c, t, this.center)
    if (fin) rect(c, 0, 0, W, H, '#170731a6')
    c.save()
    const shake = strike && !this.reduce ? (strike.heavy ? 6 : 2) * (1 - (sim.frame - strike.start) / 7) : 0
    c.translate(560 + Math.sin(t * 185) * shake, ground + Math.sin(t * 115) * shake)
    c.scale(this.zoom, this.zoom)
    c.translate(-this.center, 0)
    // Keep the striking limb visible when the two silhouettes overlap.
    const order = (b.blink && !a.blink) || (a.contact && !b.contact) ? [b, a] : [a, b]
    for (const p of order) drawPlayer(c, p, t, sim.result && sim.result.winner === p.i)
    for (const s of sim.shots) projectile(c, s.x, -s.y, s.dir, sides[s.i], t, moves[s.id].rank === 5)
    if (title.boxes) boxes(c, sim)
    for (const e of this.fx) {
      const u = (sim.frame - e.start) / 17
      if (u < 1) impact(c, e, u)
    }
    c.restore()
    hud(c, sim, title)
    for (const i of [0, 1]) {
      const e = this.fx.findLast(
        (e) =>
          (e.punish || e.type === 'throw' ? e.i : (e.target ?? e.i)) === i && (words[e.type] || e.punish),
      )
      if (e)
        label(
          c,
          e.punish ? 'COUNTER' : words[e.type],
          i ? 1024 : 96,
          246,
          21,
          sides[i],
          'center',
          168,
          true,
          4,
        )
    }
    if (fin) {
      const p = sim.players[fin.i]
      c.save()
      c.translate(0, 135)
      c.transform(1, -0.055, 0, 1, 0, 0)
      rect(c, 0, 0, W, 112, ink + 'f2')
      rect(c, 0, 0, W, 4, sides[p.i])
      rect(c, 0, 108, W, 4, sides[p.i])
      c.save()
      c.beginPath()
      c.rect(0, 3, W, 105)
      c.clip()
      portrait(c, p.atlas, p.i ? 904 : 216, 76, 312, !!p.i)
      c.restore()
      label(c, p.char.finisher, 560, 62, 58, sides[p.i], 'center', 450, true, 5)
      c.restore()
    }
    if (title.banner) {
      rect(c, 0, 0, W, H, '#0f0a292e')
      label(c, title.banner, 560, 280, 97, gold, 'center', 810, true, 10)
      if (title.sub) label(c, title.sub, 560, 353, 25, 'white', 'center', 720, false, 5)
    }
  }
}

export async function showcase() {
  const game = new Fight(['openai', 'gemini'])
  await Promise.all([
    harbor.decode(),
    ...game.players.map(async (p) => (p.atlas = await loadActor(p.char.id))),
  ])
  return (c, w, h) => (time, dx, dy) => {
    const scale = Math.min(w / 890, h / 545)
    c.save()
    c.translate(w / 2 + dx * 10, h * 0.5 + dy * 5)
    c.scale(scale, scale)
    c.save()
    c.translate(-560, -305)
    city(c, time, WIDTH / 2)
    c.restore()
    const u = (time * 0.45) % 1
    for (const p of game.players) {
      const lead = p.i === Number(u > 0.5)
      const step = u % 0.5
      p.act = step < 0.3 ? 'idle' : lead ? (p.i ? 'high' : 'heavy') : 'block'
      p.t = Math.max(0, Math.floor((step - 0.3) * 125))
      p.x = (p.i ? 1 : -1) * (163 - 104 * Math.sin(Math.PI * step * 2) ** 4)
      c.save()
      c.translate(0, 199)
      c.scale(1.36, 1.36)
      drawPlayer(c, p, time, null)
      c.restore()
    }
    if (u % 0.5 > 0.35 && u % 0.5 < 0.47)
      impact(c, { type: 'hit', heavy: true, x: 0, y: 0 }, ((u % 0.5) - 0.35) / 0.12)
    c.restore()
    const fade = (size, vertical) => {
      const g = c.createLinearGradient(0, 0, vertical ? 0 : size, vertical ? size : 0)
      for (const [n, a] of [
        [0, 'fe'],
        [0.19, '00'],
        [0.81, '00'],
        [1, 'fe'],
      ])
        g.addColorStop(n, '#000001' + a)
      rect(c, 0, 0, w, h, g)
    }
    fade(w, false)
    fade(h, true)
  }
}
