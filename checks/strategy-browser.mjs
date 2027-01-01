import { strict as assert } from 'node:assert'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { createInterface } from 'node:readline'
import { after, before, test } from 'node:test'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'
import signIn from './owner.cjs'

let host, browser, url, dir, session
const output = process.env.ARENA_SCREENSHOTS
before(async () => {
  mkdirSync('.worktrees', { recursive: true })
  dir = mkdtempSync(resolve('.worktrees/strategy-browser-'))
  const listener = createServer().listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const port = listener.address().port
  await new Promise(done => listener.close(done))
  const env = {
    PATH: process.env.PATH, HOME: dir, ORBIT_PORT: String(port), ORBIT_OWNER_FILE: dir+'/owner',
    ORBIT_PROFILES: dir+'/profiles.json', ORBIT_DB: dir+'/arena.sqlite', ORBIT_MODEL_PATH: dir+'/models',
    ORBIT_PACK: process.env.TEST_PACK || '0', ORBIT_DISABLED_GAMES:process.env.ORBIT_DISABLED_GAMES || '',
  }
  host = spawn(process.env.PYTHON || 'python3', ['-c', `
from aiarena.models import connections
connections.profiles['openai'] = {'token':'','models':['offline-1']}
connections.token_for = lambda *_: ''
def offline(provider, token, payload, *args):
    assert provider == 'openai' and payload['model'] == 'offline-1'
    code = 'function decide(g){return g.team?{moves:["wait","wait"]}:{kind:"gather"}}'
    return {'choices':[{'finish_reason':'stop','message':{'content':code}}],
            'usage':{'prompt_tokens':30,'completion_tokens':20}}
connections.call = offline
from aiarena.main import main
main()`], { env, stdio:['ignore','pipe','inherit'] })
  const lines = createInterface({input:host.stdout})
  url='http://127.0.0.1:'+port
  await Promise.race([new Promise(done=>lines.on('line',l=>{if(l===url)done()})),
    once(host,'exit').then(()=>{throw Error('Server stopped')})])
  browser=await chromium.launch({channel:'chrome',timeout:90000})
  const p=await browser.newPage()
  await p.goto(url)
  await signIn(p,env.ORBIT_OWNER_FILE)
  session=await p.context().storageState()
  await p.close()
})

after(async ()=>{
  await browser?.close()
  if(host && host.exitCode===null && !host.signalCode){
    const end=once(host,'exit')
    host.kill()
    await end
  }
  if(dir)rmSync(dir,{recursive:true,force:true})
})

