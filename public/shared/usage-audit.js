import { formatTokens, tokenHTML } from './token-format.js'
import { english } from './locale.js'
import { escHtml as esc, shortModelName } from './providers-modal.js'
import { brandSvg, matchModelBrand } from '/logos.js'
import { money, reviewed, usdCny, billingSource } from './pricing.js'
import { auditCsv, dayKey, filterCalls, groupCalls, normalizeCall, summarize, usageTimeline } from './audit-data.js'

const tr = (zh, en) => (english ? en : zh)
const fmt = (n) => (n == null ? '—' : n.toLocaleString('en-US'))
const ratio = (n, d) => (d ? ((100 * n) / d).toFixed(1) + '%' : '—')
const failureText = (s) => s.failureRate == null ? '—' : s.failureRate.toFixed(2) + '%'
const duration = (n) => (n == null ? '—' : n.toFixed(2) + 's')
const amount = (cost) => cost.priced ? money(cost.CNY + cost.USD * usdCny) : '—'
const span = (text, cls = '') => `<span class="${cls}">${text}</span>`
const option = (value, text) => `<option value="${esc(value)}">${esc(text)}</option>`
const paths = {
  chart: 'M4 20V9m5 11V4m6 16v-7m5 7V6',
  trend: 'M3 4v16h18M6 15l5-6 4 3 6-8',
  local: 'M3 4h18v13H3zM8 21h8m-4-4v4',
  refresh: 'M20 5v6h-6M4 19v-6h6M4 9a8 8 0 0 1 15.8 1M20 15A8 8 0 0 1 4 14',
  export: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
  back: 'M20 12H4m7-7-7 7 7 7',
}
const icon = (name) =>
  `<svg class="au-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]}"/></svg>`
const PAGE = 30
const tabs = {
  model: tr('按模型', 'Models'),
  game: tr('按游戏', 'Games'),
  matchKey: tr('按对局', 'Matches'),
  day: tr('按日期', 'Days'),
  provider: tr('按渠道', 'Providers'),
  calls: tr('调用明细', 'Calls'),
}
const categories = {
  arena: 'AI VS AI',
  room: tr('真人 VS AI', 'Human vs AI'),
  debug: tr('调试测试', 'Tests & debugging'),
  other: tr('其他用量', 'Other usage'),
}
const fields = {
  category: tr('全部分类', 'All categories'),
  time: tr('时间范围', 'Period'),
  game: tr('全部来源', 'All sources'),
  provider: tr('全部渠道', 'All providers'),
  status: tr('全部状态', 'All statuses'),
}
const states = {
  ok: tr('成功', 'Success'),
  failed: tr('失败 / 降级', 'Failed / fallback'),
  unbilled: tr('成功未计价', 'Unpriced successes'),
  missing: tr('用量不全', 'Incomplete usage'),
  unpriced: tr('缺单价', 'No rate'),
  deleted: tr('对局已删除', 'Deleted match'),
}

const measures = {
  total: { name: 'Token', value: (s) => s.total, text: (s) => fmt(s.total) },
  count: { name: tr('调用', 'Calls'), value: (s) => s.count, text: (s) => fmt(s.count) },
  failureRate: { name: tr('失败率', 'Failure %'), value: (s) => s.failureRate, text: failureText, percent: true },
  cache: {
    name: tr('命中率', 'Cache %'),
    percent: true,
    value: (s) => (s.cacheInput ? (100 * s.cached) / s.cacheInput : null),
    text: (s) => ratio(s.cached, s.cacheInput),
  },
  cost: {
    name: tr('费用', 'Cost'),
    value: (s) => (s.cost.priced ? s.cost.CNY + s.cost.USD * usdCny : null),
    text: (s) => amount(s.cost),
  },
}
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumSignificantDigits: 3 })
const gameColors = new Map(Object.entries({
  starorbit: '#63bbff', tetris: '#a992ff', tank: '#ffae69', moto: '#ff6742', bubble: '#5ddbc3',
  mafia: '#ff798d', junqi: '#eed371', tycoon: '#afd872',
  mystery: '#edc187', hideseek: '#ff9865', island: '#49d5ce', wallstreet: '#e9b85c',
  strike: '#8898ff', life: '#36d6ac', wilds: '#79e1bd', windbell: '#ffb934', newworld: '#ffcf89', test: '#abb1c0',
}))

