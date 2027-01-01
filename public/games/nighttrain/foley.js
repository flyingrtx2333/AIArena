// Short, independently positioned sounds. Noise offsets advance locally so
// repeated strikes have different transients without touching the duel's RNG.
export function createFoley(ctx, bus, random) {
  const noise = ctx.createBuffer(1,ctx.sampleRate*3,ctx.sampleRate)
  const air = noise.getChannelData(0)
  for (let i=0;i<air.length;i++) air[i] = random()
  const active = new Set()

  function play(name, actor, count) {
    const now = ctx.currentTime
    const seat = actor ? -.29 : .29
    const panner = ctx.createStereoPanner()
    panner.pan.value = seat
    panner.connect(bus)
    const pan = (from,to,over) => {
      panner.pan.setValueAtTime(from,now)
      panner.pan.linearRampToValueAtTime(to,now+over)
    }
    function strike(source, tail, delay, length, level, attack) {
      const t = now + delay
      const envelope = ctx.createGain()
      envelope.gain.setValueAtTime(0,t)
      envelope.gain.linearRampToValueAtTime(level,t+attack)
      envelope.gain.exponentialRampToValueAtTime(.00003,t+length)
      tail.connect(envelope).connect(panner)
      active.add(source)
      source.onended = () => active.delete(source)
      if (source.buffer) source.start(t,.52*(1+random()))
      else source.start(t)
      source.stop(t+length)
    }
    function tone(delay,hz,length,level,end=hz,attack=.0015) {
      const v = ctx.createOscillator()
      v.frequency.setValueAtTime(hz,now+delay)
      v.frequency.exponentialRampToValueAtTime(end,now+delay+length)
      strike(v,v,delay,length,level,attack)
    }
    function hiss(delay,hz,length,level,end=hz,attack=.003,q=.76) {
      const source = ctx.createBufferSource()
      source.buffer = noise
      const filter = ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.Q.value = q
      filter.frequency.setValueAtTime(hz,now+delay)
      filter.frequency.exponentialRampToValueAtTime(end,now+delay+length)
      source.connect(filter)
      strike(source,filter,delay,length,level,attack)
    }
    function steel(delay,hz,level) {
      hiss(delay,4800,.085,level,1900,.001)
      tone(delay,hz,.078,level*.39,hz*.65)
      tone(delay+.001,hz*2.76,.104,level*.16)
      tone(delay+.002,hz*4.32,.065,level*.12)
    }
    function wood(delay,level) {
      hiss(delay,560,.18,level,175)
      tone(delay,173,.132,level*.57,103)
      tone(delay+.002,381,.109,level*.23,324)
    }

    switch (name) {
      case 'reach':
        pan(seat*1.6,seat*.65,.3)
        hiss(0,740,.37,.115,2300,.105)
        hiss(.09,3200,.21,.046,850,.068)
        break
      case 'grip':
        wood(0,.128)
        hiss(0,1530,.245,.18,780,.033)
        hiss(.047,550,.139,.078,1450,.022,4)
        steel(.078,984,.072)
        break
      case 'cock':
        hiss(0,2400,.22,.134,5000,.037)
        steel(.026,1760,.162)
        steel(.097,882,.28)
        wood(.098,.18)
        break
      case 'live':
        // Crack, pressure wave, reflections from the end wall and a low tail.
        pan(seat*.58,0,.27)
        hiss(0,4600,.125,.77,900,.0008,.56)
        hiss(.003,940,.39,.94,236,.002,.47)
        tone(.004,153,.39,.43,31,.004)
        tone(.008,76,.56,.25,39,.009)
        hiss(.037,1480,.32,.32,570)
        hiss(.083,470,1.16,.48,140,.021,.48)
        hiss(.136,2750,.56,.084,640,.024)
        hiss(.204,850,.74,.145,255,.029)
        break
      case 'blank':
        steel(0,956,.33)
        wood(.004,.18)
        steel(.027,1871,.114)
        tone(.01,508,.24,.049,392)
        break
      case 'punch':
        hiss(0,3700,.115,.135,1900,.012)
        steel(.018,639,.253)
        wood(.018,.19)
        hiss(.056,2100,.144,.103,450,.018)
        steel(.126,1843,.144)
        break
      case 'place':
        wood(0,.258)
        steel(.014,1282,.14)
        steel(.054,786,.065)
        hiss(.033,810,.205,.14,390,.047)
        break
      case 'pass':
        pan(seat,-seat,.265)
        hiss(0,460,.316,.172,1890,.101)
        hiss(.088,2300,.234,.058,560,.079)
        wood(.26,.084)
        break
      case 'window':
        pan(-.18,-.82,.48)
        hiss(0,375,.97,.152,1950,.47)
        tone(.03,269,.79,.023,293.66,.42)
        break
      case 'peek':
        panner.pan.value = -.63
        hiss(0,5800,.48,.04,2300,.039)
        tone(0,1174.66,1.45,.062)
        tone(.003,1179,1.16,.029)
        tone(.083,1760,1.13,.029)
        tone(.179,2637,.96,.016)
        break
      case 'ring':
        panner.pan.value = .57
        wood(0,.133)
        steel(.002,760,.17)
        for (const [hz,level,decay] of [[1318,.108,2.75],[1323,.061,2.06],[2421,.052,1.12],[3673,.045,.81],[5832,.021,.43]]) {
          tone(.005,hz,decay,level)
        }
        steel(.168,1371,.077)
        hiss(.21,1500,.26,.112,480,.054)
        wood(.34,.14)
        break
      case 'reload':
        pan(-.64,-.15,.53)
        hiss(0,540,.6,.18,1360,.077)
        wood(.012,.153)
        for (let j=0;j<count;j++) {
          const t = .065+j*.076
          steel(t,1030+random()*132,.159)
          tone(t+.01,2064+random()*90,.218,.029)
        }
        steel(.11+count*.076,648,.176)
        wood(.117+count*.076,.234)
        break
    }
  }
  return {
    play,
    cancel() {
      for (const source of active) source.stop()
      active.clear()
    },
  }
}
