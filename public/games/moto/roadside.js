import * as T from '/three.module.min.js'
import { ease, crossings } from './story.js'

const { abs, min, max, PI, sin, cos, sign, exp } = Math
const { clamp, lerp } = T.MathUtils
const vec = (...a) => new T.Vector3(...a)
const up = vec(0, 1, 0)

// Rebuild only the spans adjacent to contacts. Both ends use the same
// displacement as the next span, so the beam remains continuous after a dent.
function furniture(road, path, events) {
  const { sections, beams, supports, flags, flagPositions } = road.userData.hardware
  const hits = events.filter((e) => e.kind === 'rail' && e.contact != null && e.strength > 0)
  const affected = sections.filter(({ side, s }) => hits.some((e) => side === -e.side && abs(e.s - s) < 10))
  const item = new T.Object3D()
  const reset = (mesh, index) => {
    item.matrix.fromArray(mesh.userData.base, index * 16)
    item.matrix.decompose(item.position, item.quaternion, item.scale)
  }
  const save = (mesh, index) => {
    item.updateMatrix()
    mesh.setMatrixAt(index, item.matrix)
    mesh.instanceMatrix.needsUpdate = true
  }
  return (t, riders) => {
    for (const [i, s] of flagPositions.entries()) {
      const gust = riders.reduce((p, r) => max(p, ease(1 - abs(r[0] - s - 5) / 21) * min(1, r[2] / 53)), 0)
      reset(flags, i)
      item.rotateY((0.1 + 0.48 * gust) * sin(t * (9 + (i % 3)) + s) + 0.84 * gust)
      item.rotateX(0.048 * gust * cos(t * 26 + s))
      save(flags, i)
    }
    for (const { s, side, post, beam } of affected) {
      const dent = (z) => {
        let amount = 0
        for (const hit of hits) {
          if (-hit.side !== side) continue
          amount +=
            min(0.5, hit.strength * 0.044) * ease((t - hit.contact) / 0.095) * ease(1 - abs(z - hit.s) / 5.6)
        }
        return min(0.52, amount)
      }
      const depth = dent(s)
      const point = (z) => path(z, side * (7.36 + dent(z)), 0.589 - 0.36 * dent(z)).pos
      const a = point(s),
        b = point(s + 4),
        line = b.clone().sub(a)
      item.position.copy(a).lerp(b, 0.5)
      item.rotation.set(
        side * Math.asin(line.y / line.length()),
        -Math.atan2(line.x, -line.z) + (side < 0 ? PI : 0),
        0,
        'YXZ',
      )
      item.scale.set(1, 1, line.length() + 0.027)
      save(beams, beam)
      reset(supports, post)
      item.rotateZ(-side * depth * 1.39)
      item.position.copy(path(s, side * (7.44 + depth * 0.57), 0.346 - depth * 0.17).pos)
      save(supports, post)
      reset(supports, post + 1)
      const strike = hits.find(
        (e) => -e.side === side && abs(e.s - s) <= 2.04 && e.strength > 4 && t >= e.contact,
      )
      if (strike) {
        const age = t - strike.contact
        const a = min(age, 0.86)
        const bounce = max(0, 3.3 * a - 4.905 * a * a + 0.61)
        item.position.copy(path(s + a * 4, side * (7.26 - 1.65 * a), 0.061 + bounce).pos)
        item.rotation.set(10 * a, 17 * a, 6 * a)
      } else item.position.copy(path(s, side * (7.267 + depth), 0.61 - 0.36 * depth).pos)
      save(supports, post + 1)
    }
  }
}

