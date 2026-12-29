import { charge, emptyCost, addCost, usdCny } from './pricing.js'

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

export function currentUsage(calls, usageOnly = false) {
  const rows = calls.map(r => ({
    seat:r.seat || '?', model:r.model || 'local', turn:r.turn, seq:r.seq, phase:r.phase,
    day:r.day, created:r.created, attempt:r.attempt, send:r.send, retry:r.attempt>1 || r.send>1,
    cost:usageOnly ? null : charge(r).cost, count:1, failed:r.failed ? 1 : 0, error:r.failed, seconds:r.seconds,
    input:r.input_tokens ?? 0, output:r.output_tokens ?? 0, cached:r.cached_tokens ?? 0,
    cacheReported:Number.isInteger(r.cached_tokens), reasoning:r.reasoning_tokens ?? 0,
    missing:r.model !== 'local' && (r.input_tokens == null || r.output_tokens == null) ? 1 : 0,
  }))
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

export function historyUsage(matches,costs) {
  const models = matches.map(m => ({
    ...m.usage, input:m.usage?.input ?? 0, output:m.usage?.output ?? 0,
    count:m.usage?.count ?? 0, cached:m.usage?.cached ?? 0, failed:m.usage?.failed ?? 0,
    turn:m.id, latest:m.latest, cost:costs?.get(m.id),
    // Older history snapshots only store the sum. Don't infer a reported
    // zero from a zero sum when no cache information was recorded.
    cacheReported:!!m.usage?.cached || (!!m.usage?.input && !!costs?.get(m.id)?.priced && !costs.get(m.id).noCacheInfo),
  }))
  return { total:sum(models), models, columns:timeline([...models].sort((a,b) => a.turn-b.turn)) }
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
