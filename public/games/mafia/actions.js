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

// One engine turn is atomic. Present only the resolved actions, in engine order.
// In fog, even the number/duration of private steps must not identify living roles.
export function sequence(before, after, reveal) {
  const events = after.events || []
  const steps = []
  const log = (after.log || []).filter(e => e.turn === after.turn)
  function add(kind, ms, rows, details = {}) {
    steps.push({ kind, ms, rows:log.filter(r => rows.includes(r.type)), sources:[], targets:[], ...details })
  }
  if (before.phase === 'night') {
    const night = after.last_night || {}
    const dead = night.killed || []
    if (reveal) {
      const wolves = events.filter(e => e.type === 'wolf_chat')
      // A suggestion is not a kill. Legacy matches can resolve a split vote differently.
      const victim = night.saved || dead[0]
      if (victim) add('wolf', 2160, ['wolf_chat'], {
        sources:wolves.map(e => e.seat), targets:[victim],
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
        add('hold', 1220, ['witch'], { sources:[pass.seat], potions })
      }
    }
    add('dawn', reveal ? 1540 : 2300, ['death'], { targets:dead })
  } else if (before.phase === 'day_vote') {
    const exile = events.find(e => e.type === 'death' && e.cause === '放逐')
    const votes = after.last_votes || {}
    add('vote', 2380, ['vote','death','farewell'], {
      sources:Object.keys(votes), targets:exile ? [exile.seat] : [], votes, pk:after.pk || [],
    })
  }
  for (const e of events) {
    if (e.type === 'hunter' && e.target) add('hunter', 1960, ['hunter'], { sources:[e.seat], targets:[e.target] })
  }
  return steps
}

export function caption({ kind, targets, sources, team, self, votes, pk, hit }, names) {
  const to = targets.map(s => names[s]).join('、')
  const from = sources.length === 1 ? names[sources[0]] : '狼群'
  const path = from + '  →  ' + to
  switch (kind) {
    case 'wolf': return ['狼人袭击', path]
    case 'seer': return ['预言家查验', hit ? to + '  ·  ' + (team === 'wolf' ? '狼人' : '好人') : path]
    case 'heal': return self ? ['双药自救', from] : ['女巫解药', path]
    case 'poison': return ['女巫毒药', path]
    case 'hold': return ['女巫留药', from]
    case 'hunter': return ['猎人开枪', path]
    case 'dawn': return !hit ? ['破晓','天亮了'] : to ? ['昨夜出局', to] : ['平安夜','无人出局']
    case 'vote':
      if (!hit) return ['议会投票', sources.length + ' 人投票']
      if (to) return ['放逐出局', to + '  ·  ' + Object.values(votes).filter(s => s === targets[0]).length + ' 票']
      return pk.length ? ['平票加赛', pk.map(s => names[s]).join('、')] : ['无人出局','放逐结束']
  }
}

// The clock advances in presentation time. Polls never restart it, and a seek
// discards the pending frame without committing it or playing any of its sounds.
export function playback(steps, { rate, change, paint, done }) {
  let index = 0, elapsed = 0, last, raf, paused = false
  let action = { ...steps[0], hit:false }
  const rows = []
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
    if (!action.hit && progress >= .55) {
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
