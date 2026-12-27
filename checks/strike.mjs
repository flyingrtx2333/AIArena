import assert from 'node:assert/strict'
import { Fight, HEALTH } from '../public/games/strike/engine.js'
import { Match } from '../public/games/strike/match.js'
import { moves, J, K, H, I, D, R, L, E, S } from '../public/games/strike/moves.js'
import { roster } from '../public/games/strike/roster.js'
import { demo, drills } from '../public/games/strike/lessons.js'
import { brain } from '../public/games/strike/brain.js'

function setup(ids = ['openai', 'gemini']) {
  const sim = new Fight(ids)
  sim.players[1].x = sim.players[0].x + 84
  return sim
}
function hit(attack, defense) {
  const sim = setup()
  for (let t = 0; t < 18; t++) sim.step([t ? 0 : attack, defense])
  return sim.players[1]
}
assert.equal(hit(J, R).hp, HEALTH)
assert(hit(D | K, R).hp < HEALTH)
assert.equal(hit(D | K, R | D).hp, HEALTH)
assert(hit(R | H, R | D).hp < HEALTH)
assert.equal(hit(R | H | I, H | I).hp, HEALTH)
const escape = setup()
for (let n = 0; n < 5; n++) escape.step(n ? [0, 0] : [R | H | I, H | I])
assert(escape.events.some((e) => e.type === 'tech'))
const simultaneous = setup()
for (let n = 0; n < 5; n++) simultaneous.step(n ? [0, 0] : [R | H | I, L | H | I])
assert.equal(simultaneous.events.filter((e) => e.type === 'tech').length, 1)
const toss = setup()
for (let t = 0; t < 47; t++) toss.step([t ? 0 : L | H | I, 0])
assert(toss.players[1].x < toss.players[0].x)
assert(toss.players[1].hp < HEALTH)
const noPower = setup()
noPower.step([S, 0])
assert.equal(noPower.players[0].act, 'idle')
const roll = setup()
roll.step([E, J])
for (let i = 0; i < 9; i++) roll.step([0, 0])
assert.equal(roll.players[0].hp, HEALTH)
const counter = setup(['openai', 'zhipu'])
for (const v of [D, D | L, L | J]) counter.step([0, v])
counter.step([J, 0])
for (let i = 0; i < 24; i++) counter.step([0, 0])
assert(counter.players[0].hp < HEALTH)
assert.equal(counter.players[1].hp, HEALTH)
const totals = { nova: 9, rush: 11, fang: 4, veil: 8, arc: 8, frost: 8 }
for (const ch of roster) {
  const expected = [7, 5, 5, 7, 4, totals[ch.style], 6 + moves['link_' + ch.id].hits.length]
  assert.equal(drills.length, expected.length)
  for (const [n, hits] of expected.entries()) {
    const trial = demo(n, [ch.id, 'claude'])
    assert.equal(trial.hits, hits, ch.id + ' ' + drills[n][0])
  }
}
let longest = 0
const actions = new Set()
for (let n = 0; n < 108; n++) {
  const sim = new Fight([0, 1].map((i) => roster[(n + i) % roster.length].id))
  const a = brain(13 * n + 1),
    b = brain(939 * n + 85)
  while (!sim.result && sim.frame < 6500) {
    sim.step([a(sim, 0), b(sim, 1)])
    for (const p of sim.players) {
      assert(Number.isFinite(p.x + p.y + p.hp))
      assert(p.hp >= 0 && p.power >= 0 && p.power <= 300)
      actions.add(p.act)
      longest = Math.max(longest, p.high)
    }
  }
  assert(sim.result)
}
assert(actions.has('riposte') && actions.has('throw') && actions.has('rush3'))
assert(longest >= 8)

const settings = {
  mode: 'watch',
  team: true,
  level: 1,
  teams: [
    ['openai', 'deepseek', 'claude'],
    ['gemini', 'zhipu', 'qwen'],
  ],
  coaches: ['fake|test', ''],
}
let calls = 0
const storage = new Map()
Object.defineProperty(globalThis, 'localStorage', {
  value: { getItem: (k) => storage.get(k), setItem: (k, v) => storage.set(k, v) },
})
globalThis.fetch = async () => {
  calls++
  return { ok: true, json: async () => ({ tactic: 'zone' }) }
}
async function play(record) {
  const game = new Match(settings, record)
  await game.prepare()
  const rounds = []
  for (;;) {
    assert(game.round <= 5)
    const f = game.sim
    while (!f.result && f.frame < 6500) game.step([0, 0])
    assert(f.result)
    rounds.push([game.tape.ids, game.tape.hp, f.frame, f.result.winner, game.tape.decisions])
    if (game.done) break
    await game.advance()
    if (game.team && f.result.winner >= 0) {
      const i = f.result.winner
      assert.equal(game.sim.players[i].hp, Math.min(HEALTH, f.players[i].hp + 180))
      assert.equal(game.sim.players[1 - i].hp, HEALTH)
    }
  }
  return { rounds, game }
}
for (const team of [true, false]) {
  settings.team = team
  calls = 0
  const first = await play()
  assert.equal(calls, first.rounds.length)
  assert(first.rounds.length >= (team ? 3 : 2))
  const replay = await play(JSON.parse(JSON.stringify(first.game.data)))
  assert.deepEqual(replay.rounds, first.rounds)
  assert.deepEqual(replay.game.wins, first.game.wins)
  assert.equal(calls, first.rounds.length)
}
assert.equal(JSON.parse(storage.get('arena.strike.replays.v1')).length, 2)
console.log({
  fighters: roster.length,
  trials: roster.length * drills.length,
  duels: 108,
  longest,
  actions: actions.size,
})
