import { clamp, random } from './cosmos.js'
import { arrival, climate, local, weather } from './climate.js'
import { bodyAtBirth, metabolize, pace, ingest } from './body.js'
import { equip, motor, motorPlan, stepHands, proprioception, resolveSteps, sides } from './hands.js'
import { visible, distance, hear, contact, fruitCount, perception, feelings } from './senses.js'
export { day, clock, DAY } from './climate.js'
export { perception }

export const sites = [
  { name: '东非 · 大湖区', lon: 34, lat: -1, tint: 0xa3b95f },
  { name: '东亚 · 江南', lon: 119, lat: 30, tint: 0x72ad63 },
  { name: '南美 · 亚马孙', lon: -64, lat: -4, tint: 0x579753 },
]
export const names = ['Kimi', 'DeepSeek']
export const models = ['workbuddy_4080:kimi-k3.2-flash', 'workbuddy_4080:deepseek-v4.1-flash']
export const colors = ['#ffbc65', '#80cdff']
export function terrain(seed, zone) {
  const r = random(seed + zone * 497),
    phase = r() * 6
  const shore = (x) => -10 + Math.sin(0.21 * x + phase) * 2.4 + Math.cos(x * 0.37 + 1) * 0.9
  const height = (x, z) => {
    const d = z - shore(x)
    const rise =
      1.4 +
      0.62 * Math.cos(0.28 * x + 0.13 * z + phase) +
      0.44 * Math.sin(0.32 * z - 0.2 * x) +
      0.33 * Math.sin(0.19 * z)
    return d < 0 ? Math.max(-3, 0.25 * d) : 0.025 * d + rise * (1 - Math.exp(-d * 0.19))
  }
  const place = (type, number, min) =>
    Array.from({ length: number }, (_, i) => {
      const x = r() * 45 - 22.5
      return { type, x, z: shore(x) + min + r() * (25 - min), key: type + i }
    })
  const bushes = place('fruit', 26, 2),
    trees = place('tree', 36, 2).filter((p) => Math.hypot(p.x, p.z) > 6.9)
  const water = Array.from({ length: 25 }, (_, i) => {
    const x = (i - 12) * 2
    return { x, z: shore(x) + 0.5, type: 'water', key: 'water' + i }
  })
  for (const tree of trees) tree.size = 0.72 + r() * 0.85
  for (const bush of bushes) {
    bush.yield = 3 + Math.floor(r() * 4)
    bush.grams = 15 + r() * 27
  }
  const rocks = place('rock', 34, 0.4).map((p) => ({ ...p, size: 0.17 + r() * 0.34 }))
  const resources = [...water, ...trees, ...bushes, ...rocks]
  return {
    seed,
    climate: climate(seed, zone, sites[zone].lat),
    water,
    rocks,
    shore,
    height,
    trees,
    bushes,
    resources,
    byKey: Object.fromEntries(resources.map((p) => [p.key, p])),
  }
}

export const TURN = 32 // animation substeps, independent of the duration in the world
// Compatibility for choices made before v4. New replies only enter via validSequence.
const legacyActions = {
  look: '观察',
  touch: '触摸',
  wait: '停留',
  walk: '行走',
  drink: '饮水',
  eat: '进食',
  rest: '休息',
}

function landing(land, zone) {
  const r = random(land.seed + zone * 173)
  for (let tries = 0; tries < 200; tries++) {
    const x = r() * 24 - 12,
      gap = 3.2 + r() * 1.5
    const spots = [x, x + gap].map((x) => ({ x, z: land.shore(x) + 3 + r() * 2 }))
    if (distance(...spots) > 5) continue
    if (
      spots.every((a) =>
        [...land.trees, ...land.bushes, ...land.rocks].every((p) => distance(a, p) > 0.85),
      ) &&
      !land.trees.some(
        (p) =>
          p.x > x &&
          p.x < x + gap &&
          Math.abs(p.z - spots[0].z - ((p.x - x) / gap) * (spots[1].z - spots[0].z)) < 0.4,
      )
    )
      return spots
  }
  return [
    { x: -2, z: -4 },
    { x: 2, z: -4 },
  ]
}

