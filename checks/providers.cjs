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
      ORBIT_DB: path.join(tmp, 'test.db'),
      ORBIT_PROFILES: file,
      ORBIT_PORT: '8774',
    },
  })
  const b = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const page = await b.newPage({ viewport: { width: 390, height: 844 } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(5000)
    await page.goto('http://127.0.0.1:8774/?providers=tencent')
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
    await page.click('#providers-modal [data-act="providersToNew"]')
    await page.waitForSelector('#providers-modal', { state: 'hidden' })
    assert(!(await page.textContent('#body')).includes('选用云模型会向对应服务发送本国情报'))
    await pickModel('A', 'tencent', 'tencent|model-1')
    await pickModel('B', 'tencent', 'tencent|model-2')
    await page.click('[data-act=providers]')
    await page.waitForSelector('#providers-modal:not([hidden])')
    await page.click('#providers-modal [data-act="pmVendor"][data-key="tencent"]')
    page.on('dialog', (d) => d.accept())
    await page.click('#providers-modal [data-act="remove"]')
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
    assert.deepEqual(errors, [])
    console.log('PASS provider form, profile permissions, masking, independent models and removal')
  } finally {
    proc.kill()
    await b.close()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})()
