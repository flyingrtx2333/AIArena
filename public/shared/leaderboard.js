import { games } from './game-icons.js'
import { localPath, t } from './locale.js'
import { escHtml, shortModelName } from './model-text.js'
import { matchModelBrand, brandSvg } from '/logos.js'

const LB_TABS = [
  { id: 'all', label: '总榜' },
  { id: 'starorbit', label: '星海博弈' },
  { id: 'tetris', label: '俄罗斯方块' },
  { id: 'tank', label: '坦克大战' },
  { id: 'mafia', label: '狼人杀' },
  { id: 'mystery', label: '剧本杀' },
  { id: 'bubble', label: '泡岛突围' },
  { id: 'tycoon', label: '海湾大富翁' },
  { id: 'junqi', label: '四国军棋' },
  { id: 'tiandao', label: '天道争锋' },
  { id: 'sanguo', label: '三国烽火' },
]

const titles = new Map(LB_TABS.map(({ id, label }) => [id, t(label)]))
const gameIds = LB_TABS.slice(1).map(tab => tab.id)
const chevron = '<svg class="lb-chevron" viewBox="0 0 16 16" aria-hidden="true"><path d="m5.5 3 5 5-5 5"/></svg>'
const columns = { rank: '排名', name: '模型', wins: '胜场', matches: '总场次', rate: '胜率', tokens: 'Token' }
const normalize = str => str.normalize('NFKC').toLowerCase().replace(/[\s._-]/g, '')
const wide = matchMedia('(min-width: 901px)')

// Hidden table cells do not occupy a column. Spanning them would create
// extra, empty columns and squeeze the model names on narrow screens.
function syncLayout() {
  const rail = document.querySelector('#lb-body .lb-tabs')
  rail?.setAttribute('aria-orientation', wide.matches ? 'vertical' : 'horizontal')
  const expanded = document.querySelector('#lb-body .lb-detail')
  if (expanded) {
    expanded.cells[0].colSpan = [...expanded.previousElementSibling.cells].filter(td => td.getClientRects().length).length
  }
}
wide.addEventListener('change', syncLayout)
matchMedia('(max-width: 620px)').addEventListener('change', syncLayout)

function icon(id) {
  const paths = games[id]
  return paths ? `<svg viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>` : ''
}

function tokenText(n) {
  if (!n) return '—'
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(2) + 'M'
  return n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n)
}

function stats(row, game) {
  const all = game === 'all'
  const wins = (all ? row.wins : row.games_breakdown?.[game]) || 0
  const matches = (all ? row.matches : row.matches_breakdown?.[game]) || 0
  const tokens = (all ? row.tokens : row.tokens_breakdown?.[game]) || 0
  return { game, wins, matches, tokens, rate: matches ? wins / matches : 0 }
}

function byWins(a, b) {
  return b.wins - a.wins || b.rate - a.rate || b.matches - a.matches
}

function scores(rows) {
  return rows.map((row, index) => {
    const name = shortModelName(row.label)
    const played = gameIds.map(id => stats(row, id)).filter(s => s.matches).sort(byWins)
    return { index, name, played, overall: stats(row, 'all') }
  })
}

function tabButton(id, count) {
  const label = titles.get(id)
  const glyph = id === 'all'
    ? '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><rect x="2" y="9" width="5" height="12" rx="1"/><rect x="9.5" y="3" width="5" height="18" rx="1"/><rect x="17" y="13" width="5" height="8" rx="1"/></svg>'
    : icon(id)
  return `<button type="button" class="lb-tab" data-lb-tab="${id}" role="tab" id="lb-tab-${id}" aria-controls="lb-panel">
    ${glyph}<span>${escHtml(label)}</span><span class="lb-count" title="${t('模型')} · ${count}">${count}</span>
  </button>`
}

function highlights(played) {
  const winners = played.filter(s => s.wins)
  const top = winners.slice(0, 3).map(({ game, wins, matches }) => {
    const text = `${titles.get(game)} · ${t('胜场')} ${wins} / ${matches}`
    return `<button type="button" data-game="${game}" title="${escHtml(text)}" aria-label="${escHtml(text)}">${icon(game)}${wins}</button>`
  })
  if (winners.length > top.length) top.push(`<small>+${winners.length - top.length}</small>`)
  return top.join('') || '—'
}

function labelTokens(n) {
  return n ? n.toLocaleString('en-US') + ' tokens' : t('暂无 token 用量记录')
}

