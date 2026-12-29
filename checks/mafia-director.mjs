import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chooseShot, decisionsFor, visibleLines, reason } from '../public/games/mafia/highlights.js'
import { perspective } from '../public/games/mafia/perspective.js'
import { timeline, replaySteps, discussion, syncDeadline } from '../public/games/mafia/timeline.js'
import { caption, sequence, roomSequence, openingNight } from '../public/games/mafia/actions.js'
import { routes, tableLinks, tableVotes } from '../public/games/mafia/relations.js'
import { tablePosition } from '../public/shared/seat-cues.js'
import { estimate, outcome, position } from '../public/games/mafia/odds.js'
import { findings } from '../public/games/mafia/recap.js'

const names = {A:'知微',B:'千夜',C:'星弥'}

test('rooms share opening and vote cues, even when several turns arrive in one poll',()=>{
  const before = {turn:0,day:1,phase:'night'}
  assert.deepEqual(openingNight(1),sequence(before,{turn:1},false,true)[0])
  const log = [
    {type:'system',turn:0,phase:'night',day:1},
    {type:'seer',seat:'A',target:'B',turn:1,phase:'night',day:1,secret:true},
    {type:'system',turn:1,phase:'night',day:1},
    {type:'speech',seat:'C',turn:2,phase:'day_speech',day:1},
    {type:'vote',seat:'A',target:'B',phase:'day_vote',turn:3,day:1},
    {type:'vote',seat:'C',target:'',phase:'day_vote',turn:3,day:1},
    {type:'death',target:'B',turn:3,phase:'day_vote',day:1},
    {type:'hunter',seat:'B',target:'C',turn:3,phase:'day_vote',day:1},
    {type:'system',turn:3,phase:'night',day:2},
    {type:'death',target:'D,E',turn:4,phase:'night',day:2},
  ]
  const after = {turn:4,log}
  const cues = roomSequence(before,after)
  assert.deepEqual(cues,roomSequence(before,{...after,log:log.filter(r=>!r.secret)}))
  assert.deepEqual(cues.map(c=>c.kind),['dawn','vote','hunter','dusk','dawn'])
  assert.deepEqual(cues[1].votes,{A:'B',C:'abstain'})
  assert.deepEqual(cues[1].targets,['B'])
  assert.equal(cues[3].day,2)
  assert.deepEqual(cues[4].targets,['D','E'])
  assert.deepEqual(roomSequence(after,after),[])
})

test('first night in a twelve-player room cannot reveal casualties before the election',()=>{
  const log = [
    {turn:1,day:1,phase:'night',type:'wolf_chat',seat:'A',target:'C',secret:true},
    {turn:1,day:1,phase:'signup',type:'system'},
    {turn:2,day:1,phase:'signup',type:'signup'},
    {turn:3,day:1,phase:'day_vote',type:'election_vote',seat:'B',target:'A'},
    {turn:3,day:1,phase:'day_vote',type:'sheriff',target:'A'},
    {turn:4,day:1,phase:'dawn',type:'death',target:'C'},
  ]
  const cues = roomSequence({turn:0},{turn:4,log})
  assert.deepEqual(cues.map(c=>c.kind),['dawn','vote','announce'])
  assert.equal(cues[0].pending,true)
  assert.deepEqual(cues[0].targets,[])
  assert.equal(cues[1].election,true)
  assert.deepEqual(cues[1].targets,['A'])
  assert.deepEqual(cues[2].targets,['C'])
})

function tableState(roles) {
  const seats = Object.keys(roles)
  const players = Object.fromEntries(seats.map(s=>[s,{role:roles[s],alive:true}]))
  return {seats,players,turn:2,day:1,phase:'day_vote',win_rule:'edge',max_days:1,pk:[]}
}

