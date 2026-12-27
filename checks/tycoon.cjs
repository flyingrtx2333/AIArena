// Isolated server, local seats only, never contact a provider.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const cp = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const net = require('node:net')

async function run() {
  const listener = net.createServer()
  await new Promise((resolve) => listener.listen(0, '127.0.0.1', resolve))
  const port = listener.address().port
  await new Promise((resolve) => listener.close(resolve))
  const url = 'http://127.0.0.1:' + port
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arena-tycoon-'))
  const key = path.join(tmp, 'owner')
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('ORBIT_')))
  const server = cp.spawn(process.env.PYTHON || 'python3', ['server.py'], {
    env: {
      ...env,
      ORBIT_DB: path.join(tmp, 'main.db'),
      ORBIT_OWNER_FILE: key,
      ORBIT_PORT: String(port),
      ORBIT_PROFILES: path.join(tmp, 'profiles'),
    },
  })
  const errors = []
  server.stderr.on('data', (data) => errors.push(data.toString()))
  const get = (path) => fetch(url + '/api/games/tycoon/' + path).then((r) => r.json())
  let browser
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true })
    const desktop = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    const phone = await browser.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      reducedMotion: 'reduce',
    })
    for (const page of [desktop, phone]) {
      page.on('pageerror', (e) => errors.push(e.message))
      page.setDefaultTimeout(16000)
    }
    const shot = async (page, name) => {
      if (process.env.TYCOON_SHOTS) {
        await page.waitForTimeout(330)
        await page.screenshot({ path: path.join(process.env.TYCOON_SHOTS, name + '.png'), fullPage: true })
      }
    }
    for (let i = 0; i < 50; i++) {
      if (await get('status').catch(() => null)) break
      await desktop.waitForTimeout(100)
    }
    await desktop.addInitScript(() => {
      if (!sessionStorage.getItem('tycoon.trail'))
        sessionStorage.setItem('tycoon.trail', JSON.stringify({ seed: 1, moves: '' }))
    })
    await desktop.goto(url)
    const tycoon = desktop.locator('a[data-game=tycoon]')
    await tycoon.scrollIntoViewIfNeeded()
    await shot(desktop, 'hub')
    await tycoon.click()
    await desktop.waitForSelector('#roll')
    assert.equal(await desktop.locator('.site').count(), 44)
    await desktop.waitForSelector('#track[data-renderer="3d"][data-camera="wide"]')
    assert.equal(await desktop.locator('.site.event .art').count(), 12)
    assert.equal(await desktop.locator('.site.owned').count(), 0)
    assert.equal(await desktop.locator('.site .art').count(), 44)
    assert.equal(await desktop.getAttribute('#light', 'aria-pressed'), 'true')
    assert.equal(await desktop.isVisible('#turn-shield'), false)
    assert.equal(await desktop.innerText('#turn-reserve'), '2')
    await desktop.click('#light')
    assert.equal(await desktop.getAttribute('#light', 'aria-pressed'), 'false')
    assert.equal(await desktop.locator('#sea.night').count(), 0)
    await desktop.click('#light')
    assert.equal(await desktop.innerText('#banner'), '外圈 · 启航港')
    const position = async (i) =>
      desktop.locator('.site[data-pos="' + i + '"]').evaluate((b) => [b.style.left, b.style.top])
    const before = await position(30)
    await desktop.click('#closer')
    await desktop.waitForTimeout(285)
    assert.notDeepEqual(await position(30), before)
    await desktop.click('#wide')
    await desktop.waitForTimeout(630)
    await desktop.mouse.move(425, 396)
    await desktop.mouse.down()
    await desktop.mouse.move(588, 465, { steps: 7 })
    await desktop.mouse.up()
    await desktop.waitForTimeout(100)
    assert.notDeepEqual(await position(30), before)
    assert.equal(await desktop.locator('dialog[open]').count(), 0)
    await desktop.click('#wide')
    await desktop.waitForTimeout(620)
    // The DOM labels stay upright, but hit testing follows the 3D geometry.
    const misses = await desktop.locator('.site').evaluateAll((sites) =>
      sites
        .filter((site) => {
          const r = site.getBoundingClientRect()
          return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.site') !== site
        })
        .map((site) => site.dataset.pos),
    )
    assert.deepEqual(misses, [])
    assert.ok(await desktop.locator('h1 img').evaluate((image) => image.naturalWidth > 0))
    await desktop.hover('[data-pos="1"]')
    assert.equal(await desktop.getAttribute('.site.partner', 'data-pos'), '2')
    await desktop.mouse.move(15, 20)
    await shot(desktop, 'start')
    await desktop.click('#cast')
    assert.equal(await desktop.locator('#figures button').count(), 18)
    await desktop.click('[data-actor="gemini"]')
    assert.match(await desktop.innerText('[data-seat="A"]'), /Gemini/)
    await desktop.click('#follow')
    await desktop.waitForSelector('#track[data-camera=follow]')
    await desktop.click('#roll')
    await desktop.waitForSelector('#toss')
    assert.equal(await desktop.locator('#toss .die').count(), 6)
    await desktop.waitForSelector('#deal:visible')
    assert.equal(await desktop.locator('#toss').count(), 0)
    await desktop.click('[data-boost="1"]')
    assert.equal(await desktop.getAttribute('[data-boost="1"]', 'aria-pressed'), 'true')
    await desktop.click('[data-cross="1"]')
    await desktop.waitForSelector('[data-key="H"]')
    await desktop.click('[data-boost="0"]')
    await desktop.waitForSelector('#track[data-camera=path]')
    await desktop.waitForFunction(() => document.querySelectorAll('.site.along').length === 6)
    await desktop.waitForSelector('.site.along[data-pos="30"]')
    assert.equal(await desktop.innerText('#deal .offer strong'), '内圈 · 花见桥')
    await desktop.waitForTimeout(510)
    const landing = await desktop.locator('[data-pos="30"]').boundingBox()
    assert.ok(landing.y + landing.height < (await desktop.locator('#deal').boundingBox()).y)
    assert.equal((await desktop.innerText('#deal .balance b')).trim(), '1,500')
    await shot(desktop, 'crossing')
    await desktop.evaluate(() => {
      const track = document.querySelector('#track')
      window.turns = [track.dataset.focus]
      new MutationObserver(() => {
        if (window.turns.at(-1) !== track.dataset.focus) window.turns.push(track.dataset.focus)
      }).observe(track, { attributeFilter: ['data-focus'] })
    })
    await desktop.click('[data-key="F"]')
    await desktop.waitForSelector('#track[data-camera=follow][data-focus=A]')
    await desktop.waitForSelector('#roll')
    await desktop.waitForTimeout(560)
    assert.deepEqual(await desktop.evaluate(() => window.turns), ['A', 'B', 'C', 'D', 'A'])
    const tile = await desktop.locator('[data-pos="30"]').boundingBox()
    const track = await desktop.locator('#track').boundingBox()
    assert.ok(Math.abs(tile.x + tile.width / 2 - track.x - track.width / 2) < 4)
    assert.ok(Math.abs(tile.y + tile.height / 2 - track.y - track.height / 2) < track.height * 0.1)
    assert.match(await desktop.innerText('#log'), /驶入内圈/)
    assert.equal(await desktop.innerText('#beacon'), 'A')
    assert.equal(await desktop.innerText('#banner'), '内圈 · 花见桥')
    assert.equal(await desktop.locator('.site.owned').count(), 4)
    assert.equal(await desktop.locator('.site.along').count(), 0)
    assert.equal(await desktop.innerText('[data-seat="D"] .total small'), '拿铁街')
    await shot(desktop, 'follow')
    await desktop.click('#map')
    await desktop.waitForSelector('#track[data-camera=wide]')
    await desktop.waitForTimeout(650)
    await desktop.waitForSelector('#roll')
    assert.equal(await desktop.locator('#log .entry').count(), 4)
    await desktop.click('.site[data-pos="1"]')
    await desktop.waitForSelector('dialog[open]')
    assert.equal(await desktop.locator('#sheet tbody tr').count(), 3)
    await desktop.click('#pair')
    assert.equal(await desktop.innerText('#sheet-title'), '风铃巷')
    assert.equal(await desktop.getAttribute('#pair', 'data-site'), '1')
    await desktop.keyboard.press('Escape')
    await desktop.click('#light')
    await desktop.reload()
    await desktop.waitForSelector('[data-pos="30"].owned')
    assert.equal(await desktop.getAttribute('#light', 'aria-pressed'), 'false')
    await desktop.click('#light')
    assert.match(await desktop.getAttribute('[data-pos="30"]', 'title'), /A 的地产/)
    await desktop.waitForSelector('#roll')
    assert.equal(await desktop.locator('#log .entry').count(), 4)
    await phone.addInitScript(() => {
      if (!sessionStorage.getItem('tycoon.trail'))
        sessionStorage.setItem('tycoon.trail', JSON.stringify({ seed: 2026, moves: '' }))
    })
    await phone.goto(url + '/games/tycoon')
    await phone.waitForSelector('#roll')
    await phone.waitForSelector('#track[data-renderer="3d"]')
    await phone.click('#rules')
    await phone.click('#close')
    for (let turn = 0; turn < 20; turn++) {
      if (turn === 11) {
        await phone.waitForSelector('[data-pos="16"].owned.beside.detail')
        const houseTile = await phone.locator('[data-pos="16"]').boundingBox()
        const price = await phone.locator('[data-pos="16"] small').boundingBox()
        assert.ok(price.x > houseTile.x + houseTile.width * 0.4)
        await shot(phone, 'mobile')
      }
      await phone.click('#roll')
      const key = 'BBBBDACAADB'[turn] || 'A'
      if ('CD'.includes(key)) await phone.click('[data-boost="1"]')
      if (turn === 0) await shot(phone, 'deal')
      await phone.click('[data-key="' + key + '"]')
    }
    await phone.waitForSelector('#again')
    await phone.waitForFunction(() => performance.getEntriesByType('resource').some(
      r => /\/bubble\/cast\/[a-z-]+\.webp$/.test(r.name) && r.decodedBodySize > 0))
    await shot(phone, 'end')
    await phone.click('#again')
    await phone.waitForSelector('#roll')
    assert.equal(await phone.locator('#log .entry').count(), 0)
    assert.equal((await get('status')).matches[0].latest, 0)
    const denied = await phone.request.post(url + '/api/games/tycoon/control', {
      data: { action: 'play' },
      headers: { Origin: url },
    })
    assert.equal(denied.status(), 403)
    await desktop.goto(url)
    await require('./owner.cjs')(desktop, key)
    await desktop.goto(url + '/games/tycoon')
    await desktop.click('#btn-new')
    await desktop.selectOption('#nm-rounds', '10')
    await desktop.fill('#nm-seed', '6604')
    assert.equal(await desktop.locator('[data-pick]').count(), 4)
    await desktop.click('#btn-start-match')
    await desktop.waitForSelector('#btn-play')
    await desktop.click('#btn-play')
    await desktop.waitForFunction(() => document.querySelector('#btn-play').textContent === '继续对局')
    await desktop.click('#btn-step')
    await desktop.waitForFunction(() => +document.querySelector('#scrub').value >= 2)
    await desktop.click('#btn-speed')
    await desktop.click('.ar-speed-menu [data-rate="2"]')
    await desktop.waitForFunction(() => document.querySelector('#btn-speed').textContent === '2×')
    await desktop.click('#btn-speed')
    await desktop.click('.ar-speed-menu [data-rate="4"]')
    await desktop.waitForFunction(() => document.querySelector('#btn-speed').textContent === '4×')
    await desktop.click('#btn-play')
    await desktop.waitForFunction(() => +document.querySelector('#scrub').value >= 21)
    await shot(desktop, 'match')
    await desktop.waitForFunction(() => document.querySelector('#btn-play')?.textContent === '重播')
    await desktop.click('#btn-matches')
    await desktop.waitForSelector('[data-replay="2"]')
    await desktop.keyboard.press('Escape')
    await desktop.locator('#scrub').fill('23')
    await desktop.waitForFunction(() => document.querySelector('#mode').textContent.includes('23/40'))
    await desktop.click('#btn-usage')
    await desktop.waitForSelector('#shared-usage-modal:visible')
    const result = (await get('status')).matches[0]
    const calls = (await get('calls?id=2')).rows
    assert.ok(result.result)
    assert.equal(result.usage.tokens, 0)
    assert.ok(calls.length > 0 && calls.length <= result.latest)
    assert.equal(new Set(calls.map((c) => c.turn)).size, calls.length)
    const hub = await fetch(url + '/api/hub/summary').then((r) => r.json())
    assert.equal(hub.recent[0].game, 'tycoon')
    assert.equal(hub.leaderboard.find((r) => r.model_key === 'local').matches_breakdown.tycoon, 4)
    await phone.goto(url + '/games/tycoon?match=2&replay')
    await phone.click('#btn-step')
    await phone.waitForFunction(() => document.querySelector('#scrub').value === '1')
    await phone.click('#btn-live')
    await phone.waitForFunction(() => document.querySelector('#btn-play').textContent === '重播')
    await phone.click('#btn-first')
    await phone.waitForFunction(() => document.querySelector('#scrub').value === '0')
    await phone.click('#btn-play')
    await phone.waitForFunction(() => +document.querySelector('#scrub').value > 0)
    await phone.click('#btn-play')
    // The board marker stays compact. The replay caption names the same commander.
    await phone.waitForFunction(
      (names) => {
        const active = document.querySelector('#beacon').textContent
        return document.querySelector('#banner').textContent.startsWith(names[active] + ' · ')
      },
      { A: '蓝色大肥鱼', B: 'Grok', C: 'GPT', D: 'Gemini' },
    )
    await shot(phone, 'replay')
    await phone.click('#practice')
    await phone.waitForSelector('#roll')
    await phone.click('#practice')
    await phone.waitForSelector('#btn-play')
    assert.equal((await get('status')).matches[0].latest, result.latest)
    assert.deepEqual(errors, [])
    console.log('Tycoon E2E passed', result.latest, 'moves,', calls.length, 'local decisions')
  } finally {
    server.kill()
    fs.rmSync(tmp, { force: true, recursive: true })
    if (browser) {
      await Promise.all(browser.contexts().map((context) => context.close()))
      await browser.close()
    }
  }
}
run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