// Per-frame instance buffers keep all spectators, litter and animals in a
// handful of draws. Their clocks are measured from actual crossings.
export function roadside(road, path, frame, life, events) {
  const hardware = furniture(road, path, events)
  const { course } = frame
  const root = new T.Group()
  road.add(root)
  const pools = []
  function pool(geometry, count, material, casts = true) {
    const mesh = new T.InstancedMesh(
      geometry,
      material || new T.MeshStandardMaterial({ roughness: 0.78 }),
      count,
    )
    mesh.frustumCulled = false
    mesh.castShadow = casts
    mesh.receiveShadow = true
    root.add(mesh)
    pools.push(mesh)
    return mesh
  }
  const round = pool(new T.SphereGeometry(1, 9, 6), 640)
  const rod = pool(new T.CylinderGeometry(0.85, 1, 1, 7), 420)
  const box = pool(new T.BoxGeometry(), 360)
  const spray = pool(
    new T.SphereGeometry(1, 6, 4),
    600,
    new T.MeshBasicMaterial({ transparent: true, opacity: 0.55, depthWrite: false }),
    false,
  )
  const leaf = pool(new T.OctahedronGeometry(1), 560, new T.MeshStandardMaterial({ roughness: 0.96 }), false)
  const glass = pool(
    new T.SphereGeometry(1, 21, 6),
    60,
    new T.MeshStandardMaterial({
      metalness: 0.33,
      roughness: 0.1,
      transparent: true,
      opacity: 0.51,
      depthWrite: false,
    }),
    false,
  )
  const part = new T.Object3D(),
    basis = new T.Object3D(),
    mat = new T.Matrix4(),
    tint = new T.Color()
  function origin(s, x, y = 0, angle = 0, onRoad = false) {
    const p = path(s, x, y)
    basis.position.copy(p.pos)
    basis.rotation.set(onRoad ? Math.atan(p.slope) : 0, -p.yaw + angle, 0, 'YXZ')
    basis.updateMatrix()
  }
  function put(mesh, color) {
    if (mesh.count >= mesh.instanceMatrix.count) return
    part.updateMatrix()
    mesh.setMatrixAt(mesh.count, mat.multiplyMatrices(basis.matrix, part.matrix))
    mesh.setColorAt(mesh.count++, tint.set(color))
  }
  function shape(mesh, color, x, y, z, w, h, l, rz = 0, ry = 0, rx = 0) {
    part.position.set(x, y, z)
    part.rotation.set(rx, ry, rz)
    part.scale.set(w, h, l)
    put(mesh, color)
  }
  function limb(a, b, r, color) {
    const delta = b.clone().sub(a)
    part.position.copy(a).lerp(b, 0.5)
    part.quaternion.setFromUnitVectors(up, delta.clone().normalize())
    part.scale.set(r, delta.length(), r)
    put(rod, color)
  }
  const fans = [],
    wildlife = [],
    gusts = []
  const wrecks = events.filter((e) => e.kind === 'fall' && e.frames)
  const film = life.phone
  const jerseys = [0xef522f, 0x366a85, 0xeeb438, 0xe2dfca, 0x943849, 0x31544b]
  const skin = [0xaf6144, 0xe9a276, 0xc88763, 0x935643]
  function fan(s, x, id, film = false) {
    const nearby = wrecks.filter((e) => abs(e.frames[0][0] - s) < 37)
    fans.push({ s, x, id, film, nearby, passes: crossings(frame, s) })
  }
  for (let s = 182, k = 0; s < course.length - 86; s += 437, k++) {
    const d = k % 2 ? 1 : -1
    for (let i = 0; i < 7; i++) fan(s - 7 + i * 2.35, d * (8.28 + 0.46 * cos(i * 4)), i + k * 7)
  }
  if (film) {
    fan(film.s, film.x, 9, true)
    for (let j = 1; j <= 4; j++) fan(film.s - 1.56 * j, film.x + sign(film.x) * 0.4, j - 1)
  }
  const cableSide = course.kind === 1 ? 1 : -1
  for (let s = 24; s < course.length; s += 144) {
    wildlife.push({ s, passes: crossings(frame, s - 28) })
  }
  for (let s = 46; s < course.length; s += 53) {
    gusts.push({ s, passes: crossings(frame, s), side: sin(s) > 0 ? 1 : -1 })
  }
  const phones = vec()
  function spectator(person, t, usingPhone) {
    const { id, s, x, nearby, passes, film: recording } = person
    const accident = nearby.find((e) => t > e.contact + 0.11 && t < e.contact + 5)
    const age = accident ? t - accident.contact : 0
    const duck = ease((age - 0.09) / 0.24) * (1 - ease((age - 0.65) / 0.7))
    const walk = accident && id % 3 === 1 ? ease((age - 0.82) / 1.8) * (1 - ease((age - 3.5) / 1.42)) : 0
    const shift = walk * clamp((accident?.frames[0][0] ?? s) - s, -4, 4)
    const step = sin(shift * 4.6)
    const passing = passes.find((p) => abs(t - p.t) < 1.45)
    const wave = passing ? ease(1 - abs(t - passing.t) / 1.45) : 0
    const drinking = id % 3 === 0 && !recording
    const camera = id % 3 === 2 || recording
    const drop = drinking && nearby.find((e) => t > e.contact + 0.29)
    const flinch = recording ? 0.3 * duck : duck
    const d = sign(x)
    const facing = passing ? 0.36 * d * clamp((t - passing.t) * 3, -1, 1) : 0
    origin(s + shift, x + d * (0.18 * flinch - 0.31 * walk), -0.035, (d * PI) / 2 - facing)
    const h = 0.9 + 0.018 * sin(id * 3 + t * 2) - 0.36 * flinch + 0.046 * abs(step)
    const jersey = jerseys[id % 6],
      face = skin[id % 4],
      pants = id % 2 ? 0x222a32 : 0x394659
    const bob = 0.1 * flinch
    const phone = vec(0.14, h + 0.77, -0.51)
    if (recording) {
      phones.copy(phone).applyMatrix4(basis.matrix)
      if (usingPhone) return
    }
    for (const dir of [-1, 1]) {
      const hip = vec(dir * 0.105, h, 0),
        knee = vec(dir * 0.135, h * 0.57, -0.09 - flinch * 0.23 - dir * step * 0.16)
      const shoe = vec(
        0.185 * dir,
        0.073 + max(0, dir * cos(shift * 4.6)) * 0.19 * abs(step),
        step * dir * 0.31,
      )
      limb(hip, knee, 0.106, pants)
      limb(knee, shoe, 0.082, pants)
      shape(round, 0xeee9d9, shoe.x, shoe.y, shoe.z - 0.04, 0.079, 0.07, 0.151)
      const shoulder = vec(0.195 * dir, h + 0.44, -bob)
      const raise = dir === 1 ? wave * (1 - duck) : 0
      const elbow = vec(dir * (0.31 + 0.08 * raise), h + 0.18 + 0.49 * raise, -0.11)
      const hand = vec(dir * (0.23 + raise * (0.1 + 0.19 * sin(t * 15 + id))), h - 0.09 + raise * 1.08, -0.17)
      if (camera) {
        elbow.set(dir * 0.28, h + 0.42, -0.28)
        hand.copy(phone).add(vec(dir * 0.058, -0.045, 0.023))
      } else if (drinking && dir === 1 && !drop) {
        const sip = ease((sin(t * 2 + id) + 0.36) * 1.4)
        hand.set(0.16 - 0.087 * sip, h + 0.31 + 0.34 * sip, -0.33 + 0.085 * sip)
        elbow.set(0.34, h + 0.15 + 0.23 * sip, -0.19)
        shape(rod, 0xdd4022, hand.x, hand.y + 0.036, hand.z - 0.038, 0.056, 0.149, 0.056, 0, 0, sip * 0.83)
        shape(rod, 0xfff8e4, hand.x, hand.y + 0.112, hand.z - 0.038 + 0.061 * sip, 0.06, 0.013, 0.06)
      }
      if (!camera && duck) {
        elbow.lerp(vec(dir * 0.38, h + 0.62, -0.18), duck)
        hand.lerp(vec(dir * 0.091, h + 0.84, -bob), duck)
      }
      limb(shoulder, elbow, 0.083, jersey)
      limb(elbow, hand, 0.058, face)
      shape(round, face, hand.x, hand.y, hand.z, 0.048, 0.079, 0.049)
    }
    if (camera) {
      shape(box, 0x12161f, phone.x, phone.y, phone.z, 0.102, 0.202, 0.021)
      shape(box, 0x548aaf, phone.x - 0.024, phone.y + 0.064, phone.z - 0.012, 0.029, 0.032, 0.009)
    }
    if (drop) {
      const a = min(1.22, t - drop.contact - 0.29)
      shape(
        rod,
        0xdd4022,
        0.19 + 0.56 * a,
        max(0.067, 1.39 - 4.91 * a * a) + 0.11 * abs(sin(9 * max(0, a - 0.54))),
        -0.35 - 0.49 * a,
        0.056,
        0.15,
        0.056,
        a * 12,
      )
    }
    shape(round, pants, 0, h, 0, 0.21, 0.163, 0.148)
    shape(round, jersey, 0, h + 0.26, -bob * 0.5, 0.24, 0.34, 0.153, 0, 0, -flinch * 0.3)
    shape(round, face, 0, h + 0.63, -bob, 0.074, 0.11, 0.076)
    shape(round, face, 0, h + 0.74, -bob - 0.034, 0.122, 0.147, 0.128)
    shape(round, 0x352525, 0, h + 0.815, -bob + 0.016, 0.13, 0.112, 0.126)
    if (id % 2 === 1) {
      shape(round, jersey, 0, h + 0.842, -bob - 0.032, 0.134, 0.094, 0.136)
      shape(box, jersey, 0, h + 0.818, -bob - 0.154, 0.197, 0.022, 0.149)
    }
  }
  function fauna({ s, passes }, t) {
    const a = max(0, t - (passes[0]?.t ?? Infinity))
    const d = cableSide
    const wire = (z) => path(z, d * (9.42 + 0.28 * sin(z * 0.07)), 9 + 0.3 * cos(z * 0.14)).pos
    const left = wire(s),
      right = wire(s + 36)
    for (let i = 0; i < 6; i++) {
      const u = 0.13 + 0.035 * i,
        fly = max(0, a - i * 0.057)
      if (fly > 3) continue
      basis.position.copy(left).lerp(right, u)
      basis.position.y -= 0.702 * 4 * u * (1 - u)
      basis.rotation.set(-0.26 * ease(fly * 4), -path(s).yaw + d * 0.44, 0, 'YXZ')
      basis.translateZ(-fly * (6 + i * 0.82))
      basis.translateY(0.091 + (3 + 0.4 * i) * fly)
      basis.translateX((i - 3) * fly * 0.72)
      basis.updateMatrix()
      shape(round, 0x323439, 0, 0, 0, 0.075, 0.079, 0.171)
      shape(round, 0x1c232a, 0, 0.065, -0.118, 0.059, 0.059, 0.065)
      const flap = 0.96 * sin(fly * 31 + i) * ease(fly * 8)
      for (const side of [-1, 1]) {
        const span = 0.04 + 0.16 * ease(fly * 8)
        shape(
          round,
          0x4b535b,
          side * span * cos(flap),
          span * sin(flap),
          0.033,
          span,
          0.023,
          0.104,
          side * flap,
        )
      }
    }
    if (a > 1.48) return
    const jump = max(0, a - 0.1)
    origin(s, -d * (7.89 + jump * 4), 0.112 + 0.24 * abs(sin(jump * 10)), (d * PI) / 2)
    shape(round, 0x9e8062, 0, 0.086, 0.013, 0.125, 0.136, 0.25)
    shape(round, 0xb2916e, 0, 0.211, -0.187, 0.102, 0.114, 0.12)
    shape(round, 0xfff4e0, 0, 0.142, 0.245, 0.069, 0.071, 0.072)
    for (const dir of [-1, 1]) {
      shape(
        round,
        0x946851,
        dir * 0.053,
        0.371,
        -0.17,
        0.034,
        0.139,
        0.038,
        dir * -0.23,
        0,
        0.19 + 0.86 * ease(jump * 3),
      )
      shape(round, 0x34251b, dir * 0.083, 0.24, -0.246, 0.015, 0.015, 0.015)
      shape(round, 0xa88a6b, dir * 0.093, 0.025, 0.12 + 0.12 * sin(jump * 20), 0.062, 0.048, 0.142)
    }
  }
  function wake({ s, passes, side }, t) {
    const a = t - (passes.findLast((p) => p.t < t)?.t ?? Infinity)
    const air = a < 1.8 ? ease(a * 6) * (1 - ease((a - 0.51) / 1.29)) : 0
    origin(s, side * 7.36, -0.04, 0, true)
    for (let j = 0; j < 22; j++) {
      const tilt = 0.28 * sin(j * 31) + 0.86 * air
      const length = 0.22 + 0.12 * sin(j * 8)
      shape(
        leaf,
        j % 2 ? 0x899539 : 0xba9a5b,
        side * (0.41 + 0.32 * cos(j)),
        0.39 * length,
        2.6 * sin(j),
        0.034,
        length,
        0.039,
        0.27 * sin(j),
        0,
        -tilt,
      )
    }
    const age = Number.isFinite(a) ? min(a, 1.79) : 0
    for (let j = 0; j < 16; j++) {
      const sheet = j < 2
      const paper = j === 0 ? 0xeee3c9 : 0xdfdfd8
      const x = side * (-1.11 + cos(j * 48) * 0.57) - air * 0.84 * side
      const z = sin(j * 71) * 2.6 - age * (3.17 + sin(j))
      const y = 0.063 + air * (0.57 + 0.38 * cos(j * 15)) * (sheet ? 1.9 : 1)
      if (sheet) {
        shape(
          j === 0 ? box : spray,
          paper,
          x,
          y,
          z,
          0.32,
          j === 0 ? 0.007 : 0.13,
          0.221,
          air * age * 5,
          j + age,
          age * air * 9,
        )
        if (j === 0)
          shape(box, 0x71695b, x, y + 0.006, z, 0.25, 0.008, 0.045, air * age * 5, j + age, age * air * 9)
      } else
        shape(leaf, j % 2 ? 0xb78630 : 0xac5d29, x, y, z, 0.05, 0.008, 0.093, age * air * 4, j + age, air * j)
    }
  }
  function wet(patch, t) {
    origin(patch.s, patch.x, 0.012, 0, true)
    for (let j = 0; j < 8; j++) {
      shape(
        glass,
        0x547589,
        cos(j * 4) * 0.84,
        0,
        sin(j) * 0.64,
        1.1 - j * 0.062,
        0.007,
        1.23 - 0.08 * j,
        0,
        j * 2,
      )
    }
    for (const pass of patch.passes) {
      const a = t - pass.t
      if (a < -0.06 || a > 1.16) continue
      for (let j = 0; j < 86; j++) {
        const u = a + 0.041 * sin(j * 45)
        if (u < 0) continue
        const height = u * (3.72 + 2.49 * cos(j * 71)) - 5.24 * u * u
        if (height < 0) continue
        const x = pass.x - patch.x + (j % 2 ? 1 : -1) * u * (2.7 + sin(j))
        const z = sin(j * 45) * 0.97 - u * pass.v * (0.31 + 0.29 * cos(j * 21))
        const size = (0.038 + 0.027 * cos(j * 4)) * (1.16 - u)
        shape(spray, 0xd0e8f1, x, height, z, size, size * 1.89, size * 2.7, 0, 0, -0.7)
      }
    }
  }
  function draw(t, riders, follow, usingPhone) {
    hardware(t, riders)
    for (const mesh of pools) mesh.count = 0
    const visible = (p) => abs(p.s - follow[0]) < 145
    for (const f of fans) if (visible(f) || (f.film && usingPhone)) spectator(f, t, usingPhone)
    for (const w of wildlife) if (visible(w)) fauna(w, t)
    for (const g of gusts) if (visible(g)) wake(g, t)
    for (const p of life.water) if (visible(p)) wet(p, t)
    for (const mark of life.mud) {
      if (!visible(mark) || t < mark.t) continue
      origin(mark.s, mark.x, 0.018, 0, true)
      for (let n = 0; n < 20; n++) {
        const z = n * 0.168
        if (z > (t - mark.t) * mark.v) break
        shape(box, 0x755335, (mark.dx * z) / 7, 0, -z, 0.147, 0.007, 0.117, 0, 0.09 * mark.dx)
      }
    }
    for (const mesh of pools) {
      mesh.visible = !!mesh.count
      if (!mesh.visible) continue
      mesh.instanceMatrix.needsUpdate = true
      mesh.instanceColor.needsUpdate = true
    }
    return phones
  }
  return { draw, root }
}
