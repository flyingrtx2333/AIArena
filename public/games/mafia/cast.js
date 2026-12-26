import { family } from '../../shared/model-names.js'

export { family, roster } from '../../shared/model-names.js'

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
    const group = family(key)
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group).push(key)
  }
  const pool = [...groups.values()].map(shuffle)
  const result = []
  if (!pool.length) return Array(count).fill('local')
  const max = Math.max(...pool.map(g => g.length))
  for (let round = 0; result.length < count; round = (round + 1) % max) {
    for (const group of shuffle(pool.filter(g => round < g.length))) {
      result.push(group[round])
      if (result.length === count) break
    }
  }
  return result
}
