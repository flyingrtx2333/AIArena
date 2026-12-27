import assert from 'node:assert/strict'
import { test } from 'node:test'
import { councilCue } from '../public/shared/seat-cues.js'
import { perform, poseAt } from '../public/games/tetris/actors/performance.js'
import { sequence, caption } from '../public/games/mafia/actions.js'
import { visibleLines } from '../public/games/mafia/highlights.js'
import { replaySteps, timeline } from '../public/games/mafia/timeline.js'
import { perspective } from '../public/games/mafia/perspective.js'
import { findings } from '../public/games/mafia/recap.js'
import { deliveryContext, interpretation, precedingLines, reactionStyles } from '../public/games/mafia/reactions.js'

const seats = [...'ABCDEF']
const state = {autonomous:true,turn:4,seats,players:Object.fromEntries(seats.map(s=>[s,{alive:true}]))}
const line = {autonomous:true, seat:'A', text:'哈哈哈！', expression:'cry', intensity:.6, look_at:'B',
  suspect:'B', beats:[{at:.5,expression:'smug',intensity:.9,gesture:'shake',look_at:'C'}],
  reactions:{B:{expression:'star',intensity:.8,gesture:'nod',look_at:'D'},D:{expression:'sweat',intensity:0}}}

test('a speaker and listeners independently choose face, strength, gaze, and motion',()=>{
  const [a,b,c,d] = seats.map(s => councilCue(state,s,100,line,3))
  assert.deepEqual(poseAt(a,.6).expression,{name:'cry',strength:.6})
  assert.deepEqual(poseAt(a,1.9).expression,{name:'smug',strength:.9})
  assert.notDeepEqual(poseAt(a,.6).sight,poseAt(a,1.9).sight)
  assert.equal(poseAt(a,1.9).gesture,'shake')
  assert.equal(poseAt(a,3.01),undefined)
  assert.equal(b.effect,'')
  assert.equal(b.line.text,'')
  assert.equal(poseAt(b,.24).gesture,'nod')
  assert.deepEqual(poseAt(b,.24).expression,{name:'star',strength:.8})
  assert.equal(poseAt(d,.6).expression.strength,0)
  assert.equal(poseAt(c,.6).expression.name,'neutral')
  assert.equal(c.reply.text,'')
  const sad = perform(a,500,0,0,0,1)
  const proud = perform(councilCue(state,'A',100,{...line,expression:'smug'},3),500,0,0,0,1)
  assert.notDeepEqual(sad.lip,proud.lip)
  assert.notDeepEqual(perform(b,340,0,0,0,1).skull,perform(c,340,0,0,0,1).skull)
})

test('private conversation plays in order and has no fog cues',()=>{
  const before = {phase:'night',day:1,turn:0}
  const chat = ['A','B','A'].map((seat,i)=>({type:'whisper',turn:1,round:1+Math.floor(i/2),day:1,seat,text:'话'+i,secret:true}))
  const after = {turn:1,day:1,phase:'day_speech',log:chat,events:[],last_night:{killed:[]}}
  const steps = sequence(before,after,true)
  assert.deepEqual(replaySteps(steps,after).map(s=>s.kind),['whisper','whisper','whisper','dawn'])
  assert.deepEqual(caption(steps[1],{B:'玩家乙'}),['狼队密议 · 玩家乙','话1'])
  assert.deepEqual(sequence(before,after,false).map(s=>s.kind),['dawn'])
  assert.deepEqual(visibleLines({state:after,turn:1,reveal:false},true),[])
  const track = timeline(chat,1,true)
  const keys = replaySteps(steps,after).slice(0,3).map(s=>s.entry)
  assert.equal(new Set(keys).size,3)
  assert.deepEqual(keys,track.nodes.filter(n=>n.seat).map(n=>n.key))
  assert.equal(timeline(chat,1,false).nodes.filter(n=>n.seat).length,0)
})

test('a silent pass can be acted and ballots cannot force a listener reaction',()=>{
  const st = {...state,last_votes:{B:'A'},log:[{type:'pass',seat:'A',expression:'pout'}]}
  const silent = councilCue(st,'A',100,null,2)
  assert.equal(poseAt(silent,.4).expression.name,'pout')
  assert.equal(silent.line.text,'')
  assert.equal(silent.effect,'')
  const other = councilCue(st,'B',100,null,2)
  assert.equal(other.effect,'')
  assert.equal(poseAt(other,.4).expression.name,'neutral')
})

