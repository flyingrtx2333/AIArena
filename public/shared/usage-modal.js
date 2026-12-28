import { rateFor, usdCny, fxSource, reviewed, money, costLabel, costNote, billingNote, billingSource } from './pricing.js'
import { currentUsage, historyUsage, shares, tokens, yuan } from './usage-data.js'
import { historyCosts } from './history-costs.js'
import { escHtml, modelLogoSvg, shortModelName } from '/shared/providers-modal.js'
import { BRAND_META, matchModelBrand } from '/logos.js'

function fmtNum(n) {
  return Number(n || 0).toLocaleString('en-US')
}

function fmtSec(n) {
  const v = Number(n || 0)
  return v >= 10 ? `${v.toFixed(1)}s` : `${v.toFixed(2)}s`
}

const PROVIDER_LABELS = {
  flyingrtx: 'FlyingRTX',
  tencent: '腾讯云 TokenHub · 境内',
  'tencent-intl': '腾讯云 TokenHub · 新加坡',
  tokenhub: 'TokenHub.com',
  bailian: '阿里百炼 · 北京',
  'bailian-intl': '阿里百炼 · 新加坡',
  openai: 'OpenAI',
  deepseek: 'DeepSeek',
  gemini: 'Google AI Studio',
  openrouter: 'OpenRouter',
  anthropic: 'Anthropic',
  siliconflow: '硅基流动',
  zhipu: '智谱 GLM',
  volcengine: '火山方舟',
  nvidia: 'NVIDIA',
}

function modelLabel(models, key) {
  if (!key || key === 'local') return '本地启发式'
  return models?.[key] || key.split('|').pop()
}

function providerLabel(models, key) {
  if (!key || key === 'local') return ''
  const raw = String(key)
  const bar = raw.indexOf('|')
  if (bar <= 0) return ''
  const provider = raw.slice(0, bar)
  const rawModel = raw.slice(bar + 1)
  const full = String(models?.[key] || '')
  const base = full.includes(' / ') ? full.split(' / ')[0] : PROVIDER_LABELS[provider] || provider
  if (provider === 'flyingrtx' && rawModel.includes(':')) {
    const source = rawModel.slice(0, rawModel.indexOf(':'))
    return source ? `${base} · ${source}` : base
  }
  return base
}

function priceList(models, calls) {
  const rows = new Map()
  const used = new Set()
  function add(key, time, input, billing) {
    const rate = rateFor(key, time, input, billing?.quote)
    const id = key + '|' + JSON.stringify(rate)
    if (rows.has(id)) return
    const name = escHtml(shortModelName(modelLabel(models, key)))
    const provider = providerLabel(models, key)
    const label = `<td title="${escHtml(key)}">${name}${provider ? `<small class="um-provider">${escHtml(provider)}</small>` : ''}</td>`
    if (!rate) {
      rows.set(id, `<tr>${label}<td colspan="5">${key.startsWith('openrouter|') ? '按回执计费' : '暂无单价'}</td></tr>`)
      return
    }
    const source = rate.url ? `<a href="${rate.url}" target="_blank" rel="noreferrer">${rate.name} ↗</a>` : rate.name
    const unit = rate.currency === 'CNY' ? '¥' : '$'
    const stamp = rate.asOf ? ' · ' + new Date(rate.asOf * 1000).toISOString().slice(0,10) : ''
    const flat = rate.request ? ' + $' + rate.request + '/次' : ''
    const write = rate.write == null ? '—' : unit + rate.write + (rate.hour == null ? '' : ' / ' + unit + rate.hour + ' (1h)')
    rows.set(id, `<tr>${label}<td>${source}${stamp}${rate.tier ? ' · ' + rate.tier : ''}${flat}</td>
      ${rate.rates.map(n => `<td class="num">${unit}${n}</td>`).join('')}<td class="num">${write}</td></tr>`)
  }
  for (const r of calls) {
    used.add(r.model)
    if (r.billing?.parts?.length) {
      for (const part of r.billing.parts) add(r.model, r.created, part.input, r.billing)
    } else add(r.model, r.created, r.input_tokens, r.billing)
  }
  for (const key of Object.keys(models)) {
    if (!used.has(key) && key !== 'local' && !key.startsWith('lan')) add(key, Date.now() / 1000, 0)
  }
  return `<div class="um-prices">
    <div class="um-section-title">每百万文本 Token · 汇率 ${reviewed} · <a href="${fxSource}" target="_blank" rel="noreferrer">1 美元 ≈ ${usdCny} 元 ↗</a></div>
    <div class="um-table-wrap"><table class="um-table">
      <thead><tr><th>模型</th><th>价格来源</th><th class="num">普通输入</th><th class="num">缓存命中</th><th class="num">输出</th><th class="num">缓存写入</th></tr></thead>
      <tbody>${[...rows.values()].join('') || '<tr><td colspan="6">暂无模型</td></tr>'}</tbody>
    </table></div>
    <details><summary>计费说明</summary><div>按本局记录时间选价，其他启用模型显示当前价。FlyingRTX 按上游计，NVIDIA 按开发试用，本地仅计 API 费用。</div>
    <div>OpenRouter 优先使用平台回执。缺回执时按调用时的价格快照估算，早于首次快照的记录按最早已知价格补算。缓存未报按普通输入计，未单列推理价格时不重复计费。</div></details>
  </div>`
}

