import {
  canSee,
  pathTo,
  speed,
  pickPatch,
  kick,
  roll,
  passFruit,
  finishIsland,
  islandView,
} from './island.js'
import { lifeView, fruit, transfer, barter, finishLife } from './life.js'
import { Y, Z, walkable, surface, grid, localView, witness, startWitnesses, visible } from './perception.js'
import { B, World, R, H, SEA, index } from './world.js'
import { edit, overlaps } from './play.js'

export const people = ['小栎', '阿澈', '南星']
export const free = 'openrouter|nvidia/nemotron-3.5-super-vl:free'
export const defaultModel = 'flyingrtx|workbuddy_4080:kimi-k3.2-flash'
export const steps = 320
export const rounds = 8
const ids = {
  石: B.brick,
  木: B.wood,
  灯: B.lamp,
  瓦: B.tile,
  白石: B.chalk,
  原木: B.log,
  铜瓦: B.copper,
  叶: B.green,
  樱花: B.pink,
}
const goods = { ...ids, 果: fruit }
const stock = { 石: [], 木: [] }
for (let h = 3; h > 0; h--)
  for (let z = -3; z <= 3; z++)
    for (let x = 9; x <= 11; x++) {
      stock.石.push([x, z, h])
      stock.木.push([-x, z, h])
    }

