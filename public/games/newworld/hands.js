// Local frame: +r right, +f forward, vertical coordinates from the soles.
// All contact tests are in the common world frame, including the two residents' grips.
import { clamp, random } from './cosmos.js'
import { ingest } from './body.js'
import { fruitCount } from './senses.js'

export const sides = ['left', 'right']
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
const rad = Math.PI / 180
export function worldPoint(a, land, r, f, h) {
  const c = Math.cos(a.angle),
    s = Math.sin(a.angle)
  return { x: a.x - r * c + f * s, y: land.height(a.x, a.z) + h, z: a.z + r * s + f * c }
}
export const shoulder = (bend) => 1.28 - 0.73 * bend
export const eyeLevel = (a) => shoulder(a.bend) + 0.345
export function palm(a, land, side) {
  const [r, f, h] = a[side].pose
  return worldPoint(a, land, r, f, h)
}

function particle(camp, material, p, radius, mass) {
  const id = camp.nextId++
  const body = { ...p, id, material, radius, mass, vx: 0, vy: 0, vz: 0 }
  camp.things.push(body)
  return body
}

export function equip(camp, land) {
  for (const a of camp.people) {
    a.pitch ??= 22
    a.bend ??= 0
    a.mouth ??= 0
    for (const side of sides) {
      a[side] ??= { pose: [side === 'left' ? -0.28 : 0.28, 0.44, 0.95, 0], hold: null, water: 0, sense: '' }
    }
  }
  if (camp.things) return
  camp.things = []
  camp.links = []
  camp.nextId = 1
  camp.plucked = {}
  const r = random(camp.seed ^ 0xfed83)
  // Scatter small loose material on actual dry ground, including the vicinity of the landing.
  for (let i = 0; i < 44; i++) {
    const near = i < 8
    const centre = camp.people[i % 2]
    const p = near
      ? worldPoint(centre, land, (r() - 0.5) * 2.8, 0.9 + r() * 1.9, 0)
      : { x: r() * 32 - 16, z: r() * 22 - 10 }
    if (p.z < land.shore(p.x) + 0.7) continue
    const x = p.x,
      z = p.z
    const y = land.height(x, z)
    if (i % 3 !== 0) {
      const radius = 0.045 + 0.054 * r()
      particle(camp, 'rock', { x, y: y + radius, z }, radius, 4.19 * radius ** 3 * 2400)
    } else {
      const angle = r() * Math.PI * 2,
        nodes = []
      for (let j = 0; j < 5; j++) {
        const px = x + 0.102 * j * Math.cos(angle),
          pz = z + 0.102 * j * Math.sin(angle)
        nodes.push(particle(camp, 'wood', { x: px, y: land.height(px, pz) + 0.046, z: pz }, 0.046, 0.032))
      }
      // Cross braces preserve a rigid twig while allowing rotation around either end.
      for (let j = 1; j < nodes.length; j++)
        for (let k = 0; k < j; k++) {
          camp.links.push([nodes[j].id, nodes[k].id, dist(nodes[j], nodes[k])])
        }
    }
  }
}

export function fruitPoint(land, bush, slot) {
  const phi = (slot * Math.PI) / 3
  return {
    x: bush.x + Math.cos(phi) * 0.37,
    y: land.height(bush.x, bush.z) + 0.71,
    z: bush.z + Math.sin(phi) * 0.37,
  }
}
export function ripe(camp, bush) {
  const taken = camp.plucked?.[bush.key] ?? []
  const order = Array.from({ length: bush.yield }, (_, i) => i)
    .filter((i) => !taken.includes(i))
    .concat(taken)
  return order.slice(0, fruitCount(camp, bush))
}

function plantContact(camp, land, at, hand, force) {
  if (at.y < land.height(at.x, at.z) + 0.43) {
    for (const p of land.flowers ?? []) {
      if (Math.abs(p.x - at.x) > 0.14 || dist(at, p) > 0.14 || camp.plucked[p.key]) continue
      hand.sense = texture('flower')
      if (force < 0.3) return
      camp.plucked[p.key] = [0]
      return particle(camp, 'flower', { x: p.x, y: p.y, z: p.z, shade: p.shade }, 0.06, 0.007)
    }
  }
  for (const bush of land.bushes) {
    if (Math.hypot(at.x - bush.x, at.z - bush.z) > 0.65) continue
    for (const slot of ripe(camp, bush)) {
      const p = fruitPoint(land, bush, slot)
      if (dist(at, p) > 0.161) continue
      hand.sense = texture('fruit')
      if (force < 0.3) return
      camp.plucked[bush.key] = [...(camp.plucked[bush.key] ?? []).filter((v) => v !== slot), slot]
      camp.crop[bush.key] = (camp.crop[bush.key] ?? bush.yield) - 1
      return particle(camp, 'fruit', p, 0.086, bush.grams / 1000)
    }
  }
}