const palette = ['#71e1bf','#99acff','#f9bb73','#fc8f91','#72cdf4','#d7a0f8','#f1a8d0','#ceda92']
const glyphs = {
  copy:'M9 9h12v12H9zM5 15H3V3h12v2',
  chart:'M4 20v-5m5 5V9m6 11V4m5 16V11',
  tag:'M3 4h9l9 9-8 8-10-10zM8 8h.1',
  back:'M20 12H4m7-7-7 7 7 7',
  close:'M6 6l12 12M18 6 6 18',
  info:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 16v-5m0-4v.2',
  down:'M6 9l6 6 6-6',
  next:'M9 6l6 6-6 6',
}
const icon = name => `<svg aria-hidden="true" class="um-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${glyphs[name]}"/></svg>`
const percent = n => (n * 100).toFixed(1).replace(/\.0$/,'') + '%'
const tokenLabel = r => r.missing && !tokens(r) ? '—' : fmtNum(tokens(r))
const hitRate = r => r.input && r.cacheReported ? percent(r.cached / r.input) : '—'
const avg = r => r.count ? fmtSec(r.seconds/r.count) : '—'

function headline(stats) {
  const values = [
    [stats.cost?.actual ? billingSource(stats.cost) : '预估费用',costLabel(stats.cost)],['总 Token',tokenLabel(stats)],
    ['调用次数',fmtNum(stats.count)],['缓存命中率',hitRate(stats)],['平均耗时',avg(stats)],
  ]
  return `<dl class="um-metrics">${values.map(([key,value]) =>
    `<div><dt>${key}</dt><dd>${value}</dd></div>`).join('')}</dl>`
}

function breakdown(s) {
  const cost = s.cost
  const parts = [
    ['累计耗时',fmtSec(s.seconds)], ['缓存命中',s.cacheReported ? fmtNum(s.cached) + ' (' + hitRate(s) + ')' : '—'],
    ['思考 Token',fmtNum(s.reasoning)], ['可计价',cost ? fmtNum(cost.priced) + ' 次' : '…'],
    ['缓存未报',cost ? fmtNum(cost.noCacheInfo) + ' 次' : '…'],
  ]
  if (cost?.actual) parts.push(['平台实扣',fmtNum(cost.actual) + ' 次'])
  if (cost?.snapshot) parts.push(['快照估算',fmtNum(cost.snapshot) + ' 次'])
  if (cost?.retro) parts.push(['其中历史补算',fmtNum(cost.retro) + ' 次'])
  if (cost?.written) parts.push(['缓存写入',fmtNum(cost.written)])
  if (cost?.USD) parts.push(['原币费用',money(cost.USD,'$',6) + ' + ' + money(cost.CNY,'¥',6)])
  return `<dl class="um-meta">${parts.map(([key,value]) => `<div><dt>${key}</dt><dd>${value}</dd></div>`).join('')}</dl>`
}