function gameShares(panel, groups, gameName) {
  const colors = groups.map((g) => gameColors.get(g.key) || '#9aa2af')
  const names = groups.map((g) => gameName(g.sample))
  const legend = groups.map((g, i) => {
    const title = `${names[i]} · ${fmt(g.total)} Token · ${amount(g.cost)}`
    return `<button data-game="${i}" title="${esc(title)}" aria-label="${esc(title)}">
      <i style="background:${colors[i]}"></i><span>${esc(names[i])}</span></button>`
  }).join('')
  const rings = ['total', 'cost'].map((key) => {
    const measure = measures[key]
    const values = groups.map(measure.value)
    const total = values.reduce((sum, v) => sum + (v ?? 0), 0)
    const leader = total ? values.indexOf(Math.max(...values)) : -1
    const label = key === 'total' ? 'Token' : tr('费用', 'Cost')
    let offset = 0
    const slices = values.map((value, i) => {
      if (!value) return ''
      const fraction = (100 * value) / total
      const start = offset
      offset += fraction
      return `<circle data-game="${i}" cx="50" cy="50" r="42" pathLength="100" stroke="${colors[i]}"
        stroke-dasharray="${fraction} 100" stroke-dashoffset="-${start}"/>`
    }).join('')
    const html = `<div class="au-ring">
      <strong>${label}</strong>
      <div class="au-donut">
        <svg aria-hidden="true" viewBox="0 0 100 100">
          <circle cx="50" cy="50" r="42" stroke="#ffffff12"/>${slices}
        </svg>
        <b></b><span></span>
      </div><small></small>
    </div>`
    return { html, values, total, leader, measure }
  })
  panel.innerHTML = `<div class="au-legend"><strong>${tr('游戏占比', 'Game shares')}</strong><div>${legend}</div></div>
    ${rings.map((r) => r.html).join('')}`
  const nodes = panel.querySelectorAll('.au-ring')
  function highlight(index) {
    for (const el of panel.querySelectorAll('[data-game]')) {
      el.classList.toggle('au-dim', index != null && Number(el.dataset.game) !== index)
    }
    rings.forEach(({ values, total, leader, measure }, j) => {
      const i = index ?? leader
      const value = values[i]
      const percent = value == null || !total ? '—' : value > 0 && value / total < 0.001 ? '＜0.1%' : ratio(value, total)
      const node = nodes[j]
      node.querySelector('b').textContent = percent
      node.querySelector('span').textContent = names[i] ?? (values.some((v) => v === 0) ? tr('合计为零', 'Zero total') : tr('暂无数据', 'No data'))
      const detail = node.querySelector('small')
      if (measure === measures.total) detail.innerHTML = tokenHTML(value)
      else detail.textContent = i < 0 ? '—' : measure.text(groups[i])
      node.style.setProperty('--share', colors[i] || 'var(--au-muted)')
    })
  }
  panel.onpointerover = panel.onfocusin = (event) => {
    const item = event.target.closest('[data-game]')
    if (item) highlight(Number(item.dataset.game))
  }
  panel.onpointerleave = panel.onfocusout = () => highlight()
  highlight()
}

function trend(points, metric) {
  const measure = measures[metric]
  const values = points.map((p) => (!p.count && !measure.percent ? 0 : measure.value(p)))
  if (!points.some((p, i) => p.count && values[i] != null)) {
    return span(points.length ? tr('暂无该指标数据', 'No reported data') : tr('暂无时间记录', 'No dated calls'), 'au-no-data')
  }
  const max = Math.max(...values)
  const unit = 10 ** Math.floor(Math.log10(max || 1))
  const top = measure.percent ? 100 : Math.ceil((max || 1) / unit) * unit
  const axis = (n) => metric === 'total' ? formatTokens(n) : (metric === 'cost' ? '¥' : '') + compact.format(n) + (measure.percent ? '%' : '')
  const grid = [0, 0.5, 1].map((v) => `<span style="bottom:${v * 100}%">${axis(v * top)}</span>`).join('')
  // Start a new path after an unreported value. A quiet interval and missing data differ.
  const segments = []
  const n = points.length
  const ticks = new Set([0, n - 1])
  const midnight = points.findIndex((p, i) => i && p.dayStart)
  for (let i = 1; i < 4; i++) {
    const index = ((n - 1) * i) / 4
    ticks.add(Math.abs(index - midnight) < n / 9 ? midnight : Math.round(index))
  }
  const targets = points.map((p, i) => {
    const value = values[i]
    const y = value == null ? 100 : 100 - (value / top) * 100
    if (value != null) {
      if (values[i - 1] == null) segments.push({ start: i, line: [] })
      segments.at(-1).line.push(`${i + 0.5},${y}`)
    }
    const tick = ticks.has(i) ? `<span class="au-tick">${p.tick}</span>` : ''
    const text = !p.count ? tr('无调用', 'No calls') : measure.text(p) +
      (metric === 'failureRate' ? ' · ' + fmt(p.failed) + '/' + fmt(p.count) : '')
    const side = i < n * 0.25 ? 'left' : i >= n * 0.75 ? 'right' : ''
    const dot = value != null && p.count ? '<i></i>' : ''
    return `<button data-point="${i}" style="--y:${y}%" ${p.count ? '' : 'disabled'}
      aria-label="${p.title} · ${measure.name} ${text}">${dot}${tick}
      <span class="au-tip ${side} ${y < 50 ? 'below' : ''}">${p.title}<b>${text}</b></span></button>`
  }).join('')
  const lines = segments.map(({ start, line }) => `
    <polygon fill="url(#au-fill)" points="${start + 0.5},100 ${line.join(' ')} ${start + line.length - 0.5},100"/>
    <polyline fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"
      vector-effect="non-scaling-stroke" points="${line.join(' ')}"/>`).join('')
  return `<div class="au-plot"><div class="au-grid">${grid}</div>
    <svg viewBox="0 0 ${n} 100" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id="au-fill" gradientUnits="userSpaceOnUse" x2="0" y2="100">
        <stop stop-color="currentColor" stop-opacity=".32"/><stop offset="1" stop-color="currentColor" stop-opacity=".02"/>
      </linearGradient></defs>${lines}
    </svg>${targets}</div>`
}

function select(name, options) {
  return `<select name="${name}" aria-label="${fields[name]}">${Object.entries(options)
    .map(([v, s]) => option(v, s))
    .join('')}</select>`
}