export function meadow(open = false, naturalSeed = null) {
  const w = new World(naturalSeed ?? 906, [], naturalSeed !== null)
  for (let x = -11; x <= 11; x++)
    for (let z = -9; z <= 9; z++) {
      const start = index(x, 0, z + Z)
      w.cells.fill(B.dirt, start + 14, start + Y - 1)
      w.cells[start + Y - 1] = B.grass
      w.cells.fill(0, start + Y, start + H)
      w.ground[start / H] = Y
      w.scan(start / H)
    }
  if (naturalSeed === null)
    for (const [mat, cells] of Object.entries(stock))
      for (const [x, z, h] of cells) w.set(x, Y + h - 1, Z + z, ids[mat])
  w.changes.clear()
  w.owners = new Map()
  w.open = Boolean(open)
  w.chat = w.open ? [] : null
  w.signs = w.open ? new Map() : null
  w.turnCount = 0
  return w
}
export function residents(open = false) {
  return people.map((name, i) => {
    const bag = Array(20).fill(0)
    bag[B.brick] = open ? 48 : 32
    bag[B.wood] = open ? 48 : 22
    bag[B.lamp] = open ? 8 : 3
    if (open) {
      bag[B.tile] = 48
      bag[B.chalk] = 48
      bag[B.log] = 48
      bag[B.copper] = 48
      bag[B.green] = 32
      bag[B.pink] = 32
    }
    return {
      name,
      x: [-2.5, 0.5, 3.5][i],
      z: Z + [1.5, -0.5, 1.5][i],
      y: Y,
      yaw: [1.0, 0, -1.0][i],
      walk: 0,
      swing: 0,
      bag,
      built: 0,
      taken: 0,
      given: 0,
      history: [],
      say: '',
      result: '',
      ...(open
        ? {
            heard: [],
            notebook: { self: '', people: {} },
            mood: '',
            shout: '',
            whisper: '',
            whisperTo: '',
          }
        : {}),
    }
  })
}
const get = (w, x, z, h) => w.get(x, Y + h - 1, Z + z)
function decodeOwner(id) {
  const W = R * 2
  const y = id % H
  const col = (id - y) / H
  const zz = (col % W) - R
  const x = Math.floor(col / W) - R
  return [x, zz - Z, y - Y + 1, y]
}
const matChar = {
  [B.wood]: '木',
  [B.brick]: '石',
  [B.lamp]: '灯',
  [B.tile]: '瓦',
  [B.chalk]: '白石',
  [B.log]: '原木',
  [B.copper]: '铜瓦',
  [B.green]: '叶',
  [B.pink]: '樱花',
}
function land(w) {
  if (w.open) {
    if (!w.owners.size) return ['空草地']
    const cols = new Map()
    for (const id of w.owners.keys()) {
      const [x, z, h, y] = decodeOwner(id)
      const k = x + ',' + z
      let list = cols.get(k)
      if (!list) cols.set(k, (list = []))
      list.push([h, matChar[w.get(x, y, z + Z)] || '石'])
    }
    const items = []
    for (const [k, list] of cols) {
      list.sort((a, b) => a[0] - b[0])
      const runs = []
      for (const [h, m] of list) {
        const last = runs.at(-1)
        if (last && last[1] === h - 1 && last[2] === m) last[1] = h
        else runs.push([h, h, m])
      }
      items.push(k + ':' + runs.map(([a, b, m]) => (a === b ? a : a + '~' + b) + m).join(','))
      if (items.length >= 160) break
    }
    const more = cols.size > items.length ? [`另有${cols.size - items.length}列未全列`] : []
    return ['已放方块(x,z:h起~h止材料)', ...items, ...more]
  }
  // Actual occupied columns, run-length encoded along x. Includes partial builds.
  const rows = []
  for (let z = -6; z <= 6; z++) {
    const runs = []
    for (let x = -6; x <= 6; x++) {
      let col = ''
      for (let h = 1; h <= 6; h++) {
        const id = get(w, x, z, h)
        col += id === B.wood ? '木' : id === B.brick ? '石' : id === B.lamp ? '灯' : '_'
      }
      col = col.replace(/_+$/, '')
      if (!col) continue
      const last = runs.at(-1)
      if (last && last[1] === x - 1 && last[2] === col) last[1] = x
      else runs.push([x, x, col])
    }
    if (runs.length)
      rows.push('z=' + z + ' ' + runs.map(([a, b, c]) => (a === b ? a : a + '~' + b) + ':' + c).join(' '))
  }
  return rows.length ? ['各行x范围:从底到顶，_是空', ...rows] : ['空草地']
}
const OPEN_LANDMARKS = [
  '海湾草甸[0,0]',
  '北面海湾水域(z≤-15为海，不可走)',
  '东侧山坡[22,8]',
  '西南林地[-24,18]',
  '东南高地[24,22]',
  '西侧木堆[-10,0]',
  '东侧石堆[10,0]',
]
function terrainView(w, p) {
  const [px, pz] = grid(p)
  const W = R * 2
  const baseY = w.ground[(px + R) * W + (pz + Z + R)] || Y
  const rows = ['周边地形(步长2, .=平地 +=上坡 -=下坡 ~=海 ^=陡/挡):']
  for (let dz = -8; dz <= 8; dz += 2) {
    let row = ''
    for (let dx = -8; dx <= 8; dx += 2) {
      const tx = px + dx,
        tz = pz + dz,
        zz = tz + Z
      if (tx < -R + 4 || tx > R - 5 || zz < -R + 4 || zz > R - 5) {
        row += '~'
        continue
      }
      const gy = w.ground[(tx + R) * W + (zz + R)]
      if (gy <= SEA) row += '~'
      else if (w.get(tx, gy, zz) || w.get(tx, gy + 1, zz) || Math.abs(gy - baseY) >= 4) row += '^'
      else if (gy > baseY) row += '+'
      else if (gy < baseY) row += '-'
      else row += '.'
    }
    rows.push(`z=${String(pz + dz).padStart(3)} ${row}`)
  }
  return { here: { at: [px, pz], h: baseY - Y + 1 }, nearby_terrain: rows, landmarks: OPEN_LANDMARKS }
}
export function observe(w, actors, player) {
  const [x, z] = grid(player)
  const extra = w.life
    ? lifeView(
        w,
        actors,
        player,
        Object.fromEntries(
          faces.slice(0, 4).map(([dx, dz]) => {
            const a = x + dx,
              b = z + dz
            return [[a, b].join(','), walkable(w, a, b) ? '通' : '不通']
          }),
        ),
      )
    : { memory: player.history.slice(-7) }
  const bagKeys = w.island
    ? Object.keys(goods)
    : w.open
      ? Object.keys(ids)
      : Object.keys(w.life ? goods : ids)
  const bag = Object.fromEntries(bagKeys.map((m) => [m, player.bag[goods[m]]]))
  if (player.senses) return localView(w, actors, player, bag, extra)
  const openPhases = ['清晨', '正午', '下午', '黄昏', '夜晚']
  if (w.open) {
    const [px, pz] = [x, z]
    const tCount = w.turnCount || 0
    const timeLabel = `第${Math.floor(tCount / 5) + 1}天 · ${openPhases[tCount % 5]}`
    const common = {
      name: player.name,
      time: timeLabel,
      bag,
      ...terrainView(w, player),
      heard: player.heard.slice(-12),
      notebook: { self: player.notebook.self, people: { ...player.notebook.people } },
      ...extra,
    }
    if (w.island) return { ...common, ...islandView(w, actors, player, matChar) }
    return {
      ...common,
      players: actors.map((p) => {
        const at = grid(p)
        const dist = Number(Math.hypot(at[0] - px, at[1] - pz).toFixed(1))
        return { name: p.name, at, dist, ...(p.mood ? { mood: p.mood } : {}), result: p.result }
      }),
      land: land(w),
      stock: Object.fromEntries(
        Object.entries(stock).map(([m, cells]) => [m, cells.filter((c) => get(w, ...c)).length]),
      ),
      signs_nearby: [...w.signs.values()].filter((s) => Math.hypot(s.at[0] - px, s.at[1] - pz) <= 8),
    }
  }
  return {
    name: player.name,
    bag,
    players: actors.map((p) => ({ name: p.name, at: grid(p), say: p.say, result: p.result })),
    land: land(w),
    stock: Object.fromEntries(
      Object.entries(stock).map(([m, cells]) => [m, cells.filter((c) => get(w, ...c)).length]),
    ),
    ...extra,
  }
}
export async function decide(state, scenario, turn, send = fetch, retry = false, model = free) {
  const response = await send('/api/games/wilds/plan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, scenario, turn, state, ...(retry ? { retry: true } : {}) }),
  })
  const d = await response.json()
  if (!response.ok || !Object.hasOwn(verbs, d?.act) || typeof d.say !== 'string')
    throw new Error('NVIDIA 未返回有效决定')
  return d
}
const range = (a, b) => Array.from({ length: Math.abs(b - a) + 1 }, (_, i) => Math.min(a, b) + i)
function targets(d) {
  const queue = []
  if (d.boxes)
    for (const box of d.boxes) {
      const [x, z, x2, z2, y, y2, m, shape = 'solid'] = box
      const minX = Math.min(x, x2),
        maxX = Math.max(x, x2),
        minZ = Math.min(z, z2),
        maxZ = Math.max(z, z2),
        minY = Math.min(y, y2),
        maxY = Math.max(y, y2)
      const dx = maxX - minX,
        dz = maxZ - minZ
      for (const h of range(minY, maxY)) {
        const layer = h - minY
        for (const b of range(minZ, maxZ)) {
          for (const a of range(minX, maxX)) {
            if (shape === 'hollow') {
              if (a !== minX && a !== maxX && b !== minZ && b !== maxZ) continue
            } else if (shape === 'roof') {
              if (dx <= dz) {
                if (a < minX + layer || a > maxX - layer) continue
              } else if (b < minZ + layer || b > maxZ - layer) continue
            } else if (shape === 'arch' && layer < 2) {
              if (dx >= dz && dx >= 2) {
                const lo = Math.floor((minX + maxX) / 2)
                const hi = dx % 2 === 1 ? lo + 1 : lo
                if (a >= lo && a <= hi) continue
              } else if (dz > dx && dz >= 2) {
                const lo = Math.floor((minZ + maxZ) / 2)
                const hi = dz % 2 === 1 ? lo + 1 : lo
                if (b >= lo && b <= hi) continue
              }
            }
            queue.push([a, b, h, m])
          }
        }
      }
    }
  if (d.act === 'remove') queue.reverse()
  if (d.act === 'gather') {
    if (stock[d.mat]) for (const c of stock[d.mat]) queue.push([...c, d.mat])
    else queue.push([])
  }
  if (d.act === 'go') queue.push(d.at)
  if (['give', 'approach', 'accept', 'forage', 'kick'].includes(d.act)) queue.push([])
  return queue
}
export function begin(actors, decisions, w = null) {
  actors.forEach((p, i) => {
    // A null record is an exhausted response, never a voluntary wait.
    const d = decisions[i] ?? { act: 'missing', say: '' }
    p.say = d.say || ''
    if (w?.open) {
      p.shout = d.shout || ''
      p.whisper = d.whisper || ''
      p.whisperTo = d.whisper_to || ''
      if (typeof d.mood === 'string') p.mood = d.mood
      if (typeof d.self_note === 'string') p.notebook.self = d.self_note
      if (d.impressions && typeof d.impressions === 'object') {
        for (const [who, text] of Object.entries(d.impressions)) {
          if (typeof text !== 'string') continue
          if (text) p.notebook.people[who] = text
          else delete p.notebook.people[who]
        }
      }
    }
    // Never silently clip a blueprint or replace a failed action with a new
    // decision. Reject it as a whole, without spending or recovering blocks.
    const outside = w?.open
      ? d.boxes?.some(
          ([x1, z1, x2, z2, h1, h2]) =>
            x1 < -108 ||
            x2 < -108 ||
            x1 > 108 ||
            x2 > 108 ||
            z1 < -120 ||
            z2 < -120 ||
            z1 > 92 ||
            z2 > 92 ||
            h1 < -5 ||
            h2 < -5 ||
            h1 > 48 ||
            h2 > 48,
        )
      : d.boxes?.some((box) => box.slice(0, 4).some((n) => Math.abs(n) > 6))
    p.job = { d, queue: outside ? [] : targets(d), n: 0, miss: outside ? 1 : 0, move: null, cool: 0 }
    if (w?.island) {
      if (d.act === 'reach') {
        const at = grid(p)
        p.job.vector = d.at.map((x, i) => x - at[i])
      }
      if (d.act === 'kick') {
        if (canSee(w, grid(p), w.island.ball.at)) p.job.ball = w.island.ball.at
        else {
          p.job.reason = '看不到球'
          p.job.queue = []
        }
      }
      if (d.act === 'forage') {
        p.job.patch = pickPatch(w, p)
      }
      if (
        ['give', 'approach'].includes(d.act) &&
        !canSee(w, grid(p), grid(actors.find((q) => q.name === d.to)))
      ) {
        p.job.queue = []
        p.job.reason = '看不到对方'
        p.job.miss = 1
      }
    }
    if (w?.eco) w.eco.prepare(w, p)
    if (outside) p.job.reason = '超出施工范围'
  })
  if (actors[0].senses) startWitnesses(actors)
}
const faces = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, -1],
  [0, 0, 1],
]
function route(w, p, x, z, reach, avoid) {
  if (w.island) return pathTo(w, p, x, z, reach, avoid)
  const [a, b] = grid(p)
  const queue = [[a, b, null, w.open ? (surface(w, a, b) ?? Math.round(p.y)) : Y]],
    visited = new Set([a + ',' + b])
  const limit = w.open ? 2400 : 1000
  for (let i = 0; i < queue.length; i++) {
    const [u, v, first, gy] = queue[i]
    if (Math.hypot(u - x, v - z) <= reach && (!avoid || x !== u || z !== v)) return first || true
    if (visited.size >= limit) continue
    for (const [dx, dz] of faces.slice(0, 4)) {
      const c = u + dx,
        e = v + dz,
        key = c + ',' + e
      if (visited.has(key)) continue
      if (w.open) {
        const ngy = surface(w, c, e)
        if (ngy === null || Math.abs(ngy - gy) > 1) continue
        visited.add(key)
        queue.push([c, e, first || [c, e], ngy])
      } else if (walkable(w, c, e)) {
        visited.add(key)
        queue.push([c, e, first || [c, e], Y])
      }
    }
  }
  return false
}
export const verbs = {
  reach: '前行',
  stride: '迈步',
  throw: '抛出',
  idle: '空档',
  plant: '播种',
  drop: '放下',
  take: '拾取',
  light: '点火',
  play: '演奏',
  fish: '钓鱼',
  craft: '制作',
  kick: '踢球',
  go: '散步',
  approach: '走近',
  give: '送材料',
  build: '搭建',
  remove: '拆除',
  gather: '取材',
  wait: '停留',
  forage: '摘果',
  offer: '提议交换',
  accept: '交换',
  rest: '休息',
}
export function report(p) {
  const { d, n, miss, queue, reason } = p.job
  if (d.act === 'stride' || d.act === 'reach') return '走了 ' + n + ' 步'
  const detail = reason ? `（${reason}）` : ''
  const fail = miss || queue.length ? ' · 未完成' + detail : ''
  if (p.job.local) return p.job.outcome || reason || '途中'
  if (d.act === 'idle') return '未安排动作'
  if (d.act === 'kick') return reason || (n ? '踢球' : '未踢到球')
  if (p.fresh && d.act === 'go' && !n && !reason) return '途中 [' + grid(p) + '] → [' + d.at + ']'
  if (d.act === 'missing') return '未返回动作'
  if (d.act === 'wait') return p.life ? '停留' : '休息'
  if (d.act === 'rest') return '休息'
  if (d.act === 'forage') return '摘果 ' + n + ' 份' + fail
  if (d.act === 'offer') return '向' + d.to + '提议用' + d.count + d.mat + '换' + d.price + d.want
  if (d.act === 'accept') return n ? '与' + d.to + '完成交换' : '交换未成交'
  if (d.act === 'go') return n ? '走到 ' + d.at.join(',') : '路被挡住' + detail
  if (d.act === 'approach') return n ? '走到 ' + d.to + ' 身边' : '没走到 ' + d.to + ' 身边' + detail
  if (d.act === 'give') return '送给' + d.to + ' ' + n + ' ' + d.mat + fail
  return verbs[d.act] + ' ' + n + ' 块' + (d.mat || '') + fail
}
function work(w, actors, p, burst) {
  const j = p.job,
    { d, queue } = j
  p.swing = Math.max(0, p.swing - 0.15)
  p.moving = false
  if (j.move) {
    const [x, z] = j.move
    const dx = x + 0.5 - p.x,
      dz = z + Z + 0.5 - p.z
    const dist = Math.hypot(dx, dz)
    const stride = w.island ? speed(w, p) : 0.2
    const step = Math.min(stride, dist)
    p.x += (step * dx) / dist
    p.z += (step * dz) / dist
    if (w.open) {
      const targetY = surface(w, x, z) ?? Y
      p.y += Math.sign(targetY - p.y) * Math.min(Math.abs(targetY - p.y), step * 1.5)
    }
    p.walk += step
    p.moving = true
    if (dist <= stride + 0.001) {
      if (w.island) {
        p.x = x + 0.5
        p.z = z + Z + 0.5
      }
      j.move = null
      if (w.open) p.y = surface(w, x, z) ?? p.y
      if (p.trail) p.trail.push(grid(p))
      if (d.act === 'stride' || d.act === 'reach') j.n++
      if (p.senses) witness(w, actors, p, '移动')
    }
    return
  }
  if (j.cool > 0) {
    j.cool--
    return
  }
  if ((d.act === 'stride' || d.act === 'reach') && w.eco) {
    // A short straight walk. Never pathfind around unseen obstacles or
    // expose the world's numeric bounds as an action validation error.
    const [dx, dz] = j.vector || d.at
    const length = Math.max(Math.abs(dx), Math.abs(dz))
    if (j.n >= (j.vector ? length : Math.min(6, length)) || j.blocked) return
    const [x,z] = grid(p)
    const delta = n => Math.round(n * (j.n+1) / length) - Math.round(n * j.n / length)
    const a = x+delta(dx), b = z+delta(dz)
    const y = surface(w,a,b)
    if (y === null || Math.abs(p.y-y) > 2 ||
        (a !== x && b !== z && (surface(w,x,b) === null || surface(w,a,z) === null))) {
      j.blocked = true
      return
    }
    p.yaw = Math.atan2(a-x,b-z)
    j.move = [a,b]
    return
  }
  if (j.local) {
    if (!queue.length) return
    const dest = j.local.at
    if (dest) {
      const next = route(w, p, ...dest, 1.5, false)
      if (!next) {
        j.reason = '无路可达'
        queue.length = 0
        return
      }
      if (next !== true) {
        j.move = next
        p.yaw = Math.atan2(next[0] + 0.5 - p.x, next[1] + Z + 0.5 - p.z)
        return
      }
    }
    queue.length = 0
    w.eco.use(w, p, actors, goods)
    p.swing = 1
    return
  }
  const placing = d.act === 'build',
    gathering = d.act === 'gather'
  const weak = p.life && (!p.life.full || !p.life.energy)
  // In open-world live matches, let players replenish any material locally once
  // piles are empty or for non-pile building materials so work never stalls.
  if (gathering && w.open && !w.island && !j.arrived) {
    const pile = stock[d.mat]
    const left = pile ? pile.filter((c) => get(w, ...c)).length : 0
    if (!pile || !left) {
      const amount = d.mat === '灯' ? 6 : 16
      p.bag[ids[d.mat]] += amount
      j.n = amount
      queue.length = 0
      j.arrived = true
      p.swing = 1
      j.cool = 6
      return
    }
  }
  // In this period a gather request visits the pile, even after it has run out.
  // Never use the unseen inventory of a distant pile to cancel the trip.
  if (gathering && (w.life?.signs || w.island) && !j.arrived) {
    const dest = d.mat === '石' ? 9 : -9
    const next = route(w, p, dest, 0, 1.5, false)
    if (!next) {
      j.reason = '无路可达'
      j.miss++
      queue.length = 0
      j.arrived = true
      return
    }
    if (next !== true) {
      const [a, b] = grid(p)
      p.yaw = Math.atan2(next[0] - a, next[1] - b)
      j.move = next
      return
    }
    j.arrived = true
  }
  while (queue.length) {
    let [x, z, h, m] = queue[0]
    const other = ['give', 'approach', 'accept'].includes(d.act) ? actors.find((q) => q.name === d.to) : null
    if (
      other &&
      ((p.senses && !visible(w, grid(p), grid(other))) || (w.island && !canSee(w, grid(p), grid(other))))
    ) {
      j.reason = '看不到对方'
      j.miss++
      queue.shift()
      return
    }
    if (other) [x, z] = grid(other)
    if (j.ball) [x, z] = j.ball
    let bush
    if (w.island && d.act === 'forage') {
      bush = j.patch
      if (!bush?.left || surface(w, ...bush.at) === null) {
        j.reason = bush ? '果丛已空或被遮挡' : '看不到可采的果丛'
        j.miss++
        queue.shift()
        return
      }
      ;[x, z] = bush.at
    } else if (d.act === 'forage') {
      const [a, b] = grid(p)
      const dist = (o) => Math.hypot(o.x - a, o.z - b)
      const options = w.life.orchards
        .filter((o) => o.left && (!p.senses || visible(w, grid(p), [o.x, o.z])))
        .sort((u, v) => dist(u) - dist(v))
      bush = options.find((o) => route(w, p, o.x, o.z, 1.5, false))
      if (!bush) {
        j.reason = options.length ? '无路可达' : p.senses ? '视野内没有可摘的果子' : '果子已摘完'
        j.miss++
        queue.shift()
        return
      }
      x = bush.x
      z = bush.z
    }
    const block = ids[m]
    const hasBlock = h !== undefined
    if (hasBlock) {
      const present = get(w, x, z, h)
      if (placing ? present : present !== block) {
        if (w.island && gathering && queue.length === 1 && !j.n) {
          j.reason = '料堆已空'
          j.miss++
        }
        if (w.island && !gathering)
          j.skipped ||= present ? (placing ? '目标已有方块' : '材质不符') : '目标为空'
        if (p.life && d.act === 'remove') {
          j.skipped ||= present ? '材质不符' : '目标为空'
        }
        queue.shift()
        continue
      }
      const buildCap = w.open ? 64 : 24
      if (j.n >= (weak ? (gathering ? 6 : 8) : gathering ? 16 : buildCap)) {
        if (gathering) queue.length = 0
        return
      }
      if (
        placing &&
        (!p.bag[block] ||
          !faces.some(([a, b, c]) =>
            w.open ? w.get(x + a, h + Y - 1 + c, z + Z + b) : get(w, x + a, z + b, h + c),
          ))
      ) {
        j.reason ||= p.bag[block] ? '没有支撑' : '材料不足'
        j.miss++
        queue.shift()
        continue
      }
    }
    const next = route(
      w,
      p,
      x,
      z,
      other || bush || j.ball ? (d.act === 'approach' ? 1.8 : 1.5) : hasBlock ? 3.25 : 0,
      placing && (w.island ? h + Y - 1 <= w.base(x, z + Z) + 1 : h <= 2),
    )
    if (!next) {
      if (w.open) {
        const W = R * 2
        const gy =
          x >= -R + 4 && x <= R - 5 && z + Z >= -R + 4 && z + Z <= R - 5
            ? w.ground[(x + R) * W + (z + Z + R)]
            : 0
        j.reason ||= gy <= SEA ? '前方是海面不可走' : '无路可达'
      } else {
        j.reason ||= '无路可达'
      }
      j.miss++
      queue.shift()
      continue
    }
    const [a, b] = grid(p)
    if (next !== true) {
      p.yaw = Math.atan2(next[0] - a, next[1] - b)
      j.move = next
      return
    }
    if (x !== a || z !== b) p.yaw = Math.atan2(x - a, z - b)
    queue.shift()
    if (j.ball) {
      j.reason = kick(w, p, d.at)
      if (!j.reason) {
        j.n = 1
        p.swing = 1
        p.yaw = Math.atan2(d.at[0] - a, d.at[1] - b)
      }
    } else if (bush) {
      j.n = Math.min(weak ? 1 : 3, bush.left)
      bush.left -= j.n
      p.bag[fruit] += j.n
      if (w.island) for (let k = 0; k < j.n; k++) p.fresh.push(10)
      if (p.senses) witness(w, actors, p, '摘果 ' + j.n + ' 份', [x, z])
    } else if (d.act === 'accept') {
      j.reason = barter(w, p, other, goods)
      if (j.reason) j.miss++
      else if (p.senses) witness(w, actors, p, '与' + other.name + '交换', [x, z])
    } else if (d.act === 'approach') {
      j.n = 1
    } else if (other) {
      j.n = Math.min(d.count, p.bag[goods[d.mat]])
      if (w.island && d.mat === '果') passFruit(p, other, j.n)
      transfer(w, p, other, d.mat, j.n, goods, false)
      if (j.n < d.count) j.miss++
      if (p.senses && j.n) witness(w, actors, p, '给' + other.name + ' ' + j.n + d.mat, [x, z])
    } else if (!hasBlock) j.n++
    else {
      const y = h + Y - 1,
        zz = z + Z
      if (
        placing &&
        (actors.some(
          (q) =>
            overlaps(q, x, y, zz) ||
            (q.job.move?.[0] === x && q.job.move[1] === z && (w.island ? y <= w.base(x, zz) + 1 : h <= 2)),
        ) ||
          (w.island && w.island.ball.at[0] === x && w.island.ball.at[1] === z && y <= w.base(x, zz) + 1))
      ) {
        j.reason ||= '玩家占位'
        j.miss++
        continue
      }
      const change = edit(
        w,
        p,
        p.bag,
        { x, y, z: zz, id: block, face: [0, 0, 0] },
        placing ? block : 0,
        false,
      )
      if (typeof change === 'string') {
        j.miss++
        continue
      }
      if (w.island) w.island.revision++
      if (placing) {
        p.built++
        w.owners.set(index(x, y, zz), p.name)
      } else {
        p.taken++
        w.owners.delete(index(x, y, zz))
      }
      j.n++
      if (p.senses) witness(w, actors, p, verbs[d.act] + m, [x, z])
      burst?.(change, placing)
    }
    p.swing = 1
    j.cool = w.open ? 3 : 6
    return
  }
}
// 20 Hz. Rotate the first mover so simultaneous claims don't always favor seat 0.
export function tick(w, actors, turn, step, burst) {
  for (let i = 0; i < actors.length; i++) work(w, actors, actors[(turn + step + i) % actors.length], burst)
  if (w.island) roll(w, actors)
  if (w.eco?.flying?.length) w.eco.fly(w, actors)
  if (step !== steps - 1) return
  if (w.island) {
    for (const p of actors) {
      if (p.job.move) {
        const [x, z] = grid(p)
        p.x = x + 0.5
        p.z = z + Z + 0.5
        p.y = surface(w, x, z) ?? p.y
        if (p.trail.at(-1).join() !== [x, z].join()) p.trail.push([x, z])
      }
      if (p.job.d.act === 'go' && grid(p).join() === p.job.d.at.join()) p.job.n = 1
    }
  }
  if (w.open) {
    w.turnCount = turn
    const pos = new Map(actors.map((p) => [p.name, grid(p)]))
    const distBetween = (a, b) => Math.hypot(pos.get(a)[0] - pos.get(b)[0], pos.get(a)[1] - pos.get(b)[1])
    for (const p of actors) {
      p.result = report(p)
      if (typeof p.job.d.sign === 'string') {
        const [sx, sz] = pos.get(p.name)
        const skey = sx + ',' + sz
        if (p.job.d.sign) {
          w.signs.set(w.eco ? skey + ',' + p.name : skey, { by: p.name, text: p.job.d.sign, at: [sx, sz] })
        } else if (w.signs.get(w.eco ? skey + ',' + p.name : skey)?.by === p.name) {
          w.signs.delete(w.eco ? skey + ',' + p.name : skey)
        }
      }
      if (p.say) {
        const msg = { turn, by: p.name, kind: 'say', text: p.say }
        w.chat.push(msg)
        for (const q of actors) {
          if (q === p || distBetween(p.name, q.name) <= (w.island?.weather.rain > 0.5 ? 6 : 10))
            q.heard.push(msg)
        }
      }
      if (p.shout) {
        const msg = { turn, by: p.name, kind: 'shout', text: p.shout }
        w.chat.push(msg)
        for (const q of actors) q.heard.push(msg)
      }
      if (p.whisper && p.whisperTo) {
        const target = actors.find((q) => q.name === p.whisperTo)
        if (target && distBetween(p.name, target.name) <= 4) {
          const msg = { turn, by: p.name, to: target.name, kind: 'whisper', text: p.whisper }
          w.chat.push(msg)
          p.heard.push(msg)
          target.heard.push(msg)
        } else {
          p.result += '（悄悄话太远没听见，需靠近到4格内）'
        }
      }
      const { plan, note } = p.job.d
      p.history.push({ turn, plan, note, result: p.result, say: p.say })
    }
    if (w.island) finishIsland(w, actors, turn)
    if (w.eco) w.eco.advance(w, actors, turn)
    return
  }
  for (const p of actors) {
    p.result = report(p)
    const { plan, note } = p.job.d
    p.history.push({ turn, plan, note, result: p.result, say: p.say })
  }
  if (w.life) finishLife(w, actors, turn)
}

