// A coarse sub-grid model. Densities and locations come from the actual particle mesh.
// Mass is measured in mean cell masses, ages in billions of years.
import { Universe, N, STEPS, YEAR, clamp } from './cosmos.js'

const distance = (a, b) =>
  Math.hypot(
    ...a.map((x, i) => {
      const d = x - b[i]
      return d - N * Math.round(d / N)
    }),
  )

function peaks(u) {
  const rows = []
  for (let i = 0; i < u.rho.length; i++) {
    const density = u.rho[i]
    if (density < 4) continue
    const x = i % N,
      y = Math.floor(i / N) % N,
      z = Math.floor(i / (N * N))
    let mass = 0,
      highest = true
    for (let dz = -1; dz <= 1; dz++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const v = u.local(x + dx, y + dy, z + dz)
          if (v > density) highest = false
          mass += v
        }
    if (highest && mass > 36) rows.push({ i, at: [x, y, z], density, mass: mass - 27 })
  }
  return rows.sort((a, b) => b.mass - a.mass)
}

function epoch(clock, tick) {
  let left = 0.345,
    right = 1
  for (let i = 0; i < 28; i++) {
    const mid = (left + right) / 2
    if (clock.sample(mid).tick < tick) left = mid
    else right = mid
  }
  const p = tick === STEPS ? 1 : right
  return { p, age: clock.sample(p).age / (1e9 * YEAR) }
}

function track(history, peak, seed) {
  let last = peak
  const frames = []
  for (let j = history.length - 1; j >= 0; j--) {
    const { age, p, rows } = history[j]
    let best = null,
      score = 0
    for (const candidate of rows) {
      const d = distance(candidate.at, last.at)
      if (d > 2.5) continue
      const weight = candidate.mass / (1 + d * d)
      if (weight > score) {
        score = weight
        best = candidate
      }
    }
    if (!best) break
    frames.unshift({ ...best, p, age })
    last = best
  }
  if (frames.length < 5) return null
  let gas = 0,
    stars = 0,
    metals = 0,
    prior = frames[0].age
  for (const f of frames) {
    const dt = f.age - prior
    // Add newly captured matter. Recycle a portion of newly made stars into enriched gas.
    gas += Math.max(0, f.mass - stars - gas)
    const formed = gas * (1 - Math.exp(-0.22 * dt * clamp(Math.sqrt(f.density / 12), 0.25, 1.6)))
    const locked = formed * 0.73
    metals = metals * (1 - locked / gas) + 0.018 * locked
    gas -= locked
    stars += locked
    Object.assign(f, {
      gas,
      stars,
      richness: metals / gas,
      settled: 1 - Math.exp(-(f.age - frames[0].age) * 1.8),
    })
    prior = f.age
  }
  // Earth and the solar system are reference scenes, not predictions by the grid.
  const solar = frames.findIndex((f) => f.age >= 9.2 && f.richness >= 0.003 && f.stars > 20)
  const earth = solar >= 0 && frames.at(-1).age >= frames[solar].age + 0.1
  return { seed: (Math.imul(peak.i + 1, 2654435761) ^ seed) >>> 0, frames, solar, earth, peak }
}

// Follow the densest surviving local maxima backwards, including across box seams.
// Batch the replay so loading the next scale does not block input.
export function* form(settings, events) {
  if (settings.gravity === 0) return []
  const sim = new Universe(settings, events)
  const history = []
  for (let k = 1; k <= STEPS; k++) {
    sim.advance()
    if (k >= 54) history.push({ ...epoch(sim.expansion, k), rows: peaks(sim) })
    if (k % 4 === 0) yield k / STEPS
  }
  const hosts = []
  for (const candidate of history.at(-1).rows) {
    if (hosts.some((h) => distance(h.peak.at, candidate.at) < 6)) continue
    const host = track(history, candidate, settings.seed)
    if (host) hosts.push(host)
    if (hosts.length === 3) break
  }
  return hosts
}

export function interpolate(host, position) {
  const ix = clamp(position, 0, host.frames.length - 1),
    j = Math.floor(ix)
  const f = host.frames[j],
    g = host.frames[Math.ceil(ix)]
  const v = {}
  for (const k of ['p', 'age', 'density', 'mass', 'gas', 'stars', 'richness', 'settled'])
    v[k] = f[k] + (g[k] - f[k]) * (ix - j)
  return v
}
