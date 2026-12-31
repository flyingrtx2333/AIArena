import * as T from '/three.module.min.js'

export const pi = Math.PI
export const V = (x, y, z) => new T.Vector3(x, y, z)
let seed = 49182
export function rand() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 4294967296
}
const materials = new Map(),
  meshes = new Map()
export function paint(color) {
  if (color.isMaterial) return color
  if (!materials.has(color)) materials.set(color, new T.MeshStandardMaterial({ color, roughness: 0.81 }))
  return materials.get(color)
}
export function texture(w, h, draw) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  draw(canvas.getContext('2d'), w, h)
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 8
  return map
}
export function group(parent, x = 0, y = 0, z = 0, yaw = 0) {
  const g = new T.Group()
  g.position.set(x, y, z)
  g.rotation.y = yaw
  parent.add(g)
  return g
}
function geometry(id, build) {
  if (!meshes.has(id)) meshes.set(id, build())
  return meshes.get(id)
}
export function shape(g, geo, c, x = 0, y = 0, z = 0) {
  const obj = new T.Mesh(geo, paint(c))
  obj.position.set(x, y, z)
  obj.castShadow = !obj.material.transparent
  obj.receiveShadow = true
  g.add(obj)
  return obj
}

// Keep the broad faces planar and only subdivide the radius at the edges.
function fillet(w, h, d, r) {
  const geo = new T.BoxGeometry(w, h, d, 5, 5, 5)
  const { position: p, normal: n } = geo.attributes
  const half = V(w, h, d).multiplyScalar(0.5),
    inner = half.clone().addScalar(-r)
  const v = V(),
    core = V(),
    normal = V()
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i)
    for (const axis of ['x', 'y', 'z']) {
      const k = Math.round(Math.abs(v[axis] / half[axis]) * 5)
      v[axis] = Math.sign(v[axis]) * (inner[axis] + (r * (k - 1)) / 4)
    }
    core.copy(v).clamp(inner.clone().negate(), inner)
    normal.subVectors(v, core).normalize()
    v.copy(core).addScaledVector(normal, r)
    p.setXYZ(i, v.x, v.y, v.z)
    n.setXYZ(i, normal.x, normal.y, normal.z)
  }
  return geo
}
const cube = new T.BoxGeometry(),
  globe = new T.SphereGeometry(1, 18, 12)
export function box(g, c, x, y, z, w, h, d, r = 0) {
  r = Math.min(w * 0.49, h * 0.49, d * 0.49, r)
  if (r)
    return shape(
      g,
      geometry([w, h, d, r].join(','), () => fillet(w, h, d, r)),
      c,
      x,
      y,
      z,
    )
  const obj = shape(g, cube, c, x, y, z)
  obj.scale.set(w, h, d)
  return obj
}
export function oval(g, c, x, y, z, rx, ry = rx, rz = rx) {
  const obj = shape(g, globe, c, x, y, z)
  obj.scale.set(rx, ry, rz)
  return obj
}
export function cyl(g, c, x, y, z, r, h, b = r, n = 24) {
  const ratio = r / b
  const obj = shape(
    g,
    geometry('c' + ratio + ':' + n, () => new T.CylinderGeometry(ratio, 1, 1, n)),
    c,
    x,
    y,
    z,
  )
  obj.scale.set(b, h, b)
  return obj
}
export function rod(g, c, a, b, r, s = r, n = 10) {
  const from = V(...a),
    to = V(...b),
    mid = from.clone().lerp(to, 0.5)
  const obj = cyl(g, c, ...mid.toArray(), s, from.distanceTo(to), r, n)
  obj.quaternion.setFromUnitVectors(V(0, 1, 0), to.sub(from).normalize())
  return obj
}
export function curve(g, c, points, r = 0.01) {
  const path = new T.CatmullRomCurve3(points.map((a) => V(...a)))
  return shape(g, new T.TubeGeometry(path, points.length * 4, r, 7), c)
}
export function sheet(g, material, x, y, z, w, h, floor = false) {
  const obj = shape(
    g,
    geometry('plane', () => new T.PlaneGeometry(1, 1)),
    material,
    x,
    y,
    z,
  )
  obj.scale.set(w, h, 1)
  if (floor) obj.rotation.x = -pi / 2
  obj.castShadow = false
  return obj
}
const shadeMap = texture(128, 128, (ctx) => {
  const grad = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
  for (const [k, a] of [
    [0, 0.64],
    [0.43, 0.4],
    [0.68, 0.16],
    [1, 0],
  ])
    grad.addColorStop(k, 'rgba(52,24,14,' + a + ')')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, 128, 128)
})
const shadeMaterial = new T.MeshBasicMaterial({ map: shadeMap, transparent: true, depthWrite: false })
export function shade(g, x, z, w, d, y = 0.009) {
  const s = sheet(g, shadeMaterial, x, y, z, w, d, true)
  s.receiveShadow = false
  return s
}

// Batch opaque parts in the local frame of each articulated or interactive root.
// Vertex colors retain material variation without a draw call per leaf or joint.
const solid = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 })
export function bake(g) {
  g.updateWorldMatrix(true, true)
  const local = g.matrixWorld.clone().invert(),
    parts = []
  let count = 0,
    size = 0
  g.traverse((o) => {
    if (
      !o.isMesh ||
      !o.material.isMeshStandardMaterial ||
      o.material.map ||
      o.material.transparent ||
      o.material.vertexColors ||
      o.material.emissive.getHex() ||
      o.material.userData.live
    )
      return
    count += o.geometry.attributes.position.count
    size += o.geometry.index.count
    parts.push(o)
  })
  if (!count) return
  const geo = new T.BufferGeometry(),
    matrix = new T.Matrix4(),
    rotation = new T.Matrix3()
  const pos = new Float32Array(count * 3),
    normal = new Float32Array(count * 3),
    color = new Float32Array(count * 3)
  const indices = count > 65535 ? new Uint32Array(size) : new Uint16Array(size)
  const v = V()
  let base = 0,
    offset = 0
  for (const o of parts) {
    matrix.multiplyMatrices(local, o.matrixWorld)
    rotation.getNormalMatrix(matrix)
    const { position: p, normal: n } = o.geometry.attributes,
      index = o.geometry.index
    for (let i = 0; i < p.count; i++) {
      const j = (base + i) * 3
      v.fromBufferAttribute(p, i).applyMatrix4(matrix).toArray(pos, j)
      v.fromBufferAttribute(n, i).applyNormalMatrix(rotation).toArray(normal, j)
      o.material.color.toArray(color, j)
    }
    for (let i = 0; i < index.count; i++) indices[offset++] = base + index.array[i]
    base += p.count
    o.removeFromParent()
  }
  geo.setIndex(new T.BufferAttribute(indices, 1))
  for (const [name, buf] of Object.entries({ position: pos, normal, color }))
    geo.setAttribute(name, new T.BufferAttribute(buf, 3))
  shape(g, geo, solid)
}
