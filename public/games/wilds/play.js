import { B, R, H, SEA, SPAWN, inside, names } from './world.js'

export const freshBag = () => [0, 24, 12, 16, 72, 20, 56, 5, 8, 16, 0, 0, 0, 0, 0, 0, 8, 0, 0, 0]
export const recipes = [
  [B.log, 1, B.wood, 4],
  [B.birch, 1, B.wood, 4],
  [B.rock, 2, B.brick, 2],
  [B.rock, 1, B.tile, 3],
  [B.ore, 1, B.lamp, 4],
  [B.rock, 2, B.chalk, 2],
  [B.ore, 1, B.copper, 4],
]
export function craft(bag, [from, cost, to, n]) {
  if (bag[from] < cost) return false
  bag[from] -= cost
  bag[to] += n
  return true
}
export function look(p) {
  return [-Math.sin(p.yaw) * Math.cos(p.pitch), Math.sin(p.pitch), -Math.cos(p.yaw) * Math.cos(p.pitch)]
}
// Grid traversal returns the entered face as well as the occupied cell.
export function trace(w, origin, ray, limit = 7) {
  const cell = origin.map(Math.floor),
    step = ray.map(Math.sign)
  const delta = ray.map((d) => (d ? Math.abs(1 / d) : Infinity))
  const next = origin.map((n, i) =>
    step[i] > 0 ? (cell[i] + 1 - n) * delta[i] : step[i] < 0 ? (n - cell[i]) * delta[i] : Infinity,
  )
  let face = [0, 0, 0],
    d = 0
  while (d <= limit) {
    const [x, y, z] = cell,
      id = w.get(x, y, z)
    if (id) return { x, y, z, id, face, d }
    const k = next[0] < next[1] ? (next[0] < next[2] ? 0 : 2) : next[1] < next[2] ? 1 : 2
    d = next[k]
    if (!Number.isFinite(d)) break
    cell[k] += step[k]
    next[k] += delta[k]
    face = [0, 0, 0]
    face[k] = -step[k]
  }
  return null
}
export const aim = (w, p) => trace(w, [p.x, p.y + 1.62 + p.bob, p.z], look(p))
export const overlaps = (p, x, y, z) =>
  p.x + 0.3 > x && p.x - 0.3 < x + 1 && p.z + 0.3 > z && p.z - 0.3 < z + 1 && p.y + 1.79 > y && p.y < y + 1
export function blocked(w, x, y, z) {
  if (x < -R + 0.31 || x > R - 0.31 || z < -R + 0.31 || z > R - 0.31 || y < 0) return true
  for (let a = Math.floor(x - 0.2999); a <= Math.floor(x + 0.2999); a++)
    for (let b = Math.floor(z - 0.2999); b <= Math.floor(z + 0.2999); b++)
      for (let j = Math.floor(y + 0.0001); j <= Math.floor(y + 1.7899); j++) if (w.get(a, j, b)) return true
  return false
}
export function spawn(world, saved) {
  const p = { ...SPAWN, vy: 0, bob: 0, walk: 0, flying: false, grounded: false }
  if (
    saved &&
    ['x', 'y', 'z', 'pitch', 'yaw'].every((k) => Number.isFinite(saved[k])) &&
    saved.y <= H + 12 &&
    !blocked(world, saved.x, saved.y, saved.z)
  ) {
    for (const k of ['x', 'y', 'z', 'yaw', 'pitch']) p[k] = saved[k]
    p.flying = !!saved.flying
  } else if (blocked(world, p.x, p.y, p.z) || !world.get(Math.floor(p.x), p.y - 1, Math.floor(p.z))) {
    p.y = Math.max(SEA, world.top(Math.floor(p.x), Math.floor(p.z)))
  }
  return p
}
function shift(world, p, axis, amount) {
  if (!amount) return
  const start = p[axis]
  p[axis] += amount
  if (!blocked(world, p.x, p.y, p.z)) return
  p[axis] = start
  // Resolve against the nearest face without stepping through a one-block wall.
  let lo = 0,
    hi = 1
  for (let i = 0; i < 10; i++) {
    const t = (lo + hi) * 0.5
    p[axis] = start + t * amount
    if (blocked(world, p.x, p.y, p.z)) hi = t
    else lo = t
  }
  p[axis] = start + lo * amount
  if (axis === 'y') {
    p.grounded = amount < 0
    p.vy = 0
    if (Math.abs(p.y - Math.round(p.y)) < 0.001) p.y = Math.round(p.y)
  }
}
export function move(w, p, input, dt) {
  const { forward, right, run, jump, down } = input
  const swim = !p.flying && w.wet(p.x, p.y + 0.45, p.z)
  const speed =
    (p.flying ? (run ? 17 : 9) : swim ? 3 : run ? 7.7 : 4.8) / Math.max(1, Math.hypot(forward, right))
  const c = Math.cos(p.yaw),
    s = Math.sin(p.yaw)
  if (p.flying) p.vy = (Number(jump) - Number(down)) * speed
  else if (swim) p.vy = jump ? 8.4 : down ? -4 : Math.max(p.vy - 4 * dt, -1.7)
  else if (jump && p.grounded) p.vy = 8.4
  else p.vy = Math.max(-32, p.vy - dt * 24)
  p.grounded = false
  shift(w, p, 'x', (right * c - forward * s) * speed * dt)
  shift(w, p, 'z', (-forward * c - right * s) * speed * dt)
  shift(w, p, 'y', p.vy * dt)
  if (p.y > H + 12) p.y = H + 12
  const moving = p.grounded && (forward || right)
  if (moving) p.walk += speed * dt
  p.bob += ((moving ? Math.sin(p.walk * 2.5) * 0.038 : 0) - p.bob) * Math.min(1, dt * 18)
}
export function edit(w, p, bag, hit, block, creative) {
  if (!hit) return '距离太远'
  let { x, y, z, id, face } = hit
  if (block) {
    x += face[0]
    y += face[1]
    z += face[2]
    if (!creative && !bag[block]) return '材料不足'
    if (!inside(x, y, z) || !y || w.get(x, y, z) || overlaps(p, x, y, z)) return '这里放不下'
    if (!creative) bag[block]--
  } else {
    if (!y || w.get(x, y, z) !== id) return '基岩无法破坏'
    if (!creative) bag[id]++
  }
  w.set(x, y, z, block)
  return { x, y, z, id: block || id }
}

export function saveData(w, p, bag, slots, hour, creative) {
  const { x, y, z, yaw, pitch, flying } = p
  return { edits: [...w.changes], p: { x, y, z, yaw, pitch, flying }, bag, slots, hour, creative }
}
export function inventory(save) {
  const bag = save?.bag,
    slots = save?.slots
  return {
    bag:
      Array.isArray(bag) && bag.length === names.length && bag.every((v) => Number.isSafeInteger(v) && v >= 0)
        ? bag
        : freshBag(),
    slots:
      Array.isArray(slots) && slots.length === 9 && slots.every((v) => Number.isInteger(v) && names[v])
        ? slots
        : [1, 2, 3, 4, 5, 6, 7, 8, 9],
  }
}
