import { finalKnife, usedPoison } from './actions.js'

// The last saved frame contains the cumulative journal. Index it once instead
// of fetching every frame just to find the individual speakers.
const labels = {
  whisper:'狼队密议', wolf_chat:'狼队决策', seer:'查验', witch:'用药决策', hunter:'开枪', speech:'发言',
  election_vote:'警长投票', vote:'放逐投票', farewell:'遗言', badge:'警徽',
}

const entryKey = row => [row.turn,row.type,row.seat,...(row.type === 'whisper' ? [row.round] : [])].join('/')

export function timeline(log, latest, reveal, live = []) {
  const turns = Array.from({length:latest+1},()=>[])
  let heal = true, poison = true
  for (const row of log) {
    if (!row.turn || !labels[row.type]) continue
    if (!reveal && (row.secret || ['whisper','wolf_chat','witch','seer'].includes(row.type))) continue
    if (row.type==='witch') {
      if (!row.target && !heal && !poison) continue
      if (row.target === row.seat) heal = poison = false
      else if (row.target && usedPoison(row)) poison = false
      else if (row.target) heal = false
    }
    turns[row.turn]?.push(row)
  }
  const nodes = [], ends = [], index = new Map()
  for (let turn=0; turn<=latest; turn++) {
    let line = 0
    for (const row of turns[turn]) {
      const {type,seat} = row
      const key = entryKey(row)
      index.set(key,nodes.length)
      const label = row.interrupt ? '插话' : row.resume ? '续言' : row.reply_to ? (row.autonomous ? '回应' : '当面对质') : row.campaign ? '竞选发言' : row.defense ? '平票辩护' : labels[type]
      nodes.push({turn,key,seat,label,line:type==='speech' ? line++ : null})
    }
    ends.push(nodes.length)
    nodes.push({turn,label:!turn ? '开局' : line ? '发言结束' : '阶段结算'})
  }
  live.forEach(({seat,reply_to,interrupt,resume,autonomous},line)=>nodes.push({turn:latest+1,line,seat,key:'live/'+seat,
    label:interrupt ? '插话' : resume ? '续言' : reply_to ? (autonomous ? '回应' : '当面对质') : '发言'}))
  function position(turn,line,clock) {
    if (clock?.action.entry) return index.get(clock.action.entry) ?? ends[turn]
    // A live animation can settle several votes at once.
    if (clock) {
      const last = clock.rows.findLast(row=>labels[row.type])
      if (last) return index.get(entryKey(last)) ?? ends[turn]
    }
    if (line != null) return (ends[turn-1] ?? -1)+1+line
    return ends[turn] ?? 0
  }
  return {nodes,ends,position,liveCount:live.length}
}

// The runner persists a discussion after all speakers finish, or on pause.
// A local snapshot lets a viewer step through published lines in the meantime.
export function discussion(state, speeches) {
  const turn = state.turn+1
  const rows = speeches.map(sp=>({...sp,turn,day:state.day,phase:'day_speech',type:'speech',
    target:sp.suspect,campaign:!!state.election,defense:!!state.pk?.length}))
  return {...state,turn,log:state.log.concat(rows),last_speeches:speeches,last_votes:{},provisional:true}
}

// A single saved turn may contain several decisions. The existing effects
// handle the outcome. Show ballots one at a time before announcing the tally.
export function replaySteps(steps, after) {
  const rows = after.log.filter(row=>row.turn===after.turn)
  const extra = rows.filter(r=>r.type==='badge' || (r.type==='farewell' && r.phase==='farewell'))
  const result = []
  function single(row,step) {
    result.push({...step, rows:[row], entry:entryKey(row), person:row})
  }
  function card(row) {
    single(row,{kind:'vote',ms:row.type === 'farewell' ? Math.min(8500, 2200 + (row.text?.length || 0) * 80) : 1540,sources:[row.seat],targets:[],
      votes:row.target ? {[row.seat]:row.target} : {}, individual:true})
  }
  for (const step of steps) {
    if (step.kind === 'dusk') extra.splice(0).forEach(card)
    if (step.kind === 'wolf' && step.rows.length) {
      for (const row of step.rows) {
        const proposal = !!row.seat && step.rows.length>1 && !finalKnife(row)
        single(row,{...step,ms:proposal ? 1580 : step.ms,sources:row.seat ? [row.seat] : [],targets:row.target ? [row.target] : [],proposal})
      }
    } else if (step.kind === 'vote') {
      const ballots = step.rows.filter(r=>['vote','election_vote'].includes(r.type))
      for (const row of ballots) card(row)
      result.push({...step,rows:step.rows.filter(r=>!ballots.includes(r) && r.type!=='farewell')})
      for (const row of step.rows) if (row.type==='farewell') card(row)
    } else if (step.rows.length===1 && labels[step.rows[0].type]) {
      single(step.rows[0],step)
    } else result.push(step)
  }
  extra.forEach(card)
  return result
}

// An independent arena worker can commit new frames to the same match while
// the local manager is idle. This label never starts or resumes a match.
export function syncDeadline(previous, next, now, deadline) {
  if (previous.id !== next.id || previous.running || previous.busy || next.running || next.busy || next.error) return 0
  const a = previous.matches.find(m => m.id === next.id)
  const b = next.matches.find(m => m.id === next.id)
  if (!a || !b || b.result || b.roomSeats || b.latest < a.latest) return 0
  if (b.latest > a.latest || b.usage?.count > a.usage?.count) return now + 30000
  return deadline > now ? deadline : 0
}
