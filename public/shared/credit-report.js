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
const states = {hold: tr('冻结', 'Held'), settle: tr('已结算', 'Settled'), refund: tr('已退款', 'Refunded')}
const stat = (label, val) => '<div><small>' + label + '</small><strong>' + val + '</strong></div>'
const billed = r => tr('平台实扣 ', 'Reported ') + money(r.actual) + tr(' · 估算 ', ' · Estimate ') + money(r.estimate)
const counts = r => num(r.calls) + tr(' 次调用 · 失败 ', ' calls · Failed ') + r.failed +
  tr(' · 缺价或用量 ', ' · Unpriced ') + r.missing
const warning = label => '<em>' + label + '</em>'

function trend(rows) {
  const peak = Math.max(.0001, ...rows.map(r => r.cost))
  return '<section class="cr-trend"><small>' + tr('近七日模型费（元）','7-day model spend (CNY)') + '</small><div>' +
    rows.map(row => '<div title="' + billed(row) + '">' +
      '<span>' + (row.missing ? '≥' : '') + (row.cost > 0 && row.cost < .01 ? '&lt;0.01' : row.cost.toFixed(2)) + '</span>' +
      '<i style="height:' + Math.max(2, 53 * row.cost / peak) + 'px"></i><small>' + row.label + '</small></div>').join('') +
    '</div></section>'
}

function budgetView(d, giftLimit) {
  const limit = d.limitFen / 100
  const percent = limit ? Math.min(100, d.cost * 100 / limit) : 100
  const state = d.blocked ? tr('已熔断', 'Paused') : tr('预算内', 'Within budget')
  return '<div class="cr-budget' + (d.blocked ? ' cr-stop' : '') + '"><section>' +
    '<div class="cr-row"><b>' + tr('今日积分局模型费', 'Model spend today') + '</b><span data-budget-state>' +
    state + '</span><button type="button" data-budget-edit>' + tr('调整预算','Edit limit') + '</button></div>' +
    '<div class="cr-amount"><strong>' + money(d.cost) + '</strong> / <span data-budget-limit>' + money(limit,2) +
    '</span></div><div class="cr-meter"><i style="width:' + percent + '%"></i></div>' +
    '<div class="cr-row">' + (d.cost > limit ? warning(tr('已超出 ','Over by ') + money(d.cost-limit)) :
      tr('剩余 ', 'Left ') + money(d.remaining)) + '<small>' + tr('北京时间 00:00 重置', 'Resets at 00:00 UTC+8') +
    '</small></div><small>' + billed(d) + '</small>' +
    (d.missing ? '<div>' + warning(d.missing + tr(' 次调用缺价或用量，未计入预算',' unpriced calls excluded')) + '</div>' : '') +
    (d.blocked ? '<div>' + warning(tr('新开积分局已暂停，已开局可继续','New credit games paused. Ongoing games continue.')) + '</div>' : '') +
    '</section>' + trend(d.trend) + '</div>' +
    '<div class="cr-activity">' +
    stat(tr('今日开局人数 / 局数','Hosts / games today'), d.players + ' / ' + d.games) +
    stat(tr('当前未结算','Open games'), d.active) +
    stat(tr('领取人数 / 赠分','Claimants / credits'), d.claims + ' / ' + num(d.issued)) +
    stat(tr('今日发放 Pro','Trials today'), d.trials) +
    stat(tr('今日赠分用量','Free credits used'), num(d.gift) + ' / ' + num(giftLimit)) + '</div>'
}

