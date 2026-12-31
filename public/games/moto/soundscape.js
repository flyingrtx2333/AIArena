import { carDistance, carLane } from './damage.js'

const { abs, sin, cos, min, max, hypot, PI, floor } = Math
const unit = (x) => min(1, max(0, x))
const impactSounds = {
  traffic: 'crash',
  pileup: 'crash',
  rail: 'rail',
  barrier: 'rail',
  kick: 'kick',
  block: 'block',
  fall: 'bump',
  land: 'land',
  bump: 'bump',
}
const weapon = { bat: 'bat', chain: 'chain', ram: 'bump', jab: 'kick', counter: 'kick', grab: 'land' }
export const gearAt = (v) => max(1, min(6, floor(v / 11) + 1))

// Exhaust bank synthesized at 4,800 rpm. Use the same ratios as the HUD and
// let sixth gear run to the full speed of the bike, without a phantom 7th.
export function revs(speed, bike) {
  const gear = gearAt(speed)
  const base = [1250, 5150, 5950, 6480, 6910, 7450][gear - 1]
  const rpm = base + (10100 - base) * unit((speed - 11 * (gear - 1)) / (gear === 6 ? 24 : 11))
  return (rpm / 4800) * (bike === 'power' ? 0.805 : bike === 'light' ? 1.094 : 1)
}

// Metres in the local road frame. The radial component changes sign as a
// vehicle passes the listener, including oncoming traffic and the fixed phone.
export function relative(ds, dx, speed, listener, facing = 1) {
  const distance = hypot(ds, dx, 1.8)
  const ray = ds / distance
  return { pan: (facing * dx) / distance, shift: (343 + listener * ray) / (343 + speed * ray), distance }
}

function ambience(mix, course, s, x, t, v, phone, previous, drafting, facing, cover) {
  const { world, phase = 0, length } = course
  const u = phase + t * 0.108
  const strength = 0.55 + 0.35 * sin(u) + 0.1 * cos(u * 2)
  const level = 0.82 + 0.52 * strength
  const stereo = (id, name, volume, rate, cutoff = 14500) => {
    // Separate playheads keep wind and precipitation wide, even in headphones.
    for (const d of [-1, 1])
      mix.loop(id + d, name, 'ambient', volume * 0.72, rate * (1 + d * 0.023), d * 0.76, cutoff)
  }
  const wind = level * (0.038 + v * 0.0038) * (drafting ? 0.61 : 1) * (1 - 0.35 * cover)
  stereo('rush', 'wind', wind, 0.72 + v * 0.005, 1150 + v * 49)
  if (world === 'pass' || world === 'city') {
    stereo('storm', 'rain', 0.126 * level * (1 - 0.71 * cover), 1, world === 'city' ? 7800 : 10400)
    if (v > 6) stereo('wake', 'rain', 0.127 * unit(v / 47), 1.35, 6800)
    if (world === 'city') mix.loop('town', 'city', 'ambient', 0.135, 1, -0.32)
    // Flash timing matches world.js. Delay the report for a distant strike.
    const thunder = (time) => floor(((time - 0.76) * 0.89 + phase - PI / 2) / (2 * PI))
    if (world === 'pass' && previous != null && thunder(t) > thunder(previous))
      mix.shot('thunder', 0.72, -0.31, 1, 'ambient')
  } else if (world === 'coast') {
    stereo('sea', 'surf', 0.148 + 0.062 * sin(t * 1.05), 0.89)
    // Wind rhythm across the cable stays and the two faces of each pylon.
    const delta = s - 95 - 250 * Math.round((s - 95) / 250)
    if (abs(delta) < 67)
      mix.loop(
        'stays',
        'snow',
        'ambient',
        (0.12 + 0.068 * cos((delta * 2 * PI) / 7)) * unit(v / 58),
        1.18,
        0.4 * sin(delta * 0.13),
      )
  } else if (world === 'snow') {
    stereo('snow', 'snow', 0.126 * level, 0.78 + 0.12 * strength, 2750)
  } else {
    if (world === 'dunes') {
      const gust = 0.5 + 0.5 * sin(u * 2.25)
      mix.loop('dune', 'wind', 'ambient', 0.17 + 0.14 * gust, 1.45, cos(u * 2.25), 2100)
    }
    const forest = world === 'forest'
    stereo('verge', forest ? 'surf' : 'grit', forest ? 0.086 : 0.069 * level, 0.72, forest ? 4200 : 6700)
    if (forest && previous != null && floor(t / 6.8) > floor(previous / 6.8))
      mix.shot('birds', 0.21 * (1 - 0.75 * unit(v / 64)), sin(t), 0.93 + 0.15 * cos(t), 'ambient')
  }
  // Same alternating spectator groups as roadside.js.
  const group = Math.round((s - 182) / 437),
    at = 182 + group * 437,
    side = group % 2 ? 1 : -1
  if (phone) mix.loop('crowd', 'fans', 'ambient', 0.2, 0.97, -0.38)
  else if (group >= 0 && at < length - 86 && abs(at - s) < 53) {
    const p = relative(at - s, 8.28 * side - x, 0, v, facing)
    mix.loop('crowd', 'fans', 'ambient', 0.48 / (1 + p.distance ** 2 / 156), p.shift, p.pan)
  }
}