for (const [game,turn] of [['hideseek',18],['island',32]]) {
  const link='/games/'+game
  test(game+' exhibition, replay, scoring and live controls', async t=>{
    const p=await browser.newPage({storageState:session,viewport:{width:1366,height:850}})
    const errors=[]
    t.after(async()=>{
      if(output && !p.isClosed())await p.screenshot({path:output+'/'+game+'-final.png'})
      await p.close()
      assert.deepEqual(errors,[])
    })
    p.on('pageerror',e=>errors.push(e.message))
    p.setDefaultTimeout(12000)
    await p.goto(url+link)
    await p.waitForSelector('#arena:visible')
    assert.equal(await p.getAttribute('#scrub','max'),game==='hideseek'?'45':'60')
    await p.waitForFunction(()=>Number(document.querySelector('#scrub').value)>0)
    await p.click('#btn-play')
    await p.click('#btn-first')
    await p.waitForFunction(()=>document.querySelector('#scrub').value==='0')
    assert.equal(await p.locator('#roster article').count(),game==='island'?8:2)
    if(output)await p.screenshot({path:output+'/'+game+'-opening.png'})
    await p.click('#btn-rules')
    await p.waitForSelector('#rules-body details')
    await p.keyboard.press('Escape')
    await p.click('#btn-cup')
    await p.waitForSelector('.fixture')
    assert.equal(await p.locator('.fixture').count(),1)
    await p.click('#thought-modal .ar-modal-close')
    await p.click('#btn-usage')
    await p.waitForSelector('#shared-usage-modal:visible')
    await p.keyboard.press('Escape')
    await p.click('#btn-matches')
    await p.waitForSelector('[data-replay="1"]')
    await p.click('[data-replay="1"]')
    await p.waitForURL(/match=1&replay/)
    await p.goto(url+link+'?match=1&replay&turn='+turn+'&paused=1')
    await p.waitForSelector('#arena:visible')
    assert.equal(Number(await p.inputValue('#scrub')),turn)
    assert.match(await p.innerText('#feed'),game==='island'?/淘汰/:/越|跃|跳/)
    if(game==='hideseek') {
      assert.ok(await p.evaluate(()=>!!document.querySelector('#world').getContext('webgl2')))
      await p.click('[data-view="1"]')
      await p.selectOption('.hs-camera select','B1')
      await p.click('[data-view="2"]')
      // The camera and marker projection are committed on the next WebGL frame.
      const players=p.locator('.hs-labels span:not(.lock):visible')
      await players.nth(3).waitFor()
      assert.deepEqual((await players.allTextContents()).map(s=>s.slice(0,2)),['A1','A2','B1','B2'])
      await p.click('[data-view="3"]')
      await p.click('[data-view="0"]')
    }
    assert.ok(await p.isHidden('#btn-new'))
    if(output)await p.screenshot({path:output+'/'+game+'-replay.png'})
    await p.setViewportSize({width:390,height:844})
    await p.waitForFunction(()=>document.querySelector('canvas').clientWidth<=390)
    assert.ok(await p.evaluate(()=>document.querySelector('#shell').scrollWidth<=innerWidth))
    await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    if(output)await p.screenshot({path:output+'/'+game+'-mobile.png'})
    await p.click('#btn-step')
    await p.waitForFunction(n=>Number(document.querySelector('#scrub').value)===n,turn+1)
    await p.click('#btn-prev')
    await p.waitForFunction(n=>Number(document.querySelector('#scrub').value)===n,turn)
    await p.goto(url+link)
    await p.waitForSelector('#arena:visible')
    await p.click('#btn-new')
    await p.selectOption('#limit','20')
    await p.selectOption('#rounds','2')
    await p.check('#evolve')
    await p.click('[data-pick-seat="A"]')
    await p.click('dialog[open] [data-mp="pick"][data-key="local"]')
    await p.fill('#nm-seed','19')
    assert.match(await p.innerText('#estimate'),/2 轮.*0 次模型/)
    await p.click('#btn-start-match')
    await p.waitForSelector('#new-modal[hidden]',{state:'attached'})
    await p.waitForFunction(()=>document.querySelector('#stage').textContent.includes('1 / 2'))
    await p.click('#btn-play')
    await p.waitForFunction(()=>document.querySelector('#mode').textContent.includes('暂停'))
    await p.click('#btn-play')
    await p.waitForFunction(()=>document.querySelector('#mode').textContent.includes('直播'))
    await p.click('#speed')
    await p.waitForFunction(()=>document.querySelector('#speed').textContent==='2×')
    await p.click('#speed')
    await p.waitForFunction(()=>document.querySelector('#speed').textContent==='4×')
    await p.waitForFunction(()=>document.querySelector('#stage').textContent.includes('2 / 2'),null,{timeout:16000})
    await p.waitForSelector('#outcome:visible',{timeout:20000})
    await p.click('#btn-cup')
    await p.waitForSelector('.fixture:nth-last-child(2) [data-start]')
    assert.equal(await p.locator('.fixture [data-start]').count(),2)
    assert.ok(!(await p.innerText('#thought-body')).includes('待比赛'))
    assert.equal((await (await p.request.get(url+'/api/games/'+game+'/calls?id=2')).json()).rows.length,0)
  })
}

test('selecting a model, revising its program and reading validation scores', async t=>{
  const p=await browser.newPage({storageState:session,viewport:{width:1280,height:800}})
  const errors=[]
  t.after(async()=>{
    if(output)await p.screenshot({path:output+'/strategy-validation.png'})
    await p.close()
    assert.deepEqual(errors,[])
  })
  p.on('pageerror',e=>errors.push(e.message))
  p.setDefaultTimeout(18000)
  await p.goto(url+'/games/hideseek')
  await p.waitForSelector('#arena:visible')
  await p.click('#btn-new')
  await p.selectOption('#limit','20')
  await p.check('#evolve')
  await p.click('[data-pick-seat="A"]')
  await p.click('dialog[open] [data-mp="pick"][data-key="openai|offline-1"]')
  assert.match(await p.innerText('#estimate'),/预计 2 次/)
  await p.click('#btn-start-match')
  await p.waitForFunction(()=>document.querySelector('#stage').textContent.includes('1 / 2'))
  if(await p.innerText('#speed')==='1×'){
    await p.click('#speed')
    await p.waitForFunction(()=>document.querySelector('#speed').textContent==='2×')
    await p.click('#speed')
  }
  await p.waitForFunction(()=>document.querySelector('#stage').textContent.includes('2 / 2') && !document.querySelector('#outcome').hidden)
  await p.click('#btn-cup')
  await p.click('.review summary')
  assert.match(await p.innerText('.review'),/采用新版/)
  const status=await (await p.request.get(url+'/api/games/hideseek/status')).json()
  assert.equal(status.matches[0].usage.count,2)
  assert.equal(status.matches[0].usage.tokens,100)
})
