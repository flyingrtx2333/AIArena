// Final, public facts only. A shared vote is not proof of anyone's intentions.
export function findings(state,names) {
  if (!state.result) return []
  const {players,seats} = state
  const wolf = s => players[s]?.team === 'wolf'
  const wolves = seats.filter(wolf)
  const ballots = new Map(), backing = new Map(), first = new Map(), aligned = new Map()
  const result = [], replies = []
  const put = (map,s,t,row) => {
    if (!map.has(s)) map.set(s,new Map())
    map.get(s).set(t,row)
  }
  const add = (label,text,r) => result.push({label,text,turn:r.turn,key:[r.turn,r.type,r.seat].join('/')})
  for (const r of state.log) {
    if (r.secret) continue
    if (r.type === 'vote') {
      if (!ballots.has(r.turn)) ballots.set(r.turn,[])
      ballots.get(r.turn).push(r)
    }
    if (!['speech','vote'].includes(r.type)) continue
    if (r.day === 1 && !wolf(r.seat) && wolf(r.target)) put(first,r.seat,r.target,r)
    if (r.reply_to) replies.push(r)
    if (r.type !== 'speech') continue
    for (const clause of r.text.split(/[。！!；;]/)) {
      if (/[?“”「」？]|如果|要是|假如|只要|除非/.test(clause)) continue
      const claim = clause.match(/(?:^|，)我(?:先|就|一直)?(?:保|信|站边)([^，,。]+)(?:，|$)/)
      if (!claim) continue
      const target = seats.find(s => names[s] === claim[1])
      if (target && target !== r.seat) put(backing,r.seat,target,r)
    }
  }
  const prior = new Map()
  let swing
  for (const votes of ballots.values()) {
    const totals = new Map(), day = votes[0].day
    for (const r of votes) {
      if (!r.target) continue
      totals.set(r.target,(totals.get(r.target)||0)+(r.weight||1))
      if (!wolf(r.seat) && !wolf(r.target) && votes.some(w=>wolf(w.seat) && w.target===r.target))
        put(aligned,r.seat,r.turn,r)
    }
    const before = prior.get(day)
    prior.set(day,votes)
    if (!before || !totals.size) continue
    const best = Math.max(...totals.values())
    if ([...totals.values()].filter(n=>n===best).length !== 1) continue
    const previousTotals = new Map()
    for (const r of before) if (r.target)
      previousTotals.set(r.target,(previousTotals.get(r.target)||0)+(r.weight||1))
    const high = Math.max(...previousTotals.values())
    for (const r of votes) {
      if (totals.get(r.target) !== best) continue
      const old = before.find(b=>b.seat===r.seat)?.target
      // The old option must actually have been legal on the runoff.
      if (!old || old === r.target || previousTotals.get(old)!==high) continue
      const after = new Map(totals)
      after.set(r.target,best-(r.weight||1))
      after.set(old,(after.get(old)||0)+(r.weight||1))
      const top = Math.max(...after.values())
      const leaders = [...after].filter(([,n])=>n===top)
      if (leaders.length===1 && leaders[0][0]===r.target) continue
      const outcome = leaders.length>1 ? '仍平票' : names[leaders[0][0]]+'票数最高'
      swing = [names[r.seat]+'改投'+names[r.target]+'，若不改票则'+outcome,r]
      break
    }
  }
  if (swing) add('关键改票',...swing)
  const reply = replies.findLast(r=>r.interrupt) || replies.find(r=>r.challenge==='查杀') || replies.at(-1)
  if (reply) {
    const label = reply.interrupt ? '主动插话' : reply.autonomous ? '现场回应' : '现场对质'
    const detail = !reply.autonomous && reply.challenge ? ' · '+reply.challenge : ''
    add(label,names[reply.seat]+' 回应 '+names[reply.reply_to]+detail,reply)
  }
  const leader = map => [...map].sort((a,b)=>b[1].size-a[1].size)[0]
  const spot = leader(first)
  if (spot) add(spot[1].size===wolves.length ? '首日点齐' : '首日识狼',
    names[spot[0]]+' 点中 '+[...spot[1].keys()].map(s=>names[s]).join('、'),[...spot[1].values()].at(-1))
  const fooled = leader(aligned)
  if (fooled) add('同票误投',names[fooled[0]]+' 有 '+fooled[1].size+' 轮与狼人同投好人',[...fooled[1].values()].at(-1))
  const hidden = wolves.filter(s=>players[s].alive && ![...ballots.values()].some(votes=>votes.some(r=>r.target===s)))
  if (prior.size >= 2 && hidden.length) add('零票潜伏',hidden.map(s=>names[s]).join('、')+' 存活至终局，没吃过放逐票',
    [...ballots.values()].at(-1)[0])
  const protectedWolves = new Map()
  let mutual
  for (const [s,targets] of backing) if (!wolf(s)) for (const [t,r] of targets) if (wolf(t)) {
    put(protectedWolves,t,s,r)
    if (backing.get(t)?.has(s)) mutual = [names[s]+' 与 '+names[t]+' 分属两边，曾互相力保',r]
  }
  if (mutual) add('跨阵营互保',...mutual)
  const cover = leader(protectedWolves)
  if (cover) add('替狼担保',[...cover[1].keys()].map(s=>names[s]).join('、')+' 曾公开支持狼人 '+names[cover[0]],cover[1].values().next().value)
  return result
}
