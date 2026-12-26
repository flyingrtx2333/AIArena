// Isolated accounts, no provider keys and no shared games.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { spawn } = require('node:child_process')
const path = require('node:path')
const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'rooms-'))
const env = {
  ...process.env,
  ORBIT_PORT: '19562',
  ORBIT_SHARE: '0',
  ORBIT_OWNER_FILE: path.join(tmp, 'owner'),
  ORBIT_DB: path.join(tmp, 'arena.db'),
  ORBIT_MODEL_PATH: path.join(tmp, 'empty'),
  ORBIT_PROFILES: path.join(tmp, 'profiles'),
}
for (const k of Object.keys(env)) {
  if (/^ORBIT_.+_DB$|^ORBIT_(EDGE_PORT|PUBLIC_HOST)$/.test(k)) delete env[k]
}
// Populate only the isolated picker. Never start a game with these fixtures.
fs.writeFileSync(
  env.ORBIT_PROFILES,
  JSON.stringify({
    flyingrtx: {
      token: 'fixture',
      models: ['dashscope:qwen3-35b-a3b', 'deepseek-v4.1-flash', 'hy4-flash', 'glm-5.4'],
    },
    openai: { token: 'fixture', models: ['gpt-6-luna'] },
    gemini: { token: 'fixture', models: ['gemini-3.5-flash-lite'] },
  }),
)
const base = 'http://127.0.0.1:' + env.ORBIT_PORT
const proof = 'evidence/rooms'
fs.mkdirSync(proof, { recursive: true })
const shot = (p, name) => p.screenshot({ path: path.join(proof, name + '.jpg'), quality: 90 })
const api = (p, data, url = '/api/rooms') => p.request.post(base + url, { data, headers: { Origin: base } })

async function noSeatCodes(p) {
  assert.doesNotMatch(
    await p.locator('body').innerText(),
    /(?<![a-zA-Z0-9_])(?!(?:AI|ID)(?![a-zA-Z0-9_]))[A-L]+(?![a-zA-Z0-9_])/,
  )
}

