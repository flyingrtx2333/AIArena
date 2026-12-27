// Real local server, disposable account and archives. No provider calls.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const cp = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const net = require('node:net')

async function freePort() {
  const listener = net.createServer()
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve))
  const { port } = listener.address()
  await new Promise(resolve => listener.close(resolve))
  return port
}

async function checkCast(page, capture) {
  const data = await page.evaluate(async () => {
    const { cast, characterFor, practiceCast, portrait, loadActor } = await import('/games/bubble/characters.js')
    const { turnMotion } = await import('/games/bubble/stage.js')
    const { create, step } = await import('/games/bubble/practice.js')
    const keys = ['deepseek-v4', 'gpt-5', 'gemini-3', 'grok-4', 'claude-opus-4', 'qwen3', 'tencent_tokenhub:hy4-flash',
      'glm-5.4', 'moonshot-v1', 'doubao-seed-2', 'MiniMax-M2', 'nemotron', 'llama-4', 'mistral',
      'step-3', 'baichuan2', 'yi-1.5', 'command-r']
    const mapped = keys.map(k => characterFor('custom|' + k))
    const ids = Object.keys(cast)
    await Promise.all(ids.map(id => loadActor(id)))
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 104
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    const frames = new Set()
    for (const id of ids) {
      for (let index = 0; index < cast[id].frames.length; index++) {
        portrait(canvas, id, 'A', { index })
        const pixels = ctx.getImageData(0, 0, 104, 104).data
        let solid = 0, clear = 0, hash = 0
        for (let i = 3; i < pixels.length; i += 4) {
          if (pixels[i] > 140) solid++
          if (pixels[i] < 10) clear++
          hash = (Math.imul(hash, 31) + pixels[i] + pixels[i-1]) | 0
        }
        if (solid < 1200 || clear < 3200) throw Error('Invalid transparency at ' + id + '/' + index)
        frames.add(hash)
      }
    }
    const before = create(0)
    const after = step(before, { A:'R!', B:'S', C:'S', D:'S' })
    const at = k => turnMotion(after, before, 'A', k, 2, false).index
    const moves = [at(.1), at(.3), at(.85)]
    return { ids, mapped, moves, frames: frames.size, unknown: characterFor('custom|unlisted'),
      swapped: practiceCast('openai'), broken: practiceCast('__proto__').A }
  })
  assert.equal(data.ids.length, 18)
  assert.deepEqual(data.ids, data.mapped)
  assert.equal(data.frames, 18 * 16)
  assert.deepEqual(data.moves, [3, 1, 10])
  assert.equal(data.unknown, '')
  assert.equal(data.broken, 'deepseek')
  assert.deepEqual(data.swapped, { A:'openai', B:'grok', C:'deepseek', D:'gemini' })
  await page.click('#btn-cast')
  assert.equal(await page.locator('#cast-grid button').count(), 18)
  await page.click('[data-character="deepseek"]')
  await page.click('[data-action="plant"]')
  await page.waitForTimeout(120)
  await capture('island-cast')
  await page.keyboard.press('Escape')
  await page.waitForSelector('#cast-room', { state: 'hidden' })
}

async function checkPlayback(page, url, match) {
  const path = url + '/games/bubble?match=' + match.id + '&replay&paused=1&turn='
  const requests = []
  page.on('request', r => {
    const u = new URL(r.url())
    if (/\/bubble\/frames?$/.test(u.pathname))
      requests.push([+u.searchParams.get('turn'), +(u.searchParams.get('count') || 1)])
  })
  async function play(start) {
    requests.length = 0
    await page.goto(path + start)
    await page.waitForFunction(n => document.querySelector('#scrub').valueAsNumber === n, start)
    assert.deepEqual(requests, [[start, 1]])
    await page.click('#btn-speed')
    await page.click('.ar-speed-menu [data-rate="8"]')
    await page.click('#btn-play')
    await page.waitForFunction(n => document.querySelector('#scrub').valueAsNumber === n, match.latest)
  }
  const end = match.latest
  await play(end - 16)
  assert.deepEqual(requests, [[end - 16, 1], [end - 15, 8], [end - 7, 8]])
  // A foreground read can be waiting on a range when an older server rejects it.
  await page.route('**/api/games/bubble/frames?*', async route => {
    await new Promise(resolve => setTimeout(resolve, 200))
    await route.fulfill({ status: 404, json: {} })
  })
  await play(end - 3)
  assert.deepEqual(requests, [[end - 3, 1], [end - 2, 3], [end - 2, 1], [end - 1, 1], [end, 1]])
}

