// The broadcast is derived from the same visible events as the log. Never read a later day.
const sum = (obj) => Object.values(obj || {}).reduce((a, b) => a + b, 0)
const loss = (e) => sum(e?.lost)
const mass = (e) => sum(e?.forces)
const hot = (e) => mass(e) + 2 * loss(e)

export function countryTitle(bloc, name) {
  const members = [...bloc].map(c => name(c))
  if (members.length < 2) return members[0] || ''
  const stems = members.map(n => [...n].slice(0, 2).join(''))
  return (stems[0] === stems[1] ? members.join('·') : stems.join('')) + '联邦'
}

export function arrayRace(s) {
  return s.ruleset >= 21 && s.science?.mode === 'array'
}

export function arrayUnlocked(s) {
  if (s.ruleset >= 23) return s.age?.arrayDay!==null && s.turn >= (s.age?.arrayDay ?? 96)
  return s.ruleset >= 21 && Object.values(s.science?.levels || {}).filter(v => v >= 5).length >= 2
}

// A federation counts both members' production, but it does not expose the
// other commander's supply network in a national view.
export function arraySites(s, bloc, fog) {
  return s.stars.filter(x => x.owner && bloc.includes(x.owner) && (!fog || x.owner === fog) &&
    x.linked && (x.id === 0 || (x.vein && (x.offline ?? -1) < s.turn)))
}

// Only the displayed frame can declare a winner. The archive's match summary
// already knows the outcome while a spectator is still replaying earlier days.
export function finalOutcome(s, name, english = false) {
  if (!s.result) return null
  const { winners, reason } = s.result
  const winner = s.ruleset >= 17 ? countryTitle(winners, name) : [...winners].map(c => name(c)).join(' × ')
  const title = winner ? winner + (english ? ' wins' : ' 获胜') : (english ? 'Draw' : '平局')
  const day = english ? 'Day ' + s.turn : '第 ' + s.turn + ' 日'
  let why = reason
  if (reason === '平局') why = english ? 'No victory condition met' : '无人达成胜利条件'
  if (reason === '科技胜利' && arrayRace(s)) why = english ? 'Technology victory · Galactic Core Array' : '科技胜利 · 银心阵列'
  return { title, detail: day + ' · ' + why }
}

export function territoryTarget(s, group) {
  return group.length > 1 && s.joint ? s.joint.target : s.target || 17
}

// Derive each observer's first sighting from the fields shared by live and
// compact replay frames. A scan need not have alerted the other empire.
export function firstContacts(frames, day, seat) {
  const current = frames[day].state
  const records = current.nations[seat]?.first_contacts
  if (current.ruleset >= 20 && records) {
    return new Map(Object.entries(records)
      .filter(([, record]) => record.turn <= current.turn)
      .sort(([, a], [, b]) => a.turn - b.turn)
      .map(([other, record]) => [other, { seat, other, ...record }]))
  }
  const found = new Map()
  for (let i = 0; i <= day; i++) {
    const s = frames[i].state
    const known = s.nations[seat]?.known
    if (!known) continue
    const meet = (other, via, at = null) => {
      if (!other || other === seat || !s.nations[other] || found.has(other)) return
      found.set(other, { seat, other, turn: s.turn, via, at })
    }
    for (const [id, k] of Object.entries(known)) {
      if (k.turn === s.turn) meet(k.owner, '星系侦察', +id)
    }
    for (const e of s.events) {
      if (e.private && !e.private.includes(seat)) continue
      const inSight = e.at != null && known[e.at]?.turn === s.turn
      if (e.kind === 'battle' && (inSight || e.participants?.includes(seat))) {
        for (const c of e.participants || []) meet(c, e.lane ? '航道遭遇' : '舰队交战', e.lane ? null : e.at)
      } else if (e.kind === 'move' && inSight) meet(e.c, '发现舰队', e.at)
      else if (e.kind === 'claim' && (e.old === seat || e.c === seat)) {
        meet(e.c === seat ? e.old : e.c, '星系易主', e.at)
      } else if (e.kind === 'broadcast' && e.to?.includes(seat)) meet(e.c, '收到广播')
      else if (['war', 'mail', 'offer', 'trade', 'pact', 'tribute', 'cede'].includes(e.kind)) {
        const peer = e.other || e.to
        if (peer === seat || e.c === seat) meet(peer === seat ? e.c : peer, '外交通讯')
      }
    }
    if (found.size === Object.keys(s.nations).length - 1) break
  }
  return found
}

