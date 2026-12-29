import { castModels, portraitSlots } from './cast.js'
import { routeKey } from '../../shared/model-names.js'
import { voice } from '../../shared/voice.js'
import { escHtml as esc, modelLogoSvg, shortModelName } from '/shared/providers-modal.js'
import { logo as playerLogo } from '/shared/room-players.js'
import { createAnimatedSeats } from '/shared/animated-seats.js'
import { portraitFor } from '/shared/portraits.js'
import { councilCue, tablePosition } from '/shared/seat-cues.js'
import { icon } from './icons.js'
import { deliveryContext, interpretation, precedingLines, reactionStyles } from './reactions.js'
import { relationMarkup, tableLinks, tableVotes } from './relations.js'
import { position, estimate, samples } from './odds.js'
import { caption, stagePhase, voteTotal } from './actions.js'
import { defaultLineup, lineup, winReason, winRules } from './lobby.js'
import { ruleSections } from './rules.js'
import { createDirector } from './director.js'
import { visibleLines, decisionsFor } from './highlights.js'
import { seatNotes, seatActivity } from './notebooks.js'
import { createSeatLens } from './seat-lens.js'
import { createTableStatus, nightStatus } from './table-status.js'

const el = id => document.getElementById(id)
const table = el('table-seats'), list = el('feed-list'), detail = el('live-callout')
const animate = createAnimatedSeats(table)
export const colors = { A:'#9ccfff', B:'#ff9689', C:'#cdb0ff', D:'#79e0b9', E:'#f4c16c', F:'#a6acf9', G:'#fdb6d6', H:'#83dfeb',
  I:'#ffba79', J:'#bbde82', K:'#d798ff', L:'#e6d493' }
const keys = Object.keys(colors)
const labels = { farewell:'出局遗言', direction:'警长决定发言顺序', night:'黑夜行动', signup:'上警报名', dawn:'公布昨夜结果', day_speech:'白天发言', day_vote:'放逐投票', done:'终局' }
const change = (node, html) => { if (node.innerHTML !== html) node.innerHTML = html }
const marker = seat => `<i class="seat-dot" style="--ink:${colors[seat]}" aria-hidden="true"></i>`
let layout, pane = 'log', secrets = true, lastLog, lastMatch, guesses = new Set()
function modelLabel(key) {
  if (!key) return '待选模型'
  return key === 'local' ? '本地模拟' : routeKey(key) // Historical replays.
}
function seatName(v, seat) {
  return v.match.names[seat]
}
function identity(v, seat) {
  if (v.people) return playerLogo(v.people[seat]) + esc(seatName(v,seat))
  const key = castModels(v.match)[seat]
  const logo = !key || key === 'local' ? '' : modelLogoSvg(shortModelName(key.split('|').pop()))
  return logo + esc(seatName(v,seat))
}
function cause(v,p) {
  return v.state.dark && !v.reveal && ['狼刀','毒杀'].includes(p.death_cause) ? '夜间出局' : p.death_cause
}
function role(v, seat) {
  const p = v.state.players[seat]
  if (v.people) return p.role_name || '未知'
  return v.reveal || (!v.state.dark && !p.alive) || p.revealed ? p.role_name : '未知'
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
  const svg = el('links')
  const pairs = tableLinks(v,secrets)
  const ballots = v.action ? v.action.kind === 'vote' : !v.speech
  const key = JSON.stringify([v.state.seats,v.action?.kind,ballots,pairs])
  if (svg.dataset.lines === key) return
  svg.dataset.lines = key
  svg.innerHTML = relationMarkup(positions,pairs,ballots ? colors : null,!!v.action,!!v.speech)
}

function createOddsMeter(node) {
  let worker, current, matchId, turn
  const cache = new Map()
  function show(key,odds) {
    if (cache.size >= 128 && !cache.has(key)) cache.delete(cache.keys().next().value)
    cache.set(key,odds)
    if (current !== key) return
    const {good,wolf,draw} = odds
    node.querySelector('.odds-good b').textContent = good+'%'
    node.querySelector('.odds-wolf b').textContent = wolf+'%'
    node.querySelector('small').textContent = draw ? '平 '+draw+'%' : '胜率'
    node.toggleAttribute('data-draw',!!draw)
    node.removeAttribute('data-pending')
    node.style.setProperty('--good',good+'%')
    node.style.setProperty('--wolf',wolf+'%')
    node.setAttribute('aria-label',`预估胜率，好人 ${good}%，狼人 ${wolf}%，平局 ${draw}%`)
    node.hidden = false
  }
  function fallback() {
    worker?.terminate()
    worker = null
    if (current) show(current,estimate(JSON.parse(current)))
  }
  node.title = `按当前局面和固定策略在本地推演 ${samples} 次，未计入模型实力差异`
  return (v,rows)=>{
    if (!v.reveal || !secrets || v.state.result) {
      current = null
      node.hidden = true
      return
    }
    const key = JSON.stringify(position(v.state,rows))
    if (key === current) return
    current = key
    // A backwards seek must never animate from a later, possibly deciding vote.
    const seek = !v.playing || v.match.id!==matchId || v.turn<turn
    matchId = v.match.id
    turn = v.turn
    node.toggleAttribute('data-still',seek)
    if (cache.has(key)) return show(key,cache.get(key))
    node.toggleAttribute('data-pending',seek)
    if (worker === undefined) {
      try {
        worker = new Worker(new URL('./odds-worker.js',import.meta.url),{type:'module'})
        worker.onmessage = ({data}) => show(data.key,data.odds)
        worker.onerror = fallback
      } catch { return fallback() }
    }
    if (worker) worker.postMessage(key)
    else fallback()
  }
}

