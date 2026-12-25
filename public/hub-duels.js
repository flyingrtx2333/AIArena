import { clamp, dot, ease, glow, line, random, starfield, tau } from './hub-draw.js'

const pieces = [
  [
    [0, 0],
    [1, 0],
    [1, 1],
    [2, 1],
  ],
  [
    [0, 0],
    [1, 0],
    [2, 0],
    [1, 1],
  ],
  [
    [0, 0],
    [0, 1],
    [1, 1],
    [2, 1],
  ],
  [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ],
  [
    [0, 0],
    [1, 0],
    [2, 0],
    [3, 0],
  ],
]
const stacks = [
  [
    '044......2',
    '144.....22',
    '111...0.22',
    '3300.30022',
    '3340.33011',
    '1144.03110',
    '2144.00000',
    '2111.44222',
    '2223.44112',
  ],
  [
    '........44',
    '2....3..44',
    '22...3.010',
    '24..33.011',
    '441110.004',
    '440100.244',
    '112200.222',
    '311244.231',
    '332244.331',
  ],
]
const palettes = [
  ['#28efd6', '#45b9ff', '#826bfd', '#2074fd', '#a9ebff'],
  ['#ff785a', '#ff417d', '#ffbc4b', '#cc54ff', '#ffab93'],
]

function cube(c, x, y, color, ghost = false) {
  c.save()
  c.translate(x + 0.045, y + 0.045)
  const shade = c.createLinearGradient(0, 0, 0.2, 1)
  shade.addColorStop(0, color)
  shade.addColorStop(1, color + '55')
  c.beginPath()
  c.roundRect(0, 0, 0.91, 0.91, 0.07)
  c.fillStyle = ghost ? color + '21' : shade
  c.fill()
  c.strokeStyle = ghost ? color + '8a' : color
  c.lineWidth = 0.029
  c.stroke()
  if (!ghost) {
    line(
      c,
      [
        [0.03, 0.83],
        [0.03, 0.05],
        [0.86, 0.05],
      ],
      '#ffffff85',
      0.043,
    )
    line(
      c,
      [
        [0.12, 0.77],
        [0.79, 0.77],
        [0.79, 0.15],
      ],
      '#ffffff30',
      0.067,
    )
  }
  c.restore()
}

function well(c, side, phase, wide) {
  const colors = palettes[side]
  const tint = colors[0],
    slot = side ? 6 : 4
  const drop = ease(phase / 2.8)
  const clear = ease((phase - 2.8) / 0.48)
  const shift = ease((phase - 3.28) / 0.56)
  const reset = ease((phase - 4.52) / 0.68)
  const offset = (shift - reset) * 4
  glow(c, 5, 11, 12, tint, 0.15)
  glow(c, 5, 12, 8, colors[2], 0.17)
  c.save()
  c.beginPath()
  c.rect(0, 0, 10, 16)
  c.clip()
  c.fillStyle = tint + '08'
  c.fillRect(0, 0, 10, 16)
  for (let i = 0; i <= 16; i++) {
    if (i <= 10)
      line(
        c,
        [
          [i, 0],
          [i, 16],
        ],
        tint + '2e',
        0.022,
      )
    line(
      c,
      [
        [0, i],
        [10, i],
      ],
      tint + '2e',
      0.022,
    )
  }
  stacks[side].forEach((row, idx) => {
    const top = idx + 7
    let y = top + offset
    if (idx >= 5) {
      y = top + 4 * (1 - reset)
      if (!shift) y = top
      c.globalAlpha = shift ? 1 : 1 - clear
    }
    for (let x = 0; x < 10; x++) if (row[x] !== '.') cube(c, x, y, colors[+row[x]])
  })
  c.globalAlpha = 1
  if (!clear) {
    for (let i = 0; i < 4; i++) cube(c, slot, 12 + i, tint, true)
  }
  c.globalAlpha = 1 - clear
  const tip = -4 + 16 * drop
  const trail = c.createLinearGradient(0, tip - 7, 0, tip + 1)
  trail.addColorStop(0, tint + '00')
  trail.addColorStop(1, tint + '70')
  c.fillStyle = trail
  c.fillRect(slot, tip - 7, 1, 8)
  glow(c, slot + 0.5, tip + 2, 3.5, tint, 0.47)
  for (let i = 0; i < 4; i++) cube(c, slot, tip + i, tint)
  c.globalAlpha = 0.94 * Math.sin(Math.PI * clear)
  c.fillStyle = '#ffffff'
  c.fillRect(0, 12, 10, 4)
  c.restore()
  line(
    c,
    [
      [0, 0],
      [0, 16],
      [10, 16],
      [10, 0],
    ],
    tint + 'ad',
    0.043,
  )
  line(
    c,
    [
      [0, 0],
      [10, 0],
    ],
    tint + '40',
    0.03,
  )
  for (const x of [0, 10]) {
    line(
      c,
      [
        [x - 0.17, 0],
        [x + 0.17, 0],
      ],
      '#ffffff',
      0.065,
    )
    glow(c, x, 0, 0.8, tint, 0.53)
    glow(c, x, 16, 1.4, tint, 0.62)
  }
  if (wide) {
    const pos = side ? 12.6 : -6
    for (let i = 0; i < 3; i++) {
      c.globalAlpha = 0.8 - i * 0.2
      for (const [x, y] of pieces[(side * 2 + i) % 5]) cube(c, pos + x, 1 + i * 3.6 + y, colors[2 + i])
    }
    c.globalAlpha = 1
  }
}

