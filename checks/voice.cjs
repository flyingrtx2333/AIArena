const { test } = require('node:test')
const assert = require('node:assert/strict')
const { VoicePlayer, scriptFor, envelope } = require('../public/shared/voice.js')
const { dialogue, perform, say } = require('../public/shared/actors/performance.js')
const { councilCue } = require('../public/shared/seat-cues.js')
const { junqiCue } = require('../public/games/junqi/performance.js')

test('each portrait has an explicit game voice, including MiMo', () => {
  const cast = require('../public/shared/actors/cast.json')
  const presets = require('../public/shared/voice-presets.json')
  const { publicCast } = require('../public/shared/model-names.js')
  assert.deepEqual(Object.keys(presets).sort(), [...cast.map(a => a.key), ...publicCast].sort())
  assert.match(scriptFor('xiaobai', {line:dialogue('等一下。')})[0].instructions, /年轻男生/)
  const [sample] = scriptFor('mimo', {line:dialogue('MiMo，轮到你！')})
  assert.equal(sample.voice, 'mimo')
  assert.match(sample.instructions, /清亮爽朗/)
  assert.equal(sample.text, '小米，轮到你！')
  const [solar] = scriptFor('solar', {line:dialogue('Muse，我是 Solar！')})
  assert.equal(solar.voice, 'qwen')
  assert.match(solar.instructions, /清澈柔和/)
  assert.equal(solar.text, '缪斯，我是 索拉！')
  const [inkling] = scriptFor('inkling', {line:dialogue('Inkling，轮到你了！')})
  assert.equal(inkling.voice, 'xiaoyan')
  assert.match(inkling.instructions, /知性明快/)
  assert.equal(inkling.text, '英克灵，轮到你了！')
  const [doubao] = scriptFor('doubao', {line:dialogue('你先说。')})
  assert.equal(doubao.voice, 'doubao')
  assert.match(doubao.instructions, /^轻松自然/)
})

test('only public words and validated directions are sent for synthesis', () => {
  const player = {alive:true}, state = {players:{A:player}, seats:['A'], turn:1}
  const hidden = councilCue(state,'A',0,{seat:'A',text:'身份',secret:true})
  assert.deepEqual(scriptFor('openai',hidden),[])
  const move = {seat:'A',report:{plan:'私密策略',thought:'选择目标'}}
  const quiet = junqiCue({...state,log:[move]},'A',0)
  assert.deepEqual(scriptFor('openai',quiet),[])
  const text = 'DeepSeek，GLM，HY4！😏' + '别跑了。'.repeat(90)
  const line = dialogue(text,2,{expression:'smug',beats:[{at:.5,expression:'fierce'},{at:.7,expression:'私密策略'}]})
  const parts = scriptFor('gemini',{line,secret:'身份',reply:dialogue('别人说的话')})
  assert.ok(parts.length>1 && parts.every(p=>p.text.length<=120 && p.voice==='gemini'))
  assert.equal(parts.map(p=>p.text).join(''),'蓝色大肥鱼，智谱，混元四！'+'别跑了。'.repeat(90))
  assert.match(parts[0].instructions,/挑衅.*强调/)
  assert.doesNotMatch(JSON.stringify(parts),/身份|私密策略|别人说的话/)
  assert.equal(line.text,text)
})

test('quiet 20 ms frames close the lips even during a directed laugh', () => {
  const samples = new Float32Array(24000).fill(.001)
  samples.fill(.14,4800,9600)
  const line = {...dialogue('哈哈哈哈',2,{expression:'laugh'}),duration:1,envelope:envelope(samples)}
  assert.equal(line.envelope.length,50)
  assert.ok(say(line,.24)[0] > .5)
  assert.deepEqual(say(line,.56),[0,0,0])
  const cue = {start:0,turn:1,rate:1,power:1,impact:0,line:dialogue('哈哈哈哈'),reply:dialogue(),
    audio:{own:{line,seconds:()=>.56},signal:new AbortController().signal}}
  assert.equal(perform(cue,900,0,0,0,1).lip[0],0)
  cue.audio.own.seconds=()=>.24
  assert.ok(perform(cue,900,0,0,0,1).lip[0]>.5)
})

