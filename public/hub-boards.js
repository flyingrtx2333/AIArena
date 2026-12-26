import * as THREE from './three.module.min.js'
import { junqi, junqiFallback } from './games/junqi/showcase.js'
import { ease, clamp, tau, random } from './hub-draw.js'

// Share one WebGL context. Composite to the lobby canvas for crossfades.
export function createBoards() {
  const canvas = document.createElement('canvas')
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: true })
  if (!gl) return fallback
  const renderer = new THREE.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true })
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  const worlds = {}
  const factories = { tank: battlefield, junqi: () => junqi({ room, box, disk, flare, solid }) }
  return (ctx, w, h, id) => {
    const world = (worlds[id] ??= (factories[id] || chessboard)())
    const { camera, scene } = world
    if (canvas.width !== w || canvas.height !== h) renderer.setSize(w, h, false)
    const aspect = w / h
    const span = Math.max(world.span, world.size / aspect)
    camera.top = span / 2
    camera.bottom = -span / 2
    camera.left = (-span * aspect) / 2
    camera.right = (span * aspect) / 2
    camera.updateProjectionMatrix()
    return (t, x, y) => {
      const az = world.angle + Math.sin(0.24 * t) * 0.125 + x * 0.12
      const pitch = world.pitch + clamp((1.85 - aspect) * 0.8) * 0.42 + 0.024 * Math.cos(0.44 * t) - y * 0.035
      const distance = 28
      camera.position.set(Math.sin(az) * distance, Math.tan(pitch) * distance, Math.cos(az) * distance)
      camera.lookAt(0, world.center, 0)
      world.animate(t)
      renderer.render(scene, camera)
      ctx.drawImage(canvas, 0, 0, w, h)
    }
  }
}

function group(parent, x = 0, y = 0, z = 0) {
  const obj = new THREE.Group()
  obj.position.set(x, y, z)
  parent.add(obj)
  return obj
}
const cube = new THREE.BoxGeometry()
const cylinder = new THREE.CylinderGeometry(1, 1, 1, 32)
const sphere = new THREE.SphereGeometry(1, 24, 16)
const paints = new Map()
function paint(color) {
  if (!paints.has(color))
    paints.set(color, new THREE.MeshStandardMaterial({ color, roughness: 0.57, metalness: 0.23 }))
  return paints.get(color)
}
function solid(color) {
  const key = 'light-' + color
  if (!paints.has(key)) paints.set(key, new THREE.MeshBasicMaterial({ color }))
  return paints.get(key)
}
function mesh(parent, geometry, material, x, y, z) {
  const obj = new THREE.Mesh(geometry, material.isMaterial ? material : paint(material))
  obj.position.set(x, y, z)
  obj.castShadow = !material.isMeshBasicMaterial
  obj.receiveShadow = true
  parent.add(obj)
  return obj
}
function box(parent, x, y, z, w, h, d, mat) {
  const obj = mesh(parent, cube, mat, x, y, z)
  obj.scale.set(w, h, d)
  return obj
}
function disk(parent, x, y, z, r, h, mat) {
  const obj = mesh(parent, cylinder, mat, x, y, z)
  obj.scale.set(r, h, r)
  return obj
}
function room(key, fill, rim) {
  const scene = new THREE.Scene()
  const camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 90)
  const sun = new THREE.DirectionalLight(key, 3)
  sun.position.set(-6, 12, 4)
  sun.castShadow = true
  sun.shadow.mapSize.set(1024, 1024)
  Object.assign(sun.shadow.camera, { left: -10, right: 10, top: 10, bottom: -10, near: 0.1, far: 40 })
  sun.shadow.normalBias = 0.011
  sun.shadow.bias = -0.0003
  const bounce = new THREE.DirectionalLight(rim, 3.2)
  bounce.position.set(3, 4, -6)
  scene.add(sun, bounce, new THREE.HemisphereLight(fill, 0x383747, 1.25))
  return { scene, camera }
}
let lightMap
function flare(parent, color, size) {
  if (!lightMap) {
    const img = document.createElement('canvas')
    img.width = img.height = 128
    const c = img.getContext('2d')
    const shade = c.createRadialGradient(64, 64, 0, 64, 64, 64)
    for (const [v, a] of [
      [0, 1],
      [0.1, 0.74],
      [0.24, 0.31],
      [0.5, 0.09],
      [1, 0],
    ])
      shade.addColorStop(v, 'rgba(255,255,255,' + a + ')')
    c.fillStyle = shade
    c.fillRect(0, 0, 128, 128)
    lightMap = new THREE.CanvasTexture(img)
  }
  const s = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: lightMap,
      color,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
    }),
  )
  s.scale.setScalar(size)
  parent.add(s)
  return s
}