export function blockDuel(c, w, h) {
  const stars = starfield(c, w, h)
  const wide = w / h > 1.42
  const size = Math.min(w / (wide ? 44 : 27), h / 19.2)
  const gap = wide ? 6.2 : 2.3
  return (t, px, py) => {
    stars(t, px, py)
    c.translate(w / 2 + px * size * 0.25, h / 2 + py * size * 0.2)
    c.scale(size, size)
    for (let side = 0; side < 2; side++) {
      const dir = side ? -1 : 1
      const phase = (t + 1.56 + side * 2.6) % 5.2
      const color = palettes[side][0]
      c.save()
      c.translate(-dir * (5 + gap / 2) - 5, -8)
      c.transform(1, dir * 0.056, 0, 1, 0, -dir * 0.28)
      well(c, side, phase, wide)
      c.restore()
      const p = clamp((phase - 2.94) / 1.28)
      if (p > 0 && p < 1) {
        c.globalAlpha = Math.sin(p * Math.PI)
        const rng = random(85 + side)
        for (let i = 0; i < 84; i++) {
          const f = clamp(p * 1.5 - rng() * 0.5)
          const a = Math.sin(f * Math.PI)
          const x = dir * ((f - 0.5) * (gap + 4) + a * (rng() - 0.5) * 2.7)
          const y = 6 - 9 * f - (6 + rng() * 6) * a
          dot(c, x, y, 0.014 + rng() * 0.05, color)
          glow(c, x, y, 0.45, color, 0.39)
        }
        glow(c, dir * (p - 0.5) * (gap + 4), 6 - 9 * p - 9 * Math.sin(p * Math.PI), 2.5, color, 0.75)
        c.globalAlpha = 1
      }
    }
  }
}

export function council(c, w, h, mask) {
  const stars = starfield(c, w, h)
  const unit = Math.min(w / 1150, h / 590)
  const portrait = w / h < 1.1
  const rng = random(712)
  const embers = Array.from({ length: 205 }, () => [rng() * 1300 - 650, rng() * 620, rng(), rng() * tau])
  const sites = Array.from({ length: 8 }, (_, i) => [Math.sin((i * tau) / 8) * 474, Math.cos((i * tau) / 8) * 168])
  return (t, px, py) => {
    stars(t, px, py)
    c.translate(w / 2, h / 2)
    c.scale(unit, unit)
    c.translate(6 * px, 5 * py)
    glow(c, 0, 0, 370, '#a61326', 0.38)
    c.save()
    c.rotate(0.055 * Math.sin(t * 0.35))
    for (const r of [472, 480, 513]) {
      c.beginPath()
      c.ellipse(0, 0, r, r * 0.355, 0, 0, tau)
      c.strokeStyle = r === 480 ? '#f7664387' : '#ecae623a'
      c.lineWidth = 0.85
      c.stroke()
    }
    for (let i = 0; i < 8; i++) {
      const [x, y] = sites[i],
        [u, v] = sites[(i + 3) % 8]
      const f = (t * 0.18 + i / 8) % 1
      const power = 0.5 + 0.46 * Math.sin(t * 1.27 + i * 1.5)
      line(
        c,
        [
          [x, y],
          [u, v],
        ],
        `rgba(250,54,45,${power})`,
        0.8,
      )
      line(
        c,
        [
          [x, -350],
          [x, y],
        ],
        '#ba7b413b',
        0.8,
      )
      glow(c, x, y, 52, '#fc341b', power)
      glow(c, x + (u - x) * f, y + (v - y) * f, 17, '#ff341b', 0.95)
      dot(c, x, y, 4, '#fff2cc')
      c.save()
      c.translate(x, y)
      c.rotate(Math.PI / 4)
      c.strokeStyle = '#eabb89'
      c.strokeRect(-9, -9, 18, 18)
      c.restore()
    }
    c.restore()
    c.save()
    c.translate(px * 12, py * 8 - 8)
    if (portrait) c.scale(1.48, 1.48)
    for (let i = 0; i < 148; i++) {
      const a = (i * tau) / 148 + t * 0.045
      const r = 230 + (i % 4 === 0 ? 10 : 2)
      line(
        c,
        [
          [224 * Math.cos(a), 224 * Math.sin(a)],
          [r * Math.cos(a), r * Math.sin(a)],
        ],
        '#d7a0579c',
        1,
      )
    }
    // The mask stays rigid. Light and messages travel around the council.
    if (mask.naturalWidth) {
      const height = 366,
        width = (height * mask.naturalWidth) / mask.naturalHeight
      c.drawImage(mask, -width / 2, -height / 2, width, height)
    }
    for (const sign of [-1, 1]) {
      const power = 0.5 + 0.5 * Math.sin(t * 1.7)
      glow(c, sign * 51, -31, 28, '#fe220d', power * 0.82)
      glow(c, sign * 51, -31, 6, '#ffab70', power)
    }
    c.restore()
    for (const [x, y, r, a] of embers) {
      c.globalAlpha = r * (0.62 + 0.36 * Math.sin(a + t))
      const z = (y + (30 + 45 * r) * t) % 620
      dot(c, x + 8 * Math.cos(t + a), 310 - z, 1.7 * r, '#ff8650')
    }
  }
}