test('separate room polls and one replay frame show the same dawn before a shot',()=>{
  for (const phase of ['night','dawn']) {
    const before = {turn:2,phase,log:[]}
    const notice = {turn:3,day:1,phase,type:'death',target:'A,C'}
    const shot = {turn:3,day:1,phase,type:'hunter',seat:'A',target:'B'}
    const mid = {turn:3,phase:'dawn',log:[notice]}
    const end = {turn:3,phase:'farewell',log:[notice,shot]}
    const cues = roomSequence(before,end)
    assert.deepEqual(cues.map(c=>c.kind),[phase === 'night' ? 'dawn' : 'announce','hunter'])
    assert.deepEqual(cues[0].targets,['A','C'])
    assert.deepEqual([...roomSequence(before,mid),...roomSequence(mid,end)],cues)
    assert.deepEqual(roomSequence(mid,mid),[])
    assert.deepEqual(roomSequence(mid,{...end,log:[notice]}),[])
  }
})

test('a campaign explosion does not announce a second death or a false peaceful night',()=>{
  const start = {turn:2}
  const log = [
    {type:'death',turn:3,phase:'day_speech',day:1,target:'A'},
    {type:'system',turn:3,phase:'dawn',day:1,text:'警选中止，本局无警长。'},
    {type:'farewell',turn:4,phase:'farewell',day:1,seat:'A'},
    {type:'system',turn:5,phase:'dawn',day:1,dawn:'no_others',text:'昨夜没有其他玩家出局。'},
  ]
  assert.deepEqual(roomSequence(start,{turn:4,log}),[])
  const steps = roomSequence(start,{turn:5,log})
  assert.equal(steps.length,1)
  assert.deepEqual(caption({...steps[0],hit:true},names),['昨夜结果','没有其他玩家出局'])
  assert.deepEqual(caption({...steps[0],hit:true,noOthers:false},names),['平安夜','无人出局'])
})

test('night choices follow structured fields when the narration changes',()=>{
  const state = tableState({A:'wolf', B:'witch', C:'seer'})
  const proposal = {turn:1, day:1, type:'wolf_chat', seat:'A', target:'B', text:'决定刀 B', final:false}
  const final = {...proposal, seat:'', target:'C', text:'提议刀 C', final:true}
  const witch = {turn:1, day:1, type:'witch', seat:'B', target:'A', text:'救人', potion:'毒药'}
  assert.equal(position(state,[proposal]).attack,-1)
  const result = position(state,[proposal, final, witch])
  assert.equal(result.roles[result.attack],'seer')
  assert.equal(result.poisoned,true)
  assert.equal(position(state,[{...witch, text:'毒杀', potion:'解药'}]).poisoned,false)
  const [first,last] = replaySteps([{kind:'wolf',rows:[proposal,final]}],{log:[]})
  assert.equal(first.proposal,true)
  assert.equal(last.proposal,false)
})

test('empty wolf votes keep their own notes, without an invented attack or target',()=>{
  const choice = {turn:1,day:1,phase:'night',secret:true,type:'wolf_chat',seat:'A',target:'',text:'选择空刀：我要留他一晚'}
  const pack = {...choice,seat:'',text:'狼队决定空刀'}
  const after = {turn:1,dark:true,log:[choice,pack],events:[choice,{type:'wolf_result',target:''}],last_night:{killed:[]}}
  const before = {turn:0,phase:'night',day:1}
  assert.deepEqual(sequence(before,after,false).map(step=>step.kind),['dawn'])
  const [personal,final] = replaySteps(sequence(before,after,true),after)
  assert.deepEqual(caption(personal,names),['狼队提议','知微 · 空刀'])
  assert.deepEqual(caption(final,names),['狼队决定','狼群 · 空刀'])
  assert.deepEqual(personal.targets,[])
  assert.deepEqual(tableLinks({action:{...personal,hit:true},reveal:true}),[])
  const state = tableState({A:'wolf',B:'wolf',C:'witch'})
  const rows = [...after.log,{type:'witch_sight',turn:1,day:1,seat:'C',text:'今晚没有刀口',secret:true}]
  const journal = seat => perspective({state,names,rows,privateFor:seat},seat).notes
  for (const s of ['A','B']) {
    assert.equal(journal(s)[0].label,'狼队决定空刀')
    assert.equal(journal(s)[1].body,'我要留他一晚')
    assert.equal(journal(s).length,2)
  }
  assert.deepEqual(journal('C').map(n=>n.body),['今晚没有刀口'])
})