function tankModel(scene, color) {
  const base = group(scene)
  const bright = solid(color)
  for (const sign of [-1, 1]) {
    const x = sign * 0.47
    box(base, x, 0.207, 0, 0.31, 0.39, 1.53, 0x161a23)
    for (let j = -4; j <= 4; j++) {
      box(base, x, 0.415, j * 0.166, 0.335, 0.052, 0.132, 0x414754)
      const wheel = disk(base, x + sign * 0.13, 0.194, j * 0.16, 0.13, 0.1, 0x353a47)
      wheel.rotation.z = Math.PI / 2
    }
    box(base, x, 0.482, 0.02, 0.3, 0.08, 1.35, color)
    box(base, x, 0.425, 0.75, 0.19, 0.09, 0.054, solid(0xff3221))
    box(base, x, 0.46, -0.72, 0.19, 0.09, 0.04, solid(0xffeeb1))
    const light = flare(base, 0xffefb8, 0.64)
    light.position.set(x, 0.47, -0.76)
    const trackLight = flare(base, color, 1.4)
    trackLight.position.set(x, 0.2, 0)
    trackLight.material.opacity = 0.42
  }
  box(base, 0, 0.39, 0, 0.88, 0.42, 1.37, color)
  for (let i = 0; i < 4; i++) box(base, 0, 0.609, 0.42 + i * 0.064, 0.44, 0.035, 0.038, 0x232735)
  const turret = group(base, 0, 0.62, 0)
  disk(turret, 0, 0.05, 0, 0.41, 0.13, 0x191c27)
  box(turret, 0, 0.24, 0, 0.78, 0.33, 0.79, color)
  disk(turret, 0, 0.42, 0, 0.24, 0.08, 0x27303a)
  disk(turret, 0, 0.48, 0, 0.185, 0.039, color)
  box(turret, 0, 0.24, 0.401, 0.48, 0.073, 0.03, bright)
  const gun = group(turret, 0, 0.26, -0.32)
  disk(gun, 0, 0, -0.57, 0.075, 1.19, 0x667080).rotation.x = Math.PI / 2
  box(gun, 0, 0, -1.12, 0.19, 0.18, 0.31, 0x202736)
  box(gun, 0, 0, -1.19, 0.2, 0.2, 0.05, bright)
  box(gun, 0, 0, -0.18, 0.25, 0.24, 0.48, color)
  return { base, turret, gun }
}

