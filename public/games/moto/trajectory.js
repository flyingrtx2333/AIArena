// Road-space motion, evaluated by race time. A hit has one position and two
// velocities. Never ease through the impulse or move a bike to pose a kick.
const { abs, min, max, sign } = Math
const clamp = (x, a, b) => max(a, min(b, x))

// Older races sometimes wrote a depenetration or pit relocation directly into
// a 5 Hz sample. Relax those samples between immutable event locations only.
// Use the actual time on each side (a collision can be 1 ms from a sample).
function repairLegacy(points) {
  for (let pass = 0; pass < 12; pass++) {
    let changed = false
    for (let j = 1; j < points.length - 1; j++) {
      const i = pass % 2 ? points.length - 1 - j : j
      const a = points[i - 1],
        p = points[i],
        b = points[i + 1]
      if (p.anchor) continue
      const left = p.t - a.t,
        right = b.t - p.t
      const center = (a.x * right + b.x * left) / (left + right)
      const limit = 7 * left * right
      const lo = max(a.x - 7 * left, b.x - 7 * right, center - limit)
      const hi = min(a.x + 7 * left, b.x + 7 * right, center + limit)
      const x = lo <= hi ? clamp(p.x, lo, hi) : center
      changed ||= abs(x - p.x) > 0.00001
      p.x = x
    }
    if (!changed) break
  }
}

// Monotone cubic Hermite interpolation. Bound both tangents together so
// the curve stays in its lane even at a sudden stop or sign reversal.
function slopes(distance, dt, v0, v1) {
  const d = distance / dt
  if (!d) return [0, 0]
  const a = max(0, v0 / d),
    b = max(0, v1 / d)
  const scale = d * min(1, 3 / Math.hypot(a, b))
  return [a * scale, b * scale]
}
function cubic(a, b, dt, u, v, w) {
  const d = b - a
  return a + u * (v * dt + u * (3 * d - (2 * v + w) * dt + u * ((v + w) * dt - 2 * d)))
}

export function racingLine({ samples, seats, course, dt, live }, events, i) {
  const seat = seats[i]
  const current = !!course?.handling
  const keys = []
  let finish = Infinity
  for (const e of events || []) {
    if (e.seat !== seat) continue
    if (e.kind === 'finish' && Number.isFinite(e.time)) finish = e.time
    if (e.kind === 'fall' && e.frames) {
      const [s, x] = e.frames[0]
      keys.push({ t: e.contact, s, x, anchor: true, fall: true })
      if (!e.push) {
        const [s, x] = e.frames.at(-1)
        keys.push({ t: e.end, s, x, vin: 0, vout: 0, inX: 0, outX: 0, anchor: true })
      }
    } else if (!current && e.contact != null && Number.isFinite(e.x) && Number.isFinite(e.s)) {
      keys.push({ t: e.contact, x: e.x, s: e.s, anchor: true })
    }
  }
  for (const [t, id, s, x, vin, vout, inX, outX] of course?.contacts || []) {
    if (id === seat) keys.push({ t, s, x, vin, vout, inX, outX, anchor: true })
  }
  for (const [k, rows] of samples.entries()) {
    const t = k * dt
    if (t >= finish - 0.00001) break
    const row = rows[i]
    const [s, x, v] = row
    const vx = current ? row[row.length >= 10 ? 10 : 7] : undefined
    keys.push({ t, s, x, vin: v, vout: v, inX: vx, outX: vx, anchor: !k })
  }
  if (finish !== Infinity) {
    const [, x, v] = samples.at(-1)[i]
    keys.push({ t: finish, s: course.length, x, vin: v, vout: v, anchor: true })
  }

  keys.sort((a, b) => a.t - b.t)
  const points = []
  for (const p of keys) {
    const prev = points.at(-1)
    if (prev && p.t - prev.t < 0.00006) {
      if (p.anchor) {
        // Multiple bodies may be touched at the same instant.
        if (!prev.anchor) points.pop()
        else {
          prev.vin ??= p.vin
          prev.inX ??= p.inX
          prev.vout = p.vout ?? prev.vout
          prev.outX = p.outX ?? prev.outX
          if (p.fall) Object.assign(prev, p)
          continue
        }
      } else continue
    }
    points.push(p)
  }
  if (!current) repairLegacy(points)
  for (const [j, p] of points.entries()) {
    const a = points[j - 1],
      b = points[j + 1]
    const before = a ? (p.x - a.x) / (p.t - a.t) : 0
    const after = b ? (b.x - p.x) / (b.t - p.t) : 0
    const smooth = sign(before) === sign(after) && before ? (2 * before * after) / (before + after) : 0
    p.inX ??= p.anchor ? before : smooth
    p.outX ??= p.anchor && a ? after : smooth
    p.vin ??= a?.vout ?? 0
    p.vout ??= b?.vin ?? p.vin
    if (!a) continue
    const h = p.t - a.t
    // On a countersteer the velocity can cross zero *between* two
    // nearly equal x samples. Retain that arc in modern recordings.
    const [sx, ex] = current ? [a.outX, p.inX] : slopes(p.x - a.x, h, a.outX, p.inX)
    const [ss, es] = slopes(p.s - a.s, h, a.vout, p.vin)
    Object.assign(a, { sx, ex, ss, es })
  }

  function sample(t) {
    let lo = 0,
      hi = points.length - 1
    if (t >= points[hi].t || !hi) {
      const { s, x, vout } = points[hi]
      return { s, x, speed: vout }
    }
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1
      if (points[mid].t <= t) lo = mid
      else hi = mid
    }
    const a = points[lo],
      b = points[hi]
    const h = b.t - a.t,
      u = max(0, (t - a.t) / h)
    return {
      s: cubic(a.s, b.s, h, u, a.ss, a.es),
      // A downed bike can come to rest on the shoulder beyond the
      // normal riding corridor. Resume from the recorded tyre position.
      x: clamp(cubic(a.x, b.x, h, u, a.sx, a.ex), min(-6.86, a.x, b.x), max(6.86, a.x, b.x)),
      speed: a.vout + u * (b.vin - a.vout),
    }
  }
  // A loose frame can cross several lanes after a fall. Its displacement
  // must never steer the mounted bike in the lead-up to contact.
  // An impact packet can already include a secondary contact impulse.
  // Use the travelled arc over a steering interval, not that impulse.
  const falls = points.filter((p) => p.fall).map(({ t, x }) => ({
    t,
    x,
    vx: (x - sample(t - 0.16).x) / 0.16,
  }))
  // Tyre direction follows travel. The sprung mass banks over a longer
  // interval so it cannot flip from full left to full right on impact.
  return (t) => {
    const p = sample(t)
    if (live) {
      // The next command is unknown. Measure bank and heading from the
      // travelled arc so a packet arriving cannot tilt a stationary frame.
      const recent = sample(t - 0.16).x
      p.vx = (p.x - recent) / 0.16
      p.ax = (p.x - 2 * recent + sample(t - 0.32).x) / (0.16 * 0.16)
      return p
    }
    const fall = falls.find((q) => q.t >= t && q.t < t + 0.42)
    const lateral = (at) =>
      fall && at > fall.t ? fall.x + fall.vx * (at - fall.t) : sample(at).x
    const before = sample(t - 0.16).x,
      after = lateral(t + 0.16)
    p.vx = (after - before) / 0.32
    p.ax = (lateral(t + 0.42) + sample(t - 0.42).x - 2 * p.x) / (0.42 * 0.42)
    return p
  }
}
