import { dialogue } from './actors/performance.js'
import { delivery } from './actors/expressions.js'
import { interlocutor } from './actors/conversation.js'

const quiet = dialogue()

// A near miss is recorded by the simulation, independently of model acting.
// React once at the closest pass, then release into a quieter expression.
function tankPass(tanks, seat) {
  const miss = tanks[seat].near_miss
  if (miss) {
    if (miss.owner === seat) return { tick: miss.tick, reaction: 'dizzy', rest: 'sweat' }
    if (miss.bounces) return { tick: miss.tick, reaction: 'squeeze', rest: 'wary' }
    return { tick: miss.tick, reaction: 'startle', rest: 'relief' }
  }
  const target = Object.values(tanks).find(t => t.near_miss?.owner === seat)
  if (target) return { tick: target.near_miss.tick, reaction: 'doubt', rest: 'sigh' }
}

// Use the same sampled projectile clock as the board and sound. A kill is
// present in the saved turn before the shell reaches its victim on screen.
export function tankCue(state, seat, now, motion, names) {
  const { tanks, events = [], shells = [], turn, winner } = state
  const t = tanks[seat]
  const own = type => events.find(e => e.seat === seat && e.type === type)
  const hit = own('kill') || own('hit')
  const kill = events.find(e => e.type === 'kill' && e.owner === seat && e.seat !== seat)
  const active = t.alive || !!hit
  const fired = active && (t.fired ?? !!(own('fire') || state.motion?.[0]?.[1]?.[seat]))
  const near = shells.some(b => (b.owner === seat ? b.bounces : !state.teams || state.teams[b.owner] !== state.teams[seat])
    && Math.hypot(b.x - t.x, b.y - t.y) < 1.4)
  const { speaker: partner, toward, addressed } = interlocutor(state.seats, seat,
    s => (tanks[s].alive || state.motion?.[0]?.[1]?.[s]) && tanks[s].radio, names)
  // The rail has two facing columns. Never use a future hit to select the target.
  const i = state.seats.indexOf(seat), j = state.seats.indexOf(toward)
  const face = delivery(t)
  const end = state.motion?.at(-1)?.[0] || 1
  const seconds = motion ? motion.duration / 1000 : 0
  const won = winner?.split(',').includes(seat)
  const lastKill = won && events.findLast(e => e.type === 'kill')
  const contact = hit || lastKill || kill
  const pass = active && !contact && !state.result && !face.expression && tankPass(tanks, seat)
  // A silent face belongs to the decision. Waiting for the end of the shot
  // would skip it entirely when a short replay advances to the next turn.
  const onMove = !contact && !winner && !t.radio && face.expression
  const impact = onMove ? 0 : (seconds * (contact?.tick ?? pass?.tick ?? end)) / end
  const budget = motion?.replay && !state.result ? seconds : 2.8
  const outcome = won ? 'win' : !t.alive || winner ? 'loss' : ''
  // Hold the *current* turn's face through a long model wait or a replay seek.
  // A pre-shot boast is no longer the right face after the explosion.
  const settled = outcome === 'win' ? ['star', .92]
    : outcome === 'loss' ? ['cry', .86]
    : face.expression ? [face.expression, face.intensity * .8]
    : kill ? ['smug', .8]
    : own('shield_hit') ? ['grit', .55]
    : own('pickup') ? ['relief', .75]
    : pass ? [pass.rest, .76]
    : near ? ['wary', .78] : null
  return {
    turn,
    start: active && turn ? motion?.start ?? now : null,
    // Director slow motion and hit-stop change the wall time of a collision.
    // The board stamps the explosion on the same frame as its sound.
    get impact() {
      if (!motion?.destructionTimes || contact?.type !== 'kill') return impact
      const when = motion.destructionTimes.get(contact.seat)
      return when == null ? Infinity : (when - motion.start) / 1000
    },
    rate: seconds ? Math.min(2.5, 0.8 / seconds) : 1,
    effect: hit ? 'hit' : own('shield_hit') ? 'block' : own('pickup') ? 'clear' : fired ? 'attack' : '',
    fire: fired,
    celebrate: !!kill && !hit,
    power: hit ? 1 : fired ? 0.68 : 0.8,
    danger: t.alive && near,
    outcome,
    settled,
    line: active && t.radio ? dialogue(t.radio, budget, t, names?.[toward]) : quiet,
    reply: active && partner ? dialogue(tanks[partner].radio, budget, tanks[partner], addressed ? names?.[seat] : undefined) : quiet,
    addressed,
    sight: j < 0 ? undefined : [i % 2 === j % 2 ? .1 : .83, (Math.floor(j / 2) - Math.floor(i / 2)) * .48],
    reaction: (!t.radio && face.expression) || pass?.reaction ||
      (kill ? 'star' : own('shield_hit') ? 'grit' : own('pickup') ? 'wink' : ''),
    strength: !t.radio && face.expression ? face.intensity : undefined,
    speechStart: motion?.start ?? now,
    replyStart: motion?.start ?? now,
  }
}

