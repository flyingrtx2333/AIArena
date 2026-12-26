// Local-only practice. Keep the turn contract in sync with games/bubble/engine.py.
export const W = 13, H = 11, N = W * H
const delta = { U: -W, R: 1, D: W, L: -1, S: 0 }
const dirs = ['U', 'R', 'D', 'L']
const x = i => Math.min(i % W, W - 1 - i % W)
const y = i => Math.min(Math.floor(i / W), H - 1 - Math.floor(i / W))
export const edge = i => Math.min(x(i), y(i))
export const depth = (turn, limit) => Math.max(0, Math.min(4, Math.floor(turn * 8 / limit) - 3))
function tile(seed, i) {
  if (x(i) % 2 && y(i) % 2) return '#'
  if (x(i) + y(i) <= 1 || (x(i) === 2 && y(i) <= 1) || (x(i) === 6 && y(i) >= 4)) return '.'
  const n = Math.imul(seed + y(i) * W + x(i), 2654435761)
  const r = Math.imul(n ^ (n >>> 16), 2246822519) >>> 0
  return x(i) + y(i) === 2 || r % 100 < 51 ? '+' : '.'
}
export function create(seed, count = 4, max_turns = 80) {
  const seats = [...'ABCD'].slice(0, count)
  const players = {}
  seats.forEach((s, i) => {
    players[s] = { pos: [0, N - 1, W - 1, N - W][i], alive: true, reach: 2, capacity: 1,
      shield: false, kills: 0, crates: 0, score: 0, move: 'S', dropped: false, trail: [] }
  })
  return { seed, turn: 0, max_turns, players, seats, grid: Array.from({ length: N }, (_, i) => tile(seed, i)),
    bombs: [], items: {}, winner: '', result: '' }
}
function next(i, move) {
  const j = i + delta[move]
  return j >= 0 && j < N && Math.abs(i % W - j % W) <= 1 ? j : -1
}
export function footprint(grid, pos, reach) {
  const cells = [pos]
  for (const m of dirs) {
    let i = pos
    for (let n = 0; n < reach; n++) {
      i = next(i, m)
      if (i < 0 || '#~'.includes(grid[i])) break
      cells.push(i)
      if (grid[i] === '+') break
    }
  }
  return cells
}
export function possible(st, seat) {
  const p = st.players[seat]
  const blocked = new Set(st.bombs.map(b => b.pos))
  const legal = ['S', ...dirs.filter(m => {
    const j = next(p.pos, m)
    return st.grid[j] === '.' && !blocked.has(j)
  })]
  if (!blocked.has(p.pos) && st.bombs.filter(b => b.owner === seat).length < p.capacity)
    legal.push(...legal.map(m => m + '!'))
  return legal
}
function moveAll(st, actions, events) {
  const live = st.seats.filter(s => st.players[s].alive)
  const targets = {}
  for (const seat of live) {
    const p = st.players[seat], legal = possible(st, seat)
    const action = legal.includes(actions[seat]) ? actions[seat] : 'S'
    p.move = action[0]
    p.dropped = action.endsWith('!')
    targets[seat] = next(p.pos, p.move)
  }
  for (const seat of live) {
    const p = st.players[seat]
    if (p.dropped) {
      st.bombs.push({ pos: p.pos, owner: seat, reach: p.reach, fuse: 5 })
      events.push({ type: 'plant', pos: p.pos, seat })
    }
  }
  for (;;) {
    const stuck = live.filter(s => targets[s] !== st.players[s].pos &&
      (st.bombs.some(b => b.pos === targets[s]) || live.some(t => t !== s && targets[t] === targets[s])))
    if (!stuck.length) break
    for (const s of stuck) targets[s] = st.players[s].pos
  }
  for (const seat of live) {
    const p = st.players[seat]
    p.trail = [...(p.trail || []).slice(-7), p.pos]
    p.pos = targets[seat]
    const item = st.items[p.pos]
    if (!item) continue
    delete st.items[p.pos]
    if (item === 'shield') p.shield = true
    else p[item] = Math.min(p[item] + 1, item === 'reach' ? 5 : 3)
    p.score += 2
    events.push({ type: 'pickup', pos: p.pos, seat, item })
  }
}
function burst(st, events) {
  const bombs = new Map(st.bombs.map(b => [b.pos, b]))
  const queue = st.bombs.filter(b => --b.fuse === 0)
  const hits = new Map()
  for (const b of queue) {
    if (!bombs.delete(b.pos)) continue
    const cells = footprint(st.grid, b.pos, b.reach)
    events.push({ type: 'burst', seat: b.owner, pos: b.pos, cells, chain: b.fuse > 0 })
    for (const i of cells) {
      if (!hits.has(i)) hits.set(i, b.owner)
      if (bombs.has(i)) queue.push(bombs.get(i))
    }
  }
  st.bombs = [...bombs.values()]
  for (const [pos, seat] of hits) {
    delete st.items[pos]
    if (st.grid[pos] !== '+') continue
    st.grid[pos] = '.'
    st.players[seat].crates++
    st.players[seat].score++
    events.push({ type: 'break', pos, seat })
    const n = st.seed + x(pos) * 5 + y(pos) * 3
    const item = ['reach', 'capacity', 'shield', 'reach'][(n % 7 + 7) % 7]
    if (item) st.items[pos] = item
  }
  return hits
}
export function step(state, actions) {
  if (state.result) throw Error('对局已结束')
  const st = structuredClone(state), events = []
  st.turn++
  moveAll(st, actions, events)
  const hits = burst(st, events)
  const tide = depth(st.turn, st.max_turns)
  if (tide > depth(st.turn - 1, st.max_turns)) {
    events.push({ type: 'tide', depth: tide })
    for (let i = 0; i < N; i++) if (edge(i) < tide) {
      st.grid[i] = '~'
      delete st.items[i]
    }
    st.bombs = st.bombs.filter(b => edge(b.pos) >= tide)
  }
  for (const seat of st.seats) {
    const p = st.players[seat], pos = p.pos, water = edge(pos) < tide
    if (!p.alive || (!water && !hits.has(pos))) continue
    if (p.shield && !water) {
      p.shield = false
      events.push({ type: 'guard', seat, pos })
      continue
    }
    p.alive = false
    p.ko_turn = st.turn
    const owner = water ? '' : hits.get(pos)
    events.push({ type: 'ko', seat, pos, owner })
    if (owner && owner !== seat) {
      st.players[owner].kills++
      st.players[owner].score += 20
    }
  }
  const live = st.seats.filter(s => st.players[s].alive)
  if (live.length <= 1 || st.turn >= st.max_turns) {
    const best = Math.max(...live.map(s => st.players[s].score))
    const top = live.filter(s => st.players[s].score === best)
    if (top.length === 1) {
      st.winner = top[0]
      st.result = top[0] + (live.length === 1 ? ' 生存获胜' : ' 积分获胜')
    } else st.result = '平局'
  }
  return { state: st, events, turn: st.turn }
}