test('odds use the selected victory rule after the full death chain',()=>{
  assert.equal(outcome('edge',1,2,0),'wolf')
  assert.equal(outcome('edge',1,0,2),'wolf')
  assert.equal(outcome('edge',2,1,1),undefined)
  assert.equal(outcome('parity',2,1,1),'wolf')
  assert.equal(outcome('city',2,0,1),undefined)
  assert.equal(outcome('city',2,0,0),'wolf')
  assert.equal(outcome('edge',0,0,0),'good')
  const state = tableState({A:'wolf',B:'villager',C:'hunter'})
  const rows = [{day:1,turn:3,type:'vote',seat:'A',target:'C'},
    {day:1,turn:3,type:'vote',seat:'B',target:'C'},
    {day:1,turn:3,type:'vote',seat:'C',target:'A'},
    {day:1,turn:3,type:'hunter',seat:'C',target:'A'}]
  assert.deepEqual(estimate(position(state,rows)),{good:100,draw:0,wolf:0})
  state.players.C.role = 'fool'
  assert.deepEqual(estimate(position(state,rows.slice(0,-1))),{good:0,draw:100,wolf:0})
})

test('only visible speech and revealed ballots affect a replay estimate',()=>{
  const state = tableState({A:'wolf',B:'villager',C:'seer'})
  const rows = [{day:1,turn:2,type:'speech',seat:'A',target:'C'},
    {day:1,turn:2,type:'speech',seat:'C',target:'A'}]
  const v = {state:{...state,log:rows},turn:2,line:0,reveal:true}
  const first = position(v.state,visibleLines(v,true))
  assert.equal(Object.keys(first.suspects).length,1)
  rows[1].target = 'B'
  assert.deepEqual(position(v.state,visibleLines(v,true)),first)
  const ballot = [{day:1,turn:3,type:'vote',seat:'A',target:'C'},
    {day:1,turn:3,type:'vote',seat:'B',target:'A'},
    {day:1,turn:3,type:'vote',seat:'C',target:''}]
  state.sheriff = 'B'
  assert.equal(estimate(position(state,ballot)).good,100)
  state.sheriff = 'A'
  assert.equal(estimate(position(state,ballot)).wolf,100)
})

test('fixed odds are repeatable across shuffles and never change a saved table',()=>{
  const state = tableState({A:'wolf',B:'villager',C:'seer',D:'witch',E:'villager',F:'wolf'})
  Object.assign(state,{turn:0,phase:'night',max_days:8,double_save:true,witch_potions:{heal:true,poison:true}})
  const original = structuredClone(state)
  const first = estimate(position(state,[]))
  assert.equal(first.good+first.wolf+first.draw,100)
  assert.deepEqual(state,original)
  state.seats.reverse()
  assert.deepEqual(estimate(position(state,[])),first)
})
function scene(log,action) {
  return {
    match:{names}, turn:3, reveal:true, action,
    state:{day:2, players:{A:{alive:true}}, seats:['A'], log},
  }
}
function automatic(v,secrets=true) {
  return chooseShot(v,visibleLines(v,secrets),'',secrets)
}
const vote = {type:'vote',day:1,turn:3,seat:'B',target:'C',text:'投给星弥'}
const check = {type:'seer',day:2,phase:'night',turn:4,seat:'A',secret:true,target:'B',text:'查验千夜 → 狼人（昨天她改票了）'}

test('confrontation uses the original speaker, not the most recent one or the ballot target',()=>{
  const reply = {type:'speech',day:2,turn:3,seat:'A',reply_to:'B',challenge:'查杀',text:'怎么偏挑我？',suspect:'C'}
  const log = [{...reply,turn:2,reply_to:null,seat:'B',text:'昨晚验了知微，查杀。'},
    {...reply,turn:2,reply_to:null,seat:'C',text:'我再想想。'},reply]
  const v = {...scene(log),speech:reply,line:0,reveal:false}
  const shot = automatic(v,false)
  assert.deepEqual(shot.fact,[names.B,log[0].text])
  assert.equal(shot.counter,'B')
  assert.equal(shot.verdict,undefined)
  assert.deepEqual(tableLinks(v),[['A','B']])
  const view = {state:tableState({A:'wolf',B:'seer',C:'hunter'}),names,rows:[{...reply,target:'C'}]}
  assert.equal(perspective(view,'A').link.target,'B')
  assert.equal(perspective(view,'B').notes[0].label,'知微 回应我')
  assert.equal(perspective(view,'C').notes[0].label,'知微 质疑我')
  const track = timeline(log,3,false)
  assert.equal(track.nodes[track.position(3,0)].label,'当面对质')
  assert.equal(timeline(log.slice(0,2),2,false,[reply]).nodes.at(-1).label,'当面对质')
})

