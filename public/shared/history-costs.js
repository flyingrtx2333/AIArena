import { historySummary } from './usage-data.js'
import { emptyCost, costLabel, costNote, billingNote } from './pricing.js'

// One game per page. Keep only totals, never prompts or responses.
const cache = new Map()
const LIMIT = 512
const version = m => [m.created, m.seed, m.usage?.count, m.usage?.tokens, m.usage?.cached].join(':')
let pending = Promise.resolve()

function remember(game, match, summary) {
  // A long-running game gets one entry even as new model calls arrive.
  const id = game + ':' + match.id
  cache.delete(id)
  cache.set(id, { version: version(match), summary })
  if (cache.size > LIMIT) cache.delete(cache.keys().next().value)
}

async function load(game, matches) {
  const endpoint = '/api/games/' + game + '/calls'
  const result = new Map()
  const needed = []
  for (const m of matches) {
    const saved = cache.get(game + ':' + m.id)
    if (!m.usage?.count) result.set(m.id, historySummary([]))
    else if (saved && saved.version === version(m)) result.set(m.id, saved.summary)
    else needed.push(m)
  }
  let batchSize = 40
  while (needed.length) {
    const batch = needed.splice(0, batchSize)
    const params = new URLSearchParams({ usage: '1' })
    for (const m of batch) params.append('id', m.id)
    try {
      const res = await fetch(endpoint + '?' + params, { signal: AbortSignal.timeout(20000) })
      if (!res.ok) throw new Error()
      const { by_match: groups, rows } = await res.json()
      // A server started before the batch endpoint serves only the first ID.
      if (!groups && Array.isArray(rows)) {
        batchSize = 1
        needed.unshift(...batch.splice(1))
      }
      for (const m of batch) {
        const calls = groups ? groups[m.id] : rows
        if (!Array.isArray(calls) || calls.length !== m.usage.count) continue
        const summary = historySummary(calls)
        remember(game, m, summary)
        result.set(m.id, summary)
      }
    } catch {
      // Leave failed reads uncached so reopening a panel retries them.
    }
    for (const m of batch) {
      if (!result.has(m.id)) result.set(m.id, { cost:{ ...emptyCost(), unavailable: 1 } })
    }
  }
  return result
}

export function historySummaries(game, matches, current, calls) {
  if (current && calls && current.usage?.count === calls.length) {
    remember(game, current, historySummary(calls))
  }
  // Polls, filtering and opening two different panels can overlap.
  pending = pending.catch(() => {}).then(() => load(game, matches))
  return pending
}

export async function historyCosts(game, matches, current, calls) {
  const summaries = await historySummaries(game, matches, current, calls)
  return new Map([...summaries].map(([id, item]) => [id, item.cost]))
}

export function fillHistoryCosts(container, game, matches) {
  const cells = container.querySelectorAll('[data-match-cost]')
  if (!cells.length) return
  historyCosts(game, matches).then(costs => {
    for (const node of cells) {
      const cost = costs.get(Number(node.dataset.matchCost))
      if (!cost) continue
      node.textContent = costLabel(cost)
      node.title = [costNote(cost), billingNote(cost), cost.noCacheInfo && '未报缓存的输入按原价估算'].filter(Boolean).join(' · ') || '按公开单价估算'
      node.setAttribute('aria-label', '预估费用 ' + node.textContent + '，' + node.title)
    }
  })
}
