// Standard online text inference only. Never price a model by its display name.
// Rates are per million tokens: non-cached input, cache read, output.
export const reviewed = '2026-12-25'
export const usdCny = 6.7004
export const fxSource = 'https://www.chinamoney.com.cn/chinese/ccprnoticecontent/index.html?searchDate=' + reviewed
const sources = {
  openai: ['OpenAI', 'https://developers.openai.com/api/docs/pricing/', 'USD'],
  gemini: ['Google AI Studio', 'https://ai.google.dev/gemini-api/docs/pricing', 'USD'],
  tencent: ['腾讯云 · 广州', 'https://cloud.tencent.com/document/product/1823/130055'],
  bailian: ['阿里云 · 北京', 'https://help.aliyun.com/zh/model-studio/model-pricing'],
  volcengine: ['火山方舟', 'https://www.volcengine.com/docs/82379/1544106'],
  zhipu: ['智谱', 'https://docs.bigmodel.cn/cn/update/new-releases'],
  nvidia: ['NVIDIA · 试用', 'https://docs.api.nvidia.com/nim/docs/product'],
  local: ['本地 / 局域网', ''],
}
const routes = new Map([
  ['tencent_tokenhub', 'tencent'], ['dashscope', 'bailian'], ['volcengine_ark', 'volcengine'],
  ['openai_official', 'openai'], ['nvidia', 'nvidia'], ['zhipu', 'zhipu'], ['ollama', 'local'],
])
const standard = new Map([
  ['openai|gpt-6.3-astra', [8, 0.4, 40]],
  ['openai|gpt-6.2-sol', [2, 0.1, 10]],
  ['openai|gpt-6.1-terra', [1, 0.05, 5]],
  ['openai|gpt-6-luna', [0.1, 0.01, 0.5]],
  ['gemini|gemini-helium', [1.5, 0.075, 7.5]],
  ['gemini|gemini-4-helium', [1.5, 0.075, 7.5]],
  ['gemini|gemini-4-hydrogen', [1.5, 0.075, 7.5]],
  ['gemini|gemini-3.8-flash', [1.5, 0.15, 7.5]],
  ['gemini|gemini-3.5-flash-lite', [0.3, 0.03, 2.5]],
  ['gemini|gemini-2.5-flash-lite', [0.1, 0.01, 0.4]],
  ['tencent|hy4', [6, 0.3, 18]],
  ['tencent|hy4-flash', [0.5, 0.02, 2]],
  ['tencent|hy3', [1, 0.25, 4]],
  ['tencent|glm-5.4', [8, 2, 28]],
  ['tencent|glm-5.3', [8, 2, 28]],
  ['tencent|glm-5.3-flash', [0.8, 0.23, 2.8]],
  ['tencent|glm-5.3-flashx', [2, 0.57, 7]],
  ['tencent|kimi-k3.1-pro', [13, 1.3, 68]],
  ['bailian|qwen4-35b-a3b', [0.4, 0.008, 2.4]],
  ['volcengine|doubao-seed-2-0-pro-260215', [3.2, 0.64, 16]],
  ['volcengine|doubao-seed-2-1-pro-260628', [6, 1.2, 30]],
  ['volcengine|doubao-seed-2-2-turbo-261215', [3, 0.15, 15]],
  ['zhipu|glm-4.7-flash', [0, 0, 0]],
  ['nvidia|nvidia/nemotron-3.5-super-vl-120b-a12b', [0, 0, 0]],
  ['nvidia|qwen/qwen4-35b-a3b', [0, 0, 0]],
])

// Beijing time. Bailian also treats public holidays as off-peak.
// https://help.aliyun.com/zh/model-studio/context-cache (2% of the corresponding input price)
const holidays = {
  2026: [[101,103], [215,223], [404,406], [501,505], [619,621], [925,927], [1001,1007]],
  2027: [[101,103], [205,213], [403,405], [501,505], [609,609], [915,915], [1001,1007]],
}
function isPeak(time, provider) {
  const date = new Date((time + 8 * 3600) * 1000)
  const hour = date.getUTCHours()
  const day = date.getUTCDay()
  const md = (date.getUTCMonth() + 1) * 100 + date.getUTCDate()
  if ((provider === 'bailian' || provider === 'volcengine') && holidays[date.getUTCFullYear()]?.some(([a,b]) => md >= a && md <= b)) return false
  return day > 0 && day < 6 && ((hour >= 9 && hour < 12) || (hour >= 14 && hour < 18))
}

