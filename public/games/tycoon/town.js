// Batch the miniature buildings and vegetation by shape, with a separate pivot for the boat.
import * as T from '/three.module.min.js'

const pi = Math.PI
const white = '#fff7db',
  gold = '#e9ad59',
  blue = '#1e567c',
  red = '#dd583e'
const wood = '#aa6741'
const shapes = {
  dome: new T.SphereGeometry(0.5, 14, 7, 0, 2 * pi, 0, pi / 2),
  spire: new T.ConeGeometry(0.707, 1, 4).rotateY(pi / 4),
  leaf: new T.SphereGeometry(0.5, 7, 4),
  hull: new T.CylinderGeometry(0.5, 0.31, 1, 14),
  parasol: new T.ConeGeometry(0.5, 1, 3, 1, true, 0, pi / 3),

  box: new T.BoxGeometry(),
  ball: new T.SphereGeometry(0.5, 10, 7),
  rock: new T.DodecahedronGeometry(0.52, 0),
  cylinder: new T.CylinderGeometry(0.5, 0.5, 1, 16),
  cone: new T.ConeGeometry(0.5, 1, 16),
  hip: new T.CylinderGeometry(0.3, 0.7, 1, 4).rotateY(pi / 4),
  ring: new T.TorusGeometry(0.48, 0.018, 6, 48),
}
const paint = new T.MeshStandardMaterial({ roughness: 0.74 })
const scratch = new T.Object3D()
const tint = new T.Color()

export function kit(parent) {
  const batches = new Map()
  function part(shape, color, x, y, z, w, h = w, d = w, rz = 0, rx = 0, ry = 0) {
    scratch.position.set(x, y, z)
    scratch.rotation.set(rx, ry, rz, 'YXZ')
    scratch.scale.set(w, h, d)
    scratch.updateMatrix()
    if (!batches.has(shape)) batches.set(shape, [])
    const instance = scratch.matrix.clone()
    batches.get(shape).push([instance, color])
    return instance
  }
  // Bake nested scale and orientation into each instance so a whole street
  // can share one draw call per shape, including rotated shopfronts.
  function local(x, y, z, scale = 1, yaw = 0) {
    const transform = new T.Matrix4()
      .makeRotationY(yaw)
      .scale(new T.Vector3(scale, scale, scale))
      .setPosition(x, y, z)
    const child = (...args) => {
      part(...args).premultiply(transform)
    }
    return { part: child }
  }
  function finish() {
    for (const [key, parts] of batches) {
      const mesh = new T.InstancedMesh(shapes[key], paint, parts.length)
      parts.forEach(([m, c], i) => {
        mesh.setMatrixAt(i, m)
        mesh.setColorAt(i, tint.set(c))
      })
      mesh.castShadow = mesh.receiveShadow = true
      parent.add(mesh)
    }
    batches.clear()
  }
  function pole(color, a, b, r) {
    const delta = new T.Vector3(...b).sub(new T.Vector3(...a))
    const mid = new T.Vector3(...a).addScaledVector(delta, 0.5)
    const rotation = new T.Euler().setFromQuaternion(
      new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), delta.clone().normalize()),
      'YXZ',
    )
    part('cylinder', color, ...mid.toArray(), r, delta.length(), r, rotation.z, rotation.x, rotation.y)
  }
  return { part, pole, local, finish }
}
export function flag(k, x, y, z, s, color = red) {
  k.part('cylinder', white, x, y + 0.2 * s, z, 0.024 * s, 0.42 * s)
  k.part('ball', gold, x, y + 0.42 * s, z, 0.065 * s)
  k.part('cone', color, x + 0.125 * s, y + 0.32 * s, z, 0.17 * s, 0.28 * s, 0.045 * s, -pi / 2)
}
export function lighthouse(k, x, y, z, s) {
  const p = k.part
  for (let i = 0; i < 4; i++)
    p('cylinder', i % 2 ? red : white, x, y + (0.1 + 0.2 * i) * s, z, (0.53 - i * 0.053) * s, 0.204 * s)
  p('cylinder', blue, x, y + 0.82 * s, z, 0.552 * s, 0.069 * s)
  p('cylinder', '#fff58b', x, y + 0.957 * s, z, 0.36 * s, 0.22 * s)
  for (const sign of [-1, 1])
    p('box', blue, x + 0.123 * s * sign, y + 0.957 * s, z + 0.14 * s, 0.029 * s, 0.23 * s, 0.036 * s)
  for (let j = 0; j < 8; j++) {
    p(
      'cylinder',
      blue,
      x + 0.242 * s * Math.cos((j * pi) / 4),
      y + 0.889 * s,
      z + 0.242 * s * Math.sin((j * pi) / 4),
      0.018 * s,
      0.113 * s,
    )
  }
  p('ring', blue, x, y + 0.938 * s, z, 0.51 * s, 0.51 * s, 0.51 * s, 0, pi / 2)
  p('cylinder', blue, x, y + 1.076 * s, z, 0.457 * s, 0.05 * s)
  p('cone', red, x, y + 1.17 * s, z, 0.55 * s, 0.237 * s)
  p('ball', gold, x, y + 1.3 * s, z, 0.099 * s)
  for (let i = 0; i < 3; i++)
    p('box', blue, x, y + (0.32 + i * 0.187) * s, z + (0.238 - i * 0.026) * s, 0.07 * s, 0.109 * s, 0.025 * s)
  p('box', blue, x, y + 0.136 * s, z + 0.259 * s, 0.14 * s, 0.266 * s, 0.025 * s)
}
export function boat(k, x, y, z, s, color) {
  const p = k.part
  p('ball', red, x, y + 0.05 * s, z, 1.2 * s, 0.32 * s, 0.49 * s)
  p('ball', white, x, y + 0.122 * s, z, 1.32 * s, 0.27 * s, 0.51 * s)
  p('cylinder', wood, x, y + 0.73 * s, z, 0.039 * s, 1.22 * s)
  for (const side of [-1, 1]) {
    const h = side === 1 ? 0.75 : 1
    const c = side === 1 ? color : white
    k.pole(c, [x + side * s * 0.206, y + 0.315 * s, z], [x + side * s * 0.055, y + s * (h + 0.25), z], 0.062 * s)
    p('cone', c, x + side * s * 0.23, y + (0.3 + 0.45 * h) * s, z, 0.44 * s, 0.9 * h * s, 0.12 * s, side * 0.187)
  }
  flag(k, x, y + 1.18 * s, z, 0.52 * s, color)
}