function distance(a, b) {
  return Math.abs(a % W - b % W) + Math.abs(Math.floor(a / W) - Math.floor(b / W))
}
// Practice uses the same order of operations as step(): move, burst, then tide.
const neighbors = Array.from({ length: N }, (_, i) => dirs.map(m => next(i, m)).filter(j => j >= 0))
function forecast(st, extra) {
  const sim = { bombs: structuredClone(st.bombs), grid: [...st.grid], players: {}, items: {}, seed: st.seed }
  for (const s of st.seats) sim.players[s] = { crates: 0, score: 0 }
  if (extra) sim.bombs.push(extra)
  const ticks = [], events = []
  let end = Math.min(st.turn + 5, st.max_turns)
  if (end < st.max_turns && depth(end + 1, st.max_turns) > depth(end, st.max_turns)) end++
  for (let t = 1; t <= end - st.turn; t++) {
    const blocked = new Set(sim.bombs.map(b => b.pos))
    sim.grid.forEach((cell, i) => { if (cell !== '.') blocked.add(i) })
    const hits = burst(sim, events)
    const water = depth(st.turn + t, st.max_turns)
    ticks.push({ blocked, hits, water })
    if (water > depth(st.turn + t - 1, st.max_turns)) {
      sim.bombs = sim.bombs.filter(b => edge(b.pos) >= water)
      sim.grid.forEach((_, i) => { if (edge(i) < water) sim.grid[i] = '~' })
    }
  }
  return { ticks, events, grid: sim.grid }
}

// Keep the least exposed route to each cell. A held shield absorbs exactly one hit.
function escape(ticks, start, shield, foes, planting) {
  let cells = new Map([[start, 0]]), cost = 0
  for (const [t, tick] of ticks.entries()) {
    const out = new Map()
    for (const [i, prev] of cells) {
      for (const j of t ? [i, ...neighbors[i]] : [i]) {
        if ((j !== i && tick.blocked.has(j)) || edge(j) < tick.water) continue
        const hit = tick.hits.has(j)
        if (hit && (!shield || prev >= 100)) continue
        let risk = prev + (hit ? 100 : 0)
        if (ticks.some((wave, n) => n >= t && wave.hits.has(j))) risk++
        if (t < 3 && foes.includes(j)) risk += 5
        if (planting && t > 0 && t < 3 && ticks.some((wave, n) => n >= t - 1 && wave.hits.has(i)) &&
          foes.some(f => distance(f, j) <= t + 1)) risk += 3
        if (risk < (out.get(j) ?? Infinity)) out.set(j, risk)
      }
    }
    if (!out.size) return { steps: t, cost, space: 0 }
    cells = out
    cost = Math.min(...cells.values())
  }
  return { steps: ticks.length, cost, space: Math.min(6, cells.size) }
}