test('one speaker can be revisited without a timeline collision',()=>{
  const log = [1,2,3].map(turn=>({day:1,turn,seat:turn===2?'B':'A',type:'speech',interrupt:turn===2,resume:turn===3}))
  const track = timeline(log,3,false)
  const nodes=log.map(r=>track.nodes[track.position(r.turn,0)])
  assert.deepEqual(nodes.map(n=>n.label),['发言','插话','续言'])
  assert.equal(new Set(nodes.map(n=>n.key)).size,3)
})

test('the seat view shows chosen public poses and never reports private intent',()=>{
  const names = Object.fromEntries(seats.map(s=>[s,s]))
  const row = {...line,turn:4,day:1,type:'speech',reply_to:'C',interrupt:true,intent:'PRIVATE'}
  const view = perspective({state,names,rows:[row]},'B')
  assert.deepEqual(view.facts[0],['现场表情','星星眼 · 点头 · 看向D'])
  const recap = findings({...state,result:'结束',log:[row]},names)
  assert.equal(recap[0].label,'主动插话')
  assert.doesNotMatch(JSON.stringify([recap,view]),/undefined|PRIVATE/)
})

test('the same published prefix drives a live reaction and a replay seek', () => {
  const first = { type:'speech', day:1, turn:2, seat:'A', target:'B',
    reactions:{ B:{expression:'startle', beats:[{at:.5,expression:'wary'}]} } }
  const hidden = {...first,secret:true,reactions:{B:{expression:'smug'}}}
  const current = {...first,turn:3,seat:'C',suspect:'B'}
  const live = precedingLines({log:[first],day:1},3)
  const replay = precedingLines({log:[first,hidden,current,{...first,turn:4}],day:1},3)
  assert.deepEqual(live,replay)
  const c = deliveryContext(replay,'B',current)
  assert.equal(c.pressed,true)
  assert.equal(c.last.opening,'startle')
  assert.equal(c.last.end,'wary')
  assert.equal(deliveryContext(replay,'B',{...current,suspect:'',reply_to:'B'}).pressed,false)
  assert.deepEqual(precedingLines({log:[first],day:2},3),[])
  assert.deepEqual(precedingLines({log:[first,{...first,type:'vote'}],day:1},3),[])
})

test('a repeated sigh, bow or startled entrance settles without restarting, including when speaking next', () => {
  const style = reactionStyles({B:'kimi'}).B
  const sample = (name, rows, t) => {
    const face = {expression:name,intensity:.7,gesture:'lower',look_at:'A'}
    const speech = {...line,reactions:{B:face}}
    const cue = councilCue(state,'B',0,speech,5)
    cue.interpret = interpretation(style,true,false,deliveryContext(rows,'B',speech))
    return perform(cue,t,0,0,0,1)
  }
  const last = {seat:'B',expression:'sigh',gesture:'lower'}
  const a = sample('sigh',[],1100), b = sample('sigh',[last],1100)
  assert.ok(a.eye[0] > b.eye[0] + .35)
  assert.deepEqual(a.eye.slice(1,3),b.eye.slice(1,3))
  assert.notDeepEqual(sample('sigh',[],240).chest,sample('sigh',[last],240).chest)
  assert.ok(sample('startle',[],230).lip[0] > .2)
  assert.equal(sample('startle',[{...last,expression:'startle'}],230).lip[0],0)
  assert.deepEqual(sample('neutral',[],500),sample('neutral',[last],500))
})

test('council expressions respect anchors, explicit gaze, silence and articulation', () => {
  const style = reactionStyles({B:'gemini'}).B
  const faces = new Set()
  for (const name of ['agree','relief','wary','annoyed','hesitate','ponder']) {
    const act = {look_at:'C', beats:[{at:.6,expression:name,intensity:.75}]}
    const sample = (s,t,action) => {
      const cue = councilCue(state,s,0,{autonomous:true,seat:'A',text:'我提议今天先听听他怎么说。',...action,reactions:{B:action}},4)
      cue.interpret = interpretation(style,false,s==='A')
      return perform(cue,t,0,0,0,1)
    }
    const quiet = {look_at:'C'}
    assert.deepEqual(sample('B',2100,act), sample('B',2100,quiet))
    const response = sample('B',2800,act)
    assert.deepEqual(response.eye.slice(1,3),sample('B',2800,quiet).eye.slice(1,3))
    assert.equal(response.lip[0],0)
    assert.deepEqual(sample('A',2820,act).lip.slice(0,3),sample('A',2820,quiet).lip.slice(0,3))
    faces.add(JSON.stringify([response.mood,response.lidFx,response.lip]))
  }
  assert.equal(faces.size,6)
})