function heading(label, value, detail) {
  return `<div><span>${label}</span><b>${value}</b><small>${detail}</small></div>`
}

function priceNotice(s, link = false) {
  if (!s.unbilled) return ''
  const usage = fmt(s.unbilled - s.noRate)
  const rate = fmt(s.noRate)
  const detail = tr(
    `成功调用中，${usage} 次用量不全，${rate} 次缺单价。未计入费用估算。`,
    `The estimate excludes ${usage} successful calls with incomplete usage and ${rate} without a rate.`,
  )
  const notice = fmt(s.unbilled) + tr(' 次未计价', ' not priced')
  return link
    ? `<button class="au-warn" data-act="unbilled" title="${detail}">${notice} ›</button>`
    : `<span class="au-warn" title="${detail}">${notice}</span>`
}

function metrics(s, allowDrill) {
  return [
    heading(
      tr('总 Token', 'Total tokens'),
      tokenHTML(s.total),
      `${tr('输入', 'In')} ${tokenHTML(s.input)} · ${tr('输出', 'Out')} ${tokenHTML(s.output)}`,
    ),
    heading(
      tr('调用记录', 'Calls'),
      fmt(s.count),
      tr('成功 ', 'OK ') + fmt(s.count - s.failed),
    ),
    heading(
      measures.failureRate.name,
      span(failureText(s), s.failed ? 'au-error' : ''),
      tr('失败 / 降级 ', 'Failed / fallback ') + fmt(s.failed),
    ),
    heading(
      tr('缓存命中率', 'Cache hit rate'),
      ratio(s.cached, s.cacheInput),
      `${tokenHTML(s.cached)} / ${tokenHTML(s.cacheReports ? s.cacheInput : null)} ${tr('已报输入', 'reported input')}`,
    ),
    heading(
      s.cost.actual ? billingSource(s.cost, english) : tr('预估费用', 'Est. cost'),
      amount(s.cost),
      priceNotice(s, allowDrill) || tr('已计价 ', 'Priced ') + fmt(s.cost.priced) + ' / ' + fmt(s.count),
    ),
  ].join('')
}

function compileShell() {
  const download = tr('导出 CSV', 'Export CSV')
  const charts = tr('图表', 'Charts')
  const query = tr('搜索模型或 #局号', 'Model or #match')
  return `<header>
    <h2 id="au-heading">${icon('chart')}${tr('AI 用量审计', 'AI usage audit')}</h2>
    <button data-act="filters" aria-controls="au-filters" aria-expanded="false">${tr('筛选','Filter')}</button>
    <button data-act="charts" aria-label="${charts}" aria-expanded="true" aria-controls="au-charts">${icon('trend')}<span>${charts}</span></button>
    <button data-act="refresh" title="${tr('刷新', 'Refresh')}" aria-label="${tr('刷新', 'Refresh')}">${icon('refresh')}</button>
    <button data-act="export" aria-label="${download}" disabled>${icon('export')}<span>${download}</span></button>
  </header>
  <form class="au-filters" id="au-filters">
    ${select('time', {
      all: tr('全部时间', 'All time'),
      today: tr('今天', 'Today'),
      week: tr('近 7 天', 'Last 7 days'),
      month: tr('近 30 天', 'Last 30 days'),
      custom: tr('自定义日期', 'Custom dates'),
    })}
    ${select('category', { '': fields.category, ...categories })}
    ${select('game', { '': fields.game })}${select('provider', { '': fields.provider })}
    ${select('status', { '': fields.status, ...states })}
    <label class="au-exclude"><input type="checkbox" name="excludeDebug" value="1">${tr('排除调试', 'Exclude tests')}</label>
    <label>${icon('search')}<input name="query" type="search" maxlength="120" autocomplete="off" placeholder="${query}" aria-label="${query}"></label>
    <button type="reset">${tr('重置', 'Reset')}</button>
    <div class="au-dates" hidden>
      <input type="date" name="start" aria-label="${tr('开始日期', 'Start date')}"> –
      <input type="date" name="end" aria-label="${tr('截止日期', 'End date')}">
    </div>
  </form>
  <div class="au-scroll">
  <div class="au-metrics"></div>
  <div id="au-charts" hidden>
    <section class="au-trend">
      <div class="au-chart-head"><strong>${tr('用量趋势', 'Usage trend')}</strong><small></small>
        <div class="au-measures">${Object.entries(measures)
          .map(([key, m]) => `<button data-measure="${key}">${m.name}</button>`).join('')}</div>
      </div>
      <div class="au-series"></div>
    </section>
    <section class="au-rank"></section>
    <section class="au-games" aria-label="${tr('游戏占比', 'Game shares')}"></section>
  </div>
  <div class="au-tabs">${Object.entries(tabs)
    .map(([key, text]) => `<button data-tab="${key}">${text}</button>`)
    .join('')}</div>
  <div class="au-scope" hidden></div>
  <div class="au-list"></div>
  </div>
  <footer><span role="status"></span>
    <button data-act="prev" aria-label="${tr('上一页', 'Previous')}">‹</button><span class="au-number"></span>
    <button data-act="next" aria-label="${tr('下一页', 'Next')}">›</button>
  </footer>
  <details><summary>${tr('用量明细与计价说明', 'Usage and pricing')}</summary>
    <div class="au-breakdown"></div>
    <p>${tr(
      '失败率按筛选后的失败或降级次数除以调用次数计算，每次重试单独计数。排除调试会同时排除模型测试和已标记的调试调用。',
      'Failure rate counts failed or fallback calls divided by all filtered calls, including each retry. Exclude tests hides model tests and marked debug calls.',
    )}</p>
    <p>${tr(
      '含已记录的重试和失败，排除本地规则走法。审计启用后，模型测试和格斗教练也计入，删除对局仍保留用量。日期按浏览器时区，时间未知仅在全部时间显示。',
      'Includes recorded retries and failures. Excludes rule-based moves. From activation, tests and coaching count and usage survives match deletion. Dates use browser time. Undated entries appear under All time.',
    )}</p>
    <p>${tr(
      '缓存命中率仅用已报告缓存的输入计算。缓存已含在输入中，推理已含在输出中。缺失值显示为 —。费用占比按已计价金额计算，未报缓存按普通输入计。OpenRouter 优先使用平台回执，历史补算按最早已知价格估算。黄色提示仅统计成功但未计价的调用。',
      'Cache rate uses only reported cache data. Cached input and reasoning are included in input and output. A dash means unavailable. Cost shares use priced amounts. Unknown cache is priced as regular input. OpenRouter uses reported costs first. Backfills use the earliest known rate. Warnings count only successful unpriced calls.',
    )}</p>
    <p>${reviewed} · 1 USD ≈ ${usdCny} CNY</p>
  </details>`
}