export function populate(seed, zone = 0) {
  const land = terrain(seed, zone),
    tick = arrival(land.climate)
  const spots = landing(land, zone)
  const people = spots.map((p, i) => {
    const other = spots[1 - i]
    return {
      ...p,
      name: names[i],
      angle: Math.atan2(other.x - p.x, other.z - p.z - 2),
      step: 0,
      body: bodyAtBirth(land, p, tick, i),
      action: '初醒',
      notes: [],
      known: {},
      trail: [],
      walking: false,
      observing: false,
      say: '',
      plan: null,
    }
  })
  const camp = {
    version: 4,
    seed,
    zone,
    tick,
    turn: 0,
    remaining: 0,
    period: 0,
    people,
    crop: {},
    pending: [null, null],
  }
  equip(camp, land)
  return camp
}

const between = (v, min, max) => Number.isFinite(v) && v >= min && v <= max
const finitePoint = (p) => ['x', 'y', 'z'].every((k) => Number.isFinite(p?.[k]))
const ranges = { s: [0.25, 6], turn: [-180, 180], pitch: [-60, 85], bend: [0, 1], mouth: [0, 1] }
function validControl(step, raw) {
  if (!step || typeof step !== 'object' || !Object.keys(step).length) return false
  return Object.entries(step).every(([k, v]) => {
    if (Object.hasOwn(ranges, k)) return between(v, ...ranges[k])
    if (k === 'move')
      return Array.isArray(v) && v.length === 2 && v.every(Number.isFinite) && Math.hypot(...v) <= 6.01
    if (!sides.includes(k)) return false
    if (!Array.isArray(v)) return !raw && finitePoint(v) && between(v.grip, 0, 1)
    if (v.length === 3) return raw && v.every((n) => between(n, 0, 1))
    return (
      v.length === 4 &&
      between(v[0], -1, 1) &&
      between(v[1], -1, 1) &&
      between(v[2], -0.35, 2.1) &&
      between(v[3], 0, 1)
    )
  })
}
function validSequence(a, raw) {
  return (
    (a?.note === undefined || (typeof a.note === 'string' && [...a.note].length <= 60)) &&
    typeof a?.say === 'string' &&
    [...a.say].length <= 48 &&
    Array.isArray(a.steps) &&
    a.steps.length > 0 &&
    a.steps.length <= 5 &&
    a.steps.every((s) => validControl(s, raw))
  )
}
function validAction(a) {
  if (a?.steps) return validSequence(a, false)
  return (
    a &&
    Object.hasOwn(legacyActions, a.act) &&
    typeof a.say === 'string' &&
    [...a.say].length <= 48 &&
    (a.target === null || (Number.isInteger(a.target) && a.target >= 0 && a.target < 14)) &&
    Number.isFinite(a.dx) &&
    Number.isFinite(a.dz) &&
    Math.hypot(a.dx, a.dz) <= 8.01
  )
}

