import { moves, command, dir, L, R, U, D, H, I, E } from './moves.js'
import { byId } from './roster.js'

export const WIDTH = 1410,
  HEALTH = 1000,
  TIME = 60 * 60
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
export const free = (p) => ['idle', 'back', 'walk', 'crouch', 'jump', 'run'].includes(p.act)
const vulnerable = (p) => ['hit', 'tumble', 'broken'].includes(p.act)
const facing = (m, p) => (p.face === 1 ? m & R : m & L)
const away = (m, p) => (p.face === 1 ? m & L : m & R)
const crouching = (p) => p.act === 'crouch' || moves[p.act]?.crouch || (p.act === 'block' && p.low)
const gain = (p, n) => {
  p.power = clamp(p.power + n, 0, 300)
}
const fighter = (char, i) => ({
  char: byId[char],
  i,
  x: WIDTH / 2 + (i ? 193 : -193),
  face: i ? -1 : 1,
  y: 0,
  vx: 0,
  vy: 0,
  hp: HEALTH,
  white: HEALTH,
  power: 0,
  guard: 100,
  act: 'idle',
  t: 0,
  until: 0,
  hit: new Set(),
  combo: 0,
  damage: 0,
  show: 0,
  high: 0,
  chain: [],
  boost: 0,
  safe: 0,
  throwSafe: 0,
  parry: 0,
  ukemi: 0,
  throwTech: 0,
  mask: 0,
  inputs: [],
  lastDir: 5,
  queued: null,
  contact: false,
  low: false,
  walk: 0,
  blink: 0,
  airUsed: false,
  log: [],
  dpad: 0,
})
function state(p, act, ticks = 0) {
  p.act = act
  p.t = 0
  p.until = ticks
  p.hit.clear()
  p.contact = false
}
function invincible(p) {
  const window = moves[p.act]?.inv
  return !!p.grab || p.safe > 0 || p.act === 'down' || (window && p.t >= window[0] && p.t <= window[1])
}
export function cancelable(p, act) {
  const cur = moves[p.act],
    next = moves[act]
  if (!next || p.power < (next.cost || 0)) return false
  // An airborne light attack gets one heavy follow-up on contact.
  if (next.air) {
    if (!p.y) return false
    if (cur?.air) return p.contact && cur.rank === 1 && next.rank === 3
    return free(p) && !p.airUsed
  }
  if (p.act === 'block' && act === 'roll' && p.power >= 100) return true
  if (free(p)) return !p.y
  if (!cur || !p.contact || cur.rank === 5 || cur.down || cur.air || p.t > cur.hits.at(-1).to + 11)
    return false
  if (act === 'boost') return true
  if ((p.act === 'rush1' && act === 'rush2') || (p.act === 'rush2' && act === 'rush3')) return true
  if ((p.act.startsWith('rush') || p.act.startsWith('arc')) && act.startsWith('rise')) return true
  if (next.counter || (next.hits[0]?.level === 'throw' && next.rank !== 5)) return false
  return next.rank > cur.rank || (p.boost > 0 && next.rank === 4 && p.act !== act)
}
function readInput(p, mask, dist) {
  const pressed = mask & ~p.mask
  const d = dir(mask, p.face)
  p.mask = mask
  if (d !== p.lastDir) {
    const prev = p.inputs.at(-2)
    if (d === 4 || d === 6) {
      if (prev && prev[0] === d && prev[1] < 14 && p.lastDir === 5) p.dpad = d
      if (d === 4) p.parry = 4
    }
    if (d === 1) p.parry = 4
    p.lastDir = d
    p.inputs.push([d, 0])
    if (p.inputs.length > 20) p.inputs.shift()
  }
  if (pressed & E) p.ukemi = 13
  if (mask & H && mask & I && pressed & (H | I)) p.throwTech = 9
  if (pressed & U) p.jumpBuffer = 6
  const act = command(p, mask, pressed, dist)
  if (act) {
    p.queued = { act, life: 9, reverse: !!away(mask, p) }
    if (moves[act].rank >= 4) p.inputs = []
  }
}
function walk(p, sim) {
  const m = p.mask,
    go = !!facing(m, p),
    back = !!away(m, p)
  const jump = p.jumpBuffer > 0 && !p.y && (free(p) || (p.contact && p.act === 'upper'))
  if (jump) {
    const dash = p.act === 'run'
    state(p, 'jump')
    p.jumpBuffer = 0
    p.vy = dash ? 17.8 : 16.5
    p.vx = (go ? 1 : back ? -1 : 0) * p.face * (dash ? 8.4 : 6.1)
    p.y = 1
    p.airUsed = false
    p.hop = true
    sim.emit('dust', p)
  }
  if (p.queued && cancelable(p, p.queued.act)) {
    const { act, reverse } = p.queued
    const move = moves[act]
    const guardRoll = p.act === 'block'
    const cancel = !free(p) && !guardRoll
    p.queued = null
    state(p, act, move.total)
    p.reverse = reverse
    if (move.air) p.airUsed = true
    else p.vx = 0
    if (act === 'dive') {
      p.vy = -12
      p.vx = 7 * p.face
    }
    if (guardRoll) {
      gain(p, -100)
      p.safe = 16
      sim.emit('escape', p)
    }
    gain(p, -(move.cost || 0))
    if (act === 'boost') p.boost = 300
    if (move.cost) {
      sim.freeze = move.rank === 5 ? 22 : 10
      sim.emit(move.rank === 5 ? 'super' : 'boost', p)
    } else if (act === 'roll') sim.emit('dust', p)
    else if (move.rank) sim.emit('swing', p, { rank: move.rank })
    if (cancel) sim.emit('cancel', p)
    p.log.push({ name: move.rank === 5 ? p.char.finisher : move.name, at: sim.frame, cancel })
    if (p.log.length > 7) p.log.shift()
  } else if (free(p) && !p.y) {
    if (p.dpad === 4) {
      state(p, 'backstep', 21)
      sim.emit('dust', p)
    } else {
      const act =
        m & D ? 'crouch' : go ? (p.dpad === 6 || p.act === 'run' ? 'run' : 'walk') : back ? 'back' : 'idle'
      if (act !== p.act) state(p, act)
      p.vx = (act === 'run' ? 8.5 : act === 'walk' ? 4 : act === 'back' ? -3 : 0) * p.face
      if (sim.training && p.i === 1 && back) p.vx = 0
      p.walk += p.vx * p.face * 0.055
      if (act === 'run' && p.t % 7 === 0) sim.emit('dust', p)
    }
  }
  p.dpad = 0
  if (p.jumpBuffer) p.jumpBuffer--
  if (p.queued && --p.queued.life <= 0) p.queued = null
}

