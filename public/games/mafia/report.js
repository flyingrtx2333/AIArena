import { castModels, portraitSlots } from './cast.js'
import { routeKey } from '../../shared/model-names.js'
import { archivedDiscussion } from './room-play.js'
import { notebooks } from './notebooks.js'
import { escHtml as esc } from '/shared/providers-modal.js'
import { portraitFor } from '/shared/portraits.js'
import { avatarStyle } from '/shared/avatars.js'
import { winReason, winRules } from './lobby.js'
import { icon } from './icons.js'
import { voteTotal } from './actions.js'
import { findings } from './recap.js'
import { missingReason, reason } from './highlights.js'

const byId = id => document.getElementById(id)

// A vote can be followed by a night announcement in the same turn. Group the
// resolved actions, not the announcements or proposals, by their original turn.
function history(state) {
  const turns = new Map()
  const voted = new Set()
  for (const row of state.log) {
    if (!['death','vote','seer','witch','wolf_chat','hunter','sheriff','election_vote','badge','fool'].includes(row.type)
        && !(row.type === 'system' && (row.dawn || row.text?.includes('平安夜')))) continue
    if (!turns.has(row.turn)) {
      const night = ['night','dawn'].includes(row.phase) || ['seer','witch','wolf_chat'].includes(row.type)
      const election = ['election_vote','sheriff'].includes(row.type)
      const key = row.day + (election ? 'election' : 'vote')
      turns.set(row.turn, {
        day:row.day, turn:row.turn, night, election, announcement:row.phase === 'dawn', revote:!night && voted.has(key),
        deaths:[], votes:new Map(),
      })
      if (!night && row.phase !== 'day_speech') voted.add(key)
    }
    const round = turns.get(row.turn)
    if (row.dawn === 'no_others') round.noOthers = true
    if (row.type === 'death') round.deaths.push(...row.target.split(',').filter(Boolean))
    if (row.type === 'hunter') round.shot = row.target
    if (row.type === 'witch') round.witch = row
    if (row.type === 'seer') round.check = row.target
    if (row.type === 'sheriff') round.winner = row.target
    if (row.type === 'badge') round.badge = row.text
    if (row.type === 'fool') round.fool = row.seat
    if (row.type === 'vote' || row.type === 'election_vote') {
      if (row.weight === 1.5) round.sheriff = row.seat
      const to = row.target || 'abstain'
      if (!round.votes.has(to)) round.votes.set(to,[])
      round.votes.get(to).push(row.seat)
    }
  }
  return [...turns.values()]
}

function reportFaces({ state, match, people }) {
  const characters = castModels(match)
  const slots = portraitSlots(characters)
  return Object.fromEntries(state.seats.map((s,i) => {
    const art = people?.[s].avatar || people?.[s].art || portraitFor(characters[s],match.names[s],slots[s] ?? i)
    return [s, `<span class="report-face" aria-hidden="true" ${art ? 'style="' + avatarStyle(art) + '"' : ''}>${art ? '' : icon('people')}</span>`]
  }))
}

function roles({ state, match }, guesses, rounds, faces) {
  const nights = new Set(rounds.filter(r => r.night).map(r => r.turn))
  return ['wolf','good'].map(team => {
    const seats = state.seats.filter(s => state.players[s].team === team)
    const alive = seats.filter(s => state.players[s].alive).length
    const won = state.winner_team === team
    return `<div class="report-team ${team}"><b>${team === 'wolf' ? '狼人阵营' : '好人阵营'}</b>
      ${won ? icon('crown') : ''}<small>存活 ${alive} / ${seats.length}</small></div>` +
      seats.map(s => {
        const p = state.players[s], name = match.names[s], model = match.config.models[s]
        const out = p.death_cause === '猎人带走' ? '枪杀' : p.death_cause
        const when = '第 ' + p.death_day + (nights.has(p.death_turn) ? ' 夜' : ' 天')
        return `<div class="report-player">
          ${faces[s]}
          <b title="${esc(model === 'local' ? name : routeKey(model))}">${esc(name)}${guesses.has(s) ? '<em>猜狼</em>' : ''}${state.sheriff === s ? '<em>警长</em>':''}</b>
          <span class="${p.role}">${esc(p.role_name)}</span>
          ${p.alive ? '<small class="survivor">存活</small>' : '<small>'+when+' · '+esc(out)+'</small>'}
        </div>`
      }).join('')
  }).join('')
}

