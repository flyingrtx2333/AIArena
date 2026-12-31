const assert = require('node:assert/strict')
const { test } = require('node:test')
const { charge, estimate, rateFor, costLabel, usdCny, billingSource, specialPrice } = require('../public/shared/pricing.js')
const { historyCosts } = require('../public/shared/history-costs.js')

const terra = 'openai|gpt-6.1-terra'
const hy = 'flyingrtx|tencent_tokenhub:hy4-flash'
const at = t => Date.parse(t + '+08:00') / 1000
const near = (n, expected) => assert.ok(Math.abs(n - expected) < 1e-10, n + ' vs ' + expected)

test('direct providers use exact IDs and only documented long-context tiers', () => {
  assert.deepEqual(rateFor('openai|gpt-5.4-2026-03-05', null, 272001).rates, [5, 0.5, 22.5])
  assert.deepEqual(rateFor('openai|gpt-5.4-mini', null, 272001).rates, [0.75, 0.075, 4.5])
  assert.deepEqual(rateFor('openai|gpt-4o-mini-2024-07-18').rates, [0.15, 0.075, 0.6])
  assert.equal(rateFor('openai|gpt-4o-mini-2099-01-01'), null)
  assert.equal(charge({model:'openai|gpt-5.5-pro', input:100000, cached:20, output:0}).cost.USD, 3)
  assert.deepEqual(rateFor('gemini|models/gemini-4-neon').rates, [3, 0.15, 15])
  assert.equal(rateFor('gemini|models/gemini-4-helium').reference, 'gemini-helium')
  assert.deepEqual(rateFor('gemini|models/gemini-3.1-pro-preview', null, 200000).rates, [2, 0.2, 12])
  assert.deepEqual(rateFor('gemini|gemini-3.1-pro-preview-customtools', null, 200001).rates, [4, 0.4, 18])
  const end = Date.parse('2027-01-01T00:00:00Z') / 1000
  for (const id of ['gemini-3.6-flash', 'gemini-3.8-flash']) {
    assert.deepEqual(rateFor('gemini|' + id, end - 1).rates, [0.75, 0.075, 3.75])
    assert.deepEqual(rateFor('gemini|' + id, end).rates, [1.5, 0.15, 7.5])
  }
})

test('separate media units and reference prices cannot turn into a text charge', () => {
  for (const key of ['openai|whisper-1', 'gemini|models/gemini-3.8-flash-tts', 'gemini|gemini-4-argon']) {
    assert.equal(rateFor(key), null)
    assert.ok(specialPrice(key, at('2026-12-26T10:00'), false).includes('$'))
    assert.equal(charge({model:key, input:1, output:1}).cost.unpriced, 1)
  }
  assert.equal(specialPrice('gemini|models/unknown', 1, false), '')
  assert.equal(specialPrice('other|whisper-1', 1, false), '')
})

test('match 9: apply cache discount before combining currencies', () => {
  const cost = estimate([
    { model: terra, input_tokens: 14840, output_tokens: 953, cached_tokens: 0 },
    { model: hy, input_tokens: 15081, output_tokens: 863, cached_tokens: 3904 },
  ])
  near(cost.USD, 0.019605)
  near(cost.CNY, 0.00739258)
  near(cost.USD * usdCny + cost.CNY, 0.138753922)
  assert.equal(costLabel(cost), '¥0.1388')
})

test('match 12: reasoning is already included, and billed fallback usage counts', () => {
  const cost = estimate([
    { model: 'flyingrtx|tencent_tokenhub:glm-5.4', input: 12732, output: 8022, cached: 64, reasoning_tokens: 6956, failed: 'fallback' },
    { model: 'openai|gpt-6-luna', input: 12091, output: 1379, cached: 0 },
  ])
  near(cost.CNY, 0.326088)
  near(cost.USD, 0.0018986)
  assert.equal(costLabel(cost), '¥0.3388')
})

