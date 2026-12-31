import { weather, local, skyText } from './climate.js'
import { sensations } from './body.js'

export const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)
export const directions = ['前', '左前', '左', '左后', '后', '右后', '右', '右前']
const direction = (a, radians) => directions[((Math.round(((radians - a.angle) * 4) / Math.PI) % 8) + 8) % 8]
export function relative(a, p) {
  const d = distance(a, p)
  if (d < 0.25) return '脚下'
  const dir = direction(a, Math.atan2(p.x - a.x, p.z - a.z))
  return dir + '方' + (d < 1 ? '伸手可及' : '约' + Math.max(1, Math.round(d / 0.75)) + '步')
}

export function fruitCount(camp, p) {
  return Math.min(p.yield, Math.floor(camp.crop[p.key] ?? p.yield))
}

function kind(camp, p) {
  if (p.name) return '另一个人'
  if (p.type === 'fruit') return fruitCount(camp, p) > 0 ? '有果实的灌木' : '空灌木'
  return { tree: '树', water: '水边', rock: '石块' }[p.type]
}

export function clearRay(land, a, p) {
  const dx = p.x - a.x,
    dz = p.z - a.z,
    d2 = dx * dx + dz * dz
  const eye = land.height(a.x, a.z) + 1.57
  const end =
    land.height(p.x, p.z) +
    (p.name ? 1.42 : p.type === 'tree' ? p.size * 2.6 : p.type === 'fruit' ? 0.7 : p.size || 0.08)
  for (const tree of land.trees) {
    if (tree === p) continue
    const t = ((tree.x - a.x) * dx + (tree.z - a.z) * dz) / d2
    if (t <= 0 || t >= 1) continue
    const offset = Math.hypot(tree.x - a.x - dx * t, tree.z - a.z - dz * t)
    const y = eye + (end - eye) * t - land.height(tree.x, tree.z)
    if (
      (offset < tree.size * 0.15 && y < tree.size * 2.8) ||
      (offset < tree.size * 1.26 && Math.abs(y - tree.size * 3.03) < tree.size * 0.91)
    )
      return false
  }
  const n = Math.ceil(Math.sqrt(d2) * 2)
  for (let k = 1; k < n; k++) {
    const t = k / n
    if (land.height(a.x + dx * t, a.z + dz * t) > eye + (end - eye) * t) return false
  }
  return true
}

export function visible(camp, land, seat, w = weather(land, camp.tick)) {
  const a = camp.people[seat],
    other = camp.people[1 - seat]
  const range = (3 + 10 * Math.sqrt(w.light)) * (1 - 0.45 * w.rain) * (a.observing ? 1.24 : 1)
  const items = [...land.resources, other]
    .filter((p) => {
      const d = distance(a, p)
      if (d > range || (p.type === 'rock' && d > range * p.size * 1.7)) return false
      const facing = Math.cos(Math.atan2(p.x - a.x, p.z - a.z) - a.angle)
      return (a.observing || d < 0.85 || facing > 0.06) && clearRay(land, a, p)
    })
    .sort((p, q) => distance(a, p) - distance(a, q))
  const shore = items.find((p) => p.type === 'water')
  const list = items.filter((p) => p !== other && (p.type !== 'water' || p === shore))
  const seesOther = items.includes(other)
  return list
    .slice(0, seesOther ? 13 : 14)
    .concat(seesOther ? [other] : [])
    .map((p) => ({ p, type: kind(camp, p) }))
}

export function hear(camp, land, seat, w = weather(land, camp.tick)) {
  const listener = camp.people[seat],
    speaker = camp.people[1 - seat]
  const noise = 1 + w.rain * 1.8 + w.wind / 9
  return distance(listener, speaker) * noise < (clearRay(land, listener, speaker) ? 10 : 6)
}

function surroundings(land, a, w, env) {
  const { slopeX, slopeZ, wind, bank, wet, cover, shadow } = env
  const incline = Math.hypot(slopeX, slopeZ)
  const ground = bank < 1.8 ? '沙地' : '草地'
  const groundText = (wet > 0.6 ? '湿滑的' : wet > 0.2 ? '湿润的' : '干燥的') + ground
  const slope =
    incline < 0.08
      ? '地面平缓'
      : direction(a, Math.atan2(-slopeX, -slopeZ)) + '方是' + (incline > 0.28 ? '陡坡向下' : '缓坡向下')
  const sky =
    skyText(w) +
    (cover > 0.32
      ? '，头顶有树冠'
      : shadow > 0.5 && w.beam > 0.08
        ? '，站在树荫里'
        : env.beam > 0.4
          ? '，阳光直晒'
          : '')
  const breeze = wind < 0.7 ? '几乎无风' : direction(a, w.bearing) + '方吹来' + (wind > 3.1 ? '强风' : '微风')
  const sounds = []
  if (env.rain > 0.08) sounds.push(cover > 0.3 ? '头顶有雨打树叶声' : '雨声')
  if (wind > 1.2 && land.trees.some((p) => distance(a, p) < wind * 4)) sounds.push('树叶沙沙响')
  const shore = land.water.reduce((p, q) => (distance(a, p) < distance(a, q) ? p : q))
  if (distance(a, shore) < (8 + wind * 2) / (1 + w.rain * 2))
    sounds.push(direction(a, Math.atan2(shore.x - a.x, shore.z - a.z)) + '方有拍岸声')
  return [sky, breeze, groundText + '，' + slope, sounds.join('、') || '周围很安静']
}

