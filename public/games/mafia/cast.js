import cast from './cast.json' with { type: 'json' }

const families = Object.entries(cast.families).map(([alias, source]) => [alias, new RegExp(source, 'i')])
export function family(key) {
  const id = key.replace(/:(?:latest|\d+(?:\.\d+)?[bm]\b.*)$/i, '').split(/[|/:]/).pop().trim()
  return families.find(([, re]) => re.test(id))?.[0] || id.match(/^[a-zA-Z\u4e00-\u9fff]{2,12}/)?.[0].toLowerCase() || '玩家'
}

export function roster(models) {
  const taken = new Set()
  return Object.fromEntries(Object.entries(models).sort().map(([seat, key]) => {
    const base = key && key !== 'local' ? family(key) : cast.locals[seat.charCodeAt(0)-65]
    const choices = cast.variants[base] || cast.prefixes.map(p => p + base)
    const name = choices.find(n => !taken.has(n))
    taken.add(name)
    return [seat, name]
  }))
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
