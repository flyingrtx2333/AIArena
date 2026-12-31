// End-to-end coverage with a disposable owner, isolated database and offline model transport.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright'
import signIn from './owner.cjs'

let host, browser, url, dir, session
const output = process.env.ARENA_SCREENSHOTS
const base = '/games/moto'
const errors = []
before(async () => {
  mkdirSync('.worktrees', { recursive: true })
  dir = mkdtempSync(resolve('.worktrees/moto-browser-'))
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  await new Promise((done) => socket.close(done))
  const env = {
    PATH: process.env.PATH,
    HOME: dir,
    ORBIT_PORT: String(port),
    ORBIT_PROFILES: dir + '/profiles.json',
    ORBIT_OWNER_FILE: dir + '/owner',
    ORBIT_DB: dir + '/arena.sqlite',
    ORBIT_PACK: process.env.TEST_PACK || '0',
    ORBIT_MODEL_PATH: dir + '/models',
  }
  host = spawn(
    process.env.PYTHON || 'python3',
    [
      '-c',
      `
from aiarena.models import connections
connections.profiles['openai']={'token':'','models':['offline-1','offline-2']}
connections.token_for=lambda *_:''
def offline(provider,token,payload,*_):
    import time
    time.sleep(2.4)
    assert provider=='openai' and payload['model'].startswith('offline-')
    code='function decide(g) { return {x:0,gas:1,boost:g.me.nitro>12} }'
    if len(payload['messages']) > 1:
        code=code.replace('>12','>8')
    return {'choices':[{'finish_reason':'stop','message':{'content':code}}],
            'usage':{'prompt_tokens':30,'completion_tokens':20}}
connections.call=offline
from aiarena.main import main
main()`,
    ],
    { env, stdio: ['ignore', 'pipe', 'inherit'] },
  )
  url = 'http://127.0.0.1:' + port
  const lines = createInterface({ input: host.stdout })
  await Promise.race([
    new Promise((ok) =>
      lines.on('line', (line) => {
        if (line === url) ok()
      }),
    ),
    once(host, 'exit').then(() => {
      throw Error('Server stopped')
    }),
  ])
  browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
  const p = await browser.newPage()
  await p.goto(url)
  await p.waitForSelector('#all-games [data-game=moto][aria-disabled=true]')
  assert.equal((await p.request.get(url + '/api/games/moto/strategies?id=1')).status(), 403)
  assert.equal((await p.request.get(url + '/api/games/moto/cups')).status(), 403)
  await signIn(p, env.ORBIT_OWNER_FILE)
  await p.waitForSelector('#all-games [data-game=moto][href="/games/moto"]')
  session = await p.context().storageState()
  await p.close()
})
after(async () => {
  await browser?.close()
  if (host && host.exitCode === null && !host.signalCode) {
    const stopped = once(host, 'exit')
    host.kill()
    await stopped
  }
  if (dir) rmSync(dir, { recursive: true, force: true })
  assert.deepEqual(errors, [])
})

async function game(t, route) {
  const p = await browser.newPage({ storageState: session, viewport: { width: 1440, height: 900 } })
  p.setDefaultTimeout(15000)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error' && /WebGL|THREE|shader/i.test(m.text())) errors.push(m.text().slice(0, 150))
  })
  t.after(async () => {
    if (output && !t.passed) await p.screenshot({ path: output + '/failure.png' })
    await p.close()
  })
  await p.goto(url + route)
  await p.waitForSelector('#order .rank')
  if (process.env.TEST_PACK === '1') assert.ok(await p.locator('script[src^="/_assets/"]').count())
  return p
}

async function seek(p, at) {
  await p.locator('#seek').evaluate((el, t) => {
    el.value = t === 'end' ? el.max : t
    el.dispatchEvent(new Event('input'))
  }, at)
}
async function snap(p, name) {
  await p.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))))
  if (output) await p.screenshot({ path: output + '/' + name + '.png' })
}

// A working HUD can mask an empty framebuffer. Read the same frame in
// both rendering paths before the browser clears the drawing buffer.
async function checkTrack(p) {
  const pixels = await p.evaluate(() => {
    const gl = document.querySelector('#race').getContext('webgl2')
    document.querySelector('#seek').dispatchEvent(new Event('input'))
    const sample = new Uint8Array(4)
    const colors = new Set()
    for (let i = 1; i < 10; i++) {
      gl.readPixels(
        gl.drawingBufferWidth / 2,
        (gl.drawingBufferHeight * i) / 10,
        1,
        1,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        sample,
      )
      colors.add(sample.slice(0, 3).join(','))
    }
    return [gl.getError(), colors.size]
  })
  assert.equal(pixels[0], 0)
  assert.ok(pixels[1] >= 4, 'The track canvas is blank')
}