// The twelve-seat oval needs wider gaps near its corners. Keep gaze,
// stereo panning and the visible seat positions on the same coordinates.
const twelve = [[20,15],[40,12.8],[60,12.8],[80,15],[91,38.5],[91,61.5],
  [80,85],[60,87.2],[40,87.2],[20,85],[9,61.5],[9,38.5]]
export function tablePosition(i, n) {
  if (n === 12 && twelve[i]) {
    const [left,top] = twelve[i]
    return { x:(left-50)/41, y:(top-50)/37.2, side:left > 50 ? 1 : 0 }
  }
  const angle = ((i - (n === 8 ? 0.5 : 0)) * 2 * Math.PI) / n
  return { x: Math.sin(angle), y: -Math.cos(angle), side: i > 0 && i <= n / 2 ? 1 : 0 }
}

function councilSight(seats, seat, toward) {
  if (!seats?.includes(toward) || toward === seat) return
  const at = tablePosition(seats.indexOf(seat), seats.length)
  const target = tablePosition(seats.indexOf(toward), seats.length)
  const dx = (target.x - at.x) * (at.side ? -1 : 1)
  const dy = target.y - at.y
  const distance = Math.hypot(dx, dy)
  return [0.17 + 0.72 * dx / distance, 0.62 * dy / distance]
}

// Only public dialogue, revealed votes, deaths and the final result drive the
// council. Private model streams and hidden night actions are never speech.
export function councilCue(state, seat, now, speech, budget, names) {
  if (speech?.secret) speech = null
  const { turn, players, last_votes = {}, winner_team, phase } = state
  const player = players[seat]
  const won = phase === 'done' && winner_team === player.team
  const lost = phase === 'done' && winner_team && winner_team !== 'draw' && !won
  const eliminated = !player.alive && player.death_turn === turn
  const talking = player.alive && speech?.seat === seat
  const accused = player.alive && speech?.suspect === seat
  const votes = Object.values(last_votes).filter(s => s === seat).length
  const voting = !!last_votes[seat] && last_votes[seat] !== 'abstain'
  const challenges = (talking && speech.suspect) || voting
  const effect = eliminated || accused || votes ? 'hit' : challenges ? 'attack' : ''
  const latest = state.log?.at(-1)
  const event = speech || (latest?.type !== 'speech' ? latest : null)
  const passing = !speech && event?.type === 'pass' && event.seat === seat
  const decision = talking ? speech : !event?.secret && (passing ? event : event?.reactions?.[seat])
  if (speech?.autonomous || (!speech && state.autonomous)) {
    // No keyword acting, forced recoil or mirrored expression on model tables.
    const line = talking ? dialogue(speech.text,budget) : quiet
    const duration = budget || 2.8
    const poses = []
    let pose = {expression:'neutral', intensity:0}
    const changes = duration >= .76 && Array.isArray(decision?.beats) ? decision.beats.slice(0, 3) : []
    for (const part of [decision || {}, ...changes]) {
      if (!part || typeof part !== 'object') continue
      // Reserve time to show the last face even for a beat on the final word.
      const at = Number.isFinite(part.at) ? Math.min(Math.max(0, duration - .24), Math.max(0, part.at) * duration) : 0
      pose = {...pose,...delivery(part),at,gesture:part.gesture,
        sight:councilSight(state.seats,seat,part.look_at) || pose.sight}
      poses.push(pose)
    }
    return {turn,start:now,impact:0,effect:'',rate:1,power:0,poses,duration,
      line:talking ? {...line, tone:'talk', expression:undefined} : quiet,
      reply:quiet, danger:false, outcome:'', addressed:false}
  }
  const line = speech ? dialogue(speech.text, budget, speech, names?.[speech.suspect]) : quiet
  return {
    turn,
    start: effect || talking || won || lost ? now : null,
    rate: 1,
    impact: accused ? line.point * line.duration : 0,
    speechImpact: accused,
    effect,
    power: eliminated ? 1 : votes ? Math.min(1, 0.48 + votes * 0.15) : 0.55,
    sight: councilSight(state.seats, seat, talking ? speech.suspect : speech?.seat),
    danger: votes > 0,
    outcome: won ? 'win' : lost || !player.alive ? 'loss' : '',
    line: talking ? line : quiet,
    reply: player.alive && !talking ? line : quiet,
    addressed: accused,
    replyStart: now,
  }
}
