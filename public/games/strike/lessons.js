import { J, K, H, I, D, R, L, S, U, moves } from './moves.js'
import { Fight } from './engine.js'

// A trial is recorded only if every cancel connects on an ordinary training opponent.
// Each command is entered through the same button masks used for real fights.
export const drills = [
  ['近身四段', 'J · J · U · ↓ ↙ ← I', [[J], [J], [H], [D, L | D, L | I]]],
  ['下段起手', '↓ K · U · ↓ ↙ ← J · J · J', [[D | K], [H], [D, D | L, L | J], [J], [J]]],
  ['浮空追击', 'J · ↓ U · → ↓ ↘ U', [[J], [D | H], [R, D, R | D | H]]],
  ['空中切入', '跳 I · J · U · ↓ ↙ ← I', [[U], [I], [J], [H], [D, L | D, L | I]]],
  ['跳跃追击', 'J · ↓ U · ↗ J · I', [[J], [D | H], [U | R | J], [I]]],
  ['超杀取消', 'J · J · U · O', [[J], [J], [H], [S]]],
  ['专属技连段', 'J · → K · U · ↓ ↙ ← I', [[J], [R | K], [H], [D, L | D, L | I]]],
]
export function demo(id, ids) {
  const commands = drills[id][2]
  const sim = new Fight(ids, true)
  sim.players[0].x = 655
  sim.players[1].x = 755
  const frames = []

  for (const [index, list] of commands.entries()) {
    if (index) {
      let wait = 0
      while (wait++ < 95) {
        const p = sim.players[0]
        if (
          id === 3 && index === 1
            ? p.vy < 0 && p.y < 120
            : id === 3 && index === 2
              ? !p.y && p.act === 'idle'
              : p.contact && p.hit.size === moves[p.act]?.hits.length && !sim.freeze
        )
          break
        sim.step([id === 3 && index === 1 ? U : 0, 0])
        frames.push(id === 3 && index === 1 ? U : 0)
      }
    }
    for (const v of list) {
      sim.step([v, 0])
      frames.push(v)
    }
    sim.step([0, 0])
    frames.push(0)
  }
  for (let n = 0; n < 100; n++) sim.step([0, 0])
  return { frames, hits: sim.players[0].high }
}
