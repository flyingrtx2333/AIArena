import { formatTokens, tokenHTML } from './token-format.js'
import { rateFor, unitPrice, usdCny, fxSource, reviewed, money, costLabel, costNote, billingNote, billingSource } from './pricing.js'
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

const collator = new Intl.Collator('zh-CN',{numeric:true,sensitivity:'base'})

const knownUsage = (r,value) => r.missing && !value ? null : value
const exactUsage = value => value == null ? '—' : fmtNum(value)

function sortRows(rows, sort) {
  if (!sort) return
  const { key, asc } = sort
  const value = {
    cost: r => r.cost && (yuan(r.cost) || !costNote(r.cost)) ? yuan(r.cost) : null,
    tokens: r => knownUsage(r,tokens(r)),
    input: r => knownUsage(r,r.input),
    output: r => knownUsage(r,r.output),
    cached: r => r.cacheReported ? r.cached : null,
    average: r => r.count ? r.seconds / r.count : null,
    status: r => r.failed * 2 + Number(r.retry),
  }[key] || (r => r[key])
  rows.sort((a,b) => {
    const x = value(a), y = value(b)
    // Keep unreported values after real zeroes in either direction.
    if (x == null || y == null) return Number(x == null) - Number(y == null)
    return (asc ? 1 : -1) * (typeof x === 'string' ? collator.compare(x,y) : x-y)
  })
}

function heading(sort, key, label, cls = '') {
  const direction = sort?.key === key ? (sort.asc ? 'ascending' : 'descending') : 'none'
  return `<th scope="col" class="${cls}" aria-sort="${direction}"><button type="button"
    data-um="sort-${key}" data-sort="${key}">${label}<i aria-hidden="true"></i></button></th>`
}

