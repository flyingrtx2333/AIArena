import { escHtml as esc } from '/shared/providers-modal.js'
import { replayLink } from '/shared/replay.js'
import { $, api, panels, rider, tr } from './panels.js'
import { setupCup } from './cup-form.js'
import { paints, bikeIndex } from './bike.js'
import { modes, routeName, teamBoard, teamOf } from './series.js'

const tracks = tr(['赤岩峡谷', '风蚀山脊', '落日山口'], ['Red Canyon', 'Wind Ridge', 'Sunset Pass'])
const lengths = ['3,200', '3,600', '4,000']
const sprints = ['1,850', '2,110', '2,360']
const phases = {
  writing: tr('编写策略中', 'Writing strategies'),
  revising: tr('修改策略中', 'Revising'),
  pending: tr('排队中', 'Queued'),
  ready: tr('策略就绪', 'Ready'),
  local: tr('本地策略', 'Local'),
  failed: tr('编写失败', 'Failed'),
  skipped: tr('已跳过', 'Skipped'),
  racing: tr('比赛进行中', 'Racing'),
  testing: tr('本地试跑中', 'Testing'),
  paused: tr('已暂停', 'Paused'),
  pausing: tr('等待本站结束', 'Pausing'),
  finished: tr('已完赛', 'Finished'),
}
const running = (phase) => ['writing', 'revising', 'testing', 'racing', 'pausing'].includes(phase)
const heading = tr('锦标赛大厅', 'Championships')
const newLabel = tr('新建锦标赛', 'New championship')
const newCup = `<a class="mc-go" id="cup-new" href="?cup=new">＋ ${newLabel}</a>`
const title = (m) => esc(m.name || tr('摩托锦标赛', 'Sierra Cup') + ' #' + m.id)
const stamp = (m) => new Date(m.created * 1000).toLocaleDateString()
const badge = (p) => `<span class="mc-phase" data-state="${p}">${phases[p]}</span>`
const field = (m) =>
  (m.config.series ? modes[m.config.series.mode] + ' · ' : '') +
  tr(
    `${m.config.seats.length} 名车手 · ${m.config.max_turns} 站`,
    `${m.config.seats.length} riders · ${m.config.max_turns} stages`,
  )
function player(m, k) {
  return `<span class="mc-player"><b style="--paint:${paints[bikeIndex(teamOf(m, k))]}">${k}</b>${esc(rider(m, k))}</span>`
}
function progress(n, total, label) {
  return `<div class="mc-progress"><small>${label} <strong>${n} / ${total}</strong></small><progress value="${n}" max="${total}"></progress></div>`
}

function events({ cups, busy }) {
  return `<div class="mc-banner">
      <h1>${heading}</h1>
      <div class="mc-actions">${busy ? `<span>${tr('当前赛事进行中', 'Event in progress')}</span>` : newCup}</div>
    </div>
    <div class="mc-wrap">
      <h2>${tr('全部赛事', 'All events')}<small>${cups.length}</small></h2>
      <div class="mc-rows">${
        cups
          .map(
            (c) => `<a class="mc-entry" href="?cup=${c.id}">
        <div class="mc-event"><strong>${title(c)}</strong><small>${stamp(c)}　·　${field(c)}</small></div>
        <div class="mc-result">${
          c.result
            ? c.winner
              ? `<small>${c.config.series?.teams ? tr('冠军车队', 'Winning team') : tr('总冠军', 'Winner')}</small>${player(c, c.winner)}`
              : tr('并列冠军', 'Joint winners')
            : progress(c.latest, c.config.max_turns, tr('分站', 'Stages'))
        }</div>
        ${badge(c.phase)}<span aria-hidden="true">›</span>
      </a>`,
          )
          .join('') || `<div class="mc-empty">${tr('暂无锦标赛', 'No championships yet')}</div>`
      }</div>
    </div>`
}

