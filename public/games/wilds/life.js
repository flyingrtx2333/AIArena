import { startSensing, recordOutcome, witness, inscribe } from './perception.js'
// Life runs on simulation turns, including in a headless recording. No wall clock or UI input.
export const phases = ['清晨', '正午', '下午', '黄昏', '夜晚']
export const dayOf = (turn) => Math.floor((turn - 1) / phases.length) + 1
export const phaseOf = (turn) => phases[(turn - 1) % phases.length]
export const dayTurns = 3 * phases.length
export const continuationTurns = 5 * phases.length
export const fruit = 20 // Extra inventory slot, never placeable as a block.
export const daylight = [7.9, 11.6, 15.2, 17.6, 21.3]
export function startLife(w, actors) {
  w.life = {
    turn: 1,
    orchards: [
      { x: -7, z: 5, left: 3 },
      { x: 7, z: -5, left: 3 },
    ],
    exchanges: [],
    offers: [],
  }
  for (const p of actors) {
    p.life = {
      energy: 4,
      full: 4,
      eaten: 0,
      picked: 0,
      rests: 0,
      diary: [],
      agenda: '',
      next: '',
      priorBlocks: p.built,
    }
    p.bag[fruit] = 1
    p.built = p.taken = p.given = 0
    p.history = p.history.slice(-2).map(({ say, result }) => ({ when: '昨天施工', say, result }))
    p.job = null
    p.swing = 0
    p.moving = false
  }
}
// A new observation period, with the actual site, diaries, supplies and personal
// condition from the previous period. Only period counters start afresh.
export function continueLife(w, actors, nearby = false) {
  w.life.offset = w.life.turn - 1
  if (nearby) startSensing(actors)
  for (const o of w.life.orchards) o.left = 3
  for (const p of actors) {
    p.history = p.history.filter((e) => e.turn)
    p.built = p.taken = p.given = 0
    Object.assign(p.life, { eaten: 0, picked: 0, rests: 0, self: p.life.self || {} })
    p.job = null
    p.moving = false
    p.swing = 0
  }
}

export function selfView(p) {
  const { nature, aim, moment } = { ...p.life.self, ...p.job?.d }
  const memory = p.history[moment - 1]
  return { nature, aim, moment, experience: memory ? memory.when + ' · ' + memory.result : undefined }
}

