import { Part, sin, cos, blend } from './mesh.js'
import { gold, white, bow, jewel } from './designs.js'

export function costume(parent, d, mat) {
  const m = new Part(),
    { coat, trim, skin, gem, id } = d
  const shade = blend(coat, 0x1a133a, 0.31)
  const apron = id === 'deepseek'
  const casual = ['minimax', 'nvidia', 'stepfun', 'doubao', 'meta'].includes(id)
  const scarf = id === 'doubao' || id === 'meta'
  const corset = ['claude', 'grok', 'mistral', 'qwen', 'hunyuan'].includes(id)
  const front = apron ? coat : id === 'minimax' ? 0x261f33 : casual ? shade : trim
  m.loft(skin, [
    [-1.68, 0.56, 0.436],
    [-1.425, 0.313, 0.292],
    [-1.202, 0.273, 0.27],
    [-0.87, 0.308, 0.32],
    [-0.649, 0.398, 0.398],
    [-0.5, 0.415, 0.41],
  ])
  // Main garment sections and vertical seams share a single profile.
  const rows = [
    [-4.87, 1.33, 0.828],
    [-4.22, 1.013, 0.72],
    [-3.87, 0.855, 0.63],
    [-3.573, 0.763, 0.574],
    [-3.3, 0.822, 0.611, 0.014],
    [-3.07, 0.92, 0.685, 0.059],
    [-2.81, 1.028, 0.8, 0.119],
    [-2.562, 1.083, 0.831, 0.119],
    [-2.38, 1.098, 0.763, 0.109],
    [-2.137, 1.095, 0.667, 0.062],
    [-1.89, 1.163, 0.581, 0.015],
    [-1.741, 1.197, 0.519],
    [-1.635, 1.052, 0.465],
    [-1.55, 0.769, 0.418],
    [-1.442, 0.421, 0.371],
    [-1.391, 0.34, 0.311],
  ]
  m.loft(coat, rows, 64, (p, a, t, j) => {
    const panel = Math.abs(a) < 0.57
    const seam = Math.abs(Math.abs(a) - 0.59) < 0.045
    return [p, apron && j < 3 && Math.abs(a) < 1.01 ? trim : seam && !scarf ? gold : panel && !scarf ? front : coat]
  })
  m.loft(trim, [
    [-1.625, 0.52, 0.477],
    [-1.445, 0.422, 0.405],
    [-1.295, 0.417, 0.384],
    [-1.281, 0.349, 0.365],
  ])
  m.loft(gold, [
    [-1.323, 0.429, 0.399],
    [-1.293, 0.429, 0.398],
  ])
  if (scarf) {
    for (let i = 0; i < 3; i++)
      m.ball(trim, 0, -1.71 + i * 0.163, 0.023, 0.812 - i * 0.07, 0.245, 0.615, -0.109 + 0.098 * i)
    m.path(
      trim,
      [
        [0.288, -1.52, 0.405],
        [0.65, -1.876, 0.51],
        [0.701, -2.418, 0.782],
        [0.808, -3.293, 0.632],
      ],
      0.239,
      { depth: 0.27 },
    )
  } else {
    for (const s of [-1, 1]) {
      const edge = rows.slice(3, 13).map(([y, w, z, c = 0]) => [s * w * sin(0.571), y, c + z * cos(0.571) + 0.015])
      m.path(gold, edge, 0.022)
      if (apron)
        edge.forEach(([x, y, z], j) =>
          m.ball(trim, x + s * 0.059, y, z - 0.005, 0.122, j === edge.length - 1 ? 0.235 : 0.167, 0.069, -0.4 * s),
        )
      m.path(
        casual ? trim : coat,
        [
          [s * 0.71, -1.523, 0.241],
          [s * 0.587, -1.687, 0.479],
          [s * 0.362, -1.963, 0.649],
          [s * 0.052, -2.242, 0.864],
        ],
        (t) => 0.132 * (1 - t ** 3),
        { depth: 0.25 },
      )
      if (!casual) {
        for (let j = 0; j < 3; j++) {
          const x = 0.263 * s,
            y = -2.372 - j * 0.332,
            z = [0.874, 0.917, 0.738][j]
          m.ball(gold, x, y, z, 0.059, 0.063, 0.03)
          m.ball(white, x - 0.013, y + 0.018, z + 0.024, 0.016)
        }
      }
    }
    if (!casual) bow(m, 0, -1.72, 0.611, 0.297, apron ? coat : shade)
    jewel(m, 0, -1.746, 0.787, 0.144, gem)
  }
  if (['gemini', 'kimi', 'zhipu', 'qwen', 'baichuan', 'hunyuan', 'stepfun'].includes(id)) {
    const high = id === 'gemini' || id === 'kimi'
    for (const s of [-1, 1]) {
      const panel = id === 'zhipu' ? coat : trim
      m.path(
        high ? shade : panel,
        [
          [s * 0.402, -1.438, 0.246],
          [s * 0.763, -1.563, 0.354],
          [s * 0.681, -1.915, 0.592],
          [s * 0.318, -2.373, 0.907],
          [0, -2.663, 0.956],
        ],
        (t) => 0.158 * (1 - t * t),
        { depth: 0.38 },
      )
      m.path(
        gold,
        [
          [0.412 * s, -1.443, 0.333],
          [0.624 * s, -1.639, 0.535],
          [0.639 * s, -1.897, 0.658],
          [0.304 * s, -2.347, 0.958],
          [0, -2.657, 0.976],
        ],
        0.018,
      )
      if (high) {
        m.ball(coat, 1.047 * s, -1.717, 0.036, 0.53, 0.305, 0.657, -0.27 * s)
        m.ball(gold, 1.12 * s, -1.798, 0.077, 0.514, 0.189, 0.63, -0.27 * s)
        for (let i = 0; i < 3; i++) {
          const x = s * (0.77 + i * 0.081),
            y = -2.382 - 0.337 * i,
            z = 0.692 - i * 0.077
          m.ball(gold, x, y, z, 0.087, 0.016, 0.018)
          m.ball(gold, x, y, z, 0.015, 0.109, 0.018)
        }
      }
    }
  }
  if (['nvidia', 'minimax', 'stepfun', 'mistral'].includes(id)) {
    for (const s of [-1, 1]) {
      m.path(
        trim,
        [
          [s * 0.46, -1.361, 0.267],
          [s * 0.778, -1.605, 0.391],
          [s * 0.596, -1.925, 0.617],
          [s * 0.475, -2.38, 0.864],
          [s * 0.398, -2.92, 0.867],
          [s * 0.335, -3.684, 0.624],
        ],
        0.073,
        { depth: 0.58 },
      )
      m.ball(coat, s * 0.548, -1.534, 0.349, 0.317, 0.298, 0.168, 0.49 * s)
      m.path(
        shade,
        [
          [s * 0.593, -1.411, 0.388],
          [s * 0.585, -1.727, 0.529],
          [s * 0.462, -1.932, 0.689],
        ],
        0.023,
      )
    }
    m.path(
      trim,
      [
        [0, -2.003, 0.735],
        [0, -2.532, 0.99],
        [0, -2.86, 0.94],
        [0, -3.6, 0.616],
      ],
      0.027,
    )
  }
  if (id === 'grok' || id === 'claude' || id === 'openai') {
    for (let j = 0; j < 3; j++)
      for (let k = -3; k <= 3; k++) {
        const r = 0.079 + j * 0.008
        m.ball(
          id === 'claude' ? coat : white,
          k * r * 1.05,
          -1.92 - j * 0.183 - 0.048 * cos(k),
          0.74 + j * 0.103 - 0.014 * k * k,
          r,
          0.121,
          r,
          k * 0.12,
        )
      }
    jewel(m, 0, -1.762, 0.864, 0.154, gem)
  }
  if (corset) {
    m.loft(shade, [
      [-3.96, 0.935, 0.714],
      [-3.52, 0.812, 0.61],
      [-3.109, 0.967, 0.797, 0.032],
    ])
    for (let i = 0; i < 4; i++)
      for (const s of [-1, 1]) {
        const y = -3.16 - i * 0.18,
          z = [0.846, 0.725, 0.695, 0.705, 0.733]
        m.path(
          gold,
          [
            [s * 0.211, y, z[i]],
            [-s * 0.211, y - 0.175, z[i + 1]],
          ],
          0.018,
        )
      }
  }
  m.loft(apron ? trim : shade, [
    [-3.917, 0.936, 0.711],
    [-3.75, 0.855, 0.666],
    [-3.676, 0.839, 0.641],
  ])
  m.loft(gold, [
    [-3.722, 0.865, 0.676],
    [-3.691, 0.86, 0.661],
  ])
  jewel(m, 0, -3.774, 0.698, 0.107, gem)
  bow(m, 0, -3.692, -0.694, 0.405, trim)
  if (apron) {
    for (const s of [-1, 1])
      m.path(
        trim,
        [
          [s * 0.63, -1.651, 0.37],
          [s * 0.71, -1.475, -0.051],
          [s * 0.727, -1.83, -0.512],
          [s * 0.537, -2.527, -0.719],
          [s * 0.17, -3.605, -0.603],
        ],
        0.097,
        { depth: 0.58 },
      )
    for (let i = -9; i <= 9; i++)
      m.ball(white, i * 0.087, -1.49 - 0.09 * cos(i * 0.32), 0.435 - 0.004 * i * i, 0.073, 0.116, 0.06)
  }
  if (id === 'openai')
    for (const s of [-1, 1]) {
      for (let i = 0; i < 6; i++)
        m.path(
          trim,
          [
            [s * 0.814, -1.926, -0.429],
            [s * 1.54, -1.195 - i * 0.113, -0.619],
            [s * (1.94 - 0.071 * i), -1.304 - i * 0.207, -0.61],
          ],
          (t) => 0.101 * (1 - t ** 4),
          { side: [0, 1, 0], depth: 0.47 },
        )
    }
  if (id === 'gemini' || id === 'claude' || apron || id === 'openai')
    for (const s of [-1, 1]) {
      const cord = [
        [0.725 * s, -3.731, 0.383],
        [0.666 * s, -3.887, 0.501],
        [0.353 * s, -3.927, 0.719],
        [0.056 * s, -3.778, 0.727],
      ]
      m.path(gold, cord, 0.012)
      jewel(m, 0.38 * s, -3.978, 0.74, 0.038, gem)
    }
  m.finish(parent, mat, 'costume')
}
