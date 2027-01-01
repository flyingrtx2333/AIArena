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

// A new impact changes the destination, not the runner's momentum. Integrate
// the incoming velocity into the first ramp, then solve the cruising velocity
// for the remaining distance so both feet arrive on the server's lift tick.
function approach(target, start, age) {
  const { s, x, begin, vs, vx } = start
  const ds = target.s + sin(target.yaw) * target.side * 1.24 - s
  const dx = target.x + cos(target.yaw) * target.side * 1.24 - x
  const metres = hypot(ds, dx)
  const duration = Math.max(0.001, target.lift - begin)
  const u = unit((age - begin) / duration)
  const ramp = start.redirect ? Math.min(0.32, 0.48 / duration) : Math.min(0.27, 0.26 / duration)
  const accelerating = unit(u / ramp)
  const braking = unit((1 - u) / ramp)
  const carry = (duration * ramp) / 2
  const coast = carry * accelerating * (2 - accelerating)
  const along = ds - vs * carry
  const across = dx - vx * carry
  const travel =
    (u < ramp ? (u * u) / (2 * ramp) : u > 1 - ramp ? 1 - (1 - u) ** 2 / (2 * ramp) - ramp : u - ramp / 2) /
    (1 - ramp)
  const cruiseS = along / (duration * (1 - ramp))
  const cruiseX = across / (duration * (1 - ramp))
  const running = mix(start.running, unit(metres / 1.1), ease(u, 0, ramp)) * (1 - ease(u, 1 - ramp, 1))
  const vxNow = mix(vx, cruiseX, accelerating) * braking
  const vsNow = mix(vs, cruiseS, accelerating) * braking
  const direction = atan2(-across, along)
  const turn = start.redirect ? ease(u, 0, ramp) : ease(age, start.turnAt, start.turnEnd)
  const course = angle(start.heading, direction, turn)
  // Lock the turning arc to the parked heading. Re-evaluating the shortest
  // arc while the bike rotates can make a rider reverse through 180 degrees.
  const face = target.yaw + target.side * (PI / 2)
  const align = ease(age, Math.max(begin + duration * ramp, target.lift - 0.38), target.lift + 0.24)
  const heading = angle(course, face, align)
  const moveS = vs * coast + along * travel
  const moveX = vx * coast + across * travel
  let covered = metres * travel
  if (start.redirect) {
    // Integrate speed over the curved part with Simpson's rule. A second
    // impact during this turn must inherit the actual stride rate, too.
    const speed = (u) => hypot(mix(vs, cruiseS, u), mix(vx, cruiseX, u))
    const curve = (speed(0) + 4 * speed(accelerating / 2) + speed(accelerating)) / 6
    const straight = Math.max(0, travel - ramp / (2 * (1 - ramp)))
    covered = curve * duration * ramp * accelerating + straight * hypot(along, across)
  }
  return {
    s: s + moveS,
    x: x + moveX,
    vs: vsNow,
    vx: vxNow,
    covered: start.covered + covered,
    running,
    heading,
    ds,
    dx,
    metres,
  }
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

const lifting = (age, c) => ease(age, c.lift + 0.26, c.mount - 0.04)
const pivot = (age, c) => 1 - ease(age, c.lift + 0.6, c.mount + (c.push ? 0.45 : 0.78))
const distanceToBike = (pull) => mix(1.24, 0.54, pull) + 0.1 * sin(PI * pull)

// Alternate support while lifting and turning a heavy bike. A planted boot
// uses a fixed pose on the road, transformed back into the moving pilot's
// frame. Sampling the same path for the swing foot keeps it outside the bike.
function pickupFeet(c, age, parked, yaw, lateral) {
  const start = c.lift + 0.26
  if (age < start || age >= c.mount) return null
  const steps = 2 + Math.ceil(Math.abs(parked) / 1.1)
  const phase = ((age - start) * steps) / (c.mount - start)
  const index = Math.floor(phase)
  const lead = Math.sign(parked) || 1
  const anchor = (i) => (i <= 0 ? 0 : i >= steps - 1 ? steps : i + 0.5)
  const feet = {}
  for (const d of [-1, 1]) {
    const moving = d === ((index + steps) % 2 ? lead : -lead)
    const u = phase - index
    const beat = moving ? mix(anchor(index - 1), anchor(index + 1), ease(u, 0, 1)) : anchor(index)
    const at = mix(start, c.mount, beat / steps)
    const pull = lifting(at, c)
    const angle = parked * pivot(at, c) - yaw
    const x = d * (0.15 + 0.085 * (1 - pull))
    const z = distanceToBike(pull) + d * 0.1 * (1 - pull)
    feet[d] = {
      x: x * cos(angle) + z * sin(angle),
      z: z * cos(angle) - x * sin(angle) - c.side * lateral,
      y: 0.101 + (moving ? 0.09 * sin(PI * u) ** 2 : 0),
      angle,
    }
  }
  return feet
}

// Filter the boom target only, never the bodies. A symmetric window over
// replay samples keeps the framing identical after a seek or a camera cut.
function cameraTrack(c, age, row) {
  const { frames, fps } = c
  const near = Math.min(1, age / 0.16) * (1 - ease(age, c.run - 0.34, c.run))
  const i = Math.floor(age * fps)
  const span = Math.max(2, Math.round(fps * 0.15))
  function track(k) {
    if (near <= 0 || i >= frames.length - 1) return row[k]
    let total = 0,
      weight = 0
    for (let j = Math.max(0, i - span + 1); j <= Math.min(i + span, frames.length - 1); j++) {
      const w = 1 + cos((PI * (j - age * fps)) / span)
      total += w * frames[j][k]
      weight += w
    }
    return mix(row[k], total / weight, near)
  }
  return { s: track(0), x: track(1), rs: track(5), rx: track(6), height: track(7) }
}

export function wreck(c, t, queues = []) {
  const { contact, land, lift, mount, run, frames, fps } = c
  const age = t - contact
  const end = c.end - contact
  const stop = (frames.length - 1) / fps
  const row = trajectory(c, age)
  const prev = frames[Math.max(0, Math.min(frames.length - 1, Math.floor(age * fps) - 1))]
  const next = frames[Math.min(frames.length - 1, Math.floor(age * fps) + 1)]
  const slideSpeed = Math.hypot(next[0] - prev[0], next[1] - prev[1]) * fps * 0.5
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
  const pull = lifting(age, c)
  const seated = (c.ignition?.[0] ?? c.end) - contact
  const step = c.push ? 0 : ease(age, mount, seated - 0.12)
  const sit = c.push ? 0 : ease(age, mount + 0.28, seated)
  const walking = c.push ? ease(t, contact + mount, c.push) : 0
  const pastLine = c.push ? Math.max(0, t - c.cross) : 0
  const pushSpeed = c.push && t >= c.push ? 2.25 / (1 + 0.32 * pastLine) ** 2 : 0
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
  const yaw = (rig ? atan2(sin(spin), cos(spin)) : spin) * pivot(age, c)
  // Run along the actual separation vector. Keep a planted foot near
  // the fallen side as the frame rotates back onto its tyres.
  const [parkS, parkX, , parkedYaw, , restS, restX] = frames.at(-1)
  let restYaw = 0
  if (rig) {
    const [qx, qy, qz, qw] = frames.at(-1).slice(16, 20)
    // Project the head-to-hips axis into the road plane.
    restYaw = atan2(qz * qw - qx * qy, -qy * qz - qx * qw)
  }
  let start = {
    s: restS,
    x: restX,
    vs: 0,
    vx: 0,
    begin: run,
    covered: 0,
    running: 0,
    heading: restYaw,
    turnAt: rig ? run - 0.55 : land + 0.05,
    turnEnd: rig ? run + 0.16 : run - 0.42,
  }
  let target = { s: parkS, x: parkX, yaw: parkedYaw, side: c.side, lift }
  for (const leg of c.redirects || []) {
    if (age < leg.at) {
      target = leg
      break
    }
    start = { ...approach(leg, start, leg.at), begin: leg.at, redirect: true }
  }
  const { side } = target
  const bank = -side * roll * (1 - pull)
  const route = approach(target, start, age)
  const { ds, dx, metres, covered } = route
  const stride = (covered * PI) / RUN_STEP + (pushDistance * PI) / PUSH_STEP
  const pushing = c.push ? ease(t, c.push - 0.12, c.push + 0.13) : 0
  const running = route.running + pushing / (1 + pastLine * 0.32) ** 2
  const lateral = side * distanceToBike(pull) * (1 - step)
  let rs = age < run ? bodyS : age < lift ? route.s : s + sin(yaw) * lateral
  let rx = age < run ? bodyX : age < lift ? route.x : x + cos(yaw) * lateral
  if (queues.length && age > rise && step < 1) {
    const amount = ease(age, rise, rise + 0.4) * (1 - step)
    const clear = passQueue(rs, rx, start.s, start.x, ds, dx, amount, queues, t)
    rs = clear.s
    rx = clear.x
  }
  const parked = rig ? atan2(sin(parkedYaw), cos(parkedYaw)) : parkedYaw
  // During free flight the recorded joints already use the road basis.
  // Only rotate the recovery frame once it participates in the pose.
  const facing = route.heading + (age >= lift ? yaw - parked : 0) - side * (PI / 2) * (step + walking)
  const heading = rig ? facing * ease(age, 0.18, Math.max(0.19, Math.min(0.48, rise))) : facing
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
  const followStart = rig ? Math.max(0.57, land * 0.59) : land + 0.13
  const followRun =
    frontal && metres > 6 && (!rig || ds < 0)
      ? ease(age, followStart, followStart + 0.48) * (1 - ease(age, lift - 1.03, lift - 0.49))
      : 0
  return {
    walking,
    pickupFeet: pickupFeet(c, age, parked, yaw, lateral),
    pushDistance,
    pushSpeed,
    pastLine,
    starter,
    stagger,
    view: age < run ? cameraTrack(c, age, row) : null,
    cameraSide: c.side,
    slideSpeed,
    origin: { ds: frames[0][0] - frames[0][5], dx: frames[0][1] - frames[0][6], h: frames[0][8] },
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