test('exhibition, replay, controls and mobile layout', async (t) => {
  const p = await game(t, base + '?match=1&replay&paused=1')
  await seek(p, 0.7)
  assert.equal(await p.innerText('#clock'), '00:00.700')
  assert.equal(await p.locator('.rank').count(), 4)
  await checkTrack(p)
  await snap(p, 'race')
  await p.click('#play')
  await p.waitForFunction(() => Number(document.querySelector('#seek').value) > 1)
  await p.click('#play')
  await p.click('#rate')
  assert.equal(await p.innerText('#rate'), '2×')
  await p.locator('.rank').nth(2).click()
  assert.equal(await p.locator('.rank').nth(2).getAttribute('aria-pressed'), 'true')
  for (const mode of ['车阵', '迎面', '航拍', '追车']) {
    await p.click('#camera')
    assert.equal(await p.innerText('#camera'), mode)
  }
  await p.click('#sound')
  assert.equal(await p.getAttribute('#sound', 'aria-pressed'), 'true')
  await p.click('#sound')
  await p.click('#btn-rules')
  assert.match(await p.innerText('#rules'), /g\.me/)
  await p.keyboard.press('Escape')
  await p.click('#strategy')
  await p.waitForSelector('#thought-modal:visible')
  assert.match(await p.innerText('#code'), /function decide\(g\)/)
  await p.keyboard.press('Escape')
  await seek(p, 2.1)
  await snap(p, 'corner')
  for (const [width, height] of [
    [390, 844],
    [320, 640],
    [844, 390],
  ]) {
    await p.setViewportSize({ width, height })
    await p.waitForFunction(() => document.querySelector('#race').clientWidth === innerWidth)
    await snap(p, 'screen-' + width)
    assert.ok(
      await p.evaluate(() =>
        ['header', '#cup', '#position', '#meters', 'footer'].every((sel) => {
          const r = document.querySelector(sel).getBoundingClientRect()
          return r.x >= 0 && r.y >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1
        }),
      ),
    )
    await p.click('#btn-new')
    assert.equal(await p.inputValue('#stages'), '1')
    await p.keyboard.press('Escape')
  }
  // Mobile lighting is selected on startup. Resizing the desktop scene alone won't cover it.
  await p.setViewportSize({ width: 390, height: 844 })
  await p.goto(url + '/en' + base + '?match=1&replay&paused=1')
  await p.waitForSelector('.rank')
  await seek(p, 0.7)
  await checkTrack(p)
  await snap(p, 'lightweight')
  assert.match(await p.innerText('h1'), /Sierra Run/i)
  await p.click('#btn-rules')
  assert.match(await p.innerText('#rules'), /Slipstream/)
})