test('report links require public facts and a finished game',()=>{
  const players = {A:{team:'good'},B:{team:'wolf',alive:true},C:{team:'good'}}
  const log = [{...vote,type:'speech',seat:'A',reply_to:'B',challenge:'对跳',text:'我保千夜。',target:''},
    {...vote,type:'speech',text:'我保知微。',target:''},vote,{...vote,seat:'A'}]
  const state = {players,seats:Object.keys(players),log}
  assert.deepEqual(findings(state,names),[])
  state.result = '胜'
  const report = findings(state,names)
  assert.equal(report.find(r=>r.label==='现场对质').key,'3/speech/A')
  assert.equal(report.find(r=>r.label==='同票误投').key,'3/vote/A')
  assert.ok(report.some(r=>r.label==='跨阵营互保'))
  log[0].text = '如果我保千夜。'
  log[1].secret = true
  assert.ok(!findings(state,names).some(r=>r.label.includes('互保') || r.label==='替狼担保'))
})

test('a swing requires reversing a legal ballot to change the actual weighted result',()=>{
  const labels = {...names,D:'绯',E:'绫',F:'澜',G:'青黛'}
  const seats = Object.keys(labels)
  const players = Object.fromEntries(seats.map(s=>[s,{team:s==='A'?'wolf':'good'}]))
  const row = (turn,seat,target,weight=1)=>({...vote,turn,seat,target,weight})
  const sheriff = row(5,'G','B',1.5)
  const log = [row(3,'C','B'),row(3,'D','A'),row(3,'E','A'),row(3,'F','B'),
    row(3,'A','B'),row(3,'B','A'),row(3,'G',''),
    row(5,'C','A'),row(5,'D','A'),row(5,'E','A'),row(5,'F','B'),sheriff]
  const swing = ()=>findings({players,seats,result:'胜',log},labels).find(r=>r.label==='关键改票')
  assert.equal(swing().key,'5/vote/C')
  assert.match(swing().text,/千夜票数最高/)
  sheriff.target = ''
  assert.match(swing().text,/仍平票/)
  sheriff.target = 'A'
  assert.equal(swing(),undefined)
})

test('only the resolved check can show a verdict or a reason',()=>{
  const v = scene([vote,check],{kind:'seer',sources:['A'],targets:['B'],team:'wolf',hit:false})
  assert.equal(automatic(v),undefined)
  v.action.hit = true
  const shot = automatic(v)
  assert.equal(shot.verdict,'狼人')
  assert.equal(shot.quote,'昨天她改票了')
  assert.deepEqual(shot.fact,['第 1 天投票','千夜 → 星弥'])
  v.state.log.pop()
  assert.equal(automatic(v).quote,'')
})

test('fog and public-only logs hide private decisions in auto and manual shots',()=>{
  const v = scene([vote,check],{kind:'seer',sources:['A'],targets:['B'],team:'wolf',hit:true})
  for (const [reveal,secrets] of [[false,true],[true,false]]) {
    v.reveal = reveal
    const rows = visibleLines(v,secrets)
    assert.deepEqual(decisionsFor(rows,'A'),[])
    assert.equal(automatic(v,secrets),undefined)
    assert.equal(chooseShot(v,rows,'A',secrets).title,'等待行动')
  }
})

