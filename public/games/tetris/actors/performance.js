import { delivery, express, expressionFor } from './expressions.js'
import { gaze } from './gaze.js'
import { createMotion } from './dynamics.js'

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
export function dialogue(text = '', budget = 2.8, acting) {
  const words = text.match(/[\da-z]+(?:[-.][\da-z]+)*|[^\s]/gi) || []
  const beats = []
  const accents = []
  let span = 0
  for (const word of words) {
    const rest = /^[，,。！？?!；;：:、.…~—“”「」]$/.test(word)
    const length = rest ? 1.25 : 1 + Math.min(word.length - 1, 5) * 0.16
    if (!rest && (!beats.length || beats.at(-1).rest || span - accents.at(-1) >= 6)) accents.push(span)
    const seed = word.codePointAt(0)
    beats.push({ start: span, length, rest, shape: seed % 3, amount: 0.48 + (seed % 7) * 0.055 })
    span += length
  }
  const feeling = text ? tone(text) : 'quiet'
  return {
    text,
    tone: feeling,
    expression: text ? expressionFor(text, feeling) : undefined,
    ...delivery(acting),
    beats,
    accents,
    span,
    duration: Math.min(budget, 0.16 * span),
  }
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
// A player can change gaze, gesture and face independently within one line.
// Use the same relative clock for both renders of a seat and for replay.
export function poseAt(cue, seconds) {
  if (!cue.poses || seconds < 0 || seconds >= cue.duration) return
  const pose = cue.poses.findLast(p => p.at <= seconds)
  if (!pose) return
  const age = seconds - pose.at
  const end = cue.poses.find(p => p.at > seconds)?.at ?? cue.duration
  const envelope = ease(age / .12) * ease((cue.duration - seconds) / .22)
  return { sight:pose.sight, expression:{name:pose.expression,strength:pose.intensity * envelope},
    gesture:pose.gesture, amount:pulse(age,0,.24,.84), age, span:end - pose.at }
}

export function perform(cue, now, thinking, index, seat, energy, motion = createMotion('openai')) {
  const { start, line, reply, effect, danger, outcome, rate, power } = cue
  const t = now / 1000
  const age = start == null ? 10 : (now - start) / 1000
  const pose = poseAt(cue,age)
  if (pose) cue = {...cue,expression:pose.expression,sight:pose.sight}
  const weightFor = kind => pose?.gesture === kind ? pose.amount : 0
  const time = age * rate
  const impact = (age - cue.impact) * rate
  const id = index * 31 + seat * 79
  const variant = (id + (cue.turn || 0) * 7 + line.text.length) % 5
  const phase = t * (0.67 + (id % 9) * 0.021) + index * 1.2 + seat * 2.1
  const cycle = phase * 2 + index * 0.74 + 0.18 * Math.sin(phase * 0.47)
  const breath = Math.sin(cycle) + 0.13 * Math.sin(2 * cycle)
  const sway = energy * (1.05 * Math.sin(phase) + 0.63 * Math.cos(cycle))
  const shock = effect === 'hit' ? pulse(impact, 0, 0.109, 0.54) : 0
  const win = outcome === 'win' ? ease((impact - 0.13) / 0.34) : 0
  const loss = outcome === 'loss' ? ease((impact - 0.15) / 0.48) : 0
  const jump = pulse(time, 0, 0.124, 0.5) * power
  const attack = effect === 'attack' || cue.fire ? jump : 0
  const cheer = cue.celebrate ? pulse(impact, 0, 0.14, 0.55) : effect === 'clear' || effect === 'block' ? jump : 0
  const thump = effect === 'lock' ? pulse(time, 0, 0.065, 0.186) : 0
  const flinch = shock * power
  const dangerLevel = danger && !outcome ? ease(time / 0.18) : 0
  const offset = seat && reply.text ? 0.085 : 0
  const spoken = cue.speechStart == null ? time - offset : (now - cue.speechStart) / 1000
  const heard = cue.replyStart == null ? time : (now - cue.replyStart) / 1000
  const [jaw, round, wide] = say(line, spoken)
  const voice = !line.text ? 0 : ease(spoken / 0.12) * ease((line.duration + 0.13 - spoken) / 0.19)
  const hear = !reply.text ? 0 : ease((heard - 0.08) / 0.18) * ease((reply.duration + 0.23 - heard) / 0.26)
  const focus = outcome ? 0 : thinking * (1 - Math.max(voice, shock, jump))
  const contact = Math.max(voice, hear, win, attack, pose?.sight ? 1 : 0)
  const look = motion.follow('look', contact, 0.112)
  const aim = gaze(t, id, focus, contact, loss, shock, dangerLevel, cue.sight)
  const gx = motion.follow('gx', aim.x, 0.027)
  const gy = motion.follow('gy', aim.y, 0.033)
  const tracking = motion.follow('tracking', gx - 0.37, 0.23)
  const pitch = motion.follow('pitch', gy - 0.19, 0.24)
  const acting = voice * (1 - loss) * (1 - 0.87 * shock)
  const feel = type => (line.tone === type ? acting : 0)
  // Differentiate reactions even when several seats win a vote together.
  const serene = ['openai', 'hunyuan', 'baichuan', 'kimi', 'zhipu'].includes(motion.name)
  const playful = ['qwen', 'grok', 'mistral', 'stepfun'].includes(motion.name)
  const lively = ['gemini', 'deepseek', 'meta', 'nvidia', 'minimax'].includes(motion.name)
  const finish = impact - 0.034 * (id % 6)
  const salute = serene ? win * pulse(finish, 0.31, 0.66, 1.28) : 0
  const hop = lively ? win * (pulse(finish, 0.16, 0.37, 0.58) + 0.61 * pulse(finish, 0.58, 0.76, 1.04)) : 0
  const chuckle = serene || playful ? 0 : win * pulse(finish, 0.48, 0.75, 1.19)
  const laugh = Math.max(feel('laugh'), chuckle)
  const query = feel('question')
  const smug = Math.max(feel('smirk'), playful ? win * pulse(finish, 0.2, 0.57, 1.54) : 0)
  const proud = feel('praise') + 0.85 * cheer + 0.58 * smug
  const bold = Math.max(feel('challenge'), attack)
  const worry = Math.max(feel('worry'), loss, dangerLevel * 0.38)
  const teased = ['smirk', 'challenge', 'laugh'].includes(reply.tone) ? hear * 0.6 : 0
  const wink = Math.max(
    playful || lively ? win * pulse(finish, 0.22, 0.39, 0.68) : 0,
    (cue.turn + index) % 4 === 0 ? smug * pulse(spoken, 0.13, 0.265, 0.476) : 0,
  )
  // Phrase accents move the hands and shoulders. Only the jaw articulates every syllable.
  let stress = 0
  if (voice && line.span) {
    for (const pos of line.accents || []) {
      const at = (pos / line.span) * line.duration
      stress = Math.max(stress, pulse(spoken - at, 0, 0.13, 0.4))
    }
  }
  const accent = stress * acting
  const giggle = laugh * (0.77 * Math.sin(time * 22 + id) + 0.23 * Math.sin(time * 17))
  const agree = Math.max(feel('praise'), hear * (reply.tone === 'praise' ? 0.93 : serene ? 0.72 : 0.31))
  const nodAlong = agree * pulse(hear > voice ? heard : spoken, 0.17, 0.36 + variant * 0.04, 0.82)
  const recoil = effect === 'hit' ? power * pulse(impact, 0.15, 0.36, 0.69) : 0
  const shake = weightFor('shake') * Math.sin(16 * (pose?.age || 0)) +
    (teased + 0.56 * worry) *
    Math.sin(14 * (teased ? heard : spoken)) *
    pulse(teased ? heard : spoken, 0.16, 0.35, 0.87)
  const shrug = (smug + query * 0.66) * pulse(spoken, 0.01, 0.21, 0.69)
  const settle = win * pulse(finish, 0.38, 0.72, 1.36)
  const slump = loss * pulse(finish, 0.37, 0.69, 1.54)
  const direction = variant % 2 ? -1 : 1
  const restClock = (t + id * 1.27) % 9.3
  const rest = pulse(restClock, 1, 2.18, 3.74) * (1 - Math.max(contact, focus, loss, shock))
  const stretch = pulse(restClock, 6.35, 7.41, 8.77) * (1 - Math.max(contact, loss, shock))
  // Walk-on direction is optional. Keep the normal match clock and reactions independent.
  const greeting = cue.greeting
  const hello = greeting?.strength || 0
  const nod = 7 * weightFor('nod') + 1.35 * accent + 3.8 * salute + thump + giggle * 1.94 + 4.6 * nodAlong + (greeting?.nod || 0)
  const lean = motion.follow(
    'lean',
    energy *
      (5 * (weightFor('lean') - weightFor('back')) + 3.78 * attack -
        4.52 * flinch +
        1.58 * bold +
        1.37 * focus -
        1.46 * win +
        1.5 * recoil +
        direction * (1.31 * rest + 0.76 * accent) +
        0.96 * tracking),
    0.041,
  )
  const bow = motion.follow(
    'bow',
    8 * weightFor('lower') + 3.72 * focus +
      6 * loss -
      7.5 * flinch -
      3.6 * proud -
      2.98 * win +
      1.54 * pitch +
      5.2 * salute +
      2.4 * slump +
      1.96 * recoil -
      1.72 * stretch,
    0.043,
  )
  const tilt = motion.follow(
    'tilt',
    direction * (4.53 * query + 2.9 * rest + 2.31 * settle) -
      3 * smug +
      2.73 * worry -
      2.26 * teased +
      0.95 * shake +
      (greeting?.tilt || 0),
    0.078,
  )
  const lift = motion.follow(
    'lift',
    13 * loss -
      9 * flinch -
      6.6 * cheer -
      4 * win +
      giggle * 4 -
      hello * 8 -
      11 * hop -
      5 * stretch -
      4.5 * settle +
      4.8 * slump,
    0.04,
  )
  const waist = [0, 360 + lift - 2.7 * breath + 2.6 * thump, 0]
  const chest = rotation(1.45 * look + tracking * 0.92, bow * 0.76 + breath + nod * 0.46, sway + lean)
  const neckFrame = product(chest, rotation(0.7 * look, bow * 0.22, tilt * 0.29 + sway * 0.44))
  const root = joint(waist, chest, 308)
  const pivot = joint(root, neckFrame, 74)
  const skull = product(
    neckFrame,
    rotation(
      2.2 * look - 1.6 * focus + 2.9 * tracking + 3.78 * shake + Math.sin(phase),
      bow * 0.58 + nod + pitch,
      tilt + 0.58 * sway,
    ),
  )
  const raise =
    12 * flinch + 4.4 * cheer + 3 * giggle + breath - 4.4 * loss + 3.4 * stretch + 2.2 * accent + 4.8 * hop
  const shoulders = [
    raise + bold * 3 + shrug * (direction > 0 ? 10 : 3) + 3 * rest,
    raise - tilt * 0.65 + shrug * (direction < 0 ? 10 : 3),
    Math.max(attack, shock, 0.58 * cheer, 0.63 * settle, 0.31 * rest, 0.85 * hop),
    giggle,
  ]
  const gesture = [
    direction * (3.8 * shrug + 4.1 * accent) + 3.1 * rest - 3.8 * flinch,
    5.4 * accent + shrug * 5.1 + 3.9 * stretch + 3 * nodAlong,
    0.59 * accent + shrug + cheer + settle,
    hello + 0.73 * cheer + 0.58 * settle + attack - 0.42 * flinch,
  ]
  const smile = clamp(
    0.09 + 0.63 * proud + 0.28 * bold + 0.83 * win + 0.77 * laugh - 0.89 * worry - 0.48 * shock - 0.19 * focus,
    -1,
    1,
  )
  const eyesClosed = Math.max(aim.blink, salute * 1.16, laugh * 0.98, pulse(finish, 0.62, 0.775, 1.06) * loss)
  const eye = [
    clamp(Math.max(eyesClosed, 0.042 + 0.19 * smug + 0.095 * focus + 0.2 * loss + 0.12 * teased) - shock * 0.6),
    clamp(gx - 0.19 * tracking - 0.06 * shake, -0.8, 1.1),
    clamp(gy - 0.19 * pitch, -0.82, 0.94),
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
    eye[1] += (-0.39 - eye[1]) * hello
    eye[2] *= 1 - hello
    nuance[0] = Math.max(wink, greeting.wink)
    nuance[2] = 0.68 * hello
    lip[3] = 0.12 + 0.87 * hello
    lip[0] = 0.3 * hello
    shoulders[0] += 12 * hello
    mood[1] = 0.58 * hello
  }
  const secondary = motion.sample({ pivot, skull, shoulders, root, chest, waist }, phase, energy)
  return {
    waist,
    root,
    pivot,
    chest,
    neckFrame,
    skull,
    shoulders,
    ...secondary,
    ...express(cue, { impact, time, spoken, heard, variant, playful, lively, pose }, motion, { eye, lip, mood, nuance }),
    pins: [secondary.swing[0], secondary.swing[1], t + id * 0.47, 0],
    gesture,
    lip,
    eye,
    mood,
    nuance,
    extra: [loss, dangerLevel, 0.054 * (smug + focus) - 0.044 * proud, ease((impact - 0.53) / 0.93)],
  }
}