function aim(a, land, side, command) {
  const pose = a[side].pose
  if (!command) return pose
  if (Array.isArray(command)) return command
  const { x, y, z, grip } = command
  const c = Math.cos(a.angle),
    s = Math.sin(a.angle)
  return [-(x - a.x) * c + (z - a.z) * s, (x - a.x) * s + (z - a.z) * c, y - land.height(a.x, a.z), grip]
}

function poseArm(a, land, side, command, fraction) {
  const h = a[side],
    goal = aim(a, land, side, command)
  const pose = h.pose.map((v, i) => v + (goal[i] - v) * fraction)
  const rootR = side === 'left' ? -0.244 : 0.244,
    rootH = shoulder(a.bend)
  const scale = Math.min(1, 0.73 / Math.max(0.001, Math.hypot(pose[0] - rootR, pose[1], pose[2] - rootH)))
  pose[0] = rootR + (pose[0] - rootR) * scale
  pose[1] *= scale
  pose[2] = rootH + (pose[2] - rootH) * scale
  // Shorten the shoulder-to-palm path at the first solid trunk or outcrop.
  const origin = worldPoint(a, land, rootR, 0, rootH)
  const dest = worldPoint(a, land, ...pose)
  const dx = dest.x - origin.x,
    dy = dest.y - origin.y,
    dz = dest.z - origin.z
  let limit = 1
  function block(p, r, vertical) {
    const x = origin.x - p.x,
      z = origin.z - p.z
    if (Math.abs(x) > r + 0.73 || Math.abs(z) > r + 0.73) return
    const y = vertical ? 0 : origin.y - land.height(p.x, p.z)
    const d2 = dx * dx + dz * dz + (vertical ? 0 : dy * dy)
    const dot = dx * x + dz * z + dy * y
    const disc = dot * dot - d2 * (x * x + y * y + z * z - r * r)
    if (disc >= 0 && dot < 0 && d2 > 1e-10)
      limit = Math.min(limit, Math.max(0, (-dot - Math.sqrt(disc)) / d2))
  }
  for (const tree of land.trees) block(tree, tree.size * 0.15 + 0.068, true)
  for (const rock of land.rocks) block(rock, rock.size + 0.068, false)
  pose[0] = rootR + (pose[0] - rootR) * limit
  pose[1] *= limit
  pose[2] = rootH + (pose[2] - rootH) * limit
  const loc = worldPoint(a, land, ...pose)
  pose[2] = Math.max(pose[2], land.height(loc.x, loc.z) - land.height(a.x, a.z) + 0.052)
  if (scale < 0.96 && command) h.sense = '手臂已伸直'
  h.pose = pose
}

