import * as T from '/three.module.min.js'
import { wildMoves } from './wild.js'

const v = (...args) => new T.Vector3(...args)
const { PI, sin, cos } = Math
const { clamp, lerp } = T.MathUtils
const up = v(0, 1, 0)
const red = 0xbf2027,
  gold = 0xe6a526,
  black = 0x222128,
  silver = 0xa2adb5,
  wood = 0x98532f
export const hasProp = (move) =>
  Object.hasOwn(wildMoves, move) && !['heel', 'elbow', 'flykick', 'banana', 'oil'].includes(move)

// One tile per finish. Use the same surface grain for micro-relief and
// roughness, retaining the base colour under moving cloud and road reflections.
const tiles = new Map()
function finish(color, metal, soft) {
  const kind = metal ? 'brushed' : color === wood ? 'grain' : soft ? 'leather' : 'moulded'
  if (!tiles.has(kind)) {
    const data = new Uint8Array(128 * 128 * 4)
    let seed = 3103
    const noise = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296 - 0.5
    for (let y = 0; y < 128; y++) {
      const brush = noise()
      for (let x = 0; x < 128; x++) {
        const grain =
          kind === 'grain'
            ? 0.42 * sin(1.57 * x + 2 * sin(y * 0.098) + sin(0.39 * x))
            : metal
              ? 0.42 * brush
              : soft
                ? 0.14 * cos(PI * x) * cos(PI * y)
                : 0
        const tone = clamp(Math.round(208 + 68 * (grain + noise())), 130, 255)
        data.set([tone, tone, tone, 255], 4 * (128 * y + x))
      }
    }
    const tile = new T.DataTexture(data, 128, 128)
    tile.wrapS = tile.wrapT = T.RepeatWrapping
    tile.minFilter = T.LinearMipmapLinearFilter
    tile.magFilter = T.LinearFilter
    tile.generateMipmaps = tile.needsUpdate = true
    tiles.set(kind, tile)
  }
  const tile = tiles.get(kind)
  const mat = new T.MeshStandardMaterial({
    color,
    metalness: metal ? 0.83 : 0.025,
    roughness: metal ? 0.39 : color === wood ? 0.81 : soft ? 0.66 : 0.53,
    roughnessMap: tile,
    bumpMap: tile,
    bumpScale: metal ? 0.001 : soft ? 0.004 : 0.002,
    map: color === wood ? tile : null,
  })
  mat.userData.bikeFinish = metal
  return mat
}
export function prepareProp(root, prepare) {
  root.traverse((o) => {
    if (o.isMesh) o.castShadow = o.receiveShadow = true
  })
  prepare?.(root)
}

