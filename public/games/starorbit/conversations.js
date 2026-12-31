// Keep the archive verbatim. Never turn a stray JSON field in a letter into an order.
export function letterText(body, recipient) {
  body = body.replace(/(.+)([，。；,;])谋[=:：](?:守诺|佯和|索贡|纳贡|拒贡|虚报|(?:密攻|离间|应攻|拒攻)[A-ZΓΔΘΛΣΩ])[。！]?$/u,
    (_, text, mark) => text + (mark === '。' ? mark : ''))
  const end = body.match(/([，。；,;])(?:交(?:[=:：]?(?:长贸|贸|盟|和|互|通|战|解|援)([\p{L}]{1,10}))?|复(?:[=:：]?[允拒]([\p{L}]{1,10}))?)[。！]?$/u)
  if (!end?.index) return body
  const name = end[2] || end[3]
  if (name && name !== recipient) return body
  return body.slice(0, end.index) + (end[1] === '。' ? '。' : '')
}

// A foreign report may cite public reputation, never the cabinet's motives.
export function politicalRecord(s, c, seat = '') {
  const n = s.nations[c], cabinet = n?.agent?.politics
  if (!(s.ruleset >= 37) || !cabinet || (seat && seat !== c)) return null
  const since = n.governmentSince || 0
  const memory = (cabinet.memory || []).filter(m => m.day >= since && m.day <= s.turn)
  return { trait: cabinet.trait, goal: cabinet.goal, memory: memory.reverse() }
}

// Reports of unverified intelligence must not tell a recipient whether it is false.
const labels = {
  plot: '密谋提议', plot_invite: '密谋邀请', plot_accept: '达成密约',
  plot_reject: '拒绝密约', plot_cancel: '密约失效', plot_strike: '联合出击',
  bluff: '战略欺骗', smear: '离间', exposed: '识破骗局', intel: '待核情报',
  believed: '采信情报', demand: '最后通牒', tribute_paid: '支付贡金',
  refused: '拒绝要求', oath: '承诺', honored: '履诺', broken: '失信',
  feint: '佯和', unpaid: '未支付', interrupted: '承诺中断', expired: '索贡期满',
}
export function politicalLabel(e) {
  if (e.kind === 'pact' && e.relation === '毁约') return '毁约'
  return e.kind === 'politics' ? (labels[e.tag] || '政局') : ''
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
    if (!['mail', 'pact', 'offer', 'war', 'support', 'politics'].includes(e.kind)) continue
    if (seat && e.private && !e.private.includes(seat)) continue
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
