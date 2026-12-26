// Times are seconds relative to a game event. Dialogue uses public text only.
const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v))
const ease = v => clamp(v) ** 2 * (3 - 2 * clamp(v))
const pulse = (t, start, peak, end) => ease((t - start) / (peak - start)) * ease((end - t) / (end - peak))

function tone(text) {
  if (/哈[哈啊]|嘿嘿|呵呵|嘻嘻|笑死|乐死|绷不住|笑出|\blol\b/i.test(text)) return 'laugh'
  if (/我(慌|寄|凉|输了|完了|大意|撑不住)|救命|糟了|失误|完蛋|好险|手滑|惨了|呜呜|😭/.test(text)) return 'worry'
  if (/厉害|漂亮|佩服|好棋|甘拜|服了|精彩|打得好|\bgg\b/i.test(text)) return 'praise'
  if (/[？?]|难道|怎么|什么|莫非|哪来的|居然|不会吧|竟然|吗$/.test(text)) return 'question'
  if (/接招|吃我|看招|反击|清场|进攻|连击|送你|还你|挡不住|压你|[!！]/.test(text)) return 'challenge'
  if (/你|别|嘴|还敢|也配|自信|手慢|嘲|捞|等着|先把|稳了|赢定|😏/.test(text)) return 'smirk'
  return 'talk'
}

// A compact beat map for a silent performance. Latin model names are grouped,
// punctuation adds a closed-mouth rest. Speeding up a replay never queues lines.
export function dialogue(text = '', budget = 2.8) {
  const words = text.match(/[\da-z]+(?:[-.][\da-z]+)*|[^\s]/gi) || []
  const beats = []
  let span = 0
  for (const word of words) {
    const rest = /^[，,。！？?!；;：:、.…~—“”「」]$/.test(word)
    const length = rest ? 1.25 : 1 + Math.min(word.length - 1, 5) * 0.16
    const seed = word.codePointAt(0)
    beats.push({ start: span, length, rest, shape: seed % 3, amount: 0.48 + (seed % 7) * 0.055 })
    span += length
  }
  return { text, tone: text ? tone(text) : 'quiet', beats, span, duration: Math.min(budget, 0.16 * span) }
}

export function say(line, t) {
  if (t < 0 || t >= line.duration) return [0, 0, 0]
  // An offline replay can supply 50 Hz energy from its recorded dialogue.
  // The live game has no microphone or voice track and uses text beats.
  if (line.envelope) {
    const frame = t * 50
    const k = Math.floor(frame)
    const level = (line.envelope[k] || 0) * (1 - frame + k) + (line.envelope[k + 1] || 0) * (frame - k)
    return [level * 0.83, level * (0.3 + 0.28 * Math.sin(t * 26)), level * (0.34 + 0.28 * Math.cos(t * 22))]
  }
  const pos = (t * line.span) / line.duration
  const beat = line.beats.find(b => pos < b.start + b.length)
  if (!beat || beat.rest) return [0, 0, 0]
  const u = (pos - beat.start) / beat.length
  // Merge syllables in a fast replay rather than flickering once per character.
  const rapid = clamp((line.span / line.duration - 7) / 5)
  const jaw = (1 - rapid) * Math.sin(Math.PI * u) + rapid * (0.58 - 0.37 * Math.cos(32 * t))
  return [
    beat.amount * jaw * ease(t / 0.048) * ease((line.duration - t) / 0.062),
    beat.shape === 0 ? jaw * 0.58 : 0,
    beat.shape === 1 ? jaw * 0.7 : 0,
  ]
}

export function turnCue(frame, seat, animation, replay) {
  const { state } = frame
  const events = frame.events ?? state.events ?? []
  const own = type => events.find(e => e.type === type && e.seat === seat)
  const player = state.players[seat]
  const other = state.players[state.seats.find(s => s !== seat)]
  const clear = own('clear')
  const incoming = own('garbage_in')
  const won = state.winner === seat
  const lost = !won && (!player.alive || !!state.winner)
  const outcome = won ? 'win' : lost ? 'loss' : ''
  const danger = player.garbage_pending > 0 || player.board.slice(0, 4).some(row => row.some(Boolean))
  const attack = !!(clear?.garbage && clear.target)
  const defense = animation?.seats?.[seat]?.canceled > 0
  const effect = incoming ? 'hit' : attack ? 'attack' : defense ? 'block' : clear ? 'clear' : 'lock'
  const budget = replay && !outcome ? 0.63 : 2.8
  const line = dialogue(player.taunt || '', budget)
  const reply = dialogue(other?.taunt || '', budget)
  const start = animation ? animation.start + 0.56 * animation.dur : null
  return {
    start,
    line,
    reply,
    effect,
    danger,
    outcome,
    turn: state.turn,
    impact: incoming ? (0.24 * (animation?.dur ?? 0)) / 1000 : 0,
    rate: replay && animation ? 640 / animation.dur : 1,
    power: clamp(0.5 + 0.13 * (incoming?.count || clear?.lines || 0) + 0.09 * (clear?.combo || 0)),
  }
}

