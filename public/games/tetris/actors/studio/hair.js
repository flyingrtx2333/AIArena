import { Part, PI, sin, cos, tau, blend, clamp, joint, ink, v } from './mesh.js'
import { gold, white, jewel, bow } from './designs.js'

function strand(m, d, points, r, side = [1, 0, 0], long = false) {
  m.path(d.hair, points, (t) => r * (0.72 + 0.28 * sin(PI * t)) * (1 - 0.99 * t ** (long ? 5 : 3)) ** 0.64, {
    side,
    depth: long ? 0.63 : 0.38,
    steps: points.length * 3,
    edges: 14,
    paint(t, u, p) {
      const band = Math.exp(-(((p.y - 0.59 + 0.12 * p.x * p.x + 0.033 * u) / 0.116) ** 2))
      const tone = blend(d.hair, d.tip, long ? clamp(1.15 * t - 0.21) : 0.16 * t)
      const lit = 0.089 * (1 - u * u) + 0.052 * cos(18 * u + 2 * t) + 0.31 * band * (0.8 + 0.2 * cos(9 * u))
      return blend(blend(tone, 0x140e34, 0.42 * u * u), 0xf6ebff, lit)
    },
  })
}
export function ornament(m, d) {
  const { id, gem, hair, trim } = d
  function flower(x, y, z, r, color) {
    for (let k = 0; k < 9; k++) {
      const a = (k * tau) / 9
      m.ball(color, x + r * 0.63 * cos(a), y + r * 0.63 * sin(a), z, r * 0.51, r * 0.246, r * 0.24, a)
    }
    jewel(m, x, y, z + 0.045, r * 0.35, gem)
  }
  function arc(x, y, z, r, c, width) {
    m.path(
      c,
      Array.from({ length: 25 }, (_, i) => [x + r * cos((i * PI) / 12), y + r * sin((i * PI) / 12), z]),
      width,
      { side: [0, 0, 1], steps: 32 },
    )
  }
  function star(x, y, z, r, c) {
    for (let i = 0; i < 4; i++) m.ball(c, x, y, z, r * (i % 2 ? 0.62 : 1), r * 0.118, r * 0.1, (i * PI) / 4)
  }
  if (id === 'deepseek') {
    for (let k = -7; k <= 7; k++) {
      const a = k * 0.164
      m.ball(white, 1.022 * sin(a), 1.195 * cos(a), 0.165, 0.154, 0.211, 0.104, -a)
      m.ball(0xd4dcff, 1.019 * sin(a), 1.13 * cos(a), 0.24, 0.075, 0.123, 0.035, -a)
    }
    m.path(
      white,
      Array.from({ length: 17 }, (_, i) => [1.05 * sin((i - 8) * 0.15), 1.13 * cos((i - 8) * 0.15), 0.296]),
      0.06,
      { side: [0, 0, 1] },
    )
  }
  if (['claude', 'openai', 'baichuan', 'cohere', 'hunyuan'].includes(id)) {
    flower(0.805, 0.616, 0.711, 0.254, id === 'claude' ? 0xff9933 : white)
    flower(0.966, 0.438, 0.699, 0.125, id === 'cohere' ? 0xff9773 : trim)
  }
  if (['qwen', 'yi', 'mistral'].includes(id)) {
    const c = id === 'mistral' ? 0xc3782f : trim
    m.ball(c, -0.143, 1.043, -0.031, 1.086, 0.452, 0.939, 0.224, 32)
    m.ball(c, -0.737, 0.716, 0.254, 0.523, 0.156, 0.728, 0.36)
    bow(m, -0.823, 0.782, 0.604, 0.239, white)
    star(-0.79, 0.789, 0.69, 0.188, gold)
  }
  if (id === 'kimi') {
    m.path(
      gold,
      Array.from({ length: 11 }, (_, i) => [
        0.74 + 0.152 * cos(0.67 + (4.75 * i) / 10),
        0.543 + 0.173 * sin(0.67 + (4.75 * i) / 10),
        0.748,
      ]),
      (t) => 0.009 + 0.054 * sin(t * PI),
      { side: [0, 0, 1] },
    )
    star(0.927, 0.437, 0.753, 0.113, gold)
  }
  if (id === 'gemini' || id === 'baichuan')
    star(id === 'gemini' ? 0.765 : 0, 0.407, id === 'gemini' ? 0.994 : 1.052, 0.245, gold)
  if (id === 'grok') {
    for (let i = -2; i <= 2; i++)
      m.ball(0x2a1529, 0.158 * i, 1.185, 0.354, 0.082, i === 0 ? 0.282 : 0.197, 0.084, -i * 0.24)
    jewel(m, 0, 1.237, 0.447, 0.131, gem)
  }
  if (['deepseek', 'openai', 'claude', 'yi'].includes(id))
    strand(
      m,
      d,
      [
        [0.023, 1.11, 0],
        [0.2, 1.39, 0.074],
        [0.083, 1.59, 0.18],
        [-0.191, 1.551, 0.24],
        [-0.335, 1.39, 0.31],
      ],
      0.081,
    )
  for (const s of [-1, 1]) {
    if (id === 'deepseek') {
      const fin = [
        [0.856 * s, 0.322, 0],
        [1.138 * s, 0.264, 0.02],
        [1.366 * s, 0.04, 0.03],
        [1.613 * s, 0.016, 0.06],
      ]
      m.path(hair, fin, (t) => 0.238 * (1 - t * t) + 0.005, { side: [0, 1, 0], depth: 0.54 })
      m.path(
        0xabcafb,
        fin.map(([x, y, z], i) => [x, y - 0.118 + i * 0.033, z + 0.063]),
        (t) => 0.126 * (1 - t * t),
        { side: [0, 1, 0], depth: 0.61 },
      )
      bow(m, 1.014 * s, 0.43, 0.278, 0.134, 0x549dee)
    }
    if (id === 'openai') {
      m.path(
        0xf9ebff,
        [
          [0.7 * s, 0.766, 0.059],
          [0.91 * s, 1.09, 0.086],
          [0.89 * s, 1.343, 0.068],
          [0.734 * s, 1.513, 0.078],
        ],
        (t) => 0.183 * (1 - t ** 1.9),
        { paint: (t) => blend(0xf9ecff, 0x9c87c7, 0.28 * (0.5 + 0.5 * cos(31 * t))) },
      )
    }
    if (id === 'gemini') {
      for (const inside of [false, true]) {
        const x = 0.786 * s,
          w = inside ? 0.211 : 0.31
        m.path(
          inside ? 0xffbacb : hair,
          [
            [x, 0.78, inside ? 0.443 : 0.16],
            [x + s * 0.085, 1.18, inside ? 0.323 : 0.12],
            [x + 0.133 * s, inside ? 1.39 : 1.522, 0.106],
          ],
          (t) => w * (1 - 0.99 * t ** 1.24),
          { depth: inside ? 0.25 : 0.95 },
        )
      }
    }
    if (id === 'meta') {
      m.ball(hair, s * 0.568, 1.212, 0, 0.244, 0.665, 0.175, -s * 0.27)
      m.ball(0xffc8cb, s * 0.568, 1.212, 0.092, 0.154, 0.538, 0.119, -s * 0.27)
      bow(m, s * 0.824, 0.835, 0.45, 0.158, trim)
    }
    if (d.cut === 'twin' || id === 'hunyuan') {
      m.ball(hair, s * 0.829, 0.857, -0.233, 0.394, 0.394, 0.384)
      bow(m, s * 0.864, 0.88, 0.222, 0.15, trim)
    }
    if (id === 'zhipu') {
      arc(0.389 * s, -0.196, 0.941, 0.288, gold, 0.016)
      m.path(
        gold,
        [
          [s * 0.101, -0.195, 0.936],
          [0, -0.15, 0.98],
          [-0.101 * s, -0.195, 0.936],
        ],
        0.015,
      )
      m.path(
        gold,
        [
          [0.669 * s, -0.165, 0.941],
          [0.84 * s, -0.14, 0.72],
          [0.969 * s, -0.12, 0.1],
        ],
        0.016,
      )
    }
    if (['minimax', 'stepfun'].includes(id)) {
      m.ball(trim, s * 1.002, -0.134, -0.016, 0.227, 0.373, 0.367)
      m.ball(gem, s * 1.16, -0.134, -0.016, 0.094, 0.246, 0.24)
      m.ball(0x28203d, s * 1.216, -0.134, -0.016, 0.05, 0.166, 0.162)
    }
    if (['nvidia', 'mistral'].includes(id)) {
      m.ball(trim, 0.383 * s, 0.79, 0.674, 0.417, 0.271, 0.18, -s * 0.14)
      m.ball(0x232438, 0.383 * s, 0.79, 0.764, 0.344, 0.22, 0.154, -s * 0.14)
      m.ball(gem, 0.43 * s, 0.844, 0.899, 0.159, 0.024, 0.017, -s * 0.35)
    }
    if (['claude', 'zhipu', 'hunyuan', 'baichuan', 'cohere', 'grok'].includes(id)) {
      m.path(
        gold,
        [
          [s * 1.015, -0.271, 0.482],
          [s * 1.05, -0.616, 0.515],
        ],
        0.012,
      )
      jewel(m, 1.05 * s, -0.64, 0.512, 0.071, gem)
    }
  }
}