function histogram({columns,total},unit,filter) {
  const byCount = tokens(total) === 0
  const value = byCount ? r => r.count : tokens
  const split = byCount ? r => r.failed : r => r.output
  const labels = byCount ? ['成功','异常'] : ['输入','输出']
  const size = columns[0]?.ids.length
  const title = size > 1 ? '每 ' + size + (unit === '对局' ? ' 局' : ' ' + unit) : unit
  const peak = Math.max(1,...columns.map(value))
  const step = Math.max(1,10 ** Math.floor(Math.log10(peak/3)))
  const tick = Math.ceil(peak/3/step)*step
  const stride = Math.ceil(columns.length/8)
  const scale = [3,2,1,0].map(n => `<i style="bottom:${n/3*100}%"><span>${fmtNum(tick*n)}</span></i>`).join('')
  const bars = columns.map((b,i) => {
    const pos = (i+.5)/columns.length
    const left = pos < .5 ? 'left' : 'right'
    const label = unit + ' ' + b.label
    const first = value(b) - split(b), second = split(b)
    return `<button class="um-column ${left}" data-bin="${i}" aria-pressed="${filter?.ids?.join() === b.ids.join()}"
      aria-label="${escHtml(label)}，${labels[0]} ${first}，${labels[1]} ${second}，${b.count} 次调用">
      <span class="um-stack" style="height:${value(b)/tick/3*100}%">
        <i style="height:${second/Math.max(1,value(b))*100}%"></i>
      </span>
      ${i%stride === 0 ? `<span class="um-axis">${escHtml(b.ids[0])}</span>` : ''}
      <span class="um-tip"><strong>${escHtml(label)} · ${b.count} 次</strong>
        <span>${labels[0]} <b>${fmtNum(first)}</b></span><span>${labels[1]} <b>${fmtNum(second)}</b></span>
        <span>费用 <b>${costLabel(b.cost)}</b></span></span>
    </button>`
  }).join('')
  return `<div class="um-trend ${byCount ? 'um-by-count' : ''}">
    <div class="um-heading"><strong>${title}${byCount ? '调用' : '用量'}</strong>
      <span class="um-key"><i></i>${labels[0]} <b>${fmtNum(value(total)-split(total))}</b></span>
      <span class="um-key"><i></i>${labels[1]} <b>${fmtNum(split(total))}</b></span>
    </div>
    <div class="um-plot">${scale}${bars}</div>
  </div>`
}

function distribution(order, mode) {
  const options = { cost:'费用占比', tokens:'Token 占比', count:'调用占比' }
  const select = `<label class="um-select">${options[mode]} ${icon('down')}
    <select aria-label="占比指标" data-um="metric">${Object.entries(options).map(([key,title]) =>
      `<option value="${key}" ${key===mode ? 'selected' : ''}>${title}</option>`).join('')}</select></label>`
  let offset = 0
  const segments = order.map((r,i) => {
    const length = r.fraction*100
    const gap = length === 100 ? 0 : Math.min(.55,length*.16)
    const segment = `<circle cx="60" cy="60" r="52" pathLength="100" stroke="${escHtml(r.color)}"
      stroke-dasharray="${length-gap} 100" stroke-dashoffset="${-offset}" data-slice="${i}"/>`
    offset += length
    return length ? segment : ''
  }).join('')
  const keys = order.map((r,i) => `<li data-part="${i}" tabindex="0" title="${escHtml(r.full || r.name)} · ${percent(r.fraction)}">
    <i style="background:${escHtml(r.color)}"></i><span>${escHtml(r.legend || r.name)}</span>
    <b>${mode === 'cost' ? costLabel(r.cost) : mode === 'tokens' ? tokenLabel(r) : fmtNum(r.value)}</b></li>`).join('')
  return `<div class="um-share"><div class="um-heading">${select}</div>
    ${order.length ? `<div class="um-split">
      <div class="um-wheel">
        <svg viewBox="0 0 120 120" fill="none" stroke-width="14" aria-hidden="true">${segments}</svg>
        <div><b>${percent(order[0].fraction)}</b><span>${escHtml(order[0].wheelName || order[0].name)}</span></div>
      </div>
      <ul>${keys}</ul>
    </div>` : '<div class="um-empty">暂无占比数据</div>'}</div>`
}

