import * as T from '/three.module.min.js'
import { B, hash } from './world.js'

// One instanced draw for a flock circling the inlet. Each wing has two joints.
export function wildlife(scene, world) {
  const flock = new T.InstancedMesh(new T.BoxGeometry(), new T.MeshLambertMaterial(), 7 * 8)
  const specks = new T.InstancedMesh(new T.BoxGeometry(), new T.MeshBasicMaterial(), 96)
  flock.frustumCulled = specks.frustumCulled = false
  scene.add(flock, specks)
  const dummy = new T.Object3D(),
    root = new T.Object3D()
  const c = new T.Color()
  for (let i = 0; i < flock.count; i++) {
    const part = i % 8
    flock.setColorAt(i, c.set(part === 2 ? 0xffbd49 : part === 5 || part === 7 ? 0x333c4a : 0xfffdfa))
  }
  function piece(id, x, y, z, w, h, d, angle = 0) {
    dummy.position.set(x, y, z)
    dummy.rotation.set(0, 0, angle)
    dummy.scale.set(w, h, d)
    dummy.updateMatrix()
    dummy.matrix.premultiply(root.matrix)
    flock.setMatrixAt(id, dummy.matrix)
  }
  const petals = []
  for (let x = -100; x < 100; x += 2)
    for (let z = -100; z < 100; z += 2) {
      const y = world.top(x, z)
      if (world.get(x, y - 1, z) === B.pink) petals.push([x, y - 1, z])
    }
  return (t, p, day) => {
    flock.visible = day > 0.1
    if (flock.visible)
      for (let i = 0; i < 7; i++) {
        const k = i * 8,
          phase = t * 0.17 + i * 0.37,
          flap = t * 6.4 + i * 1.9
        root.position.set(
          5 - 14 * Math.cos(phase),
          28 + i * 0.95 + Math.cos(phase * 3) * 1.75,
          -19 + 12 * Math.sin(phase),
        )
        root.rotation.set(0, phase, -0.24)
        root.scale.setScalar(0.78 + i * 0.045)
        root.updateMatrix()
        piece(k, 0, 0, 0, 0.21, 0.2, 0.6)
        piece(k + 1, 0, 0.115, 0.25, 0.19, 0.18, 0.22)
        piece(k + 2, 0, 0.1, 0.42, 0.1, 0.09, 0.13)
        piece(k + 3, 0, 0.04, -0.33, 0.31, 0.07, 0.25)
        for (const side of [-1, 1]) {
          const a = 0.18 + Math.sin(flap) * 0.46 * Math.max(0, Math.cos(phase * 3))
          const b = a - 0.4 + Math.sin(flap - 0.5) * 0.12
          const id = k + (side === 1 ? 4 : 6)
          piece(id, side * (0.08 + 0.24 * Math.cos(a)), 0.24 * Math.sin(a), 0, 0.51, 0.08, 0.26, side * a)
          piece(
            id + 1,
            side * (0.08 + 0.48 * Math.cos(a) + 0.17 * Math.cos(b)),
            0.48 * Math.sin(a) + 0.17 * Math.sin(b),
            -0.055,
            0.36,
            0.065,
            0.18,
            side * b,
          )
        }
      }
    flock.instanceMatrix.needsUpdate = true
    let n = 0
    for (let i = 0; i < petals.length && n < specks.count; i++) {
      const [x, y, z] = petals[i]
      if (Math.abs(x - p.x) > 17 || Math.abs(z - p.z) > 17 || !world.get(x, y, z)) continue
      const dt = (t * 0.77 + hash(x, z) * 10) % 9
      const h = y + 0.8 - dt,
        k = t * 0.8 + i
      const a = x + Math.cos(k) + 0.35 - dt * 0.44,
        b = z + Math.sin(k * 0.8) + dt * 0.27
      if (
        h <= world.base(Math.floor(a), Math.floor(b)) ||
        (a - p.x) ** 2 + (h - p.y) ** 2 + (b - p.z) ** 2 < 1.6
      )
        continue
      dummy.position.set(a, h, b)
      dummy.rotation.set(k, k * 0.5, k * 0.4)
      dummy.scale.set(0.095, 0.034, 0.078)
      dummy.updateMatrix()
      specks.setMatrixAt(n, dummy.matrix)
      specks.setColorAt(n++, c.set(0xffb4ce).multiplyScalar(0.16 + day * 0.84))
    }
    if (day < 0.85)
      for (let i = 0; i < 48 && n < specks.count; i++) {
        const a = t * 0.37 + i * 1.2,
          x = Math.floor(p.x / 16) * 16 + hash(i, 8) * 32 - 8,
          z = Math.floor(p.z / 16) * 16 + hash(i, 6) * 32 - 8
        dummy.position.set(
          x + Math.sin(a),
          Math.max(14, world.base(Math.floor(x), Math.floor(z))) + 1.8 + Math.cos(a * 2),
          z + Math.cos(a),
        )
        const distance = dummy.position.distanceTo(p)
        if (distance < 1) continue
        dummy.scale.setScalar(
          Math.min(0.042, distance * 0.006) * (1 - day) * (0.9 + Math.sin(i + t * 2) * 0.7),
        )
        dummy.updateMatrix()
        specks.setMatrixAt(n, dummy.matrix)
        specks.setColorAt(n++, c.set(0xffed73))
      }
    specks.count = n
    if (n) specks.instanceMatrix.needsUpdate = specks.instanceColor.needsUpdate = true
  }
}
