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
}
const clamp = (x, lo, hi) => Math.max(lo, Math.min(x, hi))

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
      const ready = fetch('/games/moto/audio/' + name + '.mp3')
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
  function fade(v) {
    const now = ctx.currentTime
    v.gain.gain.cancelScheduledValues(now)
    target(v.gain.gain, 0, 0.009)
    v.source.stop(now + 0.055)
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
    const buffer = buffers.get(music ? name : 'paddock')
    if (!buffer) return
    let v = loops.get(key)
    if (v && v.name !== name) {
      fade(v)
      loops.delete(key)
      v = null
    }
    if (!v) {
      if (!music && level < 0.001) return
      const source = ctx.createBufferSource(),
        gain = ctx.createGain()
      const [start, length] = music ? [0, name === 'overdrive' ? 15 : 60] : bank[name]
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
      source.start(now, start + offset)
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
    const buffer = buffers.get('paddock')
    if (!buffer || !bank[name] || shots.size >= 18 || level < 0.001) return
    const [at, duration] = bank[name]
    const source = ctx.createBufferSource(),
      gain = ctx.createGain(),
      side = ctx.createStereoPanner()
    source.buffer = buffer
    source.playbackRate.value = pitch
    side.pan.value = clamp(pan, -1, 1)
    gain.gain.value = level
    source.connect(side).connect(gain).connect(buses[bus])
    const voice = { source, gain }
    shots.add(voice)
    source.onended = () => shots.delete(voice)
    source.start(ctx.currentTime, at, duration)
  }
  return { prepare, levels, begin, end, loop, shot, stop, has: (name) => buffers.has(name) }
}
