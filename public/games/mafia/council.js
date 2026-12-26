import { escHtml as esc, modelLogoSvg, shortModelName } from '/shared/providers-modal.js'
import { logo as playerLogo } from '/shared/room-players.js'
import { createAnimatedSeats } from '/shared/animated-seats.js'
import { portraitFor } from '/shared/portraits.js'
import { councilCue, tablePosition } from '/shared/seat-cues.js'
import { icon } from './icons.js'
import { createSeatLens } from './seat-lens.js'
import { caption, stagePhase, voteTotal } from './actions.js'
import { lineup, winReason, winRules } from './lobby.js'

const el = id => document.getElementById(id)
const table = el('table-seats'), list = el('feed-list'), detail = el('live-callout')
const animate = createAnimatedSeats(table)
export const colors = { A:'#9ccfff', B:'#ff9689', C:'#cdb0ff', D:'#79e0b9', E:'#f4c16c', F:'#a6acf9', G:'#fdb6d6', H:'#83dfeb',
  I:'#ffba79', J:'#bbde82', K:'#d798ff', L:'#e6d493' }
const keys = Object.keys(colors)
const labels = { night:'黑夜行动', signup:'上警报名', dawn:'公布昨夜结果', day_speech:'白天发言', day_vote:'放逐投票', done:'终局' }
const change = (node, html) => { if (node.innerHTML !== html) node.innerHTML = html }
const marker = seat => `<i class="seat-dot" style="--ink:${colors[seat]}" aria-hidden="true"></i>`
let layout, pane = 'log', secrets = true, lastLog, lastMatch, guesses = new Set()
function seatName(v, seat) {
  return v.match.names[seat]
}
function identity(v, seat) {
  if (v.people) return playerLogo(v.people[seat]) + esc(seatName(v,seat))
  const key = v.match.config.models[seat]
  const logo = key === 'local' ? '' : modelLogoSvg(shortModelName(key.split('|').pop()))
  return logo + esc(seatName(v,seat))
}
function role(v, seat) {
  const p = v.state.players[seat]
  if (v.people) return p.role_name || '未知'
  return v.reveal || !p.alive || p.revealed ? p.role_name : '未知'
}
const wolfCount = state => state.seats.filter(s => state.players[s].team === 'wolf').length
function pos(index, n) {
  const { x, y, side } = tablePosition(index, n)
  if (n === 12) return { x:50+x*41, y:50+y*37.2, side }
  const dy = n === 8 ? (Math.abs(y) < .5 ? y * 44 : y * 34) : y * 33
  return { x:50 + x * (n === 8 ? 39 : 40), y:50 + dy, side }
}
function tally(votes,sheriff) {
  const count = {}
  for (const [from, to] of Object.entries(votes || {})) {
    (count[to] ??= []).push(from)
  }
  return Object.entries(count).sort((a,b) => voteTotal(b[1],sheriff) - voteTotal(a[1],sheriff))
}
function ballotCard(v,{day,votes,sheriff,election,revote}) {
  const title = (election ? '警长' : '放逐') + (revote ? '复投' : '投票')
  return `<section class="ballot"><b>第 ${day} 天 · ${title}</b>${tally(votes,sheriff).map(([target, from]) =>
    `<div><strong>${target === 'abstain' ? '弃票' : esc(seatName(v,target))}</strong><span>${from.map(s => `<i style="color:${colors[s]}">${esc(seatName(v,s))}${s===sheriff ? ' ×1.5':''}</i>`).join('')}</span>${voteTotal(from,sheriff)} 票</div>`).join('')}</section>`
}
function trace(v, positions) {
  const from = v.speech?.seat
  const links = from ? [[from, v.speech.suspect]] : Object.entries(v.state.last_votes || {})
  const result = links.map(([a,b]) => {
    if (!positions[b] || !positions[a]) return ''
    const { x, y } = positions[a], { x:tx, y:ty } = positions[b]
    const mx = (x + tx) * 5, my = (y + ty) * 5
    const dx = mx - 500, dy = my - 500
    const d = Math.hypot(dx,dy)
    const bend = d > 20 ? Math.max(1, (520 - d) / d) : 0
    const cx = bend ? 500 + dx * bend : mx + (ty-y)*6
    const cy = bend ? 500 + dy * bend : my + (x-tx)*6
    return `<path stroke="${from ? '#ffb685' : colors[a]}" d="M${x*10} ${y*10} Q${cx} ${cy} ${tx*10} ${ty*10}"/>`
  }).join('')
  if (el('links').dataset.lines !== result) {
    el('links').dataset.lines = result
    el('links').innerHTML = result
  }
}

