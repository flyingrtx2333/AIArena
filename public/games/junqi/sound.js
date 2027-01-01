const storage = 'arena.junqi.sound'
// Prime only opening cues. Other clips share the on-demand cache in cue().
const clips = ['deploy', 'march', 'pick', 'slide', 'place']

function score(state, arranging) {
  if (arranging) return 'council'
  const exposed = Object.values(state.players).some((p) => !p.alive || p.revealed)
  return exposed || state.turn >= state.max_turns * 0.75 ? 'siege' : 'strategy'
}

// Full replay frames include hidden ranks. Only a public flag reveal can
// identify a fallen commander when watching through another army's eyes.
export function combatCue(event, before, viewer) {
  const visible = (i) => (!viewer || before[i][0] === viewer ? before[i].slice(1) : '')
  const attacker = visible(event.path[0])
  const defender = visible(event.path.at(-1))
  const trade = event.outcome === '同归于尽'
  const lost = event.outcome === '失利'
  const general = ((trade || lost) && attacker === '军长') || (!lost && defender === '军长')
  const officer = event.reveal.length ? '司令' : general ? '军长' : ''
  let impact = trade ? 'clash' : lost ? 'rebuff' : 'capture'
  if (attacker === '炸弹' || defender === '炸弹') impact = 'blast'
  else if (defender === '地雷') impact = event.outcome === '攻克' ? 'defuse' : 'mine'
  return { impact, officer }
}

