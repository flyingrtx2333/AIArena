import * as T from '/three.module.min.js'
import { paint, seeded } from './textures.js'

const { PI, sin, cos } = Math
const metal = (color, roughness = 0.36) => {
  const m = new T.MeshStandardMaterial({ color, metalness: 0.79, roughness })
  m.userData.bikeFinish = true
  return m
}
function part(parent, geometry, material, x = 0, y = 0, z = 0) {
  const mesh = new T.Mesh(geometry, material)
  mesh.position.set(x, y, z)
  mesh.castShadow = mesh.receiveShadow = true
  parent.add(mesh)
  return mesh
}

function steel(root) {
  // Rolled sheet, exposed cut edge, a hollow bore and transport bands.
  const profile = [
    [0.39, -0.68],
    [0.92, -0.68],
    [0.94, -0.656],
    [0.94, 0.656],
    [0.92, 0.68],
    [0.39, 0.68],
    [0.37, 0.65],
    [0.37, -0.65],
    [0.39, -0.68],
  ]
  const sheet = metal(0x87949c, 0.32)
  const rim = metal(0xbcc8cf, 0.43)
  const bands = metal(0x272a32, 0.57)
  part(
    root,
    new T.LatheGeometry(
      profile.map(([r, y]) => new T.Vector2(r, y)),
      56,
    ),
    sheet,
  ).rotation.x = PI / 2
  for (const d of [-1, 1]) {
    const rings = new T.MeshStandardMaterial({
      metalness: 0.65,
      roughness: 0.5,
      color: 0x9fa7ac,
      side: T.DoubleSide,
    })
    const face = part(root, new T.RingGeometry(0.39, 0.92, 64), rings, 0, 0, d * 0.681)
    const uv = face.geometry.attributes.uv,
      pos = face.geometry.attributes.position
    for (let j = 0; j < uv.count; j++) uv.setXY(j, 0.5 + pos.getX(j) * 0.5, 0.5 + pos.getY(j) * 0.5)
    rings.map = paint(256, 256, (c, w, h) => {
      c.fillStyle = '#eee'
      c.fillRect(0, 0, w, h)
      for (let i = 51; i < 119; i += 2) {
        c.strokeStyle = i % 3 ? '#969ba4' : '#c1c9ce'
        c.beginPath()
        c.arc(128, 128, i, 0, 2 * PI)
        c.stroke()
      }
    })
    for (const r of [0.38, 0.92]) part(root, new T.TorusGeometry(r, 0.015, 6, 48), rim, 0, 0, d * 0.68)
    part(root, new T.CylinderGeometry(0.948, 0.948, 0.058, 48, 1, true), bands, 0, 0, d * 0.42).rotation.x =
      PI / 2
    for (let i = 0; i < 3; i++) {
      const angle = (2 * PI * i) / 3 + 0.21
      part(
        root,
        new T.BoxGeometry(0.58, 0.058, 0.022),
        bands,
        0.657 * cos(angle),
        0.657 * sin(angle),
        d * 0.698,
      ).rotation.z = angle
    }
  }
  part(root, new T.BoxGeometry(0.044, 0.19, 0.32), new T.MeshStandardMaterial({ color: 0xf4b421 }), 0.94)
}

function drum(root) {
  const skin = metal(0x275786, 0.46)
  const rim = metal(0x595958)
  const caution = new T.MeshStandardMaterial({ color: 0xf9b11f })
  part(root, new T.CylinderGeometry(0.35, 0.35, 0.82, 32), skin).rotation.x = PI / 2
  for (const z of [-0.4, -0.16, 0.16, 0.4]) part(root, new T.TorusGeometry(0.35, 0.018, 6, 28), rim, 0, 0, z)
  part(root, new T.CylinderGeometry(0.353, 0.353, 0.24, 32, 1, true), caution).rotation.x = PI / 2
  part(root, new T.CylinderGeometry(0.047, 0.047, 0.03, 12), rim, 0.18, 0.12, 0.418).rotation.x = PI / 2
}

function produce(kind) {
  const melon = kind === 'melon'
  const r = melon ? 0.165 : 0.105
  const geo = new T.SphereGeometry(r, 18, 10)
  const mat = new T.MeshStandardMaterial({ color: melon ? 0x9bc943 : 0xff8c09, roughness: 0.57 })
  if (melon) {
    mat.map = paint(128, 64, (c) => {
      c.fillStyle = '#b6dd82'
      c.fillRect(0, 0, 128, 64)
      for (let y = 0; y < 64; y++)
        for (let x = 0; x < 128; x += 16) {
          c.fillStyle = '#235840'
          c.fillRect(x + 2 * sin(y * 0.32) + sin(2 * y), y, 6 + sin(y * 0.5), 1)
        }
    })
  }
  return [geo, mat]
}
export function makeLoad(kind) {
  const root = new T.Group()
  if (kind === 'coil') steel(root)
  else if (kind === 'drum') drum(root)
  else part(root, ...produce(kind))
  return root
}

