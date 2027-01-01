import { strict as assert } from 'node:assert'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { createInterface } from 'node:readline'
import { after, before, test } from 'node:test'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from 'playwright'
import signIn from './owner.cjs'
import { models } from '../public/games/newworld/inhabitants.js'

let host, browser, url, dir, session
const card = '#all-games a[data-game="newworld"]'
const launch = card + '[href="/games/newworld"]'

before(async () => {
  mkdirSync('.worktrees', { recursive: true })
  dir = mkdtempSync(resolve('.worktrees/newworld-browser-'))
  const listener = createServer().listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const port = listener.address().port
  await new Promise((done) => listener.close(done))
  const env = {
    PATH: process.env.PATH,
    HOME: dir,
    ORBIT_PORT: String(port),
    ORBIT_OWNER_FILE: dir + '/owner',
    ORBIT_PROFILES: dir + '/profiles.json',
    ORBIT_DB: dir + '/arena.sqlite',
    ORBIT_MODEL_PATH: dir + '/models',
    ORBIT_PACK: '0',
  }
  host = spawn(process.env.PYTHON || 'python3', ['server.py'], { env, stdio: ['ignore', 'pipe', 'inherit'] })
  const lines = createInterface({ input: host.stdout })
  url = 'http://127.0.0.1:' + port
  await Promise.race([
    new Promise((done) =>
      lines.on('line', (line) => {
        if (line === url) done()
      }),
    ),
    once(host, 'exit').then(() => {
      throw Error('Arena startup failed')
    }),
  ])
  browser = await chromium.launch({ channel: 'chrome' })
  const p = await browser.newPage()
  p.setDefaultTimeout(10000)
  await p.goto(url)
  await p.waitForSelector(card + '[aria-disabled="true"]')
  await signIn(p, env.ORBIT_OWNER_FILE)
  await p.waitForSelector(launch)
  session = await p.context().storageState()
  await p.close()
})
after(async () => {
  await browser?.close()
  if (host && host.exitCode === null && !host.signalCode) {
    const exited = once(host, 'exit')
    host.kill()
    await exited
  }
  if (dir) rmSync(dir, { recursive: true, force: true })
})

async function open(t, options = {}) {
  const page = await browser.newPage({ storageState: session, reducedMotion: 'reduce', ...options })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400 && r.url().includes('/games/newworld')) errors.push(r.url())
  })
  t.after(async () => {
    await page.close()
    assert.deepEqual(errors, [])
  })
  await page.goto(url + '/#all-games')
  await page.click('#game-categories [value="casual"]')
  await page.fill('#game-search', '宇宙')
  await page.click(launch)
  await page.waitForURL(url + '/games/newworld')
  await ready(page, 0)
  return page
}
function ready(page, progress) {
  return page.waitForFunction(
    (p) =>
      document.querySelector('#timeline').style.getPropertyValue('--fill') === p * 100 + '%' &&
      document.getElementById('era').textContent !== '正在复算',
    progress,
  )
}
async function jump(page, label, progress) {
  await page.locator('#epochs').getByText(label, { exact: true }).click()
  await ready(page, progress)
}
const saves = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('newworld.v1')))

test('play, pause, change speed, perturb the field, undo and restore a save', async (t) => {
  const p = await open(t)
  assert.equal(await p.textContent('#era'), '大爆炸')
  await p.click('#speed')
  assert.equal(await p.textContent('#speed'), '2×')
  await p.click('#toggle')
  await p.waitForFunction(() => document.getElementById('scrub').value > 5)
  await p.click('#toggle')
  assert.equal(await p.getAttribute('#toggle', 'aria-label'), '播放')
  await jump(p, '1 亿年', 0.535)
  await p.click('[data-act="1"]')
  await p.mouse.click(640, 360)
  await p.waitForSelector('#marker')
  await jump(p, '10 亿年', 0.71)
  const changed = await p.textContent('#actual')
  const control = await p.textContent('#control')
  assert.notEqual(changed.split(' ')[1], control.split(' ')[1])
  assert.equal((await saves(p))[0].events.length, 1)
  await p.click('#undo')
  await p.waitForFunction(
    (previous) =>
      document.getElementById('era').textContent !== '正在复算' &&
      document.querySelector('#actual').textContent !== previous,
    changed,
  )
  assert.equal((await p.textContent('#actual')).split(' ')[1], control.split(' ')[1])
  assert.equal((await saves(p))[0].events.length, 0)
  await p.click('[data-act="-1"]')
  await p.mouse.click(600, 310)
  await jump(p, '今日尺度', 1)
  const peak = await p.textContent('#peak')
  await p.reload()
  await ready(p, 1)
  assert.equal(await p.textContent('#peak'), peak)
  assert.equal(await p.locator('#events .out').count(), 1)
  await p.click('#config')
  await p.fill('#seed', '123456789')
  await p.locator('#amplitude').press('Home')
  await p.click('#begin')
  await p.waitForFunction(
    () =>
      document.getElementById('scrub').value > 0 &&
      document.getElementById('identity').textContent === '#123456789',
  )
  await jump(p, '今日尺度', 1)
  assert.equal(await p.textContent('#peak'), '1.00×')
  assert.equal((await saves(p)).length, 2)
  await p.click('#library')
  await p.locator('#archives article').last().locator('button').first().click()
  await p.waitForFunction((peak) => document.getElementById('peak').textContent === peak, peak)
  assert.equal((await saves(p))[0].settings.seed, 4216)
  await p.click('#restart')
  await p.waitForFunction(() => document.getElementById('scrub').value < 500)
})

