// No provider calls. Run the simulation directly and the browser against its own preview.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const net = require('node:net')
const path = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const { chromium } = require('playwright')
const atlas = require('../public/games/tetris/actors/cast.json')

async function simulation() {
  const { createTown, firstCast, decide, act, intervene, minute, events, day } = await import(
    '../games/town/web/life.js'
  )
  const build = (seed) =>
    createTown(
      firstCast.map((key) => atlas.find((p) => p.key === key)),
      seed,
    )
  const s = build(91)
  const [a, b] = s.residents
  a.next = b.next = s.time
  const stale = decide(s, b)
  const q = decide(s, a)
  assert(
    act(
      s,
      q,
      q.options.findIndex((o) => o.type === 'invite'),
      '有空吗？',
      '测试',
    ),
  )
  assert(!act(s, stale, 0))
  for (let i = 0; i < 4; i++) minute(s)
  const reply = decide(s, b)
  assert(reply.cues[0].includes('有空吗？'))
  assert(act(s, reply, 0))
  assert.equal(s.plans.length, 1)
  const arrived = structuredClone(s)
  arrived.residents[0].at = arrived.residents[1].at = arrived.plans[0].where
  for (let i = 0; i < 60; i++) minute(arrived)
  assert.equal(arrived.residents[0].successes, 1)
  assert.equal(arrived.plans.length, 0)
  a.at = a.work
  for (let i = 0; i < 85; i++) minute(s)
  assert(a.ties[b.i] < 0)
  assert.equal(s.log[0].kind, 'break')

  for (const pick of ['return', 'keep']) {
    const t = build(12)
    const sum = () => t.residents.reduce((v, p) => v + p.cash, 0)
    const before = sum()
    assert(intervene(t, 'wallet'))
    assert(!intervene(t, 'rain'))
    const owner = t.residents[t.event.owner]
    const [one, two] = t.residents.filter((p) => p !== owner)
    for (const r of [one, two]) {
      r.at = 'pier'
      r.next = t.time
    }
    const option = decide(t, one),
      competing = decide(t, two)
    assert(
      act(
        t,
        option,
        option.options.findIndex((c) => c.type === pick),
      ),
    )
    assert(!act(t, competing, 0))
    assert.equal(t.event, null)
    assert.equal(sum(), before)
    assert.equal(owner.ties[one.i], pick === 'return' ? 23 : 0)
    if (pick === 'keep') assert(!owner.memory[0].text.includes('偷偷'))
  }
  function play(seed) {
    const t = build(seed)
    let count = 0
    for (let i = 0; i < 840 * 3; i++) {
      minute(t)
      if (i % 123 === 0) intervene(t, Object.keys(events)[count++ % 4])
      for (const r of t.residents) {
        const d = decide(t, r)
        if (d) act(t, d, 0)
        assert(r.cash >= 0)
        for (const v of [r.food, r.energy, r.social]) assert(v >= 0 && v <= 100)
        assert(Number.isFinite(r.x + r.z))
        assert(r.memory.length <= 12)
      }
      assert(t.log.length <= 160)
    }
    assert.equal(day(t), 4)
    for (const r of t.residents) {
      assert(r.turns > 45 && r.memory.length && r.ties.some((v) => v !== 0))
    }
    return t
  }
  for (let seed = 1; seed <= 4; seed++) assert.deepEqual(play(seed), play(seed))
  console.log('Simulation passed: late answers, meetings, wallet, 4 seeds × 3 days with deterministic replay')
}

