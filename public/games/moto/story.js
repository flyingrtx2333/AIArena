// Every cue lives on the replay clock. Never infer a pass or persist damage from
// the last painted frame: a viewer can open a highlight in either direction.
const { abs, sin, cos, exp, sign, min, max } = Math
const unit = (u) => min(1, max(0, u))
export function ease(u) {
  u = unit(u)
  return u * u * (3 - 2 * u)
}
const pulse = (u, inTime, outTime, end) => ease(u / inTime) * (1 - ease((u - outTime) / (end - outTime)))

export function crossings(frame, s) {
  const { dt, samples } = frame
  const passes = []
  for (let k = 1; k < samples.length; k++) {
    for (const [i, [z, x, v, , , flags]] of samples[k].entries()) {
      const [a, b] = samples[k - 1][i]
      if (a >= s || z < s || flags & 16 || v < 6) continue
      const f = (s - a) / (z - a)
      passes.push({ t: (k - 1 + f) * dt, x: b + (x - b) * f, i, v })
    }
  }
  return passes.sort((a, b) => a.t - b.t)
}

// Choose a real sight line for the spectator holding the phone.
export function phoneClip(frame, events) {
  const { seats, dt, samples } = frame
  const crashes = events.filter((e) => e.frames && e.kind === 'fall')
  const event =
    crashes.sort((a, b) => b.strength - a.strength)[0] ||
    events.find((e) => ['rail', 'traffic', 'bump', 'kick', 'block'].includes(e.kind))
  if (!event) return null
  const t = event.contact ?? event.t
  const [s, x] = event.frames?.[0] || samples[Math.round(t / dt)][seats.indexOf(event.seat)]
  return {
    kind: 'phone',
    t,
    a: event.seat,
    b: event.other,
    s: s + 4,
    x: x > 0 ? -8.3 : 8.3,
    slow: true,
    start: max(0, t - 0.82),
    end: min((samples.length - 1) * dt, t + (event.frames ? 3.1 : 1.15)),
  }
}

