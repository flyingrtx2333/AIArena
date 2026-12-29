// Run against local modules without a game server or provider credentials.
const assert = require('node:assert/strict')
const path = require('node:path')
const { test } = require('node:test')
const { chromium } = require('playwright')

async function localPage(t, origin = 'http://localhost/') {
  const browser = await chromium.launch({channel:'chrome'})
  t.after(() => browser.close())
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.pathname === '/') return route.fulfill({contentType:'text/html',body:'<body></body>'})
    if (!/^\/(shared\/[\w-]+\.(js|json|css)|games\/junqi\/room-usage\.js|games\/starorbit\/(reports|director)\.js|logos\.js)$/.test(url.pathname)) return route.abort()
    return route.fulfill({path:path.join(__dirname,'../public',url.pathname)})
  })
  await page.goto(origin)
  return {page,errors}
}

test('private room usage keeps tokens and latency, only owners get concrete models and rates', async t => {
  const {page,errors} = await localPage(t)
  await page.setViewportSize({width:390,height:844})
  await page.addStyleTag({url:'/shared/arena.css'})
  let owner = false
  await page.route('**/api/rooms', route => route.fulfill({json:{
    details:owner,
    calls:[{seat:'B',seq:1,turn:1,phase:'行军',seconds:1.35,input:501,output:26,cached:150,
      ...(owner ? {platform:'gemini',model:'models/gemini-3.5-flash-lite'} : {model:'gemini'})}],
  }}))
  await page.evaluate(async () => {
    const {createUsageModal} = await import('/shared/usage-modal.js')
    const {roomUsageData} = await import('/games/junqi/room-usage.js')
    const modal = createUsageModal({game:'junqi'})
    window.showUsage = async () => modal.open(await roomUsageData({match:'test'},{B:{name:'Gemini'}}))
    await window.showUsage()
  })
  const modal = page.locator('#shared-usage-modal')
  assert.equal(await modal.locator('.um-metrics > div:visible').count(),4)
  for (const key of ['details','tab-calls','row-0']) {
    await modal.locator('[data-um="'+key+'"]').click()
    assert.doesNotMatch(await modal.innerHTML(),/Google AI Studio|gemini-3|模型单价|费用|平台实扣|可计价|um-provider/)
  }
  assert.match(await modal.locator('.um-expanded').innerText(),/Gemini.*501.*26.*1.35s/)
  await modal.locator('[data-um=close]').click()
  owner = true
  await page.evaluate(() => window.showUsage())
  assert.match(await modal.innerHTML(),/Google AI Studio/)
  assert.match(await modal.innerHTML(),/gemini-3.5-flash-lite/)
  assert.equal(await modal.locator('[data-um=rates]').count(),1)
  assert.deepEqual(errors,[])
})

test('usage colors, missing values, price navigation and historical failures', async t => {
  const {page,errors} = await localPage(t)
  await page.evaluate(async () => {
    const {createUsageModal} = await import('/shared/usage-modal.js')
    const modal = createUsageModal({game:'tetris',seatColors:{B:'#123456'}})
    const calls = [0,20,null].map((input_tokens,i) => ({
      seq:i+1, turn:1, seat:i===1?'B':'A', model:'openai|gpt-4o',
      input_tokens, output_tokens:5, seconds:1, failed:i===2?'timeout':null,
    }))
    const match = {id:1,latest:1,names:{},usage:{count:3,failed:1,input:20,output:15}}
    modal.open({match,matches:[match],calls,models:{},diagnostics:true})
  })
  const click = key => page.locator(`[data-um="${key}"]`).click()
  const colors = () => page.locator('.um-meter i').evaluateAll(nodes => nodes.map(n => n.style.background))
  const inputs = () => page.locator('.um-item .um-extra:nth-child(4)').allTextContents()
  const [a,b] = await colors()
  assert.equal(b,'rgb(18, 52, 86)')
  assert.ok(a && a !== b)
  await click('tab-calls')
  assert.deepEqual(await colors(),[a,b,a])
  await click('sort-input')
  assert.deepEqual(await colors(),[b,a,a])
  await click('sort-input')
  assert.deepEqual(await inputs(),['0','20','—'])
  await click('row-2')
  assert.match(await page.locator('.um-expanded').innerText(),/输入 — · 输出 5/)
  await click('rates')
  await click('sort-name')
  assert.equal(await page.locator('.um-prices tbody tr').count(),1)
  await click('rates')
  assert.deepEqual(await inputs(),['0','20','—'])
  await click('tab-errors')
  assert.deepEqual(await colors(),[a])
  await click('scope-all')
  await click('row-0')
  assert.doesNotMatch(await page.locator('.um-expanded').innerText(),/undefined|Invalid Date/)
  await click('scope-current')
  assert.deepEqual(await colors(),[a,b])
  assert.deepEqual(errors,[])
})