test('match a provider and exact ID, never charge a different gateway by suffix', () => {
  assert.deepEqual(rateFor('gemini|models/gemini-3.5-flash-lite').rates, [0.3, 0.03, 2.5])
  assert.equal(rateFor('flyingrtx|unknown:hy4-flash'), null)
  assert.equal(rateFor('bailian|glm-5.4'), null)
  assert.equal(rateFor('openrouter|openai/gpt-6.1-terra').name, 'OpenRouter')
  assert.equal(rateFor('openrouter|unknown/gpt-6.1-terra'), null)
  assert.equal(rateFor('openai|gpt-6.1-terra-mock'), null)
  assert.equal(rateFor('tencent-intl|glm-5.4'), null)
  assert.equal(costLabel(estimate([{model:'local'}, {model:'lan-3070ti|x'}])), '¥0.00')
  assert.equal(costLabel(estimate([{model:hy}, {model:'local'}])), '缺用量')
  assert.equal(costLabel(estimate([{model:'other|x'}])), '缺单价')
  assert.equal(charge({model:terra,input:1,output:0,cached:2}).cost.missing, 1)
  const mixed = estimate([{model:terra,input:200,output:12},{model:hy}])
  assert.equal(mixed.noCacheInfo, 1)
  assert.equal(mixed.missing, 1)
  assert.ok(costLabel(mixed).endsWith('*'))
})

test('charge by request time, upstream, promo expiry and single-request length', () => {
  const ali = 'flyingrtx|dashscope:deepseek-v4.1-flash-1214'
  const tx = 'flyingrtx|tencent_tokenhub:deepseek-v4.1-flash-1017'
  for (const [time, price] of [['08:59',1],['09:00',2],['12:00',1],['14:00',2],['18:00',1]]) {
    for (const route of [ali,tx]) assert.equal(rateFor(route, at('2026-12-25T' + time)).rates[0], price)
  }
  assert.equal(rateFor(ali, at('2026-12-26T10:00')).tier, '空闲')
  assert.equal(rateFor(ali, at('2027-01-01T10:00')).tier, '空闲')
  assert.equal(rateFor(tx, at('2027-01-01T10:00')).tier, '高峰')
  assert.equal(rateFor('tencent|hy4', at('2026-12-31T23:59')).rates[0], 3)
  assert.equal(rateFor('tencent|hy4', at('2027-01-01T00:00')).rates[0], 6)
  assert.equal(rateFor('gemini|gemini-3.8-flash', at('2027-01-02T00:00')).rates[0], 1.5)
  assert.deepEqual(rateFor(terra, null, 272000).rates, [1,0.05,5])
  assert.deepEqual(rateFor(terra, null, 272001).rates, [2,0.1,7.5])
})

test('volcengine doubao/deepseek, bailian qwen4 and tencent kimi-k3.1-pro rates', () => {
  const pro20 = 'flyingrtx|volcengine_ark:doubao-seed-2-0-pro-260215'
  assert.deepEqual(rateFor(pro20, at('2026-12-26T12:00'), 1000).rates, [3.2, 0.64, 16])
  assert.deepEqual(rateFor(pro20, at('2026-12-26T12:00'), 32001).rates, [4.8, 0.96, 24])
  assert.deepEqual(rateFor(pro20, at('2026-12-26T12:00'), 128001).rates, [9.6, 1.92, 48])
  assert.deepEqual(rateFor('flyingrtx|volcengine_ark:doubao-seed-2-1-pro-260628').rates, [6, 1.2, 30])
  assert.deepEqual(rateFor('flyingrtx|volcengine_ark:doubao-seed-2-2-turbo-261215').rates, [3, 0.15, 15])
  assert.deepEqual(rateFor('flyingrtx|dashscope:qwen4-35b-a3b').rates, [0.4, 0.008, 2.4])
  assert.deepEqual(rateFor('flyingrtx|tencent_tokenhub:kimi-k3.1-pro').rates, [13, 1.3, 68])
  const arkDs1017 = 'flyingrtx|volcengine_ark:deepseek-v4-1-flash-261017'
  const arkDs1214 = 'flyingrtx|volcengine_ark:deepseek-v4-1-flash-261214'
  assert.deepEqual(rateFor(arkDs1017, at('2026-12-25T10:00')).rates, [2, 0.04, 8])
  assert.deepEqual(rateFor(arkDs1214, at('2026-12-26T10:00')).rates, [1, 0.02, 4])
  assert.equal(rateFor(arkDs1214, at('2027-01-01T10:00')).tier, '空闲')
})

