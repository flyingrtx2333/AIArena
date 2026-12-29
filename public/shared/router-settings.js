import { escHtml } from './model-text.js'

// Both the shared model center and StarOrbit edit the same provider profile.
const strategies = [
  ['price', '价格优先'], ['throughput', '高吞吐优先'],
  ['latency', '低延迟优先'], ['auto', '平台自动'],
]

export function routingControls(strategy = 'price') {
  if (!document.getElementById('router-settings-style')) {
    const link = document.createElement('link')
    link.id = 'router-settings-style'
    link.rel = 'stylesheet'
    link.href = '/shared/router-settings.css'
    document.head.append(link)
  }
  return `<div class="or-routing">
    <label><span>路由策略</span>
      <select class="ar-select" data-router-strategy>${strategies.map(([value, label]) =>
        `<option value="${value}" ${value === strategy ? 'selected' : ''}>${label}</option>`
      ).join('')}</select>
    </label>
    <span class="or-fallback">默认允许回退</span>
  </div>`
}

export function limitButton(escapedModel, caps = {}) {
  const capped = caps.prompt != null || caps.completion != null
  return `<button type="button" class="seat-mini-btn or-cap" data-router-limit="${escapedModel}"
    data-capped="${capped}" aria-haspopup="dialog">${capped ? '已限价' : '限价'}</button>`
}

export function editLimits(model, caps = {}, apply) {
  const dialog = document.createElement('dialog')
  dialog.className = 'or-limits'
  dialog.setAttribute('aria-labelledby', 'or-limits-title')
  dialog.innerHTML = `<form method="dialog">
    <header><strong id="or-limits-title">模型限价</strong><span>美元 / 1M Token</span></header>
    <div class="or-model" translate="no"></div>
    <div class="or-fields">
      <label>输入上限<input name="prompt" type="number" inputmode="decimal" min="0" step="any" placeholder="不限" autofocus></label>
      <label>输出上限<input name="completion" type="number" inputmode="decimal" min="0" step="any" placeholder="不限"></label>
    </div>
    <p>留空不限价。没有符合限价的线路时，请求会失败。</p>
    <footer>
      <button type="reset">清除限价</button>
      <button type="button">取消</button>
      <button type="submit">确定</button>
    </footer>
  </form>`
  dialog.querySelector('.or-model').textContent = model
  const inputs = dialog.querySelectorAll('input')
  for (const input of inputs) input.value = caps[input.name] ?? ''
  dialog.querySelector('[type=button]').onclick = () => dialog.close()
  dialog.querySelector('form').onsubmit = e => {
    e.preventDefault()
    const next = {}
    for (const input of inputs) {
      if (input.value !== '') next[input.name] = input.valueAsNumber
    }
    dialog.close()
    apply(next)
  }
  dialog.onkeydown = e => e.stopPropagation()
  dialog.onclose = () => dialog.remove()
  document.body.append(dialog)
  dialog.showModal()
}

export function providerButton(escapedModel, provider = {}) {
  const { order = [], ignore = [], allow_fallbacks: fallback = true } = provider
  const label = order.length ? order[0] + (order.length > 1 ? ' +' + (order.length - 1) : '')
    : ignore.length ? '已排除 ' + ignore.length : fallback ? '供应商' : '禁止回退'
  return `<button type="button" class="seat-mini-btn or-provider" data-router-provider="${escapedModel}"
    title="供应商 · ${escHtml(label)}" aria-label="${escapedModel} 供应商 · ${escHtml(label)}"
    aria-haspopup="dialog" data-set="${label !== '供应商'}">${escHtml(label)}</button>`
}

