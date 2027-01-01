import { clearCrossings } from './clearance.js'
import { trajectory, wreck } from './wreck.js'
import { racingLine } from './trajectory.js'

// All choreography is evaluated from the replay clock. No physics state is
// integrated in the renderer, so pausing and seeking also reproduce the recoil.
const { abs, exp, sin, sign } = Math
const clamp = (x, min, max) => Math.max(min, Math.min(x, max))
function ease(t, a, b) {
  const x = clamp((t - a) / (b - a), 0, 1)
  return x * x * (3 - 2 * x)
}
const beat = (t, a, b, c, d) => ease(t, a, b) * (1 - ease(t, c, d))

// Read the incoming velocity over two stored samples. Bike height is clamped
// while a fairing rotates into the road, so include the tip velocity too.
function landingPower(event, age, bounce) {
  const body = bounce == null
  const before = Math.max(0, age - 2 / event.fps)
  const a = trajectory(event, before)
  const b = trajectory(event, age)
  const dt = Math.max(1 / event.fps, age - before)
  const y = body ? 7 : 2
  const down = Math.max(0, (a[y] - b[y]) / dt)
  const roll = b[4] - a[4]
  const tip = body ? 0 : (0.52 * abs(Math.atan2(sin(roll), Math.cos(roll)))) / dt
  const slide = Math.hypot(b[y - 2] - a[y - 2], b[y - 1] - a[y - 1]) / dt
  const speed = Math.hypot(down, tip, 0.07 * slide)
  const severity = Math.min(1, (event.strength || 0) / 45)
  const energy = Math.min(1.28, 0.085 + 0.14 * severity + speed * 0.185)
  return body ? energy : energy / (1 + 0.58 * bounce)
}

