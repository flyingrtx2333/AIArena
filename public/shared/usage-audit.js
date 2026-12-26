import { english } from './locale.js'
import { escHtml as esc } from './providers-modal.js'
import { brandSvg, matchModelBrand } from '/logos.js'
import { money, reviewed, usdCny } from './pricing.js'
import { auditCsv, dayKey, filterCalls, groupCalls, normalizeCall, summarize } from './audit-data.js'

const tr = (zh, en) => (english ? en : zh)
const fmt = (n) => (n == null ? '—' : n.toLocaleString('en-US'))
const ratio = (n, d) => (d ? ((100 * n) / d).toFixed(1) + '%' : '—')
const duration = (n) => (n == null ? '—' : n.toFixed(2) + 's')
const amount = (cost) =>
  cost.priced ? money(cost.CNY + cost.USD * usdCny) + (cost.missing || cost.unpriced ? ' *' : '') : '—'
const span = (text, cls = '') => `<span class="${cls}">${text}</span>`
const option = (value, text) => `<option value="${esc(value)}">${esc(text)}</option>`
const paths = {
  chart: 'M4 20V9m5 11V4m6 16v-7m5 7V6',
  refresh: 'M20 5v6h-6M4 19v-6h6M4 9a8 8 0 0 1 15.8 1M20 15A8 8 0 0 1 4 14',
  export: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
  back: 'M20 12H4m7-7-7 7 7 7',
  close: 'M6 6l12 12M6 18 18 6',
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
const fields = {
  time: tr('时间范围', 'Period'),
  game: tr('全部来源', 'All sources'),
  provider: tr('全部渠道', 'All providers'),
  status: tr('全部状态', 'All statuses'),
}
const states = {
  ok: tr('成功', 'Success'),
  failed: tr('失败 / 降级', 'Failed / fallback'),
  missing: tr('缺用量', 'Missing usage'),
  unpriced: tr('缺单价', 'No rate'),
  deleted: tr('对局已删除', 'Deleted match'),
}

function select(name, options) {
  return `<select name="${name}" aria-label="${fields[name]}">${Object.entries(options)
    .map(([v, s]) => option(v, s))
    .join('')}</select>`
}

function heading(label, value, detail) {
  return `<div><span>${label}</span><b>${value}</b><small>${detail}</small></div>`
}

function metrics(s) {
  const incomplete = s.cost.missing + s.cost.unpriced
  return [
    heading(
      tr('总 Token', 'Total tokens'),
      fmt(s.total),
      `${tr('输入', 'In')} ${fmt(s.input)} · ${tr('输出', 'Out')} ${fmt(s.output)}`,
    ),
    heading(
      tr('调用记录', 'Calls'),
      fmt(s.count),
      `${tr('失败 / 降级', 'Failed')} ${span(fmt(s.failed), s.failed ? 'au-error' : '')} · ${tr('缺用量', 'Incomplete')} ${fmt(s.missing)}`,
    ),
    heading(
      tr('缓存命中率', 'Cache hit rate'),
      ratio(s.cached, s.cacheInput),
      `${fmt(s.cached)} / ${fmt(s.cacheReports ? s.cacheInput : null)} ${tr('已报输入', 'reported input')}`,
    ),
    heading(
      tr('预估费用', 'Est. cost'),
      amount(s.cost),
      incomplete
        ? span(fmt(incomplete) + tr(' 次未计价', ' not priced'), 'au-warn')
        : tr('平均耗时 ', 'Avg. latency ') + duration(s.timed ? s.seconds / s.timed : null),
    ),
  ].join('')
}

function compileShell() {
  const download = tr('导出 CSV', 'Export CSV')
  const query = tr('搜索模型或 #局号', 'Model or #match')
  return `<header>
    <h2 id="au-heading">${icon('chart')}${tr('AI 用量审计', 'AI usage audit')}</h2>
    <button data-act="refresh" title="${tr('刷新', 'Refresh')}" aria-label="${tr('刷新', 'Refresh')}">${icon('refresh')}</button>
    <button data-act="export" aria-label="${download}" disabled>${icon('export')}<span>${download}</span></button>
    <button data-act="close" aria-label="${tr('关闭', 'Close')}" autofocus>${icon('close')}</button>
  </header>
  <form class="au-filters">
    ${select('time', {
      all: tr('全部时间', 'All time'),
      today: tr('今天', 'Today'),
      week: tr('近 7 天', 'Last 7 days'),
      month: tr('近 30 天', 'Last 30 days'),
      custom: tr('自定义日期', 'Custom dates'),
    })}
    ${select('game', { '': fields.game })}${select('provider', { '': fields.provider })}
    ${select('status', { '': fields.status, ...states })}
    <label>${icon('search')}<input name="query" type="search" maxlength="120" autocomplete="off" placeholder="${query}" aria-label="${query}"></label>
    <button type="reset">${tr('重置', 'Reset')}</button>
    <div class="au-dates" hidden>
      <input type="date" name="start" aria-label="${tr('开始日期', 'Start date')}"> –
      <input type="date" name="end" aria-label="${tr('截止日期', 'End date')}">
    </div>
  </form>
  <div class="au-metrics"></div>
  <div class="au-tabs">${Object.entries(tabs)
    .map(([key, text]) => `<button data-tab="${key}">${text}</button>`)
    .join('')}</div>
  <div class="au-scope" hidden></div>
  <div class="au-scroll"></div>
  <footer><span role="status"></span>
    <button data-act="prev" aria-label="${tr('上一页', 'Previous')}">‹</button><span class="au-number"></span>
    <button data-act="next" aria-label="${tr('下一页', 'Next')}">›</button>
  </footer>
  <details><summary>${tr('用量明细与计价说明', 'Usage and pricing')}</summary>
    <div class="au-breakdown"></div>
    <p>${tr(
      '含已记录的重试和失败，排除本地规则走法。审计启用后，模型测试和格斗教练也计入，删除对局仍保留用量。日期按浏览器时区，时间未知仅在全部时间显示。',
      'Includes recorded retries and failures. Excludes rule-based moves. From activation, tests and coaching count and usage survives match deletion. Dates use browser time. Undated entries appear under All time.',
    )}</p>
    <p>${tr(
      '缓存命中率仅用已报告缓存的输入计算。缓存已含在输入中，推理已含在输出中。缺失值显示为 —。按项目价表估算，未报缓存按普通输入计，* 表示部分费用未计入，实际扣费以账单为准。',
      'Cache rate uses only reported cache data. Cached input and reasoning are included in input and output. A dash means unavailable. Unknown cache is priced as regular input. * indicates partial estimates. Check provider invoices for actual charges.',
    )}</p>
    <p>${reviewed} · 1 USD ≈ ${usdCny} CNY</p>
  </details>`
}

export function mountUsageAudit(catalog, before, motion) {
  const sources = new Map(catalog.map((g) => [g.id, g.title]))
  sources.set('strike', tr('格斗教练', 'Fight coach'))
  sources.set('test', tr('模型测试', 'Model test'))
  const gameName = (r) => sources.get(r.game) || r.game
  const button = document.createElement('button')
  button.id = 'btn-audit'
  button.setAttribute('aria-haspopup', 'dialog')
  button.setAttribute('aria-label', tr('AI 用量审计', 'AI usage audit'))
  button.innerHTML = icon('chart') + span(tr('AI 用量', 'AI usage'))
  before.before(button)
  const style = document.createElement('link')
  style.rel = 'stylesheet'
  style.href = '/shared/usage-audit.css'
  document.head.append(style)
  const root = document.createElement('dialog')
  root.id = 'usage-audit'
  root.setAttribute('aria-labelledby', 'au-heading')
  root.setAttribute('translate', 'no')
  root.innerHTML = compileShell()
  document.body.append(root)
  const $ = (selector) => root.querySelector(selector)
  const form = $('form')
  const controls = form.elements
  const scroll = $('.au-scroll')
  const status = $('[role=status]')
  const download = $('[data-act=export]')
  let calls = [],
    filtered = [],
    displayed = [],
    request,
    updated = '',
    ready = false
  let tab = 'model',
    page = 0,
    scope = null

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
    scroll.replaceChildren()
    $('[data-act=prev]').disabled = $('[data-act=next]').disabled = true
  }

  async function load() {
    clear()
    const controller = new AbortController()
    request = controller
    scroll.textContent = tr('正在读取调用记录…', 'Loading usage…')
    try {
      const records = []
      let cursor = ''
      do {
        const res = await fetch('/api/hub/usage' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''), {
          cache: 'no-store',
          signal: controller.signal,
        })
        if (res.status === 403) {
          button.remove()
          scroll.textContent = tr('登录已过期，请重新登录。', 'Session expired. Sign in again.')
          return
        }
        if (!res.ok) throw Error()
        const block = await res.json()
        if (controller.signal.aborted) return
        for (const values of block.rows) {
          const row = Object.fromEntries(block.fields.map((key, i) => [key, values[i]]))
          records.push(normalizeCall(row))
        }
        cursor = block.next
        status.textContent = tr('已读取 ', 'Loaded ') + fmt(records.length)
      } while (cursor)
      calls = records.sort((a, b) => b.created - a.created || b.seq - a.seq)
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
      updated = new Date().toLocaleTimeString(english ? 'en-GB' : 'zh-CN', { hour12: false })
      ready = true
      render()
    } catch {
      if (!controller.signal.aborted) {
        clear()
        scroll.textContent = tr('读取失败，请点击右上角刷新重试。', 'Could not load usage. Refresh to retry.')
      }
    }
  }

  function label(r, by) {
    if (by === 'model') return r.name + ' · ' + r.provider
    if (by === 'provider') return r.provider
    if (by === 'day') return r.day || tr('时间未知', 'Undated')
    if (by !== 'matchKey' || r.match == null) return gameName(r)
    return gameName(r) + ' #' + r.match + (r.deleted ? ' · ' + states.deleted : '')
  }

  function groupName(row, i) {
    const r = row.sample
    const mark = tab === 'model' ? brandSvg(matchModelBrand(r.name), 'au-brand') : ''
    const name = tab === 'model' ? esc(r.name) + '<small>' + esc(r.provider) + '</small>' : esc(label(r, tab))
    return `<button class="au-group" data-group="${i}">${mark}<span>${name}</span>›</button>`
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
    const labels = [
      details ? tr('模型 / 来源 / 时间', 'Model / Source / Time') : tabs[tab],
      details ? tr('状态', 'Status') : tr('调用 / 失败', 'Calls / Failed'),
      'Token',
      tr('输入', 'Input'),
      tr('缓存命中', 'Cached'),
      tr('输出', 'Output'),
      tr('推理', 'Reasoning'),
      details ? tr('耗时', 'Time') : tr('平均耗时', 'Avg. time'),
      tr('预估费用', 'Est. cost'),
    ]
    return `<table><thead><tr>${labels.map((n) => '<th>' + n + '</th>').join('')}</tr></thead><tbody>${rows
      .map((r, i) => {
        const state = details
          ? span(r.failed ? states.failed : states.ok, r.failed ? 'au-error' : 'au-ok')
          : fmt(r.count) + ' / ' + span(fmt(r.failed), r.failed ? 'au-error' : '')
        const cacheInput = details ? r.input : r.cacheInput
        const cacheRate =
          r.cached != null && cacheInput ? '<small>' + ratio(r.cached, cacheInput) + '</small>' : ''
        const issue = r.cost.unpriced ? states.unpriced : r.cost.missing || r.missing ? states.missing : ''
        const cells = [
          details ? detailName(r) : groupName(r, start + i),
          state,
          '<b>' + fmt(r.total) + '</b>',
          fmt(r.input),
          fmt(r.cached) + cacheRate,
          fmt(r.output),
          fmt(r.reasoning),
          duration(details ? r.seconds : r.timed ? r.seconds / r.timed : null),
          amount(r.cost) + (issue ? '<small class="au-warn">' + issue + '</small>' : ''),
        ]
        return '<tr>' + cells.map((value, j) => `<td data-label="${labels[j]}">${value}</td>`).join('') + '</tr>'
      })
      .join('')}</tbody></table>`
  }

  function render(reset = true) {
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
      filtered = filterCalls(calls, filters)
      if (scope) filtered = filtered.filter((r) => r[scope.by] === scope.key)
      displayed = tab === 'calls' ? filtered : groupCalls(filtered, tab)
      const totals = summarize(filtered)
      $('.au-metrics').innerHTML = metrics(totals)
      $('.au-breakdown').innerHTML = [
        tr('已计价原币', 'Priced amounts') +
          ' ' +
          (totals.cost.priced ? money(totals.cost.CNY) + ' + ' + money(totals.cost.USD, '$') : '—'),
        tr('推理 Token', 'Reasoning tokens') + ' ' + fmt(totals.reasoning),
        tr('累计耗时', 'Total time') + ' ' + duration(totals.timed ? totals.seconds : null),
        tr('缓存未报', 'Cache unknown') + ' ' + fmt(totals.count - totals.cacheReports),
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
    scroll.innerHTML = rows.length
      ? table(rows, start)
      : `<div class="au-empty">${calls.length ? tr('没有符合筛选条件的记录', 'No matching calls') : tr('尚无调用记录', 'No calls recorded')}</div>`
    scroll.scrollTop = scroll.scrollLeft = 0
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
    $('.au-dates').hidden = controls.time.value !== 'custom'
    render()
  }
  form.oninput = change
  form.onreset = () => queueMicrotask(change)
  root.onclick = (e) => {
    if (e.target === root) return root.close()
    const item = e.target.closest('button')
    if (!item) return
    const { act, group, tab: nextTab } = item.dataset
    if (act === 'close') return root.close()
    if (act === 'refresh') return load()
    if (!ready) return
    if (act === 'export') return exportRows()
    if (act === 'prev' || act === 'next') {
      page += act === 'prev' ? -1 : 1
      return render(false)
    }
    if (nextTab) {
      tab = nextTab
      scope = null
    } else if (group != null) {
      const entry = displayed[Number(group)]
      scope = { by: tab, key: entry.key, title: label(entry.sample, tab) }
      tab = 'calls'
    } else if (act === 'back') {
      tab = scope.by
      scope = null
    } else return
    render()
  }
  button.onclick = () => {
    root.showModal()
    motion()
    load()
  }
  root.onclose = () => {
    clear()
    for (const key of ['game', 'provider']) controls[key].innerHTML = option('', fields[key])
    $('details').open = false
    form.reset()
    tab = 'model'
    motion()
  }
  window.addEventListener('pagehide', () => root.close())
}