test('a claim is a quote, and later replies are hidden until the speaker changes',()=>{
  const first = {turn:3,type:'speech',day:2,seat:'A',target:'B',text:'我是预言家。'}
  const reply = {...first,seat:'B',target:'A',text:'那你昨天怎么没说？'}
  const v = scene([first,reply])
  v.speech = {...first,suspect:'B'}
  v.line = 0
  assert.deepEqual(visibleLines(v,true),[first])
  assert.equal(automatic(v).verdict,undefined)
  assert.equal(automatic(v).fact,null)
  v.speech = {...reply,suspect:'A'}
  v.line = 1
  assert.equal(automatic(v).title,'回应 知微')
  assert.equal(automatic(v).quote,reply.text)
})

test('legacy split wolf votes feature a proposal matching the actual target',()=>{
  const first = {turn:4,type:'wolf_chat',seat:'A',target:'C',text:'提议刀星弥：留牌（再看一天）',secret:true}
  const v = scene([first,{...first,seat:'B',target:'A',text:'提议刀知微：另一个理由'}],
    {kind:'wolf',hit:true,sources:['A','B'],targets:['C']})
  assert.equal(automatic(v).seat,'A')
  assert.equal(automatic(v).quote,'留牌（再看一天）')
  assert.deepEqual(automatic(v).fact,['队友提议','千夜 → 知微'])
})

test('show sheriff weight, last words, and election or fool outcomes accurately',()=>{
  const v = scene([{type:'farewell',turn:4,seat:'C',text:'看清票型。'}],
    {kind:'vote',hit:true,targets:['C'],votes:{A:'C',B:'C'},sheriff:'A'})
  assert.deepEqual(automatic(v).fact,['2.5 票','知微、千夜'])
  assert.equal(automatic(v).source,'出局遗言')
  v.state.log = []
  v.action.fool = true
  assert.equal(automatic(v).title,'免于放逐')
  v.action.fool = false
  v.action.election = true
  assert.equal(automatic(v).title,'当选警长')
  v.action.targets = []
  assert.equal(automatic(v),undefined)
})

test('earlier decisions cannot cite future evidence or obscure a sunrise',()=>{
  const earlier = {...check,turn:1,day:1}
  const v = scene([earlier,vote])
  const shot = chooseShot(v,v.state.log,'A',true,earlier)
  assert.equal(shot.day,1)
  assert.equal(shot.fact,null)
  v.action = {kind:'dawn'}
  assert.equal(chooseShot(v,v.state.log,'A',true,earlier),undefined)
})

test('witch shots use prior votes, available potions and the actual note',()=>{
  const action = {kind:'poison',hit:true,sources:['A'],targets:['B']}
  const row = {...check,type:'witch',text:'使用毒药毒杀千夜（她一直在改票）'}
  const v = scene([vote,row],action)
  v.state.witch_potions = {heal:false,poison:true}
  assert.deepEqual(automatic(v).fact,['第 1 天投票','千夜 → 星弥'])
  v.state.log = [row]
  assert.deepEqual(automatic(v).fact,['剩余药水','已用完'])
  v.action = {...action,kind:'hold',targets:[],potions:v.state.witch_potions}
  v.state.log = [{...row,target:'',text:'未使用药水'}]
  assert.equal(automatic(v),undefined)
  v.state.log[0].text += '（等明天听她解释）'
  assert.equal(automatic(v).quote,'等明天听她解释')
  assert.deepEqual(automatic(v).fact,['剩余','毒药'])
  assert.equal(automatic(v,false),undefined)
})