export function combat(frame, events, path) {
  const { samples, dt, seats, course } = frame
  const lines = seats.map((_, i) => racingLine(frame, events, i))
  const queues = course?.traffic?.filter((car) => car.waits) || []
  const hits = [],
    strikes = [],
    guards = [],
    spills = [],
    crashes = []
  const at = (k, i) => samples[clamp(k, 0, samples.length - 1)][i]
  const contacts = new Map()
  const moves = new Map()
  const gridKick = !course?.handling && samples[1]?.some((row) => row[6])
  // Only older recordings delayed the opening attack. New impacts and
  // their animation both start on the physics clock.
  const opening = dt * 0.73
  const startTime = (step) => (gridKick ? step * dt + opening * clamp((4 - step) / 3, 0, 1) : step * dt)
  for (const event of events || []) {
    const { seat, other, kind, t } = event
    const to = seats.indexOf(seat)
    const step = Math.round(t / dt)
    if (kind === 'attack') moves.set(step * seats.length + to, event.move)
    if (kind === 'kick' || kind === 'block') {
      // A block is logged against the defender. A hit is logged against the kicker.
      const attacker = kind === 'kick' ? to : seats.indexOf(other)
      contacts.set(step * seats.length + attacker, { kind, to: kind === 'kick' ? seats.indexOf(other) : to })
    } else if (kind === 'traffic') {
      const point = path(event.s + 0.82, event.x, 0.59).pos
      const power = event.strength ? clamp(event.strength / 45, 0.45, 1.8) : 1.48
      hits.push({ kind, t: event.contact, point, from: to, to, side: event.side, power })
    } else if (kind === 'pileup') {
      const point = path(event.s + 0.72, event.x, 0.34).pos
      const power = clamp(event.strength / 22, 0.38, 1.65)
      hits.push({ kind, t: event.contact, point, from: seats.indexOf(other), to, side: event.side, power })
    } else if (kind === 'bump') {
      const j = seats.indexOf(other)
      const point = path(event.s, event.x + 0.34 * event.side, 0.59).pos
      const power = clamp(event.strength / 16, 0.26, 1.1)
      hits.push({ kind, t: event.contact, point, from: to, to: j, side: event.side, power })
      hits.push({ kind, t: event.contact, point, from: j, to, side: -event.side, power, silent: true })
    } else if (kind === 'fall' && event.frames) {
      const crash = course?.handling && !course.impact ? clearCrossings(event, course.traffic) : event
      crashes.push({ ...crash, i: to })
      for (const [bounce, age] of event.strikes.entries()) {
        const [s, x] = trajectory(event, age)
        hits.push({
          kind,
          from: to,
          to,
          t: event.contact + age,
          point: path(s, x + 0.28 * event.side, 0.12).pos,
          side: event.side,
          power: landingPower(event, age, bounce),
        })
      }
      const [, , , , , s, x] = trajectory(event, event.land)
      hits.push({
        kind: 'land',
        from: to,
        to,
        t: event.contact + event.land,
        point: path(s, x, 0.15).pos,
        side: event.side,
        power: landingPower(event, event.land),
      })
    } else if (kind === 'rail' && event.contact != null) {
      const point = path(event.s, -event.side * 7.28, 0.59).pos
      hits.push({
        kind,
        t: event.contact,
        point,
        from: to,
        to,
        side: event.side,
        power: clamp(event.strength / 7, 0.35, 1.44),
      })
    } else if (kind === 'rail' || kind === 'barrier') {
      const [s, x] = at(step, to)
      const barrier = kind === 'barrier' && course.barriers.find((b) => b.s > at(step - 1, to)[0] && b.s <= s)
      const side = barrier ? sign(x - barrier.x) || 1 : -sign(x) || 1
      const point = path(s + (barrier ? 0.94 : 0), x - 0.36 * side, 0.52).pos
      hits.push({ kind, t, point, from: to, to, side, power: barrier ? 1.2 : 0.88 })
    }
  }

  for (let k = 1; k < samples.length; k++) {
    for (let i = 0; i < seats.length; i++) {
      const [, , , , , flags, side] = at(k, i)
      if (at(k, i)[0] === at(k - 1, i)[0]) continue
      if (flags & 4) guards.push({ i, t: startTime(k - 1) + dt })
      if (!side) continue
      // Reach is resolved BEFORE the simulation applies lateral knockback.
      // Keep a short opening windup when both bikes attack from the start grid.
      const t = startTime(k - 1)
      const strike = {
        i,
        side,
        t,
        move: moves.get(k * seats.length + i) || 'kick',
        reach: 1.34,
        y: 0.84,
        z: 0,
        blocked: false,
      }
      strikes.push(strike)
      const contact = contacts.get(k * seats.length + i)
      if (!contact) continue
      const { kind, to } = contact
      const { s, x } = lines[i](t)
      const other = lines[to](t)
      const delta = s - other.s
      const flank = other.x - side * 0.23
      strike.reach = clamp((flank - x) * side, 0.55, 1.65)
      // At close quarters strike low into the side fairing. Reach higher
      // towards the other rider when there is room to extend the leg.
      strike.y = 0.5 + 0.41 * ease(strike.reach, 0.57, 1.13)
      strike.z = clamp(delta - clamp(delta, -0.71, 0.71), -0.86, 0.86)
      strike.blocked = kind === 'block'
      // Opposing boots take different lines. The trailing rider drives
      // forward and high, the leader catches the lower fairing behind.
      const reciprocal = contacts.get(k * seats.length + to)?.to === i
      if (reciprocal) {
        const high = delta < 0 || (delta === 0 && i < to)
        strike.y = high ? 1.12 : 0.64
        strike.z += high ? -0.14 : 0.25
        strike.reach = Math.max(strike.reach, high ? 0.72 : 0.76)
      }
      const point = path(s - strike.z, flank, strike.y).pos
      hits.push({ kind, t, point, from: i, to, side, move: strike.move, power: strike.blocked ? 0.42 : 1 })
    }
  }

  // Only old replays encode a spill as a single flag without any trajectory.
  for (let i = 0; i < seats.length && !crashes.length; i++) {
    for (let k = 1; k < samples.length; k++) {
      if (!(at(k, i)[5] & 16)) continue
      const t = k * dt
      const [s, x] = at(k, i)
      const side = hits.find((h) => h.to === i && h.t <= t && h.t >= t - dt - 0.001)?.side || sign(x) || 1
      while (k < samples.length && at(k, i)[5] & 16) k++
      spills.push({ i, side, t, end: k * dt })
      hits.push({
        kind: 'fall',
        from: i,
        to: i,
        t,
        point: path(s, x + 0.44 * side, 0.17).pos,
        side,
        power: 1.1,
      })
    }
  }

  // Integrate the free-spinning wheels through each crash. At remount,
  // rolling resumes from their resting phase, not the bike's new road metre.
  const offsets = seats.map(() => [0, 0])
  for (const c of crashes) {
    c.spinSpeed = at(Math.floor(c.contact / dt), c.i)[2]
    if (c.push) continue
    c.offset = offsets[c.i] = offsets[c.i].map((phase, j) => {
      const decay = j ? 5 : 1.74
      return (
        phase +
        c.frames[0][0] -
        c.frames.at(-1)[0] +
        (c.spinSpeed * (1 - exp(-decay * (c.end - c.contact)))) / decay
      )
    })
  }

  return (t) => {
    const tick = t / dt
    const k = Math.floor(tick)
    const mix = tick - k
    const poses = seats.map((_, i) => {
      const prev = at(k - 1, i),
        row = at(k, i),
        next = at(k + 1, i),
        ahead = at(k + 2, i)
      const accel = clamp(((next[2] - prev[2]) * (1 - mix) + (ahead[2] - row[2]) * mix) / (dt * 42), -1, 1)
      const boost = ((row[5] & 2) * (1 - mix) + (next[5] & 2) * mix) * 0.5
      return {
        accel,
        boost,
        guard: 0,
        spill: 0,
        roll: 0,
        shock: 0,
        yaw: 0,
        jolt: 0,
        pitch: 0,
        contact: lines[i](t),
      }
    })
    const impacts = []
    for (const { i, t: start } of guards) {
      if (t < start - 0.31 || t > start + 0.18) continue
      const stance = beat(t - start, -0.31, -0.19, 0.025, 0.18)
      poses[i].guard = Math.max(poses[i].guard, stance)
    }
    for (const { i, side, t: start, end } of spills) {
      poses[i].spill += side * beat(t, start - 0.04, start + 0.23, end - 0.37, end + 0.08)
    }
    for (const strike of strikes) {
      const age = t - strike.t
      if (age < -0.32 || age > 0.49) continue
      const { i, side, blocked, reach } = strike
      const p = poses[i]
      const drive = beat(age, -0.117, 0, blocked ? 0.012 : 0.047, blocked ? 0.15 : 0.236)
      const chamber = beat(age, -0.255, -0.104, 0.114, 0.415)
      const twist = beat(age, -0.32, -0.158, -0.126, -0.006)
      const thrust = beat(age, -0.15, -0.011, 0.056, 0.33)
      const counter = beat(age, 0, 0.105, 0.118, 0.485) * (blocked ? 1.2 : 0.6)
      // Weight transfer into a long strike and a fast kickback on a parry.
      const lunge = side * (clamp(reach - 1.21, 0, 0.31) * thrust - 0.075 * counter)
      p.strike = { ...strike, chamber, drive, twist, thrust, counter, lunge }
      p.roll += side * (0.12 * twist - (0.27 * ease(reach, 0.58, 1.46) - 0.035) * thrust + 0.19 * counter)
    }
    for (const h of hits) {
      const age = t - h.t
      if (age < 0 || age > 0.6) continue
      if (!h.silent) impacts.push({ ...h, age })
      const p = poses[h.to]
      const amount = h.side * h.power
      // Suspension compresses first. Shoulders, head and steering trail
      // the applied force, then correct in the opposite direction.
      const snap = beat(age, 0, 0.048, 0.06, 0.18)
      const whiplash = beat(age, 0.029, 0.12, 0.14, 0.3)
      const recover = beat(age, 0.16, 0.31, 0.33, 0.57)
      p.roll += amount * (0.17 * snap - 0.34 * whiplash + 0.12 * recover)
      p.shock += amount * (whiplash - 0.35 * recover)
      p.yaw += amount * sin(age * 35) * exp(-age * 7) * 0.22
      p.jolt += h.power * (snap - 0.45 * whiplash)
      p.pitch +=
        (h.kind === 'barrier' || h.kind === 'traffic' ? 1 : -0.56) * h.power * (snap - 0.46 * whiplash)
    }
    for (const c of crashes) {
      if (t < c.contact) continue
      const p = poses[c.i]
      if (t >= c.end && !c.push) {
        p.wheelOffset = c.offset
        continue
      }
      p.wreck = wreck(c, t, queues)
      p.wreck.spinSpeed = c.spinSpeed
      const age = t - c.contact
      if (age > p.wreck.stop) continue
      for (let n = Math.floor(age * 18); n > (age - 0.29) * 18 && n / 18 >= c.strikes[0]; n--) {
        const [s, x, h, yaw, roll] = trajectory(c, n / 18)
        if (h > 0.035 || roll < 1.08) continue
        const offset = c.side * 0.43
        const point = path(s + sin(yaw) * offset, x + Math.cos(yaw) * offset, 0.085).pos
        impacts.push({
          kind: 'scrape',
          t: c.contact + n / 18,
          age: age - n / 18,
          from: c.i,
          to: c.i,
          point,
          side: -c.side,
          power: 0.94 * (1 - age / p.wreck.stop),
        })
      }
    }
    return { poses, impacts }
  }
}
