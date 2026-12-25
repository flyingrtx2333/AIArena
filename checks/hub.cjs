const { chromium } = require('playwright'),
  assert = require('node:assert/strict'),
  fs = require('fs'),
  os = require('os'),
  path = require('path'),
  cp = require('child_process')

async function waitForServer(url, timeoutMs = 8000) {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    try {
      const res = await fetch(url)
      if (res.ok) return
    } catch {}
    await new Promise((r) => setTimeout(r, 150))
  }
  throw new Error(`Server did not start at ${url}`)
}

;(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arena-hub-'))
  const proc = cp.spawn(process.env.PYTHON || 'python3', ['server.py'], {
    env: {
      ...process.env,
      ORBIT_DB: path.join(tmp, 'orbit.db'),
      ORBIT_PROFILES: path.join(tmp, 'private', 'profiles.json'),
      ORBIT_PORT: '8776',
    },
  })
  const b = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    await waitForServer('http://127.0.0.1:8776/api/hub/summary')
    const page = await b.newPage({ viewport: { width: 1440, height: 900 } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(6000)

    // 1. Hub landing page
    await page.goto('http://127.0.0.1:8776/')
    await page.waitForSelector('.dock-card[data-game="starorbit"]')
    assert.equal(await page.locator('.dock-card').count(), 5)
    assert.equal(await page.textContent('#hero-title'), '星海博弈')

    // Switch via dock click
    await page.click('.dock-card[data-game="tetris"]')
    await page.waitForTimeout(250)
    assert.equal(await page.textContent('#hero-title'), '方块对决')

    // Switch via keyboard arrow
    await page.keyboard.press('ArrowRight')
    await page.waitForTimeout(250)
    assert.equal(await page.textContent('#hero-title'), '钢铁防线')

    // Open Leaderboard modal
    await page.click('#btn-leaderboard')
    await page.waitForSelector('#lb-modal:not([hidden])')
    await page.click('#lb-modal [data-lb="close"]')
    await page.waitForSelector('#lb-modal', { state: 'hidden' })

    // Open shared Provider Settings modal
    await page.click('#btn-providers')
    await page.waitForSelector('#shared-providers-modal:not([hidden])')
    await page.click('#shared-providers-modal [data-pm="close"]')
    await page.waitForSelector('#shared-providers-modal', { state: 'hidden' })

    // 2. Navigate to StarOrbit and verify back-to-hub link
    await page.goto('http://127.0.0.1:8776/games/starorbit')
    await page.waitForSelector('#hub-back')
    assert.equal(await page.getAttribute('#hub-back', 'href'), '/')

    // 3. Tetris Arena: create match, step 3 turns
    await page.goto('http://127.0.0.1:8776/games/tetris')
    await page.waitForSelector('#tetris-canvas')
    await page.click('#btn-new')
    await page.waitForSelector('#new-modal:not([hidden])')
    await page.click('#btn-start-match')
    await page.waitForSelector('#new-modal', { state: 'hidden' })
    await page.waitForTimeout(900)
    for (let i = 0; i < 3; i++) {
      await page.click('#btn-step')
      await page.waitForTimeout(450)
    }
    const teTurn = await page.textContent('#turn-label')
    assert.match(teTurn, /回合 [1-9]/)
    assert.equal(await page.locator('#rail-list .seat-card').count(), 4)

    // 4. Tank Arena: create match, step 3 turns
    await page.goto('http://127.0.0.1:8776/games/tank')
    await page.waitForSelector('#tank-canvas')
    await page.click('#btn-new')
    await page.waitForSelector('#new-modal:not([hidden])')
    await page.click('#btn-start-match')
    await page.waitForSelector('#new-modal', { state: 'hidden' })
    await page.waitForTimeout(900)
    for (let i = 0; i < 3; i++) {
      await page.click('#btn-step')
      await page.waitForTimeout(450)
    }
    const tkTurn = await page.textContent('#turn-label')
    assert.match(tkTurn, /回合 [1-9]/)
    assert.equal(await page.locator('#rail-list .seat-card').count(), 4)

    assert.deepEqual(errors, [])
    console.log('HUB E2E PASS:', { teTurn, tkTurn })
  } finally {
    await b.close()
    proc.kill('SIGTERM')
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
