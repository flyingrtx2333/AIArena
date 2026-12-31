// The same world settles either legacy daily plans or one simultaneous action per player.
import { createInterface } from 'node:readline'
import { origins, dailyView, enact, names, originSeed } from '../../public/games/wilds/origins.js'
import { grid, islandMargin, Y, Z } from '../../public/games/wilds/perception.js'
import { canSee } from '../../public/games/wilds/island.js'
import { names as materials } from '../../public/games/wilds/world.js'
import { phaseOf } from '../../public/games/wilds/life.js'
import { sense } from '../../public/games/wilds/senses.js'
const living = process.argv.includes('--living')
const { world: w, actors } = origins(originSeed, living)
const interactive = process.argv.includes('--events')
const genesis = process.argv.includes('--genesis')
const immediate = process.argv.includes('--senses')
function horizon(p) {
  const at = grid(p)
  return Array.from({ length: 8 }, (_, i) => {
    const angle = (i * Math.PI) / 4
    let point = at
    for (let r = 1; r <= w.island.weather.visibility; r++) {
      const x = at[0] + Math.round(Math.sin(angle) * r)
      const z = at[1] - Math.round(Math.cos(angle) * r)
      if (islandMargin(x, z) < 0 || !canSee(w, at, [x, z])) break
      point = [x, z]
    }
    const [x, z] = point,
      y = w.base(x, z + Z)
    const ground = y <= w.eco.water ? '水' : materials[w.get(x, y, z + Z) || w.get(x, y - 1, z + Z)]
    return [x, z, y - Y + 1, ground]
  })
}
function experience(p, h) {
  return { 轮: h.turn, 位置: h.at, 结果: h.result, 发言: h.say || undefined, 受挫: h.failure }
}
function past(p) {
  const events = p.history.map((h) => experience(p, h))
  for (const e of p.encounters) events[e.轮 - 1].见 = e.见
  for (const m of p.heard) if (m.by !== p.name) (events[m.turn - 1].听 ??= []).push([m.kind, m.by, m.text])
  return { 日志: p.journal, 经历: events }
}
function eventView(p) {
  if (immediate) {
    const now = sense(w, actors, p)
    const privateVoice = p.heard.filter(
      (m) => m.by !== p.name && m.turn === w.turnCount && m.kind === 'whisper',
    )
    for (const m of privateVoice) (now.耳语 ??= []).push([m.by, m.text])
    // Position belongs to the motor adapter, never to the model's prompt.
    return { 玩家: p.name, pose: [...grid(p), Math.round(p.y) - Y + 1], senses: now }
  }
  const v = dailyView(w, actors, p)
  const { 昨日行动, 亲历, 记忆, 天气预报, ...now } = v
  const last = p.history.at(-1)
  const heard = p.heard
    .filter((m) => m.turn === w.turnCount && m.by !== p.name)
    .map((m) => [m.kind, m.by, m.text])
  return {
    ...now,
    ...(genesis ? { 各向视野尽头及地面高度: horizon(p) } : {}),
    时段: phaseOf(w.turnCount + 1),
    上次: last
      ? { ...experience(p, last), 见: p.seen.map((q) => [q.name, q.act, q.完成量, q.at]), 听: heard }
      : null,
  }
}
function output(restore = false) {
  const { births, deaths, burnt, animalsFed, animals } = w.eco
  console.log(
    JSON.stringify({
      day: w.turnCount / 5,
      turn: w.turnCount,
      names,
      seed: originSeed,
      observations: actors.map((p) => (interactive ? eventView(p) : dailyView(w, actors, p))),
      ...(restore ? { past: actors.map(past) } : {}),
      summary: {
        births,
        deaths,
        burnt,
        animalsFed,
        animals: animals.length,
        blocks: w.owners.size,
        players: actors.map((p) => ({
          at: grid(p),
          steps: p.trail.length - 1,
          built: p.built,
          given: p.given,
          explored: p.discovered.size,
        })),
      },
    }),
  )
}
function settle(row) {
  if (row.length !== actors.length) throw Error('Seat mismatch')
  enact(w, actors, row, w.turnCount + 1)
}
function legacy(day, plans) {
  if (day * 5 !== w.turnCount + 5 || plans.length !== names.length) throw Error('Day mismatch')
  actors.forEach((p, i) => {
    if (plans[i].memory) p.journal.push([day, plans[i].memory])
  })
  for (let k = 0; k < 5; k++) settle(plans.map((plan) => plan.actions[k]))
}
output()
for await (const line of createInterface({ input: process.stdin })) {
  const msg = JSON.parse(line)
  if (!interactive) legacy(msg.day, msg.plans)
  else if (msg.restore && w.turnCount === 0) {
    msg.restore.forEach((plans, i) => legacy(i + 1, plans))
    output(true)
    continue
  } else {
    if (msg.turn !== w.turnCount + 1) throw Error('Turn mismatch')
    settle(msg.row)
  }
  output()
}
