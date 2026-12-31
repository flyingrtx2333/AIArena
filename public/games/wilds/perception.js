// Observations are made from the simulation grid, never from the spectator camera.
import { B, R, H, SEA } from './world.js'

const W = R * 2
const radius = 8
export const Y = 20,
  Z = 16
export const grid = (p) => [Math.floor(p.x), Math.floor(p.z) - Z]
// The playable area uses island coordinates. The terrain's storage includes
// four extra rows on its north side because of the local origin offset.
export const islandMargin = (x, z) => Math.min(x + 108, 107 - x, z + 120, 91 - z)
export function surface(w, x, z) {
  const zz = z + Z
  if (w.eco && islandMargin(x, z) < 0) return null
  if (x < -R + 4 || x > R - 5 || zz < -R + 4 || zz > R - 5) return null
  const gy = w.ground[(x + R) * W + zz + R]
  if (w.eco && gy <= SEA) return SEA
  if (gy <= SEA || gy >= H - 2) return null
  if (w.get(x, gy, zz) || w.get(x, gy + 1, zz)) return null
  return gy
}
const within = ([x, z], [u, v]) => (x - u) ** 2 + (z - v) ** 2 <= radius ** 2
const material = { [B.wood]: '木', [B.brick]: '石', [B.lamp]: '灯' }

// Traverse the line from eye to eye. A wall's near face is visible, its far
// side isn't. At a corner check both adjacent cells, avoiding diagonal peeks.
export function visible(w, [x, z], [u, v]) {
  if (!within([x, z], [u, v])) return false
  const dx = Math.abs(u - x),
    dz = Math.abs(v - z),
    sx = Math.sign(u - x),
    sz = Math.sign(v - z)
  const blocked = (a, b) => w.get(a, Y + 1, b + Z) !== 0
  let i = 0,
    j = 0
  while (i < dx || j < dz) {
    const order = (2 * i + 1) * dz - (2 * j + 1) * dx
    if (!order && (blocked(x + sx, z) || blocked(x, z + sz))) return false
    if (order <= 0) {
      x += sx
      i++
    }
    if (order >= 0) {
      z += sz
      j++
    }
    if ((x !== u || z !== v) && blocked(x, z)) return false
  }
  return true
}
export const walkable = (w, x, z) =>
  w.open
    ? surface(w, x, z) !== null
    : Math.abs(x) <= 8 && Math.abs(z) <= 8 && !w.get(x, Y, z + Z) && !w.get(x, Y + 1, z + Z)

function field(w, actors, p) {
  const at = grid(p),
    players = [],
    land = [],
    stock = {},
    bushes = []
  const seen = (pos) => visible(w, at, pos)
  for (const q of actors) if (seen(grid(q))) players.push({ name: q.name, at: grid(q) })
  for (const o of w.life.orchards) if (seen([o.x, o.z])) bushes.push({ at: [o.x, o.z], 果: o.left })
  // Remember the site of a pile, but count only what fits in the current view.
  for (const [mat, side] of [
    ['木', -1],
    ['石', 1],
  ]) {
    let cells = 0,
      count = 0
    for (let x = 9; x <= 11; x++)
      for (let z = -3; z <= 3; z++) {
        if (!seen([side * x, z])) continue
        cells++
        for (let h = 0; h < 3; h++) if (material[w.get(side * x, Y + h, Z + z)] === mat) count++
      }
    if (cells) stock[mat] = { 看见: count, 可见地块: cells, 总地块: 21 }
  }
  const columns = []
  for (let z = -8; z <= 8; z++) {
    let line = ''
    for (let x = -8; x <= 8; x++) {
      if (!seen([x, z])) {
        line += '?'
        continue
      }
      let col = ''
      for (let h = 0; h < 6; h++) col += material[w.get(x, Y + h, z + Z)] || '_'
      col = col.replace(/_+$/, '')
      if (col) columns.push([x, z, col])
      line += walkable(w, x, z) ? '.' : '#'
    }
    land.push(line)
  }
  return { at, players, land, columns, stock, bushes }
}

export function startSensing(actors) {
  for (const p of actors) {
    p.senses = { last: [], heard: [], lesson: '', failures: [] }
    // Previous attempts are factual outcomes of this player's own decisions.
    for (const e of p.history) if (e.failure) rememberFailure(p, e)
  }
}
function rememberFailure(p, e) {
  const list = p.senses.failures
  const { action, why } = e.failure
  const prior = list.findIndex((r) => r.动作 === action && r.结果 === why)
  const count = prior < 0 ? 0 : list.splice(prior, 1)[0].次数
  list.push({ 最近: e.when, 动作: action, 结果: why, 次数: count + 1 })
}

export function startWitnesses(actors) {
  for (const p of actors) {
    p.senses.heard = actors
      .filter((q) => q !== p && q.say && within(grid(p), grid(q)))
      .map((q) => q.name + ' ' + q.say)
    p.senses.last = []
  }
}
export function witness(w, actors, p, what, at = grid(p)) {
  for (const q of actors) {
    if (q === p || !visible(w, grid(q), grid(p)) || !visible(w, grid(q), at)) continue
    const list = q.senses.last
    const prior = list.find((r) => r.name === p.name && r.action === what)
    if (prior) {
      prior.at = at
      prior.count++
    } else list.push({ name: p.name, action: what, at, count: 1 })
  }
}

