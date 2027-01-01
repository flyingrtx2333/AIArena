import * as T from '/three.module.min.js'

// Small pieces share the suit's leather, injection-moulded protectors and
// team piping. Positions are millimetres, rectangles in the tailoring atlas.
const leather = [274, 894, 211, 110]
const mould = [347, 940, 79, 44]
const piping = [298, 750, 131, 35]
const sole = [815, 955, 145, 40]
const { PI, sin, cos } = Math
const bevel = (x) => Math.sign(x) * Math.abs(x) ** 0.69

// Loft curved sections into one indexed mesh per moving part. Each row is
// [height, depth, half-width, half-thickness, occlusion, pitch about X].
function piece(build) {
  const p = [],
    uv = [],
    colour = [],
    index = [],
    seams = []
  build((atlas, x, rows, n = 12) => {
    const [u, v, w, h] = atlas
    const stride = n + 1
    function ring([y, z, a, b, shade, angle = 0], j, cap = false) {
      const start = p.length / 3
      if (!cap) seams.push([start, start + n])
      for (let i = 0; i < (cap ? n : stride); i++) {
        const t = ((i + 0.5) * 2 * PI) / n - PI
        const r = b * bevel(cos(t))
        p.push(x + a * bevel(sin(t)), y - sin(angle) * r, z + cos(angle) * r)
        // End faces get their own planar UVs and a sharp edge. A collapsed
        // UV fan would lose the leather normal across the entire sole.
        const s = cap ? 0.5 + 0.48 * sin(t) : i / n
        const f = cap ? 0.5 + 0.48 * cos(t) : j / (rows.length - 1)
        uv.push((u + w * s) / 1024, 1 - (v + h * f) / 1024)
        colour.push(shade, 0, 0) // Occlusion only. The suit reserves G/B for side wear.
        const k = start + i
        if (!cap && j && i) index.push(k - stride - 1, k - stride, k, k, k - 1, k - stride - 1)
      }
      return start
    }
    rows.forEach((row, j) => ring(row, j))
    const first = ring(rows[0], 0, true)
    const last = ring(rows.at(-1), 0, true)
    for (let i = 1; i < n - 1; i++) index.push(first, first + i + 1, first + i, last, last + i, last + i + 1)
  })
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(p, 3))
  g.setAttribute('color', new T.Float32BufferAttribute(colour, 3))
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  g.setIndex(index)
  g.computeVertexNormals()
  const normal = g.attributes.normal,
    axis = new T.Vector3(),
    opposite = new T.Vector3()
  for (const [first, last] of seams) {
    axis.fromBufferAttribute(normal, first).add(opposite.fromBufferAttribute(normal, last)).normalize()
    normal.setXYZ(first, axis.x, axis.y, axis.z)
    normal.setXYZ(last, axis.x, axis.y, axis.z)
  }
  return g.scale(0.001, 0.001, 0.001)
}

function mount(parent, material, d, geometry) {
  const mesh = new T.Mesh(geometry, material)
  mesh.scale.x = d
  mesh.castShadow = mesh.receiveShadow = true
  parent.add(mesh)
  return mesh
}

function handShape(point) {
  return piece((cut) => {
    // The back of the hand bridges the grip. Leave space below it for
    // the bar, with the thumb closing behind and fingers wrapping in front.
    cut(leather, 0, [
      [-24, 41, 29, 11, 0.46],
      [-7, 40, 44, 21, 0.73],
      [18, 32, 49, 33, 0.82],
      [32, 12, 50, 40, 0.87],
      [45, 7, 48, 33, 1],
      [52, 1, 39, 19, 0.83],
    ])
    cut(
      leather,
      -45,
      [
        [-31, -10, 8, 8, 0.5, 1.4],
        [-29, 9, 13, 13, 0.78, 1.24],
        [-17, 29, 15, 15, 0.86, 0.61],
        [3, 38, 16, 16, 0.94, 0.24],
        [22, 34, 12, 16, 0.69, -0.4],
      ],
      8,
    )
    for (let i = 0; i < 4; i++) {
      const x = i * 25 - 37.5
      const w = i === 3 ? 11 : 12.5
      const straight = point && !i
      const rows = straight
        ? [
            [27, -113, 7, 7, 0.7, PI / 2],
            [28, -107, 11, 11, 0.9, PI / 2],
            [30, -77, 12, 12, 0.84, PI / 2],
            [32, -70, 12, 11, 0.56, PI / 2],
            [34, -42, 13, 13, 1, PI / 2],
          ]
        : [-1.85, -1.52, -0.93, -0.43, 0, 0.5, 0.91].map((a, k) => [
            36 * sin(a),
            -36 * cos(a),
            k ? w : 8,
            k ? 13 : 8,
            [0.48, 0.72, 0.76, 0.55, 0.91, 0.71, 0.97][k],
            a,
          ])
      rows.push([35, -19, w, 15, 0.9, 1.21], [39, 0, w, 14, 1, PI / 2], [35, 16, w - 2, 12, 0.71, 1.87])
      cut(mould, x, rows, 8)
    }
    cut(
      piping,
      0,
      [
        [42, 6, 45, 6, 0.59],
        [52, 5, 43, 5, 0.95],
        [54, 4, 39, 4, 0.8],
      ],
      10,
    )
  })
}

