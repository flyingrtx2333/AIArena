import { tokenHTML } from '../../shared/token-format.js'
import { estimate, charge, costLabel, costNote, usdCny, reviewed } from '../../shared/pricing.js'
import { historyUsage, tokens } from '../../shared/usage-data.js'
import { battleSite, arrayRace, territoryTarget, finalOutcome } from './director.js'

function diagnostic(r, info) {
  const d = r.diagnostics
  const parts = d?.budget ? [d.style, d.quick ? '快决' : d.mode, d.mode !== 'off' && d.effort,
    '上限 ' + d.budget, d.finish, d.category] : []
  parts.unshift('本次预估 ' + costLabel(charge(r).cost, 6))
  return info(parts.filter(Boolean).join(' · '))
}

export function historyMetrics(matches, summaries, include, { row, action, info, fmt }) {
  if (!summaries) return info('正在读取历史用量…')
  const { total, models, unavailable } = historyUsage(matches, summaries, include)
  return `<section class="meter">
    <div class="headline"><span>${models.length} 局 · Tokens</span><b>${tokenHTML(tokens(total))}</b></div>
    <div class="numbers"><div>输入<strong>${tokenHTML(total.input)}</strong></div><div>输出<strong>${tokenHTML(total.output)}</strong></div><div>调用次数<strong>${fmt(total.count)}</strong></div></div>
    ${row('费用 · 人民币', costLabel(total.cost))}
    ${row('失败请求', total.failed + ' / ' + total.count)}
    ${row('累计耗时', total.seconds.toFixed(2) + 's')}</section>
    ${unavailable ? action('usageHistory', unavailable + ' 局明细读取失败 · 重试', 'all','row') : ''}
    ${models.map(m => action('stats', `#${m.turn}　${m.count} 次 · ${fmt(tokens(m))} Token · ${costLabel(m.cost)}`, m.turn,'row')).join('')}`
}

export function metrics({ callRows, filtered, fog, scope, frames, ids, mid, status, chosenTurn, phase, callCount }, {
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
  // Frame-only actions aren't attributable to a particular billed request.
  const decisions = filtered ? [] : frames.flatMap(f => Object.entries(f.trace || {}))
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
 <div class="headline"><span>对局 #${mid}　/　${scope ? esc(label(scope)) : '全局'} · Tokens</span><b>${tokenHTML(total(all))}</b></div>
 <div class="numbers"><div>输入<strong>${tokenHTML(inputSum)}</strong></div><div>输出<strong>${tokenHTML(sum(all, 'output'))}</strong></div><div>调用次数<strong>${fmt(all.length)}</strong></div></div>
 ${row('预估费用 · 人民币', callCount < 0 ? '加载中…' : costLabel(cost))}
 ${all.length ? info([`公开单价 ${reviewed}`, cost.USD && `美元折算 ${usdCny}`, costNote(cost), cost.noCacheInfo && '未报缓存按普通输入计'].filter(Boolean).join(' · ')) : ''}
 ${cached > 0 ? `<div class="row"><span>前缀缓存命中</span><strong>${tokenHTML(cached)}（${inputSum ? Math.round((100 * cached) / inputSum) : 0}%）</strong></div>` : ''}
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
 ${breakdown.map(([c, v]) => `<button class="barRow ${scope === c ? 'active' : ''}" style="--c:${color(c)}" data-act="scope" data-key="${c}" title="${esc(label(c))}">${crest(c)}<span>${esc(empireName(c))}</span><i><b style="width:${(100 * v) / Math.max(breakdown[0][1], 1)}%"></b></i>${tokenHTML(v, { inButton: true })}</button>`).join('')}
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
  const tech = s.age ? (k.research?.count ?? k.discoveries ?? 0) : s.deadline ? (k.branches || []).length : Object.keys(k.tech || {}).length
  const allies = (s.allies || []).filter((p) => p.includes(c)).length
  const wars = (s.wars || []).filter((p) => p.includes(c)).length
  const score = k.dead ? 0 : (s.deadline || s.age) ? (s.influence[c] ?? 4) : stars * 100 + ships * 15 + income * 6 + tech * 25 + bank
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
    ['score', s.age ? '文明分' : s.deadline ? '影响力' : '综合'],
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
        : (r.allies ? '<i class="rb-ally">' + (s.ruleset >= 17 ? '联邦 ' : '盟友 ') + r.allies + '</i>' : '') +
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
      ? s.age ? '<details class="score-help"><summary>文明分</summary>连通星系 × 4 ＋ 科技 × 2 ＋ 繁荣每 3 点 ＋ 天梯进度 ＋ 救灾贡献。联邦按成员均值计。</details>'
        : s.ruleset >= 17 ? '<details class="score-help"><summary>影响力仅供参考</summary>连通星系 × 4 ＋ 运转晶脉 × 4 ＋ 分支科技 × 2 ＋ 有效伙伴 × 3</details>'
        : s.deadline ? '<details class="score-help"><summary>第 ' + s.deadline + ' 日影响力规则</summary>连通星系 × 4 ＋ 运转晶脉 × 4 ＋ 分支科技 × 2 ＋ 有效伙伴 × 3</details>'
        : '<details class="score-help"><summary>综合分怎么算</summary>星系 × 100 ＋ 舰艇 × 15 ＋ 产能 × 6 ＋ 科技 × 25 ＋ 资源储备</details>'
      : '')
  )
}