// A lane is an event location only. It never owns territory or gets a stellar garrison.
export function battleSite(s, i) {
  if (!(i < 0)) return s.stars[i]
  const { lane } = s.events.find(e => e.at === i && e.lane)
  return { id: i, name: lane.map(j => s.stars[j].name).join(' ↔ '), kind: '航道', lane }
}

export function campaignAt(frames, day, visible, fog) {
  const s = frames[day].state
  const previous = frames[Math.max(0, day - 1)].state
  const today = s.events.filter((e) => visible(s, e))
  const fights = today.filter((e) => e.kind === 'battle')
  const claims = today.filter((e) => e.kind === 'claim')
  const moves = today.filter(e => e.kind === 'move' && e.arrived !== 0)
    .map(e => e.encounter ? { ...e, num: e.arrived } : e)
  const incidents = [
    ...(s.result ? [] : (s.incidents || []).filter(e => visible(s, e))),
    ...(s.front_event && !s.result && visible(s, s.front_event) ? [s.front_event] : []),
    ...today.filter(e => e.kind === 'anomaly' && ['resolved', 'closed'].includes(e.phase)),
  ]
  const sites = new Set([...fights, ...claims, ...moves, ...incidents].map((e) => e.at))
  const actions = new Map()
  let first = true, firstLane = true
  for (let i = 1; i <= day; i++) {
    const snap = frames[i].state
    for (const e of snap.events) {
      if (!(e.kind === 'battle' || (e.kind === 'claim' && e.old)) || !visible(snap, e)) continue
      if (i < day && e.kind === 'battle') first = false
      if (i < day && e.lane) firstLane = false
      const record = actions.get(e.at) || { first: i, transfers: 0, lost: 0, fights: 0, dates: [] }
      if (e.kind === 'battle') {
        record.lost += loss(e)
        record.fights++
      } else record.transfers++
      if (record.dates.at(-1) !== i) record.dates.push(i)
      actions.set(e.at, record)
    }
  }
  let leader, goal, count
  for (const [c, n] of Object.entries(s.nations)) {
    const race = Object.entries(n.progress || {}).sort((a, b) => b[1] - a[1])[0]
    if (race && (!count || race[1] > count)) [leader, goal, count] = [c, ...race]
  }
  let rulers
  for (const [bloc, days] of Object.entries(s.streak || {})) {
    if (!count || days > count) {
      rulers = [...bloc]
      leader = rulers[0]
      goal = '领土胜利'
      count = days
    }
  }
  if (s.result && !s.result.winners?.includes(leader)) leader = null
  const supply = new Set(),
    critical = []
  const current = (x) => !fog || fog === x.owner
  const arrayNotice = today.find(e => e.kind === 'race' && e.mode === 'array' && ['broken', 'unlocked'].includes(e.phase))
  const contested = arrayUnlocked(s)
  const array = arrayRace(s) && (!s.result || s.result.reason === '科技胜利')
  const targets = array && arraySites(s, s.science.bloc, fog)
  const legacySupply = !(s.ruleset >= 17) && leader && ['科技胜利', '经济胜利'].includes(goal)
  const suppliers = array ? s.science.bloc : legacySupply ? leader : ''
  // The shortest paths below are visual aids, not claims of exclusive supply.
  for (const seat of suppliers) {
    if (fog && seat !== fog) continue
    const home = s.nations[seat].home
    const queue = [home],
      parent = new Map([[home, null]])
    for (const i of queue) {
      const x = s.stars[i]
      if (!x || x.owner !== seat || !x.linked) continue
      const target = array ? targets.includes(x) : goal === '科技胜利'
        ? x.vein && (x.offline ?? -1) < s.turn : x.focus === '贸易' && x.population >= 3
      if (target) {
        critical.push(i)
        for (let b = i; parent.get(b) != null; b = parent.get(b)) supply.add(parent.get(b) + '>' + b)
      }
      for (const j of x.links)
        if (!parent.has(j) && s.stars[j].owner === seat && s.stars[j].linked) {
          queue.push(j)
          parent.set(j, i)
        }
    }
  }
  const fronts = [],
    isolated = []
  for (const x of s.stars) {
    if (!x.owner || !current(x)) continue
    if (x.linked === false) isolated.push(x.id)
    for (const j of x.links) {
      if (
        !fog &&
        j > x.id &&
        s.stars[j].owner &&
        s.wars.some((w) => w.includes(x.owner) && w.includes(s.stars[j].owner)) &&
        x.owner !== s.stars[j].owner
      )
        fronts.push([x.id, j, x.owner, s.stars[j].owner])
    }
  }
  const candidates = [...sites]
    .map((i) => {
      const star = battleSite(s, i),
        fight = fights.find((e) => e.at === i),
        claim = claims.find((e) => e.at === i)
      const inbound = moves.filter((e) => e.at === i).sort((a, b) => b.num - a.num)
      const incident = incidents.find(e => e.at === i)
      const capital = !fog && Object.values(previous.nations).some((n) => n.home === i)
      let weight = inbound.reduce((v, e) => v + e.num, 0)
      if (fight) weight += hot(fight) * 2 + (capital ? 35 : 0)
      if (fight?.lane && firstLane) weight += 42
      if (fight?.action?.field?.hits.length) weight += 14
      if (claim) weight += (claim.old ? 25 : 6) + (claim.old && capital ? 86 : 0) + (star.vein ? 65 : 0)
      if (claim && critical.includes(i) && leader === claim.c) weight += 200
      if (contested && (fight || claim) && (i === 0 || star.vein)) weight += i === 0 ? 100 : 40
      if (incident) weight += incident.phase === 'closed' ? 0 : incident.start === day || incident.phase ? 24 : 5
      return { at: i, star, fight, claim, inbound, capital, weight, incident, record: actions.get(i) }
    })
    .sort((a, b) => b.weight - a.weight || a.at - b.at)
  const main = candidates[0],
    second =
      candidates
        .slice(1)
        .filter((o) => o.fight)
        .sort((a, b) => hot(b.fight) - hot(a.fight))[0] || candidates[1]
  const battle = main?.fight
  const cut = !!(
    battle &&
    !s.result &&
    !count &&
    (first || (Math.min(...Object.values(battle.forces)) >= 2 && (loss(battle) >= 3 || mass(battle) >= 8)))
  )
  const moment = !!(
    count ||
    s.result ||
    cut ||
    (main?.incident && (main.incident.start === day || main.incident.phase === 'resolved')) ||
    (main?.claim?.old && (main.capital || main.star.vein)) ||
    today.some((e) => ['war', 'fall', 'race', 'cede'].includes(e.kind))
  )
  return {
    main,
    arrayNotice,
    contested,
    incidents,
    rulers,
    second,
    cut,
    moment,
    leader,
    goal,
    count,
    actions,
    critical,
    supply: [...supply].map((x) => x.split('>').map(Number)),
    fronts,
    isolated,
  }
}

