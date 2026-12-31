import { contactVoices } from './contact-audio.js'

// The mono bank has 72 ms of wraparound audio either side of each loop.
// Positions and durations are in seconds so decoding at 44.1 or 48 kHz works.
const bank = {
  sport: [0.072, 2],
  power: [2.216, 2],
  light: [4.36, 2],
  wind: [6.504, 3.5],
  rubber: [10.148, 3.5],
  skid: [13.792, 3.5],
  grit: [17.436, 3.5],
  steel: [21.08, 3.5],
  rain: [24.724, 3.5],
  surf: [28.368, 3.5],
  snow: [32.012, 3.5],
  city: [35.656, 3.5],
  fans: [39.3, 2.8],
  birds: [42.244, 0.85],
  horn: [43.238, 0.85],
  spray: [44.232, 0.85],
  boost: [45.226, 0.85],
  air: [46.22, 0.85],
  boot: [47.214, 0.245],
  shift: [47.603, 0.245],
  kick: [47.992, 0.245],
  block: [48.381, 0.245],
  land: [48.77, 0.52],
  bat: [49.434, 0.52],
  chain: [50.098, 0.52],
  bump: [50.762, 0.52],
  cough: [51.426, 0.52],
  start: [52.09, 1.17],
  rail: [53.404, 1.17],
  crash: [54.718, 1.17],
  thunder: [56.032, 3.85],
  sedan: [60.026, 1.5],
  diesel: [61.67, 1.5],
  plenum: [63.314, 1.5],
  scrub: [64.958, 1.75],
  overrun: [66.852, 0.39],
  passby: [67.386, 0.61],
  fabric: [68.14, 0.48],
  dent: [68.764, 0.51],
}
const clamp = (x, lo, hi) => Math.max(lo, Math.min(x, hi))

// Keep the race audible on a cold, slow connection. Short local voices share
// the main mixer, gear ratios and 128 bpm clock until each bank has decoded.
function warmup(ctx) {
  const wave = (cycles) => Math.sin(2 * Math.PI * cycles)
  const noise = () => Math.random() * 2 - 1
  function voice(seconds, sample) {
    const buffer = ctx.createBuffer(1, 16000 * seconds, 16000)
    const pcm = buffer.getChannelData(0)
    for (let i = 0; i < pcm.length; i++) pcm[i] = sample(i / 16000)
    return buffer
  }
  let low = 0,
    high = 0,
    body = 0
  const wind = voice(1, (t) => {
    high += (noise() - high) * 0.22
    low += (high - low) * 0.024
    return (high - low) * (0.84 + 0.14 * wave(3 * t))
  })
  const engine = voice(1, (t) => {
    const cycle = 40 * t + 0.014 * wave(t * 3)
    const pulse = cycle % 1
    body += (noise() - body) * 0.24
    return (
      0.21 * wave(4 * cycle) +
      0.14 * wave(2 * cycle) +
      0.12 * wave(5 * cycle) +
      (0.28 * wave(12 * cycle) + 0.37 * body) * Math.exp(-4 * pulse) +
      0.21 * body
    )
  })
  const hit = voice(
    0.25,
    (t) => (0.78 * wave(76 * t + 1.4 * (1 - Math.exp(-119 * t))) + 0.51 * noise()) * Math.exp(-25 * t),
  )
  const beat = voice(7.5, (t) => {
    const b = (t * 128) / 60,
      u = b % 1,
      half = u % 0.5
    const note = b < 8 ? 41.203 : 32.703
    const bass = wave((2 * note * half * 60) / 128 + 0.13 * wave((4 * note * half * 60) / 128))
    const kick = wave(23 * u + 2 * (1 - Math.exp(-37 * u))) * Math.exp(-6 * u)
    const snare = (b % 2 >= 1 ? 0.56 : 0.09) * Math.exp(-19 * u)
    return 0.78 * kick + 0.34 * bass * wave(half) ** 2 + noise() * (snare + 0.22 * Math.exp(-51 * half))
  })
  return { engine, wind, hit, beat }
}

