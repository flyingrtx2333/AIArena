// Real browser coverage for the three local scripts, invitation boundary and AI archive.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'mystery-test-'))
const env = Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('ORBIT_')))
Object.assign(env, {
  ORBIT_PORT: '19687', ORBIT_SHARE:'0', ORBIT_OWNER_FILE:path.join(tmp,'owner'),
  ORBIT_DB:path.join(tmp,'arena.db'), ORBIT_PROFILES:path.join(tmp,'profiles'), ORBIT_MODEL_PATH:path.join(tmp,'empty'),
  ORBIT_PACK:process.argv.includes('--pack') ? '1':'0',
})
const base = 'http://127.0.0.1:'+env.ORBIT_PORT, url=base+'/games/mystery'
const proof = 'evidence/mystery/'
fs.mkdirSync(proof,{recursive:true})
const shot = (p,name)=>p.screenshot({path:proof+name+'.jpg',quality:92})
const post = (p,path,data)=>p.request.post(base+path,{data,headers:{Origin:base}})
async function response(p, action, path = '/api/rooms') {
  const result = await post(p,path,action)
  assert.equal(result.status(),200)
  return result.json()
}
async function move(page, room=false) {
  await page.waitForSelector('#decision:not([inert])')
  const people = page.locator('#suspects button[aria-pressed]')
  if (await people.count()) await people.first().click()
  else if (await page.isVisible('#decision .choices label:first-child')) await page.locator('#decision .choices label').first().click()
  if (await page.isVisible('#words')) await page.fill('#words','我来核对时间。')
  const sent = page.waitForResponse(r=>r.url().endsWith(room?'/api/rooms':'/practice') &&
    r.request().postDataJSON()?.action === (room?'act':'move'))
  await page.click('#commit')
  const res = await sent
  assert(res.ok(),await res.text())
  return res.json()
}
async function run() {
  const server = spawn(process.env.PYTHON || 'python3',['-u','server.py'],{env,stdio:['ignore','pipe','inherit']})
  let browser
  const errors = []
  try {
    await new Promise((resolve,reject)=>{
      server.stdout.on('data',s=>{ if(s.toString().includes(base)) resolve() })
      server.on('exit',()=>reject(Error('Server stopped')))
      server.on('error',reject)
    })
    browser=await chromium.launch({channel:'chrome'})
    const host=await browser.newPage({viewport:{width:1440,height:900}})
    const guest=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true})
    for (const p of [host,guest]) {
      p.setDefaultTimeout(16000)
      p.on('pageerror',e=>errors.push(e.message))
    }
    await host.goto(base)
    await require('./owner.cjs')(host,env.ORBIT_OWNER_FILE)
    await host.click('#game-categories [value=deduction]')
    await host.locator('#all-games [data-game=mystery] img').evaluate(img=>img.decode())
    await host.click('#all-games [data-game=mystery]')
    await host.waitForSelector('#solo')
    await host.waitForTimeout(850)
    await shot(host,'host-library')
    assert.equal(await host.locator('#council-table,#table-seats').count(),0)
    await host.keyboard.press('ArrowRight')
    await host.waitForSelector('#landscape[data-scene=rail] .rail')
    assert.equal(await host.textContent('#jacket h2'),'零点卧铺')
    await host.click('#prev-book')
    await host.waitForSelector('#landscape[data-scene=fog]')
    await host.waitForFunction(()=>document.getAnimations().some(a=>a.animationName==='sweep'))
    await guest.goto(base+'/rooms')
    await guest.locator('#room-games [data-game=mystery] img').evaluate(img=>img.decode())
    await guest.goto(url)
    await guest.waitForSelector('#solo')
    assert(!await guest.isVisible('#btn-new'))
    assert.equal((await post(guest,'/api/games/mystery/control',{action:'new'})).status(),403)
    await guest.waitForTimeout(650)
    await shot(guest,'guest-library')
    await guest.emulateMedia({reducedMotion:'reduce'})
    for (const script of ['fog','rail','snow']) {
      if (script==='rail') await guest.goto(url+'?script=rail')
      await guest.click('#books [data-book='+script+']')
      await guest.click('#rules')
      assert.match(await guest.textContent('#sheet-body'),/举例/)
      await guest.click('#close')
      await guest.click('#solo')
      await guest.waitForSelector('#commit')
      assert(await guest.isVisible('#rules span'))
      assert.equal(await guest.locator('.locations small').count(),3)
      assert.equal(await guest.locator('.traits span').count(),12)
      await guest.click('#dossier')
      await guest.waitForSelector('#sheet h3')
      await guest.click('#close')
      let view
      for (let turn=0;turn<18;turn++) {
        if (await guest.isVisible('#investigation[data-phase=challenge]')) {
          await guest.locator('#suspects button[aria-pressed]').first().click()
          assert(await guest.inputValue('#words'))
          await guest.fill('#words','我想问你，为什么你的证词和我的记录不一样？你刚才有仔细看过那份证物吗？')
          for(const [width,height] of [[320,568],[375,667],[760,380],[768,900],[1280,720],[390,844]]) {
            await guest.setViewportSize({width,height})
            await guest.waitForTimeout(120)
            const layout=await guest.evaluate(()=>{
              const bottom = sel=>document.querySelector(sel).getBoundingClientRect().bottom
              return [document.body.scrollWidth-innerWidth,bottom('#commit')-innerHeight,
                bottom('[data-seat=D]')-bottom('#case-stage'),
                bottom('#words')-bottom('#case-stage')]
            })
            assert(layout.every(n=>n<=2), width+' overflow '+layout)
          }
          await guest.waitForSelector('#thread path')
          await guest.fill('#words','我要核对证词。')
          await guest.click('[data-pane=proof]')
          await guest.waitForSelector('#feed-list .exhibit')
          await guest.locator('[data-trait=group]').first().click()
          assert.equal((await guest.innerText('#compare output')).split('·').length,4)
          await guest.locator('[data-trait=mark]').first().click()
          assert.equal((await guest.innerText('#compare output')).split('·').length,2)
          await guest.click('#fold')
          assert.equal(await guest.inputValue('#words'),'我要核对证词。')
          assert.equal(await guest.locator('#suspects button[aria-pressed=true]').count(),1)
          await shot(guest,'guest-confrontation')
        }
        if (await guest.isVisible('#investigation[data-phase=reply]')) {
          assert.equal(await guest.innerText('#commit'),'回应')
          assert(await guest.inputValue('#words'))
        }
        const data=await move(guest)
        view=data.frames.at(-1)
        assert.equal(view.script,script)
        assert(!view.private && !view.cards && !view.copies && !view.culprit)
        if (view.result) break
        assert(!view.roles && !view.solution && !view.responses)
        if (turn===0) {
          await guest.reload()
          await guest.waitForSelector('#words')
          assert.equal(await guest.textContent('#core-phase'),view.label)
        }
        await guest.waitForSelector('#decision:not([inert])')
      }
      assert(view.result && view.solution && view.ballots.length)
      await guest.waitForSelector('#solution')
      await guest.click('[data-pane=vote]')
      assert.equal(await guest.locator('.count').count(),6*view.ballots.length)
      await guest.click('#btn-library')
      console.log(script,view.turn,view.result)
    }
    await guest.click('#watch')
    await guest.waitForSelector('footer')
    await guest.click('#btn-speed')
    await guest.click('[data-rate="8"]')
    await guest.waitForSelector('#solution',{timeout:25000})
    await host.click('#books [data-book=snow]')
    await host.click('#friends')
    await host.waitForSelector('[data-side=B]')
    await host.waitForFunction(()=>document.querySelector('.book-choice select').value==='snow')
    await host.click('[data-room=rename]')
    await host.press('#rename-seat input','Escape')
    assert.equal(await host.inputValue('.book-choice select'),'snow')
    const id=new URL(host.url()).searchParams.get('room')
    assert(id)
    await host.click('[data-side=B] [data-room=reserve]')
    await host.waitForSelector('[data-side=B] [data-room=copy]')
    const info=await response(host,{action:'read',id})
    await guest.goto(url+'?room='+id+'#invite='+info.invites.B)
    await guest.fill('#take-seat input','向晚')
    await guest.click('#room-go')
    await guest.click('[data-room=ready]')
    await host.waitForSelector('[data-room=start]:enabled')
    await shot(host,'room')
    await host.selectOption('.book-choice select','rail')
    await host.waitForSelector('[data-room=start]:disabled')
    await guest.waitForFunction(()=>document.querySelector('.book-choice select').value==='rail')
    await guest.click('[data-room=ready]')
    await host.click('[data-room=start]:enabled')
    await host.waitForSelector('#commit')
    const a=await response(host,{action:'read',id}), b=await response(guest,{action:'read',id})
    assert.equal(a.me,'A')
    assert.equal(b.me,'B')
    assert.equal(a.state.script,'rail')
    assert(!JSON.stringify(a).includes(b.state.mine.secret))
    assert(!JSON.stringify(b).includes(a.state.mine.secret))
    await move(host,true)
    await host.reload()
    await host.waitForSelector('.waiting')
    assert.equal((await response(guest,{action:'read',id,seen:b.stamp})).unchanged,true)
    await move(guest,true)
    for (let t=0;t<36;t++) {
      const page = await Promise.race([host,guest].map(async p=>{
        await p.waitForSelector('#decision:not([inert]),#solution',{timeout:35000})
        return p
      }))
      if (await page.isVisible('#solution')) break
      await move(page,true)
    }
    await host.waitForSelector('#solution')
    await guest.waitForSelector('#solution')
    await shot(host,'room-result')
    await host.click('#room-reset')
    await host.waitForSelector('#room-go')
    await host.click('#room-exit')
    await host.click('#books [data-book=rail]')
    await host.click('#btn-new')
    await host.fill('#seed','441')
    await host.click('[data-pick=B]')
    await host.waitForSelector('#shared-model-picker:visible')
    await host.click('[data-mp=pick][data-key=local]')
    await host.click('#btn-start-match')
    await host.waitForSelector('footer')
    await host.click('#btn-speed')
    await host.click('[data-rate="4"]')
    await host.waitForSelector('#solution',{timeout:25000})
    const status=await (await host.request.get(base+'/api/games/mystery/status')).json()
    const match=status.matches.find(m=>m.id===status.id)
    assert(match.result && match.config.script==='rail')
    const earlier=await (await guest.request.get(base+'/api/games/mystery/frame?id='+match.id+'&turn=14')).json()
    assert(!earlier.state.private && !earlier.state.mine && !earlier.state.solution && !earlier.state.cards)
    const calls=await (await guest.request.get(base+'/api/games/mystery/calls?id='+match.id)).json()
    assert(calls.rows.length && !calls.rows.some(r=>'response' in r || 'thought' in r))
    await host.click('#btn-matches')
    await host.waitForSelector('.mh-match [data-replay]')
    await shot(host,'history')
    await guest.goto(base+'/history?game=mystery')
    await guest.click('a.record[href*="mystery?match="]')
    await guest.waitForSelector('footer')
    assert.equal(await guest.inputValue('#scrub'),'0')
    await guest.click('#btn-step')
    await guest.waitForFunction(()=>document.querySelector('#scrub').value==='1')
    await guest.click('#btn-live')
    await guest.waitForSelector('#solution')
    const hub=await (await guest.request.get(base+'/api/hub/summary')).json()
    assert(hub.recent.some(r=>r.game==='mystery' && r.id===match.id))
    assert.equal(hub.leaderboard.find(r=>r.model_key==='local').matches_breakdown.mystery,6)
    assert.deepEqual(errors,[])
    console.log('Mystery browser PASS', {packed:env.ORBIT_PACK,turns:match.latest})
  } catch(e) {
    console.log(errors)
    for (const [i,ctx] of (browser?.contexts() || []).entries()) {
      if (ctx.pages().length) await shot(ctx.pages()[0],'failure-'+i)
    }
    throw e
  } finally {
    await browser?.close()
    server.kill()
    fs.rmSync(tmp,{recursive:true,force:true})
  }
}
run().catch(e=>{console.error(e); process.exitCode=1})
