// One simulation minute is the common unit for path travel, needs and actions.
export const needs = ['饱腹', '精力', '清洁', '乐趣', '社交']
export const residents = ['deepseek', 'claude']
export const actions = {
  cook: { place: 'kitchen', label: '做饭', time: 38, change: [72, -3, -4, 9, 0], cost: 16, skill: 'cooking' },
  wash: { place: 'kitchen', label: '洗漱', time: 15, change: [0, 3, 79, 0, 0] },
  snack: { place: 'dining', label: '吃水果', time: 19, change: [36, 3, 0, 4, 0] },
  nap: { place: 'sofa', label: '小憩', time: 78, change: [0, 45, 0, 5, 0] },
  read: { place: 'sofa', label: '看书', time: 46, change: [0, 7, 0, 36, 0], skill: 'writing' },
  sleep: { place: 'bed', label: '睡觉', time: 420, change: [0, 107, -7, 0, 0] },
  paint: { place: 'easel', label: '画画', time: 82, change: [0, -4, -7, 42, 0], skill: 'art', pay: 48 },
  work: { place: 'desk', label: '写稿', time: 108, change: [0, -9, 0, -9, 0], skill: 'writing', pay: 110 },
  water: { place: 'plants', label: '打理花草', time: 32, change: [0, -2, -5, 31, 0], skill: 'garden' },
  chat: { place: 'friends', label: '聊聊天', time: 34, change: [0, 0, 0, 18, 56], bond: 8 },
  joke: { place: 'friends', label: '讲笑话', time: 21, change: [0, 0, 0, 27, 33], bond: 5 },
}
export const skills = { cooking: '烹饪', art: '绘画', writing: '写作', garden: '园艺' }
export const clamp = (x, min = 0, max = 100) => Math.max(min, Math.min(max, x))
export const dayOf = (time) => 1 + Math.floor(time / 1440)
export const clock = (time) =>
  [Math.floor(time / 60) % 24, Math.floor(time) % 60].map((v) => String(v).padStart(2, '0')).join(':')
const half = Math.PI / 2
const spots = {
  cook: [-3.92, -2.477, Math.PI],
  wash: [-2.43, -2.477, Math.PI],
  snack: [-3.29, 0.387, Math.PI],
  nap: [0.19, 0.3, 0],
  read: [-0.568, 0.3, 0],
  paint: [-3.87, 2.016, -1.88],
  work: [3.94, 1.046, half],
  water: [2.643, 2.841, 0],
}
function destination(action, id) {
  if (action === 'sleep') return [id ? 4.953 : 2.241, -1.937, id ? -half : half]
  if (actions[action].bond) return id ? [-1.237, 2.36, -2.14] : [-2.304, 1.678, 1.001]
  return spots[action]
}

// Expanded furniture footprints. Visibility graph edges may touch but never cross an edge.
const obstacles = [
  [-5.65, -3.86, -1.445, -2.62],
  [-1.55, -3.82, -0.66, -2.716],
  [0.67, -3.85, 1.98, -2.63],
  [-2.21, -1.39, 1.553, 0.185],
  [-1.19, 0.375, 0.74, 1.742],
  [-5.19, -1.74, -2.77, 0.084],
  [-4.19, 0.084, -3.602, 0.664],
  [-3.49, -1.893, -2.682, -1.039],
  [-5.53, 1.006, -4.12, 2.534],
  [-5.526, 2.75, -4.507, 3.729],
  [1.556, -3.78, 1.938, -1.818],
  [2.301, -3.766, 4.901, -0.792],
  [1.95, -3.83, 5.542, -2.728],
  [4.408, 0.319, 5.63, 3.119],
  [3.616, 1.189, 4.459, 2.218],
  [1.451, 3.018, 3.948, 3.91],
  [4.702, 2.966, 5.637, 3.856],
]
export function walkable([x, z]) {
  return (
    Number.isFinite(x) &&
    Number.isFinite(z) &&
    Math.abs(x) < 5.321 &&
    Math.abs(z) < 3.559 &&
    !obstacles.some(([l, t, r, b]) => x > l && x < r && z > t && z < b)
  )
}
function clear([x, z], [u, v]) {
  return obstacles.every(([l, t, r, b]) => {
    let lo = 0,
      hi = 1
    for (const [a, delta, start, end] of [
      [x, u - x, l, r],
      [z, v - z, t, b],
    ]) {
      if (Math.abs(delta) < 1e-7) {
        if (a <= start || a >= end) return true
        continue
      }
      const p = (start - a) / delta,
        q = (end - a) / delta
      lo = Math.max(lo, Math.min(p, q))
      hi = Math.min(hi, Math.max(p, q))
    }
    return lo >= hi - 1e-7
  })
}
const corners = obstacles
  .flatMap(([l, t, r, b]) => [
    [l, t],
    [l, b],
    [r, t],
    [r, b],
  ])
  .filter(walkable)
