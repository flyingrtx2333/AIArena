import {
  describeModel,
  escHtml as esc,
  modelLogoSvg,
  pickerIdentity,
  pickerSearchKey,
  pickerSeries,
  providerIconSvg,
  showModelPrices,
} from '/shared/providers-modal.js'
import { t } from '/shared/locale.js'
import { modelSearchTerms, routeKey } from '/shared/model-names.js'
import { upstreamVendors } from '/shared/model-text.js'
import { $, api, bindModals, localNames, seats, tr } from './panels.js'
import { paints } from './bike.js'
import { bikeChoice, fields, tourSettings } from './series.js'

const standIn = tr('代演', 'Stand-in')
const search = tr('搜索形象或模型', 'Search character or model')
const random = tr('随机种子', 'Random seed')

function choices({ models, profiles }) {
  return Object.keys(models)
    .filter((key) => key.includes('|') && Object.hasOwn(models, routeKey(key)))
    .map((key, index) => {
      const { provider, providerLabel, model, source } = describeModel(key, models, profiles)
      const identity = pickerIdentity(key, model)
      const vendors = [[provider, providerLabel]]
      if (source) vendors.push(upstreamVendors.get(source) || [source, source])
      const terms = [key, identity.label, t(identity.label), ...modelSearchTerms(key)]
      for (const [id, text] of vendors) terms.push(id, text, t(text))
      if (identity.actor) terms.push(standIn, ...modelSearchTerms(identity.actor))
      return {
        ...identity,
        key,
        index,
        provider,
        vendors,
        route: routeKey(key),
        search: terms.map(pickerSearchKey).join('\n'),
      }
    })
}

function option(m) {
  return `<label title="${esc(m.key)}">
    <input type="checkbox" value="${m.index}" data-model="${esc(m.key)}">
    <span><strong>${m.actor ? `<b>${standIn}</b> ${modelLogoSvg(m.route)} ` : ''}${esc(m.name)}</strong>
      <small>${m.vendors.map(([id, label]) => `<span>${providerIconSvg(id)}${esc(t(label))}</span>`).join('')}</small>
      <small data-model-price="${esc(m.route)}" hidden></small>
    </span></label>`
}

function riderRow(m, i, pair, type) {
  const index = pair ? 2 * i : i
  if (index >= seats.length)
    return `<li><b>—</b><span>${esc(m?.name || localNames[i])}</span><button type="button" data-remove="${i}" aria-label="${tr('移除', 'Remove')}">×</button></li>`
  const name = m ? m.name : pair ? localNames[index] + ' / ' + localNames[index + 1] : localNames[i]
  const duplicate = tr('复用策略添加车手', 'Add another rider with this strategy')
  const remove = tr('移除车手', 'Remove rider')
  return `<li><b style="--paint:${paints[index]}">${pair ? seats.slice(index, index + 2).join('·') : seats[i]}</b>
    <span title="${esc(m?.key || name)}">${esc(name)}</span>
    ${bikeChoice(i, type)}
    ${m && !pair ? `<button data-copy="${i}" type="button" title="${duplicate}" aria-label="${duplicate} ${seats[i]}">＋</button>` : ''}
    <button type="button" data-remove="${i}" title="${remove}" aria-label="${remove} ${seats[i]}">×</button>
    </li>`
}

