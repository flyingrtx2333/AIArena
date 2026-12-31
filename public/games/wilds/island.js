// All dynamics use simulation turns, including during server reconstruction and spectator seeks.
import { B, H, R, hash, clamp, mix, smooth, index } from './world.js'
import { grid, surface, Z, Y } from './perception.js'
import { fruit } from './life.js'

const dist = ([a, b], [x, z]) => Math.hypot(a - x, b - z)
export function weatherAt(seed, turn) {
  const phase = (turn - 1) % 5
  const front = (period, salt) => {
    const t = (turn - 1) / period,
      i = Math.floor(t)
    return mix(hash(i, salt, seed), hash(i + 1, salt, seed), smooth(t - i))
  }
  const cloud = clamp(front(4, 1) * 0.78 + front(2, 2) * 0.35, 0, 1)
  const rain = clamp((cloud - 0.55) * 3, 0, 1)
  const mist = !rain && phase === 0 && cloud > 0.34
  const wind = Math.round(1 + front(3, 3) * 5 + rain * 4)
  const temp = Math.round([12, 22, 24, 17, 10][phase] + (front(10, 4) - 0.5) * 10 - 6 * rain)
  const visibility = Math.round((mist ? 9 : phase === 4 ? 12 : 25) * (1 - rain * 0.62))
  const sky = rain > 0.6 ? '大雨' : rain ? '小雨' : mist ? '晨雾' : cloud > 0.35 ? '多云' : '晴'
  return { turn, sky, cloud, rain, mist, wind, temp, visibility }
}

export function sheltered(w, [x, z], y) {
  return w.top(x, z + Z) > Math.floor(y) + 2
}
function temperature(w, p) {
  return Math.round(w.island.weather.temp - 0.45 * (p.y - Y))
}
export function canSee(w, from, to) {
  const d = dist(from, to)
  if (d > w.island.weather.visibility) return false
  const height = ([x, z]) => w.base(x, z + Z) + 1.5
  const a = height(from),
    b = height(to)
  for (let i = 1; i < d * 2; i++) {
    const t = i / (d * 2)
    const x = Math.round(mix(from[0], to[0], t)),
      z = Math.round(mix(from[1], to[1], t))
    if ((x === from[0] && z === from[1]) || (x === to[0] && z === to[1])) continue
    if (w.get(x, Math.floor(mix(a, b, t)), z + Z)) return false
  }
  return true
}
export function initIsland(w, actors, seed) {
  const patches = []
  // Scatter fruiting shrubs on real grassy columns, away from the supply piles.
  for (let x = -99; x <= 99; x += 9)
    for (let z = -108; z <= 81; z += 9) {
      const a = x + Math.floor(hash(x, z, seed) * 8),
        b = z + Math.floor(hash(z, x, seed + 1) * 8)
      const y = surface(w, a, b)
      if (y === null || w.get(a, y - 1, b + Z) !== B.grass || w.top(a, b + Z) > y) continue
      patches.push({ at: [a, b], y, left: 1 + Math.floor(hash(a, b, seed) * 3), growth: 0 })
    }
  w.island = { seed, weather: weatherAt(seed, 1), patches, ball: { at: [0, 2] }, revision: 0 }
  for (const p of actors) {
    p.bag[fruit] = 1
    p.fresh = [10]
    p.wet = 0
    p.stamina = 6
    p.trail = [grid(p)]
    p.seen = []
  }
}
export function islandView(w, actors, p, materials) {
  const { weather: c, ball, patches } = w.island,
    at = grid(p)
  const seen = (pos) => canSee(w, at, pos)
  const columns = []
  for (const id of w.owners.keys()) {
    const y = id % H,
      col = (id - y) / H
    const z = (col % (2 * R)) - R - Z,
      x = Math.floor(col / (2 * R)) - R
    if (seen([x, z])) columns.push([x, z, y - Y + 1, materials[w.cells[id]]])
  }
  const stock = {}
  for (const [mat, x] of [
    ['木', -10],
    ['石', 10],
  ]) {
    if (!seen([x - Math.sign(x), 0])) continue
    let n = 0
    for (let i = x - 1; i <= x + 1; i++)
      for (let j = -3; j <= 3; j++)
        for (let h = 0; h < 3; h++) if (materials[w.get(i, Y + h, Z + j)] === mat) n++
    stock[mat] = { at: [x, 0], 剩余: n }
  }
  return {
    // Describe immediate obstacles and failed inputs without prescribing a response.
    四邻: [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ].map(([dx, dz]) => {
      const x = at[0] + dx,
        z = at[1] + dz,
        y = surface(w, x, z)
      return [x, z, y === null ? '阻挡' : Math.abs(y - p.y) > 1 ? '陡坡' : '可走']
    }),
    最近受挫: p.history
      .filter((e) => e.failure)
      .slice(-4)
      .map((e) => e.failure),
    players: actors.filter((q) => seen(grid(q))).map((q) => ({ name: q.name, at: grid(q), mood: q.mood })),
    land: columns.sort((a, b) => dist(at, a) - dist(at, b)).slice(0, 72),
    stock,
    weather: {
      天: c.sky,
      气温: temperature(w, p),
      风速: c.wind,
      视距: c.visibility,
      头顶遮蔽: sheltered(w, at, p.y),
    },
    body: { 体力: p.stamina, 湿度: p.wet, 果子剩余保鲜: p.fresh.slice() },
    shrubs: patches.filter((o) => seen(o.at)).map((o) => ({ at: o.at, 果: o.left })),
    ball: seen(ball.at) ? ball.at : null,
    witnessed: p.seen,
    landmarks: [
      '草甸[0,0]',
      '北岸[-14,-10]',
      '东北坡[41,-47]',
      '西北林地[-32,-20]',
      '西岭[-65,4]',
      '南丘[14,60]',
      '东湾[23,7]',
      '东南高地[57,36]',
      '木堆[-10,0]',
      '石堆[10,0]',
    ],
    signs_nearby: [...w.signs.values()].filter((s) => dist(at, s.at) <= 8 && seen(s.at)),
  }
}