export function mixer(ctx) {
  const output = ctx.createGain()
  const limiter = ctx.createDynamicsCompressor()
  limiter.threshold.value = -10
  limiter.knee.value = 9
  limiter.ratio.value = 6
  limiter.attack.value = 0.004
  limiter.release.value = 0.18
  output.gain.value = 0
  output.connect(limiter).connect(ctx.destination)
  const buses = {}
  const scene = ctx.createBiquadFilter()
  scene.type = 'lowpass'
  scene.frequency.value = 18000
  scene.connect(output)
  const room = ctx.createGain()
  room.gain.value = 0
  // Surface spacing, high frequency cutoff and decay per reflection. Feed
  // forward only. Disconnect all delayed paths together on a seek or pause.
  const profiles = {
    city: [0.039, 4900, 0.63],
    pass: [0.138, 3200, 0.68],
    coast: [0.085, 3500, 0.37],
    snow: [0.11, 1400, 0.48],
    forest: [0.052, 2100, 0.42],
    dunes: [0.085, 1850, 0.26],
  }
  let profile
  const reflections = []
  function reflect() {
    const [time, cutoff, decay] = profile
    for (const [i, ratio] of [1, 1.63, 2.84, 4.22].entries()) {
      const tap = ctx.createDelay(0.65),
        side = ctx.createStereoPanner(),
        wall = ctx.createBiquadFilter(),
        wet = ctx.createGain()
      tap.delayTime.value = time * ratio
      wall.frequency.value = cutoff / (1 + 0.32 * i)
      side.pan.value = i % 2 ? 0.67 : -0.67
      wet.gain.value = decay ** i
      room.connect(tap).connect(wall).connect(side).connect(wet).connect(scene)
      reflections.push(wet)
    }
  }
  for (const name of ['engine', 'ambient', 'fx', 'music']) {
    const bus = (buses[name] = ctx.createGain())
    bus.connect(name === 'music' ? output : scene)
    if (name === 'engine' || name === 'fx') bus.connect(room)
  }
  const intro = warmup(ctx)
  const contacts = contactVoices(ctx)
  const buffers = new Map(),
    pending = new Map(),
    loops = new Map(),
    shots = new Set()
  let track,
    downbeat = 0,
    active = false,
    master = 0.8
  const target = (param, value, tau = 0.045) => param.setTargetAtTime(value, ctx.currentTime, tau)
  function levels(values) {
    master = values.master / 100
    for (const name in buses) target(buses[name].gain, values[name] / 100)
    if (active) target(output.gain, master, 0.013)
  }
  function load(name) {
    if (buffers.has(name)) return Promise.resolve()
    if (!pending.has(name)) {
      const url = '/games/moto/audio/' + name + '.mp3'
      const ready = fetch(name === 'paddock' ? url + '?v=2' : url)
        .then((r) => {
          if (!r.ok) throw Error('Audio ' + r.status)
          return r.arrayBuffer()
        })
        .then((x) => ctx.decodeAudioData(x))
        .then((buffer) => {
          if (name === 'paddock' || name === 'overdrive' || name === 'podium' || name === track)
            buffers.set(name, buffer)
        })
        .finally(() => pending.delete(name))
      pending.set(name, ready)
    }
    return pending.get(name)
  }
  function prepare(name, world) {
    profile = profiles[world] || profiles.pass
    if (track !== name) {
      if (track) buffers.delete(track)
      track = name
    }
    // A missing music stem must not silence the engines or stop playback.
    return Promise.allSettled([load('paddock'), load(name), load('overdrive'), load('podium')])
  }
  function fade(v, tau = 0.009) {
    const now = ctx.currentTime
    v.gain.gain.cancelScheduledValues(now)
    target(v.gain.gain, 0, tau)
    v.source.stop(now + 6 * tau)
  }
  function stop() {
    if (!active) return
    target(output.gain, 0, 0.008)
    for (const v of loops.values()) fade(v)
    for (const v of shots) fade(v)
    room.disconnect()
    for (const wet of reflections) wet.disconnect()
    reflections.length = 0
    shots.clear()
    loops.clear()
    active = false
  }
  function begin(t, cut, phone, aerial, reflection) {
    if (cut) stop()
    if (!active) {
      reflect()
      downbeat = ctx.currentTime - t
      target(output.gain, master, 0.031)
      active = true
    }
    target(room.gain, reflection, 0.23)
    target(scene.frequency, phone ? 3150 : aerial ? 4100 : 17800, 0.11)
    for (const v of loops.values()) v.used = false
  }
  function end() {
    for (const [key, v] of loops) {
      if (!v.used) {
        fade(v)
        loops.delete(key)
      }
    }
  }
  function loop(key, name, bus, level, pitch = 1, pan = 0, filter = 15000, position = null) {
    const music = bus === 'music'
    const full = buffers.get(music ? name : 'paddock')
    if (!full && ['horn', 'plenum', 'scrub'].includes(name)) return
    const buffer =
      full ||
      (music
        ? key === 'backing'
          ? intro.beat
          : null
        : ['sport', 'power', 'light', 'sedan', 'diesel'].includes(name)
          ? intro.engine
          : intro.wind)
    if (!buffer) return
    let v = loops.get(key)
    if (v && (v.name !== name || v.source.buffer !== buffer)) {
      fade(v, v.name === name ? (music ? 0.15 : 0.038) : 0.009)
      loops.delete(key)
      v = null
    }
    if (!v) {
      if (!music && level < 0.001) return
      const source = ctx.createBufferSource(),
        gain = ctx.createGain()
      const [start, length] = !full
        ? [0, buffer.duration]
        : music
          ? [0, name === 'overdrive' ? 15 : 60]
          : bank[name]
      source.buffer = buffer
      source.loop = position == null
      source.loopStart = start
      source.loopEnd = Math.min(start + length, buffer.duration)
      source.playbackRate.value = pitch
      gain.gain.value = 0
      gain.connect(buses[bus])
      v = { name, source, gain }
      if (music) source.connect(gain)
      else {
        v.pan = ctx.createStereoPanner()
        v.pan.pan.value = clamp(pan, -1, 1)
        v.tone = ctx.createBiquadFilter()
        v.tone.frequency.value = filter
        v.tone.Q.value = -3
        source.connect(v.tone).connect(v.pan).connect(gain)
      }
      const now = ctx.currentTime
      const offset = position ?? (music ? (now - downbeat) % length : Math.random() * length)
      // An approaching horn can play faster than real time. Stop at its bank
      // boundary even if the next render is delayed by a slow frame.
      if (position == null) source.start(now, start + offset)
      else source.start(now, start + offset, Math.max(0, source.loopEnd - start - offset))
      loops.set(key, v)
    }
    v.used = true
    target(v.gain.gain, level, position != null ? 0.028 : music ? 0.15 : 0.038)
    if (!music) {
      target(v.source.playbackRate, pitch, 0.047)
      target(v.pan.pan, clamp(pan, -1, 1), 0.039)
      target(v.tone.frequency, filter, 0.085)
    }
  }
  function shot(name, level, pan = 0, pitch = 1, bus = 'fx') {
    const contact = contacts.get(name)
    const buffer = contact || buffers.get('paddock')
    if ((!contact && !bank[name]) || shots.size >= 18 || level < 0.001) return
    if (
      !buffer &&
      !['crash', 'rail', 'bump', 'kick', 'block', 'land', 'bat', 'chain', 'shift', 'dent', 'fabric'].includes(
        name,
      )
    )
      return
    const [at, duration] = contact ? [0, contact.duration] : buffer ? bank[name] : [0, intro.hit.duration]
    const source = ctx.createBufferSource(),
      gain = ctx.createGain(),
      side = ctx.createStereoPanner()
    source.buffer = buffer || intro.hit
    source.playbackRate.value = pitch
    side.pan.value = clamp(pan, -1, 1)
    gain.gain.value = level
    if (contact) {
      // Soft and distant contacts lose their top end before the low thud.
      const tone = ctx.createBiquadFilter()
      tone.frequency.value = 780 + Math.min(1, level * 1.4) * 5100
      tone.Q.value = -5
      source.connect(tone).connect(side)
    } else source.connect(side)
    side.connect(gain).connect(buses[bus])
    const voice = { source, gain }
    shots.add(voice)
    source.onended = () => shots.delete(voice)
    source.start(ctx.currentTime, at, duration)
  }
  return { prepare, levels, begin, end, loop, shot, stop, has: (name) => buffers.has(name) }
}
