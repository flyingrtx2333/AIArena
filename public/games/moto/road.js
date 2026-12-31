import * as T from '/three.module.min.js'
import { paint, seeded, sign, surface } from './textures.js'

const { PI, sin, cos } = Math
const vec = (...v) => new T.Vector3(...v)

// Integrate the signed bend angles once in metres. Vehicles, road, props and camera
// all sample the same centreline, including the run-off beyond the finish gate.
export function buildPath(course) {
  const points = []
  let x = 0,
    z = 0,
    angle = 0
  for (let s = -100; s < course.length + 331; s++) {
    let curvature = 0
    for (const b of course.bends) {
      if (b.start <= s && s < b.end) {
        const span = b.end - b.start
        curvature = ((PI * b.angle) / (2 * span)) * sin((PI * (s + 0.5 - b.start)) / span)
        break
      }
    }
    const y = sin(s / 68 + course.sun) * 2.8 + sin(s / 146) * 5 + sin(s / 37) * 0.65
    points.push({ x, y, z, angle, curvature })
    angle += curvature
    x += sin(angle)
    z -= cos(angle)
  }
  return (s, side = 0, up = 0) => {
    const i = Math.max(0, Math.min(points.length - 2, Math.floor(s) + 100))
    const a = points[i],
      b = points[i + 1],
      fraction = s - Math.floor(s)
    const yaw = a.angle + a.curvature * fraction
    const pos = vec(
      a.x + (b.x - a.x) * fraction + side * cos(yaw),
      a.y + (b.y - a.y) * fraction + up,
      a.z + (b.z - a.z) * fraction + side * sin(yaw),
    )
    return { pos, yaw, slope: b.y - a.y, turn: a.curvature }
  }
}

function strip(parent, path, begin, end, lanes, material, repeat, step = 2) {
  const positions = [],
    uv = [],
    index = []
  for (let s = begin; s <= end; s += step) {
    lanes.forEach(([x, y], i) => {
      const p = path(s, x, typeof y === 'function' ? y(s) : y).pos
      const n = positions.length / 3,
        prev = n - lanes.length
      positions.push(...p.toArray())
      uv.push(i / (lanes.length - 1), s / repeat)
      if (s > begin && i) index.push(prev - 1, prev, n, prev - 1, n, n - 1)
    })
  }
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geo.setIndex(index)
  geo.computeVertexNormals()
  const mesh = new T.Mesh(geo, material)
  mesh.receiveShadow = true
  parent.add(mesh)
  return mesh
}

function batch(parent, geometry, material, rows, casts = false) {
  if (!rows.length) return
  const mesh = new T.InstancedMesh(geometry, material, rows.length)
  const dummy = new T.Object3D()
  rows.forEach(([p, w, h, d, rotation = 0, color], i) => {
    dummy.position.copy(p.pos)
    dummy.scale.set(w, h, d)
    dummy.rotation.set(p.slope || 0, -p.yaw + rotation, 0, 'YXZ')
    dummy.updateMatrix()
    mesh.setMatrixAt(i, dummy.matrix)
    if (color) mesh.setColorAt(i, new T.Color(color))
  })
  mesh.castShadow = casts
  mesh.receiveShadow = true
  parent.add(mesh)
  return mesh
}