function passing(mix, frame, riders, seat, t, s, x, speed, facing, slow) {
  const { course, seats, series } = frame
  let pressure = 0
  for (const [i, r] of riders.entries()) {
    if (i === seat || r.wreck || r[5] & 16 || abs(r[0] - s) > 35 || r[2] < 2 || r[0] >= course.length)
      continue
    const p = relative(r[0] - s, r[1] - x, r[2], speed, facing)
    const bike = series?.bikes?.[seats[i]] || 'sport'
    const near = 1 / (1 + (p.distance / 6) ** 2)
    pressure = max(near, pressure)
    mix.loop(
      'rival' + i,
      bike,
      'engine',
      near * 0.167,
      revs(r[2], bike) * p.shift * slow * (0.97 + 0.009 * i),
      p.pan,
      950 + near * 2300,
    )
  }
  for (const [i, car] of (course.traffic || []).entries()) {
    const z = carDistance(car, t)
    if (abs(z - s) > 46) continue
    const velocity = max(-90, min(90, (carDistance(car, t + 0.03) - z) / 0.03))
    const p = relative(z - s, carLane(car, t) - x, velocity, speed, facing)
    const near = 1 / (1 + (p.distance / 9) ** 2)
    const wake = unit(abs(velocity - speed) / 64)
    mix.loop(
      'tyres' + i,
      'rubber',
      'ambient',
      near * (0.09 + 0.49 * wake),
      p.shift * slow,
      p.pan,
      1650 + near * 5700,
    )
    mix.loop(
      'car' + i,
      'power',
      'engine',
      near * 0.245,
      (0.32 + abs(velocity) * 0.014) * p.shift * slow,
      p.pan,
      720 + near * 730,
    )
  }
  return pressure
}

// The visual effects list already removes duplicate contacts. Keep the strongest
// local hit and the two closest audible impacts, even on a crowded grid.
function contacts(mix, rider, riders, seat, previous, t, s, x, facing, close, phone, aerial, timeScale) {
  let local
  const nearby = []
  for (const hit of rider.impacts || []) {
    if (hit.t <= previous || hit.t > t || hit.kind === 'scrape') continue
    const sample = (hit.kind === 'kick' && weapon[hit.move]) || impactSounds[hit.kind] || 'bump'
    const pitch = (0.93 + 0.07 * sin(hit.t * 41)) * timeScale
    const level = min(0.88, 0.38 + 0.34 * hit.power) * (sample === 'crash' ? 0.8 : 1)
    if (hit.from === seat || hit.to === seat) {
      const pan = (hit.side || 0) * (hit.to === seat ? -0.4 : 0.4) * facing
      if (!local || local.power < hit.power)
        local = { power: hit.power, args: [sample, level * close, pan, pitch] }
      continue
    }
    const other = riders[hit.to] || riders[hit.from]
    if (!other) continue
    let ds = other[0] - s,
      dx = other[1] - x
    if (!phone && hit.point && rider.point) {
      const { pos, yaw } = rider.point
      const a = hit.point.x - pos.x,
        b = hit.point.z - pos.z
      ds = a * sin(yaw) - b * cos(yaw)
      dx = a * cos(yaw) + b * sin(yaw)
    }
    const { distance, pan } = relative(ds, dx, 0, 0, facing)
    if (distance > 28) continue
    const gain = (level * (aerial ? 0.25 : 0.58)) / (1 + (distance / 8) ** 2)
    nearby.push([sample, gain, pan, pitch])
  }
  if (local) mix.shot(...local.args)
  nearby.sort((a, b) => b[1] - a[1])
  for (const args of nearby.slice(0, 2)) mix.shot(...args)
  return !!local
}

