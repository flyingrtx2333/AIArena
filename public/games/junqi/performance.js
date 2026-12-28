import { dialogue } from '../../shared/actors/performance.js'

export const defaults = { A: 'deepseek', B: 'grok', C: 'openai', D: 'gemini' }
const quiet = dialogue()
const corners = { A: [-1, 1], B: [-1, -1], C: [1, -1], D: [1, 1] }

// Board reactions fire on arrival, even when the defender has no next turn.
// Both still-plausible headquarters produce the same public signal.
const hqFaces = {
  near: ['fierce', 'startle'],
  gate: ['smug', 'sweat'],
  miss: ['blank', 'sigh'],
  flag: ['star', 'cry'],
}
export function hqReaction(state, seat) {
  for (const e of state.log.slice(0, 4)) {
    if (!e.hq) continue
    const dst = e.path.at(-1)
    const owner = 'ABCD'[Math.floor(dst / 30)]
    const defending = seat === owner
    if (!defending && e.seat !== seat) continue
    if (e !== state.log[0]) {
      // Keep a danger cue through the intervening moves, but drop it on relief.
      if (!defending || !['near', 'gate'].includes(e.hq)) return
      if (!state.board[dst]?.startsWith(e.seat)) return
    }
    return {
      kind: e.hq,
      defending,
      face: hqFaces[e.hq][Number(defending)],
      other: defending ? e.seat : owner,
    }
  }
}

export function idleCue() {
  return { turn: 0, start: null, line: quiet, reply: quiet, rate: 1, impact: 0, power: 0.6 }
}

// Trigger gestures when the piece lands. Only the public, completed move can
// drive speech, never an owner's live stream or a future step in a replay.
export function junqiCue(state, seat, start, positions = corners) {
  const cue = idleCue()
  const player = state.players[seat]
  const event = state.log[0]
  const won = state.winner?.split(',').includes(seat)
  cue.turn = state.turn
  cue.start = start
  cue.outcome = won ? 'win' : !player.alive || state.winner ? 'loss' : ''
  cue.danger = player.alive && player.revealed
  if (!event || (!player.alive && player.ko_turn !== state.turn && !won)) {
    if (!won) cue.start = null
    return cue
  }
  const moving = event.seat === seat
  const defending = event.enemy === seat
  const hurt = event.outcome === '同归于尽' || (moving ? event.outcome === '失利' : event.outcome !== '失利')
  if (event.out?.[seat] || event.reveal?.includes(seat) || ((moving || defending) && hurt)) {
    cue.effect = 'hit'
    cue.power = 1
  } else if (moving) {
    cue.effect = event.enemy ? 'attack' : 'lock'
    cue.celebrate = event.outcome === '夺旗'
    cue.power = 0.85
    if (event.enemy) cue.reaction = cue.celebrate ? 'star' : 'smug'
  } else if (defending) {
    cue.effect = 'block'
    cue.reaction = 'wink'
  }
  const alarm = hqReaction(state, seat)
  const interjection = event.replies?.find((r) => r.seat === seat)
  const own = moving ? event.report : interjection
  const target = own?.to || alarm?.other || (moving ? event.enemy : event.seat)
  if (target) {
    const [x, y] = positions[seat]
    const [tx, ty] = positions[target]
    cue.sight = [tx === x ? 0.1 : 0.83, (ty - y) * 0.32]
  }
  // Seeking a replay restores faces. Tactical descriptions never move a mouth.
  if (start != null) {
    if (!moving && event.report?.quip) cue.reply = dialogue(event.report.quip, 2.6, event.report)
    cue.addressed = seat === (event.report?.to || event.enemy)
    if (own?.quip) {
      cue.line = dialogue(own.quip, 2.6, own)
      const actorReplies = event.report?.spoke_last ||
        (event.report?.reply_to === event.turn && event.replies?.some((r) => r.seat === event.report.to && r.quip))
      if (actorReplies && moving) cue.speechStart = start + 320
      else if (interjection && !actorReplies) cue.speechStart = start + 320 + 210 * event.replies.indexOf(interjection)
    }
  }
  if (own?.expression && (start == null || !own.quip)) {
    cue.expression = { name: own.expression, strength: own.intensity }
  }
  if (alarm && !own?.expression) {
    cue.expression = { name: alarm.face, strength: 1 }
    if (alarm.defending && (alarm.kind === 'near' || alarm.kind === 'gate')) cue.danger = true
  }
  return cue
}
