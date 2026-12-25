import { tau, dot, line, path, glow, starfield, random, ease } from './hub-draw.js'

// Positions on an inclined orbital plane, relative to the event horizon.
const nodes = [
  [-705, -27],
  [-685, 79],
  [-555, 164],
  [-326, 225],
  [-109, 254],
  [174, 266],
  [351, 184],
  [519, 156],
  [677, 124],
  [698, 17],
  [583, -81],
  [437, -160],
  [258, -196],
  [76, -225],
  [-186, -230],
  [-373, -207],
  [-528, -149],
  [-362, -144],
  [-429, -33],
  [-413, 129],
  [-255, 55],
  [-211, 200],
  [-107, -76],
  [27, -116],
  [100, 121],
  [72, 221],
  [252, 65],
  [295, -23],
  [205, -62],
  [331, -118],
  [412, -114],
  [500, 21],
  [619, 39],
  [457, 140],
  [-243, -59],
]
const rim = [
  [-705, -27],
  [-619, -111],
  [-528, -149],
  [-373, -207],
  [-186, -230],
  [-83, -234],
  [76, -225],
  [258, -196],
  [377, -173],
  [437, -160],
  [583, -81],
  [662, -41],
  [698, 17],
  [709, 56],
  [702, 89],
  [677, 124],
  [600, 151],
  [519, 156],
  [456, 182],
  [351, 184],
  [284, 229],
  [174, 266],
  [54, 273],
  [-109, 254],
  [-326, 225],
  [-434, 200],
  [-555, 164],
  [-611, 145],
  [-685, 79],
  [-714, 34],
]
const lanes = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 0],
  [0, 18, 1],
  [1, 19, 2],
  [2, 20, 3],
  [3, 21, 4],
  [5, 25, 4],
  [25, 6],
  [16, 17, 15],
  [17, 14, 22, 13, 23, 12, 29, 11],
  [14, 23, 22, 17, 18, 19, 20, 18, 16],
  [17, 34, 18],
  [34, 22, 20, 21, 19],
  [21, 24, 25],
  [24, 26, 6, 33, 7, 31, 33, 26, 31, 8],
  [26, 27, 31, 30, 10, 31, 32, 9],
  [10, 32],
  [11, 30, 29, 28, 23],
  [28, 27, 30],
  [27, 29],
  [12, 28],
]
const green = '#48f7c4',
  orange = '#ff973e'
const bases = [17, 18, 19, 30, 31, 6]
const territories = [
  {
    color: green,
    coast: [
      ...rim.slice(-6),
      ...rim.slice(0, 6),
      [-66, -208],
      [-88, -164],
      [-173, -164],
      [-218, -114],
      [-211, -51],
      [-301, 3],
      [-300, 71],
      [-274, 86],
      [-283, 150],
      [-235, 178],
      [-304, 231],
    ],
    divisions: [
      [
        [-705, -27],
        [-616, 2],
        [-557, -61],
        [-528, -149],
      ],
      [
        [-616, 2],
        [-607, 75],
        [-667, 99],
      ],
      [
        [-607, 75],
        [-509, 115],
        [-480, 189],
      ],
      [
        [-509, 115],
        [-469, 39],
        [-537, -9],
        [-557, -61],
      ],
      [
        [-537, -9],
        [-453, -72],
        [-477, -169],
      ],
      [
        [-453, -72],
        [-374, -55],
        [-320, -113],
        [-371, -207],
      ],
      [
        [-320, -113],
        [-252, -128],
        [-218, -114],
      ],
      [
        [-252, -128],
        [-244, -198],
        [-187, -230],
      ],
      [
        [-244, -198],
        [-173, -164],
      ],
      [
        [-374, -55],
        [-351, 0],
        [-301, 3],
      ],
      [
        [-469, 39],
        [-351, 0],
      ],
      [
        [-469, 39],
        [-375, 89],
        [-300, 71],
      ],
      [
        [-375, 89],
        [-378, 164],
        [-434, 200],
      ],
      [
        [-378, 164],
        [-283, 150],
      ],
    ],
  },
  {
    color: orange,
    coast: [
      ...rim.slice(8, 22),
      [138, 255],
      [182, 187],
      [166, 166],
      [183, 100],
      [244, 76],
      [267, 53],
      [351, 27],
      [373, -49],
      [316, -74],
      [338, -141],
    ],
    divisions: [
      [
        [437, -160],
        [456, -92],
        [406, -60],
        [373, -49],
      ],
      [
        [456, -92],
        [533, -118],
      ],
      [
        [406, -60],
        [469, -22],
        [539, -58],
        [583, -81],
      ],
      [
        [469, -22],
        [452, 27],
        [395, 64],
        [351, 27],
      ],
      [
        [539, -58],
        [549, -4],
        [600, 16],
        [655, -44],
      ],
      [
        [600, 16],
        [612, 70],
        [704, 84],
      ],
      [
        [549, -4],
        [505, 23],
        [452, 27],
      ],
      [
        [505, 23],
        [524, 97],
        [612, 70],
      ],
      [
        [395, 64],
        [431, 118],
        [524, 97],
        [563, 153],
      ],
      [
        [431, 118],
        [402, 179],
      ],
      [
        [267, 53],
        [313, 97],
        [395, 64],
      ],
      [
        [313, 97],
        [273, 141],
        [183, 100],
      ],
      [
        [273, 141],
        [305, 213],
      ],
      [
        [182, 187],
        [223, 204],
        [253, 243],
      ],
    ],
  },
]