function detail(row) {
  const { name, game, played } = row
  const search = new URLSearchParams({ q: name })
  if (game !== 'all') search.set('game', game)
  const link = localPath('/history') + '?' + search
  return `<div class="lb-detail-head">
    <bdi translate="no">${escHtml(name)}</bdi>
    <span title="${labelTokens(row.tokens)}">${row.tokens ? tokenText(row.tokens) + ' tok' : '—'}</span>
    <a href="${escHtml(link)}">${t('历史对局')}${chevron}</a>
  </div>
  <div class="lb-games">${played.map(s => `
    <button type="button" data-game="${s.game}" aria-current="${s.game === game}"
      title="${t('胜场')} ${s.wins} / ${t('总场次')} ${s.matches} · ${labelTokens(s.tokens)}">
      ${icon(s.game)}<span>${escHtml(titles.get(s.game))}</span>
      <span>${s.wins} / ${s.matches}</span><strong>${Math.round(s.rate * 100)}%</strong>
      <span>${s.tokens ? tokenText(s.tokens) + ' tok' : '—'}</span>
    </button>`).join('')}
  </div>`
}

function rowHtml(r) {
  const pct = Math.round(r.rate * 100)
  return `<tr class="lb-row" data-entry="${r.index}">
    <td class="lb-rank" data-rank="${r.rank}">${r.rank}</td>
    <td class="lb-name"><button type="button" title="${escHtml(r.name)}" aria-expanded="false">
      ${brandSvg(matchModelBrand(r.name), 'model-logo')}<bdi translate="no">${escHtml(r.name)}</bdi>
    </button></td>
    <td class="lb-wins">${r.wins}</td><td class="lb-matches">${r.matches}</td>
    <td class="lb-rate"><div><span><i style="width:${pct}%"></i></span>${pct}%</div></td>
    <td class="lb-tokens" title="${labelTokens(r.tokens)}">${tokenText(r.tokens)}</td>
    ${r.game === 'all' ? `<td class="lb-top"><div>${highlights(r.played)}</div></td>` : ''}
    <td class="lb-open">${chevron}</td>
  </tr>`
}

