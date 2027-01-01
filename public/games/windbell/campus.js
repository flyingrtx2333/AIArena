import * as T from '/three.module.min.js'
import { surfaces } from './materials.js'
import { daylight, bay } from './light.js'
import { glazing } from './glazing.js'
import { campusBuildings } from './campus-buildings.js'
import { forest } from './flora.js'
import { ginkgo } from './ginkgo.js'
import { waterfowl } from './waterfowl.js'
import { bikes } from './bikes.js'
import { bank, bridge, bridges, buildings, trees, lights, racks } from './campus-plan.js'

const pi = Math.PI
function canvasMap(width, height, draw) {
  const c = document.createElement('canvas')
  c.width = width
  c.height = height
  draw(c.getContext('2d'))
  const tex = new T.CanvasTexture(c)
  tex.colorSpace = T.SRGBColorSpace
  tex.anisotropy = 4
  return tex
}

// Merge coplanar rectangles in world-space UVs so stone joints line up across intersections.
function grounds(scene, m) {
  const layers = new Map()
  function paving(mat, x, z, w, d, y, tile) {
    if (!layers.has(mat)) layers.set(mat, { xyz: [], uv: [] })
    const { xyz, uv } = layers.get(mat)
    for (const [i, j] of [
      [-1, -1],
      [-1, 1],
      [1, 1],
      [-1, -1],
      [1, 1],
      [1, -1],
    ]) {
      const a = x + i * w * 0.5,
        b = z + j * d * 0.5
      xyz.push(a, y, b)
      uv.push(a / tile, -b / tile)
    }
  }
  const lawn = m.turf.clone()
  lawn.vertexColors = true
  const geo = new T.PlaneGeometry(900, 900, 340, 340).rotateX(-pi / 2)
  const { position: p, uv } = geo.attributes,
    colors = []
  // Concentrate samples at the waterline. The outer greenbelt only needs a few subdivisions.
  function sample(i, r) {
    return Math.sign(i) * (Math.abs(i) < r ? Math.abs(i) : r + ((Math.abs(i) - r) * (450 - r)) / (170 - r))
  }
  for (let i = 0; i < p.count; i++) {
    const x = sample((i % 341) - 170, 126),
      z = sample(Math.floor(i / 341) - 170, 51)
    const h = bank(x, z),
      k =
        (0.73 + 0.1 * Math.sin(x * 0.43 + z * 0.71) + 0.09 * Math.sin(z * 0.62 - x * 0.13)) *
        T.MathUtils.clamp((h + 2) / 3, 0.24, 1)
    colors.push(k * 0.55, k * 1.05, k * 0.51)
    p.setXYZ(i, x, -0.061 - Math.max(0, 1.1 - h) * 0.82, z)
    uv.setXY(i, x / 4.2, -z / 4.2)
  }
  geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  geo.computeVertexNormals()
  const meadow = new T.Mesh(geo, lawn)
  meadow.receiveShadow = true
  scene.add(meadow)
  const court = (x, z, w, d) => paving(m.court, x, z, w, d, -0.033, 3.85)
  const road = (x, z, w, d) => paving(m.road, x, z, w, d, -0.016, 5.6)
  const white = new T.MeshStandardMaterial({ color: 0xdedac8, roughness: 0.94 })
  const gold = white.clone()
  gold.color.setHex(0xeab444)
  const stripe = (x, z, w, d, c = white) => paving(c, x, z, w, d, 0.004, 1)
  // South quadrangle, library promenade and the two lake crossings.
  court(0, 91, 126, 28)
  court(0, 76, 32, 6)
  court(0, 123, 60, 44)
  court(0, 143, 18, 50)
  court(0, 142, 58, 6)
  court(0, 156, 131, 4)
  court(0, 61, 26, 38)
  court(0, 17, 9, 60)
  court(0, -7, 10, 12)
  court(-8.4, -16, 58, 27)
  court(-33, -10, 9, 60)
  court(-40, 17, 20, 5.4)
  court(26, 0, 10, 5.6)
  court(116, 0, 15, 5.6)
  court(-122, 17, 10, 5.4)
  court(22, -30, 16, 162)
  court(0, -105, 297, 12)
  court(0, 43, 300, 10)
  court(0, -123, 292, 12)
  court(0, -152, 292, 9)
  court(0, -62, 275, 9)
  court(-72, -64, 8, 107)
  court(-108, -82, 59, 9)
  court(53, -77, 43, 11)
  court(134, -9, 28, 11)
  court(55, -39, 54, 3)
  court(-24, -43, 91, 4)
  court(-28, 30, 36, 4)
  court(-61, 54, 24, 5)
  court(88, 76, 5, 71)
  court(94, 86, 41, 5)
  court(-91, 97, 5, 52)
  court(0, -45, 6, 40)
  court(-121, -74, 38, 10)
  court(-44, -66, 46, 6)
  court(-96, 70, 63, 4)
  court(0, -90, 7, 29)
  court(53, -75, 9, 23)
  for (const x of [-147, -114, -69, -24, 24, 69, 115, 147]) court(x, -142, 6, 78)
  court(-146, -11, 6, 204)
  court(113, -11, 5, 204)
  for (const x of [-74, 74]) court(x, 78, 6, 82)
  court(0, 116, 259, 5)
  road(22, -30, 9, 157)
  road(0, 43, 292, 6.6)
  road(0, -105, 296, 7.6)
  road(0, -152, 292, 5)
  road(0, -62, 279, 5.2)
  road(0, 149, 480, 10)
  for (const x of [-146, 145]) road(x, -29, 7, 244)
  for (const x of [-74, 74]) road(x, 80, 5.7, 80)
  for (let z = -99; z < 39; z += 4) if (Math.abs(z + 62) > 5) stripe(22, z, 0.105, 2.05, gold)
  for (const x of [18.9, 25.1]) {
    for (const [from, to] of [
      [-101, -65],
      [-59, 39],
    ])
      stripe(x, (from + to) * 0.5, 0.088, to - from)
  }
  for (const z of [-98, -57, 36]) for (let i = -5; i <= 5; i++) stripe(22 + i * 0.74, z, 0.38, 2.7)
  for (let x = -140; x < 142; x += 4) {
    if (Math.abs(x - 22) < 6) continue
    stripe(x, 43, 2, 0.09, gold)
    stripe(x, -105, 2, 0.09, gold)
  }
  // Fine bands of darker granite over the forecourts.
  const inlay = m.court.clone()
  inlay.color.setRGB(0.4, 0.38, 0.35)
  for (const s of [-1, 1]) {
    for (const dx of [0, 0.54]) paving(inlay, s * (6.6 + dx), 111, dx ? 0.11 : 0.31, 66, -0.015, 3.85)
    for (let j = 0; j < 8; j++) paving(inlay, s * (10 + j * 6.6), 91, 0.24, 27, -0.015, 3.85)
    for (const dz of [5.1, 5.54]) paving(inlay, -20, -16 + dz * s, 32, 0.15, -0.015, 3.85)
  }
  for (const z of [81, 85.4, 88, 98.5, 102]) paving(inlay, 0, z, 122, 0.27, -0.015, 3.85)
  for (const [mat, { xyz, uv }] of layers) {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
    g.computeVertexNormals()
    const mesh = new T.Mesh(g, mat)
    mesh.receiveShadow = true
    scene.add(mesh)
  }
  for (const [r, w] of [
    [4, 0.36],
    [5, 0.16],
    [9, 0.16],
    [9.5, 0.09],
    [11.8, 0.33],
    [12.35, 0.1],
  ]) {
    const ring = new T.Mesh(new T.RingGeometry(r, r + w, 120).rotateX(-pi / 2), inlay)
    ring.position.set(0, -0.009, -16)
    ring.receiveShadow = true
    scene.add(ring)
  }
  const track = canvasMap(1024, 2048, (c) => {
    c.fillStyle = '#44692e'
    c.fillRect(0, 0, 1024, 2048)
    for (let i = 0; i < 14; i++) {
      c.fillStyle = i % 2 ? '#547f44' : '#477243'
      c.fillRect(0, i * 147, 1024, 147)
    }
    c.strokeStyle = '#ebdeca'
    c.lineWidth = 3
    for (let i = 0; i < 8; i++) {
      const s = 15 + i * 22
      c.beginPath()
      c.roundRect(s, s, 1024 - 2 * s, 2048 - 2 * s, 512 - s)
      if (i === 0) {
        c.fillStyle = '#a1422f'
        c.fill()
      }
      if (i === 7) {
        c.fillStyle = '#48753f'
        c.fill()
      }
      c.stroke()
    }
    for (let i = 0; i < 16; i++) {
      c.fillStyle = i % 2 ? '#658d49' : '#557f3f'
      c.fillRect(198, 432 + i * 74, 628, 74)
    }
    c.strokeRect(198, 432, 628, 1184)
    c.strokeRect(198, 1024, 628, 592)
    c.beginPath()
    c.arc(512, 1024, 108, 0, pi * 2)
    c.stroke()
    for (const [z, s] of [
      [432, 1],
      [1616, -1],
    ]) {
      c.strokeRect(299, z, 426, s * 172)
      c.strokeRect(414, z, 196, s * 59)
    }
  })
  const field = new T.Mesh(
    new T.PlaneGeometry(47, 82).rotateX(-pi / 2),
    new T.MeshStandardMaterial({ map: track })
  )
  field.position.set(135, -0.007, 67)
  field.receiveShadow = true
  scene.add(field)
}

