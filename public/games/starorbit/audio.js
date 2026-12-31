// Original score in D minor. The audio clock runs independently of replay speed.
const chords = [
  [38, 57, 62, 65, 76], [34, 53, 62, 69, 72], [41, 57, 60, 67, 76], [36, 55, 62, 64, 72],
  [38, 53, 60, 69, 76], [31, 55, 62, 65, 70], [34, 53, 60, 65, 69], [33, 52, 59, 62, 69],
]
const notes = [3, 2, 4, 2, 1, 2, 3, 2, 4, 3, 2, 1, 3, 2, 1, 2]
const hz = midi => 440 * 2 ** ((midi - 69) / 12)
const key = 'starorbit.audio'
const prefs = { music: 36, fx: 56, muted: false }
try {
  const saved = JSON.parse(localStorage.getItem(key))
  if (saved) {
    for (const k of ['music', 'fx']) if (Number.isFinite(saved[k])) prefs[k] = Math.max(0, Math.min(100, saved[k]))
    prefs.muted = saved.muted === true
  }
} catch {}
let ctx, music, musicLevel, fx, noise, timer, next = 0, beat = 0, tension = false, lastDay

function connect(source, bus, at, level, attack, length, pan) {
  const gain = ctx.createGain(), stereo = ctx.createStereoPanner()
  stereo.pan.value = pan
  gain.gain.setValueAtTime(0, at)
  gain.gain.linearRampToValueAtTime(level, at + attack)
  if (length > 5) gain.gain.linearRampToValueAtTime(level * .68, at + 4.6)
  gain.gain.exponentialRampToValueAtTime(.00001, at + length)
  source.connect(gain).connect(stereo).connect(bus)
}
function tone(bus, at, start, level, length, pan = 0, attack = .009, end = start, wave = 'sine') {
  const osc = ctx.createOscillator()
  osc.type = wave
  osc.frequency.setValueAtTime(start, at)
  if (end !== start) osc.frequency.exponentialRampToValueAtTime(end, at + length * .68)
  connect(osc, bus, at, level, attack, length, pan)
  osc.start(at)
  osc.stop(at + length)
}
function burst(at, freq, level, length, pan = 0, attack = .01, end = 90) {
  const src = ctx.createBufferSource(), filter = ctx.createBiquadFilter()
  src.buffer = noise
  filter.type = 'lowpass'
  filter.frequency.setValueAtTime(freq, at)
  filter.frequency.exponentialRampToValueAtTime(end, at + length)
  src.connect(filter)
  connect(filter, fx, at, level, attack, length, pan)
  src.start(at)
  src.stop(at + length)
}

// A diffuse stereo tail for the score only. The volume control sits after the
// return, so muting silences the room as well as the dry instruments.
function ambience(input, output) {
  const room = ctx.createConvolver(), wet = ctx.createGain()
  const impulse = ctx.createBuffer(2, Math.floor(ctx.sampleRate * 2.4), ctx.sampleRate)
  for (let c = 0; c < 2; c++) {
    const channel = impulse.getChannelData(c)
    let filtered = 0
    for (let i = 0; i < channel.length; i++) {
      filtered = .72 * filtered + .28 * (Math.random() * 2 - 1)
      channel[i] = filtered * (1 - i / channel.length) ** 4
    }
  }
  room.buffer = impulse
  wet.gain.value = .46
  input.connect(room).connect(wet).connect(output)
}

function score() {
  if (ctx.state !== 'running') return
  if (next < ctx.currentTime) next = ctx.currentTime + .025
  while (next <= ctx.currentTime + .25) {
    const i = beat % 16
    const chord = chords[Math.floor(beat / 16) % chords.length]
    const t = next
    if (!i) {
      tone(music, t, hz(chord[0]), .17, 9, 0, .65)
      for (let v = 1; v < 5; v++) {
        const f = hz(chord[v]), pan = v % 2 ? -.48 : .48
        tone(music, t, f, .079, 10, pan, 1.6)
        tone(music, t, f * 1.003, .045, 9.5, -pan, 2.1, f * .999, 'triangle')
      }
    }
    if (i % 4 === 0 || (tension && i % 2 === 0) || i === 11) {
      const f = hz(chord[notes[(i + Math.floor(beat / 32)) % 16]] + 12)
      tone(music, t, f, .049, 2.8, i % 8 ? .55 : -.55, .045)
      tone(music, t + .49, f / 2, .025, 2.3, i % 8 ? -.4 : .4, .075)
      if (!i || i === 8) tone(music, t, f * 2.004, .013, 2.5, -.32, .03)
    }
    if (tension) {
      tone(music, t, hz(chord[0] + (i % 4 ? 12 : 0)), i % 4 ? .086 : .14, .67, 0, .024, undefined, 'triangle')
      if ([0, 6, 8, 14].includes(i)) tone(music, t, 133, .24, .66, 0, .008, 37)
    }
    next += .34
    beat++
  }
}

