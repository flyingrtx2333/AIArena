// A disposable owner account, no provider profiles and no model traffic.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { once } = require('node:events')

const root = path.resolve('.worktrees/wallstreet')
fs.mkdirSync(root, { recursive:true })
const tmp = fs.mkdtempSync(path.join(root,'arena-'))
const port = '19747'
const base = 'http://127.0.0.1:'+port
const env = {
  HOME:tmp, PATH:process.env.PATH, ORBIT_PORT:port, ORBIT_DB:path.join(tmp,'matches.db'),
  ORBIT_OWNER_FILE:path.join(tmp,'owner'), ORBIT_MODEL_PATH:path.join(tmp,'models'),
  ORBIT_PROFILES:path.join(tmp,'profiles'), ORBIT_PACK:'0', ORBIT_SHARE:'0'
}

async function run() {
  const server = spawn(process.env.PYTHON || '.venv/bin/python',['-u','server.py'],{env,stdio:['ignore','pipe','inherit']})
  let browser, page
  const shot = async name => page.screenshot({path:path.join(root,name+'.png'),fullPage:true})
  try {
    await Promise.race([once(server.stdout,'data'), once(server,'exit').then(()=>{throw Error('isolated server failed')})])
    browser = await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']})
    page = await browser.newPage({viewport:{width:1440,height:900}})
    page.setDefaultTimeout(12000)
    const errors = []
    page.on('pageerror',e=>errors.push(e.message))
    page.on('response',res=>{if(res.status()>=400 && res.url().includes('/games/wallstreet')) errors.push(res.status()+' '+res.url())})
    await page.goto(base)
    await require('./owner.cjs')(page,env.ORBIT_OWNER_FILE)
    await page.goto(base+'/games/wallstreet')
    const click = selector => page.locator(selector).click()
    await page.waitForSelector('#public')
    await page.waitForFunction(() => {
      const nodes = [...document.querySelectorAll('#traders canvas')]
      return nodes.length===6 && nodes.every(c=>c.getContext('2d').getImageData(0,0,c.width,c.height).data.some(n=>n))
    })
    assert.equal(await page.locator('#traders canvas').first().getAttribute('data-actor'),'deepseek')
    assert.match(await page.locator('#traders').innerText(),/蓝色大肥鱼/)
    const checkWidth = async (width,height) => {
      await page.setViewportSize({width,height})
      await page.waitForTimeout(160)
      const over = await page.evaluate(()=> Math.max(document.body.scrollWidth-innerWidth,...[...document.querySelectorAll('nav,#balance,#action,#quotes,#traders')].map(el=>el.scrollWidth-el.clientWidth)))
      assert.ok(over<=2,'width '+width+' overflows by '+over)
    }
    await shot('desktop')
    for (const w of [1024,900,851,850,390,320]) await checkWidth(w,844)
    await checkWidth(390,844)
    await shot('mobile')
    await click('#show-chart')
    await click('[data-chart=line]')
    await click('#show-chart')
    await click('#quotes [data-stock=TID]')
    await click('[data-side=bull]')
    await page.fill('#public','潮汐新单落地，今天我看涨！')
    await click('#who')
    await click('[data-recipient=B]')
    await page.fill('#dm','一起做空，先别告诉别人。')
    await click('#post')
    await page.waitForSelector('#qty')
    await click('[data-tab=news]')
    assert.match(await page.innerText('#feed'),/潮汐新单/)
    assert.doesNotMatch(await page.innerText('#feed'),/先别告诉别人/)
    await click('[data-tab=dm]')
    assert.match(await page.innerText('#feed'),/先别告诉别人/)
    await click('[data-tab=all]')
    await click('[data-direction="-1"]')
    await click('[data-pct="25"]')
    await shot('mobile-trade')
    await checkWidth(1366,768)
    assert.ok(await page.evaluate(()=>document.querySelector('#order').getBoundingClientRect().bottom<=innerHeight))
    await shot('trade')
    await click('#order')
    await page.waitForSelector('#public')
    assert.match(await page.innerText('#quotes'),/空 [0-9]+ 股/)
    await page.reload()
    await page.waitForSelector('#public')
    assert.match(await page.innerText('#balance'),/02/)
    await click('#post')
    await click('#quotes [data-stock=TID]')
    await click('#flatten')
    await click('#order')
    await page.waitForSelector('#public')
    assert.doesNotMatch(await page.innerText('#quotes'),/空 [0-9]+ 股/)
    for (let i=3;i<=12;i++) {
      await click('#post')
      await click('#hold')
    }
    await click('#reveal')
    assert.match(await page.innerText('#details'),/潮汐新单/)
    await shot('settlement')
    await click('#close')
    await click('#again')
    await page.waitForSelector('#public')
    await click('#btn-rooms')
    await page.waitForSelector('#room-go')
    assert.equal(await page.locator('[data-model]').count(),6)
    assert.equal(await page.locator('[data-room=reserve]').count(),0)
    await click('#room-panel [data-model=B]')
    await page.waitForSelector('#shared-model-picker:not([hidden])')
    assert.equal(await page.locator('#shared-model-picker .mp-seat-actions button').count(),0)
    await click('[data-mp=pick][data-key=local]')
    await page.waitForSelector('#shared-model-picker',{state:'hidden'})
    await shot('setup')
    await click('#room-go')
    await page.waitForSelector('#public')
    await click('#traders [data-seat=C]')
    await page.fill('#dm','收盘再聊')
    await click('#post')
    await page.waitForSelector('#qty')
    assert.match(await page.innerText('#feed'),/收盘再聊/)
    await click('[data-pct="25"]')
    await click('#order')
    await page.waitForSelector('#public')
    assert.match(await page.innerText('#balance'),/02/)
    await page.goto(base+'/games/mystery?play')
    await page.waitForSelector('#room-go')
    assert.equal(await page.locator('#room-panel [data-room=reserve]').count(),5)
    assert.deepEqual(errors,[])
    console.log('PASS · 12-day practice, portraits, private feed, close short, refresh, rematch, room · 320–1440px')
  } catch(e) {
    if (page) {
      await shot('failure').catch(()=>{})
      console.error(await page.locator('body').innerText({timeout:2000}).then(t=>t.slice(0,480)).catch(()=>''))
    }
    throw e
  } finally {
    await browser?.close()
    server.kill()
  }
}
run().catch(e=>{console.error(e.message); process.exitCode=1})
