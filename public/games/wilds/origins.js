// Six independent lives share one deterministic world. All decisions come from the
// day records. Environment updates neither choose nor substitute player actions.
import { thermalStep } from './thermal.js'
import { B, SEA, hash, index, clamp, foliage } from './world.js'
import { meadow, residents, begin, tick, observe, steps } from './town.js'
import { grid, islandMargin, surface, Z } from './perception.js'
import { initIsland, weatherAt, canSee } from './island.js'
import { fruit, dayOf, phaseOf } from './life.js'
export const names = ['小栎', '阿澈', '南星', '岚舟', '初禾', '石青']
export const originSeed = 4216
const dist = ([x, z], [a, b]) => Math.hypot(x - a, z - b)
const adjacent = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
]
export function climate(seed, turn) {
  const c = weatherAt(seed, turn),
    day = dayOf(turn),
    i = Math.floor((day - 1) / 25) % 4
  c.season = ['春', '夏', '秋', '冬'][i]
  c.temp += Math.round(12 * Math.sin(((day - 12) * Math.PI) / 50) - 4)
  c.growth = clamp((c.temp + 2) / 18, 0, 1.45)
  if (c.rain && c.temp <= 0) c.sky = '雪'
  return c
}
export function origins(seed = originSeed, living = false) {
  const w = meadow(true, seed)
  const actors = [...residents(true), ...residents(true)]
  for (const [i, p] of actors.entries()) {
    p.name = names[i]
    p.x = 0.5 + Math.round(4 * Math.cos((i * Math.PI) / 3))
    p.z = Z + 0.5 + Math.round(4 * Math.sin((i * Math.PI) / 3))
    p.bag.fill(0)
    p.bag[B.wood] = 4
    p.bag[B.brick] = 4
    if (living) p.satiety = 85
    p.journal = []
    p.encounters = []
    p.discovered = new Set()
  }
  initIsland(w, actors, seed)
  w.island.weather = climate(seed, 1)
  const eco = (w.eco = {
    living,
    prepare,
    use,
    advance,
    water: SEA,
    soil: 0,
    snow: 0,
    nodes: [],
    drops: [],
    animals: [],
    fires: [],
    flying: [],
    fly,
    births: 0,
    deaths: 0,
    burnt: 0,
    animalsFed: 0,
  })
  // Mineral outcrops occur on the actual land surface. Trees are harvested
  // from the generated trunks. No map annotations are given to players.
  for (let x = -105; x <= 105; x++)
    for (let z = -118; z <= 89; z++) {
      const y = w.base(x, z + Z),
        b = w.get(x, y, z + Z),
        r = hash(x, z, seed + 18)
      if (y <= SEA) continue
      if (b === B.log || b === B.birch) {
        eco.nodes.push({ at: [x, z], mat: '木', y, left: 1 })
      } else if (
        !b &&
        r < (y > 28 ? 0.042 : 0.009) &&
        Math.hypot(x, z) > 6 &&
        !w.island.patches.some((o) => o.at[0] === x && o.at[1] === z)
      ) {
        const ore = hash(x, z, seed + 61) < 0.13
        w.set(x, y, z + Z, ore ? B.ore : B.rock)
        eco.nodes.push({ at: [x, z], mat: ore ? '灯' : '石', y, left: 1 })
      }
    }
  for (const o of w.island.patches) {
    if (hash(...o.at, seed + 27) < 0.13) eco.animals.push({ at: [...o.at], energy: 26, age: 0 })
  }
  // Initial resources are part of the terrain, not edits to replay.
  w.changes.clear()
  w.dirty.clear()
  return { world: w, actors }
}
function nearby(w, p, items, match = () => true) {
  const at = grid(p),
    r = w.island.weather.visibility
  return items
    .filter(
      (o) =>
        Math.abs(o.at[0] - at[0]) <= r && Math.abs(o.at[1] - at[1]) <= r && match(o) && canSee(w, at, o.at),
    )
    .sort((a, b) => dist(at, a.at) - dist(at, b.at))
}
// The aim sets direction and launch speed, not a guaranteed landing tile.
// Water and solids dissipate momentum. Nothing here assigns points or teams.
function fly(w, actors) {
  const e = w.eco
  e.flying = e.flying.filter((f) => {
    for (let i = 0; i < 3; i++) {
      f.vy -= 9.81 / 60
      const nx = f.x + f.vx / 60,
        nz = f.z + f.vz / 60,
        ny = f.y + f.vy / 60
      const x = Math.floor(nx),
        z = Math.floor(nz)
      const wall = islandMargin(x, z) < 0 || w.get(x, Math.floor(ny), z + Z)
      const wet = ny <= e.water && w.base(x, z + Z) <= e.water
      if (wet || wall || ++f.age % 12 === 0) {
        const at = [Math.floor(f.x), Math.floor(f.z)]
        for (const q of actors) {
          const [u, v] = grid(q)
          if (canSee(w, [u, v], at))
            (q.job.motion ??= []).push([f.mat, at[0] - u, at[1] - v, Math.round((f.y - q.y) * 10) / 10])
        }
      }
      if (wall || wet) {
        const speed = Math.hypot(f.vx, f.vz)
        if (!wall && f.vy < 0 && speed > 2 && -f.vy < speed * 0.54) {
          f.vy *= -0.55
          f.vx *= 0.72
          f.vz *= 0.72
          f.hits++
          continue
        }
        const at = [Math.floor(f.x), Math.floor(f.z)]
        const p = actors.find((q) => q.name === f.by)
        e.drops.push({ at, mat: f.mat, left: 1, by: f.by, fresh: f.fresh })
        p.job.outcome =
          '抛出' +
          f.mat +
          '，' +
          (f.hits ? '触水反弹' + f.hits + '次，' : '') +
          (canSee(w, grid(p), at) ? '落在[' + at + ']' : '离开视线')
        return false
      }
      Object.assign(f, { x: nx, z: nz, y: ny })
    }
    return true
  })
}
function prepare(w, p) {
  const { d } = p.job
  if (!['plant', 'gather', 'drop', 'take', 'fish', 'craft', 'play', 'light', 'throw'].includes(d.act))
    return
  const j = p.job
  j.queue = [[]]
  j.local = {}
  if (d.act === 'gather' || d.act === 'take') {
    const source = nearby(
      w,
      p,
      d.act === 'take' ? w.eco.drops : w.eco.nodes,
      (o) => o.left && o.mat === d.mat && (!d.at || !dist(o.at, d.at)),
    )[0]
    if (source) j.local = source
    else {
      j.queue = []
      j.reason = '附近没看到指定物资'
    }
  }
  if (d.act === 'plant' || d.act === 'light') {
    j.local.at = d.at || grid(p)
    if (!canSee(w, grid(p), j.local.at)) {
      j.queue = []
      j.reason = '看不到目标'
    }
  }
}
function use(w, p, actors, ids) {
  const j = p.job,
    { d, local: o } = j,
    at = grid(p),
    [x, z] = o.at || at,
    y = w.base(x, z + Z),
    b = ids[d.mat],
    e = w.eco
  const fail = (s) => {
    j.reason = s
  }
  const done = (n, s) => {
    j.n = n
    j.outcome = s
  }
  if (d.act === 'gather') {
    if (!o.left) return fail('资源已取走')
    o.left = 0
    const wood = d.mat === '木'
    let n = 0
    if (wood) {
      for (let h = y; h < y + 12 && [B.log, B.birch].includes(w.get(x, h, z + Z)); h++) {
        w.set(x, h, z + Z, 0)
        n++
      }
      for (let a = x - 2; a <= x + 2; a++)
        for (let v = z - 2; v <= z + 2; v++)
          for (let h = y + 1; h <= y + n + 2; h++)
            if (foliage(w.get(a, h, v + Z)) && !w.owners.has(index(a, h, v + Z))) w.set(a, h, v + Z, 0)
      o.regrow = 0
    } else if ([B.rock, B.ore].includes(w.get(x, y, z + Z))) {
      w.set(x, y, z + Z, 0)
      n = d.mat === '石' ? 5 : 2
    }
    w.island.revision++
    if (!n) return fail('已无资源')
    p.bag[b] += n
    done(n, '采得' + n + d.mat)
  } else if (d.act === 'plant') {
    if (!p.fresh.length) return fail('没有果实')
    if (y <= e.water || surface(w, x, z) === null || w.island.patches.some((q) => !dist(o.at, q.at)))
      return fail('这里无法播种')
    p.fresh.shift()
    p.bag[fruit]--
    w.island.patches.push({ at: o.at, y, left: 0, growth: 0 })
    done(1, '播种成功 [' + o.at + ']')
  } else if (d.act === 'fish') {
    if (!adjacent.some(([a, v]) => w.base(x + a, z + v + Z) <= SEA)) return fail('不在水边')
    if (hash(x + z, w.turnCount, w.seed) > 0.62) return fail('没有咬钩')
    p.stamina = Math.min(6, p.stamina + 4)
    if (e.living) j.nourished = 1
    done(1, '钓到鱼并吃掉')
  } else if (d.act === 'throw') {
    if (!p.bag[b]) return fail('物资不足')
    const dx = d.at[0] - x,
      dz = d.at[1] - z
    const length = Math.hypot(dx, dz)
    if (!length) return fail('方向不明')
    const speed = Math.min(16, Math.sqrt(length * 10)) / length
    p.bag[b]--
    e.flying.push({
      x: x + 0.5,
      y: p.y + 1.5,
      z: z + 0.5,
      by: p.name,
      mat: d.mat,
      vx: dx * speed,
      vy: d.lift,
      vz: dz * speed,
      hits: 0,
      age: 0,
      fresh: b === fruit ? p.fresh.splice(0, 1) : [],
    })
    done(1, '抛出' + d.mat)
  } else if (d.act === 'drop') {
    const n = Math.min(p.bag[b], d.count)
    if (!n) return fail('物资不足')
    p.bag[b] -= n
    e.drops.push({ at, by: p.name, mat: d.mat, left: n, fresh: b === fruit ? p.fresh.splice(0, n) : [] })
    done(n, '放下' + n + d.mat)
  } else if (d.act === 'take') {
    const n = Math.min(o.left, d.count)
    if (!n) return fail('东西已被拿走')
    o.left -= n
    p.bag[b] += n
    if (b === fruit) {
      p.fresh.push(...o.fresh.splice(0, n))
      p.fresh.sort((a, b) => a - b)
    }
    done(n, '拾取' + o.by + '留下的' + n + d.mat)
  } else if (d.act === 'craft') {
    if (p.bag[B.brick] < 2 || !p.bag[B.wood]) return fail('物资不足')
    p.bag[B.brick] -= 2
    p.bag[B.wood]--
    p.bag[b] += 2
    done(2, '制作2' + d.mat)
  } else if (d.act === 'play') {
    done(1, '演奏 ' + d.tune)
    for (const q of actors)
      if (q !== p && dist(grid(q), at) <= 12)
        q.heard.push({ turn: w.turnCount + 1, kind: 'music', by: p.name, text: '♪' + d.tune })
  } else if (d.act === 'light') {
    if (!p.bag[B.wood] || y <= e.water) return fail('无木或积水')
    p.bag[B.wood]--
    e.fires.push({ at: [x, z], life: 5 })
    done(1, '点火 [' + [x, z] + ']')
  }
}
function nature(w, actors, t) {
  const e = w.eco,
    c = w.island.previous
  e.snow = clamp(e.snow + (c.temp <= 0 ? c.rain : -c.temp * 0.018), 0, 1)
  e.soil = clamp(e.soil * 0.79 + (c.temp > 0 ? c.rain : 0), 0, 3)
  e.water = SEA + Math.floor(e.soil * 0.8 + Math.sin(t * 1.3) * 0.35 + 0.25)
  if (e.living) thermalStep(w, actors, c)
  for (const f of e.fires.slice()) {
    const [x, z] = f.at
    if (e.living ? f.life <= 0 : c.rain > 0.4 || w.base(x, z + Z) <= e.water) {
      f.life = 0
      continue
    }
    if (!e.living) {
      f.life--
      for (const p of actors) if (dist(grid(p), f.at) < 3) p.wet = Math.max(0, p.wet - 2)
    }
    for (const [dx, dz] of adjacent) {
      const a = x + dx,
        b = z + dz,
        y = w.base(a, b + Z)
      if (
        hash(a + t, b, w.seed) > 0.16 + c.wind * 0.03 ||
        ![B.log, B.birch, B.wood].includes(w.get(a, y, b + Z))
      )
        continue
      w.set(a, y, b + Z, 0)
      w.owners.delete(index(a, y, b + Z))
      w.island.revision++
      e.burnt++
      e.fires.push({ at: [a, b], life: 3 })
      const tree = e.nodes.find((o) => o.mat === '木' && !dist(o.at, [a, b]))
      if (tree) {
        tree.left = 0
        tree.regrow = 0
      }
    }
  }
  e.fires = e.fires.filter((f) => f.life > 0)
  for (const o of e.drops)
    if (o.mat === '果') {
      o.fresh = o.fresh.map((n) => n - (c.temp >= 23 ? 2 : 1)).filter((n) => n > 0)
      o.left = o.fresh.length
    }
  e.drops = e.drops.filter((o) => o.left)
  for (const o of e.nodes)
    if (o.mat === '木' && !o.left) {
      o.regrow += c.growth * (1 + c.rain)
      const [x, z] = o.at
      if (o.regrow > 65 && w.top(x, z + Z) === o.y && !actors.some((p) => !dist(grid(p), o.at))) {
        for (let h = 0; h < 4; h++) w.set(x, o.y + h, z + Z, B.log)
        for (let i = -1; i <= 1; i++)
          for (let j = -1; j <= 1; j++)
            if (!w.get(x + i, o.y + 4, z + j + Z)) w.set(x + i, o.y + 4, z + j + Z, B.green)
        o.left = 1
        w.island.revision++
      }
    }
  for (const [i, a] of e.animals.slice().entries()) {
    a.age++
    a.energy--
    const [x, z] = a.at
    let target = null,
      best = 17
    for (const o of w.island.patches)
      if (o.left && dist(a.at, o.at) < best) {
        target = o
        best = dist(a.at, o.at)
      }
    if (best < 1.5 && a.energy < 20) {
      target.left--
      a.energy += 17
      e.animalsFed++
    }
    if (a.energy >= 30 && a.age > 12 && e.animals.length < 65) {
      a.energy -= 12
      e.animals.push({ at: a.at, energy: 12, age: 0 })
      e.births++
    }
    const options = adjacent
      .map(([dx, dz]) => [x + dx, z + dz])
      .filter((pos) => surface(w, ...pos) > e.water)
    if (options.length) {
      if (target && a.energy < 20) options.sort((u, v) => dist(u, target.at) - dist(v, target.at))
      a.at = options[target && a.energy < 20 ? 0 : Math.floor(hash(i, t, w.seed) * options.length)]
    }
  }
  const live = e.animals.filter((a) => a.age < 160 && a.energy > 0)
  e.deaths += e.animals.length - live.length
  e.animals = live
}
function advance(w, actors, turn) {
  const e = w.eco
  nature(w, actors, turn)
  for (const p of actors) {
    if (p.y <= e.water) p.wet = 4
    const visible = p.seen.map((q) => [q.name, q.act, q.完成量, q.at])
    const heard = p.heard.filter((m) => m.turn === turn && m.by !== p.name).map((m) => [m.by, m.text])
    if (visible.length || heard.length) p.encounters.push({ 轮: turn, 见: visible, 听: heard })
    for (const pos of p.trail.slice(p.lastStep || 0)) p.discovered.add(pos.join())
    const entry = p.history.at(-1)
    entry.distance = p.trail.length - (p.lastStep || 1)
    entry.season = w.island.previous.season
    p.lastStep = p.trail.length
    for (const q of actors)
      if (q.job.d.act === 'give' && q.job.n && q.job.d.to === p.name) {
        p.history.at(-1).result += ' · 收到' + q.name + q.job.n + q.job.d.mat
      }
  }
  w.island.weather = climate(w.island.seed, turn + 1)
}
export function dailyView(w, actors, p) {
  const s = observe(w, actors, p),
    e = w.eco,
    c = w.island.weather
  const mats = nearby(w, p, e.nodes, (o) => o.left)
    .slice(0, 10)
    .map((o) => [o.mat, o.at])
  const forecast = Array.from({ length: 5 }, (_, i) => {
    const k = climate(w.seed, c.turn + i)
    return [phaseOf(k.turn), k.sky, k.temp]
  })
  const history = p.history.slice(-5).map((h) => [h.turn, h.at, h.result, h.say])
  const earlier = p.journal.filter((_, i) => i % 12 === 0).slice(-6)
  return {
    玩家: p.name,
    第几天: dayOf(c.turn),
    季节: c.season,
    天气预报: forecast,
    此处: s.here,
    环境: s.weather,
    身体: s.body,
    背包: s.bag,
    四邻: s.四邻,
    地形: s.nearby_terrain,
    眼前的人: s.players,
    可见物资: mats,
    果丛: s.shrubs.slice(0, 10),
    球: s.ball,
    方块: s.land.slice(0, 24),
    兔群: nearby(w, p, e.animals)
      .slice(0, 6)
      .map((a) => a.at),
    地上物品: nearby(w, p, e.drops)
      .map((o) => [o.mat, o.left, o.at])
      .slice(0, 10),
    火: nearby(w, p, e.fires).map((f) => f.at),
    积雪: e.snow.toFixed(1),
    水位: e.water,
    附近文字: s.signs_nearby.slice(-6),
    昨日行动: history,
    亲历: p.encounters.slice(-5),
    失败: s.最近受挫,
    私人笔记: p.notebook,
    记忆: [...new Set([...earlier, ...p.journal.slice(-4)])],
  }
}
export function enact(w, actors, row, n) {
  begin(actors, row, w)
  for (let k = 0; k < steps; k++) tick(w, actors, n, k)
}
