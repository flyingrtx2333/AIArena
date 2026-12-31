// Bake the wheel rhythm into the loop so it keeps time without a JS timer.
function carriage(ctx, output) {
  const rate = ctx.sampleRate
  const buffer = ctx.createBuffer(1, Math.round(2.8 * rate), rate)
  const samples = buffer.getChannelData(0)
  let rumble = 0
  for (let i = 0; i < samples.length; i++) {
    const t = i / rate
    rumble += (Math.random() * 2 - 1 - rumble) * (850 / rate)
    samples[i] = rumble * 0.095 + Math.sin(t * Math.PI * 100) * 0.006
  }
  for (const axle of [0, 0.7, 1.4, 2.1]) {
    for (const offset of [0, 0.115]) {
      const start = Math.round((axle + offset) * rate)
      for (let i = 0; i < rate * 0.18; i++) {
        const t = i / rate
        const thump = Math.sin(550 * t) + 0.3 * Math.sin(1730 * t)
        samples[start + i] += (offset ? 0.021 : 0.033) * thump * Math.exp(-38 * t)
      }
    }
  }
  const loop = ctx.createBufferSource()
  loop.buffer = buffer
  loop.loop = true
  loop.connect(output)
  loop.start()
}

export class TrainAudio {
  enabled = true
  #active = new Set()
  #ctx
  #out
  #noise

  start() {
    if (!this.enabled || typeof window === 'undefined' || document.hidden) return
    if (!this.#ctx) {
      const Audio = window.AudioContext || window.webkitAudioContext
      if (!Audio) return
      try {
        this.#ctx = new Audio()
      } catch {
        return
      }
      const ctx = this.#ctx
      this.#out = ctx.createGain()
      this.#out.gain.value = 0
      this.#out.connect(ctx.destination)
      this.#noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
      const data = this.#noise.getChannelData(0)
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
      carriage(ctx, this.#out)
      document.addEventListener('visibilitychange', () => this.#sync())
    }
    this.#sync()
  }

  setEnabled(enabled) {
    this.enabled = enabled
    this.#sync()
  }

  #sync() {
    const ctx = this.#ctx
    if (!ctx || ctx.state === 'closed') return
    const volume = this.#out.gain
    if (this.enabled && !document.hidden) {
      ctx.resume?.()?.catch(() => {})
      volume.setTargetAtTime(0.65, ctx.currentTime, 0.008)
    } else {
      volume.cancelScheduledValues(ctx.currentTime)
      volume.setValueAtTime(0, ctx.currentTime)
      for (const source of this.#active) source.stop()
      this.#active.clear()
      ctx.suspend?.()?.catch(() => {})
    }
  }

  play(name) {
    const ctx = this.#ctx
    if (!ctx || !this.enabled || document.hidden || ctx.state === 'closed') return
    const now = ctx.currentTime
    const strike = (source, node, delay, length, level) => {
      const t = now + delay
      const gain = ctx.createGain()
      gain.gain.setValueAtTime(0, t)
      gain.gain.linearRampToValueAtTime(level, t + 0.003)
      gain.gain.exponentialRampToValueAtTime(0.0001, t + length)
      node.connect(gain)
      gain.connect(this.#out)
      this.#active.add(source)
      source.onended = () => this.#active.delete(source)
      source.start(t)
      source.stop(t + length)
    }
    const tone = (delay, hz, length, level, end = hz) => {
      const source = ctx.createOscillator()
      source.frequency.setValueAtTime(hz, now + delay)
      source.frequency.exponentialRampToValueAtTime(end, now + delay + length)
      strike(source, source, delay, length, level)
    }
    const noise = (delay, hz, length, level) => {
      const source = ctx.createBufferSource()
      source.buffer = this.#noise
      const filter = ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.frequency.value = hz
      source.connect(filter)
      strike(source, filter, delay, length, level)
    }
    const click = (delay, hz) => {
      noise(delay, 3800, 0.07, 0.23)
      tone(delay, hz, 0.095, 0.11, hz * 0.74)
    }
    switch (name) {
      case 'peek':
        noise(0, 5200, 0.4, 0.045)
        ;[1760, 2637, 3136].forEach((hz, i) => tone(i * 0.06, hz, 0.48, 0.047))
        break
      case 'ring':
        noise(0, 3200, 0.06, 0.13)
        tone(0, 880, 1.9, 0.14)
        tone(0, 884, 1.4, 0.065)
        tone(0, 2310, 0.7, 0.08)
        break
      case 'cock':
        noise(0, 1600, 0.21, 0.18)
        click(0.09, 685)
        break
      case 'live':
        noise(0, 2300, 0.18, 0.42)
        tone(0, 134, 0.42, 0.32, 38)
        noise(0.025, 480, 0.87, 0.44)
        break
      case 'blank':
        click(0, 930)
        tone(0.012, 285, 0.14, 0.09)
        break
      case 'punch':
        noise(0, 2200, 0.095, 0.34)
        tone(0, 355, 0.072, 0.19, 123)
        click(0.105, 1275)
        break
      case 'reload':
        click(0, 430)
        click(0.135, 540)
        click(0.27, 460)
        tone(0.29, 165, 0.26, 0.17, 70)
        break
      case 'win':
      case 'loss': {
        const chord = name === 'win' ? [392, 494, 587, 784] : [294, 220, 175, 147]
        chord.forEach((hz, i) => tone(i * 0.155, hz, 1.3, 0.105))
        break
      }
    }
  }
}