function foliage(group, path, track, rand, atlas) {
  const boxes = [
    [5, 91, 735, 618],
    [751, 10, 1200, 618],
    [10, 706, 598, 1167],
    [617, 666, 1254, 1175],
  ]
  const rows = boxes.map(() => [])
  const rocks = [],
    sprites = []
  for (let dir of [-1, 1]) {
    for (let s = -45; s < track.length + 160; s += 1.2 + rand() * 2) {
      const side = dir * (7.75 + rand() * 10)
      const i = rand() < 0.67 ? 2 : rand() < 0.42 ? 0 : rand() < 0.55 ? 1 : 3
      const w = (0.74 + rand() * 0.65) * [5.9, 2.6, 1.6, 3.2][i]
      const h = w * [0.74, 1.38, 0.75, 0.77][i]
      rows[i].push([
        path(s, side, h * 0.5 - 0.23),
        w,
        h,
        1,
        dir * 0.57 + rand() * 0.7 - 0.35,
        rand() < 0.5 ? '#fff1d3' : '#f3f4eb',
      ])
      if (rand() < 0.22) {
        const width = rand() * 11 + 6
        const height = width * (0.52 + rand() * 0.25)
        rows[3].push([path(s + 5, dir * (21 + rand() * 24), height * 0.5 - 0.7), width, height, 1, dir * 0.8])
      }
      const rockSize = rand() ** 3 * 0.84 + 0.14
      rocks.push([
        path(s, dir * (7.1 + rand() * 3), -0.12),
        rockSize,
        rockSize * 0.79,
        rockSize * 0.67,
        rand() * 3,
        rand() < 0.5 ? '#c38350' : '#ac704c',
      ])
    }
  }
  for (let i = 0; i < boxes.length; i++) {
    const [u, v, r, b] = boxes[i]
    const geo = new T.PlaneGeometry(1, 1)
    const uv = geo.attributes.uv
    for (let j = 0; j < 4; j++) uv.setXY(j, (uv.getX(j) ? r : u) / 1254, 1 - (uv.getY(j) ? v : b) / 1254)
    const mesh = batch(
      group,
      geo,
      new T.MeshBasicMaterial({ map: atlas, alphaTest: 0.52, side: T.DoubleSide }),
      rows[i],
      true,
    )
    sprites.push([mesh, rows[i]])
  }
  batch(
    group,
    new T.DodecahedronGeometry(0.72, 1),
    new T.MeshStandardMaterial({ flatShading: true }),
    rocks,
    true,
  )
  // Face the scenery towards the lens around its vertical axis, including on sharp bends.
  group.userData.faceCamera = (eye) => {
    for (const [mesh, instances] of sprites) {
      const a = mesh.instanceMatrix.array
      instances.forEach(([{ pos }, w, h], j) => {
        const dx = eye.x - pos.x,
          dz = eye.z - pos.z,
          dist = Math.hypot(dx, dz) || 1
        const o = j * 16
        a[o] = (w * dz) / dist
        a[o + 1] = 0
        a[o + 2] = (-w * dx) / dist
        a[o + 4] = 0
        a[o + 5] = h
        a[o + 6] = 0
        a[o + 8] = dx / dist
        a[o + 9] = 0
        a[o + 10] = dz / dist
      })
      mesh.instanceMatrix.needsUpdate = true
    }
  }
}

function balloon(group, path, s, side, alt, size, colors) {
  const curve = [
    [0.12, -0.63],
    [0.22, -0.46],
    [0.43, -0.24],
    [0.49, -0.08],
    [0.5, 0.09],
    [0.46, 0.25],
    [0.36, 0.38],
    [0.23, 0.46],
    [0.08, 0.5],
    [0, 0.5],
  ]
  const geo = new T.LatheGeometry(
    curve.map(([x, y]) => new T.Vector2(x, y)),
    72,
  )
  const pos = geo.attributes.position
  const rgb = []
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      z = pos.getZ(i)
    const n = Math.floor(i / curve.length)
    const f = n % 3 === 0 ? 0.962 : 1
    pos.setXYZ(i, x * f, pos.getY(i), z * f)
    const col = new T.Color(colors[Math.floor(n / 3) % colors.length])
    col.multiplyScalar(n % 3 === 0 ? 0.58 : 1)
    rgb.push(col.r, col.g, col.b)
  }
  geo.setAttribute('color', new T.Float32BufferAttribute(rgb, 3))
  geo.computeVertexNormals()
  const body = new T.Mesh(
    geo,
    new T.MeshStandardMaterial({ vertexColors: true, fog: false, color: '#efded0' }),
  )
  body.position.copy(path(s, side, alt).pos)
  body.scale.setScalar(size)
  const basket = new T.Mesh(
    new T.CylinderGeometry(0.07, 0.065, 0.12, 8),
    new T.MeshStandardMaterial({ color: '#573023' }),
  )
  basket.position.y = -0.735
  body.add(basket)
  group.add(body)
}