// Each prop's origin is the glove. Model the striking end along local +Y.
// Build only props actually seen on this side of the rider in this replay.
function make(move) {
  const root = new T.Group()
  root.name = 'wild-' + move
  const materials = new Map()
  function part(geometry, color, x, y, z = 0) {
    if (!materials.has(color)) {
      const metal = color === silver || (move === 'pan' && color === black)
      const soft = color === black || move === 'glove' || move === 'chair' || move === 'plunger'
      const material = finish(color, metal, soft)
      if (move === 'fan') material.side = T.DoubleSide
      materials.set(color, material)
    }
    const mesh = new T.Mesh(geometry, materials.get(color))
    mesh.position.set(x, y, z)
    root.add(mesh)
    return mesh
  }
  const cylinder = (color, top, bottom, length, y, x = 0) =>
    part(new T.CylinderGeometry(top, bottom, length, 20), color, x, y)
  const box = (color, w, h, depth, x, y, z) => part(new T.BoxGeometry(w, h, depth), color, x, y, z)
  const oval = (color, w, h, depth, x, y, z) => {
    const mesh = part(new T.SphereGeometry(1, 18, 12), color, x, y, z)
    mesh.scale.set(w, h, depth)
    return mesh
  }
  const handle = (length, color = wood) => {
    cylinder(color, 0.028, 0.025, length + 0.1, (length - 0.1) / 2)
    cylinder(black, 0.032, 0.032, 0.24, 0.01)
  }
  let animate
  if (move === 'pan') {
    handle(0.45, silver)
    cylinder(black, 0.26, 0.22, 0.077, 0.59).rotation.x = PI / 2
    part(new T.TorusGeometry(0.259, 0.012, 6, 32), silver, 0, 0.59, 0.039)
    cylinder(silver, 0.186, 0.182, 0.012, 0.59).rotation.x = PI / 2
    root.children.at(-1).position.z = -0.042
    for (const r of [0.108, 0.128, 0.15, 0.176])
      part(new T.TorusGeometry(r, 0.003, 6, 36), black, 0, 0.59, -0.049)
    for (const d of [-1, 1]) oval(silver, 0.012, 0.012, 0.006, d * 0.035, 0.419, 0.041)
  } else if (move === 'mallet') {
    handle(0.71, gold)
    cylinder(red, 0.16, 0.16, 0.55, 0.73).rotation.z = PI / 2
    for (const d of [-1, 1]) {
      for (let i = 0; i < 3; i++)
        cylinder(i === 1 ? red : gold, 0.215, 0.215, 0.073, 0.73, d * (0.24 + i * 0.074)).rotation.z = PI / 2
    }
  } else if (move === 'chair') {
    box(silver, 0.54, 0.045, 0.047, 0, 0)
    for (const d of [-1, 1]) {
      cylinder(silver, 0.021, 0.021, 1.03, 0.46, d * 0.25)
      for (const h of [0.07, 0.17, 0.44, 0.72]) oval(silver, 0.014, 0.014, 0.007, d * 0.184, h, 0.033)
      const leg = cylinder(silver, 0.018, 0.018, 0.62, 0.655, d * 0.205)
      leg.position.z = -0.076
      leg.rotation.x = -0.16
      cylinder(black, 0.034, 0.034, 0.074, 0.36, d * 0.227).rotation.z = PI / 2
      box(black, 0.05, 0.08, 0.05, d * 0.25, 0.96)
    }
    box(0x235187, 0.48, 0.21, 0.06, 0, 0.12)
    box(0x235187, 0.46, 0.43, 0.067, 0, 0.57)
    for (const d of [-1, 1]) oval(0x235187, 0.222, 0.211, 0.028, 0, 0.57, d * 0.029)
    box(silver, 0.48, 0.038, 0.04, 0, 0.86)
  } else if (move === 'wrench') {
    box(silver, 0.091, 0.64, 0.052, 0, 0.2)
    box(red, 0.1, 0.31, 0.066, 0, 0.035)
    part(new T.TorusGeometry(0.125, 0.049, 6, 18, PI * 1.45), silver, 0, 0.565).rotation.z = PI * 0.77
  } else if (move === 'cone') {
    cylinder(0xff5906, 0.22, 0.038, 0.72, 0.3)
    for (const y of [0.2, 0.415]) cylinder(0xfff9e4, 0.07 + y * 0.253, 0.045 + y * 0.253, 0.1, y)
    box(black, 0.51, 0.056, 0.51, 0, 0.68)
  } else if (move === 'fish') {
    for (const d of [-1, 1]) {
      oval(0x1466a0, 0.072, 0.17, 0.038, d * 0.07, 0.005).rotation.z = d * 0.54
      oval(0xffca43, 0.06, 0.15, 0.047, d * 0.137, 0.42).rotation.z = -d * 0.5
      oval(0xffffff, 0.058, 0.058, 0.025, 0.046, 0.651, d * 0.079)
      oval(black, 0.026, 0.026, 0.014, 0.048, 0.66, d * 0.104)
    }
    oval(0x2ea7cf, 0.18, 0.384, 0.107, 0, 0.433)
    oval(0xb9f1ec, 0.098, 0.31, 0.092, -0.074, 0.44)
    oval(red, 0.057, 0.03, 0.06, -0.01, 0.81)
  } else if (move === 'glove') {
    cylinder(black, 0.08, 0.055, 0.25, 0.025)
    const points = Array.from({ length: 113 }, (_, i) =>
      v(0.066 * cos((i * PI) / 7), i / 112, 0.066 * sin((i * PI) / 7)),
    )
    const coil = part(new T.TubeGeometry(new T.CatmullRomCurve3(points), 112, 0.016, 6), silver, 0, 0.11)
    const cuff = cylinder(0xfff3db, 0.14, 0.12, 0.13, 0)
    const fist = oval(red, 0.21, 0.22, 0.169, 0, 0)
    const thumb = oval(red, 0.086, 0.138, 0.101, 0.166, 0)
    animate = (s, distance) => {
      const rebound = 0.046 * sin(s.age * 61) * s.counter
      const y = lerp(0.29, Math.max(0.31, distance - 0.32), s.drive) + rebound
      fist.scale.y = 0.22 - 0.036 * s.drive + rebound * 0.5
      coil.scale.y = y - 0.11
      cuff.position.y = y
      fist.position.y = y + 0.18
      thumb.position.y = y + 0.105
    }
  } else if (move === 'plunger') {
    handle(1.06)
    cylinder(red, 0.194, 0.048, 0.22, 1.13)
    cylinder(0x961824, 0.21, 0.21, 0.046, 1.245)
  } else if (move === 'broom') {
    handle(1.25)
    box(red, 0.57, 0.09, 0.13, 0, 1.28)
    for (let j = -4; j <= 4; j++)
      box(j % 2 ? gold : 0xffd75e, 0.062, 0.235, 0.106, j * 0.066, 1.44).rotation.z = -j * 0.022
  } else if (move === 'fan') {
    part(new T.RingGeometry(0.18, 0.68, 24, 1, PI * 0.12, PI * 0.76), red, 0, 0)
    for (let j = -5; j <= 5; j++) {
      const angle = j * PI * 0.076
      box(gold, 0.02, 0.7, 0.03, -0.35 * sin(angle), 0.35 * cos(angle)).rotation.z = angle
    }
    animate = (s) => {
      root.scale.x = 0.15 + 0.85 * s.thrust
    }
  }
  return { root, animate }
}

