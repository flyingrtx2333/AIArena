// Standalone browser check with an empty provider store and disposable databases.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { chromium } = require('playwright')

async function checkCues() {
  const { scene, accents } = await import('../public/games/mafia/sound.js')
  const { sequence, caption } = await import('../public/games/mafia/actions.js')
  const frame = (turn,phase,details = {},speech = null) => scene({
    match:{id:1}, turn, speech, state:{turn,day:1,seats:['A','B','C','D','E','F'],phase,log:[],...details},
  },true,1)
  const clips = (a,b) => accents(a,b).map(c => c.clip)
  const night = frame(0,'night')
  const cast = {A:'Kimi', B:'豆包', C:'智谱', D:'混元', E:'GPT', F:'Gemini'}
  const resolved = {
    turn:1, last_night:{saved:'B',killed:[]},
    events:[
      {type:'wolf_chat',seat:'A',target:'B'}, {type:'wolf_chat',seat:'D',target:'E'},
      {type:'seer',seat:'E',target:'A',team:'wolf'}, {type:'witch_save',seat:'C',target:'B'},
    ],
    log:['wolf_chat','wolf_chat','seer','witch','system'].map(type => ({turn:1,type,target:'B'})),
  }
  const steps = sequence(night.state,resolved,true)
  assert.deepEqual(steps.map(s=>s.kind),['wolf','seer','heal','dawn'])
  assert.deepEqual(steps[0].targets,['B'])
  assert.deepEqual(steps[0].rows.map(r=>r.type),['wolf_chat','wolf_chat'])
  assert.deepEqual(caption(steps[1],cast),['预言家查验','GPT  →  Kimi'])
  assert.deepEqual(caption({...steps[1],hit:true},cast),['预言家查验','Kimi  ·  狼人'])
  assert.deepEqual(sequence(night.state,resolved,false).map(s=>s.kind),['dawn'])
  const shot = {type:'hunter',seat:'B',target:'D'}
  const poison = {...resolved,last_night:{killed:['B','A']},events:[
    ...resolved.events.slice(0,3),{type:'witch_poison',seat:'C',target:'A'},shot,
  ]}
  assert.deepEqual(sequence(night.state,poison,true).map(s=>s.kind),['wolf','seer','poison','dawn','hunter'])
  assert.deepEqual(sequence(night.state,poison,false).map(s=>s.kind),['dawn','hunter'])
  const verdict = sequence({phase:'day_vote'},{events:[{type:'death',seat:'B',cause:'放逐'},shot],last_votes:{A:'B'}},false)
  assert.deepEqual(verdict.map(s=>s.kind),['vote','hunter'])
  const bang = {...night,action:{...verdict[1],hit:true}}
  assert.deepEqual(clips(night,bang),['rifle'])
  assert.deepEqual(clips(bang,bang),[])
  const day = frame(1,'day_speech',{log:[{type:'witch',turn:1,secret:true},{type:'death',turn:1,secret:true}]})
  assert.deepEqual(clips(night,day),['bell'])
  const live = frame(1,'day_speech',{}, {seat:'B',suspect:'A'})
  const replay = frame(2,'day_vote',{},live.speech)
  assert.deepEqual(accents(day,live),accents(day,replay))
  assert.equal(replay.music,'council')
  assert.deepEqual(clips(replay,replay),[])
  const vote = frame(2,'day_vote')
  assert.deepEqual(clips(replay,vote),['pulse'])
  const log = [{turn:3,type:'vote'}]
  const tie = frame(3,'day_speech',{pk:['B','D'],log})
  assert.equal(tie.music,'verdict')
  assert.deepEqual(clips(vote,tie),['gavel'])
  const opening = sequence(night.state,resolved,false,true)
  assert.deepEqual(opening.map(s=>s.kind),['dusk','dawn'])
  assert.deepEqual(sequence(vote.state,tie.state,false).map(s=>s.kind),['vote'])
  const next = frame(3,'night',{day:2,log,events:[shot]})
  const sunset = sequence(vote.state,next.state,false)
  assert.deepEqual(sunset.map(s=>s.kind),['vote','hunter','dusk'])
  assert.equal(sunset.at(-1).day,2)
  const dark = scene({...vote,match:{id:1},action:{...sunset.at(-1),hit:true}},true,1)
  assert.equal(dark.ambience,'wind')
  assert.deepEqual(clips(vote,dark),['howl'])
  assert.deepEqual(clips(dark,next),[])
  const light = scene({...night,match:{id:1},action:{...opening[1],hit:true}},true,1)
  assert.equal(light.ambience,'hearth')
  assert.deepEqual(clips(night,light),['bell'])
  const [beforeElection] = sequence(night.state,{...resolved,phase:'signup'},false)
  assert.deepEqual(caption({...beforeElection,hit:true},cast),['竞选警长','请准备上警'])
  const [elected] = sequence({phase:'day_vote',election:['B','C']},
    {phase:'dawn',sheriff:'B',last_votes:{A:'B',D:'B'}},false)
  assert.deepEqual(caption({...elected,hit:true},cast),['当选警长','豆包  ·  2 票'])
  const [exile] = sequence({phase:'day_vote',sheriff:'A'},
    {phase:'night',last_votes:{A:'B',D:'B'},events:[{type:'death',seat:'B',cause:'放逐'}]},false)
  assert.deepEqual(caption({...exile,hit:true},cast),['放逐出局','豆包  ·  2.5 票'])
  for (const team of ['good','wolf','draw']) {
    const end = frame(3,'done',{winner_team:team,result:'结束',log:[...log,{turn:3,type:'death'},{turn:3,type:'hunter'}]})
    assert.deepEqual(clips(vote,end),['gavel','rifle',team === 'draw' ? 'bell' : team])
    assert.deepEqual(clips(night,end),[])
    assert.deepEqual(clips(end,end),[])
  }
}

