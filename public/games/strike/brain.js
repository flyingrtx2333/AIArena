import { moves, L, R, U, D, J, K, H, I, E, S } from './moves.js'
import { free } from './engine.js'

// Bots use the same input buffer and directional commands as keyboard players.
export function brain(seed, level = 1) {
  let queued = [],
    wait = 0,
    hold = 0,
    air = false,
    follow = '',
    last = -1
  const roll = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const pick = (xs) => xs[Math.floor(roll() * xs.length)]
  function send(...steps) {
    queued = steps
    return queued.shift()
  }
  function keep(mask, ticks) {
    hold = mask
    wait = ticks
    return mask
  }
  return (sim, side, style = 'balanced') => {
    const p = sim.players[side],
      q = sim.players[1 - side]
    const f = p.face > 0 ? R : L,
      b = f === R ? L : R,
      dx = Math.abs(q.x - p.x)
    const qcf = (k) => send(D, D | f, f | k, 0)
    const qcb = (k) => send(D, D | b, b | k, 0)
    const dp = () => send(f, D, D | f | H, 0)
    const grab = p.char.style === 'fang',
      fast = style === 'press',
      zone = style === 'zone'
    const defensive = style === 'counter'
    const guardChance = [0.22, 0.47, 0.66][level] + (defensive ? 0.15 : 0)
    const attack = moves[q.act]
    if (p.act === 'down' || p.act === 'hit' || p.act === 'broken' || p.act === 'tumble') {
      queued = []
      wait = 0
      follow = ''
      if (p.act === 'tumble' && p.vy < 0 && p.y < 42 && roll() < guardChance) return E
      if (!p.t && roll() < guardChance * 0.35) return H | I
      return 0
    }
    if (queued.length) return queued.shift()
    if (sim.freeze > 0) return p.mask & 15
    if (!p.y) air = false
    if (p.act === 'airJab' && p.contact) return send(I, 0)
    if (p.act === 'block' && p.power >= 100 && p.guard < 30 && roll() < 0.08) return E
    if (p.act === 'jump' && p.y && p.vy < 7 && !air && dx < 195) {
      air = true
      return send(p.vy > 1 && roll() < 0.33 ? D | K : pick([I, H, K]), 0)
    }
    if (p.contact && p.t !== last && p.y === 0 && p.act !== follow) {
      follow = p.act
      last = p.t
      wait = 0
      if (roll() < [0.4, 0.82, 0.97][level]) {
        if (p.power >= 100 && dx < 160 && (!grab || dx < 92) && roll() < 0.5) return send(S, 0)
        if (p.act === 'jab' && roll() < 0.72) return send(J, 0)
        if (p.act.startsWith('link_') && p.hit.size < moves[p.act].hits.length) {
          follow = ''
          return 0
        }
        if (['jab', 'lowJab', 'lowKick'].includes(p.act) && roll() < 0.51) return send(f | K, 0)
        if (p.act.startsWith('link_') || ['jab', 'kick', 'cross', 'lowJab', 'lowKick'].includes(p.act))
          return send(pick([H, H, I, D | H, f | I]), 0)
        if (['rush1', 'rush2'].includes(p.act)) return send(J, 0)
        if (p.act === 'upper' && p.char.style === 'arc' && dx < 134) return send(f | U | J, 0)
        if (p.act === 'upper' || p.act.startsWith('arc')) return dx < 145 ? dp() : qcb(I)
        if (moves[p.act]?.rank <= 3 && p.act !== 'sweep')
          return roll() < 0.46 ? qcb(J) : roll() < 0.68 ? qcb(I) : qcf(H)
      }
    }
    if ((!free(p) && p.act !== 'block') || p.y) return p.mask & U
    last = -1
    follow = ''
    if (wait > 0) {
      wait--
      return hold
    }
    const danger = sim.shots.find((s) => s.i !== side && Math.abs(s.x - p.x) < 205)
    if (danger) return roll() < 0.38 ? keep(f | U, 11) : keep(b | (danger.y < 65 ? D : 0), 18)
    if (q.act === 'down') return keep(dx > 108 ? f : b, 6)
    if (q.y > 40 && q.vy < 4 && dx < 170 && roll() < guardChance) return roll() < 0.57 ? dp() : keep(b, 12)
    if (attack?.rank && dx < 210 && q.t < attack.hits.at(-1).to && roll() < guardChance) {
      if (p.char.style === 'veil' && roll() < 0.42) return qcf(J)
      if (roll() < 0.18) return send(E | f, 0)
      return keep(b | (attack.hits[0].level === 'low' ? D : 0), 10)
    }
    if (p.act === 'block') return b | (p.low ? D : 0)
    if (roll() < [0.28, 0.12, 0.035][level]) return keep(pick([0, b, D]), [18, 10, 5][level])
    if (p.power >= 100 && roll() < 0.17 && dx < (!grab ? 210 : 94)) return send(S, 0)
    if (dx > 205) {
      if (
        ['frost', 'nova'].includes(p.char.style) &&
        roll() < (zone ? 0.62 : 0.3) &&
        !sim.shots.some((s) => s.i === side)
      )
        return qcf(pick([J, H]))
      if (dx < 335 && roll() < (fast ? 0.52 : 0.27)) return keep(f | U, 14)
      if (dx < 315 && roll() < 0.24) return qcf(I)
      if (dx < 380 && roll() < 0.12) return qcb(I)
      return send(f, 0, f, ...Array(Math.max(2, Math.min(34, Math.floor((dx - 165) / 8)))).fill(f))
    }
    if (dx > 137) {
      if (zone && roll() < 0.51) return keep(b, 10)
      if (roll() < 0.22) return keep(f | U, 8)
      if (roll() < 0.24) return send(f | I, 0)
      if (roll() < 0.28) return qcb(pick([J, I]))
      if (p.char.style === 'rush' || p.char.style === 'arc') return qcf(J)
      return keep(f, 7)
    }
    if (dx < 98 && (q.act === 'block' || grab || roll() < 0.13)) return grab ? qcf(J) : send(f | H | I, 0)
    if (defensive && roll() < 0.23) return keep(b | D, 7)
    if (roll() < 0.09) return send(E | f, 0)
    if (roll() < 0.14) return qcb(J)
    if (roll() < 0.09) return dp()
    if (roll() < 0.12) return qcf(pick([J, K, H]))
    return send(pick([J, J, f | K, f | K, K, H, D | J, D | K, D | H, D | I, f | H, I]), 0)
  }
}
