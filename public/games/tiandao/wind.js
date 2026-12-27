import * as T from '/three.module.min.js'
import { Model } from './sculpt.js'
import { atlas } from './surface.js'

// Raised ridges on the windward side travel toward the free end of each silk banner.
export function wind(scene, posts, rng) {
  const flags = []
  const material = new T.MeshPhongMaterial({
    map: atlas,
    side: T.DoubleSide,
    color: 0xec6c31,
    emissive: 0x390300,
    specular: 0x71391a,
  })
  for (const side of [-1, 1]) {
    for (const [x, y, z, height] of [
      [6.16, 3.36, -12.95, 7.62],
      [9.31, 1.12, -4.26, 5.46],
      [6.07, 0, 6.53, 4.27],
    ]) {
      const a = x * side,
        b = y + height
      posts.bar(0x493428, [a, y, z], [a, b + 0.49, z], 0.075, 0.042)
      posts.bar(0xe1b878, [a, b + 0.29, z], [a, b + 0.97, z], 0.143, 0.001)
      posts.bar(0xe1b878, [a - 0.77, b, z], [a + 0.77, b, z], 0.044)
      const g = new T.PlaneGeometry(0.92, height * 0.62, 10, 25)
      const uv = g.attributes.uv
      for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.51 + 0.48 * uv.getX(i), 0.009 + 0.481 * uv.getY(i))
      const mesh = new T.Mesh(g, material)
      mesh.position.set(a, b - 0.31 * height, z + 0.087)
      mesh.receiveShadow = true
      scene.add(mesh)
      flags.push({ mesh, rest: g.attributes.position.array.slice() })
    }
  }
  const shape = new Model()
  const drops = []
  for (let i = 0; i < 94; i++) {
    const w = 0.028 + rng() * 0.092
    shape.face(
      [-w, 0, 0],
      [0, 0.06, -w * 0.48],
      [w * 1.6, 0, 0],
      [0, 0, w * 0.66],
      i % 3 === 0 ? 0xffc14b : 0xe34516,
    )
    drops.push([rng() * 36 - 18, rng() * 16, rng() * 35 - 18])
  }
  const leaves = shape.mesh(scene, 'light')
  leaves.frustumCulled = false
  const verts = leaves.geometry.attributes.position,
    base = verts.array.slice()
  return (t) => {
    for (const { mesh, rest } of flags) {
      const v = mesh.geometry.attributes.position
      for (let i = 0; i < v.count; i++) {
        const weight = Math.floor(i / 11) / 25,
          x = rest[i * 3],
          y = rest[i * 3 + 1]
        const a = mesh.position.x + weight * 7 + x * 3 - t * 3
        const gust = Math.sin(a) + 0.36 * Math.cos(2.6 * a)
        v.setXYZ(
          i,
          x + weight * (0.61 + 0.18 * gust),
          y + weight * (0.13 * gust - 1.53 * x * x),
          weight * (0.49 + 0.22 * gust),
        )
      }
      v.needsUpdate = true
      mesh.geometry.computeVertexNormals()
    }
    for (let i = 0; i < drops.length; i++) {
      const [x, y, z] = drops[i],
        a = t * 1.42 + i
      for (let j = 0; j < 4; j++) {
        const n = i * 4 + j,
          dx = base[n * 3],
          dz = base[n * 3 + 2]
        verts.setXYZ(
          n,
          x + Math.sin(a * 0.63) * 1.76 + dx * Math.cos(a) - dz * Math.sin(a),
          12 - ((y + t * 0.87) % 16) + 0.21 * Math.sin(2 * a) + dz * Math.cos(a),
          z + Math.cos(0.49 * a) + dx * Math.sin(a) + dz * Math.cos(a),
        )
      }
    }
    verts.needsUpdate = true
  }
}
