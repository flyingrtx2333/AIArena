// A flat, expanding background and a periodic particle-mesh experiment.
// The mesh is in comoving cell units. Only the clock uses physical units.
export const N = 32,
  COUNT = N ** 3,
  STEPS = 112
export const YEAR = 31557600,
  REC = 1 / 1090,
  LOG = -Math.log(REC)
export const DEFAULT = { seed: 4216, matter: 0.315, gravity: 1, amplitude: 1 }
export const clamp = (x, min = 0, max = 1) => Math.min(max, Math.max(min, x))
const hubble = 67.4 / 3.08567758e19,
  radiation = 9.2e-5,
  step = LOG / STEPS
export function random(seed) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
function fractions(a, m) {
  const mass = m * a,
    total = radiation + mass + (1 - m - radiation) * a ** 4
  return { H: (hubble * Math.sqrt(total)) / (a * a), matter: mass / total, radiation: radiation / total }
}

// Integrate dt = d ln(a) / H. Avoid evaluating the singular boundary at a=0.
export class Expansion {
  constructor(matter) {
    this.matter = matter
    this.rows = []
    const count = 4096,
      delta = 48 / count
    let age = Math.exp(-96) / (2 * hubble * Math.sqrt(radiation))
    for (let i = 0; i <= count; i++) {
      const l = i * delta - 48
      this.rows.push(Math.log(age))
      age += delta / fractions(Math.exp(l + delta / 2), matter).H
    }
    // Map slider travel to logarithmic scale factor. Give structure growth more travel.
    this.anchors = [
      [0, this.logScale(1e-6)],
      [0.105, this.logScale(1)],
      [0.18, this.logScale(180)],
      [0.345, Math.log(REC)],
      [0.535, this.logScale(YEAR * 1e8)],
      [0.71, this.logScale(YEAR * 1e9)],
      [1, 0],
    ]
  }
  logScale(seconds) {
    const t = Math.log(seconds),
      a = this.rows
    let lo = 0,
      hi = a.length - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (a[mid] > t) hi = mid
      else lo = mid
    }
    return 48 * ((lo + clamp((t - a[lo]) / (a[hi] - a[lo]))) / (a.length - 1) - 1)
  }
  sample(progress) {
    const p = clamp(progress)
    const i = this.anchors.findIndex(([x], i) => i > 0 && x >= p)
    const [x, l] = this.anchors[i - 1],
      [x1, l1] = this.anchors[i]
    const logA = p === x1 ? l1 : l + ((l1 - l) * (p - x)) / (x1 - x),
      a = Math.exp(logA)
    const j = clamp((logA + 48) / 48) * (this.rows.length - 1),
      k = Math.min(Math.floor(j), this.rows.length - 2)
    const age = Math.exp(this.rows[k] + (j - k) * (this.rows[k + 1] - this.rows[k]))
    return {
      age: p === 0 ? 0 : age,
      a,
      temperature: 2.7255 / a,
      tick: clamp((logA + LOG) / step, 0, STEPS),
      ...fractions(a, this.matter),
    }
  }
}

// Periodic 3-D Poisson solver. Transform one axis at a time. Zeroing the mean
// removes the homogeneous density, already included in the Friedmann equation.
const rev = new Int32Array(N),
  sine = new Float64Array(N),
  cosine = sine.slice()
for (let i = 0; i < N; i++) {
  for (let j = 1; j < N; j *= 2) rev[i] = rev[i] * 2 + Number(!!(i & j))
  sine[i] = Math.sin((i * 2 * Math.PI) / N)
  cosine[i] = Math.cos((i * 2 * Math.PI) / N)
}
const mask = N - 1,
  NN = N * N
const index = (x, y, z) => (x & mask) + ((y & mask) + (z & mask) * N) * N
function transform(re, im, direction) {
  for (const stride of [1, N, NN]) {
    for (let group = 0; group < COUNT; group += stride * N)
      for (let base = group; base < group + stride; base++) {
        for (let j = 0; j < N; j++)
          if (rev[j] > j) {
            const a = base + j * stride,
              b = base + rev[j] * stride
            let v = re[a]
            re[a] = re[b]
            re[b] = v
            v = im[a]
            im[a] = im[b]
            im[b] = v
          }
        for (let half = 1; half < N; half *= 2) {
          const gap = half * stride
          for (let j = 0; j < half; j++) {
            const k = (j * N) / (2 * half),
              c = cosine[k],
              s = sine[k] * direction
            for (let a = base + j * stride; a < base + stride * N; a += gap * 2) {
              const b = a + gap,
                u = re[b] * c - im[b] * s,
                v = re[b] * s + im[b] * c
              re[b] = re[a] - u
              im[b] = im[a] - v
              re[a] += u
              im[a] += v
            }
          }
        }
      }
  }
}

