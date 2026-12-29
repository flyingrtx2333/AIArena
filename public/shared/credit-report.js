import { tokenHTML } from './token-format.js'
import { english } from './locale.js'
import { escHtml as esc } from './model-text.js'

const tr = (zh, en) => english ? en : zh
const game = key => key === 'mafia' ? tr('狼人杀', 'Mafia') : tr('四国军棋', 'Junqi')
const money = (n, digits = 4) => n == null ? '—' :
  '¥' + (Math.round(n * 10**digits + 1e-9) / 10**digits).toFixed(digits)
const num = n => n.toLocaleString(english ? 'en' : 'zh-CN')
const date = n => new Date(n * 1000).toLocaleString(english ? 'en' : 'zh-CN', {dateStyle:'short', timeStyle:'short'})
const cost = r => r.calls <= r.missing ? '—' : (r.missing || r.incomplete ? '≥ ' : '') + money(r.actual + r.estimate)
const points = n => num(n) + tr(' 分', ' cr')
const states = {hold: tr('进行中', 'Active'), settle: tr('已结算', 'Settled'), refund: tr('已退款', 'Refunded')}
const stat = (label, val) => `<div><button type="button" data-breakdown><small>${label} ↘</small><strong>${val}</strong></button></div>`
const billed = r => tr('平台实扣 ', 'Reported ') + money(r.actual) + tr(' · 估算 ', ' · Estimate ') + money(r.estimate)
const counts = r => num(r.calls) + tr(' 次调用 · 失败 ', ' calls · Failed ') + r.failed +
  tr(' · 缺价或用量 ', ' · Unpriced ') + r.missing
const warning = label => '<em>' + label + '</em>'


