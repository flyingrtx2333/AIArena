import { Part, joint, blend, clamp, sin, cos, PI, v } from '/games/tetris/actors/studio/mesh.js'
import { ornament } from '/games/tetris/actors/studio/hair.js'
import { gold, white, jewel, bow } from '/games/tetris/actors/studio/designs.js'

// Keep the studio's ornaments and palette IDs. The cuts control the parting,
// forehead, curl, volume, back length and lower gradient separately.
const cuts = {
  deepseek: [-0.19, 0.052, 0.12, 1.21, 4.87, 0.72],
  claude: [-0.26, 0.157, 0.39, 1.42, 5.27, 0.43],
  openai: [0.21, 0.215, 0.169, 1.27, 5.8, 0.52],
  gemini: [0.28, 0.026, 0.32, 1.31, 4.94, 0.64],
  hunyuan: [-0.1, 0.409, 0.091, 1.06, 5.84, 0.19],
  zhipu: [0.27, 0.302, 0.214, 1.23, 4.46, 0.35],
  qwen: [-0.23, 0.19, 0.15, 1.17, 5.57, 0.44],
  doubao: [0.43, 0.591, 0.026, 1.076, 1.34, 0.14],
  inkling: [0.34, 0.36, 0.26, 1.14, 1.49, 0.46],
  solar: [0.31, 0.39, 0.29, 1.17, 1.52, 0.48],
  mimo: [0.35, 0.46, 0.21, 1.11, 1.42, 0.46],
  kimi: [0.31, 0.143, 0.14, 1.09, 1.46, 0.23],
  grok: [0.17, 0.111, 0.19, 1.3, 4.71, 0.24],
  cohere: [-0.36, 0.236, 0.37, 1.54, 4.19, 0.36],
  minimax: [-0.32, 0.134, 0.235, 1.17, 4.26, 0.39],
  nvidia: [0.33, 0.06, 0.14, 1.16, 3.71, 0.41],
  stepfun: [-0.47, 0.314, 0.159, 1.04, 1.43, 0.49],
  yi: [-0.17, 0.09, 0.135, 1.09, 1.52, 0.4],
  meta: [0.18, 0.174, 0.346, 1.24, 2.21, 0.49],
  mistral: [-0.39, 0.31, 0.18, 1.23, 2.33, 0.43],
  baichuan: [0.29, 0.127, 0.132, 1.27, 5.27, 0.57],
}
export function hairstyle(head, d, m) {
  const { id, hair, tip, gem } = d
  const [split, fringe, wave, body, length, ombre] = cuts[id]
  const crown = new Part(),
    long = new Part(),
    decor = new Part()
  const shadow = blend(hair, 0x1a112e, 0.44)
  const flax = blend(hair, 0xffebd2, 0.31)
  let seed = 0
  // A flattened blade, with the root in the mass, a ridge towards one edge
  // and a fine coloured line down the length instead of a bright tube.
  function lock(model, path, r, side = [1, 0, 0], depth = 0.29, dark = 0) {
    const n = ++seed
    const darken = clamp(dark + 0.07 * cos(n * 1.58))
    const thick = r > 0.06
    model.path(
      hair,
      path,
      (t) => r * (0.63 + 0.37 * sin(PI * t ** 0.78)) * (1 - 0.98 * t ** (path.length > 9 ? 6 : 3.3)) ** 0.74,
      {
        side,
        depth,
        steps: path.length * (thick ? 3 : 2),
        edges: thick ? 14 : 5,
        paint: (t, a, p) => {
          const k = clamp((-p.y - 0.46) / (length - 0.7))
          const c = blend(hair, tip, ombre * k * k)
          const line = sin(a * 13 + t * 4 + n) * 0.046 + 0.029 * cos(a * 25 + t * 7 + n * 0.98)
          const trough = clamp(0.52 * a ** 4 + 0.29 * (1 - t) ** 4 + darken + line)
          const gleam = (0.037 + 0.069 * sin(n)) * (1 - a * a) + 0.044 * (1 - cos(a * 12 + t * 3))
          return blend(blend(c, shadow, trough), flax, clamp(gleam))
        },
      },
    )
  }
  crown.grid(60, 20, (u, t) => {
    const a = (u - 0.5) * 2 * PI,
      b =
        PI / 2 -
        t *
          ((id === 'doubao' ? 0.836 : 1.055) +
            0.18 * clamp(Math.abs(a - split) * 2.7) +
            1.45 * clamp((Math.abs(a) - 0.42) / 1.08))
    return [
      v(1.007 * cos(b) * sin(a), 1.164 * sin(b) + 0.025, 1.056 * cos(b) * cos(a) - 0.084),
      blend(shadow, hair, 0.68),
    ]
  })
  const tied = d.cut === 'twin' || d.cut === 'pony'
  for (const side of [-1, 1]) {
    // Swept bangs. The centre locks can descend between the eyes, while the
    // outer locks bend around the brows instead of landing on the eyelashes.
    const curtain = fringe > 0.26
    const bob = d.cut === 'bob'
    const count = curtain ? 4 : 5
    for (let i = 0; i < count; i++) {
      const s = side,
        k = i / (count - 1)
      const end = s * (curtain ? 0.28 + 0.56 * k : 0.094 + 0.755 * k) + split * 0.35
      const x0 = end * 0.84 + split * 0.16
      const tipY = fringe + 0.055 * sin(i * 3.2 + s * 2) + 0.09 * sin(PI * k) - 0.54 * k ** 3
      const y = Math.abs(end) > 0.29 && Math.abs(end) < 0.69 ? Math.max(0.105, tipY) : tipY
      const z = (x) => 1.025 - 0.524 * x * x
      const edge = x0 + 0.019 * sin(i + s)
      const path = [
        [split, 1.154, -0.08 + k * 0.11],
        [split + 0.28 * (edge - split), 1.115, 0.424 - k * 0.06],
        [split + 0.62 * (edge - split), 0.843 - 0.058 * k, z(edge) * 0.779],
        [edge - 0.043 * s, 0.567 + 0.083 * (curtain ? 1 : 0) + 0.035 * cos(i), z(edge) - 0.054],
        [end, y + 0.14, z(end) + 0.012 - 0.091 * Math.max(y, 0)],
        [end + s * (0.084 + 0.055 * cos(i)), y, z(end) - 0.08 - 0.12 * Math.max(y, 0)],
      ]
      lock(crown, path, 0.183 - 0.02 * k, [1, 0, -edge * 0.51], 0.306)
      for (let j = 0; j < 2; j++) {
        const line = path.map(([x, y, z], l) => [
          x + s * (j ? 0.13 : -0.116) * sin(l * 0.47),
          y + 0.03 * cos(i + l) - l * 0.017,
          z + 0.057 - 0.01 * l,
        ])
        lock(crown, line, j ? 0.021 : 0.034)
      }
    }
    for (let i = 0; i < 4; i++) {
      const x = side * (0.765 + 0.065 * i),
        z = 0.625 - i * 0.126
      const p = [
        [split, 1.133, -0.08],
        [x * 0.61, 1.059, 0.44],
        [x * 0.92, 0.646, z + 0.09],
        [x, 0.13, z],
        [x * 0.969, -0.311, z - 0.028],
        [x * 0.917, -0.673, z + 0.006],
        [x * 0.735, -0.829 - 0.119 * i, z + 0.121],
      ]
      if (i === 3 && id === 'zhipu')
        p.splice(3, 3, [side * 1.04, 0.26, 0.35], [side * 1.14, 0.22, 0.045], [side * 1.22, 0.38, -0.13])
      lock(crown, p, i === 1 ? 0.139 : 0.078, [0.67, 0, -0.6 * side], 0.44)
      lock(
        crown,
        p.map(([x, y, z], j) => [x + 0.033 * sin(3.42 * j), y - 0.027 * j, z + 0.06]),
        0.016,
      )
    }
    if (!bob) {
      // Face framing pieces over the shoulder. Offsetting the two tips keeps the curls asymmetric.
      for (let i = 0; i < 4; i++) {
        const curl = id === 'claude' ? 0.22 : id === 'hunyuan' ? 0.055 : 0.122
        const extent = (id === 'hunyuan' ? 4.7 : id === 'openai' ? 3.62 : 2.93) + side * 0.211 + i * 0.148
        const lockLine = [
          [0.89 * side, 0.21, 0.45],
          [0.862 * side, -0.32, 0.498],
          [0.84 * side, -0.89, 0.681],
        ]
        for (let j = 0; j < 12; j++) {
          const t = (j + 1) / 12
          const yy = -0.89 - (extent - 0.89) * t
          const x = 0.826 + 0.113 * sin(t * PI) + curl * sin(t * 10 + i * 0.36) + i * 0.052
          lockLine.push([x * side, yy, 0.674 + 0.296 * sin(t * 2.2) + 0.096 * cos(t * 10 + i * 0.3) - 0.047 * i])
        }
        lock(long, lockLine, i === 0 ? 0.128 : i === 2 ? 0.091 : 0.029, [1, 0, -side * 0.09], 0.48, 0.03 * i)
      }
    }
    if (id === 'doubao') {
      const fringe = side < 0
      for (let j = 0; j < 9; j++) {
        const u = j / 8,
          sweep = fringe ? 0.31 : 0.007
        lock(
          crown,
          [
            [split, 1.125, 0.096],
            [split + side * 0.25, 1.081, 0.474],
            [side * (0.526 - 0.38 * u), 0.804, 0.55 + sweep + 0.092 * u],
            [side * (0.891 - 0.17 * u), 0.353, 0.409 + 0.323 * u],
            [side * (1.018 - 0.116 * u), -0.359, 0.314 + 0.306 * u],
            [side * (0.957 - 0.11 * u), -1.117, 0.156 + 0.216 * u],
            [side * (0.75 - 0.149 * u), -1.324, 0.033 + 0.177 * u],
          ],
          0.175,
          [0, 0, 1],
          0.64,
          u * 0.09,
        )
      }
    }
    const number = d.cut === 'curl' ? 19 : 12
    for (let i = 0; i < number; i++) {
      const a = side * (1.01 + (2.127 * i) / (number - 1))
      const s = sin(a),
        c = cos(a)
      const f = sin(i * 3.961 + side * 3.12),
        w = cos(i * 2.64)
      const span = tied ? 0.73 + 0.29 * f : length * (0.974 + f * 0.083 - 0.132 * Math.abs(s))
      const p = [
        [split * 0.72, 1.129, -0.052],
        [s * 0.48, 1.09, 0.5 * c - 0.07],
        [s * 0.848, 0.771, c * 0.92 - 0.069],
        [s * 1.03, 0.223, c * 1.088 - 0.12],
      ]
      for (let j = 1; j <= 15; j++) {
        const t = j / 15,
          y = 0.223 - (span + 0.223) * t
        const b = clamp((0.24 - y) * 0.5)
        const width = 1.012 + (body - 1) * sin(PI * t * 0.89) + 0.035 * f
        const curl = wave * sin(t * (id === 'cohere' ? 24 : 10.6) + 1.8 * f) * sin(PI * t * 0.844)
        const x = s * width + side * curl * b + side * (i < 4 ? (bob ? 0.077 : 0.36) : 0) * t
        const z = c * (1.093 + 0.35 * sin(t * 2.81)) - 0.08 - 0.463 * b + 0.24 * w * b + 0.13 * cos(11 * t + i) * b
        p.push([x, y, !bob && span > 2 ? Math.min(z, 0.417 - 1.206 * b * b * (3 - 2 * b)) : z])
      }
      lock(long, p, 0.216 + Math.abs(f) * 0.046, [c, 0, -s], 0.69, i * 0.009)
      if (i % 2 === 0)
        lock(
          long,
          p.map(([x, y, z], j) => [x + s * (0.117 + 0.08 * sin(j * 0.84)), y * 1.02, z + c * 0.17]),
          0.036,
          [c, 0, -s],
          0.45,
        )
      if (i < 6)
        lock(
          long,
          p.map(([x, y, z], j) => [x + s * (0.13 + 0.09 * sin(j * 0.74)), y * 0.89, z + c * 0.18]),
          0.012,
        )
    }
  }
  if (tied) {
    for (const side of d.cut === 'twin' ? [-1, 1] : [0]) {
      for (let i = 0; i < 11; i++) {
        const phase = i * PI * 0.618
        const p = [
          [side * 0.71, 0.937, -0.574],
          [side * 1.28 + 0.319 * sin(phase), 1.28 + 0.137 * cos(phase), -1.07],
        ]
        for (let j = 0; j < 16; j++) {
          const t = j / 15
          p.push([
            side * (1.46 + 0.17 * sin(t * 8 + phase * 0.32)) +
              0.479 * sin(phase + t * 3) +
              (side ? 0 : -sin(t * PI * 0.82) * 1.247),
            0.794 - t * (length + 0.78 + 0.48 * sin(phase)),
            -1.52 + 0.326 * cos(phase + 4 * t) - 0.32 * sin(PI * t),
          ])
        }
        lock(long, p, 0.267, [1, 0, 0], 0.62)
      }
    }
  }
  if (['zhipu', 'qwen', 'mistral'].includes(id)) {
    const s = id === 'mistral' ? -1 : 1
    for (let j = 0; j < 3; j++) {
      const p = []
      for (let i = 0; i < 43; i++) {
        const t = i / 42,
          a = t * 19 + (j * 2 * PI) / 3
        p.push([s * (0.971 + 0.17 * sin(a)), 0.04 - t * 3.33, 0.299 + 0.766 * sin(t * 1.698) + 0.104 * cos(a * 2)])
      }
      lock(long, p, 0.128, [1, 0, 0], 0.88)
    }
    bow(long, s * 0.96, -3.03, 1.106, 0.167, d.trim)
  }
  ornament(decor, d)
  if (['minimax', 'stepfun'].includes(id)) {
    const color = id === 'minimax' ? 0xf37989 : 0x736393
    const band = Array.from({ length: 25 }, (_, i) => {
      const a = (PI * (i - 12)) / 24
      return [1.17 * sin(a), 1.256 * cos(a), 0.267]
    })
    decor.path(color, band, 0.124, { side: [0, 0, 1], depth: 0.52 })
    for (const s of [-1, 1]) {
      decor.ball(0x37243c, s * 1.049, -0.17, 0.269, 0.231, 0.441, 0.42)
      decor.ball(color, s * 1.152, -0.138, 0.303, 0.233, 0.388, 0.351)
      decor.ball(0x472e43, s * 1.263, -0.129, 0.356, 0.156, 0.322, 0.284)
      decor.ball(gem, s * 1.382, -0.117, 0.415, 0.067, 0.169, 0.151)
    }
  }
  if (['nvidia', 'mistral'].includes(id)) {
    const color = id === 'nvidia' ? 0x665f6e : 0xf1b967
    decor.path(
      0x3a2a33,
      [
        [-0.867, 0.641, 0.662],
        [0, 0.794, 0.896],
        [0.867, 0.64, 0.662],
      ],
      0.089,
    )
    for (const s of [-1, 1]) {
      const x = s * 0.416
      decor.ball(0x392533, x, 0.782, 0.773, 0.428, 0.328, 0.233, 0.177 * s)
      decor.ball(color, x, 0.782, 0.891, 0.41, 0.306, 0.193, 0.177 * s)
      decor.ball(0x29273a, x, 0.782, 0.969, 0.338, 0.247, 0.143, 0.177 * s)
      decor.ball(blend(gem, 0x272437, 0.62), x + 0.029, 0.744, 1.071, 0.245, 0.14, 0.053, 0.174)
      decor.ball(0xfff8f4, x - 0.077, 0.887, 1.102, 0.121, 0.033, 0.023, 0.447)
    }
  }
  if (id === 'grok') {
    for (const s of [-1, 1]) bow(decor, s * 0.889, 0.908, -0.064, 0.313, 0x291c2d)
  }
  if (id === 'qwen') {
    for (let k = 0; k < 11; k++)
      decor.ball(white, -0.516 + 0.13 * k, 0.764 + 0.035 * k, 0.761, 0.145, 0.106, 0.139, 0.31)
    jewel(decor, -0.696, 0.746, 0.876, 0.163, gem)
  }
  if (id === 'cohere') {
    for (const s of [-1, 1])
      for (let j = 0; j < 9; j++) {
        const a = 0.82 + (j * PI) / 27
        const p = Array.from({ length: 30 }, (_, i) => {
          const f = i / 29,
            k = f * 17 + 3.76 * j
          return [
            s * (1.01 * sin(a) + 0.453 * f + 0.29 * sin(k) * f + 0.306 * f * cos(j)),
            1.147 * cos(a) - 3.17 * f + 0.193 * sin(k),
            0.654 * cos(a) + 0.142 * cos(k) - f * 0.14,
          ]
        })
        lock(long, p, 0.175, [1, 0, 0], 0.766)
      }
  }
  if (id === 'zhipu') {
    for (const s of [-1, 1]) bow(decor, s * 1.03, -0.09, -0.156, 0.293, 0x283678)
  }
  if (id === 'hunyuan') {
    for (const s of [-1, 1]) {
      decor.ball(hair, s * 0.793, 0.969, -0.118, 0.394, 0.376, 0.406)
      for (let i = 0; i < 5; i++) jewel(decor, s * (0.784 + 0.054 * i), 0.941 - 0.121 * i, 0.417, 0.046, gem)
      for (let i = 0; i < 3; i++)
        decor.path(
          0x34896c,
          [
            [s * 1.093, 0.773, 0.029],
            [s * 1.188, 0.15, -0.072],
            [s * (1.294 + i * 0.06), -0.795 - i * 0.179, -0.239],
          ],
          0.047,
        )
    }
  }
  if (id === 'claude' || id === 'openai' || id === 'hunyuan') {
    const x = 0.841,
      y = 0.681,
      z = 0.74,
      c = id === 'claude' ? 0xf78b27 : id === 'openai' ? 0xfff9ff : 0x88ba85
    for (let j = 0; j < 2; j++)
      for (let i = 0; i < 14; i++) {
        const a = (2 * PI * (i + 0.5 * j)) / 14
        const r = 0.263 - 0.094 * j
        decor.ball(
          j ? c : blend(c, 0x422234, id === 'claude' ? 0.89 : 0.31),
          x + cos(a) * r,
          y + sin(a) * r,
          z + 0.05 * j,
          r * 0.554,
          r * 0.223,
          0.073,
          a,
          10,
        )
      }
    jewel(decor, x, y, z + 0.135, 0.103, gem)
  }
  if (id === 'gemini') {
    for (const s of [-1, 1])
      for (let i = 0; i < 9; i++) {
        const x = s * (0.627 + i * 0.035)
        decor.path(
          white,
          [
            [x, 0.887, 0.393],
            [x + 0.028 * s, 1.05, 0.373],
            [x + 0.074 * s, 1.26 - 0.042 * Math.abs(i - 4), 0.304],
          ],
          (t) => 0.044 * (1 - t),
        )
      }
  }
  if (id === 'deepseek') {
    for (const s of [-1, 1]) {
      for (let i = 0; i < 9; i++)
        decor.ball(white, s * (0.99 + i * 0.07), 0.114 - 0.036 * i, 0.112, 0.113, 0.074, 0.063, -0.12 * s)
      decor.path(
        hair,
        [
          [0.92 * s, 0.379, 0.069],
          [1.22 * s, 0.215, 0.132],
          [1.59 * s, -0.04, 0.11],
          [1.84 * s, -0.097, 0.04],
        ],
        (t) => 0.223 * (1 - t * t),
        { side: [0, 1, 0], depth: 0.47 },
      )
    }
  }
  crown.finish(head, m.crown, 'crown')
  decor.finish(head, m.cloth, 'insignia')
  const fall = joint(head, 'hair')
  long.finish(fall, m.locks, 'locks')
  return fall
}
