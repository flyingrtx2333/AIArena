// Original short arcade cues. Noise through a descending filter gives weight to contact.
export class AudioBus {
  enabled = true
  unlock() {
    if (!this.enabled || !window.AudioContext) return
    if (!this.audio) {
      const a = (this.audio = new AudioContext())
      this.bus = a.createGain()
      this.bus.gain.value = 0.44
      this.bus.connect(a.destination)
      this.noise = a.createBuffer(1, a.sampleRate * 0.55, a.sampleRate)
      const samples = this.noise.getChannelData(0)
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1
    }
    this.audio.resume().catch(() => {})
  }
  tone(hz, end, len, amp, delay = 0, type = 'sine') {
    if (!this.audio || !this.enabled) return
    const a = this.audio,
      t = a.currentTime + delay
    const noise = type === 'noise',
      src = noise ? a.createBufferSource() : a.createOscillator()
    const filter = noise ? a.createBiquadFilter() : src
    const g = a.createGain()
    if (noise) {
      src.buffer = this.noise
      src.connect(filter)
    } else src.type = type
    filter.frequency.setValueAtTime(hz, t)
    filter.frequency.exponentialRampToValueAtTime(end, t + len)
    g.gain.setValueAtTime(0.001, t)
    g.gain.linearRampToValueAtTime(amp, t + 0.006)
    g.gain.exponentialRampToValueAtTime(0.0001, t + len)
    filter.connect(g)
    g.connect(this.bus)
    src.start(t)
    src.stop(t + len)
  }
  play(type, heavy = false) {
    if (type === 'hit' || type === 'throw') {
      this.tone(heavy ? 209 : 310, 43, 0.19, heavy ? 0.88 : 0.57)
      this.tone(7900, 190, 0.21, heavy ? 0.63 : 0.42, 0, 'noise')
      if (heavy) this.tone(410, 64, 0.25, 0.42, 0.055, 'triangle')
    } else if (['perfect', 'tech', 'block', 'counter', 'break', 'escape', 'clash'].includes(type)) {
      this.tone(4800, 1230, 0.13, 0.44, 0, 'noise')
      this.tone(1500, 900, 0.23, 0.2, 0, 'triangle')
      if (type !== 'block') this.tone(1920, 1840, 0.34, 0.17, 0.066)
    } else if (type === 'swing' || type === 'shoot') {
      this.tone(heavy ? 1250 : 2600, 140, 0.23, 0.23, 0.018, 'noise')
      if (type === 'shoot') this.tone(640, 132, 0.25, 0.22)
    } else if (type === 'super' || type === 'boost') {
      this.tone(170, 1590, 0.42, 0.28, 0, 'triangle')
      this.tone(108, 45, 0.45, 0.83)
    } else if (type === 'finish') {
      this.tone(280, 28, 0.57, 0.9)
      ;[392, 494, 587, 784].forEach((n, i) => this.tone(n, n, 0.44, 0.24, 0.32 + 0.09 * i, 'triangle'))
    } else if (type === 'go') {
      this.tone(812, 812, 0.35, 0.29)
      this.tone(1218, 1218, 0.33, 0.04)
    } else if (type === 'select') this.tone(533, 813, 0.08, 0.19)
  }
}
