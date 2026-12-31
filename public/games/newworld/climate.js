// A repeatable local weather model. Time is in simulated seconds, length in metres.
// Coefficients tune this game, not a weather forecast.
import { clamp, random } from './cosmos.js'

export const DAY = 86400
const tau = 2 * Math.PI
export const day = (t) => 1 + Math.floor(t / DAY)
export function clock(t) {
  const min = Math.floor(t / 60) % 1440
  return [Math.floor(min / 60), min % 60, Math.floor(t) % 60].map((n) => String(n).padStart(2, '0')).join(':')
}

export function climate(seed, zone, latitude) {
  const rng = random(seed ^ ((zone + 1) * 7919))
  return {
    latitude: (latitude * Math.PI) / 180,
    season: rng() * tau,
    front: rng() * tau,
    wind: rng() * tau,
    dawnOffset: 0.2 + rng() * 1.8,
    // Fictional regional baselines for the three landing sites.
    mean: [22, 18, 26][zone],
    damp: [0.46, 0.57, 0.68][zone],
  }
}

function solar(c, t) {
  const season = c.season + (tau * t) / (365 * DAY)
  const declination = 0.41 * Math.sin(season)
  const angle = tau * (t / DAY - 0.5)
  const lat = c.latitude
  return {
    season,
    x: -Math.cos(declination) * Math.sin(angle),
    z: Math.sin(lat) * Math.cos(declination) * Math.cos(angle) - Math.cos(lat) * Math.sin(declination),
    y: Math.sin(lat) * Math.sin(declination) + Math.cos(lat) * Math.cos(declination) * Math.cos(angle),
  }
}
export function arrival(c) {
  const dawn = Math.acos(-Math.tan(c.latitude) * Math.tan(0.41 * Math.sin(c.season)))
  return Math.round((0.5 - dawn / tau) * DAY + c.dawnOffset * 3600)
}

function front(c, hours) {
  return clamp(
    c.damp +
      0.29 * Math.sin(hours * 0.54 + c.front) +
      0.17 * Math.sin(hours * 1.22 + c.wind) +
      0.1 * Math.sin(hours * 0.16 + c.season),
  )
}
export function weather(land, t) {
  const c = land.climate,
    h = t / 3600,
    sun = solar(c, t)
  const clouds = front(c, h)
  const rain = clamp((clouds - 0.73) / 0.27)
  const light = clamp((sun.y + 0.085) * 3.5) * (1 - 0.43 * clouds - 0.19 * rain)
  const beam = clamp(sun.y) * (1 - clouds ** 2)
  const wind = 1.6 + 1.15 * Math.cos(h * 0.93 + c.wind) + 3.3 * rain
  const bearing = c.wind + 0.92 * Math.sin(h * 0.45 + c.front)
  const temp =
    c.mean +
    19 * Math.sin(c.latitude) * Math.sin(sun.season) +
    6.8 * Math.cos(tau * (t / DAY - 0.6)) * (1 - 0.4 * clouds) -
    3.2 * rain
  // Rain history in the same weather field, with more weight on the last few hours.
  let moisture = 0
  for (let k = 0; k < 12; k++)
    moisture += clamp((front(c, h - k / 2) - 0.73) / 0.27) * 0.23 * Math.exp(-0.2 * k)
  return { t, sun, light, beam, clouds, wind, bearing, temp, rain, moisture }
}

export function shelter(land, p, w) {
  let cover = 0,
    shadow = 0
  for (const tree of land.trees) {
    const x = tree.x - p.x,
      z = tree.z - p.z
    const radius = tree.size * 1.75
    cover = Math.max(cover, clamp(1 - Math.hypot(x, z) / radius))
    if (w.sun.y <= 0) continue
    // Distance from the ray to the sun to the centre of the crown.
    const y = land.height(tree.x, tree.z) + tree.size * 3.03 - land.height(p.x, p.z) - 1
    const d = Math.max(0, x * w.sun.x + y * w.sun.y + z * w.sun.z)
    const off = Math.sqrt(Math.max(0, x * x + y * y + z * z - d * d))
    shadow = Math.max(shadow, clamp((radius - off) / (radius * 0.38)))
  }
  return { cover, shadow }
}

export function local(land, p, w) {
  const { cover, shadow } = shelter(land, p, w)
  const bank = p.z - land.shore(p.x)
  const slopeX = (land.height(p.x + 0.2, p.z) - land.height(p.x - 0.2, p.z)) / 0.4
  const slopeZ = (land.height(p.x, p.z + 0.2) - land.height(p.x, p.z - 0.2)) / 0.4
  const rain = w.rain * (1 - 0.85 * cover),
    wind = w.wind * (1 - 0.6 * cover)
  const beam = w.beam * (1 - 0.9 * shadow)
  const wet = clamp(w.moisture + rain * 0.4 + Math.exp(-Math.max(0, bank) * 0.64) - beam * 0.12)
  const air = w.temp - 1.6 * Math.exp(-Math.max(0, bank) / 4)
  const feel = air + beam * 8 - 1.45 * Math.sqrt(wind) - rain * 2
  return { shadow, cover, bank, slopeX, slopeZ, air, rain, wind, beam, wet, feel }
}

export function skyText(w) {
  const sky =
    w.rain > 0.55
      ? '大雨'
      : w.rain > 0.03
        ? '小雨'
        : w.clouds > 0.68
          ? '阴天'
          : w.clouds > 0.4
            ? '多云'
            : '晴朗'
  const time =
    w.sun.y < -0.09
      ? '夜里'
      : w.sun.y < 0.12
        ? w.sun.x > 0
          ? '天将亮'
          : '暮色渐浓'
        : w.sun.y > 0.78
          ? '日头很高'
          : w.sun.x > 0
            ? '上午'
            : '午后'
  return time + '，' + sky
}