export function mountUsageAudit(catalog, parent, loading, usage, initial, view = {}) {
  const sources = new Map(catalog.map((g) => [g.id, g.title]))
  sources.set('strike', tr('格斗教练', 'Fight coach'))
  sources.set('windbell', tr('风铃镇', 'Windbell'))
  sources.set('newworld', tr('美丽新世界', 'Brave New World'))
  sources.set('wilds', tr('云岬原野', 'Cloudcape'))
  sources.set('life', tr('AI 模拟人生', 'AI Life'))
  sources.set('test', tr('模型测试', 'Model test'))
  const gameName = (r) => sources.get(r.game) || r.game
  const root = document.createElement('section')
  root.id = 'usage-audit'
  root.setAttribute('aria-labelledby', 'au-heading')
  root.setAttribute('translate', 'no')
  root.innerHTML = compileShell()
  parent.replaceChildren(root)
  const $ = (selector) => root.querySelector(selector)
  const form = $('form')
  const controls = form.elements
  const scroll = $('.au-scroll')
  const list = $('.au-list')
  const charts = $('#au-charts')
  const games = $('.au-games')
  const chartToggle = $('[data-act=charts]')
  const status = $('[role=status]')
  const download = $('[data-act=export]')
  let calls = [],
    filtered = [],
    displayed = [],
    request,
    updated = '',
    ready = false
  let tab = view.tab ?? 'model',
    page = 0,
    scope = null,
    sort = view.sort ?? defaultSort(tab)
  let metric = view.metric ?? 'total',
    points = [],
    gameGroups = [],
    ranking = [],
    rankBy = view.rankBy ?? 'model'
  const filterButton = $('[data-act=filters]')
  const compact = matchMedia('(max-width: 720px)')
  function showCharts(on) {
    chartToggle.setAttribute('aria-expanded', String(on))
    chartToggle.querySelector('span').textContent = on ? tr('收起图表','Hide charts') : tr('看图表','Charts')
    chartToggle.setAttribute('aria-label',chartToggle.querySelector('span').textContent)
    root.classList.toggle('au-compact', !on)
    charts.hidden = !on
  }
  showCharts(view.charts ?? !compact.matches)
  function filterCount() {
    const tests = controls.category.value === 'debug'
    if (tests) controls.excludeDebug.checked = false
    controls.excludeDebug.disabled = tests
    const count = ['category','game','provider','status','query'].filter(key=>controls[key].value).length +
      Number(controls.time.value!=='all') + Number(controls.excludeDebug.checked)
    filterButton.textContent = tr('筛选','Filter') + (count ? ' · ' + count : '')
    $('.au-dates').hidden = controls.time.value !== 'custom'
  }
  function remember() {
    if (!ready) return
    Object.assign(view, { tab, metric, rankBy, sort, page:scope ? 0 : page, top:scope ? 0 : scroll.scrollTop,
      left:scroll.scrollLeft, filters:Object.fromEntries(new FormData(form)),
      charts:chartToggle.getAttribute('aria-expanded') === 'true' })
  }

  function defaultSort(currentTab) {
    return currentTab === 'calls' || currentTab === 'day'
      ? { by: 'key', dir: 'desc' }
      : { by: 'total', dir: 'desc' }
  }

  function initialDir(col, currentTab) {
    return col === 'key' && currentTab !== 'calls' && currentTab !== 'day' ? 'asc' : 'desc'
  }

  function sortRows(rows, currentTab, currentSort) {
    const { by, dir } = currentSort
    const sign = dir === 'asc' ? 1 : -1
    const isCalls = currentTab === 'calls'
    const num = (v) => (Number.isFinite(v) ? v : null)
    const val = (r) => {
      if (by === 'key') {
        if (isCalls) return r.created || 0
        if (currentTab === 'day') return r.key || null
        return label(r.sample, currentTab)
      }
      if (by === 'count') return isCalls ? Number(!!r.failed) : num(r.count)
      if (by === 'time') return isCalls ? num(r.seconds) : r.timed ? r.seconds / r.timed : null
      if (by === 'cost') return r.cost?.priced ? r.cost.CNY + r.cost.USD * usdCny : null
      return num(r[by])
    }
    const tie = (a, b) => {
      if (isCalls) return (b.created || 0) - (a.created || 0) || (b.seq || 0) - (a.seq || 0)
      if (by === 'failureRate' && a.count !== b.count) return b.count - a.count
      if (by === 'count' && b.failed !== a.failed) return (b.failed || 0) - (a.failed || 0)
      if (by === 'cached') {
        const aBase = a.cacheInput ?? a.input
        const bBase = b.cacheInput ?? b.input
        const aRate = aBase && a.cached != null ? a.cached / aBase : -1
        const bRate = bBase && b.cached != null ? b.cached / bBase : -1
        if (aRate !== bRate) return bRate - aRate
      }
      return (b.total ?? -1) - (a.total ?? -1) || (b.count || 0) - (a.count || 0)
    }
    return [...rows].sort((a, b) => {
      if (currentTab === 'matchKey') {
        // Keep historical totals without a match number below individual games.
        const unlinked = Number(a.sample.match == null) - Number(b.sample.match == null)
        if (unlinked) return unlinked
      }
      const av = val(a)
      const bv = val(b)
      if (av == null && bv == null) return tie(a, b)
      if (av == null) return 1
      if (bv == null) return -1
      let diff = 0
      if (typeof av === 'string' && typeof bv === 'string') {
        diff = av.localeCompare(bv, undefined, { numeric: true, sensitivity: 'base' })
      } else {
        diff = av - bv
        if (!diff && by === 'key' && isCalls) diff = (a.seq || 0) - (b.seq || 0)
      }
      return diff ? diff * sign : tie(a, b)
    })
  }

  function clearCharts() {
    points = ranking = gameGroups = []
    charts.hidden = chartToggle.hidden = true
    $('.au-series').replaceChildren()
    $('.au-rank').replaceChildren()
    games.onpointerover = games.onpointerleave = games.onfocusin = games.onfocusout = null
    games.replaceChildren()
    $('.au-trend small').textContent = ''
  }

  function clear() {
    request?.abort()
    calls = filtered = displayed = []
    scope = null
    ready = false
    download.disabled = true
    $('.au-metrics').replaceChildren()
    $('.au-scope').hidden = true
    $('.au-scope').replaceChildren()
    $('.au-breakdown').replaceChildren()
    $('.au-number').textContent = ''
    status.textContent = ''
    list.replaceChildren()
    clearCharts()
    $('[data-act=prev]').disabled = $('[data-act=next]').disabled = true
  }

  async function load({ controller = new AbortController(), first } = {}) {
    remember()
    const refreshing = ready
    request?.abort()
    request = controller
    scroll.setAttribute('aria-busy', 'true')
    $('[data-act=refresh]').setAttribute('aria-busy', 'true')
    if (!refreshing) {
      $('.au-metrics').innerHTML = loading.stats
      list.innerHTML = loading.rows(6)
    }
    status.textContent = tr('正在读取调用记录…', 'Loading usage…')
    try {
      const records = []
      let tag, cursor = ''
      do {
        const res = await (first || usage.page(controller.signal, cursor))
        first = null
        if (controller.signal.aborted) return
        if (!res) throw Error()
        if (res.status === 304 && !cursor && usage.snapshot) {
          calls = usage.snapshot.calls
          break
        }
        usage.snapshot = null
        if (res.status === 403) {
          clear()
          list.textContent = tr('登录已过期，请重新登录。', 'Session expired. Sign in again.')
          return
        }
        if (!res.ok) throw Error()
        // The initial validator covers the entire report, even across cursors.
        if (!cursor) tag = res.headers.get('ETag')
        const block = await res.json()
        if (controller.signal.aborted) return
        // Start the next request before pricing and grouping this page.
        if (block.next) first = usage.page(controller.signal, block.next)
        for (const values of block.rows) {
          const row = {}
          for (let i = 0; i < block.fields.length; i++) row[block.fields[i]] = values[i]
          records.push(normalizeCall(row))
        }
        if (!block.next) {
          calls = records.sort((a, b) => b.created - a.created || b.seq - a.seq)
          if (tag) usage.snapshot = { tag, calls }
        }
        cursor = block.next
        status.textContent = tr('已读取 ', 'Loaded ') + fmt(records.length)
      } while (cursor)
      for (const key of ['game', 'provider']) {
        const control = controls[key]
        const saved = control.value
        control.innerHTML =
          option('', fields[key]) +
          [...new Set(calls.map((r) => r[key]))]
            .sort()
            .map((v) => option(v, key === 'game' ? sources.get(v) || v : v))
            .join('')
        control.value = saved
        if (control.selectedIndex < 0) control.selectedIndex = 0
      }
      if (refreshing) remember()
      for (const [key,value] of Object.entries(view.filters ?? {})) {
        if (controls[key]?.type === 'checkbox') controls[key].checked = Boolean(value)
        else if (controls[key]) {
          controls[key].value = value
          if (controls[key].selectedIndex === -1) controls[key].selectedIndex = 0
        }
      }
      filterCount()
      scope = null
      updated = new Date().toLocaleTimeString(english ? 'en-GB' : 'zh-CN', { hour12: false })
      ready = true
      render()
      if (view.page) {
        page = Math.min(view.page, Math.max(0, Math.ceil(displayed.length/PAGE)-1))
        render(false)
      }
      scroll.scrollTop = view.top ?? 0
      scroll.scrollLeft = view.left ?? 0
    } catch {
      if (!controller.signal.aborted) {
        clear()
        list.textContent = tr('读取失败，请点击右上角刷新重试。', 'Could not load usage. Refresh to retry.')
      }
    } finally {
      if (request === controller) {
        scroll.removeAttribute('aria-busy')
        $('[data-act=refresh]').removeAttribute('aria-busy')
      }
    }
  }

  function label(r, by) {
    if (by === 'model') return r.name + ' · ' + r.provider
    if (by === 'provider') return r.provider
    if (by === 'day') return r.day || tr('时间未知', 'Undated')
    if (by !== 'matchKey') return gameName(r)
    if (r.category === 'room') {
      const number = r.match == null ? tr('未关联对局', 'Unlinked') : '#' + r.matchNumber
      return gameName(r) + ' · ' + categories.room + ' ' + number
    }
    if (r.match == null) return gameName(r) + ' · ' + categories[r.category]
    if (r.game === 'tank' && r.match < 0) return tr('坦克锦标赛', 'Tank tournament') + ' #' + (-r.match)
    return gameName(r) + ' #' + r.match + (r.deleted ? ' · ' + states.deleted : '')
  }

  function matchModels(models) {
    if (!models?.length) return ''
    const show = models.length > 6 ? models.slice(0, 5) : models
    const rest = models.length > 6 ? models.slice(5) : []
    const chips = show.map((m) => {
      const mark = m.model === 'local' ? icon('local') : brandSvg(matchModelBrand(m.name), 'au-brand-xs')
      const prov = m.provider && m.provider !== m.name ? `<em>${esc(m.provider)}</em>` : ''
      const tip = m.provider && m.provider !== m.name ? `${m.provider} / ${m.name}` : m.name
      return `<span class="au-mchip" title="${esc(tip)}">${mark}<b>${esc(shortModelName(m.name))}</b>${prov}</span>`
    })
    if (rest.length) {
      const tip = rest.map((m) => (m.provider && m.provider !== m.name ? `${m.provider} / ${m.name}` : m.name)).join('\n')
      chips.push(`<span class="au-mchip au-mchip-more" title="${esc(tip)}">+${rest.length}</span>`)
    }
    return `<span class="au-mchips">${chips.join('')}</span>`
  }

  function groupName(row, i) {
    const r = row.sample
    if (tab === 'matchKey') {
      const time = r.category === 'room' && r.match != null && r.day
        ? `<small>${esc(r.day)} ${esc(r.clock)}</small>` : ''
      const title = `<span class="au-match-title">${esc(label(r, tab))} <i>›</i></span>${time}`
      return `<button class="au-group au-group-match" data-group="${i}">${title}${matchModels(row.models)}</button>`
    }
    const mark = tab === 'model' ? brandSvg(matchModelBrand(r.name), 'au-brand') : ''
    const name = tab === 'model' ? esc(r.name) + '<small>' + esc(r.provider) + '</small>' : esc(label(r, tab))
    return `<button class="au-group" data-group="${i}">${mark}<span>${name}</span>›</button>`
  }

  function drawCharts() {
    const measure = measures[metric]
    charts.classList.toggle('au-failures', metric === 'failureRate')
    for (const button of charts.querySelectorAll('[data-measure]')) {
      button.setAttribute('aria-pressed', String(button.dataset.measure === metric))
    }
    const unknown = filtered.length - points.reduce((sum, p) => sum + p.count, 0)
    $('.au-trend small').textContent = unknown ? tr('时间未知 ' + fmt(unknown), fmt(unknown) + ' undated') : ''
    $('.au-series').innerHTML = trend(points, metric)
    rankBy = tab === 'calls' ? 'model' : tab
    const groups = rankBy === tab ? displayed : groupCalls(filtered, rankBy)
    ranking = groups
      .filter((r) => measure.value(r) != null)
      .sort((a, b) => measure.value(b) - measure.value(a) || b.count - a.count)
      .slice(0, 5)
    const max = measure.percent ? 100 : ranking.length ? measure.value(ranking[0]) : 0
    const bars = ranking.map((r, i) => {
      const model = rankBy === 'model'
      const title = label(r.sample, rankBy)
      const mark = r.sample.model === 'local' ? icon('local') : brandSvg(matchModelBrand(r.sample.name), 'au-brand')
      const name = model ? shortModelName(r.sample.name) : title
      const width = max ? (measure.value(r) / max) * 100 : 0
      const hint = esc(title) + (metric === 'failureRate' ? ' · ' + fmt(r.failed) + '/' + fmt(r.count) : '')
      return `<button data-rank="${i}" title="${hint}" aria-label="${hint} · ${measure.text(r)}${metric === 'total' ? ' Token' : ''}">
        <span>${model ? mark : ''}<span>${esc(name)}</span></span>
        <i><i style="width:${width}%"></i></i><b>${metric === 'total' ? tokenHTML(r.total, { inButton: true }) : measure.text(r)}</b></button>`
    }).join('')
    $('.au-rank').innerHTML = `<div class="au-chart-head"><strong>${tabs[rankBy]} · ${measure.name}</strong>
      <small>TOP 5</small></div>${bars || span(tr('暂无该指标数据', 'No reported data'), 'au-no-data')}`
  }

  function detailName(r) {
    const context = [
      label(r, 'matchKey'),
      r.turn != null ? 'T' + r.turn : '',
      r.seat,
      r.phase,
      '№' + r.seq,
    ].filter(Boolean)
    return `<div class="au-call">${esc(r.name)}<small>${esc(context.join(' · '))}</small>
      <small>${esc(r.provider)} · ${esc(r.day || '—')} ${esc(r.clock)}</small></div>`
  }

  function table(rows, start) {
    const details = tab === 'calls'
    const usage = details ? fmt : tokenHTML
    const cols = [
      ['key', details ? tr('模型 / 来源 / 时间', 'Model / Source / Time') : tabs[tab]],
      ['count', details ? tr('状态', 'Status') : tr('调用 / 失败', 'Calls / Failed')],
      ...(details ? [] : [['failureRate', measures.failureRate.name]]),
      ['total', 'Token'],
      ['input', tr('输入', 'Input')],
      ['cached', tr('缓存命中', 'Cached')],
      ['output', tr('输出', 'Output')],
      ['reasoning', tr('推理', 'Reasoning')],
      ['time', details ? tr('耗时', 'Time') : tr('平均耗时', 'Avg. time')],
      ['cost', tr('费用', 'Cost')],
    ]
    const head = cols.map(([key, title]) => {
      const active = sort.by === key
      const ariaSort = active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'
      return `<th aria-sort="${ariaSort}"><button type="button" class="au-sort${active ? ' is-active' : ''}" data-sort="${key}" data-dir="${active ? sort.dir : ''}"><span>${title}</span><i class="au-sort-mark" aria-hidden="true"></i></button></th>`
    }).join('')
    return `<table><thead><tr>${head}</tr></thead><tbody>${rows
      .map((r, i) => {
        const state = details
          ? span(r.failed ? states.failed : states.ok, r.failed ? 'au-error' : 'au-ok')
          : fmt(r.count) + ' / ' + span(fmt(r.failed), r.failed ? 'au-error' : '')
        const cacheInput = details ? r.input : r.cacheInput
        const cacheRate =
          r.cached != null && cacheInput ? '<small>' + ratio(r.cached, cacheInput) + '</small>' : ''
        const basis = billingSource(r.cost, english)
        const cells = [
          details ? detailName(r) : groupName(r, start + i),
          state,
          ...(details ? [] : [span(failureText(r), r.failed ? 'au-error' : 'au-ok')]),
          '<b>' + usage(r.total) + '</b>',
          usage(r.input),
          usage(r.cached) + cacheRate,
          usage(r.output),
          usage(r.reasoning),
          duration(details ? r.seconds : r.timed ? r.seconds / r.timed : null),
          amount(r.cost) + priceNotice(r) + (basis ? '<small class="au-basis">' + basis + '</small>' : ''),
        ]
        return '<tr>' + cells.map((value, j) => `<td data-col="${cols[j][0]}" data-label="${cols[j][1]}">${value}</td>`).join('') + '</tr>'
      })
      .join('')}</tbody></table>`
  }

  function render(reset = true, scrollTop = reset ? 0 : null) {
    if (!ready) return
    if (reset) {
      page = 0
      const filters = Object.fromEntries(new FormData(form))
      if (filters.time !== 'custom') {
        filters.start = filters.end = ''
        if (filters.time !== 'all') {
          const date = new Date()
          filters.end = dayKey(date)
          date.setDate(date.getDate() - { today: 0, week: 6, month: 29 }[filters.time])
          filters.start = dayKey(date)
        }
      }
      filtered = scope?.calls ?? filterCalls(calls, filters)
      displayed = sortRows(tab === 'calls' ? filtered : groupCalls(filtered, tab), tab, sort)
      if (scope || !filtered.length) {
        clearCharts()
      } else {
        chartToggle.hidden = false
        charts.hidden = chartToggle.getAttribute('aria-expanded') === 'false'
        if (!charts.hidden) {
          points = usageTimeline(filtered, filters.start, filters.end)
          gameGroups = tab === 'game' ? displayed : groupCalls(filtered, 'game')
          gameShares(games, gameGroups, gameName)
          drawCharts()
        }
      }
      const totals = summarize(filtered)
      $('.au-metrics').innerHTML = metrics(totals, !scope)
      $('.au-breakdown').innerHTML = [
        tr('已计价原币', 'Priced amounts') +
          ' ' +
          (totals.cost.priced ? money(totals.cost.CNY) + ' + ' + money(totals.cost.USD, '$') : '—'),
        ...(totals.cost.actual || totals.cost.snapshot ? [
          'OpenRouter ' + tr('平台实扣', 'reported') + ' ' + fmt(totals.cost.actual),
          tr('快照估算', 'Estimated') + ' ' + fmt(totals.cost.snapshot),
          tr('其中历史补算', 'Backfilled') + ' ' + fmt(totals.cost.retro),
          tr('缓存写入 Token', 'Cache writes') + ' ' + tokenHTML(totals.cost.written),
        ] : []),
        tr('推理 Token', 'Reasoning tokens') + ' ' + tokenHTML(totals.reasoning),
        tr('累计耗时', 'Total time') + ' ' + duration(totals.timed ? totals.seconds : null),
        tr('缓存未报', 'Cache unknown') + ' ' + fmt(totals.count - totals.cacheReports),
        tr('用量不全', 'Incomplete usage') + ' ' + fmt(totals.missing),
        tr('成功未计价', 'Unpriced successes') + ' ' + fmt(totals.unbilled),
        tr('失败未计价', 'Unpriced failures') + ' ' + fmt(totals.cost.missing + totals.cost.unpriced - totals.unbilled),
        tr('缺单价', 'No rate') + ' ' + fmt(totals.cost.unpriced),
      ]
        .map((s) => span(s))
        .join('')
      for (const node of root.querySelectorAll('[data-tab]')) {
        node.setAttribute('aria-pressed', String(node.dataset.tab === tab))
      }
      $('.au-scope').hidden = !scope
      $('.au-scope').innerHTML = scope
        ? `<button data-act="back">${icon('back')}${tabs[scope.by]}</button>${esc(scope.title)}`
        : ''
      download.disabled = !filtered.length
    }
    const start = page * PAGE
    const rows = displayed.slice(start, start + PAGE)
    list.innerHTML = rows.length
      ? table(rows, start)
      : `<div class="au-empty">${calls.length ? tr('没有符合筛选条件的记录', 'No matching calls') : tr('尚无调用记录', 'No calls recorded')}</div>`
    scroll.scrollLeft = 0
    const tableTop = list.offsetTop - $('.au-tabs').offsetHeight
    scroll.scrollTop = scrollTop == null ? tableTop : Math.min(scrollTop, tableTop)
    const count = displayed.length
    status.textContent =
      (count ? fmt(start + 1) + '–' + fmt(start + rows.length) + ' / ' + fmt(count) : '0') +
      ' · ' +
      tr('更新于 ', 'Updated ') +
      updated
    $('.au-number').textContent = page + 1 + ' / ' + Math.max(1, Math.ceil(count / PAGE))
    $('[data-act=prev]').disabled = !page
    $('[data-act=next]').disabled = start + PAGE >= count
  }

  function exportRows() {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([auditCsv(filtered)], { type: 'text/csv;charset=utf-8' }))
    link.download = 'ai-arena-usage-' + dayKey(new Date()) + '.csv'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }

  form.onsubmit = (e) => e.preventDefault()
  function change() {
    scope = null
    filterCount()
    render()
  }
  form.oninput = change
  // A native reset applies the default values after the reset event and its microtasks.
  form.onreset = () => requestAnimationFrame(change)
  root.onclick = (e) => {
    const item = e.target.closest('button, [data-game]')
    if (!item) return
    const { act, group, tab: nextTab, measure, rank, point, game, sort: sortBy } = item.dataset
    if (act === 'filters') {
      filterButton.setAttribute('aria-expanded', String(form.classList.toggle('au-open')))
      return
    }
    if (act === 'refresh') return load()
    if (!ready) return
    if (sortBy) {
      sort = sort.by === sortBy
        ? { by: sortBy, dir: sort.dir === 'desc' ? 'asc' : 'desc' }
        : { by: sortBy, dir: initialDir(sortBy, tab) }
      displayed = sortRows(displayed, tab, sort)
      page = 0
      render(false, scroll.scrollTop)
      $(`[data-sort="${sortBy}"]`)?.focus({ preventScroll: true })
      return
    }
    if (act === 'charts') {
      const expand = charts.hidden
      showCharts(expand)
      if (expand) {
        const current = page
        render(true)
        if (current) {
          page = current
          render(false)
        }
      }
      scroll.scrollTop = 0
      return
    }
    if (measure) {
      metric = measure
      return drawCharts()
    }
    if (act === 'export') return exportRows()
    if (act === 'prev' || act === 'next') {
      page += act === 'prev' ? -1 : 1
      return render(false)
    }
    if (nextTab) {
      tab = nextTab
      if (tab === 'calls') {
        showCharts(false)
        if (compact.matches) {
          form.classList.remove('au-open')
          filterButton.setAttribute('aria-expanded', 'false')
        }
      }
      sort = defaultSort(tab)
      scope = null
      return render(true, scroll.scrollTop)
    } else if (act === 'unbilled') {
      scope = { by: tab, sort, title: states.unbilled, calls: filtered.filter((r) => r.unbilled) }
      tab = 'calls'
      sort = defaultSort(tab)
    } else if (point != null) {
      const entry = points[point]
      scope = { by: tab, sort, title: entry.title, calls: entry.calls }
      tab = 'calls'
      sort = defaultSort(tab)
    } else if (group != null || rank != null || game != null) {
      const entry = game != null ? gameGroups[game] : rank != null ? ranking[rank] : displayed[group]
      const by = game != null ? 'game' : rank != null ? rankBy : tab
      scope = { by: tab, sort, title: label(entry.sample, by), calls: filtered.filter((r) => r[by] === entry.key) }
      tab = 'calls'
      sort = defaultSort(tab)
    } else if (act === 'back') {
      tab = scope.by
      sort = scope.sort
      scope = null
    } else return
    render()
  }
  load(initial)
  return () => {
    remember()
    clear()
    root.remove()
  }
}