export function buildRoad(scene, track, path, atlas) {
  const group = new T.Group()
  scene.add(group)
  const rand = seeded(track.sun)
  const end = track.length + 260
  const asphalt = surface(),
    desert = surface(true)
  strip(
    group,
    path,
    -80,
    end,
    [
      [-7, 0],
      [7, 0],
    ],
    new T.MeshStandardMaterial({
      map: asphalt,
      roughness: 0.81,
      metalness: 0.04,
      bumpMap: asphalt,
      bumpScale: 0.025,
    }),
    20,
  )
  const earth = new T.MeshLambertMaterial({
    map: desert,
    color: track.kind === 2 ? '#ffa77f' : '#fff7d8',
    side: T.DoubleSide,
  })
  const paintKerb = paint(24, 128, (c) => {
    c.fillStyle = '#fff7de'
    c.fillRect(0, 0, 24, 128)
    c.fillStyle = '#dd3c24'
    c.fillRect(0, 0, 24, 64)
  })
  const kerb = new T.MeshStandardMaterial({ map: paintKerb })
  const metal = new T.MeshStandardMaterial({ color: 0xffffff, metalness: 0.34, roughness: 0.43 })
  const posts = [],
    rails = [],
    banners = [],
    poles = [],
    arrows = [[], []],
    pylons = [],
    hazard = []
  for (const side of [-1, 1]) {
    // Drop the shoulders into the valley before offsets can fold over a hairpin.
    const lanes = [6.85, 10, 16, 27, 42, 54, 65, 82].map((x, i) => [
      side * x,
      (s) =>
        i <= 1
          ? -0.09
          : -0.25 +
            (i - 2) * 0.28 +
            (sin(s * 0.026 + i) * 0.85 + sin(s * 0.073) * 0.3) * Math.max(0, i - 3) -
            Math.max(0, i - 4) ** 2 * 2.8,
    ])
    if (side < 0) lanes.reverse()
    strip(group, path, -80, end, lanes, earth, 11, 4)
    strip(
      group,
      path,
      -80,
      end,
      [
        [side * 6.86 - 0.14, 0.01],
        [side * 6.86 + 0.14, 0.01],
      ],
      kerb,
      6,
    )
    for (let s = -50; s < end; s += 4) {
      if (s % 16 === 2 || s % 16 === -14) {
        posts.push([path(s, side * 7.16, 0.42), 0.13, 1, 0.13, 0, '#faf6e8'])
        posts.push([path(s, side * 7.16, 0.73), 0.135, 0.18, 0.14, 0, '#ef5021'])
      }
      const bend = track.bends.find((b) => s > b.start - 15 && s < b.end + 10 && b.angle * side < 0)
      if (bend || s < 64 || s > track.length - 65) {
        posts.push([path(s, side * 7.44, 0.39), 0.135, 1.06, 0.135, 0, '#9d9c98'])
        // Join the posts on the actual offset curve. The outer rail travels
        // farther on a bend, and the left-hand profile faces the other way.
        const start = path(s, side * 7.36, 0.589)
        const endPoint = path(s + 4, side * 7.36, 0.589).pos
        const line = endPoint.clone().sub(start.pos)
        start.pos.lerp(endPoint, 0.5)
        start.yaw = Math.atan2(line.x, -line.z)
        start.slope = side * Math.asin(line.y / line.length())
        rails.push([start, 1, 1, line.length() + 0.027, side > 0 ? 0 : PI])
      }
      if (bend && s % 16 === 2)
        arrows[side > 0 ? 0 : 1].push([path(s, side * 7.48, 1.53), 1.32, 1.29, 0.09, -side * 0.27])
    }
    for (let s = 7; s < end; s += 18) {
      if (s > 72 && s < track.length - 120 && s % 360 > 74) continue
      poles.push([path(s, side * 7.9, 2.45), 0.049, 5.3, 0.049, 0, '#343947'])
      banners.push([
        path(s, side * 8.34, 3.22),
        0.89,
        3.93,
        1,
        -side * 0.66,
        s % 36 === 7 ? '#ff334f' : '#ffb000',
      ])
    }
  }
  for (const p of track.barriers) {
    hazard.push([path(p.s, p.x, 0.43), 1.76, 0.85, 0.57])
    pylons.push([path(p.s, p.x, 0.07), 2.05, 0.14, 0.94, 0, '#2b2632'])
    for (const x of [-0.64, 0.64]) pylons.push([path(p.s, p.x + x, 0.92), 0.18, 0.15, 0.17, 0, '#ffb80e'])
  }
  const box = new T.BoxGeometry(1, 1, 1)
  for (const rows of [posts, poles, pylons]) batch(group, box, metal, rows, true)
  // Galvanised W-section. The angled faces catch different parts of the sky.
  const folds = [
    [0, -0.178],
    [-0.075, -0.115],
    [-0.075, -0.065],
    [0, -0.017],
    [0, 0.017],
    [-0.075, 0.065],
    [-0.075, 0.115],
    [0, 0.178],
  ]
  const edge = new T.Shape(
    [
      ...folds,
      ...folds
        .slice()
        .reverse()
        .map(([x, y]) => [x + 0.012, y]),
    ].map(([x, y]) => new T.Vector2(x, y)),
  )
  const rail = new T.ExtrudeGeometry(edge, { depth: 1, bevelEnabled: false }).translate(0, 0, -0.5)
  batch(
    group,
    rail,
    new T.MeshStandardMaterial({ color: '#b1b4b8', metalness: 0.72, roughness: 0.43 }),
    rails,
    true,
  )
  const flag = paint(128, 512, (c) => {
    c.fillStyle = '#fff'
    c.fillRect(0, 0, 128, 512)
    c.translate(64, 256)
    c.rotate(-PI / 2)
    c.font = 'italic 1000 88px sans-serif'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillStyle = '#180f24'
    c.fillText('SIERRA', 0, 6, 386)
    for (const x of [-235, 215]) c.fillRect(x, -58, 15, 116)
  })
  batch(
    group,
    new T.PlaneGeometry(),
    new T.MeshBasicMaterial({ map: flag, side: T.DoubleSide }),
    banners,
    true,
  )
  arrows.forEach((rows, i) => {
    const tex = paint(128, 128, (c) => {
      c.fillStyle = '#ffbb00'
      c.fillRect(0, 0, 128, 128)
      c.strokeStyle = '#171621'
      c.lineWidth = 34
      c.beginPath()
      c.moveTo(i ? 36 : 92, 3)
      c.lineTo(i ? 92 : 36, 64)
      c.lineTo(i ? 36 : 92, 125)
      c.stroke()
    })
    batch(group, box, new T.MeshLambertMaterial({ map: tex }), rows, true)
  })
  const caution = paint(256, 128, (c) => {
    c.fillStyle = '#fff'
    c.fillRect(0, 0, 256, 128)
    c.fillStyle = '#ff3714'
    c.transform(1, 0, -0.55, 1, 0, 0)
    for (let x = 0; x < 340; x += 80) c.fillRect(x, 0, 44, 128)
  })
  batch(group, box, new T.MeshStandardMaterial({ map: caution }), hazard, true)

  for (const s of [48, track.length]) {
    const upright = []
    for (const d of [-1, 1]) upright.push([path(s, 7.9 * d, 3.3), 0.95, 7.5, 1.14, 0, '#21192e'])
    batch(group, box, metal, upright, true)
    const banner = sign(s === 48 ? '//   SIERRA   RUN   //' : '//   FINISH   //', '#21192e', 1024, 100)
    batch(group, box, new T.MeshBasicMaterial({ map: banner }), [[path(s, 0, 6.63), 16.88, 1.45, 1.23]], true)
    batch(group, box, new T.MeshBasicMaterial({ color: '#ff482b' }), [[path(s, 0, 5.8), 16.88, 0.22, 1.26]])
    if (s === track.length) {
      const finish = paint(256, 32, (c) => {
        for (let x = 0; x < 16; x++)
          for (let y = 0; y < 2; y++) {
            c.fillStyle = (x + y) % 2 ? 'white' : '#16121c'
            c.fillRect(16 * x, 16 * y, 16, 16)
          }
      })
      strip(
        group,
        path,
        s - 1,
        s + 1,
        [
          [-7, 0.015],
          [7, 0.015],
        ],
        new T.MeshBasicMaterial({ map: finish }),
        2,
        1,
      )
    }
  }
  foliage(group, path, track, rand, atlas)
  const palette = [
    ['#f12451', '#fc7d05', '#fff7c4', '#f42762'],
    ['#05bad5', '#111252', '#fff4bb'],
    ['#ffb914', '#fb4208'],
  ]
  for (let s = 100, i = 0; s < end; s += 150 + rand() * 165, i++) {
    const side = (i % 2 ? 1 : -1) * (38 + rand() * 57)
    balloon(group, path, s, side, 30 + rand() * 31, 11 + rand() * 9, palette[i % 3])
  }
  return group
}