test('history: per-call models, cache isolation and re-fetch after a new call', async t => {
  const rows = [{model:hy,input:200,output:20},{model:terra,input:200,output:20}]
  const request = t.mock.method(global, 'fetch', async () => ({ok:true,json:async()=>({by_match:{1:rows}})}))
  const matches = [{id:1,usage:{count:2}}]
  const first = await historyCosts('tetris', matches)
  assert.deepEqual(first.get(1), estimate(rows))
  await historyCosts('tetris', matches)
  assert.equal(request.mock.callCount(), 1)
  await historyCosts('tank', matches)
  rows.push({model:terra,input:50,output:10})
  matches[0].usage.count++
  assert.deepEqual((await historyCosts('tank', matches)).get(1), estimate(rows))
  assert.equal(request.mock.callCount(), 3)
})

test('history replaces prior versions and evicts old games without losing the current result', async t => {
  const calls = [{model:hy,input:20,output:10}]
  const fetch = t.mock.method(global, 'fetch', async () => ({ok:true, json:async () => ({rows:calls})}))
  const match = {id:9, created:1, usage:{count:1, tokens:30}}
  await historyCosts('bubble', [match], match, calls)
  await historyCosts('bubble', [match], {...match, created:2}, calls)
  assert.equal(fetch.mock.callCount(), 1)
  for (let id = 10; id < 523; id++) {
    await historyCosts('bubble', [], {...match, id}, calls)
  }
  const result = await historyCosts('bubble', [match, {...match, id:522}])
  assert.equal(fetch.mock.callCount(), 2)
  assert.deepEqual(result.get(9), estimate(calls))
  assert.deepEqual(result.get(522), estimate(calls))
})

test('legacy history reads stay separate, failed reads can retry, active data is reused', async t => {
  const call = {model:terra, input:100, output:20}
  const matches = [21,22,23].map(id => ({id, usage:{count:1}}))
  const ids = []
  t.mock.method(global, 'fetch', async path => {
    const id = Number(new URL(path, 'http://localhost').searchParams.get('id'))
    ids.push(id)
    if (id === 23 && ids.length === 2) throw Error('offline')
    return {ok:true, json:async () => ({rows:[{...call, input:id}]})}
  })
  const first = await historyCosts('mafia', matches, matches[0], [call])
  assert.deepEqual(first.get(21), estimate([call]))
  assert.deepEqual(first.get(22), estimate([{...call, input:22}]))
  assert.equal(costLabel(first.get(23)), '读取失败')
  const retry = await historyCosts('mafia', matches)
  assert.deepEqual(retry.get(23), estimate([{...call, input:23}]))
  assert.deepEqual(ids, [22,23,23])
})

test('owner audit counts retries, reported-only cache rates and partial costs', () => {
  const { normalizeCall, summarize, filterCalls, groupCalls, auditCsv } = require('../public/shared/audit-data.js')
  const base = {game:'tank',model:terra,match:1,input:100,output:50,reasoning:25,cached:30,created:1750000000,seconds:1}
  const calls = [base, {...base,failed:1,deleted:1,cached:null,game:'tetris'},
    {...base,match:2,model:'unknown',input:null,output:null,cached:null,reported_total:90,created:null},
  ].map(normalizeCall)
  const total = summarize(calls)
  assert.equal(total.total,390)
  assert.equal(total.reasoning,75)
  assert.equal(total.cacheInput,100)
  assert.equal(total.cached,30)
  assert.equal(total.cacheReports,1)
  assert.equal(total.failed,1)
  assert.equal(total.missing,1)
  assert.equal(total.cost.unpriced,1)
  assert.equal(total.cost.priced,2)
  assert.equal(total.cost.noCacheInfo,1)
  assert.equal(groupCalls(calls,'matchKey').length,3)
  assert.equal(filterCalls(calls,{query:'GPT #1',status:'failed'}).length,1)
  assert.equal(filterCalls(calls,{query:'',status:'deleted'})[0].game,'tetris')
  assert.equal(filterCalls(calls,{query:'',start:'2020-01-01'}).length,2)
  const csv = auditCsv([{...calls[0],seat:'=1+2',response:'PRIVATE',thought:'PRIVATE'}])
  assert(!csv.includes('PRIVATE'))
  assert(csv.includes("'=1+2"))
})