function skyline(scene, random) {
  const grove = forest(6600),
    dummy = new T.Object3D()
  const facade = canvasMap(256, 512, (c) => {
    c.fillStyle = '#c6beb1'
    c.fillRect(0, 0, 256, 512)
    for (let i = 0; i < 10; i++)
      for (let j = 0; j < 20; j++) {
        c.fillStyle = random() < 0.75 ? '#556372' : '#979590'
        c.fillRect(i * 25 + 5, j * 25 + 8, 14, 15)
        c.fillStyle = '#eae6dd'
        c.fillRect(i * 25 + 4, j * 25 + 23, 16, 3)
      }
  })
  const evening = canvasMap(256, 512, (c) => {
    c.fillStyle = 'black'
    c.fillRect(0, 0, 256, 512)
    for (let i = 0; i < 10; i++)
      for (let j = 0; j < 20; j++) {
        if (Math.sin(i * 24 + j * 16.28) < 0.46) continue
        c.fillStyle = i % 3 ? '#ffcd91' : '#b4bfd3'
        c.fillRect(i * 25 + 5, j * 25 + 8, 14, 15)
      }
  })
  const glass = new T.MeshLambertMaterial({ map: facade, emissive: 0xffffff, emissiveMap: evening })
  const towers = new T.InstancedMesh(new T.BoxGeometry(), glass, 240)
  function place(mesh, i, x, y, z, w, h, d, angle, colour) {
    dummy.position.set(x, y, z)
    dummy.scale.set(w, h, d)
    dummy.rotation.y = angle
    dummy.updateMatrix()
    mesh.setMatrixAt(i, dummy.matrix)
    mesh.setColorAt(i, new T.Color(colour))
  }
  for (let i = 0; i < grove.count; i++) {
    const x = (random() - 0.5) * 620,
      z = (random() - 0.5) * 620
    if ((Math.abs(x) < 167 && z > -193 && z < 161) || (Math.abs(x) < 43 && z >= 161 && z < 213)) {
      i--
      continue
    }
    const h = 5 + random() * 13
    place(
      grove,
      i,
      x,
      h * 0.45,
      z,
      h * 0.4,
      h * 0.53,
      h * 0.4,
      random() * pi,
      [0x486234, 0x344f35, 0x798039, 0x5d6a37, 0x91622d][i % 5]
    )
  }
  for (let i = 0; i < towers.count; i++) {
    const s = i % 2 ? 1 : -1,
      offset = (random() - 0.5) * 755,
      depth = s * (265 + random() * 143)
    const h = 16 + random() ** 1.6 * 46
    place(
      towers,
      i,
      i % 4 < 2 ? offset : depth,
      h / 2,
      i % 4 < 2 ? depth : offset,
      14 + random() * 19,
      h,
      14 + random() * 11,
      0,
      i % 4 ? 0xb7c1c7 : 0xdbd8d5
    )
  }
  scene.add(towers, grove)
  return (night) => (glass.emissiveIntensity = night * 0.65)
}