function priceList(models, calls, sort) {
  const rows = new Map()
  const used = new Set()
  function add(key, time, input, billing) {
    const rate = rateFor(key, time, input, billing?.quote)
    const id = key + '|' + JSON.stringify(rate)
    if (rows.has(id)) return
    const name = shortModelName(modelLabel(models, key))
    const provider = providerLabel(models, key)
    const label = `<td title="${escHtml(key)}">${escHtml(name)}${provider ? `<small class="um-provider">${escHtml(provider)}</small>` : ''}</td>`
    if (!rate) {
      const source = key.startsWith('openrouter|') ? '按回执计费' : '暂无单价'
      rows.set(id, { name, source, html:`<tr>${label}<td colspan="5">${source}</td></tr>` })
      return
    }
    const source = rate.url ? `<a href="${rate.url}" target="_blank" rel="noreferrer">${rate.name} ↗</a>` : rate.name
    const unit = rate.currency === 'CNY' ? '¥' : '$'
    const stamp = rate.asOf ? ' · ' + new Date(rate.asOf * 1000).toISOString().slice(0,10) : ''
    const flat = rate.request ? ' + $' + rate.request + '/次' : ''
    const write = rate.write == null ? '—' : unitPrice(rate.write, unit) + (rate.hour == null ? '' : ' / ' + unitPrice(rate.hour, unit) + ' (1h)')
    const factor = rate.currency === 'CNY' ? 1 : usdCny
    const [read, hit, completion] = rate.rates.map(n => n * factor)
    rows.set(id, { name, source:rate.name, read, hit, completion, cacheWrite:rate.write == null ? null : rate.write * factor,
      html:`<tr>${label}<td>${source}${stamp}${rate.tier ? ' · ' + rate.tier : ''}${flat}</td>
      ${rate.rates.map(n => `<td class="num">${unitPrice(n, unit)}</td>`).join('')}<td class="num">${write}</td></tr>` })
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
  const list = [...rows.values()]
  sortRows(list, sort)
  const en = document.documentElement.lang === 'en'
  return `<div class="um-prices">
    <div class="um-section-title">${en ? 'Rate / 1M Token · FX' : '单价 / 1M Token · 汇率'} ${reviewed} · <a href="${fxSource}" target="_blank" rel="noreferrer">${en ? `1 USD ≈ ${usdCny} CNY` : `1 美元 ≈ ${usdCny} 元`} ↗</a></div>
    <div class="um-table-wrap"><table class="um-table">
      <thead><tr>${heading(sort,'name','模型')}${heading(sort,'source','价格来源')}
        ${heading(sort,'read','普通输入','num')}${heading(sort,'hit','缓存命中','num')}
        ${heading(sort,'completion','输出','num')}${heading(sort,'cacheWrite','缓存写入','num')}</tr></thead>
      <tbody>${list.map(r=>r.html).join('') || '<tr><td colspan="6">暂无模型</td></tr>'}</tbody>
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
const tokenLabel = r => tokenHTML(knownUsage(r,tokens(r)))
const hitRate = r => r.input && r.cacheReported ? percent(r.cached / r.input) : '—'
const avg = r => r.count ? fmtSec(r.seconds/r.count) : '—'

function headline(stats, usageOnly) {
  const values = [
    ['总 Token',tokenLabel(stats)],
    ['调用次数',fmtNum(stats.count)],['缓存命中率',hitRate(stats)],['平均耗时',avg(stats)],
  ]
  if (!usageOnly) values.unshift([stats.cost?.actual ? billingSource(stats.cost) : '预估费用', costLabel(stats.cost)])
  return `<dl class="um-metrics${usageOnly ? ' um-usage-only' : ''}">${values.map(([key,value]) =>
    `<div><dt>${key}</dt><dd>${value}</dd></div>`).join('')}</dl>`
}

function breakdown(s, usageOnly) {
  const cost = s.cost
  const parts = [
    ['失败',fmtNum(s.failed)], ['累计耗时',fmtSec(s.seconds)], ['缓存命中',s.cacheReported ? tokenHTML(s.cached) + ' (' + hitRate(s) + ')' : '—'],
    ['思考 Token',tokenHTML(s.reasoning)],
  ]
  if (!usageOnly) parts.push(['可计价',cost ? fmtNum(cost.priced) + ' 次' : '…'],
                             ['缓存未报',cost ? fmtNum(cost.noCacheInfo) + ' 次' : '…'])
  if (cost?.actual) parts.push(['平台实扣',fmtNum(cost.actual) + ' 次'])
  if (cost?.snapshot) parts.push(['快照估算',fmtNum(cost.snapshot) + ' 次'])
  if (cost?.retro) parts.push(['其中历史补算',fmtNum(cost.retro) + ' 次'])
  if (cost?.written) parts.push(['缓存写入',tokenHTML(cost.written)])
  if (cost?.USD) parts.push(['原币费用',money(cost.USD,'$',6) + ' + ' + money(cost.CNY,'¥',6)])
  return `<dl class="um-meta">${parts.map(([key,value]) => `<div><dt>${key}</dt><dd>${value}</dd></div>`).join('')}</dl>`
}

function histogram({columns,total},unit,filter,usageOnly) {
  const byCount = tokens(total) === 0
  const labelValue = byCount ? fmtNum : tokenHTML
  const value = byCount ? r => r.count : tokens
  const split = byCount ? r => r.failed : r => r.output
  const labels = byCount ? ['成功','异常'] : ['输入','输出']
  const size = columns[0]?.ids.length
  const title = size > 1 ? '每 ' + size + (unit === '对局' ? ' 局' : ' ' + unit) : unit
  const peak = Math.max(1,...columns.map(value))
  const step = Math.max(1,10 ** Math.floor(Math.log10(peak/3)))
  const tick = Math.ceil(peak/3/step)*step
  const stride = Math.ceil(columns.length/8)
  const scale = [3,2,1,0].map(n => `<i style="bottom:${n/3*100}%"><span>${byCount ? fmtNum(tick*n) : formatTokens(tick*n)}</span></i>`).join('')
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
        ${usageOnly ? '' : `<span>费用 <b>${costLabel(b.cost)}</b></span>`}</span>
    </button>`
  }).join('')
  return `<div class="um-trend ${byCount ? 'um-by-count' : ''}">
    <div class="um-heading"><strong>${title}${byCount ? '调用' : '用量'}</strong>
      <span class="um-key"><i></i>${labels[0]} <b>${labelValue(value(total)-split(total))}</b></span>
      <span class="um-key"><i></i>${labels[1]} <b>${labelValue(split(total))}</b></span>
    </div>
    <div class="um-plot">${scale}${bars}</div>
  </div>`
}

