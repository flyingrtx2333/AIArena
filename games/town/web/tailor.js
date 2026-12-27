import { Part, blend, joint, v, clamp, sin, cos, PI, mix } from '/games/tetris/actors/studio/mesh.js'
import { white, gold, jewel, bow } from '/games/tetris/actors/studio/designs.js'

// Each outfit specifies a cut, two fabric colours, hem, sweep and pleats.
const looks = {
  deepseek: ['apron', 0x283b70, 0xfff9ee, 2.22, 1.91, 20],
  claude: ['sun', 0xffe3ac, 0x612d2c, 3.05, 2.03, 14],
  openai: ['wing', 0xfffafe, 0xbcaee2, 2.56, 1.79, 12],
  gemini: ['stars', 0x473685, 0xefddff, 1.93, 1.69, 12],
  hunyuan: ['silk', 0xe3feef, 0x247567, 3.06, 1.48, 9],
  zhipu: ['jacket', 0x263659, 0x4eabcb, 2.05, 1.56, 20],
  grok: ['stars', 0x242031, 0xd04452, 1.96, 1.86, 12],
  qwen: ['silk', 0xebe2ff, 0x7a55c2, 2.67, 1.59, 10],
  doubao: ['jacket', 0x292935, 0xdf3344, 2.03, 1.58, 18],
  inkling: ['jacket', 0x143449, 0xb53e27, 2.11, 1.62, 14],
  solar: ['sun', 0x422b51, 0xffcd80, 2.29, 1.73, 16],
  mimo: ['jacket', 0xfff3df, 0xff7720, 2.01, 1.56, 16],
  kimi: ['stars', 0x23295e, 0xc5c5f9, 2.18, 1.76, 14],
  minimax: ['jacket', 0xffedf1, 0xe74a81, 1.9, 1.69, 18],
  nvidia: ['jacket', 0x273242, 0x8fdd35, 1.81, 1.53, 14],
  mistral: ['sun', 0xf3a958, 0x733127, 2.8, 1.82, 14],
  meta: ['apron', 0x5c85ba, 0xfff5e4, 2.57, 1.89, 16],
  baichuan: ['wing', 0xe1f8f8, 0x329484, 2.67, 1.75, 14],
  cohere: ['silk', 0x76baa4, 0x964a3b, 2.64, 1.75, 13],
  yi: ['sun', 0xfff1de, 0x74443a, 2.13, 1.74, 16],
  stepfun: ['stars', 0x514485, 0xddd5f6, 1.83, 1.66, 14],
}
export function wardrobe(d) {
  const [style, coat, trim, hem, width, folds] = looks[d.id]
  return { ...d, style, coat, trim, hem, width, folds, lowlights: blend(coat, 0x231336, 0.44) }
}
const sides = [-1, 1]
function ribbon(m, x, y, z, c, r) {
  for (const s of sides) {
    m.path(
      c,
      [
        [x, y, z],
        [x + 0.23 * s * r, y + 0.077 * r, z + 0.062],
        [x + 0.415 * s * r, y + 0.121 * r, z - 0.086],
        [x + 0.398 * s * r, y - 0.069 * r, z - 0.097],
        [x + 0.159 * s * r, y - 0.037 * r, z + 0.089],
        [x, y, z + 0.017],
      ],
      (t) => r * (0.08 + 0.065 * sin(PI * t)),
      { side: [0, 1, 0], depth: 0.24 },
    )
    m.path(
      c,
      [
        [x, y, z],
        [x + 0.139 * r * s, y - 0.222 * r, z + 0.114],
        [x + 0.24 * r * s, y - 0.464 * r, z + 0.246],
        [x + 0.367 * r * s, y - 0.632 * r, z + 0.214],
      ],
      (t) => r * (0.071 + 0.054 * t),
      { depth: 0.19 },
    )
  }
}
function garland(m, x, y, z, k, c) {
  for (let i = 0; i < 6; i++) {
    const a = (i * PI) / 3
    m.ball(c, x + cos(a) * k, y + sin(a) * k, z, k * 0.96, k * 0.62, k * 0.43, a, 9)
  }
  m.ball(gold, x, y, z + 0.019, k * 0.59, k * 0.59, k * 0.39)
}

