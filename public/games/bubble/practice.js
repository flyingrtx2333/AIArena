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
      shield: false, kills: 0, crates: 0, score: 0, move: 'S', dropped: false }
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
// Practice bots check escape paths through the entire fuse, including chained bubbles.
function safety(st, pos, extra) {
  const sim = { bombs: structuredClone(st.bombs), grid: [...st.grid], players: {}, items: {}, seed: st.seed }
  for (const s of st.seats) sim.players[s] = { crates: 0, score: 0 }
  if (extra) sim.bombs.push(extra)
  let cells = new Set([pos]), exposure = 0
  for (let t = 1; t <= 5; t++) {
    if (t > 1) for (const i of [...cells]) for (const m of dirs) {
      const j = next(i, m)
      if (sim.grid[j] === '.' && !sim.bombs.some(b => b.pos === j)) cells.add(j)
    }
    const hits = burst(sim, [])
    if (hits.has(pos)) exposure += 4
    for (const i of cells) if (hits.has(i) || edge(i) < depth(st.turn + t, st.max_turns)) cells.delete(i)
    if (!cells.size) return -100 * (6 - t)
  }
  return -exposure
}
export function bot(st, seat) {
  const p = st.players[seat], pos = p.pos
  const foes = st.seats.filter(s => s !== seat && st.players[s].alive).map(s => st.players[s].pos)
  const cells = footprint(st.grid, pos, p.reach)
  const impact = cells.filter(i => st.grid[i] === '+').length * 6 + (foes.some(i => cells.includes(i)) ? 10 : 0)
  let best = -Infinity, action = 'S'
  for (const a of possible(st, seat)) {
    const j = next(pos, a[0])
    const drop = a.endsWith('!')
    const near = Math.min(...foes.map(i => distance(i, j)))
    let score = safety(st, j, drop && { owner: seat, pos, reach: p.reach, fuse: 5 })
    score += (st.items[j] ? 10 : 0) - near + edge(j) * (st.turn >= 32 ? 1.6 : 0.2)
    score += (a[0] === 'S' ? -2 : 0) - (foes.includes(j) ? 5 : 0) + Math.random() * 2.2
    if (drop) score += impact + (near <= 3 ? 4 : -2)
    if (score > best) { best = score; action = a }
  }
  return action
}