export function setupCup(status, title, schedule) {
  $('new-modal').remove()
  bindModals()
  const models = choices(status)
  const routeCount = new Set(models.map((m) => m.route)).size
  const selected = []
  const types = []
  let limit = seats.length,
    pair = false
  $('mc').classList.add('mc-setup')
  $('mc-content').innerHTML = `<form id="mc-form">
    <section>
      <h1>${title}</h1>
      <div class="mc-row">
        <h2>${tr('参赛模型', 'Models')} <small id="mc-count" aria-live="polite"></small></h2>
        <label class="mc-search">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
          <input id="cup-search" type="search" aria-label="${search}" placeholder="${search}" autocomplete="off">
        </label>
        <button id="cup-all" type="button"></button>
        <button id="cup-clear" type="button">${tr('清空', 'Clear')}</button>
      </div>
      <div id="mc-models">${pickerSeries(models, option)}</div>
      <p id="mc-none" role="status" hidden>${models.length ? tr('没有匹配的模型', 'No matching models') : tr('暂无可用模型，可添加本地车手。', 'No models available. Add local riders to race.')}</p>
    </section>
    <section class="mc-settings">
      <label class="mc-name">${tr('赛事名称', 'Event name')}
        <input id="cup-name" maxlength="60" placeholder="${tr('摩托锦标赛', 'Sierra Cup')}" autocomplete="off">
      </label>
      ${fields()}
      <div class="mc-fields">
        <label>${tr('赛制', 'Format')}<select id="stages"><option value="3">${tr('三站锦标赛', '3 stages')}</option><option value="6">${tr('六站锦标赛', '6 stages')}</option></select></label>
        <label>${tr('赛道种子', 'Track seed')}<span class="mc-seed">
          <input type="number" id="nm-seed" step="1" required min="-9007199254740991" max="9007199254740991">
          <button type="button" id="mc-roll" aria-label="${random}" title="${random}">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10a8 8 0 1 0-1 7M20 4v6h-6"/></svg>
          </button></span></label>
      </div>
      <div class="mc-row">
        <h2><span id="grid-title"></span> <small id="mc-riders"></small></h2>
        <button id="mc-local" type="button">＋ ${tr('本地车手', 'Local rider')}</button>
      </div>
      <ol id="mc-lineup"></ol>
      <details open>
        <summary>${tr('分站赛程', 'Schedule')}<small id="mc-stages"></small></summary>
        <div id="mc-preview"></div>
      </details>
      <div role="alert" class="mc-error" id="setup-error" hidden></div>
      <div class="mc-submit">
        <span id="estimate" role="status"></span>
        <button type="submit" id="launch" disabled>${tr('创建并编写策略', 'Create and prepare')}</button>
      </div>
    </section>
  </form>`

  const list = $('mc-models'),
    lineup = $('mc-lineup'),
    seed = $('nm-seed'),
    stages = $('stages')
  const boxes = [...list.querySelectorAll('input')]
  showModelPrices(list, status.profiles?.openrouter?.prices)
  const submit = $('launch'),
    error = $('setup-error')
  let saving = false

  function update() {
    const remaining = Math.max(0, limit - selected.length)
    const writers = new Set(selected.filter(Boolean).map((m) => m.route))
    const visible = new Set()
    for (const box of boxes) {
      const m = models[box.value]
      box.checked = selected.includes(m)
      box.disabled = !box.checked && (!remaining || (pair && writers.has(m.route)))
      if (!box.parentElement.hidden && !writers.has(m.route)) visible.add(m.route)
    }
    $('cup-all').textContent =
      remaining && visible.size > remaining
        ? pair
          ? tr('选满 4 队', 'Fill 4 teams')
          : tr(`选满 ${limit} 人`, `Fill ${limit} seats`)
        : tr('全选', 'Select all')
    $('cup-all').disabled = !remaining || !visible.size
    $('cup-clear').disabled = !selected.length
    $('mc-local').disabled = !remaining
    $('mc-count').textContent = writers.size + ' / ' + routeCount
    $('mc-riders').textContent = selected.length + ' / ' + limit
    $('grid-title').textContent = pair ? tr('参赛车队', 'Teams') : tr('参赛车手', 'Riders')
    $('mc-local').textContent = pair ? tr('＋ 本地车队', '+ Local team') : tr('＋ 本地车手', '+ Local rider')
    lineup.innerHTML = selected.map((m, i) => riderRow(m, i, pair, types[i])).join('')
    for (const b of lineup.querySelectorAll('[data-copy]')) b.disabled = !remaining
    const n = writers.size
    $('estimate').textContent =
      selected.length < 2
        ? pair
          ? tr('至少选择 2 支车队', 'Select at least 2 teams')
          : tr('至少选择 2 名车手', 'Select at least 2 riders')
        : n
          ? tr(`${n} 个模型各写 1 次 · ${stages.value} 站复用`, `${n} drafts · ${stages.value} stages`)
          : tr('本地策略 · 0 次模型调用', 'Offline · No model calls')
    const validSeed = Number.isSafeInteger(seed.valueAsNumber)
    const invalid = selected.length > limit || (pair && writers.size !== selected.filter(Boolean).length)
    submit.disabled = saving || selected.length < 2 || invalid || !validSeed
    seed.setAttribute('aria-invalid', String(!validSeed))
    error.hidden = validSeed
    if (!validSeed) error.textContent = tr('请输入整数种子', 'Enter an integer seed')
    if (invalid) {
      error.hidden = false
      error.textContent = tr('请保留最多 4 队，每个模型限一队。', 'Keep at most four teams, one per model.')
    }
  }
  function filter() {
    const q = pickerSearchKey($('cup-search').value)
    for (const box of boxes) box.parentElement.hidden = !models[box.value].search.includes(q)
    for (const row of list.children) row.hidden = !row.querySelector('label:not([hidden])')
    $('mc-none').hidden = boxes.some((box) => !box.parentElement.hidden)
    list.scrollTop = 0
    update()
  }
  $('cup-search').oninput = filter
  $('cup-search').onkeydown = (e) => {
    if (e.key === 'Enter') e.preventDefault()
  }
  list.onchange = (e) => {
    const m = models[e.target.value]
    if (e.target.checked && selected.length < limit) selected.push(m)
    else if (!e.target.checked) {
      // Unchecking removes the model. Individual copies can be removed from the grid.
      for (let i = selected.length - 1; i >= 0; i--)
        if (selected[i] === m) {
          selected.splice(i, 1)
          types.splice(i, 1)
        }
    }
    update()
  }
  $('cup-all').onclick = () => {
    const routes = new Set(selected.filter(Boolean).map((m) => m.route))
    const shown = boxes.filter((b) => !b.parentElement.hidden).map((b) => models[b.value])
    for (const m of shown.sort((a, b) => Boolean(a.actor) - Boolean(b.actor))) {
      if (selected.length >= limit) break
      if (routes.has(m.route)) continue
      routes.add(m.route)
      selected.push(m)
    }
    update()
  }
  $('cup-clear').onclick = () => {
    selected.length = 0
    types.length = 0
    update()
  }
  $('mc-local').onclick = () => {
    if (selected.length < limit) selected.push(null)
    update()
  }
  lineup.onclick = (e) => {
    const b = e.target.closest('button')
    if (!b) return
    if (b.dataset.remove != null) {
      selected.splice(+b.dataset.remove, 1)
      types.splice(+b.dataset.remove, 1)
    }
    if (b.dataset.copy != null && selected.length < limit) selected.push(selected[b.dataset.copy])
    update()
  }
  function randomize() {
    seed.value = String(Math.floor(Math.random() * 1000000))
  }
  $('mc-roll').onclick = () => {
    randomize()
    update()
  }
  seed.oninput = update
  lineup.onchange = (e) => {
    if (e.target.dataset.bike != null) types[+e.target.dataset.bike] = e.target.value
  }
  function preview() {
    const series = tourSettings()
    pair = series.mode === 'team'
    limit = pair ? 4 : 8
    $('mc-preview').innerHTML = schedule(+stages.value, null, series)
    $('mc-stages').textContent = tr(`${stages.value} 站`, `${stages.value} stages`)
  }
  $('tour-mode').onchange =
    $('tour-world').onchange =
    stages.onchange =
      () => {
        preview()
        update()
      }
  $('mc-form').onsubmit = async (e) => {
    e.preventDefault()
    if (submit.disabled || saving) return
    saving = true
    submit.disabled = true
    submit.setAttribute('aria-busy', 'true')
    try {
      const grid = selected.flatMap((m, i) =>
        Array(pair ? 2 : 1).fill({ key: m?.key || 'local', type: types[i] || 'sport' }),
      )
      const result = await api('control', {
        action: 'cup_new',
        name: $('cup-name').value.trim(),
        seed: seed.valueAsNumber,
        models: Object.fromEntries(grid.map((m, i) => [seats[i], m.key])),
        series: { ...tourSettings(), bikes: Object.fromEntries(grid.map((m, i) => [seats[i], m.type])) },
        stages: +stages.value,
      })
      location.replace('?cup=' + result.cup)
    } catch (e) {
      saving = false
      submit.removeAttribute('aria-busy')
      update()
      error.textContent = e.message
      error.hidden = false
    }
  }
  randomize()
  preview()
  filter()
}