function victoryReason(s, winners) {
  const winner = winners[0]
  switch (s.result.reason) {
    case '文明胜利':
      return '第 ' + s.turn + ' 日文明分最高' + (winners.length > 1 ? '，按联邦成员均值计。' : '。')
    case '联合称霸':
    case '独立称霸': {
      const target = territoryTarget(s, winners)
      const alliance = winners.length > 1
        ? s.joint ? `结盟满 ${s.joint.wait} 天后，` : '按本局旧规则，联盟'
        : ''
      return `${alliance}连续 3 天控制至少 ${target} 个星系。`
    }
    case '军事统一':
      return '其他国家均已失去全部星系，' + (winners.length > 1 ? '该联邦' : '该帝国') + '成为唯一幸存国。'
    case '平局':
      if(s.result?.reason==='手动封存') return '手动封存 · 第 '+s.turn+' 天'
      if (s.age && s.deadline && s.turn >= s.deadline) return '第 '+s.deadline+' 日，最高文明分并列。'
      return s.turn >= s.deadline ? '第 ' + s.turn + ' 天结束，无人实现军事统一或科技胜利。' : '所有国家均已覆灭。'
    case '科技胜利':
      if (arrayRace(s)) return '银心阵列完成。点满 6 项科技后，连续 3 天保持银心连通、至少 2 处晶脉运转。'
      if (s.ruleset >= 17) {
        const rival = Math.max(0, ...Object.entries(s.science.levels).filter(([k]) => k !== s.result.winners).map(([, v]) => v))
        return '已点满 6 项科技，连续 3 天领先至少 2 项。最强对手掌握 ' + rival + ' 项。' +
          (winners.length > 1 ? '联邦按成员最高进度计算。' : '')
      }
      return '连续 3 天掌握六项科技并连通至少三颗星' + (s.deadline ? '，含两处运转晶脉。' : '。')
    case '经济胜利':
      return `连续 3 天连通至少 ${Math.ceil(s.stars.length / 3)} 星，净收入达 100、库存达 500${s.ruleset >= 6 ? '，且有三座成熟商港' : ''}。`
    case '外交胜利':
      return s.diplomacy ? `连续 3 天未参战，有效伙伴达到 ${s.diplomacy.required} 国且独占第一。`
        : '按本局旧规则，连续 3 天获得过半议会推举。'
    case '影响力胜利':
      return `第 ${s.turn} 日截止，影响力 ${s.influence[winner]} 分，全场最高。`
    case '影响力平局':
      return `第 ${s.turn} 日截止，最高影响力并列。`
    case '唯一幸存帝国':
      return '其余帝国均已失去全部领土。'
    case '加时僵局':
      return '加时阶段连续 10 天未分出胜负。'
    default:
      return ''
  }
}