function distribution(order, mode, usageOnly) {
  const options = { cost:'费用占比', tokens:'Token 占比', count:'调用占比' }
  if (usageOnly) delete options.cost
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

function table(rows,{ history, calls, active, failure, unit, expanded, diagnostics, sort, usageOnly }) {
  const usageLabel = calls ? exactUsage : tokenHTML
  const max = rows.reduce((n,r) => Math.max(n,tokens(r)),1)
  return `<table class="um-table${diagnostics ? ' um-diagnostics' : ''}">
    <thead><tr>
      ${history ? heading(sort,'turn','对局') : calls ? heading(sort,'turn',unit + ' / 模型') : heading(sort,'name','模型')}
      ${usageOnly ? '' : heading(sort,'cost','费用')}${heading(sort,'tokens','总 Token','um-usage')}
      ${heading(sort,'input','输入','um-extra')}${heading(sort,'output','输出','um-extra')}
      ${heading(sort,'cached','缓存命中','um-cache')}
      ${calls ? heading(sort,'status','状态') : heading(sort,'count','调用') + heading(sort,'failed','失败')}
      ${heading(sort,history || calls ? 'seconds' : 'average',history ? '总耗时' : calls ? '耗时' : '均耗时','um-time')}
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
      const outcome = calls
        ? `<td>${r.failed
          ? `<em>${diagnostics && r.error ? escHtml(r.error) : r.retry ? '重试失败' : failure}</em>`
          : r.retry ? '重试成功' : '成功'}</td>`
        : `<td>${fmtNum(r.count)}</td><td class="um-failed">${r.failed ? `<em>${fmtNum(r.failed)}</em>` : '0'}
          ${diagnostics && r.failed ? `<small>失败累计 ${r.failedSeconds.toFixed(2)}s</small>` : ''}</td>`
      const input = usageLabel(knownUsage(r,r.input))
      const output = usageLabel(knownUsage(r,r.output))
      const source = billingSource(r.cost)
      const note = r.cost && [costNote(r.cost), billingNote(r.cost)].filter(Boolean).join(' · ')
      const title = [r.cost?.USD ? money(r.cost.USD,'$',6) : '',note].filter(Boolean).join(' · ')
      return `<tr class="um-item" data-row="${i}">
        <td><button class="um-identity" title="${escHtml(r.model || r.name)}" data-um="row-${i}"
          ${calls || history ? `aria-expanded="${details}"` : `aria-label="查看${escHtml(r.name)}的调用明细"`}>
          ${id}${icon(details ? 'down' : 'next')}
        </button></td>
        ${usageOnly ? '' : `<td class="um-price" title="${escHtml(title)}">${costLabel(r.cost,calls ? 6 : 4)}${source ? '<small>' + source + '</small>' : ''}</td>`}
        <td class="um-usage"><div><span class="um-meter"><i style="width:${tokens(r)/max*100}%;background:${escHtml(r.color)}"></i></span>${usageLabel(knownUsage(r,tokens(r)))}</div></td>
        <td class="um-extra">${input}</td>
        <td class="um-extra">${output}</td>
        <td class="um-cache">${r.cacheReported ? usageLabel(r.cached) : '—'}${r.cached ? ` <small>${hitRate(r)}</small>` : ''}</td>
        ${outcome}<td class="um-time">${history || calls ? fmtSec(r.seconds) : avg(r)}
          ${diagnostics && !calls ? `<small>最长 ${fmtSec(r.longest)}</small>` : ''}</td></tr>
        ${details ? `<tr><td class="um-expanded" colspan="${(calls ? 8 : 9) - Number(!!usageOnly)}">
          ${diagnostics ? `#${escHtml(r.seq)} · ${new Date(r.created*1000).toLocaleTimeString('zh-CN')} · 第 ${escHtml(r.attempt)} 次尝试 · 第 ${escHtml(r.send)} 次发送 · ` : ''}
          ${history ? '#' + r.turn + ' · ' + r.latest + ' ' + unit : (r.phase ? escHtml(r.phase) + ' · ' : '') + escHtml(r.model)}
          · 输入 ${input} · 输出 ${output} · 思考 ${usageLabel(r.reasoning)}
          · 缓存 ${r.cacheReported ? usageLabel(r.cached) : '未报告'} · ${fmtSec(r.seconds)}
          ${r.missing ? ' · 用量不全' : ''} ${escHtml(note)}
          ${r.error ? `<em>${escHtml(r.error)}</em>` : ''}</td></tr>` : ''}`
    }).join('')}</tbody></table>`
}

// HTTP on a LAN may lack the Clipboard API. Try a selection copy while
// the click is still active, leaving it selected only if both methods fail.
async function copyExchange(pre, isCurrent) {
  try {
    await navigator.clipboard.writeText(pre.textContent)
    return true
  } catch {
    if (!isCurrent()) return false
    const active = document.activeElement
    pre.focus({preventScroll:true})
    const selection = window.getSelection()
    selection.selectAllChildren(pre)
    try {
      if (!document.execCommand('copy')) return false
    } catch {
      return false
    }
    selection.removeAllRanges()
    active?.focus({preventScroll:true})
    return true
  }
}

// Fetch only the expanded exchange. Never mix private text with chart or history data.
async function showExchange(cell, load, seq, signal) {
  const panel = document.createElement('div')
  panel.className = 'um-exchange'
  panel.translate = false
  cell.append(panel)
  panel.textContent = '正在读取调用详情…'
  try {
    const {request = null, response = null, previous, record, transport} = await load(seq,signal)
    if (signal.aborted) return
    const message = response?.choices?.[0]?.message
    const thought = message?.reasoning_content || message?.reasoning || message?.thinking || message?.reasoning_details
    const format = value => typeof value === 'string' ? value : JSON.stringify(value,null,2)
    // Older receipts retained roles and token counts but never stored message bodies.
    const receiptOnly = request?.messages?.length && request.messages.every(m => m.role && !('content' in m))
    const tabs = record ? [
      ['思考 / 计划', () => record.thought || '未保存思考内容'],
      ['回复', () => (record.action?.raw ?? record.action) || '未保存回复内容'],
      ['保存的记录', () => record],
    ] : receiptOnly ? [
      ['历史回执', () => ({request,response})],
    ] : [
      ['提示词', () => request?.messages?.map(m => m.role + '\n' +
        format(Object.keys(m).length === 2 && m.content != null ? m.content : m)).join('\n\n') || '未收到提示词'],
      ['思考', () => thought || '接口未返回可读思考内容'],
      ['回复', () => message?.tool_calls ? message : message?.content || '未收到文本回复'],
      ['完整请求', () => request],
      ['完整响应', () => response || '未收到有效响应'],
      ['完整请求和响应', () => previous?.length ? [...previous, {request,response}] : {request,response}],
    ]
    if (transport) tabs.unshift(['传输诊断', () => transport])
    const nav = document.createElement('div')
    nav.className = 'um-tabs'
    const pre = document.createElement('pre')
    pre.tabIndex = 0
    panel.replaceChildren(nav,pre)
    if (receiptOnly || record || previous?.length) {
      const note = document.createElement('span')
      note.textContent = record ? '此记录未保存完整请求和响应'
        : receiptOnly ? '此记录未保存提示词和回复原文'
        : `共发送 ${previous.length + 1} 次，完整请求和响应含全部重试`
      nav.append(note)
    }
    const actions = document.createElement('div')
    actions.className = 'um-copy-actions'
    let version = 0
    function resetCopy() {
      version++
      for (const button of actions.children) button.lastChild.textContent = button.dataset.label
    }
    for (const [label,value] of tabs) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.textContent = label
      btn.onclick = () => {
        resetCopy()
        for (const b of nav.children) if (b !== actions) b.setAttribute('aria-pressed',b === btn)
        pre.textContent = format(value())
        pre.scrollTop = 0
      }
      nav.append(btn)
    }
    const combined = nav.lastChild
    for (const [cls,label,target] of [['um-copy','复制'],['um-copy-all','复制全部',combined]]) {
      if (receiptOnly && target) continue
      const copy = document.createElement('button')
      copy.type = 'button'
      copy.className = cls
      copy.dataset.label = label
      copy.title = target ? (record ? '复制保存的记录' : '复制完整请求和响应') : '复制当前内容'
      copy.innerHTML = icon('copy') + '<span aria-live="polite"></span>'
      copy.onclick = async () => {
        if (target) target.click()
        else resetCopy()
        const current = version
        const isCurrent = () => current === version && !signal.aborted
        const ok = await copyExchange(pre,isCurrent)
        if (!isCurrent()) return
        copy.lastChild.textContent = ok ? '已复制' : '请手动复制'
        setTimeout(() => { if (isCurrent()) resetCopy() },2000)
      }
      actions.append(copy)
    }
    nav.append(actions)
    nav.querySelector('button').click()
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
  root.setAttribute('aria-labelledby','um-title')
  document.body.appendChild(root)

  const unit = game === 'mafia' ? '阶段' : '回合'
  const failure = ['tank','tetris','mafia'].includes(game) ? '失败' : '失败 / 降级'
  let ctx = { match:null, matches:[], calls:[], models:{} }
  let scope = 'current', tab = 'models', metric, filter, expanded
  let seat = '', phase = '', sorts = {}
  let prices = false, details = false, limit = 40
  let lastView, costs, revision = 0, opener, exchange
  const query = selector => root.querySelector(selector)
  function selectTab(key,selection = null) {
    if (key === 'models' || selection) {
      seat = phase = ''
    }
    tab = key
    filter = selection
    expanded = null
    limit = 40
  }
  function resetView() {
    prices = details = false
    metric = null
    selectTab('models')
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

  function draw(resetScroll = false, keepPanel = false) {
    // New live calls should not reset the selected tab or refetch an immutable exchange.
    const panel = keepPanel && ctx.loadDetail && expanded != null && query('.um-exchange')
    const top = panel && panel.getBoundingClientRect().top
    const innerScroll = panel && panel.querySelector('pre')?.scrollTop
    const { match, matches, models, calls } = ctx
    const all = scope === 'all'
    const body = query('.ar-modal-body')
    const scroll = !resetScroll && body?.scrollTop
    const priceX = query('.um-table-wrap')?.scrollLeft
    const active = root.contains(document.activeElement) ? document.activeElement : null
    const focus = active?.dataset.um
    const tableKey = prices ? 'prices' : all ? 'history' : tab
    const sort = sorts[tableKey]
    const scopeButton = (key,text) => `<button data-um="scope-${key}" data-um-scope="${key}" aria-pressed="${!prices && scope === key}">${text}</button>`
    root.innerHTML = `
      <div class="ar-modal-card">
        <div class="ar-modal-head">
          <h3 id="um-title">${icon('chart')} ${ctx.usageOnly ? 'AI 用量' : 'AI 用量与费用'}</h3>
          <div class="um-tabs" role="group" aria-label="统计范围">
            ${ctx.currentOnly
              ? '<strong>本局统计</strong>'
              : scopeButton('current','当前对局 #' + (match?.id ?? '—')) +
                scopeButton('all','全部历史 <span>' + matches.length + '</span>')}
            ${ctx.refresh && !all ? '<button data-um="refresh">刷新</button>' : ''}
          </div>
          ${ctx.usageOnly ? '' : `<button class="um-rates" data-um="rates" aria-expanded="${prices}">
            ${prices ? icon('back') + '返回概览' : icon('tag') + '模型单价'}
          </button>`}
          <button class="ar-modal-close" data-um="close" aria-label="关闭">${icon('close')}</button>
        </div>
        <div class="ar-modal-body"></div>
      </div>`
    const content = query('.ar-modal-body')
    if (prices) content.innerHTML = priceList(models || {},calls,sort)
    else drawOverview(content,all,tableKey,sort)
    const cell = !all && tab !== 'models' && ctx.loadDetail && query('.um-expanded')
    if (cell && panel) {
      cell.append(panel)
      if (innerScroll) panel.querySelector('pre').scrollTop = innerScroll
      content.scrollTop = panel.getBoundingClientRect().top - top
    } else {
      exchange?.abort()
      if (cell) {
        exchange = new AbortController()
        showExchange(cell,ctx.loadDetail,expanded,exchange.signal)
      }
      content.scrollTop = scroll || 0
    }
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
    query('[data-um="rates"]')?.addEventListener('click', () => { prices = !prices; draw(true) })
    root.querySelectorAll('[data-um-scope]').forEach(btn => btn.onclick = () => {
      scope = btn.dataset.umScope
      resetView()
      render(true)
    })
    for (const button of root.querySelectorAll('[data-sort]')) {
      button.onclick = () => {
        const key = button.dataset.sort
        const asc = sort?.key === key ? !sort.asc : key === 'name' || key === 'source'
        sorts[tableKey] = { key, asc }
        draw()
      }
    }
  }

  function drawOverview(content,all,tableKey,sort) {
    const { match, matches, models, calls, usageOnly } = ctx
    const diagnostics = !all && ctx.diagnostics
    const data = all ? historyUsage(matches,costs) : currentUsage(calls,usageOnly)
    const { total } = data
    const showCalls = !all && tab !== 'models'
    const identities = new Map()
    const modelKey = r => r.seat + '|' + r.model
    data.models.forEach((r,i) => {
      if (all) {
        r.name = '#' + r.turn
        return
      }
      r.name = match?.names?.[r.seat] || r.seat
      r.full = modelLabel(models,r.model)
      r.provider = providerLabel(models,r.model)
      r.color = seatColors[r.seat] || palette[i % palette.length]
      if (showCalls) identities.set(modelKey(r),r)
      if (r.name === r.seat || diagnostics) {
        const brand = BRAND_META[matchModelBrand(r.full)]?.label
        if (r.name === r.seat) r.legend = r.name + ' · ' + (brand || (r.model === 'local' ? '本地' : shortModelName(r.full)))
        const label = diagnostics && (brand || shortModelName(r.full))
        if (label && label !== r.name) r.wheelName = r.legend = r.name+' · '+label
      }
    })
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
    if (diagnostics && !showCalls && !sort) rows.sort((a,b)=>b.failedSeconds-a.failedSeconds || b.longest-a.longest)
    if (tab === 'errors') rows = rows.filter(r => r.failed)
    if (filter?.ids) rows = rows.filter(r => filter.ids.includes(r.turn))
    if (filter?.model) rows = rows.filter(r => r.seat === filter.seat && r.model === filter.model)
    let controls = ''
    if (diagnostics && showCalls) {
      if (seat) rows = rows.filter(r=>r.seat === seat)
      if (phase) rows = rows.filter(r=>r.phase === phase)
      const slowest = sort?.key === 'seconds' && !sort.asc
      const options = (key,value,label) => [...new Set(calls.map(c=>c[key]))].map(k =>
        `<option value="${escHtml(k)}" ${k===value?'selected':''}>${escHtml(label(k))}</option>`).join('')
      controls = `<div class="um-filters">
        ${filter?.model ? '' : `<select data-um="seat" aria-label="按玩家筛选"><option value="">全部玩家</option>${options('seat',seat,s=>match.names[s] || s)}</select>`}
        <select data-um="phase" aria-label="按阶段筛选"><option value="">全部阶段</option>${options('phase',phase,p=>p)}</select>
        <button data-um="slowest" aria-pressed="${slowest}">最慢优先</button><small>${rows.length} 次</small></div>`
    }
    sortRows(rows, sort)
    const visible = rows.slice(0,limit)
    if (showCalls) {
      for (const r of visible) {
        const { name, full, provider, color } = identities.get(modelKey(r))
        Object.assign(r,{ name, full, provider, color })
      }
    }

    const tabs = [[ 'models', all ? '对局统计' : '模型统计' ]]
    if (!all) tabs.push(['calls','调用明细',total.count])
    if (total.failed || tab === 'errors') tabs.push(['errors',all ? '异常对局' : '异常',all ? data.models.filter(r => r.failed).length : total.failed])
    const warnings = [total.cost && costNote(total.cost),total.missing && fmtNum(total.missing) + ' 次用量不全'].filter(Boolean)
    content.innerHTML = `
      ${headline(total,usageOnly)}
      ${total.count ? `<div class="um-charts">${histogram(data,all ? '对局' : unit,filter,usageOnly)}${distribution(order,mode,usageOnly)}</div>` : ''}
      <div class="um-tools">
        <div class="um-tabs" role="group" aria-label="用量明细">
          ${tabs.map(([key,text,count]) => `<button data-um="tab-${key}" aria-pressed="${tab===key}">${text}${count != null ? ' <span>'+fmtNum(count)+'</span>' : ''}</button>`).join('')}
        </div>
        <button data-um="details" aria-expanded="${details}" aria-label="统计详情" title="统计详情">
          ${warnings.length ? `<em>${escHtml(warnings[0])}</em>` : '<span>统计详情</span>'}${icon('info')}
        </button>
      </div>
      ${details ? breakdown(total,usageOnly) + (warnings.length ? `<div class="um-warning">${escHtml(warnings.join(' · '))}</div>` : '') : ''}
      ${filter ? `<button data-um="clear">${escHtml(filter.label)} · ${rows.length} ${all ? '局' : '次调用'} ${icon('close')}</button>` : ''}
      ${controls}
      ${rows.length ? table(visible,{ history:all,calls:showCalls,active:match?.id,failure:usageOnly ? '失败' : failure,unit,expanded,diagnostics,sort,usageOnly })
        : `<div class="um-empty">${tab === 'errors' ? '暂无异常' : '暂无调用记录'}</div>`}
      ${rows.length > limit ? `<button data-um="more">加载更多 · ${limit} / ${fmtNum(rows.length)} ${icon('down')}</button>` : ''}`
    if (controls) {
      const apply = () => { expanded = null; limit = 40; draw() }
      const player = query('[data-um=seat]')
      if (player) player.onchange = () => { seat = player.value; apply() }
      query('[data-um=phase]').onchange = e => { phase = e.target.value; apply() }
      query('[data-um=slowest]').onclick = () => {
        sorts[tableKey] = sort?.key === 'seconds' && !sort.asc ? null : { key:'seconds', asc:false }
        apply()
      }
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
    draw(force, !force)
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
      sorts = {}
      resetView()
      root.hidden = false
      render(true)
    },
    update, close,
  }
}
