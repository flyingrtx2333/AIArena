// Distances, impulses, and the remount tick come from the server. Sample by
// race time even when seeking backwards or jumping straight into a pickup.
import { PUSH_STEP, RUN_STEP } from './gait.js'
import { carDistance, carLane } from './damage.js'

const { PI, cos, sin, atan2, hypot } = Math
const mix = (a, b, u) => a + (b - a) * u
const unit = (x) => Math.max(0, Math.min(1, x))
const angle = (a, b, u) => a + atan2(sin(b - a), cos(b - a)) * u
function ease(t, a, b) {
  const u = unit((t - a) / (b - a))
  return u * u * (3 - 2 * u)
}

export function trajectory(c, age) {
  const index = Math.max(0, Math.min(age * c.fps, c.frames.length - 1))
  const k = Math.min(Math.floor(index), c.frames.length - 2)
  const a = c.frames[k],
    b = c.frames[k + 1]
  const row = a.map((n, i) => mix(n, b[i], index - k))
  // q and -q represent the same orientation. Use the nearer endpoint so
  // a spinning wheel or helmet takes the short arc across 180 degrees.
  if (c.rest)
    for (const offset of [9, 16, 20, 36, 52]) {
      let dot = 0
      for (let j = offset; j < offset + 4; j++) dot += a[j] * b[j]
      if (dot < 0) for (let j = offset; j < offset + 4; j++) row[j] = mix(a[j], -b[j], index - k)
    }
  return row
}

// Approach from the accessible side, with short acceleration and braking
// ramps. If the bike is hit again, split the path at that exact instant.
function approach(target, begin, age, s, x) {
  const ds = target.s + sin(target.yaw) * target.side * 1.24 - s
  const dx = target.x + cos(target.yaw) * target.side * 1.24 - x
  const metres = hypot(ds, dx)
  const duration = Math.max(0.001, target.lift - begin)
  const u = unit((age - begin) / duration)
  const ramp = Math.min(0.27, 0.26 / duration)
  const travel =
    (u < ramp ? (u * u) / (2 * ramp) : u > 1 - ramp ? 1 - (1 - u) ** 2 / (2 * ramp) - ramp : u - ramp / 2) /
    (1 - ramp)
  const running = ease(u, 0, ramp) * (1 - ease(u, 1 - ramp, 1)) * unit(metres / 1.1)
  return { ds, dx, metres, travel, running }
}

// A second hit can send the motorcycle past a queue that is already
// stationary. Pick the passing side at the centre of each car, so the
// runner doesn't flip sides halfway down its length. Blend from the
// recorded landing, then steer back to the actual handlebar.
function passQueue(s, x, fromS, fromX, ds, dx, amount, cars, t) {
  for (const car of cars) {
    const z = carDistance(car, t)
    const lane = carLane(car, t)
    if (Math.abs(s - z) > 5 || Math.abs(x - lane) > 3) continue
    const along = fromS + ds * (dx ? unit((lane - fromX) / dx) : 0) - z
    const across = fromX + dx * (ds ? unit((z - fromS) / ds) : 0) - lane
    if (Math.abs(along) > 1.6 && Math.abs(dx) * 2 > Math.abs(ds)) {
      const side = Math.sign(along)
      const weight = 1 - ease(Math.abs(x - lane), 1.38, 3)
      s += side * Math.max(0, 2.88 - side * (s - z)) * amount * weight
    } else {
      const side = Math.sign(across) || 1
      const weight = 1 - ease(Math.abs(s - z), 2.78, 5)
      x += side * Math.max(0, 1.46 - side * (x - lane)) * amount * weight
    }
  }
  return { s, x }
}

