import { initIsland } from './island.js'
import { grid } from './perception.js'
import { meadow, residents, begin, tick, steps, rounds } from './town.js'
import { replays } from './replays.js'
import { startLife, dayTurns, continueLife, continuationTurns } from './life.js'

export const local = (mode) => mode === 'nearby' || mode === 'traces'
export const extended = (mode) => mode === 'lives' || local(mode)
export const isLife = (mode) => extended(mode) || mode === 'days' || mode === 'feast'
export const duration = (mode) => (extended(mode) ? continuationTurns : isLife(mode) ? dayTurns : rounds)
export function settlement(mode, world = meadow(mode === 'island'), seed = 906) {
  const actors = residents(Boolean(world.open))
  if (mode === 'island') initIsland(world, actors, seed)
  function replay(edition) {
    replays[edition].forEach((choices, i) => {
      begin(actors, choices)
      for (let k = 0; k < steps; k++) tick(world, actors, i + 1, k)
    })
  }
  // Carry the actual end of each previous period forward, including any stranded resident.
  if (isLife(mode)) {
    replay('team')
    startLife(world, actors)
  }
  if (extended(mode)) {
    replay('days')
    continueLife(world, actors)
  }
  if (local(mode)) {
    replay('lives')
    continueLife(world, actors, true)
  }
  if (mode === 'traces') {
    replay('nearby')
    continueLife(world, actors)
    world.life.signs = []
    for (const p of actors) p.trail = [grid(p)]
  }
  return { world, actors }
}
