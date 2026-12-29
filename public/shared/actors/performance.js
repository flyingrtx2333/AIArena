import { measure, speechTime } from './pacing.js'
import { delivery, express, stageExpression } from './expressions.js'
import { exchange, interlocutor, phrasing, temperament } from './conversation.js'
import { gaze } from './gaze.js'
import { createMotion } from './dynamics.js'
import { articulation, say, speechPose } from './articulation.js'

export { say }

// Times are seconds relative to a game event. Dialogue uses public text only.
const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v))
const ease = v => clamp(v) ** 2 * (3 - 2 * clamp(v))
const pulse = (t, start, peak, end) => ease((t - start) / (peak - start)) * ease((end - t) / (end - peak))

// A compact beat map for a silent performance. Latin model names are grouped,
// punctuation adds a closed-mouth rest. Speeding up a replay never queues lines.
export function dialogue(text = '', budget = 2.8, acting, addressee) {
  const { units, span } = measure(text)
  const duration = speechTime(span, budget)
  return {
    text,
    ...phrasing(text, units, span, acting, addressee),
    changes: Array.isArray(acting?.beats) ? acting.beats.slice(0,3)
      .map(p => ({ ...delivery(p), at:p?.at }))
      .filter(p => p.expression && Number.isFinite(p.at) && p.at > 0 && p.at < 1)
      .sort((a,b) => a.at - b.at) : [],
    beats: articulation(units, span, duration),
    span,
    duration,
  }
}