export function recordOutcome(p) {
  const { d, n, miss, reason, skipped, queue, ate } = p.job,
    e = p.history.at(-1)
  const cause = []
  if (reason) cause.push(reason)
  if (!n && !reason && d.act === 'gather') cause.push('料堆已空')
  if (!n && !reason && d.act === 'build') cause.push('目标已有方块')
  if (!n && skipped) cause.push(skipped)
  if ((queue.length || miss) && !reason) cause.push('未完成')
  if (d.eat && !ate) cause.push('没有果子可吃')
  if (cause.length) {
    const target = d.at || d.boxes?.[0] || d.to || d.mat
    e.failure = {
      action: [d.act, target, d.eat ? 'eat' : ''].filter(Boolean).join(' '),
      why: cause.join('、'),
    }
  }
  if (!p.senses) return
  if (e.failure) rememberFailure(p, e)
  if (d.lesson !== undefined) p.senses.lesson = d.lesson
  e.seen = p.senses.last.map(eventText)
}

export function eventText(r) {
  return (
    r.name + ' ' + r.action + ' [' + r.at + ']' + (r.count > 1 && r.action !== '移动' ? ' ×' + r.count : '')
  )
}

// One person's encounters, reconstructed from their own senses only. Preserve
// an earlier day's words even when the most recent conversation is long.
function encounters(p, actors, day) {
  const records = []
  for (const q of actors) {
    if (p === q) continue
    const others = { 人: q.name }
    for (let i = p.history.length - 1; i >= 0; i--) {
      const e = p.history[i]
      // The earlier, all-seeing protocol never recorded local sights.
      if (!e.seen) continue
      const said = e.heard.find((line) => line.startsWith(q.name + ' '))
      const seen = e.seen.find((line) => line.startsWith(q.name + ' '))
      const transfer = e.transfer?.find((line) => line.includes(q.name))
      if (said) {
        const quote = [e.when, said.slice(q.name.length + 1)]
        if (!others.最近听到) others.最近听到 = quote
        else if (
          !others.从前听到 &&
          !e.when.startsWith('第' + day + '天') &&
          said.slice(q.name.length + 1) !== others.最近听到[1]
        )
          others.从前听到 = quote
      }
      if (seen) others.最近看见 ??= [e.when, seen]
      if (transfer && !others.上次交付) {
        others.上次交付 = [e.when, transfer]
        const words = p.history
          .slice(i, i + 2)
          .flatMap((r) =>
            r.heard
              .filter((line) => line.startsWith(q.name + ' '))
              .map((line) => [r.when, line.slice(q.name.length + 1)]),
          )
        if (words.length) others.交付时及随后听到 = words
      }
    }
    if (Object.keys(others).length > 1) records.push(others)
  }
  return records
}

function legible(w, at, sign) {
  return Math.hypot(at[0] - sign.at[0], at[1] - sign.at[1]) <= 3 && visible(w, at, sign.at)
}

// Inscriptions belong to a place. Only their author can change them, from
// that tile. Players never get global read receipts or remote sign contents.
export function inscribe(w, actors) {
  const signs = w.life.signs
  for (const p of actors) {
    const text = p.job.d.sign
    if (text === undefined) continue
    const at = grid(p),
      name = p.name
    const old = signs.findIndex((s) => s.name === name && s.at[0] === at[0] && s.at[1] === at[1])
    if (old >= 0) signs.splice(old, 1)
    if (text) signs.push({ name, at, text, when: p.history.at(-1).when })
    const e = p.history.at(-1)
    if (text || old >= 0) e.inscription = { at, text }
  }
}

function traces(w, actors, p, at, day) {
  return {
    往来: encounters(p, actors, day),
    眼前留言: w.life.signs.filter((s) => legible(w, at, s)).map((s) => ({ ...s })),
    自己留下: w.life.signs
      .filter((s) => s.name === p.name)
      .slice(-3)
      .map(({ at, text }) => ({ at, text })),
  }
}

export function localView(w, actors, p, bag, personal) {
  const { players, land, columns, stock, bushes, at } = field(w, actors, p)
  const { last, heard, lesson, failures } = p.senses
  const { life, memory } = personal
  // No omniscient standings, other players' results, or contents of their bags.
  return {
    name: p.name,
    bag,
    players,
    land,
    stock,
    memory,
    life: {
      ...life,
      ...(w.life.signs ? traces(w, actors, p, at, life.第几天) : {}),
      自己位置: at,
      果丛: bushes,
      可见方块: columns,
      上轮见闻: last.map(eventText),
      听到: heard,
      受挫记录: failures.slice(-8),
      自己的经验: lesson,
      经历: life.经历?.slice(-8) ?? [],
    },
  }
}
