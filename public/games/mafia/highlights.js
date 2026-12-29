import { voteTotal } from './actions.js'

// The director can only use lines already on screen. A replay frame also
// contains later speeches, so trim by the playback cursor before looking back.
export function visibleLines(v, secrets) {
  let index = 0
  const rows = v.state.log.filter(row => {
    if (row.secret && (!v.recorded || v.state.review) && (!v.reveal || !secrets)) return false
    if (row.type === 'speech' && row.turn === v.turn && v.line != null) return index++ <= v.line
    return true
  })
  if (v.live) for (const sp of v.data.live_speeches || []) {
    rows.push({ ...sp, type:'speech', day:v.state.day, target:sp.suspect, campaign:!!v.state.election })
  }
  return rows
}

export function reason(row) {
  // Saved notes are part of the decision log, including in older replays.
  if (!row) return ''
  if (['speech','farewell','whisper'].includes(row.type)) return row.text
  if (row.decision_note) return row.decision_note
  const text = row.weight ? row.text.replace(/ · 1\.5 票$/,'') : row.text
  const index = text.indexOf('（')
  if (row.type !== 'wolf_chat' && index !== -1 && text.endsWith('）')) return text.slice(index+1,-1)
  return text.split('：').slice(1).join('：')
}

export function missingReason(person) {
  return person?.human
    ? {quote:'系统无从得知真人玩家的行动理由。',source:'真人操作'}
    : {quote:'',source:'行动记录'}
}

function evidence(rows, seat, target, names) {
  const vote = rows.findLast(r => r.type === 'vote' && r.seat === target && r.target)
  const check = rows.findLast(r => r.type === 'seer' && r.seat === seat)
  const challenge = rows.findLast(r => r.type === 'speech' && r.target === seat)
  if (vote) return ['第 ' + vote.day + ' 天投票', names[target] + ' → ' + names[vote.target]]
  if (check) return ['第 ' + check.day + ' 夜',check.text.split('（')[0]]
  if (challenge) return ['此前质疑',names[challenge.seat] + ' → ' + names[seat]]
  return null
}

const topics = {
  whisper:'狼队密议', seer:'预言家查验', wolf:'狼队决策', poison:'女巫用毒', heal:'女巫救人', hunter:'猎人开枪',
  hold:'女巫留药', vote:'放逐投票', election_vote:'警长竞选', speech:'发言', farewell:'遗言', badge:'警徽移交',
}
const decisions = ['whisper','wolf_chat','seer','witch','hunter','vote','election_vote','speech','farewell','badge','fool']
export const decisionsFor = (rows,seat) => rows.filter(r => r.seat === seat && decisions.includes(r.type))