function advance(p, sim) {
  for (const k of ['safe', 'throwSafe', 'boost', 'parry', 'ukemi', 'throwTech', 'show', 'blink'])
    if (p[k] > 0) p[k]--
  for (const input of p.inputs) input[1]++
  if (p.grab) {
    const { owner, face, back, launch } = p.grab,
      thrower = sim.players[owner]
    if (p.t < 15 && moves[thrower.act]?.pose === 'throw') {
      // The receiver is bound to the thrower until the release frame.
      const k = ++p.t / 15
      p.x = thrower.x + face * (back ? 84 * Math.cos(Math.PI * k) : 80 - 57 * Math.sin(k * Math.PI))
      p.y = 1 + Math.sin(k * Math.PI) * (launch + 53) + k * 25
      return
    }
    if (back) thrower.face = -face
    p.grab = null
  }
  if (p.until && p.t >= p.until) {
    if (p.act === 'down') {
      state(p, 'idle')
      p.safe = 11
      p.throwSafe = 18
    } else if (p.act === 'tumble' && p.y) p.until++
    else {
      if (p.act === 'broken') p.guard = 100
      if (p.act === 'block' || p.act === 'hit') p.throwSafe = 7
      state(p, p.y ? 'jump' : 'idle')
    }
  }
  if (free(p)) p.face = p.x < sim.players[1 - p.i].x ? 1 : -1
  if (p.act !== 'block' && p.act !== 'broken') p.guard = Math.min(100, p.guard + 0.18)
  if (!vulnerable(p)) p.white = Math.max(p.hp, p.white - 9)
  if (sim.training) {
    p.power = 300
    if (!vulnerable(p) && p.t > 50) {
      p.hp = HEALTH
      p.guard = 100
      p.white = HEALTH
    }
  }
  walk(p, sim)
  p.t++
  const move = moves[p.act]
  if (p.act === 'roll') p.vx = (p.reverse ? -1 : 1) * p.face * (p.t < 22 ? 8.3 : 3)
  else if (p.act === 'backstep') p.vx = -p.face * (p.t < 11 ? 9 : 2)
  else if (move?.rank) {
    if (move.leap && p.t === move.start) {
      p.vy = move.leap
      p.hop = false
      p.y = 1
    }
    if (!move.air)
      p.vx =
        (move.pose === 'throw' && p.contact ? 0 : p.face) * (p.t <= move.hits.at(-1).to ? move.step || 0 : 0)
  } else if (!free(p)) p.vx *= p.y ? 0.97 : 0.82
  p.x += p.vx
  if (p.y > 0) {
    if (p.hop && !(p.mask & U) && p.vy > 10) p.vy = 10
    p.vy -= 0.78
    p.y += p.vy
    if (p.y <= 0) {
      p.y = 0
      p.vy = 0
      p.vx = 0
      p.airUsed = false
      sim.emit('dust', p)
      if (p.act === 'tumble') {
        if (p.ukemi > 0 && !p.hard) {
          state(p, 'idle')
          p.safe = 12
          sim.emit('tech', p)
        } else state(p, 'down', p.hard ? 31 : 20)
      } else if (p.act === 'jump') state(p, 'idle')
      else if (move?.air) state(p, 'land', p.contact ? 2 : 5)
    }
  }
}
function separate(a, b) {
  const left = a.x <= b.x ? a : b,
    right = left === a ? b : a
  const cross = [a, b].some((p) => p.act === 'roll' || p.act === 'down' || p.grab || p.y > 124)
  const overlap = 76 - (right.x - left.x)
  if (!cross && overlap > 0) {
    left.x -= overlap / 2
    right.x += overlap / 2
  }
  const far = right.x - left.x - 905
  if (far > 0) {
    left.x += far * 0.5
    right.x -= far * 0.5
  }
  left.x = Math.max(58, left.x)
  right.x = Math.min(WIDTH - 58, right.x)
  if (!cross) {
    right.x = Math.max(left.x + 76, right.x)
    right.x = Math.min(WIDTH - 58, right.x)
    left.x = Math.min(right.x - 76, left.x)
  }
}
export function hurtHeight(q) {
  return q.act.startsWith('slide') ? 61 : crouching(q) ? 143 : 213
}
function contact(p, q, h, shot) {
  const dx = shot ? Math.abs(shot.x - q.x) : (q.x - p.x) * p.face
  if (h.level === 'throw')
    return (
      !q.y &&
      (free(q) ||
        moves[q.act]?.counter ||
        q.act === 'roll' ||
        (p.act === 'throw' && q.throwTech && (q.act === 'blast' || q.act === 'throw')) ||
        (p.act === 'fangX' && q.act === 'hit')) &&
      !q.throwSafe &&
      !q.safe &&
      dx >= 0 &&
      dx < h.range + 35
    )
  if (invincible(q) || dx < -15 || dx > (shot ? 56 : h.range + 34)) return false
  const height = hurtHeight(q)
  const y = shot ? shot.y : p.y + h.y
  return y + h.height > q.y + 6 && y - h.height < q.y + height
}
function resolve(sim, { p, q, h, shot, move, id, dir, index }) {
  const point = { x: q.x - dir * 24, y: clamp(shot ? shot.y : p.y + h.y, q.y + 20, q.y + 196), target: q.i }
  if (shot) shot.dead = true
  else p.hit.add(index)
  const grab = h.level === 'throw'
  const counter = moves[q.act]
  if (counter?.counter && !shot && !grab && q.t >= 2 && q.t < counter.hits[0].to) {
    state(q, 'riposte', moves.riposte.total)
    q.face = -dir
    q.safe = 10
    sim.freeze = 8
    sim.emit('counter', q)
    return
  }
  // Simultaneous throw attempts produce one break, even when both hitboxes connected.
  if (grab && p.act === 'block' && q.act === 'block') return
  if (grab && q.throwTech && id === 'throw') {
    for (const f of [p, q]) {
      state(f, 'block', 14)
      f.vx = -f.face * 12
    }
    sim.emit('tech', q)
    return
  }
  const low = !!(q.mask & D)
  const canBlock = !grab && !q.y && (free(q) || q.act === 'block') && away(q.mask, q)
  const guard = canBlock && (h.level === 'low' ? low : h.level === 'overhead' ? !low : true)
  if (!shot) p.contact = true
  if (guard) {
    const perfect = q.parry > 0
    q.guard = Math.max(0, q.guard - (perfect ? 0 : h.damage * 0.24))
    const broken = q.guard <= 0
    state(q, broken ? 'broken' : 'block', broken ? 49 : perfect ? 4 : Math.min(17, h.stun - 5))
    q.low = low
    q.vx = dir * (perfect ? 1 : 4.7)
    q.parry = 0
    if (move.rank >= 4 && !perfect && !sim.training) q.hp = Math.max(1, q.hp - Math.round(h.damage * 0.1))
    gain(q, perfect ? 19 : 5)
    gain(p, 4)
    sim.freeze = perfect ? 7 : 4
    sim.emit(broken ? 'break' : perfect ? 'perfect' : 'block', p, point)
    return
  }
  const punish = !!moves[q.act]?.rank && q.t < moves[q.act].start
  if (!vulnerable(q)) {
    p.combo = 0
    p.damage = 0
    p.chain = []
  }
  p.combo++
  p.high = Math.max(p.high, p.combo)
  p.show = 70
  const amount = Math.round(
    h.damage * Math.max(0.36, 1 - 0.085 * (p.combo - 1)) * (punish ? 1.15 : 1) * (p.boost ? 1.22 : 1),
  )
  p.damage += amount
  p.chain.push(move.rank === 5 ? p.char.finisher : move.name)
  q.hp = Math.max(sim.training ? 1 : 0, q.hp - amount)
  if (move.rank !== 5) gain(p, Math.ceil(amount * 0.22) + 4)
  gain(q, Math.ceil(amount * 0.32) + 3)
  const flying = (h.lift || q.y > 0) && !grab
  const finisher = p.combo >= 12 || !q.hp
  state(q, grab || flying || finisher ? 'tumble' : 'hit', h.stun + (punish ? 4 : 0))
  q.hop = false
  q.blink = 5
  q.hard = move.down || finisher
  if (grab) {
    const back = p.reverse && id === 'throw'
    q.grab = {
      owner: p.i,
      face: dir,
      back,
      launch: move.rank === 5 ? 124 : move.rank === 4 && id !== 'throw' ? 77 : 41,
    }
    if (back) dir = -dir
    sim.emit('throw', p, { ...point, x: q.x })
  }
  q.vx = dir * (finisher ? 10 : h.push)
  q.face = -dir
  if (q.act === 'tumble') {
    q.vy = Math.max(4, (h.lift || 6) - Math.max(0, p.combo - 4) * 0.65)
    q.y = Math.max(1, q.y)
  }
  if (p.combo >= 12) q.safe = 40
  sim.freeze = grab ? 10 : move.rank === 5 ? 5 : move.rank >= 3 ? 7 : 4
  sim.emit('hit', p, { ...point, damage: amount, heavy: move.rank >= 3, combo: p.combo, punish })
}
export class Fight {
  constructor(ids, training = false) {
    this.players = ids.map(fighter)
    this.training = training
    this.frame = 0
    this.time = TIME
    this.freeze = 0
    this.events = []
    this.shots = []
    this.result = null
    if (training) for (const p of this.players) p.power = 300
  }
  emit(type, p, extra = {}) {
    this.events.push({ type, i: p.i, x: p.x, y: p.y, dir: p.face, ...extra })
  }
  step(masks) {
    this.events = []
    if (this.result) return
    this.frame++
    for (const p of this.players) readInput(p, masks[p.i], Math.abs(this.players[0].x - this.players[1].x))
    if (this.freeze > 0) {
      this.freeze--
      return
    }
    const [a, b] = this.players
    for (const p of this.players) advance(p, this)
    separate(a, b)
    const pending = []
    for (const p of this.players) {
      const q = this.players[1 - p.i],
        id = p.act,
        move = moves[id]
      if (!vulnerable(q)) p.combo = 0
      if (!move || move.counter) continue
      move.hits.forEach((h, index) => {
        if (h.from > p.t || h.to <= p.t || p.hit.has(index)) return
        if (move.shot) {
          p.hit.add(index)
          this.shots.push({ i: p.i, id, x: p.x + p.face * 75, y: h.y, dir: p.face, h, index })
          this.emit('shoot', p)
        } else if (contact(p, q, h)) pending.push({ p, q, move, id, h, index, dir: p.face })
      })
    }
    for (const s of this.shots) {
      s.x += moves[s.id].shot * s.dir
      if (s.x < 0 || s.x > WIDTH) s.dead = true
    }
    for (const s of this.shots) {
      if (s.dead) continue
      const other = this.shots.find(
        (t) => !t.dead && t.i !== s.i && Math.abs(t.y - s.y) < 70 && Math.abs(t.x - s.x) < 48,
      )
      if (other) {
        other.dead = s.dead = true
        this.emit('clash', this.players[s.i], { x: s.x, y: s.y })
        continue
      }
      const p = this.players[s.i],
        q = this.players[1 - s.i]
      if (contact(p, q, s.h, s)) pending.push({ p, q, move: moves[s.id], ...s, shot: s })
    }
    // Test both hitboxes before applying damage, so simultaneous hits can trade.
    for (const impact of pending) resolve(this, impact)
    this.shots = this.shots.filter((x) => !x.dead)
    if (!this.training && (!a.hp || !b.hp || --this.time <= 0)) {
      this.result = {
        winner: a.hp === b.hp ? -1 : a.hp > b.hp ? 0 : 1,
        reason: this.time <= 0 ? 'TIME UP' : a.hp === b.hp ? 'DOUBLE K.O.' : 'K.O.',
      }
      this.emit('finish', a)
    }
  }
}
