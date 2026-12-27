// World and characters use the same vertex-colour meshes. Bake rigid pieces together
// once, keeping one draw call per joint instead of one per bead, leaf or roof tile.
import * as T from '/three.module.min.js'
export const TAU = 2 * Math.PI
export const vec = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z)
export function random(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0
    return (seed >>> 0) / 4294967296
  }
}
const shapes = new Map()
const stone = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide, flatShading: true })
const satin = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide })
const unlit = new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide })
const scratch = new T.Object3D()
const yAxis = vec(0, 1, 0)
function shape(key, create) {
  if (!shapes.has(key)) shapes.set(key, create())
  return shapes.get(key)
}
export class Model {
  constructor() {
    this.vertices = []
    this.colors = []
    this.indices = []
  }
  vertex(x, y, z, color) {
    const c = color.isColor ? color : new T.Color(color)
    this.vertices.push(x, y, z)
    this.colors.push(c.r, c.g, c.b)
    return this.vertices.length / 3 - 1
  }
  face(a, b, c, d, color) {
    const i = this.vertex(...a, color)
    this.vertex(...b, color)
    this.vertex(...c, color)
    this.vertex(...d, color)
    this.indices.push(i, i + 1, i + 2, i, i + 2, i + 3)
  }
  add(geometry, color, x, y, z, sx, sy, sz, rotate) {
    scratch.position.set(x, y, z)
    scratch.scale.set(sx, sy, sz)
    if (rotate?.isQuaternion) scratch.quaternion.copy(rotate)
    else scratch.rotation.set(...(rotate || [0, 0, 0]))
    scratch.updateMatrix()
    const n = this.vertices.length / 3,
      p = geometry.attributes.position
    const v = vec(),
      c = color.isColor ? color : new T.Color(color)
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(scratch.matrix)
      this.vertex(v.x, v.y, v.z, c)
    }
    const indices = geometry.index?.array
    if (indices) for (const i of indices) this.indices.push(n + i)
    else for (let i = 0; i < p.count; i++) this.indices.push(n + i)
  }
  box(c, x, y, z, w, h, d, r) {
    this.add(
      shape('box', () => new T.BoxGeometry()),
      c,
      x,
      y,
      z,
      w,
      h,
      d,
      r,
    )
  }
  rock(c, x, y, z, w, h, d, r, detail = 0) {
    this.add(
      shape('rock' + detail, () => new T.DodecahedronGeometry(1, detail)),
      c,
      x,
      y,
      z,
      w,
      h,
      d,
      r,
    )
  }
  sphere(c, x, y, z, w, h = w, d = w, r, n = 12) {
    this.add(
      shape('sphere' + n, () => new T.SphereGeometry(1, n, Math.ceil(n * 0.7))),
      c,
      x,
      y,
      z,
      w,
      h,
      d,
      r,
    )
  }
  cone(c, x, y, z, top, bottom, height, count = 12, r) {
    const ratio = top / (bottom || 1)
    this.add(
      shape('c' + ratio + ':' + count, () => new T.CylinderGeometry(ratio, 1, 1, count)),
      c,
      x,
      y,
      z,
      bottom || 1,
      height,
      bottom || 1,
      r,
    )
  }
  bar(c, a, b, r, tip = r, sides = 7) {
    const d = vec(...b).sub(vec(...a))
    const length = d.length()
    this.cone(
      c,
      (a[0] + b[0]) / 2,
      (a[1] + b[1]) / 2,
      (a[2] + b[2]) / 2,
      tip,
      r,
      length,
      sides,
      new T.Quaternion().setFromUnitVectors(yAxis, d.normalize()),
    )
  }
  ring(c, x, y, z, radius, width, rotate = [Math.PI / 2, 0, 0], segments = 48) {
    this.add(
      shape('ring' + width / radius + ':' + segments, () => new T.TorusGeometry(1, width / radius, 5, segments)),
      c,
      x,
      y,
      z,
      radius,
      radius,
      radius,
      rotate,
    )
  }
  // Consecutive elliptical sections for cloth, locks, terrain and ornaments.
  loft(c, rows, n = 14, fold = 0) {
    const start = this.vertices.length / 3
    for (const [x, y, z, rx, rz, shade = c] of rows) {
      for (let i = 0; i < n; i++) {
        const a = (TAU * i) / n,
          q = 1 + (i % 2) * fold
        this.vertex(x + Math.cos(a) * rx * q, y, z + Math.sin(a) * rz * q, shade)
      }
    }
    for (let j = 1; j < rows.length; j++)
      for (let i = 0; i < n; i++) {
        const a = start + (j - 1) * n + i,
          b = a - i + ((i + 1) % n)
        this.indices.push(a, a + n, b, b, a + n, b + n)
      }
  }
  mesh(parent, material = stone) {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(this.vertices, 3))
    g.setAttribute('color', new T.Float32BufferAttribute(this.colors, 3))
    g.setIndex(this.indices)
    g.computeVertexNormals()
    const m = new T.Mesh(g, material === 'smooth' ? satin : material === 'light' ? unlit : material)
    parent.add(m)
    return m
  }
}
export function group(parent, x = 0, y = 0, z = 0) {
  const g = new T.Group()
  g.position.set(x, y, z)
  parent.add(g)
  return g
}
export function clearMeshes(root) {
  root.traverse((node) => {
    if (node.isMesh) node.geometry.dispose()
  })
  root.removeFromParent()
}