const inverse = new Float32Array(COUNT)
for (let i = 1; i < COUNT; i++)
  inverse[i] = 1 / (COUNT * (6 - 2 * (cosine[i % N] + cosine[((i / N) | 0) % N] + cosine[(i / NN) | 0])))
const wrap = (x) => x - N * Math.floor(x / N)
const nearest = (x) => x - N * Math.round(x / N)
const field = () => new Float32Array(COUNT)
const vectors = () => new Float32Array(COUNT * 3)
const pair = (u, v, t) => u + (v - u) * t

// Cloud-in-cell assignment and its adjoint interpolation use the same weights.
function spread(pos, rho, force, acc) {
  if (!force) rho.fill(0)
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i],
      y = pos[i + 1],
      z = pos[i + 2],
      ix = x | 0,
      iy = y | 0,
      iz = z | 0
    const dx = x - ix,
      dy = y - iy,
      dz = z - iz
    let fx = 0,
      fy = 0,
      fz = 0
    for (let k = 0; k < 2; k++)
      for (let j = 0; j < 2; j++) {
        const w = (k ? dz : 1 - dz) * (j ? dy : 1 - dy)
        const a = index(ix, iy + j, iz + k),
          b = index(ix + 1, iy + j, iz + k)
        if (force) {
          for (let axis = 0; axis < 3; axis++) {
            const f = force[axis],
              v = w * pair(f[a], f[b], dx)
            if (axis === 0) fx += v
            else if (axis === 1) fy += v
            else fz += v
          }
        } else {
          rho[a] += w * (1 - dx)
          rho[b] += w * dx
        }
      }
    if (force) {
      acc[i] = fx
      acc[i + 1] = fy
      acc[i + 2] = fz
    }
  }
}
function solve(rho, real, imag, force, initial = false) {
  real.set(rho)
  imag.fill(0)
  transform(real, imag, -1)
  for (let i = 0; i < COUNT; i++) {
    // A screened initial spectrum avoids a single box-size mode dominating the run.
    const f = initial ? inverse[i] / (1 + 0.52 * inverse[i] * COUNT) : inverse[i]
    real[i] *= f
    imag[i] *= f
  }
  transform(real, imag, 1)
  for (let i = 0; i < COUNT; i++) {
    const x = i % N,
      y = ((i / N) | 0) % N,
      z = (i / NN) | 0
    force[0][i] = (real[index(x + 1, y, z)] - real[index(x - 1, y, z)]) * 0.5
    force[1][i] = (real[index(x, y + 1, z)] - real[index(x, y - 1, z)]) * 0.5
    force[2][i] = (real[index(x, y, z + 1)] - real[index(x, y, z - 1)]) * 0.5
  }
}