test('audit failure rates use filtered attempts, exact routes and nonempty time bins', () => {
  const { normalizeCall, summarize, filterCalls, groupCalls, usageTimeline } = require('../public/shared/audit-data.js')
  const created = new Date(2025, 0, 2, 9).getTime() / 1000
  const base = { game:'junqi', created, model:'other|shared', match:null }
  const calls = [
    base, { ...base, failed:1 }, { ...base, failed:1, debug:1 },
    { ...base, model:'other|second', created:created+7200 },
    { ...base, model:'openrouter|shared', failed:1 },
    { ...base, game:'test', failed:1, debug:1, created:created-86400 },
  ].map(normalizeCall)
  const all = filterCalls(calls, {query:'', start:'2025-01-02', end:'2025-01-02'})
  assert.equal(summarize(all).failureRate, 60)
  assert.equal(groupCalls(all, 'model').length, 3)
  assert.deepEqual(groupCalls(all, 'provider').map(g => g.failureRate), [50, 100])
  assert.equal(filterCalls(calls, {query:'', excludeDebug:true}).length, 4)
  const chosen = filterCalls(all, {query:'', provider:'other', excludeDebug:'1'})
  near(summarize(chosen).failureRate, 100 / 3)
  assert.deepEqual(groupCalls(chosen, 'model').map(g => g.failureRate), [50, 0])
  assert.deepEqual(usageTimeline(chosen).slice(0, 3).map(p => p.failureRate), [50, null, 0])
  assert.equal(summarize([]).failureRate, null)
})

test('audit warnings count only successful calls that could not be priced', () => {
  const { normalizeCall, summarize, groupCalls, filterCalls } = require('../public/shared/audit-data.js')
  const calls = [
    { model:'lan-3070ti|local-model' },
    { model:'flyingrtx|zhipu:glm-4.7-flash' },
    { model:terra, failed:1 },
    { model:terra, output:20 },
    { model:terra, input:100, output:20 },
    { model:'unknown', input:100, output:20 },
    { model:'unknown', failed:1 },
  ].map(normalizeCall)
  const total = summarize(calls)
  assert.equal(total.missing, 5)
  assert.equal(total.failed, 2)
  assert.equal(total.cost.priced, 3)
  assert.equal(total.cost.missing + total.cost.unpriced, 4)
  assert.equal(total.unbilled, 2)
  assert.equal(total.noRate, 1)
  assert.equal(groupCalls(calls, 'model').find(g => g.key === terra).unbilled, 1)
  assert.deepEqual(filterCalls(calls, {query:'',status:'unbilled'}), [calls[3], calls[5]])
})

test('audit trend preserves quiet hours, unknown values and the exact calls behind each point', () => {
  const { normalizeCall, usageTimeline } = require('../public/shared/audit-data.js')
  const row = { model:terra, input:100, output:20, cached:50 }
  const stamp = (d,h) => new Date(2024, 0, d, h).getTime() / 1000
  const calls = [
    { ...row, created:stamp(2, 0) },
    { ...row, created:stamp(2, 0), cached:null },
    { ...row, created:stamp(1, 22), input:null, output:null, cached:null },
    { ...row, created:null },
  ].map(normalizeCall)
  const points = usageTimeline(calls)
  assert.equal(points[0].title, '2024-01-01 22:00')
  assert.equal(points[0].count, 1)
  assert.equal(points[0].total, null)
  assert.equal(points[1].count, 0)
  assert.equal(points[2].tick, '01/02')
  assert.equal(points[2].total, 240)
  assert.equal(points[2].cacheInput, 100)
  assert.deepEqual(points[2].calls, calls.slice(0, 2))
  assert.deepEqual(usageTimeline([calls[3]]), [])
  const week = usageTimeline(calls, '2024-01-01', '2024-01-07')
  assert.deepEqual(week.map(p => p.count), [1,2,0,0,0,0,0])
  const year = usageTimeline(calls, '2024-01-01', '2024-12-31')
  assert.ok(year.length <= 90)
  assert.equal(year.reduce((sum, p) => sum + p.count, 0), 3)
})

