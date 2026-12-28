const { chromium } = require('playwright'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  cp = require('node:child_process')
;(async () => {
  fs.mkdirSync('runs', { recursive: true })
  const tmp = fs.mkdtempSync(path.resolve('runs/limits-'))
  const server = cp.spawn(process.env.PYTHON || 'python3', ['server.py'], {
    env: {
      ...process.env,
      ORBIT_OWNER_FILE: path.join(tmp, 'owner.key'),
      ORBIT_PORT: '8775',
      ORBIT_DB: path.join(tmp, 'db'),
      ORBIT_PROFILES: path.join(tmp, 'empty'),
      ORBIT_SHARE: '0',
    },
    stdio: 'inherit',
  })
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader'],
  })
  try {
    const p = await browser.newPage({ viewport: { width: 1536, height: 900 } })
    const origin = 'http://127.0.0.1:8775'
    for (let attempt = 0; attempt < 100; attempt++) {
      assert.equal(server.exitCode, null, 'isolated server stopped during startup')
      if (await fetch(origin + '/api/status').then(r => r.ok, () => false)) break
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    await p.goto(origin)
    await require('./owner.cjs')(p, path.join(tmp, 'owner.key'))
    const errors = []
    p.on('pageerror', (e) => {
      errors.push(e.message)
      console.error(e.message)
    })
    p.on('console', (e) => {
      if (e.type() === 'error') {
        errors.push(e.text())
        console.error(e.text().slice(0, 400))
      }
    })
    p.setDefaultTimeout(15000)
    const url = 'http://127.0.0.1:8775'
    const read = async (path) => (await p.request.get(url + '/api/' + path)).json()
    await p.goto(url + '/games/starorbit?new')
    for (const [id, n, w, stars] of [
      [2, 8, 16, 129],
      [3, 2, 4, 9],
    ]) {
      if (id !== 2) await p.click('#fresh')
      await p.selectOption('#count', String(n))
      await p.selectOption('#width', String(w))
      await p.selectOption('#limit', '64')
      await p.fill('#seed', '17671')
      await p.click('#startGame')
      await p.waitForSelector('#play[title="暂停"]')
      await p.click('#play')
      await p.waitForSelector('.country')
      assert.equal(await p.locator('.country').count(), n)
      assert.equal(await p.locator('.tag').count(), stars)
      await p.click('[data-open="mail"]')
      assert.equal(await p.locator('#pair option').count(), (n * (n - 1)) / 2 + 1)
      await p.click('#close')
      await p.waitForFunction(
        () =>
          document.querySelector('#turn').textContent.includes('2200.01.02') ||
          document.querySelector('#state').textContent.includes('中断'),
        undefined,
        { timeout: 150000, polling: 1000 },
      )
      const status = await read('status')
      assert.equal(status.error, '')
      assert.equal(status.id, id)
      assert(!status.running && !status.busy)
      const frame = await read('frame?id=' + id + '&turn=1')
      assert.equal(frame.state.stars.length, stars)
      assert.equal(new Set(Object.values(frame.state.nations).map((x) => x.color)).size, n)
      assert(Object.values(frame.state.nations).every((x) => !x.defaults.length))
      console.log(
        n,
        'empires',
        stars,
        'systems',
        frame.seconds,
        'seconds',
        Object.values(frame.state.nations).map((x) => x.name),
      )
      await p.waitForTimeout(1400)
      await p.screenshot({ path: 'runs/map-' + n + '.png' })
    }
    assert.deepEqual(errors, [])
  } finally {
    server.kill()
    await browser.close()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
