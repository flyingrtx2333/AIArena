import * as T from '/three.module.min.js'
import { surfaces } from './materials.js'
import { architecture } from './architecture.js'
import { flora } from './flora.js'
import { terrain } from './terrain.js'
import { stalls } from './stalls.js'
import { boats } from './boats.js'
import { daylight, bay } from './light.js'
import { buildings, beds, trees, lights, cafes, harbor, fountain, sites } from './world.js'

const pi = Math.PI
const limestone = 0xdbc5a2,
  bronze = 0x433a31,
  ivory = 0xffedcf

// Batch the repeated quayside and café hardware by material and shape.
function street(scene, m) {
  const batches = new Map(),
    dummy = new T.Object3D()
  const cube = new T.BoxGeometry(),
    cylinder = new T.CylinderGeometry(0.5, 0.5, 1, 16),
    sphere = new T.SphereGeometry(0.5, 12, 8)
  const cap = new T.CylinderGeometry(0.15, 0.5, 1, 8)
  const umbrella = Array.from(
    { length: 12 },
    (_, j) => new T.CylinderGeometry(0.045, 1.42, 0.56, 3, 1, false, (j * pi) / 6, pi / 6)
  )
  const bulb = new T.MeshStandardMaterial({ color: 0xffde9d, emissive: 0xffa43a })
  const water = new T.MeshStandardMaterial({ color: 0x3b8581, metalness: 0.27, roughness: 0.17 })
  function add(shape, mat, c, x, y, z, w, h, d, rx = 0, ry = 0, rz = 0) {
    const key = shape.id + ':' + mat.id
    if (!batches.has(key)) batches.set(key, { shape, mat, items: [] })
    dummy.position.set(x, y, z)
    dummy.rotation.set(rx, ry, rz)
    dummy.scale.set(w, h, d)
    dummy.updateMatrix()
    batches.get(key).items.push([dummy.matrix.clone(), new T.Color(c)])
  }
  const box = (...args) => add(cube, ...args)
  function pole(mat, c, x, y, z, d, h) {
    add(cylinder, mat, c, x, y, z, d, h, d)
  }
  function seat(x, z) {
    const g = new T.Group()
    g.position.set(x, 0, z + 0.48)
    scene.add(g)
    const frame = new T.Group()
    g.add(frame)
    const bar = (object, mat, w, h, d, x, y, z) => {
      const part = new T.Mesh(new T.BoxGeometry(w, h, d), mat)
      part.position.set(x, y, z)
      part.castShadow = part.receiveShadow = true
      object.add(part)
    }
    const iron = m.metal.clone()
    iron.color.setHex(bronze)
    for (const side of [-0.96, 0.96]) {
      for (const dz of [-0.21, 0.21]) bar(frame, iron, 0.065, 0.41, 0.075, side, 0.205, dz)
      bar(frame, iron, 0.08, 0.065, 0.61, side, 0.39, 0)
      bar(frame, iron, 0.065, 0.76, 0.07, side, 0.66, 0.27)
      bar(frame, iron, 0.066, 0.06, 0.6, side, 0.69, 0)
      bar(frame, iron, 0.05, 0.3, 0.05, side, 0.55, -0.21)
    }
    bar(g, m.wood, 2.37, 0.072, 0.58, 0, 0.46, 0)
    for (const y of [0.74, 0.96]) bar(g, m.wood, 2.38, 0.17, 0.065, 0, y, 0.215)
    return g
  }
  const bench = seat(...sites.长椅)
  const haloCanvas = document.createElement('canvas')
  haloCanvas.width = haloCanvas.height = 128
  const ctx = haloCanvas.getContext('2d'),
    gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
  for (const [p, c] of [
    [0, '#ffffed'],
    [0.11, '#ffd88baf'],
    [0.25, '#ffac5466'],
    [0.56, '#fe94311d'],
    [1, '#ee8c1600'],
  ])
    gradient.addColorStop(p, c)
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 128, 128)
  const glow = new T.SpriteMaterial({
    map: new T.CanvasTexture(haloCanvas),
    blending: T.AdditiveBlending,
    depthWrite: false,
  })
  for (const [x, z] of lights) {
    pole(m.metal, bronze, x, 1.98, z, 0.103, 3.96)
    for (const [y, w, h] of [
      [0.14, 0.36, 0.28],
      [0.44, 0.245, 0.52],
      [0.79, 0.17, 0.17],
      [3.54, 0.16, 0.12],
      [3.71, 0.46, 0.09],
      [4.33, 0.59, 0.055],
    ])
      pole(m.metal, bronze, x, y, z, w, h)
    add(cap, m.metal, bronze, x, 4.47, z, 0.68, 0.28, 0.68)
    add(sphere, m.metal, bronze, x, 4.69, z, 0.12, 0.21, 0.12)
    add(cap, bulb, ivory, x, 4.02, z, 0.47, 0.56, 0.47, pi)
    for (const d of [-0.13, 0.13])
      for (const a of [-0.13, 0.13])
        box(m.metal, bronze, x + d, 4.03, z + a, 0.032, 0.59, 0.032, a * 0.98, 0, -d * 0.98)
    const halo = new T.Sprite(glow)
    halo.position.set(x, 4.05, z)
    halo.scale.setScalar(2.9)
    scene.add(halo)
  }
  // Draped festoon cables and individual glass bulbs between the palms.
  for (const z of [-4.6, 4.4, 13.4, 21.4]) {
    const pts = []
    for (let i = 0; i <= 24; i++) {
      const f = i / 24,
        y = 3.72 - 3.35 * f * (1 - f)
      pts.push(new T.Vector3(-8.25 + 16.5 * f, y, z))
      if (i % 2 === 1) {
        pole(m.metal, bronze, pts[i].x, y - 0.065, z, 0.035, 0.145)
        add(sphere, bulb, ivory, pts[i].x, y - 0.177, z, 0.089, 0.141, 0.089)
      }
    }
    scene.add(
      new T.Mesh(
        new T.TubeGeometry(new T.CatmullRomCurve3(pts), 32, 0.011, 5),
        new T.MeshStandardMaterial({ color: bronze })
      )
    )
  }
  // Stone inlays, walkable waterfront and planters.
  for (const { x, z, w, d } of beds) {
    box(m.plain, 0x554532, x, 0.043, z, w, 0.105, d)
    for (const s of [-1, 1]) {
      box(m.stone, ivory, x, 0.11, z + d * 0.5 * s, w + 0.18, 0.22, 0.12)
      box(m.stone, ivory, x + w * 0.5 * s, 0.11, z, 0.12, 0.22, d)
    }
  }
  for (const s of [-1, 1])
    for (const x of [6.23, 6.66]) {
      for (let j = 0; j < 32; j++) box(m.plain, limestone, x * s, -0.023, j - 10, 0.112, 0.047, 0.99)
    }
  for (let j = 0; j < 100; j++) {
    const x = -60.39 + 1.22 * j
    box(m.plain, limestone, x, -0.02, 21.22, 1.213, 0.049, 0.165)
    if (Math.abs(x - harbor.pier) < 2.6) continue
    box(m.stone, ivory, x, -0.038, 33.83, 1.21, 0.194, 0.47)
    if (j % 5 === 0) {
      pole(m.metal, bronze, x, 0.21, 33.87, 0.23, 0.42)
      pole(m.metal, bronze, x, 0.42, 33.87, 0.34, 0.085)
    }
  }
  // Jetty boards and rope collars.
  for (let i = 0; i < 43; i++)
    box(m.wood, i % 5 === 0 ? 0xe4d2b9 : ivory, 7, -0.095, 34.14 + i * 0.295, 5.1, 0.19, 0.289)
  for (const x of [4.6, 9.4]) {
    box(m.wood, 0x96795f, x, -0.3, 40.3, 0.31, 0.3, 12.65)
    for (const z of [34.42, 37, 39.65, 42.3, 45, 46.48]) {
      pole(m.wood, ivory, x, -0.68, z, 0.295, 2.24)
      for (const y of [0.12, 0.18, 0.24]) pole(m.plain, 0xc2a176, x, y, z, 0.345, 0.053)
      pole(m.metal, bronze, x, 0.415, z, 0.34, 0.065)
    }
  }
  for (const [x, z] of cafes) {
    pole(m.metal, bronze, x, 1.35, z, 0.044, 2.7)
    pole(m.metal, bronze, x, 0.08, z, 0.58, 0.16)
    pole(m.wood, ivory, x, 0.78, z, 1, 0.096)
    for (let j = 0; j < 12; j++) {
      const wedge = umbrella[j]
      add(wedge, m.plain, j % 2 ? ivory : x > 0 ? 0x9f3930 : 0x2e716f, x, 2.57, z, 1, 1, 1)
    }
    for (const k of [-1, 1]) {
      pole(m.wood, ivory, x, 0.48, z + 0.89 * k, 0.48, 0.08)
      for (const u of [-0.15, 0.15])
        for (const v of [-0.15, 0.15]) {
          const h = v > 0 ? 0.93 : 0.45
          pole(m.metal, bronze, x + u, h / 2, z + (0.89 + v) * k, 0.03, h)
        }
      box(m.wood, ivory, x, 0.86, z + 1.04 * k, 0.47, 0.23, 0.056)
      pole(m.plain, ivory, x + 0.19 * k, 0.864, z, 0.1, 0.112)
      pole(m.plain, ivory, x + 0.19 * k, 0.831, z, 0.185, 0.014)
    }
  }
  // The workbench faces the workshop entrance.
  for (const x of [-27.4, -24.6])
    for (const z of [16.36, 17.03]) box(m.wood, ivory, x, 0.44, z, 0.14, 0.88, 0.14)
  box(m.wood, ivory, -26, 0.91, 16.7, 3.55, 0.12, 0.94)
  for (let i = 0; i < 4; i++)
    add(cylinder, m.wood, ivory, -26.65, 1.05 + i * 0.16, 16.55, 0.166, 1.82, 0.166, 0, 0, pi / 2)
  box(m.metal, bronze, -25, 1.02, 16.59, 0.44, 0.11, 0.16)
  box(m.wood, ivory, -25, 1.02, 16.89, 0.064, 0.079, 0.6)

  const [x, z] = fountain
  const travertine = m.quay.clone()
  travertine.color.setRGB(1.75, 1.66, 1.54)
  const rim = new T.CylinderGeometry(0.5, 0.5, 1, 64)
  const uv = rim.attributes.uv
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 6, uv.getY(i) * 0.34)
  for (const [r, h, y] of [
    [2.45, 0.12, 0.06],
    [2.22, 0.21, 0.21],
    [2.12, 0.35, 0.42],
    [2.24, 0.15, 0.62],
    [0.52, 0.26, 0.81],
    [0.32, 0.81, 1.24],
    [1.04, 0.14, 1.83],
    [0.21, 0.75, 2.23],
    [0.53, 0.105, 2.68],
  ]) {
    add(rim, travertine, ivory, x, y, z, r * 2, h, r * 2)
  }
  add(rim, water, ivory, x, 0.702, z, 4.09, 0.026, 4.09)
  for (const [radius, y] of [
    [2.166, 0.716],
    [2.26, 0.619],
    [1.03, 1.92],
    [0.53, 2.75],
  ]) {
    const ring = new T.Mesh(new T.TorusGeometry(radius, 0.062, 8, 64), travertine)
    ring.rotation.x = pi / 2
    ring.position.set(x, y, z)
    ring.castShadow = ring.receiveShadow = true
    scene.add(ring)
  }
  add(cap, m.stone, ivory, x, 1.59, z, 1.96, 0.43, 1.96, pi)
  add(cap, m.stone, ivory, x, 2.48, z, 1.03, 0.31, 1.03, pi)
  for (const { shape, mat, items } of batches.values()) {
    const mesh = new T.InstancedMesh(shape, mat, items.length)
    items.forEach(([matrix, color], i) => {
      mesh.setMatrixAt(i, matrix)
      mesh.setColorAt(i, color)
    })
    mesh.castShadow = mat !== bulb
    mesh.receiveShadow = true
    scene.add(mesh)
  }
  const drops = new T.InstancedMesh(
    new T.IcosahedronGeometry(0.024),
    new T.MeshStandardMaterial({ color: 0xbceafd, roughness: 0.085, transparent: true, opacity: 0.71 }),
    420
  )
  drops.frustumCulled = false
  scene.add(drops)
  let lastTime = -1
  return (t, night, built) => {
    bench.children.forEach((mesh, i) => (mesh.visible = i < built))
    glow.opacity = night * 0.9
    bulb.emissiveIntensity = 0.15 + night * 6.2
    water.emissive.setRGB(0.018 * night, 0.31 * night, 0.28 * night)
    if (t === lastTime) return
    lastTime = t
    for (let i = 0; i < drops.count; i++) {
      const a = ((i % 12) * pi) / 6,
        f = (t * 1.16 + i * 0.6283) % 1,
        r = i % 3 ? 0.96 + f * 0.72 : 0.36 * f
      const h = i % 3 ? 1.94 + 0.42 * f - 1.67 * f * f : 2.74 + 1.62 * f - 1.63 * f * f
      dummy.position.set(x + Math.cos(a) * r, h, z + Math.sin(a) * r)
      dummy.rotation.set(0, -a, 0)
      dummy.scale.set(0.76, 1.95, 0.76)
      dummy.updateMatrix()
      drops.setMatrixAt(i, dummy.matrix)
    }
    drops.instanceMatrix.needsUpdate = true
  }
}

export async function landscape(scene, renderer) {
  const m = surfaces(renderer)
  await m.ready
  const light = daylight(renderer, scene, m)
  terrain(scene, m, light.uniforms.night)
  const city = architecture(scene, buildings, m)
  const plants = flora(scene, trees, beds, m)
  const props = street(scene, m)
  stalls(scene, m)
  const port = boats(scene, m)
  const reflect = bay(scene, renderer, light)
  return (t, built, depth, hour, camera, focus, r) => {
    const dark = light.update(hour, focus, r)
    city(t, dark, hour, depth)
    plants(t, dark, depth)
    props(t, dark, built)
    port(t, dark)
    reflect(camera, t)
  }
}