function territory(c, region, unit) {
  const { color, coast, divisions } = region
  c.save()
  path(c, coast)
  c.closePath()
  c.strokeStyle = color + 'd8'
  c.lineWidth = 0.76 * unit
  c.setLineDash([1.6 * unit, 1.9 * unit])
  c.stroke()
  c.clip()
  c.fillStyle = color + '0a'
  c.fillRect(-740, -280, 1480, 560)
  const rng = random(31)
  const side = Math.sign(coast[0][0])
  const pixel = Math.min(1.55, unit) * 1.09
  for (let row = -64; row <= 64; row++) {
    for (let col = 12; col <= 153; col++) {
      const x = side * (col + 0.5 * (row % 2)) * 4.8
      const y = row * 4.25
      c.fillStyle = rng() > 0.45 ? color + '54' : color + '23'
      c.fillRect(x, y, pixel, pixel)
    }
  }
  c.setLineDash([])
  for (const div of divisions) line(c, div, color + '55', 0.72 * unit)
  c.restore()
}

function backdrop(w, h, sx, sy, u) {
  const layer = document.createElement('canvas')
  layer.width = w
  layer.height = h
  const c = layer.getContext('2d')
  c.translate(w / 2, h / 2 - 20 * sy)
  c.scale(sx, sy)
  const unit = Math.max(u, 1) / Math.sqrt(sx * sy)
  for (const region of territories) territory(c, region, unit)
  c.setLineDash([2, 3])
  line(c, [...rim, rim[0]], '#afc7de56', unit * 0.85)
  c.setLineDash([])
  for (const lane of lanes)
    line(
      c,
      lane.map((i) => nodes[i]),
      '#c7dbed57',
      unit * 0.85,
    )
  for (const i of [20, 22, 23, 24, 26, 27, 28, 34, 21, 19, 6])
    line(c, [nodes[i], [0, 0]], '#c7dbed30', 0.65 * unit)
  return layer
}

function singularity(c, t, u) {
  c.save()
  c.scale(u, u)
  glow(c, 0, 0, 174, '#ccdaff', 0.16)
  glow(c, 0, 0, 101, '#fbfaff', 0.49)
  c.globalCompositeOperation = 'lighter'
  // Nested, bent light paths over and below the dark disc.
  for (let j = 0; j < 27; j++) {
    const k = j / 27
    const r = 32 + k * k * 42 + 1.8 * Math.sin(t + k * 7)
    c.lineWidth = 1.18 + k
    c.strokeStyle = `rgba(225,232,255,${(0.26 - 0.245 * k) * (0.8 + 0.2 * Math.cos(j * 4 + t))})`
    c.beginPath()
    c.moveTo(-r * 3.3, 0)
    c.bezierCurveTo(-r * 0.78, 0, -r * 1.3, -r, r * 0.02, -r)
    c.bezierCurveTo(r * 1.25, -r, r * 0.87, 0, r * 3.3, 0)
    c.stroke()
    c.beginPath()
    c.moveTo(-r * 2.5, 0)
    c.bezierCurveTo(-r * 0.9, 0, -r * 0.73, r * 0.81, 0, r * 0.81)
    c.bezierCurveTo(r * 0.71, r * 0.81, r * 0.8, 0, r * 2.5, 0)
    c.stroke()
  }
  c.globalCompositeOperation = 'source-over'
  c.shadowColor = '#ffffff'
  c.shadowBlur = 10 * u
  dot(c, 0, 0, 26, '#fafbff')
  c.shadowBlur = 0
  dot(c, 0, 0, 24.8, '#050506')

  for (let k = 0; k < 36; k++) {
    const r = 29 + k * 0.99
    c.beginPath()
    c.ellipse(0, -1, r, 14 + k * 0.13, 0.028, 0, Math.PI)
    c.lineWidth = k % 3 ? 0.82 : 1.5
    c.strokeStyle = `rgba(248,246,255,${0.08 + 0.08 * Math.sin(k - t * 2)})`
    c.stroke()
  }
  c.restore()
}