function validPhysics(c) {
  if (
    !Array.isArray(c.people) ||
    !Array.isArray(c.things) ||
    !Array.isArray(c.links) ||
    !Number.isSafeInteger(c.nextId) ||
    !c.plucked ||
    typeof c.plucked !== 'object'
  )
    return false
  const available = new Set()
  for (const b of c.things) {
    if (
      !finitePoint(b) ||
      !Number.isSafeInteger(b.id) ||
      b.id <= 0 ||
      b.id >= c.nextId ||
      available.has(b.id) ||
      !['rock', 'wood', 'fruit', 'flower'].includes(b.material) ||
      !['mass', 'radius', 'vx', 'vy', 'vz'].every((k) => Number.isFinite(b[k])) ||
      b.mass <= 0 ||
      b.radius <= 0
    )
      return false
    available.add(b.id)
  }
  if (
    !c.links.every(
      (v) =>
        Array.isArray(v) &&
        v.length === 3 &&
        v[0] !== v[1] &&
        available.has(v[0]) &&
        available.has(v[1]) &&
        v[2] > 0 &&
        Number.isFinite(v[2]),
    )
  )
    return false
  if (
    !Object.values(c.plucked).every(
      (v) => Array.isArray(v) && v.every((i) => Number.isInteger(i) && i >= 0 && i < 6),
    )
  )
    return false
  return c.people.every(
    (a) =>
      between(a?.pitch, -60, 85) &&
      between(a.bend, 0, 1) &&
      between(a.mouth, 0, 1) &&
      sides.every((k) => {
        const h = a[k]
        return (
          Array.isArray(h?.pose) &&
          h.pose.length === 4 &&
          h.pose.every(Number.isFinite) &&
          between(h.pose[3], 0, 1) &&
          between(h.water, 0, 45) &&
          typeof h.sense === 'string' &&
          (h.hold === null || available.delete(h.hold))
        )
      }),
  )
}

function validMotion(p) {
  if (!validAction(p)) return false
  if (!p.steps) return Number.isFinite(p.x) && Number.isFinite(p.z)
  return (
    Number.isInteger(p.index) &&
    between(p.index, 0, p.steps.length) &&
    between(p.elapsed, 0, 30.001) &&
    between(p.until, 0.25, 30.001) &&
    (p.index === p.steps.length || p.until > p.elapsed)
  )
}

export function validCamp(c, seed) {
  return (
    (c?.version === 3 || (c?.version === 4 && validPhysics(c))) &&
    c.seed === seed &&
    Number.isInteger(c.zone) &&
    !!sites[c.zone] &&
    Number.isInteger(c.turn) &&
    c.turn >= 0 &&
    Number.isInteger(c.remaining) &&
    c.remaining >= 0 &&
    c.remaining <= TURN &&
    Number.isFinite(c.tick) &&
    c.tick >= 0 &&
    Number.isFinite(c.period) &&
    between(c.period, 0, 2880) &&
    c.crop &&
    typeof c.crop === 'object' &&
    Object.values(c.crop).every((n) => Number.isFinite(n) && n >= 0 && n <= 6) &&
    Array.isArray(c.pending) &&
    c.pending.length === 2 &&
    c.pending.every((a) => a === null || validAction(a)) &&
    Array.isArray(c.people) &&
    c.people.length === 2 &&
    c.people.every(
      (a, i) =>
        a?.name === names[i] &&
        ['x', 'z', 'angle', 'step'].every((k) => Number.isFinite(a[k])) &&
        ['mass', 'thirst', 'water', 'food', 'energy', 'wear', 'wet', 'heat'].every((k) =>
          Number.isFinite(a.body?.[k]),
        ) &&
        a.body.mass > 0 &&
        Array.isArray(a.trail) &&
        a.trail.length <= 120 &&
        a.trail.every((p) => Number.isFinite(p?.x) && Number.isFinite(p.z)) &&
        a.known &&
        typeof a.known === 'object' &&
        Object.values(a.known).every((m) => typeof m?.type === 'string') &&
        Array.isArray(a.notes) &&
        a.notes.every((n) => Number.isFinite(n?.tick) && typeof n.text === 'string') &&
        (!c.remaining || validMotion(a.plan)),
    )
  )
}

