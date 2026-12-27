import * as T from '/three.module.min.js'

const { cos, sin, PI } = Math
const turn = PI * 2
const ivory = 0xfff4d9,
  stone = 0xe8ccaa,
  trim = 0xf7e4c1,
  ink = 0x254658,
  teak = 0xad6440,
  gold = 0xf3b23f
const leaf = [0x428754, 0x6eae4c, 0x96bf4f, 0x659f3f, 0x3a9661, 0x96b74a]
const coral = 0xe75b48,
  mint = 0x259f91,
  blue = 0x509cb0
const flowers = [0xff6a68, 0xffb62a, 0xfff4dc, 0xf895b0, 0xe65050]

function texture(paint, w = 256, h = w) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  paint(c.getContext('2d'), w, h)
  const map = new T.CanvasTexture(c)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 4
  return map
}

// Collect static props by geometry. A whole row of shutters or a flower bed costs
// just one instanced draw per shape, including the shadow pass.
export function buildWorld(scene) {
  let seed = 127
  function rand() {
    seed = Math.imul(48271, seed) >>> 0
    return seed / 4294967296
  }
  const pick = (arr) => arr[Math.floor(rand() * arr.length)]
  const buckets = new Map()
  // Keep a prop together when it is between the camera and a followed resident.
  const blockers = []
  let group
  function prop(x, z, r, h, build) {
    const previous = group
    group = { x, z, r, h, hidden: false, parts: [], signs: [] }
    blockers.push(group)
    build()
    group = previous
  }
  const mat = new T.MeshStandardMaterial({ roughness: 0.91 })
  const cube = new T.BoxGeometry(),
    cyl = new T.CylinderGeometry(1, 1, 1, 14)
  const disc = new T.CylinderGeometry(1, 1, 1, 48)
  const bush = new T.DodecahedronGeometry(1, 0),
    foliage = new T.IcosahedronGeometry(1, 1)
  const round = new T.SphereGeometry(1, 12, 8)
  const cone = new T.ConeGeometry(1, 1, 12),
    pot = new T.CylinderGeometry(1, 0.68, 1, 10)
  const sphere = new T.IcosahedronGeometry(1)
  const pose = new T.Object3D()
  let base = new T.Matrix4()
  const local = (x, y, z, r, build) => {
    const last = base
    base = base.clone().multiply(new T.Matrix4().makeRotationY(r).setPosition(x, y, z))
    build()
    base = last
  }
  function shape(g, c, x, y, z, w, h, d, r = 0, rx = 0, rz = 0) {
    pose.position.set(x, y, z)
    pose.rotation.set(rx, r, rz, 'YXZ')
    pose.scale.set(w, h, d)
    pose.updateMatrix()
    if (!buckets.has(g)) buckets.set(g, [])
    buckets.get(g).push([new T.Matrix4().multiplyMatrices(base, pose.matrix), c, group])
  }
  const box = (...args) => shape(cube, ...args)
  const pole = (c, x, y, z, r, h) => shape(cyl, c, x, y, z, r, h, r)
  const ball = (c, x, y, z, r, h = r, d = r) => shape(round, c, x, y, z, r, h, d)
  const disk = (c, x, y, z, r, h) => shape(disc, c, x, y, z, r, h, r)
  const rod = (c, a, b, width) => {
    const u = new T.Vector3(...a),
      v = new T.Vector3(...b)
    const l = u.distanceTo(v),
      p = u.clone().lerp(v, 0.5)
    const angles = new T.Euler().setFromQuaternion(
      new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), v.sub(u).normalize()),
      'YXZ',
    )
    shape(cyl, c, p.x, p.y, p.z, width, l, width, angles.y, angles.x, angles.z)
  }
  const radial = texture((c) => {
    const g = c.createRadialGradient(128, 128, 0, 128, 128, 128)
    g.addColorStop(0, '#42262395')
    g.addColorStop(0.6, '#4a302355')
    g.addColorStop(1, '#52220600')
    c.fillStyle = g
    c.fillRect(0, 0, 256, 256)
  })
  const shadeMat = new T.MeshBasicMaterial({ map: radial, transparent: true, depthWrite: false })
  const shadePlane = new T.PlaneGeometry()
  function shade(x, z, w, d, y = 0.027) {
    shape(shadePlane, 0xffffff, x, y, z, w, d, 1, 0, -PI / 2)
  }
  function sign(text, c, x, y, z, w, h) {
    const map = texture(
      (ctx, W, H) => {
        ctx.fillStyle = '#' + c.toString(16).padStart(6, '0')
        ctx.fillRect(0, 0, W, H)
        ctx.strokeStyle = '#fff2ca'
        ctx.lineWidth = 4
        ctx.strokeRect(8, 8, W - 16, H - 16)
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.font = 'bold 72px Georgia, "PingFang SC", sans-serif'
        ctx.fillStyle = '#fff4d3'
        ctx.fillText(text, W / 2, H * 0.52, W - 55)
      },
      512,
      128,
    )
    const mesh = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshStandardMaterial({ map }))
    mesh.position.set(x, y, z)
    mesh.applyMatrix4(base)
    group?.signs.push(mesh)
    scene.add(mesh)
  }
  function hedge(x, z, w, d, h = 0.6) {
    shade(x, z, w + 1, d + 1)
    box(0x468354, x, h * 0.43, z, w, h * 0.8, d)
    const count = Math.ceil(w * d * 3)
    for (let i = 0; i < count; i++) {
      const px = x + (rand() - 0.5) * w,
        pz = z + (rand() - 0.5) * d
      shape(foliage, pick(leaf), px, h * 0.78, pz, 0.46, h * (0.41 + 0.2 * rand()), 0.46, rand())
      if (i % 2 === 0) bouquet(px, h * 1.19, pz, pick(flowers), 0.65)
    }
  }
  function bouquet(x, y, z, c, k = 1) {
    for (let i = 0; i < 5; i++) {
      const r = rand() * 0.21 * k,
        a = turn * rand()
      shape(sphere, c, x + cos(a) * r, y + rand() * 0.14 * k, z + sin(a) * r, 0.105 * k, 0.11 * k, 0.11 * k)
    }
  }
  function planter(x, z, y = 0, k = 1) {
    shape(pot, 0xcf7243, x, y + 0.28 * k, z, 0.39 * k, 0.56 * k, 0.39 * k)
    pole(0xf49260, x, y + 0.52 * k, z, 0.43 * k, 0.12 * k)
    shape(bush, pick(leaf), x, y + 0.72 * k, z, 0.46 * k, 0.41 * k, 0.46 * k)
    bouquet(x, y + 1.03 * k, z, pick(flowers), 1.2 * k)
    bouquet(x + 0.17 * k, y + 0.87 * k, z + 0.26 * k, ivory, 0.68 * k)
    if (!y) shade(x, z, k * 1.55, k * 1.55)
  }
  function tree(x, z, k = 1, style = 'oak', y = 0) {
    prop(x, z, (style === 'cypress' ? 0.74 : 1.8) * k, 5.4 * k, () => {
      shade(x, z, 4 * k, 3.8 * k, y + 0.035)
      pole(0x926044, x, y + 1.45 * k, z, 0.17 * k, k * 2.9)
      if (style === 'cypress') {
        for (let j = 0; j < 3; j++)
          shape(
            foliage,
            [0x317557, 0x48904c, 0x66a343][j],
            x + 0.05 * j,
            y + (2.3 + j * 0.95) * k,
            z,
            (0.84 - j * 0.16) * k,
            1.83 * k,
            (0.83 - j * 0.15) * k,
          )
        return
      }
      const pal =
        style === 'pink'
          ? [0xff8ca5, 0xffaec1, 0xfa7193, 0xffc1ca]
          : style === 'gold'
            ? [0xe5ac36, 0xe78928, 0xffcb69]
            : leaf
      for (let j = 0; j < 9; j++) {
        const a = j * 2.4,
          r = j < 5 ? k * 0.95 : k * 0.5
        const px = x + Math.sin(a) * r,
          pz = z + cos(a) * r,
          py = y + k * (2.5 + j * 0.19)
        if (j < 5) rod(0x965938, [x, y + 1.58 * k, z], [px, py, pz], 0.093 * k)
        shape(foliage, pick(pal), px, py, pz, k * (1 + rand() * 0.25), 1.24 * k, k * 1.04, a)
        shape(bush, pick(pal), px + 0.42 * k, py + 0.62 * k, pz + 0.28 * k, 0.7 * k, 0.78 * k, 0.7 * k, a)
        for (let i = 0; i < 16; i++) {
          const f = i * 2.4,
            l = sin(i * 5.31),
            radius = Math.sqrt(1 - l * l)
          const tint =
            style === 'pink'
              ? [0xfabba6, 0xffe5d5, 0xffb7bc]
              : style === 'gold'
                ? pal
                : [0xb4cb53, 0x8bc75a, 0x66ad43]
          shape(
            bush,
            pick(tint),
            px + sin(f) * radius * 1.11 * k,
            py + l * 1.22 * k,
            pz + cos(f) * radius * 1.06 * k,
            0.205 * k,
            0.145 * k,
            0.21 * k,
            f,
            l,
          )
        }
      }
    })
  }
  function wallWindow(x, y, z, w, h, c, shutters) {
    box(trim, x, y, z, w + 0.26, h + 0.29, 0.13)
    box(0x386275, x, y, z + 0.09, w, h, 0.12)
    box(0x80b5bf, x, y + 0.08 * h, z + 0.159, w - 0.14, h * 0.76, 0.022)
    box(0xa5d5d0, x, y + 0.24 * h, z + 0.183, w - 0.12, h * 0.2, 0.012)
    box(ivory, x, y, z + 0.21, 0.075, h, 0.08)
    box(ivory, x, y + 0.145 * h, z + 0.21, w, 0.08, 0.08)
    box(ivory, x, y - h * 0.5 - 0.07, z + 0.07, w + 0.48, 0.15, 0.47)
    if (shutters) {
      for (const u of [-1, 1]) {
        const dx = x + u * (w * 0.5 + 0.3)
        box(c, dx, y, z + 0.015, 0.39, h, 0.15)
        for (let i = -3; i <= 3; i++) box(c, dx, y + i * h * 0.126, z + 0.109, 0.35, 0.045, 0.11)
      }
      box(teak, x, y - h * 0.48, z + 0.29, w, 0.26, 0.27)
      for (let j = 0; j < 5; j++) {
        const px = x + (j - 2) * w * 0.212
        shape(bush, 0x5e9944, px, y - h * 0.38, z + 0.36, 0.2, 0.18, 0.26)
        bouquet(px, y - h * 0.31, z + 0.42, pick([coral, 0xff709b, ivory]), 0.56)
      }
    }
  }
  function roof(w, h, d, c) {
    const rise = 1.55,
      angle = Math.atan2(rise, d * 0.5 + 0.42)
    const half = Math.hypot(rise, d * 0.5 + 0.42)
    for (const s of [-1, 1]) {
      const z = s * (d / 4 + 0.2)
      box(ivory, 0, h + rise / 2 - 0.14, z, w + 1, 0.23, half + 0.14, 0, s * angle)
      box(c, 0, h + rise / 2 + 0.025, z, w + 0.91, 0.19, half + 0.12, 0, s * angle)
      for (let i = 0; i <= w * 3 + 1; i++)
        box(c, (i - (w * 3 + 1) * 0.5) * 0.333, h + rise / 2 + 0.138, z, 0.103, 0.095, half + 0.08, 0, s * angle)
      for (let j = 1; j <= 6; j++)
        box(
          c,
          0,
          h + rise * (1 - j / 7) + 0.13,
          (s * (d * 0.5 + 0.35) * j) / 7,
          w + 0.95,
          0.055,
          0.12,
          0,
          s * angle,
        )
    }
    box(c, 0, h + rise + 0.18, 0, w + 1.06, 0.29, 0.37)
    box(trim, w * 0.29, h + 1.3, -0.85, 0.66, 2, 0.85)
    box(c, w * 0.29, h + 2.32, -0.85, 0.84, 0.26, 0.97)
  }
  function house(x, z, r, w, d, h, wall, color, tile, label = '', stripes = color) {
    prop(x, z, w * 0.58, h + 2, () =>
      local(x, 0, z, r, () => {
        const front = d * 0.5
        shade(0, 0, w + 3, d + 3)
        box(wall, 0, h * 0.5, 0, w, h, d)
        box(stone, 0, 0.24, 0, w + 0.18, 0.48, d + 0.2)
        for (const y of [h - 0.16, 3.5]) box(trim, 0, y, 0, w + 0.42, 0.21, d + 0.41)
        for (const u of [-1, 1])
          for (const s of [-1, 1]) box(trim, u * (w / 2 - 0.13), h / 2, s * front, 0.35, h, 0.29)
        for (let i = -1; i <= 1; i++) wallWindow(i * w * 0.306, h - 1.19, front, 1.13, 1.68, color, true)
        for (const u of [-1, 1])
          local(u * w * 0.5, 0, 0, (u * PI) / 2, () => {
            for (const s of [-1, 1])
              for (const y of [1.71, h - 1.58]) wallWindow(s * d * 0.24, y, 0, 1.14, 1.65, color, true)
          })
        box(color, 0, 1.48, front + 0.1, 1.58, 2.95, 0.28)
        wallWindow(0, 1.93, front + 0.22, 1.15, 1.58, color, false)
        ball(gold, 0.55, 0.87, front + 0.34, 0.087)
        box(ivory, 0, 0.085, front + 0.4, 2.08, 0.17, 0.91)
        for (const s of [-1, 1]) {
          wallWindow(s * w * 0.305, 1.68, front, w * 0.304, 2.27, color, false)
          planter(s * (w * 0.5 - 0.3), front + 0.67)
        }
        if (label) {
          box(color, 0, 3.85, front + 0.115, 3.58, 0.74, 0.19)
          sign(label, color, 0, 3.86, front + 0.225, 3.56, 0.73)
          for (let i = 0; i < 17; i++) {
            const q = ((i - 8) * w) / 17,
              c = i % 2 ? ivory : stripes
            box(c, q, 2.97, front + 0.76, w / 17 + 0.008, 0.115, 1.71, 0, 0.35)
            box(c, q, 2.545, front + 1.53, w / 17 + 0.005, 0.29, 0.085)
            ball(c, q, 2.42, front + 1.53, w / 34, 0.107, 0.052)
          }
          for (const side of [-1, 1]) {
            for (let i = 0; i < 48; i++) {
              const x = side * (w / 2 - rand() ** 2 * 1.9),
                y = h - (i / 48) ** 1.6 * (2.9 - (w / 2 - Math.abs(x)))
              shape(bush, pick(leaf), x, y, front + 0.315, 0.234, 0.21, 0.225, rand())
              if (i % 3 === 1) bouquet(x, y + 0.08, front + 0.51, side === 1 ? 0xfe6082 : 0xffefb4, 0.53)
            }
          }
        }
        roof(w, h, d, tile)
      }),
    )
  }
  // Pale limestone, with a glazed blue compass in the center of the square.
  const paving = texture((c, w) => {
    c.fillStyle = '#c9b699'
    c.fillRect(0, 0, w, w)
    for (let j = 0; j < 10; j++)
      for (let i = -1; i < 6; i++) {
        const x = i * 100 + (j % 2) * 50,
          y = j * 50
        c.fillStyle = pick(['#ecd9b9', '#f1dfc5', '#ecdbbf', '#f2dfc2', '#e6d1ae', '#ebdabb'])
        c.beginPath()
        c.roundRect(x + 1, y + 1, 98, 48, 4)
        c.fill()
      }
    for (let i = 0; i < 3500; i++) {
      c.fillStyle = '#9c6a3a0c'
      c.fillRect(rand() * w, rand() * w, 2, 2)
    }
  }, 500)
  paving.wrapS = paving.wrapT = T.RepeatWrapping
  paving.repeat.set(6, 6)
  const floor = new T.Mesh(new T.PlaneGeometry(40, 40), new T.MeshStandardMaterial({ map: paving }))
  floor.rotation.x = -PI / 2
  floor.position.set(-8.6, 0, -10.2)
  floor.receiveShadow = true
  scene.add(floor)
  box(0xac8971, -8.6, -0.91, -10.2, 40, 1.79, 40)
  for (let i = -15; i < 10; i++) {
    box(trim, 11.37, 0.018, i + 0.3, 0.38, 0.2, 0.968)
    box(trim, i + 0.25, 0.018, 9.72, 0.964, 0.2, 0.39)
  }
  for (const [r, y, c] of [
    [5, 0.004, stone],
    [4.7, 0.006, ivory],
    [4.52, 0.008, 0xe8c399],
    [4.36, 0.01, 0xf4d9ac],
    [3.2, 0.012, 0xdfb386],
    [3, 0.014, 0xf7e3c3],
    [2.39, 0.016, 0x75b3b5],
    [2.22, 0.018, ivory],
  ])
    disk(c, 0, y - 0.03, 0, r, 0.06)
  for (let i = 0; i < 48; i++) {
    const a = (i * PI) / 24
    box(i % 2 ? 0x61a7a9 : ivory, 4.61 * sin(a), 0.019, 4.61 * cos(a), 0.5, 0.012, 0.168, a)
    if (i % 3 === 0) box(0xe6b071, 3.48 * sin(a), 0.021, 3.48 * cos(a), 0.25, 0.01, 0.25, a + 0.785)
  }
  // The terraced shopping street wraps the sheltered side of the port.
  house(-13.5, -1.3, 1.27, 8, 5.6, 6.48, 0xffce88, 0x227673, 0xc85438, 'CAFÉ', 0xd75239)
  house(-6.8, -10.7, 0.11, 7.72, 5.8, 6.23, 0xf69576, 0x307079, 0xa34235, 'ATELIER', 0x3a9594)
  house(2.25, -11.3, -0.08, 8.38, 6.18, 6.66, 0xffdfb2, 0x448775, 0x599a91, 'FLORA', 0xec9873)
  house(-13.7, 8.9, 1.83, 8, 5.7, 5.82, 0x92d4be, 0x527b8c, 0xc96245)
  for (let j = -3; j <= 1; j++)
    house(
      j * 8,
      -21 + rand(),
      0.11,
      7.4,
      6,
      6 + rand() * 3,
      pick([0xf3c781, 0xfb977e, ivory]),
      mint,
      pick([0x9c5739, 0xba4d39, 0x437580]),
    )
  for (let i = 0; i < 23; i++)
    tree(rand() * 32 - 20, -17 + rand() * 3, 1 + rand() * 0.8, i % 2 ? 'cypress' : 'oak')
  tree(-10, -6.48, 0.97, 'cypress')
  tree(-2.2, -7.52, 0.99, 'pink')
  tree(6.1, -7.4, 1.03, 'cypress')
  tree(-9.18, 5.64, 0.83)
  tree(-6, 7.77, 1.17, 'pink')
  tree(-2.8, 8.4, 0.92)
  tree(5.2, -4.57, 0.72, 'gold')
  for (const [x, z, w, d, h] of [
    [-6, 7, 6, 3.5, 0.63],
    [-8, 4.2, 3, 1.2, 0.67],
    [1, -7.7, 4.9, 0.88, 0.73],
    [5, -5.5, 1.37, 2.14, 0.72],
    [-1.7, -7, 1.65, 1.7, 0.61],
    [2.7, 8.52, 3.66, 1.04, 0.6],
  ])
    hedge(x, z, w, d, h)
  for (const [x, z] of [
    [-8.8, -3.24],
    [-7.7, -4.86],
    [0.07, -6.39],
    [5.69, -3.66],
    [10.32, 2],
    [4.27, 7.92],
    [-2.96, 6.43],
  ])
    planter(x, z)

  function bench(x, z, r) {
    local(x, 0, z, r, () => {
      shade(0, 0, 3.4, 1.7)
      for (let j = -1; j <= 1; j++) {
        box(0xc67c49, 0, 0.54, j * 0.21, 2.35, 0.107, 0.19)
        if (j !== -1) box(0xbb6838, 0, 0.9 + j * 0.24, -0.293, 2.35, 0.185, 0.108)
      }
      for (const s of [-1, 1]) {
        box(ink, s * 0.89, 0.609, -0.285, 0.1, 1.19, 0.124)
        box(ink, s * 0.89, 0.246, 0.21, 0.1, 0.48, 0.13)
        box(ink, s * 0.89, 0.44, 0, 0.13, 0.118, 0.68)
      }
    })
  }
  bench(-5.2, 4.58, PI + 0.21)
  bench(0.88, 8.18, PI)
  bench(10.8, -3.9, -PI / 2)
  function lamp(x, z) {
    prop(x, z, 0.32, 3.87, () => {
      shade(x, z, 1.07, 1.07)
      pole(ink, x, 1.46, z, 0.063, 2.92)
      pole(ink, x, 0.29, z, 0.159, 0.58)
      for (const y of [0.52, 0.65, 2.6, 2.86]) pole(gold, x, y, z, 0.113, 0.085)
      pole(ink, x, 2.89, z, 0.225, 0.094)
      shape(pot, 0xffe49e, x, 3.18, z, 0.32, 0.54, 0.32)
      for (const s of [-1, 1])
        for (const v of [-1, 1])
          rod(ink, [x + s * 0.146, 2.91, z + 0.146 * v], [x + s * 0.221, 3.44, z + 0.22 * v], 0.023)
      shape(cone, ink, x, 3.58, z, 0.432, 0.33, 0.432)
      ball(gold, x, 3.77, z, 0.081)
    })
  }
  for (const [x, z] of [
    [-6.75, 3.71],
    [-7.7, -4.12],
    [0.14, -7.06],
    [10.68, 2.89],
    [6.1, -5.41],
    [-1.8, 8.96],
  ])
    lamp(x, z)
  // Hand-painted chalkboard and planter by the café entrance.
  local(-8.97, 0, 0.29, 1.01, () => {
    box(teak, 0, 0.75, 0, 0.96, 1.27, 0.12)
    box(0x285052, 0, 0.76, 0.074, 0.871, 1.144, 0.052)
    sign('CAFÉ', 0x285052, 0, 1.06, 0.106, 0.77, 0.223)
    for (let j = 0; j < 4; j++) box(ivory, -0.05, 0.81 - j * 0.132, 0.11, 0.51 - 0.065 * (j % 3), 0.021, 0.018)
    for (const u of [-1, 1]) box(teak, u * 0.47, 0.65, -0.24, 0.068, 1.41, 0.074, 0, 0.32)
  })
  // A string of little pennants on the quay.
  for (const x of [7.55, 11.1]) pole(teak, x, 2.025, -4.65, 0.047, 4.05)
  for (let j = 0; j < 10; j++) {
    const x = 7.55 + 0.355 * j,
      y = 4.06 - 0.49 * sin(j * PI * 0.1)
    rod(teak, [x, y, -4.65], [x + 0.355, 4.06 - 0.49 * sin((j + 1) * PI * 0.1), -4.65], 0.017)
    shape(
      cone,
      [0xf6715b, ivory, mint, gold][j % 4],
      x + 0.18,
      y - 0.22 - 0.07 * cos(j * PI * 0.1),
      -4.65,
      0.157,
      0.406,
      0.041,
      0,
      PI,
    )
  }
  function parasol(x, z, k, c) {
    prop(x, z, 1.6 * k, 3.25 * k, () => {
      shade(x, z, 3.4 * k, 3.35 * k)
      pole(teak, x, 1.5 * k, z, 0.055 * k, 3 * k)
      pole(ink, x, 0.11, z, 0.29 * k, 0.22)
      for (let j = 0; j < 12; j++) {
        const a = (j * PI) / 6,
          color = j % 2 ? c : ivory
        const b = new T.CylinderGeometry(0.037 * k, 1.61 * k, 0.67 * k, 3, 1, false, 0, PI / 6)
        shape(b, color, x, 2.78 * k, z, 1, 1, 1, a)
        const t = a + PI / 12
        ball(color, x + sin(t) * 1.55 * k, 2.439 * k, z + cos(t) * 1.55 * k, 0.277 * k, 0.12 * k, 0.232 * k)
      }
      ball(gold, x, 3.15 * k, z, 0.102)
    })
  }
  function table(x, z) {
    pole(ink, x, 0.44, z, 0.075, 0.81)
    pole(ink, x, 0.039, z, 0.42, 0.077)
    disk(ivory, x, 0.85, z, 0.689, 0.112)
    pole(mint, x, 0.99, z, 0.091, 0.178)
    bouquet(x, 1.125, z, coral, 0.39)
    for (const s of [-1, 1]) {
      disk(0xd67b42, x + s, 0.489, z, 0.35, 0.123)
      pole(ink, x + s, 0.24, z, 0.069, 0.482)
      box(0xb56933, x + s * 1.27, 0.794, z, 0.092, 0.55, 0.62)
      pole(ivory, x + s * 0.4, 1.02, z, 0.098, 0.172)
      pole(0x7d4121, x + s * 0.4, 1.109, z, 0.079, 0.007)
    }
  }
  table(-8.23, -2.65)
  parasol(-9.01, -2.71, 1.05, coral)
  table(-7.55, 2.61)
  parasol(-8.71, 2.55, 0.87, coral)
  parasol(9.86, 5.5, 1.04, mint)
  prop(9.38, 5.28, 1.29, 1.61, () =>
    local(9.38, 0, 5.28, -1.41, () => {
      box(teak, 0, 0.59, 0, 2.57, 1.1, 1.07)
      for (let i = 0; i < 7; i++) box(0xe59f55, 0.36 * (i - 3), 0.59, 0.562, 0.325, 0.98, 0.06)
      box(trim, 0, 1.14, 0, 2.78, 0.115, 1.25)
      for (let i = -1; i <= 1; i++)
        for (let j = -1; j <= 1; j++)
          for (let k = -1; k <= 1; k++)
            ball([coral, 0xa4bf42, gold][i + 1], i * 0.81 + j * 0.25, 1.29 + rand() * 0.13, k * 0.271, 0.165)
    }),
  )
  // Fountain, four streams and a reflecting pool.
  shade(0, 0, 5.5, 5.5, 0.034)
  for (const [c, r, h, y] of [
    [stone, 1.98, 0.179, 0.097],
    [ivory, 1.88, 0.22, 0.21],
    [stone, 1.79, 0.315, 0.4],
    [ivory, 1.886, 0.152, 0.595],
    [0x53ccd3, 1.71, 0.03, 0.68],
    [0x26848e, 0.55, 0.19, 0.784],
    [ivory, 0.39, 0.89, 1.14],
    [gold, 0.47, 0.105, 1.41],
    [ivory, 0.758, 0.149, 1.64],
    [0x59d6e0, 0.649, 0.061, 1.721],
    [trim, 0.15, 0.38, 1.916],
  ])
    disk(c, 0, y, 0, r, h)
  shape(pot, trim, 0, 1.531, 0, 0.665, 0.245, 0.665)
  ball(gold, 0, 2.127, 0, 0.21)
  const river = new T.MeshPhysicalMaterial({ color: 0xbefaff, roughness: 0.2, transparent: true, opacity: 0.82 })
  const spray = new T.Group()
  for (let j = 0; j < 8; j++) {
    const x = sin((j * PI) / 4),
      z = cos((j * PI) / 4)
    const curve = new T.QuadraticBezierCurve3(
      new T.Vector3(0.6 * x, 1.72, 0.6 * z),
      new T.Vector3(1.23 * x, 1.9, 1.23 * z),
      new T.Vector3(1.45 * x, 0.66, 1.45 * z),
    )
    spray.add(new T.Mesh(new T.TubeGeometry(curve, 14, 0.043, 5, false), river))
    for (let i = 0; i < 5; i++)
      ball(
        0xcafcff,
        x * 1.45 + rand() * 0.24 - 0.12,
        0.704 + rand() * 0.09,
        z * 1.45 + rand() * 0.24 - 0.12,
        0.065,
      )
  }
  scene.add(spray)
  // Timber jetty, mooring posts, a painted sailing boat, and a lighthouse.
  for (let i = 0; i < 17; i++)
    box(i % 3 === 0 ? 0xcb8c57 : 0xd49c68, 11.55 + i * 0.457, 0, -0.79, 0.439, 0.236, 3.17)
  for (const x of [12, 14, 16, 18.5])
    for (const z of [-2.23, 0.61]) {
      pole(teak, x, -0.486, z, 0.157, 2.33)
      pole(ivory, x, 0.54, z, 0.177, 0.163)
    }
  for (let i = -17; i <= 9; i++)
    if (i < -3 || i > 1) {
      pole(0x338883, 11.22, 0.485, i, 0.055, 0.979)
      ball(gold, 11.22, 0.993, i, 0.079)
      if (i !== -4) for (const y of [0.36, 0.89]) box(0x307a7b, 11.22, y, i + 0.5, 0.062, 0.08, 1.02)
    }
  function yacht(x, z, r, c, k) {
    prop(x, z, 1.86 * k, 4.57 * k, () =>
      local(x, -0.59, z, r, () => {
        ball(c, 0, 0.137, 0, 1.07 * k, 0.52 * k, 2.64 * k)
        ball(ivory, 0, 0.32, 0, 1.1 * k, 0.48 * k, 2.7 * k)
        ball(0xd49864, 0, 0.651 * k, 0, 0.793 * k, 0.15 * k, 2.19 * k)
        pole(teak, 0, 2.61 * k, 0, 0.05, 4.57 * k)
        for (const s of [-1, 1]) {
          const geo = new T.BufferGeometry()
          const p = [
            0,
            1.1 * k,
            0.12 * s * k,
            0,
            (s === 1 ? 4.45 : 3.91) * k,
            0.12 * s * k,
            0.24 * k,
            1.14 * k,
            s * 1.86 * k,
          ]
          geo.setAttribute(
            'position',
            new T.Float32BufferAttribute([...p, ...p.slice(-3), ...p.slice(3, 6), ...p.slice(0, 3)], 3),
          )
          geo.computeVertexNormals()
          shape(geo, s > 0 ? c : ivory, 0, 0, 0, 1, 1, 1)
        }
      }),
    )
  }
  yacht(15.88, 5.42, -0.53, coral, 1)
  yacht(16.55, -7.56, 0.66, 0x4393bc, 1.16)
  yacht(-2, 16.5, 0.9, mint, 1.3)
  local(9.4, 0, -12.7, 0, () => {
    for (let i = 0; i < 6; i++) pole(i % 2 ? coral : ivory, 0, i * 1.36 + 0.68, 0, 1.58 - 0.09 * i, 1.38)
    for (const [y, r, h, c] of [
      [8.29, 1.65, 0.33, ink],
      [9.14, 0.95, 1.36, 0xffda79],
      [9.85, 1.41, 0.16, ink],
    ])
      pole(c, 0, y, 0, r, h)
    shape(cone, coral, 0, 10.44, 0, 1.37, 1.08, 1.37)
    for (let j = 0; j < 8; j++) pole(ink, sin((j * PI) / 4), 9.11, cos((j * PI) / 4), 0.076, 1.51)
    ball(gold, 0, 11, 0, 0.21)
  })
  for (let i = 0; i < 48; i++) {
    const a = turn * rand(),
      r = rand() * 4.2
    shape(
      foliage,
      pick([0x75ae67, 0xa7c972, 0x769882, 0x41865d]),
      17 + r * cos(a),
      -0.83,
      -18 + r * sin(a),
      2.3,
      1 + rand() * 2.45,
      2.5,
      a,
    )
  }
  for (const [geometry, batch] of buckets) {
    const mesh = new T.InstancedMesh(geometry, geometry === shadePlane ? shadeMat : mat, batch.length)
    batch.forEach(([m, c, owner], i) => {
      mesh.setMatrixAt(i, m)
      mesh.setColorAt(i, new T.Color(c))
      owner?.parts.push({ mesh, i, m })
    })
    mesh.castShadow = mesh.receiveShadow = geometry !== shadePlane
    scene.add(mesh)
  }
  const sea = new T.Mesh(
    new T.PlaneGeometry(300, 300),
    new T.ShaderMaterial({
      uniforms: { clock: { value: 0 }, light: { value: 1 } },
      vertexShader: `varying vec3 p;
      void main(){p=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`,
      fragmentShader: `varying vec3 p;uniform float clock, light;
      void main(){
        vec2 q=p.xz;
        float f=sin(q.y*5.+sin(q.x*1.8+clock)+clock*1.2)+cos(q.x*2.3+q.y*4.-clock)+sin(q.y*7.+sin(clock+q.x*2.));
        float depth=smoothstep(0.,10.,max(q.x-11.4,q.y-9.8)+f*.4);
        vec3 col=mix(vec3(.27,.84,.79),vec3(.04,.61,.78),depth);
        col+=.024*f+.27*smoothstep(2.22,2.62,f);
        gl_FragColor=sRGBTransferEOTF(vec4(col*light,1.));
        #include <colorspace_fragment>
      }`,
    }),
  )
  sea.rotation.x = -PI / 2
  sea.position.y = -0.66
  scene.add(sea)
  const drops = new Float32Array(1600 * 3)
  for (let i = 0; i < drops.length; i++) drops[i] = (rand() - 0.5) * 36
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.BufferAttribute(drops, 3))
  const rain = new T.Points(
    geo,
    new T.PointsMaterial({ color: 0xbaddff, transparent: true, opacity: 0.8, size: 0.074 }),
  )
  scene.add(rain)
  const sun = new T.DirectionalLight(0xfff2d7, 2.3)
  sun.position.set(-10, 21, 9)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  Object.assign(sun.shadow.camera, { top: 23, bottom: -23, left: -23, right: 23, near: 0.3, far: 62 })
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.bias = -0.00031
  sun.shadow.normalBias = 0.029
  const sky = new T.HemisphereLight(0xfff9fa, 0xffebcc, 1.61)
  scene.add(sun, sky)
  scene.background = new T.Color(0xa0dbec)
  scene.fog = new T.FogExp2(0xc1e5ee, 0.006)
  const hidden = new T.Matrix4().makeTranslation(0, -200, 0)
  return (time, minute, wet, follow, angle, pitch) => {
    let changed = false
    for (const item of blockers) {
      const x = item.x - (follow?.x || 0),
        z = item.z - (follow?.z || 0)
      const depth = x * sin(angle) + z * cos(angle)
      const cut =
        !!follow &&
        depth > 0.1 &&
        Math.abs(x * cos(angle) - z * sin(angle)) < item.r + 0.49 &&
        item.h > Math.max(0, depth - item.r * 0.45) * Math.tan(pitch) + 0.28
      if (cut === item.hidden) continue
      item.hidden = cut
      changed = true
      for (const { mesh, i, m } of item.parts) {
        mesh.setMatrixAt(i, cut ? hidden : m)
        mesh.instanceMatrix.needsUpdate = true
      }
      for (const sign of item.signs) sign.visible = !cut
    }
    const daylight = Math.min(1, Math.max(0, (20.5 - (minute % 1440) / 60) * 0.38))
    sea.material.uniforms.clock.value = time
    sea.material.uniforms.light.value = (0.55 + 0.45 * daylight) * (wet ? 0.76 : 1)
    spray.scale.y = 1 + 0.021 * sin(time * 4)
    sun.intensity = (wet ? 0.45 : 2.17) * daylight + 0.16
    sun.color.set(wet ? 0xc1d9ff : daylight < 1 ? 0xffb173 : 0xfff3df)
    sky.color.set(wet ? 0xa4c2e4 : daylight < 1 ? 0xb9c6ff : 0xe2f1ff)
    sky.intensity = 1.18 + 0.68 * daylight
    rain.visible = wet
    if (wet) rain.position.y = 14 - ((time * 12) % 18)
    return changed
  }
}