export function wreck(c, t, queues = []) {
  const { side, contact, land, lift, mount, run, frames, fps } = c
  const age = t - contact
  const end = c.end - contact
  const stop = (frames.length - 1) / fps
  const row = trajectory(c, age)
  let [s, x, h, spin, roll, bodyS, bodyX, height] = row
  const rise = c.rise ?? stop
  const blend = ease(age, rise, run - 0.38)
  const rig = c.rest ? { row, rest: c.rest, blend } : null
  const air = unit(age / land)
  const frontal = c.cause === 'traffic' && c.strength >= 33
  const brace = ease(
    age,
    rise + (c.rest === 'back' ? 0.52 : c.rest && c.rest !== 'front' ? 0.23 : 0.07),
    run - 0.36,
  )
  const stand = ease(age, run - 0.54, run)
  const reach = ease(age, lift - 0.23, lift + 0.26)
  const pull = ease(age, lift + 0.23, mount - 0.04)
  const seated = (c.ignition?.[0] ?? c.end) - contact
  const step = c.push ? 0 : ease(age, mount, seated - 0.12)
  const sit = c.push ? 0 : ease(age, mount + 0.28, seated)
  const walking = c.push ? ease(t, c.push - 0.29, c.push) : 0
  const pastLine = c.push ? Math.max(0, t - c.cross) : 0
  const pushDistance = c.push
    ? 2.25 * (Math.max(0, Math.min(c.cross, t) - c.push) + pastLine / (1 + 0.32 * pastLine))
    : 0
  s += pushDistance
  const starter = (c.ignition || []).reduce((a, at) => {
    const u = unit((t - at) / 0.36)
    return a + sin(PI * u) * sin(PI * u * 5)
  }, 0)
  const stagger =
    (c.severity || 0) ** 2 * ease(age, run - 0.74, run - 0.27) * (1 - ease(age, run, run + 0.52))
  const yaw = (rig ? atan2(sin(spin), cos(spin)) : spin) * (1 - ease(age, lift + 0.43, mount + 0.39))
  const bank = -side * roll * (1 - pull)
  // Run along the actual separation vector. Keep a planted foot near
  // the fallen side as the frame rotates back onto its tyres.
  const [parkS, parkX, , parkedYaw, , restS, restX] = frames.at(-1)
  let fromS = restS,
    fromX = restX,
    begin = run,
    covered = 0
  let target = { s: parkS, x: parkX, yaw: parkedYaw, side, lift }
  for (const leg of c.redirects || []) {
    if (age < leg.at) {
      target = leg
      break
    }
    const prev = approach(leg, begin, leg.at, fromS, fromX)
    fromS += prev.ds * prev.travel
    fromX += prev.dx * prev.travel
    covered += prev.metres * prev.travel
    begin = leg.at
  }
  const { ds, dx, metres, travel, running: runSpeed } = approach(target, begin, age, fromS, fromX)
  const stride = ((covered + travel * metres) * PI) / RUN_STEP + (pushDistance * PI) / PUSH_STEP
  const running = runSpeed + walking / (1 + pastLine * 0.32) ** 2
  const lateral = side * (mix(1.24, 0.54, pull) + 0.24 * sin(PI * pull)) * (1 - step)
  let rs = age < run ? bodyS : age < lift ? fromS + ds * travel : s + sin(yaw) * lateral
  let rx = age < run ? bodyX : age < lift ? fromX + dx * travel : x + cos(yaw) * lateral
  if (queues.length && age > rise && step < 1) {
    const amount = ease(age, rise, rise + 0.4) * (1 - step)
    const clear = passQueue(rs, rx, fromS, fromX, ds, dx, amount, queues, t)
    rs = clear.s
    rx = clear.x
  }
  let restYaw = 0
  if (rig) {
    const [qx, qy, qz, qw] = frames.at(-1).slice(16, 20)
    // Project the head-to-hips axis into the road plane.
    restYaw = atan2(qz * qw - qx * qy, -qy * qz - qx * qw)
  }
  const heading = angle(
    angle(
      restYaw,
      atan2(-dx, ds),
      rig ? ease(age, run - 0.55, run + 0.16) : ease(age, land + 0.05, run - 0.42),
    ),
    yaw + side * (PI / 2) * (1 - step) * (1 - walking),
    ease(age, lift - 0.34, lift + 0.09),
  )
  const pitch = rig ? 0 : frontal ? -0.34 * sin(PI * unit(age / c.strikes[0])) : -0.09 * sin(PI * air)
  const phase =
    age < land
      ? 'air'
      : age < rise
        ? 'slide'
        : age < run
          ? 'rise'
          : age < lift
            ? 'run'
            : age < mount
              ? 'lift'
              : 'mount'
  const followRun =
    frontal &&
    metres > 6 &&
    age > (rig ? Math.max(0.57, land * 0.59) : land + 0.13) &&
    age < lift - 0.49 &&
    (!rig || ds < 0)
  return {
    walking,
    pastLine,
    starter,
    stagger,
    spinDistance: frames[0][0],
    ignition: c.ignition,
    age,
    rig,
    end,
    land,
    stop,
    frontal,
    followRun,
    phase: walking ? 'push' : age >= seated ? 'start' : phase,
    s,
    x,
    side,
    h: h * (1 - pull),
    yaw,
    bank,
    pitch,
    rs,
    rx,
    height: rig ? height * (1 - stand) : height,
    heading,
    air,
    brace,
    stand,
    reach,
    pull,
    step,
    sit,
    stride,
    running,
  }
}