export function createSound() {
  const $ = (id) => document.getElementById(id)
  const button = $('btn-sound'),
    panel = $('sound-panel'),
    mute = $('mute')
  const sliders = [...panel.querySelectorAll('input')]
  const roomVoice = $('room-voice'), speak = $('voice-switch'), status = $('voice-status')
  const prefs = { music: 40, effects: 68, speech: 90, spoken: false, muted: false }
  try {
    const saved = JSON.parse(localStorage.getItem(storage))
    if (saved) {
      prefs.muted = saved.muted === true
      prefs.spoken = saved.spoken === true
      for (const { id } of sliders) {
        if (Number.isInteger(saved[id]) && saved[id] >= 0 && saved[id] <= 100) prefs[id] = saved[id]
      }
    }
  } catch {}

  const samples = new Map(),
    voices = new Set()
  let ctx,
    musicBus,
    tone,
    emphasis,
    effectsBus,
    speechBus,
    track,
    theme = 'strategy',
    paused,
    generation = 0,
    signalUntil = 0
  let level = 0,
    preview = false,
    away = false
  const audible = () => !away && !document.hidden && !prefs.muted
  const ready = () => audible() && ctx?.state === 'running'
  const volume = () => ((level || (preview ? 1 : 0)) * prefs.music) / 100

  const voiced = () => !roomVoice.hidden && prefs.spoken && prefs.speech > 0
  const hasVolume = () => prefs.music || prefs.effects || voiced()

  function paint() {
    speak.setAttribute('aria-checked', String(prefs.spoken))
    const locked = !!level && audible() && ctx?.state !== 'running' && !!hasVolume()
    const off = prefs.muted || !hasVolume()
    button.classList.toggle('silent', off || locked)
    button.classList.toggle('locked', locked)
    button.title = locked ? '点击开启声音' : off ? '声音设置 · 已静音' : '声音设置'
    button.setAttribute('aria-label', button.title)
    mute.textContent = prefs.muted ? '取消静音' : '静音'
    mute.setAttribute('aria-pressed', String(prefs.muted))
    for (const input of sliders) {
      input.value = prefs[input.id]
      input.nextElementSibling.value = input.value + '%'
    }
  }

  function load(name) {
    if (!samples.has(name)) {
      const request = fetch(new URL('./audio/' + name + '.mp3', import.meta.url))
        .then((r) => {
          if (!r.ok) throw Error()
          return r.arrayBuffer()
        })
        .then((bytes) => ctx.decodeAudioData(bytes))
        .catch(() => {
          samples.delete(name)
          $('sound-error').hidden = false
          $('sound-error').textContent = '部分声音加载失败，请刷新重试'
        })
      samples.set(name, request)
    }
    return samples.get(name)
  }

  // Remember the playhead when a replay pauses. A late download must never
  // start another copy of the score after a seek, mute or tab change.
  async function mix() {
    paint()
    if (!ctx) return
    if (!ready() || !voiced()) stopDialogue()
    speechBus.gain.value = prefs.speech / 100
    const now = ctx.currentTime
    effectsBus.gain.setTargetAtTime(ready() ? prefs.effects / 100 : 0, now, 0.01)
    if (!ready() || !prefs.effects) clear()
    const gain = ready() ? volume() : 0
    musicBus.gain.setTargetAtTime(gain, now, gain ? 0.14 : 0.035)
    tone.frequency.setTargetAtTime(theme === 'council' ? 8200 : 18000, now, 0.19)
    if (!gain && track) {
      paused = { name: track.name, offset: (now - track.origin) % track.source.buffer.duration }
      track.source.stop(now + 0.12)
      track = null
    }
    if (!gain || track?.name === theme) return
    const name = theme
    const buffer = await load(name)
    if (!buffer || name !== theme || track?.name === name || !ready() || !volume()) return
    // Keep the current phrase audible until the next score has decoded.
    const at = ctx.currentTime
    const source = ctx.createBufferSource()
    const fade = ctx.createGain()
    source.buffer = buffer
    source.loop = true
    source.connect(fade).connect(musicBus)
    if (track) {
      track.fade.gain.setTargetAtTime(0, at, 0.28)
      track.source.stop(at + 1.4)
      fade.gain.setValueAtTime(0, at)
      fade.gain.setTargetAtTime(1, at, 0.36)
    }
    const offset = paused?.name === name ? paused.offset : 0
    paused = null
    track = { name, source, fade, origin: at - offset }
    source.start(at, offset)
  }

  function unlock() {
    if (!audible() || !hasVolume() || !window.AudioContext) return
    if (!ctx) {
      try {
        ctx = new AudioContext()
        const limiter = ctx.createDynamicsCompressor()
        limiter.threshold.value = -8
        limiter.knee.value = 6
        limiter.ratio.value = 8
        limiter.attack.value = 0.003
        limiter.release.value = 0.18
        limiter.connect(ctx.destination)
        musicBus = ctx.createGain()
        musicBus.gain.value = 0
        speechBus = ctx.createGain()
        speechBus.connect(limiter)
        effectsBus = ctx.createGain()
        tone = ctx.createBiquadFilter()
        tone.type = 'lowpass'
        tone.frequency.value = 18000
        tone.Q.value = -0.5
        emphasis = ctx.createGain()
        musicBus.connect(tone).connect(emphasis).connect(limiter)
        effectsBus.connect(limiter)
        ctx.onstatechange = mix
        if (prefs.effects) clips.forEach(load)
        mix()
      } catch {
        $('sound-error').hidden = false
        $('sound-error').textContent = '浏览器无法开启声音'
        return
      }
    }
    if (ctx.state === 'suspended') ctx.resume().catch(paint)
  }

  // Read only new public messages. A late reply can be inserted before a
  // newer message, so compare IDs rather than advancing a list offset.
  let match, seen = new Set(), pending = [], reading, speaking
  const deferred = new Set()
  function stopDialogue() {
    pending = []
    reading?.abort()
    speaking?.stop()
    status.hidden = true
  }

  function dialogue(room, key, onSpeech) {
    roomVoice.hidden = !room.canVoice
    const lines = room.state?.chat || []
    if (match !== room.match || roomVoice.hidden) {
      stopDialogue()
      deferred.clear()
      match = room.match
      seen = new Set(lines.map(key))
      paint()
      return
    }
    for (const line of lines) {
      const message = key(line)
      if (seen.has(message)) continue
      seen.add(message)
      if (!line.quip || room.seats[line.seat]?.human !== false || !ready() || !voiced()) continue
      pending.push({ line, onSpeech, request: { action: 'room_voice', id: room.id, match, message } })
    }
    pending = pending.slice(-4)
    for (const { request } of pending) deferred.add(request.message)
    if (!reading && pending.length) readLines()
  }

  async function readLines() {
    while (pending.length && ready() && voiced()) {
      const { line, request, onSpeech } = pending.shift()
      const job = reading = new AbortController()
      const timer = setTimeout(() => job.abort(), 12000)
      try {
        const response = await fetch('/api/rooms', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(request), signal: job.signal,
        })
        if (!response.ok || !response.headers.get('content-type')?.startsWith('application/octet-stream'))
          throw Error('语音暂不可用')
        const pcm = new Int16Array(await response.arrayBuffer())
        clearTimeout(timer)
        if (job.signal.aborted || !ready() || !voiced()) continue
        const audio = ctx.createBuffer(1, pcm.length, 24000)
        const output = audio.getChannelData(0)
        for (let i = 0; i < pcm.length; i++) output[i] = pcm[i] / 32768
        speaking = ctx.createBufferSource()
        speaking.buffer = audio
        speaking.connect(speechBus)
        status.hidden = true
        await new Promise(resolve => {
          // currentTime runs ahead of the speakers. Use the audible playhead
          // for both the avatar and the lifetime of its speech bubble.
          const latency = ctx.outputLatency || 0
          const start = ctx.currentTime
          const seconds = () => ctx.currentTime - start - latency
          speaking.onended = () => setTimeout(resolve, Math.max(0, audio.duration - seconds()) * 1000)
          speaking.start(start)
          const show = setTimeout(() => onSpeech(line, audio, seconds, job.signal), latency * 1000)
          job.signal.addEventListener('abort', () => {
            clearTimeout(show)
            speaking.onended = null
            resolve()
          }, { once: true })
        })
      } catch {
        if (!job.signal.aborted) {
          status.textContent = '本句配音不可用，已跳过'
          status.hidden = false
        }
      } finally {
        clearTimeout(timer)
        job.abort()
        reading = speaking = null
      }
    }
  }

  function clear() {
    generation++
    signalUntil = 0
    for (const voice of voices) voice.stop()
    voices.clear()
    if (emphasis) {
      emphasis.gain.cancelScheduledValues(ctx.currentTime)
      emphasis.gain.setTargetAtTime(1, ctx.currentTime, 0.05)
    }
  }

  function duck(seconds) {
    if (!ready() || !prefs.effects || !track) return
    const now = ctx.currentTime
    emphasis.gain.cancelScheduledValues(now)
    emphasis.gain.setTargetAtTime(0.45, now, 0.025)
    emphasis.gain.setTargetAtTime(1, now + seconds, 0.21)
  }

  async function cue(name, gain = 1, rate = 1, pan = 0, delay = 0, fadeAt = 0) {
    if (!ready() || !prefs.effects) return
    const at = ctx.currentTime + delay,
      token = generation
    const buffer = await load(name)
    if (!buffer || token !== generation || !ready() || ctx.currentTime - at > 0.35) return
    const voice = ctx.createBufferSource(),
      amp = ctx.createGain()
    voice.buffer = buffer
    voice.playbackRate.value = rate
    amp.gain.value = gain
    voice.connect(amp)
    if (pan && ctx.createStereoPanner) {
      const panner = ctx.createStereoPanner()
      panner.pan.value = pan
      amp.connect(panner).connect(effectsBus)
    } else amp.connect(effectsBus)
    voices.add(voice)
    voice.onended = () => voices.delete(voice)
    const start = Math.max(at, ctx.currentTime)
    if (fadeAt) amp.gain.setTargetAtTime(0, start + fadeAt, 0.03)
    voice.start(start)
  }

  function music(state, running, arranging) {
    const name = score(state, arranging)
    const next = !running || state.result ? 0 : arranging ? 0.78 : 0.7
    if (level === next && theme === name) return
    theme = name
    level = next
    // Wait for a user gesture before fetching or decoding music.
    mix()
  }

  function change() {
    try {
      localStorage.setItem(storage, JSON.stringify(prefs))
    } catch {}
    unlock()
    mix()
  }
  function toggle(open) {
    panel.hidden = !open
    button.setAttribute('aria-expanded', String(open))
    if (!open) {
      preview = false
      mix()
    }
  }
  button.onclick = () => toggle(panel.hidden)
  speak.onclick = () => {
    prefs.spoken = !prefs.spoken
    if (prefs.spoken) {
      prefs.muted = false
      prefs.speech ||= 90
    }
    change()
  }
  mute.onclick = () => {
    prefs.muted = !prefs.muted
    change()
    if (!prefs.muted) cue('pick', 0.6)
  }
  for (const input of sliders) {
    input.oninput = () => {
      prefs[input.id] = input.valueAsNumber
      if (input.valueAsNumber) prefs.muted = false
      if (input.id === 'music') preview = true
      change()
    }
    if (input.id === 'effects') input.onchange = () => cue('place', 0.92)
  }
  document.addEventListener(
    'click',
    (e) => {
      if (!panel.hidden && !panel.contains(e.target) && !button.contains(e.target)) toggle(false)
      if (!ready() && !e.target.closest('#btn-new')) unlock()
    },
    true,
  )
  document.addEventListener(
    'keydown',
    (e) => {
      if (!panel.hidden && e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        toggle(false)
        button.focus()
      } else if (!ready()) unlock()
    },
    true,
  )
  document.addEventListener('visibilitychange', mix)
  window.addEventListener('pagehide', () => {
    away = true
    mix()
  })
  window.addEventListener('pageshow', () => {
    away = false
    mix()
  })
  button.disabled = !window.AudioContext
  paint()

  function travel(event, points, ms) {
    if (ms < 90) return
    const path = event.path
    const gain = ctx?.currentTime < signalUntil ? 0.45 : 1
    const pan = points[path[0]][0] / 14
    if (path.length > 2 && ms >= 180) {
      cue('rail', 0.38 * gain, Math.min(1.9, 390 / ms), pan)
    }
    cue('slide', 0.21 * gain, Math.max(0.8, 165 / ms), pan, Math.max(0, ms - 190) / 1000)
  }

  function land(state, map, viewer, before, duration) {
    if (!ready() || !prefs.effects) return
    const event = state.log[0]
    const dst = event.path.at(-1)
    const pan = map.points[dst][0] / 14
    const fast = duration < 180
    const rate = 1 + ((state.turn % 3) - 1) * 0.055
    const gain = ctx.currentTime < signalUntil ? 0.42 : 1
    const { impact, officer } = event.enemy ? combatCue(event, before, viewer) : {}
    // Leave the trigger click before a mine, and clear the blast tail for the first drum.
    let delay = ({ blast: 0.25, mine: 0.34, rebuff: 0.36 })[impact] ?? (fast ? 0.09 : 0.18)
    if (!impact) {
      cue('place', gain, rate, pan)
      if (map.camps.includes(dst)) cue('shelter', 0.36 * gain, 1, pan, 0.055)
    } else if (impact === 'rebuff') {
      cue('place', gain, 0.76, pan)
      cue('rebuff', (fast ? 0.31 : 0.43) * gain, rate * (fast ? 1.21 : 1), pan, 0.045, officer ? 0.25 : 0)
    } else if (impact === 'defuse') {
      cue('defuse', gain, 1, pan)
      cue('shelter', 0.4 * gain, 1.3, pan, 0.11)
    } else {
      const strength = { capture: 0.86, clash: 1, blast: 0.52, mine: 0.66 }
      cue(impact, strength[impact] * gain, rate, pan, 0, officer ? delay - 0.08 : 0)
    }

    // Let the hit land first, then the two drum strokes, then the bugle.
    // A double knockout still gets only one signal. Keep it audible at 2×/4×.
    if (officer) {
      const commander = officer === '司令'
      cue('warning', commander ? 0.59 : 0.5, commander ? 1 : 1.17, 0, delay)
      delay += commander ? 0.39 : 0.34
    }
    if (event.reveal.length || (event.outcome === '夺旗' && !state.result)) {
      cue('flag', 0.41, fast ? 1.18 : 1, 0, delay, fast ? 0.37 : 0.49)
      delay += fast ? 0.45 : 0.57
    }
    if (state.result) {
      const won = !viewer || state.winner?.split(',').includes(viewer)
      cue(!state.winner ? 'march' : won ? 'victory' : 'defeat', 0.62, 1, 0, delay + 0.12)
    } else if (Object.keys(event.out).length && event.outcome !== '夺旗') {
      cue('defeat', 0.4, 1.2, 0, delay)
    }
    if (officer || event.outcome === '夺旗') {
      signalUntil = ctx.currentTime + delay
      duck(delay)
    } else if (impact && gain === 1) duck(impact === 'blast' ? 0.35 : 0.16)
  }
  // Audio device startup can block a click. Paint the silent picker first.
  // On browsers requiring a gesture, the Start button still resumes the context.
  function prime() {
    if (!ctx) requestAnimationFrame(() => setTimeout(unlock, 0))
  }
  return { music, travel, land, cue, clear, duck, dialogue, deferred, prime }
}