function levels() {
  if (!ctx) return
  for (const [k, bus] of [['fx', fx], ['music', musicLevel]]) {
    bus.gain.setTargetAtTime(prefs.muted ? 0 : prefs[k] / 100, ctx.currentTime, .018)
  }
}
function unlock() {
  if (document.hidden || prefs.muted || (!prefs.music && !prefs.fx) || !window.AudioContext) return
  if (!ctx) {
    ctx = new AudioContext()
    const out = ctx.createDynamicsCompressor()
    out.threshold.value = -15
    out.ratio.value = 5
    out.connect(ctx.destination)
    music = ctx.createGain()
    fx = ctx.createGain()
    musicLevel = ctx.createGain()
    musicLevel.gain.value = fx.gain.value = 0
    music.connect(musicLevel).connect(out)
    ambience(music, musicLevel)
    fx.connect(out)
    noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
    const data = noise.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
    levels()
    ctx.onstatechange = schedule
  }
  if (ctx.state !== 'running') ctx.resume().catch(() => {})
  schedule()
}
function schedule() {
  clearInterval(timer)
  if (ctx.state !== 'running' || document.hidden || prefs.muted || !prefs.music) return
  score()
  timer = setInterval(score, 100)
}

function cue(kind, pan = 0) {
  if (ctx?.state !== 'running' || document.hidden || prefs.muted || !prefs.fx) return
  const t = ctx.currentTime + .008
  if (kind === 'fire') {
    tone(fx, t, 1520, .078, .42, pan, .005, 98, 'triangle')
    tone(fx, t + .09, 960, .026, .51, -pan, .01, 145)
    burst(t, 4300, .16, .26, pan)
  } else if (kind === 'hit' || kind === 'death') {
    const heavy = kind === 'death'
    burst(t, heavy ? 2100 : 3500, heavy ? .78 : .25, heavy ? 1.6 : .44, pan)
    tone(fx, t, heavy ? 128 : 208, heavy ? .38 : .15, heavy ? 1.1 : .36, pan, .008, 41)
    if (heavy) {
      burst(t + .13, 860, .52, 1.85, -pan, .09, 75)
      tone(fx, t + .08, 68, .21, 1.9, 0, .07, 32)
    }
  } else if (kind === 'move') {
    burst(t, 280, .41, 1.3, -.22, .4, 2500)
    tone(fx, t, 80, .105, 1.2, .2, .38, 316)
  } else {
    const motif = { battle: [50, 45], claim: [62, 69], signal: [76, 81],
      fall: [53, 50, 45], end: [50, 57, 62, 65, 69], draw: [57, 52, 50] }[kind]
    motif?.forEach((n, i) => tone(fx, t + i * .17, hz(n), .13, 1.65, 0, .024, undefined, 'triangle'))
  }
}

// One strategic cue per forward turn, regardless of polling and panel redraws.
export function soundDay(id, s, events, animate) {
  const battle = events.some(e => e.kind === 'battle')
  tension = !s.result && (battle || events.some(e => e.kind === 'war' || e.kind === 'race'))
  if (animate && lastDay?.id === id && lastDay.turn + 1 === s.turn) {
    const kinds = new Set(events.map(e => e.kind))
    if (s.result) cue(s.result.winners ? 'end' : 'draw')
    else if (kinds.has('fall')) cue('fall')
    else if (kinds.has('war') || events.some(e => e.lane)) cue('battle')
    else if (kinds.has('broadcast') || kinds.has('mail') || kinds.has('race')) cue('signal')
    else if (kinds.has('claim')) cue('claim')
    else if (kinds.has('move')) cue('move')
    else if (battle) cue('battle')
  }
  lastDay = { id, turn: s.turn }
}