function battlefield() {
  const { scene, camera } = room(0xffead5, 0xbfd4ff, 0x93caff)
  const edge = solid(0x586478)
  box(scene, 0, -0.26, 0, 13.15, 0.31, 13.15, 0x1e2330)
  for (let i = -6; i <= 6; i++)
    for (let j = -6; j <= 6; j++) {
      const slab = box(scene, i, -0.08, j, 0.977, 0.14, 0.977, (i + j) % 2 ? 0x171c25 : 0x151923)
      slab.castShadow = false
    }
  const rng = random(47)
  for (let k = 0; k < 4; k++) {
    const section = group(scene)
    section.rotation.y = (k * Math.PI) / 2
    box(section, 0, -0.08, 6.54, 13.1, 0.07, 0.04, edge)
    for (let j = -6; j <= 6; j++) box(section, j, 0.012, 6.48, 0.27, 0.018, 0.025, solid(0xff8851))
    for (const [x, z] of [
      [5, 5],
      [5, 4],
      [5, 3],
      [4, 5],
      [3, 5],
      [2, 2],
      [3, 2],
      [2, 3],
      [0, 6],
      [-1, 6],
      [-4, 2],
    ]) {
      if (x === 5 || z === 6) {
        box(section, x, 0.42, z, 0.96, 0.86, 0.96, 0x4a5360)
        box(section, x, 0.865, z, 0.78, 0.046, 0.78, 0x333d4f)
        box(section, x, 0.9, z, 0.38, 0.015, 0.05, edge)
      } else {
        for (let row = 0; row < 3; row++)
          for (let b = 0; b < 2; b++) {
            const blk = box(
              section,
              x + (b - 0.5) * 0.49,
              0.122 + row * 0.25,
              z,
              0.468,
              0.232,
              0.953,
              rng() > 0.5 ? 0x874633 : 0xa55b3c,
            )
            blk.rotation.y = (rng() - 0.5) * 0.08
          }
      }
    }
    for (let i = 0; i < 24; i++) {
      const r = 0.07 + rng() * 0.1
      const rubble = box(section, 3 + rng() * 1.4, r / 2, 2.8 + rng() * 1.1, r, r, r, 0x594438)
      rubble.rotation.y = rng() * tau
    }
  }
  const colors = [0x1fd0cd, 0xffad38, 0xff5145, 0x7d75fc]
  const units = colors.map((color, i) => {
    const model = tankModel(scene, color)
    const shot = group(scene)
    box(shot, 0, 0, 0.45, 0.055, 0.054, 1.15, solid(0xfff7d3))
    flare(shot, 0xff8412, 1.3)
    const flash = flare(scene, 0xff912b, 2)
    const spark = group(scene)
    for (let j = 0; j < 21; j++) {
      const shard = box(spark, 0, 0, 0, 0.04, 0.04, 0.22, solid(j % 2 ? 0xffc163 : 0xff6324))
      shard.rotation.y = j * 2.4
    }
    model.base.rotation.y = (i * Math.PI) / 2
    return { ...model, shot, flash, spark }
  })
  const explosion = new THREE.PointLight(0xff803c, 0, 4)
  scene.add(explosion)
  const animate = (t) => {
    units.forEach(({ base }, i) => {
      const a = (i * Math.PI) / 2
      const z = 3.9 + 0.81 * Math.sin(1.21 * t + i * 2.7)
      base.position.set(z * Math.sin(a), 0, z * Math.cos(a))
    })
    explosion.intensity = 0
    units.forEach(({ base, turret, gun, shot, flash, spark }, i) => {
      const target = units[(i + 2) % 4].base
      const f = (t + i * 1.07 + 0.28) % 4.28
      const distance = base.position.distanceTo(target.position)
      turret.rotation.y = 0.05 * Math.sin(t * 2 + i) * ease(f - 0.9)
      gun.position.z = -0.32 + 0.22 * (1 - ease(f * 3))
      shot.visible = f < 0.55
      shot.rotation.y = base.rotation.y
      const travel = 1.57 + (distance - 2.15) * clamp(f / 0.55)
      shot.position.copy(base.position).lerp(target.position, travel / distance)
      shot.position.y = 0.88
      flash.position.copy(shot.position)
      const hit = clamp((f - 0.55) / 0.62)
      const light = f < 0.55 ? 1 - ease(f * 4) : 1 - ease(hit)
      flash.material.opacity = light
      flash.scale.setScalar(f < 0.55 ? 2.7 : 3.9 + hit)
      if (light > 0) {
        explosion.position.copy(flash.position)
        explosion.position.y += 0.65
        explosion.intensity = light * 8
      }
      spark.visible = hit > 0 && hit < 1
      if (!spark.visible) return
      spark.position.copy(shot.position)
      spark.children.forEach((shard, k) => {
        const r = hit * (1 + (k % 5) * 0.48)
        shard.scale.z = 1 - hit
        shard.position.set(Math.sin(k * 2.4) * r, hit * (5 + (k % 4) - 8 * hit), Math.cos(k * 2.4) * r)
      })
    })
  }
  return { scene, camera, animate, span: 9.25, size: 20.5, pitch: 0.38, angle: 0.66, center: 0.31 }
}

