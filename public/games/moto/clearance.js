// Old pileups only simulated the primary car and stopped traffic. Repair
// those missing contacts on a copy of the replay, never on the score data.
import { carDirection, carDistance, carLane } from './damage.js'

const { abs, min, max, sin, cos } = Math

export function replayCourse(course, events) {
  if (!course?.handling || course.impact || !course.traffic) return course
  const traffic = course.traffic.map((car, id) => {
    const last = car.impulses?.at(-1)
    if (!last || car.v >= 0) return car
    const [t, delta] = last
    const hit = events.find((e) => e.kind === 'traffic' && e.car === id && abs(e.contact - t) < 0.001)
    if (!hit) return car
    // Only after the last recorded contact. Preserve all historical hit points.
    const offset = min(0.96, max(-0.96, hit.x - carLane(car, t)))
    const vx = -0.13 * delta * offset
    const rate = (offset * delta + 2.25 * vx) / 2.25
    return { ...car, kicks: [[t, vx, min(2, max(-2, rate))]] }
  })
  return { ...course, traffic }
}

// Road-space support spheres. Limb heights are absolute millimetres, but
// horizontal offsets are relative to the pelvis, with +z against race travel.
function supports(row, rider) {
  const points = []
  function local(i, x, y, z, radius) {
    const [a, b, c, d] = row.slice(i, i + 4)
    const k = 2 / (a * a + b * b + c * c + d * d)
    const u = (b * z - c * y) * k, v = (c * x - a * z) * k, w = (a * y - b * x) * k
    points.push([
      (rider ? row[6] + row[13] / 1000 : row[1]) + x + d * u + b * w - c * v,
      (rider ? row[14] / 1000 : row[8]) + y + d * v + c * u - a * w,
      (rider ? row[5] - row[15] / 1000 : row[0]) - z - d * w - a * v + b * u,
      radius,
    ])
  }
  if (rider) {
    local(16, 0, 0, 0, 0.225)
    local(16, 0, 0.39, 0, 0.27)
    local(16, 0, 0.745, -0.022, 0.21)
    for (const i of [24, 40])
      for (const j of [i, i + 3, i + 6, i + 9])
        points.push([row[6] + row[j] / 1000, row[j + 1] / 1000, row[5] - row[j + 2] / 1000, j === i + 9 ? 0.21 : 0.135])
  } else {
    for (const side of [-1, 1]) {
      local(9, 0, 0.328, side * 0.75, 0.34)
      local(9, side * 0.33, 1, -0.37, 0.105)
      local(9, 0, 0.55, side * 0.32, 0.32)
    }
  }
  return points
}

function separation(points, car, t) {
  const s = carDistance(car, t), x = carLane(car, t)
  const a = carDirection(car, t).heading
  const dx = abs(sin(a)), dz = abs(cos(a))
  const high = car.half > 3
  const width = 1.01 * dz + (car.half || 2.35) * dx
  let left = 0, right = 0, up = 0
  for (const [px, py, ps, r] of points) {
    const z = (s - ps) * (car.v > 0 ? -1 : 1)
    if (abs(z) > (car.half || 2.35) + r + dx) continue
    const roof = z > -2.1 - r - dx && z < 1.23 + r + dx
    const top = high ? 3.1 : roof ? (car.model ? 1.89 : 1.51) : 1.17
    if (py - r > top) continue
    left = max(left, width + r + px - x)
    right = max(right, width + r - px + x)
    if (abs(px - x) < width + r) up = max(up, top + r - py)
  }
  return up > 0 ? [left, right, up] : null
}

// Pick one escape face for a whole crossing. Per-frame nearest-face pushes
// would teleport a limb from one door to the other at the centreline.
export function clearCrossings(crash, cars) {
  if (!crash.rest || !cars?.length) return crash
  const { frames, contact, fps } = crash
  const stop = (frames.length - 1) / fps
  const nearby = cars.filter((car) => {
    const a = carDistance(car, contact), b = carDistance(car, contact + stop)
    return min(a, b) < frames[0][0] + 100 && max(a, b) > frames[0][0] - 100
  })
  const result = frames.map((row) => row.slice())
  for (const rider of [false, true]) {
    const index = rider ? 5 : 0
    for (const car of nearby) {
      const hits = []
      const apply = () => {
        if (!hits.length) return
        const cost = [0, 0, 0]
        for (const [, depth] of hits)
          for (let d = 0; d < 3; d++) cost[d] += depth[d] ** 2
        // A car may cross the rider's path while their loose bike slides
        // under the opposite door. Choose each body's side independently.
        // Prefer a slide along the door to lifting a grounded bike.
        cost[2] *= rider ? 4 : 9
        if (!rider) cost[result[hits[0][0]][1] < car.x ? 1 : 0] *= 2
        const face = cost.indexOf(min(...cost))
        const margin = Math.ceil(fps * 0.32)
        const first = max(0, hits[0][0] - margin)
        const last = min(result.length - 1, hits.at(-1)[0] + margin)
        const correction = new Float32Array(last - first + 1)
        for (const [i, depth] of hits) {
          for (let j = max(first, i - margin); j <= min(last, i + margin); j++) {
            const weight = 0.5 + 0.5 * cos(Math.PI * (j - i) / margin)
            correction[j - first] = max(correction[j - first], depth[face] * weight)
          }
        }
        for (let j = first; j <= last; j++) {
          const row = result[j]
          const amount = correction[j - first] * min(1, j / 3, (result.length - 1 - j) / 3)
          if (face < 2) row[index + 1] += face ? amount : -amount
          else {
            row[index + 2] += amount
            if (rider)
              for (const k of [14, 25, 28, 31, 34, 41, 44, 47, 50]) row[k] += amount * 1000
            else row[8] += amount
          }
        }
        hits.length = 0
      }
      for (let i = 0; i < result.length; i++) {
        const t = contact + i / fps
        const row = result[i]
        if (abs(row[index] - carDistance(car, t)) > 6 || abs(row[index + 1] - car.x) > 5) continue
        const depth = separation(supports(row, rider), car, t)
        if (!depth) continue
        if (hits.length && i - hits.at(-1)[0] > 3) apply()
        hits.push([i, depth])
      }
      apply()
    }
  }
  return { ...crash, frames: result }
}