export function hair(parent, d, mat) {
  const cap = new Part(),
    long = new Part()
  cap.grid(56, 20, (u, t) => {
    const a = (u - 0.5) * tau,
      b = PI / 2 - t * (1.19 + 1.34 * clamp((Math.abs(a) - 0.516) / 1.07))
    const p = v(1.034 * cos(b) * sin(a), 1.164 * sin(b) + 0.03, 1.094 * cos(a) * cos(b) - 0.072)
    return [p, blend(d.hair, 0xf5f6fe, 0.105 * sin(PI * t) ** 3)]
  })
  const split = d.id === 'doubao' ? -0.48 : -0.12
  for (const s of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const x = s * (0.072 + 0.236 * i) + (s === 1 ? -0.076 : 0.008)
      const end = 0.038 + 0.073 * i - 0.128 * (i === 0 && s > 0 ? 1 : 0) + 0.05 * sin(i * 6.1 + s * 1.55)
      const z = 1.015 - 0.523 * x * x
      strand(
        cap,
        d,
        [
          [split, 1.13, 0.009],
          [split * 0.8 + x * 0.46, 1.017, 0.529],
          [x * 0.82 + split * 0.38, 0.721, z * 0.91],
          [x, 0.368 + i * 0.04, z],
          [x + 0.103 * s, end, z - 0.033],
        ],
        0.241 - i * 0.007,
      )
      const dx = x + 0.14 * s
      strand(
        cap,
        d,
        [
          [split, 1.08, 0.262],
          [x * 0.57, 0.771, z * 0.85],
          [x + 0.086 * s, 0.427 + i * 0.045, z + 0.051],
          [dx, 0.215 + i * 0.056, z + 0.026],
          [dx - 0.039 * s, end - 0.063, z - 0.016],
        ],
        0.036,
      )
    }
    for (let i = 0; i < 3; i++) {
      const x = s * (0.77 + i * 0.114)
      strand(
        cap,
        d,
        [
          [s * 0.324, 1.046, 0.13],
          [x * 0.92, 0.779, 0.545],
          [x, 0.27, 0.601 - i * 0.157],
          [x * 1.054, -0.413, 0.537 - i * 0.13],
          [x * 1.16, -0.834, 0.42 - i * 0.143],
          [x * 0.92, -1.17 - 0.14 * i, 0.56 - i * 0.125],
        ],
        0.161,
      )
    }
    if (d.length > 2.4)
      strand(
        long,
        d,
        [
          [0.897 * s, 0.223, 0.492],
          [0.942 * s, -0.469, 0.522],
          [0.806 * s, -1.07, 0.713],
          [0.928 * s, -1.596, 0.909],
          [0.731 * s, -2.016, 1.105],
          [0.873 * s, -2.415, 1.047],
        ],
        0.117,
        [1, 0, 0],
        true,
      )
  }
  const tied = ['pony', 'twin'].includes(d.cut)
  const N = d.cut === 'curl' ? 29 : 17
  for (let i = 0; i < N; i++) {
    const a = 1.187 + (3.91 * i) / (N - 1),
      s = sin(a),
      c = cos(a),
      k = sin(i * 12.12 + 2)
    const height = tied ? 1.015 + 0.077 * k : d.length + (d.length < 2 ? 0.092 : 0.247) * k - 0.154 * Math.abs(s)
    const steps = d.cut === 'curl' ? 16 : 9
    const line = [
      [0.171 * s, 1.12, 0.188 * c],
      [0.49 * s, 1.029, 0.58 * c],
      [0.831 * s, 0.754, 0.86 * c - 0.02],
    ]
    for (let j = 0; j <= steps; j++) {
      const t = j / steps,
        tall = height > 2
      const r = 1.024 + 0.18 * sin(PI * t) + 0.048 * k
      const side = clamp(t * 3) * (tall ? 0.263 : 0.101)
      const y = 0.224 - (0.224 + height) * t
      const z = c * r - 0.066 - (tall ? 0.54 : 0) * clamp(t * 2.76) + side * 0.69 * sin(10 * t + i)
      // Leave the sleeve and shoulder forward of the rear curtain.
      const collar = clamp((-y - 0.34) / 1.056)
      const behind = tall ? Math.min(z, 0.424 - 1.156 * collar * collar * (3 - 2 * collar)) : z
      line.push([s * r + side * sin(i * 0.94 + t * (d.cut === 'curl' ? 21 : 10.9)), y, behind])
    }
    strand(long, d, line, d.cut === 'curl' ? 0.218 : 0.273, [c, 0, -s], true)
  }
  if (tied)
    for (const s of d.cut === 'pony' ? [0] : [-1, 1])
      for (let i = -3; i <= 3; i++) {
        const x = i * 0.112
        strand(
          long,
          d,
          [
            [s * 0.82, 0.852, -0.571],
            [s * 1.334 + x, 1.03, -1.13],
            [s * 1.285 + x, 0.107, -1.324 + 0.16 * sin(i)],
            [s * 1.518 + x, -0.971, -1.257 + 0.22 * cos(i)],
            [s * 1.261 + x, -1.84, -1.54],
            [s * 1.472 + x, -2.57, -1.309],
            [s * 1.19 + x, -d.length - 0.112 * i, -1.61],
          ],
          0.27,
          [1, 0, 0],
          true,
        )
      }
  if (['zhipu', 'qwen', 'mistral'].includes(d.id)) {
    const s = d.id === 'mistral' ? -1 : 1
    for (let k = 0; k < 10; k++) {
      const y = -0.57 - 0.181 * k,
        x = 0.951 * s + 0.05 * cos(k * PI)
      long.ball(
        blend(d.hair, d.tip, k * 0.07),
        x,
        y,
        Math.min(0.936, 0.31 + 0.078 * k),
        0.138,
        0.211,
        0.106,
        0.56 * cos(k * PI),
      )
    }
    bow(long, 0.95 * s, -2.356, 1.02, 0.112, d.trim)
  }
  if (d.cut === 'bob') {
    for (let i = 0; i < 4; i++) {
      const x = 0.17 * i
      strand(
        cap,
        d,
        [
          [-0.506, 1.032, 0.303],
          [-0.434 + x * 0.61, 0.811, 0.83],
          [x, 0.388, 1.008 - x * 0.31],
          [0.16 + x, 0.032 + 0.063 * i, 0.958 - x * 0.34],
        ],
        0.253,
      )
    }
  }
  if (d.cut === 'pony') {
    cap.ball(d.hair, 0, 1.015, -0.655, 0.451, 0.424, 0.429)
    for (let k = -1; k <= 1; k++)
      strand(
        cap,
        d,
        [
          [0, 1.078, -0.34],
          [k * 0.246, 1.415, -1.072],
          [k * 0.366, 0.851, -1.511],
          [k * 0.44, -0.417, -1.484],
        ],
        0.237,
      )
  }
  ornament(cap, d)
  cap.finish(parent, mat, 'crown')
  const fall = joint(parent, 'hair')
  long.finish(fall, ink(null, true), 'locks')
  return fall
}
