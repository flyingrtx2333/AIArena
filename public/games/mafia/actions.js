// Text fallback is for journals recorded before these fields were saved.
export const usedPoison = row => row.potion != null ? row.potion === '毒药'
  : !!row.text?.split('（')[0].includes('毒杀') || !!row.text?.startsWith('使用毒药')
export const finalKnife = row => row.final ?? (row.seat === '' || !!row.text?.startsWith('决定'))

// The saved frame is committed only after the last animation, while the hall
// and audio should already change at the midpoint of the sunrise or sunset.
export function stagePhase(state, speech, action) {
  if (speech) return 'day_speech'
  if (action?.kind === 'dusk' && action.hit) return 'night'
  if (state.phase === 'night' && (action?.kind === 'hunter' || (action?.kind === 'dawn' && action.hit))) return 'day_speech'
  return state.phase
}

export function voteTotal(from, sheriff) {
  return from.length + (from.includes(sheriff) ? .5 : 0)
}

export function openingNight(day) {
  return {kind:'dusk', ms:2080, day, sources:[], targets:[], rows:[]}
}

function hunterShot(event, rows) {
  return {kind:'hunter', ms:1960, rows, sources:[event.seat], targets:[event.target]}
}

// One engine turn is atomic. Present only the resolved actions, in engine order.
// In fog, even the number/duration of private steps must not identify living roles.
export function sequence(before, after, reveal, opening = false) {
  const events = after.events || []
  const steps = []
  const log = (after.log || []).filter(e => e.turn === after.turn)
  function add(kind, ms, rows, details = {}) {
    steps.push({ kind, ms, rows:log.filter(r => rows.includes(r.type)), sources:[], targets:[], ...details })
  }
  if (before.phase === 'night') {
    if (opening && before.turn === 0) steps.push(openingNight(before.day))
    const night = after.last_night || {}
    const dead = night.killed || []
    if (reveal) {
      for (const r of log.filter(e => e.type === 'whisper')) {
        add('whisper', Math.min(after.review ? 7400 : 4200,(after.review ? 2200 : 1300) + (r.text?.length || 0)*64), [], {sources:[r.seat],rows:[r],person:r})
      }
      const wolves = events.filter(e => e.type === 'wolf_chat')
      // A suggestion is not a kill. Legacy matches can resolve a split vote differently.
      const result = events.find(e => e.type === 'wolf_result')
      const victim = after.review ? night.wolf_target
        : result ? result.target : after.dark ? wolves.at(-1)?.target : night.saved || dead[0] || wolves.at(-1)?.target
      const empty = result ? result.target === '' : log.some(r=>r.type === 'wolf_chat' && !r.target && (r.final ?? r.text?.startsWith('选择空刀')))
      if (victim || empty) add('wolf', after.review ? 3300 : 2160, ['wolf_chat'], {
        sources:[...new Set(wolves.map(e => e.seat).filter(Boolean))], targets:victim ? [victim] : [],
      })
      for (const e of events) {
        const cast = { sources:[e.seat], targets:[e.target] }
        if (e.type === 'seer') add('seer', 2400, ['seer'], {...cast, team:e.team})
        if (e.type === 'witch_save') add('heal', 2240, ['witch'], {...cast, self:e.seat === e.target})
        if (e.type === 'witch_poison') add('poison', 2240, ['witch'], cast)
      }
      const pass = log.find(e => e.type === 'witch' && !e.target)
      const potions = before.witch_potions
      if (pass && (potions?.heal || potions?.poison)) {
        add('hold', after.review ? 2800 : 1220, ['witch'], { sources:[pass.seat], potions })
      }
    }
    add('dawn', 2600, ['death'], { targets:dead, day:before.day, pending:after.phase === 'signup' })
  } else if (before.phase === 'dawn') {
    add('announce', 2280, ['death'], { targets:after.last_night.killed, noOthers:log.some(r=>r.dawn === 'no_others') })
  } else if (before.phase === 'day_vote') {
    const exile = events.find(e => e.type === 'death' && e.cause === '放逐')
    const fool = events.find(e => e.type === 'fool')
    const target = exile?.seat || fool?.seat || (before.election && after.sheriff)
    const votes = after.last_votes || {}
    add('vote', 2380, ['vote','death','farewell','election_vote','sheriff','fool'], {
      sources:Object.keys(votes), targets:target ? [target] : [], votes, pk:after.pk || [],
      election:!!before.election, sheriff:before.sheriff, fool:!!fool,
    })
  }
  for (const e of events) {
    if (e.type === 'hunter' && e.target) steps.push(hunterShot(e,log.filter(r=>r.type === 'hunter')))
  }
  // A tie-break stays in daylight. Wait for the hunter before advancing the sky.
  if (['day_vote','farewell','day_speech'].includes(before.phase) && after.phase === 'night') {
    add('dusk', 2240, [], { day:after.day })
  }
  return steps
}