function flag(scene) {
  const tex = canvasMap(600, 400, (c) => {
    c.fillStyle = '#da1715'
    c.fillRect(0, 0, 600, 400)
    c.fillStyle = '#ffe750'
    for (const [x, y, r] of [
      [5, 5, 3],
      [10, 2, 1],
      [12, 4, 1],
      [12, 7, 1],
      [10, 9, 1],
    ]) {
      c.beginPath()
      for (let i = 0; i < 10; i++) {
        const a = (r > 1 ? -pi / 2 : Math.atan2(5 - y, 5 - x)) + (i * pi) / 5,
          k = r * (i % 2 ? 0.382 : 1)
        c.lineTo((x + Math.cos(a) * k) * 20, (y + Math.sin(a) * k) * 20)
      }
      c.fill()
    }
  })
  const sheet = new T.PlaneGeometry(3, 2, 30, 6)
  const mesh = new T.Mesh(sheet, new T.MeshStandardMaterial({ map: tex, side: T.DoubleSide }))
  mesh.position.set(1.56, 13, 104)
  mesh.castShadow = true
  scene.add(mesh)
  const { position, uv } = sheet.attributes
  return (t) => {
    for (let i = 0; i < position.count; i++) {
      const f = uv.getX(i),
        phase = f * 7 - t * 3.8 + uv.getY(i) * 0.59
      position.setY(i, uv.getY(i) * 2 - 1 + f * (Math.sin(phase) * 0.06 - 0.24))
      position.setZ(i, f * (Math.sin(phase) * 0.37 + Math.sin(phase * 2.65) * 0.064))
    }
    position.needsUpdate = true
    sheet.computeVertexNormals()
  }
}