test('mobile layout, density map, touch, camera, queued impulse and compact landscape', async (t) => {
  const p = await open(t, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  await p.tap('#map')
  assert.equal(await p.getAttribute('#map', 'aria-pressed'), 'true')
  await p.tap('#plus')
  await p.waitForFunction(() => document.getElementById('zoom').textContent === '1.3×')
  await p.tap('[data-act="1"]')
  await p.touchscreen.tap(155, 240)
  assert.equal((await saves(p))[0].events[0].tick, 0)
  await p.tap('#zoom')
  await p.tap('#create')
  await p.fill('#seed', '987654321')
  await p.tap('#begin')
  await jump(p, '复合时期', 0.345)
  assert.ok((await p.textContent('#peak')).endsWith('×'))
  await p.mouse.move(100, 200)
  await p.mouse.down()
  await p.mouse.move(205, 280, { steps: 4 })
  await p.mouse.up()
  assert.equal((await saves(p))[0].events.length, 0)
  for (const [width, height] of [
    [390, 844],
    [320, 640],
    [640, 320],
    [844, 390],
  ]) {
    await p.setViewportSize({ width, height })
    const clipped = await p.evaluate(() =>
      [...document.querySelectorAll('main button')]
        .filter((b) => {
          const r = b.getBoundingClientRect()
          if (!r.width) return false
          return (
            r.left < 0 ||
            r.right > innerWidth + 1 ||
            r.top < 0 ||
            r.bottom > innerHeight + 1 ||
            !b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
          )
        })
        .map((b) => b.id || b.textContent),
    )
    assert.deepEqual(clipped, [], width + 'px')
  }
})

test('the lobby launches separate games and returns to the same directory', async (t) => {
  const p = await open(t)
  await jump(p, '今日尺度', 1)
  const peak = await p.textContent('#peak')
  assert.ok(parseFloat(peak) > 100)
  await p.click('#home')
  await p.waitForURL(url + '/#all-games')
  await p.waitForSelector(launch)
  await p.click('#game-categories [value="casual"]')
  assert.equal(await p.locator(card + ' .game-players').textContent(), '单人')
  const wilds = p.locator('#all-games a[data-game="wilds"]')
  assert.equal(await wilds.getAttribute('href'), '/games/wilds')
  assert.ok(await wilds.isVisible())
  await p.click(launch)
  await ready(p, 1)
  assert.equal(await p.textContent('#peak'), peak)
})

async function stage(page, level) {
  await page.waitForSelector('#travel[data-level="' + level + '"]:not([hidden])')
}
test('galaxy, solar system, landing, individual memory and an alternate history in the same lobby save', async (t) => {
  const p = await open(t)
  const badAssets = []
  p.on('response', (r) => {
    if (r.url().includes('/planets/') && r.status() >= 400) badAssets.push(r.url())
  })
  await p.click('#journey')
  await stage(p, 'galaxy')
  assert.equal(await p.locator('#galaxies option').count(), 3)
  await p.locator('#collapse').press('End')
  await p.waitForFunction(() => document.getElementById('where').textContent.startsWith('137.9'))
  await p.click('#nextStage')
  await stage(p, 'solar')
  await p.click('#nextStage')
  await stage(p, 'earth')
  await p.locator('#sites button').nth(1).click()
  await p.click('#nextStage')
  await stage(p, 'land')
  assert.deepEqual(await p.locator('#roster button').allTextContents(), ['Kimi', 'DeepSeek'])
  const calls = []
  await p.route('**/api/games/newworld/plan', async (route) => {
    calls.push(route.request().postDataJSON())
    const { seat, turn } = calls.at(-1)
    if (seat === 1 && calls.filter((x) => x.seat === 1).length === 1)
      return route.fulfill({ json: { error: '临时中断' } })
    const action = {
      steps: [seat ? { s: 2, move: [1, 0] } : { pitch: 42, left: [0.4, 0.6, 0.7] }],
      say: seat ? '' : '早安',
    }
    await route.fulfill({ json: { turn, seat, model: models[seat], action } })
  })
  await p.locator('#roster button').nth(1).click()
  await p.click('#rate')
  await p.click('#rate')
  const before = await p.innerText('#where')
  await p.waitForFunction(() => document.querySelector('#retina').naturalWidth === 640)
  await p.click('#eyeView')
  assert.equal(await p.getAttribute('#travel', 'data-eyes'), 'on')
  assert.ok(await p.isHidden('#placeNames'))
  await p.click('#eyeView')
  assert.equal(await p.getAttribute('#travel', 'data-eyes'), 'off')
  const senses = await p.textContent('#sensationList')
  const body = await p.innerText('#vitals')
  assert.match(await p.innerText('#weather'), /°C/)
  await p.selectOption('#rounds', '3')
  await p.click('#think')
  await p.waitForSelector('#facts.error')
  const view = calls.find((c) => c.seat === 1)
  assert.equal(body, view.body.join(' · '))
  assert.ok(view.surroundings.every((s) => senses.includes(s)))
  assert.ok(!('sight' in view))
  assert.ok(view.hands.length === 2)
  assert.ok(view.frame.startsWith('data:image/jpeg;base64,') && view.frame.length > 8000)
  assert.equal(view.frame === (await p.getAttribute('#retina', 'src')), true)
  assert.equal(view.frame === calls.find((c) => c.seat === 0).frame, false)
  assert.equal(await p.evaluate(() => localStorage.getItem('newworld.v1').includes('base64')), false)
  assert.ok(!('time' in view))

  assert.equal(await p.innerText('#think'), '重试 DeepSeek')
  assert.equal(await p.innerText('#where'), before)
  assert.ok(!(await p.textContent('#voices')).includes('早安'))
  assert.equal(calls.length, 2)
  await p.reload()
  await stage(p, 'land')
  assert.equal(await p.innerText('#think'), '重试 DeepSeek')
  await p.click('#think')
  await p.waitForFunction(() => document.querySelector('#facts').textContent.includes('已行动 1 轮'))
  assert.deepEqual(calls.map((x) => x.seat).sort(), [0, 1, 1])
  assert.ok(calls.every((x) => x.turn === 1 && x.memory.length === 0))
  assert.match(await p.innerText('#walked'), /1.0 米/)
  await p.click('#physiology summary')
  assert.match(await p.textContent('#budget div:first-child'), /水分缺口.*→.*ml/)
  assert.ok(!JSON.stringify(calls).includes('水分缺口'))
  await p.click('#physiology summary')
  await p.click('#notebook summary')
  assert.ok(await p.isVisible('#sketch'))
  const bounds = await p.locator('#person').boundingBox()
  const info = await p.locator('.journeyInfo').boundingBox()
  assert.ok(bounds.y + bounds.height < info.y)
  const first = await p.textContent('#memories')
  assert.match(first, /听见有人说「早安」/)
  await p.reload()
  await stage(p, 'land')
  await p.waitForSelector('#memories div')
  assert.equal(await p.innerText('#who'), 'DeepSeek')
  assert.equal(await p.textContent('#memories'), first)
  assert.equal(await p.innerText('.stageCaption'), '东亚 · 江南')
  assert.equal(await p.getAttribute('#run', 'aria-label'), '播放')
  assert.equal(await p.textContent('#rate'), '5×')
  assert.equal(calls.length, 3)
  await p.selectOption('#rounds', '3')
  await p.click('#think')
  await p.waitForFunction(() => document.querySelector('#facts').textContent.includes('已行动 4 轮'))
  assert.equal(calls.length, 9)
  assert.equal(
    calls.find((x) => x.turn === 2 && x.seat === 1).memory.some((n) => n.includes('听见有人')),
    true,
  )
  await p.click('[data-level=universe]')
  await ready(p, 1)
  await jump(p, '1 亿年', 0.535)
  await p.click('[data-act="1"]')
  await p.mouse.click(640, 360)
  await p.click('#journey')
  await stage(p, 'galaxy')
  await p.click('#nextStage')
  await p.click('#nextStage')
  await stage(p, 'earth')
  assert.match(await p.textContent('#nextStage'), /登陆/)
  await p.click('[data-level=universe]')
  await ready(p, 1)
  await p.click('#undo')
  await p.click('#journey')
  await stage(p, 'galaxy')
  await p.click('#nextStage')
  await p.click('#nextStage')
  await stage(p, 'earth')
  assert.match(await p.textContent('#nextStage'), /继续/)
  await p.click('#nextStage')
  await stage(p, 'land')
  assert.equal(await p.innerText('.stageCaption'), '东亚 · 江南')
  await p.click('#hall')
  await p.waitForSelector(launch)
  assert.deepEqual(badAssets, [])
})

test('a mobile observer can land and follow both residents from the lobby', async (t) => {
  const p = await open(t, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  await p.tap('#journey')
  await stage(p, 'galaxy')
  await p.selectOption('#galaxies', '1')
  await p.tap('#nextStage')
  await stage(p, 'solar')
  await p.tap('#nextStage')
  await stage(p, 'earth')
  await p.tap('#nextStage')
  await stage(p, 'land')
  for (const [width, height] of [
    [390, 844],
    [320, 640],
    [640, 320],
  ]) {
    await p.setViewportSize({ width, height })
    const box = await p.locator('#think').boundingBox()
    assert.ok(box.x >= 0 && box.x + box.width <= width && box.y + box.height <= height)
    for (const b of await p.locator('#roster button').all()) {
      if ((await b.getAttribute('aria-pressed')) !== 'true') await b.tap()
      assert.equal(await p.innerText('#who'), await b.innerText())
    }
    await p.tap('#notebook summary')
    assert.ok(await p.isVisible('#sketch'))
    await p.tap('#notebook summary')
    await p.tap('#overview')
    assert.ok(await p.locator('#person').isHidden())
  }
  await p.tap('#up')
  await stage(p, 'earth')
})

test('a six-person save is archived on landing and stopping a batch leaves only the current turn', async (t) => {
  const p = await open(t)
  const requests = []
  await p.route('**/api/games/newworld/plan', async (route) => {
    const { turn, seat } = route.request().postDataJSON()
    requests.push({ turn, seat })
    await route.fulfill({
      json: { turn, seat, model: models[seat], action: { steps: [{ s: 1 }], say: '' } },
    })
  })
  await p.click('#journey')
  await stage(p, 'galaxy')
  for (const level of ['solar', 'earth', 'land']) {
    await p.click('#nextStage')
    await stage(p, level)
  }
  assert.equal(requests.length, 0)
  // Install the legacy fixture after the old page has performed its pagehide save.
  await p.addInitScript(() => {
    const worlds = JSON.parse(localStorage.getItem('newworld.v1'))
    const camp = Object.values(worlds[0].paths[0].camps)[0]
    delete camp.version
    camp.people = Array.from({ length: 6 }, (_, i) => ({ name: '旧居民' + i, notes: ['过去的事'] }))
    localStorage.setItem('newworld.v1', JSON.stringify(worlds))
  })
  await p.reload()
  await stage(p, 'earth')
  await p.click('#nextStage')
  await stage(p, 'land')
  assert.equal(await p.locator('#roster button').count(), 2)
  const preserved = await p.evaluate(() => {
    const path = JSON.parse(localStorage.getItem('newworld.v1'))[0].paths[0]
    return Object.values(path.legacyCamps)[0].people[5].notes[0]
  })
  assert.equal(preserved, '过去的事')
  await p.selectOption('#rounds', '10')
  await p.click('#think')
  await p.getByRole('button', { name: /停止 · 余 9 轮/ }).click()
  await p.click('#rate')
  await p.click('#rate')
  await p.waitForFunction(() => document.querySelector('#facts').textContent.includes('已行动 1 轮'))
  assert.equal(requests.length, 2)
  assert.ok(requests.every((r) => r.turn === 1))
})
