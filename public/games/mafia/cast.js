import { character, family, localCast, standIn } from '../../shared/model-names.js'

export { family, roster } from '../../shared/model-names.js'

// A replacement takes over the same character. Keep config.models for routing and usage.
export function castModels(match) {
  return match.config.cast_models || match.config.models
}

// Reserve the chosen faces before filling local seats. Keep legacy tables unchanged.
export function portraitSlots(models) {
  const keys = Object.values(models)
  if (!keys.some(standIn)) return {}
  const used = new Set(keys.map(character))
  const free = localCast.map((_, i) => i).filter(i => !used.has(localCast[i]))
  const slots = {}
  for (const [i, seat] of Object.keys(models).sort().entries()) {
    if (models[seat] && models[seat] !== 'local') continue
    const own = free.indexOf(i)
    if (own >= 0) slots[seat] = free.splice(own, 1)[0]
  }
  for (const seat of Object.keys(models).sort()) {
    if ((!models[seat] || models[seat] === 'local') && slots[seat] == null) slots[seat] = free.shift()
  }
  return slots
}

function shuffle(items) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[items[i], items[j]] = [items[j], items[i]]
  }
  return items
}

// Draw a family first, so a dozen endpoints for one model don't crowd out others.
export function randomLineup(options, count) {
  const groups = new Map()
  for (const key of new Set(options)) {
    if (!key.includes("|")) continue
    const group = family(key)
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group).push(key)
  }
  const pool = [...groups.values()].map(shuffle)
  const result = []
  if (!pool.length) return []
  const max = Math.max(...pool.map(g => g.length))
  for (let round = 0; result.length < count; round = (round + 1) % max) {
    for (const group of shuffle(pool.filter(g => round < g.length))) {
      result.push(group[round])
      if (result.length === count) break
    }
  }
  return result
}