test('OpenRouter exact IDs, historical pricing and reported zero', () => {
  const ds = 'openrouter|deepseek/deepseek-v4.1-flash-1214'
  const model = 'openrouter|tencent/hy4.1-flash'
  const stamp = at('2026-12-26T10:00')
  const cost = estimate([
    {model:ds, input:88748, output:2669, cached:0, stamp},
    {model, input:102545, output:2804, cached:0, stamp},
  ])
  near(cost.USD, 0.006024897)
  assert.equal(cost.retro, 2)
  const actual = charge({model, input:100, output:200, billing:{usd:0}}).cost
  assert.equal(actual.actual,1)
  assert.equal(actual.USD,0)
  assert.equal(billingSource(actual), '平台实扣')
  assert.equal(billingSource(estimate([{model,billing:{usd:.01}}, {model:terra,input:100,output:0}])), '实扣 + 估算')
  assert.equal(charge({model:'openrouter|openrouter/auto',billing:{usd:.125}}).cost.USD,.125)
  assert.equal(charge({model:'openrouter|openrouter/auto'}).cost.unpriced,1)
  assert.equal(charge({model:'openrouter|nvidia/nemotron-3.5-super-vl:free'}).cost.priced,1)
  assert.equal(charge({model, billing:{usd:-1}}).cost.missing,1)
  assert.equal(charge({model:terra, input:100, output:0, billing:{usd:23}}).cost.USD,.0001)
})

test('OpenRouter handles cache writes, time windows, context boundaries and partial tool receipts', () => {
  const model = 'openrouter|org/v1', stamp = Date.parse('2026-12-27T22:00:00Z')/1000
  const quote = {at: stamp-1, prices: {in:1, read:.1, write:2, out:8, reason:4, request:.01, tiers:[
    {utc_start:2000,utc_end:800,read:.2}, {min_prompt_tokens:100,in:2},{min_prompt_tokens:150,in:4}
  ]}}
  assert.equal(rateFor(model,stamp,100,quote).rates[0],1)
  assert.equal(rateFor(model,stamp,151,quote).rates[0],4)
  const row={model, stamp, input:100, output:20, reasoning:10, cached:30, billing:{write:20,quote}}
  near(charge(row).cost.USD,.01+(50+6+40+80+40)/1e6)
  assert.equal(charge({...row,cached:81}).cost.missing,1)
  const cost=charge({model,stamp,billing:{quote,parts:[
    {input:100,output:20,billing:{usd:.02}}, {input:100,output:0,cached:0}
  ]}}).cost
  near(cost.USD,.0301)
  assert.deepEqual([cost.actual,cost.snapshot,cost.priced],[1,1,1])
})

test('value comparison charges failed attempts, avoids double-counting reasoning, and separates routes', () => {
  const { valueRows } = require('../public/shared/value-data.js')
  const entry = { model: terra, game: 'tank', matches: 2, calls: 100, ok: 98, metered: 100, meteredOk: 98,
    input: 8000, output: 1800, cached: 2000, reasoning: 900 }
  const rows = [entry, { ...entry, model: 'openrouter|org/test' }, { ...entry, model: 'unrated|gpt-6.1-terra' },
    { ...entry, model: 'flyingrtx|zhipu:glm-4.7-flash' }, { ...entry, model: hy, metered: 95, meteredOk: 94 }]
  const data = { rows, asOf: 1798392000,
    quotes: { 'openrouter|org/test': { at: 1, prices: { in: 1, out: 2, reason: 3, request: .001 } } } }
  const map = new Map(valueRows(data, 'tank').map(row => [row.model, row]))
  assert.equal(map.get(terra).tokens, 100)
  near(map.get(terra).price, (6000 + 2000 * .05 + 1800 * 5) * usdCny / 1e6 * 100 / 98)
  near(map.get('openrouter|org/test').price, (.1 + (8000+900*5)/1e6) * usdCny * 100 / 98)
  assert.equal(map.get('unrated|gpt-6.1-terra').price, null)
  assert.equal(map.get('flyingrtx|zhipu:glm-4.7-flash').reason, 'free')
  assert.equal(map.get(hy).reason, 'missing')
  assert.ok(map.get(terra).value > 0)
  assert.equal(valueRows(data, 'tank', 99).find(r => r.model === terra).reason, 'rate')
  assert.equal(valueRows(data).find(r => r.model === terra).reason, 'oneGame')
})