const table = {
  names, privateFor:'all',
  state:{players:{
    A:{alive:true,role:'seer',role_name:'预言家'},
    B:{alive:true,role:'wolf',role_name:'狼人'},
    C:{alive:true,role:'wolf',role_name:'狼人'},
  }},
  rows:[vote,check,{type:'wolf_chat',day:2,turn:4,seat:'C',target:'A',text:'提议刀知微：先刀预言家',secret:true}],
}
test('each perspective uses their own knowledge and never validates a spoken claim',()=>{
  const seer = perspective(table,'A')
  assert.deepEqual(seer.facts,[['验出狼人','千夜']])
  assert.equal(seer.notes[0].body,'昨天她改票了')
  assert.equal(seer.notes[0].link.target,'B')
  assert.doesNotMatch(JSON.stringify(seer),/先刀预言家/)
  const wolf = perspective(table,'B')
  assert.deepEqual(wolf.allies,['C'])
  assert.equal(wolf.notes[0].body,'先刀预言家')
  assert.doesNotMatch(JSON.stringify(wolf),/昨天她改票了/)
  const claim = {type:'speech',day:2,turn:5,seat:'C',target:'A',text:'我查验了知微，是狼。'}
  const partial = perspective({...table,rows:[claim]},'A')
  assert.equal(partial.notes[0].body,claim.text)
  assert.deepEqual(partial.facts,[])
})
test('public views and a room opponent do not inherit the viewer’s private journal',()=>{
  const fog = perspective({...table,privateFor:''},'B')
  assert.equal(fog.roleName,'')
  assert.deepEqual(fog.allies,[])
  const room = {...table,privateFor:'A',me:'A',state:{players:{
    A:table.state.players.A,B:{alive:true},C:{alive:true},
  }}}
  assert.equal(perspective(room,'A').notes[0].body,'昨天她改票了')
  const other = perspective(room,'B')
  assert.equal(other.personal,false)
  assert.doesNotMatch(JSON.stringify(other),/改票|查验|狼人|先刀/)
})
test('an eliminated wolf cannot see subsequent team discussions',()=>{
  const players = {...table.state.players,B:{...table.state.players.B,alive:false,death_turn:3}}
  const view = perspective({...table,state:{players}},'B')
  assert.doesNotMatch(JSON.stringify(view),/先刀/)
})
test('a witch sees her own remaining potion after a staged rescue, before the frame commits',()=>{
  const players = {...table.state.players,A:{alive:true,role:'witch',role_name:'女巫'}}
  const state = {players,witch_potions:{heal:true,poison:true}}
  const rows = [{seat:'A',type:'witch',target:'B',day:1,text:'使用解药救活千夜（先保下来）',secret:true}]
  assert.deepEqual(perspective({...table,state,rows},'A').facts,[['剩余药水','毒药']])
  assert.doesNotMatch(JSON.stringify(perspective({...table,state,rows},'B')),/解药|毒药|先保下来/)
})

test('a live speaker keeps the same node when the discussion is saved',()=>{
  const messages = [{seat:'A',text:'我先说。'},{seat:'B',text:'我接着说。',suspect:'A'}]
  const partial = discussion({turn:0,day:1,log:[]},messages)
  const live = timeline([],0,true,messages), saved = timeline(partial.log,1,true)
  for (let line=0;line<messages.length;line++) {
    const n = saved.position(1,line)
    assert.equal(live.position(1,line),n)
    assert.equal(saved.nodes[n].seat,messages[line].seat)
    assert.equal(visibleLines({state:partial,line,turn:1,reveal:true},true).length,line+1)
  }
})

test('fog skips every night decision and a spent witch has no spurious stop',()=>{
  const log = [
    {type:'witch',seat:'A',turn:1,target:'A',text:'双药自救'},
    {type:'witch',seat:'A',turn:2,target:'',text:'未使用药水'},
    {...check,turn:2},
  ]
  assert.deepEqual(timeline(log,2,true).nodes.filter(r=>r.key).map(r=>r.key),['1/witch/A','2/seer/A'])
  assert.equal(timeline(log,2,false).nodes.length,3)
})

test('individual ballots precede the verdict and last words, with no later votes exposed',()=>{
  const log = [vote,{...vote,seat:'A'},{type:'death',target:'C',turn:3},{type:'farewell',seat:'C',turn:3}]
  const after = {turn:3,log,last_votes:{B:'C',A:'C'},events:[{type:'death',seat:'C',cause:'放逐'}]}
  const steps = replaySteps(sequence({phase:'day_vote'},after,true),after)
  const t = timeline(log,3,true)
  assert.deepEqual(steps.map(s=>s.entry),['3/vote/B','3/vote/A',undefined,'3/farewell/C'])
  assert.deepEqual(steps[0].rows,[vote])
  assert.deepEqual(steps[0].votes,{B:'C'})
  const view = {state:after,action:steps[0]}
  assert.deepEqual(tableLinks(view),[])
  view.action.hit = true
  assert.deepEqual(tableLinks(view),[['B','C']])
  view.action = {...steps[2],hit:true}
  assert.deepEqual(tableLinks(view),[['B','C'],['A','C']])
  assert.deepEqual(steps[2].rows,[log[2]])
  assert.equal(t.position(2,null,{action:steps[2],rows:log.slice(0,3)}),4)
  assert.equal(t.position(2,null,{action:steps[3]}),5)
})

