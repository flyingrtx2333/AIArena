import { finalKnife, usedPoison } from './actions.js'

// Project the visible journal a second time, this time from one seat.
// Never infer a check from the target's actual role, or use future frame data.
import { reason } from './highlights.js'

const confidential = new Set(['seer','wolf_chat','whisper','witch','witch_sight'])
// Display the public performance, not an inference about the player's motive.
const expressions = {
  agree:'认同',ponder:'沉思',wary:'警觉',hesitate:'迟疑',annoyed:'不耐',relief:'松口气',
  fierce:'认真',doubt:'疑惑',smug:'得意',wink:'眨眼',sweat:'冒汗',pout:'撇嘴',startle:'吃惊',
  laugh:'开怀',sigh:'叹气',fury:'生气',squeeze:'憋气',grit:'咬牙',cackle:'笑出泪',star:'星星眼',
  blank:'愣住',cry:'泪目',bashful:'脸红',dizzy:'眩晕',love:'爱心眼',neutral:'平静',
}
const gestures = {nod:'点头',shake:'摇头',lean:'前倾',back:'后仰',lower:'低头'}

function performanceOf(row,seat,names) {
  if (!row || row.secret) return ''
  const act = row.autonomous && row.seat === seat ? row : row.reactions?.[seat]
  if (!act) return ''
  return [act,...(act.beats || [])].map(pose=>[
    pose.intensity !== 0 && expressions[pose.expression],
    gestures[pose.gesture],
    names[pose.look_at] && '看向'+names[pose.look_at],
  ].filter(Boolean).join(' · ')).filter(Boolean).join(' → ')
}
const moves = {
  seer:'查验', witch:'女巫行动', wolf_chat:'狼队密议', hunter:'猎人开枪', badge:'移交警徽',
  speech:'发言', farewell:'遗言', fool:'翻牌免放逐', vote:'放逐投票', election_vote:'警长投票',
}
const strengths = {
  seer:'查验阵营', wolf:'与队友共同选刀', witch:'决定救人或用毒', hunter:'出局时可开枪，中毒除外',
  villager:'从发言和票型找狼', fool:'翻牌免放逐，失去投票权',
}