test('copy a single exchange as JSON, including on an HTTP origin', async t => {
  const {page,errors} = await localPage(t,'http://arena.test/')
  await page.addStyleTag({url:'/shared/arena.css'})
  const request = {model:'example',messages:[{role:'user',content:'多行\n<em>原文</em>'}],max_tokens:8192}
  const response = {choices:[{message:{content:'答复',reasoning_content:'思考内容'}}],usage:{total_tokens:43}}
  await page.evaluate(async ({request,response}) => {
    const {createUsageModal} = await import('/shared/usage-modal.js')
    const modal = createUsageModal({game:'junqi'})
    modal.open({
      match:{id:1,names:{C:'北军'}}, matches:[], currentOnly:true, models:{},
      calls:[1,2].map(seq => ({seq,turn:seq,seat:'C',model:'openai|example',seconds:2,input_tokens:40,output_tokens:3})),
      loadDetail:async seq => ({request,response:seq === 2 ? response : null}),
    })
    // Exercise the real browser copy command without changing the system clipboard.
    document.addEventListener('copy',event => {
      window.copied = getSelection().toString()
      event.preventDefault()
    })
  },{request,response})
  assert.equal(await page.evaluate(() => window.isSecureContext),false)
  await page.locator('[data-um=tab-calls]').click()
  await page.locator('[data-um=row-0]').click()
  const panel = page.locator('.um-exchange')
  const all = panel.locator('.um-copy-all')
  const copied = () => page.evaluate(() => window.copied)
  await all.click()
  assert.equal(await all.innerText(),'已复制')
  assert.deepEqual(JSON.parse(await copied()),{request,response})
  assert.equal(await panel.locator('pre').textContent(),await copied())
  assert.equal(await page.evaluate(() => getSelection().toString()),'')
  await page.setViewportSize({width:375,height:812})
  assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  await page.evaluate(() => Object.defineProperty(navigator,'clipboard',{
    configurable:true,value:{writeText:async () => { throw Error('denied') }},
  }))
  await panel.getByText('回复',{exact:true}).click()
  await panel.locator('.um-copy').click()
  assert.equal(await copied(),'答复')
  await page.evaluate(() => { document.execCommand = () => false })
  await all.click()
  assert.equal(await all.innerText(),'请手动复制')
  assert.deepEqual(JSON.parse(await page.evaluate(() => getSelection().toString())),{request,response})
  await page.locator('[data-um=row-1]').click()
  await page.evaluate(() => { navigator.clipboard.writeText = async value => { window.copied = value } })
  await all.click()
  assert.deepEqual(JSON.parse(await copied()),{request,response:null})
  assert.deepEqual(errors,[])
})

test('token units carry cleanly at boundaries and leave quoted prices precise', () => {
  const {formatTokens} = require('../public/shared/token-format.js')
  const {unitPrice} = require('../public/shared/pricing.js')
  for (const [n, expected] of [
    [null,'—'], [0,'0'], [856,'856'], [999,'999'], [1000,'1K'], [1005,'1.01K'],
    [12_680,'12.68K'], [986_320,'986.32K'], [999_994,'999.99K'], [999_995,'1M'],
    [1_100_000,'1.1M'], [19_864_830,'19.86M'], [999_994_999,'999.99M'],
    [999_995_000,'1B'], [1_256_000_000,'1.26B'],
  ]) assert.equal(formatTokens(n),expected)
  assert.equal(unitPrice(2.5,'¥'),'¥2.50')
  assert.equal(unitPrice(.000035,'$'),'$0.000035')
})

