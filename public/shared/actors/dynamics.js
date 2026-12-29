// The units here are portrait pixels at 540 × 732, independent of device scale.
// Frequency tracks the length of a lock, damping its weight and stiffness.
// Fabric is the travel allowed at the outer sleeve, well away from the hands.
const materials = {
  //              hair Hz, damping, sleeve, cuff Hz
  openai: [2.05, 0.45, 0.82, 2.65],
  hunyuan: [1.82, 0.51, 1.15, 2.05],
  deepseek: [1.95, 0.42, 0.75, 2.85],
  claude: [2.28, 0.49, 1.04, 2.63],
  qwen: [1.94, 0.43, 1.19, 2.17],
  gemini: [2.14, 0.4, 0.51, 3.46],
  doubao: [3.72, 0.66, 0.53, 2.93],
  inkling: [3.57, 0.56, 0.72, 3.08],
  solar: [3.36, 0.61, 0.64, 2.87],
  mimo: [3.12, 0.53, 0.47, 3.23],
  kimi: [3.25, 0.54, 1.08, 2.59],
  grok: [1.93, 0.4, 0.62, 3.13],
  nvidia: [2.36, 0.43, 0.46, 3.42],
  minimax: [2.15, 0.45, 0.72, 2.92],
  mistral: [2.53, 0.45, 0.44, 3.76],
  meta: [2.65, 0.55, 0.69, 2.61],
  baichuan: [1.9, 0.47, 1.26, 2.08],
  cohere: [2.48, 0.59, 0.58, 2.77],
  yi: [3.72, 0.61, 0.57, 3.21],
  stepfun: [3.62, 0.57, 0.38, 3.84],
  zhipu: [1.93, 0.46, 0.42, 3.35],
  xiaoyu: [2.83,.47,.94,2.61],
  xiaobai: [3.74,.58,.51,3.12],
  tangli: [1.86,.41,.62,3.24],
  qingshan: [3.5,.54,.81,2.76],
  aliya: [2.47,.43,.89,2.34],
  wutong: [1.81,.59,.52,3.19],
  nanxing: [3.38,.54,.74,2.72],
  moli: [1.76,.41,1.14,2.12],
  shian: [3.62,.56,.52,3.33],
  zhixia: [2.69,.42,1.02,2.34],
  mingchuan: [3.31,.58,.85,2.43],
  yuelan: [1.93,.48,.69,2.88],
}

// A chain follows a moving attachment. Substep both the attachment and the
// masses so a fast nod doesn't deliver its full displacement in one tick.
function chain(hz, damping, count) {
  const pos = new Float64Array(count)
  const vel = new Float64Array(count)
  const omega = 2 * Math.PI * hz
  let anchor
  return (target, dt) => {
    if (anchor == null) {
      anchor = target
      pos.fill(target)
    }
    const steps = Math.ceil(dt * 120)
    const h = dt / (steps || 1)
    for (let k = 1; k <= steps; k++) {
      let parent = anchor + ((target - anchor) * k) / steps
      for (let i = 0; i < count; i++) {
        const w = omega * (1 - i * 0.09)
        vel[i] += h * w * ((parent - pos[i]) * w - 2 * damping * vel[i])
        pos[i] += h * vel[i]
        parent = pos[i]
      }
    }
    anchor = target
    return pos
  }
}

const limit = (v, bound) => bound * Math.tanh(v / bound)

export function createMotion(name) {
  const [hz, damping, drape, cuffHz] = materials[name] ?? materials.openai
  const hair = [chain(hz, damping, 3), chain(hz * 1.09, damping + 0.03, 3)]
  const pins = [chain(3.09, 0.35, 1), chain(3.57, 0.38, 1)]
  const cloth = [chain(cuffHz, 0.56, 2), chain(cuffHz * 1.07, 0.58, 2)]
  const hem = chain(cuffHz * 0.86, 0.61, 2)
  const fringe = chain(hz * 1.65, 0.54, 1)
  const smooth = {}
  let dt = 0, dropAge = 0
  return {
    name,
    // Only settle target channels. Never interpolate matrices, which shortens
    // bones, or delay the recorded jaw, blink and projectile clocks.
    advance(seconds) {
      dt = seconds
    },
    // A short-lived emotional trace belongs to this seat, just like the hair
    // springs. Sampling it more frequently must not make it accumulate faster.
    retain(key, value, tau) {
      if (value == null) return (smooth[key] = 0)
      const last = smooth[key] ?? 0
      return (smooth[key] = Math.max(value, last * Math.exp(-dt / tau)))
    },
    // Gravity acts independently of opacity. A fading drop cannot slide up.
    drop(opacity) {
      dropAge = opacity < .01 ? 0 : Math.min(1, dropAge + dt / .96)
      return dropAge * dropAge
    },
    follow(key, value, tau) {
      const last = smooth[key] ?? value
      return (smooth[key] = value + (last - value) * Math.exp(-dt / tau))
    },
    sample({ pivot, skull, shoulders, root, chest, waist }, phase, energy) {
      const roll = skull[1]
      const head = pivot[0] + 50 * skull[6] + 28 * roll
      const breeze = energy * (3.8 * Math.sin(phase * 1.73) + 2.6 * Math.sin(phase * 3.12 + 1.8))
      const swing = [],
        locks = [],
        folds = []
      for (let i = 0; i < 2; i++) {
        const side = i ? 1 : -1
        const air = breeze + 2.1 * Math.sin(phase * 2.59 + side * 1.23)
        const x = head + side * (0.21 * pivot[1] + roll * 18)
        const strand = hair[i](x + air, dt)
        // Front curls turn with the cheek first, tips trail and then settle.
        const mid = limit((strand[0] - x) * 0.54 + 39 * roll, 14)
        const tip = limit((strand[1] - x) * 0.63 + 87 * roll, 30)
        const back = limit((strand[2] - x) * 0.51 + 53 * roll + air, 29)
        swing[i] = limit((pins[i](x + air * 0.55, dt)[0] - x) / 94 + roll * 0.8, 0.212)
        swing[i + 2] = tip / 164
        locks[i] = mid
        locks[i + 2] = back
        const y = root[1] + side * 136 * chest[1] - shoulders[i]
        const fabric = cloth[i](y + air * 0.36, dt)
        folds[i] = drape * limit((fabric[0] - y) * 0.47, 8)
        folds[i + 2] = drape * limit((fabric[1] - y) * 0.58, 12)
      }
      const x = root[0] * 0.46 + 0.28 * (waist[1] - 360)
      const bias = hem(x + breeze, dt)
      const bangs = limit((fringe(head + breeze * 0.53, dt)[0] - head) * 0.39 + 13 * roll, 5)
      return {
        swing,
        locks,
        folds,
        fabric: [drape * limit(bias[0] - x, 8), drape * limit(bias[1] - x, 14), bangs, breeze],
      }
    },
  }
}