function showBubble(v, positions) {
  const { speech, state, match } = v
  const bubble = el('speech-bubble')
  const seat = speech?.seat
  bubble.hidden = !speech?.text || speech.secret || !positions[seat] || !!v.action ||
    !!state.result || !['day_speech', 'day_vote'].includes(state.phase)
  if (bubble.hidden) {
    bubble.lastElementChild.textContent = ''
    return
  }
  // Point inward from the same oval coordinates used by the portraits.
  const { x, y } = positions[seat]
  const vertical = y < 25 || y > 75
  const other = speech.reply_to || speech.suspect
  const dx = x - 50, dy = y - 50
  bubble.dataset.side = vertical ? (dy < 0 ? 'top' : 'bottom') : dx < 0 ? 'left' : 'right'
  bubble.style.left = (50 + dx * (other ? .09 : .13)) + '%'
  bubble.style.top = (51 + dy * (other ? .04 : .08)) + '%'
  bubble.style.setProperty('--tail', (50 + (vertical ? dx : dy) * 1.25) + '%')
  bubble.firstElementChild.innerHTML = icon('speech') + esc(match.names[seat]) +
    (other && match.names[other] ? ' <span>→ ' + esc(match.names[other]) + '</span>' : '')
  bubble.lastElementChild.textContent = speech.text
}