function timeline({ state, match, people, recorded }, rounds) {
  const name = s => esc(match.names[s] || '未知')
  const picks = findings(state,match.names)
  const moments = picks.length ? '<div class="report-picks">' + picks.map(p =>
    `<button data-watch="${p.turn}" data-moment="${esc(p.key)}"><em>${p.label}</em><span>${esc(p.text)}</span>${icon('play')}</button>`
  ).join('') + '</div>' : ''
  return moments + rounds.map((r,i) => {
    const when = r.election ? (r.revote ? '警长复投' : '警长竞选') : r.announcement ? '首夜结果'
      : '第 ' + r.day + (r.night ? ' 夜' : r.revote ? ' 天复投' : ' 天')
    const total = from => voteTotal(from || [],r.sheriff)
    let result, details = []
    if (r.election) {
      result = r.winner ? name(r.winner) + ' 当选警长' : r.winner === '' ? '本局无警长' : '平票，进入加赛'
    } else if (r.night) {
      result = r.noOthers ? '昨夜没有其他玩家出局'
        : r.deaths.map(s => name(s) + ' 被' + (state.players[s].death_cause === '毒杀' ? '毒杀' : '袭击')).join('、') || '平安夜'
      const pending = r.day === 1 && !r.announcement && state.seats.length === 12
      if (pending) result = '首夜行动'
      if (r.check) details.push('查验 ' + name(r.check) + ' · ' + (state.players[r.check].team === 'wolf' ? '狼人' : '好人'))
      const witch = r.witch
      if (witch?.target) {
        if (witch.seat === witch.target) details.push('女巫双药自救')
        else if (witch.potion === '解药' || (witch.potion == null && state.witch_saved === witch.target && !r.deaths.includes(witch.target))) details.push('女巫救下 ' + name(witch.target))
        else if (pending) details.push('女巫毒杀 ' + name(witch.target))
      }
    } else if (state.players[r.deaths[0]]?.death_cause === '自爆') {
      result = name(r.deaths[0]) + ' 自爆'
    } else if (r.fool) {
      result = name(r.fool) + ' 翻牌 · 愚者免放逐'
    } else {
      const out = r.deaths[0]
      const again = rounds[i+1]?.revote
      result = out ? name(out) + ' 被放逐 · ' + total(r.votes.get(out)) + ' 票'
        : again ? '平票，进入加赛' : r.votes.size === 1 && r.votes.has('abstain') ? '全员弃票' : '平票，无人出局'
    }
    if (r.shot) details.push('猎人带走 ' + name(r.shot))
    if (r.badge) details.push(esc(r.badge))
    // Completed participant review only: original in-game statements and
    // action notes. A pack result without an author is not a player's choice.
    const decisions = state.review && r.night ? state.log.filter(row => row.turn === r.turn && row.seat
      && ['whisper','wolf_chat','witch','seer'].includes(row.type)) : []
    const rationale = decisions.length ? '<details class="report-rationale"'+(r.day === 1 ? ' open' : '')+
      '><summary>夜间决策依据</summary>'+decisions.map(row => {
        const label = row.type === 'whisper' ? '狼队密议' : row.type === 'witch' ? '女巫用药' :
          row.type === 'seer' ? '预言家查验' : '狼刀决策'
        const quote = reason(row) || missingReason(people?.[row.seat]).quote
        const key = [row.turn,row.type,row.seat,...(row.type === 'whisper' ? [row.round] : [])].join('/')
        return '<article><button class="report-decision-jump" data-watch="'+row.turn+'" data-moment="'+esc(key)+'">回看</button><small>'+name(row.seat)+' · '+label+'</small>'+
          (row.type === 'whisper' ? '' : '<b>'+esc(row.text.split(/[（：]/)[0])+'</b>')+
          (quote ? '<p>'+esc(quote)+'</p>' : '')+'</article>'
      }).join('')+'</details>' : ''
    const ballot = [...r.votes].sort((a,b) => total(b[1])-total(a[1])).map(([to,from]) =>
      `<div><b>${to === 'abstain' ? '弃票' : name(to)}</b><span>${from.map(s => name(s) + (s===r.sheriff ? ' ×1.5' : '')).join('、')}</span><strong>${total(from)} 票</strong></div>`
    ).join('')
    return `<article class="report-round ${r.night ? 'night' : 'day'}">
      ${icon(r.election ? 'crown' : r.night ? 'moon' : 'sun')}
      <div><small>${when}</small><b>${result}</b>
      ${details.length ? '<p>'+details.join('　')+'</p>' : ''}
      ${rationale}${ballot ? '<details><summary>查看票型</summary>'+ballot+'</details>' : ''}</div>
      ${people && !recorded ? '' : `<button data-watch="${r.turn}" aria-label="回看${when}">${icon('play')}回看</button>`}
    </article>`
  }).join('')
}

