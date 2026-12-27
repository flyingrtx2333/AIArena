// Start a local test server with ORBIT_OWNER_FILE set to a disposable key file.
const assert = require('node:assert/strict')
const { chromium } = require('playwright')
const base = process.argv[2] || 'http://127.0.0.1:8770'
async function exercise(page, phone) {
  const errors = []
  page.on('pageerror', (e) => errors.push(e))
  page.setDefaultTimeout(8000)
  if (new URL(base).hostname !== '127.0.0.1' || !process.env.ORBIT_OWNER_FILE)
    throw new Error('Use a local test instance with ORBIT_OWNER_FILE')
  await page.goto(base)
  await require('./owner.cjs')(page, process.env.ORBIT_OWNER_FILE)
  await page.goto(base + '/games/strike/index.html')
  await page.waitForSelector('#start:enabled')
  await page.evaluate(async () => {
    const { Match } = await import('./match.js')
    const step = Match.prototype.step
    window.pressed = [0, 0]
    Match.prototype.step = function (...args) {
      step.apply(this, args)
      window.fight = this
      this.last.forEach((v, i) => (window.pressed[i] |= v))
    }
  })
  const fit = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
  assert(await fit())
  await page.click('#config')
  assert.equal(await page.locator('#cast canvas').count(), 18)
  await page.click('#cast button:nth-child(4)')
  await page.click('footer .primary')
  if (phone) {
    await page.tap('[data-mode=lab]')
    await page.tap('#start')
    await page.tap('[data-mask="16"]')
    await page.waitForFunction(() => window.pressed[0] & 16)
    assert(await fit())
    await page.setViewportSize({ width: 844, height: 390 })
    await page.tap('[data-mask="128"]')
    await page.waitForFunction(() => window.pressed[0] & 128)
    assert(await fit())
    await page.tap('#pause')
    await page.tap('#leave')
  } else {
    await page.click('[data-mode=versus]')
    await page.click('#start')
    await page.waitForFunction(() => window.fight?.sim.frame > 2)
    await page.keyboard.press('j')
    await page.keyboard.press('Digit5')
    await page.waitForFunction(() => window.pressed[0] & 16 && window.pressed[1] & 128)
    await page.keyboard.press('Space')
    await page.click('#leave')
    await page.click('#moves')
    await page.locator('.list-line button').last().click()
    await page.waitForFunction(() => window.fight.sim.players[0].high >= 7)
    await page.click('#boxes')
    assert.equal(await page.getAttribute('#boxes', 'aria-pressed'), 'true')
    await page.click('#slow')
    await page.click('.ar-speed-menu [data-rate="0.5"]')
    assert.equal(await page.textContent('#slow'), '0.5×')
    await page.click('#reset')
    await page.waitForFunction(() => window.fight.sim.players[0].high === 0)
    await page.click('#dummy')
    assert.equal(await page.textContent('#dummy'), '站防')
    // Render every attack, including the zero-range counter stance.
    await page.evaluate(async () => {
      const { moves } = await import('./moves.js')
      const { Stage } = await import('./stage.js')
      const { Fight } = await import('./engine.js')
      const { loadActor } = await import('./actors.js')
      const { roster } = await import('./roster.js')
      const canvas = document.createElement('canvas')
      canvas.width = 640
      canvas.height = 360
      const stage = new Stage(canvas)
      for (const ch of roster) await loadActor(ch.id)
      for (const [act, m] of Object.entries(moves)) {
        const sim = new Fight([act.startsWith('link_') ? act.slice(5) : 'openai', 'gemini'])
        const p = sim.players[0]
        p.atlas = await loadActor(p.char.id)
        p.act = act
        for (const t of [1, m.start || 3, m.total - 2]) {
          p.t = t
          stage.render(sim, window.fight.title)
        }
      }
    })
  }
  assert.deepEqual(errors, [])
}
;(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    for (const phone of [false, true]) {
      const page = await browser.newPage(
        phone
          ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1 }
          : { viewport: { width: 1440, height: 900 } },
      )
      await exercise(page, phone)
      await page.close()
    }
    console.log('Strike desktop and touch passed')
  } finally {
    await browser.close()
  }
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