export function helmetCone(head, prepare) {
  let cone
  return (age) => {
    if (age == null) {
      if (cone) cone.visible = false
      return
    }
    if (!cone) {
      cone = make('cone').root
      cone.scale.setScalar(1.12)
      head.add(cone)
      prepareProp(cone, prepare)
    }
    cone.visible = true
    cone.rotation.set(PI - 0.11, 0, 0.08 + 0.29 * sin(age * 32) * Math.exp(-age * 6) + 0.055 * sin(age * 12))
    cone.position.set(
      0,
      0.65 + 0.32 * Math.exp(-age * 24) + 0.07 * Math.abs(sin(age * 30)) * Math.exp(-age * 8),
      0.01,
    )
  }
}

export function props(lean, prepare) {
  const cache = new Map()
  let active
  return (strike, hand, d) => {
    if (active) active.visible = false
    if (
      !strike ||
      (strike.age >= 0 && (strike.release || strike.taken)) ||
      !hasProp(strike.move) ||
      strike.chamber < 0.08
    )
      return
    const { move, drive, twist, counter, z } = strike
    if (!cache.has(move)) {
      const prop = make(move)
      lean.add(prop.root)
      prepareProp(prop.root, prepare)
      cache.set(move, prop)
    }
    const { root, animate } = cache.get(move)
    active = root
    root.visible = true
    root.position.copy(hand)
    const thrust = ['glove', 'plunger', 'cone'].includes(move)
    const low = move === 'broom'
    const target = v(d * (strike.range ?? strike.reach), strike.y, z)
      .applyAxisAngle(v(0, 0, 1), -lean.rotation.z)
      .sub(hand)
    const axis = v(d * 0.43, low ? -0.25 : thrust ? 0.22 : 1, low ? 1 : 0.62 * twist)
    if (move === 'chair' || move === 'mallet') axis.set(d * 0.17, 1, 0.6 * twist)
    if (move === 'pan' || move === 'fish') axis.z += 0.87 * twist
    axis.lerp(target.clone().normalize(), drive)
    if (move === 'cone' && strike.release) axis.lerp(v(0, -1, 0), drive ** 2)
    if (strike.catchGrip) axis.lerp(v(d, 0.22, 0), strike.catchGrip)
    axis.z -= counter * (thrust ? 0.1 : 0.81)
    axis.x = d * Math.max(0.11, d * axis.x)
    axis.normalize()
    if (['chair', 'fan', 'fish', 'pan', 'wrench'].includes(move)) {
      // Keep the broad face across the swing, including very close rear targets.
      const across = v(axis.y, -axis.x, 0).normalize()
      root.quaternion.setFromRotationMatrix(
        new T.Matrix4().makeBasis(across, axis, v().crossVectors(across, axis)),
      )
    } else root.quaternion.setFromUnitVectors(up, axis)
    if (move === 'pan') root.rotateY(0.58 * drive + 0.17 * sin(strike.age * 52) * counter)
    if (move === 'chair') root.rotateY(0.42 * twist - 0.59 * drive)
    if (move === 'mallet') root.rotateY(PI / 2)
    if (move === 'fish') root.rotateZ(0.25 * sin(22 * strike.age) * counter)
    animate?.(strike, clamp(target.length(), 0.35, 3.2))
  }
}