function details(scene, m, random) {
  const batches = new Map(),
    dummy = new T.Object3D()
  const cube = new T.BoxGeometry(),
    pole = new T.CylinderGeometry(0.5, 0.5, 1, 10),
    disk = new T.CylinderGeometry(0.5, 0.5, 1, 56)
  const rock = new T.DodecahedronGeometry(0.5),
    sprig = new T.IcosahedronGeometry(0.5)
  const lamp = new T.MeshStandardMaterial({ emissive: 0xffc27a })
  const halo = canvasMap(128, 128, (c) => {
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64)
    for (const [v, a] of [
      [0, 1],
      [0.18, 0.61],
      [0.43, 0.23],
      [0.8, 0.046],
      [1, 0],
    ])
      g.addColorStop(v, 'rgba(255,189,104,' + a + ')')
    c.fillStyle = g
    c.fillRect(0, 0, 128, 128)
  })
  const glow = new T.MeshBasicMaterial({
    map: halo,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
  })
  const shade = new T.MeshBasicMaterial({
    map: halo,
    color: 0x000000,
    transparent: true,
    opacity: 0.46,
    depthWrite: false,
  })
  const decal = new T.PlaneGeometry().rotateX(-pi / 2)
  const brass = 0xc79857,
    black = 0x394043,
    stone = 0xd6c8ae
  function part(g, mat, tint, x, y, z, w, h, d, ry = 0, rx = 0, rz = 0) {
    const key = g.id + ':' + mat.id
    if (!batches.has(key)) batches.set(key, { g, mat, items: [] })
    dummy.position.set(x, y, z)
    dummy.rotation.set(rx, ry, rz)
    dummy.scale.set(w, h, d)
    dummy.updateMatrix()
    batches.get(key).items.push([dummy.matrix.clone(), new T.Color(tint)])
  }
  const box = (...args) => part(cube, ...args)
  const ao = (x, z, w, d) => part(decal, shade, 0xffffff, x, 0.019, z, w, 1, d)
  for (const b of buildings) {
    const [w, d] = b.rot ? [b.d, b.w] : [b.w, b.d]
    ao(b.x, b.z, w * 1.38, d * 1.94)
  }
  for (const { x, z, h } of trees) {
    ao(x, z, h * 0.48, h * 0.48)
    // Cast iron grates on the paved avenues. Leave the soil exposed around the root flare.
    if (Math.abs(Math.abs(x - 22) - 5.7) > 0.01 && Math.abs(x) !== 9) continue
    box(m.plain, 0x3f3328, x, -0.026, z, 1.64, 0.075, 1.64)
    for (const side of [-1, 1]) {
      box(m.plain, 0x999388, x + side * 0.83, -0.006, z, 0.105, 0.104, 1.76)
      box(m.plain, 0xabaa9e, x, -0.006, z + side * 0.83, 1.55, 0.104, 0.105)
      for (const span of [0.404, 0.76]) {
        box(m.metal, black, x + side * span, 0.017, z, 0.036, 0.038, span * 2)
        box(m.metal, black, x, 0.017, z + side * span, span * 2, 0.038, 0.036)
      }
      for (let j = -9; j <= 9; j++) {
        box(m.metal, black, x + side * 0.58, 0.011, z + j * 0.08, 0.344, 0.037, 0.041)
        if (Math.abs(j) < 5) box(m.metal, black, x + j * 0.08, 0.011, z + side * 0.58, 0.041, 0.037, 0.344)
      }
    }
  }
  for (const x of [17.43, 26.57]) {
    for (let z = -100; z < 39; z += 1.6) {
      if (Math.abs(z + 62) < 4.3 || Math.abs(z + 16) < 4 || Math.abs(z) < 3.7 || Math.abs(z - 30) < 2)
        continue
      box(m.plain, 0x999688, x, -0.015, z, 0.156, 0.16, 1.588)
    }
  }
  for (const a of racks) ao(a.x, a.z, a.rot ? 3 : a.count * 1.1, a.rot ? a.count * 1.1 : 3)
  for (const [x, z] of lights) {
    part(pole, m.metal, black, x, 2.22, z, 0.1, 4.48, 0.1)
    part(pole, m.metal, black, x, 0.28, z, 0.21, 0.6, 0.21)
    part(pole, m.metal, brass, x, 0.56, z, 0.22, 0.08, 0.22)
    part(pole, m.metal, black, x, 4.62, z, 0.65, 0.082, 0.65)
    part(pole, m.metal, black, x, 4.06, z, 0.37, 0.14, 0.37)
    part(pole, lamp, 0xffefd5, x, 4.34, z, 0.3, 0.46, 0.3)
    part(decal, glow, 0xffe6ca, x, 0.032, z, 10, 1, 10)
    ao(x, z, 1, 1)
  }
  // Timber decks and steel rails, defined against the same strips as the pathfinder.
  for (const [a, b, z, w] of bridges) {
    const n = Math.ceil((b - a) / 0.24),
      dx = (b - a) / n
    for (let i = 0; i < n; i++) {
      const x = a + dx * (i + 0.5)
      box(m.wood, i % 4 === 1 ? 0xab8870 : 0xc4a886, x, -0.082, z, dx - 0.007, 0.164, w)
    }
    for (const s of [-1, 1]) {
      const u = z + s * (w * 0.5 - 0.06)
      for (let x = a; x <= b; x += 1.8) {
        box(m.metal, black, x, 0.51, u, 0.09, 1.04, 0.1)
        box(m.metal, brass, x, 0.88, u, 0.108, 0.11, 0.12)
        part(pole, m.plain, 0x776c5e, x, -1.23, u, 0.37, 2.4, 0.37)
        if (Math.round((x - a) / 1.8) % 3 === 1)
          box(lamp, 0xffebcd, x, 0.52, u - s * 0.065, 0.057, 0.27, 0.03)
      }
      for (const h of [0.27, 0.51, 0.77, 1.06]) {
        const size = h > 1 ? 0.12 : 0.034
        box(h > 1 ? m.wood : m.metal, h > 1 ? 0xc09868 : black, (a + b) / 2, h, u, b - a, size, size)
      }
    }
  }
  for (let i = 0; i < 42000; i++) {
    const x = random() * 229 - 118,
      z = random() * 80 - 42
    if (Math.abs(bank(x, z) - 0.17) > 0.68 || bridge(x, z)) continue
    const w = 0.35 + random() * 1.05
    part(
      rock,
      m.rock,
      i % 2 ? 0xac9f89 : 0x827a6a,
      x,
      -0.58,
      z,
      w,
      0.36 + w * 0.8,
      w * 0.77,
      random() * pi,
      random(),
      random() * 0.52
    )
    if (i % 3) continue
    for (let j = 0; j < 6; j++)
      part(
        sprig,
        m.plain,
        j % 2 ? 0x839346 : 0xb4ac57,
        x + random() * 0.55,
        -0.05,
        z + random() * 0.4,
        0.073,
        0.64 + random(),
        0.099,
        random() * pi,
        random() * 0.6,
        random() - 0.5
      )
  }
  // Graduated bronze gnomon with two intersecting armillary circles.
  for (const [d, h, y, c] of [
    [7.8, 0.18, 0.09, 0x82786b],
    [6.6, 0.24, 0.29, stone],
    [4.9, 0.27, 0.52, 0x534735],
    [2.3, 0.31, 0.79, brass],
    [1.13, 2.2, 1.94, 0x514738],
  ]) {
    part(disk, m.plain, c, 0, y, -16, d, h, d)
  }
  const bronze = m.metal.clone()
  bronze.color.setHex(0xb78b55)
  for (const [r, h, rx, ry] of [
    [3.22, 0.114, 1.01, 0],
    [3.08, 0.13, 0, pi / 2],
    [2.58, 0.052, -0.56, -0.56],
  ]) {
    const ring = new T.Mesh(new T.TorusGeometry(r, h, 10, 100), bronze)
    ring.rotation.set(rx, ry, 0)
    ring.position.set(0, 3.86, -16)
    ring.castShadow = true
    scene.add(ring)
  }
  part(pole, m.metal, brass, 0, 3.86, -16, 0.17, 9, 0.17, 0, -0.58)
  for (let i = 0; i < 60; i++) {
    const a = (i * pi) / 30
    box(
      m.metal,
      brass,
      4.7 * Math.sin(a),
      0.018,
      -16 + 4.7 * Math.cos(a),
      i % 5 ? 0.036 : 0.14,
      0.024,
      i % 5 ? 0.22 : 0.62,
      a
    )
  }
  for (const s of [-1, 1]) {
    for (const [cx, z, w, d] of [
      [27, 93, 28, 9.6],
      [22, 113, 14, 16],
      [41, 118, 14, 10],
    ]) {
      const x = cx * s
      box(m.plain, stone, x, 0.055, z, w, 0.21, d)
      box(m.turf, 0x90cf57, x, 0.17, z, w - 0.36, 0.085, d - 0.36)
      for (const side of [-1, 1]) {
        for (const axis of [0, 1]) {
          const length = axis ? d : w
          for (let i = 0.7; i < length - 0.35; i += 0.58) {
            const u = x + (axis ? (w / 2 - 0.57) * side : i - w / 2),
              v = z + (axis ? i - d / 2 : (d / 2 - 0.57) * side)
            part(rock, m.plain, i % 2 > 1 ? 0x477227 : 0x507a2d, u, 0.42, v, 1, 0.8, 1, random())
            for (let j = 0; j < 6; j++)
              part(
                sprig,
                m.plain,
                j % 2 ? 0xce2920 : 0xffaf19,
                u + random() * 0.6 - 0.3,
                0.71 + random() * 0.18,
                v + random() * 0.58 - 0.29,
                0.19,
                0.19,
                0.19
              )
          }
        }
      }
    }
  }
  box(m.plain, stone, 0, 0.19, 104, 2.7, 0.39, 2.7)
  box(m.plain, 0x595955, 0, 0.59, 104, 1.58, 0.52, 1.58)
  for (const s of [-1, 1]) {
    for (const x of [5.7, 6.6, 7.5, 8.4]) {
      part(pole, m.metal, black, x * s, 0.42, 139, 0.19, 0.84, 0.19)
      part(pole, m.metal, brass, x * s, 0.73, 139, 0.2, 0.072, 0.2)
    }
    for (let i = 0; i < 10; i++) stripeCrossing(s, i)
  }
  function stripeCrossing(s, i) {
    box(m.plain, 0xd0c7b5, s * (0.48 + i * 0.85), -0.006, 149, 0.45, 0.018, 9)
  }
  part(pole, m.metal, 0xc0bdb2, 0, 7.4, 104, 0.14, 14, 0.14)
  for (const { g, mat, items } of batches.values()) {
    const mesh = new T.InstancedMesh(g, mat, items.length)
    items.forEach(([matrix, c], i) => {
      mesh.setMatrixAt(i, matrix)
      mesh.setColorAt(i, c)
    })
    mesh.castShadow = mesh.receiveShadow = mat !== lamp && g !== decal
    scene.add(mesh)
  }
  const bill = new T.Group()
  for (let i = 0; i < 4; i++) {
    const map = canvasMap(256, 256, (c) => {
      c.fillStyle = ['#ae6337', '#2f615a', '#3b597c', '#774231'][i]
      c.fillRect(0, 0, 256, 256)
      c.fillStyle = '#f5e1b3'
      c.font = 'bold 40px sans-serif'
      c.fillText('清水河', 19, 58)
      c.font = '25px sans-serif'
      c.fillText(['原型设计', '银杏留影', '湖畔光影', '校园手记'][i], 19, 98)
      for (let j = 0; j < 20; j++) c.fillRect(20 + j * 11, 204 - Math.sin(i + j * 0.37) * 26, 5, 31)
    })
    const panel = new T.Mesh(new T.BoxGeometry(1.11, 1.13, 0.07), new T.MeshStandardMaterial({ map }))
    panel.position.set((i - 1.5) * 1.13, 1.34, -12.51)
    panel.castShadow = true
    bill.add(panel)
  }
  scene.add(bill)
  return (night, built) => {
    lamp.emissiveIntensity = 0.1 + night * 6
    glow.opacity = night * 0.54
    bill.children.forEach((v, i) => (v.visible = i < built))
  }
}