function schedule(n, c, series = c?.config.series) {
  const distances =
    series?.mode === 'endurance'
      ? ['10,000', '11,200', '12,400']
      : c && !c.config.extended
        ? sprints
        : lengths
  return Array.from({ length: n }, (_, i) => {
    const stage = i + 1
    const result = c?.scores[i]
    const win = result
      ?.filter((row) => row.place === 1 && row.time)
      .map((row) => esc(rider(c, row.seat)))
      .join(' · ')
    const name = `<b>${String(stage).padStart(2, '0')}</b><span>${series ? routeName(series.world, i) : tracks[i % 3]}<small>${distances[i % 3]} m</small></span>`
    if (!c) return `<div class="mc-leg">${name}</div>`
    if (!result)
      return `<div class="mc-leg">${name}<small>${c.latest === i && ['racing', 'pausing'].includes(c.phase) ? tr('比赛中', 'Racing') : tr('待发车', 'Upcoming')}</small></div>`
    return `<a class="mc-leg" href="${replayLink('moto', c.id)}&turn=${stage}">${name}
      <span>${win || tr('无人完赛', 'DNF')}<small>${tr('观看回放', 'Replay')} ▸</small></span></a>`
  }).join('')
}

function controls(c, ready) {
  const disabled = c.busy && !running(c.phase)
  const button = (action, label, primary = true) =>
    `<button class="${primary ? 'mc-go' : ''}" data-do="${action}" ${disabled ? 'disabled' : ''}>${label}</button>`
  switch (c.phase) {
    case 'ready':
      return (
        (c.trial ? '' : button('trial', tr('本地试跑 · 0 Token', 'Trial · 0 tokens'), false)) +
        button('start', tr('正式开赛', 'Start championship'))
      )
    case 'writing':
    case 'failed': {
      const count = c.players.filter((p) => p.can_retry).length
      const skip = !c.busy && c.phase === 'failed' && ready >= (c.config.series?.teams ? 4 : 2)
      return (
        (count
          ? button('retry', tr(`重写全部失败项（${count}）`, `Rewrite all failed (${count})`), !skip)
          : '') + (skip ? button('skip', tr('跳过失败并开赛', 'Skip failed and start')) : '')
      )
    }
    case 'racing':
      return button('pause', tr('本站后暂停', 'Pause after stage'), false)
    case 'paused':
      return button('resume', tr('继续比赛', 'Resume'))
    case 'finished':
      return (
        (c.busy || c.config.archive_only ? '' : button('rematch', tr('复仇赛 · 复用策略', 'Rematch · Reuse code'), false) + newCup) +
        `<a class="mc-go" href="${replayLink('moto', c.id)}&turn=1">▶ ${tr('从首站观看', 'Watch from start')}</a>`
      )
    default:
      return ''
  }
}

function submissions(c) {
  const row = (p) => {
    const shared = p.seat !== p.author
    const error = p.error ? `<small class="mc-error">${esc(p.error)}</small>` : ''
    let note = ''
    if (shared) note = tr('复用', 'Same as') + ' ' + p.author
    else if (p.revision === 'adopted') note = tr('已修改 · 已复测', 'Revised · retested')
    else if (p.revision === 'kept') note = tr('保留初稿', 'Kept draft')
    const retry = p.can_retry
      ? `<button data-do="retry" data-rider="${p.seat}" aria-label="${tr('重写', 'Rewrite')} ${esc(rider(c, p.seat))}">${tr('重写', 'Rewrite')}</button>`
      : '—'
    const edit = p.can_revise
      ? `<button data-do="revise" data-rider="${p.seat}" ${c.busy ? 'disabled' : ''}>${tr('修改', 'Revise')}</button>`
      : ''
    return [
      player(c, p.seat) + error,
      badge(p.phase) + (note ? `<small>${note}</small>` : ''),
      shared || !p.attempts ? '—' : p.seconds.toFixed(1) + ' s',
      shared ? '—' : p.attempts,
      shared || p.tokens == null ? '—' : p.tokens.toLocaleString(),
      ['ready', 'local'].includes(p.phase)
        ? `<button data-source="${c.config.seats.indexOf(p.seat)}">${tr('代码', 'Code')}</button> ${edit}`
        : retry,
    ]
  }
  return table(
    tr(
      ['参赛车手', '策略状态', '耗时', '请求', 'Token', '策略'],
      ['Rider', 'Status', 'Time', 'Calls', 'Tokens', 'Strategy'],
    ),
    c.players.map(row),
  )
}

