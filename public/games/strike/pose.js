import { moves } from './moves.js'
import { clamp } from './engine.js'

export function ease(t) {
  t = clamp(t, 0, 1)
  return t * t * (3 - 2 * t)
}
const mix = (a, b, k) => a + (b - a) * k
// Joint targets are relative to the hip, except planted feet in floor space.
// The shoulder, hip, hand and ankle follow separate wind-up / impact / recovery arcs.
export function pose(p, time, won) {
  const { act, t } = p,
    m = moves[act],
    beat = Math.sin(time * 5 + p.i * 2)
  const s = {
    x: 0,
    h: 111 + beat * 1.6,
    tilt: 0.1,
    look: 0,
    spin: 0,
    arm: [31, -60, 60, -57],
    feet: [-59, -15, 48, -15],
    ankle: [0.1, 0],
    depth: 1,
  }
  function blend(k, values) {
    for (const [key, value] of Object.entries(values)) {
      if (Array.isArray(value)) s[key] = s[key].map((base, i) => mix(base, value[i], k))
      else s[key] = mix(s[key], value, k)
    }
  }
  // Scale distance travelled to one full two-step stride.
  const phase = p.walk * (act === 'run' ? 0.4 : 0.68)
  const gait = Math.sin(phase),
    striding = act === 'run'
  // Weight shifts over the lead foot while the back heel pushes off.
  s.x = 2 * Math.sin(time * 4.5 + p.i)
  s.tilt += beat * 0.019
  if (p.char.style === 'fang') {
    s.arm = [26, -51, 63, -39]
    s.h -= 7
    s.feet = [-53, -8, 58, -8]
  }
  if (p.char.style === 'veil') {
    s.arm = [23, -43, 62, -65]
    s.tilt = -0.06
  }
  if (p.char.style === 'arc') {
    s.arm = [27, -48, 55, -62]
    s.tilt = 0.14
    s.feet = [-55, -16, 62, -16]
  }
  if (p.char.style === 'frost') {
    s.arm = [28, -63, 68, -44]
    s.tilt = 0.04
    s.h -= 3
  }
  if (p.char.style === 'nova') {
    s.arm = [27, -59, 61, -49]
    s.tilt += -0.06
  }
  s.arm[1] += beat * 4
  s.arm[3] -= beat * 5
  if (striding || act === 'walk' || act === 'back') {
    const stride = striding ? 55 : 32
    s.feet = [
      -16 + gait * stride,
      -8 - Math.max(0, Math.cos(phase)) * (striding ? 45 : 18),
      16 - gait * stride,
      -8 - Math.max(0, -Math.cos(phase)) * (striding ? 45 : 18),
    ]
    s.h = 111 - 11 * Math.abs(gait)
    s.tilt = striding ? 0.44 : act === 'back' ? -0.1 : 0.16
    if (striding) {
      s.arm = [24 - 54 * gait, -29 + 29 * gait, 39 + 45 * gait, -28 - 34 * gait]
      s.ankle = [0.18 + 0.58 * Math.max(0, Math.cos(phase)), 0.16 + 0.58 * Math.max(0, -Math.cos(phase))]
    }
  }
  if (act === 'idle') {
    s.h += Math.sin(5 * time + p.i) * 1.6
    s.x += s.tilt * 7 + Math.sin(5 * time + p.i) * 2
    s.look = -s.tilt * 0.29
  }
  if (act === 'backstep') blend(1, { tilt: -0.42, feet: [-55, -20, 42, -9], arm: [17, -55, 70, -27] })
  if (act === 'crouch' || act === 'land' || m?.crouch || (act === 'block' && p.low))
    blend(1, { h: 59, tilt: 0.32, arm: [41, -53, 69, -48], feet: [-63, -20, 49, -16], ankle: [0.4, 0] })
  if (p.y > 0)
    blend(1, { h: 104, tilt: 0.18, arm: [-48, -16, 62, -57], feet: [-61, -42, 32, -57], ankle: [0.72, 0.51] })
  if (act === 'block' || m?.counter) blend(1, { tilt: -0.16, arm: [32, -73, 49, -71], look: 0.17 })
  if (act === 'boost') blend(1, { h: 92, tilt: -0.23, arm: [-57, -12, 67, -12] })
  if (act === 'hit' || act === 'broken') {
    const stun = act === 'broken' ? 1 : 1 - ease(t / Math.max(1, p.until))
    blend(stun, { tilt: act === 'broken' ? 0.84 : -0.57, h: 82, look: -0.48, arm: [-74, -19, 38, -12] })
  }
  if (act === 'roll')
    blend(1, {
      h: 73 + 34 * Math.sin((t * Math.PI) / 30) ** 2,
      tilt: 0.92,
      look: 0.56,
      spin: (p.reverse ? -1 : 1) * Math.PI * 2 * ease(t / 30),
      arm: [58, 0, 45, -15],
      feet: [-16, -40, 24, -38],
      ankle: [0.87, 0.73],
    })
  if (act === 'tumble' || act === 'down') {
    const k = act === 'down' ? 1 : ease((t + 2) / 14)
    blend(k, {
      spin: -1.48,
      h: 23,
      tilt: 0.05,
      look: -0.15,
      arm: [-14, 4, 19, -2],
      feet: [-4, 87, 8, 79],
      ankle: [0.22, -0.14],
    })
  }
  if (p.grab) {
    const k = t / 15
    blend(1, {
      spin: k * 4.8,
      h: 82 - k * k * 54,
      tilt: 0.19,
      feet: [-33, 9, 24, 27],
      arm: [-59, -21, 54, -36],
    })
  }
  if (m?.rank) {
    const hits = m.hits,
      first = m.start,
      end = hits.at(-1).to
    const wind = (1 - ease((t - first + 3) / 4)) * ease((t + 1) / Math.max(2, first - 3))
    const k = ease((t - first + 4) / 4) * (1 - ease((t - end) / Math.max(4, (m.total - end) * 0.78)))
    const idx = Math.max(
      0,
      hits.findLastIndex((h) => t >= h.from - 2),
    )
    const hit = hits[idx]
    const punch = hits.length > 1 ? 1 - 0.62 * Math.sin(Math.PI * clamp((t - hit.from) / 5, 0, 1)) ** 2 : 1
    const recoil = hit.range > 125 ? 0.35 : 0.22
    blend(wind, { tilt: -recoil, h: s.h - 10, arm: [-32, -9, 38, -59] })
    const stance = { tilt: 0.38, h: 95, feet: [-72, -19, 63, -16], ankle: [0.29, 0] }
    const front = { arm: [40, -54, 110, -59] }
    const back = { arm: [115, -45, 61, -48] }
    if (m.air) {
      delete stance.h
      delete stance.feet
    }
    switch (m.pose) {
      case 'jab':
        blend(k, { ...stance, ...front, tilt: 0.3 })
        break
      case 'cross':
      case 'rush':
      case 'elbow':
      case 'heavy':
      case 'blast':
        blend(k, { ...stance, tilt: m.pose === 'elbow' ? 0.35 : 0.44, x: 14 })
        blend(k * punch, idx % 2 ? front : back)
        break
      case 'backfist':
        blend(wind, { arm: [29, -68, -83, -37], tilt: -0.32 })
        blend(k, { ...stance, tilt: 0.45, arm: [111 * punch, -62, -85, -17], depth: -0.42 })
        break
      case 'shoulder':
        blend(k, {
          ...stance,
          h: 77,
          x: 27,
          tilt: 0.64 * punch,
          arm: [52, -45, -75, -25],
          feet: [-42, -16, 82, -8],
        })
        break
      case 'heel':
        blend(wind, { tilt: -0.45, feet: [-7, -8, 53, -201], ankle: [0.05, -1.23] })
        blend(k, {
          h: 110,
          tilt: -0.37,
          feet: [-5, -8, 127, -113],
          ankle: [0, -0.74],
          arm: [-71, -9, 42, -63],
        })
        break
      case 'wheel': {
        const angle = ((t - first) * Math.PI * 2) / (hits[1]?.from - first || 10)
        blend(k, {
          h: 105,
          tilt: -0.49 * Math.cos(angle),
          depth: Math.cos(angle),
          arm: [-81, -35, 35, -71],
          feet: [-19, -10, 137 * Math.cos(angle), -127 + 39 * Math.sin(angle)],
          ankle: [0.03, -0.25],
        })
        break
      }
      case 'hammer':
        blend(wind, { arm: [-26, -133, 9, -119] })
        blend(k, { ...stance, tilt: 0.64, arm: [95, -30, 82, -20] })
        break
      case 'lowKick':
        blend(k, {
          h: 56,
          x: 9,
          tilt: -0.23,
          feet: [-64, -20, 123, -29],
          arm: [-46, -10, 42, -52],
          ankle: [0.35, -0.55],
        })
        break
      case 'lowJab':
        blend(k, { h: 49, tilt: 0.48, arm: [46, -62, 110, -35] })
        break
      case 'upper':
      case 'rise':
        blend(k, {
          h: 108,
          tilt: 0.14,
          arm: [-13, -25, 71, -124],
          feet: [-43, -15, 31, -72],
          ankle: [0.15, 0.52],
        })
        break
      case 'kick':
      case 'side':
      case 'high':
      case 'arc':
      case 'spin':
      case 'flying':
        {
          const angle =
            m.pose === 'high' || m.pose === 'arc'
              ? -0.59
              : m.pose === 'kick'
                ? 0.12
                : m.pose === 'flying'
                  ? 0.36
                  : -0.1
          const twirl = m.pose === 'spin' || idArc(p)
          const foot = angle + (twirl ? 0.23 * Math.sin((t - first) * 0.8) : 0)
          const extent = m.pose === 'high' || m.pose === 'arc' ? 137 : 121
          const reach = extent * (hits.length > 1 ? punch : 1)
          blend(wind, { feet: [-16, -8, 43, -74] })
          blend(k, {
            tilt: -0.5,
            x: 23,
            h: 119,
            arm: [-89, -17, 20, -62],
            feet: [-4, m.air || twirl ? -39 : -8, 23 + Math.cos(foot) * reach, -110 + Math.sin(foot) * reach],
            ankle: [0.05, foot - 0.63],
          })
          if (twirl) {
            s.depth = 1 - k * (1 - Math.cos((t - first) * 0.79))
            s.feet[1] = -8 - 12 * k
            s.feet[2] = mix(s.feet[2], 23 + reach * Math.cos(foot) * s.depth, k)
            s.tilt += 0.49 * (1 - s.depth)
            s.look = -0.18 * (1 - s.depth)
          }
        }
        break
      case 'knee':
        blend(k, { tilt: -0.23, feet: [-39, -16, 57 * punch, -99 * punch], arm: [-44, -14, 28, -71] })
        break
      case 'dive':
        blend(k, { tilt: -0.45, feet: [-46, -63, 91, -27], ankle: [0.3, 0.61] })
        break
      case 'slide':
      case 'sweep':
        blend(k, {
          x: 13,
          h: 37,
          tilt: m.pose === 'slide' ? -0.82 : -0.52,
          feet: [-96, -21, 141, -18],
          ankle: [0.27, -0.46],
          arm: [-85, 18, 33, -43],
        })
        break
      case 'throw':
        blend(k, { ...stance, tilt: 0.65, arm: [91, -52, 89, -38] })
        if (p.contact) {
          const u = clamp((t - first) / 15, 0, 1),
            up = Math.sin(u * Math.PI)
          const hand = 85 - up * 70
          blend(k, {
            tilt: 0.65 - up * 1.1,
            h: 81 + up * 27,
            arm: [hand, -45 - up * 87, hand + 12, -27 - up * 90],
          })
        }
        break
      case 'wave':
      case 'lowWave':
        blend(wind, { arm: [-21, -36, -13, -28], h: 79 })
        blend(k, { ...stance, h: m.crouch ? 51 : 88, arm: [112, -55, 108, -44] })
        break
    }
  }
  if (won === true)
    blend(1, {
      x: 0,
      spin: 0,
      depth: 1,
      tilt: -0.07,
      arm: [-45, -120, 34, -14],
      h: 107,
      look: -0.15,
      feet: [-31, -8, 42, -8],
      ankle: [-0.12, 0.13],
    })
  if (won === false)
    blend(1, {
      x: 0,
      depth: 1,
      h: 23,
      spin: -1.48,
      tilt: 0.05,
      look: -0.15,
      arm: [-10, 6, 19, -2],
      feet: [-4, 87, 8, 79],
      ankle: [0.22, -0.14],
    })
  // Feet use ankle anchors, including the heel raise when pushing off the rear foot.
  for (let i = 0; i < 2; i++) {
    const j = 2 * i + 1
    if (s.feet[j] < 0 && s.feet[j] >= -19)
      s.feet[j] = Math.min(s.feet[j], -15.4 - Math.max(0, Math.sin(s.ankle[i])) * 19)
  }
  return s
}
function idArc(p) {
  return p.act === 'arcX'
}

// Two rigid links with a stable bend direction. Clamp the target to the reachable circle.
export function joint(a, target, length, sign) {
  const [x, y] = a,
    dx = target[0] - x,
    dy = target[1] - y
  const r = Math.max(0.001, Math.hypot(dx, dy)),
    d = Math.min(2 * length - 0.01, r)
  const ex = dx / r,
    ey = dy / r,
    h = sign * Math.sqrt(length * length - (d * d) / 4)
  return [
    [x + (ex * d) / 2 - ey * h, y + (ey * d) / 2 + ex * h],
    [x + ex * d, y + ey * d],
  ]
}