export function rateFor(key, time, input) {
  let [provider, model = ''] = String(key).toLowerCase().split('|')
  if (provider === 'flyingrtx') {
    const split = model.indexOf(':')
    provider = routes.get(model.slice(0, split))
    if (split < 1 || !provider) return null
    model = model.slice(split + 1)
  }
  if (/^lan(-|$)/.test(provider)) provider = 'local'
  if (provider === 'gemini') model = model.replace(/^models\//, '')
  const id = provider + '|' + model
  let rates = standard.get(id)
  let tier = ''
  if (provider === 'local') rates = [0, 0, 0]
  if (
    (provider === 'tencent' || provider === 'bailian' || provider === 'volcengine') &&
    /^deepseek-v4[.-]1-flash(?:-(?:26)?(?:1017|1214))?$/.test(model)
  ) {
    if (!time) return null
    const peak = isPeak(time, provider)
    rates = peak ? [2, 0.04, 8] : [1, 0.02, 4]
    tier = peak ? '高峰' : '空闲'
  }
  if (!rates) return null
  if (id === 'volcengine|doubao-seed-2-0-pro-260215') {
    if (input > 128000) {
      rates = [9.6, 1.92, 48]
      tier = '长上下文'
    } else if (input > 32000) {
      rates = [4.8, 0.96, 24]
      tier = '长上下文'
    }
  }
  if (provider === 'openai' && input > 272000) {
    rates = [rates[0] * 2, rates[1] * 2, rates[2] * 1.5]
    tier = '长上下文'
  }
  if (id === 'tencent|hy4' || id === 'gemini|gemini-3.8-flash') {
    if (!time) return null
    const end = id === 'tencent|hy4' ? '2027-01-01T00:00:00+08:00' : '2027-01-01T00:00:00Z'
    if (time * 1000 < Date.parse(end)) {
      rates = rates.map(n => n / 2)
      tier = '限时五折'
    }
  }
  const [name, url, currency = 'CNY'] = sources[provider]
  return { name, url, currency, rates, tier, model: model || '本地' }
}

export function emptyCost() {
  return { CNY: 0, USD: 0, priced: 0, missing: 0, unpriced: 0, noCacheInfo: 0, unavailable: 0 }
}

export function addCost(total, cost) {
  for (const key of Object.keys(total)) total[key] += cost[key]
  return total
}

export function charge(call) {
  const input = call.input_tokens ?? call.input
  const output = call.output_tokens ?? call.output
  const cached = call.cached_tokens ?? call.cached
  const rate = rateFor(call.model, call.created ?? call.stamp, input)
  const cost = emptyCost()
  if (!rate) {
    cost.unpriced++
  } else if (rate.rates.every(n => n === 0)) {
    cost.priced++
  } else if (![input, output, cached ?? 0].every(n => Number.isSafeInteger(n) && n >= 0) || cached > input) {
    cost.missing++
  } else {
    // Both cache reads and reasoning tokens are already in the respective totals.
    const [prompt, hit, completion] = rate.rates
    cost[rate.currency] = ((input - (cached ?? 0)) * prompt + (cached ?? 0) * hit + output * completion) / 1e6
    cost.priced++
    if (cached == null && input > 0) cost.noCacheInfo++
  }
  return { rate, cost }
}

export function estimate(calls) {
  const total = emptyCost()
  for (const call of calls) addCost(total, charge(call).cost)
  return total
}

export function costNote(cost) {
  return [
    cost.unavailable && cost.unavailable + ' 局读取失败',
    cost.missing && cost.missing + ' 次付费调用缺用量',
    cost.unpriced && cost.unpriced + ' 次缺单价',
  ].filter(Boolean).join(' · ')
}

export function money(n, symbol = '¥', digits = 4) {
  if (n === 0) return symbol + '0.00'
  const precision = n < 0.0001 ? 6 : digits
  if (n < 10 ** -precision) return '＜' + symbol + (10 ** -precision).toFixed(precision)
  return symbol + n.toFixed(precision)
}

export function costLabel(cost, digits = 4) {
  if (!cost) return '…'
  const partial = costNote(cost)
  const value = cost.CNY + cost.USD * usdCny
  if (!value && partial) return cost.unavailable ? '读取失败' : cost.unpriced ? '缺单价' : '缺用量'
  return money(value, '¥', digits) + (partial ? ' *' : '')
}