function fleet(c, x, y, t, i, u) {
  const sign = Math.sign(x)
  const color = sign < 0 ? green : orange
  const height = y * 0.23
  const pos = (f) => [x * (1 - f), y * (1 - f) + height * Math.sin(f * Math.PI)]
  const route = Array.from({ length: 41 }, (_, n) => pos(n / 40))
  c.save()
  c.setLineDash([1.5 * u, 6.2 * u])
  c.lineDashOffset = -t * 9 * u
  c.lineCap = 'round'
  line(c, route, '#f6f7ffee', 1.25 * u)
  c.setLineDash([])
  const f = (t / (12 + (i % 3) * 1.4) + [0.075, 0.12, 0.082, 0.13, 0.066, 0.089][i]) % 1
  const amount = 0.133 + f * f * 0.74
  const [a, b] = pos(amount)
  c.translate(a, b)
  c.rotate(Math.atan2(-y + height * Math.PI * Math.cos(amount * Math.PI), -x))
  c.scale(u, u)
  c.globalAlpha = ease(f * 30) * (1 - ease((f - 0.8) * 5))
  for (const [dx, dy] of [
    [-31, -7],
    [-31, 6],
    [-14, -5],
    [-14, 6],
    [2, 0],
  ]) {
    const trail = c.createLinearGradient(dx - 24, 0, dx + 1, 0)
    trail.addColorStop(0, color + '00')
    trail.addColorStop(1, color + 'ce')
    line(
      c,
      [
        [dx - 24, dy],
        [dx, dy],
      ],
      trail,
      1.3,
    )
    path(c, [
      [dx - 4, dy - 4],
      [dx + 9, dy],
      [dx - 4, dy + 4],
      [dx, dy],
    ])
    c.fillStyle = '#fff'
    c.fill()
  }
  c.restore()
}

export function starMap(c, w, h) {
  const sx = Math.min(w / 1586, (h / 850) * 1.85)
  const sy = Math.min(h / 678, sx * 2.65)
  const u = Math.min(Math.max(sx, Math.sqrt(sx * sy)), sx * 1.54)
  const stars = starfield(c, w, h)
  const map = backdrop(w, h, sx, sy, u)
  return (t, x, y) => {
    stars(t, x, y)
    c.translate(w / 2 - x * 9 * sx, h / 2 - y * 7 * sy)
    c.rotate(0.009 * Math.sin(t * 0.21) + x * 0.009)
    c.drawImage(map, -w / 2, -h / 2)
    c.translate(0, -20 * sy)
    for (let i = 0; i < nodes.length; i++) {
      const [px, py] = nodes[i]
      const a = px * sx,
        b = py * sy
      const base = bases.includes(i)
      const color = base ? (px < 0 ? green : orange) : '#c8deff'
      const strength = 1 + 0.13 * Math.cos(i * 2 + t * 1.4)
      const r = (base ? 6 : 3.7) * u * strength
      if (base) glow(c, a, b, 110 * u, color, 0.34)
      glow(c, a, b, r * 6.2, color, base ? 0.8 : 0.53)
      glow(c, a, b, r * 2.7, color, 0.9)
      dot(c, a, b, r, '#ffffff')
    }
    bases.forEach((id, i) => fleet(c, nodes[id][0] * sx, nodes[id][1] * sy, t, i, u))
    singularity(c, t, u)
  }
}