function actionShot(v, rows) {
  const { action:a, match:{names} } = v
  if (!a.hit || !topics[a.kind]) return
  if (a.kind === 'whisper') {
    const row = a.person
    if (!row || !rows.includes(row)) return
    return {seat:row.seat,kind:'whisper',topic:'狼队密议',title:'本轮行动讨论',
      quote:row.text,source:'密议原话',day:row.day,night:true}
  }
  if (a.individual || a.proposal || (a.kind === 'wolf' && !a.targets.length && a.person?.seat)) {
    if (!rows.includes(a.person)) return
    const shot = manualShot(v,rows,a.person.seat,a.person)
    return {...shot,kind:a.kind === 'wolf' ? 'wolf' : 'ballot'}
  }
  const target = a.targets[0], to = names[target]
  const prior = rows.filter(r => r.turn <= v.turn)
  const resolved = rows.filter(r => r.turn > v.turn)
  if (a.kind === 'hold') {
    const seat = a.sources[0]
    const quote = reason(resolved.find(r => r.type === 'witch' && r.seat === seat && !r.target))
    if (!quote && !v.state.review) return
    const stock = [a.potions.heal && '解药',a.potions.poison && '毒药'].filter(Boolean)
    const detail = quote ? {quote,source:'决策理由'} : missingReason(v.people?.[seat])
    return {seat,kind:'hold',topic:'女巫行动',title:'保留药水',...detail,fact:['剩余',stock.join('、')]}
  }
  if (a.kind === 'vote') {
    if (!target) return
    const farewell = resolved.find(r => r.type === 'farewell' && r.seat === target)
    const voters = Object.keys(a.votes).filter(s => a.votes[s] === target)
    const count = voteTotal(voters,a.sheriff)
    const statement = prior.findLast(r => r.type === 'speech' && r.seat === target && r.day === v.state.day)
    const quote = farewell || statement
    return { seat:target, kind:a.fool ? 'fool' : a.election ? 'election' : 'exile',
      topic:a.fool ? '愚者翻牌' : a.election ? '警长竞选' : '放逐投票',
      title:a.fool ? '免于放逐' : a.election ? '当选警长' : '被放逐',
      quote:reason(quote), source:farewell ? '出局遗言' : '本轮发言',
      fact:[count + ' 票', voters.map(s => names[s]).join('、')] }
  }
  const wolf = resolved.findLast(r => r.type === 'wolf_chat' && r.seat && r.target === target)
  const seat = a.kind === 'wolf' ? wolf?.seat : a.sources.at(-1)
  if (!seat || !to) return
  const row = resolved.findLast(r => r.seat === seat && r.target === target && ['wolf_chat','seer','witch','hunter'].includes(r.type))
  const title = {seer:'查验 ' + to, wolf:'袭击 ' + to, heal:a.self ? '双药自救' : '救下 ' + to,
    poison:'毒杀 ' + to, hunter:'带走 ' + to}[a.kind]
  const verdict = a.kind === 'seer' ? (a.team === 'wolf' ? '狼人' : '好人') : ''
  const quote = reason(row)
  const shot = {seat,kind:a.kind,topic:topics[a.kind],title,verdict,quote,source:'决策理由'}
  if (v.state.review && !quote) {
    const discussion = a.kind === 'wolf' && resolved.filter(r => r.type === 'whisper' && r.turn === row?.turn)
    const own = discussion && discussion.findLast(r => r.seat === seat)
    if (own) {
      shot.quote = own.text
      shot.source = names[seat] + ' · 密议原话'
    } else {
      Object.assign(shot,missingReason(v.people?.[seat]))
    }
  }
  if (a.kind === 'heal' || a.kind === 'poison') {
    const stock = v.state.witch_potions
    const left = a.kind === 'heal' ? stock?.poison && '毒药' : stock?.heal && '解药'
    shot.fact = a.self ? ['剩余药水','双药耗尽'] : evidence(prior,seat,target,names)
      || (stock ? ['剩余药水',left || '已用完'] : null)
  } else if (a.kind === 'wolf' && a.sources.length > 1) {
    const suggestions = resolved.filter(r => r.type === 'wolf_chat' && r.seat && r.seat !== seat)
    if (suggestions.length) shot.fact = ['队友提议',suggestions.map(r => names[r.seat] + ' → ' + (r.target ? names[r.target] : '空刀')).join('、')]
  } else {
    shot.fact = evidence(prior,seat,target,names)
  }
  if (v.state.review && a.kind === 'wolf') {
    const peer = resolved.findLast(r => r.type === 'whisper' && r.turn === row?.turn
      && r.seat !== seat && r.text.includes('刀'))
    if (peer) shot.fact = [names[peer.seat] + ' · 密议原话', peer.text]
  }
  return shot
}