function stage(v) {
  const { state:t, speech, data, match, reveal, action } = v
  const { seats, players, pk = [], day } = t
  const alive = seats.filter(s => players[s].alive)
  const wolf = alive.filter(s => players[s].team === 'wolf').length
  const villagers = alive.filter(s => players[s].role === 'villager').length
  const rule = winRules[t.win_rule] || winRules.parity
  const phase = stagePhase(t, speech, action)
  const shownDay = action?.kind === 'dusk' && action.hit ? action.day : day
  const label = phase === 'night' ? labels.night : t.election
    ? (phase === 'day_vote' ? (pk.length ? '警长复投' : '警长投票') : (pk.length ? '警长加赛' : '竞选发言'))
    : pk.length ? (phase === 'day_vote' ? '加赛复投' : '平票辩护') : labels[phase]
  const symbol = t.election ? 'crown' : ({ night:'moon',signup:'crown',dawn:'sun',day_speech:'sun',day_vote:'dagger',done:'crown' })[phase]
  el('council-stage').dataset.phase = phase
  const board = el('council-table'), title = el('action-caption')
  title.hidden = !action
  if (action) {
    board.dataset.action = action.kind
    board.dataset.hit = String(action.hit)
    const [name,note] = caption(action,match.names)
    title.firstElementChild.textContent = name
    title.lastElementChild.textContent = note
    title.lastElementChild.title = note
  } else {
    delete board.dataset.action
    delete board.dataset.hit
  }
  const isNight = phase === 'night' || t.finish_phase === 'night'
  el('phase-pill').innerHTML = icon(symbol) + '第 ' + shownDay + (isNight ? ' 夜' : ' 天') + ' ‧ ' + label
  el('core-stats').innerHTML = '<span>'+rule.name+' ·</span>' + icon('people') + alive.length + ' / ' + seats.length
  el('core-stats').title = rule.goal
  change(el('crest'), icon(speech ? 'speech' : symbol))
  el('core-day').textContent = phase === 'done' ? 'FINALE' : (phase === 'night' ? 'NIGHT ' : 'DAY ') + String(shownDay).padStart(2,'0')
  el('core-phase').textContent = t.result || (speech ? seatName(v,speech.seat) + '发言' : label)
  el('core-potions').textContent = winReason(t) || (speech?.suspect ? '怀疑 ' + seatName(v,speech.suspect)
    : t.election ? t.election.length + ' 人上警 · ' + (alive.length-t.election.length) + ' 人投票'
    : pk.length ? pk.map(s => seatName(v,s)).join(' · ') + ' 平票'
    : reveal && t.win_rule === 'edge' ? `${wolf} 狼 · ${alive.length-wolf-villagers} 神 · ${villagers} 民`
    : reveal ? '狼人 ' + wolf + '   /   好人 ' + (alive.length-wolf)
    : '身份隐藏')

  const playersKey = JSON.stringify(v.people || match.config.models)
  const portrait = (s,i) => v.people?.[s].art || portraitFor(match.config.models[s],seatName(v,s),i)
  const positions = Object.fromEntries(seats.map((s,i) => [s,pos(i,seats.length)]))
  if (layout !== playersKey) {
    layout = playersKey
    table.dataset.size = seats.length
    table.innerHTML = seats.map((s,i) => {
      const { x,y } = positions[s]
      const key = match.config.models[s]
      const name = seatName(v,s)
      const art = portrait(s,i)
      return `<button class="seat-node" data-seat="${s}" style="--x:${x}%;--y:${y}%;--ink:${colors[s]}" aria-label="${esc(name)} · ${esc(key === 'local' ? '本地模拟' : key)}">
        <span class="seat-art">${art ? '<canvas width="240" height="325" aria-hidden="true"></canvas>' : modelLogoSvg(key)}</span>
        <span class="stamp"></span><span class="badge" title="警长 · 放逐票计 1.5 票" hidden>${icon('crown')}</span>
        <span class="seat-model">${identity(v,s)}</span>
        <span class="role-badge"></span></button>`
    }).join('')
  }
  const canvas = detail.querySelector('canvas')
  detail.hidden = !speech || pane !== 'log'
  if (speech) {
    detail.style.setProperty('--ink',colors[speech.seat])
    detail.querySelector('b').textContent = seatName(v,speech.seat) + (speech.suspect ? '   →   ' + seatName(v,speech.suspect) : '')
    const p = detail.querySelector('p')
    if (p.textContent !== speech.text) { p.textContent = speech.text; p.scrollTop = 0 }
    canvas.hidden = true
  }
  trace(v, positions)
  const casting = s => action?.sources.includes(s) && action.kind !== 'vote'
  const struck = s => action?.hit && action.targets.includes(s)
  const actors = seats.map((s,i) => {
    const p = players[s], node = table.children[i], voting = t.last_votes?.[s]
    const talking = speech?.seat === s, accused = speech?.suspect === s
    const thinking = reveal && v.live && data.acting?.includes(s)
    const win = t.winner_team && t.winner_team === p.team
    const guess = !v.people && !reveal && guesses.has(s)
    const tag = node.querySelector('.role-badge')
    node.className = ['seat-node',talking && 'speaking',accused && 'accused',!p.alive && 'dead',win && 'winner',
      !speech && !action && positions[voting] && !thinking && !t.election?.includes(s) && 'voted',
      casting(s) && 'casting',struck(s) && 'struck'].filter(Boolean).join(' ')
    node.querySelector('.badge').hidden = t.sheriff !== s
    tag.textContent = p.revealed && p.alive ? '愚者 · 无票' : role(v,s)
    tag.className = 'role-badge ' + (reveal || !p.alive || p.revealed ? p.role : 'fog')
    if (v.people) {
      const person = v.people[s]
      node.classList.toggle('mine',s===v.me)
      node.disabled = v.lobby && (!v.owner || person.human)
      node.setAttribute('aria-label',person.name+' · '+person.position)
      if (v.lobby) tag.textContent = s===v.me ? '我' : person.reserved ? person.position : person.host ? '房主' : person.human ? person.ready ? '已准备' : '未准备' : person.position
      else if (p.role) tag.className = 'role-badge '+p.role
    }
    node.querySelector('.stamp').textContent = !p.alive ? p.death_cause : talking ? '发言中' : accused ? '被怀疑' : thinking ? '思考中'
      : t.election?.includes(s) ? '上警' : voting ? voting === 'abstain' ? '弃票' : '投 ' + seatName(v,voting) : guess ? '猜狼' : win ? '胜' : ''
    const name = portrait(s,i)
    if (talking && name) canvas.hidden = false
    return { seat:s, name, id:match.id, side:positions[s].side, thinking, panel:node.querySelector('canvas'), closeup:talking ? canvas : null }
  })
  const event = JSON.stringify([match.id,t.day,speech || t.turn,action?.kind,action?.hit])
  animate(actors,event,(s,now) => {
    const cue = councilCue(t,s,now,speech,v.duration)
    if (!action) return cue
    const harm = !['heal','seer'].includes(action.kind)
    const effect = struck(s) ? harm ? 'hit' : action.kind === 'heal' ? 'block' : 'lock'
      : casting(s) && !action.hit ? 'attack' : ''
    const toward = positions[casting(s) ? action.targets[0] : action.sources[0]]
    if (toward && (casting(s) || struck(s))) {
      const {x,y,side} = positions[s]
      cue.sight = [(toward.x-x) / (side ? -92 : 92), (toward.y-y) / 97]
    }
    return {...cue, start:effect ? now : null, effect, danger:struck(s) && harm, power:.95}
  })
  return positions
}
function decision(v, row, p) {
  if (!row) return '等待行动'
  let r
  try { r = JSON.parse(row.response) } catch { return '本阶段已行动' }
  if (r.speech) return r.speech
  if (typeof r.run === 'boolean') return r.run ? '上警' : '留在警下'
  if (r.action === 'badge') return r.target ? '移交警徽给 ' + seatName(v,r.target) : '撕毁警徽'
  if (r.action === 'save' && r.target === p.seat) return '首夜双药自救'
  if (p.role === 'hunter' && !r.target) return ['放弃开枪',r.note].filter(Boolean).join(' · ')
  const action = r.action === 'save' ? '使用解药' : r.action === 'pass' ? '保留药水' : r.action === 'poison' ? '使用毒药'
    : r.target === 'abstain' ? '弃票' : r.reason ? '投票给' : ({seer:'查验',wolf:'袭击',hunter:'开枪带走'})[p.role] || '选择'
  return [action + (keys.includes(r.target) ? ' ' + seatName(v,r.target) : ''),r.reason || r.note].filter(Boolean).join(' · ')
}
function records(v,s) {
  if (!v.reveal || v.data.spectator) return []
  return v.calls.filter(r => r.seat === s && (r.turn < v.turn || (r.turn === v.turn && v.line == null))).reverse()
}

