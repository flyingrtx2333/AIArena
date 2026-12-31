// The observer and the resident use the same local samples. The observer
// never receives whispered messages or the resident's own notebook.
import { warmth } from './thermal.js'
import { verbs } from './town.js'
import { grid, islandMargin, Z } from './perception.js'
import { names as materials, skyLight } from './world.js'
import { canSee } from './island.js'
import { daylight } from './life.js'
import { dailyView } from './origins.js'

function light(w, p) {
  const { day, direction } = skyLight(daylight[w.turnCount % 5])
  const weather = w.island.weather
  const intensity = day * (1 - Math.min(1, weather.cloud * 0.66 + weather.rain * 0.75))
  const beam = direction.map((v) => v / Math.hypot(...direction))
  for (let d = 0; d < 60; d += 0.5) {
    if (
      w.get(
        Math.floor(p.x + beam[0] * d),
        Math.floor(p.y + 1.55 + beam[1] * d),
        Math.floor(p.z + beam[2] * d),
      )
    )
      return [0]
  }
  if (intensity < 0.01) return [0]
  return [Math.round(intensity * 100), ...beam.map((n) => Math.round(n * 100))]
}
export function sense(w, actors, p) {
  const v = dailyView(w, actors, p)
  const at = grid(p),
    [x, z] = at
  const relative = ([u, b]) => [u - x, b - z]
  const ground = []
  for (const d of [1, 4, 9, 16])
    for (const [dx, dz] of [
      [0, -d],
      [d, 0],
      [0, d],
      [-d, 0],
    ]) {
      const a = x + dx,
        b = z + dz
      if (islandMargin(a, b) < 0 || !canSee(w, at, [a, b])) continue
      const y = w.base(a, b + Z)
      const mat = w.get(a, y, b + Z)
      const wet = y <= w.eco.water
      ground.push([
        dx,
        dz,
        (wet ? w.eco.water : y) - Math.round(p.y),
        wet ? '水' : materials[mat || w.get(a, y - 1, b + Z)],
      ])
    }
  const bag = Object.entries(v.背包).filter(([, n]) => n)
  const readings = {
    身体: [v.身体.体力, v.身体.湿度],
    随身: Object.fromEntries(bag),
    气温: v.环境.气温,
    风: v.环境.风速,
    降水: Math.round(w.island.weather.rain * 100),
    直射光: light(w, p),
    物体经过: p.job?.motion,
    四周: ground,
    人: v.眼前的人.filter((q) => q.name !== p.name).map((q) => [q.name, ...relative(q.at)]),
    声音: p.heard
      .filter((m) => m.by !== p.name && m.turn === w.turnCount && m.kind !== 'whisper')
      .map((m) => [m.by, m.text]),
    刻字: v.附近文字.map((s) => [...relative(s.at), s.text]),
    枝果: v.果丛.map((o) => [...relative(o.at), o.果]),
    散物: v.地上物品.map(([m, n, a]) => [m, n, ...relative(a)]),
    形状: v.方块.map(([a, b, h, m]) => [a - x, b - z, h - v.此处.h, m]),
    材质: v.可见物资.map(([m, a]) => [m, ...relative(a)]),
    球: v.球 && relative(v.球),
    兔: v.兔群.map(relative),
    火: v.火.map(relative),
  }
  if (w.eco.living) {
    // Empty lists are actual local samples. Darkness or an obstruction
    // outside this view cannot establish absence elsewhere.
    readings.饱足 = Math.round(p.satiety)
    readings.热感 = warmth(w, at)
    readings.可见动作 = (p.seen ?? [])
      .filter((q) => q.完成量 > 0 && !['idle', 'wait'].includes(q.act))
      .map((q) => [q.name, verbs[q.act], ...relative(q.at)])
    if (p.job) readings.手脚 = [p.job.n, Boolean(p.job.blocked)]
    return Object.fromEntries(Object.entries(readings).filter(([, x]) => x != null))
  }
  return Object.fromEntries(
    Object.entries(readings).filter(([, item]) => item != null && (!Array.isArray(item) || item.length)),
  )
}