async function browserCheck() {
  const portSource = net.createServer()
  await new Promise((done) => portSource.listen(0, '127.0.0.1', done))
  const port = portSource.address().port
  await new Promise((done) => portSource.close(done))
  const server = spawn(process.env.PYTHON || 'python3', ['-m', 'games.town', '--port', String(port), '--rules'], {
    cwd: path.resolve(__dirname, '..'),
  })
  const base = 'http://127.0.0.1:' + port
  const errors = []
  let browser
  try {
    for (let i = 0; i < 50; i++) {
      if (await fetch(base).catch(() => false)) break
      await wait(90)
    }
    assert.equal((await fetch(base + '/worker.py')).status, 404)
    assert.equal((await fetch(base + '/api/mind', { method: 'POST' })).status, 403)
    browser = await chromium.launch({ channel: 'chrome', headless: true })
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
      [667, 375],
    ]) {
      const page = await browser.newPage({
        viewport: { width, height },
        isMobile: width < 700,
        hasTouch: width < 700,
      })
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text())
      })
      page.on('response', (r) => {
        if (!r.ok()) errors.push([r.status(), r.url()])
      })
      const shot = async (name) => {
        if (process.env.TOWN_SHOTS)
          await page.screenshot({ path: path.join(process.env.TOWN_SHOTS, name + '-' + width + '.png') })
      }
      const saved = () => page.evaluate(() => JSON.parse(localStorage['arena.town.v1']).town)
      await page.goto(base)
      await page.waitForSelector('#loading', { state: 'hidden' })
      await page.click('#pause')
      await wait(400)
      assert.equal(await page.locator('#roster button').count(), 6)
      assert.equal(await page.locator('#labels .name').count(), 6)
      const paused = (await saved()).time
      await shot('小镇全景')
      await page.click('#roster button:nth-child(4)')
      await wait(1100)
      assert.equal(await page.textContent('.bio h2'), 'Gemini')
      assert.equal((await saved()).time, paused)
      await shot('跟拍')
      const tag = await page.locator('.name.hot b').boundingBox()
      const controls = await page.locator('#tempo').boundingBox()
      assert(tag && tag.y > controls.y + controls.height, 'Follow label should clear the clock')
      await page.click('[data-tab="ties"]')
      assert.equal(await page.locator('.bond').count(), 5)
      await page.click('.bond')
      await page.click('[data-tab="memory"]')
      await page.click('[data-hide]')
      await page.click('#events')
      await page.click('[data-event="rain"]')
      assert.equal((await saved()).event.type, 'rain')
      await page.click('[data-rate="12"]')
      await page.waitForFunction(() => JSON.parse(localStorage['arena.town.v1']).town.log.length > 6)
      await page.click('#pause')
      const time = (await saved()).time
      assert(time > paused)
      await page.reload()
      await page.waitForSelector('#pause[aria-label="继续"]')
      assert.equal((await saved()).time, time)
      await page.click('#diary')
      await page.waitForSelector('.journal .entry')
      await page.click('[data-close]')
      await page.click('#settings')
      await page.click('#newTown')
      await page.waitForFunction(() =>
        [...document.querySelectorAll('.casting img')].every((img) => img.naturalWidth > 0),
      )
      assert.equal(await page.locator('[data-cast]').count(), atlas.length)
      await shot('选角')
      await page.click('[data-cast="deepseek"]')
      assert(await page.locator('#begin').isDisabled())
      await page.click('[data-cast="grok"]')
      await Promise.all([page.waitForEvent('load'), page.click('#begin')])
      await page.waitForSelector('#loading', { state: 'hidden' })
      assert.equal((await saved()).residents.at(-1).key, 'grok')
      await page.locator('#roster img[src$="/grok.webp"]').waitFor()
      if (width === 1440) {
        // Exercise the roster selector and render all remaining resident profiles.
        const initial = (await import('../games/town/web/life.js')).firstCast
        const rest = atlas.filter(({ key }) => !initial.includes(key))
        assert.equal(rest.length, atlas.length - initial.length)
        for (let i = 0; i < rest.length; i += 6) {
          // Top up the last table with original residents if the roster doesn't divide by six.
          const cast = [...rest.slice(i, i + 6), ...atlas.filter(a => initial.includes(a.key))].slice(0, 6)
          await page.click('#settings')
          await page.click('#newTown')
          for (const { key } of (await saved()).residents) await page.click('[data-cast="' + key + '"]')
          for (const { key } of cast) await page.click('[data-cast="' + key + '"]')
          await Promise.all([page.waitForEvent('load'), page.click('#begin')])
          await page.waitForSelector('#loading', { state: 'hidden' })
          assert.deepEqual(
            (await saved()).residents.map((r) => r.key),
            cast.map((r) => r.key),
          )
          await page.click('#roster button:first-child')
          await wait(800)
          assert.equal(await page.textContent('.bio h2'), cast[0].name)
        }
        console.log('Rendered', atlas.length, 'resident profiles')
      }
      await page.close()
      console.log('Browser passed:', width, height)
    }
    assert.deepEqual(errors, [])
  } finally {
    if (browser) await browser.close()
    server.kill()
  }
}
simulation()
  .then(browserCheck)
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
