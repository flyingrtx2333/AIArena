// “Last Train” — three beats to a bar. The carriage and the score share a clock.
export const BEAT = .7
const hz = key => 440 * 2 ** ((key - 69) / 12)

// Bass, two inner voices, then the right hand in eighth-note slots. A rest
// leaves the dampers open. The final dominant resolves back into the first bar.
const waltz = [
  [38,53,57, 76,0,77,0,0,74], [33,52,60, 69],
  [34,53,62, 72,0,0,70,69],   [41,52,57, 65],
  [31,50,58, 67,0,69,0,0,70], [38,53,57, 69,0,0,0,65],
  [40,50,55, 64,0,0,62,64],   [33,49,58, 61],
  [38,53,57, 0,69,76,0,77],   [36,52,57, 74,0,72],
  [34,50,53, 69,0,0,70,72],   [33,48,53, 77,0,0,76,72],
  [31,53,58, 74,0,70,0,0,67], [34,50,55, 64],
  [33,50,53, 65,0,64,0,62],   [33,49,52, 61,0,0,0,57],
  [38,45,53, 62],             [43,50,58, 0,0,0,65,67],
  [36,52,58, 70,0,69,0,67],   [41,52,57, 65],
  [34,53,57, 0,0,69,0,72],    [31,50,58, 75,0,74],
  [32,51,59, 71,0,0,68,65],   [33,52,55, 64,0,0,0,61],
  [38,53,57, 76,0,77,0,0,74], [36,52,57, 69,0,0,64,65],
  [34,50,57, 72,0,0,70,69],   [41,53,57, 65,0,0,0,64],
  [31,50,58, 62,0,0,65,69],   [40,50,58, 70,0,69,0,67],
  [33,53,57, 65,0,0,64,62],   [33,49,55, 61],
]

// A felt hammer and a glass tine. Precompute one strike per instrument so
// every note can have inharmonic partials without a bank of live oscillators.
function strike(ctx, glass) {
  const rate = 24000
  const sample = ctx.createBuffer(1, rate * 4, rate)
  const data = sample.getChannelData(0)
  const modes = glass
    ? [[1,1,1.12],[1.003,.29,.83],[2.69,.29,.27],[4.13,.12,.16],[6.72,.05,.08]]
    : [[1,1,.81],[.997,.34,.65],[2.001,.46,.5],[3.004,.24,.32],[4.01,.19,.17],
       [5.017,.1,.12],[6.023,.06,.09],[7.042,.04,.063],[9.071,.042,.033]]
  for (const [ratio, level, decay] of modes) {
    const step = 2*Math.PI*hz(glass ? 81 : 62)*ratio/rate
    const fade = Math.exp(-1/(decay*rate))
    let amp = level*.43
    for (let i=0; i<data.length && amp>.00004; i++, amp*=fade) {
      data[i] += amp*Math.sin(step*i)
    }
  }
  for (let i=0;i<data.length;i++) data[i] *= Math.min(1,i/85,(data.length-i)/4800)
  return sample
}

