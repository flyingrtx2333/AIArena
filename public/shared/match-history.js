import { confirmAction, showError } from './dialog.js'
import { english } from './locale.js'
import { replayLink } from './replay.js'
import { escHtml, modelLogoSvg, shortModelName } from './providers-modal.js'
import { fillHistoryCosts } from './history-costs.js'

const paths = {
  trophy: 'M7 3h10v6a5 5 0 0 1-10 0zM7 5H3v2a5 5 0 0 0 5 5M17 5h4v2a5 5 0 0 1-5 5M12 14v5m-4 2h8',
  search: 'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0M15 15l5 5',
  open: 'm6 9 6 6 6-6',
  play: 'M7 4v16l13-8z',
  local: 'M14 2 4 14h7l-1 8 10-12h-7z',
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

export function createMatchHistory({ game, colors, status, act }) {
  const modal = document.getElementById('matches-modal')
  const body = document.getElementById('matches-body')
  const close = modal.querySelector('.ar-modal-close')
  close.setAttribute('aria-label', '关闭历史对局')
  const blocks = game === 'tetris'
  const isMafia = game === 'mafia'
  const tycoon = game === 'tycoon'
  const junqi = game === 'junqi'
  const sanguo = game === 'sanguo'
  const tiandao = game === 'tiandao'
  const metrics = sanguo ? ['身份', '体力'] : tiandao ? ['境界', '灵石'] : junqi ? ['余子', '夺旗'] : tycoon ? ['地产', '租金收入'] : game === 'bubble' ? ['击倒', '破箱'] : blocks ? ['消行', '攻击'] : isMafia ? ['阵营', '状态'] : ['击杀', 'HP']
  let filter = 'all'
  let busy = false
  const label = (key) => (!key || key === 'local' ? '本地启发式' : status().models?.[key] || key.split('|').pop())

  body.innerHTML = `
    <div class="mh-toolbar">
      <div class="mh-tabs" role="group" aria-label="筛选对局">
        ${Object.entries({ all: '全部', done: '已完赛', live: '未完赛' })
          .map(([id, name]) => `<button data-filter="${id}">${name}<span></span></button>`)
          .join('')}
        <button data-filter="rank">${icon('trophy')}战绩榜</button>
      </div>
      <label class="mh-search">${icon('search')}<input type="search" placeholder="搜索模型、局号或种子" aria-label="搜索模型、局号或种子"></label>
    </div>
    <div class="mh-list"></div>`
  const list = body.querySelector('.mh-list')
  const search = body.querySelector('input')
  const tabs = body.querySelectorAll('[data-filter]')

  function model(key, nickname) {
    const text = label(key)
    return `${key === 'local' ? icon('local') : modelLogoSvg(text)}<span class="mh-name" title="${escHtml(text)}">${escHtml(nickname || shortModelName(text).trim())}</span>`
  }

  function rankTable(rows) {
    return (
      `<div class="mh-rank mh-heading"><span>模型</span><span>胜场</span><span>参赛</span><span>胜率</span></div>` +
      rows
        .map(({ key, wins, played, place }) => {
          const rate = Math.round((wins * 100) / played)
          return `<div class="mh-rank">
          <div class="mh-player"><span class="mh-place">${place}</span>${model(key)}</div>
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
    const locked = (isMafia || game === 'bubble' || tycoon || junqi || tiandao || sanguo) && (running || deciding)
    const resume = !spectator && !m.result && !playing && !locked
    const primary = resume ? 'resume' : canReplay ? 'replay' : ''
    const button = (action, text) =>
      `<button data-${action}="${m.id}" class="mh-${action}" aria-label="${text}对局 ${title}">${action === 'replay' ? icon('play') : ''}${text}</button>`
    const failed = m.usage?.failed || 0
    const missing = m.usage?.missing || 0
    const warning = failed ? `降级 ${failed} 次` : missing ? '用量不全' : ''
    const winners = new Set(String(m.winner || '').split(',').filter(Boolean))
    const players = seats
      .map((seat) => {
        const p = m.summary?.[seat]
        const winner = winners.has(seat)
        const stats = !p
          ? ['—', '—']
          : blocks
            ? [p.lines, p.garbage_sent]
            : isMafia
              ? [p.role_name || '未知', p.alive ? '存活' : '出局']
              : sanguo ? [escHtml(p.role), p.hp] : tiandao ? [escHtml(p.realm), p.stones] : junqi ? [p.count, p.flags] : tycoon ? [p.plots, p.income] : game === 'bubble' ? [p.kills, p.crates] : [p.kills, `${p.hp}/${p.max_hp}`]
        return `<div class="mh-stats ${winner ? 'mh-winner' : ''}">
        <div class="mh-player">
          ${m.names?.[seat] ? '' : `<span class="mh-seat" style="--seat:${colors[seat]}">${escHtml(seat)}</span>`}
          ${model(m.config.models[seat] || 'local', m.names?.[seat])}
          ${winner ? `<span class="mh-cup" role="img" aria-label="胜出" title="胜出">${icon('trophy')}</span>` : ''}
          ${p && !p.alive ? `<small class="mh-ko">淘汰于第 ${p.ko_turn || m.latest} 回合</small>` : ''}
        </div>
        <strong>${sanguo && p ? p.damage : p?.score ?? '—'}</strong>
        ${stats.map((v, i) => `<span class="mh-metric"><small>${metrics[i]}</small>${v}</span>`).join('')}
      </div>`
      })
      .join('')
    return `<article class="mh-match ${active ? 'is-current' : ''}" aria-label="对局 ${title}">
      <div class="mh-row">
        <div class="mh-key"><div><strong>${title}</strong>${active && !room ? '<span>当前</span>' : ''}</div><time>${timeLabel(m.created)}</time></div>
        <div class="mh-players">${players}</div>
        <div class="mh-turn">${progress}${sanguo ? '' : `<small> / ${max}</small>`}${!m.winner ? `<em>${escHtml(result)}</em>` : ''}</div>
        <div class="mh-tokens">
          <span>${room ? escHtml(result) : m.usage?.tokens ? m.usage.tokens.toLocaleString() : '—'}</span>
          ${room ? (m.start ? '<small>残局回放</small>' : '') : `<b class="mh-cost" data-match-cost="${m.id}" aria-label="预估费用"><i class="ar-skeleton" aria-hidden="true"></i></b>`}
          ${warning ? `<small>${warning}</small>` : ''}
        </div>
        <div class="mh-actions">
          ${primary ? button(primary, resume ? (m.latest ? '继续' : '开始') : '回放') : ''}
          <button class="mh-expand" title="详情与操作" aria-label="对局 ${title} 详情与操作" aria-controls="mh-detail-${m.id}" aria-expanded="false">${icon('open')}</button>
        </div>
      </div>
      <div class="mh-detail" id="mh-detail-${m.id}" hidden>
        <span>${escHtml(result)} · ${room ? (m.start ? `仅保留第 ${m.start + 1}–${m.latest} 步` : '仅参与者可见') : '种子 ' + m.seed}${missing ? ` · ${missing} 次未返回用量` : ''}</span>
        ${failed ? `<span class="mh-fallback" data-match="${m.id}"></span>` : ''}
        <div>${canReplay && resume ? button('replay', '回放') : ''}
          ${!room && !active && !spectator && !locked ? button('select', '查看') : ''}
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
    const q = search.value.trim().toLowerCase()
    const matches = (key) => label(key).toLowerCase().includes(q)
    const rows = rank
      ? standings(done.filter((m) => !m.roomSeats)).filter((r) => matches(r.key))
      : groups[filter].filter(
          (m) =>
            (m.roomSeats ? `真人局 ${Math.abs(m.id)}` : String(m.seed)).includes(q) ||
            `#${Math.abs(m.id)}`.includes(q) ||
            Object.values(m.config.models).some(matches) ||
            Object.values(m.names || {}).some(name => name.toLowerCase().includes(q)),
        )
    const header = `<div class="mh-heading mh-row">
      <span>对局</span><div class="mh-stats"><span>选手</span><span>${sanguo ? '伤害' : tiandao ? '修为' : tycoon ? '总资产' : junqi ? '战果' : '得分'}</span><span>${metrics[0]}</span><span>${metrics[1]}</span></div>
      <span>${isMafia ? '天数' : junqi || sanguo ? '步数' : '回合'}</span><span>${rows.some((m) => m.roomSeats) ? '结果 / 用量' : 'Token / 预估'}</span><span>操作</span></div>`
    list.innerHTML = !rows.length
      ? `<div class="mh-empty">${q ? '没有匹配的记录' : rank ? '暂无完赛记录' : '暂无对局'}</div>`
      : rank
        ? rankTable(rows)
        : header + rows.map(matchRow).join('')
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
  body.onclick = async (e) => {
    const btn = e.target.closest('button')
    if (!btn || busy) return
    if (btn.dataset.filter) {
      if ((filter === 'rank') !== (btn.dataset.filter === 'rank')) search.value = ''
      filter = btn.dataset.filter
      render()
      list.scrollTop = 0
      return
    }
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
      else close.click()
    } catch (err) {
      await showError(err.message)
    } finally {
      busy = false
      btn.disabled = false
      btn.removeAttribute('aria-busy')
    }
  }
  modal.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      close.click()
    }
  })
  close.addEventListener('click', () => document.getElementById('btn-matches').focus())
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