function reach(camp, land, a, side, byId, claimed, dt) {
  const hand = a[side],
    at = palm(a, land, side),
    grip = hand.pose[3]
  let held = byId.get(hand.hold)
  if (hand.hold !== null && (!held || grip < 0.17)) {
    claimed.delete(hand.hold)
    hand.hold = null
    hand.sense = '手指松开'
    held = null
  }
  if (!held) {
    let nearest,
      gap = 0.079
    for (const b of camp.things) {
      const separation = dist(b, at) - b.radius
      if (separation < gap) {
        nearest = b
        gap = separation
      }
    }
    if (!nearest) {
      nearest = plantContact(camp, land, at, hand, grip)
      if (nearest) byId.set(nearest.id, nearest)
    }
    if (nearest) {
      hand.sense = texture(nearest.material)
      if (grip >= 0.3 && !claimed.has(nearest.id)) {
        held = nearest
        claimed.add(held.id)
        hand.hold = held.id
      } else if (!claimed.has(nearest.id)) {
        const d = Math.max(0.001, dist(at, nearest)),
          push = clamp((nearest.radius + 0.074 - d) * 140, 0, 6)
        for (const k of ['x', 'y', 'z'])
          nearest['v' + k] += (((push * (nearest[k] - at[k])) / d) * dt * 18) / Math.max(0.15, nearest.mass)
      }
    }
    const floor = land.height(at.x, at.z)
    if (at.y < floor + 0.085) hand.sense = '掌心碰到地面'
    if (at.y < 0.052 && floor < 0) {
      hand.sense = '手浸在水里'
      if (grip > 0.14 && grip < 0.9)
        hand.water = Math.min(45, hand.water + dt * 150 * clamp((0.052 - at.y) / 0.052))
    }
    for (const tree of land.trees) {
      if (Math.hypot(at.x - tree.x, at.z - tree.z) < tree.size * 0.17 + 0.07) hand.sense = '粗糙坚硬，推不动'
    }
    for (const p of land.rocks) {
      if (dist(at, { ...p, y: land.height(p.x, p.z) }) < p.size + 0.08) hand.sense = '硬而凉，推不动'
    }
  }
  if (held) {
    // Spring and damper with a grip-limited force. A heavy or obstructed body slips.
    const force = 36 * grip * (1 - 0.45 * a.body.wear)
    if (dist(held, at) > 0.25 || force < 9.81 * held.mass) {
      claimed.delete(held.id)
      hand.hold = null
      hand.sense = '太沉或受阻，从手中滑落'
    } else {
      hand.sense = texture(held.material) + '，握在手里'
      const accel = ['x', 'y', 'z'].map(
        (k) => 600 * (at[k] - held[k]) - 37 * held['v' + k] + (k === 'y' ? 9.81 : 0),
      )
      const amount = Math.min(1, force / (held.mass * Math.max(0.001, Math.hypot(...accel))))
      for (const [i, k] of ['x', 'y', 'z'].entries()) held['v' + k] += accel[i] * amount * dt
    }
  }
  if (grip < 0.14 || grip >= 0.9 || held) hand.water = Math.max(0, hand.water - dt * 100)
}
function texture(material) {
  return { fruit: '柔软有弹性', rock: '坚硬沉重', wood: '粗糙细长', flower: '轻薄柔软' }[material]
}
function swallow(camp, land, a) {
  if (a.mouth < 0.3) return
  const at = worldPoint(a, land, 0, 0.19, shoulder(a.bend) + 0.24)
  for (const side of sides) {
    const h = a[side]
    if (h.water >= 10 && dist(palm(a, land, side), at) < 0.16) {
      const n = ingest(a.body, 'water', h.water)
      h.water -= n
      if (n) a.plan.intake = '喝到水了'
    }
  }
  for (const b of camp.things) {
    if (dist(b, at) > b.radius + 0.054) continue
    if (b.material !== 'fruit') {
      a.plan.intake = '嘴唇碰到的东西' + texture(b.material)
      continue
    }
    const grams = b.mass * 1000
    if (a.body.mass * 12 - a.body.food - a.body.water < grams) {
      a.plan.intake = '胃里太撑'
      continue
    }
    if (!ingest(a.body, 'fruit', grams)) continue
    camp.things.splice(camp.things.indexOf(b), 1)
    for (const person of camp.people)
      for (const side of sides)
        if (person[side].hold === b.id) {
          person[side].hold = null
          person[side].sense = '手里空了'
        }
    a.plan.intake = '尝到了果肉'
    break
  }
}

function constrain(a, b, length, solid) {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    dz = b.z - a.z
  const d2 = dx * dx + dy * dy + dz * dz
  if (solid && d2 >= length * length) return
  const d = Math.sqrt(d2) || 0.00001
  const diff = (d - length) / d
  const w = b.mass / (a.mass + b.mass)
  a.x += dx * diff * w
  a.y += dy * diff * w
  a.z += dz * diff * w
  b.x -= dx * diff * (1 - w)
  b.y -= dy * diff * (1 - w)
  b.z -= dz * diff * (1 - w)
}