// Resolve any legacy pending target against the old ordering once. Never redirect a paid choice to another object.
function oldTarget(c, land, i, choice) {
  const a = c.people[i],
    other = c.people[1 - i]
  if (choice.target === null) return { x: a.x + choice.dx, z: a.z + choice.dz, key: null }
  const range = (a.observing ? 13 : 8) * (Math.sin(2 * Math.PI * (c.tick / 960 + 1 / 24)) < -0.1 ? 0.58 : 1)
  const objects = [...land.resources, other]
    .filter((p) => p.type !== 'rock' && distance(a, p) <= range)
    .sort((p, q) => distance(a, p) - distance(a, q))
  const shore = objects.find((p) => p.type === 'water')
  const p = objects
    .filter((p) => p !== other && (p.type !== 'water' || p === shore))
    .slice(0, objects.includes(other) ? 13 : 14)
    .concat(other)[choice.target]
  return { x: p?.x ?? a.x, z: p?.z ?? a.z, key: p?.key ?? null }
}
export function restoreCamp(c, seed) {
  if (validCamp(c, seed)) {
    if (c.version === 3) {
      equip(c, terrain(c.seed, c.zone))
      c.version = 4
    }
    return c
  }
  if (
    c?.version !== 2 ||
    c.seed !== seed ||
    !sites[c.zone] ||
    !Array.isArray(c.people) ||
    c.people.length !== 2 ||
    !c.people.every(
      (a) =>
        a &&
        ['x', 'z', 'water', 'energy', 'food'].every((k) => Number.isFinite(a[k])) &&
        Array.isArray(a.notes),
    ) ||
    !Array.isArray(c.pending) ||
    c.pending.length !== 2 ||
    !c.pending.every((a) => a === null || validAction(a))
  )
    return null
  const land = terrain(seed, c.zone),
    time = (t) => 420 * 60 + t * 90
  const next = { ...c, version: 3, tick: time(c.tick), period: c.remaining ? 48 * 60 : 0, crop: {} }
  for (const [k, until] of Object.entries(c.regrow ?? {})) if (until > c.tick) next.crop[k] = 0
  delete next.regrow
  next.people = c.people.map((a, i) => {
    const { water, food, energy, ...person } = a
    const body = bodyAtBirth(land, a, next.tick, i)
    body.thirst = (1 - water / 100) * body.mass * 36
    body.energy = (food / 100) * body.mass * 31
    body.wear = 1 - energy / 100
    return {
      ...person,
      body,
      known: a.known ?? {},
      trail: a.trail ?? [],
      notes: (a.notes ?? []).map((n) => ({ ...n, tick: time(n.tick) })),
    }
  })
  next.pending = c.pending.map((choice, i) =>
    choice ? { ...choice, aim: oldTarget(c, land, i, choice) } : null,
  )
  return restoreCamp(next, seed)
}
// Static landmarks keep their last observed state. Never update berries from beyond sight.
function remember(camp, land, i) {
  const a = camp.people[i]
  a.known ??= {}
  for (const { p, type } of visible(camp, land, i)) {
    if (p.key) a.known[p.key] = { type, tick: camp.tick }
  }
  a.trail ??= []
  if (!a.trail.length || distance(a, a.trail.at(-1)) >= 0.15) {
    a.trail.push({ x: a.x, z: a.z })
    if (a.trail.length > 120) a.trail.shift()
  }
}

export function landmarks(camp, land, i, seen = visible(camp, land, i)) {
  const known = new Map()
  for (const [key, record] of Object.entries(camp.people[i].known ?? {})) {
    const p = land.byKey[key]
    if (p && record) known.set(key, { p, type: record.type, tick: record.tick, current: false })
  }
  for (const { p, type } of seen) {
    if (p.key) known.set(p.key, { p, type, current: true })
  }
  return [...known.values()]
}