test('compact model totals reveal exact counts without opening rows, calls stay exact', async t => {
  const {page,errors} = await localPage(t)
  await page.setViewportSize({width:390,height:844})
  await page.addStyleTag({url:'/shared/arena.css'})
  await page.evaluate(async () => {
    const {createUsageModal} = await import('/shared/usage-modal.js')
    const modal = createUsageModal({game:'tetris'})
    const calls = [{seq:1, turn:1, seat:'A', model:'openai|gpt-4o', seconds:1,
      input_tokens:19_852_150, output_tokens:12_680, cached_tokens:986_320}]
    modal.open({match:{id:1,latest:1,names:{}},matches:[],calls,models:{},diagnostics:true})
  })
  const total = page.locator('.um-metrics [data-token-exact]')
  assert.equal(await total.innerText(),'19.86M')
  assert.equal(await total.getAttribute('title'),'19,864,830 Token')
  await total.click()
  const exact = page.locator('[role=status][popover]')
  assert.equal(await exact.innerText(),'19,864,830 Token')
  await page.setViewportSize({width:1280,height:860})
  await page.locator('.um-item .um-usage data').click()
  assert.equal(await exact.innerText(),'19,864,830 Token')
  assert.equal(await page.locator('.um-cache data').innerText(),'986.32K')
  await total.press('Enter')
  assert.equal(await exact.innerText(),'19,864,830 Token')
  await page.click('[data-um=tab-calls]')
  assert.equal(await page.locator('.um-item .um-usage').innerText(),'19,864,830')
  assert.equal(await page.locator('.um-item [data-token-exact]').count(),0)
  await page.click('[data-um=rates]')
  assert.match(await page.locator('.um-section-title').innerText(),/1M Token/)
  assert.deepEqual(errors,[])
})

test('cup filters use billed routes, support model search and multiselect, and survive tab changes', async t => {
  const {page,errors} = await localPage(t)
  page.setDefaultTimeout(4500)
  await page.addStyleTag({url:'/shared/arena.css'})
  await page.evaluate(async () => {
    const {createUsageModal} = await import('/shared/usage-modal.js')
    const calls = ['flyingrtx|workbuddy_4080:kimi-k3.2-flash','flyingrtx|workbuddy_4080:hy4.1-flash',
      'flyingrtx|dashscope:kimi-k3.2-flash','openai|gpt-4o','openai|gpt-4o'].map((model,i) => ({
      model,seq:i+1,seat:String(i+1),turn:1,seconds:i+1,input_tokens:(i+1)*100,output_tokens:5,
      failed:i===1?'TimeoutError':i===3?'TimeoutError · 本地接管':'',
    }))
    const modal = createUsageModal({game:'tank'})
    const data = {match:{id:-2},models:{},currentOnly:true,calls,matches:[]}
    modal.open(data)
    window.liveUpdate = () => modal.update({...data,calls:[...calls,{...calls[1],seq:6}]})
  })
  const field = key => page.locator(`[data-um="${key}"]`)
  const count = () => page.locator('.um-metrics dd').nth(2).innerText()
  const pick = key => page.locator('.um-choices label:visible').filter({hasText:key})
  assert.equal(await field('scope-all').count(),0)
  await field('provider').selectOption({label:'FlyingRTX · WorkBuddy 4080'})
  assert.equal(await count(),'2')
  await field('models').click()
  assert.equal(await page.locator('.um-choices label:visible').count(),2)
  await field('search').fill('KIMI')
  assert.equal(await page.locator('.um-choices label:visible').count(),1)
  assert.ok(await pick('kimi').locator('svg').count())
  await pick('kimi').click()
  assert.equal(await count(),'1')
  assert.equal(await page.locator('.um-metrics dd').nth(1).innerText(),'105')
  await field('search').fill('')
  await pick('hy4').click()
  assert.equal(await count(),'2')
  await page.keyboard.press('Escape')
  assert.equal(await field('search').isVisible(),false)
  await field('tab-errors').click()
  assert.equal(await page.locator('.um-item').count(),1)
  await field('tab-calls').click()
  await field('status').selectOption('failed')
  assert.equal(await page.locator('.um-item').count(),1)
  await page.evaluate(() => window.liveUpdate())
  assert.equal(await count(),'2')
  assert.equal(await field('status').inputValue(),'failed')
  await field('reset').click()
  assert.equal(await count(),'6')
  await field('status').selectOption('degraded')
  assert.equal(await count(),'1')
  assert.match(await page.locator('.um-item').innerText(),/降级/)
  for (const width of [320,390,768,1280]) {
    await page.setViewportSize({width,height:780})
    await field('models').click()
    assert.ok(await page.locator('.um-facets').evaluate(el => {
      const box = el.querySelector('.um-pick').getBoundingClientRect()
      return box.left >= 0 && box.right <= innerWidth && el.scrollWidth <= el.clientWidth+1
    }), 'filter width '+width)
    await field('models').click()
  }
  assert.deepEqual(errors,[])
})