export function bodice(parent, d, mat) {
  const m = new Part()
  const { coat, trim, style, lowlights, skin, gem } = d
  const wrap = style === 'wing' || style === 'silk'
  const jacket = ['stars', 'jacket'].includes(style)
  const band = style === 'wing' ? 0xf0d9b9 : gold
  m.loft(skin, [
    [-1.79, 0.562, 0.451],
    [-1.57, 0.369, 0.319],
    [-1.225, 0.284, 0.273],
    [-0.883, 0.294, 0.292],
    [-0.63, 0.414, 0.388],
    [-0.52, 0.402, 0.383],
  ])
  const torso = [
    [-5.14, 0.83, 0.563],
    [-4.91, 0.87, 0.621],
    [-4.55, 0.842, 0.588],
    [-4.24, 0.824, 0.583],
    [-4.01, 0.778, 0.559],
    [-3.77, 0.779, 0.553],
    [-3.54, 0.805, 0.575, 0.013],
    [-3.29, 0.858, 0.634, 0.024],
    [-3.08, 0.978, 0.714, 0.079],
    [-2.852, 1.074, 0.799, 0.141],
    [-2.65, 1.132, 0.806, 0.158],
    [-2.46, 1.151, 0.748, 0.137],
    [-2.272, 1.169, 0.671, 0.093],
    [-2.079, 1.18, 0.568, 0.041],
    [-1.939, 1.256, 0.466, 0.029],
    [-1.791, 1.05, 0.422, 0.041],
    [-1.654, 0.726, 0.386, 0.024],
    [-1.56, 0.409, 0.333, 0.008],
  ]
  function surface(angle, j, delta = 0.026) {
    const [y, w, h, z = 0] = torso[j]
    return [(w + delta) * sin(angle), y, (h + delta) * cos(angle) + z]
  }
  const panel = (j) => (jacket ? 0.188 + Math.max(0, j - 6) * 0.051 : style === 'apron' ? 0.506 : 0.61)
  m.loft(coat, torso, 88, (p, a, t, j) => {
    const front = Math.abs(a) < panel(j)
    const central = style === 'silk' ? trim : jacket ? white : style === 'sun' ? 0x70362d : coat
    const cloth = front ? central : coat
    const neckline = wrap && j >= 16
    let c = neckline ? skin : cloth
    if (!neckline) {
      const seam = Math.abs(Math.abs(a) - panel(j)) < 0.04
      const ao = 0.18 * Math.abs(sin(a)) ** 4 + 0.16 * Math.exp(-((j - 7) ** 2) * 0.61)
      c = seam ? band : blend(c, 0x271028, ao)
    }
    return [p, c]
  })
  // Collar and composited front plackets follow the same fitted surface as the bodice.
  const collar = style === 'sun' || style === 'apron' ? white : wrap ? trim : lowlights
  m.loft(collar, [
    [-1.804, 0.642, 0.459],
    [-1.606, 0.443, 0.381],
    [-1.415, 0.381, 0.344],
    [-1.359, 0.349, 0.341],
  ])
  m.loft(band, [
    [-1.438, 0.392, 0.36],
    [-1.395, 0.381, 0.353],
  ])
  for (const s of sides) {
    const curve = torso.map((_, j) => surface(s * panel(j), j))
    m.path(band, curve.slice(1, 16), 0.021)
    if (jacket || style === 'sun') {
      m.path(
        style === 'stars' ? 0xeee1f5 : style === 'sun' ? 0xfff3db : blend(coat, 0x436797, 0.49),
        [
          [s * 0.474, -1.581, 0.31],
          [s * 0.816, -1.83, 0.392],
          [s * 0.61, -2.162, 0.746],
          [s * 0.41, -2.659, 0.963],
          [s * 0.149, -3.169, 0.871],
        ],
        (t) => 0.192 * (1 - t ** 2.91) + 0.039,
        { depth: 0.14 },
      )
      m.path(
        band,
        [
          [s * 0.621, -1.651, 0.319],
          [s * 0.925, -1.859, 0.401],
          [s * 0.792, -2.136, 0.696],
          [s * 0.552, -2.666, 0.923],
          [s * 0.181, -3.17, 0.864],
        ],
        0.025,
      )
    }
    if (style === 'apron') {
      const ruffle = Array.from({ length: 65 }, (_, i) => {
        const t = i / 64,
          j = t * 11 + 4,
          lo = Math.floor(j),
          hi = Math.ceil(j)
        const a = (0.526 + 0.182 * t + 0.039 * sin(16 * PI * t)) * s
        return surface(a, lo, 0.068).map((n, k) => mix(n, surface(a, hi, 0.068)[k], j - lo))
      })
      m.path(trim, ruffle, 0.114, { depth: 0.49, steps: 82 })
      m.path(
        white,
        [
          [s * 0.683, -1.802, 0.397],
          [s * 0.79, -1.75, 0.069],
          [s * 0.739, -1.798, -0.397],
          [s * 0.441, -2.495, -0.571],
          [s * 0.172, -3.893, -0.557],
        ],
        0.11,
        { depth: 0.27 },
      )
    }
    if (style === 'sun' || style === 'apron' || jacket) {
      for (let i = 0; i < 4; i++) {
        const [x, y, z] = surface((jacket ? 0.427 : 0.247) * s, 5 + i)
        m.ball(band, x, y, z, 0.057, 0.063, 0.039)
        m.ball(white, x - 0.013, y + 0.026, z + 0.039, 0.019)
      }
    }
    if (wrap) {
      const edges = [
        [s * 0.491, -1.563, 0.339],
        [s * 0.886, -1.86, 0.373],
        [s * 0.809, -2.155, 0.639],
        [s * 0.565, -2.379, 0.824],
        [s * 0.065, -2.76, 1.011],
      ]
      m.path(trim, edges, (t) => 0.112 * (1 - t ** 3), { depth: 0.31 })
      m.path(
        band,
        edges.map(([x, y, z]) => [x + s * 0.062, y - 0.022, z + 0.027]),
        0.025,
      )
      for (let j = 0; j < 4; j++)
        garland(m, s * (0.735 - 0.142 * j), -2.15 - 0.152 * j, 0.751 + 0.092 * j, 0.074, white)
    }
  }
  if (style === 'sun') {
    for (let i = 0; i < 4; i++) {
      const p = []
      for (let j = 0; j <= 38; j++) {
        const t = j / 38
        p.push([
          (0.822 - 0.106 * i) * (t - 0.5),
          -1.883 - i * 0.143 - 0.219 * sin(t * PI) + 0.041 * cos(16 * PI * t),
          0.707 + 0.109 * i + 0.072 * sin(t * PI),
        ])
      }
      m.path(white, p, 0.052, { steps: 55 })
    }
  }
  if (['doubao', 'meta', 'mistral'].includes(d.id)) {
    const c = d.id === 'meta' ? 0x3462ad : d.id === 'doubao' ? 0xc82d34 : 0xeac598
    for (let i = 0; i < 4; i++) {
      const row = Array.from({ length: 36 }, (_, j) => {
        const a = (2 * PI * j) / 35
        return [
          (0.46 + 0.103 * i) * sin(a),
          -1.258 - i * 0.139 + 0.091 * sin(a * 2 + i * 0.835),
          (0.404 + 0.101 * i) * cos(a) + 0.171,
        ]
      })
      m.path(blend(c, 0x661d32, i * 0.066), row, 0.139, { steps: 46 })
    }
    m.path(
      c,
      [
        [-0.459, -1.629, 0.608],
        [-0.798, -1.974, 0.574],
        [-0.617, -2.406, 0.906],
        [-0.727, -3.268, 0.636],
      ],
      0.207,
      { depth: 0.239 },
    )
  } else if (!wrap)
    ribbon(m, 0, -1.842, 0.791, style === 'apron' ? coat : style === 'stars' ? 0x8d63ac : trim, 1.04)
  jewel(m, 0, wrap ? -1.668 : -1.861, wrap ? 0.484 : 0.939, 0.15, gem)
  const belt = wrap ? trim : style === 'apron' ? white : lowlights
  m.loft(belt, [
    [-4.212, 0.849, 0.622],
    [-4.053, 0.811, 0.597],
    [-3.835, 0.816, 0.589],
  ])
  for (const [y, w, z] of [
    [-4.206, 0.855, 0.631],
    [-3.827, 0.817, 0.596],
  ])
    m.loft(band, [
      [y, w, z],
      [y + 0.036, w, z],
    ])
  jewel(m, 0, -4, 0.633, 0.121, gem)
  for (let j = 0; j < 2; j++) {
    const loops = Array.from({ length: 20 }, (_, k) => {
      const t = k / 19
      return [
        0.93 * sin(1.2 * t),
        -4.07 - 0.123 * j - (0.256 + 0.114 * j) * sin(t * PI),
        0.068 + 0.649 * cos(1.18 * t),
      ]
    })
    m.path(band, loops, 0.013)
  }
  m.finish(parent, mat, 'town outfit')
}

