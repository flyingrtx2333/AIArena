import { escHtml as esc } from '/shared/providers-modal.js'
import { replayLink } from '/shared/replay.js'
import { $, api, panels, rider, tr } from './panels.js'
import { paints } from './bike.js'

const tracks = tr(['赤岩峡谷', '风蚀山脊', '落日山口'], ['Red Canyon', 'Wind Ridge', 'Sunset Pass'])
const lengths = ['1,850', '2,110', '2,360']
const phases = {
  writing: tr('编写策略中', 'Writing strategies'),
  revising: tr('修改策略中', 'Revising'),
  pending: tr('排队中', 'Queued'),
  ready: tr('策略就绪', 'Ready'),
  local: tr('本地策略', 'Local'),
  failed: tr('编写失败', 'Failed'),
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
  tr(
    `${m.config.seats.length} 名车手 · ${m.config.max_turns} 站`,
    `${m.config.seats.length} riders · ${m.config.max_turns} stages`,
  )
function player(m, k) {
  return `<span class="mc-player"><b style="--paint:${paints[m.config.seats.indexOf(k)]}">${k}</b>${esc(rider(m, k))}</span>`
}
function progress(n, total, label) {
  return `<div class="mc-progress"><small>${label} <strong>${n} / ${total}</strong></small><progress value="${n}" max="${total}"></progress></div>`
}

function events({ cups, busy }) {
  return `<div class="mc-banner">
      <div class="mc-eyebrow">SIERRA RUN　/　CHAMPIONSHIP</div>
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
              ? `<small>${tr('总冠军', 'Winner')}</small>${player(c, c.winner)}`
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

function setup(app) {
  const block = $('new-modal')
  // The shared lineup picker and its validation use #new-modal as their root.
  // Mount the same fields inline, without modal focus trapping or a backdrop.
  block.className = 'mc-editor'
  block.removeAttribute('role')
  block.removeAttribute('aria-modal')
  const body = block.querySelector('.ar-modal-body')
  const foot = block.querySelector('.ar-modal-foot')
  body.className = ''
  foot.className = 'ar-modal-foot mc-submit'
  block.replaceChildren(body, foot)
  body.insertAdjacentHTML(
    'afterbegin',
    `<div class="options"><label>${tr('赛事名称', 'Event name')}
    <input id="cup-name" maxlength="60" placeholder="${tr('摩托锦标赛', 'Sierra Cup')}" autocomplete="off"></label></div>`,
  )
  $('choices').insertAdjacentHTML('beforebegin', `<h2>${tr('参赛车手', 'Riders')}</h2>`)
  $('stages').querySelector('option[value="1"]').remove()
  $('launch').textContent = tr('创建并编写策略', 'Create and prepare')
  $('mc-content').innerHTML = `<div class="mc-wrap mc-config">
    <div><h1 id="new-title">${newLabel}</h1><div id="mc-fields"></div></div>
    <aside><img src="/games/moto/championship.jpg" alt="">
      <h2>${tr('分站赛程', 'Stage schedule')}</h2><div id="mc-preview"></div>
      <button data-rules>${tr('比赛规则', 'Rules')}</button>
    </aside></div>`
  $('mc-fields').append(block)
  const preview = () => {
    $('mc-preview').innerHTML = schedule(+$('stages').value)
  }
  app.match = app.status.matches.find((m) => m.config.max_turns > 1) || app.status.matches[0]
  const menu = panels(app)
  menu.create(3)
  $('stages').addEventListener('change', preview)
  preview()
}

function schedule(n, c) {
  return Array.from({ length: n }, (_, i) => {
    const stage = i + 1
    const result = c?.scores[i]
    const win = result
      ?.filter((row) => row.place === 1 && row.time)
      .map((row) => esc(rider(c, row.seat)))
      .join(' · ')
    const name = `<b>${String(stage).padStart(2, '0')}</b><span>${tracks[i % 3]}<small>${lengths[i % 3]} m</small></span>`
    if (!result)
      return `<div class="mc-leg">${name}<small>${!c ? '' : c.latest === i && ['racing', 'pausing'].includes(c.phase) ? tr('比赛中', 'Racing') : tr('待发车', 'Upcoming')}</small></div>`
    return `<a class="mc-leg" href="${replayLink('moto', c.id)}&turn=${stage}">${name}
      <span>${win || tr('无人完赛', 'DNF')}<small>${tr('观看回放', 'Replay')} ▸</small></span></a>`
  }).join('')
}

function controls(c) {
  const disabled = c.busy && !running(c.phase)
  const button = (action, label, primary = true) =>
    `<button class="${primary ? 'mc-go' : ''}" data-do="${action}" ${disabled ? 'disabled' : ''}>${label}</button>`
  switch (c.phase) {
    case 'ready':
      return (
        (c.trial ? '' : button('trial', tr('本地试跑 · 0 Token', 'Trial · 0 tokens'), false)) +
        button('start', tr('正式开赛', 'Start championship'))
      )
    case 'failed':
      return button('retry', tr('重试未交卷模型', 'Retry missing strategies'))
    case 'racing':
      return button('pause', tr('本站后暂停', 'Pause after stage'), false)
    case 'paused':
      return button('resume', tr('继续比赛', 'Resume'))
    case 'finished':
      return (
        (c.busy ? '' : newCup) +
        `<a class="mc-go" href="${replayLink('moto', c.id)}&turn=1">▶ ${tr('从首站观看', 'Watch from start')}</a>`
      )
    default:
      return ''
  }
}

function submissions(c) {
  const row = (p, i) => {
    const shared = p.seat !== p.author
    const retry = p.error ? `<small class="mc-error">${esc(p.error)}</small>` : ''
    let note = ''
    if (shared) note = tr('复用', 'Same as') + ' ' + p.author
    else if (p.revision === 'adopted') note = tr('已修改 · 已复测', 'Revised · retested')
    else if (p.revision === 'kept') note = tr('保留初稿', 'Kept draft')
    const edit = p.can_revise
      ? `<button data-do="revise" data-rider="${p.seat}" ${c.busy ? 'disabled' : ''}>${tr('修改', 'Revise')}</button>`
      : ''
    return [
      player(c, p.seat) + retry,
      badge(p.phase) + (note ? `<small>${note}</small>` : ''),
      shared || !p.attempts ? '—' : p.seconds.toFixed(1) + ' s',
      shared ? '—' : p.attempts,
      shared || p.tokens == null ? '—' : p.tokens.toLocaleString(),
      ['ready', 'local'].includes(p.phase)
        ? `<button data-source="${i}">${tr('代码', 'Code')}</button> ${edit}`
        : '—',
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
  const report = `<h2>${tr('策略编写', 'Strategies')}</h2>${submissions(c)}`
  return `<div class="mc-wrap">
    <div class="mc-lead">
      <div><div class="mc-eyebrow">SIERRA RUN　/　#${c.id}</div>
        <h1>${title(c)}</h1><small>${stamp(c)}　·　${field(c)}　·　${tr('种子', 'Seed')} ${c.seed}</small></div>
      <div class="mc-actions"><button data-usage>${tr('AI 用量', 'AI usage')}</button>${controls(c)}</div>
    </div>
    <div class="mc-meter">${badge(c.phase)}
      ${preparation ? progress(ready, c.players.length, tr('车手就绪', 'Riders ready')) : progress(c.latest, c.config.max_turns, tr('分站', 'Stages'))}
    </div>
    ${c.error ? `<p class="mc-error" role="alert">${esc(c.error)}</p>` : ''}
    ${c.busy && !running(c.phase) && !c.result ? `<p>${tr('其他赛事正在进行', 'Another event is running')}</p>` : ''}
    <div class="mc-grid">
      <div>
        ${!c.latest ? report : `<h2>${tr('总积分榜', 'Standings')}</h2>${board(c, false)}${report}`}
        ${c.trial ? `<h2>${tr('本地试跑', 'Local trial')}<small>${tr('不计入总分', 'Unranked')}</small></h2>${board(c, true)}` : ''}
      </div>
      <aside><h2>${tr('分站赛程', 'Stage schedule')}</h2>${schedule(c.config.max_turns, c)}</aside>
    </div>
  </div>`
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
      setup(app)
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
    content.innerHTML = markup = html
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
    if (b.dataset.source != null) return menu.strategy(+b.dataset.source)
    if (!b.dataset.do) return
    const seat = b.dataset.rider
    if (seat) {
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
      await api('control', { action: 'cup_' + b.dataset.do, target: id, seat })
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