function budgetControl(host, api) {
  let daily, giftLimit, editing
  const view = host.querySelector('.cr-daily')
  const editor = host.querySelector('.cr-edit')
  const field = editor.querySelector('input')
  const save = editor.querySelector('[data-save]')
  const status = editor.querySelector('[role=status]')
  function show(data, limit = giftLimit) {
    if (daily && data.version < daily.version) return
    daily = data
    giftLimit = limit
    view.innerHTML = budgetView(data, limit)
    view.querySelector('[data-budget-edit]').hidden = !editor.hidden
  }
  function close() {
    editor.hidden = true
    view.querySelector('[data-budget-edit]').hidden = false
  }
  function validate() {
    const value = field.value.trim()
    const valid = /^[0-9]{1,6}([.,][0-9]{1,2})?$/.test(value)
    const fen = valid ? Math.round(Number(value.replace(',', '.')) * 100) : null
    save.disabled = !valid
    status.textContent = !valid ? tr('请输入 0 至 999999.99 元，最多两位小数','Enter 0–999999.99 with up to two decimals') :
      fen / 100 <= daily.cost ? tr('保存后暂停新开积分局，已有对局可继续','New credit games will pause. Ongoing games continue.') :
        tr('赠分与 Pro 试用共用。达限暂停新开积分局，已有对局可继续。','Free and trial games share the limit. Only new credit games pause.')
    return fen
  }
  view.onclick = e => {
    if (!e.target.matches('[data-budget-edit]')) return
    editing = daily.version
    field.value = (daily.limitFen / 100).toFixed(2)
    editor.hidden = false
    e.target.hidden = true
    validate()
    field.select()
  }
  field.oninput = validate
  editor.querySelector('[data-cancel]').onclick = close
  save.onclick = async () => {
    const limitFen = validate()
    if (limitFen == null || field.disabled) return
    const controls = editor.querySelectorAll('input,button')
    controls.forEach(c => { c.disabled = true })
    try {
      show(await api('member/credits', {operation:'setBudget', limitFen, version:editing}))
      close()
    } catch (e) { status.textContent = e.message }
    finally { controls.forEach(c => { c.disabled = false }) }
  }
  field.onkeydown = e => {
    if (e.key === 'Enter') { e.preventDefault(); save.click() }
  }
  return show
}

function model(r) {
  return '<div class="cr-model"><b translate="no">' + (r.game ? game(r.game) + ' · ' : '') + esc(r.model) +
    (r.seats ? ' × ' + r.seats : '') + '</b><strong>' + cost(r) + '</strong><small>' + counts(r) + ' · ' + billed(r) +
    (r.input == null ? '' : '<br>' + tr('输入 ', 'Input ') + num(r.input) + tr(' · 缓存 ', ' · Cached ') +
      num(r.cached) + tr(' · 输出 ', ' · Output ') + num(r.output) +
      (r.noTokens ? tr(' · 缺用量 ', ' · Missing usage ') + r.noTokens : '')) + '</small></div>'
}

function match(r) {
  const label = game(r.game) + ' #' + r.number + (r.code ? ' · ' + esc(r.code) : '')
  return '<details class="cr-match"><summary><span><b>' + label + '</b><small>' + date(r.stamp) + ' · ' +
    esc(r.name || tr('已注销', 'Deleted')) + (r.ai ? ' · ' + r.ai + ' AI' : '') + '</small></span>' +
    '<span>' + states[r.status] + ' · ' + points(r.points) + '<small>' + tr('开局折价 ', 'Face ') + money(r.face, 2) + '</small></span>' +
    '<span><b>' + tr('模型费 ', 'Cost ') + cost(r) + '</b><small>' +
    (r.over ? warning(tr('超过标价 ', 'Over face ') + money(r.cost - r.face)) : '') +
    (!r.known ? warning(tr('成本不完整', 'Incomplete')) : r.over ? '' : tr('覆盖成本需 ', 'Break-even ') + points(r.breakEven)) +
    '</small></span></summary><div class="cr-info">' + tr('赠分 ', 'Free ') + r.gift + ' · Pro ' + r.trial +
    tr(' · 退回 ', ' · Returned ') + r.returned + tr(' · 实收 ', ' · Received ') + money(r.cash, 2) +
    (r.breakEven == null ? '' : tr(' · 覆盖模型费需 ', ' · Break-even ') + points(r.breakEven)) +
    '<br>' + billed(r) + ' · ' + counts(r) + '</div>' + r.costs.map(model).join('') + '</details>'
}