const icons = {
  settings: 'M3 7h5m4 0h9M3 17h10m4 0h4M8 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0m5 10a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  gift: 'M3 8h18v4H3zM5 12v9h14v-9M12 8v13m0-13C5 9 4 3 8 3c3 0 4 5 4 5s1-5 4-5c4 0 3 6-4 5',
  price: 'M3 4h9l9 9-8 8-10-10ZM8 8h.01M12 12l3 3',
  edit: 'M4 16L16 4a2.8 2.8 0 0 1 4 4L8 20l-5 1ZM14 6l4 4',
  empty: 'M4 5h16v14H4zM4 10h16M4 14h16M9 10v9',
  search: 'M18 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 5 6',
}
const icon = key => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[key]}"/></svg>`
const pair = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`
const cash = value => money(value, Number.isInteger(value * 100) ? 2 : 4)
const empty = label => `<div class="cr-empty">${icon('empty')}${label}</div>`

function trend(rows) {
  const peak = Math.max(...rows.map(r => r.cost))
  const sum = rows.reduce((n, r) => n + r.cost, 0)
  const unknown = rows.some(r => r.missing)
  const bars = rows.map((r,i) => {
    const val = r.cost > 0 && r.cost < .01 ? '&lt;0.01' : r.cost.toFixed(2)
    return `<div title="${r.label} · ${billed(r)}">
      <span>${r.missing ? '≥' : ''}${r.cost ? val : ''}</span>
      <i style="height:${r.cost ? Math.max(2, 58 * r.cost / peak) : 0}px"></i>
      <small>${i === 6 ? tr('今日','Today') : r.label}</small></div>`
  }).join('')
  return `<section class="cr-trend">
    <header><h3>${tr('近七日模型费', '7-day spend')}</h3><small>${tr('合计 ', 'Total ')}${unknown ? '≥ ' : ''}${cash(sum)}</small></header>
    <div class="cr-chart">${bars}${peak ? '' : `<span>${unknown ? tr('部分调用缺少价格或用量','Some calls are unpriced') :
      tr('近七日暂无模型费用','No model spend in the last 7 days')}</span>`}</div>
  </section>`
}

function summary(d) {
  const b = d.budget
  const limit = b.limitFen / 100
  const percent = limit ? Math.min(100, b.cost * 100 / limit) : 100
  const state = b.blocked ? tr('已熔断', 'Paused') : tr('预算内', 'Within budget')
  const row = (label, value, sub) => `<div><small>${label}</small><strong>${value}</strong><small>${sub}</small></div>`
  return `<div class="cr-split">
    <section class="cr-spend${b.blocked ? ' cr-stop' : ''}">
      <header><h3>${tr('今日模型费', 'Model spend today')}</h3><span data-budget-state>${state}</span>
        <button type="button" data-budget-edit>${icon('edit')}${tr('调整预算','Edit budget')}</button></header>
      <div class="cr-amount"><strong>${b.missing ? '≥ ' : ''}${cash(b.cost)}</strong> / <span data-budget-limit>${money(limit,2)}</span></div>
      <div class="cr-meter"><i style="width:${percent}%"></i></div>
      <div class="cr-between"><span>${b.cost > limit ? warning(tr('超出 ','Over ') + cash(b.cost-limit)) :
        tr('剩余 ', 'Left ') + cash(b.remaining)}</span><small>${tr('北京时间 00:00 重置', 'Resets at 00:00 UTC+8')}</small></div>
      <div class="cr-between"><small>${billed(b)}</small>
        <button type="button" data-drill>${tr('今日开局明细','Games started today')} ↗</button></div>
    </section>${trend(b.trend)}</div>
    ${b.missing ? warning(b.missing + tr(' 次调用缺价或用量，未计入预算',' unpriced calls excluded')) : ''}
    ${b.blocked ? warning(tr('已暂停新开积分局，已有对局可继续','New credit games paused. Ongoing games continue.')) : ''}
    <div class="cr-activity">
      ${row(tr('今日开局','Games today'),num(b.games),num(b.players)+tr(' 位房主 · ', ' hosts · ') + num(b.active) + tr(' 局未结算', ' open'))}
      ${row(tr('今日领取','Credits claimed'),num(b.issued),num(b.claims)+tr(' 人领取',' users'))}
      ${row(tr('今日赠分用量','Free credits used'),num(b.gift),tr('上限 ','Cap ')+num(d.limit))}
      ${row(tr('今日发放 Pro','Pro trials today'),num(b.trials),tr('30 天试用','30-day trials'))}
    </div>`
}

function rates(d) {
  const r = d.rules
  if (!r) return ''
  const value = d.packFen / 100 / d.packPoints
  const rate = n => num(n / 100) + '×'
  return `<div class="cr-split cr-rates">
    <section><header><h3>${icon('gift')}${tr('赠分规则','Free credits')}</h3></header>
      <dl>${pair(tr('新人首次领取','Welcome credits'),points(r.welcome))}
        ${pair(tr('每周一补至','Monday balance'),points(r.weekly))}
        ${pair(tr('每日赠分用量上限','Daily free credit cap'),points(r.giftLimit))}</dl>
    </section>
    <section><header><h3>${icon('price')}${tr('按用量计费','Usage pricing')}</h3>
      <strong>${money(value, value === .01 ? 2 : 6)}${tr(' / 分',' / credit')}</strong></header>
      <dl>${pair(tr('基础模型成本倍率','Basic cost multiplier'),rate(r.basicRate))}
        ${pair(tr('Pro 模型成本倍率','Pro cost multiplier'),rate(r.proRate))}
        ${pair(tr('最低开局余额','Minimum balance'),points(1))}</dl>
    </section>
  </div>`
}

function edit(host, api, d, budget, done) {
  const r = d.rules
  const fields = budget ? [['budget',tr('每日预算','Daily budget'),d.budget.limitFen]] : [
    ['welcome',tr('新人首次领取','Welcome credits'),r.welcome],
    ['weekly',tr('每周一补至','Monday balance'),r.weekly],
    ['giftLimit',tr('每日赠分用量上限','Daily free credit cap'),r.giftLimit],
    ['basicRate',tr('基础模型成本倍率','Basic cost multiplier'),r.basicRate],
    ['proRate',tr('Pro 模型成本倍率','Pro cost multiplier'),r.proRate],
    ['packFen',points(d.packPoints) + tr('折算价',' value'),r.packFen],
  ]
  const isPrice = key => key === 'budget' || key === 'packFen' || key.endsWith('Rate')
  host.innerHTML = `<form class="cr-edit" novalidate><h3>${icon(budget ? 'edit' : 'settings')}${budget ?
    tr('调整预算','Edit budget') : tr('积分设置','Credit settings')}</h3>
    ${fields.map(([key,label,value]) => `<label>${label}<span>
      <input name="${key}" autocomplete="off" inputmode="${isPrice(key) ? 'decimal' : 'numeric'}" value="${isPrice(key) ? (value/100).toFixed(2) : value}">
      ${key.endsWith('Rate') ? '×' : isPrice(key) ? tr('元','CNY') : tr('分','cr')}</span></label>`).join('')}
    <p role="status"></p><footer><button type="button" data-cancel>${tr('取消','Cancel')}</button>
    <button type="submit" data-save>${tr('保存','Save')}</button></footer></form>`
  const form = host.querySelector('form')
  const status = form.querySelector('[role=status]')
  const save = form.querySelector('[data-save]')
  const controls = [...form.querySelectorAll('input,button')]
  function validate() {
    const changes = {}
    let error = '', changed = false
    for (const [key,label,value] of fields) {
      const input = form.elements.namedItem(key)
      const raw = input.value.trim()
      const currency = isPrice(key)
      const pattern = currency ? /^[0-9]{1,6}([.,][0-9]{1,2})?$/ : key === 'giftLimit' ? /^[0-9]{1,8}$/ : /^[0-9]{1,6}$/
      const n = currency ? Math.round(Number(raw.replace(',', '.')) * 100) : Number(raw)
      const valid = pattern.test(raw) && !(key === 'packFen' && n === 0) && (!key.endsWith('Rate') || n >= 1 && n <= 10000)
      input.setAttribute('aria-invalid', String(!valid))
      if (!valid && !error) error = label + ' · ' + (key.endsWith('Rate') ? '0.01–100' : currency ?
        (key === 'packFen' ? '0.01' : '0') + tr(' 至 999999.99 元，最多两位小数','–999999.99, up to two decimals') :
        tr('请输入整数 ','Enter an integer ') + (key === 'giftLimit' ? '0–99999999' : '0–999999'))
      changes[key] = n
      changed ||= n !== value
    }
    const paused = budget && changes.budget / 100 <= d.budget.cost
    status.classList.toggle('cr-warn', !!error || paused)
    status.textContent = error || (budget ? paused ?
      tr('保存后暂停新开积分局，已有对局可继续。','New credit games will pause. Ongoing games continue.') :
      tr('赠分和 Pro 试用共用预算，达限后暂停新开积分局。','Free and Pro trials share this limit for new games.') :
      tr('赠分填 0 暂停。模型费乘倍率后折算为积分，已开局价格不变。','Zero pauses a free credit rule. Rates multiply model cost for new games.'))
    save.disabled = !!error || !changed
    return changes
  }
  form.oninput = validate
  form.querySelector('[data-cancel]').onclick = () => done()
  form.onsubmit = async event => {
    event.preventDefault()
    event.stopPropagation() // The surrounding account panel also handles submit events.
    if (save.disabled) return
    const values = validate()
    if (save.disabled) return
    controls.forEach(c => { c.disabled = true })
    try {
      const result = await api('member/credits', budget ?
        {operation:'setBudget', limitFen:values.budget, version:d.budget.version} :
        {operation:'setRules', version:r.version, ...values})
      done(result)
    } catch (e) {
      controls.forEach(c => { c.disabled = false })
      status.classList.add('cr-warn')
      status.textContent = e.message
    }
  }
  validate()
  controls[0].select()
}

function model(r) {
  return '<div class="cr-model"><b translate="no">' + (r.game ? game(r.game) + ' · ' : '') + esc(r.model) +
    (r.seats ? ' × ' + r.seats : '') + '</b><strong>' + cost(r) + '</strong><small>' + counts(r) + ' · ' + billed(r) +
    (r.input == null ? '' : '<br>' + tr('输入 ', 'Input ') + tokenHTML(r.input) + tr(' · 缓存 ', ' · Cached ') +
      tokenHTML(r.cached) + tr(' · 输出 ', ' · Output ') + tokenHTML(r.output) +
      (r.noTokens ? tr(' · 缺用量 ', ' · Missing usage ') + r.noTokens : '')) + '</small></div>'
}

function match(r) {
  const label = game(r.game) + ' #' + r.number + (r.code ? ' · ' + esc(r.code) : '')
  return '<details class="cr-match"><summary><span><b>' + label + '</b><small>' + date(r.stamp) + ' · ' +
    esc(r.name || tr('已注销', 'Deleted')) + (r.ai ? ' · ' + r.ai + ' AI' : '') + '</small></span>' +
    '<span>' + states[r.status] + ' · ' + points(r.points) + '<small>' + tr('积分折价 ', 'Face ') + money(r.face, 2) + '</small></span>' +
    '<span><b>' + tr('模型费 ', 'Cost ') + cost(r) + '</b><small>' +
    (r.over ? warning(tr('超过标价 ', 'Over face ') + money(r.cost - r.face)) : '') +
    (!r.known ? warning(tr('成本不完整', 'Incomplete')) : r.over ? '' : tr('覆盖成本需 ', 'Break-even ') + points(r.breakEven)) +
    '</small></span></summary><div class="cr-info">' +
    (r.basicRate ? tr('基础 ', 'Basic ') + r.basicRate / 100 + '× · Pro ' + r.proRate / 100 + '× · ' : '') + tr('赠分 ', 'Free ') + r.gift + ' · Pro ' + r.trial +
    tr(' · 退回 ', ' · Returned ') + r.returned + tr(' · 实收 ', ' · Received ') + money(r.cash, 2) +
    (r.breakEven == null ? '' : tr(' · 覆盖模型费需 ', ' · Break-even ') + points(r.breakEven)) +
    '<br>' + billed(r) + ' · ' + counts(r) + '</div>' + r.costs.map(model).join('') + '</details>'
}

function samples(data) {
  if (!data.samples.length) return empty(tr('暂无可关联的历史对局', 'No linked replays'))
  function detail(r) {
    const rows = r.scenarios.map(s => `<tr class="cr-scenario"><th translate="no">${esc(s.model)}</th>
      <td>${points(s.points)}</td><td>${money(s.face, 2)}</td>
      <td>${s.cost > s.face ? warning(money(s.cost)) : money(s.cost)}</td></tr>`).join('')
    return `<details class="cr-history">
      <summary><b>${game(r.game)} #${r.number}</b><small>${r.ai} AI · ${r.calls}${tr(' 次调用',' calls')}</small>
      <strong>${tr('原局 ', 'Original ')}${cost(r)}</strong>${r.missing ? warning(tr('成本不完整','Incomplete')) : ''}</summary>
      <div class="cr-receipt"><span>${tr('实扣 ','Reported ')}${money(r.actual)} · ${r.reported}${tr(' 次',' calls')}</span>
        <span>${tr('估算 ','Estimate ')}${money(r.estimate)} · ${r.estimated}${tr(' 次',' calls')}</span>
        ${r.missing ? warning(tr('缺价或用量 ', 'Unpriced ') + r.missing) : ''}</div>
      ${r.noTokens ? `<p>${tr('用量缺失，无法换模试算','Missing tokens for comparison')}</p>` :
        `<table><thead><tr><th>${tr('模型','Model')}</th><th>${tr('积分','Credits')}</th><th>${tr('参考价','Value')}</th><th>${tr('试算费用','Estimate')}</th></tr></thead>
        <tbody>${rows}</tbody></table>`}
    </details>`
  }
  return `<p>${tr('按原局用量试算所有 AI 席使用同一模型时的费用。实际回复长度和缓存可能变化。',
    'Compare all AI seats using the same token counts. Actual output and caching may vary.')}</p>${data.samples.map(detail).join('')}`
}

function render(d) {
  if (!d.games) return empty(tr('暂无积分对局', 'No credit games'))
  const pages = Math.ceil(d.games / d.size)
  const gap = d.calls <= d.missing ? '—' :
    (d.incomplete ? '≤ ' : '') + (d.cost > d.cash ? '−' : '') + money(Math.abs(d.cash - d.cost))
  return `<div class="cr-stats">
    ${stat(tr('模型费合计','Model cost'),cost(d))}
    ${stat(tr('已计价局均','Avg priced'),money(d.average))}
    ${stat(tr('结算积分折价','Settled value'),money(d.face,2))}
    ${stat(tr('公测实收','Cash received'),money(d.cash,2))}
    </div>
    <div class="cr-flags"><span>${d.games}${tr(' 局',' games')}</span>
      <span class="${d.over ? 'cr-warn' : ''}">${tr('超过标价','Over face')} ${d.over}</span>
      <span class="${d.incomplete ? 'cr-warn' : ''}">${tr('成本不完整','Incomplete')} ${d.incomplete}</span></div>
    <details class="cr-group"><summary>${tr('成本与积分汇总','Costs & credits')}</summary>
      <div class="cr-split"><dl>
      ${pair(tr('实收减模型费','Cash less model cost'),gap)}
      ${pair(tr('平台实扣','Reported'),money(d.actual))}
      ${pair(tr('估算费用','Estimated'),money(d.estimate))}
      ${pair(tr('退款局已知模型费','Refund cost'),money(d.refundCost))}
      ${pair(tr('调用 / 失败 / 缺价或用量','Calls / failed / unpriced'),[d.calls,d.failed,d.missing].map(num).join(' / '))}
      </dl><dl>
      ${pair(tr('结算 / 进行中 / 退回','Settled / active / returned'),[d.charged,d.frozen,d.refunds].map(num).join(' / '))}
      ${pair(tr('完整计价且已结算','Settled and priced'),d.priced + tr(' 局',' games'))}
      ${pair(tr('最高模型费','Peak cost'),money(d.peak))}
      ${pair(tr('每 100 积分模型费','Cost per 100 credits'),money(d.costPerHundred))}
      ${pair('1 USD',money(d.usdCny))}
      </dl></div>
    </details>
    ${d.costs.length ? `<details class="cr-group"><summary>${tr('按模型汇总','By model')}</summary>${d.costs.map(model).join('')}</details>` : ''}
    <h3>${tr('逐局明细','Game ledger')}</h3>${d.matches.map(match).join('')}
    ${pages < 2 ? '' : `<div class="oc-pages"><button data-jump="-1" ${d.page === 1 ? 'disabled' : ''}>${tr('上一页','Prev')}</button>
      ${d.page} / ${pages}<button data-jump="1" ${d.page === pages ? 'disabled' : ''}>${tr('下一页','Next')}</button></div>`}`
}

function layout() {
  const tabs = [['today',tr('今日概览','Today')],['games',tr('对局明细','Games')],['history',tr('历史试算','Compare')]]
  const days = [[1,tr('今天','Today')],[7,tr('近七日','7 days')],[30,tr('近 30 日','30 days')],[0,tr('全部','All time')]]
  return `<div class="cr-top"><nav aria-label="${tr('经营看板','Dashboard')}">
    ${tabs.map(([id,label]) => `<button type="button" data-tab="${id}" aria-pressed="${id === 'today'}">${label}</button>`).join('')}
    </nav><button type="button" data-settings disabled>${icon('settings')}${tr('积分设置','Settings')}</button></div>
    <div class="cr-editor" hidden></div><div role="status" class="cr-notice"></div>
    <div data-section="today"><div class="cr-today"></div></div>
    <div data-section="games" hidden>
      <div class="cr-filters">
        <select name="days" aria-label="${tr('开局日期','Start date')}">
          ${days.map(([id,label]) => `<option value="${id}" ${id === 7 ? 'selected' : ''}>${label}</option>`).join('')}
        </select>
        <select name="game" aria-label="${tr('游戏','Game')}"><option value="">${tr('全部游戏','All games')}</option>
          <option value="mafia">${game('mafia')}</option><option value="junqi">${game('junqi')}</option>
        </select>
        <input type="search" name="code" inputmode="numeric" maxlength="6" placeholder="${tr('六位房间号','Room code')}"
          aria-label="${tr('六位房间号','Room code')}">
        <button type="button" data-search>${icon('search')}${tr('查询','Search')}</button>
      </div>
      <section class="credit-report" aria-live="polite"></section>
    </div>
    <div data-section="history" class="cr-samples" hidden></div>`
}

export async function creditReport(panel, api, view = {}, state) {
  panel.innerHTML = layout()
  const $ = selector => panel.querySelector(selector)
  const today = $('.cr-today'), editor = $('.cr-editor'), menu = $('.cr-top')
  const report = $('.credit-report'), history = $('.cr-samples'), notice = $('.cr-notice')
  const code = $('[name=code]'), settings = $('[data-settings]')
  let current = 1, version = 0, data, section = 'today', timer
  if (state) Object.assign(view, {section:state, code:'', game:'', days:7, page:1})
  code.value = view.code || ''
  $('[name=game]').value = view.game || ''
  $('[name=days]').value = view.days ?? 7

  function overview() {
    today.innerHTML = summary(data) + rates(data)
    settings.disabled = !data.rules
  }
  async function load(page = 1) {
    const id = ++version
    report.setAttribute('aria-busy','true')
    if (!data) today.textContent = tr('读取中…','Loading…')
    try {
      const d = await api('member/credits', { operation:'summary', page, code:code.value.trim(),
        days:Number($('[name=days]').value), game:$('[name=game]').value })
      if (id !== version || !panel.isConnected) return
      current = d.page
      Object.assign(view, {page:d.page, code:code.value, days:$('[name=days]').value, game:$('[name=game]').value})
      data = d
      overview()
      report.innerHTML = render(d)
    } catch (e) {
      if (id !== version) return
      if (!data) today.textContent = e.message
      report.textContent = e.message
    } finally { if (id === version) report.removeAttribute('aria-busy') }
  }
  async function compare() {
    history.textContent = tr('读取中…','Loading…')
    try { history.innerHTML = samples(await api('member/credits', {operation:'samples'})) }
    catch (e) { history.textContent = e.message }
  }
  function select(key) {
    view.section = section = key
    for (const tab of menu.querySelectorAll('[data-tab]')) tab.setAttribute('aria-pressed', String(tab.dataset.tab === key))
    for (const part of panel.querySelectorAll('[data-section]')) part.hidden = part.dataset.section !== key
    if (key === 'history') compare()
    panel.scrollTop = 0
  }
  function open(budget) {
    if (!data || !editor.hidden || !budget && !data.rules) return
    notice.textContent = ''
    menu.hidden = true
    editor.hidden = false
    $('[data-section="'+section+'"]').hidden = true
    panel.scrollTop = 0
    edit(editor, api, data, budget, result => {
      editor.hidden = true
      menu.hidden = false
      if (result) {
        // A pending filter request may have read the old settings.
        version++
        report.removeAttribute('aria-busy')
        if (budget) data.budget = result
        else Object.assign(data, {rules:result,packFen:result.packFen,limit:result.giftLimit})
        overview()
        notice.textContent = budget ? tr('每日预算已保存','Budget saved') : tr('积分设置已保存','Settings saved')
        clearTimeout(timer)
        timer = setTimeout(() => { notice.textContent = '' },2500)
      }
      select(section)
      const trigger = budget ? $('[data-budget-edit]') : settings
      trigger.focus()
    })
  }
  for (const tab of menu.querySelectorAll('[data-tab]')) tab.onclick = () => select(tab.dataset.tab)
  settings.onclick = () => open(false)
  today.onclick = e => {
    if (e.target.closest('[data-budget-edit]')) open(true)
    if (e.target.closest('[data-drill]')) {
      code.value = ''
      $('[name=game]').value = ''
      $('[name=days]').value = '1'
      select('games')
      load()
    }
  }
  for (const filter of panel.querySelectorAll('select')) filter.onchange = () => load()
  code.onkeydown = e => { if (e.key === 'Enter') load() }
  code.oninput = () => { if (!code.value) load() }
  $('[data-search]').onclick = () => load()
  report.onclick = async e => {
    if (e.target.closest('[data-breakdown]')) {
      const group = report.querySelector('.cr-group')
      group.open = true
      group.querySelector('summary').focus({preventScroll:true})
      group.scrollIntoView({block:'nearest'})
    }
    if (e.target.dataset.jump) {
      await load(current + Number(e.target.dataset.jump))
      report.querySelector('h3')?.scrollIntoView({block:'start'})
    }
  }
  await load(view.page || 1)
  if (panel.isConnected && view.section && view.section !== 'today') select(view.section)
}