export function editProviders(model, saved = {}, apply) {
  let order = [...(saved.order || [])], ignore = [...(saved.ignore || [])]
  let rows = [], sort = 'input', ascending = true, message = ''
  const dialog = document.createElement('dialog')
  dialog.className = 'or-limits or-providers'
  dialog.setAttribute('aria-labelledby', 'or-provider-title')
  const columns = [
    ['name', '供应商'], ['input', '输入'], ['output', '输出'],
    ['throughput', '吞吐 T/s'], ['latency', '延迟 ms'], ['uptime', '可用率'],
  ]
  dialog.innerHTML = `<form method="dialog">
    <header><strong id="or-provider-title">模型供应商</strong>
      <label><input type="checkbox" name="fallback">允许自动回退</label></header>
    <div class="or-model" translate="no">${escHtml(model)}</div>
    <div class="or-choices"></div>
    <div class="or-search">
      <input type="search" placeholder="搜索供应商或精度" aria-label="搜索供应商或精度" autofocus>
      <span>美元 / 百万 Token · 近 30 分钟中位吞吐和延迟</span>
      <button type="button" name="refresh">刷新</button>
    </div>
    <div class="or-results">
      <table><thead><tr>${columns.map(([key, label]) =>
        `<th><button type="button" data-sort="${key}">${label}</button></th>`).join('')}<th></th></tr></thead>
        <tbody></tbody>
      </table>
    </div>
    <footer><button type="button" name="inherit">恢复平台默认</button>
      <button type="button" name="cancel">取消</button><button type="submit">确定</button></footer>
  </form>`
  const find = selector => dialog.querySelector(selector)
  const fallback = find('[name=fallback]'), search = find('[type=search]'), refresh = find('[name=refresh]')
  fallback.checked = saved.allow_fallbacks !== false
  const format = (n, suffix = '') => n == null ? '—' : Number(n.toPrecision(5)) + suffix
  function renderRows() {
    const term = search.value.trim().toLowerCase()
    const visible = rows.filter(row => [row.name, row.tag, row.quantization].join(' ').toLowerCase().includes(term))
    visible.sort((a, b) => {
      if (a[sort] == null || b[sort] == null) return Number(a[sort] == null) - Number(b[sort] == null)
      const cmp = sort === 'name' ? a.name.localeCompare(b.name) : a[sort] - b[sort]
      return ascending ? cmp : -cmp
    })
    for (const button of dialog.querySelectorAll('[data-sort]')) {
      button.parentElement.setAttribute('aria-sort', button.dataset.sort !== sort ? 'none' : ascending ? 'ascending' : 'descending')
    }
    find('tbody').innerHTML = visible.map(row => {
      const chosen = order.includes(row.tag), excluded = ignore.includes(row.tag)
      return `<tr data-tag="${escHtml(row.tag)}">
        <td translate="no">${escHtml(row.name)} ${escHtml(row.quantization?.toUpperCase())}<small>${escHtml(row.tag)}</small></td>
        <td>${format(row.input)}</td><td>${format(row.output)}</td><td>${format(row.throughput)}</td>
        <td>${format(row.latency)}</td><td>${format(row.uptime, '%')}</td>
        <td><button type="button" data-pick="order" aria-pressed="${chosen}">${chosen ? '已指定' : '指定'}</button>
        <button type="button" data-pick="ignore" aria-pressed="${excluded}">${excluded ? '已排除' : '排除'}</button></td></tr>`
    }).join('') || `<tr><td colspan="7" role="status">${escHtml(message || '没有匹配的供应商')}</td></tr>`
  }
  function render() {
    const chip = (tag, i, ranked) => `<div class="or-chip" data-tag="${escHtml(tag)}">
      <span translate="no">${ranked ? i + 1 + '. ' : ''}${escHtml(tag)}</span>
      ${ranked && i ? '<button type="button" data-up aria-label="上移">↑</button>' : ''}
      <button type="button" data-remove aria-label="移除">×</button></div>`
    const strategy = order.length ? (fallback.checked ? '优先顺序' : '仅限以下线路') : '沿用平台排序'
    find('.or-choices').innerHTML = `<div>${strategy}${order.map((tag, i) => chip(tag, i, true)).join('')}</div>` +
      (ignore.length ? `<div>排除${ignore.map((tag, i) => chip(tag, i, false)).join('')}</div>` : '')
    renderRows()
  }
  const abort = new AbortController()
  async function load() {
    refresh.disabled = true
    message = '正在获取供应商…'
    renderRows()
    try {
      const res = await fetch('/api/providers', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: abort.signal,
        body: JSON.stringify({ platform: 'openrouter', action: 'endpoints', model }),
      })
      const data = await res.json()
      if (!res.ok || !Array.isArray(data.endpoints)) throw Error(data.error || '无法获取供应商')
      rows = data.endpoints
      message = rows.length ? '' : '该模型暂无可用供应商'
    } catch (err) {
      rows = []
      message = err.message
    } finally {
      refresh.disabled = false
      renderRows()
    }
  }
  dialog.onclick = e => {
    const btn = e.target.closest('button')
    if (!btn) return
    const tag = btn.closest('[data-tag]')?.dataset.tag
    if (btn.name === 'cancel') return dialog.close()
    if (btn.name === 'refresh') return load()
    if (btn.name === 'inherit') {
      order = []
      ignore = []
      fallback.checked = true
    } else if (btn.dataset.sort) {
      const next = btn.dataset.sort
      ascending = sort === next ? !ascending : !['throughput', 'uptime'].includes(next)
      sort = next
    } else if (btn.hasAttribute('data-up')) {
      const i = order.indexOf(tag)
      order.splice(i - 1, 0, ...order.splice(i, 1))
    } else if (tag) {
      const pick = btn.dataset.pick
      const add = pick === 'order' ? !order.includes(tag) : !ignore.includes(tag)
      order = order.filter(x => x !== tag)
      ignore = ignore.filter(x => x !== tag)
      if (add && pick === 'order') {
        ignore = ignore.filter(x => !tag.startsWith(x + '/'))
        order.push(tag)
      } else if (add && pick === 'ignore') {
        order = order.filter(x => !x.startsWith(tag + '/'))
        ignore.push(tag)
      }
    } else return
    render()
  }
  search.oninput = renderRows
  fallback.onchange = render
  find('form').onsubmit = e => {
    e.preventDefault()
    dialog.close()
    apply({ ...(order.length && { order }), ...(ignore.length && { ignore }),
      ...(!fallback.checked && { allow_fallbacks: false }) })
  }
  dialog.onkeydown = e => e.stopPropagation()
  dialog.onclose = () => { abort.abort(); dialog.remove() }
  document.body.append(dialog)
  render()
  dialog.showModal()
  load()
}