async function checkRoom(p, origin) {
  await p.mouse.move(1,1)
  const post = async (path,data) => {
    const res = await p.request.post(origin + path,{ data,headers:{Origin:origin} })
    assert.ok(res.ok(),path)
    return res.json()
  }
  const room = await post('/api/rooms',{action:'create',game:'mafia',size:6,name:'房主'})
  await p.goto(origin+'/games/mafia?room='+room.id)
  await p.waitForSelector('.seat-node.mine canvas')
  assert.equal(await p.locator('#private-marks').count(),0)
  const {avatar} = await post('/api/member/owner-profile',{
    name:'一帆',avatar:'custom',pixels:Buffer.alloc(160*160*4,255).toString('base64'),
  })
  const photo = '/api/avatars/'+avatar+'.png'
  const mine = p.locator('.seat-node.mine .profile-photo')
  await mine.waitFor()
  assert.equal(await mine.getAttribute('src'),photo)
  await mine.evaluate(img=>img.decode())
  assert.equal(await p.locator('.seat-node canvas').count(),5)
  // Hold the second night open with the same public projection on every poll,
  // including on a fresh entry that never saw the vote animation.
  const desk = await post('/api/rooms',{action:'read',id:room.id})
  desk.match = 'test-match'
  const players = Object.fromEntries(Object.keys(desk.seats).map(s=>[s,{alive:true}]))
  players.A = {alive:true,role:'villager',role_name:'村民',team:'good'}
  const state = {dark:true,day:1,turn:2,speech_limit:300,phase:'day_vote',win_rule:'edge',players,log:[]}
  let prompt, recovery
  await p.route(origin+'/api/rooms',route=>{
    const body = route.request().postDataJSON()
    const stamp = [state.turn,desk.nightStage,prompt?.ticket,state.speaker,desk.thinking].join('/')
    const unchanged = body.seen === stamp
    return route.fulfill({json:unchanged ? {unchanged} : {...desk,stamp,phase:'playing',state,prompt,recovery,recovering:!!recovery}})
  })
  await p.reload()
  await p.waitForSelector('#council-stage[data-phase=day_vote]')
  assert.equal(await p.locator('#seat-turn').count(),0)
  // The public stage can advance without changing the night or the turn.
  state.phase = 'night'
  for (const [phase,title,step] of [
    ['whisper','狼人正在密议','狼人'], ['wolf','等待狼人行动','狼人'],
    ['seer','等待预言家行动','预言家'], ['witch','等待女巫行动','女巫'],
  ]) {
    desk.nightStage = phase
    await p.waitForSelector('#core-phase:text("' + title + '")')
    assert.equal(await p.innerText('#night-progress [aria-current]'),step)
    assert.equal(await p.locator('#seat-turn').count(),0)
  }
  state.phase = 'day_vote'
  delete desk.nightStage
  await p.waitForSelector('#council-stage[data-phase=day_vote]')
  const traces = origin+'/api/games/mafia/traces?room='+room.id+'&match=test-match'
  const call = {seq:22,day:1,turn:2,seat:'B',phase:'day_speech',provider:'openai',model:'gpt-5',
    started:1700000000,seconds:2,attempt:1,send:1,usage:{input:1300,output:47,cached:120}}
  const fetched = []
  let includeWhisper = false
  await p.route(traces+'*',route=>{
    const seq = new URL(route.request().url()).searchParams.get('seq')
    if (seq) fetched.push(seq)
    if (seq === '25') return route.fulfill({json:{
      request:{model:'models/gemini-3.5-flash-lite',messages:[{role:'system'},{role:'user'},{role:'user'}]},
      response:{choices:[{finish_reason:'tool_calls'}],usage:{prompt_tokens:442,completion_tokens:117}},
    }})
    return route.fulfill({json:seq ? {
      request:{messages:[{role:'system',content:'原始规则'},{role:'user',content:'发言记录 '+seq}]},
      response:{choices:[{message:{tool_calls:[{function:{name:'speak',arguments:'{"speech":"再说一次"}'}}]}}]},
    } : {calls:[{...call,seconds:28,error:'TimeoutError',usage:{}},
      {...call,seq:23,attempt:2},{...call,seq:24,seat:'C',provider:'flyingrtx',phase:'night',
      model:'workbuddy_4080:mimo-v2.6-pro',error:'HTTP 503',seconds:.1,usage:{}},
      ...(includeWhisper ? [{...call,seq:25,phase:'day_speech',provider:'gemini',model:'models/gemini-3.5-flash-lite',
        attempt:2,error:'回复无效',usage:{input:442,output:117}},
        {...call,seq:26,phase:'whisper',usage:{input:625,output:231}}] : [])]}})
  })
  await p.click('#room-usage')
  const audit = p.locator('#shared-usage-modal')
  await audit.locator('.um-diagnostics').waitFor()
  assert.deepEqual(fetched,[])
  assert.match(await audit.locator('.um-item').first().innerText(),/失败累计 28.00s/)
  assert.match(await audit.locator('.um-item').first().innerText(),/最长 28.0s/)
  assert.equal(await audit.locator('th button[data-sort]').count(),9)
  assert.deepEqual(await audit.locator('.um-failed em').allTextContents(),['1','1'])
  await audit.locator('[data-sort=count]').click()
  assert.match(await audit.locator('.um-item').first().innerText(),/失败累计 28.00s/)
  await audit.locator('[data-sort=count]').click()
  assert.match(await audit.locator('.um-item').first().innerText(),/失败累计 0.10s/)
  await audit.locator('[data-um=tab-errors]').click()
  assert.equal(await audit.locator('.um-item').count(),2)
  assert.match(await audit.locator('.um-item').first().innerText(),/HTTP 503/)
  await audit.locator('[data-um=slowest]').click()
  assert.equal(await audit.locator('th[aria-sort=descending]').innerText(),'耗时')
  assert.match(await audit.locator('.um-item').first().innerText(),/响应超时/)
  assert.ok(await audit.locator('.um-time').first().isVisible())
  assert.ok(await audit.locator('.ar-modal-body').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
  await audit.locator('[data-um=seat]').selectOption('B')
  await audit.locator('[data-um=phase]').selectOption('发言')
  assert.equal(await audit.locator('.um-item').count(),1)
  await audit.locator('.um-item').click()
  await audit.locator('.um-exchange pre').filter({hasText:'发言记录 22'}).waitFor()
  assert.deepEqual(fetched,['22'])
  await audit.locator('[data-um=tab-calls]').click()
  assert.equal(await audit.locator('th[aria-sort=descending]').count(),0)
  await audit.locator('.um-item').filter({hasText:'重试成功'}).click()
  await audit.locator('.um-exchange pre').filter({hasText:'发言记录 23'}).waitFor()
  await audit.getByText('完整响应',{exact:true}).click()
  assert.match(await audit.locator('.um-exchange pre').innerText(),/再说一次/)
  const exchange = audit.locator('.um-exchange')
  const copy = exchange.locator('.um-copy')
  await p.evaluate(() => Object.defineProperty(navigator,'clipboard',{
    configurable:true, value:{writeText:async text => { window.copied = text }},
  }))
  for (const label of ['完整响应','完整请求','完整请求和响应','提示词','思考','回复']) {
    await exchange.getByText(label,{exact:true}).click()
    assert.equal(await copy.innerText(),'复制')
    await copy.click()
    assert.equal(await copy.innerText(),'已复制')
    assert.equal(await p.evaluate(() => window.copied),await exchange.locator('pre').textContent())
  }
  await p.evaluate(() => {
    navigator.clipboard.writeText = async () => { throw Error('denied') }
    document.execCommand = () => false
  })
  await copy.click()
  assert.equal(await copy.innerText(),'请手动复制')
  assert.equal(await p.evaluate(() => getSelection().toString()),await exchange.locator('pre').textContent())
  await p.evaluate(() => { delete navigator.clipboard; delete document.execCommand; delete window.copied })
  includeWhisper = true
  await audit.locator('[data-um=refresh]').click()
  await audit.locator('.um-exchange').waitFor({state:'detached'})
  assert.equal(await audit.locator('[data-um=seat]').inputValue(),'B')
  await audit.locator('.um-item').filter({hasText:'回复无效'}).click()
  await exchange.getByText('历史回执').waitFor()
  assert.match(await exchange.innerText(),/未保存提示词和回复原文/)
  assert.match(await exchange.locator('pre').innerText(),/tool_calls/)
  assert.equal(await exchange.getByText('完整响应',{exact:true}).count(),0)
  await audit.locator('[data-um=phase]').selectOption('狼队密议')
  assert.equal(await audit.locator('.um-item').count(),1)
  assert.match(await audit.locator('.um-item .um-usage').textContent(),/856/)
  await audit.locator('.um-item').click()
  assert.match(await audit.locator('.um-expanded').innerText(),/输入 625 · 输出 231/)
  await exchange.locator('pre').filter({hasText:'发言记录 26'}).waitFor()
  await exchange.getByText('完整请求和响应',{exact:true}).click()
  assert.match(await exchange.locator('pre').innerText(),/再说一次/)
  await audit.locator('.ar-modal-close').click()
  await audit.locator('.um-diagnostics').waitFor({state:'detached'})
  const last_votes = {A:'C',B:'C',C:'B',D:'C',E:'C',F:'abstain'}
  const log = Object.entries(last_votes).map(([seat,to])=>({
    day:1,turn:3,phase:'day_vote',type:'vote',seat,target:to==='abstain'?'':to,
    text:to==='abstain'?'选择弃票':'投给 '+desk.seats[to].name,
  }))
  log.push({turn:3,day:1,phase:'day_vote',type:'death',target:'C',text:'投票结果：放逐'},
    {turn:3,day:2,phase:'night',type:'system',text:'第 2 夜降临，请闭眼。'})
  players.C = {alive:false,role:'seer',role_name:'预言家',death_cause:'放逐',death_turn:3}
  desk.nightStage = 'wolf'
  Object.assign(state,{day:2,turn:3,phase:'night',last_votes,log})
  await p.waitForSelector('[data-action=vote][data-hit=true] #links .seat-route')
  assert.equal(await p.locator('#links .seat-route').count(),5)
  await p.waitForSelector('[data-action=dusk][data-hit=true]')
  assert.equal(await p.locator('[data-night-wait]').count(),0)
  assert.equal(await p.locator('#links .seat-route').count(),0)
  for (const width of [390,1440]) {
    if (width === 1440) await p.reload()
    await p.setViewportSize({width,height:width===390?844:900})
    await p.waitForSelector('#council-table:not([data-action]) #core-day:text("NIGHT 02")')
    await p.waitForSelector('[data-night-wait] #core-phase:text("等待狼人行动")')
    assert.equal(await p.innerText('#night-progress [aria-current]'),'狼人')
    assert.ok(await p.locator('#night-progress').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    assert.ok(await p.isHidden('#floor-toggle'))
    assert.ok(await p.isHidden('#speech-bubble'))
    assert.ok(await p.isVisible('#night-elapsed'))
    assert.equal(await p.locator('#seat-turn').count(),0)
    assert.ok(await p.locator('#core-phase').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    await mine.evaluate(img=>img.decode())
    assert.equal(await mine.getAttribute('src'),photo)
    assert.ok((await p.getAttribute('#room-role .portrait','style')).includes(photo))
    assert.equal(await p.locator('.entry.vote').count(),6)
    assert.equal(await p.locator('#links .seat-route,.seat-node.voted,.seat-node:not(.dead) .stamp:not(:empty)').count(),0)
    assert.equal(await p.innerText('.seat-node.dead .stamp'),'放逐')
    await p.hover('#core-stats')
    await p.waitForSelector('#table-lineup:visible')
    assert.equal(await p.locator('#table-lineup li').count(),6)
    assert.equal(await p.locator('#table-lineup .out b').innerText(),'3')
    assert.equal(await p.locator('#table-lineup li[aria-current] b').innerText(),'1')
    assert.equal(await p.locator('#table-lineup .deck-roles').innerText(),'预言家 · 女巫')
    assert.deepEqual(await p.locator('#table-lineup .deck-counts b').allTextContents(),['2','2','2'])
    assert.doesNotMatch(await p.locator('#table-lineup ol').innerText(),/预言家|女巫|村民|狼人/)
    await p.mouse.move(1,1)
    await p.waitForSelector('#table-lineup',{state:'hidden'})
  }
  await p.waitForFunction(()=>/[1-9]/.test(document.querySelector('#night-elapsed').textContent))
  await p.fill('#night-text','先问昨天的票型')
  assert.equal(await p.getAttribute('#night-text','maxlength'),'300')
  desk.nightStage = 'powers'
  await p.waitForSelector('#core-phase:text("等待神职行动")')
  assert.equal(await p.innerText('#night-progress [aria-current]'),'神职')
  assert.equal(await p.inputValue('#night-text'),'先问昨天的票型')
  await p.reload()
  await p.waitForSelector('#night-text')
  assert.equal(await p.inputValue('#night-text'),'先问昨天的票型')
  // An actionable poll within the same turn must lift the veil immediately.
  delete desk.nightStage
  prompt = {ticket:'potion',title:'今晚是否用毒？',choices:{pass:'不用药'}}
  await p.waitForSelector('[data-night-turn] #core-phase:text("轮到你行动")')
  assert.equal(await p.innerText('#core-potions'),prompt.title)
  assert.equal(await p.locator('[data-night-wait]').count(),0)
  assert.ok(await p.isHidden('#night-elapsed'))
  assert.ok(await p.isHidden('#night-progress'))
  assert.equal(await p.locator('#night-text,#insert-draft').count(),0)
  await p.setViewportSize({width:320,height:568})
  assert.ok(await p.isHidden('#core-potions'))
  assert.equal(await p.innerText('#move h3'),prompt.title)
  await p.click('#move .choices label')
  assert.equal((await submit('#move button[type=submit]')).choice,'pass')
  prompt = undefined
  desk.nightStage = 'powers'
  await p.waitForSelector('[data-night-wait] #core-phase:text("等待神职行动")')
  assert.equal(await p.inputValue('#night-text'),'先问昨天的票型')
  assert.equal(await p.locator('#seat-turn').count(),0)
  await p.setViewportSize({width:1440,height:900})
  await p.hover('.seat-node.mine')
  await p.waitForTimeout(350)
  assert.ok(await p.isHidden('.seat-journal'))
  assert.equal(await p.locator('#private-marks button').count(),5)
  assert.equal(await p.locator('[data-mark-seat=A]').count(),0)
  for (const seat of 'BCDE') {
    await p.click('[data-mark-seat='+seat+']')
    if (seat === 'B') await p.fill('#quick-note input','留意票型')
    await p.click('#quick-note [data-mark=可疑]')
    assert.equal(await p.innerText('[data-mark-seat='+seat+']'),'疑')
    assert.ok(await p.isHidden('.seat-journal'))
  }
  await p.click('.my-role button:text("笔记")')
  assert.equal(await p.inputValue('#my-notes [data-player=B] input'),'留意票型')
  assert.equal(await p.inputValue('#my-notes [data-player=B] select'),'可疑')
  await p.selectOption('#my-notes [data-player=B] select','狼人')
  await p.click('#my-notes header button')
  assert.equal(await p.innerText('[data-mark-seat=B]'),'狼')
  await p.click('[data-mark-seat=B]')
  await p.click('#quick-note [data-mark=未判断]')
  assert.equal(await p.innerText('[data-mark-seat=B]'),'?')
  await p.click('[data-mark-seat=B]')
  assert.equal(await p.inputValue('#quick-note input'),'留意票型')
  await p.click('[data-mark-seat=B]')
  assert.ok(await p.isHidden('#quick-note'))
  await p.click('.seat-node.mine')
  await p.waitForSelector('.seat-journal:visible')
  assert.equal(await p.locator('.lens-scene .seat-route').count(),0)
  await p.click('.seat-journal [data-note] button')
  await p.waitForSelector('.lens-scene .seat-route')
  await p.click('.lens-shot')
  assert.equal(await p.getAttribute('#focus-shot .focus-orbit img:visible','src'),photo)
  assert.ok(await p.isHidden('.focus-portrait canvas'))
  await p.click('#focus-next')
  assert.ok(await p.isHidden('#focus-shot .focus-orbit img'))
  assert.ok(await p.isVisible('.focus-portrait canvas'))
  desk.seats.F.name = 'Gemini'
  state.last_votes = {}
  state.phase = 'day_speech'
  state.speech_order = ['F','A','B','D','E']
  state.turn = 4
  state.log.push({turn:4,day:2,phase:'day_speech',seat:'F',type:'speech',text:'你怎么看？',mentions:['A']})
  prompt = undefined
  await p.reload()
  await p.waitForSelector('#speech-bubble:visible')
  assert.equal(await p.locator('[data-night-wait],[data-night-turn]').count(),0)
  assert.ok(await p.isHidden('#night-elapsed'))
  const clock = p.locator('.seat-node.mine [role=timer]')
  assert.equal(await clock.count(), 0)
  assert.equal(await p.innerText('#speech-bubble p'),'你怎么看？')
  assert.equal(await p.innerText('#floor-toggle b'),'1/5')
  await p.hover('#floor-toggle')
  assert.match(await p.innerText('#floor-order li[aria-current]'),/Gemini/)
  assert.match(await p.innerText('#floor-order li:nth-child(2)'),/（我）.*下一位/s)
  await p.keyboard.press('Escape')
  assert.ok(await p.isHidden('#floor-order'))
  assert.equal(await p.locator('#raise-hand,.listen-window,#seat-turn').count(), 0)
  assert.equal(await p.locator('.entry.mentioned').count(),1)
  async function submit(selector) {
    const sent = p.waitForRequest(req=>req.url()===origin+'/api/rooms' && req.postDataJSON().action==='act')
    await p.click(selector)
    return (await sent).postDataJSON()
  }
  state.turn++
  state.speaker = 'A'
  prompt = {ticket:'speak',title:'轮到你发言',choices:{done:'说完了'},text:'公开发言，留空放弃',limit:300}
  const input = p.locator('#move textarea[name=text]')
  await input.waitFor()
  assert.ok(await p.isHidden('#move .choices'))
  assert.equal(await p.innerText('#move button[type=submit]'),'过麦')
  assert.equal(await p.innerText('.speech-count'),'0 / 300')
  await p.click('#insert-draft')
  assert.equal(await input.inputValue(),'先问昨天的票型')
  assert.equal(await p.innerText('#move button[type=submit]'),'发言')
  await input.fill('我觉得@MiniMax @GPT 很可疑')
  await input.press('Shift+Enter')
  assert.ok((await input.inputValue()).endsWith('\n'))
  assert.equal(await p.innerText('.speech-count'),(await input.inputValue()).length+' / 300')
  assert.equal(await p.innerText('#move button[type=submit]'),'发言')
  assert.equal(await clock.count(),0)
  assert.equal(await p.innerText('.seat-node.mine #seat-turn'),'轮到你')
  assert.ok(await p.isHidden('#speech-bubble'))
  assert.equal(await p.innerText('#floor-toggle b'),'2/5')
  for (const width of [320,390,1440]) {
    await p.setViewportSize({width,height:width<400 ? 780 : 900})
    await p.click('#floor-toggle')
    assert.match(await p.innerText('#floor-order li[aria-current]'),/（我）/)
    assert.ok(await p.locator('.stage-head').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    await p.click('#floor-toggle')
    await input.fill('我想问')
    await p.click('.mention-toggle')
    await p.waitForSelector('[data-mention=F]')
    assert.ok(await p.locator('#room-actions').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    const field = await input.boundingBox()
    const send = await p.locator('#move button[type=submit]').boundingBox()
    assert.ok(field.height >= 70 && field.width >= 220 && field.x+field.width <= send.x)
    assert.ok(Math.abs(field.y+field.height-send.y-send.height) < 1)
    await p.click('[data-mention=F]')
    assert.equal(await input.inputValue(),'我想问@Gemini ')
  }
  await input.fill('我想问\n@gEm')
  assert.equal(await p.locator('[data-mention]').count(),1)
  await p.click('[data-mention=F]')
  await input.pressSequentially('你怎么看？')
  const submitted = await submit('#move button[type=submit]')
  assert.equal(submitted.choice,'done')
  assert.equal(submitted.text,'我想问 @Gemini 你怎么看？')

  prompt = undefined
  state.speaker = ''
  state.speech_order = ['A','F','B','D','E']
  state.log.push({turn:++state.turn,day:2,phase:'day_speech',seat:'A',type:'speech',text:'过。'})
  await p.waitForSelector('.seat-node.on-deck[data-seat=F]')
  assert.equal(await p.innerText('.on-deck .stamp'),'待发言')
  assert.equal(await p.locator('.seat-node.thinking').count(),0)
  assert.match(await p.innerText('#room-actions'),/AI 正在思考.*下一位 Gemini/)
  await p.waitForSelector('#speech-bubble',{state:'hidden'})
  await p.waitForSelector('#night-elapsed:visible')
  assert.equal(await p.innerText('#core-potions'),'等待交麦')
  assert.equal(await p.locator('.seat-node.on-deck').count(),1)
  desk.thinking = state.speaker = 'F'
  await p.waitForSelector('.seat-node.thinking[data-seat=F]')
  assert.equal(await p.innerText('.thinking .stamp'),'思考中')
  assert.match(await p.innerText('#room-actions'),/Gemini 正在思考/)
  assert.equal(await p.innerText('#core-potions'),'组织发言中')
  assert.equal(await p.locator('.on-deck').count(),0)
  assert.ok(await p.isVisible('#night-elapsed'))
  desk.ticket = 'repair'
  desk.options = {'openai|first':'first','openai|second':'second'}
  desk.models.F = 'openai|first'
  recovery = {seat:'F',cause:'timeout'}
  state.turn++
  await p.waitForSelector('.seat-node[data-seat=F][data-replace]')
  assert.match(await p.innerText('#room-recovery'),/Gemini.*响应超时.*正在重试/)
  await p.click('.seat-node[data-seat=F]')
  const picker = p.locator('#shared-model-picker')
  await picker.waitFor()
  assert.match(await picker.innerText(),/更换.*Gemini/)
  assert.doesNotMatch(await picker.innerText(),/邀请|我坐|应用到全部/)
  const sent = p.waitForRequest(req=>req.url()===origin+'/api/rooms' && req.postDataJSON().action==='model')
  await picker.locator('[data-key="openai|second"]').click()
  const change = (await sent).postDataJSON()
  assert.equal(change.ticket,'repair')
  assert.equal(change.seat,'F')
  assert.equal(change.model,'openai|second')
  assert.equal(change.all,false)
  await p.setViewportSize({width:320,height:780})
  state.phase = 'night'
  desk.thinking = state.speaker = ''
  recovery = {cause:'timeout'}
  state.turn++
  state.log.push({turn:state.turn,day:++state.day,phase:'night',type:'system',text:'请闭眼。'})
  await p.waitForSelector('#council-stage[data-phase=night] #table-seats')
  await p.waitForSelector('#room-recovery select')
  assert.equal(await p.locator('[data-replace]').count(),0)
  assert.equal(await p.inputValue('#room-recovery select'),'')
  assert.ok(await p.locator('#room-actions').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
  await p.selectOption('#room-recovery select','F')
  await p.click('#room-recovery button')
  await picker.waitFor()
  await picker.locator('[data-mp=close]').click()
  desk.owner = false
  state.turn++
  await p.waitForSelector('#room-recovery button',{state:'detached'})
  assert.match(await p.innerText('#room-recovery'),/正在重试/)
  recovery = undefined
  state.turn++
  await p.waitForSelector('#room-recovery',{state:'detached'})

  // A sealed knife can be visible even when there is nothing to click.
  state.dark = true
  players.A = {alive:true,role:'witch',role_name:'女巫',team:'good'}
  state.potions = {heal:true,poison:false}
  state.log.push({turn:++state.turn,day:state.day,phase:'night',type:'witch_sight',seat:'A',
    secret:true,target:'A',text:'今晚你被刀，你不能自救'})
  await p.waitForSelector('#room-actions .waiting:text("不能自救")')
  assert.equal(await p.locator('#move').count(),0)
  assert.equal(await p.locator('.entry.witch_sight.secret').count(),1)

  // Refresh on a sealed dawn. The names remain readable above the choices.
  delete state.potions
  state.phase = 'dawn'
  players.A = {alive:false,role:'hunter',role_name:'猎人',team:'good',cause:'夜间出局'}
  players.B = {alive:false,cause:'夜间出局'}
  const hint = '第 1 天黎明：昨晚 ' + desk.seats.A.name + '、' + desk.seats.B.name + ' 倒下了。'
  state.log = [{turn:++state.turn,day:1,phase:'dawn',type:'death',target:'A,B',text:hint}]
  prompt = {ticket:'shot',title:'你已出局，是否开枪？',hint,choices:{D:'四号',E:'五号',F:'六号',pass:'不开枪'}}
  await p.reload()
  await p.waitForSelector('#move small')
  assert.equal(await p.innerText('#move small'),hint)
  assert.equal(await p.locator('.entry.death').count(),1)
  assert.equal(await p.locator('[data-night-wait],#move input[value=A],#move input[value=B]').count(),0)
  assert.ok(await p.locator('#room-actions').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
}

async function checkCompactLog(p) {
  const auto = await p.getAttribute('#btn-director','aria-pressed') === 'true'
  if (auto) await p.click('#btn-director')
  const feed = p.locator('#feed-list')
  await p.waitForSelector('#live-callout[data-in-feed]')
  const line = await p.textContent('#live-callout p')
  assert(line)
  assert.equal(await feed.locator('.entry:last-child p').textContent(), line)
  for (const [width,height] of [[320,568],[390,844],[844,390]]) {
    await p.setViewportSize({width,height})
    await p.waitForFunction(() => {
      const el = document.getElementById('feed-list')
      return el.clientHeight > 120 && el.scrollHeight - el.scrollTop - el.clientHeight < 2
    })
    assert(await p.isHidden('#live-callout'))
    await feed.evaluate(el => { el.scrollTop = 0 })
    await p.waitForSelector('#live-callout')
    assert.equal(await p.textContent('#live-callout p'), line)
    assert.equal(await feed.evaluate(el => el.scrollTop), 0)
    await p.click('#jump')
    await p.waitForSelector('#live-callout', {state:'hidden'})
    assert(await p.isHidden('#jump'))
  }
  await p.setViewportSize({width:1440,height:900})
  await p.waitForSelector('#live-callout')
  if (auto) await p.click('#btn-director')
}

async function run() {
  await checkCues()
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'council-'))
  const env = { ...process.env, PYTHONDONTWRITEBYTECODE:'1', ORBIT_PORT:'8794', ORBIT_SHARE:'0',
    ORBIT_OWNER_FILE:path.join(tmp,'owner.key'), ORBIT_PROFILES:path.join(tmp,'profiles.json'),
    ORBIT_MODEL_PATH:path.join(tmp,'empty'), ORBIT_DB:path.join(tmp,'orbit.db') }
  for (const game of ['TETRIS','TANK','MAFIA','STRIKE','BUBBLE']) delete env['ORBIT_'+game+'_DB']
  delete env.ORBIT_PUBLIC_HOST
  delete env.ORBIT_EDGE_PORT
  fs.writeFileSync(env.ORBIT_PROFILES, JSON.stringify({openai:{token:'fixture',models:['gpt-5']}}))
  const origin = 'http://127.0.0.1:' + env.ORBIT_PORT
  const url = origin + '/games/mafia/'
  const proc = spawn(process.env.PYTHON || 'python3',['-u','-m','checks.mafia_fixtures'],{env,stdio:['ignore','pipe','inherit']})
  let browser
  try {
    await new Promise((resolve,reject) => {
      proc.stdout.on('data',d => { if (d.toString().includes(origin)) resolve() })
      proc.on('exit',() => reject(Error('isolated server stopped')))
      proc.on('error',reject)
    })
    browser = await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
    const p = await browser.newPage({viewport:{width:1440,height:900}})
    p.setDefaultTimeout(7000)
    const errors = []
    p.on('pageerror',e => errors.push(e.message))
    const api = origin + '/api/games/mafia/'
    const status = async () => (await p.request.get(api+'status')).json()
    await p.goto(origin)
    await require('./owner.cjs')(p, env.ORBIT_OWNER_FILE)
    let serverRepair = true
    await p.route(api+'status',async route => {
      const response = await route.fetch()
      const json = await response.json()
      // Only the draft sees these aliases. Use the isolated test provider for the match.
      json.models = Object.fromEntries(["flyingrtx|tencent_tokenhub:deepseek-v4.1-flash-1017","flyingrtx|dashscope:kimi-k3","flyingrtx|tencent_tokenhub:hy4-flash","flyingrtx|zhipu:glm-4.7-flash","openai|gpt-5","gemini|gemini-2.5-flash","xai|grok-4","flyingrtx|dashscope:qwen3.5-plus","fly|dashscope:deepseek-chat","fly|dashscope:glm-5"]
        .map(key => [key, key.split('|')[1]]))
      const initial = json.matches.find(m => m.id === 1)
      initial.config.cast_models = {...initial.config.models}
      initial.config.models.C = 'disabled|old-model'
      if (!serverRepair) initial.config.models.A = 'gemini|gemini-2.5-flash'
      if (serverRepair) Object.assign(json,{running:true,busy:true,recovering:true,
        recovery:{seat:'A',cause:'timeout',ticket:'public-turn'}})
      await route.fulfill({json})
    })
    await p.addInitScript(() => {
      window.sounds = new Set()
      const start = AudioBufferSourceNode.prototype.start
      AudioBufferSourceNode.prototype.start = function(...args) {
        window.sounds.add(this)
        this.addEventListener('ended',() => window.sounds.delete(this))
        return start.apply(this,args)
      }
    })
    await p.goto(url)
    await p.click('.seat-node[data-seat=A][data-replace]')
    await p.waitForSelector('#shared-model-picker')
    assert.match(await p.innerText('#shared-model-picker h3'),/更换/)
    assert.match(await p.innerText('#state-label'),/响应超时/)
    await p.click('[data-mp=close]')
    const identities = await p.locator('.seat-node .seat-model').allTextContents()
    serverRepair = false
    await p.waitForSelector('[data-replace]',{state:'detached'})
    assert.deepEqual(await p.locator('.seat-node .seat-model').allTextContents(), identities)
    assert.match(await p.getAttribute('.seat-node[data-seat=A]', 'aria-label'), /gemini/i)
    await p.click('#btn-new')
    assert.match(await p.innerText('#setup-error'),/选择可用大模型/)
    assert.equal(await p.locator('[data-rule],[data-interruption]').count(), 0)
    assert.match(await p.innerText('[data-count="6"]'),/首夜双药自救/)
    await p.click('[data-count="12"]')
    assert.equal(await p.locator('.assign [data-pick-seat]').count(),12)
    assert.match(await p.innerText('#new-body'),/愚者/)
    assert.equal(new Set(await p.locator('.assign b').allTextContents()).size,12)
    await p.click('[data-count="8"]')
    assert.match(await p.innerText('#new-body'),/标准暗牌/)
    await p.click('[data-preset=random]')
    const nicknames = ['蓝色大肥鱼','Kimi','混元四','智谱','GPT','Gemini','Grok','千问']
    assert.deepEqual((await p.locator('.assign b').allTextContents()).sort(),nicknames.sort())
    assert.equal(await p.locator('[data-preset=local]').count(),0)
    await p.click('[data-pick-seat=H]')
    assert.equal(await p.locator('[data-mp=pick][data-key=local]').count(),0)
    await p.click('[data-mp=pick][data-key="openai|gpt-5"]')
    await p.click('[data-pick-seat=H]')
    await p.click('[data-mp=applyAll]')
    await p.setViewportSize({width:320,height:640})
    assert.equal(await p.locator('#new-body').evaluate(el => el.scrollWidth <= el.clientWidth),true)
    await p.click('[data-pick-seat=H]')
    assert.equal(await p.locator('.mp-m-btn.active .mp-seat').count(),8)
    assert.equal(await p.innerText('.mp-seat[aria-current] b'),'8 号')
    assert(await p.locator('.mp-list').evaluate(el => el.scrollWidth <= el.clientWidth))
    await p.click('[data-mp=close]')
    await p.setViewportSize({width:1440,height:900})
    await p.fill('#nm-seed','0')
    assert(await p.isDisabled('#btn-start-match'))
    await p.fill('#nm-seed','4466')
    await p.click('[data-pick-seat=C]')
    await p.click('[data-mp=applyAll]')
    await p.route(api+'control',route => route.fulfill({
      status:400, json:{error:'智谱 的模型不可用，请重新选择'},
    }), {times:1})
    await p.click('#btn-start-match')
    await p.waitForFunction(() => document.querySelector('#setup-error').textContent.includes('请重新选择'))
    assert(await p.isVisible('#new-modal'))
    assert(await p.isEnabled('#btn-start-match'))
    await p.click('#btn-start-match')
    await p.waitForSelector('.seat-node[data-seat=H]')
    await p.waitForSelector('[data-action=wolf] .casting')
    assert.equal(await p.locator('.seat-node.dead').count(),0)
    await p.waitForSelector('[data-action=seer][data-hit=true] .struck')
    await p.waitForSelector('.speaking',{timeout:12000})
    await p.waitForFunction(() => [...sounds].filter(n => n.loop).length === 2)
    assert.doesNotMatch(await p.innerText('#live-callout'), /[A-H]号|\b[A-H]\b/)
    assert.equal(await p.locator('.seat-node .letter').count(), 0)
    await p.click('#btn-play')
    await p.waitForFunction(() => document.querySelector('#state-label').textContent === '已暂停')
    await p.waitForFunction(() => !sounds.size)
    await p.click('#btn-sound')
    await p.fill('[data-bus=music]','27')
    await p.click('#btn-mute')
    await p.keyboard.press('Escape')
    assert(await p.isHidden('#mixer'))
    const paused = await status()
    assert(!paused.running && !paused.busy)
    assert.equal(paused.matches[0].config.win_rule,'edge')
    assert.equal(paused.matches[0].config.double_save,false)
    assert.match(await p.innerText('#core-stats'),/屠边/)
    await p.focus('#core-stats')
    await p.keyboard.press('Enter')
    assert.equal(await p.getAttribute('#core-stats','aria-expanded'),'true')
    assert.match(await p.innerText('#table-lineup'),/八人猎人局/)
    assert.match(await p.innerText('#table-lineup'),/神职或村民任一方全出局/)
    await p.keyboard.press('Escape')
    assert.equal(await p.getAttribute('#core-stats','aria-expanded'),'false')
    await p.waitForSelector('#win-odds')
    assert.match(await p.getAttribute('#win-odds','aria-label'),/好人 \d+%，狼人 \d+%，平局 \d+%/)
    await p.locator('#btn-live').evaluate(button => button.click())
    await p.waitForFunction(() => document.querySelector('#btn-live').disabled)
    await p.click('#btn-usage')
    const panel = p.locator('#shared-usage-modal')
    assert.equal(await panel.locator('[data-um=metric]').inputValue(),'count')
    await panel.locator('[data-bin]').first().click()
    assert.match(await panel.locator('[data-um=clear]').innerText(),/阶段 1/)
    assert.equal(await panel.locator('[data-um=tab-calls]').getAttribute('aria-pressed'),'true')
    await panel.locator('[data-um=clear]').click()
    // Sealed calls can be billed while the public frame is still incomplete.
    const published = await (await p.request.get(api+'calls?id='+paused.id+'&after=0')).json()
    assert.ok(published.rows.length && published.rows.every(row => row.turn <= paused.matches[0].latest))
    assert.equal(await panel.locator('.um-item').count(),published.rows.length)
    await panel.locator('[data-um-scope=all]').click()
    assert.equal(await panel.locator('.um-item').count(),paused.matches.length)
    await panel.locator('[data-um=rates]').click()
    assert(await panel.locator('.um-prices').isVisible())
    assert.equal(await panel.locator('.um-metrics').count(),0)
    await p.keyboard.press('Escape')
    assert(await panel.isHidden())
    await p.click('#rules')
    assert.match(await p.innerText('#thought-body'),/神职或村民任一方全出局/)
    assert.match(await p.innerText('#thought-body'),/不能自救/)
    assert.match(await p.innerText('#thought-body'),/解药用完后看不到刀口/)
    assert.match(await p.innerText('#thought-body'),/平安夜可能是空刀/)
    assert.doesNotMatch(await p.innerText('#thought-body'),/上警|愚者/)
    await p.keyboard.press('Escape')
    await p.click('#btn-new')
    assert.equal(await p.locator('[data-rule],[data-interruption]').count(), 0)
    await p.keyboard.press('Escape')
    await p.click('#btn-godview')
    assert.equal(await p.locator('.role-badge.fog').count(),8)
    assert(await p.isHidden('#win-odds'))
    await p.click('#btn-matches')
    assert.doesNotMatch(await p.innerText('#matches-body'),/狼人|女巫|预言家|猎人|村民/)
    await p.keyboard.press('Escape')
    await p.click('#btn-first')
    await p.hover('.seat-node[data-seat=A]')
    await p.waitForTimeout(350)
    assert.ok(await p.isHidden('.seat-journal'))
    await p.click('.seat-node[data-seat=A]')
    await p.waitForSelector('#council-stage[data-inspect=A]')
    assert.match(await p.innerText('.seat-journal'),/公开视角/)
    assert.doesNotMatch(await p.innerText('.seat-journal'),/狼人|女巫|预言家|猎人|村民/)
    await p.hover('.seat-node[data-seat=B]')
    await p.waitForTimeout(350)
    assert.equal(await p.getAttribute('#council-stage','data-inspect'),'A')
    await p.click('.seat-node[data-seat=B]')
    await p.waitForSelector('#council-stage[data-inspect=B]')
    await p.keyboard.press('Escape')
    assert.equal(await p.isVisible('.seat-journal'),false)
    await p.click('.seat-node[data-seat=A]')
    await p.click('.lens-shot')
    await p.waitForSelector('#focus-shot[data-seat=A]')
    assert.equal(await p.textContent('#focus-role'),'')
    await p.click('#focus-next')
    await p.waitForSelector('#focus-shot[data-seat=B]')
    await p.click('#focus-prev')
    assert.equal(await p.locator('.record').count(),0)
    await p.click('[data-guess=A]')
    await p.keyboard.press('Escape')
    assert.equal(await p.isVisible('#focus-shot'),false)
    await p.keyboard.press('c')
    assert.equal(await p.getAttribute('#btn-director','aria-pressed'),'false')
    await p.click('#btn-director')
    assert.equal(await p.getAttribute('#btn-director','aria-pressed'),'true')
    await p.click('#btn-live')
    await p.click('#btn-speed')
    await p.click('.ar-speed-menu [data-rate="2"]')
    await p.click('#btn-play')
    await p.waitForSelector('.speaking')
    const firstSpeaker = await p.getAttribute('.speaking','data-seat')
    await p.waitForFunction(s=>document.querySelector('.speaking')?.dataset.seat && document.querySelector('.speaking').dataset.seat !== s,firstSpeaker)
    const secondSpeaker = await p.getAttribute('.speaking','data-seat')
    await p.click('#btn-prev')
    await p.waitForFunction(() => document.querySelector('#state-label').textContent === '回看暂停')
    assert.equal((await status()).running,false)
    // Each seat now has its own saved frame, with a boundary between lines.
    async function seekSpeaker(button, seat) {
      for (let n = 0; n < 3; n++) {
        if (await p.isVisible('.speaking[data-seat='+seat+']')) return
        const mark = await p.innerText('#turn-label')
        await p.click(button)
        await p.waitForFunction(old => document.querySelector('#turn-label').innerText !== old, mark)
      }
      await p.waitForSelector('.speaking[data-seat='+seat+']')
    }
    await seekSpeaker('#btn-prev', firstSpeaker)
    await seekSpeaker('#btn-step', secondSpeaker)
    // A replay cursor is stable even if the server finished another live line.
    await checkCompactLog(p)
    await p.click('#btn-live')
    await p.waitForSelector('#btn-live:disabled')
    // A normal floor now has one turn per speaker and no extra reply turn.
    for (let step = 0; step < 11; step++) {
      await p.waitForFunction(() => document.querySelector('#core-phase').textContent === '放逐投票' ||
        !document.querySelector('#btn-step').disabled)
      if (await p.innerText('#core-phase') === '放逐投票') break
      assert.notEqual(await p.innerText('#core-phase'), '当面对质')
      const mark = await p.innerText('#turn-label')
      await p.click('#btn-step')
      await p.waitForFunction(old => document.querySelector('#turn-label').innerText !== old ||
        document.querySelector('#core-phase').textContent === '放逐投票', mark)
    }
    await p.waitForFunction(() => document.querySelector('#core-phase').textContent === '放逐投票')
    await p.click('#btn-step')
    await p.click('[data-pane=votes]')
    await p.waitForSelector('.ballot')
    assert.doesNotMatch(await p.innerText('.ballot'), /\b[A-H]\b/)
    assert.match(await p.innerText('.ballot'), /GPT/)
    const mid = (await status()).id
    await p.goto(url+'?match='+mid+'&replay')
    await p.waitForSelector('[data-action=dawn]')
    assert.equal(await p.locator('.casting,.entry.secret').count(),0)
    await p.waitForSelector('.speaking')
    assert.equal(await p.inputValue('[data-bus=music]'),'27')
    assert.equal(await p.getAttribute('#btn-mute','aria-pressed'),'true')
    assert.equal(await p.evaluate(() => sounds.size),0)
    await p.keyboard.press('m')
    await p.waitForFunction(() => [...sounds].filter(n => n.loop).length === 2)
    assert.match(await p.innerText('#core-stats'),/屠边/)
    await p.click('#btn-play')
    await p.waitForFunction(() => !sounds.size)
    assert(await p.isHidden('#btn-new'))
    for (const [width,height] of [[320,640],[390,844],[844,390],[1024,768],[1440,900]]) {
      await p.setViewportSize({width,height})
      const issue = await p.evaluate(() => {
        const seats = [...document.querySelectorAll('.seat-node')].map(s => s.getBoundingClientRect())
        const stage = document.querySelector('#council-stage').getBoundingClientRect()
        const controls = document.querySelector('.transport').getBoundingClientRect()
        return document.querySelector('.top').scrollWidth > innerWidth ||
          document.querySelector('.readout').getBoundingClientRect().right > controls.left ||
          document.querySelector('.options').getBoundingClientRect().left < controls.right ||
          seats.some((a,i) => a.bottom > stage.bottom || a.top < stage.top ||
            seats.slice(i+1).some(b => Math.min(a.right,b.right) > Math.max(a.left,b.left)+2 &&
              Math.min(a.bottom,b.bottom) > Math.max(a.top,b.top)+2))
      })
      assert.equal(issue,false,'layout '+width)
    }
    await p.click('#btn-live')
    assert.equal((await status()).running,false)
    await p.click('#btn-first')
    await p.click('#btn-godview')
    await p.click('#btn-play')
    await p.waitForSelector('[data-action=wolf]')
    await p.click('#btn-play')
    await p.waitForTimeout(2250)
    assert.equal(await p.getAttribute('#council-table','data-action'),'wolf')
    await p.click('#btn-godview')
    assert.equal(await p.getAttribute('#council-table','data-action'),'dawn')
    assert.equal(await p.locator('.casting,.entry.secret').count(),0)
    assert.equal(await p.innerText('#state-label'),'已暂停')
    await p.click('#btn-speed')
    await p.click('.ar-speed-menu [data-rate="2"]')
    await p.click('#btn-play')
    await p.waitForSelector('[data-action=dawn][data-hit=true]')
    await p.click('#btn-live')
    await p.waitForSelector('#spell',{state:'hidden'})
    assert.equal(await p.locator('[data-action]').count(),0)
    // Keep this an offline check. Project authored metadata onto two of the
    // local replay's existing frames without configuring a provider.
    const last = (await status()).matches.find(m => m.id === mid).latest
    await p.route(u => u.pathname === '/api/games/mafia/frame',async route => {
      const json = await (await route.fetch()).json()
      const st = json.state
      st.autonomous = true
      if (st.turn === last-1) {
        const tags = {autonomous:true,interrupt:true,suspect:'G',target:'G',expression:'doubt',reactions:{G:{expression:'cry'}}}
        Object.assign(st.last_speeches.at(-1),tags)
        Object.assign(st.log.findLast(r=>r.type==='speech'),tags)
      } else if (st.turn === last) {
        Object.assign(st,{phase:'done',result:'好人阵营胜',winner_team:'good',finish_phase:'day_vote',
          notebooks:Object.fromEntries(st.seats.map(s=>[s,[{day:1,turn:1,phase:'night',note:'我验了 <em>星弥</em>'},
            {day:1,turn:2,phase:'listen',
            changes:{voice:'短句 <em>'+s+'</em>',emotion:'情绪 '+s,beliefs:{A:'<em>未确认</em>'},
              plan:'投票刀D，AI 看四号',relations:{H:'队友'},focus:[3,5]}},
            {day:2,turn:4,phase:'listen',changes:{beliefs:{A:null,B:'新的判断'}}}]]))})
      }
      await route.fulfill({json})
    })
    const pausedURL = url+'?match='+mid+'&replay&paused=1&turn='
    await p.goto(pausedURL+(last-1))
    await p.waitForSelector('#focus-shot[data-pair][data-seat=B]')
    assert.match(await p.innerText('#focus-topic'),/主动插话/)
    assert.equal(await p.locator('#report-minds article').count(),0)
    await p.waitForFunction(()=>[...document.querySelectorAll('#focus-shot canvas')].every(c=>
      c.getContext('2d').getImageData(0,0,c.width,c.height).data.some(value=>value>0)))
    const pinned = await p.inputValue('#scrub')
    // Resize a paused two-person shot on a Retina screen. Check the source
    // rectangles as well as the DOM canvases; stretching a seat must not pass.
    await p.evaluate(() => {
      const draw = CanvasRenderingContext2D.prototype.drawImage
      CanvasRenderingContext2D.prototype.drawImage = function (source, ...args) {
        if (this.canvas.closest('#focus-shot') && args.length === 8) {
          this.canvas.dataset.sourceWidth = args[2]
        }
        return draw.call(this, source, ...args)
      }
    })
    const screen = await p.context().newCDPSession(p)
    await screen.send('Emulation.setDeviceMetricsOverride', {width:1434,height:710,deviceScaleFactor:2,mobile:false})
    await p.waitForFunction(() => {
      const pair = [...document.querySelectorAll('#focus-shot canvas')]
      return pair.length === 2 && pair.every(c => c.width >= c.clientWidth * devicePixelRatio &&
        Number(c.dataset.sourceWidth) >= c.width &&
        c.getContext('2d').getImageData(0,0,c.width,c.height).data.some(value=>value>0))
    })
    assert.ok(await p.locator('.seat-node canvas').evaluateAll(seats=>seats.every(c=>c.width<448)))
    assert.equal(await p.inputValue('#scrub'), pinned)
    await screen.send('Emulation.clearDeviceMetricsOverride')
    await screen.detach()
    await p.goto(url+'?match='+mid+'&replay&turn='+(last-1))
    await p.waitForSelector('#focus-shot[data-pair][data-seat=B]')
    assert.match(await p.innerText('#focus-topic'),/主动插话/)
    assert.equal(await p.innerText('#state-label'),'回放中')
    assert.equal(await p.inputValue('#scrub'),pinned)
    await p.goto(pausedURL+last)
    await p.click('#report[open] [data-report-tab=minds]')
    const books = p.locator('#report-minds [data-player]')
    assert.equal(await books.count(),8)
    const names = await books.allTextContents()
    assert.ok(names.every(name => name && !/^[A-L] · /.test(name)))
    assert.equal(await books.locator('.report-face').count(),8)
    await books.nth(2).click()
    const profile = await p.innerText('#report-minds .note-profile')
    assert.ok(profile.includes('情绪 '+names[2]))
    assert.ok(profile.includes('短句 <em>'+names[2]+'</em>'))
    assert.ok(profile.includes('投票刀'+names[3]+'，AI 看'+names[3]))
    assert.ok(profile.includes('#3 · #5'))
    assert.ok(profile.includes('新的判断'))
    assert.ok(!profile.includes('未确认'))
    assert.match(await p.innerText('#report-minds .note-history'),/已清除/)
    assert.ok((await p.innerText('#report-minds .note-history')).includes('我验了 <em>星弥</em>'))
    assert.equal(await p.locator('.note-profile .note-relation .note-player').last().textContent(),names[7])
    assert.equal(await p.locator('#report-minds em').count(),0)
    await p.setViewportSize({width:390,height:844})
    await books.last().click()
    const changed = await p.innerText('#report-minds')
    assert.ok(changed.includes('情绪 '+names[7]))
    assert.ok(changed.includes('短句 <em>'+names[7]+'</em>'))
    assert.ok(!changed.includes('短句 <em>'+names[2]+'</em>'))
    assert.ok(await p.locator('#report-minds').evaluate(el=>el.scrollWidth <= el.clientWidth+1))
    // This final frame is synthetic, so its traces aren't in the finished match store.
    await p.route(api+'traces?id='+mid, route=>route.fulfill({json:{calls:[]}}))
    await p.click('#report [data-report-usage]')
    await p.waitForSelector('#shared-usage-modal:not([hidden]) [data-um=refresh]')
    assert.equal(await p.locator('#report[open]').count(),0)
    await p.keyboard.press('Escape')
    await checkRoom(p, origin)
    assert.deepEqual(errors,[])
    console.log('MAFIA BROWSER PASS')
  } finally {
    await browser?.close()
    if (proc.exitCode === null) {
      proc.kill()
      await new Promise(resolve => proc.once('exit',resolve))
    }
    fs.rmSync(tmp,{force:true,recursive:true})
  }
}
run().catch(e => { console.error(e); process.exitCode=1 })