// A folded cab has soft stamped edges and a slightly bowed windscreen.
// Analytic normals stay continuous across the six UV islands of a BoxGeometry.
export function cab(body, shell, glass, box, rubber, trim, lamp, amber) {
  const geo = new T.BoxGeometry(2, 2.19, 2.04, 12, 12, 12)
  const p = geo.attributes.position,
    normal = geo.attributes.normal
  const vertex = new T.Vector3(),
    center = new T.Vector3()
  const max = new T.Vector3(0.885, 0.98, 0.905),
    min = max.clone().negate()
  for (let i = 0; i < p.count; i++) {
    vertex.fromBufferAttribute(p, i)
    center.copy(vertex).clamp(min, max)
    vertex.sub(center).normalize()
    normal.setXYZ(i, vertex.x, vertex.y, vertex.z)
    vertex.multiplyScalar(0.115).add(center)
    p.setXYZ(i, vertex.x, vertex.y, vertex.z)
  }
  part(body, geo, shell, 0, 1.77, -3)
  const pane = new T.PlaneGeometry(1.835, 0.91, 24, 4)
  const face = pane.attributes.position
  for (let i = 0; i < face.count; i++) {
    face.setZ(i, 0.086 * (1 - face.getX(i) ** 2) - face.getY(i) * 0.028)
  }
  pane.computeVertexNormals()
  glass.userData.bikeFinish = true
  glass.color.set(0x20384e)
  part(body, pane, glass, 0, 2.245, -4.056).rotation.y = PI
  box(rubber, 0, 2.245, -4.008, 1.88, 0.972, 0.087)
  box(shell, 0, 2.747, -4.054, 1.975, 0.086, 0.28)
  box(rubber, 0, 2.694, -4.124, 1.937, 0.032, 0.127)
  box(amber, 0, 0.586, -4.107, 0.49, 0.147, 0.025)
  for (const d of [-1, 1]) {
    // Mirror, support arms, door step and surrounds for the two lamp clusters.
    box(rubber, 1.214 * d, 2.316, -3.76, 0.189, 0.558, 0.137)
    box(trim, 1.214 * d, 2.322, -3.684, 0.16, 0.51, 0.018)
    for (const y of [2.07, 2.566]) box(rubber, 1.11 * d, y, -3.76, 0.255, 0.036, 0.053)
    box(trim, 0.99 * d, 1.571, -2.53, 0.058, 0.044, 0.21)
    box(trim, 0.97 * d, 0.57, -3.69, 0.168, 0.09, 0.62)
    box(rubber, 0.788 * d, 0.954, -4.016, 0.36, 0.354, 0.108)
    box(amber, 0.799 * d, 1.065, -4.08, 0.31, 0.06, 0.023)
    box(lamp, 0.738 * d, 0.581, -4.102, 0.183, 0.068, 0.021)
    box(trim, 0.8 * d, 0.917, -4.096, 0.018, 0.186, 0.012)
    box(rubber, 0.43 * d, 1.871, -4.154, 0.727, 0.025, 0.023)
    box(rubber, 0.26 * d, 1.79, -4.115, 0.022, 0.179, 0.1)
  }
}

