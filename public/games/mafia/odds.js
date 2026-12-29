import { finalKnife, usedPoison } from './actions.js'

// A spectator estimate, never an input to the players or to game resolution.
// Only the displayed frame and journal prefix are available to the estimator.
export function position(state,rows) {
  const seats = state.seats.filter(s=>state.players[s].alive)
  // A reshuffle of the same starting roles shouldn't change the opening odds.
  seats.sort((a,b)=>state.players[a].role.localeCompare(state.players[b].role))
  const index = s => seats.indexOf(s)
  const election = !!state.election
  const night = ['night','signup','dawn'].includes(state.phase) || election
  const today = rows.filter(r=>r.day === state.day)
  const latest = type => today.findLast(r=>r.type === type)
  const potion = latest('witch')
  const suspects = {}, votes = {}
  for (const row of today) {
    if (row.type === 'speech' && !!row.campaign === election && !!row.defense === !!state.pk?.length) {
      if (row.target) suspects[index(row.seat)] = index(row.target)
    }
    if (row.type === (election ? 'election_vote' : 'vote') && row.turn > state.turn) {
      votes[index(row.seat)] = index(row.target)
    }
  }
  return {
    roles:seats.map(s=>state.players[s].role), rule:state.win_rule || 'parity',
    day:state.day, limit:state.max_days || state.day + state.seats.length * 2, night, election, suspects, votes,
    candidates:(state.election || []).map(index), pk:(state.pk || []).map(index),
    badge:index(state.sheriff), revealed:seats.findIndex(s=>state.players[s].revealed),
    heal:!!state.witch_potions?.heal, poison:!!state.witch_potions?.poison, self:!!state.double_save,
    checked:rows.filter(r=>r.type==='seer').map(r=>index(r.target)).filter(i=>i>=0),
    // In 12-seat games the announced decisions precede the sheriff election.
    // Do not take a pending casualty or the eventual winner from a later frame.
    attack:index(today.findLast(r=>r.type==='wolf_chat' && finalKnife(r))?.target),
    inspected:!!latest('seer'), potion:potion ? index(potion.target) : null,
    poisoned:!!potion && usedPoison(potion),
    shot:index(today.findLast(r=>r.type==='hunter' && r.turn>state.turn)?.target),
  }
}

export function outcome(rule,wolves,people,gods) {
  if (!wolves) return 'good'
  if (!people && !gods) return 'wolf'
  if (rule === 'edge' && (!people || !gods)) return 'wolf'
  if (rule === 'parity' && wolves >= people+gods) return 'wolf'
}

export const samples = 1024

// Fixed policy weights represent imperfect reads and coordination, not
// measured model strengths. Reuse the same random streams on every seek.
function play(p,seed) {
  function random() {
    seed = (Math.imul(1664525,seed)+1013904223) >>> 0
    return seed/4294967296
  }
  const {roles,rule} = p
  const seer = roles.indexOf('seer'), witch = roles.indexOf('witch')
  const wolf = i => roles[i] === 'wolf'
  let alive = roles.map((_,i)=>i)
  let {badge,revealed,heal,poison} = p
  const checked = new Set(p.checked)
  function winner() {
    let wolves = 0, people = 0
    for (const i of alive) {
      if (wolf(i)) wolves++
      else if (roles[i] === 'villager') people++
    }
    return outcome(rule,wolves,people,alive.length-wolves-people)
  }
  function pick(pool,weight) {
    if (!pool.length) return -1
    if (!weight) return pool[Math.floor(random()*pool.length)]
    const weights = pool.map(weight)
    let roll = random()*weights.reduce((a,b)=>a+b,0)
    for (let j=0;j<pool.length;j++) if ((roll-=weights[j])<0) return pool[j]
    return pool.at(-1)
  }
  const suspicion = i => checked.has(i) && alive.includes(seer) ? (wolf(i) ? 7 : .25) : wolf(i) ? 1.8 : 1
  function deaths(victim,poisoned,shot) {
    alive = alive.filter(i=>i!==victim && i!==poisoned)
    if (roles[victim]==='hunter' && victim!==poisoned) {
      const target = shot>=0 ? shot : pick(alive,suspicion)
      alive = alive.filter(i=>i!==target)
    }
    if (!alive.includes(badge)) badge = -1
  }

  function ballot(first,campaign,pk=[]) {
    const eligible = alive.filter(i=>i!==revealed)
    const pool = pk.length ? pk : campaign ? p.candidates : eligible
    const excluded = campaign ? p.candidates : pk
    const voters = eligible.filter(i=>!excluded.includes(i))
    const weight = i => campaign ? 1 : suspicion(i)
    const focus = pick(pool,weight)
    const pack = pick(pool.filter(i=>wolf(i)===campaign))
    const tally = new Map()
    for (const i of voters) {
      let to = first ? p.votes[i] : undefined
      if (to == null) {
        const named = first && !campaign ? p.suspects[i] : undefined
        if (pool.includes(named) && random()<.62) to = named
        else if (wolf(i) && pack>=0 && random()<.78) to = pack
        else if (focus!==i && random()<.48) to = focus
        else to = pick(pool.filter(j=>j!==i),weight)
      }
      if (to>=0) tally.set(to,(tally.get(to)||0)+(i===badge ? 1.5 : 1))
    }
    const top = Math.max(...tally.values())
    const leaders = pool.filter(i=>tally.get(i)===top)
    if (leaders.length===1) return leaders[0]
    if (!pk.length && leaders.length && (campaign || leaders.length<voters.length)) {
      return ballot(false,campaign,leaders)
    }
    return -1
  }

  for (let day=p.day;day<=p.limit;day++) {
    const first = day===p.day
    if (!first || p.night) {
      const victim = first && p.attack>=0 ? p.attack : pick(alive.filter(i=>!wolf(i)))
      if (alive.includes(seer) && !(first && p.inspected)) {
        const target = pick(alive.filter(i=>i!==seer && !checked.has(i)))
        if (target>=0) checked.add(target)
      }
      let saved = false, poisoned = -1
      if (first && p.potion!=null) {
        if (p.poisoned) { poisoned=p.potion; poison=false }
        else if (p.potion>=0) { saved=true; heal=false; if (victim===witch) poison=false }
      } else if (alive.includes(witch)) {
        if (heal && (victim!==witch || (p.self && day===1 && poison))) {
          saved = true
          heal = false
          if (victim===witch) poison=false
        } else if (poison && (victim===witch || random()<.55)) {
          poisoned = pick(alive.filter(i=>i!==witch),suspicion)
          poison = false
        }
      }
      if (first && p.election) badge = ballot(true,true,p.pk)
      deaths(saved ? -1 : victim,poisoned,first ? p.shot : -1)
      const result = winner()
      if (result) return result
    }
    const current = first && !p.night
    const exiled = ballot(current,false,current ? p.pk : [])
    if (roles[exiled]==='fool') {
      revealed = exiled
      if (badge===exiled) badge=-1
    } else deaths(exiled,-1,current ? p.shot : -1)
    const result = winner()
    if (result) return result
  }
  return 'draw'
}

export function estimate(p) {
  const tally = {good:0,wolf:0,draw:0}
  for (let i=1;i<=samples;i++) tally[play(p,Math.imul(i,0x9e3779b1))]++
  const good = Math.round(100*tally.good/samples)
  const wolf = 100-Math.round(100*(tally.good+tally.draw)/samples)
  return {good,draw:100-good-wolf,wolf}
}
