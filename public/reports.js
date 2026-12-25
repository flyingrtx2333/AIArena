function diagnostic(r, info) {
  const d = r.diagnostics
  if (!d?.budget) return ''
  return info([d.style, d.quick ? '快决' : d.mode, d.mode === 'on' && d.effort,
    '上限 ' + d.budget, d.finish, d.category].filter(Boolean).join(' · '))
}

export function metrics({ callRows, fog, scope, frames, ids, mid, status, chosenTurn, phase, callCount }, {
  esc, row, info, action, fmt, stardate, color, crest, label, nations, match, phases, thoughtText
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
  const quick = decisions.filter(t => t.action?.quick).length
  const planned = decisions.filter(t => t.executed).length
  const failed = all.filter(r => r.failed).length
  const cached = sum(all, 'cached')
  const inputSum = sum(all, 'input')
  return `<section class="meter">
 <div class="headline"><span>对局 #${mid}　/　${scope ? esc(label(scope)) : '全局'} · Tokens</span><b>${fmt(total(all))}</b></div>
 <div class="numbers"><div>输入<strong>${fmt(inputSum)}</strong></div><div>输出<strong>${fmt(sum(all, 'output'))}</strong></div><div>调用次数<strong>${fmt(all.length)}</strong></div></div>
 ${cached > 0 ? row('前缀缓存命中', `${fmt(cached)}（${inputSum ? Math.round((100 * cached) / inputSum) : 0}%）`) : ''}
 ${failed ? row('失败请求', failed + ' / ' + all.length) : ''}
 ${fixes.length ? row('军令纠错通过', fixes.filter(t => t.repaired).length + ' / ' + fixes.length + ' 国次') : ''}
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
 ${breakdown.map(([c, v]) => `<button class="barRow ${scope === c ? 'active' : ''}" style="--c:${color(c)}" data-act="scope" data-key="${c}" title="${esc(label(c))}">${crest(c)}<span>${c} · ${esc(nations()[c].nick || nations()[c].name)}</span><i><b style="width:${(100 * v) / Math.max(breakdown[0][1], 1)}%"></b></i>${fmt(v)}</button>`).join('')}
 ${all.some((r) => r.thought) ? action('exportThoughts', '导出思考时间线 · JSON', '', 'row') : ''}
 <div class="subhead">调用历史 · ${data.length} ${chosenTurn ? action('pickTurn', stardate(chosenTurn) + ' ×', chosenTurn, 'active') : ''}</div>
 <div class="tabs">${Object.entries({ '': '全部', ...phases, error: '失败' })
   .map(([k, v]) => action('phase', v, k, k === phase ? 'active' : ''))
   .join('')}</div>
 ${data.length ? data.map((r) => `<details class="call" data-seq="${r.seq}"><summary><span style="color:${color(r.seat)}">${r.seat} · ${phases[r.phase]}</span>　${stardate(r.turn)}<em>${r.failed ? '失败 · ' + (r.input ?? '—') + (r.cached > 0 ? `(缓${fmt(r.cached)})` : '') + ' ↑ ' + (r.output ?? '—') + ' ↓' : (r.input ?? '—') + (r.cached > 0 ? `(缓${fmt(r.cached)})` : '') + ' ↑　' + (r.output ?? '—') + ' ↓'}　${r.seconds ?? '—'}s</em></summary><p>${esc(match().config.versions?.[r.seat] || status.models[r.model] || r.model)} ${r.stamp ? ' · ' + new Date(r.stamp * 1000).toLocaleString() : ''}</p>${diagnostic(r, info)}${thoughtText(r)}<pre>${esc(r.failed || r.response || '')}</pre></details>`).join('') : info(callCount < 0 ? '加载中…' : '暂无调用记录')}`
}

export function leaderboard({ state, stats, rankSort, action, color, crest, esc, empireName, modelName }) {
  const s = state(),
    n = s.nations,
    totalStars = Math.max(s.stars.length, 1)
  const tabs = [
    ['score', '综合'],
    ['stars', '星系'],
    ['ships', '舰队'],
    ['income', '产能'],
    ['tech', '科技'],
  ]
  const rows = Object.keys(n).map((c) => {
    const k = n[c]
    const stars = stats(s, c)
    const ships = s.ships.filter((x) => x.of === c).length
    const income = (k.income || []).reduce((a, b) => a + b, 0)
    const bank = (k.bank || []).reduce((a, b) => a + b, 0)
    const tech = Object.keys(k.tech || {}).length
    const allies = (s.allies || []).filter((p) => p.includes(c)).length
    const wars = (s.wars || []).filter((p) => p.includes(c)).length
    const score = k.dead ? 0 : stars * 100 + ships * 15 + income * 6 + tech * 25 + bank
    return { c, k, stars, ships, income, bank, tech, allies, wars, score }
  })
  rows.sort((a, b) => Number(!!a.k.dead) - Number(!!b.k.dead) || b[rankSort] - a[rankSort])
  const peak = Math.max(rows[0]?.[rankSort] || 0, 1)
  const valText = (r) =>
    rankSort === 'stars'
      ? r.stars + ' / ' + totalStars
      : rankSort === 'ships'
        ? r.ships + ' 艘'
        : rankSort === 'income'
          ? '+' + r.income
          : rankSort === 'tech'
            ? r.tech + ' 项'
            : String(r.score)
  return (
    '<div class="tabs">' +
    tabs.map(([k, label]) => action('rankSort', label, k, rankSort === k ? 'active' : '')).join('') +
    '</div>' +
    rows
      .map((r, i) => {
        const w = Math.round((100 * r[rankSort]) / peak)
        const badges = r.k.dead
          ? '<i class="rb-dead">已覆灭</i>'
          : (r.allies ? '<i class="rb-ally">盟' + r.allies + '</i>' : '') +
            (r.wars ? '<i class="rb-war">战' + r.wars + '</i>' : '')
        const model = modelName
          ? modelName(r.c)
          : r.k.prefix
            ? r.k.prefix
                .split('/')
                .pop()
                .replace(/^[^:\s]+:/, '')
            : ''
        return (
          '<button class="rank-row ' +
          (r.k.dead ? 'dead' : '') +
          '" style="--c:' +
          color(r.c) +
          '" data-act="nation" data-key="' +
          r.c +
          '">' +
          '<span class="rank-num' +
          (i === 0 && !r.k.dead ? ' top' : '') +
          '">' +
          (i + 1) +
          '</span>' +
          crest(r.c) +
          '<span class="rank-main"><strong>' +
          esc(empireName(r.c, n)) +
          badges +
          '</strong>' +
          '<small>' +
          esc(model ? model + ' · ' : '') +
          r.stars +
          '星 · ' +
          r.ships +
          '舰 · +' +
          r.income +
          '产 · ' +
          r.tech +
          '科</small>' +
          '<span class="rank-bar"><b style="width:' +
          w +
          '%"></b></span></span>' +
          '<span class="rank-val">' +
          valText(r) +
          '</span></button>'
        )
      })
      .join('') +
    '<p class="hint">综合 = 星系×100 + 舰艇×15 + 产能×6 + 科技×25 + 资源×1</p>'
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