function feed(v) {
  const t = v.state
  let line = 0
  const rows = t.log.filter(row => {
    if (row.secret && (!v.reveal || !secrets)) return false
    if (row.type === 'speech' && row.turn === v.turn && v.line != null) return line++ <= v.line
    return true
  })
  if (v.live) for (const sp of v.data.live_speeches || []) {
    rows.push({ ...sp, type:'speech', day:t.day, target:sp.suspect })
  }
  if (pane === 'seats') {
    const potions = t.witch_potions
    const pot = v.reveal ? `<div class="event">解药 ${potions.heal ? '可用' : '已用'}　·　毒药 ${potions.poison ? '可用' : '已用'}</div>` : ''
    return pot + t.seats.map(s => {
      const p = t.players[s]
      const action = records(v,s)[0]
      const note = !p.alive ? p.death_cause : v.reveal && v.live && v.data.acting?.includes(s) ? '正在决策…'
        : action ? (action.failed ? '本地接管 · ' : '') + decision(v,action,p) : v.reveal ? '存活' : guesses.has(s) ? '猜测为狼人' : '未标记'
      return `<button class="entry persona" data-seat="${s}">${marker(s)}<span><strong>${identity(v,s)} · ${role(v,s)}</strong><span>${esc(note)}</span></span>${icon('next')}</button>`
    }).join('')
  }
  const ballots = new Map(), seen = new Set()
  for (const r of rows.filter(r => ['vote','election_vote'].includes(r.type))) {
    if (!ballots.has(r.turn)) {
      const key = r.day + r.type
      ballots.set(r.turn,{ day:r.day, election:r.type==='election_vote',votes:{}, revote:seen.has(key), rows:[] })
      seen.add(key)
    }
    const ballot = ballots.get(r.turn)
    ballot.rows.push(r)
    ballot.votes[r.seat] = r.target || 'abstain'
    if (r.weight === 1.5) ballot.sheriff = r.seat
  }
  if (pane === 'votes') {
    return [...ballots.values()].reverse().map(b => ballotCard(v,b)).join('') || '<p class="event">首轮投票尚未结束</p>'
  }
  let day
  const items = []
  if (!v.turn && !v.live && !v.action) {
    const count = t.seats.filter(s => v.match.config.models[s] === 'local').length
    items.push(`<div class="roster"><h3>本局阵容</h3>
      <div>${lineup(t.seats.length)}</div>
      <span>${count === t.seats.length ? '全员本地模拟' : (t.seats.length-count) + ' 席模型 · ' + count + ' 席本地'}</span>
      ${t.seats.map(s => `<button data-seat="${s}">${marker(s)}<b>${identity(v,s)}</b>${role(v,s)} ${icon('next')}</button>`).join('')}</div>`)
  }
  for (const r of rows) {
    if (r.day !== day) {
      day = r.day
      items.push(`<div class="divider">第 ${day} 天</div>`)
    }
    if (['death','hunter','system','signup','sheriff','fool','badge'].includes(r.type)) {
      items.push(`<div class="event ${r.type}">${esc(r.text)}</div>`)
      continue
    }
    if (r.type === 'election_vote') {
      const ballot = ballots.get(r.turn)
      if (r === ballot.rows[0]) {
        items.push(ballotCard(v,ballot))
        const reasons = ballot.rows.filter(entry => v.match.config.models[entry.seat] !== 'local')
        if (reasons.length) items.push(`<details class="election-reasons"><summary>查看投票理由</summary>${reasons.map(entry =>
          `<p>${identity(v,entry.seat)}　${esc(entry.text)}</p>`).join('')}</details>`)
      }
      continue
    }
    const tag = r.secret ? '密语' : r.campaign ? '竞选' : r.type === 'vote' ? '投票' : r.type === 'farewell' ? '遗言' : r.target ? '怀疑 ' + seatName(v,r.target) : '发言'
    items.push(`<article class="entry ${r.secret ? 'secret' : ''}">${marker(r.seat)}
      <div><div class="who"><b>${identity(v,r.seat)}</b><small>${esc(tag)}</small></div>
      <p>${esc(r.text)}</p></div></article>`)
  }
  if (t.result) {
    const wolves = t.seats.filter(s => t.players[s].team === 'wolf')
    const hits = wolves.filter(s => guesses.has(s)).length
    items.push(`<section class="recap"><b>${icon('crown')} ${esc([t.result,winReason(t)].filter(Boolean).join(' · '))}</b>
      <p>狼人　${wolves.map(s => esc(seatName(v,s))).join('、')}${guesses.size ? ' · 猜中 ' + hits + '/' + wolves.length : ''}</p>
      <p>查验　${t.seer_checks.map(c => esc(seatName(v,c.target)) + (c.team === 'wolf' ? ' 狼' : ' 好人')).join('、') || '无'}</p>
      <p>出局　${t.seats.filter(s => !t.players[s].alive).sort((a,b) => t.players[a].death_turn - t.players[b].death_turn).map(s => esc(seatName(v,s))).join(' → ') || '无'}</p>
      </section>`)
  }
  return items.join('')
}

