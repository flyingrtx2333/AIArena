import { modelId } from './model-text.js'
import { t, english } from './locale.js'

const tr = (zh, en) => english ? en : zh
let mode = 'auto'
const originals = new WeakMap()

function stats(game, p, rank, culprit) {
  switch (game) {
    case 'mafia': return [t(p.role_name), p.alive ? tr('存活', 'Alive') : tr('出局', 'Out')]
    case 'moto': return [tr('积分 ', 'Points ') + p.points, tr('分站冠军 ', 'Wins ') + p.wins]
    case 'hideseek':
    case 'island': return [tr('积分 ', 'Points ') + p.points]
    case 'tank': return [tr('击杀 ', 'KOs ') + p.kills, 'HP ' + p.hp + '/' + p.max_hp]
    case 'tetris': return ['#' + rank, p.score + tr(' 分', ' pts'), p.lines + tr(' 行', ' lines')]
    case 'junqi': return [tr('夺旗 ', 'Flags ') + p.flags, tr('余子 ', 'Pieces ') + p.count]
    case 'mystery': return [p.name, culprit ? tr('真凶', 'Culprit') : tr('调查者', 'Investigator')]
    case 'bubble': return [tr('击倒 ', 'KOs ') + p.kills, tr('破箱 ', 'Crates ') + p.crates]
    case 'tycoon': return [tr('地产 ', 'Plots ') + p.plots, tr('租金 ', 'Rent ') + p.income]
    case 'wallstreet': return [tr('净资产 ', 'Net worth ') + p.equity.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })]
    case 'windbell': return [p.place, tr('发言 ', 'Spoke ') + (p.spoken || 0) + tr(' 次', '')]
    case 'wilds': return [tr('建造 ', 'Built ') + (p.built || 0) + tr(' 块', '')]
    default: return []
  }
}

function reveal(lineup, game, match) {
  const models = match.config.models
  const seats = match.config.seats || Object.keys(models)
  const winners = new Set(game === 'starorbit' ? match.result.winners : (match.winner || '').split(',').filter(Boolean))
  const summary = match.summary || {}
  const ranked = game === 'tetris' ? [...seats].sort((a, b) => {
    const x = summary[a], y = summary[b]
    return winners.has(b) - winners.has(a) || y.alive - x.alive || y.score - x.score || y.lines - x.lines || a.localeCompare(b)
  }) : []
  const box = document.createDocumentFragment()
  const series = lineup.querySelector('.series-label')
  if (series) box.append(series)
  const title = document.createElement('strong')
  title.className = 'result-title'
  box.append(title)
  const names = []
  for (const seat of seats) {
    const model = modelId(models[seat] || 'local')
    const node = document.createElement('span')
    node.className = 'competitor'
    node.dataset.model = model
    const name = document.createElement('bdi')
    name.textContent = [...lineup.querySelectorAll('[data-model]')].find(el => el.dataset.model === model)?.querySelector('bdi')?.textContent || model
    node.append(name)
    if (winners.has(seat)) {
      names.push(name.textContent)
      node.classList.add('won')
      name.prepend('🏆 ')
    }
    const p = summary[seat]
    if (p) {
      const detail = document.createElement('small')
      detail.textContent = stats(game, p, ranked.indexOf(seat) + 1, winners.size === 1 ? winners.has(seat) : !winners.has(seat)).join(' · ')
      node.append(detail)
      // A team's final-round elimination says nothing about its overall placing.
      if (p.alive === false && game !== 'island' && game !== 'hideseek') node.classList.add('eliminated')
    }
    box.append(node)
  }
  title.textContent = names.length && !['mafia','junqi','mystery'].includes(game)
    ? names.join(' / ') + tr(' 获胜', ' won') : t(match.result.reason || match.result)
  lineup.replaceChildren(box)
  lineup.classList.add('revealed')
}

export function setupResults(root, modelIcons) {
  try { mode = localStorage.getItem('arena.results') || mode } catch {}
  const columns = root.querySelector('.columns')
  if (!columns) return
  const picker = document.createElement('select')
  picker.className = 'result-mode'
  picker.setAttribute('aria-label', tr('显示赛果', 'Results'))
  picker.add(new Option(tr('赛果 · 仅已看完', 'Results · Watched'), 'auto'))
  picker.add(new Option(tr('赛果 · 全部显示', 'Results · All'), 'all'))
  picker.add(new Option(tr('赛果 · 全部隐藏', 'Results · Hidden'), 'hidden'))
  picker.value = mode
  columns.append(picker)
  let pending
  async function refresh() {
    pending?.abort()
    picker.removeAttribute('title')
    const targets = []
    for (const badge of root.querySelectorAll('.record[data-turns] [data-status="finished"][data-match]')) {
      const row = badge.closest('.record')
      const [game, id] = badge.dataset.match.split('-')
      if (!(Number(id) > 0) || !row.dataset.created) continue
      const lineup = row.querySelector('.lineup')
      if (lineup.classList.contains('revealed')) lineup.replaceWith(originals.get(row).cloneNode(true))
      const key = [game, id, row.dataset.created, row.dataset.turns].join('.')
      if (mode !== 'all') {
        if (mode !== 'auto') continue
        try { if (!localStorage.getItem('arena.finished.' + key)) continue } catch { continue }
      }
      targets.push({ game, id, row })
    }
    if (!targets.length) return
    const query = new URLSearchParams({ details: '1' })
    for (const { game, id } of targets) query.append('match', game + '-' + id)
    pending = new AbortController()
    const { signal } = pending
    try {
      // The owner can see preview games in history. Their scorecards require the same session.
      const response = await fetch('/api/hub/history?' + query, { signal })
      if (!response.ok) throw Error('Results unavailable')
      const { games } = await response.json()
      if (signal.aborted) return
      for (const { game, id, row } of targets) {
        if (!row.isConnected) continue
        const m = games[game]?.matches.find(m =>
          m.id === +id && m.created === +row.dataset.created && m.latest === +row.dataset.turns)
        if (!m?.result || m.result === 'null' || m.roomSeats || m.config.demo) continue
        const current = row.querySelector('.lineup')
        if (!originals.has(row)) originals.set(row, current.cloneNode(true))
        reveal(current, game, m)
        modelIcons(current)
      }
    } catch {
      if (!signal.aborted) picker.title = tr('赛果加载失败，请重新选择', 'Results unavailable. Select again.')
    }
  }
  picker.onchange = () => {
    mode = picker.value
    try { localStorage.setItem('arena.results', mode) } catch {}
    refresh()
  }
  refresh()
}