// Room polls may span multiple turns. Rebuild only public frames from the
// seat's log. Neither private actions nor pending night outcomes affect timing.
export function roomSequence(before, after) {
  const turns = new Map()
  for (const row of after.log) {
    if (row.secret || row.turn <= before.turn || row.turn > after.turn) continue
    if (!turns.has(row.turn)) turns.set(row.turn, [])
    turns.get(row.turn).push(row)
  }
  const steps = []
  // Dawn and the subsequent shot share a saved turn. A live poll can
  // land between them, including when the shooter reconnects.
  if (before.phase === 'dawn' && !before.log?.some(r=>r.turn === before.turn && r.type === 'hunter')) {
    const shot = after.log.find(r=>r.turn === before.turn && r.type === 'hunter' && r.target && !r.secret)
    if (shot) steps.push(hunterShot(shot,[shot]))
  }
  let sheriff = before.sheriff
  for (const [turn,log] of turns) {
    const first = type => log.find(r => r.type === type)
    const vote = first('vote') || first('election_vote')
    const dead = first('death')?.target.split(',').filter(Boolean) || []
    const events = log.filter(r => r.type === 'hunter' || r.type === 'fool')
    const frame = {turn,log,events,last_night:{killed:dead}}
    if (vote) {
      if (dead.length) events.push({type:'death',cause:'放逐',seat:dead[0]})
      const night = log.find(r => r.phase === 'night')
      const election = vote.type === 'election_vote'
      frame.last_votes = Object.fromEntries(log.filter(r => r.type === vote.type).map(r => [r.seat,r.target || 'abstain']))
      frame.pk = after.pk
      frame.sheriff = first('sheriff')?.target
      frame.phase = night ? 'night' : 'day_speech'
      frame.day = night?.day || vote.day
      steps.push(...sequence({phase:'day_vote',election,sheriff},frame,false))
    } else {
      const dusk = log.find(r => r.type === 'system' && r.phase === 'night' && r.text?.includes('降临'))
      const dawn = log.find(r => (r.phase === 'night' && r !== dusk)
        || (r.phase === 'dawn' && (r.type === 'death' || r.dawn || r.text?.includes('平安夜')))
        || (r.phase === 'signup' && r.type === 'system'))
      if (dawn) {
        frame.phase = dawn.phase === 'signup' ? 'signup' : 'day_speech'
        steps.push(...sequence({phase:dawn.phase === 'dawn' ? 'dawn' : 'night',day:dawn.day},frame,false))
      }
      if (dusk) steps.push(openingNight(dusk.day))
    }
    const badge = first('sheriff') || first('badge')
    if (badge) sheriff = badge.target
  }
  return steps
}

export function caption({ kind, targets, sources, team, self, votes, pk, hit, election, sheriff, fool, pending, individual, person, proposal, noOthers }, names) {
  const to = targets.map(s => names[s]).join('、')
  const from = sources.length === 1 && sources[0] ? names[sources[0]] : '狼群'
  const path = from + '  →  ' + to
  if (individual) {
    const title = {vote:'放逐投票',election_vote:'警长投票',farewell:'出局遗言',badge:'警徽去向'}[person.type]
    if (!hit || person.type === 'farewell') return [title,from]
    return [title,person.target ? from + ' → ' + names[person.target] : from + (person.type==='badge' ? ' · 撕徽' : ' · 弃票')]
  }
  if (kind === 'wolf' && !targets.length) return [proposal ? '狼队提议' : '狼队决定',from + ' · 空刀']
  if (proposal) return ['狼队提议',path]
  switch (kind) {
    case 'whisper': return ['狼队密议 · ' + names[person.seat],person.text]
    case 'wolf': return ['狼人袭击', path]
    case 'seer': return ['预言家查验', hit ? to + '  ·  ' + (team === 'wolf' ? '狼人' : '好人') : path]
    case 'heal': return self ? ['双药自救', from] : ['女巫解药', path]
    case 'poison': return ['女巫毒药', path]
    case 'hold': return ['女巫留药', from]
    case 'hunter': return ['猎人开枪', path]
    case 'dusk': return ['夜幕降临','天黑请闭眼']
    case 'dawn':
      if (pending && hit) return ['竞选警长','请准备上警']
      return !hit ? ['破晓','天亮了'] : to ? ['昨夜出局', to] : ['平安夜','无人出局']
    case 'announce':
      if (noOthers && hit) return ['昨夜结果','没有其他玩家出局']
      return !hit ? ['竞选结束','公布昨夜结果'] : to ? ['昨夜出局',to] : ['平安夜','无人出局']
    case 'vote':
      if (!hit) return [election ? '警长投票' : '议会投票', sources.length + ' 人投票']
      if (fool) return ['愚者翻牌', to + ' · 免于放逐']
      if (to) return [election ? '当选警长' : '放逐出局', to + '  ·  ' + voteTotal(sources.filter(s => votes[s] === targets[0]),sheriff) + ' 票']
      if (election && !pk.length) return ['警徽流失','本局无警长']
      return pk.length ? ['平票加赛', pk.map(s => names[s]).join('、')] : ['无人出局','放逐结束']
  }
}

// The clock advances in presentation time. Polls never restart it, and a seek
// discards the pending frame without committing it or playing any of its sounds.
export function playback(steps, { rate, change, paint, done, startAt = -1 }) {
  let index = Math.max(0,startAt), last, raf, paused = false
  let action = { ...steps[index], hit:startAt >= 0 }
  let elapsed = action.hit ? action.ms*.7 : 0
  const rows = steps.slice(0,startAt+1).flatMap(step=>step.rows)
  function tick(now) {
    if (paused) return
    elapsed += Math.max(0, now - (last ?? now)) * rate()
    last = now
    let changed = false
    if (elapsed >= action.ms && action.hit) {
      if (++index === steps.length) return done()
      elapsed = 0
      action = { ...steps[index], hit:false }
      changed = true
    }
    const progress = Math.min(1, elapsed / action.ms)
    if (!action.hit && progress >= (action.individual || action.proposal ? .21 : .55)) {
      action = { ...action, hit:true }
      rows.push(...action.rows)
      changed = true
    }
    if (changed) change()
    paint(action,progress)
    raf = requestAnimationFrame(tick)
  }
  raf = requestAnimationFrame(tick)
  return {
    get action() { return action },
    get paused() { return paused },
    rows,
    pause(value) {
      if (value === paused) return
      paused = value
      if (paused) cancelAnimationFrame(raf)
      else { last = undefined; raf = requestAnimationFrame(tick) }
    },
  }
}
