import * as T from '/three.module.min.js'
import { paint, seeded } from './textures.js'
import { layRoad } from './pavement.js'
import { highway, frontage } from './highway.js'
import { canyon } from './canyon.js'
import { planSites } from './sites.js'
import { landmarks } from './landmarks.js'
import { scenery } from './world.js'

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
    const grade = course.world === 'coast' ? 0.13 : course.world === 'city' ? 0.25 : 1
    const y = grade * (sin(s / 68 + course.sun) * 2.8 + sin(s / 146) * 5 + sin(s / 37) * 0.65)
    const slope =
      grade * ((cos(s / 68 + course.sun) * 2.8) / 68 + (cos(s / 146) * 5) / 146 + (cos(s / 37) * 0.65) / 37)
    points.push({ x, y, z, angle, curvature, slope })
    angle += curvature
    x += sin(angle)
    z -= cos(angle)
  }
  return (s, side = 0, up = 0) => {
    const i = Math.max(0, Math.min(points.length - 2, Math.floor(s) + 100))
    const a = points[i],
      b = points[i + 1],
      fraction = Math.max(0, Math.min(1, s + 100 - i))
    const yaw = a.angle + a.curvature * fraction
    const pos = vec(
      a.x + (b.x - a.x) * fraction + side * cos(yaw),
      a.y + (b.y - a.y) * fraction + up,
      a.z + (b.z - a.z) * fraction + side * sin(yaw),
    )
    return {
      pos,
      yaw,
      slope: a.slope + (b.slope - a.slope) * fraction,
      turn: a.curvature + (b.curvature - a.curvature) * fraction,
    }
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
  rows.forEach(([p, w, h, d, rotation = 0, color, roll = 0], i) => {
    dummy.position.copy(p.pos)
    dummy.scale.set(w, h, d)
    dummy.rotation.set(p.slope || 0, -p.yaw + rotation, roll, 'YXZ')
    dummy.updateMatrix()
    mesh.setMatrixAt(i, dummy.matrix)
    if (color) mesh.setColorAt(i, new T.Color(color))
  })
  mesh.castShadow = casts
  mesh.receiveShadow = true
  parent.add(mesh)
  return mesh
}

function balloon(group, path, s, side, alt, size, colors) {
  const curve = [
    [0, -0.79],
    [0.057, -0.79],
    [0.064, -0.704],
    [0.049, -0.696],
    [0.069, -0.652],
    [0.102, -0.637],
    [0.12, -0.61],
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
    const y = pos.getY(i)
    const col = new T.Color(
      y < -0.695 ? '#65412c' : y < -0.63 ? '#2f2624' : colors[Math.floor(n / 3) % colors.length],
    )
    col.multiplyScalar(n % 3 === 0 ? 0.58 : 1)
    rgb.push(col.r, col.g, col.b)
  }
  geo.setAttribute('color', new T.Float32BufferAttribute(rgb, 3))
  geo.computeVertexNormals()
  const body = new T.Mesh(geo, new T.MeshStandardMaterial({ vertexColors: true, color: '#efded0' }))
  body.position.copy(path(s, side, alt).pos)
  body.scale.setScalar(size)
  group.add(body)
}