test('history filters per receipt, excludes unreadable matches, and retries without refetching good rows', async t => {
  const {page,errors} = await localPage(t)
  page.setDefaultTimeout(4500)
  const requests = []
  await page.route('**/api/games/tetris/calls?*',route => {
    requests.push(new URL(route.request().url()).searchParams.getAll('id'))
    const success = {model:'openai|gpt-4o',input:20,output:5,seconds:2,cached:10,reasoning:3,failed:false}
    const by_match = {2:[success,{...success,model:'openrouter|gpt-4o',failed:true,input:500}]}
    if (requests.length > 1) by_match[3] = [{...success,input:60,failed:true}]
    return route.fulfill({json:{by_match}})
  })
  await page.evaluate(async () => {
    const {createUsageModal} = await import('/shared/usage-modal.js')
    const modal = createUsageModal({game:'tetris'})
    const calls = [1,2].map(seq=>({seq,seat:'A',turn:1,model:'openai|gpt-4o',input_tokens:10,
      output_tokens:5,seconds:seq,failed:seq===1?'timeout':''}))
    const matches = [1,2,3].map(id=>({id,latest:2,usage:{count:id===3?1:2,input:999,output:1}}))
    modal.open({match:matches[0],matches,calls,models:{}})
  })
  const field = key => page.locator(`[data-um="${key}"]`)
  const values = () => page.locator('.um-metrics dd').allTextContents()
  await field('tab-calls').click()
  await field('status').selectOption('success')
  assert.match(await page.locator('.um-item').innerText(),/重试成功/)
  await field('scope-all').click()
  await field('retry').waitFor()
  await field('provider').selectOption({label:'OpenAI'})
  await field('status').selectOption('success')
  assert.deepEqual((await values()).slice(1),['40','2','33.3%','2.00s'])
  assert.equal(await page.locator('.um-item').count(),2)
  assert.equal(await page.locator('[data-bin]').count(),2)
  await field('status').selectOption('failed')
  assert.deepEqual((await values()).slice(1,3),['15','1'])
  await field('retry').click()
  await field('provider').locator('option:has-text("OpenAI")').waitFor({state:'attached'})
  assert.deepEqual((await values()).slice(1,3),['80','2'])
  assert.equal(await page.locator('.um-item').count(),2)
  await field('reset').click()
  assert.deepEqual((await values()).slice(1,3),['625','5'])
  assert.deepEqual(requests,[['2','3'],['3']])
  assert.deepEqual(errors,[])
})

test('public tank portraits never become synthetic providers or duplicate per-seat options', async t => {
  const {page,errors} = await localPage(t)
  await page.evaluate(async () => {
    const {createUsageModal} = await import('/shared/usage-modal.js')
    const modal = createUsageModal({game:'tank'})
    const calls = ['cast-A|kimi','cast-B|kimi'].map((model,i) => ({
      model, seq:i+1, seat:'AB'[i], turn:1, input_tokens:100, output_tokens:20,
    }))
    modal.open({match:{id:7},models:{'cast-A|kimi':'Kimi','cast-B|kimi':'Kimi'},calls,matches:[]})
  })
  assert.equal(await page.locator('[data-um=provider]').count(),0)
  await page.locator('[data-um=models]').click()
  assert.equal(await page.locator('.um-choices label').count(),1)
  await page.locator('.um-choices label').click()
  assert.equal(await page.locator('.um-item').count(),2)
  assert.deepEqual(errors,[])
})

test('StarOrbit ledger uses the same status, billing and model filters for history', async t => {
  const {page,errors} = await localPage(t)
  await page.evaluate(async () => {
    const {createUsageFilters} = await import('/shared/usage-filters.js')
    const {historySummary} = await import('/shared/usage-data.js')
    const {historyMetrics} = await import('/games/starorbit/reports.js')
    const filters = createUsageFilters()
    const ledger = new Map([[9,historySummary([
      {model:'openrouter|gpt-4o',input:31,output:4,seconds:1,billing:{usd:.15}},
      {model:'openai|gpt-4o',input:210,output:15,seconds:5,failed:true},
    ])]])
    const draw = () => {
      const bar = filters.prepare(ledger.get(9).parts,{},draw)
      const history = historyMetrics([{id:9}],ledger,bar.include,{
        row:(k,v)=>k+v,action:()=>'',fmt:String,info:String,
      })
      document.body.innerHTML = bar.html + history
      bar.bind(document.body)
    }
    draw()
  })
  const summary = page.locator('.meter')
  await page.locator('[data-um=provider]').selectOption({label:'OpenRouter'})
  assert.match(await summary.innerText(),/35[\s\S]+1\.00s/)
  await page.locator('[data-um=reset]').click()
  await page.locator('[data-um=status]').selectOption('failed')
  assert.match(await summary.innerText(),/225[\s\S]+5\.00s/)
  assert.deepEqual(errors,[])
})