export function turnCue(frame, seat, animation, replay, names) {
  const { state } = frame
  const events = frame.events ?? state.events ?? []
  const own = type => events.find(e => e.type === type && e.seat === seat)
  const player = state.players[seat]
  const { seats } = state
  const { speaker, toward, addressed } = interlocutor(seats, seat, s => state.players[s].taunt, names,
    s => events.find(e => e.type === 'clear' && e.seat === s)?.target)
  const other = state.players[speaker]
  const index = seats.indexOf(seat)
  const direction = index >= seats.length / 2 ? -1 : 1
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
  const line = dialogue(player.taunt || '', budget, player, names?.[toward])
  const reply = dialogue(other?.taunt || '', budget, other, addressed ? names?.[seat] : undefined)
  const start = animation ? animation.start + 0.56 * animation.dur : null
  return {
    start,
    line,
    reply,
    addressed,
    sight: toward ? [.84 * direction * Math.sign(seats.indexOf(toward) - index), -.05] : undefined,
    effect,
    danger,
    reaction: incoming ? '' : clear?.lines >= 4 ? 'star' : clear?.combo >= 3 ? 'smug' : defense ? 'wink' : '',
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

// Time to settle, yaw, pitch, tilt, shoulder lift, brow and return overshoot.
// Positive pitch looks down. Glances lead the chin and the shoulder trails it.
const manners = {
  xiaoyu:    [1.54,  4, -2,  6.2,  2, .23, .21], // inquisitive tilt
  xiaobai:   [2.12, -3,  5, -1.8,  0, .08, .06], // read over the rims
  tangli:    [1.23,  5,  2, -4.1,  7, .16, .32], // quick shoulder bounce
  qingshan:  [1.84,  2, -5, -2.7, -2, .09, .09], // chin up
  aliya:     [1.42, -7, -2,  3.7,  4, .18, .29],
  wutong:    [2.16, -8,  1,  1.6,  1, .34, .04], // sidelong, then lift the brow
  nanxing:   [1.18,  6, -3,  3.8,  6, .14, .36],
  moli:      [1.94, -4,  4,  4.1,  3, .06, .07],
  shian:     [1.51, -6,  2, -2.6,  1,-.13, .13],
  zhixia:    [1.36,  3, -4, -5.2,  5, .25, .28],
  mingchuan: [2.04,  7,  1,  1.2, -1,-.09, .05],
  yuelan:    [2.20,  2,  3, -3.8, -3, .05, .03],
}

function manner(cue, motion, t, id, busy) {
  const profile = manners[motion.name]
  if (!profile) return
  const [duration, yaw, pitch, tilt, lift, brow, rebound] = profile
  const preview = cue.preview && Number.isFinite(cue.mannerAt)
  const cycle = 8.7 + id % 7 * .69
  const age = preview ? cue.mannerAt : (t + id * .83) % cycle - 2
  const u = age / duration
  // Don't compete with the director's gaze, a speech accent or an impact.
  const weight = preview ? 1 : motion.follow('unoccupied', 1 - clamp(busy), .12)
  const eyes = weight * pulse(u, 0, .12, .59)
  const turn = weight * (pulse(u, .035, .35, .81) - rebound * pulse(u, .67, .83, 1))
  const finish = weight * pulse(u, .22, .53, .96)
  return {
    x: yaw * eyes * .076, y: pitch * eyes * .091,
    yaw: yaw * turn, pitch: pitch * turn, tilt: tilt * turn,
    lift: lift * weight * pulse(u, .13, .42, .87), brow: brow * finish,
    glint: motion.name === 'xiaobai' ? finish : 0,
    blink: motion.name === 'yuelan' ? weight * pulse(u, .24, .31, .43) : 0,
  }
}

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
  return { at:pose.at, sight:pose.sight, expression:{name:pose.expression,strength:pose.intensity * envelope},
    gesture:pose.gesture, amount:pulse(age,0,.24,.84), age, span:end - pose.at }
}

export function perform(cue, now, thinking, index, seat, energy, motion = createMotion('openai')) {
  const audio = cue.audio && !cue.audio.signal.aborted ? cue.audio : null
  if (audio?.own || audio?.peer) {
    // Read the board's live impact getter on each frame.
    cue = {...cue, line:audio.own?.line || cue.line, reply:audio.peer?.line || cue.reply}
  }
  const { start, line, reply, effect, danger, outcome, rate, power } = cue
  const t = now / 1000
  const age = start == null ? 10 : (now - start) / 1000
  const poseTime = audio?.poses ? audio.poses.seconds() * cue.duration / audio.poses.line.duration : age
  const pose = poseAt(cue,poseTime)
  if (pose) {
    pose.inflection = cue.interpret?.(pose)
    cue = {...cue,expression:pose.expression,sight:pose.sight}
  }
  const weightFor = kind => pose?.gesture === kind ? pose.amount * (pose.inflection?.gestureScale ?? 1) : 0
  const time = age * rate
  const impact = audio?.peer && cue.speechImpact
    ? audio.peer.seconds() - reply.point * reply.duration : (age - cue.impact) * rate
  const id = index * 31 + seat * 79
  const variant = (id + (cue.turn || 0) * 7 + line.text.length) % 5
  const phase = t * (0.67 + (id % 9) * 0.021) + index * 1.2 + seat * 2.1
  const cycle = phase * 2 + index * 0.74 + 0.18 * Math.sin(phase * 0.47)
  const breath = Math.sin(cycle) + 0.13 * Math.sin(2 * cycle)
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
  const spoken = audio?.own?.seconds() ?? (cue.speechStart == null ? time - offset : (now - cue.speechStart) / 1000)
  const heard = audio?.peer?.seconds() ?? (cue.replyStart == null ? time : (now - cue.replyStart) / 1000)
  const [jaw, round, wide] = say(line, spoken)
  const voice = !line.text ? 0 : ease(spoken / 0.12) * ease((line.duration + 0.13 - spoken) / 0.19)
  const style = temperament(motion.name)
  const exchangeAt = exchange(cue, spoken, heard, style, variant)
  const hear = exchangeAt?.addressed && reply.expression !== 'neutral'
    ? pulse(exchangeAt.age, 0, .21, exchangeAt.span) * (reply.intensity ?? 1) : 0
  const focus = outcome ? 0 : thinking * (1 - Math.max(voice, shock, jump))
  const contact = Math.max(exchangeAt?.contact ?? voice, win, attack, pose?.sight ? 1 : 0)
  const look = motion.follow('look', contact, 0.112)
  const aim = gaze(t, id, Math.max(focus, exchangeAt?.weight ?? 0), contact, loss, shock, dangerLevel, cue.sight)
  const angles = cue.preview && cue.headAim
  const directed = (!cue.preview && (pose || cue.sight)) || cue.greeting || angles
  const habit = manner(cue, motion, t, id,
    directed ? 1 : Math.max(contact, focus, shock, loss, voice, dangerLevel, exchangeAt?.weight ?? 0))
  if (habit) {
    aim.x += habit.x
    aim.y += habit.y
  }
  // An explicit look_at fixes the destination and start time. The eyes
  // traverse the distance at the character's own speed, ahead of the head.
  const travel = pose?.sight ? .016 + .08 * style.delay : .027
  const gx = motion.follow('gx', aim.x, travel)
  const gy = motion.follow('gy', aim.y, travel + .006)
  const tracking = motion.follow('tracking', gx - 0.37, 0.23)
  const pitch = motion.follow('pitch', gy - 0.19, 0.24)
  const acting = voice * (1 - loss) * (1 - 0.87 * shock)
  const tone = line.expression === 'neutral' || line.intensity === 0 ? 'talk' : exchangeAt?.part?.tone ?? line.tone
  const feel = type => acting * motion.follow('tone.' + type, tone === type ? 1 : 0, .062)
  // Differentiate reactions even when several seats win a vote together.
  const serene = ['openai', 'hunyuan', 'baichuan', 'kimi', 'zhipu', 'solar', 'xiaobai', 'wutong', 'mingchuan', 'yuelan'].includes(motion.name)
  const playful = ['qwen', 'grok', 'mistral', 'stepfun', 'mimo', 'aliya', 'nanxing', 'zhixia'].includes(motion.name)
  const lively = ['gemini', 'deepseek', 'meta', 'nvidia', 'minimax', 'xiaoyu', 'tangli', 'qingshan'].includes(motion.name)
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
  const teased = ['smug', 'fierce', 'laugh', 'cackle'].includes(reply.expression) ? hear * .54 : 0
  const wink = Math.max(
    playful || lively ? win * pulse(finish, 0.22, 0.39, 0.68) : 0,
    (cue.turn + index) % 4 === 0 ? smug * pulse(spoken, 0.13, 0.265, 0.476) : 0,
  )
  // Phrase accents move the hands and shoulders. Only the jaw articulates every syllable.
  const accent = (exchangeAt?.stress ?? 0) * acting
  // On an autonomous table the model owns every expression, gesture and
  // glance. Only shape its chosen face on the breath after punctuation.
  let faceAccent = accent
  if (pose && acting && pose.expression.strength && pose.expression.name !== 'neutral') {
    for (const beat of line.beats) {
      if (!beat.rest) continue
      const resume = (beat.start + beat.length) * line.duration / line.span
      if (resume < line.duration) faceAccent = Math.max(faceAccent, pulse(spoken - resume, -.08, .08, .32) * acting)
    }
  }
  const speaking = line.text && spoken >= 0 && spoken < line.duration + .2
  const clocks = { now, impact, time, spoken, variant, playful, lively, serene, accent: faceAccent, pose, speaking, exchangeAt, style }
  const scene = stageExpression(cue, clocks, motion.name)
  const idleMotion = cue.preview && !scene.portrait ? .23 : 1
  const sway = idleMotion * energy * (1.05 * Math.sin(phase) + 0.63 * Math.cos(cycle))
  // A staged laugh already sets the aperture and lid timing. Keep the
  // generic win reaction from forcing them open or shut a second time.
  const automaticLaugh = scene.laughter ? 0 : laugh
  const giggle = scene.bounce + automaticLaugh * (0.77 * Math.sin(time * 22 + id) + 0.23 * Math.sin(time * 17))
  const nodAlong = Math.max(feel('praise') * accent, reply.tone === 'praise' ? .73 * hear : 0)
  const recoil = effect === 'hit' ? power * pulse(impact, 0.15, 0.36, 0.69) : 0
  const shake = weightFor('shake') * Math.sin(16 * (pose?.age || 0)) +
    .56 * worry * Math.sin(14 * spoken) * pulse(spoken, .16, .35, .87)
  const shrug = (smug + query * 0.66) * pulse(spoken, 0.01, 0.21, 0.69)
  const settle = win * pulse(finish, 0.38, 0.72, 1.36)
  const slump = loss * pulse(finish, 0.37, 0.69, 1.54)
  const direction = variant % 2 ? -1 : 1
  const restClock = (t + id * 1.27) % 9.3
  const rest = idleMotion * pulse(restClock, 1, 2.18, 3.74) * (1 - Math.max(contact, focus, loss, shock))
  const stretch = idleMotion * pulse(restClock, 6.35, 7.41, 8.77) * (1 - Math.max(contact, loss, shock))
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
    (pose?.inflection?.bow ?? 0) + 8 * weightFor('lower') + 3.72 * focus +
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
    (pose?.inflection?.tilt ?? scene.tilt) + direction * (4.53 * query + 2.9 * rest + 2.31 * settle) -
      3 * smug +
      2.73 * worry -
      2.26 * teased +
      0.95 * shake +
      (greeting?.tilt || 0) + (habit?.tilt ?? 0),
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
  // A painted portrait nods about the ears. Pitching the chest as well
  // moves the entire neck towards the camera and magnifies the gesture.
  const chest = rotation(1.45 * look + tracking * 0.92, bow * 0.76 + breath + (scene.portrait ? 0 : nod * 0.46), sway + lean)
  const neckFrame = product(chest, rotation(0.7 * look, bow * 0.22, tilt * 0.29 + sway * 0.44))
  const root = joint(waist, chest, 308)
  const pivot = joint(root, neckFrame, 74)
  const headBase = product(
    neckFrame,
    rotation(
      2.2 * look - 1.6 * focus + 2.9 * tracking + 3.78 * shake + Math.sin(phase),
      bow * 0.58 + (scene.portrait ? 0 : nod) + pitch,
      tilt + 0.58 * sway,
    ),
  )
  // The gaze leads by about a quarter second. The extra rotation rides on
  // the ear pivot, with a fixed camera depth even at the ends of a glance.
  const turn = habit && rotation(
    clamp(angles?.[0] ?? 5.2 * tracking + habit.yaw, -10, 10),
    clamp(angles?.[1] ?? 3.8 * pitch + habit.pitch, -6, 6), 0,
  )
  const headRest = turn ? product(headBase, turn) : headBase
  // The public portraits face slightly to the side. The chin tucks back
  // along the line of sight as the forehead comes forward. Keep the nod
  // on its original axis even when the actor glances to the far side.
  const skull = turn && nod
    ? product(product(headBase, rotation(0, nod * .92, nod * .31)), turn)
    : headRest
  const raise =
    12 * flinch + 4.4 * cheer + 3 * giggle + breath - 4.4 * loss + 3.4 * stretch + 2.2 * accent + 4.8 * hop
  const shoulders = [
    raise + bold * 3 + shrug * (direction > 0 ? 10 : 3) + 3 * rest + (habit?.lift ?? 0),
    raise - tilt * 0.65 + shrug * (direction < 0 ? 10 : 3) + (habit?.lift ?? 0) * .48,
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
  // A directed wink owns just one lid. The native sprite baker samples
  // several lid positions on exactly the same head, gaze and breath.
  const blink = Number.isFinite(cue.blink) ? clamp(cue.blink) : Math.max(aim.blink, exchangeAt?.blink ?? 0, habit?.blink ?? 0)
  clocks.blink = scene.reserveBlink ? 0 : blink
  const eyesClosed = Math.max(scene.portrait ? 0 : clocks.blink, salute * 1.16, automaticLaugh * 0.98, pulse(finish, 0.62, 0.775, 1.06) * loss)
  const eye = [
    clamp(Math.max(eyesClosed, 0.042 + 0.19 * smug + 0.095 * focus + 0.2 * loss + 0.12 * teased) - shock * 0.6),
    clamp(gx - 0.19 * tracking - 0.06 * shake, -0.8, 1.1),
    clamp(gy - 0.19 * pitch, -0.82, 0.94),
    shock,
  ]
  const lip = speaking ? [jaw, round, wide, smile]
    : [Math.max(jaw, 0.61 * shock, 0.42 * automaticLaugh), Math.max(round, shock * 0.88), wide, smile]
  const mood = [
    query * 0.85 + 0.93 * shock + 0.3 * voice - 0.47 * bold - 0.21 * focus + (habit?.brow ?? 0),
    clamp(laugh + 0.38 * cheer + 0.26 * win),
    loss,
    query + 0.73 * teased - 0.6 * smug,
  ]
  const nuance = [wink, 0, clamp(0.4 * proud + 0.39 * win + 0.44 * laugh), bold - 0.48 * shock]
  if (greeting) {
    clocks.blink = Math.max(greeting.blink, clocks.blink * (1 - hello))
    eye[0] = Math.max(scene.portrait ? 0 : greeting.blink, eye[0] * (1 - hello))
    eye[1] += (-0.39 - eye[1]) * hello
    eye[2] *= 1 - hello
    nuance[0] = Math.max(wink, greeting.wink)
    nuance[2] = 0.68 * hello
    lip[3] = 0.12 + 0.87 * hello
    lip[0] = 0.3 * hello
    shoulders[0] += 12 * hello
    mood[1] = 0.58 * hello
  }
  const secondary = motion.sample({ pivot, skull, shoulders, root, chest, waist }, phase, energy, scene.portrait)
  const face = express(cue, clocks, motion, { eye, lip, mood, nuance }, scene)
  return {
    waist,
    root,
    pivot,
    chest,
    neckFrame,
    skull,
    ...(scene.portrait ? {
      headBase, headRest, glance: [skull[6], skull[7], habit.glint],
      speech: speaking ? speechPose(line,spoken,lip[3]) : [0,0,0,0],
    } : {}),
    shoulders,
    ...secondary,
    ...face,
    pins: [secondary.swing[0], secondary.swing[1], t + id * 0.47, motion.drop(face.cheekFx[2])],
    gesture,
    lip,
    eye,
    mood,
    nuance,
    extra: [loss, dangerLevel, 0.054 * (smug + focus) - 0.044 * proud, ease((impact - 0.53) / 0.93)],
  }
}
