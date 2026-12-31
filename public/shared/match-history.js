import { tokenHTML } from './token-format.js'
import { bindGameDialogs, confirmAction, showError } from './dialog.js'
import { avatars, avatarStyle, customAvatarUrl } from './avatars.js'
import { english, t } from './locale.js'
import { replayLink } from './replay.js'
import { roomPlayers } from './room-players.js'
import { escHtml, modelLogoSvg, shortModelName } from './providers-modal.js'
import { fillHistoryCosts } from './history-costs.js'
import { characters, modelSearchTerms } from './model-names.js'

const normalize = text => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

const paths = {
  trophy: 'M7 3h10v6a5 5 0 0 1-10 0zM7 5H3v2a5 5 0 0 0 5 5M17 5h4v2a5 5 0 0 1-5 5M12 14v5m-4 2h8',
  search: 'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0M15 15l5 5',
  open: 'm6 9 6 6 6-6',
  play: 'M7 4v16l13-8z',
  local: 'M14 2 4 14h7l-1 8 10-12h-7z',
  person: 'M20 21a8 8 0 0 0-16 0M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8',
}

function icon(type) {
  return `<svg class="mh-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[type]}"/></svg>`
}

function timeLabel(seconds) {
  if (!seconds) return '—'
  const d = new Date(seconds * 1000)
  const today = new Date()
  const yesterday = new Date()
  yesterday.setDate(today.getDate() - 1)
  const pad = (n) => String(n).padStart(2, '0')
  const day =
    d.toDateString() === today.toDateString()
      ? '今天'
      : d.toDateString() === yesterday.toDateString()
        ? '昨天'
        : `${pad(d.getMonth() + 1)}/${pad(d.getDate())}`
  return `${day} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function standings(matches) {
  const tally = new Map()
  for (const m of matches) {
    const models = m.config.models
    const winners = new Set(String(m.winner || '').split(',').filter(Boolean))
    for (const key of new Set(Object.values(models))) {
      const row = tally.get(key) || { key, wins: 0, played: 0 }
      row.played++
      if ([...winners].some((s) => models[s] === key)) row.wins++
      tally.set(key, row)
    }
  }
  return [...tally.values()]
    .sort((a, b) => b.wins - a.wins || a.played - b.played)
    .map((row, i) => ({ ...row, place: i + 1 }))
}

function seriesLabel(m) {
  const { demo, rounds, evolve } = m.config
  if (demo) return english ? 'Local demo' : '本地演示'
  if (rounds === 1) return t('编程赛')
  if (english) return `${rounds} rounds · ${evolve ? 'Revised code' : 'Fixed code'}`
  return `${rounds} 轮锦标赛 · ${evolve ? '逐轮改写' : '固定策略'}`
}

export function createMatchHistory({ game, colors, status, act }) {
  bindGameDialogs()
  const modal = document.getElementById('matches-modal')
  const head = modal.querySelector('.ar-modal-head')
  const body = document.getElementById('matches-body')
  const close = modal.querySelector('.ar-modal-close')
  close.setAttribute('aria-label', '关闭历史对局')
  const windbell = game === 'windbell'
  const strategy = game === 'hideseek' || game === 'island'
  const blocks = game === 'tetris'
  const isMafia = game === 'mafia'
  const mystery = game === 'mystery'
  const tycoon = game === 'tycoon'
  const junqi = game === 'junqi'
  const metrics = junqi ? ['余子', '夺旗'] : tycoon ? ['地产', '租金收入'] : game === 'bubble' ? ['击倒', '破箱'] : blocks ? ['消行', '攻击'] : isMafia ? ['阵营', '状态'] : ['击杀', 'HP']
  const scoreLabel = tycoon ? '总资产' : junqi ? '战果' : '得分'
  const unit = isMafia ? '天' : mystery ? '阶段' : junqi ? '步' : '回合'
  let filter = 'all'
  let busy = false
  const label = (key) => (!key || key === 'local' ? '本地启发式' : characters[key]?.publicName || status().models?.[key] || key.split('|').pop())

  head.querySelectorAll('.mh-tabs, .mh-search').forEach((node) => node.remove())
  const bar = document.createElement('div')
  bar.className = 'mh-tabs'
  bar.setAttribute('role', 'group')
  bar.setAttribute('aria-label', '筛选对局')
  bar.innerHTML =
    Object.entries({ all: '全部', done: '已完赛', live: '未完赛' })
      .map(([id, name]) => `<button data-filter="${id}">${name}<span></span></button>`)
      .join('') + `<button data-filter="rank">${icon('trophy')}战绩榜</button>`
  if (windbell) bar.querySelector('[data-filter=rank]').remove()
  const searchBox = document.createElement('label')
  searchBox.className = 'mh-search'
  searchBox.innerHTML = `${icon('search')}<input type="search" placeholder="搜索模型、局号或种子" aria-label="搜索模型、局号或种子">`
  close.before(bar, searchBox)
  body.innerHTML = '<div class="mh-list"></div>'
  const list = body.querySelector('.mh-list')
  list.addEventListener('error', (e) => {
    const img = e.target
    if (!img.matches?.('img.mh-avatar') || !img.dataset.fallback) return
    const next = img.dataset.fallback
    delete img.dataset.fallback
    img.src = next
  }, true)
  const search = searchBox.querySelector('input')
  const tabs = bar.querySelectorAll('[data-filter]')

  function model(key, nickname, person = null, isHuman = false) {
    const text = label(key)
    const short = shortModelName(text).trim()
    let glyph
    if (isHuman || key === 'human' || key === '真人') {
      if (person) {
        const photo = customAvatarUrl(person.avatar)
        const fallback = avatars.includes(person.avatar) ? person.avatar : person.art || avatars[0]
        glyph = photo
          ? `<img class="mh-avatar" src="${photo}" alt="" data-fallback="/shared/actors/faces/${fallback}.webp">`
          : `<i class="mh-avatar" aria-hidden="true" style="${avatarStyle(fallback)}"></i>`
      } else {
        glyph = icon('person')
      }
    } else if (characters[key]?.publicName) {
      glyph = `<i class="mh-avatar" aria-hidden="true" style="${avatarStyle(key)}"></i>`
    } else {
      glyph = key === 'local' ? icon('local') : modelLogoSvg(text)
    }
    const sub = nickname && !isHuman && key && !characters[key]?.publicName && key !== 'local' && short && short.toLowerCase() !== nickname.toLowerCase()
      ? `<span class="mh-sub">${escHtml(short)}</span>`
      : ''
    return `${glyph}<span class="mh-name" title="${escHtml(isHuman ? nickname || '真人' : text)}">${escHtml(nickname || short)}</span>${sub}`
  }

  function rankTable(rows) {
    return (
      `<div class="mh-rank mh-heading"><span>模型</span><span>胜场</span><span>参赛</span><span>胜率</span></div>` +
      rows
        .map(({ key, wins, played, place }) => {
          const rate = Math.round((wins * 100) / played)
          return `<div class="mh-rank">
          <div class="mh-player"><span class="mh-place${place <= 3 ? ' is-top-' + place : ''}">${place}</span>${model(key)}</div>
          <strong>${wins}</strong><span>${played}</span>
          <div class="mh-rate"><meter min="0" max="100" value="${rate}" aria-label="胜率"></meter>${rate}%</div>
        </div>`
        })
        .join('')
    )
  }

  function matchRow(m) {
    const room = !!m.roomSeats
    const title = room ? '真人局 ' + Math.abs(m.id) : '#' + m.id
    const { id, spectator, running, busy: deciding } = status()
    const active = m.id === id
    const playing = active && (running || deciding)
    const seats = m.config.seats || Object.keys(m.config.models)
    const max = isMafia ? m.config.max_days || 8 : m.config.max_turns || (blocks ? 120 : 80)
    const progress = isMafia ? Math.min(m.day, max) : m.latest
    const result = m.result || (playing ? '进行中' : m.latest ? '已暂停' : '未开始')
    const canReplay = m.latest > 0
    const locked = (strategy || windbell || isMafia || mystery || game === 'bubble' || tycoon || junqi) && (running || deciding)
    const resume = !spectator && !m.result && !playing && !locked
    const primary = resume ? (windbell ? 'select' : 'resume') : canReplay ? 'replay' : ''
    const button = (action, text) =>
      `<button data-${action}="${m.id}" class="mh-${action}" aria-label="${text}对局 ${title}">${action === 'replay' ? icon('play') : ''}${text}</button>`
    const failed = m.usage?.failed || 0
    const missing = m.usage?.missing || 0
    const warning = failed ? `${strategy || windbell ? '失败' : '降级'} ${failed} 次` : missing ? '用量不全' : ''
    const winners = new Set(String(m.winner || '').split(',').filter(Boolean))
    const people = m.roomSeats ? roomPlayers(m.roomSeats) : null
    const outcomeTone = !m.result
      ? 'is-live'
      : isMafia && m.winner
        ? m.winner_team === 'wolf' ? 'is-wolf' : m.winner_team === 'good' ? 'is-good' : ''
        : ''
    const players = seats
      .map((seat) => {
        const p = m.summary?.[seat]
        const winner = winners.has(seat)
        const modelKey = m.config.models[seat] || 'local'
        const person = people?.[seat] || null
        const isHuman = !!person?.human || modelKey === 'human' || modelKey === '真人'
        const stats = !p
          ? ['—', '—']
          : blocks
            ? [p.lines, p.garbage_sent]
            : isMafia
              ? [p.role_name || '未知', p.alive ? '存活' : '出局']
              : junqi ? [p.count, p.flags] : tycoon ? [p.plots, p.income] : game === 'bubble' ? [p.kills, p.crates] : [p.kills, `${p.hp}/${p.max_hp}`]
        const out = !strategy && p && !p.alive
        const ko = out
          ? isMafia
            ? `<small class="mh-ko">${p.death_cause ? escHtml(p.death_cause) + ' · ' : ''}第 ${p.ko_turn || m.latest} 阶段出局</small>`
            : `<small class="mh-ko">淘汰于第 ${p.ko_turn || m.latest} 回合</small>`
          : ''
        const figs = strategy
          ? `<span class="mh-metric mh-primary" title="${escHtml(p?.stat || '')}"><small>${t('积分')}</small><strong>${p?.points ?? 0}</strong></span>`
          : windbell && p
          ? `<span class="mh-role">${escHtml(p.place)} · 发言 ${p.spoken} 次</span>`
          : mystery && p
          ? `<span class="mh-role">${escHtml(p.name)} · ${escHtml(p.job)}</span>`
          : isMafia
          ? p
            ? `<span class="mh-role ${p.role ? 'is-' + escHtml(p.role) : ''}">${escHtml(p.role_name || '未知')}</span><span class="mh-state ${p.alive ? 'is-alive' : 'is-out'}">${p.alive ? '存活' : '出局'}</span>`
            : `<span class="mh-state">—</span>`
          : `<span class="mh-metric mh-primary"><small>${scoreLabel}</small><strong>${p?.score ?? '—'}</strong></span>${stats.map((v, i) => `<span class="mh-metric"><small>${metrics[i]}</small><b>${v}</b></span>`).join('')}`
        return `<div class="mh-stats ${winner ? 'mh-winner' : ''} ${out ? 'is-dead' : ''}">
        <div class="mh-player">
          ${m.names?.[seat] ? '' : `<span class="mh-seat" style="--seat:${colors[seat]}">${escHtml(seat)}</span>`}
          ${model(modelKey, m.names?.[seat], person, isHuman)}
          ${winner ? `<span class="mh-cup" role="img" aria-label="胜出" title="胜出">${icon('trophy')}</span>` : ''}
          ${ko}
        </div>
        <div class="mh-figs">${figs}</div>
      </div>`
      })
      .join('')
    return `<article class="mh-match ${active ? 'is-current' : ''}" aria-label="对局 ${title}">
      <div class="mh-top">
        <div class="mh-meta">
          <strong class="mh-id">${title}</strong>
          ${game === 'tank' ? `<span>${t(m.config.decision_mode === 'program' ? '编程赛' : '实时决策赛')}${m.config.team_mode ? ' · 4v4' : seats.length === 8 ? ' · ' + t('八人混战') : ''}</span>` : ''}
          ${windbell ? `<span>${m.config.scene==='campus'?'清水河校园':'风铃海港'} · ${seats.length} 人</span>` : ''}
          ${mystery ? `<span>${escHtml(m.title)}</span>` : ''}
          ${active && !room ? '<span class="mh-badge is-current">当前</span>' : ''}
          ${room ? '<span class="mh-badge is-room">真人</span>' : ''}
          <time>${timeLabel(m.created)}</time>
          ${strategy
            ? `<span class="mh-progress">${seriesLabel(m)}</span>`
            : `<span class="mh-progress">${progress}<small> / ${max}</small> ${unit}</span>`}
          ${result ? `<span class="mh-outcome ${outcomeTone}" title="${escHtml(result)}">${escHtml(result)}</span>` : ''}
        </div>
        <div class="mh-side">
          <div class="mh-usage">
            ${room
              ? (m.start ? '<span class="mh-warn">残局回放</span>' : '')
              : `${m.usage?.tokens != null ? `<span class="mh-tok">${tokenHTML(m.usage.tokens)} Token</span>` : ''}
                 <b class="mh-cost" data-match-cost="${m.id}" aria-label="预估费用"><i class="ar-skeleton" aria-hidden="true"></i></b>
                 ${warning ? `<span class="mh-warn">${warning}</span>` : ''}`}
          </div>
          <div class="mh-actions">
            ${primary ? button(primary, resume ? (windbell ? '进入' : m.latest ? '继续' : '开始') : '回放') : ''}
            <button class="mh-expand" title="详情与操作" aria-label="对局 ${title} 详情与操作" aria-controls="mh-detail-${m.id}" aria-expanded="false">${icon('open')}</button>
          </div>
        </div>
      </div>
      <div class="mh-players ${isMafia ? 'is-mafia' : ''}" data-count="${seats.length}">${players}</div>
      <div class="mh-detail" id="mh-detail-${m.id}" hidden>
        <span>${escHtml(result)} · ${room ? (m.start ? `仅保留第 ${m.start + 1}–${m.latest} 步` : '仅参与者可见') : '种子 ' + m.seed}${missing ? ` · ${missing} 次未返回用量` : ''}</span>
        ${failed && !windbell && !strategy ? `<span class="mh-fallback" data-match="${m.id}"></span>` : ''}
        <div>${canReplay && resume ? button('replay', '回放') : ''}
          ${!room && !active && !spectator && !locked && primary !== 'select' ? button('select', '查看') : ''}
          ${!room && !spectator && !playing && !locked ? button('del', '删除') : ''}</div>
      </div>
    </article>`
  }

  function render() {
    const all = status().matches || []
    const done = all.filter((m) => m.result)
    const groups = { all, done, live: all.filter((m) => !m.result) }
    const rank = filter === 'rank'
    for (const tab of tabs) {
      const key = tab.dataset.filter
      tab.setAttribute('aria-pressed', String(filter === key))
      if (key !== 'rank') tab.querySelector('span').textContent = groups[key].length
    }
    search.placeholder = rank ? '搜索模型' : '搜索模型、局号或种子'
    search.setAttribute('aria-label', search.placeholder)
    const q = search.value.trim().normalize('NFKC').toLowerCase()
    const byId = /^#\d+$/.test(q)
    const term = normalize(q)
    const hits = new Map()
    const matches = key => {
      if (!hits.has(key)) {
        const hit = label(key).toLowerCase().includes(q) ||
          (term && modelSearchTerms(key).some(word => normalize(word).includes(term)))
        hits.set(key, hit)
      }
      return hits.get(key)
    }
    const rows = rank
      ? standings(done.filter((m) => !m.roomSeats && !(strategy && m.config.demo))).filter((r) => matches(r.key))
      : groups[filter].filter(m => {
          if (byId) return `#${Math.abs(m.id)}` === q
          return (m.roomSeats ? `真人局 ${Math.abs(m.id)}` : String(m.seed)).includes(q) ||
            (mystery && m.title?.includes(q)) ||
            (windbell && Object.keys(m.config.models).some(s => s.includes(q))) ||
            Object.values(m.config.models).some(matches) ||
            Object.values(m.names || {}).some(name => name.toLowerCase().includes(q))
        })
    list.innerHTML = !rows.length
      ? `<div class="mh-empty">${q ? '没有匹配的记录' : rank ? '暂无完赛记录' : '暂无对局'}</div>`
      : rank
        ? rankTable(rows)
        : rows.map(matchRow).join('')
    if (!rank) fillHistoryCosts(list, game, rows.filter((m) => !m.roomSeats))
  }

  // Fetch individual failures only on expansion. Keep match list loading independent of replay size.
  async function explainFallback(node) {
    if (!node || node.textContent) return
    node.innerHTML = '<i class="ar-spinner" aria-hidden="true"></i>读取降级记录…'
    try {
      const res = await fetch(`/api/games/${game}/calls?id=${node.dataset.match}&after=0`, { signal: AbortSignal.timeout(20000) })
      if (!res.ok) throw new Error()
      const { rows } = await res.json()
      const seats = new Map()
      for (const row of rows) {
        const count = seats.get(row.seat) || { failed: 0, total: 0 }
        count.total++
        if (row.failed) count.failed++
        seats.set(row.seat, count)
      }
      const names = status().matches.find(m => String(m.id) === node.dataset.match)?.names
      node.textContent = [...seats]
        .filter(([, v]) => v.failed)
        .map(([seat, v]) => `${names?.[seat] || seat + ' 席'} ${v.failed === v.total ? '全部 ' : ''}${v.failed} 回合由本地接管`)
        .join(' · ')
    } catch {
      node.textContent = '无法读取降级记录'
    }
  }

  search.oninput = () => {
    render()
    list.scrollTop = 0
  }
  bar.onclick = (e) => {
    const btn = e.target.closest('button[data-filter]')
    if (!btn || busy) return
    if ((filter === 'rank') !== (btn.dataset.filter === 'rank')) search.value = ''
    filter = btn.dataset.filter
    render()
    list.scrollTop = 0
  }
  body.onclick = async (e) => {
    const btn = e.target.closest('button')
    if (!btn || busy) return
    if (btn.classList.contains('mh-expand')) {
      const detail = document.getElementById(btn.getAttribute('aria-controls'))
      detail.hidden = !detail.hidden
      btn.setAttribute('aria-expanded', String(!detail.hidden))
      btn.closest('article').classList.toggle('is-open', !detail.hidden)
      if (!detail.hidden) {
        explainFallback(detail.querySelector('.mh-fallback'))
        detail.scrollIntoView({ block: 'nearest' })
      }
      return
    }
    const key = ['del', 'select', 'replay', 'resume'].find((k) => btn.dataset[k])
    if (!key) return
    const target = Number(btn.dataset[key])
    if (key === 'replay') {
      location.href = replayLink(game, target)
      return
    }
    if (key === 'del' && !await confirmAction({
      title: english ? `Delete match #${target}?` : `删除对局 #${target}？`,
      message: '本局的回放与思考记录也将永久删除。', action: '删除对局',
    })) return
    busy = true
    btn.disabled = true
    btn.setAttribute('aria-busy', 'true')
    try {
      await act(key === 'del' ? 'delete' : key, target)
      if (key === 'del') render()
      else hide()
    } catch (err) {
      await showError(err.message)
    } finally {
      busy = false
      btn.disabled = false
      btn.removeAttribute('aria-busy')
    }
  }
  function hide() {
    modal.hidden = true
  }
  modal.addEventListener('click', (e) => {
    if (e.target === modal) hide()
  })
  close.addEventListener('click', hide)
  return () => {
    modal.classList.toggle('mh-short', (status().matches || []).length < 3)
    search.value = ''
    filter = 'all'
    render()
    modal.hidden = false
    list.scrollTop = 0
    close.focus({ preventScroll: true })
  }
}