export function perspective({state, names, rows, privateFor, me}, seat) {
  const player = state.players[seat]
  // A player room sends a seat-scoped projection. Only the local seat has a
  // private notebook. Death alone does not reveal a card in a dark game.
  const personal = privateFor === 'all' || privateFor === seat
  const visible = personal || (!state.dark && !player.alive) || player.revealed || (me && player.role_name)
  const role = visible ? player.role : ''
  const wolf = personal && role === 'wolf'
  const name = s => names[s] || s
  const notes = [], facts = [], allies = [], checks = new Map(), ballots = new Map()
  const face = performanceOf(rows.findLast(row=>!row.secret),seat,names)
  if (face) facts.push(['现场表情',face])
  let link
  const cause = player.death_cause || player.cause
  const status = !player.alive ? (state.dark && privateFor !== 'all' && ['狼刀','毒杀'].includes(cause) ? '夜间出局' : cause || '已出局')
    : state.sheriff === seat ? '警长' : player.revealed ? '已翻牌' : '存活'
  if (wolf) {
    for (const [s,p] of Object.entries(state.players)) {
      if (s !== seat && p.role === 'wolf') allies.push(s)
    }
    if (allies.length) facts.push(['狼队同伴',allies.map(name).join('、')])
  }
  for (const row of rows) {
    const {type, target, seat:from, turn, day, text} = row
    const own = from === seat
    const secret = confidential.has(type) || !!row.secret
    const pack = ['whisper','wolf_chat'].includes(type) && wolf && (!player.death_turn || turn <= player.death_turn)
    if (secret && (!personal || (!own && !pack))) continue
    const night = confidential.has(type) || row.phase === 'night'
    const add = (label,body='',tone='plain') => {
      const item = {day,night,label,body,tone:secret ? 'private' : tone}
      notes.push(item)
      return item
    }
    if (type === 'death' && target?.split(',').includes(seat)) {
      add('出局',text,'danger')
    } else if (type === 'sheriff' && target === seat) {
      add('当选警长',text,'gold')
    } else if (type === 'badge' && target === seat) {
      add('接过警徽',text,'gold')
    } else if (type === 'hunter' && target === seat) {
      add(name(from) + ' 开枪带走我',reason(row),'danger')
    } else if (type === 'speech' && row.reply_to === seat) {
      add(name(from) + ' 回应我',text,'gold')
    } else if (type === 'speech' && target === seat) {
      add(name(from) + ' 质疑我',text,'danger')
    } else if ((type === 'vote' || type === 'election_vote') && target === seat) {
      const key = turn + '/' + type
      if (!ballots.has(key)) ballots.set(key,{voters:[],note:add(type === 'vote' ? '收到放逐票' : '收到警长票','',type === 'vote' ? 'danger' : 'gold')})
      const {voters,note} = ballots.get(key)
      voters.push(name(from) + (row.weight === 1.5 ? ' ×1.5' : ''))
      note.body = voters.join('、')
    } else if (type === 'witch_sight' && own) {
      add('刀口',text)
    } else if (type === 'whisper' && pack) {
      add(name(from) + ' · 狼队密议',text)
    } else if (pack && !from) {
      add(target ? '狼队决定袭击 ' + name(target) : '狼队决定空刀')
    } else if (pack && !target) {
      add((own ? '' : name(from) + ' ') + '选择空刀',reason(row))
    } else if (pack && !own) {
      add(name(from) + (finalKnife(row) ? ' 决定袭击 ' : ' 提议袭击 ') + name(target),reason(row))
    } else if (own && moves[type]) {
      let label = moves[type], body = reason(row), edge = ''
      if (type === 'seer') {
        const result = row.inspection ?? text.match(/→\s*(好人|狼人)/)?.[1]
        if (result) checks.set(target,result)
        label = '查验 ' + name(target) + (result ? ' · ' + result : '')
        edge = '查验'
      } else if (type === 'speech') {
        label = row.campaign ? '竞选发言' : row.defense ? '平票辩护' : '我的发言'
        if (row.reply_to) { edge = '回应'; label = '回应 ' + name(row.reply_to) }
        else if (target) { edge = '质疑'; label = '质疑 ' + name(target) }
        if (row.interrupt) label = '插话 · ' + label
        if (row.resume) label = '续言 · ' + label
      } else if (type === 'wolf_chat') {
        edge = finalKnife(row) ? '袭击' : '提议袭击'
        label = edge + ' ' + name(target)
      } else if (type === 'vote' || type === 'election_vote') {
        edge = type === 'vote' ? '投给' : '推选'
        label = target ? edge + ' ' + name(target) : label + ' · 弃票'
      } else if (type === 'witch') {
        edge = !target ? '' : usedPoison(row) ? '用毒' : '救下'
        label = !target ? '保留药水' : target === seat ? '双药自救' : edge + ' ' + name(target)
      } else if (type === 'hunter' || type === 'badge') {
        edge = type === 'hunter' ? '开枪带走' : '传徽给'
        label = target ? edge + ' ' + name(target) : text
      }
      const note = add(label,body,type === 'speech' ? 'plain' : 'gold')
      const other = row.reply_to || target
      if (edge && other && other !== seat && names[other]) {
        link = {target:other,edge,day,night}
        note.link = link
      }
    }
  }
  if (checks.size) {
    for (const team of ['狼人','好人']) {
      const confirmed = [...checks].filter(([,t])=>t===team).map(([s])=>name(s))
      if (confirmed.length) facts.push(['验出' + team,confirmed.join('、')])
    }
  }
  if (personal && role === 'witch') {
    const stock = state.potions || state.witch_potions
    if (stock) {
      const used = rows.filter(r=>r.type === 'witch' && r.seat === seat && r.target)
      const heal = stock.heal && !used.some(r=>!usedPoison(r))
      const poison = stock.poison && !used.some(r=>r.target === seat || usedPoison(r))
      facts.push(['剩余药水',[heal && '解药',poison && '毒药'].filter(Boolean).join('、') || '已用完'])
    }
  }
  if (state.sheriff && state.sheriff !== seat) facts.push(['警长',name(state.sheriff)])
  const revealed = Object.entries(state.players).filter(([s,p])=>s!==seat && ((!state.dark && !p.alive) || p.revealed) && p.role_name)
  if (revealed.length) facts.push(['公开身份',revealed.map(([s,p])=>name(s)+' · '+p.role_name).join('、')])
  if (state.election?.length) facts.push(['上警',state.election.map(name).join('、')])
  else if (state.pk?.length) facts.push(['平票',state.pk.map(name).join('、')])
  else if (!notes.length) {
    const signup = rows.findLast(r=>r.type==='signup')
    if (signup) facts.push(['警长竞选',signup.text.replace(/^上警\s*·\s*/,'')])
  }
  if (!facts.length && !notes.length) facts.push(['场上存活',Object.values(state.players).filter(p=>p.alive).length+' 人'])
  if (personal && !notes.length && role) notes.push({day:1,night:true,label:'拿到身份牌',body:strengths[role],tone:'private'})
  // At night, older links are available only by choosing their journal entry.
  if (state.phase === 'night' && (!link?.night || link.day !== state.day)) link = undefined
  return {seat, name:name(seat), personal, role, roleName:visible ? player.role_name : '', status,
    strength:personal && notes.length > 1 ? strengths[role] : '', facts, notes:notes.reverse(), link, allies}
}