test('the same audio clock drives the speaker, listener and autonomous beat', () => {
  const player = new VoicePlayer(), state={seats:['A','B'],turn:2,players:{A:{alive:true},B:{alive:true}}}
  player.ctx={currentTime:10,outputLatency:.05}
  const speech={seat:'A',text:'你看清楚了吗？',autonomous:true,expression:'neutral',
    beats:[{at:.5,expression:'fury',intensity:1}],reactions:{B:{expression:'sweat',intensity:1}}}
  const cast = state.seats.map(seat=>({name:'gemini',seat,current:councilCue(state,seat,0,speech,2)}))
  const t=player.prepare(cast[0])
  t.start=9.8
  t.line.duration=4
  player.bind(cast,{tracks:[t], controller:new AbortController()})
  assert.equal(cast[0].current.audio.own,t)
  assert.equal(cast[1].current.audio.poses,t)
  const sample = (seat)=>perform(cast[seat].current,6500,0,2,seat,1)
  assert.ok(sample(0).lidFx[1] < .1)
  player.ctx.currentTime+=2.2
  assert.ok(sample(0).lidFx[1] > .5)
  assert.ok(sample(1).cheekFx[2] > .5)
})

test('fragmented PCM schedules once, serializes speakers and stops on fast seek', async t=>{
  const player = new VoicePlayer(), started=[],posted=[]
  player.enabled=true
  player.ctx={currentTime:1,state:'running',createBuffer:(c,n)=>({getChannelData:()=>new Float32Array(n)}),
    createBufferSource:()=>({connect(){}, start(at){started.push(at)},stop(){this.stopped=true}})}
  global.document={hidden:false}
  t.after(()=>{delete global.document})
  const bytes = new Uint8Array(new Int16Array(24000).fill(4000).buffer)
  t.mock.method(global,'fetch',async (url,opt)=>{
    posted.push(JSON.parse(opt.body).text)
    return new Response(new ReadableStream({ start(c){
      c.enqueue(bytes.slice(0,1));c.enqueue(bytes.slice(1,967));c.enqueue(bytes.slice(967));c.close()
    }}),{headers:{'Content-Type':'application/octet-stream'}})
  })
  const cast=['A','B'].map((seat,i)=>({name:'openai',seat,current:{line:dialogue(seat),start:0,reply:dialogue(i?'A':'B')}}))
  player.play('1',cast)
  player.play('1',cast)
  await new Promise(setImmediate)
  assert.deepEqual(posted,['A','B'])
  assert.equal(cast[1].current.audio.peer,cast[0].current.audio.own)
  assert.equal(cast[0].current.audio.own.line.envelope.length,50)
  assert.equal(player.job.loading,false)
  assert.equal(started.length,4)
  assert.ok(started[2]-started[0]>=1.13)
  assert.equal(player.liveTurn(2,4),2)
  player.ctx.currentTime=5
  assert.equal(player.liveTurn(2,4),3)
  assert.equal(player.liveTurn(2,10),10)
  const sources=[...player.sources]
  player.setSpeed(3)
  assert.ok(sources.every(s=>s.stopped))
  assert.equal(cast[0].current.audio.signal.aborted,true)
  assert.equal(player.liveTurn(2,4),4)
  player.play('2',cast)
  assert.equal(player.busy,false)
  player.setSpeed(1)
  global.fetch.mock.mockImplementation(async()=>new Response(null,{status:503}))
  player.play('3',cast)
  await new Promise(setImmediate)
  assert.equal(player.busy,false)
  assert.equal(cast[1].current.audio.signal.aborted,true)
})

test('offline speech cannot block a turn or trigger a request on every move',async t=>{
  const player = new VoicePlayer()
  player.ctx={currentTime:0,state:'running'}
  player.enabled=true
  global.document={hidden:false}
  t.after(()=>{delete global.document})
  let reply
  const post=t.mock.method(global,'fetch',()=>new Promise(resolve=>{reply=resolve}))
  const cast=[{seat:'A',name:'gemini',current:{start:0,line:dialogue('我要进攻了！'),reply:dialogue()}}]
  player.play('first',cast)
  assert.equal(player.busy,false)
  assert.equal(player.liveTurn(1,2),2)
  reply(new Response(null,{status:503}))
  await new Promise(setImmediate)
  assert.equal(player.busy,false)
  assert.ok(player.retryAt>Date.now())
  player.play('second',cast)
  assert.equal(post.mock.callCount(),1)
  player.retryAt=Date.now()-1
  player.play('third',cast)
  assert.equal(post.mock.callCount(),2)
  reply(new Response(null,{status:429}))
  await new Promise(setImmediate)
  assert.equal(player.busy,false)
})
