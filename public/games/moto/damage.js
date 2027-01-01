// Damage belongs to a vehicle for the duration of a stage. Keep the timeline
// separate from the mesh pool so a reverse seek can restore pristine paint.
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n))
const unit = (n) => clamp(n, 0, 1)

// Match the distance-based manoeuvres in physics.lane_at during queueing
// and braking. Keep the time-based path for old recordings.
function progress(car, t) {
  const start = car.change ?? car.brake
  if (t <= start || (car.handling && !car.v)) return 0
  const elapsed =
    car.handling ? Math.abs((carDistance(car, t) - carDistance(car, start)) / car.v) : t - start
  return unit(elapsed / (car.change != null ? 9 : 1.6))
}

// Same damped response as physics.deflection, evaluated at race time for
// both the Rapier kinematic hull and every replay camera.
function deflection(car, t) {
  let dx = 0, yaw = 0
  for (const [at, vx, omega] of car.kicks) {
    const age = t - at
    if (age <= 0 || age >= 4) continue
    yaw += (omega * Math.exp(-2.8 * age) * Math.sin(5 * age)) / 5
    dx += (vx + 1.8 * omega * age) * age * Math.exp(-2.5 * age)
  }
  return { x: 1.1 * Math.tanh(dx / 1.1), yaw: 0.32 * Math.tanh(yaw / 0.32) }
}

// The cargo deck swings about the outer tyre contact line. carLane is
// the swept hull centre, whereas Three and Rapier mount at the axle base.
function ease(t) {
  const u = unit(t)
  return u * u * (3 - 2 * u)
}
export function cargoRoll(car, t) {
  return car.tip == null ? 0 : Math.PI * .5 * ease((t-car.tip-.08)/.84)
}
export function carLane(car, t) {
  if (car.tip != null && t >= car.tip) {
    const roll = cargoRoll(car,t)
    return car.origin - .56*ease((t-car.tip)/.42) + 1 - Math.cos(roll) + 1.45*Math.sin(roll)
  }
  if (car.passing != null) {
    const clock = car.handling ? Math.abs((carDistance(car,t)-car.s)/car.v) : t
    return car.x + 3.72*ease((4.1-Math.abs(clock-car.passing))/2.45)
  }
  if (car.spill != null && t>=car.spill) {
    const age = t-car.spill
    return car.x + car.veer*.58*Math.sin(age*4.8)*Math.exp(-age*1.48)
  }
  const x = car.x + (car.kicks ? deflection(car, t).x : 0)
  if (car.change == null && !car.swerve) return x
  const width = car.change != null ? -3.2 : car.swerve
  return x + width * Math.sin(Math.PI * progress(car, t)) ** 2
}

// Differentiate the lane excursion against metres travelled. This keeps
// the heading defined right down to zero speed, including in Rapier's
// straightened local road frame (turn = 0).
export function carDirection(car, t, turn = 0, lane = car.x) {
  const dir = Math.sign(car.v)
  const ratio = 1 - turn * lane
  let dx = 0,
    ddx = 0
  if (car.cargo) {
    const speed = carDistance(car,t)-carDistance(car,t-.02)
    if (Math.abs(speed) > .02 && !(t>=car.tip))
      dx = (carLane(car,t)-carLane(car,t-.02))/Math.abs(speed)
  } else if (dir && (car.change != null || car.swerve)) {
    const u = progress(car, t)
    if (0 < u && u < 1) {
      const width = car.change != null ? -3.2 : car.swerve
      const k = Math.PI / ((car.change != null ? 9 : 1.6) * Math.abs(car.v))
      dx = width * k * Math.sin(2 * Math.PI * u)
      ddx = width * 2 * k * k * Math.cos(2 * Math.PI * u) * Math.min(1, u * 12, (1 - u) * 12)
    }
  }
  const scale = Math.hypot(ratio, dx)
  const heading = -dir * Math.atan2(dx, ratio) + (car.kicks ? deflection(car, t).yaw : 0)
  const curvature = (-dir * (turn + (ratio * ddx + turn * dx * dx) / (scale * scale))) / scale
  return { heading, curvature }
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

// Sample suspension loads in race time so pause, slow motion and seeking
// all give the same pose. Never pitch or roll the tyre contact plane.
export function carMotion(car, t, s, lane, p) {
  const { heading, curvature } = carDirection(car, t, p.turn, lane)
  const dir = Math.sign(car.v)
  const travel = dir * (s - car.s - car.x * p.yaw)
  let speed = car.v,
    pitch = 0
  if (car.waits || car.brake != null || car.impulses) {
    const dt = 0.12
    const before = carDistance(car, t - dt),
      earlier = carDistance(car, t - 2 * dt)
    speed = (s - before) / dt
    pitch = clamp(((dir * (2 * before - earlier - s)) / (dt * dt)) * 0.0034, -0.024, 0.032)
    for (const [start, dv] of car.impulses || []) {
      const age = t - start
      if (age >= 0 && age < 1) pitch -= dir * 0.004 * dv * Math.sin(age * 21) * Math.exp(-age * 5)
    }
  }
  const roll = clamp(curvature * speed * speed * 0.006 - (car.kicks ? deflection(car, t).yaw * 0.28 : 0), -0.06, 0.06)
  const age = t - car.brake
  const braking = (age >= 0 && age < 0.6) || !!car.waits?.some((row) => row[0] <= t && t < row[4])
  return { heading, curvature, travel, pitch: clamp(pitch, -0.04, 0.05), roll, braking }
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
      const rear = car.v > 0
      const offset = clamp((rear ? -1 : 1) * (x - lane), -0.88, 0.88)
      const power = unit(strength / 68)
      cars[e.car].push({ t, power, offset, s: s + 0.87, x: lane, side, rear })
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
    if (Math.abs(z) < 1.21) continue
    const back = z < 0
    let depth = 0,
      shift = 0
    for (const { power, offset, rear } of hits) {
      if (!!rear !== back) continue
      const r = (x - offset) / (0.46 + 0.32 * power)
      const load = power * Math.exp(-r * r * 1.47) * unit((Math.abs(z) - 1.21) / 0.98)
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
        z - Math.sign(z) * depth * (0.379 + 0.057 * fold),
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