// One flood fill per destination, cached until a voxel changes or the goal moves.
// Retain the route across movement ticks, without imposing a small search radius.
export function pathTo(w, p, x, z, reach, avoid) {
  const job = p.job,
    [sx, sz] = grid(p)
  const key = [x, z, reach, avoid, w.island.revision].join(',')
  if (job.pathKey !== key) {
    job.pathKey = key
    const start = index(sx, 0, sz + Z) / H
    const frontier = [[sx, sz, start, Math.round(p.y)]]
    const prev = new Int32Array(w.ground.length).fill(-1)
    prev[start] = start
    job.path = null
    for (let i = 0; i < frontier.length; i++) {
      const [u, v, id, gy] = frontier[i]
      if (Math.hypot(u - x, v - z) <= reach && (!avoid || x !== u || z !== v)) {
        job.path = []
        for (let j = id; j !== start; j = prev[j])
          job.path.push([Math.floor(j / (2 * R)) - R, (j % (2 * R)) - R - Z])
        break
      }
      for (const [a, b] of [
        [u + 1, v],
        [u - 1, v],
        [u, v + 1],
        [u, v - 1],
      ]) {
        const n = index(a, 0, b + Z) / H
        if (prev[n] !== -1) continue
        const y = surface(w, a, b)
        if (y === null || Math.abs(y - gy) > (w.eco ? 2 : 1)) continue
        prev[n] = id
        frontier.push([a, b, n, y])
      }
    }
  }
  return job.path ? job.path.pop() || true : false
}
export function speed(w, p) {
  const cold = temperature(w, p) < 12 && p.wet >= 2
  return (
    1 /
    (5 +
      (w.eco && p.y <= w.eco.water ? 5 : 0) +
      (p.stamina === 0 ? 2 : 0) +
      (cold ? 2 : 0) +
      (w.island.weather.rain > 0.5 ? 1 : 0))
  )
}
export function passFruit(p, q, n) {
  q.fresh.push(...p.fresh.splice(0, n))
  q.fresh.sort((a, b) => a - b)
}
export function pickPatch(w, p) {
  const at = grid(p)
  return w.island.patches
    .filter((o) => o.left && canSee(w, at, o.at) && (!p.job.d.at || !dist(p.job.d.at, o.at)))
    .sort((a, b) => dist(at, a.at) - dist(at, b.at))[0]
}
// A single shared ball. A moving player can intercept it. Obstructions stop it on
// the last free tile. No teams, goal locations, scoring or prescribed responses.
export function kick(w, p, target) {
  const ball = w.island.ball
  if (ball.flight || dist(grid(p), ball.at) > 1.5) return '球已不在脚边'
  const d = dist(ball.at, target)
  if (!d || d > 16) return '踢球距离须在1至16格'
  ball.flight = { from: ball.at, to: target, by: p.name, step: 0, length: Math.ceil(d * 3) }
  return ''
}
export function roll(w, actors) {
  const ball = w.island.ball,
    f = ball.flight
  if (!f) return
  const t = ++f.step / f.length
  const next = f.from.map((v, i) => Math.round(mix(v, f.to[i], t)))
  const y = surface(w, ...next),
    last = surface(w, ...ball.at)
  if (y !== null && Math.abs(last - y) <= 1) {
    ball.at = next
    const other = actors.find((q) => q.name !== f.by && dist(grid(q), next) < 0.8)
    if (!other && t < 1) return
    if (other) other.job.stopped = f.by
  }
  actors.find((p) => p.name === f.by).job.landing = ball.at
  delete ball.flight
}
export function finishIsland(w, actors, turn) {
  const { weather: c, patches } = w.island
  for (const o of patches) {
    if (o.left >= 3 || surface(w, ...o.at) === null) continue
    const exposed = !sheltered(w, o.at, o.y)
    o.growth += ((exposed ? 0.16 : 0.04) + (exposed ? c.rain * 0.5 : 0)) * (c.growth ?? 1)
    if (o.growth >= 1) {
      o.left++
      o.growth--
    }
  }
  for (const p of actors) {
    const { d, landing, stopped } = p.job,
      at = grid(p),
      temp = temperature(w, p)
    const cover = sheltered(w, at, p.y)
    if (c.rain && !cover) p.wet = Math.min(4, p.wet + (c.rain > 0.5 ? 2 : 1))
    else p.wet = Math.max(0, p.wet - (temp > 20 ? 2 : 1))
    const details = []
    if (landing) details.push('球停在[' + landing + ']')
    if (stopped) details.push('截住了' + stopped + '踢来的球')
    const cost = d.act === 'wait' || d.act === 'idle' ? -2 : 1
    p.stamina = clamp(p.stamina - cost - (p.wet >= 2 && temp < 12 ? 1 : 0), 0, 6)
    if (d.eat) {
      if (p.fresh.length) {
        if (w.eco?.living) p.job.nourished = (p.job.nourished || 0) + 1
        p.fresh.shift()
        p.stamina = Math.min(6, p.stamina + 4)
        details.push('吃果')
      } else details.push('没有果子可吃')
    }
    const before = p.fresh.length
    p.fresh = p.fresh.map((n) => n - (temp >= 23 ? 2 : 1)).filter((n) => n > 0)
    if (before > p.fresh.length) details.push('腐坏' + (before - p.fresh.length) + '份果')
    p.bag[fruit] = p.fresh.length
    if (details.length) p.result += ' · ' + details.join(' · ')
    const entry = p.history.at(-1)
    entry.result = p.result
    entry.at = at
    entry.sky = c.sky
    if (!p.job.n && d.act !== 'wait' && d.act !== 'idle') {
      const why = p.job.reason || p.job.skipped || (p.job.queue.length ? '途中' : '未完成')
      entry.failure = { turn, act: d.act, target: d.at || d.boxes?.[0] || d.to || d.mat, why }
    }
  }
  for (const p of actors) {
    p.seen = actors
      .filter((q) => q !== p && canSee(w, grid(p), grid(q)))
      .map((q) => ({
        name: q.name,
        at: grid(q),
        act: q.job.d.act,
        完成量: q.job.n,
      }))
  }
  w.island.previous = c
  w.island.weather = weatherAt(w.island.seed, turn + 1)
}
