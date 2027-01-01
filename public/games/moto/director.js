import { strikeTime } from './wild.js'

// Compile from the immutable replay, so scrubbing backwards never accumulates stats
// or changes the camera cut. Times are on the race clock, independent of playback rate.
export function direct(frame, events) {
  const { seats, samples, dt } = frame
  const duration = (samples.length - 1) * dt
  const results = frame.scores.at(-1)
  const pairs = new Map()
  const moments = []
  const stop = new Map(events.filter((e) => e.kind === 'fault' || e.kind === 'out').map((e) => [e.seat, e.t]))
  for (const r of results) if (r.time != null) stop.set(r.seat, r.time)
  function pair(a, b) {
    const keys = [a, b].sort()
    const id = keys.join('')
    if (!pairs.has(id)) {
      const counts = () => ({ hits: 0, counters: 0, passes: 0 })
      pairs.set(id, { keys, [a]: counts(), [b]: counts(), ahead: null, weight: 0 })
    }
    return pairs.get(id)
  }
  function moment(kind, t, a, b, score, slow = false, end = t + 2) {
    moments.push({ kind, t, a, b, score, slow, start: Math.max(0, t - 1.1), end: Math.min(end, duration) })
  }

  // Counter only a previous hit, never the other half of the same simultaneous kick.
  const blows = new Set(events.filter((e) => e.kind === 'kick').map((e) => e.t + e.seat + e.other))
  const last = new Map()
  const featured = new Set()
  for (const { kind, seat: a, other: b, t, cause, contact, end, move, item } of events) {
    if(kind==='out' && cause==='coil') {
      moment('flatten',contact,a,undefined,17,true,contact+1.85)
      const tip=events.find(e=>e.kind==='tip' && e.car===frame.course?.loads?.[item]?.car)
      if(tip) moments.at(-1).start=Math.max(0,tip.contact-.8)
    } else if(kind==='tip'||kind==='spill'||kind==='scatter') {
      moment(kind,contact,a,undefined,kind==='tip'?12:kind==='spill'?9:8,true,contact+2.3)
    } else if (kind === 'fall' && cause) {
      if (cause === 'pileup') {
        const hit = events.find((e) => e.kind === 'pileup' && e.contact === contact && e.seat === a)
        moment('pileup', contact, a, hit?.other, 10.5, true, end + 0.3)
        continue
      }
      const title = { traffic: 'eject', rail: 'rail', bump: 'crash', kick: 'knockdown' }[cause] || 'fall'
      moment(title, contact, a, undefined, cause === 'traffic' ? 11 : 10, true, end + 0.64)
    } else if (kind === 'fall') {
      const hit = events.find((e) => e.t === t && e.kind === 'kick' && e.other === a)
      moment('fall', t, a, hit?.seat, 8, true)
    } else if (kind === 'kick') {
      const p = pair(a, b)
      p[a].hits++
      p.weight += 2
      const mutual = blows.has(t + b + a)
      const reply = !mutual && t - last.get(b + a) <= 3
      if (reply) {
        p[a].counters++
        last.delete(b + a)
      }
      last.set(a + b, t)
      const time = frame.series?.mode === 'wild' ? strikeTime(frame, t) : t
      if (mutual) {
        if (a < b) moment('mutual', time, a, b, 9, true)
      } else {
        const debut = frame.series?.mode === 'wild' && move && !featured.has(move)
        if (debut) featured.add(move)
        moment(reply ? 'counter' : 'kick', time, a, b, debut ? 8 : reply ? 7 : 4, !!debut)
        if (move) moments.at(-1).move = move
      }
    } else if (kind === 'steal' || kind === 'spin') {
      moment(kind,contact,a,b,kind==='steal'?11.5:8.5,true,end+.95)
    } else if (kind === 'block') moment('block', t, a, b, 2)
  }

  const leaders = []
  let leader
  for (const [tick, row] of samples.entries()) {
    const t = tick * dt
    const distance = (k) => row[seats.indexOf(k)][0]
    const active = seats.filter((k) => !(stop.get(k) <= t)).sort((a, b) => distance(b) - distance(a))
    if (!active.includes(leader) || distance(active[0]) - distance(leader) >= 2) leader = active[0]
    leaders.push(leader || results[0].seat)
    // A pass must cross both sides of a 2 m deadband. Ignore grid order, ties and finish jitter.
    for (let i = 0; i < active.length; i++) {
      for (let j = i + 1; j < active.length; j++) {
        const a = active[i],
          b = active[j]
        if (distance(a) - distance(b) < 2) continue
        const p = pair(a, b)
        if (p.ahead === b) {
          p[a].passes++
          p.weight++
          moment(i === 0 && t < results[0].time ? 'lead' : 'pass', t, a, b, i === 0 ? 6 : 1)
        }
        p.ahead = a
      }
    }
  }

  const [first, second] = results
  if (first?.time && second?.time && second.time - first.time <= 0.35) {
    moment('photo', first.time, first.seat, second.seat, 12, true)
  }
  const ranked = moments.sort((a, b) => b.score - a.score || b.t - a.t)
  const cuts = []
  for (const m of ranked) {
    if (!cuts.some((c) => m.start < c.end + 0.3 && m.end + 0.3 > c.start)) cuts.push(m)
  }
  // Keep incidents from the race for first place ahead of late clean-up
  // laps. Show one of each kind before filling spare slots with repeats.
  const finish = first?.time ?? duration
  const priority = [...cuts].sort((a, b) => Number(a.t > finish) - Number(b.t > finish))
  const picks = []
  for (const cut of priority) {
    if (!picks.some((p) => p.kind === cut.kind)) picks.push(cut)
    if (picks.length === 3) break
  }
  const clips = [...picks, ...priority.filter((c) => !picks.includes(c))]
    .slice(0, 3)
    .sort((a, b) => a.t - b.t)
  const rivals = [...pairs.values()].filter((p) => p.weight).sort((a, b) => b.weight - a.weight)
  const shots = cuts
    .filter((c) => c.score >= 4)
    .sort((a, b) => a.t - b.t)
    .map((c) => ({ ...c }))
  // Don't flash back to the leader between adjacent duels.
  for (const [i, shot] of shots.entries()) {
    const previous = shots[i - 1]
    if (!previous && shot.start < 1) shot.start = 0
    if (previous && shot.start - previous.end < 1.5) previous.end = shot.start
  }
  function at(t, clip) {
    const shot = clip || shots.find((c) => t >= c.start && t < c.end)
    const target = shot?.a || leaders[Math.min(leaders.length - 1, Math.floor(t / dt))]
    return {
      follow: seats.indexOf(target),
      partner: seats.indexOf(shot?.b),
      slow: !!shot?.slow && t >= shot.t - 0.38 && t <= shot.t + 0.32,
    }
  }
  return { at, clips, rivals }
}