// Use the final frame's rules and the recorded owners, never a spectator's last scouting report.
export function settlement({ frames, stats, color, crest, empireName, modelName, stardate, esc, english }) {
  const s = frames.at(-1).state
  if (!s.result) return ''
  const winners = [...s.result.winners]
  const name = (c) => esc(empireName(c))
  const title = esc(finalOutcome(s, empireName, english).title)
  const territory = ['联合称霸', '独立称霸'].includes(s.result.reason)
  const totalHeld = s.stars.filter((x) => winners.includes(x.owner)).length
  const target = territoryTarget(s, winners)
  const daily = territory ? frames.slice(-3).map(({ state: day }) => {
    const parts = winners.map((c) => stats(day, c))
    const total = parts.reduce((a, b) => a + b, 0)
    const segments = parts.map((n, i) =>
      `<i style="width:${100 * n / day.stars.length}%;background:${color(winners[i])}"></i>`).join('')
    const formula = parts.length > 1 && parts.length <= 3 ? parts.join(' + ') + ' = ' : ''
    return `<button class="score-day" data-act="event" data-key="${day.turn}:"
      title="回看 ${stardate(day.turn)}"><time>${stardate(day.turn).slice(5)}</time>
      <span class="score-gauge" style="--goal:${100 * target / day.stars.length}%">${segments}</span>
      <span>${formula}<b>${total}</b></span></button>`
  }).join('') : ''
  const battles = frames.flatMap(({ state: day }) => day.events.filter(e => e.kind === 'battle')
    .map(e => ({ ...e, day: day.turn, loss: Object.values(e.lost || {}).reduce((a, b) => a + b, 0) })))
  const countries = Object.keys(s.nations)
    .sort((a, b) => Number(winners.includes(b)) - Number(winners.includes(a)))
    .map((c) => {
      const final = stats(s, c)
      const change = final - stats(frames[0].state, c)
      const lost = battles.reduce((total, e) => total + (e.lost?.[c] || 0), 0)
      return `<button data-act="nation" data-key="${c}" class="score-empire" style="--c:${color(c)}">
        ${crest(c)}<span><strong>${name(c)}${winners.includes(c) ? '<em>胜</em>' : ''}</strong>
        <small>${esc(modelName(c))}</small></span><b>${final}</b>
        <span>${change > 0 ? '+' : ''}${change}</span><span>${lost}</span></button>`
    }).join('')
  const highlights = battles.sort((a, b) => b.loss - a.loss || b.day - a.day).slice(0, 3).map((e) =>
    `<button class="score-battle" data-act="event" data-key="${e.day}:${e.at}:battle">
      <time>${stardate(e.day).slice(5)}</time><span>${esc(battleSite(frames[e.day].state, e.at).name)}</span>
      <small>损失 ${e.loss} 艘</small><b>▶</b></button>`).join('')
  return `<div class="settlement">
    <div class="score-outcome">${territory ? `<b>${totalHeld} <span>/ ${s.stars.length} 星系</span></b>` : ''}<small>${esc(s.result.reason === '平局' ? '终局' : s.result.reason)}</small>
      <strong>${title}</strong><p>${esc(victoryReason(s, winners))}</p></div>
    ${daily ? `<h3>达标记录<small>门槛 ${target} 星系</small></h3>${daily}` : ''}
    <h3 class="score-columns">各国贡献<small>星系</small><small>净增</small><small>损舰</small></h3>
    ${countries}
    ${highlights ? `<h3>关键战役<small>按损舰数</small></h3>${highlights}` : ''}
    <div class="score-links"><button data-open="rank">完整排行</button><button data-open="log">银河战报</button></div>
  </div>`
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
