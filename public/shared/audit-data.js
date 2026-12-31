import { charge, addCost, emptyCost, usdCny } from './pricing.js'

const known = (n) => Number.isSafeInteger(n) && n >= 0
const pad = (n) => String(n).padStart(2, '0')

export function dayKey(date) {
  return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-')
}

export function normalizeCall(row) {
  const model = row.model || ''
  const category = row.category ?? (row.debug ? 'debug' : row.match != null ? 'arena' : 'other')
  const matchNumber = category === 'room' && row.match < 0 ? -row.match : row.match
  const pipe = model.indexOf('|')
  const provider = pipe < 0 ? model || '—' : model.slice(0, pipe)
  const created = row.created ? new Date(row.created * 1000) : null
  const input = known(row.input) ? row.input : null
  const output = known(row.output) ? row.output : null
  const cached = known(row.cached) && input !== null && row.cached <= input ? row.cached : null
  const missing = input === null || output === null
  const { cost, rate } = charge(row)
  const total = !missing
    ? input + output
    : known(row.reported_total)
      ? row.reported_total
      : input !== null || output !== null
        ? (input ?? 0) + (output ?? 0)
        : null
  return {
    ...row,
    rateDate: rate?.asOf,
    model,
    provider,
    name: model.slice(pipe + 1) || '—',
    input,
    output,
    cached,
    missing,
    total,
    cost,
    // Zero-rate calls can be priced even when the model didn't report tokens.
    unbilled: row.failed ? 0 : cost.missing + cost.unpriced,
    noRate: row.failed ? 0 : cost.unpriced,
    day: created ? dayKey(created) : '',
    clock: created ? [created.getHours(), created.getMinutes(), created.getSeconds()].map(pad).join(':') : '',
    category,
    matchNumber,
    matchKey: JSON.stringify([category, row.game, row.match]),
  }
}

export function filterCalls(calls, filters) {
  const { category, game, provider, status, start, end, query = '', excludeDebug } = filters
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!category && !excludeDebug && !game && !provider && !status && !start && !end && !words.length) return calls.slice()
  return calls.filter((r) => {
    if (category && category !== r.category) return false
    if (excludeDebug && r.debug) return false
    if ((game && game !== r.game) || (provider && provider !== r.provider)) return false
    if ((start && r.day < start) || (end && (!r.day || r.day > end))) return false
    if (
      (status === 'failed' && !r.failed) ||
      (status === 'ok' && r.failed) ||
      (status === 'deleted' && !r.deleted) ||
      (status === 'unbilled' && !r.unbilled) ||
      (status === 'missing' && !r.missing) ||
      (status === 'unpriced' && !r.cost.unpriced)
    )
      return false
    return words.every((w) =>
      w.startsWith('#') ? r.match != null && ('#' + r.matchNumber).toLowerCase() === w : r.model.toLowerCase().includes(w),
    )
  })
}

export function summarize(rows) {
  const s = {
    count: rows.length,
    failed: 0,
    missing: 0,
    unbilled: 0,
    noRate: 0,
    seconds: 0,
    timed: 0,
    cost: emptyCost(),
    input: null,
    output: null,
    total: null,
    reasoning: null,
    cached: null,
    cacheInput: 0,
    cacheReports: 0,
  }
  for (const row of rows) {
    s.failed += Number(!!row.failed)
    s.missing += Number(row.missing)
    s.unbilled += row.unbilled
    s.noRate += row.noRate
    if (Number.isFinite(row.seconds)) {
      s.seconds += row.seconds
      s.timed++
    }
    for (const name of ['input', 'output', 'total', 'reasoning', 'cached']) {
      if (known(row[name])) s[name] = (s[name] ?? 0) + row[name]
    }
    // An absent cache field is not a reported miss.
    if (row.cached != null) {
      s.cacheInput += row.input
      s.cacheReports++
    }
    addCost(s.cost, row.cost)
  }
  // Keep full precision for sorting. Quiet intervals have no denominator.
  s.failureRate = s.count ? (100 * s.failed) / s.count : null
  return s
}

function groupModels(calls) {
  const map = new Map()
  for (const r of calls) {
    const id = r.model || '—'
    let entry = map.get(id)
    if (!entry) {
      entry = { model: r.model, provider: r.provider, name: r.name, total: 0, count: 0 }
      map.set(id, entry)
    }
    entry.total += known(r.total) ? r.total : 0
    entry.count++
  }
  return [...map.values()].sort((a, b) => b.total - a.total || b.count - a.count)
}

