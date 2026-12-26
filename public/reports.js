import { estimate, charge, costLabel, costNote, usdCny, reviewed } from './shared/pricing.js'

function diagnostic(r, info) {
  const d = r.diagnostics
  const parts = d?.budget ? [d.style, d.quick ? '快决' : d.mode, d.mode === 'on' && d.effort,
    '上限 ' + d.budget, d.finish, d.category] : []
  parts.unshift('本次预估 ' + costLabel(charge(r).cost, 6))
  return info(parts.filter(Boolean).join(' · '))
}

export function metrics({ callRows, fog, scope, frames, ids, mid, status, chosenTurn, phase, callCount }, {
  esc, row, info, action, fmt, stardate, color, crest, label, empireName, resolveNames, match, phases, thoughtText
}) {
  const rows = callRows.filter((r) => !fog || r.seat === fog)
  const all = rows.filter((r) => !scope || r.seat === scope)
  const sum = (a, k) => a.reduce((v, x) => v + (x[k] || 0), 0)
  const total = (a) => sum(a, 'input') + sum(a, 'output')
  const missing = all.filter((r) => r.input == null || r.output == null).length
  const timeline = new Map()
  for (const x of all) {
    if (!timeline.has(x.turn)) timeline.set(x.turn, [])
    timeline.get(x.turn).push(x)
  }
  const peak = Math.max(1, ...Array.from(timeline.values(), total))
  const data = all.filter(
    (r) =>
      (!chosenTurn || r.turn === chosenTurn) &&
      (!phase || (phase === 'error' ? r.failed : r.phase === phase)),
  )
  const breakdown = (fog ? [fog] : ids)
    .map((c) => [c, total(rows.filter((r) => r.seat === c))])
    .sort((a, b) => b[1] - a[1])
  const decisions = frames.flatMap(f => Object.entries(f.trace || {}))
    .filter(([c]) => (!fog || fog === c) && (!scope || scope === c))
    .map(([, t]) => t)
  const fixes = decisions.filter(t => t.preflight)
  const localChecks = decisions.filter(t => t.local_check).length
  const quick = decisions.filter(t => t.action?.quick).length
  const planned = decisions.filter(t => t.executed).length
  const failed = all.filter(r => r.failed).length
  const cached = sum(all, 'cached')
  const inputSum = sum(all, 'input')
  const cost = estimate(all)
  return `<section class="meter">
 <div class="headline"><span>对局 #${mid}　/　${scope ? esc(label(scope)) : '全局'} · Tokens</span><b>${fmt(total(all))}</b></div>
 <div class="numbers"><div>输入<strong>${fmt(inputSum)}</strong></div><div>输出<strong>${fmt(sum(all, 'output'))}</strong></div><div>调用次数<strong>${fmt(all.length)}</strong></div></div>
 ${row('预估费用 · 人民币', callCount < 0 ? '加载中…' : costLabel(cost))}
 ${all.length ? info([`公开单价 ${reviewed}`, cost.USD && `美元折算 ${usdCny}`, costNote(cost), cost.noCacheInfo && '未报缓存按普通输入计'].filter(Boolean).join(' · ')) : ''}
 ${cached > 0 ? row('前缀缓存命中', `${fmt(cached)}（${inputSum ? Math.round((100 * cached) / inputSum) : 0}%）`) : ''}
 ${failed ? row('失败请求', failed + ' / ' + all.length) : ''}
 ${fixes.length ? row('军令纠错通过', fixes.filter(t => t.repaired).length + ' / ' + fixes.length + ' 国次') : ''}
 ${localChecks ? row('本地预检 · 未追加调用', localChecks + ' 国次') : ''}
 ${quick ? row('快决', quick + ' 国次') : ''}
 ${planned ? row('预令执行 · 未调用模型', planned + ' 国次') : ''}
 ${missing ? info(missing + ' 次调用未返回完整用量，合计仅含已知值') : ''}
 <div class="plot">${[...timeline]
   .reverse()
   .map(
     ([turn, r]) =>
       `<button data-act="pickTurn" data-key="${turn}" class="${turn === chosenTurn ? 'active' : ''}" title="${stardate(turn)} · 输入 ${fmt(sum(r, 'input'))} · 输出 ${fmt(sum(r, 'output'))}"><i style="height:${(100 * sum(r, 'output')) / peak}%"></i><i style="height:${(100 * sum(r, 'input')) / peak}%"></i></button>`,
   )
   .join('')}</div>
 <div class="axis"><span>${all.length ? stardate(all.at(-1).turn) : '—'}</span><span>${all.length ? stardate(all[0].turn) : '—'}</span></div></section>
 <div class="subhead">帝国用量 ${action('scope', '全部', '', !scope ? 'active' : '')}</div>
 ${breakdown.map(([c, v]) => `<button class="barRow ${scope === c ? 'active' : ''}" style="--c:${color(c)}" data-act="scope" data-key="${c}" title="${esc(label(c))}">${crest(c)}<span>${esc(empireName(c))}</span><i><b style="width:${(100 * v) / Math.max(breakdown[0][1], 1)}%"></b></i>${fmt(v)}</button>`).join('')}
 ${all.some((r) => r.thought) ? action('exportThoughts', '导出思考时间线 · JSON', '', 'row') : ''}
 <div class="subhead">调用历史 · ${data.length} ${chosenTurn ? action('pickTurn', stardate(chosenTurn) + ' ×', chosenTurn, 'active') : ''}</div>
 <div class="tabs">${Object.entries({ '': '全部', ...phases, error: '失败' })
   .map(([k, v]) => action('phase', v, k, k === phase ? 'active' : ''))
   .join('')}</div>
 ${data.length ? data.map((r) => `<details class="call" data-seq="${r.seq}"><summary><span style="color:${color(r.seat)}">${crest(r.seat)}${esc(empireName(r.seat))} · ${phases[r.phase]}</span>　${stardate(r.turn)}<em>${r.failed ? '失败 · ' + (r.input ?? '—') + (r.cached > 0 ? `(缓${fmt(r.cached)})` : '') + ' ↑ ' + (r.output ?? '—') + ' ↓' : (r.input ?? '—') + (r.cached > 0 ? `(缓${fmt(r.cached)})` : '') + ' ↑　' + (r.output ?? '—') + ' ↓'}　${r.seconds ?? '—'}s</em></summary><p>${esc(match().config.versions?.[r.seat] || status.models[r.model] || r.model)} ${r.stamp ? ' · ' + new Date(r.stamp * 1000).toLocaleString() : ''}</p>${diagnostic(r, info)}${thoughtText(r)}<pre>${esc(resolveNames(r.failed || r.response || ''))}</pre></details>`).join('') : info(callCount < 0 ? '加载中…' : '暂无调用记录')}`
}

