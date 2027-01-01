// Only use newly visible rows. A refresh, reconnection or room change is silent.
export function marketCue(before, after, seat) {
  if (!before || !after || before.result || after.turn <= before.turn) return
  // Practice simulates the remaining days in one response once the player is out.
  if (before.mine?.alive && after.mine && !after.mine.alive) return 'bust'
  if (after.turn !== before.turn + 1) return
  const fresh = after.log.slice(before.log.length)
  if (after.result) {
    if (!after.mine) return 'close'
    if (!after.mine.alive) return 'bust'
    return Object.values(after.players).some(p => p.equity > after.mine.equity) ? 'close' : 'win'
  }
  if (before.phase === 'news' || after.phase === 'trade') {
    if (seat && fresh.some(r => r.kind === 'dm' && r.to === seat)) return 'message'
    return fresh.some(r => r.kind === 'news') ? 'wire' : 'tap'
  }
  if (seat && fresh.some(r => r.kind === 'liquidation' && r.seat === seat)) return 'margin'
  const order = seat && fresh.find(r => r.kind === 'fill' && r.seat === seat)
  if (order) return order.qty > 0 ? 'buy' : 'sell'
  return 'settle'
}

// Small locally synthesized one-shots keep order feedback independent of music downloads.
export const sampleRate = 24000
const durations = {
  tap:.08, select:.14, submit:.17, wire:.32, message:.57, settle:.45,
  buy:.56, sell:.56, margin:.79, bust:1.24, win:1.88, close:1.6,
}

export function synth(cue) {
  const pcm = new Float32Array(Math.round(durations[cue] * sampleRate))
  function tone(start, hz, gain, decay, endHz = hz) {
    const begin = Math.round(start * sampleRate)
    const length = Math.min(pcm.length - begin, Math.ceil(decay * 7 * sampleRate))
    for (let i=0; i<length; i++) {
      const t = i / sampleRate
      const cycles = endHz*t + (hz-endHz)*.034*(1-Math.exp(-t/.034))
      const env = Math.min(1, t/.003, (length-i)/240) * Math.exp(-t/decay)
      pcm[begin+i] += gain * env * Math.sin(2*Math.PI*cycles)
    }
  }

  // Ticker wheel, spring and paper. A different noise burst for each tooth.
  let seed = 981
  function click(at, hz, level) {
    tone(at,hz,.27*level,.009,hz*.64)
    tone(at,hz*2.1,.145*level,.006)
    const begin = Math.round(at * sampleRate)
    let last = 0
    for (let i=0; i<600; i++) {
      seed = (Math.imul(seed,1664525)+1013904223) >>> 0
      const x = seed/2147483648 - 1
      pcm[begin+i] += (x-last)*.12*level*Math.exp(-i/120)
      last = x
    }
  }
  function chime(at, midi, level, decay) {
    const hz = 440*2**((midi-69)/12)
    tone(at,hz,.31*level,decay)
    tone(at,hz*1.006,.11*level,decay*.76)
    tone(at,hz*2.71,.091*level,decay*.29)
    tone(at,hz*4.15,.054*level,decay*.14)
  }

  switch (cue) {
    case 'tap': click(0,1010,.47); break
    case 'select': click(0,693,.6); click(.036,1350,.32); break
    case 'submit': click(0,574,.84); click(.046,986,.46); tone(.009,218,.21,.032,94); break
    case 'wire':
    case 'message':
      [760,1240,880,1510].forEach((f,i) => click(i*.042,f,.62-i*.06))
      if (cue==='message') {
        chime(.095,76,.56,.069)
        chime(.19,81,.52,.106)
      }
      break
    case 'settle': click(0,640,.53); chime(.043,69,.45,.099); break
    case 'buy':
    case 'sell':
      click(0,970,.78)
      chime(.043,cue==='buy'?69:76,.7,.082)
      chime(.13,cue==='buy'?76:69,.68,.127)
      break
    case 'margin':
    case 'bust':
      for (const at of [0,.184]) {
        tone(at,470,.22,.066,310)
        tone(at,235,.14,.086,155)
      }
      if (cue==='bust') tone(.29,146.83,.39,.225,58.27)
      break
    case 'close':
    case 'win': {
      const win = cue==='win'
      chime(0,62,.87,.38)
      chime(.078,69,.62,.29)
      const notes = win ? [74,77,81,86] : [72,69,65]
      notes.forEach((m,i) => chime(.31+i*.137,m,.55,.24))
      tone(.34,win?146.83:110,.19,.31)
      break
    }
  }
  return pcm
}