export function createScore(ctx, output, coda, epoch) {
  const felt = strike(ctx,false), glass = strike(ctx,true)
  const bow = ctx.createPeriodicWave(new Float32Array(10),
    Float32Array.of(0,.84,.54,.19,.25,.08,.12,.09,.04,.04))
  const pulse = ctx.createGain()
  pulse.gain.value = 0
  pulse.connect(output)
  const seat = (pan, bus = output) => {
    const p = ctx.createStereoPanner()
    p.pan.value = pan
    p.connect(bus)
    return p
  }
  const left = seat(-.33), right = seat(.29), high = seat(.52), bass = seat(-.08)
  const tremolo = seat(-.43, pulse)
  const endings = new Set()
  const finalLeft = seat(-.25,coda), finalRight = seat(.28,coda)
  function key(at, pitch, level, instrument, pan, length) {
    const source = ctx.createBufferSource()
    source.buffer = instrument
    source.playbackRate.value = 2 ** ((pitch-(instrument===felt ? 62 : 81))/12)
    const env = ctx.createGain()
    env.gain.setValueAtTime(level,at)
    env.gain.setTargetAtTime(0,at+length,.11)
    source.connect(env).connect(pan)
    if (pan===finalLeft || pan===finalRight) {
      endings.add(source)
      source.onended = () => endings.delete(source)
    }
    source.start(at)
    source.stop(at+length+.7)
  }
  function string(at, pitch, level, pan, cents) {
    const source = ctx.createOscillator()
    source.setPeriodicWave(bow)
    source.frequency.value = hz(pitch)
    source.detune.setValueAtTime(cents-6,at)
    source.detune.linearRampToValueAtTime(cents+2,at+.39)
    for (let i=1; i<=19; i++) {
      const time = i*(pitch<45 ? .125 : .105)
      const vibrato = (i%2 ? -1 : 1)*Math.min(i,5)*(pitch<45 ? .42 : 1.05)
      source.detune.linearRampToValueAtTime(cents+vibrato,at+.39+time)
    }
    const env = ctx.createGain()
    env.gain.setValueAtTime(0,at)
    env.gain.linearRampToValueAtTime(level,at+.56)
    env.gain.linearRampToValueAtTime(level*.76,at+1.65)
    env.gain.setTargetAtTime(0,at+1.8,.29)
    source.connect(env).connect(pan)
    source.start(at)
    source.stop(at+3.8)
  }
  function schedule(index, t) {
    const [root,lo,hi,...line] = waltz[index]
    const middle = index>=16 && index<24
    string(t,root,.103,bass,-2)
    string(t,lo,.037,left,4)
    string(t+.095,hi,.028,right,-5)
    if (index%8<6) string(t+.18,root+12,.026,right,5)
    key(t,root+12,.114,felt,left,1.5)
    key(t+BEAT+.018,lo,.068,felt,left,.54)
    key(t+BEAT+.044,hi,.061,felt,right,.62)
    if (index%4!==3) key(t+2*BEAT-.009,hi,.046,felt,right,.49)
    line.forEach((note,i)=>{
      if (!note) return
      const start = t + BEAT*i/2 + (i%2 ? .021 : .007)
      key(start,note,i ? .102 : .143,felt,right,1.48)
      if (!i && !middle && index%4!==3) key(start+.028,note+12,.048,glass,high,2.7)
    })
    for (let i=0; i<6; i++) {
      const pitch = [root+12, lo, hi, lo, root+12, hi][i]
      key(t+i*BEAT/2,pitch,i%2 ? .052 : .094,felt,tremolo,.095)
    }
  }

  // Schedule whole bars a little ahead of the audio clock. Never replay bars
  // missed when a suspended tab or a slow first frame resumes.
  const bar = 3*BEAT
  let next = 0
  function tick() {
    const now = ctx.currentTime
    next = Math.max(next, Math.ceil((now-epoch-.08)/bar))
    while (epoch+next*bar < now+.48) {
      schedule(next%waltz.length,epoch+next*bar)
      next++
    }
  }
  return {
    tick,
    cancelEnding() {
      for (const source of endings) source.stop()
      endings.clear()
    },
    restart() {
      epoch += Math.ceil((ctx.currentTime-epoch)/BEAT)*BEAT
      next = 0
    },
    tension(amount) { pulse.gain.setTargetAtTime(amount,ctx.currentTime,.32) },
    finish(won) {
      const notes = won ? [50,57,66,69,76,78] : [50,45,41,38]
      notes.forEach((note,i)=>{
        const t = ctx.currentTime+.05+i*(won ? .155 : .36)
        key(t,note,.19,felt,i%2 ? finalLeft : finalRight,3.4)
        if (i===3) key(t,note+12,.073,glass,finalRight,3.6)
      })
    },
  }
}