export function groupCalls(rows, by) {
  const groups = new Map()
  for (const r of rows) {
    if (!groups.has(r[by])) groups.set(r[by], [])
    groups.get(r[by]).push(r)
  }
  return Array.from(groups, ([key, calls]) => ({
    key,
    sample: calls[0],
    models: groupModels(calls),
    ...summarize(calls),
  })).sort((a, b) =>
    by === 'day' ? b.key.localeCompare(a.key) : b.total - a.total || b.count - a.count,
  )
}

// Treat local calendar days as consecutive integers, including across DST changes.
export function usageTimeline(rows, start, end) {
  const dated = rows.filter((r) => r.day)
  if (!dated.length) return []
  const day = (key) => Date.parse(key) / 86400000
  const date = (n) => new Date(n * 86400000).toISOString().slice(0, 10)
  const days = dated.map((r) => day(r.day))
  const first = start ? day(start) : days.reduce((a, b) => Math.min(a, b))
  const last = end ? day(end) : days.reduce((a, b) => Math.max(a, b))
  const hourly = last - first < 2
  // Bound the number of points even for a long custom range.
  const stride = Math.ceil((last - first + 1) / 90)
  const size = hourly ? (last - first + 1) * 24 : Math.ceil((last - first + 1) / stride)
  const bins = Array.from({ length: size }, () => [])
  dated.forEach((r, i) => {
    const offset = days[i] - first
    const index = hourly ? offset * 24 + Number(r.clock.slice(0, 2)) : Math.floor(offset / stride)
    bins[index].push(r)
  })
  const now = new Date()
  if (hourly && date(last) === dayKey(now)) {
    const elapsed = (last - first) * 24 + now.getHours() + 1
    while (bins.length > elapsed && !bins.at(-1).length) bins.pop()
  }
  // All time starts at the first observed hour. Explicit ranges keep their quiet hours.
  const skip = hourly && !start ? bins.findIndex((bin) => bin.length) : 0
  return bins.slice(skip).map((calls, index) => {
    const i = index + skip
    const from = first + (hourly ? Math.floor(i / 24) : i * stride)
    const to = Math.min(last, from + stride - 1)
    const clock = hourly ? pad(i % 24) + ':00' : ''
    const title = hourly ? date(from) + ' ' + clock : date(from) + (to > from ? ' – ' + date(to) : '')
    const dayStart = hourly && first !== last && i % 24 === 0
    const tick = hourly && !dayStart ? clock : date(from).slice(5).replace('-', '/')
    return { title, tick, dayStart, calls, ...summarize(calls) }
  })
}

function csvCell(value) {
  if (value == null) return ''
  let text = String(value)
  if (typeof value === 'string' && /^\s*[=+@-]/.test(text)) text = "'" + text
  return '"' + text.replaceAll('"', '""') + '"'
}

export function auditCsv(rows) {
  const fields = [
    'game',
    'seq',
    'match',
    'turn',
    'seat',
    'phase',
    'provider',
    'model',
    'created',
    'seconds',
    'failed',
    'deleted',
    'input',
    'cached',
    'output',
    'reasoning',
    'total',
    'missing',
    'category',
    'matchNumber',
  ]
  const lines = [
    [
      ...fields,
      'CNY',
      'USD',
      'USD_CNY',
      'estimated_CNY',
      'unpriced',
      'missing_usage_for_cost',
      'cache_assumed',
      'openrouter_reported',
      'openrouter_estimated',
      'openrouter_backfilled',
      'openrouter_cache_write_tokens',
      'openrouter_snapshot_unix',
    ].join(','),
  ]
  for (const r of rows) {
    const c = r.cost
    lines.push(
      [
        ...fields.map((k) => r[k]),
        c.priced ? c.CNY : null,
        c.priced ? c.USD : null,
        usdCny,
        c.priced ? (c.CNY + c.USD * usdCny).toFixed(9) : null,
        c.unpriced,
        c.missing,
        c.noCacheInfo,
        c.actual, c.snapshot, c.retro, c.written, r.rateDate,
      ]
        .map(csvCell)
        .join(','),
    )
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n'
}