test('value explains single-game participation separately from missing comparisons', () => {
  const { valueRows } = require('../public/shared/value-data.js')
  const entry = { model: terra, game: 'tank', matches: 2, calls: 60, ok: 60, metered: 60, meteredOk: 60,
    input: 6000, output: 600, cached: 0, reasoning: 0 }
  const rows = [entry, { ...entry, game: 'mafia' }]
  assert.equal(valueRows({ rows }, 'tank')[0].reason, 'peers')
  assert.equal(valueRows({ rows })[0].reason, 'peers')
  rows.push({ ...entry, model: 'openai|gpt-6-luna' })
  assert.equal(valueRows({ rows }).find(r => r.model === terra).reason, 'oneComparable')
  assert.ok(valueRows({ rows }, 'tank').every(r => r.value > 0))
  const sparse = rows.slice(0, 2).map(r => ({ ...r, calls: 25, ok: 25, metered: 25, meteredOk: 25 }))
  assert.equal(valueRows({ rows: sparse })[0].reason, 'small')
})

test('value uses same-game baselines, independent of match wins and prompt scale', () => {
  const { valueRows } = require('../public/shared/value-data.js')
  const rows = ['tank', 'mafia'].flatMap((game, i) => [terra, 'openai|gpt-6-luna'].map(model => ({
    game, model, matches: 3, calls: 60, metered: 60, ok: 60, meteredOk: 60,
    input: 5000 * (i ? 100 : 1), output: 2000 * (i ? 100 : 1), cached: 0, reasoning: 0,
    wins: model === terra ? 3 : 0,
  })))
  const [first, second] = valueRows({ rows })
  assert.equal(first.model, 'openai|gpt-6-luna')
  assert.equal(second.model, terra)
  assert.equal(first.matches, 6)
  near(first.value, valueRows({ rows }, 'tank')[0].value)
  const failed = valueRows({ rows: [{ ...rows[0], ok: 0, meteredOk: 0 }] })[0]
  assert.equal(failed.reason, 'failed')
  assert.equal(failed.price, null)
  assert.equal(failed.tokens, null)
})

test('average time weights games by timed attempts and leaves missing durations unranked', () => {
  const { valueRows } = require('../public/shared/value-data.js')
  const sample = { model: terra, matches: 1, calls: 10, ok: 9, metered: 0, meteredOk: 0, input: 0, output: 0 }
  const data = { rows: [
    { ...sample, game: 'tank', timed: 2, seconds: 10 },
    { ...sample, game: 'junqi', timed: 8, seconds: 16 },
    { ...sample, game: 'mafia' },
  ] }
  assert.equal(valueRows(data)[0].latency, 2.6)
  assert.equal(valueRows(data, 'tank')[0].latency, 5)
  assert.equal(valueRows(data, 'mafia')[0].latency, null)
})

test('audit separates room replays, live matches, unlinked usage and debug calls', () => {
  const { normalizeCall, filterCalls, groupCalls, auditCsv } = require('../public/shared/audit-data.js')
  const base = {game:'junqi',category:'room',model:terra,match:-7,input:11,output:3}
  const rows = [base, {...base,failed:1}, {...base,match:'R123ABC'}, {...base,match:null},
    {...base,category:'debug',match:null,debug:1}, {...base,category:'arena',match:7},
    {...base,category:'other',game:'strike',match:null}].map(normalizeCall)
  assert.equal(groupCalls(rows,'matchKey').length,6)
  assert.equal(filterCalls(rows,{category:'room'}).length,4)
  assert.equal(filterCalls(rows,{category:'debug'}).length,1)
  assert.equal(filterCalls(rows,{category:'other'}).length,1)
  assert.equal(filterCalls(rows,{category:'room',query:'#r123abc'}).length,1)
  const replay = filterCalls(rows,{category:'room',query:'#7',game:'junqi',excludeDebug:true})
  assert.equal(replay.length,2)
  assert.equal(groupCalls(replay,'matchKey')[0].total,28)
  assert.equal(filterCalls(rows,{category:'arena',query:'#7'}).length,1)
  assert.match(auditCsv(replay),/category,matchNumber/)
})