export function createReport({ replay, watch, returnToEnd, traces }) {
  const panel = byId('report'), open = byId('report-open')
  const tabs = panel.querySelectorAll('[data-report-tab]')
  const rolesPane = byId('report-roles'), timelinePane = byId('report-timeline')
  let current, shown, clip
  const mobile = matchMedia('(max-width:740px)')
  const mindsPane = byId('report-minds')
  const syncTabs = () => {
    for (const button of tabs) button.disabled = !mobile.matches && !panel.matches('.has-minds,.has-traces')
  }
  const prepareUsage = traces.report(panel,syncTabs)
  mobile.addEventListener('change',syncTabs)
  syncTabs()
  function choose(tab) {
    panel.dataset.tab = tab
    for (const button of tabs) button.setAttribute('aria-pressed',String(button.dataset.reportTab === tab))
  }
  function show() {
    const { view, guesses } = current
    const { state, match } = view
    const rule = winRules[state.win_rule] || winRules.parity
    const rounds = history(state)
    const hits = [...guesses].filter(s => state.players[s].team === 'wolf').length
    panel.dataset.winner = state.winner_team
    panel.dataset.count = state.seats.length
    byId('report-match').textContent = '终局复盘　' + (view.people ? '真人房' : '#' + match.id) + '　·　' + state.seats.length + ' 人' + rule.name
    byId('report-again').hidden = !view.people || !!view.recorded
    byId('report-chat').hidden = !view.people || (view.recorded && !state.discussion?.length)
    byId('report-replay').hidden = !!view.people && !view.recorded && !view.replayId
    byId('report-replay').innerHTML = icon('play') + (view.replayId ? '回放本局' : '再看一遍')
    byId('report-result').innerHTML = icon(state.winner_team === 'draw' ? 'vote' : 'crown') + esc(state.result)
    byId('report-reason').textContent = ['第 ' + state.day + (state.finish_phase === 'night' ? ' 夜' : ' 天'),winReason(state)].filter(Boolean).join(' · ')
    const wolves = state.seats.filter(s => state.players[s].team === 'wolf').length
    byId('report-stats').textContent = guesses.size ? '猜中狼人 ' + hits + ' / ' + wolves
      : rounds.filter(r => r.votes.size).length + ' 轮投票 · ' + state.seats.filter(s => !state.players[s].alive).length + ' 人出局'
    const faces = reportFaces(view)
    prepareUsage(view)
    const available = notebooks(mindsPane,state,match.names,faces)
    panel.classList.toggle('has-minds',available)
    panel.querySelector('[data-report-tab=minds]').hidden = !available
    syncTabs()
    rolesPane.innerHTML = roles(view,guesses,rounds,faces)
    timelinePane.innerHTML = timeline(view,rounds)
    if (view.people && !view.recorded) {
      // Keep the live room open when expanding a quote.
      for (const pick of timelinePane.querySelectorAll('[data-moment]')) {
        const row = state.log.find(r => !r.secret && [r.turn,r.type,r.seat].join('/') === pick.dataset.moment)
        pick.querySelector('svg')?.remove()
        pick.removeAttribute('data-watch')
        pick.setAttribute('aria-expanded','false')
        const quote = document.createElement('small')
        quote.hidden = true
        quote.textContent = row ? match.names[row.seat] + ' · ' + row.text : ''
        pick.append(quote)
        pick.onclick = () => {
          quote.hidden = !quote.hidden
          pick.setAttribute('aria-expanded',String(!quote.hidden))
        }
      }
    }
    choose(clip ? 'timeline' : 'roles')
    const details = timelinePane.querySelectorAll('details')
    for (const i of clip?.expanded || []) details[i].open = true
    panel.showModal()
    rolesPane.scrollTop = 0
    timelinePane.scrollTop = clip?.top || 0
    clip = null
    open.querySelector('span').textContent = '终局复盘'
  }
  open.onclick = () => {
    if (current) return show()
    const id = clip?.id
    if (id) returnToEnd(() => { if (current?.view.match.id === id) show() })
  }
  panel.onclick = e => {
    const jump = e.target.closest('[data-watch]')
    if (e.target.closest('.ar-modal-close,#report-back')) panel.close()
    if (current?.view.people && e.target.closest('#report-chat')) {
      if (current.view.recorded) return archivedDiscussion(current.view)
      panel.close()
      return byId('room-discuss').click()
    }
    if (current?.view.people && !current.view.recorded && e.target.closest('#report-again')) {
      panel.close()
      return byId('room-again').click()
    }
    if (current?.view.replayId && e.target.closest('#report-replay')) return byId('room-replay').click()
    if ((!current?.view.people || current.view.recorded) && (jump || e.target.closest('#report-replay'))) {
      if (jump) {
        clip = {
          id:current.view.match.id, turn:Number(jump.dataset.watch), top:timelinePane.scrollTop,
          expanded:[...timelinePane.querySelectorAll('details')].flatMap((d,i) => d.open ? [i] : []),
        }
      }
      panel.close()
      if (jump) watch(clip.turn,jump.dataset.moment)
      else { shown = null; replay() }
    }
    const tab = e.target.closest('[data-report-tab]')
    if (tab) choose(tab.dataset.reportTab)
    if (e.target === panel) {
      const rect = panel.getBoundingClientRect()
      if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) panel.close()
    }
  }
  return (view,guesses) => {
    // Match metadata already knows the outcome during a replay. Only the
    // displayed final frame can expose it, including in fog of war.
    const ended = !!view.state.result && !view.action
    if (clip && (clip.id !== view.match.id || (!ended && ![clip.turn-1,clip.turn].includes(view.turn)))) clip = null
    open.hidden = !ended && !clip
    open.querySelector('span').textContent = clip ? '返回复盘' : '终局复盘'
    byId('phase-pill').hidden = ended
    byId('core-stats').hidden = !ended && !!clip
    if (!ended || current?.view.match.id !== view.match.id) {
      if (panel.open) panel.close()
      if (current) {
        rolesPane.textContent = timelinePane.textContent = mindsPane.textContent = ''
        byId('report-result').textContent = byId('report-reason').textContent = byId('report-stats').textContent = ''
      }
      current = null
    }
    if (!ended) {
      if (!clip) shown = null
      return
    }
    current = { view, guesses }
    if (shown === view.match.id) return
    shown = view.match.id
    if (!document.querySelector('.ar-modal:not([hidden])')) show()
  }
}
