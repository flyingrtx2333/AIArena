// All instruments share the same output fader, including their diffuse tail.
const hz = midi => 440 * 2 ** ((midi - 69) / 12)
const motifs = {
  discovery: [74, 81, 88], claim: [50, 57, 62], tech: [69, 74, 76, 81],
  build: [45, 57], support: [50, 62, 69], relief: [65, 69, 74],
  trade: [69, 76], mail: [81, 76], secret: [62, 61, 69], accord: [65, 67, 74],
  alliance: [50, 57, 65, 69, 74], betrayal: [62, 61, 49, 45], warning: [57, 58],
  war: [45, 50, 49], crisis: [57, 58, 45], fall: [53, 50, 45, 38],
  victory: [50, 57, 62, 66, 69, 74], draw: [69, 64, 62, 57],
}

export function instruments(ctx, output) {
  const noise = ctx.createBuffer(1, 2 * ctx.sampleRate, ctx.sampleRate)
  const data = noise.getChannelData(0)
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
  const space = ctx.createConvolver(), send = ctx.createGain(), stage = ctx.createGain()
  const impulse = ctx.createBuffer(2, Math.floor(ctx.sampleRate * 1.4), ctx.sampleRate)
  for (let c = 0; c < 2; c++) {
    const channel = impulse.getChannelData(c)
    let v = 0
    for (let i = 0; i < channel.length; i++) {
      v = v * .69 + .31 * (Math.random() * 2 - 1)
      channel[i] = v * (1 - i / channel.length) ** 3
    }
  }
  space.buffer = impulse
  send.gain.value = .22
  stage.connect(output)
  stage.connect(space).connect(send).connect(output)

  function play(kind, at, pan = 0) {
    function voice(start, end, volume, length, delay = 0, attack = .005, type = 'sine', pos = pan) {
      const t = at + delay, gain = ctx.createGain(), stereo = ctx.createStereoPanner()
      const air = type === 'noise'
      const source = air ? ctx.createBufferSource() : ctx.createOscillator()
      let generator = source
      if (air) {
        source.buffer = noise
        source.loop = true
        generator = ctx.createBiquadFilter()
        generator.type = 'lowpass'
        source.connect(generator)
      } else source.type = type
      generator.frequency.setValueAtTime(start, t)
      if (start !== end) generator.frequency.exponentialRampToValueAtTime(end, t + length * .71)
      gain.gain.setValueAtTime(0, t)
      gain.gain.linearRampToValueAtTime(volume, t + attack)
      gain.gain.exponentialRampToValueAtTime(.00001, t + length)
      stereo.pan.value = pos
      generator.connect(gain).connect(stereo).connect(stage)
      if (air) source.start(t, Math.random())
      else source.start(t)
      source.stop(t + length)
    }
    const air = (a, b, vol, len, offset = 0, fade = .008, p = pan) =>
      voice(a, b, vol, len, offset, fade, 'noise', p)
    const thud = (power, offset = 0) => {
      voice(153, 37, .33 * power, .88, offset)
      air(2600, 140, .4 * power, .64, offset)
    }
    const detune = .96 + Math.random() * .08
    switch (kind) {
      case 'select':
        air(6200, 1200, .085, .07, 0, .002)
        voice(1174, 980, .059, .12)
        break
      case 'close':
        voice(740, 370, .078, .2)
        air(1800, 820, .094, .15)
        break
      case 'enter':
      case 'move':
        air(330, 4200, .31, 1.38, 0, .31, -.32)
        voice(87, 362, .118, 1.35, 0, .26)
        air(3400, 310, .25, 1, .26, .08, .35)
        if (kind === 'enter') voice(110, 55, .185, 1.5, .21, .07)
        break
      case 'beam':
        voice(1650 * detune, 103, .117, .43, 0, .003, 'triangle')
        voice(1080, 126, .05, .51, .063)
        air(4800, 370, .12, .23)
        break
      case 'kinetic':
        for (const t of [0, .062]) {
          air(7200, 700, .44, .25, t, .002)
          voice(310 * detune, 81, .176, .24, t, .003, 'triangle')
        }
        break
      case 'torpedo':
        air(560, 4500, .57, .97, 0, .08)
        voice(123, 650, .155, .91, .01, .04, 'triangle')
        voice(122, 44, .16, .74)
        break
      case 'swarm':
        for (let i = 0; i < 4; i++) {
          const p = Math.min(.9, Math.max(-.9, pan + (i - 1.5) * .18))
          voice(500 + i * 130, 132, .092, .42, .058 * i, .012, 'triangle', p)
          air(3300, 800, .16, .33, .058 * i, .006, p)
        }
        break
      case 'pulse':
        for (let i = 0; i < 3; i++) {
          voice(747, 87, .19, .55, .127 * i, .01, 'triangle')
          voice(957, 83, .07, .36, .127 * i)
        }
        thud(.62)
        break
      case 'cannon':
        thud(1.13)
        air(980, 80, .64, 1.7, .04, .056)
        voice(82, 36, .27, 1.3, .025, .018, 'triangle')
        break
      case 'lance':
        voice(244, 1800, .18, .56, 0, .15)
        air(420, 9800, .38, .76, 0, .17)
        voice(1630, 62, .21, 1.12, .15, .01, 'triangle')
        voice(108, 34, .31, 1.66, .16)
        air(4100, 120, .45, 1.6, .16)
        break
      case 'shield':
        voice(780 * detune, 203, .14, .46)
        voice(1120, 467, .071, .39, .012)
        air(4400, 1100, .163, .29)
        break
      case 'hit':
        thud(.56)
        voice(470 * detune, 143, .08, .28, 0, .002, 'triangle')
        break
      case 'death':
        thud(1.12)
        air(1700, 97, .67, 1.85, .094, .08, -pan)
        voice(78, 33, .27, 1.94, .06, .064)
        for (const d of [.143, .246, .359]) air(7000, 620, .16, .32, d)
        break
      case 'battle':
        thud(.82)
        voice(81, 43, .18, 1.4, .12)
        break
      default: {
        const notes = motifs[kind]
        if (!notes) return
        const dark = ['betrayal', 'war', 'fall', 'crisis', 'warning'].includes(kind)
        const short = ['mail', 'trade', 'build'].includes(kind)
        if (dark) thud(.78)
        if (kind === 'secret') air(500, 3400, .23, .88, 0, .07)
        const step = short ? .086 : dark ? .235 : .146
        notes.forEach((n, i) => {
          const f = hz(n), time = step * i, pos = (i / notes.length - .5) * .54
          voice(f, f, short ? .094 : .14, short ? .72 : 1.84, time, .014, 'triangle', pos)
          voice(f * 2.003, f * 1.999, .043, short ? .42 : 1.25, time, .008, 'sine', -pos)
          if (!short) voice(f / 2, f / 2, .094, 1.94, time, .048)
        })
      }
    }
  }
  return play
}
