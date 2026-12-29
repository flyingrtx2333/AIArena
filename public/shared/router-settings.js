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
    <span class="or-fallback">故障时自动切换</span>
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