export function raceLife(frame, events) {
  const { samples, seats, dt, course } = frame
  const end = (samples.length - 1) * dt
  const results = frame.scores.at(-1)
  const finish = seats.map((k) => results.find((r) => r.seat === k))
  const cues = seats.map(() => [])
  const hits = seats.map(() => seats.map(() => 0))
  const last = seats.map(() => ({}))
  const firstContact = seats.map(() => seats.map(() => Infinity))
  const water = [],
    mud = [],
    sounds = []
  const add = (i, kind, t, d = 1, power = 1) => cues[i].push({ kind, t, d, power })
  for (const e of events) {
    const t = e.contact ?? e.t
    const i = seats.indexOf(e.seat),
      j = seats.indexOf(e.other)
    const row = samples[Math.round(t / dt)]
    const side = j < 0 ? e.side : sign(row[j][1] - row[i][1]) || 1
    if (e.kind === 'block') add(i, 'parry', t - 0.21, side)
    if (e.kind === 'kick') {
      hits[i][j]++
      firstContact[i][j] = firstContact[j][i] = min(t, firstContact[i][j])
      if (t - last[i].hit < 5 && last[i].target === j) add(i, 'beckon', t + 0.22, side)
      Object.assign(last[i], { hit: t, target: j })
      add(j, 'jolt', t, -side, 0.34)
    }
    if (e.kind === 'brace') add(i, 'foot', t - 0.17, e.side)
    if (e.kind === 'fall' && e.frames) {
      add(i, 'damage', t + 0.12, e.side, 1)
      // The suit first touches asphalt on landing. Old replays have a
      // fall direction but no recorded orientation at rest.
      const side = e.rest === 'left' ? -1 : e.rest === 'right' ? 1 : e.side
      add(i, 'slide', t + (e.land ?? 0), side, 0.52 + 0.48 * unit(e.severity ?? 0.5))
      for (const at of e.ignition || [])
        sounds.push({ i, t: at, kind: at === e.ignition.at(-1) ? 'start' : 'cough' })
    }
    if (['bump', 'rail', 'traffic'].includes(e.kind)) {
      const power = min(1, (e.strength || 5) / 14)
      const collide = (n, d) => {
        add(n, 'jolt', t, d, power)
        add(n, 'damage', t, d, power * (e.kind === 'bump' ? 0.31 : 0.7))
      }
      // Old rail scrapes recorded only a seat and a tick.
      const normal = e.side ?? (-sign(row[i][1]) || 1)
      collide(i, e.kind === 'bump' ? normal : -normal)
      if (e.kind === 'bump') collide(j, -normal)
    }
  }
  // The stored ledger includes this race. Subtract its hits when looking
  // for rivals a rider already knew on the starting grid.
  seats.forEach((a, i) =>
    seats.forEach((b, j) => {
      const prior = frame.rivals?.[a]?.[b]
      if (prior && prior.hits + prior.taken > hits[i][j] + hits[j][i]) firstContact[i][j] = 0
    }),
  )
  for (const car of course.traffic || []) {
    if (car.horn) sounds.push({ i: seats.indexOf(car.horn), t: car.brake, kind: 'horn' })
  }

  for (let k = 1; k < samples.length; k++) {
    const t = k * dt,
      prev = samples[k - 1]
    for (const [i, [s, x, v, , , flags]] of samples[k].entries()) {
      if (flags & 16 || v < 9 || (finish[i].time != null && t >= finish[i].time)) continue
      const dv = (v - prev[i][2]) / dt
      if ((dv > 14 || dv < -19) && !(flags & 32) && t - (last[i].pitch ?? -1) > 0.7) {
        add(i, 'pitch', t - dt, sign(dv), min(1, abs(dv) / 25))
        last[i].pitch = t
      }
      // Only react to an actual closing bike. Do not stare at parked rivals.
      for (const [j, [other, lane, speed, , , f]] of samples[k].entries()) {
        if (i === j || f & 16 || speed < v + 1 || abs(x - lane) > 3.8) continue
        const gap = s - other,
          d = sign(lane - x) || 1
        if (gap >= 3 && gap < 12 && t - (last[i].look ?? 0) > 2.5) {
          add(i, 'look', t, d)
          last[i].look = t
        }
        if (gap <= 0 && prev[i][0] > prev[j][0] && t - (last[i].pass ?? 0) > 1.2) {
          add(i, 'pass', t - 0.18, d, firstContact[i][j] < t ? 1 : 0.56)
          last[i].pass = t
        }
      }
    }
  }
  // Patches sit on the same stretch of road for all seats. Only the spray
  // of a preceding bike within the cone can reach another visor.
  for (let s = 138; s < course.length - 45; s += 317) {
    const x = 2.35 + 1.48 * sin(s + course.sun),
      radius = 1.85
    const passes = crossings(frame, s).filter((p) => abs(p.x - x) < radius)
    water.push({ s, x, radius, passes })
    for (const [i, p] of passes.entries()) {
      const ahead = passes
        .slice(0, i)
        .find((q) => p.t - q.t > 0.035 && p.t - q.t < 0.51 && abs(p.x - q.x) < 1.6)
      if (ahead) add(p.i, 'wipe', p.t - 0.025)
      sounds.push({ i: p.i, t: p.t, kind: 'spray' })
    }
  }
  for (let s = 90; s < course.length; s += 12) {
    for (const pass of crossings(frame, s)) {
      if (abs(pass.x) < 5.68) continue
      const row = samples[min(samples.length - 1, Math.ceil(pass.t / dt))]
      mud.push({ ...pass, s, dx: row[pass.i][1] - pass.x })
    }
  }
  // Pair riders with a real exchange, and keep them next to each other
  // when they park. Seats skipped at registration need not be contiguous.
  const slots = [],
    opponents = []
  const pairs = hits
    .flatMap((row, i) =>
      row.map((n, j) => ({ i, j, n: n + hits[j][i] })).filter(({ j }) => i < j && row[j] && hits[j][i]),
    )
    .sort((a, b) => b.n - a.n)
  for (const { i, j } of pairs) {
    if (!finish[i].time || !finish[j].time || slots.includes(i) || slots.includes(j)) continue
    slots.push(i, j)
    opponents[i] = j
    opponents[j] = i
  }
  for (const r of results) if (!slots.includes(seats.indexOf(r.seat))) slots.push(seats.indexOf(r.seat))
  const finishers = results.filter((r) => r.time != null)
  const podium = finishers.map((r) => seats.indexOf(r.seat))
  const pushed = seats.map((seat) => events.some((e) => e.seat === seat && e.push != null))
  const pair = slots.filter((i) => opponents[i] != null && !pushed[i] && !pushed[opponents[i]]).slice(0, 2)
  function after(t) {
    if (t < end || !podium.length) return
    const age = t - end
    let focus = podium[0],
      other = -1
    if (age < 2 && podium.length > 1 && finishers.at(-1).time - finishers[0].time > 3) focus = podium.at(-1)
    else if (age >= 4.7 && age < 7 && podium.length > 1) focus = podium[1]
    else if (age >= 7 && pair.length) [focus, other] = pair
    return { focus, other, age }
  }
  function pose(i, t, r) {
    const p = {
      look: 0,
      tuck: 0,
      parry: 0,
      flick: 0,
      foot: 0,
      wobble: 0,
      pitch: 0,
      wet: 0,
      stand: 0,
      shake: 0,
      damage: [0, 0],
      scuffs: [0, 0],
      wave: 0,
      twist: 0,
    }
    for (const { kind, t: at, d, power } of cues[i]) {
      const a = t - at
      if (a < 0) break
      if (kind === 'slide') {
        const side = d > 0 ? 1 : 0
        p.scuffs[side] = min(1, p.scuffs[side] + power * ease(a / 0.36))
      }
      if (kind === 'damage') {
        const side = d > 0 ? 1 : 0
        p.damage[side] = min(1, p.damage[side] + power)
      }
      if (a > 2) continue
      const u = pulse(a, 0.19, 0.46, 0.76)
      if (kind === 'jolt') {
        p.wobble += d * power * sin(43 * a) * exp(-3.5 * a)
        p.wave = 0
      }
      if (kind === 'look') p.look = d * u * 1.3
      if (kind === 'pass' && a < 1.4) {
        p.look = d * power * u * (1.15 - 0.62 * a)
        p.tuck = power * pulse(a - 0.41, 0.25, 0.66, 1)
      }
      if (kind === 'parry') {
        p.parry = d * pulse(a, 0.11, 0.21, 0.39)
        p.flick = d * pulse(a - 0.27, 0.12, 0.19, 0.4)
      }
      if (kind === 'foot') p.foot = d * pulse(a, 0.17, 0.29, 0.55)
      if (kind === 'pitch') p.pitch = d * power * pulse(a, 0.18, 0.22, 0.61)
      if (kind === 'beckon' && a < 1.02) {
        p.wave = d * pulse(a, 0.18, 0.68, 1)
        p.look = 1.14 * p.wave
        p.twist = sin(a * 18)
      }
      if (kind === 'wipe') {
        p.wet = 1 - ease((a - 0.55) / 0.52)
        p.wipe = pulse(a - 0.18, 0.23, 0.59, 0.85)
        p.stroke = ease((a - 0.4) / 0.36)
      }
    }
    p.wobble = max(-1, min(1, p.wobble))
    const result = finish[i]
    if (!result.time || t <= result.time) return p
    const elapsed = t - result.time,
      age = t - end
    const slot = slots.indexOf(i)
    const parked = 224 - 6 * Math.floor(slot / 4)
    const lane = 0.96 + 1.58 * (slot % 4)
    if (pushed[i]) return p
    const v = samples.at(-1)[i][2]
    const u = unit((elapsed * v) / (parked * 2))
    r[0] = course.length + parked * (2 * u - u * u)
    // Start at the finish-line location even if that was between ticks.
    // Use a fixed starting lane so seeking to a later sample cannot steer it.
    const x = samples.at(-1)[i][1]
    const dx = lane - x
    const rate = Math.min(0.32, (v * 1.23) / (2 * parked))
    const f = unit(elapsed * rate)
    r[1] = x + dx * ease(f)
    r.vx = dx * 6 * f * (1 - f) * rate
    r.ax = f < 1 ? dx * 6 * (1 - 2 * f) * rate * rate : 0
    r[2] = v * (1 - u)
    r[5] = 0
    p.pitch = -0.25 * sin(u * Math.PI)
    p.look = 0
    p.park = ease((u - 0.83) / 0.17)
    if (podium.length > 1 && podium.at(-1) !== i && finishers.at(-1).time - result.time > 3) {
      p.look = -1.35 * p.park * pulse(age + 4, 0.6, 4.5, 5.6)
    }
    if (result.place === 1) {
      p.stand = pulse(age - 1.8, 0.56, 2.3, 3.05)
      p.fist = p.stand * (0.85 + 0.15 * sin(age * 10))
    }
    if (result.place === 2 && result.time - finishers[0].time < 0.75) {
      p.shake = pulse(age - 4.45, 0.31, 1.9, 2.55)
      p.slap = p.shake * (0.5 + 0.5 * cos(age * 12))
    }
    if (opponents[i] != null && !pushed[opponents[i]]) {
      p.point = (slot % 2 ? -1 : 1) * pulse(age - 6.86, 0.4, 2.06, 2.98)
      p.look += 1.05 * p.point
    }
    return p
  }
  for (const list of cues) list.sort((a, b) => a.t - b.t)
  return { pose, water, mud, sounds, after, phone: phoneClip(frame, events) }
}