// Keep the full history on the player. Retrieve older exchanges and addressed speech
// separately from recent experience so a busy afternoon cannot evict a promise.
function recall(p, players) {
  const recent = p.history.slice(-3)
  const terms = players
    .filter((q) => (p.senses ? p.senses.heard.some((line) => line.startsWith(q.name + ' ')) : q.say))
    .map((q) => q.name)
  const earlier = p.history.slice(0, -3).map((e, i) => {
    const addressed = e.heard?.some((line) => line.includes(p.name))
    const relevant = terms.some((name) => e.say?.includes(name) || e.note?.includes(name))
    return { e, weight: (e.transfer ? 10 : 0) + (addressed ? 5 : 0) + (relevant ? 3 : 0) + i / 20, i }
  })
  const selected = earlier
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 3)
    .sort((a, b) => a.i - b.i)
  return [...selected.map(({ e }) => e), ...recent]
}
export function lifeView(w, actors, p, neighbors) {
  const { turn, orchards, offers } = w.life
  const { full, energy, agenda, next, diary } = p.life
  return {
    memory: recall(p, actors).map(({ failure, turn, ...entry }) =>
      p.senses || turn === undefined ? entry : { turn, ...entry },
    ),
    life: {
      ...(w.life.offset
        ? {
            自述: selfView(p),
            经历: p.history.map((e, i) => [i + 1, e.when, e.result]),
          }
        : {}),
      第几天: dayOf(turn),
      时段: phaseOf(turn),
      饱食: full,
      体力: energy,
      四邻: neighbors,
      果丛: orchards.map((o) => ({ at: [o.x, o.z], 果: o.left })),
      交易: offers.filter((o) => o.to === p.name || o.from === p.name).map((o) => ({ ...o })),
      往日日记: w.life.offset
        ? diary.map(({ day, 小结, 次日计划 }) => ({ day, 小结, 次日计划 }))
        : diary.slice(),
      今日日程: agenda,
      明日安排: next,
    },
  }
}
export function transfer(w, from, to, mat, n, ids, trade = true) {
  const slot = mat === '果' ? fruit : ids[mat]
  from.bag[slot] -= n
  to.bag[slot] += n
  from.given += n
  if (w.life && n) w.life.exchanges.push({ turn: w.life.turn, from: from.name, to: to.name, mat, n, trade })
}
export function barter(w, p, other, ids) {
  const o = w.life.offers.find((o) => o.from === other.name && o.to === p.name)
  if (!o) return '没有有效提议'
  if (other.bag[ids[o.mat]] < o.count || p.bag[ids[o.want]] < o.price) return '库存不足'
  transfer(w, other, p, o.mat, o.count, ids)
  transfer(w, p, other, o.want, o.price, ids)
  p.job.n = o.count
  w.life.offers.splice(w.life.offers.indexOf(o), 1)
  return ''
}
export function finishLife(w, actors, turn) {
  const { orchards, exchanges, offset = 0 } = w.life
  turn += offset
  const phase = phaseOf(turn),
    night = phase === '夜晚'
  for (const p of actors) {
    const s = p.life,
      { d, n, reason } = p.job
    if (offset) {
      for (const key of ['nature', 'aim', 'moment']) if (Object.hasOwn(d, key)) s.self[key] = d[key]
    }
    if (d.act === 'offer') {
      const { to, mat, count, want, price } = d
      w.life.offers = w.life.offers.filter((o) => o.from !== p.name)
      w.life.offers.push({ from: p.name, to, mat, count, want, price, until: turn + 3 })
    }
    if (d.act === 'rest') {
      s.rests++
      s.energy = night ? 5 : Math.min(5, s.energy + 3)
    } else s.energy = Math.max(0, s.energy - 1)
    if (d.act === 'forage') s.picked += n
    s.full = Math.max(0, s.full - 1)
    p.job.ate = p.bag[fruit] > 0 && (offset ? d.eat === true : s.full <= 2 && d.eat !== false)
    if (p.job.ate) {
      s.full += 3
      s.eaten++
      p.bag[fruit]--
    }
    if (d.tomorrow) s.next = d.tomorrow
    const e = p.history.at(-1)
    e.when = '第' + dayOf(turn) + '天' + phase
    if (reason) e.result += ' · ' + reason
    if (p.job.ate) e.result += ' · 吃了1份果'
    if (offset) {
      e.turn = turn
      if (d.eat && !p.job.ate) e.result += ' · 没有果子可吃'
      if (!n && p.job.skipped) e.result += ' · ' + p.job.skipped
      if (d.act === 'gather' && !n && !reason) e.result += ' · 料堆已空'
    }
    e.heard = p.senses
      ? p.senses.heard.slice()
      : actors.filter((q) => q !== p && q.say).map((q) => q.name + ' ' + q.say)
    const deliveries = exchanges.filter((x) => x.turn === turn && (x.from === p.name || x.to === p.name))
    if (deliveries.length) e.transfer = deliveries.map((x) => x.from + '送给' + x.to + x.n + x.mat)
    if (p.senses && p.job.ate) witness(w, actors, p, '吃果')
    if (p.senses && d.act === 'rest') witness(w, actors, p, '休息')
    if (night) {
      const today = p.history.slice(-phases.length)
      s.diary.push({
        day: dayOf(turn),
        实际: today.map((r) => r.result),
        小结: today.findLast((r) => r.note)?.note || '',
        次日计划: s.next,
      })
      s.agenda = s.next
      s.next = ''
    }
  }
  if (w.life.signs) inscribe(w, actors)
  for (const p of actors) recordOutcome(p)
  w.life.offers = w.life.offers.filter((o) => o.until > turn)
  if (night && turn < (offset ? offset + continuationTurns : dayTurns)) for (const o of orchards) o.left = 3
  w.life.turn = turn + 1
}
