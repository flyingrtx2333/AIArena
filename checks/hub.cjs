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

    // Check the pixels, not just the selected tab. Two samples must differ
    // after the handoff, while reduced motion must settle to a single frame.
    const preview = () => page.evaluate(() => {
      const sample = document.createElement('canvas')
      sample.width = 120
      sample.height = 64
      const ctx = sample.getContext('2d')
      ctx.drawImage(document.getElementById('hero-canvas'), 0, 0, 120, 64)
      const pixels = ctx.getImageData(0, 0, 120, 64).data
      return Array.from(pixels.filter((_, i) => i % 4 === 1))
    })
    let previous
    for (const name of ['mafia', 'chess', 'starorbit', 'tetris', 'tank']) {
      await page.keyboard.press('ArrowRight')
      assert.equal(await page.getAttribute('.dock-card.active', 'data-game'), name)
      assert.equal(await page.isDisabled('#btn-launch'), ['mafia', 'chess'].includes(name))
      await page.waitForTimeout(750)
      const sample = await preview()
      assert.ok(Math.max(...sample) > 40, name + ' missing scene')
      if (previous) assert.ok(sample.filter((v,i) => Math.abs(v - previous[i]) > 10).length > 120, name)
      await page.waitForTimeout(300)
      assert.notDeepEqual(await preview(), sample, name + ' frozen')
      previous = sample
    }
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await page.waitForTimeout(160)
    const still = await preview()
    await page.waitForTimeout(200)
    assert.deepEqual(await preview(), still)
    assert.equal(await page.textContent('#hero-title'), '方块对决')
    await page.emulateMedia({ reducedMotion: 'no-preference' })

    // Open Leaderboard modal
    await page.click('#btn-leaderboard')
    await page.waitForSelector('#lb-modal:not([hidden])')
    await page.click('#lb-modal [data-lb="close"]')
    await page.waitForSelector('#lb-modal', { state: 'hidden' })

    // Open shared Provider Settings modal
    await page.click('#btn-providers')
    await page.waitForSelector('#shared-providers-modal:not([hidden])')
    // A catalog row without a saved option must use the same budget for display, test and save.
    const payloads = []
    await page.route('**/api/providers', async (route) => {
      payloads.push(route.request().postDataJSON())
      await route.fulfill({ json: { ok: true } })
    })
    await page.click('[data-pm="vendor"][data-key="openai"]')
    await page.fill('#sp-new', 'test-new test-custom')
    await page.click('[data-pm="add"]')
    assert.equal(await page.inputValue('[data-pm-budget="test-new"]'), '4096')
    await page.selectOption('[data-pm-budget="test-custom"]', '8192')
    await page.click('[data-pm="test"][data-model="test-new"]')
    await page.waitForSelector('[data-pm="save"]:enabled')
    await page.click('[data-pm="save"]')
    await page.waitForSelector('[data-pm="save"]:enabled')
    assert.equal(payloads[0].options['test-new'].budget, 4096)
    assert.equal(payloads[1].options['test-new'].budget, 4096)
    assert.equal(payloads[1].options['test-custom'].budget, 8192)
    await page.unroute('**/api/providers')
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
    assert.equal(await page.locator('#next-pieces .shape').count(), 3)

    // All four boards and the transport must fit after a resize, including
    // the transition from a docked decision panel to the mobile drawer.
    for (const [width, height, rows] of [[1280, 720, 1], [390, 844, 2], [320, 568, 2]]) {
      await page.setViewportSize({ width, height })
      await page.waitForFunction((rows) => {
        const field = document.querySelector('#field').getBoundingClientRect()
        const lanes = [...document.querySelectorAll('.lane')].map(el => el.getBoundingClientRect())
        return lanes.length === 4 && new Set(lanes.map(lane => lane.top)).size === rows &&
          lanes.every(lane => lane.width > 0 && lane.left >= field.left && lane.right <= field.right &&
            lane.top >= field.top && lane.bottom <= field.bottom)
      }, rows)
      for (const selector of ['#btn-new', '#btn-play', '#btn-speed']) {
        const box = await page.locator(selector).boundingBox()
        assert.ok(box && box.x >= 0 && box.x + box.width <= width, selector)
      }
    }
    await page.click('#btn-rail')
    await page.click('[data-act="history"][data-seat="A"]')
    await page.waitForSelector('#thought-modal .thought-log-item')
    await page.keyboard.press('Escape')
    await page.click('#btn-rail-close')
    await page.click('#btn-first')
    await page.waitForFunction(() => document.querySelector('#turn-label').textContent.startsWith('回合 0 /'))
    await page.click('#btn-live')
    await page.waitForFunction(() => document.querySelector('#btn-live').disabled)
    await page.setViewportSize({ width: 1440, height: 900 })

    await page.click('#btn-matches')
    await page.click('[data-filter="live"]')
    await page.fill('.mh-search input', '#2')
    assert.equal(await page.locator('.mh-match').count(), 1)
    await page.click('.mh-expand')
    await page.waitForSelector('.mh-detail:not([hidden])')
    await page.setViewportSize({ width: 320, height: 568 })
    assert.ok(await page.locator('.mh-list').evaluate(el => el.scrollWidth <= el.clientWidth))
    await page.click('[data-replay="2"]')
    await page.waitForSelector('#matches-modal', { state: 'hidden' })
    await page.waitForFunction(() => document.querySelector('#turn-label').textContent.startsWith('回合 0 /'))
    await page.setViewportSize({ width: 1440, height: 900 })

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

    await page.click('#btn-matches')
    await page.waitForSelector('.mh-match.is-current')
    assert.equal(await page.locator('.mh-match.is-current .mh-player').count(), 4)
    await page.click('[data-filter="rank"]')
    // A tank match can finish during the first four turns.
    assert.equal(await page.getAttribute('[data-filter="rank"]', 'aria-pressed'), 'true')
    await page.fill('.mh-search input', 'model-not-in-this-test')
    await page.waitForSelector('.mh-empty')
    await page.keyboard.press('Escape')
    await page.waitForSelector('#matches-modal', { state: 'hidden' })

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
