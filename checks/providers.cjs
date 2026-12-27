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
    await page.goto(origin)
    await require('./owner.cjs')(page, path.join(tmp, 'owner.key'))
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(5000)
    await page.goto('http://127.0.0.1:8774/games/starorbit?providers=tencent')
    await page.waitForSelector('#providers-modal:not([hidden])')
    await page.fill('#secret', 'test-only-abcdef')
    await page.click('#providers-modal [data-act="pmVendor"][data-key="openai"]')
    assert.equal(await page.inputValue('#secret'), '')
    await page.click('#providers-modal [data-act="pmVendor"][data-key="tencent"]')
    await page.fill('#secret', 'test-only-abcdef')
    await page.fill('#newModelInput', 'model-1 model-2')
    await page.click('#providers-modal [data-act="addModel"]')
    await page.click('#providers-modal [data-act="save"]')
    await page.getByText('已保存，可返回新对局分配模型').waitFor()
    assert.equal(fs.statSync(file).mode & 511, 384)
    assert.equal(await page.inputValue('#secret'), '')
    const status = await (await page.request.get('http://127.0.0.1:8774/api/status')).text()
    assert(!status.includes('test-only-abcdef'))
    const pickModel = async (seat, provider, key) => {
      await page.click(`.model-trigger[data-key="${seat}"]`)
      await page.waitForSelector('#model-modal:not([hidden])')
      await page.click(`#model-modal [data-act="pickerProvider"][data-key="${provider}"]`)
      await page.click(`#model-modal [data-act="pickerSelect"][data-key="${key}"]`)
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
    await pickModel('A', 'tencent', 'tencent|model-1')
    await pickModel('B', 'tencent', 'tencent|model-2')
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
    await page.selectOption('#providers-modal select[data-opt="mode"][data-model="flight-1"]', 'off')
    await page.selectOption('#providers-modal select[data-opt="mode"][data-model="flight-2"]', 'on')
    await page.selectOption('#providers-modal select[data-opt="effort"][data-model="flight-2"]', 'high')
    await page.selectOption('#providers-modal select[data-opt="budget"][data-model="flight-2"]', '4096')
    await page.click('#providers-modal [data-act="save"]')
    await page.getByText('已保存，可返回新对局分配模型').waitFor()
    await page.click('#providers-modal [data-act="providersToNew"]')
    assert.equal(await page.inputValue('#parallel'), '8')
    await page.selectOption('#parallel', '3')
    await page.selectOption('#count', '7')
    await page.selectOption('#width', '14')
    await pickModel('G', 'flyingrtx', 'flyingrtx|flight-2')
    // flight-3 was disabled so it should not appear in model picker
    await page.click('.model-trigger[data-key="A"]')
    await page.waitForSelector('#model-modal:not([hidden])')
    await page.click('#model-modal [data-act="pickerProvider"][data-key="flyingrtx"]')
    assert.equal(await page.locator('#model-modal [data-act="pickerSelect"][data-key="flyingrtx|flight-3"]').count(), 0)
    await page.click('#model-modal [data-act="closeModelPicker"]')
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
      if (r.method() === 'POST' && r.url().includes('/api/control')) controlPosts++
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

    // ---- P0-4: unsaved draft survives vendor switch, but secret stays isolated; discard needs confirm ----
    await page.click('header [data-act="providers"]')
    await page.waitForSelector('#providers-modal:not([hidden])')
    await page.click('#providers-modal [data-act="pmVendor"][data-key="flyingrtx"]')
    await page.fill('#secret', 'unsaved-secret-should-not-leak')
    await page.fill('#newModelInput', 'draft-only-model')
    await page.click('#providers-modal [data-act="addModel"]')
    assert(await page.isVisible('#pmUnsaved'))
    await page.selectOption('#providers-modal select[data-opt="budget"][data-model="draft-only-model"]', '4096')
    await page.click('#providers-modal [data-act="pmVendor"][data-key="openai"]')
    assert.equal(await page.inputValue('#secret'), '')
    assert(!(await page.isVisible('#pmUnsaved')))
    await page.click('#providers-modal [data-act="pmVendor"][data-key="flyingrtx"]')
    assert(await page.isVisible('#pmUnsaved'))
    assert.equal(await page.inputValue('#secret'), '', 'API key input must never carry over across vendors')
    assert.equal(
      await page.inputValue('#providers-modal select[data-opt="budget"][data-model="draft-only-model"]'),
      '4096',
      'unsaved draft model opts must survive vendor switch',
    )
    await page.keyboard.press('Escape')
    assert(await page.isVisible('#providers-modal'), 'first Esc with dirty draft should warn instead of closing')
    await page.keyboard.press('Escape')
    await page.waitForSelector('#providers-modal', { state: 'hidden' })

    // ---- UI audit: modal background opacity, Enter in #newModelInput, dirty providersToNew guard, rail collapse/expand ----
    await page.setViewportSize({ width: 1280, height: 800 })
    // Page started at 390x844 so rail starts collapsed; click #rail-toggle to expand first
    if (await page.evaluate(() => document.body.classList.contains('rail-collapsed'))) {
      await page.click('#rail-toggle')
    }
    assert.equal(await page.getAttribute('#rail-toggle', 'aria-pressed'), 'true')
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
    assert(await page.isVisible('#pmUnsaved'), 'Enter in #newModelInput must mark provider dirty')
    await page.click('#providers-modal [data-act="providersToNew"]')
    assert(await page.isVisible('#providers-modal'), 'first providersToNew with dirty draft must warn instead of discarding')
    await page.click('#providers-modal [data-act="providersToNew"]')
    await page.waitForSelector('#providers-modal', { state: 'hidden' })
    assert.equal(await page.getAttribute('#drawer', 'data-panel'), 'new')
    await page.click('.model-trigger[data-key="A"]')
    await page.waitForSelector('#model-modal:not([hidden])')
    const mmBg = await page.evaluate(() => getComputedStyle(document.querySelector('#model-modal .modal-card')).backgroundColor)
    assert(!mmBg.endsWith(', 0)') && mmBg !== 'transparent', `modal-card background should be opaque/translucent, got ${mmBg}`)
    await page.click('#model-modal [data-act="closeModelPicker"]')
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
    await page.click('#model-modal [data-act="pickerProvider"][data-key="flyingrtx"]')
    await page.click('#model-modal [data-act="pickerSelect"][data-key="flyingrtx|flight-2"]')
    await page.waitForSelector('#model-modal', { state: 'hidden' })
    assert.equal(
      await page.textContent('#nations .empire-card[data-seat="B"] .identityName small'),
      'flight-2',
      'left rail must immediately show switched model name',
    )
    await page.click('#close')

    // ---- P0-5: colliding model names show distinguishing source badge ----
    await page.click('header [data-act="providers"]')
    await page.waitForSelector('#providers-modal:not([hidden])')
    await page.click('#providers-modal [data-act="pmVendor"][data-key="flyingrtx"]')
    await page.fill('#newModelInput', 'dashscope:dup-model tencent_tokenhub:dup-model')
    await page.click('#providers-modal [data-act="addModel"]')
    await page.click('#providers-modal [data-act="save"]')
    await page.getByText('已保存，可返回新对局分配模型').waitFor()
    await page.click('#providers-modal [data-act="closeProvidersModal"]')
    await page.click('#fresh')
    await page.waitForSelector('#count')
    await pickModel('A', 'flyingrtx', 'flyingrtx|dashscope:dup-model')
    await pickModel('B', 'flyingrtx', 'flyingrtx|flight-1')
    assert.equal(await page.textContent('.model-trigger[data-key="A"] .mt-src'), 'dashscope')
    assert.equal(await page.locator('.model-trigger[data-key="B"] .mt-src').count(), 0)

    // ---- P0-3: persistent fault banner survives >6.5s and offers recovery actions (mocked status, no cloud calls) ----
    const faultRaw = '推理暂停 · A · flyingrtx|zhipu:glm-4.7-flash · 流式响应异常'
    await page.route('**/api/status', async (route) => {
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
    await page.unroute('**/api/status')
    await page.waitForSelector('#fault', { state: 'hidden', timeout: 6000 })

    assert.deepEqual(errors, [])
    console.log('PASS provider form, profile permissions, masking, independent models and removal')
  } finally {
    proc.kill()
    await b.close()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})()