// Coalesce the entire salvo for each simulation tick, prioritising destruction.
export function combatSound({ shots, tracks }) {
  const ticks = new Map()
  for (const [start, end, src, dst, damage] of shots) {
    if (!ticks.has(start)) ticks.set(start, ['fire', src])
    if (damage) ticks.set(end, ['hit', dst])
  }
  for (const a of tracks) if (a.death) ticks.set(a.death, ['death', a.id])
  let previous = 0, played = -1
  return (time, moving) => {
    const tick = Math.floor(time)
    if (moving && tick > previous && tick - previous <= 4 && ctx && ctx.currentTime - played >= .09) {
      let hit
      for (let i = previous + 1; i <= tick; i++) {
        const event = ticks.get(i)
        if (event && (!hit || event[0] === 'death' || (event[0] === 'hit' && hit[0] === 'fire'))) hit = event
      }
      if (hit) {
        cue(hit[0], hit[1] % 2 ? -.27 : .27)
        played = ctx.currentTime
      }
    }
    previous = tick
  }
}

export function bindSound() {
  const panel = document.getElementById('sound-panel')
  const mute = document.getElementById('sound-mute')
  const main = document.querySelector('.sound-toggle')
  const local = main.cloneNode(true)
  document.getElementById('local-tags').after(local)
  const buttons = [main, local]
  function update() {
    const silent = prefs.muted || (!prefs.music && !prefs.fx)
    for (const b of buttons) {
      b.classList.toggle('silent', silent)
      b.title = silent ? '声音设置 · 已静音' : '声音设置'
      b.setAttribute('aria-label', b.title)
    }
    mute.setAttribute('aria-pressed', String(silent))
    mute.textContent = silent ? '开启声音' : '全部静音'
  }
  function save() {
    try { localStorage.setItem(key, JSON.stringify(prefs)) } catch {}
    update()
    levels()
    if (prefs.muted || (!prefs.music && !prefs.fx)) clearInterval(timer)
    else unlock()
  }
  function toggle(button) {
    panel.hidden = !button
    for (const b of buttons) b.setAttribute('aria-expanded', String(b === button))
    if (!button) return
    const rect = button.getBoundingClientRect()
    panel.style.top = rect.bottom + 9 + 'px'
    panel.style.left = Math.max(8, Math.min(rect.right - panel.offsetWidth, innerWidth - panel.offsetWidth - 8)) + 'px'
  }
  for (const b of buttons) {
    b.onclick = () => toggle(panel.hidden ? b : null)
    b.disabled = !window.AudioContext
  }
  for (const slider of panel.querySelectorAll('input')) {
    slider.value = prefs[slider.name]
    slider.oninput = () => {
      prefs[slider.name] = +slider.value
      prefs.muted = false
      save()
    }
    if (slider.name === 'fx') slider.onchange = () => cue('signal')
  }
  mute.onclick = () => {
    if (!prefs.music && !prefs.fx) {
      for (const slider of panel.querySelectorAll('input')) {
        slider.value = slider.defaultValue
        prefs[slider.name] = +slider.value
      }
      prefs.muted = false
    } else prefs.muted = !prefs.muted
    save()
  }
  window.addEventListener('pointerdown', e => {
    if (!panel.hidden && !e.target.closest('.sound-toggle, #sound-panel')) toggle(null)
    if (ctx?.state !== 'running') unlock()
  }, true)
  // Touch activation is delivered on pointerup in some mobile browsers.
  window.addEventListener('pointerup', () => {
    if (ctx?.state !== 'running') unlock()
  }, true)
  window.addEventListener('keydown', e => {
    if (!panel.hidden && e.key === 'Escape') {
      buttons.find(b => b.getAttribute('aria-expanded') === 'true')?.focus()
      toggle(null)
      e.stopPropagation()
    }
    if (ctx?.state !== 'running') unlock()
  }, true)
  window.addEventListener('resize', () => toggle(null))
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return
    if (document.hidden) {
      clearInterval(timer)
      ctx.suspend().catch(() => {})
    } else unlock()
  })
  update()
}
