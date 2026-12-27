import { styles, arts } from './roster.js'

// Frame data at 60 Hz. Coordinates are measured up from the attacker's feet.
// Each strike gets its own active window, height, damage and reaction.
function strike(name, pose, start, active, recovery, range, y, damage, options = {}) {
  const { stun = 17, push = 4, lift = 0, level = 'mid', height = 42, beats = [0], ...other } = options
  const hits = beats.map((offset, i) => {
    const last = i === beats.length - 1
    return {
      from: start + offset,
      to: start + offset + active,
      range,
      y,
      height,
      level,
      damage,
      stun: last ? stun : 15,
      push: last ? push : 1.2,
      lift: last ? lift : 0,
      last,
    }
  })
  return { name, pose, start, total: hits.at(-1).to + recovery, hits, rank: 1, ...other }
}
const special = { rank: 4, step: 2, stun: 22 }
export const moves = {
  jab: strike('刺拳', 'jab', 4, 3, 8, 104, 157, 34, { step: 1, stun: 16, push: 2.2 }),
  cross: strike('二段直拳', 'cross', 5, 3, 9, 116, 150, 38, { step: 2, stun: 18, push: 2.3, rank: 2 }),
  kick: strike('前蹴', 'kick', 5, 4, 11, 134, 96, 46, { stun: 17, step: 1.1 }),
  heavy: strike('崩拳', 'heavy', 9, 4, 15, 125, 148, 82, { rank: 3, step: 2.8, stun: 23, push: 5 }),
  high: strike('鞭腿', 'high', 11, 5, 17, 164, 172, 94, { rank: 3, step: 1.7, stun: 25, push: 7 }),
  hammer: strike('破防锤', 'hammer', 17, 5, 15, 123, 118, 94, {
    rank: 3,
    step: 2.8,
    level: 'overhead',
    stun: 21,
  }),
  side: strike('弹踢', 'side', 10, 5, 16, 165, 110, 75, { rank: 3, step: 3.7, stun: 23 }),
  lowJab: strike('蹲击', 'lowJab', 4, 3, 8, 105, 88, 32, { push: 2, crouch: true }),
  lowKick: strike('截足', 'lowKick', 5, 4, 10, 131, 31, 41, { level: 'low', push: 2.2, crouch: true }),
  upper: strike('撩空拳', 'upper', 8, 5, 17, 107, 143, 76, {
    rank: 3,
    step: 2,
    crouch: true,
    height: 100,
    stun: 23,
    lift: 12,
    push: 3.1,
  }),
  sweep: strike('扫堂腿', 'sweep', 10, 6, 20, 158, 29, 84, {
    rank: 3,
    step: 2,
    level: 'low',
    lift: 5,
    push: 6,
    down: true,
    crouch: true,
  }),
  blast: strike('吹飞击', 'blast', 15, 5, 22, 162, 134, 108, {
    rank: 3,
    step: 3.1,
    push: 15,
    lift: 9,
    down: true,
  }),
  airJab: strike('跳拳', 'jab', 3, 7, 7, 102, 129, 43, { air: true, level: 'overhead' }),
  airKick: strike('飞膝', 'knee', 4, 9, 9, 108, 91, 52, { air: true, level: 'overhead' }),
  airHeavy: strike('坠锤', 'hammer', 7, 8, 11, 111, 83, 75, {
    air: true,
    level: 'overhead',
    stun: 24,
    rank: 3,
  }),
  airHigh: strike('飞踢', 'flying', 6, 10, 9, 151, 72, 81, {
    air: true,
    level: 'overhead',
    stun: 25,
    rank: 3,
  }),
  airBlast: strike('空中吹飞', 'high', 8, 8, 11, 156, 125, 98, {
    air: true,
    level: 'overhead',
    lift: 8,
    push: 12,
    down: true,
    rank: 3,
  }),
  dive: strike('落星踢', 'dive', 5, 16, 11, 113, 22, 85, { air: true, level: 'overhead', step: 7, rank: 4 }),
  throw: strike('背摔', 'throw', 5, 2, 22, 57, 105, 125, {
    rank: 4,
    level: 'throw',
    lift: 9,
    push: 12,
    down: true,
  }),
  rush1: strike('追风拳', 'cross', 7, 3, 15, 117, 140, 53, { ...special, step: 5 }),
  rush2: strike('穿心肘', 'elbow', 6, 4, 15, 102, 146, 62, { ...special, step: 5 }),
  rush3: strike('破山', 'heavy', 8, 4, 19, 134, 155, 90, {
    ...special,
    step: 4,
    lift: 7,
    push: 11,
    down: true,
  }),
  roll: { name: '翻滚', total: 30, inv: [3, 21], hits: [] },
  backstep: { name: '后撤', total: 21, inv: [1, 6], hits: [] },
  boost: { name: '极限强化', total: 8, hits: [], cost: 100 },
}
for (const [id, [name, pose, start, range, y, damage, step, extra]] of Object.entries(arts)) {
  moves['link_' + id] = strike(name, pose, start, 4, 13, range, y, damage, {
    step,
    rank: 2,
    stun: 19,
    push: 2.6,
    ...extra,
  })
}
for (const strong of [false, true]) {
  const v = strong ? 'H' : 'L'
  const add = (id, ...args) => {
    moves[id + v] = strike(...args)
  }
  add('rise', '升龙突', 'rise', strong ? 6 : 4, 4, strong ? 27 : 21, 99, 169, strong ? 57 : 86, {
    ...special,
    inv: [1, strong ? 10 : 7],
    height: 95,
    beats: strong ? [0, 6, 12] : [0],
    step: 3.4,
    lift: 13,
    push: 6,
    down: true,
    leap: strong ? 14 : 11,
  })
  add('spin', '旋风腿', 'spin', strong ? 11 : 8, 4, 17, 152, 131, strong ? 43 : 52, {
    ...special,
    beats: strong ? [0, 8, 16, 24] : [0, 8],
    step: strong ? 4.6 : 4,
    lift: 6,
    push: 8,
    down: true,
  })
  add('slide', '滑铲', 'slide', 7, strong ? 14 : 9, strong ? 22 : 15, 124, 23, strong ? 95 : 72, {
    ...special,
    step: strong ? 8.5 : 6,
    crouch: true,
    level: 'low',
    lift: 7,
    push: 6,
    down: true,
  })
  add('nova', styles.nova[1], 'wave', strong ? 16 : 12, 1, 21, 0, 138, strong ? 95 : 74, {
    ...special,
    shot: strong ? 12 : 7,
    step: 0,
    push: 7,
  })
  add('rush', styles.rush[1], 'rush', strong ? 11 : 7, 3, 16, 119, 140, strong ? 30 : 36, {
    ...special,
    step: strong ? 7 : 5,
    beats: strong ? [0, 6, 12, 18] : [0, 6],
    push: 3,
  })
  add('arc', styles.arc[1], 'arc', strong ? 13 : 9, 5, 15, 139, 124, strong ? 111 : 83, {
    ...special,
    step: strong ? 6 : 4,
    height: 80,
    lift: strong ? 17 : 13,
    push: 2,
  })
  add('frost', styles.frost[1], 'lowWave', strong ? 17 : 12, 1, 21, 0, 33, strong ? 91 : 68, {
    ...special,
    shot: strong ? 10 : 6,
    crouch: true,
    step: 0,
    level: 'low',
    push: 7,
  })
  add('fang', styles.fang[1], 'throw', strong ? 10 : 5, 3, 25, strong ? 68 : 60, 115, strong ? 186 : 149, {
    ...special,
    level: 'throw',
    step: strong ? 4 : 1,
    lift: 12,
    push: 9,
    down: true,
  })
  add('veil', styles.veil[1], 'parry', 2, strong ? 18 : 12, 17, 0, 122, 0, {
    ...special,
    counter: true,
    step: 0,
  })
}
moves.riposte = strike('镜返 · 破', 'high', 3, 4, 14, 191, 141, 151, {
  ...special,
  inv: [1, 8],
  lift: 11,
  push: 4,
  height: 95,
})
const finish = (pose, start, range, damage, opt) =>
  strike('超必杀', pose, start, 4, 27, range, pose === 'lowWave' ? 33 : 128, damage, {
    ...special,
    step: 4,
    rank: 5,
    inv: [1, 10],
    height: 86,
    cost: 100,
    lift: 12,
    push: 12,
    down: true,
    ...opt,
  })