// The outer layer clears the stride. Swept-back panels have their own hem and piping.
export function skirt(parent, d, mat) {
  const { style, coat, trim, hem, width, folds } = d
  const m = new Part()
  const radius = (t) => 0.84 + 0.356 * (1 - (1 - t) ** 3) + (width - 1.196) * t ** 1.67
  function point(a, t, offset = 0) {
    const fold = sin(folds * a + 0.312 * t)
    const r = radius(t) + offset + 0.071 * fold * t ** 1.43
    return v(sin(a) * r, -0.144 - t * hem + 0.044 * t * t * cos(7 * a), cos(a) * (r * 0.729 + 0.217 * t * t))
  }
  const c = ['stars', 'jacket'].includes(style) ? blend(coat, 0x1e152f, 0.39) : coat
  const edge = ['sun', 'silk', 'wing'].includes(style) ? trim : gold
  const panel = (start, end, from, to, r, paint, n = 144) => {
    m.grid(n, 16, (u, t) => {
      const a = mix(start, end, u),
        l = mix(from, to, t)
      const p = point(a, l, r)
      const pleat = sin(a * folds + 0.312 * l)
      const dark = 0.16 * (1 - pleat) * l + 0.077 * (1 - l)
      return [p, blend(paint(a, t), 0x24112e, dark)]
    })
  }
  panel(-PI, PI, 0, 1, 0, () => c)
  panel(-PI, PI, 0.954, 0.974, 0.009, () => edge)
  panel(-PI, PI, 0.865, 0.878, 0.009, () => gold)
  // Raised apron, gathered petticoat or pleated lining.
  if (style === 'apron') {
    panel(-0.885, 0.885, 0.033, 0.867, 0.035, () => trim, 46)
    for (const s of sides) {
      m.path(
        white,
        Array.from({ length: 49 }, (_, i) =>
          point(s * (0.881 + 0.027 * cos(i * 1.51)), 0.055 + i * 0.017, 0.065).toArray(),
        ),
        0.077,
      )
    }
  }
  if (style === 'apron' || style === 'sun') {
    const count = 65
    for (let j = 0; j < count; j++) {
      const a = (j * PI * 2) / count,
        r = point(a, 1, -0.035)
      m.ball(white, r.x, r.y - 0.036, r.z, 0.122, 0.098, 0.125, 0, 8)
    }
  }
  const tails = style === 'silk' || style === 'wing' || style === 'stars'
  if (tails) {
    const long = style === 'stars' ? 1.49 : style === 'wing' ? 3.74 : 2.98
    function layer(a, t) {
      const pt = point(a, t, 0.039 + t * 0.124)
      const len = long * (0.5 - 0.5 * cos(a)) ** 0.88
      pt.y -= len * t ** 1.63
      pt.z -= 0.669 * t ** 2
      pt.x *= 1 + 0.13 * sin(a * 6) * t * t
      return pt
    }
    const begin = style === 'silk' ? 0.55 : 0.929
    m.grid(136, 32, (u, t, i, j) => {
      const a = mix(begin, PI * 2 - begin, u)
      const outside = style === 'silk' ? trim : coat
      const edge = j === 31 || i === 1 || i === 135
      return [layer(a, t), edge ? gold : blend(outside, d.lowlights, 0.16 + 0.144 * cos(folds * a))]
    })
    for (const s of sides)
      for (let j = 0; j < 4; j++) {
        const p = layer(s * (begin + 0.098 + 0.082 * j), 0.863 - 0.084 * j)
        garland(m, p.x, p.y, p.z + 0.08, 0.066, style === 'stars' ? gold : white)
      }
  }
  if (style === 'stars' || style === 'wing')
    for (let j = -4; j <= 4; j++) {
      const p = point(j * 0.241, 0.783, 0.044)
      m.ball(gold, p.x, p.y, p.z, 0.023, 0.11, 0.027)
      m.ball(white, p.x, p.y, p.z, 0.069, 0.025, 0.045)
    }
  if (style === 'silk') {
    for (const s of sides)
      m.path(
        trim,
        [
          [0, -0.19, 0.649],
          [s * 0.289, -0.836, 0.881],
          [s * 0.437, -1.68, 1.037],
          [s * 0.562, -hem - 0.144, 1.16],
        ],
        0.107,
        { depth: 0.19 },
      )
  }
  bow(m, 0, -0.136, -0.753, 0.631, style === 'apron' ? trim : coat)
  m.finish(parent, mat, 'pleats')
}

