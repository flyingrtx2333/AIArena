// One clock and one set of PCM samples for the browser and offline edits.
export const RATE = 48000

export function turnSounds(events, result) {
  const cues = []
  const add = (at, clip, pan = 0) => cues.push({ at, clip, pan })
  const side = (seat) => ({ A: -0.38, B: 0.38, C: -0.2, D: 0.2 })[seat] || 0
  // All seats drop together. Layer only one transient, even in a four-way match.
  if (events.some((e) => e.type === 'place')) {
    add(0.34, 'drop')
    add(0.56, 'lock')
  }
  const clears = events.filter((e) => e.type === 'clear')
  if (clears.length) {
    const strongest = clears.reduce((a, b) => (a.lines >= b.lines ? a : b))
    add(0.61, 'clear' + strongest.lines, clears.length > 1 ? 0 : side(strongest.seat))
    const combo = clears.find((e) => e.combo >= 2)
    if (combo) add(0.76, 'combo', side(combo.seat))
    const attack = clears.find((e) => e.garbage && e.target)
    if (attack) add(0.69, 'send', side(attack.seat))
  }
  const hit = events.find((e) => e.type === 'garbage_in')
  if (hit) add(0.8, 'hit', side(hit.seat))
  if (events.some((e) => e.type === 'ko')) add(hit ? 0.82 : 0.56, 'ko')
  if (result) add(1, 'finish')
  return cues.sort((a, b) => a.at - b.at)
}

// Short pitched transients leave room for voices. Fixed noise seed for repeatable exports.
export function synth(clip) {
  const out = new Float32Array(Math.round(RATE * (clip === 'finish' ? 1.15 : 0.55)))
  let seed = 712
  function note(at, seconds, hz, end, volume, noise = 0) {
    let phase = 0,
      last = 0
    const offset = Math.round(at * RATE)
    for (let i = 0; i < Math.floor(seconds * RATE); i++) {
      const t = i / RATE,
        u = t / seconds
      phase += (Math.PI * 2 * hz * (end / hz) ** u) / RATE
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      const rnd = seed / 2147483648 - 1
      const a = Math.min(1, t * 500, (seconds - t) * 120) * Math.exp(-4 * u)
      out[i + offset] += volume * a * (Math.sin(phase) + 0.18 * Math.sin(2 * phase) + noise * (rnd - last))
      last = rnd
    }
  }
  function bells(notes, spacing, volume, duration) {
    notes.forEach((m, i) => {
      const f = 440 * 2 ** ((m - 69) / 12)
      note(i * spacing, duration, f, f, volume)
      note(i * spacing, duration * 0.46, f * 3.01, f * 3, volume * 0.12)
    })
  }
  switch (clip) {
    case 'drop':
      note(0, 0.102, 630, 110, 0.048, 0.26)
      break
    case 'lock':
      note(0, 0.104, 180, 64, 0.35)
      note(0, 0.033, 1230, 570, 0.13, 0.42)
      break
    case 'combo':
      bells([88, 91, 96], 0.047, 0.13, 0.18)
      break
    case 'send':
      note(0, 0.17, 303, 1350, 0.12, 0.16)
      break
    case 'hit':
      note(0, 0.26, 98, 41, 0.45)
      note(0.007, 0.11, 246, 89, 0.13, 0.59)
      break
    case 'ko':
      note(0, 0.45, 332, 49, 0.3)
      break
    case 'finish':
      bells([72, 76, 79, 84, 88, 91], 0.09, 0.23, 0.65)
      break
    case 'on':
      bells([76, 84], 0.065, 0.14, 0.22)
      break
    default:
      if (!/^clear[1-4]$/.test(clip)) throw new Error('Unknown effect ' + clip)
      bells([72, 79, 84, 88, 91].slice(0, 1 + Number(clip.at(-1))), 0.055, 0.23, 0.29)
  }
  return out
}

export function gameSound(button) {
  let enabled = true,
    ctx
  try {
    enabled = localStorage.getItem('tetris-muted') !== 'yes'
  } catch {}
  const buffers = new Map(),
    active = new Set()
  const label = () => {
    button.title = enabled ? '关闭音效' : '开启音效'
    button.setAttribute('aria-pressed', String(enabled))
  }
  function unlock() {
    if (!enabled || !window.AudioContext) return
    ctx ??= new AudioContext()
    if (ctx.state === 'suspended') ctx.resume().catch(() => {})
  }
  function silence() {
    for (const node of active) node.stop()
    active.clear()
  }
  function play({ clip, pan = 0 }) {
    if (!enabled || document.hidden || ctx?.state !== 'running') return
    if (!buffers.has(clip)) {
      const data = synth(clip)
      const buffer = ctx.createBuffer(1, data.length, RATE)
      buffer.copyToChannel(data, 0)
      buffers.set(clip, buffer)
    }
    const source = ctx.createBufferSource()
    source.buffer = buffers.get(clip)
    const output = ctx.createStereoPanner()
    output.pan.value = pan
    source.connect(output).connect(ctx.destination)
    active.add(source)
    source.onended = () => active.delete(source)
    source.start()
  }
  label()
  button.disabled = !window.AudioContext
  document.addEventListener('pointerdown', unlock)
  document.addEventListener('keydown', unlock)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) silence()
  })
  button.onclick = () => {
    enabled = !enabled
    try {
      localStorage.setItem('tetris-muted', enabled ? 'no' : 'yes')
    } catch {}
    label()
    if (!enabled) return silence()
    unlock()
    ctx
      ?.resume()
      .then(() => play({ clip: 'on' }))
      .catch(() => {})
  }
  return { play, silence }
}