const profiles = {
  pawn: [
    [0.23, 0.16],
    [0.2, 0.22],
    [0.14, 0.24],
    [0.108, 0.42],
    [0.134, 0.48],
    [0.19, 0.51],
    [0.18, 0.56],
    [0.09, 0.58],
  ],
  bishop: [
    [0.26, 0.16],
    [0.22, 0.24],
    [0.16, 0.28],
    [0.1, 0.61],
    [0.17, 0.75],
    [0.23, 0.78],
    [0.23, 0.84],
    [0.14, 0.87],
    [0.184, 1],
    [0.15, 1.11],
    [0.028, 1.26],
  ],
  rook: [
    [0.27, 0.17],
    [0.24, 0.26],
    [0.2, 0.32],
    [0.2, 0.66],
    [0.28, 0.72],
    [0.28, 0.8],
    [0.14, 0.82],
  ],
  queen: [
    [0.29, 0.15],
    [0.29, 0.25],
    [0.18, 0.32],
    [0.12, 0.76],
    [0.19, 0.94],
    [0.27, 0.99],
    [0.27, 1.045],
    [0.17, 1.09],
    [0.27, 1.32],
    [0.15, 1.34],
    [0.09, 1.39],
  ],
  king: [
    [0.3, 0.16],
    [0.285, 0.25],
    [0.18, 0.35],
    [0.14, 0.84],
    [0.2, 0.99],
    [0.27, 1.04],
    [0.27, 1.1],
    [0.16, 1.13],
    [0.24, 1.31],
    [0.17, 1.37],
    [0.08, 1.4],
  ],
  knight: [
    [0.27, 0.16],
    [0.25, 0.21],
    [0.22, 0.24],
    [0, 0.24],
  ],
}
function chessboard() {
  const { scene, camera } = room(0xfff3d8, 0xe2eeff, 0xa3caff)
  const copper = paint(0xaf8650)
  const ivory = new THREE.MeshStandardMaterial({ color: 0xf1d9ac, roughness: 0.3, metalness: 0.18 })
  const ebony = new THREE.MeshStandardMaterial({ color: 0x29324b, roughness: 0.24, metalness: 0.27 })
  const key = new THREE.DirectionalLight(0xffbd7e, 2.1)
  key.position.set(-8, 2, -4)
  scene.add(key)
  box(scene, 0, -0.25, 0, 8.36, 0.27, 8.36, 0x131722)
  box(scene, 0, -0.131, 0, 8.29, 0.05, 8.29, copper)
  box(scene, 0, -0.093, 0, 8.25, 0.06, 8.25, 0x12151e)
  for (let i = 0; i < 8; i++)
    for (let j = 0; j < 8; j++) {
      const tile = box(scene, i - 3.5, -0.044, j - 3.5, 0.995, 0.088, 0.995, (i + j) % 2 ? 0x394152 : 0xb3b2af)
      tile.castShadow = false
    }
  const pieces = {}
  for (const [name, coords] of Object.entries(profiles)) {
    const base = name === 'pawn' ? 0.266 : 0.327
    const profile = [[0, 0], [base, 0], [base, 0.087], [base - 0.02, 0.14], ...coords, [0, coords.at(-1)[1]]]
    pieces[name] = new THREE.LatheGeometry(
      profile.map(([r, y]) => new THREE.Vector2(r, y)),
      36,
    )
  }
  const horse = new THREE.Shape()
  horse.moveTo(-0.28, 0.21)
  horse.bezierCurveTo(-0.35, 0.6, -0.36, 1.03, 0.084, 1.095)
  horse.lineTo(0.16, 1.235)
  horse.lineTo(0.215, 1.026)
  horse.lineTo(0.454, 0.744)
  horse.lineTo(0.382, 0.616)
  horse.lineTo(0.132, 0.68)
  horse.bezierCurveTo(-0.06, 0.54, 0.22, 0.43, 0.24, 0.21)
  horse.closePath()
  const head = new THREE.ExtrudeGeometry(horse, {
    depth: 0.152,
    bevelSize: 0.044,
    bevelThickness: 0.05,
    bevelSegments: 4,
  })
  const actors = []
  const row = ['rook', 'knight', 'bishop', 'queen', 'king', 'bishop', 'knight', 'rook']
  for (const side of [1, -1]) {
    const mat = side > 0 ? ivory : ebony
    function piece(file, rank, name) {
      const body = group(scene, file - 3.5, 0, side * (3.5 - rank))
      mesh(body, pieces[name], mat, 0, 0, 0)
      disk(body, 0, 0.086, 0, name === 'pawn' ? 0.271 : 0.33, 0.022, copper)
      if (name === 'pawn' || name === 'queen' || name === 'bishop') {
        const ball = mesh(body, sphere, mat, 0, { pawn: 0.715, queen: 1.422, bishop: 1.26 }[name], 0)
        ball.scale.setScalar({ pawn: 0.181, queen: 0.09, bishop: 0.047 }[name])
      }
      if (name === 'rook' || name === 'queen') {
        const rook = name === 'rook'
        for (let j = 0; j < 8; j++) {
          const a = (j * tau) / 8
          const detail = box(
            body,
            0.224 * Math.sin(a),
            rook ? 0.864 : 1.34,
            0.224 * Math.cos(a),
            rook ? 0.114 : 0.043,
            0.124,
            rook ? 0.119 : 0.042,
            mat,
          )
          detail.rotation.y = a
        }
      }
      if (name === 'king') {
        box(body, 0, 1.51, 0, 0.075, 0.3, 0.07, mat)
        box(body, 0, 1.55, 0, 0.24, 0.065, 0.07, mat)
      }
      if (name === 'knight') {
        mesh(body, head, mat, 0, 0, -0.076)
        for (const s of [-1, 1]) mesh(body, sphere, copper, 0.136, 0.938, 0.128 * s).scale.setScalar(0.032)
        body.rotation.y = (side * Math.PI) / 2
      }
      return body
    }
    for (let file = 0; file < 8; file++) {
      const advanced = file === (side === 1 ? 4 : 3)
      piece(file, advanced ? 3 : 1, 'pawn')
      const moving = file === (side === 1 ? 6 : 1)
      const body = piece(file, 0, row[file])
      if (moving) {
        const start = body.position.clone()
        const end = new THREE.Vector3(start.x - side, 0, start.z - 2 * side)
        const glow = flare(scene, side === 1 ? 0xffc370 : 0x5be1ff, 2.3)
        const marker = box(scene, 0, 0.01, 0, 0.984, 0.012, 0.984, solid(side === 1 ? 0xd29654 : 0x4596b4))
        actors.push({ body, start, end, glow, marker })
      }
    }
  }
  function animate(t) {
    actors.forEach(({ body, start, end, glow, marker }, i) => {
      const f = (t + 8.7 - 2 * i) % 8
      const a = ease(f / 1.38) - ease((f - 4) / 1.38)
      body.position.copy(start).lerp(end, a)
      body.position.y = 4 * a * (1 - a) * 0.76
      const target = f < 4 ? end : start
      marker.position.set(target.x, 0.01, target.z)
      marker.visible = f % 4 < 2
      glow.position.set(target.x, 0.09, target.z)
      glow.material.opacity = marker.visible ? 0.72 * Math.sin(((f % 4) * Math.PI) / 2) : 0
    })
  }
  return { scene, camera, animate, span: 6.96, size: 12.72, pitch: 0.41, angle: 0.48, center: 0.45 }
}