export function legs(root, d, mat) {
  const { style, coat, trim, skin } = d
  const dark = blend(coat, 0x171028, 0.59)
  const boot = ['stars', 'jacket'].includes(style)
  const sheer = style === 'wing' || style === 'silk'
  const stocking = sheer
    ? skin
    : style === 'apron'
      ? 0xfff9f2
      : style === 'sun'
        ? 0x694149
        : blend(dark, 0x6c5876, 0.37)
  return sides.map((s) => {
    const thigh = joint(root, 'thigh', 0.491 * s, -1.041, 0)
    const knee = joint(thigh, 'knee', 0, -3.21, 0)
    const shoe = joint(knee, 'shoe', 0, -3.05, 0)
    const leg = new Part()
    leg.loft(stocking, [
      [-3.369, 0.149, 0.181, 0.013],
      [-3.29, 0.271, 0.29, 0.02],
      [-3.135, 0.268, 0.285, 0.033],
      [-2.91, 0.276, 0.303, 0.022],
      [-2.55, 0.311, 0.339, -0.012],
      [-1.977, 0.377, 0.399, -0.048],
      [-1.48, 0.411, 0.442, -0.065],
      [-0.92, 0.46, 0.483, -0.068],
      [-0.38, 0.481, 0.522, -0.063],
      [0, 0.438, 0.492],
    ])
    leg.finish(thigh, mat)
    const calf = new Part()
    calf.loft(stocking, [
      [-3.112, 0.162],
      [-2.774, 0.164, 0.177, -0.013],
      [-2.4, 0.168, 0.18, -0.024],
      [-1.897, 0.201, 0.246, -0.074],
      [-1.288, 0.276, 0.321, -0.091],
      [-0.921, 0.296, 0.333, -0.074],
      [-0.547, 0.255, 0.282, -0.037],
      [-0.339, 0.238, 0.256, -0.023],
      [-0.142, 0.247, 0.266, 0.016],
      [0.041, 0.268, 0.282, 0.023],
      [0.125, 0.215, 0.243, 0.021],
    ])
    if (boot) {
      calf.loft(coat, [
        [-3.112, 0.238, 0.235],
        [-2.77, 0.207, 0.211],
        [-2.19, 0.231, 0.281, -0.061],
        [-1.35, 0.307, 0.357, -0.094],
        [-0.85, 0.341, 0.364, -0.088],
        [-0.683, 0.347, 0.361, -0.067],
      ])
      calf.loft(gold, [
        [-0.824, 0.345, 0.37, -0.083],
        [-0.776, 0.357, 0.387, -0.077],
      ])
      jewel(calf, 0, -0.829, 0.293, 0.092, d.gem)
    } else {
      calf.loft(dark, [
        [-2.884, 0.201, 0.205],
        [-2.781, 0.198, 0.214],
      ])
      bow(calf, s * 0.176, -2.842, 0.063, 0.123, trim)
    }
    calf.finish(knee, mat)
    const foot = new Part()
    foot.ball(dark, 0, -0.176, 0.214, 0.262, 0.196, 0.604)
    foot.ball(dark, 0, -0.074, -0.036, 0.247, 0.286, 0.343)
    foot.ball(0x312136, 0, -0.331, 0.397, 0.262, 0.105, 0.451)
    foot.loft(dark, [
      [-0.451, 0.126, 0.133, -0.201],
      [-0.19, 0.19, 0.213, -0.197],
    ])
    foot.ball(coat, 0, -0.168, 0.491, 0.256, 0.15, 0.309)
    jewel(foot, 0, -0.006, 0.511, 0.068, d.gem)
    shoe.scale.set(1.119, 1, 1.09)
    foot.finish(shoe, mat)
    return { s, thigh, knee, shoe }
  })
}