function appearance(camp, land, a, p) {
  const diff = land.height(p.x, p.z) - land.height(a.x, a.z)
  const slope = diff > 0.5 ? '，在高处' : diff < -0.5 ? '，在低处' : ''
  const detail = a.observing || distance(a, p) < 2.4
  let look
  switch (p.type) {
    case 'fruit': {
      const count = fruitCount(camp, p)
      look = count ? (detail ? '枝上挂着约' + count + '颗红果' : '枝叶间有红色果子') : '叶间没看见果子'
      break
    }
    case 'tree':
      look = p.size > 1.2 ? '高大的树，枝叶浓密' : '树干较细，树冠伸展开来'
      break
    case 'water':
      look = '沙地尽头有水面，能看到波纹'
      break
    case 'rock':
      look = p.size > 0.37 ? '凸出地面的大石块' : '碎石'
      break
    default: {
      const toward = Math.cos(Math.atan2(a.x - p.x, a.z - p.z) - p.angle)
      look = p.walking ? '有人在走动' : p.action === '休息' || p.action === '饮水' ? '有人蹲着' : '有人站着'
      if (detail) look += toward > 0.6 ? '，面朝我' : toward < -0.6 ? '，背对我' : '，侧身'
    }
  }
  return look + slope
}

export function contact(camp, land, p) {
  const env = local(land, p, weather(land, camp.tick))
  if (p.type === 'water') return '手探进水里，水从指间流过'
  const material =
    p.type === 'tree' ? '树皮粗糙，按不动' : p.type === 'rock' ? '石头坚硬' : '叶片柔软，松手后弹回'
  const warm = env.air + env.beam * (p.type === 'rock' ? 14 : 5)
  return (
    material +
    '，摸起来' +
    (env.rain > 0.1 || env.wet > 0.5 ? '湿漉漉' : warm > 31 ? '发热' : warm < 22 ? '冰凉' : '干爽')
  )
}

export function feelings(camp, land, seat) {
  const a = camp.people[seat],
    w = weather(land, camp.tick)
  const memory = a.notes.map((n) => {
    const seconds = camp.tick - n.tick
    return (
      (seconds < 60
        ? '刚才'
        : seconds < 3600
          ? '约' + Math.round(seconds / 60) + '分钟前'
          : '约' + Math.round(seconds / 3600) + '小时前') +
      ' ' +
      n.text
    )
  })
  return {
    seat,
    turn: camp.turn + 1,
    body: sensations(a.body),
    surroundings: surroundings(land, a, w, local(land, a, w)).slice(1),
    posture: [a.pitch, a.bend, a.mouth].map((n) => +n.toFixed(2)),
    memory: memory.slice(0, 12),
  }
}

// The observer's survey and legacy saves can label landmarks. These labels never go to a model.
export function perception(camp, land, seat) {
  const a = camp.people[seat],
    w = weather(land, camp.tick),
    seen = visible(camp, land, seat, w)
  const { memory } = feelings(camp, land, seat)
  const recalled = new Set(seen.map((o) => o.type))
  const past = Object.entries(a.known)
    .map(([k, o]) => ({ p: land.byKey[k], type: o.type }))
    .filter((o) => o.p)
    .sort((u, v) => distance(a, u.p) - distance(a, v.p))
  for (const { p, type } of past) {
    if (recalled.has(type)) continue
    recalled.add(type)
    memory.splice(Math.min(7, memory.length), 0, '记得' + relative(a, p) + '处见过' + type + '，现在看不见')
  }
  return {
    seat,
    turn: camp.turn + 1,
    body: sensations(a.body),
    surroundings: surroundings(land, a, w, local(land, a, w)),
    sight: seen.map(({ type, p }) => [type, relative(a, p), appearance(camp, land, a, p)]),
    memory: memory.slice(0, 12),
  }
}
