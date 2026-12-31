// Damage belongs to a vehicle for the duration of a stage. Keep the timeline
// separate from the mesh pool so a reverse seek can restore pristine paint.
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n))
const unit = (n) => clamp(n, 0, 1)
export function carLane(car, t) {
  if (car.change != null) return car.x - 3.2 * Math.sin(Math.PI * unit((t - car.change) / 9)) ** 2
  if (!car.swerve) return car.x
  const u = clamp((t - car.brake) / 1.6, 0, 1)
  return car.x + car.swerve * Math.sin(Math.PI * u) ** 2
}

// Match the stage solver through braking, waiting and acceleration.
// An impact before a stop is already included in that stop's initial state.
export function carDistance(car, t) {
  const wait = car.waits?.findLast((row) => row[0] <= t)
  let s = car.s + car.v * t
  const since = wait?.[0] ?? -Infinity
  if (wait) {
    const [at, v, stop, parked, leave] = wait
    if (t < stop) s = parked - (0.5 * v * (stop - t) ** 2) / (stop - at)
    else {
      const age = Math.max(0, t - leave)
      const ramp = Math.min(age, Math.abs(car.v) / 6)
      s = parked + Math.sign(car.v) * 6 * ramp * (age - 0.5 * ramp)
    }
  }
  if (car.brake != null && car.brake > since) {
    const u = clamp(t - car.brake, 0, 2.2),
      a = Math.min(u, 0.6),
      r = Math.max(0, u - 0.6)
    s += 4 * a * a + 4.8 * r - 1.5 * r * r
  }
  for (const [start, delta] of car.impulses || []) {
    if (start < since) continue
    const duration = wait && start < wait[2] ? Math.min(2, wait[2] - start) : 2
    const age = clamp(t - start, 0, duration)
    s += delta * age * (1 - age / (2 * duration))
  }
  return s
}

export function damageLog(frame, events) {
  const bikes = Object.fromEntries(frame.seats.map((k) => [k, []]))
  const cars = frame.course.traffic?.map(() => []) || []
  if (!frame.ragdoll) return { bikes, cars }
  for (const [key, field] of Object.entries(frame.deformation?.bikes || {})) bikes[key].field = field
  for (const [key, field] of Object.entries(frame.deformation?.cars || {})) cars[key].field = field
  for (const e of events) {
    const { kind, seat, other, contact: t, side, s, x, strength } = e
    if (kind === 'traffic') {
      const car = frame.course.traffic[e.car]
      const lane = carLane(car, t)
      const offset = clamp(x - lane, -0.88, 0.88)
      const power = unit(strength / 68)
      cars[e.car].push({ t, power, offset, s: s + 0.87, x: lane, side })
      bikes[seat].push({ t, power, side: -side, s, x, nose: true })
    } else if (kind === 'pileup' || kind === 'bump') {
      const power = unit(strength / 29)
      const d = kind === 'pileup' ? -side : side
      bikes[seat].push({ t, power, side: d, s, x, nose: kind === 'pileup' })
      bikes[other].push({ t, power, side: -d, s, x: x + d * 0.85 })
    } else if (kind === 'rail') {
      bikes[seat].push({ t, power: unit(strength / 11), side: -side, s, x })
    } else if (kind === 'fall' && e.rest) {
      for (const age of e.strikes.slice(0, 3)) {
        const row = e.frames[Math.min(e.frames.length - 1, Math.round(age * e.fps))]
        const [qx, qy, qz, qw] = row.slice(9, 13)
        const d = qw * qz + qx * qy > 0 ? -1 : 1
        const power = (0.44 + 0.46 * unit(strength / 24)) / (1 + age * 0.23)
        bikes[seat].push({ t: t + age, power, side: d, s: row[0], x: row[1], slide: true })
      }
    }
  }
  for (const list of [...Object.values(bikes), ...cars]) list.sort((a, b) => a.t - b.t)
  return { bikes, cars }
}

// Rebuild from the original vertices only when a contact is crossed.
// In particular, a pooled vehicle must forget the previous car's damage.
export function damageUpdates(apply) {
  let latest
  return (list, t) => {
    const hit = list?.findLast((h) => h.t <= t)
    if (hit === latest) return
    latest = hit
    apply(hit ? list.slice(0, list.indexOf(hit) + 1) : [], list?.field)
  }
}

export function forkBend(hits) {
  let skew = 0,
    bend = 0
  for (const { nose, power, side } of hits) {
    skew -= side * power * (nose ? 0.091 : 0.018)
    bend += power * (nose ? 0.127 : 0.009)
  }
  return { skew: clamp(skew, -0.12, 0.12), bend: Math.min(0.148, bend) }
}

