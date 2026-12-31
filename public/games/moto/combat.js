import { trajectory, wreck } from './wreck.js'

// All choreography is evaluated from the replay clock. No physics state is
// integrated in the renderer, so pausing and seeking also reproduce the recoil.
const { abs, exp, sin, sign } = Math
const clamp = (x, min, max) => Math.max(min, Math.min(x, max))
function ease(t, a, b) {
  const x = clamp((t - a) / (b - a), 0, 1)
  return x * x * (3 - 2 * x)
}
const beat = (t, a, b, c, d) => ease(t, a, b) * (1 - ease(t, c, d))

export function combat({ samples, dt, seats, course }, events, path) {
  const queues = course?.traffic?.filter((car) => car.waits) || []
  const hits = [],
    strikes = [],
    guards = [],
    spills = [],
    crashes = [],
    contactsOnRoad = []
  const at = (k, i) => samples[clamp(k, 0, samples.length - 1)][i]
  const contacts = new Map()
  const moves = new Map()
  const gridKick = samples[1]?.some((row) => row[6])
  // Give the first attacks a visible wind-up. As the pack separates, the
  // lateral motion catches up over the following two samples.
  const opening = dt * 0.73
  const startTime = (step) => (gridKick ? step * dt + opening * clamp((4 - step) / 3, 0, 1) : step * dt)
  // Compress a wide starting grid only for the initial clash, then
  // converge on the recorded positions during the launch.
  const center = course?.traffic ? 3.2 : 0
  const gridWidth = Math.max(...samples[0].map((r) => abs(r[1] - center)))
  const gridScale = gridKick ? Math.min(1, (0.73 * (seats.length - 1)) / gridWidth) : 1
  for (const event of events || []) {
    const { seat, other, kind, t } = event
    const to = seats.indexOf(seat)
    const step = Math.round(t / dt)
    if (kind === 'attack') moves.set(step * seats.length + to, event.move)
    if (event.strength && kind !== 'fall') contactsOnRoad.push({ ...event, i: to, step })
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
      crashes.push({ ...event, i: to })
      for (const age of event.strikes) {
        const [s, x] = trajectory(event, age)
        hits.push({
          kind,
          from: to,
          to,
          t: event.contact + age,
          point: path(s, x + 0.28 * event.side, 0.12).pos,
          side: event.side,
          power: age === event.strikes[0] ? 0.94 : 0.44,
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
        power: 0.78,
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
      const [s, x] = at(k - 1, i)
      const [otherS, otherX] = at(k - 1, to)
      const elapsed = t / dt - (k - 1)
      const travel = (at(k, i)[0] - s) * elapsed
      const separation = s + travel - otherS - (at(k, to)[0] - otherS) * elapsed
      const scale = k === 1 ? gridScale : 1
      // In a chain of simultaneous kicks the other rider is also leaning
      // away. Follow that movement rather than aiming at the empty saddle.
      const lead = at(k, to)[6] === side ? 0.27 : 0
      const flank = otherX * scale + side * (lead - 0.23)
      strike.reach = clamp((flank - x * scale) * side, 0.55, 1.65)
      // At close quarters strike low into the side fairing. Reach higher
      // towards the other rider when there is room to extend the leg.
      strike.y = 0.5 + 0.41 * ease(strike.reach, 0.57, 1.13)
      // Allow a short longitudinal reach only when adjacent lanes are clear.
      // The leader stays ahead and a reciprocal attack uses a single offset.
      const surge =
        -sign(separation) *
        clamp((abs(separation) - 1.06) / 2, 0, 0.42) *
        ease(abs(otherX - x) * scale, 0.78, 1.16)
      const delta = separation + 2 * surge
      strike.z = delta - clamp(delta, -0.71, 0.71)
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
      if (surge && (!reciprocal || i < to)) Object.assign(strike, { surge, to })
      const point = path(s + travel + surge - strike.z, flank, strike.y).pos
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
        lunge: 0,
        surge: 0,
      }
    })
    const impacts = []
    // While both feet are in contact, prevent a one-tick sideways shove
    // from pulling the bikes apart before the rider has taken the hit.
    if (gridKick && tick < 4) {
      let start = 0
      while (start < 3 && t > startTime(start + 1)) start++
      const phase = ease(t, startTime(start), startTime(start + 1))
      poses.forEach((p, i) => {
        const x = center + (at(start, i)[1] - center) * (start === 0 ? gridScale : 1)
        const target = x + (at(start + 1, i)[1] - x) * phase
        p.lunge = target - (at(k, i)[1] * (1 - mix) + at(k + 1, i)[1] * mix)
      })
    }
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
      p.lunge += lunge
      if (strike.surge) {
        const surge = strike.surge * beat(age, -0.117, 0, 0.027, 0.213)
        const other = poses[strike.to]
        p.surge = clamp(p.surge + surge, -0.42, 0.42)
        other.surge = clamp(other.surge - surge, -0.42, 0.42)
      }
      p.roll += side * (0.12 * twist - (0.27 * ease(reach, 0.58, 1.46) - 0.035) * thrust + 0.19 * counter)
    }
    let recoiling = 0
    for (const h of hits) {
      const age = t - h.t
      if (age < 0 || age > 0.6) continue
      if (!h.silent) impacts.push({ ...h, age })
      const p = poses[h.to]
      if (age < dt && h.kind === 'kick' && (!gridKick || h.t >= 4 * dt) && !(recoiling & (1 << h.to))) {
        recoiling |= 1 << h.to
        const sample = Math.round(h.t / dt)
        const hold = ease(age, 0.04, dt) - age / dt
        p.lunge += (at(sample + 1, h.to)[1] - at(sample, h.to)[1]) * hold
      }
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
    // Split the 200 ms sample at the measured impact. Interpolating across
    // the whole tick would brake before contact and miss the bumper or rail.
    for (const c of contactsOnRoad) {
      if (c.step !== k + 1) continue
      const a = at(k, c.i),
        b = at(k + 1, c.i)
      const before = t <= c.contact
      const u = before
        ? (t - k * dt) / Math.max(0.00001, c.contact - k * dt)
        : (t - c.contact) / Math.max(0.00001, c.step * dt - c.contact)
      const pos = (j, value) => (before ? a[j] + u * (value - a[j]) : value + u * (b[j] - value))
      poses[c.i].contact = { s: pos(0, c.s), x: pos(1, c.x), speed: before ? a[2] : b[2] }
    }
    for (const c of crashes) {
      if (t < c.contact || (t >= c.end && !c.push)) continue
      const p = poses[c.i]
      p.wreck = wreck(c, t, queues)
      p.wreck.spinSpeed = at(Math.floor(c.contact / dt), c.i)[2]
      p.surge = p.lunge = 0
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