test('nightfall retires the vote overlay without losing ballots or hiding authorized actions',()=>{
  const last_votes = {A:'C',B:'abstain',C:'A'}
  const state = {phase:'night',day:2,last_votes}
  assert.deepEqual(tableVotes(state),{})
  assert.deepEqual(tableLinks({state}),[])
  assert.deepEqual(tableLinks({state:{...state,phase:'done',finish_phase:'night'}}),[])
  assert.deepEqual(tableLinks({state:{...state,phase:'day_speech',pk:['A','C']}}),Object.entries(last_votes))
  assert.deepEqual(tableLinks({state:{...state,phase:'done',finish_phase:'day_vote'}}),Object.entries(last_votes))
  const vote = {kind:'vote',hit:true,votes:state.last_votes}
  assert.deepEqual(tableLinks({state,action:vote}),Object.entries(last_votes))
  const action = {kind:'seer',sources:['C'],targets:['B'],hit:true}
  assert.deepEqual(tableLinks({state,action,reveal:true}),[['C','B']])
  assert.deepEqual(tableLinks({state,action,reveal:false}),[])
  assert.deepEqual(state.last_votes,{A:'C',B:'abstain',C:'A'})
})

test('seat arrows follow the current speaker and respect both private view controls',()=>{
  const v = scene([],null)
  v.state.last_votes = {C:'B'}
  v.speech = {seat:'A'}
  assert.deepEqual(tableLinks(v),[])
  v.speech.suspect = 'B'
  assert.deepEqual(tableLinks(v),[['A','B']])
  for (const kind of ['wolf','seer','heal','poison']) {
    v.action = {kind,sources:['A'],targets:['C'],hit:false}
    assert.deepEqual(tableLinks(v),[])
    v.action.hit = true
    assert.deepEqual(tableLinks(v),[['A','C']])
    assert.deepEqual(tableLinks(v,false),[])
    assert.deepEqual(tableLinks({...v,reveal:false}),[])
  }
})

test('converging votes share a target but keep distinct arrows, including reciprocal votes',()=>{
  for (const n of [6,8,12]) {
    const seats = [...'ABCDEFGHIJKL'.slice(0,n)]
    const positions = Object.fromEntries(seats.map((s,i)=>{
      const {x,y} = tablePosition(i,n)
      return [s,{x:50+40*x,y:50+35*y}]
    }))
    for (const target of seats) {
      const voters = seats.filter(s=>s!==target)
      const pairs = voters.map(s=>[s,target])
      const paths = routes(positions,[...pairs,[target,voters[0]],[target,'abstain'],[target,target]])
      assert.equal(paths.length,n)
      assert.equal(new Set(paths.map(p=>p.tip)).size,n)
      assert.equal(new Set(paths.slice(0,-1).map(p=>p.target)).size,1)
      assert.ok(paths.every(p=>Number.isFinite(p.rotation) && !p.d.includes('NaN')))
      const [single] = routes(positions,[pairs[0]])
      assert.equal(single.tip,single.target)
    }
  }
})

test('completed room review toggles AI secret events without changing the ordinary seat view',()=>{
  const rows = [
    {turn:1,seat:'A',type:'wolf_chat',secret:true},
    {turn:1,seat:'B',type:'speech',secret:false},
  ]
  const v = {recorded:true,reveal:true,turn:1,line:null,state:{log:rows,review:true}}
  assert.deepEqual(visibleLines(v,true),rows)
  assert.deepEqual(visibleLines(v,false),[rows[1]])
  assert.deepEqual(visibleLines({...v,state:{log:rows}},false),rows)
  const before={turn:0,phase:'night',day:1,witch_potions:{heal:true,poison:true}}
  const after={review:true,turn:1,log:[],events:[{type:'wolf_chat',seat:'A',target:'B'}],
    last_night:{killed:['C'],wolf_target:null}}
  assert.equal(sequence(before,after,true).some(step=>step.kind==='wolf'),false)
})