function speechShot(v,rows,manual) {
  const {seat,suspect,text,reply_to,challenge,mood} = v.speech
  const {state,match:{names}} = v
  const last = rows.findLastIndex(r => r.type === 'speech' && r.seat === seat)
  const prior = rows.slice(0,last)
  const previous = prior.findLast(r => r.type === 'speech' && r.day === state.day)
  const source = reply_to && prior.findLast(r => r.type === 'speech' && r.seat === reply_to && r.day === state.day)
  if (v.speech.autonomous) {
    const topic = v.speech.interrupt ? '主动插话' : v.speech.resume ? '继续发言' : '现场发言'
    if (!manual && !source && !v.speech.interrupt && !v.speech.resume) return
    const target = reply_to || suspect
    return {seat,kind:'speech',topic, title:target ? '对 ' + names[target] + ' 说' : names[seat],
      quote:text,source:'发言原话',fact:source ? [names[reply_to],source.text] : null,
      counter:target,duel:!!source}
  }
  if (source) return {seat,kind:'speech',topic:'当面对质 · ' + challenge,title:'回应 ' + names[reply_to],
    quote:text,source:'现场回应',fact:[names[reply_to],source.text],counter:reply_to,duel:true}
  const answer = previous?.target === seat
  const claim = /我是预言家|我跳预言家|查杀|我是女巫|我昨[夜晚]验|我是猎人|我验了/.test(text)
  const campaign = !!state.election
  if (!manual && !answer && !claim && !state.pk?.length && !campaign && state.sheriff !== seat) return
  const topic = state.pk?.length ? '平票辩护' : campaign ? '竞选发言' : answer ? '回应质疑'
    : state.sheriff === seat ? '警长归票' : '白天发言'
  // Never certify an identity claimed in a speech. A wolf can claim to be the seer.
  const title = answer ? '回应 ' + names[previous.seat] : suspect ? '质疑 ' + names[suspect] : topic
  const fact = answer && suspect && previous.seat !== suspect ? ['本轮怀疑',names[suspect]]
    : evidence(prior,seat,suspect,names)
  const counter = answer ? previous.seat : claim && suspect ? suspect : ''
  return {seat,kind:'speech',topic:title === topic ? '议会现场' : topic,title,quote:text,
    source:mood ? '发言原话 · ' + mood : '发言原话',fact,counter}
}

function manualShot(v,rows,seat,row) {
  const {state,match:{names}} = v
  const p = state.players[seat]
  const waiting = v.live && v.reveal && v.data.acting?.includes(seat)
  if (!row) return {seat,kind:'seat',topic:'选手视角',title:waiting ? '思考中…' : p.alive ? '等待行动' : '已出局',
    fact:[p.alive ? '场上存活' : '出局原因',p.alive ? state.seats.filter(s=>state.players[s].alive).length+' 人' : p.death_cause]}
  const to = names[row.target]
  const label = ['whisper','wolf_chat'].includes(row.type) ? '狼队密议' : row.type === 'witch' ? '女巫行动' : row.type === 'fool' ? '放逐投票' : topics[row.type]
  const title = row.type === 'whisper' ? '本轮行动讨论' : row.type === 'speech' ? to ? '质疑 ' + to : '议会发言'
    : row.type === 'farewell' ? '出局遗言'
    : row.type === 'fool' ? '愚者翻牌'
    : row.type === 'badge' ? to ? '传徽给' + to : '警徽作废'
    : row.text.split(/[（：]/)[0]
  const fact = evidence(rows.slice(0,rows.lastIndexOf(row)),seat,row.target,names)
  const quote = reason(row)
  const missing = v.state.review && !quote && ['wolf_chat','witch','seer','hunter','vote','election_vote'].includes(row.type)
  const source = row.type === 'whisper' ? '密议原话' : row.type === 'speech' ? '发言原话' : row.type === 'farewell' ? '遗言' : '决策理由'
  const detail = missing ? missingReason(v.people?.[seat]) : {quote,source}
  return {seat,kind:'seat',topic:label,title,...detail,fact,
    day:row.day, night:row.phase === 'night'}
}

export function chooseShot(v, rows, pinned, secrets, entry) {
  if (v.action && ['dawn','dusk','announce'].includes(v.action.kind)) return
  if (pinned && entry) return manualShot(v,rows,pinned,entry)
  const privateAction = v.action && !['vote','hunter'].includes(v.action.kind)
  const action = v.action && (!privateAction || (v.reveal && secrets)) && actionShot(v,rows)
  if (action && (!pinned || action.seat === pinned)) return action
  if (v.speech && (!pinned || v.speech.seat === pinned)) return speechShot(v,rows,!!pinned)
  if (pinned) return manualShot(v,rows,pinned,decisionsFor(rows,pinned).at(-1))
}