export function council(getView, swap) {
  let selected = null
  let pinned = true
  const lens = createSeatLens(el('council-stage'),document.querySelector('.journal'))
  new ResizeObserver(() => {
    if (pinned && pane === 'log' && list.lastTurn) list.scrollTop = list.scrollHeight
  }).observe(list)
  list.addEventListener('wheel', e => { if (e.deltaY < 0) pinned = false }, { passive:true })
  list.addEventListener('touchmove', () => { pinned = false }, { passive:true })
  list.addEventListener('pointerdown', () => { pinned = false })
  function render() {
    const v = getView()
    if (!v) return
    if (v.people) {
      const positions = stage(v)
      lens.update(v.lobby ? null : {id:v.match.id, state:v.state, names:v.match.names,
        rows:v.state.log, positions, me:v.me, privateFor:v.me})
      return
    }
    if (v.match.id !== lastMatch) {
      if (selected) el('thought-modal').hidden = true
      selected = null
      guesses.clear()
      lastMatch = v.match.id
      lastLog = ''
    }
    stage(v)
    const filter = el('secret-toggle')
    filter.hidden = !v.reveal || pane !== 'log'
    filter.textContent = secrets ? '含密语' : '仅公开'
    filter.setAttribute('aria-pressed', String(secrets))
    const key = JSON.stringify([pane,v.match.id,v.turn,v.line,v.reveal,v.live,secrets,v.action?.kind,v.action?.hit,v.data.live_speeches?.length,layout,v.calls.length,v.data.acting,[...guesses]])
    if (lastLog !== key) {
      const atEnd = !lastLog || pinned || list.scrollHeight - list.scrollTop - list.clientHeight < 45
      const old = list.scrollTop
      list.innerHTML = feed(v)
      list.scrollTop = pane === 'log' && (v.turn || v.action) && (atEnd || !list.lastTurn || v.turn < list.lastTurn) ? list.scrollHeight : old
      list.lastTurn = v.turn
      lastLog = key
      list.onscroll()
    }
    if (selected && !el('thought-modal').hidden) readSeat(selected)
  }
  list.onscroll = () => {
    if (list.scrollHeight - list.scrollTop - list.clientHeight < 12) pinned = true
    el('jump').hidden = pane !== 'log' || list.scrollHeight - list.scrollTop - list.clientHeight < 48
  }
  el('jump').onclick = () => { pinned = true; list.scrollTop = list.scrollHeight }
  el('secret-toggle').onclick = () => { secrets = !secrets; lastLog = ''; render() }
  document.querySelectorAll('[data-pane]').forEach(btn => btn.onclick = () => {
    document.querySelector('.tabs .chosen').classList.remove('chosen')
    btn.classList.add('chosen')
    pane = btn.dataset.pane
    list.scrollTop = 0
    lastLog = ''
    render()
  })
  function readSeat(s) {
    selected = s
    const v = getView(), p = v.state.players[s], modal = el('thought-modal')
    const key = v.match.config.models[s]
    const allow = !v.data.spectator && !v.match.result && v.turn === v.match.latest && !v.running && !v.data.busy
    const mark = !v.reveal && p.alive
    const history = records(v,s)
    const acting = v.reveal && v.live && v.data.acting?.includes(s)
    const streaming = acting && v.data.streams[s]
    const progress = streaming && !streaming.trimStart().startsWith('{') ? esc(streaming) : '正在决策…'
    el('thought-title').textContent = seatName(v,s) + ' · ' + role(v,s)
    const content = `<div class="seat-detail"><span>${esc(key === 'local' ? '本地模拟' : key)}</span>
      ${allow ? '<button class="ar-btn" data-switch="' + s + '">换模型</button>' : ''}
      ${mark ? '<button class="ar-btn" data-guess="' + s + '">' + (guesses.has(s) ? '取消标记' : '猜为狼人') + '</button>' : ''}</div>
      ${acting ? '<p>' + progress + '</p>' : ''}
      ${history.map(r => `<section class="record"><small>阶段 ${r.turn} · ${Number(r.seconds).toFixed(2)}s</small>
        ${r.failed ? '<p class="warning">本地接管 · ' + esc(r.failed) + '</p>' : ''}
        <p>${esc(decision(v,r,p))}</p>
        ${r.thought && key !== 'local' && r.thought !== r.response ? '<details><summary>思考记录</summary><p>' + esc(r.thought) + '</p></details>' : ''}</section>`).join('') ||
        '<p class="event">' + (!v.reveal ? '迷雾视角隐藏私密决策' : v.data.spectator ? '观战模式仅展示对局实录' : '暂无决策记录') + '</p>'}`
    const body = el('thought-body')
    if (body.record !== content || modal.hidden) { body.record = content; body.innerHTML = content }
    if (modal.hidden) body.scrollTop = 0
    modal.hidden = false
  }
  document.addEventListener('click', e => {
    const btn = e.target.closest('button')
    if (!btn) return
    const { seat, guess, switch: changeSeat } = btn.dataset
    if (seat && getView()?.people) return getView().choose(seat)
    if (seat) readSeat(seat)
    if (changeSeat) { el('thought-modal').hidden = true; swap(changeSeat) }
    if (guess) {
      if (guesses.has(guess)) guesses.delete(guess)
      else if (guesses.size < wolfCount(getView().state)) guesses.add(guess)
      else { btn.textContent = '席位已满，请先取消一个'; return }
      render()
    }
  })
  el('rules').onclick = () => {
    const t = getView()?.state
    if (!t) return
    const rule = winRules[t.win_rule] || winRules.parity
    selected = null
    el('thought-title').textContent = '暗影议会 · 游戏规则'
    el('thought-body').innerHTML = `<section class="rules">
      <h4>${t.seats.length} 人局 · ${rule.name}</h4><p>${lineup(t.seats.length)}。${rule.goal}用药和开枪全部结算后，若狼人全部出局，优先判好人胜。</p>
      <h4>夜间行动</h4><p>狼人提出刀人目标，轮流拍板。预言家查验${t.win_rule ? '一名没验过的玩家，只剩一个目标时自动查验' : '一人'}。女巫有解药和毒药各一瓶，通常每夜用一瓶，不能自毒。${t.double_save ? '仅首夜被刀时可同时消耗两瓶药自救。' : '不能自救。'}${t.seats.length >= 8 ? '猎人被刀或放逐后可开枪，中毒不能开枪。' : ''}</p>
      ${t.seats.length === 12 ? `<h4>警长竞选</h4><p>首夜之后先竞选，再公布死讯。上警者发言，警下投票。仅一人上警则直接当选。平票加赛一次，仍平票、无有效票、全员或无人上警时无警长。</p>
      <p>警长在常规发言中最后发言，放逐票计 1.5 票。出局后可移交或撕毁警徽。</p>
      <h4>愚者翻牌</h4><p>愚者被放逐时自动翻牌，仍计入存活神职，可发言，不能投票或再被放逐。若持有警徽则警徽作废。狼刀和毒药仍然有效。</p>` : ''}
      <h4>白天议会</h4><p>出局翻牌。依次发言后投票放逐。最高票平票者辩护，其余人复投一次。全员同票、全弃或再平票则无人出局。第 ${t.max_days} 天投票结束仍未分胜负则平局。</p>
      ${getView().people ? '' : `<h4>观战与竞猜</h4><p>点角色查看决策，暂停并回到最新阶段后可换模型。切换迷雾视角，最多标记 ${wolfCount(t)} 名角色猜狼，终局揭晓。</p>`}</section>`
    el('thought-modal').hidden = false
    el('thought-body').scrollTop = 0
  }
  return render
}