async function run() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arena-island-'))
  const port = await freePort(), url = 'http://127.0.0.1:' + port
  const key = path.join(tmp, 'owner')
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('ORBIT_')))
  const server = cp.spawn(process.env.PYTHON || 'python3', ['server.py'], {
    env: { ...env, ORBIT_DB: path.join(tmp, 'db'), ORBIT_PORT: String(port),
      ORBIT_PROFILES: path.join(tmp, 'profiles'), ORBIT_OWNER_FILE: key },
  })
  let browser
  try {
    const errors = []
    server.stderr.on('data', bytes => errors.push(bytes.toString()))
    browser = await chromium.launch({ channel: 'chrome', headless: true })
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    const phone = await browser.newPage({ viewport: { width: 375, height: 667 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true })
    for (const p of [page, phone]) {
      p.setDefaultTimeout(9000)
      p.on('pageerror', e => errors.push(e.message))
    }
    const status = () => fetch(url + '/api/games/bubble/status').then(res => res.json())
    const summary = () => fetch(url + '/api/hub/summary').then(res => res.json())
    const turn = n => page.waitForFunction(n => +document.querySelector('#scrub').value >= n, n)
    const capture = async name => {
      if (process.env.BUBBLE_SHOTS) await page.screenshot({path: path.join(process.env.BUBBLE_SHOTS, name + '.png')})
    }
    for (let n = 0; n < 50; n++) {
      if (await status().catch(() => null)) break
      await page.waitForTimeout(100)
    }
    await page.goto(url)
    await require('./owner.cjs')(page, key)
    const island = page.locator('a[data-game="bubble"]')
    await island.scrollIntoViewIfNeeded()
    await capture('island-hub')
    await island.click()
    await page.waitForSelector('.racer')
    assert.equal(await page.locator('.racer').count(), 4)
    await page.waitForFunction(() => performance.getEntriesByType('resource').some(
      r => r.name.includes('/bubble/cast/compact/') && r.decodedBodySize > 0))
    assert.equal(await page.evaluate(() => performance.getEntriesByType('resource').some(
      r => /\/bubble\/cast\/[\w-]+\.webp$/.test(r.name))), false)
    await checkCast(page, capture)
    await page.click('#btn-new')
    await page.selectOption('#nm-count','2')
    assert.equal(await page.locator('#picks button').count(), 2)
    await page.click('[data-pick="A"]')
    await page.click('[data-mp="applyAll"]')
    await page.selectOption('#nm-count','4')
    await page.fill('#nm-seed','0')
    await page.click('#btn-start-match')
    await turn(1)
    await page.click('#btn-play')
    await page.waitForFunction(() => document.querySelector('#mode').textContent === '已暂停')
    const paused = (await status()).matches[0].latest
    await page.click('#btn-step')
    await turn(paused + 1)
    await page.click('#btn-first')
    await page.waitForFunction(() => document.querySelector('#scrub').value === '0')
    await page.click('#btn-live')
    await turn(paused + 1)
    await page.click('[data-seat="A"]')
    await page.waitForSelector('#info-body p b')
    await page.keyboard.press('Escape')
    await page.click('#options summary')
    await page.click('#btn-usage')
    await page.waitForSelector('[data-um="close"]')
    await page.click('[data-um="close"]')
    await page.click('#btn-speed')
    await page.click('.ar-speed-menu [data-rate="4"]')
    await page.click('#btn-play')
    await turn(7)
    await capture('island-live')
    await page.waitForSelector('#result', { timeout: 35000 })
    const final = (await status()).matches[0]
    assert(final.result)
    assert.equal(final.latest, 80)
    const opening = await (await fetch(url + '/api/games/bubble/frame?id=' + final.id + '&turn=10')).json()
    assert(Object.values(opening.state.players).every(p => p.alive && p.crates > 0))
    assert(Object.values(final.summary).some(p => p.kills > 0))
    const hub = await summary()
    assert(hub.recent.some(m => m.game === 'bubble' && m.id === final.id))
    assert(hub.leaderboard.some(r => r.matches_breakdown.bubble === 4))
    const { rows } = await (await fetch(url + '/api/games/bubble/calls?id=' + final.id)).json()
    assert(rows.length > 30 && rows.every(r => !('thought' in r || 'response' in r)))
    await page.click('#btn-matches')
    await page.waitForSelector('.mh-match.is-current')
    await page.click('.mh-match.is-current .mh-replay')
    await turn(1)
    assert(await page.isHidden('#btn-new'))
    await page.click('#btn-play')
    await page.click('#btn-live')
    await turn(final.latest)
    await page.click('#again')
    await page.waitForFunction(() => document.querySelector('#scrub').value === '0')
    await page.click('#practice')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Space')
    await turn(2)
    await page.keyboard.press('p')
    assert.match(await page.textContent('[data-seat="A"] em'), /放泡/)
    await page.click('#practice')
    await page.waitForSelector('#mode:text("回放")')
    await phone.goto(url + '/games/bubble')
    await phone.waitForSelector('.racer')
    await phone.tap('#btn-cast')
    await phone.tap('[data-character="qwen"]')
    await phone.tap('[data-action="guard"]')
    await phone.waitForFunction(() => performance.getEntriesByType('resource').some(
      r => r.name.endsWith('/bubble/cast/lotus-move.webp') && r.decodedBodySize > 0))
    await phone.tap('#wear')
    assert.equal(await phone.getAttribute('[data-seat="A"]', 'data-actor'), 'qwen')
    await phone.tap('[data-key="R"]')
    await phone.tap('#drop')
    await phone.waitForFunction(() => +document.querySelector('#scrub').value >= 2)
    assert.match(await phone.textContent('[data-seat="A"] em'), /放泡/)
    await phone.tap('#btn-play')
    await phone.tap('#btn-cast')
    await phone.keyboard.press('Space')
    await phone.keyboard.press('Escape')
    assert.equal(await phone.textContent('#mode'), '已暂停')
    for (const [width, height] of [[320,568],[390,844],[844,390]]) {
      await phone.setViewportSize({width,height})
      await phone.waitForTimeout(100)
      assert(await phone.evaluate(() => {
        const board = document.querySelector('#board').getBoundingClientRect()
        return document.documentElement.scrollWidth <= innerWidth && board.height > 200 &&
          [...document.querySelectorAll('#pads button, #practice, #btn-play')].every(el => {
            const r = el.getBoundingClientRect()
            return r.width > 25 && r.x >= 0 && r.right <= innerWidth && r.bottom <= innerHeight
          })
      }))
      await phone.tap('#btn-cast')
      assert(await phone.evaluate(() => ['#cast-room','#cast-grid'].every(s => {
        const el = document.querySelector(s)
        return el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight + 1
      })))
      await phone.tap('#cast-room .ar-modal-close')
    }
    const after = await status()
    assert.equal(after.id, final.id)
    assert.equal(after.matches[0].latest, final.latest)
    // Present the local archive under routed model IDs. Do not invoke a provider.
    await phone.route('**/api/games/bubble/status', async route => {
      const json = await status()
      json.matches.find(m => m.id === final.id).config.models = {
        A: 'custom|tencent_tokenhub:hy4-flash', B: 'custom|glm-5.4',
        C: 'custom|deepseek-v4', D: 'custom|glm-5.4',
      }
      await route.fulfill({ json })
    })
    await phone.emulateMedia({ reducedMotion: 'reduce' })
    await phone.goto(url + '/games/bubble?match=' + final.id + '&replay')
    await phone.waitForSelector('[data-seat="A"][data-actor="hunyuan"]')
    assert.deepEqual(await phone.locator('.racer').evaluateAll(buttons =>
      Object.fromEntries(buttons.map(b => [b.dataset.seat, b.dataset.actor]))),
    { A:'hunyuan', B:'zhipu', C:'deepseek', D:'zhipu' })
    await phone.tap('#btn-cast')
    assert(await phone.isHidden('[data-action="auto"]'))
    assert.equal(await phone.textContent('#cast-name'), '千问')
    await phone.tap('#cast-room .ar-modal-close')
    assert(await phone.isHidden('#btn-new'))
    await checkPlayback(page, url, final)
    assert.deepEqual(errors, [])
    console.log('Bubble E2E PASS', { turn: final.latest, result: final.result, calls: rows.length })
  } finally {
    if (browser) await browser.close()
    server.kill()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}
run().catch(e => { console.error(e); process.exitCode = 1 })