function samples(data) {
  if (!data.samples.length) return tr('暂无可关联的历史对局', 'No linked replays')
  return '<p>' + tr('按最近完赛房间的用量，试算所有 AI 席使用同一模型时的费用。实际回复长度和缓存可能变化。',
    'Same token counts with one model for all AI seats. Output lengths and caching may change.') + '</p>' +
    data.samples.map(r => '<details class="cr-history"><summary>' + game(r.game) + ' #' + r.number + ' · ' + r.ai +
      ' AI · ' + r.calls + tr(' 次调用 · 原局 ', ' calls · Original ') + cost(r) +
      (r.missing ? warning(tr('成本不完整', 'Incomplete')) : '') + '</summary><p>' + billed(r) + '<br>' +
      tr('实扣 ', 'Reported ') + r.reported + tr(' 次 · 估算 ', ' · Estimated ') + r.estimated +
      tr(' 次 · 缺价或用量 ', ' · Unpriced ') + r.missing + '</p>' +
      (r.noTokens ? tr('用量缺失，无法换模试算', 'Missing tokens for comparison') :
        r.scenarios.map(s => '<div class="cr-model"><b translate="no">' + esc(s.model) + '</b>' +
          '<strong>' + (s.cost > s.face ? warning(money(s.cost)) : money(s.cost)) +
          '</strong><small>' + points(s.points) + ' ≈ ' + money(s.face, 2) + '</small></div>').join('')) + '</details>').join('')
}

function render(d) {
  const rate = d.packFen / 100 / d.packPoints
  const ticket = n => points(n) + ' ≈ ' + money(n * rate, 2)
  const pages = Math.ceil(d.games / d.size)
  return '<div class="cr-value"><b>' + tr('参考价 ', 'Reference ') + money(d.packFen / 100, 2) + ' / ' + points(d.packPoints) +
    ' · ' + money(rate, 6) + tr('/分', '/credit') + '</b>' +
    '<small>' + tr('每个 AI 席 · 基础 / Pro', 'Per AI seat · Basic / Pro') + '</small>' +
    Object.entries(d.seats).map(([g,n]) => '<span>' + game(g) + '　' + ticket(n) + ' / ' + ticket(n*d.proFactor) + '</span>').join('') +
    '</div><div class="oc-stats">' + stat(tr('公测实收', 'Cash received'), money(d.cash, 2)) +
    stat(tr('结算积分折价', 'Settled face'), money(d.face, 2)) + stat(tr('模型费合计', 'Model cost'), cost(d)) +
    stat(tr('已计价局均', 'Avg priced'), money(d.average)) + '</div>' +
    '<p>' + tr('实收减模型费 ', 'Cash less model cost ') + (d.calls <= d.missing ? '—' :
      (d.incomplete ? '≤ ' : '') + (d.cost > d.cash ? '−' : '') + money(Math.abs(d.cash - d.cost))) + ' · ' +
    d.games + tr(' 局 · 结算 ', ' games · Spent ') + d.charged + tr(' · 冻结 ', ' · Held ') + d.frozen +
    tr(' · 退回 ', ' · Returned ') + d.refunds + tr(' · 退款局已知模型费 ', ' · Refund cost ') + money(d.refundCost) +
    '<br>' + billed(d) + ' · ' + counts(d) + '<br>' + tr('完整计价且已结算 ', 'Settled and priced ') + d.priced +
    tr(' 局 · 最高 ', ' · Peak ') + money(d.peak) + tr(' · 每 100 积分模型费 ', ' · Cost per 100 credits ') +
    money(d.costPerHundred) + ' · ' +
    (d.over || d.incomplete ? warning : String)(tr('超标价 ', 'Over face ') + d.over +
      tr(' 局 · 成本不完整 ', ' · Incomplete ') + d.incomplete + tr(' 局', '')) +
    '<br>' + tr('仅计模型费 · 1 USD = ', 'Models only · 1 USD = ') + money(d.usdCny) + '</p>' +
    '<details class="cr-group"><summary>' + tr('按模型汇总', 'By model') + '</summary>' + d.costs.map(model).join('') + '</details>' +
    '<h3>' + tr('逐局明细', 'Game ledger') + '</h3>' + (d.matches.map(match).join('') || tr('暂无积分对局', 'No credit games')) +
    (pages < 2 ? '' : '<div class="oc-pages"><button data-jump="-1" ' + (d.page === 1 ? 'disabled' : '') + '>' +
      tr('上一页', 'Prev') + '</button>' + d.page + ' / ' + pages + '<button data-jump="1" ' +
      (d.page === pages ? 'disabled' : '') + '>' + tr('下一页', 'Next') + '</button></div>')
}

