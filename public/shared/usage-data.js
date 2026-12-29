import { charge, emptyCost, addCost, usdCny } from './pricing.js'
import { routeKey } from './model-names.js'

export const yuan = c => c ? c.CNY + c.USD * usdCny : 0
export const tokens = row => row.input + row.output

function sum(rows) {
  const total = { cost:emptyCost(), cacheReported:false }
  for (const key of ['count','failed','seconds','input','output','reasoning','cached','missing']) {
    total[key] = rows.reduce((n,r) => n + (Number(r[key]) || 0), 0)
  }
  for (const row of rows) {
    if (row.cost && total.cost) addCost(total.cost,row.cost)
    else total.cost = null
    if (row.cacheReported) total.cacheReported = true
  }
  return total
}

function groups(rows, key) {
  const map = new Map()
  for (const row of rows) {
    const id = key(row)
    if (!map.has(id)) map.set(id,[])
    map.get(id).push(row)
  }
  return [...map.values()]
}

function timeline(entries) {
  // Adjacent turns or matches share a column in long games. Keep the original
  // IDs so a drill-down never relies on consecutive IDs or on array positions.
  const step = Math.ceil(entries.length / 40)
  const columns = []
  for (let i = 0; i < entries.length; i += step) {
    const bucket = entries.slice(i,i+step)
    const ids = bucket.map(r => r.turn)
    columns.push({ ...sum(bucket), ids, label:ids.length === 1 ? String(ids[0]) : ids[0] + '–' + ids.at(-1) })
  }
  return columns
}

export function callStatus(r) {
  if (r.degraded || String(r.failed || '').endsWith(' · 本地接管')) return 'degraded'
  return r.failed ? 'failed' : 'success'
}

// Both the batch ledger and live calls use this projection. Bill each call
// before grouping so time-based tiers and reported charges remain exact.
function meter(r, usageOnly = false) {
  const input = r.input_tokens ?? r.input, output = r.output_tokens ?? r.output
  const cached = r.cached_tokens ?? r.cached
  const status = callStatus(r)
  return {
    model:routeKey(r.model) || 'local', status, count:1, failed:Number(status !== 'success'),
    cost:usageOnly ? null : charge(r).cost, seconds:r.seconds,
    input:input ?? 0, output:output ?? 0, cached:cached ?? 0,
    cacheReported:Number.isInteger(cached), reasoning:r.reasoning_tokens ?? r.reasoning ?? 0,
    missing:r.model !== 'local' && (input == null || output == null) ? 1 : 0,
  }
}

export function historySummary(calls) {
  const rows = calls.map(r => meter(r))
  const parts = groups(rows,r => r.status + '|' + r.model).map(group => ({
    ...sum(group), model:group[0].model, status:group[0].status,
  }))
  return { cost:sum(rows).cost, parts }
}

export function currentUsage(calls, usageOnly = false, include = null, game = '') {
  // Identify retries in the original chronology, even when the first attempt
  // is hidden by the status filter.
  const attempts = new Set()
  const rows = []
  for (const r of calls) {
    let retry = r.attempt > 1 || r.send > 1
    if (game === 'tetris') {
      const key = [r.turn,r.seat,r.model].join(':')
      retry = attempts.has(key)
      attempts.add(key)
    }
    const row = meter(r, usageOnly)
    if (include && !include(row)) continue
    rows.push({ ...row, seat:r.seat || '?', turn:r.turn, seq:r.seq, phase:r.phase,
      day:r.day, created:r.created, attempt:r.attempt, send:r.send, retry, error:r.failed })
  }
  const models = groups(rows,r => r.seat + '|' + r.model)
    .map(group => ({
      ...sum(group), seat:group[0].seat, model:group[0].model,
      failedSeconds:group.reduce((n,r)=>r.failed ? n + (Number(r.seconds) || 0) : n,0),
      longest:group.reduce((n,r)=>Math.max(n,Number(r.seconds) || 0),0),
    }))
    .sort((a,b) => tokens(b) - tokens(a) || a.seat.localeCompare(b.seat))
  const turns = groups(rows,r => r.turn).map(g => ({ ...sum(g), turn:g[0].turn })).sort((a,b) => a.turn-b.turn)
  return { total:sum(models), models, calls:rows.reverse(), columns:timeline(turns) }
}

export function historyUsage(matches, summaries, include = null) {
  const models = []
  let unavailable = 0
  for (const m of matches) {
    const item = summaries?.get(m.id)
    if (item?.cost.unavailable) unavailable++
    let usage
    if (item?.parts) {
      const parts = include ? item.parts.filter(include) : item.parts
      if (include && !parts.length) continue
      usage = sum(parts)
    } else {
      // A whole-match total is never a valid substitute for filtered calls.
      if (include) continue
      usage = { input:0, output:0, count:0, cached:0, failed:0, ...m.usage,
        cost:item?.cost, cacheReported:!!m.usage?.cached }
    }
    models.push({ ...usage, turn:m.id, latest:m.latest })
  }
  return { total:sum(models), models, unavailable,
    columns:timeline([...models].sort((a,b) => a.turn-b.turn)) }
}

export function shares(rows,metric) {
  const value = r => metric === 'cost' ? yuan(r.cost) : metric === 'tokens' ? tokens(r) : r.count
  const ordered = rows.map(r => ({ ...r, value:value(r) })).sort((a,b) => b.value-a.value)
  const total = ordered.reduce((n,r) => n+r.value,0)
  if (!total) return []
  if (ordered.length > 6) {
    const rest = ordered.splice(5)
    ordered.push({ ...sum(rest), name:'其他', color:'#8190a8', value:rest.reduce((n,r) => n+r.value,0) })
  }
  return ordered.map(r => ({ ...r, fraction:r.value / total }))
}