async function junqi(host, guest, browser, errors) {
  await host.goto(base + '/games/junqi')
  await host.waitForSelector('#human:visible')
  assert.equal(await host.locator('#btn-rooms').count(), 0)
  assert.equal(await host.locator('#human').getAttribute('aria-label'), '真人 VS AI')
  for (const width of [320, 390, 768, 1024, 1152, 1280, 1440]) {
    await host.setViewportSize({ width, height: 900 })
    const overflow = await host.evaluate(() => document.querySelector('header').scrollWidth - innerWidth)
    assert.ok(overflow <= 1, 'junqi header ' + width + ' overflows ' + overflow)
  }
  await host.waitForTimeout(500)
  await shot(host, 'junqi-entry')
  const nativeBoard = await host.locator('#board').elementHandle()
  await host.click('#human')
  await host.waitForSelector('#room-panel:visible')
  assert.ok(await nativeBoard.evaluate((b) => b === document.querySelector('#board')))
  assert.equal(new URL(host.url()).pathname, '/games/junqi')
  const id = new URL(host.url()).searchParams.get('room')
  const read = async (p) => (await api(p, { id, action: 'read' })).json()
  await host.click('[data-room=rename]')
  await host.fill('#rename-seat input', '南风')
  await host.click('#rename-seat button:first-of-type')
  await host.getByText('南风', { exact: true }).first().waitFor()
  await host.click('#roster [data-side=B] button')
  await host.waitForSelector('#shared-model-picker:visible')
  await host.click('[data-mp=provider][data-id=flyingrtx]')
  await shot(host, 'junqi-picker')
  await host.click('[data-mp=pick][data-key="flyingrtx|dashscope:qwen3-35b-a3b"]')
  await host.waitForSelector('#room-panel [data-model=B] i[style*=qwen]')
  await host.click('#room-panel [data-model=D]')
  await host.click('[data-mp=provider][data-id=gemini]')
  await host.click('[data-mp=pick][data-key="gemini|gemini-3.5-flash-lite"]')
  await host.waitForSelector('#room-panel [data-model=D] i[style*=gemini]')
  await shot(host, 'junqi-create')
  const west = await browser.newPage(),
    east = await browser.newPage()
  const players = [host, west, guest, east]
  for (const p of [west, east]) {
    p.setDefaultTimeout(9000)
    p.on('pageerror', (e) => errors.push(e.message))
  }
  for (const [p, side, name] of [
    [guest, 'C', '七七'],
    [east, 'D', '东海'],
    [west, 'B', '白露'],
  ]) {
    const chair = '#room-panel [data-side=' + side + '] '
    if (p === guest) {
      await host.click(chair + '[data-model]')
      await host.click('[data-mp=seat][data-index="1"]')
    } else await host.click(chair + '[data-room=reserve]')
    await host.waitForSelector(chair + '[data-room=copy]')
    assert.ok(await host.isDisabled('#room-go'))
    if (p === guest) {
      await host.waitForTimeout(550)
      await shot(host, 'junqi-reserved')
      await host.setViewportSize({ width: 390, height: 844 })
      await shot(host, 'junqi-small')
      await host.click('#room-panel [data-model=B]')
      await host.waitForSelector('[data-mp=seat]')
      await shot(host, 'junqi-picker-small')
      await host.keyboard.press('Escape')
      await host.setViewportSize({ width: 1440, height: 900 })
    }
    await host.click(chair + '[data-room=copy]')
    const invite = await host.evaluate(() => window.copied)
    assert.ok(invite.startsWith(base + '/games/junqi?room=' + id + '#invite='))
    await p.goto(invite)
    await p.fill('#take-seat [name=name]', name)
    assert.equal(await p.locator('#take-seat h2').innerText(), '加入' + { B: '西', C: '北', D: '东' }[side] + '军')
    if (p === guest) {
      await p.waitForTimeout(850)
      await shot(p, 'junqi-invite')
    }
    await p.click('#room-go')
    await p.waitForSelector('[data-room=ready]')
    assert.ok(!p.url().includes('#invite'))
    await host.waitForSelector(chair + '[data-room=remove]')
    assert.equal((await read(p)).me, side)
    if (p === guest) {
      await noSeatCodes(host)
      await noSeatCodes(guest)
      assert.equal(await host.locator('#room-panel select').count(), 0)
      assert.equal(await host.locator('#room-panel .model-logo').count(), 2)
      assert.equal(await guest.locator('[data-model]').count(), 0)
      await host.waitForSelector('#notice', { state: 'hidden' })
      const piece = await host.locator('.concealed .piece').first().boundingBox()
      assert.ok(piece.width > piece.height, 'room buttons must not squeeze pieces')
      await shot(host, 'junqi-lobby')
      await shot(guest, 'junqi-mobile-lobby')
    }
  }
  assert.deepEqual((await read(host)).models, {})
  for (const p of [host, guest]) {
    await p.goto(base + '/games/junqi')
    await p.click('#human')
    await p.waitForSelector('#room-panel:visible')
    assert.equal(new URL(p.url()).searchParams.get('room'), id)
  }
  for (const p of players.slice(1)) {
    await p.reload()
    await p.click('[data-room=ready]')
    await p.getByText('取消准备', { exact: true }).waitFor()
  }
  await host.click('[data-room=start]:enabled')
  for (const [j, p] of players.entries()) {
    await p.waitForSelector('#start')
    assert.equal(await p.locator('.occupied:not(.concealed)').count(), 25)
    assert.equal(await p.locator('.concealed').count(), 75)
    const origin = 30 * j
    const tile = (i) => p.locator('.cell[data-index="' + (origin + i) + '"]')
    assert.ok((await tile(26).boundingBox()).y > (await tile(0).boundingBox()).y, 'own HQ at bottom ' + j)
    await p.click('#shuffle')
    await p.waitForSelector('#orders', { state: 'hidden' })
    assert.equal(await tile(0).getAttribute('data-piece'), 'ABCD'[j] + '师长')
    if (p === guest) {
      await shot(p, 'junqi-deploy')
      await p.click('#zoom')
      await shot(p, 'junqi-zoom')
      await p.click('#zoom')
    }
    await tile(0).click()
    await tile(0).and(p.locator('.selected')).waitFor()
    await tile(4).click()
    assert.match(await tile(0).getAttribute('data-piece'), /军长$/)
    await p.click('#start')
    await p.waitForSelector('#start', { state: 'hidden' })
    if (!j) {
      await host.reload()
      await host.getByText('布阵已锁定', { exact: true }).waitFor()
      assert.equal(await tile(0).getAttribute('data-piece'), 'A军长')
    }
  }
  for (const [j, p] of players.entries()) {
    await p.getByText('轮到你行军', { exact: true }).waitFor()
    await p.locator('.cell.possible').first().click()
    await p.waitForSelector('.cell.move')
    await p.waitForSelector('#orders', { state: 'hidden' })
    if (p === host) await shot(host, 'junqi-table')
    if (p === guest) await shot(guest, 'junqi-mobile')
    await noSeatCodes(p)
    await p.locator('.cell.move').first().click()
    await p.waitForFunction(() => document.querySelector('#headline').textContent !== '轮到你行军')
    assert.equal((await read(p)).state.turn, j + 1)
  }
  await host.getByText('轮到你行军', { exact: true }).waitFor()
  await host.waitForTimeout(400)
  await shot(host, 'junqi-moves')
  await noSeatCodes(host)
  await host.click('#restart')
  await host.click('[data-room=close]')
  await host.waitForSelector('#human:visible')
  await west.close()
  await east.close()
  await guest.goto(base)
  // Fresh table with a west-side host, controlled by the usual model picker.
  await host.click('#human')
  await host.click('#room-panel [data-model=B]')
  await host.click('[data-mp=seat][data-index="0"]')
  await host.waitForSelector('#room-panel [data-model=A]')
  const changed = new URL(host.url()).searchParams.get('room')
  const swapped = await (await api(host, { action: 'read', id: changed })).json()
  assert.ok(swapped.owner && swapped.me === 'B' && swapped.seats.B.host)
  assert.deepEqual(swapped.models, { A: 'local', C: 'local', D: 'local' })
  await host.click('[data-room=start]')
  await host.waitForSelector('#start:visible')
  await host.click('#start')
  await host.getByText('轮到你行军', { exact: true }).waitFor()
  await host.locator('.cell.possible[data-side=B]').first().click()
  await host.locator('.cell.move').first().click()
  await host.waitForFunction(() => document.querySelector('#counter').textContent === '5 / 200 步')
  await host.getByText('轮到你行军', { exact: true }).waitFor()
  await host.waitForTimeout(850)
  await shot(host, 'junqi-solo')
  await host.click('#restart')
  await host.waitForSelector('[data-room=close]')
  await host.click('[data-room=close]')
  await host.waitForSelector('#human:visible')
  await host.goto(base)
  await host.click('[data-game=junqi]')
  await host.waitForSelector('#btn-rooms:visible')
  assert.deepEqual(errors, [])
  console.log('Junqi 4 players passed')
}