export async function campusLandscape(scene, renderer) {
  const m = surfaces(renderer, true)
  await m.ready
  const light = daylight(renderer, scene, m, true)
  let seed = 1956
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  grounds(scene, m)
  const city = skyline(scene, random)
  const windows = glazing(scene, renderer, buildings)
  const architecture = campusBuildings(scene, buildings, m, windows)
  const autumn = ginkgo(scene, trees, m, bank)
  bikes(scene, racks, m)
  const props = details(scene, m, random)
  const fly = flag(scene)
  // Only the lanterns nearest the eye need real lights. Distant lights use emissive
  // bulbs and decals. Keep a fixed shader layout when changing time of day.
  const local = Array.from({ length: matchMedia('(pointer: coarse)').matches ? 2 : 4 }, () => {
    const source = new T.PointLight(0xffbe7b, 0, 14, 2)
    scene.add(source)
    return source
  })
  const candidates = lights.map(([x, z]) => ({ x, z, d: 0 }))
  function lanterns(camera, night) {
    if (night > 0) {
      for (const point of candidates)
        point.d = Math.hypot(camera.position.x - point.x, camera.position.z - point.z)
      candidates.sort((a, b) => a.d - b.d)
    }
    local.forEach((source, i) => {
      const { x, z, d } = candidates[i]
      source.position.set(x, 4.26, z)
      source.intensity = night * 19 * (1 - T.MathUtils.smoothstep(d, 14, 28))
    })
  }
  const birds = waterfowl(scene, bank, bridge)
  const reflect = bay(scene, renderer, light, true)
  return (t, built, depth, hour, camera, focus, r) => {
    const night = light.update(hour, focus, r)
    lanterns(camera, night)
    city(night)
    architecture(t, night, hour, depth)
    autumn(t, night, depth, camera)
    props(night, built)
    fly(t)
    birds(t)
    windows.capture(camera, t, hour, night)
    reflect(camera, t)
  }
}
