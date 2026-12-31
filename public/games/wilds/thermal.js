// One simulation step is a fraction of a day. Fuel and wetness are in
// relative units. The same heat field dries loose wood and reaches skin.
import { clamp } from './world.js'
import { grid, Z } from './perception.js'
import { canSee, sheltered } from './island.js'

export function warmth(w, at) {
  let heat = 0
  for (const f of w.eco.fires) {
    const d2 = (f.at[0] - at[0]) ** 2 + (f.at[1] - at[1]) ** 2
    if (f.life > 0 && d2 < 64 && canSee(w, at, f.at)) heat += (16 * Math.min(1, f.life)) / (1 + d2 * 0.5)
  }
  return Math.round(heat)
}

export function thermalStep(w, actors, weather) {
  const e = w.eco
  const flooded = ([x, z]) => w.base(x, z + Z) <= e.water
  const rain = (at) => (sheltered(w, at, w.base(at[0], at[1] + Z)) ? 0 : weather.rain)
  for (const f of e.fires) {
    if (flooded(f.at)) f.life = 0
    else f.life -= 1 + 6 * rain(f.at) ** 2 + weather.wind * 0.03
  }
  // Take a simultaneous sample before igniting anything new. Wood burnt
  // here actually leaves the pile and cannot subsequently be picked up.
  const piles = e.drops.filter((o) => o.left && ['木', '原木'].includes(o.mat))
  const burning = []
  for (const o of piles) {
    const heat = warmth(w, o.at)
    const wet = (o.moisture ?? 0) + rain(o.at) - Math.max(0, weather.temp) / 120 - heat / 30
    o.moisture = flooded(o.at) ? 1 : clamp(wet, 0, 1)
    o.temperature = (o.temperature ?? weather.temp) * 0.45 + (weather.temp + heat * 20) * 0.55
    if (o.moisture === 0 && o.temperature >= 165) burning.push(o)
  }
  for (const o of burning) {
    o.left--
    e.burnt++
    const same = e.fires.find((f) => f.life > 0 && f.at[0] === o.at[0] && f.at[1] === o.at[1])
    if (same) same.life += 5
    else e.fires.push({ at: [...o.at], life: 5 })
  }
  for (const p of actors) {
    const heat = warmth(w, grid(p))
    p.wet = Math.max(0, p.wet - Math.round(heat / 6))
    const cold = (Math.max(0, 12 - weather.temp - heat) * p.wet) / 24
    const exertion = p.trail.length - (p.lastStep || 1)
    p.satiety = clamp(
      p.satiety + (p.job.nourished || 0) * 25 - 3 - Math.max(0, exertion) * 0.4 - cold,
      0,
      100,
    )
    if (p.satiety < 20) p.stamina = Math.min(p.stamina, 2 + Math.floor(p.satiety / 5))
  }
}