export class Universe {
  constructor(settings = DEFAULT, events = []) {
    this.settings = { ...settings }
    this.expansion = new Expansion(settings.matter)
    this.events = events.map((e) => ({ ...e, at: [...e.at] }))
    this.rho = field()
    this.real = field()
    this.imag = field()
    this.force = [field(), field(), field()]
    this.acc = vectors()
    this.pos = vectors()
    this.vel = vectors()
    this.primordial = field()
    this.history = new Map()
    this.init()
  }
  init() {
    const r = random(this.settings.seed)
    for (let i = 0; i < COUNT; i++) this.rho[i] = r() + r() + r() - 1.5
    solve(this.rho, this.real, this.imag, this.force, true)
    let sum = 0
    for (const v of this.force) for (const x of v) sum += x * x
    const scale = (this.settings.amplitude * 0.021) / Math.sqrt(sum / COUNT)
    for (let i = 0; i < COUNT; i++) {
      for (let d = 0; d < 3; d++) {
        const offset = this.force[d][i] * scale
        this.pos[3 * i + d] = (((i / N ** d) | 0) % N) + 0.5 + offset
        this.vel[3 * i + d] = offset
      }
    }
    this.tick = 0
    this.measure()
    for (let i = 0; i < COUNT; i++) this.primordial[i] = (this.rho[i] - 1) * 64
    this.remember()
  }
  remember() {
    this.history.set(this.tick, [this.pos.slice(), this.vel.slice()])
  }
  measure() {
    spread(this.pos, this.rho)
    let peak = 0,
      peakIndex = 0,
      sum = 0
    for (let i = 0; i < COUNT; i++) {
      if (this.rho[i] > peak) {
        peak = this.rho[i]
        peakIndex = i
      }
      sum += (this.rho[i] - 1) ** 2
    }
    this.peak = peak
    this.peakIndex = peakIndex
    this.contrast = Math.sqrt(sum / COUNT)
  }
  // A local velocity perturbation moves existing mass, with no object spawns.
  kick({ at, sign }) {
    const impulse = [0, 0, 0]
    for (let i = 0; i < this.pos.length; i += 3) {
      const x = nearest(at[0] - this.pos[i]),
        y = nearest(at[1] - this.pos[i + 1]),
        z = nearest(at[2] - this.pos[i + 2])
      const k = sign * Math.exp(-(x * x + y * y + z * z) / 12) * 2.6
      this.vel[i] += x * k
      this.vel[i + 1] += y * k
      this.vel[i + 2] += z * k
      impulse[0] += x * k
      impulse[1] += y * k
      impulse[2] += z * k
    }
    for (let i = 0; i < this.vel.length; i++) this.vel[i] -= impulse[i % 3] / COUNT
  }
  advance() {
    if (this.tick >= STEPS) return
    for (const event of this.events) if (event.tick === this.tick) this.kick(event)
    // In ln(a) time, Hubble drag is 2 + d ln(H)/d ln(a).
    const mid = fractions(REC * Math.exp((this.tick + 0.5) * step), this.settings.matter)
    const drag = Math.exp(-step * (2 - 1.5 * mid.matter - 2 * mid.radiation))
    const gravity = 1.5 * mid.matter * step * this.settings.gravity * Math.sqrt(drag)
    solve(this.rho, this.real, this.imag, this.force)
    spread(this.pos, null, this.force, this.acc)
    for (let i = 0; i < this.vel.length; i++) {
      const v = this.vel[i] * drag + this.acc[i] * gravity
      this.vel[i] = v
      this.pos[i] = wrap(this.pos[i] + step * v)
    }
    this.tick++
    this.measure()
    if (this.tick % 8 === 0) this.remember()
  }
  seek(target, budget = STEPS) {
    const goal = clamp(Math.round(target), 0, STEPS)
    let best = this.tick > goal ? -1 : this.tick
    for (const k of this.history.keys()) if (k <= goal && k > best) best = k
    if (best !== this.tick) {
      const [p, v] = this.history.get(best)
      this.pos.set(p)
      this.vel.set(v)
      this.tick = best
      this.measure()
    }
    while (this.tick < goal && budget-- > 0) this.advance()
    return this.tick === goal
  }
  setEvents(events, changedAt) {
    this.events = events
    for (const key of this.history.keys()) if (key > changedAt) this.history.delete(key)
    if (this.tick > changedAt) this.seek(changedAt)
  }
  local(x, y, z) {
    return this.rho[index(Math.round(x), Math.round(y), Math.round(z))]
  }
  peakPoint() {
    const i = this.peakIndex
    return [i % N, ((i / N) | 0) % N, (i / NN) | 0]
  }
}

// The picture, density readouts and unperturbed control use the same two time slices.
// Limit forward work per animation frame so a long seek can be interrupted.
export class Samples {
  constructor(simulation) {
    this.u = simulation
    this.first = field()
    this.from = -1
  }
  setEvents(events, changedAt) {
    this.u.setEvents(events, changedAt)
    this.from = -1
  }
  sample(tick, capture) {
    const k = Math.floor(tick)
    if (this.from !== k) {
      this.from = -1
      if (!this.u.seek(k, 4)) return false
      capture?.(0)
      this.first.set(this.u.rho)
      this.startContrast = this.u.contrast
      this.u.advance()
      capture?.(1)
      this.from = k
    }
    this.tween = tick - k
    this.contrast = pair(this.startContrast, this.u.contrast, this.tween)
    return true
  }
  value(p) {
    const key = index(...p.map(Math.round))
    return pair(this.first[key], this.u.rho[key], this.tween)
  }
  peak() {
    let peak = 0
    for (let i = 0; i < COUNT; i++) peak = Math.max(peak, pair(this.first[i], this.u.rho[i], this.tween))
    return peak
  }
}