async function run() {
  const server = spawn(process.env.PYTHON || 'python3', ['-u', 'server.py'], {
    env,
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  let browser, host, guest
  try {
    await new Promise((ok, fail) => {
      server.stdout.on('data', (b) => {
        if (b.toString().includes(base)) ok()
      })
      server.on('exit', () => fail(Error('server stopped')))
      server.on('error', fail)
    })
    browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
    host = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await host.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text) => {
            window.copied = text
          },
        },
      })
    })
    guest = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    const errors = []
    for (const p of [host, guest]) {
      p.setDefaultTimeout(9000)
      p.on('pageerror', (e) => {
        console.log(e.message)
        errors.push(e.message)
      })
      p.on('dialog', (dialog) => dialog.accept())
    }
    await host.goto(base)
    await require('./owner.cjs')(host, env.ORBIT_OWNER_FILE)
    await host.click('[data-game=junqi]')
    await host.waitForSelector('#btn-rooms:visible')
    await host.waitForSelector('#account:visible')
    for (const width of [320, 390, 768, 1024, 1440]) {
      await host.setViewportSize({ width, height: 900 })
      assert.ok(await host.evaluate(() => document.body.scrollWidth <= innerWidth), 'hub ' + width)
    }
    await shot(host, 'hub')
    await junqi(host, guest, browser, errors)
  } catch (e) {
    console.log(e.message)
    if (host) await shot(host, 'error')
    if (guest) await shot(guest, 'error-guest')
    throw e
  } finally {
    server.kill()
    try {
      await browser?.close()
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
