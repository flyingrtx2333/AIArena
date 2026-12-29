const { chromium } = require('playwright'),
  assert = require('node:assert/strict'),
  fs = require('fs'),
  os = require('os'),
  path = require('path'),
  cp = require('child_process')
;(async () => {
  fs.mkdirSync('runs', { recursive: true })
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-'))
  const file = path.join(tmp, 'private', 'profiles.json')
  const proc = cp.spawn(process.env.PYTHON || 'python3', ['server.py'], {
    env: {
      ...process.env,
      ORBIT_OWNER_FILE: path.join(tmp, 'owner.key'),
      ORBIT_DB: path.join(tmp, 'test.db'),
      ORBIT_PROFILES: file,
      ORBIT_PORT: '8774',
    },
  })
  const b = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const page = await b.newPage({ viewport: { width: 390, height: 844 } })
    const origin = 'http://127.0.0.1:8774'
    for (let i = 0; i < 80; i++) {
      if (await fetch(origin).then(r => r.ok, () => false)) break
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    await page.goto(origin)
    await require('./owner.cjs')(page, path.join(tmp, 'owner.key'))
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(5000)
    await page.goto('http://127.0.0.1:8774/games/starorbit?providers=tencent')
    await page.waitForSelector('#providers-modal:not([hidden])')
    const saved = () => page.waitForFunction(() => document.getElementById('feedback')?.textContent === '已保存')
    assert.equal(await page.locator('#providers-modal [data-act=save]').count(), 0)
    await page.fill('#secret', 'test-only-abcdef')
    await page.press('#secret', 'Enter')
    await saved()
    assert.deepEqual(JSON.parse(fs.readFileSync(file)).tencent.models, [])
    await page.click('#providers-modal [data-act="pmVendor"][data-key="openai"]')
    assert.equal(await page.inputValue('#secret'), '')
    await page.click('#providers-modal [data-act="pmVendor"][data-key="tencent"]')
    await page.fill('#secret', 'test-only-abcdef')
    await page.fill('#newModelInput', 'model-1 model-2')
    await page.click('#providers-modal [data-act="addModel"]')
    await saved()
    assert.equal(fs.statSync(file).mode & 511, 384)
    assert.equal(await page.inputValue('#secret'), '')
    const status = await (await page.request.get('http://127.0.0.1:8774/api/status')).text()
    assert(!status.includes('test-only-abcdef'))
    const pickModel = async (seat, key) => {
      await page.click(`.model-trigger[data-key="${seat}"]`)
      await page.waitForSelector('#model-modal:not([hidden])')
      await page.click(`#model-modal [data-mp="pick"][data-key="${key}"]`)
      assert.equal(await page.inputValue(`#model${seat}`), key)
    }
    // Opened via ?providers= directly (not from New Game): show close button instead of "back to new game"
    assert.equal(await page.locator('#providers-modal [data-act="providersToNew"]').count(), 0)
    assert(await page.isVisible('#providers-modal [data-act="closeProvidersModal"]'))
    await page.click('#providers-modal .pm-foot [data-act="closeProvidersModal"]')
    await page.waitForSelector('#providers-modal', { state: 'hidden' })
    await page.click('#fresh')
    await page.waitForSelector('#count')
    assert(!(await page.textContent('#body')).includes('选用云模型会向对应服务发送本国情报'))
    await pickModel('A', 'tencent|model-1')
    await pickModel('B', 'tencent|model-2')
    await page.click('[data-act=providers]')
    await page.waitForSelector('#providers-modal:not([hidden])')
    await page.click('#providers-modal [data-act="pmVendor"][data-key="tencent"]')
    page.on('dialog', (d) => { errors.push('Unexpected browser dialog'); d.dismiss() })
    await page.click('#providers-modal [data-act="remove"]')
    await page.waitForSelector('dialog.ar-decision [data-cancel]:focus')
    await page.keyboard.press('Escape')
    await page.waitForSelector('dialog.ar-decision', { state: 'detached' })
    await page.click('#providers-modal [data-act="remove"]')
    await page.click('dialog.ar-decision [data-accept]')
    await page.getByText('已移除').waitFor()
    await page.click('#providers-modal [data-act="pmVendor"][data-key="flyingrtx"]')
    await page.fill('#secret', 'test-only-flyingrtx')
    await page.fill('#newModelInput', 'flight-1 flight-2 flight-3')
    await page.click('#providers-modal [data-act="addModel"]')
    // Toggle flight-3 off (red / disabled) and verify it is excluded on save
    await page.click('#providers-modal .pm-row[data-model="flight-3"] [data-act="toggleModel"]')
    await page.waitForSelector('#providers-modal .pm-row.is-off[data-model="flight-3"]')
    const modes = page.locator('#providers-modal select[data-opt="mode"][data-model="flight-1"]')
    assert.deepEqual(await modes.locator('option').allTextContents(), ['开启', '关闭'])
    assert.equal(await modes.inputValue(), 'on')
    await modes.selectOption('off')
    await page.selectOption('#providers-modal select[data-opt="mode"][data-model="flight-2"]', 'on')
    await page.selectOption('#providers-modal select[data-opt="effort"][data-model="flight-2"]', 'high')
    await page.selectOption('#providers-modal select[data-opt="budget"][data-model="flight-2"]', '4096')
    await saved()
    const probes = []
    const respond = async route => {
      const body = route.request().postDataJSON()
      if (body.action !== 'test') return route.continue()
      probes.push([body.model, body.options[body.model].budget])
      await route.fulfill({json:{ok:true}})
    }
    await page.route('**/api/providers', respond)
    await page.fill('#pmFilter', 'flight-2')
    await page.click('#pmProbe')
    await page.waitForFunction(() => document.querySelector('#feedback')?.textContent.includes('已测 2/2 · 成功 2'))
    assert.deepEqual(probes.sort(), [['flight-1', 0], ['flight-2', 4096]])
    await page.unroute('**/api/providers', respond)
    await page.fill('#pmFilter', '')
    await page.click('#providers-modal [data-act="providersToNew"]')
    assert.equal(await page.inputValue('#parallel'), '8')
    await page.selectOption('#parallel', '3')
    await page.selectOption('#count', '7')
    await page.selectOption('#width', '14')
    await pickModel('G', 'flyingrtx|flight-2')
    // flight-3 was disabled so it should not appear in model picker
    await page.click('.model-trigger[data-key="A"]')
    await page.waitForSelector('#model-modal:not([hidden])')
    assert.equal(await page.locator('#model-modal [data-mp="pick"][data-key="flyingrtx|flight-3"]').count(), 0)
    await page.click('#model-modal [data-mp="close"]')
    await page.click('#body [data-act=providers]')
    await page.waitForSelector('#providers-modal:not([hidden])')
    assert.equal(await page.locator('#providers-modal .pm-vendor.active').getAttribute('data-key'), 'flyingrtx')
    assert.equal(await page.inputValue('#providers-modal select[data-opt="mode"][data-model="flight-1"]'), 'off')
    assert.equal(await page.inputValue('#providers-modal select[data-opt="effort"][data-model="flight-2"]'), 'high')
    assert.equal(await page.inputValue('#providers-modal select[data-opt="budget"][data-model="flight-2"]'), '4096')
    await page.click('#providers-modal [data-act="providersToNew"]')
    assert.equal(await page.inputValue('#parallel'), '3')
    assert.equal(await page.inputValue('#count'), '7')
    assert.equal(await page.inputValue('#width'), '14')
    assert.equal(await page.inputValue('#modelG'), 'flyingrtx|flight-2')

    // ---- P0-1: keyboard isolation while modals are open ----
    let controlPosts = 0
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().endsWith('/control')) controlPosts++
    })
    const turnBefore = await page.inputValue('#scrub')
    await page.evaluate(() => document.getElementById('close')?.click()) // close New Game drawer first
    await page.click('header [data-act="providers"]')
    await page.waitForSelector('#providers-modal:not([hidden])')
    // Opened from top nav while New Game drawer was open: drawer should be closed, no residual drawer after Esc
    assert.equal(await page.evaluate(() => document.getElementById('drawer').hidden), true)
    assert(await page.isVisible('#providers-modal .pm-foot [data-act="closeProvidersModal"]'))
    await page.evaluate(() => {
      if (document.activeElement) document.activeElement.blur()
      document.body.focus()
    })
    await page.keyboard.press('Space')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowLeft')
    await page.waitForTimeout(300)
    assert.equal(controlPosts, 0, 'modal open must not dispatch control requests on Space')
    assert.equal(await page.inputValue('#scrub'), turnBefore, 'modal open must not scrub timeline')
    await page.keyboard.press('Escape')
    await page.waitForSelector('#providers-modal', { state: 'hidden' })
    assert.equal(await page.evaluate(() => document.getElementById('drawer').hidden), true)

    // Edits persist even if the user switches providers and immediately closes.
    await page.click('header [data-act="providers"]')
    await page.waitForSelector('#providers-modal:not([hidden])')
    await page.click('#providers-modal [data-act="pmVendor"][data-key="flyingrtx"]')
    await page.fill('#secret', 'isolated-test-only-token')
    await page.fill('#newModelInput', 'auto-model')
    await page.click('#providers-modal [data-act="addModel"]')
    const budget = '#providers-modal select[data-opt="budget"][data-model="auto-model"]'
    await page.selectOption(budget, '2048')
    await page.selectOption(budget, '8192')
    await page.click('#providers-modal [data-act="pmVendor"][data-key="openai"]')
    assert.equal(await page.inputValue('#secret'), '')
    await page.click('#providers-modal [data-act="pmVendor"][data-key="flyingrtx"]')
    assert.equal(await page.inputValue(budget), '8192')
    assert.equal(await page.inputValue('#secret'), '')
    await page.keyboard.press('Escape')
    await page.waitForSelector('#providers-modal', { state: 'hidden' })
    const profile = JSON.parse(fs.readFileSync(file)).flyingrtx
    assert.equal(profile.token, 'isolated-test-only-token')
    assert.equal(profile.options['auto-model'].budget, 8192)

    // UI audit: modal background, keyboard model entry, rail collapse/expand.
    await page.setViewportSize({ width: 1280, height: 800 })
    // Wait for the breakpoint listener to expand the rail on desktop.
    await page.waitForSelector('#rail-toggle[aria-pressed=true]')
    await page.click('#rail-toggle')
    assert.equal(await page.getAttribute('#rail-toggle', 'aria-pressed'), 'false')
    assert(await page.evaluate(() => document.body.classList.contains('rail-collapsed')))
    await page.waitForFunction(() => getComputedStyle(document.getElementById('rail-tab')).opacity === '1')
    await page.click('#rail-tab')
    assert.equal(await page.getAttribute('#rail-toggle', 'aria-pressed'), 'true')
    assert(!(await page.evaluate(() => document.body.classList.contains('rail-collapsed'))))
    await page.click('#rail .rail-close')
    assert(await page.evaluate(() => document.body.classList.contains('rail-collapsed')))
    assert.equal(await page.getAttribute('#rail-toggle', 'aria-pressed'), 'false')
    await page.click('#rail-toggle')
    assert.equal(await page.getAttribute('#rail-toggle', 'aria-pressed'), 'true')

    await page.click('#fresh')
    await page.waitForSelector('#count')
    await page.click('#body [data-act="providers"]')
    await page.waitForSelector('#providers-modal:not([hidden])')
    const pmBg = await page.evaluate(() => getComputedStyle(document.querySelector('#providers-modal .pm-card')).backgroundColor)
    assert(!pmBg.endsWith(', 0)') && pmBg !== 'transparent', `pm-card background should be opaque/translucent, got ${pmBg}`)
    await page.click('#providers-modal [data-act="pmVendor"][data-key="flyingrtx"]')
    await page.fill('#newModelInput', 'enter-added-model')
    await page.press('#newModelInput', 'Enter')
    await page.waitForSelector('#providers-modal .pm-row[data-model="enter-added-model"]')
    await page.click('#providers-modal [data-act="providersToNew"]')
    await page.waitForSelector('#providers-modal', { state: 'hidden' })
    assert.equal(await page.getAttribute('#drawer', 'data-panel'), 'new')
    await page.click('.model-trigger[data-key="A"]')
    await page.waitForSelector('#model-modal:not([hidden])')
    const mmBg = await page.evaluate(() => getComputedStyle(document.querySelector('#model-modal .mp-card')).backgroundColor)
    assert(!mmBg.endsWith(', 0)') && mmBg !== 'transparent', `modal-card background should be opaque/translucent, got ${mmBg}`)
    await page.click('#model-modal [data-mp="close"]')
    await page.click('#close')
    await page.setViewportSize({ width: 390, height: 844 })

    // ---- P0-2: seatCalls must immediately filter usage panel by seat ----
    await page.evaluate(() => document.querySelector('#nations .country[data-key="B"]')?.click())
    await page.waitForSelector('#drawer:not([hidden])')
    await page.click('#drawer [data-act="seatCalls"]')
    await page.waitForTimeout(150)
    assert.equal(await page.getAttribute('#drawer', 'data-panel'), 'usage')
    const activeScope = await page.getAttribute('.barRow.active', 'data-key')
    assert.equal(activeScope, 'B')
    assert(!(await page.textContent('.headline span')).includes('全局'))
    await page.click('#close')

    // ---- Seat model switch updates left rail model label immediately ----
    await page.evaluate(() => document.querySelector('#nations .country[data-key="B"]')?.click())
    await page.waitForSelector('#drawer [data-act="switchSeatModel"]')
    await page.click('#drawer [data-act="switchSeatModel"]')
    await page.waitForSelector('#model-modal:not([hidden])')
    await page.click('#model-modal [data-mp="pick"][data-key="flyingrtx|flight-2"]')
    await page.waitForSelector('#model-modal', { state: 'hidden' })
    assert.equal(
      await page.textContent('#nations .empire-card[data-seat="B"] .identityName small'),
      'flight-2',
      'left rail must immediately show switched model name',
    )
    await page.click('#close')

    // One pick per version. The server order decides the route, the seat retains its exact key.
    await page.click('header [data-act="providers"]')
    await page.waitForSelector('#providers-modal:not([hidden])')
    await page.click('#providers-modal [data-act="pmVendor"][data-key="flyingrtx"]')
    await page.fill('#newModelInput', 'dashscope:dup-model tencent_tokenhub:dup-model')
    await page.click('#providers-modal [data-act="addModel"]')
    await saved()
    await page.click('#providers-modal [data-act="closeProvidersModal"]')
    await page.click('#fresh')
    await page.waitForSelector('#count')
    const defaults = JSON.parse(fs.readFileSync(file)).flyingrtx.models.filter(id => id.endsWith(':dup-model'))
    assert.equal(defaults.length, 2)
    await page.click('.model-trigger[data-key="A"]')
    assert.equal(await page.locator('#model-modal [data-mp=provider]').count(), 0)
    await page.fill('#model-modal .mp-search', 'dup-model')
    assert.equal(await page.locator('#model-modal [data-mp=pick]').count(), 1)
    await page.click('#model-modal [data-mp=pick]')
    assert.equal(await page.inputValue('#modelA'), 'flyingrtx|' + defaults[0])
    await pickModel('B', 'flyingrtx|flight-1')
    assert.equal(await page.textContent('.model-trigger[data-key="A"] .mt-src'), defaults[0].split(':')[0])
    assert.equal(await page.locator('.model-trigger[data-key="B"] .mt-src').count(), 0)

    // ---- P0-3: persistent fault banner survives >6.5s and offers recovery actions (mocked status, no cloud calls) ----
    const faultRaw = '推理暂停 · A · flyingrtx|zhipu:glm-4.7-flash · 流式响应异常'
    await page.route('**/api/games/starorbit/status', async (route) => {
      const resp = await route.fetch()
      const json = await resp.json()
      json.error = faultRaw
      json.running = false
      json.busy = false
      await route.fulfill({ response: resp, json })
    })
    await page.goto('http://127.0.0.1:8774/games/starorbit', { waitUntil: 'networkidle' })
    await page.waitForSelector('#fault:not([hidden])', { timeout: 8000 })
    const faultText = await page.textContent('#fault')
    assert(faultText.includes('流式响应异常'))
    assert(!faultText.includes('flyingrtx|'), 'fault banner should strip provider| prefix')
    assert(await page.isVisible('#fault [data-act="faultResume"]'))
    assert(await page.isVisible('#fault [data-act="faultCalls"]'))
    await page.waitForTimeout(7200) // exceed old 6.5s auto-hide timer
    assert(await page.isVisible('#fault'), 'fault banner must stay visible beyond 6.5s')
    await page.click('#fault [data-act="faultCalls"]')
    await page.waitForTimeout(200)
    assert.equal(await page.getAttribute('#drawer', 'data-panel'), 'usage')
    assert(await page.evaluate(() => document.querySelector('#drawer [data-act="phase"][data-key="error"]')?.classList.contains('active')))
    await page.unroute('**/api/games/starorbit/status')
    await page.waitForSelector('#fault', { state: 'hidden', timeout: 6000 })

    // The shared game dialog saves key-only profiles and the final toggle, even
    // when closed before the server replies. Reload from disk-backed settings.
    await page.setViewportSize({ width: 1360, height: 820 })
    await page.goto(origin + '/games/tetris')
    const openModels = async () => {
      await page.click('#btn-providers')
      await page.click('[data-pm=vendor][data-key=openai]')
    }
    await openModels()
    const mimo = 'workbuddy_4080:mimo-v2.6-pro'
    const savedModel = () => page.waitForFunction(() => document.querySelector('.pm-message')?.textContent === '已保存')
    await page.fill('#sp-key', 'test-only-mimo')
    await page.press('#sp-key', 'Enter')
    await savedModel()
    await page.fill('#sp-new', mimo)
    await page.press('#sp-new', 'Enter')
    await savedModel()
    assert.equal(await page.inputValue('[data-pm-budget]'), '0')
    await page.selectOption('[data-pm-budget]', '2048')
    assert.deepEqual(await page.locator('[data-pm-mode] option').allTextContents(), ['开启', '关闭'])
    await page.selectOption('[data-pm-mode]', 'off')
    assert(await page.isDisabled('[data-pm-effort]'))
    await page.selectOption('[data-pm-mode]', 'on')
    assert(await page.isEnabled('[data-pm-effort]'))
    await page.selectOption('[data-pm-effort]', 'high')
    const disabled = page.waitForResponse(r => r.url().endsWith('/api/providers')
      && r.request().postDataJSON().models?.length === 0)
    await page.click('[data-pm=toggle]')
    await page.click('.ar-modal-foot [data-pm=close]')
    assert.ok((await disabled).ok())
    const stored = JSON.parse(fs.readFileSync(file)).openai
    assert.deepEqual(stored.models, [])
    assert.deepEqual(stored.options[mimo], { budget: 2048, mode: 'on', effort: 'high' })
    await page.reload()
    await openModels()
    assert.equal(await page.inputValue('#sp-key'), '')
    assert.equal(await page.inputValue('[data-pm-budget]'), '2048')
    assert.equal(await page.inputValue('[data-pm-effort]'), 'high')
    await page.click('[data-pm=toggle].off')
    await savedModel()
    assert.deepEqual(JSON.parse(fs.readFileSync(file)).openai.models, [mimo])
    await page.click('[data-pm=del]')
    await savedModel()
    assert.deepEqual(JSON.parse(fs.readFileSync(file)).openai.options, {})
    assert.ok(await page.isDisabled('[data-pm=test-enabled]'))
    // Mock every probe. Filters, pagination and switching providers must not change the batch.
    const calls = []
    let release
    const gate = new Promise(resolve => { release = resolve })
    const intercept = async route => {
      const body = route.request().postDataJSON()
      if (body.action !== 'test') return route.continue()
      calls.push(body)
      await gate
      const fail = body.model === 'gpt-6-luna' && calls.filter(p => p.model === body.model).length === 1
      await route.fulfill({status:fail ? 429 : 200, json:fail ? {error:'模拟限流'} : {ok:true}})
    }
    await page.route('**/api/providers', intercept)
    const ids = ['gpt-6-luna', ...Array.from({length:20}, (_, i) => 'demo-' + i)]
    await page.fill('#sp-new', [...ids, 'disabled'].join(' '))
    await page.press('#sp-new', 'Enter')
    await savedModel()
    await page.fill('#sp-filter', 'disabled')
    await page.click('[data-pm=toggle].on')
    await savedModel()
    await page.fill('#sp-filter', 'gpt-6-luna')
    await page.waitForFunction(() => document.querySelector('[data-model-price]')?.textContent.includes('$0.1'))
    await page.selectOption('[data-pm-budget]', '4096')
    await savedModel()
    await page.click('[data-pm=test-enabled]')
    assert.ok(await page.isDisabled('[data-pm=test-enabled]'))
    await page.click('[data-pm=vendor][data-key=gemini]')
    release()
    await page.click('[data-pm=vendor][data-key=openai]')
    await page.waitForFunction(() => document.querySelector('.pm-message')?.textContent.includes('已测 21/21 · 成功 20 · 失败 1'))
    assert.deepEqual(calls.map(p => p.model).sort(), ids.sort())
    assert.ok(calls.every(p => p.platform === 'openai' && p.options[p.model].budget === (p.model === 'gpt-6-luna' ? 4096 : 0)))
    assert.match(await page.textContent('.pm-probe'), /模拟限流/)
    await page.click('[data-pm=test-failed]')
    await page.waitForFunction(() => document.querySelector('.pm-message')?.textContent.includes('已测 1/1 · 成功 1 · 失败 0'))
    assert.equal(calls.length, 22)
    assert.equal(calls.at(-1).model, 'gpt-6-luna')
    assert.ok(await page.isHidden('[data-pm=test-failed]'))
    await page.unroute('**/api/providers', intercept)

    await page.click('[data-pm=vendor][data-key=flyingrtx]')
    await page.fill('#sp-new', mimo)
    await page.press('#sp-new', 'Enter')
    await savedModel()
    await page.fill('#sp-filter', 'mimo')
    assert(await page.isVisible('.pm-model-logo .mark-mimo path'))
    assert(await page.locator('.pm-model-id').evaluate(el => {
      const text = document.createRange()
      text.selectNodeContents(el)
      return text.getClientRects().length === 1
    }), 'the model ID should fit on one line')

    assert.deepEqual(errors, [])
    console.log('PASS provider form, profile permissions, masking, independent models and removal')
  } finally {
    proc.kill()
    await b.close()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})()