// Count only surviving edits joined by a shared face, not plans, diagonals or supply piles.
export function structures(w) {
  const seen = new Set(),
    groups = []
  for (const cell of w.owners.keys()) {
    if (seen.has(cell)) continue
    const pending = [cell],
      by = new Map()
    seen.add(cell)
    for (let i = 0; i < pending.length; i++) {
      const id = pending[i],
        name = w.owners.get(id)
      by.set(name, (by.get(name) || 0) + 1)
      for (const delta of [1, -1, H, -H, 2 * R * H, -2 * R * H]) {
        const next = id + delta
        if (w.owners.has(next) && !seen.has(next)) {
          pending.push(next)
          seen.add(next)
        }
      }
    }
    groups.push({ size: pending.length, counts: Object.fromEntries(by) })
  }
  return groups.sort((a, b) => b.size - a.size)
}

// Project the as-built site. A clear cell is tall enough for a standing player.
export function survey(w) {
  const open = new Set(),
    cells = []
  let highest = 0,
    covered = 0
  let minX = -7,
    maxX = 7,
    minZ = -7,
    maxZ = 7
  if (w.open && w.owners.size) {
    for (const id of w.owners.keys()) {
      const [x, z, h] = decodeOwner(id)
      minX = Math.min(minX, x - 1)
      maxX = Math.max(maxX, x + 1)
      minZ = Math.min(minZ, z - 1)
      maxZ = Math.max(maxZ, z + 1)
      if (h > highest) highest = h
    }
    // Cap flood-fill span to avoid excessive memory if two builds are far apart.
    if (maxX - minX > 64 || maxZ - minZ > 64) {
      const byCol = new Map()
      for (const [id, name] of w.owners) {
        const [x, z, h] = decodeOwner(id)
        const k = x + ',' + z
        const prev = byCol.get(k)
        if (!prev || h > prev.height) byCol.set(k, { x, z, height: h, canStand: false, name })
      }
      return { cells: [...byCol.values()], highest, covered: 0, enclosed: 0 }
    }
  }
  const key = (x, z) => x + ',' + z
  for (let z = minZ; z <= maxZ; z++)
    for (let x = minX; x <= maxX; x++) {
      const height = w.top(x, z + Z) - Y
      const canStand = w.open
        ? !w.get(x, Y, z + Z) && !w.get(x, Y + 1, z + Z) && w.owners.size > 0
        : walkable(w, x, z)
      if (canStand) {
        open.add(key(x, z))
        if (height > 0) covered++
      }
      if (height <= 0 && !w.open) continue
      const ownerAt = w.open
        ? (() => {
            let topH = -99,
              owner = null
            for (const [id, name] of w.owners) {
              const [ox, oz, oh] = decodeOwner(id)
              if (ox === x && oz === z && oh > topH) {
                topH = oh
                owner = name
              }
            }
            return owner ? [topH, owner] : null
          })()
        : null
      if (w.open && !ownerAt) continue
      const shownH = w.open ? ownerAt[0] : height
      highest = Math.max(highest, shownH)
      cells.push({
        x,
        z,
        height: shownH,
        canStand,
        name: w.open ? ownerAt[1] : w.owners.get(index(x, Y + height - 1, z + Z)),
      })
    }
  // The outside ring is always free. Flood it to find isolated walkable cells.
  const pending = [[minX, minZ]]
  open.delete(key(minX, minZ))
  for (let i = 0; i < pending.length; i++) {
    const [x, z] = pending[i]
    for (const [dx, dz] of faces.slice(0, 4)) {
      if (open.delete(key(x + dx, z + dz))) pending.push([x + dx, z + dz])
    }
  }
  return { cells, highest, covered, enclosed: open.size }
}
