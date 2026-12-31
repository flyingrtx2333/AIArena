import * as T from '/three.module.min.js'
import { Z } from './perception.js'

// Terrain, plants, the ball and the figures already have their own passes.
// Pool all small objects in one batch, without adding a scene node per rabbit.
export function biome(scene) {
  const batch = new T.InstancedMesh(
    new T.BoxGeometry(),
    new T.MeshStandardMaterial({ roughness: 0.89 }),
    1024,
  )
  batch.frustumCulled = false
  batch.instanceMatrix.setUsage(T.DynamicDrawUsage)
  scene.add(batch)
  const matrix = new T.Matrix4(),
    color = new T.Color()
  function cube(x, y, z, w, h, d, c) {
    if (batch.count >= batch.instanceMatrix.count) return
    batch.setMatrixAt(batch.count, matrix.makeScale(w, h, d).setPosition(x, y, z))
    batch.setColorAt(batch.count++, color.setHex(c))
  }
  return (w, eye, time) => {
    batch.count = 0
    const e = w.eco
    if (!e) return
    const near = ([x, z]) => Math.hypot(x - eye.x, z + Z - eye.z) < 42
    for (const [i, a] of e.animals.entries()) {
      if (!near(a.at)) continue
      const [u, v] = a.at,
        x = u + 0.5,
        z = v + Z + 0.5
      const y = w.top(u, v + Z) + Math.max(0, Math.sin(time * 4 + i * 3.8) - 0.62) * 0.28
      const coat = [0xe1c5a6, 0xf9ebdd, 0xba967a][i % 3],
        dir = i % 2 ? -1 : 1
      cube(x, y + 0.19, z, 0.35, 0.32, 0.48, coat)
      cube(x, y + 0.32, z + dir * 0.22, 0.31, 0.27, 0.26, coat)
      cube(x, y + 0.24, z - dir * 0.26, 0.14, 0.13, 0.13, 0xfffaf1)
      for (const s of [-1, 1]) {
        cube(x + s * 0.086, y + 0.54, z + dir * 0.18, 0.082, 0.246, 0.073, coat)
        cube(x + s * 0.086, y + 0.551, z + dir * 0.219, 0.042, 0.16, 0.02, 0xea9586)
        cube(x + s * 0.098, y + 0.35, z + dir * 0.35, 0.041, 0.047, 0.028, 0x36262a)
        cube(x + s * 0.104, y + 0.052, z + dir * 0.12, 0.1, 0.102, 0.23, coat)
      }
    }
    for (const { at } of w.signs.values()) {
      if (!near(at)) continue
      const [x, z] = at,
        y = w.base(x, z + Z)
      cube(x + 0.16, y + 0.47, z + Z + 0.12, 0.09, 0.94, 0.09, 0x875533)
      cube(x + 0.16, y + 0.97, z + Z + 0.12, 0.83, 0.43, 0.1, 0xe8b876)
      for (const s of [-1, 1]) cube(x + 0.16, y + 0.97 + s * 0.075, z + Z + 0.12, 0.55, 0.033, 0.11, 0x6a3727)
    }
    for (const { x, y, z, mat } of e.flying ?? []) {
      cube(x, y, z + Z, 0.26, 0.26, 0.26, mat === '果' ? 0xfd5929 : mat === '木' ? 0xcd8a35 : 0x9ea5ae)
    }
    for (const { at, mat } of e.drops) {
      if (!near(at)) continue
      const [x, z] = at,
        y = Math.max(e.water, w.base(x, z + Z))
      cube(
        x + 0.21,
        y + 0.19,
        z + Z + 0.32,
        0.29,
        0.29,
        0.29,
        mat === '果' ? 0xfd5929 : mat === '木' ? 0xcd8a35 : 0x9ea5ae,
      )
    }
    for (const { at } of e.fires) {
      if (!near(at)) continue
      const [x, z] = at,
        y = w.base(x, z + Z)
      for (let j = 0; j < 6; j++) {
        const h = 0.4 + Math.sin(10 * time + j * 3) * 0.22
        cube(
          x + 0.5 + Math.cos(j) * 0.19,
          y + h * 0.5,
          z + Z + 0.5 + Math.sin(j) * 0.19,
          0.21,
          h,
          0.21,
          j % 2 ? 0xff4e19 : 0xffda58,
        )
        const t = (time * 0.45 + j / 6) % 1
        cube(x + 0.5 + t * 0.47, y + 0.5 + t * 2, z + Z + 0.5, 0.19 * (1 - t), 0.2, 0.18 * (1 - t), 0xb4b6ad)
      }
    }
    batch.instanceMatrix.needsUpdate = true
    if (batch.instanceColor) batch.instanceColor.needsUpdate = true
  }
}