Object.assign(moves, {
  novaX: finish('wave', 9, 0, 46, { shot: 14, step: 0, beats: [0, 4, 8, 12, 16, 20] }),
  rushX: finish('rush', 7, 145, 35, { step: 8, beats: [0, 5, 10, 15, 20, 25, 30, 35] }),
  fangX: finish('throw', 6, 92, 305, { level: 'throw', step: 7 }),
  veilX: finish('cross', 6, 229, 52, { step: 6, beats: [0, 6, 12, 18, 24] }),
  arcX: finish('arc', 9, 166, 51, { step: 5, beats: [0, 6, 12, 18, 24] }),
  frostX: finish('lowWave', 9, 0, 54, { shot: 10, step: 0, level: 'low', beats: [0, 5, 10, 15, 20] }),
})
export const L = 1,
  R = 2,
  U = 4,
  D = 8,
  J = 16,
  K = 32,
  H = 64,
  I = 128,
  E = 256,
  S = 512
export const dir = (mask, face) =>
  5 + face * (!!(mask & R) - !!(mask & L)) + 3 * (!!(mask & U) - !!(mask & D))
const motions = {
  double: [
    [2, 3, 6, 2, 3, 6],
    [2, 6, 2, 6],
  ],
  forward: [
    [2, 3, 6],
    [2, 6],
  ],
  back: [
    [2, 1, 4],
    [2, 4],
  ],
  rise: [
    [6, 2, 3],
    [6, 2, 6],
    [6, 3, 2, 3],
  ],
}
export function motion(person, kind) {
  const seq = person.inputs
    .filter(([d, age]) => d !== 5 && age <= (kind === 'double' ? 32 : 17))
    .map((e) => e[0])
  return motions[kind].some(
    (m) => seq.length >= m.length && m.every((v, i) => v === seq[seq.length - m.length + i]),
  )
}
export function command(p, mask, edge, distance) {
  const strike = edge & (J | K | H | I),
    punch = strike & (J | H),
    heavy = strike & (H | I)
  const forward = mask & (p.face > 0 ? R : L),
    back = mask & (p.face > 0 ? L : R)
  const low = mask & D,
    pair = !!(mask & H && mask & I && strike)
  if (
    p.y > 0 ||
    (edge & U &&
      (['idle', 'back', 'walk', 'run', 'crouch'].includes(p.act) || (p.act === 'upper' && p.contact)))
  ) {
    if (!strike) return null
    if (pair) return 'airBlast'
    if (low && !punch) return 'dive'
    return punch ? (heavy ? 'airHeavy' : 'airJab') : heavy ? 'airHigh' : 'airKick'
  }
  if (edge & E || (strike && mask & J && mask & K)) return 'roll'
  if (edge & S || (punch && motion(p, 'double'))) return p.char.style + 'X'
  if (!strike) return null
  if (pair) return (forward || back) && distance < 92 ? 'throw' : 'blast'
  if (mask & K && mask & H) return 'boost'
  const v = heavy ? 'H' : 'L'
  if (punch && motion(p, 'rise')) return 'rise' + v
  if (motion(p, 'forward')) return (punch ? p.char.style : 'slide') + v
  if (motion(p, 'back')) return punch ? 'rush1' : 'spin' + v
  if (punch && p.act === 'rush1') return 'rush2'
  if (punch && p.act === 'rush2') return 'rush3'
  if (low) return punch ? (heavy ? 'upper' : 'lowJab') : heavy ? 'sweep' : 'lowKick'
  if (forward && strike & K) return 'link_' + p.char.id
  if (forward && heavy) return punch ? 'hammer' : 'side'
  if (punch) return heavy ? 'heavy' : p.act === 'jab' ? 'cross' : 'jab'
  return heavy ? 'high' : 'kick'
}