export function dentBike(position, uv, hits, finishes, flex = false) {
  const { skew, bend } = forkBend(hits)
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i),
      y = position.getY(i),
      z = position.getZ(i)
    // A bent fork carries the hub, brakes and fender together.
    const fork = unit((-z - 0.31) * 4) * unit((0.975 - y) * 2.38)
    let dx = skew * fork,
      dz = bend * fork,
      dy = 0,
      wear = 0
    for (const { side, power, nose, slide } of hits) {
      const reach = unit((x * side + 0.06) * 4)
      const w = nose
        ? unit((-z - 0.48) * 2.2) * (0.52 + 0.48 * reach)
        : reach * unit(1 - Math.abs(y - 0.62) * 1.33) * unit(1 - Math.abs(z - (slide ? 0.22 : -0.21)) * 0.77)
      const stress = w * w * power
      if (!stress) continue
      dx -= side * stress * (nose ? 0.038 : 0.086)
      dy += stress * (nose ? 0.061 : -0.036)
      dz += stress * (nose ? 0.164 : 0.036)
      wear += stress
    }
    if (!flex)
      position.setXYZ(i, x + clamp(dx, -0.139, 0.139), y + clamp(dy, -0.055, 0.083), z + Math.min(0.205, dz))
    const finish = Math.floor(uv.getX(i) * finishes.length)
    if (finishes[finish] === 'lamp' && bend > 0.069)
      uv.setX(i, (finishes.indexOf('housing') + 0.5) / finishes.length)
    else if (wear > 0.13 && Math.sin(328 * y + 11 * z + 6 * x) > 1 - Math.min(0.8, wear * 0.95))
      uv.setX(i, (finishes.indexOf('alloy') + 0.5) / finishes.length)
  }
  uv.needsUpdate = true
  if (!flex) position.needsUpdate = true
}

export function dentCar(position, colors, hits, lamp, flex = false) {
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i),
      y = position.getY(i),
      z = position.getZ(i)
    if (z < 1.21) continue
    let depth = 0,
      shift = 0
    for (const { power, offset } of hits) {
      const r = (x - offset) / (0.46 + 0.32 * power)
      const load = power * Math.exp(-r * r * 1.47) * unit((z - 1.21) / 0.98)
      depth += load
      shift += load * r * 0.15
      if (lamp && power > 0.37 && Math.abs(x * 0.8 - offset) < 0.64) colors.setXYZ(i, 0.009, 0.011, 0.013)
    }
    depth = unit(depth)
    const fold = Math.sin(19 * x + 12 * y + 14 * z)
    const crease = depth * (0.055 + 0.036 * fold)
    if (!flex)
      position.setXYZ(
        i,
        x + clamp(shift, -0.084, 0.084),
        y + crease * (y > 0.68 ? 1.7 : -0.78),
        z - depth * (0.379 + 0.057 * fold),
      )
    if (!lamp && depth > 0.24) {
      const scuff = fold > 0.62 ? 0.21 : 1 - depth * 0.55
      colors.setXYZ(i, colors.getX(i) * scuff, colors.getY(i) * scuff, colors.getZ(i) * scuff)
    }
  }
  colors.needsUpdate = true
  if (!flex) position.needsUpdate = true
}

// Ballistic flight, a damped bounce and a friction-limited skid. All offsets
// are analytic in race time, including a jump directly to a finished race.
export function fragment(hit, t, bumper = false) {
  const age = t - hit.t
  const height = bumper ? 0.24 : 1.06,
    radius = bumper ? 0.055 : 0.057
  const speed = hit.power * (bumper ? 2.26 : 3.14)
  const impact = Math.sqrt(speed ** 2 + 19.62 * (height - radius))
  const land = (speed + impact) / 9.81
  const bounce = Math.max(0, age - land)
  const slide = Math.max(0, age - land - (impact * 0.56) / 9.81)
  const h =
    age < land
      ? height + speed * age - 4.905 * age * age
      : radius + Math.max(0, bounce * (impact * 0.28 - 4.905 * bounce))
  const travel = Math.min(age, land) + 0.7 * (1 - Math.exp(-bounce * 1.93))
  const spin = Math.max(0, age - slide)
  return {
    s: hit.s + (bumper ? 0 : 0.74) + travel * (bumper ? -4.9 : 5.1),
    x: clamp(hit.x + hit.side * ((bumper ? 0 : 0.38) + travel * (bumper ? 1.11 : 2.7)), -7.1, 7.1),
    h,
    spin,
    rest: unit(slide * 4),
  }
}
