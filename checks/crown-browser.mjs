// Run against the dedicated loopback preview. The only allowed POST uses local AI.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'

const root = 'http://127.0.0.1:18776'
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-unsafe-swiftshader'],
})
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
const out = '.worktrees/crown-test'
const shot = async (name) => page.screenshot({ path: out + '/' + name + '.jpg', quality: 94 })
const click = (selector) => page.locator(selector).click()
const txt = (selector) => page.locator(selector).textContent()
const scrub = async (value) => {
  await page.locator('#scrub').evaluate((bar, v) => {
    bar.value = v
    bar.dispatchEvent(new Event('input'))
  }, value)
  await page.waitForFunction(() => {
    const el = document.getElementById('movie')
    return el.hidden || (!el.seeking && el.readyState >= 2)
  })
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
}
const width = async () =>
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
page.on('pageerror', (e) => errors.push(e.message))
page.on('response', (r) => {
  if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
})
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text())
})
await page.route('**/api/games/crown/start', async (route) => {
  const body = route.request().postDataJSON()
  if (body.mode !== 'local') {
    errors.push('Unexpected model launch')
    return route.abort()
  }
  return route.continue()
})
try {
  await mkdir(out, { recursive: true })
  const denied = await page.request.post(root + '/api/games/crown/start', {
    data: { mode: 'local' },
    headers: { Origin: 'https://invalid.example' },
  })
  assert.equal(denied.status(), 403)
  const part = await page.request.get(root + '/api/games/crown/movie', {
    headers: { Range: 'bytes=0-31' },
  })
  assert.equal(part.status(), 206)
  assert.equal((await part.body()).length, 32)
  const replay = await (await page.request.get(root + '/api/games/crown/premiere')).json()
  assert.equal(replay.models.length, 6)
  assert.equal(replay.performance, 'sanctuary-2')
  assert.equal(replay.frames.length, 240)
  const cuts = new Set(
    replay.events
      .filter((e) => e.kind === 'hit' && [0, 4, 5, 7, 8].includes(e.a))
      .map((e) => e.a + '-' + e.t),
  )
  assert.equal(replay.edges.length, cuts.size)
  for (const { a, t, first, edge } of replay.edges) {
    assert(cuts.delete(a + '-' + t) && first <= t * 12 && first + edge.length > t * 12)
    assert(edge.every((point) => point.length === 6 && point.every(Number.isFinite)))
  }
  assert(
    replay.frames.every((f) => f.blocking.length === 9 && (f.holder === null || f.socket.length === 12)),
  )
  assert.equal(replay.decisions.filter((row) => row.ok).length, 38)
  await page.goto(root + '/games/crown')
  await page.waitForFunction(() => document.querySelector('#movie').currentTime > 0)
  assert.equal(await page.locator('.hero').count(), 6)
  assert.equal(await txt('#source'), '首局回放 · UE5')
  await click('#play')
  assert.equal(await page.locator('#play').getAttribute('aria-label'), '播放')
  assert.deepEqual(
    await page.locator('#movie').evaluate((m) => [m.videoWidth, m.videoHeight, m.duration]),
    [1920, 1080, 60],
  )
  await width()
  await scrub(4.52)
  await shot('opening')
  await click('#guess')
  await click('#suspects button:first-child')
  assert((await txt('#guess')).includes(replay.names[0]))
  await scrub(16.4)
  assert(!(await txt('#roster')).includes('恶灵'))
  assert.equal(await page.locator('#events .curse').count(), 0)
  assert(!(await txt('#chapters')).includes('暗中施法'))
  await click('#split')
  assert(await page.isVisible('#overview'))
  await shot('inset')
  await click('#wide')
  await page.waitForSelector('#stage:fullscreen, #stage.expanded', { timeout: 3500 })
  await click('#wide')
  await page.waitForSelector('#stage:fullscreen, #stage.expanded', { state: 'hidden', timeout: 3500 })
  await click('#split')
  await click('#secret')
  assert((await txt('.hero:nth-child(' + (replay.ghost + 1) + ')')).includes('恶灵'))
  assert(await page.isDisabled('#guess'))
  await click('#chapters button:has-text("暗中施法")')
  await page.waitForFunction(() => document.querySelector('#movie').currentTime > 15)
  await click('#play')
  await scrub(16.4)
  assert((await txt('#caption')).includes('我守着你'))
  assert.equal(await page.locator('#events .curse').count(), 1)
  await shot('spell')
  await page.selectOption('#filter', 'say')
  assert.equal(await page.locator('#events .curse').count(), 0)
  await click('#events .say:first-child')
  assert((await txt('#caption')).includes('走教堂'))
  await page.selectOption('#filter', 'all')
  await click('#secret')
  await scrub(27.48)
  assert(await page.isVisible('#king'))
  await shot('encounter')
  await scrub(30.34)
  await shot('raid')
  await page.selectOption('#speed', '2')
  assert.equal(await page.locator('#movie').evaluate((v) => v.playbackRate), 2)
  await click('#sound')
  assert(await page.locator('#movie').evaluate((v) => !v.muted))
  // Play through the regent's first simultaneous hit with Web Audio enabled.
  await scrub(27.06)
  await click('#play')
  await page.waitForFunction(() => document.querySelector('video').currentTime >= 27.76)
  await click('#play')
  await scrub(30.34)
  await click('#sound')
  await click('.hero:nth-child(4)')
  await page.waitForFunction(
    () =>
      document.querySelector('#world').width > 500 &&
      document.querySelector('#message').textContent === '',
  )
  assert.equal(await txt('#location'), '跟随 · ' + replay.names[3])
  await page.mouse.move(435, 310)
  await page.mouse.down()
  await page.mouse.move(500, 305, { steps: 2 })
  await page.mouse.up()
  await shot('follow')
  await click('[data-view=map]')
  assert(await page.isVisible('#map'))
  await page.setViewportSize({ width: 390, height: 844 })
  await width()
  await shot('phone-map')
  await click('[data-view=movie]')
  await scrub(4.6)
  await width()
  await shot('phone-movie')
  await scrub(59.6)
  assert(await page.isHidden('#outcome'))
  await click('#play')
  await page.waitForSelector('#outcome:not([hidden])')
  assert((await txt('#outcome p')).includes(replay.names[replay.ghost]))
  assert.equal(
    await page.locator('#events .say').count(),
    replay.events.filter((e) => e.kind === 'say').length,
  )
  assert((await txt('#verdict')).length > 0)
  await click('#again')
  await page.waitForFunction(() => document.querySelector('#movie').currentTime < 2)
  await click('#rules')
  assert(await page.isVisible('#guide'))
  await click('#guide [data-close]')
  await click('#new')
  await click('#random')
  await page.waitForFunction(() => document.querySelector('#source').textContent === '本地推演')
  await click('#play')
  assert(await page.isHidden('[data-view=movie]'))
  assert(await page.isEnabled('#guess'))
  assert(await page.isVisible('#map'))
  await click('.hero:first-child')
  await page.waitForSelector('#world:visible')
  await scrub(12.25)
  await shot('local-follow')
  await click('[data-view=map]')
  await scrub(200)
  assert(await page.isVisible('#outcome'))
  await click('#new')
  await click('#first')
  await page.waitForFunction(
    () => document.querySelector('#movie').currentTime > 0 && !document.querySelector('#movie').hidden,
  )
  assert.deepEqual(errors, [])
  console.log('桌面和手机观战、悬疑与全知、自由视角、分屏、猜测、结算、本地开局通过')
} finally {
  await browser.close()
}
