import * as T from '/three.module.min.js'
import { glow } from './surface.js'
import { Model, TAU, vec, random } from './sculpt.js'

export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
export const smooth = (t, a = 0, b = 1) => {
  const x = clamp((t - a) / (b - a))
  return x * x * (3 - 2 * x)
}
const white = 0xfff7dd,
  gold = 0xffc02b
const { sin, cos, PI } = Math

export function sigil(scene, color) {
  const circle = new Model()
  for (const r of [0.73, 0.85]) circle.ring(color, 0, 0, 0, r, 0.009)
  for (let i = 0; i < 8; i++) {
    const a = (i * TAU) / 8
    circle.box(white, 0.851 * sin(a), 0, 0.851 * cos(a), 0.076, 0.017, 0.076, [0, a + 0.785, 0])
  }
  const ring = circle.mesh(
    scene,
    new T.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.73,
      blending: T.AdditiveBlending,
      depthWrite: false,
    }),
  )
  const shadow = new T.Mesh(
    new T.CircleGeometry(0.7, 18),
    new T.MeshBasicMaterial({ color: 0x412526, transparent: true, opacity: 0.32, depthWrite: false }),
  )
  shadow.rotation.x = -Math.PI / 2
  scene.add(shadow)
  return { ring, shadow }
}
function flux(scene, color) {
  const trail = new Model()
  const core = glow(scene, 0, 0, 0, 1.96, color, 1.39)
  for (let i = 0; i < 9; i++) {
    const a = (i * TAU) / 9,
      r = 0.096
    trail.bar(color, [r * sin(a), -0.79 - 0.18 * cos(a), r * cos(a)], [0, 0, 0], 0.003, 0.012, 4)
  }
  trail.cone(color, 0, -0.48, 0, 0.039, 0.003, 1, 6)
  trail.cone(white, 0, -0.195, 0, 0.062, 0.01, 0.39, 6)
  trail.rock(white, 0, 0, 0, 0.074, 0.079, 0.079)
  const mesh = trail.mesh(scene, 'light'),
    axis = vec(0, 1, 0),
    d = vec()
  return (a, b, width = 1) => {
    const length = d.subVectors(b, a).length()
    mesh.visible = length > 0.01 && width > 0.02
    core.visible = mesh.visible
    core.position.copy(b)
    mesh.position.copy(b)
    mesh.quaternion.setFromUnitVectors(axis, d.normalize())
    mesh.scale.set(width, length, width)
  }
}
export function magic(scene, color) {
  const rng = random(432),
    flash = glow(scene, 0, 0, 0, 6, 0xffb64d, 1),
    arc = glow(scene, 0, 0, 0, 5, 0x82cdff, 1)
  const cast = new Model(),
    spark = new Model(),
    trinket = new Model(),
    thunder = new Model()
  for (let i = 0; i < 24; i++) {
    const a = i * 2.4,
      y = i / 24
    cast.rock(i % 2 ? white : color, cos(a) * 0.89, y * 2.85, sin(a) * 0.89, 0.015, 0.071, 0.015)
    const p = [sin(a), cos(i * 6.8) * 0.89, cos(a)]
    spark.bar(
      i % 2 ? gold : white,
      p.map((n) => n * 0.46),
      p,
      0.014,
      0.001,
    )
  }
  trinket.rock(gold, 0, 0, 0, 0.26, 0.39, 0.26)
  trinket.ring(white, 0, 0, 0, 0.42, 0.025, [0, 0, 0])
  for (let n = -1; n <= 1; n++) {
    let last = [0, 0, 0]
    for (let j = 1; j <= 42; j++) {
      const h = j * 0.236
      const point = [
        n * h * 0.29 + 0.29 * sin(h * 3 + n) + 0.28 * (rng() - 0.5),
        h,
        0.3 * cos(j * 0.31 + n) + 0.21 * rng(),
      ]
      thunder.bar(n === 0 ? white : 0xa4eaff, last, point, n === 0 ? 0.024 : 0.011, 0.012, 5)
      if (j % 7 === 0) {
        let d = point
        for (let k = 0; k < 7; k++) {
          const e = [d[0] + (n || 1) * rng() * 0.23, d[1] - 0.19, d[2] + (rng() - 0.5) * 0.32]
          thunder.bar(0x98caff, d, e, 0.008, 0.004, 4)
          d = e
        }
      }
      last = point
    }
  }
  const slash = new Model()
  for (let k = 0; k < 56; k++) {
    const a = k * 0.072,
      b = a + 0.072,
      r = 1.74,
      w = 0.172 * sin((PI * k) / 56)
    const at = (theta, r) => [sin(theta) * r, cos(theta) * r, 0]
    slash.face(at(a, r - w), at(a, r), at(b, r), at(b, r - w), k % 3 ? color : white)
  }
  const ribbon = slash.mesh(
    scene,
    new T.MeshBasicMaterial({
      vertexColors: true,
      side: T.DoubleSide,
      transparent: true,
      blending: T.AdditiveBlending,
      depthWrite: false,
    }),
  )
  const aura = cast.mesh(scene, 'light'),
    item = trinket.mesh(scene, 'light')
  const bang = spark.mesh(scene, 'light'),
    bolt = thunder.mesh(scene, 'light')
  const streak = flux(scene, color),
    beam = flux(scene, color)
  const from = vec(),
    to = vec(),
    head = vec(),
    tail = vec()
  return (t, u, hero, players, flight, hit, rise) => {
    const { root, target, strike, gain, ritual, train } = hero
    const p = root.position
    from.copy(p)
    from.y += 1.24
    ribbon.visible = !!strike && u > 0.34 && u < 0.67
    ribbon.position.copy(from)
    ribbon.material.opacity = 0.82 * sin(PI * smooth(u, 0.34, 0.67))
    ribbon.rotation.set(-0.61, root.rotation.y, u * 13.6, 'YXZ')
    flash.visible = hit > 0 || rise > 0
    flash.position.copy(from)
    flash.material.opacity = hit * 1.54 + rise * 0.45
    const w = smooth(u, 0.31, 0.61)
    if (target || hero.ally) {
      to.copy(players[target || hero.ally].root.position)
      to.y += 1.31
      if (hero.exchange) {
        head.lerpVectors(to, from, w)
        tail.lerpVectors(to, from, smooth(u, 0.38, 0.71))
      } else {
        head.lerpVectors(from, to, w)
        tail.lerpVectors(from, to, smooth(u, 0.47, 0.71))
      }
      head.y += sin(w * Math.PI) * (hero.ally ? 2.53 : 0.42)
      beam(tail, head, strike ? 1.5 : 0.77)
    } else beam(p, p)
    tail.copy(p).lerp(hero.start, 0.25)
    tail.y = p.y - 0.4
    streak(tail, p, flight)
    aura.visible = train || rise > 0 || ritual || (gain && u > 0.3 && u < 0.93)
    aura.position.copy(p)
    aura.rotation.y = t * 2.75
    aura.scale.setScalar(1 + rise * 0.37)
    item.visible = !!gain && u > 0.34 && u < 0.9
    item.position.copy(p)
    item.position.y += 2.4 + smooth(u, 0.34, 0.69) * 0.85
    item.rotation.y = t * 4.3
    item.scale.setScalar(Math.min(smooth(u, 0.34, 0.54), 1 - smooth(u, 0.75, 0.9)))
    bang.visible = hit > 0
    bang.position.copy(from)
    bang.scale.setScalar(2.24 * smooth(u, 0.54, 0.84))
    bang.rotation.y = t * 2
    bolt.visible = ritual && u > 0.34 && u < 0.81 && sin(54 * u) > -0.45
    arc.visible = bolt.visible
    arc.position.copy(from)
    arc.position.y += 1.24
    bolt.position.copy(from)
    bolt.rotation.y = 8 * u
  }
}