// Lightweight alternate projection for browsers with no WebGL 2 context.
function fallback(c, w, h, id) {
  if (id === 'junqi') return junqiFallback(c, w, h)
  const chess = id === 'chess',
    n = chess ? 8 : 13
  const unit = (Math.min(w, h) * 0.89) / n
  return (t) => {
    c.translate(w / 2, h / 2)
    c.rotate(Math.sin(t * 0.38) * 0.06)
    c.scale(unit, unit)
    c.translate(-n / 2, -n / 2)
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.font = '48px serif'
    for (let x = 0; x < n; x++)
      for (let y = 0; y < n; y++) {
        c.fillStyle = (x + y) % 2 ? '#1d2431' : '#3e495a'
        c.fillRect(x, y, 0.98, 0.98)
        if (chess && (y < 2 || y > 5)) {
          const knight = x === 1 && y === 0
          const a = knight ? 0.5 - 0.5 * Math.cos(t) : 0
          c.save()
          c.translate(x + 0.49 + a, y + 0.51 + 2 * a)
          c.scale(0.017, 0.017)
          c.fillStyle = y < 2 ? '#9acedc' : '#ffe3b6'
          c.fillText(y === 1 || y === 6 ? '♟' : '♜♞♝♛♚♝♞♜'[x], 0, 0)
          c.restore()
        }
      }
    if (!chess)
      for (let i = 0; i < 4; i++) {
        c.save()
        c.translate(6.5, 6.5)
        c.rotate((i * Math.PI) / 2)
        c.translate(0, 4 + Math.sin(t + i))
        c.fillStyle = ['#6ff3df', '#efa448', '#e5423f', '#8d88fc'][i]
        c.fillRect(-0.58, -0.65, 1.16, 1.3)
        c.fillRect(-0.12, -1.31, 0.24, 1.2)
        c.fillRect(-0.08, -1.4 - ((t * 4 + i * 2) % 5), 0.16, 0.4)
        c.restore()
      }
  }
}