test('participant review shows actual team deliberation without inventing a missing witch rationale',()=>{
  const whisper = {type:'whisper',seat:'B',turn:4,day:2,phase:'night',round:1,secret:true,text:'先刀可能带节奏的知微'}
  const final = {type:'wolf_chat',seat:'C',turn:4,day:2,phase:'night',secret:true,target:'A',text:'决定刀知微'}
  const pass = {type:'witch',seat:'A',turn:4,day:2,phase:'night',secret:true,target:'',text:'未使用药水'}
  const v = {...scene([whisper],{kind:'whisper',person:whisper,hit:true,sources:['B'],targets:[]}),recorded:true}
  v.state.review = true
  assert.equal(automatic(v).quote,whisper.text)
  assert.equal(automatic(v).source,'密议原话')
  assert.deepEqual(decisionsFor(v.state.log,'B'),[whisper])
  assert.equal(automatic(v,false),undefined)
  v.state.log.push(final)
  v.action = {kind:'wolf',hit:true,sources:['C'],targets:['A']}
  assert.deepEqual(automatic(v).fact,['千夜 · 密议原话',whisper.text])
  assert.equal(automatic(v).quote,'')
  v.state.log.push(pass)
  v.action = {kind:'hold',hit:true,sources:['A'],targets:[],potions:{heal:true,poison:true}}
  assert.equal(automatic(v).quote,'')
  v.people = {A:{human:true}}
  assert.equal(automatic(v).quote,'系统无从得知真人玩家的行动理由。')
  pass.text += '（保留解药等待更明确信息）'
  assert.equal(automatic(v).quote,'保留解药等待更明确信息')
  assert.equal(automatic(v,false),undefined)
})

test('review shows the matching AI annotation, including joint kills and individual votes',()=>{
  const first = {type:'wolf_chat',seat:'B',turn:4,day:2,phase:'night',target:'A',text:'提议刀知微',decision_note:'他昨天带票'}
  const result = {...first,seat:'',text:'决定刀知微',decision_note:undefined}
  const v = scene([first,result],{kind:'wolf',hit:true,sources:['B','C'],targets:['A']})
  v.state.review = v.recorded = true
  assert.equal(automatic(v).quote,'他昨天带票')
  const own = {...vote,decision_note:'他说的和投的不一样'}
  assert.equal(chooseShot(v,[own],'B',true,own).quote,own.decision_note)
  assert.equal(reason({...own,type:'speech',text:'我过'}),'我过')
  assert.equal(reason({...own,type:'witch',text:'未使用药水'}),own.decision_note)
})

test('human replay actions distinguish an unknown motive from a missing AI note',()=>{
  const row = {...check,text:'查验千夜 → 狼人'}
  const ballot = {...vote,seat:'A'}
  const v = scene([row],{kind:'seer',hit:true,sources:['A'],targets:['B'],team:'wolf'})
  v.people = {A:{human:true}, B:{human:false}}
  v.state.review = v.recorded = true
  for (const shot of [automatic(v), chooseShot(v,[ballot],'A',true,ballot)]) {
    assert.equal(shot.quote,'系统无从得知真人玩家的行动理由。')
    assert.equal(shot.source,'真人操作')
  }
  assert.equal(chooseShot(v,[vote],'B',true,vote).quote,'')
  v.state.review = false
  assert.equal(automatic(v).quote,'')
})

test('only verified progress on a shared match marks the idle spectator feed as syncing',()=>{
  const desk = (latest,count) => ({id:9,matches:[{id:9,latest,usage:{count}}]})
  const a = desk(4,18), b = desk(4,19)
  const deadline = syncDeadline(a,b,100,0)
  assert.ok(deadline>100)
  assert.equal(syncDeadline(b,b,deadline,deadline),0)
  assert.equal(syncDeadline({...a,running:true},b,110,deadline),0)
  assert.equal(syncDeadline(a,{...b,id:8},110,deadline),0)
  assert.ok(syncDeadline(a,desk(5,18),120,0)>120)
})