let fist, pointing, shoe, slider
export function gauntlet(parent, material, d) {
  const mesh = mount(parent, material, d, (fist ??= handShape(false)))
  return (hand, wrist, point, swing) => {
    mesh.position.copy(hand)
    mesh.geometry = point > 0.74 ? (pointing ??= handShape(true)) : fist
    const yaw = T.MathUtils.lerp(0.29, PI / 2, T.MathUtils.smoothstep(point, 0.21, 0.74))
    const aim = swing ? swing.drive*.98 + swing.catchGrip*.8 : 0
    const flex = swing ? .35*swing.twist - .27*swing.counter : 0
    mesh.rotation.set(wrist * (1 - point) + flex, -d * (yaw + aim), d * flex, 'YXZ')
  }
}

function bootShape(cut) {
  // Keep the rolling toe, heel and tread inside the support envelope in gait.js.
  cut(
    [772, 1017, 246, -136],
    0,
    [
      [-91, -67, 59, 146, 0.48],
      [-87, -67, 66, 153, 0.67],
      [-74, -67, 68, 156, 0.79],
      [-69, -67, 69, 156, 0.89],
      [-66, -67, 67, 154, 0.44],
      [-60, -67, 67, 154, 0.74],
      [-43, -66, 67, 154, 0.92],
      [-30, -63, 65, 150, 0.98],
      [-17, -49, 62, 131, 0.93],
      [5, -20, 59, 97, 0.78],
      [25, -4, 61, 77, 0.92],
      [41, -3, 62, 73, 0.84],
      [48, -3, 58, 70, 0.61],
      [56, -4, 61, 72, 0.93],
      [72, -4, 59, 68, 0.84],
      [83, -3, 51, 63, 0.54],
    ],
    20,
  )
  for (const [z, w] of [
    [-188, 39],
    [-160, 51],
    [-132, 57],
    [-104, 58],
    [-76, 56],
    [2, 51],
    [30, 48],
    [57, 38],
  ]) {
    cut(
      sole,
      0,
      [
        [-95, z, w, 10, 0.88],
        [-92, z, w + 2, 12, 0.74],
        [-88, z, w, 12, 0.44],
      ],
      8,
    )
  }
  // Outer toe scraper and wraparound heel counter with a raised welt.
  cut(
    mould,
    59,
    [
      [-70, -154, 4, 37, 0.57],
      [-64, -154, 11, 43, 0.8],
      [-50, -154, 11, 37, 1.45],
      [-42, -151, 6, 30, 0.71],
    ],
    10,
  )
  cut(mould, 0, [
    [-67, 51, 41, 25, 0.47],
    [-56, 54, 53, 37, 0.74],
    [-34, 58, 52, 33, 1],
    [-8, 55, 40, 30, 0.83],
  ])
  cut(piping, 0, [
    [-53, 55, 52, 34, 0.68],
    [-48, 55, 52, 36, 0.95],
    [-43, 56, 51, 34, 0.79],
  ])
}

function sliderShape(cut) {
  // Curved mounting flange, coloured gasket, replaceable abrasion block.
  const face = PI / 2
  cut(leather, 0, [
    [0, -36, 53, 62, 0.4, face],
    [0, -15, 65, 72, 0.8, face],
    [0, 8, 59, 68, 0.63, face],
  ])
  cut(piping, 0, [
    [0, 6, 58, 65, 0.53, face],
    [0, 10, 57, 64, 0.98, face],
    [0, 15, 52, 61, 0.74, face],
  ])
  cut(mould, 0, [
    [0, 12, 51, 59, 0.48, face],
    [0, 24, 50, 58, 0.82, face],
    [0, 33, 42, 48, 1.15, face],
    [0, 35, 36, 41, 0.92, face],
  ])
}

export function footwear(parent, material, d) {
  return {
    boot: mount(parent, material, d, (shoe ??= piece(bootShape))),
    pad: mount(parent, material, d, (slider ??= piece(sliderShape))),
  }
}
