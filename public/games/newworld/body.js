// Game-scale mass and energy budgets. A drink and a meal first occupy stomach space.
// They only replenish the body as they are absorbed.
import { clamp, random } from './cosmos.js'
import { local, weather } from './climate.js'

export function bodyAtBirth(land, p, t, seat) {
  const r = random(land.seed ^ Math.imul(seat + 1, 0x85ebca6b))
  const mass = 52 + r() * 26,
    sleepHours = 5.5 + r() * 3
  const body = { mass, thirst: 0, water: 0, food: mass * 7, energy: mass * 31, wear: 0.62, wet: 0, heat: 0 }
  // Integrate the same resting rules over the night before waking. No invented experiences.
  const steps = Math.ceil(sleepHours * 6),
    seconds = (sleepHours * 3600) / steps
  for (let k = 0; k < steps; k++) {
    const air = local(land, p, weather(land, t - (steps - k - 0.5) * seconds))
    metabolize(body, air, seconds, 0, 0, true)
  }
  return body
}

export function metabolize(b, env, seconds, metres, climb, resting) {
  const h = seconds / 3600
  const absorbed = b.water * (1 - Math.exp(-h * 3.4))
  const digested = b.food * (1 - Math.exp(-h * 0.52))
  b.food -= digested
  b.water -= absorbed
  const work = b.mass * (0.00065 * metres + 0.0095 * Math.max(0, climb)) * (1 + 0.34 * env.wet)
  const effort = clamp(work / Math.max(0.001, seconds * 0.11))
  const evaporation = (0.38 + env.wind * 0.13 + env.beam * 0.7) * h
  b.wet = clamp(1 - (1 - b.wet) * Math.exp(-env.rain * h * 6))
  b.wet *= Math.exp(-evaporation)
  const load = env.feel - 23 - b.wet * (2 + env.wind) + effort * 6
  b.heat += (load - b.heat) * (1 - Math.exp(-h * 4))
  const burn = (resting ? 0.95 : 1.2) * b.mass * h + work + Math.max(0, -b.heat - 6) * h * 3
  b.energy = Math.max(0, b.energy + digested * 0.66 - burn)
  const lost = b.mass * 1.26 * h + Math.max(0, b.heat - 1) * 24 * h + work * 2.8
  b.thirst = Math.max(0, b.thirst + lost - absorbed - digested * 0.78)
  const discomfort = Math.max(0, Math.abs(b.heat) - 4) / 16
  b.wear = clamp(b.wear + work / (b.mass * 3) + h * (resting ? -0.085 : 0.038) + h * discomfort * 0.07)
}

export function pace(b) {
  const cost =
    0.42 * b.wear + 0.32 * clamp(b.thirst / (b.mass * 30)) + 0.35 * clamp(1 - b.energy / (b.mass * 14))
  return 1.5 * clamp(1 - cost, 0.24, 1)
}

export function sensations(b) {
  const dry = b.thirst / b.mass,
    full = (b.food + b.water) / (b.mass * 12)
  const mouth = b.water > 65 ? '嘴里还很湿润' : dry > 20 ? '口干舌燥' : dry > 9 ? '有些口渴' : '嘴里不干'
  const stomach =
    full > 0.8
      ? '胃里发胀'
      : full > 0.42
        ? '有饱胀感'
        : full < 0.13
          ? b.energy < b.mass * 20
            ? '很饿'
            : '胃里空落落的'
          : '胃里还有东西'
  const tired =
    b.wear > 0.65 || b.energy < b.mass * 7
      ? '四肢发沉'
      : b.wear > 0.35 || b.energy < b.mass * 14
        ? '有些疲惫'
        : '手脚轻快'
  const skin =
    b.heat > 6
      ? '热得冒汗'
      : b.heat > 2
        ? '身上暖和'
        : b.heat < -8
          ? '冷得发抖'
          : b.heat < -3
            ? '皮肤发凉'
            : '冷热适中'
  return [mouth, stomach, tired, skin + (b.wet > 0.4 ? '，衣服湿了' : b.wet > 0.1 ? '，衣服有点潮' : '')]
}

export function ingest(b, kind, grams) {
  const room = Math.max(0, b.mass * 12 - b.food - b.water)
  const amount = Math.min(room, grams)
  if (amount < 10) return 0
  if (kind === 'water') b.water += amount
  else b.food += amount
  return amount
}