// Price a route through boxes by the time needed to open each one.
function field(grid, goals, crates) {
  const cost = Array(N).fill(999), queue = [...goals]
  for (const i of goals) cost[i] = 0
  for (const i of queue) {
    for (const j of neighbors[i]) {
      const step = grid[j] === '.' ? 1 : crates && grid[j] === '+' ? 5 : Infinity
      if (cost[i] + step < cost[j]) {
        cost[j] = cost[i] + step
        queue.push(j)
      }
    }
  }
  return cost
}

const core = neighbors.map((_, i) => i).filter(i => edge(i) >= 4)
export function bot(st, seat) {
  const p = st.players[seat], pos = p.pos, trail = p.trail || []
  const foes = st.seats.filter(s => s !== seat && st.players[s].alive).map(s => st.players[s].pos)
  const legal = possible(st, seat), before = forecast(st)
  const grid = before.grid.map((cell, i) => cell === '~' ? st.grid[i] : cell)
  const destinations = core.filter(i => grid[i] === '.')
  const pursuit = field(grid, foes, true), inland = field(grid, destinations, true)
  const isolated = st.turn + 2 * inland[pos] >= st.max_turns * 7 / 8 && field(grid, destinations, false)[pos] === 999
  const loot = field(grid, Object.keys(st.items).map(Number), false)
  const upcoming = depth(st.turn + 10, st.max_turns)
  const stalled = trail.slice(-4).includes(pos) && !st.bombs.some(b => b.owner === seat)
  const retreat = before.ticks.some(t => t.hits.has(pos))
  const plans = []
  for (const drop of [false, true]) {
    if (drop && !legal.includes('S!')) continue
    const sim = drop ? forecast(st, { owner: seat, pos, reach: p.reach, fuse: 5 }) : before
    const blast = drop && sim.events.find(e => e.type === 'burst' && e.pos === pos)
    const boxes = sim.grid.filter((v, i) => v === '.' && before.grid[i] === '+').length
    const targets = blast ? foes.filter(f => blast.cells.includes(f)).length : 0
    let pressure = targets * 12 + boxes * 5
    // When a rival keeps blocking a corridor, threaten their next step.
    if (stalled && blast && !targets && foes.some(f =>
      neighbors[f].some(j => st.grid[j] === '.' && blast.cells.includes(j)))) pressure += 7
    if (isolated && boxes) {
      const opened = sim.grid.map((cell, i) => cell === '~' ? grid[i] : cell)
      pressure += 2 * Math.max(0, inland[pos] - field(opened, destinations, true)[pos])
    }
    const held = escape(sim.ticks, pos, p.shield, foes, drop)
    const water = sim.ticks.at(-1).water
    for (const action of legal) {
      if (action.endsWith('!') !== drop) continue
      const j = next(pos, action[0]), item = st.items[j], shield = p.shield || item === 'shield'
      const path = j === pos ? held : escape(sim.ticks, j, shield, foes, drop)
      const contested = pos !== j && foes.some(f => distance(f, j) <= 1)
      // Break repeated head-on collisions without giving up the only safe exit.
      const retry = contested && trail.at(-1) === pos && p.move === action[0]
      const exposed = edge(j) < water && edge(pos) >= water ||
        contested && (held.steps < sim.ticks.length || retry && !retreat) ||
        drop && (!pressure || !shield && (retreat || path.cost > 2 || contested))
      const advance = inland[pos] - inland[j]
      let score = 3 * (pursuit[pos] - pursuit[j]) + advance * (isolated || upcoming && edge(pos) <= upcoming ? 5 : 1)
      score += (item ? 9 : 0) + 1.6 * Math.max(0, 5 - loot[j])
      if (drop) score += pressure - 1 + (stalled ? 6 : 0)
      score -= (contested ? 8 : 0) + (upcoming > edge(j) ? 9 : 0)
      if (stalled && !retreat && (contested || j === pos)) score -= 5
      score -= (j === pos ? 3 : 0) + (stalled ? 3 : 1) * trail.filter(i => i === j).length
      score += path.space * .65 - (path.cost % 100) * (drop ? 1.4 : 4) - (path.cost >= 100 ? 6 : 0)
      const salt = Math.imul(st.seed + st.turn * 997 + seat.charCodeAt(0) * 67 + j * 17 + Number(drop), 2654435761)
      score += (Math.imul(salt ^ (salt >>> 16), 2246822519) >>> 0) / 2 ** 31
      plans.push({ action, steps: path.steps, exposed, score })
    }
  }
  plans.sort((a, b) => b.steps - a.steps || a.exposed - b.exposed || b.score - a.score)
  return plans[0].action
}
