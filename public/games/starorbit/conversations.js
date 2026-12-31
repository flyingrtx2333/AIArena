// Keep the archive verbatim. Never turn a stray JSON field in a letter into an order.
export function letterText(body, recipient) {
  const end = body.match(/([，。；,;])(?:交(?:[=:：]?(?:长贸|贸|盟|和|互|通|战|解|援)([\p{L}]{1,10}))?|复(?:[=:：]?[允拒]([\p{L}]{1,10}))?)[。！]?$/u)
  if (!end?.index) return body
  const name = end[2] || end[3]
  if (name && name !== recipient) return body
  return body.slice(0, end.index) + (end[1] === '。' ? '。' : '')
}

// Input is the director's already visible history, newest first, through the playhead.
export function conversations(events, seat = '') {
  const groups = new Map()
  const born = new Map()
  const deployed = new Map()
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]
    if (e.birth) {
      born.set(e.c, e.turn)
      for (const [c, duty] of deployed) if (duty.thread.pair.includes(e.c)) deployed.delete(c)
      if (seat === e.c) groups.clear()
      continue
    }
    if (e.kind === 'battle' && !e.lane) {
      for (const [c, duty] of deployed) {
        if (e.turn >= duty.until) deployed.delete(c)
        else if (e.at === duty.at && duty.thread.pair.every(k => e.forces?.[k] > 0)) {
          duty.thread.messages.push(e)
        }
      }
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
    if (e.kind === 'support') {
      if (e.relation === '增援' && e.until > e.turn && thread.count) {
        deployed.set(e.c, { at: e.at, until: e.until, thread })
      } else deployed.delete(e.c)
    }
    if (thread.count) thread.messages.push(e)
  }
  return [...groups.values()].filter(t => t.count).sort((a, b) => b.last.turn - a.last.turn)
}
