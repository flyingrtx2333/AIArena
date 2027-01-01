// Offline, deterministic mono voices. Excite the metal at several times as
// the fairing, exhaust and loose parts touch down. Cloth and boots have no
// ringing modes. Identical sounds are available before the music bank loads.
const rate = 24000
const tau = 2 * Math.PI
const { sin, cos, exp, min, max } = Math
const ramp = (t) => min(1, max(0, t))

// Short, irregular contacts driving a damped panel. No full-band impulse.
function plate(pcm, start, frequency, decay, amplitude) {
  const omega = (tau * frequency) / rate
  const r = exp(-1 / (decay * rate))
  const a = 2 * r * cos(omega)
  let x = 0,
    y = 0
  const first = Math.floor(start * rate)
  const last = min(pcm.length, first + Math.ceil(5 * decay * rate))
  let value = sin(omega)
  for (let i = first; i < last; i++) {
    y = x
    x = value
    value = a * x - r * r * y
    pcm[i] += x * amplitude * ramp((i - first) / 120)
  }
}

export function contactVoices(ctx) {
  const bank = new Map()
  let seed = 331
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const noise = () => 2 * random() - 1
  function voice(name, length, fill) {
    const buffer = ctx.createBuffer(1, Math.ceil(rate * length), rate)
    const pcm = buffer.getChannelData(0)
    fill(pcm)
    for (let i = 0; i < pcm.length; i++)
      pcm[i] = Math.tanh(pcm[i]) * ramp(i / 185) * ramp((pcm.length - i) / 550)
    bank.set(name, buffer)
  }

  // A rolling bed of surface noise with a separate low-frequency weight.
  function rub(pcm, duration, weight, grain, brightness) {
    let low = 0,
      mid = 0,
      high = 0,
      pressure = 0
    for (let i = 0; i < pcm.length; i++) {
      const t = i / rate
      const n = noise()
      high += brightness * (n - high)
      mid += 0.12 * (high - mid)
      low += 0.023 * (mid - low)
      pressure += 0.006 * (noise() - pressure)
      const load = ramp(t / 0.038) * ramp((duration - t) / (0.63 * duration))
      const drag = load * (high - mid) * (0.36 + min(1.15, Math.abs(pressure) * 11))
      pcm[i] += grain * drag + weight * (low + 0.12 * mid) * ramp(t / 0.023) * exp(-t / 0.116)
    }
  }
  for (const name of ['crash', 'rail', 'bump', 'dent', 'lift']) {
    const heavy = name === 'crash',
      rail = name === 'rail',
      lift = name === 'lift'
    const length = heavy ? 1.09 : rail ? 0.93 : lift ? 0.31 : 0.58
    voice(name, length, (pcm) => {
      rub(pcm, length * 0.84, lift ? 0.36 : heavy ? 2.5 : 1.31, heavy ? 0.76 : 0.44, rail ? 0.49 : 0.32)
      const modes = heavy
        ? [57, 122, 197, 376, 721]
        : rail
          ? [186, 418, 737, 1021, 1656]
          : name === 'bump'
            ? [112, 168, 252, 524, 803]
            : [148, 282, 548, 907, 1631]
      for (let j = 0; j < modes.length; j++) {
        const sustain = rail ? 0.245 : lift ? 0.045 : heavy ? 0.082 : 0.111
        plate(
          pcm,
          0.009 + j * 0.003,
          modes[j],
          sustain * (1 - 0.09 * j),
          (0.25 - 0.033 * j) * (lift ? 0.52 : 1),
        )
      }
      // Subsequent contact points get smaller, brighter and farther apart.
      for (let t = 0.027; t < length * 0.77; t += 0.009 + random() * (0.028 + 0.12 * t)) {
        const load = (1 - t / length) ** 1.6
        const freq = modes[1 + Math.floor(random() * 4)] * (0.82 + random() * 0.55)
        plate(pcm, t, freq, 0.027 + random() * 0.074, load * (0.06 + random() * 0.13))
        if (heavy || rail)
          plate(pcm, t + 0.017, 1320 + random() * 2410, 0.023 + random() * 0.069, load * 0.093)
      }
    })
  }
  voice('fabric', 0.56, (pcm) => {
    rub(pcm, 0.48, 1.87, 0.46, 0.19)
    plate(pcm, 0.015, 63, 0.056, 0.34)
    plate(pcm, 0.074, 117, 0.041, 0.11)
  })
  voice('boot', 0.215, (pcm) => {
    rub(pcm, 0.175, 1.07, 0.46, 0.22)
    plate(pcm, 0.013, 126, 0.032, 0.26)
  })
  // Starter motor under variable compression, winding down without firing.
  voice('cough', 0.48, (pcm) => {
    let phase = 0,
      brush = 0
    for (let i = 0; i < pcm.length; i++) {
      const t = i / rate
      const drive = ramp(t / 0.045) * ramp((0.48 - t) / 0.118)
      const load = sin(t * 36)
      brush += 0.32 * (noise() - brush)
      phase += (tau * (46 + 13 * drive + 6 * load)) / rate
      pcm[i] =
        drive *
        (0.68 + 0.26 * load) *
        (0.21 * sin(phase) + 0.17 * sin(3 * phase) + 0.14 * sin(9 * phase) + brush * 0.58)
    }
  })
  // Short prop accents with their own pitch envelope, even before the MP3s load.
  voice('clang', 0.58, (pcm) => {
    rub(pcm, 0.1, 1.3, 0.58, 0.5)
    for (const hz of [406, 738, 1197, 1914]) plate(pcm, 0, hz, 0.135, 0.27)
  })
  voice('slap', 0.24, (pcm) => {
    rub(pcm, 0.087, 2.3, 1.2, 0.88)
    plate(pcm, 0.006, 184, 0.039, 0.55)
  })
  for (const name of ['spring', 'squeak', 'pop']) {
    voice(name, 0.46, (pcm) => {
      rub(pcm, 0.104, 1.6, 0.35, 0.53)
      let phase = 0
      for (let i = 0; i < pcm.length; i++) {
        const t = i / rate
        const hz = name === 'spring' ? 265 + 144 * cos(58 * t) * exp(-5 * t)
          : name === 'squeak' ? 618 + 420 * sin(16 * t) : 123 + 720 * ramp(t / 0.103) ** 2
        phase += tau * hz / rate
        pcm[i] += ramp(t / 0.009) * exp(-(name === 'pop' ? 23 : 8) * t) * (0.57 * sin(phase) + 0.15 * sin(2 * phase))
      }
    })
  }
  return bank
}
