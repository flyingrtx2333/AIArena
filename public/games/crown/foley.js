// Keep transient sounds on the same clock as damage. A multi-target swing
// has one heavy report and a short, spatially panned contact for each target.
let grain
function noise(context) {
  if (!grain || grain.sampleRate !== context.sampleRate) {
    grain = context.createBuffer(1, Math.round(context.sampleRate * 0.33), context.sampleRate)
    const samples = grain.getChannelData(0)
    for (let j = 0; j < samples.length; j++) samples[j] = Math.random() * 2 - 1
  }
  return grain
}

export function playCut(context, mix, cut, tt, speed = 1) {
  const heavy = cut.a === 8
  const span = (heavy ? 0.25 : 0.18) / speed
  const pan = context.createStereoPanner()
  // A broad sweep pans in the direction of the measured tip travel.
  const dir = cut.edge.at(-1)[3] - cut.edge[0][3] > 0 ? 1 : -1
  pan.pan.setValueAtTime(-0.32 * dir, tt)
  pan.pan.linearRampToValueAtTime(0.32 * dir, tt + span)
  pan.connect(mix)
  for (const tone of [1, 0.24]) {
    const breath = context.createBufferSource()
    breath.buffer = noise(context)
    breath.playbackRate.value = 0.32 / span
    const filter = context.createBiquadFilter()
    filter.type = 'bandpass'
    filter.Q.value = tone === 1 ? 1.13 : 0.56
    const pitch = (heavy ? 1180 : cut.a === 5 ? 1660 : 2780) * tone
    filter.frequency.setValueAtTime(pitch * 0.31, tt)
    filter.frequency.exponentialRampToValueAtTime(pitch, tt + span * 0.67)
    filter.frequency.exponentialRampToValueAtTime(pitch * 0.27, tt + span)
    const gain = context.createGain()
    gain.gain.setValueAtTime(0.0001, tt)
    gain.gain.linearRampToValueAtTime(tone === 1 ? 0.092 : 0.27, tt + span * 0.72)
    gain.gain.exponentialRampToValueAtTime(0.0001, tt + span)
    breath.connect(filter).connect(gain).connect(pan)
    breath.start(tt)
    breath.stop(tt + span)
  }
}

function impact(context, mix, data, e, tt, position) {
  const source = context.createBufferSource()
  const pan = context.createStereoPanner()
  pan.pan.value = position
  pan.connect(mix)
  const magic = e.a === 1 || e.a === 2,
    heavy = e.a === 8,
    arrow = e.a === 3
  const width = heavy ? 0.19 : magic ? 0.245 : 0.116
  const filter = context.createBiquadFilter()
  filter.type = 'bandpass'
  filter.Q.value = magic ? 3.2 : 0.83
  filter.frequency.setValueAtTime(magic ? 850 : arrow ? 4800 : 3300, tt)
  filter.frequency.exponentialRampToValueAtTime(magic ? 2900 : heavy ? 205 : 780, tt + width)
  const env = context.createGain()
  env.gain.setValueAtTime(0.001, tt)
  env.gain.exponentialRampToValueAtTime(0.235, tt + 0.003)
  env.gain.exponentialRampToValueAtTime(0.0001, tt + width)
  source.buffer = noise(context)
  source.connect(filter).connect(env).connect(pan)
  source.start(tt)
  source.stop(tt + width)
  function ring(start, end, amp, duration) {
    const note = context.createOscillator(),
      gain = context.createGain()
    note.frequency.setValueAtTime(start, tt)
    note.frequency.exponentialRampToValueAtTime(end, tt + duration)
    gain.gain.setValueAtTime(0.0001, tt)
    gain.gain.exponentialRampToValueAtTime(amp, tt + 0.003)
    gain.gain.exponentialRampToValueAtTime(0.0001, tt + duration)
    note.connect(gain).connect(pan)
    note.start(tt)
    note.stop(tt + duration)
  }
  if (data.events.find((x) => x.kind === 'hit' && x.t === e.t && x.a === e.a) === e)
    ring(heavy ? 126 : 185, heavy ? 33 : 55, heavy ? 0.22 : 0.13, heavy ? 0.34 : 0.15)
  if (!arrow && e.b !== 6) {
    const pitch = magic ? 870 : heavy ? 525 : 970 + e.b * 47
    ring(pitch, pitch * 0.94, 0.035, magic ? 0.52 : 0.29)
    ring(pitch * 2.52, pitch * 2.5, 0.018, 0.18)
  }
}

export function playEvent(context, mix, data, e, tt, position = 0) {
  if (e.kind === 'hit') return impact(context, mix, data, e, tt, position)
  const freq = { bell: 560, heal: 675, trace: 87, kill: 73, poison: 90, end: 360 }[e.kind]
  if (!freq) return
  const span = 1.4
  for (const r of [1, 1.49, 2.13]) {
    const note = context.createOscillator(),
      gain = context.createGain()
    note.type = 'sine'
    note.frequency.value = freq * r
    gain.gain.setValueAtTime(0.045 / r, tt)
    gain.gain.exponentialRampToValueAtTime(0.0001, tt + span)
    note.connect(gain).connect(mix)
    note.start(tt)
    note.stop(tt + span)
  }
}
