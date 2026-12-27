import { dialogue } from '../tetris/actors/performance.js'

export const defaults = { A: 'deepseek', B: 'grok', C: 'openai', D: 'gemini' }
const quiet = dialogue()
const corners = { A: [-1, 1], B: [-1, -1], C: [1, -1], D: [1, 1] }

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
  const target = moving ? event.report?.to || event.enemy : event.seat
  if (target) {
    const [x, y] = positions[seat]
    const [tx, ty] = positions[target]
    cue.sight = [tx === x ? 0.1 : 0.83, (ty - y) * 0.32]
  }
  if (start != null && (event.report?.text || event.report?.quip || event.report?.expression)) {
    const line = dialogue(event.report.quip || event.report.text, 2.6, event.report)
    if (moving && !line.text && line.expression) {
      cue.expression = { name: line.expression, strength: line.intensity }
    }
    cue.addressed = seat === (event.report.to || event.enemy)
    if (moving) cue.line = line
    else if (player.alive) cue.reply = line
  }
  return cue
}