test('two offline model submissions, three stages, standings, history and usage', async (t) => {
  const p = await game(t, base)
  await p.click('#cup')
  await p.waitForURL(/\?cup$/)
  await p.waitForSelector('#cup-new')
  await snap(p, 'lobby')
  await p.click('#cup-new')
  await p.fill('#cup-name', '峡谷挑战赛')
  assert.equal(await p.inputValue('#stages'), '3')
  await p.selectOption('#stages', '6')
  assert.equal(await p.locator('#mc-preview .mc-leg').count(), 6)
  await p.setViewportSize({ width: 390, height: 844 })
  await snap(p, 'create-mobile')
  await p.setViewportSize({ width: 1440, height: 900 })
  await p.selectOption('#stages', '3')
  await p.selectOption('#count', '4')
  await p.fill('#nm-seed', '6314')
  for (const [seat, route] of [
    ['A', '1'],
    ['B', '2'],
    ['C', '1'],
  ]) {
    await p.click('[data-pick-seat="' + seat + '"]')
    await p.click('dialog[open] [data-mp=pick][data-key="openai|offline-' + route + '"]')
  }
  assert.match(await p.innerText('#estimate'), /2 个模型各写 1 次/)
  await snap(p, 'grid')
  await p.click('#launch')
  await p.waitForURL(/\?cup=\d+$/)
  await p.waitForSelector('.mc-meter [data-state=writing]')
  await snap(p, 'writing')
  await p.waitForSelector('[data-do=start]')
  await p.click('[data-source="0"]')
  await p.waitForSelector('#thought-modal:visible')
  assert.match(await p.innerText('#code'), /g\.me\.nitro/)
  await p.keyboard.press('Escape')
  await p.click('[data-usage]')
  await p.waitForSelector('#shared-usage-modal:visible')
  await p.click('[data-um="tab-calls"]')
  assert.equal(await p.locator('#shared-usage-modal .um-item').count(), 2)
  await p.keyboard.press('Escape')
  await p.click('[data-do=trial]')
  await p.waitForFunction(() => document.querySelectorAll('.mc-table').length === 2)
  await snap(p, 'trial')
  assert.equal(await p.locator('[data-do=revise]').count(), 2)
  p.once('dialog', (d) => d.accept())
  await p.click('[data-rider="A"]')
  await p.waitForSelector('.mc-meter [data-state=revising]')
  await p.waitForSelector('[data-do=start]')
  assert.match(await p.innerText('#mc-content'), /已复测/)
  await p.click('[data-source="2"]')
  await p.waitForSelector('#thought-modal:visible')
  assert.match(await p.innerText('#code'), /g\.me\.nitro>8/)
  await p.keyboard.press('Escape')
  p.once('dialog', (d) => d.accept())
  await p.click('[data-do=start]')
  await p.waitForSelector('.mc-meter [data-state=finished]')
  await snap(p, 'finished')
  assert.equal(await p.locator('a.mc-leg').count(), 3)
  await p.setViewportSize({ width: 390, height: 844 })
  await snap(p, 'cup-mobile')
  assert.ok(await p.evaluate(() => document.querySelector('#mc').scrollWidth <= innerWidth))
  assert.ok(
    await p.evaluate(() =>
      Array.from(document.querySelectorAll('.mc-table')).every((el) => el.scrollWidth <= el.clientWidth),
    ),
  )
  await p.click('.mc-top a[aria-current]')
  await p.waitForSelector('.mc-entry')
  await snap(p, 'archive')
  await p.click('.mc-entry')
  await p.setViewportSize({ width: 1440, height: 900 })
  await p.click('a.mc-leg')
  await p.waitForSelector('.rank')
  assert.match(await p.innerText('#stage'), /1 \/ 3/)
  const status = await (await p.request.get(url + '/api/games/moto/status')).json()
  const m = status.matches.find((m) => m.id === status.id)
  assert.ok(m.result)
  assert.equal(m.latest, 3)
  assert.equal(m.usage.count, 3)
  assert.equal(m.usage.tokens, 150)
  await p.click('#strategy')
  await p.click('[data-seat=A]')
  assert.match(await p.innerText('#code'), /g\.me\.nitro/)
  await p.keyboard.press('Escape')
  await p.click('#usage')
  await p.waitForSelector('#shared-usage-modal:visible')
  await p.click('[data-um="tab-calls"]')
  assert.equal(await p.locator('#shared-usage-modal .um-item').count(), 3)
  await p.click('[data-um="row-0"]')
  await p.waitForSelector('.um-exchange pre')
  await p.locator('.um-exchange').getByText('回复', { exact: true }).click()
  assert.match(await p.innerText('.um-exchange pre'), /function decide/)
  await p.keyboard.press('Escape')
  await p.click('#score')
  await p.click('[data-turn="3"]')
  await p.waitForSelector('[data-turn="3"].active')
  assert.equal(await p.locator('#archive table:last-of-type tbody tr').count(), 4)
  await snap(p, 'standings')
  await p.click('[data-replay]')
  await p.waitForSelector('#play[aria-label="暂停"]')
  await seek(p, 'end')
  await p.waitForSelector('#matches-modal:visible')
  await p.click('#list-tab')
  await p.click('[data-watch="' + m.id + '"]')
  await p.waitForURL(/match=\d+&replay/)
  await p.goto(url + base + '?match=' + m.id + '&replay&turn=2&paused=1')
  await p.waitForSelector('.rank')
  assert.match(await p.innerText('#stage'), /2 \/ 3/)
  assert.equal(await p.inputValue('#seek'), '0')
  await p.goto(url + '/history?game=moto&category=action')
  await p.waitForSelector(`a.record[href*="/games/moto?match=${m.id}"]`)
})
