import { tablePosition } from '../../shared/seat-cues.js'
import { stagePhase } from './actions.js'

// Both the live callout and the individual lines of a replay count as discussion.
// Only the step currently visible on the table may trigger a private cue.
export function scene({ match, turn, state, speech, action, slow }, playing, speed) {
  const phase = stagePhase(state,speech,action)
  const night = phase === 'night', pk = !!state.pk?.length
  const music = night ? 'moon' : pk || phase === 'day_vote' ? 'verdict' : 'council'
  return {
    id:match.id, turn, phase, pk, state, speech, playing, speed, action, slow,
    music, ambience:night ? 'wind' : 'hearth',
  }
}

export function accents(old, now) {
  const { turn, state, phase, pk, speech, speed } = now
  const sounds = []
  const add = (clip, level = 1, delay = 0, rate = 1, pan = 0, bus = 'effects') =>
    sounds.push({ clip, level, delay, rate, pan, bus })
  if (now.action) {
    if (!now.playing || now.action === old?.action) return sounds
    const { kind, hit, sources, targets } = now.action
    const i = state.seats.indexOf((hit ? targets : sources)[0])
    const pan = i < 0 ? 0 : tablePosition(i,state.seats.length).x * .58
    if (now.action.individual) {
      if (hit) add('paper',.38,0,1.1,pan)
      return sounds
    }
    if (!hit) {
      if (kind === 'vote') add('deal',.72)
      else if (kind === 'wolf' || kind === 'poison') add('pulse',.65,0,.93,pan)
      else if (kind === 'dusk') add('swipe',.34,0,.72)
      else if (kind !== 'dawn') add('swipe',.42,0,1.2,pan)
    } else {
      const [clip, level, rate] = {
        whisper:['paper',.28,.92], wolf:['swipe',1,.72], seer:['bell',.64,1.52], heal:['bell',.61,1.95],
        poison:['knell',.63,1.21], hold:['paper',.36,.84], hunter:['rifle',.94,1],
        vote:[now.action.election || now.action.fool ? 'bell' : 'gavel',.88,.94],
        announce:[targets.length ? 'knell':'bell',.88,1],
        dawn:[targets.length ? 'knell':'bell',.88,1], dusk:['howl',.62,.94],
      }[kind]
      add(clip,level,0,now.slow ? rate*.88 : rate,pan)
      if (now.slow) add('pulse',.29,.16,.76,pan)
    }
    return sounds
  }
  if (!old?.playing || old.id !== now.id) return sounds
  const advanced = turn === old.turn + 1
  if (!advanced && turn !== old.turn) return sounds
  if (advanced) {
    const events = state.log.filter(e => e.turn === turn && !e.secret)
    const has = kind => events.some(e => e.type === kind)
    const fast = speed > 2
    if (!old.action && has('vote')) {
      if (pk) add('gavel', .86, 0, 1.14)
      else if (has('death')) {
        add('gavel', .94, 0, .91)
        if (!fast && !has('hunter') && !state.result) add('knell', .65, .25)
      } else add('deal', .72, 0, .86)
    } else if (!old.action && old.phase === 'night') {
      if (has('death')) add('knell', .88)
      else add('bell', .88)
    }
    if (!old.action && has('hunter')) add('rifle', .92, .38 / Math.max(1,speed))
    if (state.result) {
      const at = old.action ? .1 : has('hunter') ? .98 : .56
      if (state.winner_team === 'draw') add('bell', .86, at, .8)
      else add(state.winner_team === 'wolf' ? 'wolf' : 'good', 1.04, at, 1, 0, 'music')
    } else if (phase === 'night' && !fast && old.action?.kind !== 'dusk') {
      add('howl', .58, .66 / Math.max(1,speed), state.day % 2 ? 1 : .9, .28)
    }
  }
  if (phase === 'day_vote' && old.phase !== phase) add('pulse', .78)
  if (speech && (advanced || speech.seat !== old.speech?.seat)) {
    const i = state.seats.indexOf(speech.seat)
    const pan = tablePosition(i,state.seats.length).x * .65
    if (speech.personal && advanced) add('bell', .28, .06, 1.6, pan * .4)
    const clip = ['paper','deal','swipe'][(i + state.day) % 3]
    const level = { swipe:.16, paper:.31, deal:.24 }[clip]
    add(clip, speed > 2 ? level * .62 : level, 0, .93 + i * .03, pan)
    // A direct counter-accusation, rather than a pulse on every sentence.
    if (speed <= 2 && old.speech?.suspect === speech.seat && speech.suspect === old.speech.seat)
      add('pulse', .42, .2, 1.08)
  }
  return sounds
}