// Resolve both choices against the same instant, including after a partial failure and reload.
export async function collect(camp, land, send, save, capture) {
  if (camp.remaining) throw Error('本轮仍在行动')
  const eyes = names.map((_, i) => (camp.pending[i] ? null : capture(i)))
  const views = camp.people.map((a, i) => ({
    ...feelings(camp, land, i),
    hands: proprioception(a),
    frame: eyes[i]?.frame,
  }))
  const responses = await Promise.allSettled(
    views.map(async (view) => {
      const i = view.seat
      if (camp.pending[i]) return
      const reply = await send(view)
      const a = reply.action
      if (
        reply.seat !== i ||
        reply.turn !== view.turn ||
        reply.model !== models[i] ||
        !validSequence(a, true)
      )
        throw Error('未收到可执行动作')
      const choice = resolveSteps({ steps: a.steps, say: a.say }, eyes[i].project)
      if (a.note) choice.note = a.note
      if (!validAction(choice)) throw Error('无法确定手的位置')
      camp.pending[i] = choice
      save()
    }),
  )
  const errors = responses.flatMap((r, i) =>
    r.status === 'rejected' ? [names[i] + ' · ' + r.reason.message] : [],
  )
  if (errors.length) throw Error(errors.join('　'))
}

function note(camp, a, text) {
  a.notes.unshift({ tick: camp.tick, text })
  a.notes.length = Math.min(12, a.notes.length)
}

const approaches = ['walk', 'eat', 'drink', 'touch']
function planFor(camp, land, i) {
  const a = camp.people[i],
    choice = camp.pending[i]
  if (choice.steps) return motorPlan(a, choice)
  // Only a decision already paid for in a v2/v3 save can reach this path.
  const p = choice.aim ?? visible(camp, land, i)[choice.target]?.p
  const x = p?.x ?? a.x - Math.cos(a.angle) * choice.dx + Math.sin(a.angle) * choice.dz
  const z = p?.z ?? a.z + Math.sin(a.angle) * choice.dx + Math.cos(a.angle) * choice.dz
  const range = choice.target === null ? 0 : 0.66
  const metres = approaches.includes(choice.act) ? Math.min(8, Math.max(0, distance(a, { x, z }) - range)) : 0
  const seconds = { look: 9, touch: 5, wait: 90, rest: 900, eat: 32, drink: 13, walk: 0 }
  const duration = seconds[choice.act] + Math.ceil(metres / (0.62 * pace(a.body)))
  return {
    ...choice,
    x,
    z,
    key: p?.key ?? null,
    fromX: a.x,
    fromZ: a.z,
    metres,
    duration: Math.max(1, duration),
  }
}

export function beginTurn(camp, land) {
  if (camp.remaining || !camp.pending.every(validAction)) return false
  const plans = camp.people.map((_, i) => planFor(camp, land, i))
  const heard = camp.people.map((_, i) => hear(camp, land, i))
  camp.people.forEach((a, i) => {
    remember(camp, land, i)
    const plan = plans[i]
    a.before = { ...a.body, tick: camp.tick }
    a.plan = plan
    a.action = plan.steps ? '动作中' : legacyActions[plan.act]
    for (const side of sides) a[side].sense = ''
    a.say = plan.say
    a.observing = plan.act === 'look'
    if (plan.note) note(camp, a, '我看见「' + plan.note + '」')
    if (a.say) note(camp, a, '我说「' + a.say + '」')
    if (plans[1 - i].say && heard[i]) note(camp, a, '听见有人说「' + plans[1 - i].say + '」')
  })
  camp.pending = [null, null]
  camp.remaining = TURN
  camp.period = Math.max(...plans.map((p) => p.duration))
  camp.turn++
  return true
}

