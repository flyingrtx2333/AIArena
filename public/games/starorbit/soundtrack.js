// Themes use the visible event log and public crisis status only.
export const songs = {
  atlas: '群星初航',
  council: '静默议庭',
  armada: '舰阵破晓',
  eclipse: '日冕之蚀',
  coda: '银河余晖',
}

const political = {
  broken: 'betrayal', exposed: 'betrayal', plot_strike: 'war',
  oath: 'accord', honored: 'accord', plot_accept: 'accord', demand: 'warning',
}
const pact = { 毁约: 'betrayal', 结盟: 'alliance', 签约: 'trade', 停战: 'accord', 互不侵犯: 'accord' }

function signal(e) {
  switch (e.kind) {
    case 'politics': return political[e.tag] || 'secret'
    case 'pact': return pact[e.relation]
    case 'trade': return e.installment ? 'trade' : null
    case 'support': return e.relation === '增援' ? 'support' : null
    case 'race': return 'warning'
    case 'encounter':
    case 'anomaly': return 'discovery'
    case 'offer':
    case 'broadcast': return 'mail'
    case 'colony': return 'claim'
    case 'wonder': return 'tech'
    case 'move': return e.arrived !== 0 ? 'move' : null
    default: return e.kind
  }
}

const priority = [
  'fall', 'betrayal', 'crisis', 'alliance', 'war', 'warning', 'accord', 'support',
  'secret', 'tech', 'relief', 'battle', 'discovery', 'claim', 'mail', 'trade', 'build', 'move',
]

export function snapshot(result, events, crisisActive = false, recovery = false) {
  if (result) return { theme: 'coda', cue: result.winners?.length ? 'victory' : 'draw' }
  const signals = new Set(events.map(signal))
  if (recovery && signals.delete('crisis')) signals.add('relief')
  const has = (...keys) => keys.some(k => signals.has(k))
  let theme = 'atlas'
  if (crisisActive || has('crisis', 'warning', 'fall', 'betrayal')) theme = 'eclipse'
  else if (has('battle', 'war')) theme = 'armada'
  else if (has('alliance', 'accord', 'secret', 'mail')) theme = 'council'
  return { theme, cue: priority.find(k => signals.has(k)) }
}

// Hold a musical phrase across rapid turns. Only the playing recording and its
// crossfade partner need decoded PCM. Resume earlier themes where they left off.
export function score(ctx, bus, status) {
  const offsets = new Map()
  let active, request, delay, desired, queued, retryAfter = 0

  function fade(seconds) {
    if (!active) return
    const { source, gain, started, name } = active
    const now = ctx.currentTime
    offsets.set(name, (now - started + seconds) % source.buffer.duration)
    const current = gain.value
    gain.cancelScheduledValues(now)
    gain.setValueAtTime(current, now)
    gain.linearRampToValueAtTime(0, now + seconds)
    source.stop(now + seconds)
    active = null
  }

  async function start(name) {
    const controller = new AbortController()
    request = controller
    status('载入 ' + songs[name])
    const timeout = setTimeout(() => controller.abort(), 15000)
    try {
      const res = await fetch('/games/starorbit/audio/' + name + '.mp3', { signal: controller.signal })
      if (!res.ok) throw Error('music ' + res.status)
      const data = await res.arrayBuffer()
      if (request !== controller) return
      const buffer = await ctx.decodeAudioData(data)
      if (request !== controller) return
      const source = ctx.createBufferSource(), level = ctx.createGain()
      const now = ctx.currentTime, seconds = active ? 1.55 : .62
      const offset = offsets.get(name) || 0
      source.buffer = buffer
      source.loop = true
      level.gain.setValueAtTime(0, now)
      level.gain.linearRampToValueAtTime(1, now + seconds)
      source.connect(level).connect(bus)
      source.start(now, offset)
      fade(seconds)
      active = { source, gain: level.gain, started: now - offset, since: now, name }
      retryAfter = 0
      status(songs[name])
    } catch {
      if (request === controller) {
        retryAfter = ctx.currentTime + 20
        status('配乐加载失败，点此重试', true)
      }
    } finally {
      clearTimeout(timeout)
      if (request === controller) {
        request = null
        if (queued && queued !== name) change(queued)
      }
    }
  }

  function change(name, immediate = false) {
    // High-speed updates can outpace a cold MP3 download. Finish one track
    // before considering the latest automatic scene. User choices take priority.
    if (!immediate && name && request) {
      queued = name
      return
    }
    queued = null
    if (desired === name && (request || (!immediate && delay) || active?.name === name ||
        (!immediate && ctx.currentTime < retryAfter))) return
    desired = name
    clearTimeout(delay)
    delay = null
    request?.abort()
    request = null
    if (!name) {
      fade(.12)
      status('音乐已关闭')
    } else if (active?.name === name) {
      status(songs[name])
    } else if (!active || immediate) {
      start(name)
    } else {
      const wait = Math.max(.75, active.since + 12 - ctx.currentTime)
      status(songs[active.name])
      delay = setTimeout(() => {
        delay = null
        start(name)
      }, 1000 * wait)
    }
  }
  return change
}

const weapons = {
  光束: 'beam', 动能: 'kinetic', 鱼雷: 'torpedo', 蜂群机翼: 'swarm',
  天启脉冲炮: 'pulse', 裂界重炮: 'cannon', 焚天光矛: 'lance',
}
const power = ['beam', 'kinetic', 'torpedo', 'swarm', 'pulse', 'cannon', 'lance']

// Two channels per tick: one launch and one impact. A wreck replaces the hit.
export function salvo({ shots, tracks, field }) {
  const units = new Map(tracks.map(a => [a.id, a])), ticks = new Map()
  function mark(t, channel, kind, id, priority) {
    if (!ticks.has(t)) ticks.set(t, {})
    const bin = ticks.get(t)
    if (!bin[channel] || bin[channel].priority < priority) bin[channel] = { kind, id, priority }
  }
  for (const [start, end, src, dst, damage] of shots) {
    const kind = weapons[units.get(src)?.weapon] || (src ? 'beam' : 'cannon')
    mark(start, 'launch', kind, src, power.indexOf(kind))
    if (damage) mark(end, 'impact', units.get(dst)?.plating === '力场' ? 'shield' : 'hit', dst, damage)
  }
  // A real field intervention can cancel a hit entirely. Use the same record
  // as the visual report, never infer a rescue from remaining HP.
  for (const hit of field?.hits || []) {
    const kind = field.key === 'rescue' ? 'rescue' : hit.delta > 0 ? 'surge' : 'cover'
    mark(hit.tick, 'impact', kind, hit.delta > 0 ? hit.src : hit.dst, kind === 'rescue' ? 102 : 101)
  }
  for (const a of tracks) {
    if (a.exit) mark(a.exit, 'impact', 'retreat', a.id, 100)
    if (a.death) mark(a.death, 'impact', a.id ? 'death' : 'collapse', a.id, a.id ? 103 : 104)
  }
  return ticks
}
