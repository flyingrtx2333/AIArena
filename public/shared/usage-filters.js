import { escHtml, shortModelName, upstreamSource, upstreamVendors } from './model-text.js'
import { routeKey } from './model-names.js'
import { modelLogoSvg } from './providers-modal.js'
import { callStatus } from './usage-data.js'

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

export function modelLabel(models, key) {
  if (!key || key === 'local') return '本地启发式'
  return models?.[key] || key.split('|').pop()
}

export function providerLabel(models, key) {
  const raw = String(key)
  const bar = raw.indexOf('|')
  if (bar <= 0 || raw.startsWith('cast-')) return ''
  const provider = raw.slice(0, bar)
  const rawModel = raw.slice(bar + 1)
  const full = String(models?.[key] || '')
  const base = full.includes(' / ') ? full.split(' / ')[0] : PROVIDER_LABELS[provider] || provider
  const source = provider === 'flyingrtx' && upstreamSource(rawModel)
  return source ? `${base} · ${upstreamVendors.get(source)?.[1] || source}` : base
}

const statuses = { success:'成功', failed:'失败', degraded:'降级' }
// Public programming games identify portraits as cast-A|kimi etc. The
// seat prefix is neither a provider nor a distinct model across matches.
const route = r => (routeKey(r.model) || 'local').replace(/^cast-[A-H]\|/, '')

// Build choices only from visible receipts, never from the model catalog.
export function createUsageFilters() {
  let provider = '', status = '', search = '', open = false
  const selected = new Set()
  function reset() {
    provider = status = search = ''
    open = false
    selected.clear()
  }

  function prepare(rows, models, redraw, usageOnly) {
    const choices = new Map()
    const providers = new Set()
    for (const r of rows) {
      const key = route(r)
      if (choices.has(key)) continue
      const label = modelLabel(models,routeKey(r.model))
      const name = shortModelName(label)
      const source = usageOnly ? '' : key === 'local' ? '本地' : providerLabel(models,key)
      if (source) providers.add(source)
      choices.set(key,{key,label,name,source})
    }
    const active = !!(provider || selected.size || status)
    const include = active ? r => (!status || (r.status || callStatus(r)) === status)
      && (!provider || choices.get(route(r))?.source === provider)
      && (!selected.size || selected.has(route(r))) : null
    const options = (items,current) => items.map(([value,label]) =>
      `<option value="${escHtml(value)}" ${current===value?'selected':''}>${escHtml(label)}</option>`).join('')
    const list = [...choices.values()].filter(m => !provider || m.source === provider)
      .sort((a,b) => a.name.localeCompare(b.name,'zh-CN',{numeric:true}))
    const first = choices.get(selected.values().next().value)
    const caption = selected.size === 1 && first ? first.name : selected.size ? `已选 ${selected.size} 个模型` : '全部模型'
    const html = `<div class="um-facets" role="group" aria-label="用量筛选">
      ${providers.size ? `<select data-um="provider" aria-label="按提供商筛选"><option value="">全部提供商</option>
        ${options([...providers].sort().map(p => [p,p]),provider)}</select>` : ''}
      <details ${open?'open':''}><summary data-um="models" aria-label="按模型筛选" class="${selected.size?'is-filtered':''}"><span>${escHtml(caption)}</span></summary>
        <div class="um-pick">
          <input type="search" data-um="search" aria-label="搜索模型" placeholder="${usageOnly ? '搜索模型' : '搜索模型或提供商'}" value="${escHtml(search)}">
          <div class="um-choices">${list.map(({key,label,name,source},i) =>
            `<label title="${escHtml(key)}"><input type="checkbox" data-um="choice-${i}" value="${escHtml(key)}" ${selected.has(key)?'checked':''}>
            ${key === 'local' ? '' : modelLogoSvg(label)}<span>${escHtml(name)}</span><small>${escHtml(source)}</small></label>`).join('')}
            <small>没有匹配的模型</small></div>
        </div>
      </details>
      <select data-um="status" aria-label="按状态筛选"><option value="">全部状态</option>${options(Object.entries(statuses),status)}</select>
      <button type="button" data-um="reset" ${active?'':'disabled'}>重置</button>
    </div>`
    function bind(root) {
      const bar = root.querySelector('.um-facets')
      const picker = bar.querySelector('details')
      const input = bar.querySelector('[type=search]')
      const panel = bar.querySelector('.um-choices')
      function narrow() {
        search = input.value
        const q = search.trim().toLowerCase()
        let count = 0
        panel.querySelectorAll('label').forEach((el,i) => {
          const m = list[i]
          el.hidden = ![m.key,m.label,m.source].join(' ').toLowerCase().includes(q)
          if (!el.hidden) count++
        })
        panel.lastElementChild.hidden = !!count
      }
      input.oninput = narrow
      narrow()
      picker.ontoggle = () => {
        if (!picker.isConnected) return
        if (picker.open && !open) input.focus({preventScroll:true})
        open = picker.open
        if (!open) { input.value = ''; narrow() }
      }
      picker.onfocusout = e => {
        if (e.relatedTarget && !picker.contains(e.relatedTarget)) picker.open = open = false
      }
      picker.onkeydown = e => {
        if (e.key === 'Escape' && picker.open) {
          e.preventDefault()
          e.stopPropagation()
          picker.open = open = false
          picker.querySelector('summary').focus()
        }
      }
      root.onpointerdown = e => {
        if (!picker.contains(e.target)) picker.open = open = false
      }
      bar.onchange = e => {
        const el = e.target
        if (el === input) return
        if (el.type === 'checkbox') {
          open = true
          if (el.checked) selected.add(el.value)
          else selected.delete(el.value)
        } else if (el.dataset.um === 'provider') {
          provider = el.value
          if (provider) for (const key of selected) {
            if (choices.get(key)?.source !== provider) selected.delete(key)
          }
        } else status = el.value
        const scroll = panel.scrollTop
        redraw()
        const next = root.querySelector('.um-choices')
        if (next) next.scrollTop = scroll
      }
      bar.querySelector('[data-um=reset]').onclick = () => { reset(); redraw() }
    }
    return {html, bind, include}
  }
  return {prepare,reset}
}