// Column-major rotations, hierarchy waist -> clavicles -> neck -> skull.
// Joint lengths and pivots stay fixed as the expression and accessories move.
function rotation(yaw, pitch, roll) {
  const [a, b, c] = [yaw, pitch, roll].map(x => (x * Math.PI) / 180)
  const x = Math.cos(a),
    y = Math.sin(a),
    u = Math.cos(b),
    v = Math.sin(b),
    l = Math.cos(c),
    r = Math.sin(c)
  return product([l, r, 0, -r, l, 0, 0, 0, 1], product([x, 0, -y, 0, 1, 0, y, 0, x], [1, 0, 0, 0, u, -v, 0, v, u]))
}
const product = (a, b) =>
  b.map((_, k) => {
    const i = k % 3,
      j = k - i
    return a[i] * b[j] + a[i + 3] * b[j + 1] + a[i + 6] * b[j + 2]
  })
const joint = (base, matrix, length) => base.map((v, i) => v - length * matrix[3 + i])

// Sample relative to lock time so slow motion, manual steps and repeated polls
// share a single clock. Direct seeks have no outstanding gesture or speech.
export function perform(cue, now, thinking, index, seat, energy) {
  const { start, line, reply, effect, danger, outcome, rate, power } = cue
  const t = now / 1000
  const age = start == null ? 10 : (now - start) / 1000
  const time = age * rate
  const impact = (age - cue.impact) * rate
  const phase = t * 0.748 + index * 1.2 + seat * 2.1
  const cycle = phase * 2 + index * 0.74
  const breath = Math.sin(cycle) + 0.13 * Math.sin(2 * cycle)
  const sway = energy * (1.12 * Math.sin(phase) + 0.72 * Math.cos(cycle))
  const blinkTime = (phase / (Math.PI * 2)) % 1
  const blink = Math.max(pulse(blinkTime, 0.131, 0.141, 0.156), pulse(blinkTime, 0.551, 0.563, 0.58))
  const shock = effect === 'hit' ? pulse(impact, 0, 0.109, 0.54) : 0
  const win = outcome === 'win' ? ease((impact - 0.13) / 0.34) : 0
  const loss = outcome === 'loss' ? ease((impact - 0.15) / 0.48) : 0
  const jump = pulse(time, 0, 0.124, 0.5) * power
  const attack = effect === 'attack' || cue.fire ? jump : 0
  const cheer = cue.celebrate ? pulse(impact, 0, 0.14, 0.55) : effect === 'clear' || effect === 'block' ? jump : 0
  const thump = pulse(time, 0, 0.065, 0.186)
  const flinch = shock * power
  const dangerLevel = danger && !outcome ? ease(time / 0.18) : 0
  const offset = seat && reply.text ? 0.085 : 0
  const spoken = cue.speechStart == null ? time - offset : (now - cue.speechStart) / 1000
  const heard = cue.replyStart == null ? time : (now - cue.replyStart) / 1000
  const [jaw, round, wide] = say(line, spoken)
  const voice = ease(spoken / 0.12) * ease((line.duration + 0.13 - spoken) / 0.19)
  const hear = ease((heard - 0.08) / 0.18) * ease((reply.duration + 0.23 - heard) / 0.26)
  const focus = outcome ? 0 : thinking * (1 - Math.max(voice, shock, jump))
  const look = Math.max(voice, hear, win)
  const acting = voice * (1 - loss) * (1 - 0.87 * shock)
  const feel = type => (line.tone === type ? acting : 0)
  const laugh = feel('laugh') + win * pulse(impact, 0.48, 0.75, 1.16)
  const query = feel('question')
  const smug = feel('smirk')
  const proud = feel('praise') + 0.85 * cheer + 0.58 * smug
  const bold = Math.max(feel('challenge'), attack)
  const worry = Math.max(feel('worry'), loss, dangerLevel * 0.38)
  const teased = ['smirk', 'challenge', 'laugh'].includes(reply.tone) ? hear * 0.6 : 0
  const wink = Math.max(
    win * pulse(impact, 0.21, 0.38, 0.59),
    (cue.turn + index) % 4 === 0 ? smug * pulse(spoken, 0.13, 0.265, 0.476) : 0,
  )
  const giggle = laugh * Math.sin(time * 27)
  // Walk-on direction is optional. Keep the normal match clock and reactions independent.
  const greeting = cue.greeting
  const hello = greeting?.strength || 0
  const nod = jaw * 0.94 + thump * 1.14 + giggle * 2.21 + (greeting?.nod || 0)
  const lean = energy * (4.5 * attack - 5.15 * flinch + 2.1 * bold + 1.6 * focus - 1.8 * win)
  const bow = 4.3 * focus + 7 * loss - 7.8 * flinch - 4 * proud - 3.6 * win
  const tilt = 4.6 * query - 3 * smug + 2.8 * worry - 2.25 * teased + (greeting?.tilt || 0)
  const lift = 13 * loss - 9 * flinch - 6.6 * cheer - 4 * win + giggle * 4 - hello * 8
  const waist = [0, 360 + lift - 2.7 * breath + 2.6 * thump, 0]
  const chest = rotation(1.7 * look, bow * 0.76 + breath + nod * 0.46, sway + lean)
  const neckFrame = product(chest, rotation(0.7 * look, bow * 0.22, tilt * 0.29 + sway * 0.44))
  const root = joint(waist, chest, 308)
  const pivot = joint(root, neckFrame, 74)
  const skull = product(
    neckFrame,
    rotation(3.3 * look - 2 * focus + Math.sin(phase), bow * 0.58 + nod, tilt + 0.58 * sway),
  )
  const raise = 12 * flinch + 4.4 * cheer + 3 * giggle + breath - 4.4 * loss
  const shoulders = [raise + bold * 3, raise - tilt * 0.65, Math.max(attack, shock), giggle]
  // Delayed follow-through of pins, sleeves and hair, evaluated without a persistent physics buffer.
  const tail = delay => {
    const after = effect === 'hit' ? pulse(impact, delay, delay + 0.15, delay + 0.63) : 0
    const returnSwing = effect === 'attack' ? pulse(time, delay, delay + 0.17, delay + 0.61) : 0
    return (
      energy *
      (0.027 * Math.sin(phase - delay * 4) +
        0.014 * Math.cos(cycle - 0.9) +
        0.128 * after -
        0.094 * returnSwing -
        0.023 * tilt +
        0.025 * giggle)
    )
  }
  const swing = [tail(0.062), tail(0.084), tail(0.132), tail(0.184)]
  const pins = [tail(0.044), tail(0.055), t, 0]
  const smile = clamp(
    0.09 + 0.63 * proud + 0.28 * bold + 0.83 * win + 0.77 * laugh - 0.89 * worry - 0.48 * shock - 0.19 * focus,
    -1,
    1,
  )
  const eyesClosed = Math.max(blink, laugh * 0.94, pulse(impact, 0.62, 0.775, 1.06) * loss)
  const eye = [
    clamp(Math.max(eyesClosed, 0.07 + 0.15 * smug + 0.12 * focus + 0.25 * loss) - shock * 0.42),
    0.38 + 0.37 * look - 0.15 * focus + 0.061 * Math.cos(4 * phase),
    0.33 - 0.42 * look + 0.23 * focus + 0.42 * loss - 0.48 * shock + 0.053 * Math.sin(6 * phase),
    shock,
  ]
  const lip = [Math.max(jaw, 0.61 * shock, 0.42 * laugh), Math.max(round, shock * 0.88), wide, smile]
  const mood = [
    query * 0.85 + 0.93 * shock + 0.3 * voice - 0.47 * bold - 0.21 * focus,
    clamp(laugh + 0.38 * cheer + 0.26 * win),
    loss,
    query + 0.73 * teased - 0.6 * smug,
  ]
  const nuance = [wink, 0, clamp(0.4 * proud + 0.39 * win + 0.44 * laugh), bold - 0.48 * shock]
  if (greeting) {
    eye[0] = Math.max(greeting.blink, eye[0] * (1 - hello))
    eye[1] -= 0.6 * hello
    eye[2] -= 0.29 * hello
    nuance[0] = Math.max(wink, greeting.wink)
    nuance[2] = 0.68 * hello
    lip[3] = 0.12 + 0.87 * hello
    lip[0] = 0.3 * hello
    shoulders[0] += 12 * hello
    mood[1] = 0.58 * hello
  }
  return {
    waist,
    root,
    pivot,
    chest,
    neckFrame,
    skull,
    shoulders,
    swing,
    pins,
    lip,
    eye,
    mood,
    nuance,
    extra: [loss, dangerLevel, 0, ease((impact - 0.53) / 0.93)],
  }
}
