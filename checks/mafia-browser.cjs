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
  for (const team of ['good','wolf','draw']) {
    const end = frame(3,'done',{winner_team:team,result:'结束',log:[...log,{turn:3,type:'death'},{turn:3,type:'hunter'}]})
    assert.deepEqual(clips(vote,end),['gavel','rifle',team === 'draw' ? 'bell' : team])
    assert.deepEqual(clips(night,end),[])
    assert.deepEqual(clips(end,end),[])
  }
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
  const origin = 'http://127.0.0.1:' + env.ORBIT_PORT
  const url = origin + '/games/mafia/'
  const proc = spawn(process.env.PYTHON || 'python3',['-u','server.py'],{env,stdio:['ignore','pipe','inherit']})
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
    await p.route(api+'status',async route => {
      const response = await route.fetch()
      const json = await response.json()
      // Only the draft sees these aliases. Play the test game on local seats.
      json.models = Object.fromEntries(["flyingrtx|tencent_tokenhub:deepseek-v4.1-flash-1017","flyingrtx|dashscope:kimi-k3","flyingrtx|tencent_tokenhub:hy4-flash","flyingrtx|zhipu:glm-4.7-flash","openai|gpt-5","gemini|gemini-2.5-flash","xai|grok-4","flyingrtx|dashscope:qwen3.5-plus","fly|dashscope:deepseek-chat","fly|dashscope:glm-5"]
        .map(key => [key, key.split('|')[1]]))
      json.matches.find(m => m.id === 1).config.models.C = 'disabled|old-model'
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
    await p.click('#btn-new')
    assert.match(await p.innerText('#setup-error'),/绫 的原模型已停用/)
    assert.equal(await p.getAttribute('[data-rule=edge]','aria-pressed'), 'true')
    assert.match(await p.innerText('[data-count="6"]'),/首夜双药自救/)
    await p.click('[data-rule=parity]')
    assert.equal(await p.getAttribute('[data-rule=parity]','aria-pressed'), 'true')
    await p.click('[data-rule=city]')
    await p.click('[data-count="8"]')
    assert.equal(await p.getAttribute('[data-rule=city]','aria-pressed'), 'true')
    await p.click('[data-preset=random]')
    const nicknames = ['蓝色大肥鱼','Kimi','混元四','智谱','GPT','Gemini','Grok','千问']
    assert.deepEqual((await p.locator('.assign b').allTextContents()).sort(),nicknames.sort())
    await p.click('[data-preset=local]')
    await p.setViewportSize({width:320,height:640})
    assert.equal(await p.locator('#new-body').evaluate(el => el.scrollWidth <= el.clientWidth),true)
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
    assert.equal(paused.matches[0].config.win_rule,'city')
    assert.equal(paused.matches[0].config.double_save,false)
    assert.match(await p.innerText('#core-stats'),/屠城/)
    await p.click('#btn-usage')
    const panel = p.locator('#shared-usage-modal')
    assert.equal(await panel.locator('[data-um=metric]').inputValue(),'count')
    await panel.locator('[data-bin]').first().click()
    assert.match(await panel.locator('[data-um=clear]').innerText(),/阶段 1/)
    assert.equal(await panel.locator('[data-um=tab-calls]').getAttribute('aria-pressed'),'true')
    await panel.locator('[data-um=clear]').click()
    assert.equal(await panel.locator('.um-item').count(),paused.matches[0].usage.count)
    await panel.locator('[data-um-scope=all]').click()
    assert.equal(await panel.locator('.um-item').count(),paused.matches.length)
    await panel.locator('[data-um=rates]').click()
    assert(await panel.locator('.um-prices').isVisible())
    assert.equal(await panel.locator('.um-metrics').count(),0)
    await p.keyboard.press('Escape')
    assert(await panel.isHidden())
    await p.click('#rules')
    assert.match(await p.innerText('#thought-body'),/全部好人出局/)
    assert.match(await p.innerText('#thought-body'),/不能自救/)
    await p.keyboard.press('Escape')
    await p.click('#btn-new')
    assert.equal(await p.getAttribute('[data-rule=edge]','aria-pressed'), 'true')
    await p.keyboard.press('Escape')
    await p.click('#btn-godview')
    assert.equal(await p.locator('.role-badge.fog').count(),8)
    await p.click('#btn-matches')
    assert.doesNotMatch(await p.innerText('#matches-body'),/狼人|女巫|预言家|猎人|村民/)
    await p.keyboard.press('Escape')
    await p.click('#btn-first')
    await p.click('.seat-node[data-seat=A]')
    assert.equal(await p.locator('.record').count(),0)
    await p.click('[data-guess=A]')
    await p.keyboard.press('Escape')
    await p.click('#btn-live')
    await p.click('#btn-speed')
    await p.click('#btn-play')
    await p.waitForSelector('.speaking')
    await p.click('#btn-prev')
    await p.waitForFunction(() => document.querySelector('#state-label').textContent === '回看暂停')
    assert.equal((await status()).running,false)
    await p.click('#btn-live')
    await p.click('#btn-step')
    await p.waitForFunction(() => document.querySelector('#core-phase').textContent === '放逐投票')
    await p.click('#btn-step')
    await p.click('[data-pane=votes]')
    await p.waitForSelector('.ballot')
    assert.doesNotMatch(await p.innerText('.ballot'), /\b[A-H]\b/)
    assert.match(await p.innerText('.ballot'), /澜|绯|绫|青黛|星弥|露娜|千夜|知微/)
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
    assert.match(await p.innerText('#core-stats'),/屠城/)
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
    await p.click('#btn-play')
    await p.waitForSelector('[data-action=dawn][data-hit=true]')
    await p.click('#btn-live')
    await p.waitForSelector('#spell',{state:'hidden'})
    assert.equal(await p.locator('[data-action]').count(),0)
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