function rankStats(s, c, stats) {
  const k = s.nations[c]
  const stars = stats(s, c)
  const ships = s.ships.filter((x) => x.of === c).length
  const income = (k.income || []).reduce((a, b) => a + b, 0)
  const bank = (k.bank || []).reduce((a, b) => a + b, 0)
  const tech = s.deadline ? (k.branches || []).length : Object.keys(k.tech || {}).length
  const allies = (s.allies || []).filter((p) => p.includes(c)).length
  const wars = (s.wars || []).filter((p) => p.includes(c)).length
  const score = k.dead ? 0 : s.deadline ? (s.influence[c] ?? 4) : stars * 100 + ships * 15 + income * 6 + tech * 25 + bank
  return { c, k, stars, ships, income, bank, tech, allies, wars, score }
}

function rankChart(history, rows, stats, metric, color, stardate) {
  if (history.length < 2) return ''
  const series = rows.map(({ c }) => history.map(({ state }) => rankStats(state, c, stats)[metric]))
  const values = series.flat()
  const base = Math.min(0, ...values)
  const max = Math.max(1, ...values)
  const range = max - base
  const step = range > 100 ? 100 : range > 10 ? 5 : 1
  const ceiling = base + Math.ceil(range / step) * step
  const y = (v) => 8 + (98 * (ceiling - v)) / (ceiling - base)
  const grid = [ceiling, Math.floor((base + ceiling) / 2), base]
    .filter((v, i, a) => a.indexOf(v) === i)
    .map(
      (v) =>
        `<path d="M40 ${y(v)}H330" stroke="#b5d3ed38" stroke-dasharray="3 4"/><text x="32" y="${y(v) + 4}" text-anchor="end">${v}</text>`,
    )
    .join('')
  const lines = series
    .map((points, i) => {
      const path = points
        .map(
          (n, j) =>
            (j ? 'L' : 'M') + (40 + (288 * j) / (points.length - 1)).toFixed(1) + ' ' + y(n).toFixed(1),
        )
        .join('')
      return `<g style="color:${color(rows[i].c)}" data-line="${rows[i].c}">
      <path d="${path}" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="2"/>
      <circle cx="328" cy="${y(points.at(-1))}" r="3" fill="currentColor"/></g>`
    })
    .reverse()
    .join('')
  return `<svg class="rank-chart" viewBox="0 0 340 134" role="img" aria-label="最近 ${history.length} 日排行指标走势">
    ${grid}${lines}
    <text x="40" y="129">${stardate(history[0].state.turn).slice(-5)}</text>
    <text x="330" y="129" text-anchor="end">${stardate(history.at(-1).state.turn).slice(-5)}</text>
  </svg>`
}