function stage(v,feature) {
  const { speech, data, match, reveal, action } = v
  const t = { ...v.state, last_votes:tableVotes(v.state) }
  const { seats, players, pk = [], day } = t
  const alive = seats.filter(s => players[s].alive)
  const wolf = alive.filter(s => players[s].team === 'wolf').length
  const villagers = alive.filter(s => players[s].role === 'villager').length
  const phase = stagePhase(t, speech, action)
  const night = !feature && !speech && nightStatus(v)
  el('council-stage').toggleAttribute('data-night-wait', !!night && !v.prompt)
  el('council-stage').toggleAttribute('data-night-turn', !!night && v.prompt)
  const shownDay = action?.kind === 'dusk' && action.hit ? action.day : day
  const label = speech?.interrupt ? '插话' : speech?.resume ? '继续发言'
    : speech?.autonomous && speech.reply_to ? '现场回应' : speech?.reply_to ? '当面对质' : phase === 'night' ? labels.night : t.election
    ? (phase === 'day_vote' ? (pk.length ? '警长复投' : '警长投票') : (pk.length ? '警长加赛' : '竞选发言'))
    : pk.length ? (phase === 'day_vote' ? '加赛复投' : '平票辩护') : labels[phase]
  const symbol = t.election ? 'crown' : ({ farewell:'sun',direction:'crown',night:'moon',signup:'crown',dawn:'sun',day_speech:'sun',day_vote:'dagger',done:'crown' })[phase]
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
    if (action.kind === 'dusk' || action.kind === 'dawn') {
      const sky = el('twilight')
      sky.querySelector('small').textContent = '第 ' + action.day + (action.kind === 'dusk' ? ' 夜' : ' 天')
      sky.querySelector('strong').textContent = name
      sky.querySelector('span').textContent = note
    }
  } else {
    delete board.dataset.action
    delete board.dataset.hit
  }
  const isNight = phase === 'night' || t.finish_phase === 'night'
  el('phase-pill').innerHTML = icon(symbol) + '第 ' + shownDay + (isNight ? ' 夜' : ' 天') + ' ‧ ' + label
  change(el('crest'), icon(speech ? 'speech' : symbol))
  el('core-day').textContent = phase === 'done' ? 'FINALE' : (phase === 'night' ? 'NIGHT ' : 'DAY ') + String(shownDay).padStart(2,'0')
  el('core-phase').textContent = night?.title || t.result || (speech ? seatName(v,speech.seat) + (speech.interrupt ? '插话' : speech.resume ? '续言' : speech.reply_to ? '回应' : '发言') : label)
  el('core-potions').textContent = night ? night.detail || '' : winReason(t) || (speech?.reply_to ? (speech.autonomous ? '回应' : speech.challenge) + ' · ' + seatName(v,speech.reply_to)
    : speech?.suspect ? '怀疑 ' + seatName(v,speech.suspect)
    : !speech && !action && data.progress ? (data.thinking ? '组织发言中' : '等待交麦')
    : t.election ? t.election.length + ' 人上警 · ' + (alive.length-t.election.length) + ' 人投票'
    : pk.length ? pk.map(s => seatName(v,s)).join(' · ') + ' 平票'
    : reveal && t.win_rule === 'edge' ? `${wolf} 狼 · ${alive.length-wolf-villagers} 神 · ${villagers} 民`
    : reveal ? '狼人 ' + wolf + '   /   好人 ' + (alive.length-wolf)
    : '身份隐藏')

  const characters = castModels(match)
  const playersKey = JSON.stringify(v.people || [characters, match.names])
  const slots = portraitSlots(characters)
  const portrait = (s,i) => v.people?.[s].art || portraitFor(characters[s],seatName(v,s),slots[s] ?? i)
  const positions = Object.fromEntries(seats.map((s,i) => [s,pos(i,seats.length)]))
  showBubble(v,positions)
  if (layout !== playersKey) {
    layout = playersKey
    table.dataset.size = seats.length
    table.innerHTML = seats.map((s,i) => {
      const { x,y } = positions[s]
      const key = match.config.models[s]
      const name = seatName(v,s)
      const art = portrait(s,i)
      const photo = v.people?.[s].photo
      const face = photo ? `<img class="profile-photo" src="${photo}" alt="">`
        : art ? '<canvas width="240" height="325" aria-hidden="true"></canvas>' : modelLogoSvg(characters[s])
      return `<button class="seat-node" data-seat="${s}" style="--x:${x}%;--y:${y}%;--ink:${colors[s]}" aria-label="${esc(name)} · ${esc(modelLabel(key))}">
        <span class="seat-art">${face}</span>
        <span class="stamp"></span><span class="badge" title="警长 · 放逐票计 1.5 票" hidden>${icon('crown')}</span>
        <span class="seat-model">${identity(v,s)}</span>
        <span class="role-badge"></span></button>`
    }).join('')
  }
  const canvas = detail.querySelector('canvas')
  detail.hidden = !speech || pane !== 'log' || feature?.seat === speech.seat
  if (speech) {
    detail.style.setProperty('--ink',colors[speech.seat])
    const other = speech.reply_to || speech.suspect
    detail.querySelector('b').textContent = seatName(v,speech.seat) + (other ? '   →   ' + seatName(v,other) : '')
    const p = detail.querySelector('p')
    if (p.textContent !== speech.text) { p.textContent = speech.text; p.scrollTop = 0 }
    canvas.hidden = true
  }
  trace(v, positions)
  const casting = s => action?.sources.includes(s) && (action.individual || action.kind !== 'vote')
  const struck = s => action?.hit && action.targets.includes(s)
  const speechTurn = t.turn + (v.live && data.live_speeches?.length && v.line == null ? 1 : 0)
  const history = speech?.autonomous && !speech.secret ? precedingLines(t, speechTurn) : []
  const actors = seats.map((s,i) => {
    const p = players[s], node = table.children[i], voting = t.last_votes?.[s]
    const talking = speech?.seat === s, accused = speech?.suspect === s
    const atMic = talking || (!speech && !action && v.playing && v.people?.[s].human &&
      t.speaker === s && (t.phase === 'day_speech' || t.phase === 'farewell'))
    // The only public actor in a live room is the announced daytime speaker.
    const thinking = p.alive && !talking && !action && (v.people
      ? v.playing && t.phase === 'day_speech' && t.speaker === s && !v.people[s].human && data.thinking === s
      : reveal && v.live && data.acting?.includes(s))
    const queued = p.alive && !talking && !action && data.progress?.queued === s
    const win = t.winner_team && t.winner_team === p.team
    const guess = !v.people && !reveal && guesses.has(s)
    const tag = node.querySelector('.role-badge')
    node.className = ['seat-node',atMic && 'at-mic',talking && 'speaking',thinking && 'thinking',queued && 'on-deck',accused && 'accused',!p.alive && 'dead',win && 'winner',
      !speech && !action && positions[voting] && !thinking && !t.election?.includes(s) && 'voted',
      casting(s) && 'casting',struck(s) && 'struck'].filter(Boolean).join(' ')
    node.querySelector('.badge').hidden = t.sheriff !== s
    tag.textContent = p.revealed && p.alive ? '愚者 · 无票' : role(v,s)
    tag.className = 'role-badge ' + (reveal || (!t.dark && !p.alive) || p.revealed ? p.role : 'fog')
    if (v.people) {
      const person = v.people[s]
      node.classList.toggle('mine',s===v.me)
      node.classList.toggle('addressed',s === v.me && !!speech?.personal)
      node.disabled = v.lobby && (!v.owner || person.human)
      if (v.lobby) tag.textContent = s===v.me ? '我' : person.reserved ? person.position : person.host ? '房主' : person.human ? person.ready ? '已准备' : '未准备' : person.position
      else if (p.role) tag.className = 'role-badge '+p.role
    }
    const model = match.config.models[s]
    const label = v.people ? v.people[s].position : modelLabel(model)
    const repair = data.recovery?.seat === s && (v.people ? v.owner && v.canReplace : v.live && !data.spectator && data.recovery.ticket)
    node.toggleAttribute('data-replace', !!repair)
    const status = repair ? '换模型' : thinking ? '思考中' : queued ? '待发言' : ''
    node.setAttribute('aria-label',seatName(v,s)+' · '+label+(status ? ' · '+status : ''))
    node.querySelector('.stamp').textContent = status || (!p.alive ? cause(v,p) : talking ? (speech.interrupt ? '插话中' : speech.resume ? '继续发言' : speech.reply_to ? '回应中' : '发言中') : accused ? '被怀疑'
      : t.election?.includes(s) ? '上警' : voting ? voting === 'abstain' ? '弃票' : '投 ' + seatName(v,voting) : guess ? '猜狼' : win ? '胜' : '')
    const name = portrait(s,i)
    if (talking && name && !v.people?.[s].photo) canvas.hidden = false
    const featured = feature?.seat === s
    const reacting = feature?.counter === s
    if (featured) feature.canvas.style.setProperty('--flip',positions[s].side ? -1 : 1)
    if (reacting) feature.reaction.style.setProperty('--flip',positions[s].side ? 1 : -1)
    // Each listener's face can arrive separately. Other actors keep their
    // clocks, including when the live line becomes a saved replay frame.
    const cueKey = speech?.autonomous ? JSON.stringify([match.id,t.day,
      speechTurn,speech.seat,speech.text,speech.reactions?.[s]]) : null
    return { seat:s, name, cueKey, id:match.id, side:positions[s].side, thinking, panel:node.querySelector('canvas'), closeup:talking ? canvas : null,
      feature:featured ? feature.canvas : reacting ? feature.reaction : null, frozen:(featured || reacting) && feature.freeze }
  })
  const event = JSON.stringify([match.id,t.day,t.turn,speech,feature?.counter,action?.kind,action?.entry,action?.hit])
  const styles = t.autonomous || speech?.autonomous ? reactionStyles(characters) : null
  const cast = animate(actors,event,(s,now) => {
    const cue = councilCue(t,s,now,speech?.reply_to ? {...speech,suspect:speech.reply_to} : speech,v.duration,match.names)
    if (cue.poses) {
      if (styles && players[s].alive && !speech?.secret) {
        const addressed = speech?.reply_to === s || speech?.suspect === s
        const context = speech ? deliveryContext(history, s, speech) : undefined
        cue.interpret = interpretation(styles[s], addressed, speech?.seat === s, context)
      }
      return cue
    }
    if (speech?.seat === s && speech.mood) {
      const hurt = /懊恼|委屈|惊魂/.test(speech.mood)
      cue.effect = hurt ? 'hit' : 'attack'
      cue.power = hurt ? .62 : .95
      cue.rate = hurt ? .76 : 1.12
    }
    if (feature?.counter === s && speech) {
      cue.start = now
      if (!cue.addressed) cue.impact = Math.min(.62,v.duration * .32)
      cue.effect = 'hit'
      cue.power = .82
    }
    if (!action) return cue
    const harm = !action.election && !action.fool && !['heal','seer'].includes(action.kind)
    const effect = struck(s) ? harm ? 'hit' : action.kind === 'heal' ? 'block' : 'lock'
      : casting(s) && !action.hit ? 'attack' : ''
    const toward = positions[casting(s) ? action.targets[0] : action.sources[0]]
    if (toward && (casting(s) || struck(s))) {
      const {x,y,side} = positions[s]
      cue.sight = [(toward.x-x) / (side ? -92 : 92), (toward.y-y) / 97]
    }
    const focus = feature?.slow && feature.seat === s
    return {...cue, start:effect || focus ? now : null, rate:focus ? .42 : 1,
      effect:focus && !effect ? 'lock' : effect, danger:struck(s) && harm, power:.95}
  })
  if (speech?.text && !speech.secret && (v.playing || v.live)) {
    voice.setSpeed(v.speed || 1)
    voice.play(JSON.stringify([match.id, t.day, speechTurn, speech.seat, speech.text]), cast)
  }
  return positions
}
function decision(v, row, p) {
  if (!row) return '等待行动'
  if (row.log) return row.log.text
  let r
  try { r = JSON.parse(row.response) } catch { return '本阶段已行动' }
  if (r.phase === 'listen') return '旁听'
  if (r.phase === 'whisper') return r.speech ? '狼队密议 · ' + r.speech : '保持沉默'
  if (r.explode) return '狼人自爆'
  if (r.withdraw) return '退出竞选'
  if (r.phase === 'day_speech' && !r.speech) return '放弃发言'
  if (r.phase === 'direction') return r.direction === 'cw' ? '顺时针发言' : '逆时针发言'
  if (r.phase === 'farewell' && !r.speech) return '放弃遗言'
  if (r.phase === 'night' && r.target === 'pass') return '空刀'
  if (r.phase === 'day_vote') return [r.target === 'abstain' ? '弃票' : '投票给 ' + seatName(v,r.target),r.reason].filter(Boolean).join(' · ')
  if (r.speech) return r.speech
  if (typeof r.run === 'boolean') return r.run ? '上警' : '留在警下'
  if (r.phase === 'badge' || r.action === 'badge') return r.target ? '移交警徽给 ' + seatName(v,r.target) : '撕毁警徽'
  if (r.action === 'save' && r.target === p.seat) return '首夜双药自救'
  if (p.role === 'hunter' && !r.target) return ['放弃开枪',r.note].filter(Boolean).join(' · ')
  const action = r.action === 'save' ? '使用解药' : r.action === 'pass' ? '保留药水' : r.action === 'poison' ? '使用毒药'
    : r.target === 'abstain' ? '弃票' : r.reason ? '投票给' : ({seer:'查验',wolf:'袭击',hunter:'开枪带走'})[p.role] || '选择'
  return [action + (keys.includes(r.target) ? ' ' + seatName(v,r.target) : ''),r.reason || r.note].filter(Boolean).join(' · ')
}
function records(v,s) {
  if (v.recorded) return decisionsFor(visibleLines(v,secrets),s).map(log=>({turn:log.turn,log})).reverse()
  if (!v.reveal || v.data.spectator) return []
  return v.calls.filter(r => r.seat === s && (r.turn < v.turn || (r.turn === v.turn && v.line == null))).reverse()
}

