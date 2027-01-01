import * as T from '/three.module.min.js'

// Bake opaque panels, bolts and trim into a single indexed, vertex-coloured
// mesh per moving assembly. No dependency on the Three examples bundle.
export class Parts {
  positions = []
  normals = []
  colors = []
  indices = []

  add(geometry, color, x, y, z, rz = 0, rx = 0, ry = 0) {
    const base = this.positions.length / 3
    const tint = new T.Color(color)
    geometry.rotateZ(rz).rotateX(rx).rotateY(ry).translate(x, y, z)
    const {position, normal} = geometry.attributes
    for (let i = 0; i < position.count; i++) {
      this.positions.push(position.getX(i), position.getY(i), position.getZ(i))
      this.normals.push(normal.getX(i), normal.getY(i), normal.getZ(i))
      this.colors.push(tint.r, tint.g, tint.b)
    }
    const ids = geometry.index?.array
    for (let i = 0; i < (ids?.length ?? position.count); i++) this.indices.push(base + (ids ? ids[i] : i))
  }

  box(color, x, y, z, w, h, d, rz = 0, rx = 0, ry = 0) {
    this.add(new T.BoxGeometry(w, h, d), color, x, y, z, rz, rx, ry)
  }

  rounded(color, x, y, z, w, h, d, radius, rz = 0, rx = 0, ry = 0) {
    const g = new T.BoxGeometry(w, h, d, 5, 5, 5)
    const {position, normal} = g.attributes
    const r = Math.min(radius, w / 2, h / 2, d / 2)
    const bounds = new T.Vector3(w / 2 - r, h / 2 - r, d / 2 - r)
    const bottom = bounds.clone().negate()
    const v = new T.Vector3(), core = new T.Vector3()
    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i)
      for (const axis of ['x', 'y', 'z']) {
        const size = bounds[axis] + r
        const u = v[axis] / size
        v[axis] = Math.sign(u) * (bounds[axis] + (Math.abs(u) - 0.2) * 1.25 * r)
      }
      core.copy(v).clamp(bottom, bounds)
      v.sub(core).normalize()
      normal.setXYZ(i, v.x, v.y, v.z)
      v.multiplyScalar(r).add(core)
      position.setXYZ(i, v.x, v.y, v.z)
    }
    this.add(g, color, x, y, z, rz, rx, ry)
  }

  sphere(color, x, y, z, w, h, d, rz = 0, rx = 0, ry = 0) {
    this.add(new T.SphereGeometry(1, 12, 8).scale(w, h, d), color, x, y, z, rz, rx, ry)
  }

  tube(color, x, y, z, top, bottom, height, rz = 0, rx = 0, ry = 0) {
    this.add(new T.CylinderGeometry(top, bottom, height, 12), color, x, y, z, rz, rx, ry)
  }

  mesh({cast = true, receive = true, glow = false} = {}) {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3))
    g.setAttribute('normal', new T.Float32BufferAttribute(this.normals, 3))
    g.setAttribute('color', new T.Float32BufferAttribute(this.colors, 3))
    g.setIndex(this.indices)
    const material = glow ? new T.MeshBasicMaterial({vertexColors: true, toneMapped: false})
      : new T.MeshStandardMaterial({vertexColors: true, roughness: 0.76})
    const m = new T.Mesh(g, material)
    m.castShadow = cast
    m.receiveShadow = receive
    return m
  }
}