// An estate grows one floor at a time. Roof colours encode the owner.
export function house(k, level, colour) {
  const p = k.part
  for (let j = 0; j < level; j++) {
    const y = 0.158 + j * 0.224
    p('box', white, 0, y, 0, 0.61, 0.292, 0.429)
    p('box', '#edd8b2', 0, y - 0.116, 0, 0.642, 0.037, 0.49)
    for (const dx of [-1, 1]) p('box', blue, dx * 0.181, y - 0.012, 0.218, 0.102, 0.148, 0.016)
    if (!j) p('box', blue, 0, 0.122, 0.22, 0.12, 0.235, 0.023)
    else p('box', blue, 0, y + 0.021, 0.233, 0.083, 0.096, 0.016)
  }
  const y = level * 0.224 + 0.078
  p('box', white, 0, y, 0, 0.69, 0.05, 0.51)
  p('hip', colour, 0, y + 0.121, 0, 0.755, 0.253, 0.546)
  p('box', colour, 0, y + 0.236, 0, 0.348, 0.04, 0.232)
  for (const sign of [-1, 1]) {
    p('box', colour, 0, y + 0.127, sign * 0.194, 0.603, 0.041, 0.046)
    p('box', blue, sign * 0.309, 0.166, 0, 0.014, 0.134, 0.148)
  }
  if (level === 1) {
    p('box', white, 0.196, y + 0.208, -0.078, 0.096, 0.25, 0.1)
    p('box', colour, 0.196, y + 0.346, -0.078, 0.125, 0.054, 0.118)
    for (let j = -2; j <= 2; j++)
      p('box', j % 2 ? white : colour, j * 0.098, 0.246, 0.264, 0.099, 0.056, 0.137, 0, 0.225)
  } else {
    p('box', white, -0.165, y + 0.147, 0.1, 0.228, 0.34, 0.231)
    p('box', blue, -0.165, y + 0.197, 0.218, 0.093, 0.121, 0.014)
    p('spire', colour, -0.165, y + 0.417, 0.1, 0.315, 0.242, 0.314)
    if (level === 3) flag(k, -0.165, y + 0.527, 0.1, 0.515, gold)
  }
}
