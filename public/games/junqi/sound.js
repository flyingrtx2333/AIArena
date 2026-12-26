const storage = 'arena.junqi.sound'
const clips = ['deploy', 'march', 'pick', 'place', 'clash', 'flag', 'victory', 'defeat']

export function createSound() {
  const $ = (id) => document.getElementById(id)
  const button = $('btn-sound'),
    panel = $('sound-panel'),
    mute = $('mute')
  const sliders = [...panel.querySelectorAll('input')]
  const prefs = { music: 40, effects: 68, muted: false }
  try {
    const saved = JSON.parse(localStorage.getItem(storage))
    if (saved) {
      prefs.muted = saved.muted === true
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
    track,
    origin,
    offset = 0,
    generation = 0
  let level = 0,
    preview = false,
    away = false
  const audible = () => !away && !document.hidden && !prefs.muted
  const ready = () => audible() && ctx?.state === 'running'
  const volume = () => ((level || (preview ? 1 : 0)) * prefs.music) / 100

  function paint() {
    const locked = !!level && audible() && ctx?.state !== 'running' && !!(prefs.music || prefs.effects)
    const off = prefs.muted || !(prefs.music || prefs.effects)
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
    const now = ctx.currentTime
    effectsBus.gain.setTargetAtTime(ready() ? prefs.effects / 100 : 0, now, 0.01)
    if (!ready() || !prefs.effects) clear()
    const gain = ready() ? volume() : 0
    musicBus.gain.setTargetAtTime(gain, now, gain ? 0.14 : 0.035)
    // Leave room for the four seats during setup, then open up the score.
    tone.frequency.setTargetAtTime(level > 0 && level < 1 ? 2400 : 18000, now, 0.19)
    if (!gain && track) {
      offset = (now - origin) % track.buffer.duration
      track.stop(now + 0.12)
      track = null
    }
    if (!gain || track) return
    const buffer = await load('strategy')
    if (!buffer || track || !ready() || !volume()) return
    track = ctx.createBufferSource()
    track.buffer = buffer
    track.loop = true
    track.connect(musicBus)
    origin = ctx.currentTime - offset
    track.start(ctx.currentTime, offset)
  }

  function unlock() {
    if (!audible() || !(prefs.music || prefs.effects) || !window.AudioContext) return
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

  function clear() {
    generation++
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

  async function cue(name, gain = 1, rate = 1, pan = 0, delay = 0) {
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
    voice.start(Math.max(at, ctx.currentTime))
  }

  function music(next) {
    if (level === next) return
    level = next
    if (level && !ctx) unlock()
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
      if (!ready()) unlock()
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
    if (ms < 130) return
    const path = event.path
    const ticks = Math.min(3, path.length - 1, Math.floor(ms / 100))
    for (let i = 0; i < ticks; i++) {
      const station = path[Math.floor((i * (path.length - 1)) / ticks)]
      cue('pick', i ? 0.2 : 0.42, 1.24 + i * 0.12, points[station][0] / 14, (ms * i) / ticks / 1000)
    }
  }

  function land(state, points, viewer) {
    const event = state.log[0]
    const pan = points[event.path.at(-1)][0] / 14
    const trade = event.outcome === '同归于尽'
    cue('place', 0.95, event.enemy ? 0.88 : 1 + ((state.turn % 3) - 1) * 0.045, pan)
    if (event.enemy) duck(0.19)
    if (event.enemy) cue('clash', trade ? 1 : 0.78, trade ? 0.72 : event.outcome === '失利' ? 0.86 : 1.06, pan, 0.025)
    if (state.result) {
      const won = !viewer || state.winner?.split(',').includes(viewer)
      cue(!state.winner ? 'flag' : won ? 'victory' : 'defeat', 0.84, 1, 0, 0.24)
    } else if (Object.keys(event.out).length) {
      cue('flag', 0.8, 0.82, pan, 0.12)
      cue('victory', 0.63, 1.14, pan, 0.25)
    } else if (event.reveal.length) cue('flag', 0.7, 1.12, pan, 0.12)
  }
  return { music, travel, land, cue, clear, duck }
}
