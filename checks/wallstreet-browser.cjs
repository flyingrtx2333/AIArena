// A disposable owner account, no provider profiles and no model traffic.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { createInterface } = require('node:readline')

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

const fixture = `
import time
from pathlib import Path
from aiarena.main import main
from aiarena.rooms import service
from games.wallstreet import ai

service.MODELS.clear()
for name in ("deepseek", "claude", "gemini", "gpt-4o", "qwen", "grok"):
    service.MODELS["fixture|" + name] = name

orig_decide = ai.decide
def decide(state, seat, model, publish=None):
    if model == "local":
        return orig_decide(state, seat, model, publish)
    if not state["turn"]:
        deadline = time.monotonic() + 60
        while not (Path.home() / "release").exists() and time.monotonic() < deadline:
            time.sleep(.05)
    code = next(iter(state["stocks"]))
    move = dict(stock=code, side="bull", public="等公告") if state["phase"] == "news" else dict(stock=code, qty=0)
    return dict(action=move, model=model, failed="", seconds=.2, input_tokens=20, output_tokens=5)

ai.decide = decide
main()
`

async function run() {
  const server = spawn(process.env.PYTHON || '.venv/bin/python',['-u','-c',fixture],{env,stdio:['ignore','pipe','inherit']})
  let browser, page
  const errors = []
  const shot = async name => page.screenshot({path:path.join(root,name+'.png'),fullPage:true})
  try {
    const lines = createInterface({input:server.stdout})
    for await (const line of lines) {
      if (line.trim()===base) break
    }
    if (server.exitCode!==null) throw Error('isolated server failed')
    browser = await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']})
    page = await browser.newPage({viewport:{width:1440,height:900}})
    page.setDefaultTimeout(12000)
    page.on('pageerror',e=>errors.push(e.message))
    page.on('response',res=>{if(res.status()>=400 && res.url().includes('/games/wallstreet')) errors.push(res.status()+' '+res.url())})
    await page.goto(base)
    await require('./owner.cjs')(page,env.ORBIT_OWNER_FILE)
    const retired = await page.request.post(base+'/api/games/wallstreet/practice',{headers:{Origin:base},data:{action:'new'}})
    assert.equal(retired.status(),403)
    const click = selector => page.locator(selector).click()
    const checkWidth = async (width,height) => {
      await page.setViewportSize({width,height})
      await page.waitForTimeout(160)
      const over = await page.evaluate(()=> Math.max(document.body.scrollWidth-innerWidth,...[...document.querySelectorAll('nav,#balance,#action,#quotes,#traders')].map(el=>el.scrollWidth-el.clientWidth)))
      assert.ok(over<=2,'width '+width+' overflows by '+over)
      const globe = await page.locator('#arena-locale svg').boundingBox()
      assert.equal(globe.width,18)
      assert.equal(globe.height,18)
      assert.ok(await page.evaluate(()=>document.querySelector('nav').getBoundingClientRect().right<=innerWidth))
    }

    // 1. Default AI-vs-AI arena mode
    await page.goto(base+'/games/wallstreet')
    await page.waitForSelector('#transport #btn-step')
    assert.equal(await page.locator('.open-paper').count(), 0)
    assert.ok(await page.locator('#btn-godview').isVisible())
    assert.equal(await page.locator('#btn-godview').getAttribute('aria-pressed'), 'true')
    assert.equal(await page.locator('#traders .insider-flag').count(), 2)
    assert.match(await page.locator('#tip').innerText(), /今日真公告/)
    assert.ok(await page.locator('#wire [data-tab=dm]').isVisible())
    assert.ok(await page.locator('#btn-rooms').isVisible())
    assert.ok(await page.locator('#btn-exit-room').isHidden())
    assert.equal(await page.locator('#traders [data-seat]').count(), 6)
    assert.equal(await page.locator('#quotes [data-stock]').count(), 4)
    assert.deepEqual(await page.locator('nav .tool:not([hidden])').allTextContents().then(a=>a.map(x=>x.trim())),
      ['规则','历史','用量','模型','上帝视角','真人 VS AI','新建对局'])
    await checkWidth(1440,900)
    await shot('arena-desktop')
    // Toggle God View off and confirm insider badges & tip hide cleanly
    await click('#btn-godview')
    assert.equal(await page.locator('#traders .insider-flag').count(), 0)
    assert.ok(await page.locator('#tip').isHidden())
    assert.ok(await page.locator('#wire [data-tab=dm]').isHidden())
    await click('#btn-godview')
    assert.equal(await page.locator('#traders .insider-flag').count(), 2)
    // Create a new 8-AI, 5-stock local match
    await click('#btn-new')
    await page.waitForSelector('#new-modal:not([hidden])')
    await click('[data-count="8"]')
    await click('[data-stocks="5"]')
    await click('[data-preset="local"]')
    await shot('arena-new-modal')
    await click('#btn-start-match')
    await page.waitForFunction(() => document.querySelectorAll('#traders [data-seat]').length === 8)
    assert.equal(await page.locator('#quotes [data-stock]').count(), 5)
    // Regression check: auto-play MUST advance viewTurn on its own without schedulePoll cancelling playTimer
    await page.waitForFunction(() => Number(document.querySelector('#scrub').value) >= 1, null, { timeout: 8000 })
    await page.waitForFunction(() => Number(document.querySelector('#scrub').max) >= 9)
    if (await page.locator('#btn-play.is-playing').count()) {
      await click('#btn-play')
      await page.waitForFunction(() => !document.querySelector('#btn-play.is-playing'))
    }
    await click('#btn-live')
    await page.waitForSelector('.close-card')
    assert.match(await page.locator('.close-card').first().innerText(), /买卖撮合/)
    assert.match(await page.locator('.close-card').first().innerText(), /交易所公告/)
    await shot('arena-close-card')
    await click('#btn-first')
    await page.waitForFunction(() => document.querySelector('#scrub').value === '0')
    assert.equal(await page.locator('#tape .msg:not(.dm)').count(), 0)
    await click('#btn-step')
    await page.waitForFunction(() => document.querySelector('#scrub').value === '1')
    assert.equal(await page.locator('#tape .msg:not(.dm)').count(), 1)
    await click('#btn-step')
    await page.waitForFunction(() => document.querySelector('#scrub').value === '2')
    assert.equal(await page.locator('#tape .msg:not(.dm)').count(), 2)
    await shot('arena-8ai')
    await click('#btn-prev')
    await page.waitForFunction(() => document.querySelector('#scrub').value === '1')
    await click('#btn-live')
    await page.waitForFunction(() => document.querySelector('#scrub').value === document.querySelector('#scrub').max)
    for (const w of [1024,900,851,850,761,760,390,361,320]) await checkWidth(w,844)
    await checkWidth(390,844)
    await shot('arena-mobile')
    await page.setViewportSize({width:1440,height:900})

    // 2. Enter Human vs AI room mode via top bar button, then bounce back once
    await click('#btn-rooms')
    await page.waitForSelector('#room-go')
    assert.ok(await page.locator('#btn-exit-room').isVisible())
    await click('#btn-exit-room')
    await page.waitForSelector('#transport #btn-step')

    // 3. Complete full Human vs AI room flow (7 seats: host A + 6 AI models)
    await click('#btn-rooms')
    await page.waitForSelector('#room-go')
    await click('#room-panel [data-size="7"]')
    await page.waitForFunction(() => document.querySelectorAll('[data-model]').length === 6)
    assert.ok(await page.isDisabled('#room-go'))
    assert.equal(await page.locator('[data-room=reserve],#restart,#btn-rooms:visible').count(),0)
    await shot('setup')
    const models = ['deepseek','claude','gemini','gpt-4o','qwen','grok']
    for (const [i,model] of models.entries()) {
      await click('#btn-new')
      await page.waitForSelector('#shared-model-picker[open]')
      assert.equal(await page.locator('#shared-model-picker .mp-seat-actions button,[data-mp=pick][data-key=local]').count(),0)
      await click('[data-mp=pick][data-key="fixture|'+model+'"]')
      if (i < 5) await page.waitForFunction(n=>document.querySelector('#cost').textContent.includes(n+' / 6'),i+1)
    }
    await click('[data-room=privacy]')
    await click('[data-decision=allow]')
    await click('#room-go')
    await page.waitForSelector('#public')
    await page.waitForFunction(() => {
      const nodes = [...document.querySelectorAll('#traders canvas')]
      return nodes.length===6 && nodes.every(c=>c.getContext('2d').getImageData(0,0,c.width,c.height).data.some(n=>n))
    })
    assert.equal(await page.locator('#traders canvas').first().getAttribute('data-actor'),'deepseek')
    assert.match(await page.locator('#traders').innerText(),/蓝色大肥鱼/)
    assert.equal(await page.locator('#quotes [data-stock]').count(), 4)
    assert.equal(await page.locator('#quotes .sector-tag').count(), 4)
    assert.ok(await page.locator('#foot #btn-camera').isVisible())
    assert.ok(await page.locator('#foot #btn-sound').isVisible())
    assert.ok(await page.locator('#transport').isHidden())
    await checkWidth(1440,900)
    await shot('desktop')
    await click('#arena-locale')
    await page.waitForSelector('#arena-languages')
    await page.keyboard.press('Escape')
    await click('#rules')
    assert.match(await page.innerText('#details'),/同步|撮合/)
    await click('#close')
    await click('#btn-usage')
    await page.waitForSelector('#shared-usage-modal .um-empty')
    await click('[data-um=close]')
    await click('#btn-matches')
    await page.waitForSelector('#sheet[open] .record')
    await click('#close')
    for (const w of [1024,900,851,850,761,760,390,361,320]) await checkWidth(w,844)
    await checkWidth(390,844)
    await shot('mobile')
    await click('#btn-new')
    await click('[data-cancel]')
    await click('#show-chart')
    await click('[data-chart=line]')
    await click('#show-chart')
    const secondStock = await page.locator('#quotes [data-stock]').nth(1).getAttribute('data-stock')
    await click('#quotes [data-stock="'+secondStock+'"]')
    assert.equal(await page.locator('.stock-pills [data-stock="'+secondStock+'"]').getAttribute('aria-pressed'), 'true')
    await click('[data-side=bull]')
    await page.fill('#public','新单落地，今天我看涨！')
    await click('#who')
    await click('[data-recipient=B]')
    assert.ok(await page.locator('#traders [data-seat=B].dm-target').count() === 1)
    await page.fill('#dm','一起做空，先别告诉别人。')
    await click('#post')
    await page.waitForSelector('#broadcast[data-kind=thinking] .pensive')
    assert.equal(await page.locator('#traders .is-thinking').count(), 1)
    await page.waitForTimeout(310)
    await shot('thinking')
    fs.writeFileSync(path.join(tmp,'release'),'')
    await page.waitForSelector('#qty')
    await page.waitForSelector('#broadcast .bubble')
    await page.waitForTimeout(350)
    await shot('bubble-mobile')
    assert.equal(await page.locator('#traders .on-air').count(),1)
    assert.equal(await page.locator('#traders .is-thinking').count(),0)
    assert.ok(await page.locator('#traders .stance').count() > 0)
    await click('#shot-skip')
    assert.ok(await page.locator('#broadcast').isHidden())
    await click('[data-tab=news]')
    assert.match(await page.innerText('#feed'),/新单落地/)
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
    await page.locator('[data-recite]').first().click()
    await page.waitForSelector('#broadcast canvas')
    await page.waitForTimeout(350)
    await shot('closeup')
    await click('#btn-camera')
    assert.ok(await page.locator('#broadcast').isHidden())
    await click('#order')
    await page.waitForSelector('#public')
    await page.waitForSelector('#fill-flash')
    assert.match(await page.innerText('#fill-flash'),/卖出/)
    await page.waitForTimeout(320)
    await shot('filled')
    assert.match(await page.innerText('#quotes'),/空 [0-9]+ 股/)
    await page.reload()
    await page.waitForSelector('#public')
    assert.ok(await page.locator('#fill-flash').isHidden())
    assert.match(await page.innerText('#round-pill'),/D02/)
    // Helper to finish the current day or advance until the human's next prompt/end
    const finishRoomGame = async () => {
      for (let step = 0; step < 120; step++) {
        if (await page.locator('#reveal').isVisible().catch(() => false)) return
        if (await page.locator('#post').isVisible().catch(() => false)) {
          await page.locator('#post').click({ timeout: 2000 }).catch(() => {})
          await page.waitForTimeout(120)
        } else if (await page.locator('#hold').isVisible().catch(() => false)) {
          await page.locator('#hold').click({ timeout: 2000 }).catch(() => {})
          await page.waitForTimeout(120)
        } else {
          await page.waitForTimeout(120)
        }
      }
      await page.waitForSelector('#reveal')
    }
    await page.waitForSelector('#post')
    await click('#post')
    await page.waitForSelector('#qty')
    await click('#quotes [data-stock="'+secondStock+'"]')
    await click('#flatten')
    await click('#order')
    await page.waitForSelector('#public,#hold,#reveal')
    await finishRoomGame()
    await click('#reveal')
    assert.match(await page.innerText('#details'),/新单落地/)
    await shot('settlement')
    await click('#close')
    await click('#again')
    await page.waitForSelector('#public')
    await click('#btn-matches')
    await page.locator('.record').filter({hasText:'模型房'}).first().click()
    await page.waitForSelector('#records-back')
    assert.match(await page.innerText('#title'),/收盘复盘/)
    await page.locator('#details summary').last().click()
    assert.match(await page.innerText('#details'),/新单落地/)
    await click('#records-back')
    await click('#close')
    await page.waitForSelector('#public')
    await page.locator('#traders [data-seat=C]').click()
    await page.fill('#dm','收盘再聊')
    await click('#post')
    await page.waitForSelector('#qty')
    assert.match(await page.innerText('#feed'),/收盘再聊/)
    await click('[data-pct="25"]')
    await click('#order')
    await page.waitForSelector('#balance')
    await page.waitForFunction(() => document.querySelector('#round-pill').textContent.includes('D02'))
    await click('#btn-usage')
    await click('[data-um=refresh]')
    await page.waitForSelector('#shared-usage-modal .um-charts')
    await click('[data-um=close]')
    await click('#btn-new')
    await click('[data-cancel]')
    await page.emulateMedia({reducedMotion:'reduce'})
    await finishRoomGame()
    await page.waitForSelector('#reveal')
    assert.ok(await page.locator('#broadcast').isHidden())
    await click('#btn-matches')
    await page.locator('.record').filter({hasText:'模型房'}).first().click()
    await page.waitForSelector('#records-usage')
    await page.locator('#details summary').last().click()
    assert.match(await page.innerText('#details'),/收盘再聊/)
    await click('#records-usage')
    await page.waitForSelector('#shared-usage-modal .um-charts')
    await click('[data-um=close]')
    assert.deepEqual(errors,[])
    console.log('PASS · AI-vs-AI default (4-8 seats, 3-5 stocks, step/scrub) + Human-vs-AI room flow · 320–1440px')
  } catch(e) {
    if (page) {
      await shot('failure').catch(()=>{})
      console.error('ERRORS:', errors)
      console.error('STATUS:', await page.evaluate(() => fetch('/api/games/wallstreet/status').then(r=>r.json()).then(d=>({id:d.id,running:d.running,busy:d.busy,error:d.error,latest:d.matches?.[0]?.latest}))).catch(x=>String(x)))
      console.error('SCRUB:', await page.evaluate(() => ({max:document.querySelector('#scrub')?.max,val:document.querySelector('#scrub')?.value})).catch(()=>null))
      console.error(await page.locator('#setup-error,#toast').allInnerTexts().catch(()=>[]))
      console.error(await page.locator('body').innerText({timeout:2000}).then(t=>t.slice(0,480)).catch(()=>''))
    }
    throw e
  } finally {
    await browser?.close()
    server.kill()
  }
}
run().catch(e=>{console.error(e.message); process.exitCode=1})
