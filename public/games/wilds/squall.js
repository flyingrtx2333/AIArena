import { biome } from './biome.js'
import * as T from '/three.module.min.js'
import { hash, mix, SEA } from './world.js'
import { Z } from './perception.js'

// One depth-tested batch. Use the actual top of each column so drops stop
// at roof tiles, canopies and the sea instead of falling through them.
export function islandEffects(scene) {
  let fauna
  const count = 3700
  const lines = new T.BufferGeometry()
  const positions = new T.BufferAttribute(new Float32Array(count * 6), 3).setUsage(T.DynamicDrawUsage)
  lines.setAttribute('position', positions)
  const shower = new T.LineSegments(
    lines,
    new T.LineBasicMaterial({
      color: 0xd2e8f7,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
    }),
  )
  shower.frustumCulled = false
  const ball = new T.Mesh(
    new T.IcosahedronGeometry(0.32, 1),
    new T.MeshStandardMaterial({ color: 0xff872e, flatShading: true, roughness: 0.7 }),
  )
  const stripe = new T.Mesh(
    new T.TorusGeometry(0.309, 0.023, 5, 18),
    new T.MeshBasicMaterial({ color: 0xfff6c6 }),
  )
  ball.add(stripe)
  const flakes = new T.Points(
    lines,
    new T.PointsMaterial({
      color: 0xf0f7ff,
      size: 0.064,
      transparent: true,
      opacity: 0.84,
      depthWrite: false,
    }),
  )
  flakes.frustumCulled = false
  scene.add(shower, flakes, ball)
  const drops = Array.from({ length: count }, (_, i) => [hash(i, 1), hash(i, 2), hash(i, 3), hash(i, 4)])
  return (w, eye, time, fast) => {
    if (w.eco) fauna ??= biome(scene)
    fauna?.(w, eye, time)
    const env = w.island
    ball.visible = Boolean(env)
    shower.visible = flakes.visible = false
    if (!env) return
    const {
      flight: f,
      at: [a, b],
    } = env.ball
    const x = f ? mix(f.from[0], f.to[0], f.step / f.length) : a
    const z = f ? mix(f.from[1], f.to[1], f.step / f.length) : b
    ball.position.set(
      x + 0.5,
      w.base(a, b + Z) + 0.32 + (f?.step ? Math.abs(Math.sin(f.step * 0.45)) * 0.27 : 0),
      z + Z + 0.5,
    )
    ball.rotation.set(z * 3, 0, -x * 3)
    const c = env.display || env.weather
    if (!c.rain) return
    const snow = c.sky === '雪'
    shower.visible = !snow
    flakes.visible = snow
    const n = Math.floor((fast ? 1450 : count) * (0.28 + 0.72 * c.rain))
    let j = 0
    const wrap = (v) => v - 32 * Math.floor(v / 32)
    const ceiling = Math.max(eye.y + 7, 29)
    for (let i = 0; i < n; i++) {
      const [u, v, h, s] = drops[i]
      const x = eye.x - 16 + wrap(u * 32 + time * c.wind * 0.38 - eye.x)
      const z = eye.z - 16 + wrap(v * 32 - eye.z)
      const y = ceiling - wrap(h * 32 + time * (snow ? 1.6 + s : 12 + 6 * s))
      const floor = Math.max(w.eco?.water ?? SEA, w.top(Math.floor(x), Math.floor(z)))
      if (y < floor) continue
      if (snow) {
        positions.setXYZ(j++, x + Math.sin(time + v * 8) * 0.32, y, z)
        continue
      }
      const span = Math.min(y - floor, 0.17 + s * 0.29)
      positions.setXYZ(j++, x, y, z)
      positions.setXYZ(j++, x + c.wind * 0.022 * span, y - span, z)
    }
    lines.setDrawRange(0, j)
    positions.needsUpdate = true
    shower.material.opacity = 0.26 + c.rain * 0.25
  }
}