function table(names, rows, cls = '') {
  const body = rows
    .map(
      (cells) => `<tr>${cells.map((cell, i) => `<td data-title="${names[i]}">${cell}</td>`).join('')}</tr>`,
    )
    .join('')
  return `<div class="mc-table ${cls}"><table><thead><tr>${names.map((n) => `<th>${n}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`
}

function board(c, trial) {
  const rows = trial ? c.trial : c.standings.map((seat, i) => ({ ...c.riders[seat], seat, place: i + 1 }))
  if (!trial)
    for (let i = 1; i < rows.length; i++) {
      if (['points', 'wins', 'time'].every((k) => rows[i][k] === rows[i - 1][k]))
        rows[i].place = rows[i - 1].place
    }
  const names = tr(
    ['排名', '车手', trial ? '完赛' : '分站冠军', '命中', '用时', '积分'],
    ['Rank', 'Rider', trial ? 'Finish' : 'Wins', 'Hits', 'Time', 'Points'],
  )
  return table(
    names,
    rows.map((r) => [
      r.place,
      player(c, r.seat) + (r.fault ? `<small class="mc-error">${esc(r.fault)}</small>` : ''),
      trial ? (r.time ? '✓' : 'DNF') : r.wins,
      r.hits,
      r.time ? r.time.toFixed(3) + ' s' : '—',
      `<strong>${r.points}</strong>`,
    ]),
    'mc-ranking',
  )
}

function detail(c) {
  const ready = c.players.filter((p) => ['ready', 'local'].includes(p.phase)).length
  const preparation = ['ready', 'testing', 'revising', 'writing', 'failed'].includes(c.phase)
  const report = c.config.archive_only ? '' : `<h2>${tr('策略编写', 'Strategies')}</h2>${submissions(c)}`
  return `<div class="mc-wrap">
    <div class="mc-lead">
      <div class="mc-event"><h1>${title(c)}</h1><small>${stamp(c)}　·　${field(c)}　·　${tr('种子', 'Seed')} ${c.seed}</small></div>
      <div class="mc-actions">${c.config.archive_only ? '' : `<button data-usage>${tr('AI 用量', 'AI usage')}</button>`}${c.latest ? `<select data-stage-export aria-label="${tr('导出范围', 'Export range')}">
        <option value="">${tr('全部分站', 'All stages')}</option>
        ${Array.from({ length: c.latest }, (_, i) => `<option value="${i+1}">${tr('第 ' + (i+1) + ' 站', 'Stage ' + (i+1))}</option>`).join('')}
      </select><button data-export="zip">${tr('分站 ZIP', 'Stage ZIP')}</button><button data-export="download">${tr('导出 JSON', 'Export JSON')}</button><button data-export="copy">${tr('复制 JSON', 'Copy JSON')}</button>` : ''}${controls(c, ready)}</div>
    </div>
    <div class="mc-meter">${badge(c.phase)}
      ${preparation ? progress(ready, c.players.length, tr('车手就绪', 'Riders ready')) : progress(c.latest, c.config.max_turns, tr('分站', 'Stages'))}
    </div>
    ${c.phase === 'failed' && ready < (c.config.series?.teams ? 4 : 2) ? `<p class="mc-error">${c.config.series?.teams ? tr('至少两支车队就绪后可开赛。', 'At least two teams must be ready.') : tr('至少 2 名车手就绪后可跳过失败项开赛。', 'At least 2 ready riders are needed to start.')}</p>` : ''}
    ${c.error ? `<p class="mc-error" role="alert">${esc(c.error)}</p>` : ''}
    ${c.busy && !running(c.phase) && !c.result ? `<p>${tr('其他赛事正在进行', 'Another event is running')}</p>` : ''}
    <div class="mc-grid">
      <div>
        ${c.latest ? teamBoard(c.teams, (k) => player(c, k)) : ''}
        ${!c.latest ? report : `<h2>${tr('总积分榜', 'Standings')}</h2>${board(c, false)}${report}`}
        ${c.trial ? `<h2>${tr('本地试跑', 'Local trial')}<small>${tr('不计入总分', 'Unranked')}</small></h2>${board(c, true)}` : ''}
      </div>
      <aside><h2>${tr('分站赛程', 'Stage schedule')}</h2>${schedule(c.config.max_turns, c)}</aside>
    </div>
  </div>`
}

// Keep confirmation outside the polling table so timers cannot reset the
// selection or change the list of chargeable requests under the user's finger.
function confirmRoster(root, title, body, action) {
  const dialog = document.createElement('dialog')
  dialog.id = 'mc-rewrite'
  dialog.setAttribute('aria-labelledby', 'mc-rewrite-title')
  dialog.innerHTML = `<form method="dialog">
    <h2 id="mc-rewrite-title">${title}</h2>
    ${body}
    <div class="mc-actions">
      <button value="cancel" autofocus>${tr('取消', 'Cancel')}</button>
      <button value="${action}" class="mc-go">${action === 'skip' ? tr('确认开赛', 'Start championship') : tr('确认重写', 'Confirm rewrite')}</button>
    </div>
  </form>`
  root.append(dialog)
  return new Promise((resolve) => {
    dialog.onclose = () => {
      const limit = Number(dialog.querySelector('select')?.value || 0)
      dialog.remove()
      resolve(dialog.returnValue === action ? { limit } : null)
    }
    dialog.showModal()
  })
}

async function confirmSkip(root, cup) {
  const failed = cup.players.filter((p) => p.phase === 'failed').map((p) => p.seat)
  const count = cup.config.seats.length - failed.length
  const confirmed = await confirmRoster(
    root,
    tr('跳过失败车手并开赛', 'Skip failed riders and start'),
    `
    <div class="mc-authors">${failed.map((k) => player(cup, k)).join('')}</div>
    <small>${tr(`跳过以上车手，锁定其余 ${count} 名车手的策略并直接开赛。本届无法再补入车手。`, `Skip these riders and start with the other ${count}. The lineup and strategies will be locked for this championship.`)}</small>`,
    'skip',
  )
  return confirmed ? { failed } : null
}

async function confirmRetry(root, cup, seat) {
  const authors = cup.players.filter((p) => p.can_retry && (!seat || p.seat === seat))
  const attempts = Object.fromEntries(authors.map((p) => [p.seat, p.attempts]))
  const count = authors.length
  const fixed = authors.filter((p) => p.retry_limit).length
  const limitLabel = fixed
    ? tr('未设上限的模型', 'Models without a limit')
    : tr('本次输出上限', 'Output limit per request')
  const result = await confirmRoster(
    root,
    tr('重写策略', 'Rewrite strategies'),
    `
    <div class="mc-authors">${authors.map((p) => `<div>${player(cup, p.seat)}${p.retry_limit ? `<small>${p.retry_limit.toLocaleString()} Token</small>` : ''}</div>`).join('')}</div>
    ${
      fixed === count
        ? ''
        : `<label>${limitLabel}
      <select name="limit">
        <option value="0">${tr('沿用设置', 'Use current settings')}</option>
        <option value="8192">8,192 Token</option>
        <option value="16384" selected>16,384 Token</option>
        <option value="32768">32,768 Token</option>
      </select></label>`
    }
    <small>${tr(`将新增 ${count} 次模型请求，已就绪策略保持不变。`, `${count} additional model ${count === 1 ? 'request' : 'requests'}. Ready strategies stay unchanged.`)}</small>
    `,
    'retry',
  )
  return result ? { attempts, limit: result.limit } : null
}

export async function openCups(app, route) {
  $('shell').hidden = true
  const root = document.createElement('main')
  root.id = 'mc'
  root.innerHTML = `<div class="mc-top"><a href="?"><i></i>${tr('暴力摩托', 'Sierra Run')}</a>
    <a href="?cup" aria-current="page">${heading}</a>
    <button data-rules>${tr('规则', 'Rules')}</button></div>
    <div id="mc-message" role="alert" hidden></div><div id="mc-content"></div>`
  document.body.prepend(root)
  const message = $('mc-message')
  const content = $('mc-content')
  const fail = (e) => {
    message.textContent = e.message
    message.hidden = false
  }
  document.title = heading + ' · ' + document.title
  root.onclick = (e) => {
    if (e.target.closest('[data-rules]')) $('btn-rules').click()
  }
  if (app.status.spectator) return fail(Error(tr('仅站长可用', 'Owner access required')))
  if (route === 'new') {
    try {
      setupCup(app.status, newLabel, schedule)
    } catch (e) {
      fail(e)
    }
    return
  }
  const menu = panels(app)
  const id = Number(route)
  let sending = false,
    loading = false,
    timer,
    markup
  function paint(html) {
    if (markup === html) return
    const scroll = [...content.querySelectorAll('.mc-table')].map((el) => el.scrollLeft)
    const stage = content.querySelector('[data-stage-export]')?.value
    content.innerHTML = markup = html
    const scope = content.querySelector('[data-stage-export]')
    if (scope && stage && scope.options[stage]) scope.value = stage
    content.querySelectorAll('.mc-table').forEach((el, i) => {
      el.scrollLeft = scroll[i] || 0
    })
  }
  async function refresh() {
    if (loading || sending) return
    loading = true
    clearTimeout(timer)
    let poll = true
    try {
      if (route === '') {
        const list = await api('cups')
        paint(events(list))
        poll = list.busy
      } else {
        const c = await api('cups?id=' + id)
        app.match = { ...app.status.matches.find((m) => m.id === id), ...c }
        document.title = (c.name || heading + ' #' + id) + ' · ' + tr('暴力摩托', 'Sierra Run')
        paint(detail(c))
        poll = c.busy || !c.result
      }
      message.hidden = true
    } catch (e) {
      fail(e)
    } finally {
      loading = false
      if (poll)
        timer = setTimeout(refresh, document.hidden ? 12000 : app.match && !app.match.busy ? 5000 : 1100)
    }
  }
  content.onclick = async (e) => {
    const b = e.target.closest('button')
    if (!b || sending) return
    if (b.hasAttribute('data-usage')) return $('usage').click()
    if (b.dataset.export) {
      sending = true
      b.disabled = true
      try {
        const turn = Number(content.querySelector('[data-stage-export]').value)
        const zip = b.dataset.export === 'zip'
        let blob
        if (zip) {
          const response = await fetch(`/api/games/moto/cups?id=${id}&export=zip${turn ? '&turn=' + turn : ''}`)
          if (!response.ok || !response.headers.get('content-type')?.startsWith('application/zip'))
            throw Error(tr('分站导出失败', 'Stage export failed'))
          blob = await response.blob()
        } else {
          const cup = await api('cups?id=' + id)
          const turns = turn ? [turn] : Array.from({ length: cup.latest }, (_, i) => i + 1)
          const stages = await Promise.all(turns.map(n => api(`frame?id=${id}&turn=${n}`)))
          const data = JSON.stringify({ format: 'aiarena-moto-championship-v1', championship: cup, stages })
          if (b.dataset.export === 'copy') {
            await navigator.clipboard.writeText(data)
            b.textContent = tr('已复制', 'Copied')
            return
          }
          blob = new Blob([data], { type: 'application/json' })
        }
        const url = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.href = url
        link.download = `moto-championship-${id}${turn ? '-stage-' + turn : ''}.${zip ? 'zip' : 'json'}`
        link.click()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
      } catch (error) {
        fail(error)
      } finally {
        sending = false
        b.disabled = false
        if (!app.match.result || app.match.busy) refresh()
      }
      return
    }
    if (b.dataset.source != null) return menu.strategy(+b.dataset.source)
    if (!b.dataset.do) return
    const seat = b.dataset.rider
    let selection
    if (['retry', 'skip'].includes(b.dataset.do)) {
      selection = await (b.dataset.do === 'skip'
        ? confirmSkip(root, app.match)
        : confirmRetry(root, app.match, seat))
      if (!selection) return
    } else if (seat) {
      const who = rider(app.match, seat)
      if (
        !confirm(
          tr(
            `让 ${who} 根据试跑成绩修改策略？将新增 1 次模型请求并在原赛道免费复测。每个模型限改一次，失败保留初稿。`,
            `Let ${who} revise after the trial? One extra model request and a free retest. One revision per model. The draft is kept on failure.`,
          ),
        )
      )
        return
    }
    if (
      b.dataset.do === 'start' &&
      !confirm(tr('锁定全部策略并正式开赛？', 'Lock all strategies and start the championship?'))
    )
      return
    sending = true
    b.disabled = true
    try {
      const answer = await api('control', { action: 'cup_' + b.dataset.do, target: id, seat, ...selection })
      if (b.dataset.do === 'rematch') return location.assign('?cup=' + answer.cup)
      sending = false
      await refresh()
    } catch (error) {
      fail(error)
      b.disabled = false
    } finally {
      sending = false
      b.disabled = false
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refresh()
  })
  await refresh()
}