export async function creditReport(panel, api) {
  panel.innerHTML = '<section class="cr-global"><div class="cr-daily"></div>' +
    '<div class="cr-edit" hidden><label>' + tr('每日预算（元）','Daily limit (CNY)') +
    '<input inputmode="decimal" autocomplete="off" name="budget"></label>' +
    '<button type="button" data-cancel>' + tr('取消','Cancel') + '</button><button type="button" data-save>' +
    tr('保存','Save') + '</button><small role="status"></small></div></section>' +
    '<h3>' + tr('积分对局 · 按开局日期','Credit games by start date') + '</h3>' +
    '<div class="oc-filters"><select name="days" aria-label="Period">' +
    [[1,tr('今天','Today')],[7,tr('近七日','7 days')],[30,tr('近 30 日','30 days')],[0,tr('全部','All time')]]
      .map(([value,label]) => '<option value="' + value + '"' + (value === 7 ? ' selected' : '') + '>' + label + '</option>').join('') +
    '</select><select name="game" aria-label="Game"><option value="">' + tr('全部游戏', 'All games') +
    '</option><option value="mafia">' + game('mafia') + '</option><option value="junqi">' + game('junqi') +
    '</option></select><input type="search" name="code" inputmode="numeric" maxlength="6" placeholder="' + tr('六位房间号','Room code') +
    '"><button data-search>' + tr('查询','Search') + '</button></div><section class="credit-report" aria-live="polite"></section>' +
    '<details class="cr-samples"><summary>' + tr('历史对局换模试算','Compare models on past games') + '</summary><div></div></details>'
  const report = panel.querySelector('.credit-report')
  const showBudget = budgetControl(panel.querySelector('.cr-global'), api)
  const code = panel.querySelector('[name=code]')
  const history = panel.querySelector('.cr-samples')
  let current = 1, version = 0
  async function load(page = 1) {
    const id = ++version
    report.setAttribute('aria-busy','true')
    try {
      const d = await api('member/credits', { operation:'summary', page, code:code.value.trim(),
        days:Number(panel.querySelector('[name=days]').value), game:panel.querySelector('[name=game]').value })
      if (id !== version || !panel.isConnected) return
      current = d.page
      if (d.budget) showBudget(d.budget, d.limit)
      report.innerHTML = render(d)
      if (page > 1) report.querySelector('h3').scrollIntoView({block:'start'})
    } catch (e) { if (id === version) report.textContent = e.message }
    finally { if (id === version) report.removeAttribute('aria-busy') }
  }
  history.ontoggle = async () => {
    if (!history.open) return
    const body = history.querySelector('div')
    body.textContent = tr('读取中…','Loading…')
    try { body.innerHTML = samples(await api('member/credits', {operation:'samples'})) }
    catch (e) { body.textContent = e.message }
  }
  for (const filter of panel.querySelectorAll('select')) filter.onchange = () => load()
  code.onkeydown = e => { if (e.key === 'Enter') load() }
  code.oninput = () => { if (!code.value) load() }
  panel.querySelector('[data-search]').onclick = () => load()
  report.onclick = e => { if (e.target.dataset.jump) load(current + Number(e.target.dataset.jump)) }
  await load()
}
