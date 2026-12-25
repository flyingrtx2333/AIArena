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
    await page.fill('#secret', 'test-only-abcdef')
    await page.selectOption('#vendor', 'openai')
    assert.equal(await page.inputValue('#secret'), '')
    await page.selectOption('#vendor', 'tencent')
    await page.fill('#secret', 'test-only-abcdef')
    await page.fill('#newModelInput', 'model-1 model-2')
    await page.click('[data-act=addModel]')
    await page.click('[data-act=save]')
    await page.getByText('已保存，可返回新对局分配模型').waitFor()
    assert.equal(fs.statSync(file).mode & 511, 384)
    assert.equal(await page.inputValue('#secret'), '')
    const status = await (await page.request.get('http://127.0.0.1:8774/api/status')).text()
    assert(!status.includes('test-only-abcdef'))
    await page.click('[data-act=new]')
    await page.selectOption('#modelA', 'tencent|model-1')
    await page.selectOption('#modelB', 'tencent|model-2')
    await page.click('[data-act=providers]')
    page.on('dialog', (d) => d.accept())
    await page.click('[data-act=remove]')
    await page.getByText('已移除').waitFor()
    await page.selectOption('#vendor', 'flyingrtx')
    await page.fill('#secret', 'test-only-flyingrtx')
    await page.fill('#newModelInput', 'flight-1 flight-2')
    await page.click('[data-act=addModel]')
    await page.selectOption('#mode', 'off')
    await page.selectOption('#preferenceModel', 'flight-2')
    await page.selectOption('#mode', 'on')
    await page.selectOption('#effort', 'high')
    await page.selectOption('#budget', '4096')
    await page.click('[data-act=save]')
    await page.getByText('已保存，可返回新对局分配模型').waitFor()
    await page.click('[data-act=new]')
    assert.equal(await page.inputValue('#parallel'), '8')
    await page.selectOption('#parallel', '3')
    await page.selectOption('#count', '7')
    await page.selectOption('#width', '14')
    await page.selectOption('#modelG', 'flyingrtx|flight-2')
    await page.click('#body [data-act=providers]')
    assert.equal(await page.inputValue('#vendor'), 'flyingrtx')
    assert.equal(await page.inputValue('#mode'), 'off')
    await page.selectOption('#preferenceModel', 'flight-2')
    assert.equal(await page.inputValue('#effort'), 'high')
    assert.equal(await page.inputValue('#budget'), '4096')
    await page.click('[data-act=new]')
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