function buildCues(frame, events, life) {
  const cues = [...life.sounds]
  for (const event of events) {
    const i = frame.seats.indexOf(event.seat)
    if (event.kind === 'attack')
      cues.push({ i, t: event.t - frame.dt - 0.092, kind: 'air', side: event.side })
    if (event.kind === 'pit') cues.push({ i, t: event.t, kind: 'shift' })
    if (event.kind === 'finish') cues.push({ i, t: event.time ?? event.t, kind: 'fans' })
  }
  return cues.sort((a, b) => a.t - b.t)
}

export function soundscape(mix, frame, events, life) {
  const { course, series, seats } = frame
  const cues = buildCues(frame, events, life)
  const track = ['city', 'pass', 'snow'].includes(course.world) ? 'midnight' : 'redline'
  const room =
    { city: 0.22, pass: 0.19, forest: 0.074, snow: 0.17, dunes: 0.034, coast: 0.054 }[course.world] ?? 0.17
  let cueIndex = 0,
    last,
    duck = -1,
    gearTime = -1
  function pause() {
    last = null
    mix.stop()
  }
  function draw({ t, rider, riders, seat, phone, after, outro, aerial, front, slow, seek, driver }) {
    const [distance, lane, velocity, , , flags] = rider
    const w = rider.wreck
    const stopped = !!(flags & 16) || !!w || (distance >= course.length && !after)
    const speed = stopped || after ? 0 : max(0, velocity)
    const s = phone?.s ?? (w?.followRun ? w.rs : distance)
    const x = phone?.x ?? (w?.followRun ? w.rx : lane)
    const listener = phone ? 0 : speed
    const gear = gearAt(speed)
    const boost = !!(flags & 2) && !stopped && !after
    const timeScale = slow ? 0.76 : 1
    const cut = !last || seek || t < last.t || t - last.t > 0.7 || last.driver !== driver
    const previous = cut ? null : last.t
    const same = !cut && last.seat === seat
    if (cut) {
      cueIndex = 0
      while (cueIndex < cues.length && cues[cueIndex].t <= t) cueIndex++
      duck = -1
      gearTime = -1
    }
    // The lit city flyovers start at 142 m and repeat every 348 m.
    const span = abs(s - 158 - 348 * Math.round((s - 158) / 348))
    const cover = course.world === 'city' ? unit((25 - span) / 10) : 0
    mix.begin(t, cut, phone, aerial, room + 0.19 * cover)
    const focus = phone ? relative(distance - s, lane - x, speed, 0) : { shift: 1, pan: 0, distance: 0 }
    const close = aerial ? 0.4 : phone ? min(0.72, 6 / focus.distance) : 1
    const load = same && t > previous ? unit(0.56 + ((speed - last.speed) / (t - previous)) * 0.044) : 0.56
    const bike = series?.bikes?.[seats[seat]] || 'sport'
    const facing = front ? -1 : 1
    const pressure = after ? 0 : passing(mix, frame, riders, seat, t, s, x, listener, facing, timeScale)
    ambience(mix, course, s, x, t, listener, phone, previous, flags & 1, facing, cover)
    if (same && t > previous) {
      if (gear !== last.gear && t - gearTime > 0.19 && !stopped && !last.stopped && !after) {
        gearTime = t
        mix.shot('shift', 0.27 * close, 0, gear > last.gear ? 1 : 0.79, 'engine')
      }
      if (boost && !last.boost) mix.shot('boost', 0.38 * close, 0, timeScale, 'engine')
      if (w?.running > 0.14 && floor(w.stride / PI) !== last.stride)
        mix.shot('boot', 0.35, sin(w.stride) * 0.23, 0.88 + 0.12 * cos(w.stride))
      if (w?.phase === 'lift' && last.phase !== 'lift') mix.shot('shift', 0.37, w.side * 0.34, 0.68)
      if (driver && rider.hit > last.hit) {
        mix.shot(rider.impact || 'bump', 0.83, -Math.sign(rider.steer) * 0.5)
        duck = t + 0.37
      }
    }
    if (!driver && previous != null && t > previous) {
      // One-shot cursor is advanced even on a silent seek. A director cut can
      // follow a different rider without repeating their earlier contact.
      while (cueIndex < cues.length && cues[cueIndex].t <= t) {
        const cue = cues[cueIndex++]
        if (cue.i !== seat) continue
        const pan = cue.kind === 'horn' ? -0.54 : (cue.side || 0) * 0.52
        mix.shot(
          cue.kind,
          ({ air: 0.22, horn: 0.265, spray: 0.51, fans: 0.53 }[cue.kind] ?? 0.38) * close,
          pan,
          timeScale,
        )
      }
      if (phone && previous < phone.t + 0.13 && t >= phone.t + 0.13)
        mix.shot('fans', 0.67, 0.45, 1.21, 'ambient')
      if (contacts(mix, rider, riders, seat, previous, t, s, x, facing, close, phone, aerial, timeScale))
        duck = t + 0.38
    }
    if (!stopped && !(after && after.age > 2)) {
      const rpm = revs(speed, bike) * focus.shift * timeScale * (boost ? 1.035 : 1)
      const dip = t - gearTime < 0.086 ? 0.6 : 1
      mix.loop(
        'engine',
        bike,
        'engine',
        (0.33 + 0.17 * load + (boost ? 0.085 : 0)) * dip * close,
        rpm,
        focus.pan,
        1750 + load * 3550 + speed * 33,
      )
      mix.loop(
        'road',
        'rubber',
        'engine',
        0.188 * unit(speed / 44) * close,
        (0.5 + speed * 0.012) * timeScale,
        focus.pan,
        course.world === 'snow' ? 1200 : 4400,
      )
      if (boost) mix.loop('intake', 'wind', 'engine', 0.29 * close, 1.62, focus.pan)
      if (flags & 8 && speed > 2)
        mix.loop('skid', 'skid', 'fx', 0.246 * close, 0.82 + speed * 0.004, focus.pan)
      if (abs(lane) > 5.68)
        mix.loop(
          'shoulder',
          'grit',
          'fx',
          0.31 * unit(speed / 25),
          0.77 + speed * 0.006,
          Math.sign(lane) * 0.64,
        )
    }
    const sliding = w && w.h < 0.067 && w.age < w.stop && abs(w.bank) > 0.85
    if (sliding || rider.scraping)
      mix.loop(
        'slide',
        'steel',
        'fx',
        sliding ? 0.51 * (1 - w.age / w.stop) : 0.31,
        timeScale,
        w?.side * 0.43 || 0,
      )
    const finale = unit((distance / course.length - 0.82) * 7)
    const intensity = max(finale, pressure * 0.85, boost ? 0.84 : 0)
    const score = (phone ? 0.16 : w ? 0.62 : after ? 0.88 : 1) * (t < duck ? 0.61 : 1)
    const celebration = outro != null && outro < 10
    if (celebration) {
      mix.loop('stands', 'fans', 'ambient', (0.24 + 0.16 * cos(outro * 2.7)) * unit(10 - outro), 1.08, 0.27)
    }
    if (celebration && mix.has('podium')) {
      mix.loop('podium', 'podium', 'music', 0.44 * unit((10 - outro) * 2), 1, 0, 15000, outro)
    } else {
      mix.loop('backing', track, 'music', score * 0.405)
      mix.loop('lead', 'overdrive', 'music', score * intensity * 0.248)
    }
    mix.end()
    last = {
      t,
      seat,
      speed,
      stopped,
      driver,
      gear,
      boost,
      hit: rider.hit,
      phase: w?.phase,
      stride: w ? floor(w.stride / PI) : 0,
    }
  }
  return { draw, pause, track, world: course.world }
}