function bindWheel(root,order) {
  const wheel = root.querySelector('.um-wheel')
  if (!wheel) return
  const select = index => {
    const row = order[index ?? 0]
    wheel.querySelector('b').textContent = percent(row.fraction)
    wheel.querySelector('span').textContent = row.wheelName || row.name
    for (const n of root.querySelectorAll('[data-slice],[data-part]')) {
      n.classList.toggle('um-dim',index != null && (n.dataset.slice ?? n.dataset.part) !== index)
    }
  }
  for (const n of root.querySelectorAll('[data-slice],[data-part]')) {
    n.onclick = n.onpointerenter = n.onfocus = () => select(n.dataset.slice ?? n.dataset.part)
    n.onpointerleave = n.onblur = () => select(null)
  }
}

function table(rows,{ history, calls, active, failure, unit, expanded, diagnostics }) {
  const max = rows.reduce((n,r) => Math.max(n,tokens(r)),1)
  return `<table class="um-table${diagnostics ? ' um-diagnostics' : ''}">
    <thead><tr>
      <th>${history ? '对局' : calls ? unit + ' / 模型' : '模型'}</th>
      <th>费用</th><th class="um-usage">总 Token</th>
      <th class="um-extra">输入</th><th class="um-extra">输出</th>
      <th class="um-cache">缓存命中</th><th>${calls ? '状态' : '调用'}</th>
      <th class="um-time">${history ? '总耗时' : calls ? '耗时' : '均耗时'}</th>
    </tr></thead>
    <tbody>${rows.map((r,i) => {
      const details = expanded != null && expanded === (calls ? r.seq : r.turn)
      const id = history
        ? `<strong>#${r.turn}</strong>${r.turn === active ? '<small>当前</small>' : ''}<span>${r.latest} ${unit}</span>`
        : `${calls ? `<small class="um-turn">#${r.turn}</small>` : ''}
          ${r.model === 'local' ? '' : modelLogoSvg(r.full)}
          <span class="um-identity-text">
            <span class="um-identity-main"><strong>${escHtml(r.name)}</strong><span class="um-model-name${!calls && r.name === r.seat ? ' um-model-id' : ''}">${escHtml(shortModelName(r.full))}</span></span>
            ${r.provider ? `<small class="um-provider">${escHtml(r.provider)}</small>` : ''}
            ${diagnostics && calls ? `<small>#${escHtml(r.seq)} · 第 ${escHtml(r.day)} 天 · ${escHtml(r.phase)}${r.retry ? ' · 重试' : ''}</small>` : ''}
          </span>`
      let status = calls ? (r.failed ? `<em>${r.retry ? '重试失败' : failure}</em>` : r.retry ? '重试成功' : '成功')
        : fmtNum(r.count) + (r.failed ? ` <em title="${failure} ${r.failed} 次">(${r.failed} 异常)</em>` : '')
      if (diagnostics && r.failed) {
        status = calls ? `<em>${escHtml(r.error)}</em>`
          : `${fmtNum(r.count)} 次 · <em>${r.failed} 失败</em><small>失败累计 ${r.failedSeconds.toFixed(2)}s</small>`
      }
      const note = r.cost && [costNote(r.cost), billingNote(r.cost)].filter(Boolean).join(' · ')
      const title = [r.cost?.USD ? money(r.cost.USD,'$',6) : '',note].filter(Boolean).join(' · ')
      return `<tr class="um-item" data-row="${i}">
        <td><button class="um-identity" title="${escHtml(r.model || r.name)}" data-um="row-${i}"
          ${calls || history ? `aria-expanded="${details}"` : `aria-label="查看${escHtml(r.name)}的调用明细"`}>
          ${id}${icon(details ? 'down' : 'next')}
        </button></td>
        <td class="um-price" title="${escHtml(title)}">${costLabel(r.cost,calls ? 6 : 4)}${billingSource(r.cost) ? '<small>' + billingSource(r.cost) + '</small>' : ''}</td>
        <td class="um-usage"><div><span class="um-meter"><i style="width:${tokens(r)/max*100}%;background:${escHtml(r.color)}"></i></span>${tokenLabel(r)}</div></td>
        <td class="um-extra">${!r.input && r.missing ? '—' : fmtNum(r.input)}</td>
        <td class="um-extra">${!r.output && r.missing ? '—' : fmtNum(r.output)}</td>
        <td class="um-cache">${r.cacheReported ? fmtNum(r.cached) : '—'}${r.cached ? ` <small>${hitRate(r)}</small>` : ''}</td>
        <td>${status}</td><td class="um-time">${history || calls ? fmtSec(r.seconds) : avg(r)}
          ${diagnostics && !calls ? `<small>最长 ${fmtSec(r.longest)}</small>` : ''}</td></tr>
        ${details ? `<tr><td class="um-expanded" colspan="8">
          ${diagnostics ? `#${escHtml(r.seq)} · ${new Date(r.created*1000).toLocaleTimeString('zh-CN')} · 第 ${escHtml(r.attempt)} 次尝试 · 第 ${escHtml(r.send)} 次发送 · ` : ''}
          ${history ? '#' + r.turn + ' · ' + r.latest + ' ' + unit : (r.phase ? escHtml(r.phase) + ' · ' : '') + escHtml(r.model)}
          · 输入 ${r.missing && !r.input ? '—' : fmtNum(r.input)} · 输出 ${r.missing && !r.output ? '—' : fmtNum(r.output)} · 思考 ${fmtNum(r.reasoning)}
          · 缓存 ${r.cacheReported ? fmtNum(r.cached) : '未报告'} · ${fmtSec(r.seconds)}
          ${r.missing ? ' · 用量不全' : ''} ${escHtml(note)}
          ${r.error ? `<em>${escHtml(r.error)}</em>` : ''}</td></tr>` : ''}`
    }).join('')}</tbody></table>`
}

// Fetch only the expanded exchange. Never mix private text with chart or history data.
async function showExchange(cell, load, seq, signal) {
  const panel = document.createElement('div')
  panel.className = 'um-exchange'
  panel.translate = false
  cell.append(panel)
  panel.textContent = '正在读取调用详情…'
  try {
    const {request, response} = await load(seq,signal)
    if (signal.aborted) return
    const message = response?.choices?.[0]?.message
    const thought = message?.reasoning_content || message?.reasoning || message?.thinking || message?.reasoning_details
    const format = value => typeof value === 'string' ? value : JSON.stringify(value,null,2)
    const tabs = [
      ['提示词', () => request.messages.map(m => m.role + '\n' +
        format(Object.keys(m).length === 2 && m.content != null ? m.content : m)).join('\n\n')],
      ['思考', () => thought || '接口未返回可读思考内容'],
      ['回复', () => message?.tool_calls ? message : message?.content || '未收到文本回复'],
      ['完整请求', () => request],
      ['完整响应', () => response || '未收到有效响应'],
    ]
    const nav = document.createElement('div')
    nav.className = 'um-tabs'
    const pre = document.createElement('pre')
    pre.tabIndex = 0
    panel.replaceChildren(nav,pre)
    const copy = document.createElement('button')
    copy.type = 'button'
    copy.className = 'um-copy'
    copy.innerHTML = icon('copy') + '<span aria-live="polite">复制</span>'
    const caption = copy.lastChild
    let version = 0
    copy.onclick = async () => {
      const current = ++version
      try {
        await navigator.clipboard.writeText(pre.textContent)
        if (current === version) caption.textContent = '已复制'
      } catch {
        if (current !== version || signal.aborted) return
        pre.focus({preventScroll:true})
        window.getSelection().selectAllChildren(pre)
        caption.textContent = '请手动复制'
      }
      setTimeout(() => {
        if (current === version) caption.textContent = '复制'
      },2000)
    }
    for (const [label,value] of tabs) {
      const btn = document.createElement('button')
      btn.textContent = label
      btn.onclick = () => {
        version++
        caption.textContent = '复制'
        for (const b of nav.children) if (b !== copy) b.setAttribute('aria-pressed',b === btn)
        pre.textContent = format(value())
        pre.scrollTop = 0
      }
      nav.append(btn)
    }
    nav.append(copy)
    nav.firstChild.click()
  } catch (err) {
    if (!signal.aborted) panel.textContent = err.message
  }
}

export function createUsageModal({game,seatColors = {}} = {}) {
  const root = document.createElement('div')
  root.id = 'shared-usage-modal'
  root.className = 'ar-modal'
  root.hidden = true
  root.setAttribute('role','dialog')
  root.setAttribute('aria-modal','true')
  root.setAttribute('aria-label','AI 用量与费用')
  document.body.appendChild(root)

  const unit = game === 'mafia' ? '阶段' : '回合'
  const failure = ['tank','tetris','mafia'].includes(game) ? '失败' : '失败 / 降级'
  let ctx = { match:null, matches:[], calls:[], models:{} }
  let scope = 'current', tab = 'models', metric, filter, expanded
  let seat = '', phase = '', slowest = false
  let prices = false, details = false, limit = 40
  let lastView, costs, revision = 0, opener, exchange
  const query = selector => root.querySelector(selector)
  function selectTab(key,selection = null) {
    if (key === 'models' || selection) {
      seat = phase = ''
      slowest = false
    }
    tab = key
    filter = selection
    expanded = null
    limit = 40
  }
  function close() {
    root.hidden = true
    exchange?.abort()
    query('.um-exchange')?.remove()
    revision++
    if (ctx.onClose) {
      ctx.onClose()
      ctx = {match:null,matches:[],models:{},calls:[]}
      root.replaceChildren()
    }
    opener?.focus({preventScroll:true})
  }

  function draw(resetScroll = false) {
    exchange?.abort()
    const { match, matches, models, calls, diagnostics } = ctx
    const all = scope === 'all'
    const body = query('.ar-modal-body')
    const scroll = !resetScroll && body?.scrollTop
    const priceX = query('.um-table-wrap')?.scrollLeft
    const active = root.contains(document.activeElement) ? document.activeElement : null
    const focus = active?.dataset.um
    const data = all ? historyUsage(matches,costs) : currentUsage(calls)
    const { total } = data
    function identify(r,i) {
      r.name = all ? '#' + r.turn : match?.names?.[r.seat] || r.seat
      r.full = all ? r.name : modelLabel(models,r.model)
      r.provider = all ? '' : providerLabel(models,r.model)
      if (r.name === r.seat) {
        const brand = BRAND_META[matchModelBrand(r.full)]?.label
        r.legend = r.name + ' · ' + (brand || (r.model === 'local' ? '本地' : shortModelName(r.full)))
      }
      r.color = seatColors[r.seat] || palette[i % palette.length]
    }
    data.models.forEach(identify)
    if (diagnostics) {
      for (const r of data.models) {
        const brand = BRAND_META[matchModelBrand(r.full)]?.label || shortModelName(r.full)
        if (brand && brand !== r.name) r.wheelName = r.legend = r.name+' · '+brand
      }
    }
    const mode = metric || (yuan(total.cost) ? 'cost' : tokens(total) ? 'tokens' : 'count')
    const order = shares(data.models,mode)
    if (all) {
      const colors = new Map()
      order.forEach((part,i) => {
        if (part.turn == null) return
        part.color = palette[i]
        colors.set(part.turn,part.color)
      })
      for (const r of data.models) r.color = colors.get(r.turn) || '#8190a8'
    }
    const showCalls = !all && tab !== 'models'
    if (showCalls && game === 'tetris') {
      const attempts = new Set()
      // Calls are newest first. Count attempts before filtering or pagination.
      for (let i = data.calls.length - 1; i >= 0; i--) {
        const r = data.calls[i]
        const key = [r.turn, r.seat, r.model].join(':')
        r.retry = attempts.has(key)
        attempts.add(key)
      }
    }
    let rows = showCalls ? data.calls : data.models
    if (diagnostics && !showCalls) rows.sort((a,b)=>b.failedSeconds-a.failedSeconds || b.longest-a.longest)
    if (tab === 'errors') rows = rows.filter(r => r.failed)
    if (filter?.ids) rows = rows.filter(r => filter.ids.includes(r.turn))
    if (filter?.model) rows = rows.filter(r => r.seat === filter.seat && r.model === filter.model)
    let controls = ''
    if (diagnostics && showCalls) {
      if (seat) rows = rows.filter(r=>r.seat === seat)
      if (phase) rows = rows.filter(r=>r.phase === phase)
      if (slowest) rows.sort((a,b)=>b.seconds-a.seconds)
      const options = (key,value,label) => [...new Set(calls.map(c=>c[key]))].map(k =>
        `<option value="${escHtml(k)}" ${k===value?'selected':''}>${escHtml(label(k))}</option>`).join('')
      controls = `<div class="um-filters">
        ${filter?.model ? '' : `<select data-um="seat" aria-label="按玩家筛选"><option value="">全部玩家</option>${options('seat',seat,s=>match.names[s] || s)}</select>`}
        <select data-um="phase" aria-label="按阶段筛选"><option value="">全部阶段</option>${options('phase',phase,p=>p)}</select>
        <button data-um="slowest" aria-pressed="${slowest}">最慢优先</button><small>${rows.length} 次</small></div>`
    }
    const visible = rows.slice(0,limit)
    if (showCalls) visible.forEach(identify)

    const tabs = [[ 'models', all ? '对局统计' : '模型统计' ]]
    if (!all) tabs.push(['calls','调用明细',total.count])
    if (total.failed || tab === 'errors') tabs.push(['errors',all ? '异常对局' : '异常',all ? data.models.filter(r => r.failed).length : total.failed])
    const warnings = [total.cost && costNote(total.cost),total.missing && fmtNum(total.missing) + ' 次用量不全'].filter(Boolean)
    const scopeButton = (key,text) => `<button data-um="scope-${key}" data-um-scope="${key}" aria-pressed="${!prices && scope === key}">${text}</button>`
    root.innerHTML = `
      <div class="ar-modal-card">
        <div class="ar-modal-head">
          <h3>${icon('chart')} AI 用量与费用</h3>
          <div class="um-tabs" role="group" aria-label="统计范围">
            ${ctx.currentOnly
              ? '<strong>本局统计</strong>' + (ctx.refresh ? '<button data-um="refresh">刷新</button>' : '')
              : scopeButton('current','当前对局 #' + (match?.id ?? '—')) +
                scopeButton('all','全部历史 <span>' + matches.length + '</span>')}
          </div>
          <button class="um-rates" data-um="rates" aria-expanded="${prices}">
            ${prices ? icon('back') + '返回概览' : icon('tag') + '模型单价'}
          </button>
          <button class="ar-modal-close" data-um="close" aria-label="关闭">${icon('close')}</button>
        </div>
        <div class="ar-modal-body">
          ${prices ? priceList(models || {},calls) : `
            ${headline(total)}
            ${total.count ? `<div class="um-charts">${histogram(data,all ? '对局' : unit,filter)}${distribution(order,mode)}</div>` : ''}
            <div class="um-tools">
              <div class="um-tabs" role="group" aria-label="用量明细">
                ${tabs.map(([key,text,count]) => `<button data-um="tab-${key}" aria-pressed="${tab===key}">${text}${count != null ? ' <span>'+fmtNum(count)+'</span>' : ''}</button>`).join('')}
              </div>
              <button data-um="details" aria-expanded="${details}" aria-label="统计详情" title="统计详情">
                ${warnings.length ? `<em>${escHtml(warnings[0])}</em>` : '<span>统计详情</span>'}${icon('info')}
              </button>
            </div>
            ${details ? breakdown(total) + (warnings.length ? `<div class="um-warning">${escHtml(warnings.join(' · '))}</div>` : '') : ''}
            ${filter ? `<button data-um="clear">${escHtml(filter.label)} · ${rows.length} ${all ? '局' : '次调用'} ${icon('close')}</button>` : ''}
            ${controls}
            ${rows.length ? table(visible,{ history:all,calls:showCalls,active:match?.id,failure,unit,expanded,diagnostics })
              : `<div class="um-empty">${tab === 'errors' ? '暂无异常' : '暂无调用记录'}</div>`}
            ${rows.length > limit ? `<button data-um="more">加载更多 · ${limit} / ${fmtNum(rows.length)} ${icon('down')}</button>` : ''}
          `}
        </div>
      </div>`
    query('.ar-modal-body').scrollTop = scroll || 0
    if (priceX) query('.um-table-wrap')?.scrollTo(priceX,0)
    if (focus) query(`[data-um="${focus}"]`)?.focus({preventScroll:true})
    else if (active?.dataset.bin) query(`[data-bin="${active.dataset.bin}"]`)?.focus({preventScroll:true})
    else if (!active) query('[data-um="close"]').focus({preventScroll:true})
    query('[data-um="close"]').onclick = close
    const refresh = query('[data-um="refresh"]')
    if (refresh) refresh.onclick = async () => {
      const version = revision
      refresh.disabled = true
      refresh.textContent = '读取中…'
      try {
        const next = await ctx.refresh()
        if (version !== revision) return
        ctx = next
        expanded = null
        render(true)
      } catch {
        refresh.disabled = false
        refresh.textContent = '刷新失败，重试'
      }
    }
    query('[data-um="rates"]').onclick = () => { prices = !prices; draw(true) }
    root.querySelectorAll('[data-um-scope]').forEach(btn => btn.onclick = () => {
      scope = btn.dataset.umScope
      prices = details = false
      metric = null
      selectTab('models')
      render(true)
    })
    if (prices) return
    if (controls) {
      const apply = () => { expanded = null; limit = 40; draw() }
      const player = query('[data-um=seat]')
      if (player) player.onchange = () => { seat = player.value; apply() }
      query('[data-um=phase]').onchange = e => { phase = e.target.value; apply() }
      query('[data-um=slowest]').onclick = () => { slowest = !slowest; apply() }
    }
    const cell = query('.um-expanded')
    if (cell && showCalls && ctx.loadDetail) {
      exchange = new AbortController()
      showExchange(cell,ctx.loadDetail,expanded,exchange.signal)
    }
    bindWheel(root,order)
    const choice = query('[data-um="metric"]')
    if (choice) choice.onchange = () => { metric = choice.value; draw() }
    query('[data-um="details"]').onclick = () => {
      details = !details
      draw()
      query('.um-meta')?.scrollIntoView({block:'nearest'})
    }
    root.querySelectorAll('[data-um^="tab-"]').forEach(btn => btn.onclick = () => {
      selectTab(btn.dataset.um.slice(4))
      draw()
    })
    function drill(selection) {
      selectTab(all ? 'models' : 'calls',selection)
      draw()
      query('[data-um="clear"]').focus({preventScroll:true})
      query('.um-tools').scrollIntoView({block:'nearest'})
    }
    root.querySelectorAll('[data-bin]').forEach(btn => btn.onclick = () => {
      const index = Number(btn.dataset.bin), b = data.columns[index]
      drill({ ids:b.ids, label:(all ? '对局 #' : unit+' ') + b.label })
    })
    root.querySelectorAll('[data-row]').forEach(node => node.onclick = () => {
      const row = visible[node.dataset.row]
      if (!showCalls && !all) {
        drill({ model:row.model,seat:row.seat,label:row.name+' · '+shortModelName(row.full)+(row.provider ? ' ('+row.provider+')' : '') })
      } else {
        const id = showCalls ? row.seq : row.turn
        expanded = expanded === id ? null : id
        draw()
      }
    })
    if (filter) query('[data-um="clear"]').onclick = () => { selectTab(tab); draw() }
    if (rows.length > limit) query('[data-um="more"]').onclick = () => { limit += 40; draw() }
  }

  function render(force = false) {
    const signature = [scope,ctx.match?.id,ctx.calls.length,ctx.calls.at(-1)?.seq,
      ...ctx.matches.map(m => m.id + '/' + m.usage?.count)].join(':')
    if (!force && signature === lastView) return
    lastView = signature
    const version = ++revision
    costs = null
    draw(force)
    if (scope === 'all') {
      historyCosts(game,ctx.matches,ctx.match,ctx.calls).then(result => {
        if (version !== revision || root.hidden) return
        costs = result
        draw()
      })
    }
  }
  root.addEventListener('click',e => { if (e.target === root) close() })
  root.addEventListener('keydown',e => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      close()
    } else if (e.key === 'Tab') {
      const items = root.querySelectorAll('button,select,a[href],summary,[tabindex="0"]')
      const first = items[0], last = items[items.length-1]
      if (e.shiftKey && e.target === first || !e.shiftKey && e.target === last) {
        e.preventDefault()
        const target = e.shiftKey ? last : first
        target.focus()
      }
    }
  })
  function update(next) {
    if (next && ctx.match?.id !== next.match?.id) selectTab('models')
    ctx = next || ctx
    if (!root.hidden) render()
  }
  return {
    open(next) {
      opener = document.activeElement
      ctx = next || ctx
      if (ctx.currentOnly) scope = 'current'
      prices = details = false
      metric = null
      selectTab('models')
      root.hidden = false
      render(true)
    },
    update, close,
  }
}