function move(a, land, other, seconds, env, goal = a.plan) {
  const left = (goal.metres ?? 8) - Math.hypot(a.x - goal.fromX, a.z - goal.fromZ)
  let remaining = Math.min(left, distance(a, goal) - (goal.target === null ? 0 : 0.66))
  if (remaining < 0.001 || goal.obstacle) return
  a.angle = Math.atan2(goal.x - a.x, goal.z - a.z)
  const dx = Math.sin(a.angle),
    dz = Math.cos(a.angle)
  const grade = dx * env.slopeX + dz * env.slopeZ
  const speed = (pace(a.body) * (1 - 0.26 * env.wet)) / (1 + Math.abs(grade) * 1.15 + Math.max(0, grade))
  remaining = Math.min(remaining, speed * seconds)
  while (remaining > 0.0001) {
    const step = Math.min(0.17, remaining)
    const pos = { x: a.x + dx * step, z: a.z + dz * step }
    if (Math.abs(pos.x) > 23 || pos.z > 19) goal.obstacle = '到了这片地形的边界'
    else if (pos.z < land.shore(pos.x) + 0.025) goal.obstacle = '水拦住了去路'
    else if (distance(pos, other) < 0.62) goal.obstacle = '前面有人'
    else if (land.trees.some((p) => distance(pos, p) < p.size * 0.16 + 0.24)) goal.obstacle = '被树干挡住'
    else if (land.rocks.some((p) => p.size > 0.31 && distance(pos, p) < p.size + 0.15))
      goal.obstacle = '脚碰到了石头'
    if (goal.obstacle) break
    a.x = pos.x
    a.z = pos.z
    a.step += step
    remaining -= step
  }
}

function complete(camp, land, i) {
  const a = camp.people[i],
    goal = a.plan,
    p = land.byKey[goal.key]
  const reached = p && distance(a, p) <= 1
  let result = legacyActions[goal.act]
  if (goal.act === 'eat') {
    if (reached && p.type === 'fruit' && fruitCount(camp, p) > 0) {
      const quantity = Math.min(
        fruitCount(camp, p),
        Math.max(0, Math.floor((a.body.mass * 12 - a.body.food - a.body.water) / p.grams)),
      )
      if (quantity > 0 && ingest(a.body, 'fruit', quantity * p.grams)) {
        camp.crop[p.key] = (camp.crop[p.key] ?? p.yield) - quantity
        result = '吃了' + quantity + '颗果子'
      } else result = '胃里太撑，吃不下'
    } else result = reached ? '枝上已经没有果子' : '没走到灌木旁'
  } else if (goal.act === 'drink') {
    if (reached && p.type === 'water') {
      const volume = Math.min(360, Math.max(45, a.body.thirst - a.body.water))
      result = ingest(a.body, 'water', volume) ? '喝到了水' : '胃里太撑，喝不下'
    } else result = '没走到水边'
  } else if (goal.act === 'touch') {
    result = reached ? contact(camp, land, p) : '手够不到'
  } else if (goal.act === 'look') {
    const found = [...new Set(visible(camp, land, i).map((o) => o.type))]
    result = found.length ? '环顾四周，看见' + found.join('、') : '环顾四周，没看清什么'
  } else if (goal.act === 'walk') {
    result = distance(a, goal) <= 0.72 ? '抵达目的地' : '未能抵达'
  }
  const travelled = Math.hypot(a.x - goal.fromX, a.z - goal.fromZ)
  const movement = travelled > 0.05 ? '走了约' + Math.max(1, Math.round(travelled / 0.75)) + '步，' : ''
  note(camp, a, movement + (goal.obstacle ? goal.obstacle + '，' : '') + result)
  goal.done = true
  a.walking = false
}

function grow(camp, land, w, seconds) {
  if (w.beam <= 0) return
  for (const key of Object.keys(camp.crop)) {
    const p = land.byKey[key]
    if (!p || camp.crop[key] >= p.yield) continue
    const env = local(land, p, w)
    camp.crop[key] = Math.min(p.yield, camp.crop[key] + (seconds * env.beam * (0.35 + env.wet)) / 4200)
  }
}

function moveBody(a, land, other, dt, env, command) {
  const [r, f] = command.step.move ?? [0, 0]
  const length = Math.hypot(r, f) * command.f
  if (!length) return
  const angle = a.angle
  const goal = {
    target: null,
    fromX: a.x,
    fromZ: a.z,
    metres: length,
    x: a.x + (-Math.cos(angle) * r + Math.sin(angle) * f) * command.f,
    z: a.z + (Math.sin(angle) * r + Math.cos(angle) * f) * command.f,
  }
  move(a, land, other, dt, env, goal)
  a.angle = angle
  if (goal.obstacle) a.plan.obstacle = goal.obstacle
}

