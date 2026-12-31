// Input is the director's already visible history, newest first, through the playhead.
export function conversations(events, seat = '') {
  const groups = new Map()
  const born = new Map()
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]
    if (e.birth) {
      born.set(e.c, e.turn)
      if (seat === e.c) groups.clear()
      continue
    }
    if (!['mail', 'pact', 'offer', 'war', 'support'].includes(e.kind)) continue
    const d = e.to || e.other
    if (!e.c || d?.length !== 1 || d === e.c || (seat && seat !== d && seat !== e.c)) continue
    const pair = [e.c, d].sort()
    const key = pair.join('') + '-' + Math.max(...pair.map(c => born.get(c) || 0))
    if (!groups.has(key)) groups.set(key, { key, pair, messages: [], count: 0 })
    const thread = groups.get(key)
    if (e.kind === 'mail' && e.body) {
      thread.last = e
      thread.count++
    }
    if (thread.count) thread.messages.push(e)
  }
  return [...groups.values()].filter(t => t.count).sort((a, b) => b.last.turn - a.last.turn)
}