export function buildRoad(scene, track, path, atlas, albedo, normals, scans, art, mirror) {
  const group = new T.Group()
  scene.add(group)
  const rand = seeded(track.sun)
  const end = track.length + 260
  layRoad(group, path, end, track, strip, albedo, normals, art.arm, mirror)
  const parked = highway(group, path, track, batch, strip, albedo, art)
  group.userData.vehicles = [...(track.traffic || []), ...parked]
  const metal = new T.MeshStandardMaterial({ color: 0xffffff, metalness: 0.34, roughness: 0.43 })
  const sections = [],
    flagPositions = []
  const posts = [],
    rails = [],
    banners = [],
    studs = [],
    arrows = [[], []],
    pylons = [],
    hazard = []
  for (const side of [-1, 1]) {
    for (let s = -50; s < end; s += 4) {
      if (side > 0 && (s - 2) % 8 === 0) {
        studs.push([path(s, 0, 0.013), 0.093, 0.027, 0.118])
      }
      if (frontage(s, side) > 0.97) continue
      if ((s - 2) % 16 === 0) {
        posts.push([path(s, side * 7.16, 0.42), 0.13, 1, 0.13, 0, '#faf6e8'])
        posts.push([path(s, side * 7.16, 0.67), 0.135, 0.18, 0.14, 0, '#26252b'])
        posts.push([path(s, side * 7.16, 0.67), 0.14, 0.105, 0.15, 0, '#f8541b'])
      }
      const bend = track.bends.find((b) => s > b.start - 15 && s < b.end + 10 && b.angle * side < 0)
      const guarded = track.rails
        ? track.rails.some((r) => r.side === side && r.start <= s && s < r.end)
        : bend || s < 64 || s > track.length - 65
      if (guarded) {
        sections.push({ s, side, post: posts.length, beam: rails.length })
        posts.push([path(s, side * 7.44, 0.346), 0.135, 0.91, 0.135, 0, '#777875'])
        posts.push([path(s, side * 7.267, 0.61), 0.055, 0.118, 0.125, 0, '#ff9c32'])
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
      if (bend && s % 32 === 2) {
        posts.push([path(s + 0.08, side * 7.48, 0.97), 0.072, 2.14, 0.076, 0, '#8e9296'])
        arrows[side > 0 ? 0 : 1].push([path(s, side * 7.48, 1.53), 0.93, 0.93, 0.05, -side * 0.27])
      }
    }
    for (let s = 7; s < end; s += 18) {
      if (s < track.length - 64 || s > track.length + 12) continue
      const pole = path(s, side * 7.94, 2.36)
      pole.slope = 0
      posts.push([pole, 0.054, 5.06, 0.054, 0, '#393d46'])
      const mount = path(s, side * 7.94, 2.97)
      mount.slope = 0
      flagPositions.push(s)
      banners.push([mount, 0.89, 3.86, 1, -side * 0.54, s % 36 === 7 ? '#ff391d' : '#ffc228'])
    }
  }
  // Static barricades belong only to recorded races from the old rules.
  for (const p of track.barriers || []) {
    hazard.push([path(p.s, p.x, 0.533), 1.76, 0.54, 0.4])
    pylons.push([path(p.s, p.x, 0.25), 1.83, 0.26, 0.61, 0, '#eb4d17'])
    pylons.push([path(p.s, p.x, 0.79), 1.83, 0.12, 0.48, 0, '#d43f18'])
    pylons.push([path(p.s, p.x, 0.07), 2.05, 0.14, 0.94, 0, '#2b2632'])
    for (const x of [-0.64, 0.64]) pylons.push([path(p.s, p.x + x, 0.92), 0.18, 0.15, 0.17, 0, '#ffb80e'])
  }
  const box = new T.BoxGeometry(1, 1, 1)

  batch(group, box, new T.MeshStandardMaterial({ roughness: 0.52 }), pylons, true)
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
  const beams = batch(
    group,
    rail,
    new T.MeshStandardMaterial({ color: '#acaeb1', metalness: 0.76, roughness: 0.39 }),
    rails,
    true,
  )
  const cloth = new T.PlaneGeometry(1, 1, 6, 20)
  const xyz = cloth.attributes.position
  for (let i = 0; i < xyz.count; i++) {
    const u = xyz.getX(i) + 0.5,
      v = xyz.getY(i)
    xyz.setXYZ(
      i,
      u * (1 - 0.32 * (v + 0.5) ** 4),
      v - 0.062 * u * u * (v + 0.5) ** 4,
      u * (0.131 * sin(12 * v + 4 * u) + 0.034 * sin(29 * v)),
    )
  }
  cloth.computeVertexNormals()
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
  const flags = batch(
    group,
    cloth,
    new T.MeshStandardMaterial({ map: flag, side: T.DoubleSide, roughness: 0.88, emissive: '#200a02' }),
    banners,
    true,
  )
  arrows.forEach((rows, i) => {
    const tex = paint(128, 128, (c) => {
      c.fillStyle = '#ffbb00'
      c.fillRect(0, 0, 128, 128)
      c.strokeStyle = '#171621'
      c.lineWidth = 5
      c.strokeRect(4.5, 4.5, 119, 119)
      c.lineWidth = 27
      c.beginPath()
      c.moveTo(i ? 36 : 92, 20)
      c.lineTo(i ? 92 : 36, 64)
      c.lineTo(i ? 36 : 92, 108)
      c.stroke()
    })
    batch(
      group,
      box,
      new T.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: '#665b43', roughness: 0.52 }),
      rows,
      true,
    )
  })
  if (hazard.length) {
    const caution = paint(256, 128, (c) => {
      c.fillStyle = '#fff'
      c.fillRect(0, 0, 256, 128)
      c.fillStyle = '#ff3714'
      c.transform(1, 0, -0.55, 1, 0, 0)
      for (let x = 0; x < 340; x += 80) c.fillRect(x, 0, 44, 128)
    })
    batch(group, box, new T.MeshStandardMaterial({ map: caution }), hazard, true)
  }
  {
    const s = track.length
    // The finish gate is a square steel truss. All braces and uprights share
    // one instanced buffer with the trackside hardware.
    const steel = '#85888b'
    const anchor = (x, y, z) => {
      const p = path(s, x, y)
      p.pos.x -= sin(p.yaw) * z
      p.pos.z += cos(p.yaw) * z
      p.slope = 0
      return p
    }
    const beam = (x, y, z, w, h, d, col = steel, angle = 0) => {
      posts.push([anchor(x, y, z), w, h, d, 0, col, angle])
    }
    for (const side of [-1, 1]) {
      const center = side * 7.98
      beam(center, 0.44, 0, 1.11, 1.14, 1.26, '#33313a')
      beam(center, 0.94, 0, 1.14, 0.17, 1.29, '#fc4c1b')
      for (const z of [-0.46, 0.46]) {
        for (const x of [-0.45, 0.45]) beam(center + x, 3.53, z, 0.098, 6.03, 0.098)
        for (let j = 0; j < 6; j++) {
          beam(center, 0.97 + j * 0.88, z, 0.9, 0.082, 0.082)
          beam(center, 1.42 + j * 0.88, z, 0.061, 1.24, 0.061, steel, ((j % 2 ? 1 : -1) * PI) / 4)
        }
      }
      for (const x of [-0.45, 0.45])
        for (let j = 0; j < 7; j++) beam(center + x, 0.97 + j * 0.88, 0, 0.08, 0.081, 0.93)
    }
    beam(0, 6.41, 0, 16.95, 1.58, 1.14, '#1b1822')
    for (const y of [5.62, 7.21]) beam(0, y, 0, 17.05, 0.084, 1.21)
    for (const x of [-4, 0, 4]) {
      beam(x, 5.36, 0, 1.88, 0.46, 0.49, '#171a1e')
      for (let j = -2; j <= 2; j++) studs.push([anchor(x + j * 0.35, 5.36, 0.258), 0.205, 0.207, 0.065])
    }
    const banner = paint(1536, 128, (c, w, h) => {
      c.fillStyle = '#1d1923'
      c.fillRect(0, 0, w, h)
      c.fillStyle = '#ff5927'
      for (const side of [-1, 1]) {
        c.save()
        c.translate(side > 0 ? 0 : w, 0)
        c.scale(side, 1)
        for (let j = 0; j < 3; j++) {
          c.beginPath()
          c.moveTo(j * 86, 0)
          c.lineTo(j * 86 + 62, 0)
          c.lineTo(j * 86 + 140, 64)
          c.lineTo(j * 86 + 62, h)
          c.lineTo(j * 86, h)
          c.lineTo(j * 86 + 76, 64)
          c.fill()
        }
        c.restore()
      }
      c.fillStyle = '#fff5dd'
      c.textAlign = 'center'
      c.font = 'italic 1000 103px sans-serif'
      c.fillText('FINISH', w / 2, 102)
    })
    const signs = [-1, 1].map((dir) => [anchor(0, 6.405, 0.58 * dir), 16.87, 1.46, 1, dir > 0 ? 0 : PI])
    batch(
      group,
      new T.PlaneGeometry(),
      new T.MeshStandardMaterial({ map: banner, emissiveMap: banner, emissive: '#a39c97', roughness: 0.65 }),
      signs,
    )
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
      new T.MeshStandardMaterial({ map: finish, roughness: 0.74 }),
      2,
      1,
    )
  }
  const supports = batch(group, box, metal, posts, true)
  group.userData.hardware = { sections, beams, supports, flags, flagPositions }
  for (const mesh of [beams, supports, flags]) {
    if (mesh) mesh.userData.base = mesh.instanceMatrix.array.slice()
  }
  batch(
    group,
    box,
    new T.MeshStandardMaterial({ color: '#ffa217', emissive: '#d37706', roughness: 0.34 }),
    studs,
  )
  const sites = planSites(track)
  if (!track.world || track.world === 'dunes')
    canyon(group, path, track, rand, atlas, strip, batch, scans, sites)
  else atlas.dispose()
  if (track.world) scenery(group, track, path, strip, batch, scans, art, sites)
  landmarks(group, track, path, sites, scans)
  if (track.world && track.world !== 'dunes') return group
  const palette = [
    ['#f12451', '#fc7d05', '#fff7c4', '#f42762'],
    ['#05bad5', '#111252', '#fff4bb'],
    ['#ffb914', '#fb4208'],
  ]
  palette.forEach((colors, i) => {
    const s = track.length * (0.14 + i * 0.36)
    const side = (i % 2 ? 1 : -1) * (86 + rand() * 46)
    balloon(group, path, s, side, 69 + rand() * 22, 14 + rand() * 7, colors)
  })
  return group
}