// Build each truck once, including its removable load. Evaluation from the
// incident time makes the deck full again on a reverse seek.
export function flatbed(body, cargo, box, metalTrim, rubber) {
  const fruit = cargo === 'fruit',
    coil = cargo === 'coil'
  const wood = new T.MeshStandardMaterial({ color: 0x995a2c, roughness: 0.72 })
  const boards = new T.MeshStandardMaterial({ color: 0xc18a46, roughness: 0.7 })
  const signal = new T.MeshStandardMaterial({ color: 0xe8ad16 })
  const paintRed = new T.MeshStandardMaterial({ color: 0x9c2120 })
  const load = []
  box(metalTrim, 0, 1.05, 1.02, 2.15, 0.15, 5.96)
  for (let j = -5; j <= 5; j++) box(wood, j * 0.19, 1.156, 1.02, 0.179, 0.071, 5.94)
  for (const d of [-1, 1]) {
    for (let j = 0; j < 15; j++)
      box(j % 2 ? paintRed : metalTrim, 1.075 * d, 1.045, -1.75 + 0.39 * j, 0.028, 0.081, 0.37)
  }
  for (let j = -2; j <= 2; j++) box(signal, j * 0.38, 2.88, -3.96, 0.13, 0.065, 0.066)
  const label = paint(512, 96, (c, w, h) => {
    c.fillStyle = fruit ? '#195139' : '#a6211c'
    c.fillRect(0, 0, w, h)
    c.fillStyle = '#fff3d3'
    c.font = '900 72px sans-serif'
    c.textAlign = 'center'
    c.fillText(fruit ? '鲜 果 直 送' : '大 运', w / 2, 75)
  })
  const plaque = new T.MeshStandardMaterial({ map: label })
  if (fruit) {
    for (let z = 0; z < 5; z++) {
      for (let row = 0; row < 4; row++) {
        const mat = row % 2 ? wood : boards
        for (const d of [-1, 1]) box(mat, d, 1.25 + row * 0.14, -1.3 + z * 1.16, 0.068, 0.112, 1.12)
        box(mat, 0, 1.25 + row * 0.14, -0.76 + z * 1.16, 2, 0.115, 0.046)
      }
      for (const d of [-1, 1]) box(boards, d * 0.93, 1.47, -0.8 + z * 1.16, 0.1, 0.62, 0.1)
    }
    part(body, new T.PlaneGeometry(1.72, 0.34), plaque, 0, 1.46, 3.94)
    const random = seeded(427)
    for (const type of ['orange', 'melon']) {
      const batch = new T.InstancedMesh(...produce(type), 100)
      batch.castShadow = batch.receiveShadow = true
      const dummy = new T.Object3D()
      let count = 0
      for (let i = 0; i < 17; i++)
        for (let j = 0; j < 7; j++) {
          if (((i + j) % 3 === 0) !== (type === 'melon')) continue
          dummy.position.set((j - 3) * 0.276, 1.8 + random() * 0.11, -1.66 + i * 0.297)
          dummy.rotation.set(random(), random(), random())
          dummy.updateMatrix()
          batch.setMatrixAt(count++, dummy.matrix)
        }
      batch.count = count
      body.add(batch)
    }
  } else {
    part(body, new T.PlaneGeometry(1.12, 0.21), plaque, 0, 1.583, -4.08).rotation.y = PI
    for (const d of [-1, 1]) {
      box(metalTrim, d * 0.66, 1.24, 1, 0.18, 0.17, 5.72)
      box(signal, d * 0.79, 1.34, 1, 0.093, 0.22, 5.74)
    }
  }
  for (let j = 0; j < (fruit ? 12 : coil ? 2 : 6); j++) {
    const object = makeLoad(fruit ? (j % 3 ? 'orange' : 'melon') : cargo)
    if (fruit)
      object.position.set(
        ((j % 4) - 1.5) * 0.45,
        1.88 + 0.16 * Math.floor(j / 4),
        3.79 - 0.12 * Math.floor(j / 4),
      )
    else object.position.set(0, coil ? 2.16 : 1.57, coil ? -0.35 + 2.85 * j : -1.15 + 0.88 * j)
    body.add(object)
    load.push(object)
  }
  return (car, t) => {
    for (const [j, object] of load.entries()) {
      const age = t - (fruit ? car.spill : car.tip)
      const release = fruit ? 0.15 + 0.05 * Math.floor(j / 2) : 0.5 + 0.05 * (coil ? j : Math.floor(j / 2))
      object.visible = !(age >= release)
      const u = age > 0 ? T.MathUtils.smoothstep(age, 0, release) : 0
      if (fruit) {
        object.position.z = 3.79 - 0.12 * Math.floor(j / 4) + u * (0.17 + 0.12 * Math.floor(j / 4))
        object.position.y = 1.87 + 0.16 * Math.floor(j / 4) * (1 - u) + 0.1 * sin(u * PI)
      } else {
        object.position.x = -u * 0.41
        object.rotation.z = u * 0.47
      }
    }
  }
}

export function looseLoad(root, item, path) {
  const piece = makeLoad(item.kind)
  root.add(piece)
  const { frames, start } = item
  return (t) => {
    const f = T.MathUtils.clamp((t - start) * 20, 0, frames.length - 1)
    const i = Math.min(frames.length - 2, Math.floor(f))
    const [s, x, h, angle] = frames[i].map((n, j) => T.MathUtils.lerp(n, frames[i + 1][j], f - i))
    const p = path(s, x, h)
    root.position.copy(p.pos)
    root.rotation.set(Math.atan(p.slope), -p.yaw, 0, 'YXZ')
    if (item.kind === 'coil' || item.kind === 'drum') piece.rotation.z = angle
    else piece.rotation.x = angle
  }
}