export function leaderboard({
  state,
  stats,
  rankSort,
  action,
  color,
  standard,
  esc,
  empireName,
  modelName,
  history,
  stardate,
}) {
  const s = state(),
    n = s.nations
  const tabs = [
    ['score', s.deadline ? '影响力' : '综合'],
    ['stars', '星系'],
    ['ships', '舰队'],
    ['income', '产能'],
    ['tech', '科技'],
  ]
  const rows = Object.keys(n).map((c) => rankStats(s, c, stats))
  const won = (c) => Boolean(s.result?.winners?.includes(c))
  rows.sort((a, b) => Number(!!a.k.dead) - Number(!!b.k.dead) || b[rankSort] - a[rankSort] || Number(won(b.c)) - Number(won(a.c)))
  const peak = Math.max(1, ...rows.map((r) => r[rankSort]))
  const list = rows
    .map((r) => {
      const name = esc(empireName(r.c, n)),
        model = esc(modelName(r.c))
      const place = rows.findIndex(item => item[rankSort] === r[rankSort] && !!item.k.dead === !!r.k.dead) + 1
      const badges = won(r.c)
        ? '<i class="rb-winner">' + esc(s.result.reason) + '</i>'
        : r.k.dead
        ? '<i class="rb-dead">已覆灭</i>'
        : (r.allies ? '<i class="rb-ally">盟友 ' + r.allies + '</i>' : '') +
          (r.wars ? '<i class="rb-war">交战 ' + r.wars + '</i>' : '')
      const val = r[rankSort]
      return `<button class="rank-row${r.k.dead ? ' dead' : ''}" data-act="nation" data-key="${r.c}" style="--c:${color(r.c)}" title="${name} · ${model}">
      <span class="rank-num${place === 1 && !r.k.dead ? ' top' : ''}">${String(place).padStart(2, '0')}</span>
      ${standard(r.c)}
      <span class="rank-main">
        <strong><span>${name}</span>${badges}</strong>
        <small>${model}</small>
      </span>
      <span class="rank-val">${val.toLocaleString('en-US')}</span>
      <span class="rank-bar"><b style="width:${Math.max(0, (100 * val) / peak)}%"></b></span>
      <span class="rank-data">${r.stars} 星系　${r.ships} 艘　${r.income} 产能　${r.tech} 科技</span>
    </button>`
    })
    .join('')
  return (
    '<div class="tabs">' +
    tabs.map(([k, label]) => action('rankSort', label, k, rankSort === k ? 'active' : '')).join('') +
    '</div>' +
    rankChart(history, rows, stats, rankSort, color, stardate) +
    list +
    (rankSort === 'score'
      ? s.deadline ? '<details class="score-help"><summary>第 ' + s.deadline + ' 日影响力规则</summary>连通星系 × 4 ＋ 运转晶脉 × 4 ＋ 分支科技 × 2 ＋ 有效伙伴 × 3</details>'
        : '<details class="score-help"><summary>综合分怎么算</summary>星系 × 100 ＋ 舰艇 × 15 ＋ 产能 × 6 ＋ 科技 × 25 ＋ 资源储备</details>'
      : '')
  )
}

// Only events already visible at the selected replay date enter this summary.
export function recap(events, row, action, stardate) {
  const battles = events.filter(e => e.kind === 'battle')
  if (!battles.length) return ''
  const losses = e => Object.values(e.lost || {}).reduce((a, b) => a + b, 0)
  const peak = battles.reduce((a, b) => losses(a) >= losses(b) ? a : b)
  const captures = events.filter(e => e.kind === 'claim' && e.old).length
  return row('交火 / 易主 / 损舰', [battles.length, captures, battles.reduce((n, e) => n + losses(e), 0)].join(' / ')) +
    action('event', '重看最大战损 · ' + stardate(peak.turn) + ' · ' + peak.text, peak.turn + ':' + peak.at, 'entry')
}

export function seasons(matches, row, section) {
  const months = new Map()
  for (const m of matches) {
    if (!m.result) continue
    const date = new Date(m.created * 1000)
    const key = date.getFullYear() + ' 年 ' + (date.getMonth() + 1) + ' 月'
    if (!months.has(key)) months.set(key, new Map())
    const board = months.get(key)
    for (const [seat, id] of Object.entries(m.config.models)) {
      const name = m.config.versions?.[seat] || id
      if (!board.has(name)) board.set(name, { wins: 0, draws: 0, losses: 0 })
      const r = board.get(name)
      if (!m.result.winners) r.draws++
      else if (m.result.winners.includes(seat)) r.wins++
      else r.losses++
    }
  }
  if (!months.size) return ''
  return '<details><summary>月度战绩 · 按席位统计胜 / 平 / 负</summary>' +
    [...months].map(([key, board]) => section(key) + [...board]
      .sort((a, b) => b[1].wins - a[1].wins)
      .map(([model, r]) => row(model, [r.wins, r.draws, r.losses].join(' / '))).join('')).join('') + '</details>'
}
