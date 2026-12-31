import { english, t } from './locale.js'
import { escHtml as esc, shortModelName, upstreamSource, upstreamVendors } from './model-text.js'
import { modelLogoSvg } from './providers-modal.js'
import { games as icons } from './game-icons.js'

const text = (zh, en) => english ? en : zh
const platformDefault = text('平台默认','Provider default')
const program = 'tank-program'
const codeGames = [program, 'moto', 'hideseek', 'island']
const fields = {
  budget: text('输出上限 · Token','Max tokens'),
  mode: text('推理模式','Reasoning'),
  effort: text('推理强度','Effort'),
}
const labels = {
  0:platformDefault,
  on:text('开启','On'), off:text('关闭','Off'),
  low:text('低','Low'), medium:text('中','Medium'), high:text('高','High'), max:text('最高','Max'),
}
const label = value => labels[value] || (value >= 1024 ? value/1024+'K' : String(value))

export function mountGameOptions(panel, summary, data, api, view = {}) {
  const games = summary.catalog.filter(g => data.games.includes(g.id)).flatMap(g =>
    g.id === 'tank' && data.games.includes(program) ? [
      {id:program, title:t(g.title)+' · '+t('编程赛')},
      {id:g.id, title:t(g.title)+' · '+t('实时决策赛')},
    ] : [g])
  let game = games.find(g => data.overrides[g.id])?.id || games[0]?.id
  if (!game) return
  const reset = text('恢复','Reset')
  const defaults = text('游戏默认','Game defaults')
  panel.innerHTML = `<div class="go-tools">
    <select aria-label="${text('选择游戏','Game')}">${games.map(g =>
      `<option value="${esc(g.id)}">${esc(t(g.title))}</option>`).join('')}</select>
    <input type="search" aria-label="${text('搜索模型','Search models')}" placeholder="${text('搜索模型或平台','Search model or provider')}">
    <span role="status"></span></div><div class="go-list"></div>`
  const picker = panel.querySelector('select'), search = panel.querySelector('input')
  const status = panel.querySelector('[role=status]'), list = panel.querySelector('.go-list')
  if (games.some(g => g.id === view.game)) game = view.game
  picker.value = game
  search.value = view.query || ''
  const changed = document.createElement('button')
  changed.type = 'button'
  changed.className = 'go-changed'
  changed.onclick = () => { view.changed = !view.changed; draw() }
  search.after(changed)

  function row(route, settings) {
    const base = route === '*'
    const [vendor, model] = route.split('|')
    const lan = vendor === 'lan' || vendor.startsWith('lan-')
    const provider = summary.profiles[vendor]?.label || vendor
    const source = !base && upstreamSource(model)
    const channel = source ? provider + ' · ' + (upstreamVendors.get(source)?.[1] || source) : provider
    const name = base ? defaults : shortModelName(model)
    const coding = codeGames.includes(game)
    const initial = coding ? data.programDefaults : data.routes[route]
    const inherited = base ? initial || {} : {...initial, ...settings['*']}
    const limitedLan = lan && !coding
    if (limitedLan) inherited.budget = Math.min(4096, inherited.budget || 4096)
    const own = settings[route] || {}
    const mode = own.mode || inherited.mode
    const select = (field, values) => {
      const singleEffort = game === 'junqi' && field === 'effort'
      const title = fields[field]
      const fallback = inherited[field]
      const from = !base ? text('继承','Inherit') : coding ? text('默认','Default') : text('模型中心','Models')
      const usePolicy = field==='budget' && settings['*']?.budget==null && !['mafia','junqi','tank',...codeGames].includes(game)
      const hint = singleEffort
        ? (base ? platformDefault : from+' · '+label(settings['*']?.effort || 0))
        : usePolicy ? text('游戏策略','Game policy')
        : fallback!=null ? from+' · '+label(fallback) : from
      const disabled = !singleEffort && field === 'effort' && (lan || mode === 'off')
      if (disabled) return `<label><small>${title}</small><select disabled data-field="effort" aria-label="${esc(name+' '+title)}"><option>—</option></select></label>`
      return `<label${singleEffort ? ' class="go-platform"' : ''}><small>${field==='budget' ? text('输出上限','Max tokens') : title}</small>
        <select aria-label="${esc(name+' '+title)}" data-field="${field}"
          class="${own[field]!=null?'go-custom':''}">
          <option value="">${esc(hint)}</option>
          ${values.map(v=>`<option value="${v}" ${v===own[field]?'selected':''}>${label(v)}</option>`).join('')}
        </select></label>`
    }
    return `<div class="go-row" data-route="${esc(route)}">
      <div class="go-id">${base ? `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[game===program?'tank':game]||''}</svg>` : modelLogoSvg(model)}
        <div title="${esc(route)}"><strong translate="no">${esc(name)}</strong>
        <small>${base ? text('全部模型','All models') : esc(channel)}</small></div></div>
      ${select('budget',limitedLan ? data.budgets.filter(v=>v>0 && v<=4096) : data.budgets)}
      ${game !== 'junqi' ? select('mode',['on','off'])+select('effort',['low','medium','high','max'])
        : !lan && data.junqiEfforts?.length ? select('effort',data.junqiEfforts)
        : `<span class="go-platform">${platformDefault}</span>`}
      <button type="button" data-reset aria-label="${esc(reset+' '+name)}" ${settings[route]?'':'disabled'}>${reset}</button>
    </div>`
  }
  function draw() {
    const settings = data.overrides[game] || {}
    const routes = Object.keys(data.routes)
    const query = search.value.toLowerCase().trim()
    Object.assign(view, {game, query:search.value})
    changed.textContent = text('已调整','Custom') + ' · ' + routes.filter(key=>settings[key]).length
    changed.setAttribute('aria-pressed', String(!!view.changed))
    const filtered = routes.filter(key => (!view.changed || settings[key]) &&
      (key+' '+(summary.profiles[key.split('|')[0]]?.label || '')).toLowerCase().includes(query))
    list.innerHTML = `<div class="go-row go-header"><span>${text('模型','Model')} · ${filtered.length}</span>
      <span>${fields.budget}</span>${game === 'junqi' ? `<span class="go-platform">${fields.effort}</span>`
        : `<span>${fields.mode}</span><span>${fields.effort}</span>`}</div>`
      + row('*',settings) + filtered.map(route=>row(route,settings)).join('')
      + (filtered.length ? '' : `<p class="oc-status">${text('暂无匹配模型','No matching models')}</p>`)
  }
  async function save(control) {
    const route = control.closest('[data-route]').dataset.route
    const before = data.overrides[game]?.[route] || {}
    const field = control.dataset.field
    const values = field ? {...before} : {}
    if (field && control.value) values[field] = field==='budget' ? Number(control.value) : control.value
    else if (field) delete values[field]
    picker.disabled = true
    list.inert = true
    status.classList.remove('oc-red')
    status.textContent = text('保存中…','Saving…')
    try {
      const next = await api('providers',{action:'set-game-options',game,route,before,values})
      if (!next.routes || !next.overrides) throw Error(text('未能确认保存，请刷新','Could not confirm save. Refresh to check.'))
      data = next
      status.textContent = text('已保存','Saved')
    } catch (e) {
      status.classList.add('oc-red')
      status.textContent = e.message
    } finally {
      list.inert = false
      picker.disabled = false
      draw()
      const target = [...list.querySelectorAll('[data-route]')].find(r=>r.dataset.route===route)
      target?.querySelector(field ? `[data-field="${field}"]` : 'select')?.focus({preventScroll:true})
    }
  }
  picker.onchange = () => {
    game = picker.value
    status.textContent = search.value = ''
    draw()
    list.scrollTop = 0
  }
  search.oninput = () => { draw(); list.scrollTop = 0 }
  list.onchange = e => save(e.target)
  list.onclick = e => { if (e.target.matches('[data-reset]')) save(e.target) }
  draw()
}
