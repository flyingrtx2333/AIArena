import { rateFor, usdCny } from './pricing.js'

// Reprice the measured workload at a common point in time. No account
// receipts, individual prompts or model-name-based price substitutions.
export function estimate(row, data) {
  if (data.public) return row.amount
  const { model, input, output, metered, cached, reasoning } = row
  if (!metered) return null
  const rate = rateFor(model, data.asOf, input / metered, data.quotes?.[model])
  if (!rate) return null
  const [prompt, read, completion] = rate.rates
  const amount = ((input - cached) * prompt + cached * read + output * completion +
    reasoning * ((rate.reason ?? completion) - completion)) / 1e6 + (rate.request || 0) * metered
  return amount * (rate.currency === 'USD' ? usdCny : 1)
}

function median(values) {
  values.sort((a, b) => a - b)
  const mid = Math.floor(values.length / 2)
  return (values[mid] + values[values.length - 1 - mid]) / 2
}

function metrics(r) {
  r.rate = r.ok / r.calls
  r.tokens = r.meteredOk ? (r.input + r.output) / r.meteredOk : null
  r.price = r.meteredOk && r.amount != null ? 100 * r.amount / r.meteredOk : null
  r.complete = r.meteredOk === r.ok && r.metered >= r.calls * .95
}

const comparable = part => part.calls >= 30 && part.complete && part.price > 0

function comparisonReason(game, parts, samples) {
  if (game === 'all') {
    if (parts.length === 1) return 'oneGame'
    if (samples.length === 1) return 'oneComparable'
  }
  if (samples.length) return ''
  return parts.some(comparable) ? 'peers' : 'small'
}

export function valueRows(data, game = 'all', minimum = 98) {
  const games = new Map(), models = new Map()
  for (const row of data.rows) {
    if (game !== 'all' && game !== row.game) continue
    const part = { ...row, amount: estimate(row, data) }
    metrics(part)
    if (!games.has(row.game)) games.set(row.game, [])
    games.get(row.game).push(part)
    if (!models.has(row.model)) models.set(row.model, { model: row.model, parts: [] })
    models.get(row.model).parts.push(part)
  }
  // Establish baselines before search. A short Tetris request should not
  // outrank a board analysis just because its prompt is much shorter.
  for (const parts of games.values()) {
    const peers = parts.filter(comparable)
    if (peers.length < 2) continue
    const tokens = median(peers.map(p => p.tokens))
    const price = median(peers.map(p => p.price))
    for (const p of peers) p.relative = Math.sqrt((tokens / p.tokens) * (price / p.price))
  }
  const rows = [...models.values()]
  for (const row of rows) {
    const { parts } = row
    for (const key of ['matches', 'calls', 'ok', 'metered', 'meteredOk', 'input', 'output', 'amount']) {
      row[key] = parts.reduce((n, p) => n + p[key], 0)
    }
    row.timed = parts.reduce((n, p) => n + (p.timed || 0), 0)
    row.latency = row.timed ? parts.reduce((n, p) => n + (p.seconds || 0), 0) / row.timed : null
    if (parts.some(p => p.amount == null && p.metered)) row.amount = null
    metrics(row)
    const samples = parts.filter(p => p.relative)
    const weight = samples.reduce((sum, p) => sum + p.calls, 0)
    row.reason = !row.ok ? 'failed' : !row.complete ? 'missing' : row.price == null ? 'unknown'
      : !row.price ? 'free' : row.calls < 50 || row.matches < 2 ? 'small'
      : row.rate < minimum / 100 ? 'rate' : comparisonReason(game, parts, samples)
    if (!row.reason) {
      row.value = Math.exp(samples.reduce((sum, p) => sum + p.calls * Math.log(p.relative), 0) / weight)
    }
  }
  rows.sort((a, b) => (b.value || 0) - (a.value || 0) || b.calls - a.calls || a.model.localeCompare(b.model))
  return rows
}