export function headline(shot, s, name) {
  const { main: m, goal, count, leader, critical } = shot
  if (!s.result && !count && shot.arrayNotice) {
    const event = shot.arrayNotice
    const broken = event.phase === 'broken'
    return {
      tag: broken ? '胜局逆转' : '科技竞赛',
      title: broken ? countryTitle(event.bloc, name) + ' · 银心阵列中断' : '银心阵列解锁',
      detail: broken ? '连续运转天数归零' : '满科技后连续 3 天连通银心、维持至少 2 处晶脉运转',
      of: event.c,
    }
  }
  if (!s.result && !count && s.age?.crisis) {
    const { name: title, aid, need, end } = s.age.crisis
    const progress = Object.values(aid).reduce((sum, value) => sum + value, 0)
    return { tag: '银河危机', title, detail: `联合救援 ${progress} / ${need} · 至第 ${end} 日` }
  }
  const ready = s.joint?.ready?.[0]
  if (!s.result && !count && ready) {
    return {
      tag: '联盟预警',
      title: [...ready].map((c) => name(c)).join(' × '),
      detail: `盟龄已满 ${s.joint.wait} 天，明日起守住至少 ${s.joint.target} 星系连续 3 天即可称霸`,
      of: ready[0],
    }
  }
  if (!m && !s.result && !count) return null
  if (m?.incident && !m.fight && !m.claim?.old && !count && !s.result) {
    const e = m.incident
    return {
      tag: e.phase ? '事件结果' : '星系事件',
      title: m.star.name + ' · ' + e.title,
      detail: e.topic === 'front' ? '明日 · ' + e.field.rule : e.detail || name(e.c) + ' · 剩 ' + (e.due - s.turn) + ' 天',
      of: e.c,
    }
  }
  const race = !!count && (!s.result || s.result.reason === goal)
  const of = race
    ? leader
    : s.result?.winners?.[0] || m?.claim?.c || m?.inbound[0]?.c || m?.fight?.participants[0]
  const x = m?.star.name
  const rec = m?.record
  const timeline =
    rec?.transfers > 1 ? '第 ' + rec.transfers + ' 次易主' : rec?.fights > 1 ? rec.fights + ' 次交战' : ''
  const winner = s.result && ([...(s.result.winners || '')].map((c) => name(c)).join(' × ') || '平局')
  const raceSites = critical.map((i) => s.stars[i].name).join('、')
  let tag, title, detail
  if (s.result || count) {
    tag = s.result ? '终局' : count === 1 ? '胜利倒计时' : '最后一次行动'
    title = s.result
      ? winner + ' · ' + s.result.reason
      : (shot.rulers || [leader]).map((c) => name(c)).join(' × ') + ' · ' +
        (shot.rulers?.length > 1 ? '联合称霸' : goal) + ' ' + count + '/3'
    detail = raceSites
      ? raceSites + (goal === '科技胜利' ? '  ·  晶脉运转' : '  ·  商港连通')
      : m?.claim?.old
        ? name(m.claim.c) + '夺取' + x
        : m?.fight
          ? x + '交火 · 损失 ' + loss(m.fight) + ' 艘'
          : ''
    if (s.ruleset >= 17) {
      const bloc = s.result?.winners ?? s.science?.bloc ?? ''
      const nation = countryTitle(bloc, name)
      if (s.result) title = (nation ? nation + ' · ' : '') + s.result.reason
      else if (arrayRace(s)) {
        title = nation + ' · 银心阵列 ' + count + '/3'
        detail = '银心连通 · 晶脉 ≥ 2 · 还需 ' + (3 - count) + ' 天'
      } else if (s.science?.days) {
        const rival = Math.max(0, ...Object.entries(s.science.levels).filter(([k]) => k !== bloc).map(([, v]) => v))
        title = nation + ' · 科技领先 ' + count + '/3'
        detail = '科技 6 比 ' + rival + ' · 还需保持 ' + (3 - count) + ' 天'
      }
    }
    if (s.result) detail = '查看终局结算'
    else if (shot.rulers) {
      detail = `守住至少 ${territoryTarget(s, shot.rulers)} 个星系，还需 ${3 - count} 天`
    }
  } else if (m.claim && (m.claim.old || m.star.vein || (shot.contested && m.at === 0))) {
    tag = shot.contested && m.at === 0 ? '银心争夺' : m.capital && m.claim.old ? '首都易主' : m.star.vein ? '晶脉争夺' : '领土易主'
    title = name(m.claim.c) + (m.claim.old ? '攻占' : '控制') + x
    detail = [
      m.claim.old ? name(m.claim.old) + ' → ' + name(m.claim.c) : '新领地',
      timeline,
      rec?.lost ? '累计战损 ' + rec.lost + ' 艘' : '',
    ]
      .filter(Boolean)
      .join('  ·  ')
  } else if (m.fight) {
    const field = m.fight.action?.field
    tag = m.fight.lane ? '航道遭遇' : field?.hits.length ? field.title : m.capital ? '首都会战' : shot.cut ? '舰队会战' : '前线交火'
    title = m.fight.lane ? x : x + (rec?.fights > 1 ? '争夺战' : '之战')
    detail =
      m.fight.participants.map((k) => name(k) + ' ' + (m.fight.forces[k] ?? 0)).join('  ×  ') +
      '   ·   ' +
      (timeline ? timeline + '  ·  累计损失 ' + rec.lost + ' 艘' : '战损 ' + loss(m.fight) + ' 艘')
  } else {
    tag = m.claim ? '开拓' : '舰队调动'
    title = name(of) + (m.claim ? '接管' : '驶向') + x
    detail = m.inbound.length
      ? m.inbound
          .map((e) => s.stars[e.src].name + '  ' + e.num + ' 艘')
          .slice(0, 3)
          .join('  ·  ')
      : ''
  }
  return { tag, title, detail, of }
}
