import { BEAT, createScore } from './score.js'
import { createFoley } from './foley.js'

// A short stereo impulse: reflections off glass and wood, then the softer,
// increasingly muffled tail of the upholstered compartment.
function compartment(ctx, random) {
  const rate = ctx.sampleRate
  const ir = ctx.createBuffer(2,Math.floor(1.47*rate),rate)
  for (let channel=0;channel<2;channel++) {
    const side = ir.getChannelData(channel)
    let low = 0
    for (let i=Math.round(.022*rate);i<side.length;i++) {
      const t = i/rate
      const value = random()
      low += .25*(value-low)
      side[i] = (.036*low+.012*value*Math.exp(-8*t))*Math.exp(-4.7*t)
    }
    for (const [delay,level] of [[.011,.26],[.019,-.21],[.039,.16],[.054,.095]]) {
      side[Math.round(delay*rate*(1+.12*channel))] += level
    }
  }
  const room = ctx.createConvolver()
  room.normalize = false
  room.buffer = ir
  return room
}

function carriage(ctx, output, random, epoch) {
  const rate = 24000
  const buffer = ctx.createBuffer(2,Math.round(8*BEAT*rate),rate)
  for (let ch=0;ch<2;ch++) {
    const data = buffer.getChannelData(ch)
    let rumble = 0, air = 0
    for (let i=0;i<data.length;i++) {
      const t = i/rate
      rumble += .044*(random()-rumble)
      air += .32*(random()-air)
      const edge = Math.min(1,i/1300,(data.length-i)/1300)
      const wind = .015+.009*Math.sin(2*Math.PI*t/(8*BEAT)+ch)
      data[i] = edge*(rumble*.118+air*wind+Math.sin(2*Math.PI*52*t)*.009)
    }
    for (let axle=0;axle<8;axle++) {
      for (const offset of [0,.115]) {
        const start = Math.round((axle*BEAT+offset+.018+.004*ch)*rate)
        const level = (offset ? .66 : 1)*(axle%2 ? .83 : 1)
        for (let i=0;i<rate*.29;i++) {
          const t = i/rate
          const hit = Math.sin(t*(861-1820*t))+.34*Math.sin(1920*t)+.18*Math.sin(4810*t)
          data[start+i] += level*(.061*hit+.066*random())*Math.exp(-38*t)*Math.min(1,i/55)
        }
      }
    }
  }
  const loop = ctx.createBufferSource()
  loop.buffer = buffer
  loop.loop = true
  loop.connect(output)
  loop.start(epoch)
}

function mix(ctx) {
  let seed = 8873
  const random = () => (seed=seed*16807%2147483647)/1073741824-1
  const out = ctx.createGain()
  out.gain.value = 0
  out.connect(ctx.destination)
  const room = compartment(ctx,random)
  room.connect(out)
  const bed = ctx.createGain()
  bed.connect(out)
  function channel(parent,send) {
    const bus = ctx.createGain()
    bus.connect(parent)
    const wet = ctx.createGain()
    wet.gain.value = send
    bus.connect(wet).connect(room)
    return bus
  }
  const music = channel(bed,.82)
  const wheels = channel(bed,.16)
  const fx = channel(out,.44)
  const foley = createFoley(ctx,fx,random)
  const epoch = ctx.currentTime+.065
  carriage(ctx,wheels,random,epoch)
  const score = createScore(ctx,music,fx,epoch)
  function duck(level, duration) {
    const t = ctx.currentTime
    bed.gain.cancelScheduledValues(t)
    bed.gain.setTargetAtTime(level,t,.047)
    bed.gain.setTargetAtTime(1,t+duration,.23)
  }
  return {
    out, score, foley, duck,
    update({tickets, turn, winner, leg}) {
      const done = winner != null
      const danger = Math.min(...tickets) === 1
      score.tension(danger ? 1 : (turn ? .4 : 0) + (leg>1 ? .22 : 0))
      music.gain.setTargetAtTime(done ? 0 : .82,ctx.currentTime,.22)
      wheels.gain.setTargetAtTime(done ? .44 : 1,ctx.currentTime,.24)
    },
  }
}

export class TrainAudio {
  enabled = true
  #ctx
  #mix
  #timer
  #view

  start() {
    if (!this.enabled || typeof window === 'undefined' || document.hidden) return
    if (!this.#ctx) {
      const Audio = window.AudioContext || window.webkitAudioContext
      if (!Audio) return
      try {
        this.#ctx = new Audio({latencyHint:'interactive'})
        this.#mix = mix(this.#ctx)
      } catch {
        this.#ctx?.close?.()
        this.#ctx = null
        return
      }
      if (this.#view) this.#mix.update(this.#view)
      document.addEventListener('visibilitychange', () => this.#sync())
    }
    this.#sync()
  }

  update({tickets, turn, winner, leg}) {
    // Only the public state, updated when its on-screen counter changes.
    const restart = this.#view?.winner != null && winner == null
    this.#view = {tickets, turn, winner, leg}
    if (!this.#mix) return
    if (restart) {
      this.#mix.score.cancelEnding()
      this.#mix.score.restart()
    }
    this.#mix.update(this.#view)
    this.#schedule()
  }

  setEnabled(enabled) {
    this.enabled = enabled
    this.#sync()
  }

  #schedule() {
    if (!this.enabled || document.hidden || this.#view?.winner != null) {
      clearInterval(this.#timer)
      this.#timer = null
    } else if (this.#timer == null) {
      this.#mix.score.tick()
      this.#timer = window.setInterval(this.#mix.score.tick,175)
    }
  }

  #sync() {
    const ctx = this.#ctx
    if (!ctx || ctx.state === 'closed') return
    const volume = this.#mix.out.gain
    this.#schedule()
    if (this.enabled && !document.hidden) {
      // A fast mute/unmute may still have a suspend pending.
      ctx.resume().catch(() => {})
      volume.setTargetAtTime(.72,ctx.currentTime,.021)
    } else {
      volume.cancelScheduledValues(ctx.currentTime)
      volume.setValueAtTime(0,ctx.currentTime)
      this.#mix.foley.cancel()
      this.#mix.score.cancelEnding()
      ctx.suspend().catch(() => {})
    }
  }

  play(name, actor = 0, count = 5) {
    if (!this.#mix || !this.enabled || document.hidden || this.#ctx.state === 'closed') return
    const { score, foley, duck } = this.#mix
    if (name === 'win' || name === 'loss') {
      score.finish(name === 'win')
      return
    }
    if (name === 'cock') duck(.23,.68)
    if (name === 'live') duck(.13,.4)
    if (name === 'blank') duck(.34,.16)
    if (name === 'window') duck(.53,.84)
    foley.play(name, actor, count)
  }
}