const storage = 'arena.mafia.sound'
const defaults = { music:46, ambience:37, effects:64, muted:false }

export function councilSound(icon) {
  const $ = id => document.getElementById(id)
  const button = $('btn-sound'), mixer = $('mixer'), mute = $('btn-mute')
  const sliders = [...mixer.querySelectorAll('input')]
  const prefs = { ...defaults }
  try {
    const saved = JSON.parse(localStorage.getItem(storage))
    if (saved) {
      prefs.muted = saved.muted === true
      for (const {dataset:{bus}} of sliders) {
        if (Number.isInteger(saved[bus]) && saved[bus] >= 0 && saved[bus] <= 100) prefs[bus] = saved[bus]
      }
    }
  } catch {}
  let ctx, current
  const bus = {}, tracks = {}, offsets = {}
  const buffers = new Map(), voices = new Set()
  const audible = () => !prefs.muted && !document.hidden
  const playing = () => current?.playing && !current.state.result && audible()
  function unavailable(message) {
    $('sound-error').hidden = false
    $('sound-error').textContent = message
    button.title = message
  }
  function paint() {
    const locked = playing() && ctx?.state !== 'running'
    const off = prefs.muted || !sliders.some(s => prefs[s.dataset.bus])
    button.toggleAttribute('data-locked',!!locked)
    button.innerHTML = icon(off || locked ? 'muted' : 'volume')
    button.title = locked ? '点击开启声音' : off ? '声音设置 · 已静音' : '声音设置'
    button.setAttribute('aria-label',button.title)
    mute.innerHTML = icon(prefs.muted ? 'muted':'volume') + (prefs.muted ? '取消静音' : '静音')
    mute.setAttribute('aria-pressed',String(prefs.muted))
    for (const s of sliders) {
      s.value = prefs[s.dataset.bus]
      s.nextElementSibling.value = s.value + '%'
    }
  }
  function gain(param, value, seconds) {
    param.setTargetAtTime(value,ctx.currentTime,seconds / 3)
  }
  function mix() {
    for (const [name,node] of Object.entries(bus)) {
      const duck = name === 'music' ? current?.slow ? .52 : current?.speech ? .8 : 1 : 1
      gain(node.gain, audible() ? prefs[name] * .01 * duck : 0,.12)
    }
  }
  function load(clip) {
    if (!buffers.has(clip)) {
      buffers.set(clip,fetch(new URL('./audio/' + clip + '.mp3',import.meta.url))
        .then(r => { if (!r.ok) throw Error(); return r.arrayBuffer() })
        .then(bytes => ctx.decodeAudioData(bytes))
        .catch(() => {
          unavailable('部分声音加载失败，请刷新重试')
          return null
        }))
    }
    return buffers.get(clip)
  }
  function stop(voice, fade) {
    if (!voices.delete(voice) || !voice.node) return
    if (voice.loop) offsets[voice.clip] = ctx.currentTime - voice.origin
    gain(voice.volume.gain,0,fade)
    voice.node.stop(ctx.currentTime + fade + .02)
  }
  function silence() {
    for (const voice of voices) stop(voice,.08)
    for (const name of Object.keys(tracks)) delete tracks[name]
  }
  async function start(voice) {
    const { clip, loop, channel, level = 1, rate = 1, delay = 0, pan = 0 } = voice
    voices.add(voice)
    const at = ctx.currentTime + delay
    const buffer = await load(clip)
    // A slow network must not play an obsolete verdict over another turn.
    if (!buffer || !voices.has(voice) || (!loop && ctx.currentTime - at > .85)) {
      voices.delete(voice)
      return
    }
    const node = voice.node = ctx.createBufferSource()
    const volume = voice.volume = ctx.createGain()
    node.buffer = buffer
    node.loop = !!loop
    node.playbackRate.value = rate
    if (pan && ctx.createStereoPanner) {
      const panner = ctx.createStereoPanner()
      panner.pan.value = pan
      node.connect(panner).connect(volume)
    } else node.connect(volume)
    volume.connect(bus[channel])
    volume.gain.value = loop ? 0 : level
    if (loop) gain(volume.gain,level,.7)
    voice.start = Math.max(ctx.currentTime,at)
    const offset = loop ? (offsets[clip] || 0) % buffer.duration : 0
    voice.origin = voice.start - offset
    node.onended = () => { voices.delete(voice); node.disconnect(); volume.disconnect() }
    node.start(voice.start,offset)
  }
  function beds() {
    if (!ctx) return
    for (const channel of ['music','ambience']) {
      const old = tracks[channel]
      const clip = playing() && prefs[channel] && current[channel]
      if (old && old.clip === clip) continue
      if (old) {
        stop(old,clip ? .62 : .14)
        delete tracks[channel]
      }
      if (clip && ctx.state === 'running') {
        const next = tracks[channel] = { clip, channel, loop:true, level:clip === 'hearth' ? .64 : 1 }
        start(next)
      }
    }
  }
  function enable(gesture) {
    if (!audible() || !window.AudioContext) return
    if (!ctx) {
      try {
        ctx = new AudioContext()
        const limiter = ctx.createDynamicsCompressor()
        limiter.threshold.value = -9
        limiter.knee.value = 8
        limiter.ratio.value = 8
        limiter.attack.value = .003
        limiter.release.value = .2
        limiter.connect(ctx.destination)
        for (const {dataset:{bus:name}} of sliders) {
          bus[name] = ctx.createGain()
          bus[name].gain.value = prefs[name] / 100
          bus[name].connect(limiter)
        }
        ctx.onstatechange = () => { paint(); beds() }
      } catch { unavailable('此浏览器无法播放声音'); return }
    }
    if (gesture && ctx.state !== 'running') ctx.resume().catch(() => unavailable('请允许此网站播放声音'))
  }

  function change() {
    try { localStorage.setItem(storage,JSON.stringify(prefs)) } catch {}
    if (prefs.muted) silence()
    else enable(true)
    paint()
    mix()
    beds()
  }
  function open(show) {
    mixer.hidden = !show
    button.setAttribute('aria-expanded',String(show))
  }
  button.onclick = () => open(mixer.hidden)
  mute.onclick = () => { prefs.muted = !prefs.muted; change() }
  for (const slider of sliders) slider.oninput = () => {
    prefs[slider.dataset.bus] = slider.valueAsNumber
    if (slider.valueAsNumber) prefs.muted = false
    change()
  }
  function unlock(e) {
    if (playing() || e.target.closest('#btn-play,#btn-start-match,#btn-step,#btn-sound,#room-go,#room-continue')) enable(true)
  }
  document.addEventListener('click',e => {
    if (!mixer.contains(e.target) && !button.contains(e.target)) open(false)
    unlock(e)
  },true)
  document.addEventListener('keydown',e => {
    if (e.key === 'Escape' && !mixer.hidden) {
      e.preventDefault()
      open(false)
      button.focus()
      return
    }
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.target.matches('input,select,textarea,[contenteditable]')) return
    if (e.key.toLowerCase() === 'm') mute.click()
    else if (e.key === ' ' || playing()) enable(true)
  })
  document.addEventListener('visibilitychange',() => {
    if (document.hidden) silence()
    else if (playing()) enable(false)
    mix()
    beds()
    paint()
  })
  window.addEventListener('pagehide',silence)
  paint()
  if (!window.AudioContext) {
    button.disabled = true
    button.title = '此浏览器不支持游戏声音'
  }

  return function update(view, running, speed, mode) {
    const old = current
    current = scene(view,running,speed)
    const reset = mode === 'seek' || old?.id !== current.id
    if (reset || mode === 'pause' || (old?.playing && !running && !current.state.result)) {
      silence()
      if (reset) for (const name of Object.keys(offsets)) delete offsets[name]
    }
    if (playing()) enable(false)
    if (!ctx) return
    if (old?.playing !== running || reset) paint()
    if (!!old?.speech !== !!view.speech || old?.slow !== current.slow) mix()
    beds()
    if (!audible() || mode === 'seek' || ctx.state !== 'running') return
    if (!running && !(old?.playing && current.state.result)) return
    if (old?.turn !== current.turn) {
      for (const voice of voices) if (!voice.loop) stop(voice,voice.clip === 'howl' ? .72 : .24)
    }
    for (const cue of accents(old,current)) {
      if (prefs[cue.bus]) start({ ...cue, channel:cue.bus })
    }
  }
}