const dist = ([x, z], [u, v]) => Math.hypot(x - u, z - v)
const edges = corners.map((p) => corners.map((q) => (clear(p, q) ? dist(p, q) : Infinity)))
export function path(from, to) {
  if (!walkable(to)) return null
  if (clear(from, to)) return [to]
  const points = [...corners, from, to]
  const start = corners.length,
    end = start + 1
  const costs = points.map(() => Infinity),
    prior = [],
    visited = new Set()
  costs[start] = 0
  while (!visited.has(end)) {
    let i = -1
    for (let j = 0; j < points.length; j++) if (!visited.has(j) && costs[j] < (costs[i] ?? Infinity)) i = j
    if (i < 0) return null
    visited.add(i)
    for (let j = 0; j < points.length; j++) {
      if (visited.has(j)) continue
      const d = edges[i]?.[j] ?? (clear(points[i], points[j]) ? dist(points[i], points[j]) : Infinity)
      if (costs[i] + d < costs[j]) {
        costs[j] = costs[i] + d
        prior[j] = i
      }
    }
  }
  const route = []
  for (let k = end; k !== start; k = prior[k]) route.unshift(points[k])
  return route
}
function resident(id) {
  return {
    id,
    x: id ? -1.27 : -2.366,
    z: id ? 2.341 : 1.628,
    yaw: id ? -2.13 : 1,
    needs: id ? [74, 80, 77, 56, 55] : [51, 84, 72, 79, 69],
    skills: { art: 0, writing: 0, garden: 0, cooking: 0 },
    job: null,
    wait: 0,
    history: [],
    stride: 0,
  }
}
export function start() {
  const world = {
    version: 1,
    time: 8 * 60,
    money: 1280,
    bond: 24,
    people: [resident(0), resident(1)],
    log: [],
    style: 0,
    owned: [0],
    selected: 0,
  }
  command(world, 0, 'chat')
  return world
}
const validStyle = (n) => Number.isInteger(n) && n >= 0 && n <= 3
const validKey = (k) => typeof k === 'string' && Object.hasOwn(actions, k)
const bounded = (v) => Number.isFinite(v) && v >= 0 && v <= 100
function validResident(p, i, people) {
  if (p.id !== i || !walkable([p.x, p.z]) || ![p.yaw, p.stride, p.wait].every(Number.isFinite)) return false
  if (p.needs.length !== 5 || !p.needs.every(bounded) || !p.history.every(validKey)) return false
  if (!Object.keys(skills).every((k) => Number.isInteger(p.skills[k]) && p.skills[k] >= 0 && p.skills[k] <= 10))
    return false
  const j = p.job
  if (j === null) return true
  if (!j.route.every(walkable) || !Number.isFinite(j.left)) return false
  if (j.key === 'go') return j.route.length > 0
  if (!validKey(j.key) || !Number.isFinite(j.yaw) || j.left < 0 || j.left > actions[j.key].time) return false
  return !actions[j.key].bond || people[1 - i].job?.key === j.key
}
function validEvent(e) {
  if (!Number.isFinite(e.time) || !Number.isFinite(e.amount)) return false
  return e.style != null ? validStyle(e.style) : validKey(e.key) && [0, 1].includes(e.id)
}
export function restore(raw) {
  try {
    const s = JSON.parse(raw)
    if (
      s?.version === 1 &&
      Number.isFinite(s.time) &&
      s.time >= 0 &&
      [0, 1].includes(s.selected) &&
      validStyle(s.style) &&
      s.owned.every(validStyle) &&
      s.owned.includes(s.style) &&
      Number.isSafeInteger(s.money) &&
      s.money >= 0 &&
      bounded(s.bond) &&
      s.log.every(validEvent) &&
      s.people.length === 2 &&
      s.people.every(validResident)
    )
      return s
  } catch {
    /* Ignore an unreadable or stale local save. */
  }
  return start()
}
function record(s, event) {
  s.log.unshift({ time: s.time, ...event })
  s.log.length = Math.min(s.log.length, 60)
}
export function buy(s, index) {
  if (!validStyle(index)) return false
  if (!s.owned.includes(index)) {
    if (s.money < 240) return false
    s.money -= 240
    s.owned.push(index)
    record(s, { style: index, amount: -240 })
  }
  s.style = index
  return true
}
export function available(s, id, key) {
  const other = s.people[1 - id].job,
    a = actions[key]
  if (!validKey(key)) return '无效行动'
  if (a.cost > s.money) return '余额不足'
  if (!other || other.key === 'go' || actions[other.key].bond) return ''
  if (a.bond) return other.key === 'sleep' ? '室友正在睡觉' : '室友正在忙'
  if (a.place === actions[other.key].place && key !== 'sleep') return '正在使用'
  return ''
}
function assign(p, key, to, route) {
  p.job = { key, route, yaw: to[2], left: actions[key]?.time ?? 0 }
  p.wait = 0
}
export function stop(s, id) {
  const p = s.people[id]
  if (actions[p.job?.key]?.bond) {
    s.people[1 - id].job = null
    s.people[1 - id].wait = 5
  }
  p.job = null
  p.wait = 8
}
export function command(s, id, key, point) {
  const error = key === 'go' ? (point && walkable(point) ? '' : '这里无法到达') : available(s, id, key)
  if (error) return error
  const target = key === 'go' ? point : destination(key, id)
  const route = path([s.people[id].x, s.people[id].z], target.slice(0, 2))
  if (!route) return '这里无法到达'
  const other = s.people[1 - id],
    joint = actions[key]?.bond
  const meeting = joint && destination(key, other.id)
  const second = joint && path([other.x, other.z], meeting.slice(0, 2))
  if (joint && !second) return '这里无法到达'
  stop(s, id)
  assign(s.people[id], key, target, route)
  if (joint) assign(other, key, meeting, second)
  return ''
}
export function mood(p) {
  const low = Math.min(...p.needs)
  if (p.job?.key === 'sleep' && !p.job.route.length) return '熟睡'
  if (low < 26) return ['饿了', '困倦', '不舒服', '无聊', '孤单'][p.needs.indexOf(low)]
  if (p.job?.key === 'paint' || p.job?.key === 'work') return '专注'
  return low > 48 ? '愉快' : '放松'
}
export function decide(s, p) {
  const hour = (s.time / 60) % 24
  const night = hour >= 22 || hour < 6
  const score = (key) => {
    const a = actions[key]
    let value = a.change.reduce((sum, delta, i) => {
      const n = p.needs[i]
      return sum + Math.min(delta, 100 - n) * (1 - n / 100) ** 2 * (n < 25 ? 4 : 1)
    }, 0)
    if (night && key === 'sleep' && p.needs[1] < 82) value += 130
    if (!night && key === 'sleep' && p.needs[1] > 23) value -= 80
    if (a.pay && hour >= 9 && hour < 19) value += s.money < 400 ? 30 : 12
    if ((p.id ? 'paint' : 'work') === key) value += 6
    if (key === 'cook' && s.money > 220) value += 3
    if (key === 'water' && hour < 11) value += 8
    return value - p.history.slice(-3).filter((k) => k === key).length * 18
  }
  return Object.keys(actions)
    .filter((key) => !available(s, p.id, key))
    .sort((a, b) => score(b) - score(a))[0]
}
function complete(s, p) {
  const key = p.job.key,
    a = actions[key]
  const gain = a.pay ? Math.floor(a.pay * (1 + p.skills[a.skill] * 0.12)) : 0
  const amount = gain - (a.cost || 0)
  if (amount < 0 && s.money + amount < 0) {
    stop(s, p.id)
    return
  }
  s.money += amount
  if (a.bond) s.bond = clamp(s.bond + a.bond)
  for (const who of a.bond ? s.people : [p]) {
    if (a.cost) who.needs = who.needs.map((v, i) => clamp(v + a.change[i]))
    if (a.skill) who.skills[a.skill] = clamp(who.skills[a.skill] + 1, 0, 10)
    who.history = [...who.history.slice(-5), key]
    who.job = null
    who.wait = 6
  }
  record(s, { id: p.id, key, amount })
}
export function advance(s, minutes, orders = []) {
  // Substep fast-forward so a slow device cannot skip a destination or double-pay a shared action.
  while (minutes > 0) {
    const dt = Math.min(minutes, 0.5)
    minutes -= dt
    s.time += dt
    for (const p of s.people) {
      const job = p.job,
        a = actions[job?.key]
      const sleeping = job?.key === 'sleep' && !job.route.length
      const decay = sleeping ? [0.026, 0, 0.018, 0.009, 0.015] : [0.119, 0.069, 0.052, 0.073, 0.076]
      p.needs = p.needs.map((v, i) => clamp(v - dt * decay[i]))
      if (!job) {
        p.wait -= dt
        if (p.wait <= 0 && !orders[p.id]) command(s, p.id, decide(s, p))
      } else if (job.route.length) {
        const [u, v] = job.route[0],
          dx = u - p.x,
          dz = v - p.z,
          d = Math.hypot(dx, dz)
        const step = Math.min(d, dt * 0.444)
        if (d > 0.00001) {
          p.yaw = Math.atan2(dx, dz)
          p.stride += step * 5.81
          p.x += (dx * step) / d
          p.z += (dz * step) / d
        }
        if (d <= step) {
          p.x = u
          p.z = v
          job.route.shift()
          if (!job.route.length) {
            if (a) p.yaw = job.yaw
            else {
              p.job = null
              p.wait = 13
            }
          }
        }
      } else if (!a.bond || !s.people[1 - p.id].job.route.length) {
        const fraction = Math.min(dt, job.left) / a.time
        // A paid meal grants its effects together with payment, never before cancellation.
        if (!a.cost) p.needs = p.needs.map((v, i) => clamp(v + a.change[i] * fraction))
        job.left -= dt
        if (job.left <= 0 && (!a.bond || p.id === 1)) complete(s, p)
      }
    }
  }
}