function recordMotion(camp, a) {
  const p = a.plan,
    log = []
  const walked = Math.hypot(a.x - p.fromX, a.z - p.fromZ)
  if (walked > 0.05) log.push('移动约' + Math.max(1, Math.round(walked / 0.75)) + '步')
  if (p.obstacle) log.push(p.obstacle)
  const yaw = Math.round(p.steps.reduce((n, s) => n + (s.turn ?? 0), 0))
  if (yaw) log.push((yaw > 0 ? '右转' : '左转') + Math.abs(yaw) + '°')
  if (p.steps.some((s) => s.pitch !== undefined))
    log.push((a.pitch >= 0 ? '俯视' : '仰视') + Math.round(Math.abs(a.pitch)) + '°')
  if (p.steps.some((s) => s.bend !== undefined))
    log.push(a.bend > 0.6 ? '蹲下' : a.bend > 0.1 ? '屈膝' : '站直')
  for (const k of sides) {
    const h = a[k]
    const result =
      h.sense ||
      (p.steps.some((s) => s[k]) ? (h.pose[3] >= 0.3 ? '合拢，没握到东西' : '移动，没碰到东西') : '')
    if (result) log.push((k === 'left' ? '左手' : '右手') + result)
  }
  if (p.intake) log.push(p.intake)
  if (!log.length) log.push('停在原地')
  note(camp, a, log.join('，'))
}

export function stepCamp(camp, land) {
  if (!camp.remaining) return
  const dt = camp.period / TURN
  const hasMotion = camp.people.some((a) => a.plan.steps)
  const first = camp.turn % 2
  const order = [first, 1 - first]
  const w = weather(land, camp.tick)
  const start = camp.people.map((a) => ({
    height: land.height(a.x, a.z),
    step: a.step,
    env: local(land, a, w),
  }))
  // Split motion at keyframes as well as physics ticks. Both agents share each substep.
  let left = dt
  while (hasMotion && left > 1e-8) {
    let h = Math.min(left, 1 / 60)
    for (const { plan } of camp.people)
      if (plan.steps?.[plan.index]) h = Math.min(h, plan.until - plan.elapsed)
    const commands = camp.people.map((a) => (a.plan.steps ? motor(a, h) : null))
    for (const i of order)
      if (commands[i]) moveBody(camp.people[i], land, camp.people[1 - i], h, start[i].env, commands[i])
    stepHands(camp, land, h, commands)
    left -= h
  }
  camp.tick += dt
  camp.remaining--
  grow(camp, land, w, dt)
  for (const i of order) {
    const a = camp.people[i],
      plan = a.plan
    if (!plan.steps && !plan.done && approaches.includes(plan.act))
      move(a, land, camp.people[1 - i], dt, start[i].env)
    const metres = a.step - start[i].step
    a.walking = metres > 0
    const resting = plan.steps ? !a.walking && a.bend > 0.65 : plan.act === 'rest'
    metabolize(a.body, start[i].env, dt, metres, land.height(a.x, a.z) - start[i].height, resting)
    a.action = a.walking
      ? '行走'
      : plan.steps
        ? sides.some((k) => a[k].hold !== null)
          ? '握持'
          : a.bend > 0.6
            ? '蹲下'
            : '动作中'
        : plan.done
          ? '停留'
          : legacyActions[plan.act]
    if (!plan.steps && !plan.done && (!camp.remaining || dt * (TURN - camp.remaining) >= plan.duration))
      complete(camp, land, i)
    if (!camp.remaining) {
      if (plan.steps) recordMotion(camp, a)
      a.plan = null
      a.action = sides.some((k) => a[k].hold !== null) ? '握持' : a.bend > 0.6 ? '蹲下' : '停留'
      a.walking = false
    }
  }
  if (!camp.remaining) for (const i of [0, 1]) remember(camp, land, i)
}