function feed(v,rows) {
  const t = v.state
  if (pane === 'seats') {
    const potions = t.witch_potions || t.potions
    const pot = potions && v.reveal ? `<div class="event">解药 ${potions.heal ? '可用' : '已用'}　·　毒药 ${potions.poison ? '可用' : '已用'}</div>` : ''
    return pot + t.seats.map(s => {
      const p = t.players[s]
      const action = records(v,s)[0]
      const note = !p.alive ? cause(v,p) : v.reveal && v.live && v.data.acting?.includes(s) ? '正在决策…'
        : action ? (action.failed ? '请求失败 · ' : '') + decision(v,action,p) : v.reveal ? '存活' : guesses.has(s) ? '猜测为狼人' : '未标记'
      return `<button class="entry persona" data-seat="${s}"${v.recorded ? ' data-records aria-label="查看决策记录"' : ''}>${marker(s)}<span><strong>${identity(v,s)} · ${role(v,s)}</strong><span>${esc(note)}</span></span>${icon('next')}</button>`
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
    const count = t.seats.filter(s => !v.match.config.models[s]?.includes('|')).length
    items.push(`<div class="roster"><h3>本局阵容</h3>
      <div>${lineup(t.seats.length, t.lineup)}</div>
      <span>${v.people ? Object.values(v.people).filter(p => p.human).length + ' 席真人' : count ? count + ' 席待选模型' : t.seats.length + ' 席模型'}</span>
      ${t.seats.map(s => `<button data-seat="${s}">${marker(s)}<b>${identity(v,s)}</b>${role(v,s)} ${icon('next')}</button>`).join('')}</div>`)
  }
  for (const r of rows) {
    if (r.day !== day) {
      day = r.day
      items.push(`<div class="divider">第 ${day} 天</div>`)
    }
    if (!r.seat || ['death','hunter','system','signup','withdraw','sheriff','fool','badge'].includes(r.type)) {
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
    const tag = r.type === 'whisper' ? '狼队密议' : r.type === 'pass' ? '让麦'
      : r.autonomous ? [r.interrupt ? '插话' : r.resume ? '续言' : '',
          r.reply_to ? '回应 ' + seatName(v,r.reply_to) : r.target ? '怀疑 ' + seatName(v,r.target) : ''].filter(Boolean).join(' · ') || '发言'
      : r.reply_to ? '对质 · 回应 ' + seatName(v,r.reply_to)
      : r.secret ? '密语' : r.campaign ? '竞选' : r.type === 'vote' ? '投票' : r.type === 'farewell' ? '遗言' : r.target ? '怀疑 ' + seatName(v,r.target) : '发言'
    items.push(`<article class="entry ${r.secret ? 'secret' : ''}">${marker(r.seat)}
      <div><div class="who"><b>${identity(v,r.seat)}</b><small>${esc(tag)}${r.assisted ? ' · 备用代答' : ''}</small></div>
      <p>${esc(r.text)}</p></div></article>`)
  }
  if (t.result) {
    const wolves = t.seats.filter(s => t.players[s].team === 'wolf')
    const hits = wolves.filter(s => guesses.has(s)).length
    items.push(`<section class="recap"><b>${icon('crown')} ${esc([t.result,winReason(t)].filter(Boolean).join(' · '))}</b>
      <p>狼人　${wolves.map(s => esc(seatName(v,s))).join('、')}${guesses.size ? ' · 猜中 ' + hits + '/' + wolves.length : ''}</p>
      ${t.seer_checks ? `<p>查验　${t.seer_checks.map(c => esc(seatName(v,c.target)) + (c.team === 'wolf' ? ' 狼' : ' 好人')).join('、') || '无'}</p>` : ''}
      <p>出局　${t.seats.filter(s => !t.players[s].alive).sort((a,b) => t.players[a].death_turn - t.players[b].death_turn).map(s => esc(seatName(v,s))).join(' → ') || '无'}</p>
      </section>`)
  }
  return items.join('')
}

// Replays predating the shared dark-table rules keep their original settings.
function legacyRules(t, deck, rule) {
  const night = [
    t.dark && '狼人可自刀、刀队友或空刀。天亮只公布出局名单，不公布死因。',
    deck.wolves === 1 ? '狼人独自选择目标。' : t.pack_vote ? '狼队密议后分别投票，含空刀在内的最高票生效，并列随机决定。' : t.autonomous ? '狼队最多密议三轮，每晚轮换一人决定目标。' : '狼人提出刀人目标，轮流拍板。',
    deck.specials.includes('seer') && (t.win_rule ? '预言家查验一名没验过的玩家。' : '预言家查验一人。'),
    deck.specials.includes('witch') && ('女巫有解药和毒药各一瓶，通常每夜用一瓶，不能自毒。' + (t.double_save ? '仅首夜被刀时可同时消耗两瓶药自救。' : '不能自救。')),
    deck.specials.includes('hunter') && ('猎人被刀或放逐后可开枪。' + (deck.specials.includes('witch') ? '中毒不能开枪。' : '')),
  ].filter(Boolean).join('')
  return `<h4>${t.seats.length} 人局 · ${rule.name}</h4><p>${lineup(t.seats.length, deck)}。${rule.goal}本轮结算后，若狼人全部出局，优先判好人胜。</p>
      <h4>夜间行动</h4><p>${night}</p>
      ${t.seats.length === 12 ? `<h4>警长竞选</h4><p>首夜之后先竞选，再公布死讯。${t.rules_version >= 2 ? "随机起点和方向，警上轮到自己时可退水。首轮仅原警下玩家投票，复投除平票者外均可投。警上单爆吞徽。" : "上警者发言，警下投票。"}仅一人上警则直接当选。平票加赛一次，仍平票、无有效票、全员或无人上警时无警长。</p>
      <p>警长${t.dark ? '选择发言方向并' : '在常规发言中'}最后发言，放逐票计 1.5 票。出局后可移交或撕毁警徽。</p>` : ''}
      ${deck.specials.includes('fool') ? `<h4>愚者翻牌</h4><p>愚者被放逐时自动翻牌，仍计入存活神职，可发言，不能投票或再被放逐。${t.seats.length === 12 ? '若持有警徽则警徽作废。' : ''}狼刀${deck.specials.includes('witch') ? '和毒药' : ''}仍然有效。</p>` : ''}
      <h4>白天议会</h4><p>${t.dark ? '标准暗牌。出局不翻牌，公开技能除外。' + (t.rules_version >= 2 ? '首夜和白天出局者可留遗言，包括同期被猎人带走者、普通自爆狼人。终局直接结算。' : '首夜出局和白天被放逐者可留遗言。') + '每轮按序发言一次，可以过麦。狼人仅可在自己发言时自爆。全员发言后同时投票，仅公开票型。' : t.free_interruption === false ? '出局翻牌。每人按顺序发言一次，可放弃；AI 每次旁听仍更新判断和记忆，但不能插话或续言。全员发言后同时投票。' : t.autonomous ? '出局翻牌。每人保留常规发言，可放弃，也可在别人说完一句后申请插话。每轮插话和续言的总次数不超过该轮可发言人数。讨论结束后同时投票。' : '出局翻牌。依次发言后，已发过言又遭查杀、对跳或点名质疑的人可当面回应。每天最多追加一次回应，随后投票放逐。'}</p>
      <p>最高票平票者辩护，其余人复投一次。全员同票、全弃或再平票则无人出局。${t.max_days ? '第 ' + t.max_days + ' 天投票结束仍未分胜负则平局。' : ''}</p>`
}

export function council(getView, swap, report, refresh) {
  let selected = null
  let pinned = true
  const director = createDirector({getView,render:refresh,readSeat})
  const lens = createSeatLens(el('council-stage'),document.querySelector('.journal'),director.select)
  const odds = createOddsMeter(el('win-odds'))
  const tableStatus = createTableStatus()
  // Replacing a profile photo retires its URL. Keep the seat's original
  // character available in older replays without borrowing a newer photo.
  table.addEventListener('error', ({target}) => {
    const v = getView()
    if (!v?.recorded || !target.matches('img.profile-photo')) return
    const player = v.people[target.closest('[data-seat]').dataset.seat]
    if (player.photo !== target.getAttribute('src')) return
    player.photo = player.avatar = ''
    refresh()
  }, true)
  new ResizeObserver(() => {
    if (pinned && pane === 'log' && list.lastTurn) list.scrollTop = list.scrollHeight
  }).observe(list)
  list.addEventListener('wheel', e => { if (e.deltaY < 0) pinned = false }, { passive:true })
  list.addEventListener('touchmove', () => { pinned = false }, { passive:true })
  list.addEventListener('pointerdown', () => { pinned = false })
  function render() {
    const v = getView()
    if (!v) return
    if (v.match.id !== lastMatch) {
      if (selected) el('thought-modal').hidden = true
      selected = null
      guesses.clear()
      lastMatch = v.match.id
      lastLog = ''
    }
    const rows = v.people && !v.recorded ? v.state.log : visibleLines(v,secrets)
    if (!v.people) odds(v,rows)
    const feature = director.update(v,v.people && !v.state.review ? rows.filter(r => !r.secret) : rows,
      guesses,(!v.people || v.state.review) && secrets,lens.active || v.lobby || v.paused || v.prompt)
    render.slow = !!feature?.slow
    const positions = stage(v,feature)
    tableStatus(v)
    lens.update(v.lobby || feature || ['dawn','dusk','announce'].includes(v.action?.kind) ? null : {
      id:v.match.id, state:v.state, names:v.match.names, rows, positions, me:v.me,
      blockFocus:v.paused || v.prompt,
      privateFor:v.state.review && secrets ? 'all' : v.people ? v.me : v.reveal && secrets ? 'all' : '',
    })
    if (v.people && !v.recorded) {
      detail.removeAttribute('data-in-feed')
      return report(v,guesses)
    }
    // Only collapse a speech that actually reached the visible end of the log.
    // The room, private rows and the replay cursor can all differ from the stage.
    const last = rows.at(-1)
    detail.toggleAttribute('data-in-feed', !detail.hidden && !v.state.result && last?.type === 'speech'
      && last.seat === v.speech.seat && last.text === v.speech.text)
    const filter = el('secret-toggle')
    filter.hidden = (!!v.people && !v.state.review) || !v.reveal || pane !== 'log'
    filter.textContent = secrets ? '含密语' : '仅公开'
    filter.setAttribute('aria-pressed', String(secrets))
    const key = JSON.stringify([pane,v.match.id,v.turn,v.line,v.reveal,v.live,secrets,v.action?.kind,v.action?.entry,v.action?.hit,v.data.live_speeches?.length,layout,v.calls.length,v.data.acting,[...guesses]])
    if (lastLog !== key) {
      const atEnd = !lastLog || pinned || list.scrollHeight - list.scrollTop - list.clientHeight < 45
      const old = list.scrollTop
      list.innerHTML = feed(v,rows)
      list.scrollTop = pane === 'log' && (v.turn || v.action) && (atEnd || !list.lastTurn || v.turn < list.lastTurn) ? list.scrollHeight : old
      list.lastTurn = v.turn
      lastLog = key
      list.onscroll()
    }
    if (selected && !el('thought-modal').hidden) readSeat(selected)
    report(v,guesses)
  }
  list.onscroll = () => {
    const gap = list.scrollHeight - list.scrollTop - list.clientHeight
    // Showing the pinned speaker resizes the list. Release the bottom anchor
    // before ResizeObserver fires, including for keyboard/scrollbar navigation.
    if (gap < 12) pinned = true
    else if (gap >= 48) pinned = false
    el('jump').hidden = pane !== 'log' || gap < 48
  }
  el('jump').onclick = () => { pinned = true; list.scrollTop = list.scrollHeight }
  el('secret-toggle').onclick = () => { secrets = !secrets; lastLog = ''; refresh() }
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
    const mark = !v.reveal && (guesses.has(s) || (p.alive && !p.revealed))
    const history = records(v,s)
    const notes = v.recorded && v.reveal && !v.people?.[s]?.human
      ? seatNotes(v.state,v.match.names,s,v.turn,v.line) : ''
    const activity = v.state.review ? seatActivity(v.state,s,v.turn,v.line) : ''
    const acting = v.reveal && v.live && v.data.acting?.includes(s)
    const streaming = acting && v.data.streams[s]
    const progress = streaming && !streaming.trimStart().startsWith('{') ? esc(streaming) : '正在决策…'
    el('thought-title').textContent = seatName(v,s) + ' · ' + role(v,s)
    const content = `<div class="seat-detail"><span>${esc(modelLabel(key))}</span>
      ${allow ? '<button class="ar-btn" data-switch="' + s + '">换模型</button>' : ''}
      ${mark ? '<button class="ar-btn" data-guess="' + s + '">' + (guesses.has(s) ? '取消标记' : '猜为狼人') + '</button>' : ''}</div>
      ${acting ? '<p>' + progress + '</p>' : ''}
      ${history.map(r => `<section class="record"><small>阶段 ${r.turn}${Number.isFinite(r.seconds) ? ' · ' + r.seconds.toFixed(2) + 's' : ''}</small>
        ${r.model && r.model !== routeKey(key) && !r.failed ? '<small>本次使用 ' + esc(r.model) + '</small>' : ''}
        ${r.failed ? '<p class="warning">请求失败 · ' + esc(r.failed) + '</p>' : ''}
        <p>${esc(decision(v,r,p))}</p>
        ${r.thought && key !== 'local' && r.thought !== r.response ? '<details><summary>思考记录</summary><p>' + esc(r.thought) + '</p></details>' : ''}</section>`).join('') ||
        '<p class="event">' + (!v.reveal ? '迷雾视角隐藏私密决策' : v.data.spectator && !v.recorded ? '观战模式仅展示对局实录' : '暂无决策记录') + '</p>'}
      ${notes ? '<h3>AI 判断与计划记录</h3>' + notes : ''}
      ${activity ? '<h3>实际模型与调用记录</h3>' + activity : ''}`
    const body = el('thought-body')
    if (body.record !== content || modal.hidden) { body.record = content; body.innerHTML = content }
    if (modal.hidden) body.scrollTop = 0
    modal.hidden = false
  }
  document.addEventListener('click', e => {
    const btn = e.target.closest('button')
    if (!btn) return
    const { seat, guess, switch: changeSeat } = btn.dataset
    if (seat && btn.hasAttribute('data-replace')) {
      const v = getView()
      return v.people ? v.choose(seat) : swap(seat, v.data.recovery.ticket)
    }
    if (seat && btn.hasAttribute('data-records') && getView()?.recorded) return readSeat(seat)
    if (seat && getView()?.people) return getView().lobby ? getView().choose(seat) : director.select(seat)
    if (seat) director.select(seat)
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
    const deck = t.lineup || defaultLineup(t.seats.length)
    const size = t.seats.length
    const details = t.dark && t.rules_version >= 2 && t.pack_vote && t.win_rule === 'edge'
      ? `<h4>${size} 人局 · ${rule.name}</h4><p>${lineup(size, deck)}</p>` +
        ruleSections(size, deck, t.double_save).map(([title, text]) =>
          `<h4>${esc(title)}</h4><p>${esc(text)}</p>`).join('')
      : legacyRules(t, deck, rule)
    selected = null
    el('thought-title').textContent = '狼人杀 · 游戏规则'
    el('thought-body').innerHTML = `<section class="rules">
      ${details}
      ${getView().people ? '' : `<h4>观战与竞猜</h4><p>点角色查看决策，暂停并回到最新阶段后可换模型。切换迷雾视角，最多标记 ${wolfCount(t)} 名角色猜狼，终局揭晓。</p>`}</section>`
    el('thought-modal').hidden = false
    el('thought-body').scrollTop = 0
  }
  return render
}
