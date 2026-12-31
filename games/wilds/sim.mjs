import { initIsland } from '../../public/games/wilds/island.js'
import fs from 'node:fs'
import {
  meadow,
  residents,
  observe,
  begin,
  tick,
  steps,
  structures,
  survey,
  people,
} from '../../public/games/wilds/town.js'
import { B, R, H } from '../../public/games/wilds/world.js'
import { Y, Z } from '../../public/games/wilds/perception.js'

const input = JSON.parse(fs.readFileSync(0, 'utf8'))
const seed = Number.isInteger(input.seed) ? input.seed : 906
const scenario = input.scenario || 'joint'
const historyTurns = Array.isArray(input.history_turns) ? input.history_turns : []
const nextDecisions = Array.isArray(input.next_decisions) ? input.next_decisions : null

function sanitize(d) {
  if (!d || typeof d !== 'object') return { act: 'wait', say: '' }
  const copy = { ...d }
  delete copy.plan
  delete copy.note
  return copy
}

const world = meadow(true)
const actors = residents(true)
if (scenario === 'island') initIsland(world, actors, seed)

const allTurns = []
for (let i = 0; i < historyTurns.length; i++) {
  const choices = historyTurns[i].map(sanitize)
  allTurns.push(choices)
  begin(actors, choices, world)
  for (let k = 0; k < steps; k++) tick(world, actors, i + 1, k)
}

const events = []
if (nextDecisions) {
  const clean = nextDecisions.map(sanitize)
  const turnNum = allTurns.length + 1
  allTurns.push(clean)
  begin(actors, clean, world)
  for (let k = 0; k < steps; k++) tick(world, actors, turnNum, k)
  for (const p of actors) {
    events.push({
      type: 'action',
      seat: p.name,
      act: p.job?.d?.act || 'wait',
      n: p.job?.n || 0,
      result: p.result || '',
      reason: p.job?.reason || '',
      say: p.say || '',
    })
  }
}

const groups = structures(world)
const s = survey(world)
const players = {}
for (const p of actors) {
  players[p.name] = {
    alive: true,
    ...(world.island
      ? { stamina: p.stamina, wet: p.wet, fruit: p.fresh.length, steps: p.trail.length - 1 }
      : {}),
    built: p.built,
    say: p.say || '',
    result: p.result || '',
    stone: p.bag[B.brick],
    wood: p.bag[B.wood],
    lamp: p.bag[B.lamp],
    mood: p.mood || '',
    shout: p.shout || '',
    whisper: p.whisper || '',
    whisperTo: p.whisperTo || '',
  }
}
const observations = {}
for (const p of actors) {
  observations[p.name] = observe(world, actors, p)
}

const matChar = {
  [B.wood]: '木',
  [B.brick]: '石',
  [B.lamp]: '灯',
  [B.tile]: '瓦',
  [B.chalk]: '白石',
  [B.log]: '原木',
  [B.copper]: '铜瓦',
  [B.green]: '叶',
  [B.pink]: '樱花',
}
const W = R * 2
const voxels = []
for (const id of world.owners.keys()) {
  const y = id % H
  const col = (id - y) / H
  const zz = (col % W) - R
  const x = Math.floor(col / W) - R
  voxels.push([x, zz - Z, y - Y + 1, matChar[world.get(x, y, zz)] || '石'])
  if (voxels.length >= 1500) break
}

process.stdout.write(
  JSON.stringify({
    turn: allTurns.length,
    open: true,
    ...(world.island
      ? {
          weather: world.island.previous ?? null,
          next_weather: world.island.weather,
          ball: world.island.ball.at,
        }
      : {}),
    chat: (world.chat || []).slice(-20),
    signs: [...(world.signs?.values() || [])],
    notebooks: Object.fromEntries(actors.map((p) => [p.name, p.notebook])),
    voxels,
    seed,
    scenario,
    seats: [...people],
    decisions: nextDecisions ? allTurns.at(-1) : null,
    all_turns: allTurns,
    observations,
    players,
    site: {
      blocks: world.owners.size,
      structures: groups.length,
      largest: groups[0]?.size || 0,
      highest: s.highest,
      enclosed: s.enclosed,
      covered: s.covered,
    },
    events,
    winner: '',
    result: '',
  }),
)