export function mountLeaderboard(body, search, rows, initial, loadValue) {
  const models = scores(rows)
  const tabs = LB_TABS.map(({ id }) => {
    const count = id === 'all' ? models.length : models.filter(m => m.played.some(s => s.game === id)).length
    return tabButton(id, count)
  })
  body.innerHTML = `<div class="lb-tabs" role="tablist" aria-label="${t('切换排行榜')}">${tabs.join('')}</div>
    <div id="lb-panel" role="tabpanel"></div>`
  const rail = body.querySelector('.lb-tabs')
  const panel = body.querySelector('#lb-panel')
  const buttons = [...rail.children]
  const mode = body.closest('#lb-modal').querySelector('.lb-mode')
  const counts = buttons.map(button => button.querySelector('.lb-count').textContent)
  let valueMode = false, values, loading = false, error = false
  let active, ranked, sort, direction

  function updateCounts() {
    buttons.forEach((button, i) => {
      const el = button.querySelector('.lb-count')
      el.textContent = valueMode ? values?.count(button.dataset.lbTab) ?? '—' : counts[i]
      el.title = t('模型') + ' · ' + el.textContent
    })
  }

  async function load() {
    if (loading || values) return
    loading = true
    error = false
    render()
    try {
      const [{ valueBoard }, data] = await Promise.all([import('./value-board.js'), loadValue()])
      values = valueBoard(data, titles, normalize)
    } catch {
      error = true
    } finally {
      loading = false
      if (valueMode && panel.isConnected) {
        updateCounts()
        render()
      }
    }
  }

  function render() {
    const query = normalize(search.value)
    panel.scrollTop = 0
    panel.setAttribute('aria-busy', String(valueMode && loading))
    if (valueMode) {
      if (values) return values.render(panel, active, query)
      panel.innerHTML = error
        ? `<button type="button" class="lb-retry">${t('加载失败，请重试')}</button>`
        : '<div class="ar-rows" aria-hidden="true">' + '<i></i>'.repeat(10) + '</div>'
      return
    }
    const list = ranked.filter(r => normalize(r.name).includes(query))
    list.sort((a, b) => {
      const delta = sort === 'name' ? a.name.localeCompare(b.name) : a[sort] - b[sort]
      return delta * direction || a.rank - b.rank
    })
    if (!list.length) {
      panel.innerHTML = `<p class="lb-empty" role="status">${t(ranked.length ? '没有匹配的模型' : '该榜单暂无已完结对局')}</p>`
      return
    }
    const headings = Object.entries(columns).map(([key, title]) => {
      const order = direction === 1 ? 'ascending' : 'descending'
      return `<th scope="col" class="lb-${key}" ${sort === key ? 'aria-sort="' + order + '"' : ''}>
        <button type="button" data-sort="${key}">${t(title)}<i aria-hidden="true"></i></button>
      </th>`
    })
    panel.innerHTML = `<table class="lb-table" aria-label="${escHtml(titles.get(active))}">
      <thead><tr>${headings.join('')}${active === 'all' ? `<th scope="col" class="lb-top">${t('分项目胜场')}</th>` : ''}<th class="lb-open"></th></tr></thead>
      <tbody>${list.map(rowHtml).join('')}</tbody></table>`
  }

  function select(id, index) {
    active = id
    const tab = buttons.find(b => b.dataset.lbTab === id)
    for (const button of buttons) {
      button.setAttribute('aria-selected', button === tab)
      button.tabIndex = button === tab ? 0 : -1
    }
    panel.setAttribute('aria-labelledby', tab.id)
    sort = 'wins'
    direction = -1
    // The server's overall order resolves ties between identically named models.
    // Keep that rank stable when filtering or sorting the columns locally.
    ranked = []
    for (const model of models) {
      const record = id === 'all' ? model.overall : model.played.find(s => s.game === id)
      if (record) ranked.push({ ...model, ...record })
    }
    if (id !== 'all') ranked.sort(byWins)
    ranked.forEach((r, i) => { r.rank = i + 1 })
    render()
    tab.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    if (index != null) {
      const model = panel.querySelector(`[data-entry="${index}"] .lb-name button`)
      model?.focus({ preventScroll: true })
      model?.scrollIntoView({ block: 'nearest' })
    }
  }

  function expand(row) {
    const button = row.querySelector('.lb-name button')
    const opened = panel.querySelector('.lb-detail')
    const collapse = opened?.previousElementSibling === row
    if (opened) {
      opened.previousElementSibling.querySelector('button').setAttribute('aria-expanded', 'false')
      opened.remove()
    }
    if (collapse) return
    const model = ranked.find(r => r.index === Number(row.dataset.entry))
    const detailRow = row.parentNode.insertRow(row.sectionRowIndex + 1)
    detailRow.className = 'lb-detail'
    detailRow.dataset.entry = model.index
    const cell = detailRow.insertCell()
    syncLayout()
    cell.innerHTML = detail(model)
    button.setAttribute('aria-expanded', 'true')
    if (detailRow.offsetHeight + row.offsetHeight < panel.clientHeight - 40) {
      detailRow.scrollIntoView({ block: 'nearest' })
    } else row.scrollIntoView({ block: 'start' })
  }

  search.oninput = render
  function switchMode(value) {
    valueMode = value
    for (const b of mode.children) b.setAttribute('aria-pressed', String((b.dataset.mode === 'value') === value))
    updateCounts()
    if (valueMode && !values && !loading) load()
    else render()
  }
  mode.hidden = false
  mode.onclick = event => {
    const button = event.target.closest('[data-mode]')
    if (button && button.getAttribute('aria-pressed') !== 'true') switchMode(button.dataset.mode === 'value')
  }
  rail.onclick = event => {
    const tab = event.target.closest('[data-lb-tab]')
    if (tab) select(tab.dataset.lbTab)
  }
  rail.onkeydown = event => {
    const i = buttons.indexOf(event.target)
    const next = { ArrowLeft: i - 1, ArrowRight: i + 1, ArrowUp: i - 1, ArrowDown: i + 1, Home: 0, End: buttons.length - 1 }[event.key]
    if (next == null) return
    event.preventDefault()
    const tab = buttons[(next + buttons.length) % buttons.length]
    tab.focus()
    select(tab.dataset.lbTab)
  }
  panel.onclick = event => {
    if (valueMode) {
      if (event.target.closest('.lb-retry')) return load()
      return values?.click(event, render)
    }
    const head = event.target.closest('[data-sort]')
    if (head) {
      const key = head.dataset.sort
      direction = key === sort ? -direction : ['rank', 'name'].includes(key) ? 1 : -1
      sort = key
      render()
      panel.querySelector(`[data-sort="${key}"]`).focus({ preventScroll: true })
      return
    }
    const game = event.target.closest('[data-game]')
    if (game) return select(game.dataset.game, game.closest('tr').dataset.entry)
    const row = event.target.closest('.lb-row')
    if (row) expand(row)
  }
  panel.onchange = event => { if (valueMode) values?.change(event, render) }
  syncLayout()
  for (const b of mode.children) b.setAttribute('aria-pressed', String(b.dataset.mode === 'wins'))
  select(titles.has(initial) ? initial : 'all')
}