function integrate(camp, land, dt, byId) {
  const things = camp.things
  const old = new Float64Array(things.length * 3)
  let at = 0
  for (const b of things) {
    old[at++] = b.x
    old[at++] = b.y
    old[at++] = b.z
    const wet = clamp((b.radius - b.y) / (2 * b.radius))
    const volume = b.material === 'wood' ? 0.00066 : 4.19 * b.radius ** 3
    b.vy += 9.81 * dt * (Math.min(3, (wet * volume * 1000) / b.mass) - 1)
    const drag = Math.exp(-dt * (0.12 + wet * 5))
    for (const k of ['x', 'y', 'z']) {
      b['v' + k] = clamp(b['v' + k] * drag, -9, 9)
      b[k] += b['v' + k] * dt
    }
  }
  for (let pass = 0; pass < 3; pass++) {
    for (const [i, j, length] of camp.links) constrain(byId.get(i), byId.get(j), length, false)
    for (let i = 0; i < things.length; i++) {
      const a = things[i]
      for (let j = i + 1; j < things.length; j++) {
        const b = things[j]
        if (Math.abs(a.x - b.x) < a.radius + b.radius) constrain(a, b, a.radius + b.radius, true)
      }
      for (const p of land.trees) {
        const dx = a.x - p.x,
          dz = a.z - p.z,
          r = p.size * 0.15 + a.radius
        if (dx * dx + dz * dz >= r * r) continue
        const q = r / (Math.hypot(dx, dz) || 1)
        a.x = p.x + dx * q
        a.z = p.z + dz * q
      }
      for (const p of land.rocks) {
        if (Math.abs(a.x - p.x) > a.radius + p.size) continue
        const y = land.height(p.x, p.z)
        const d = Math.hypot(a.x - p.x, a.y - y, a.z - p.z)
        if (d < a.radius + p.size) {
          const f = (p.size + a.radius) / (d || 1)
          a.x = p.x + (a.x - p.x) * f
          a.y = y + (a.y - y) * f
          a.z = p.z + (a.z - p.z) * f
        }
      }
      a.y = Math.max(a.y, land.height(a.x, a.z) + a.radius)
    }
  }
  at = 0
  for (const b of things) {
    const ground = b.y <= land.height(b.x, b.z) + b.radius + 0.001
    const drag = ground ? Math.exp(-dt * 10) : 1
    b.vx = ((b.x - old[at++]) / dt) * drag
    b.vy = (b.y - old[at++]) / dt
    b.vz = ((b.z - old[at++]) / dt) * drag
  }
}

export function stepHands(camp, land, dt, commands) {
  const byId = new Map(camp.things.map((b) => [b.id, b]))
  const claimed = new Set(camp.people.flatMap((a) => sides.map((side) => a[side].hold)))
  for (const i of [camp.turn % 2, 1 - (camp.turn % 2)]) {
    const a = camp.people[i],
      command = commands[i]
    for (const side of sides) {
      if (command) poseArm(a, land, side, command.step[side], command.part)
      reach(camp, land, a, side, byId, claimed, dt)
    }
  }
  integrate(camp, land, dt, byId)
  for (const a of camp.people) swallow(camp, land, a)
}

export function proprioception(a) {
  return sides.map((side) => {
    const hand = a[side]
    const pose = hand.pose.map((n) => +n.toFixed(2))
    return '[' + pose.join(',') + '] ' + (hand.sense || '没有接触') + (hand.water >= 10 ? '，掌中有水' : '')
  })
}

export function resolveSteps(choice, project) {
  return {
    ...choice,
    steps: choice.steps.map((input) => {
      const step = { ...input }
      for (const side of sides) {
        const hand = step[side]
        if (hand?.length === 3) {
          const [u, v, grip] = hand
          step[side] = { ...project(u, v), grip }
        }
      }
      return step
    }),
  }
}

export function motorPlan(a, choice) {
  const duration = choice.steps.reduce((n, s) => n + (s.s ?? 1), 0)
  return { ...choice, duration, elapsed: 0, index: 0, until: choice.steps[0].s ?? 1, fromX: a.x, fromZ: a.z }
}

export function motor(a, dt) {
  const p = a.plan,
    step = p.steps[p.index]
  if (!step) return null
  const left = p.until - p.elapsed,
    time = Math.min(dt, left),
    part = left - time <= 1e-8 ? 1 : time / left
  const f = time / (step.s ?? 1)
  a.angle -= (step.turn ?? 0) * rad * f
  for (const k of ['pitch', 'bend', 'mouth']) if (step[k] !== undefined) a[k] += (step[k] - a[k]) * part
  p.elapsed += time
  if (p.elapsed >= p.until - 1e-8) {
    p.index++
    if (p.steps[p.index]) p.until += p.steps[p.index].s ?? 1
  }
  return { step, part, f }
}
