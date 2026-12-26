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
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arena-junqi-'))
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
  const get = (path) => fetch(url + '/api/games/junqi/' + path).then((r) => r.json())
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
      if (process.env.JUNQI_SHOTS) {
        await page.waitForTimeout(330)
        await page.screenshot({ path: path.join(process.env.JUNQI_SHOTS, name + '.png'), fullPage: true })
      }
    }
    for (let i = 0; i < 50; i++) {
      if (await get('status').catch(() => null)) break
      await desktop.waitForTimeout(100)
    }
    await desktop.goto(url)
    await desktop.click('[data-game=junqi]')
    await desktop.waitForTimeout(700)
    await shot(desktop, 'hub')
    await desktop.click('#btn-launch')
    await desktop.waitForSelector('#start:visible')
    await shot(desktop, 'desktop')
    assert.equal(await desktop.locator('.cell.occupied').count(), 100)
    assert.equal(await desktop.locator('.concealed').count(), 75)
    assert.equal(await desktop.locator('#btn-new:visible').count(), 0)
    assert.deepEqual(await desktop.locator('.nameplate strong').allTextContents(), [
      'DeepSeek',
      'Grok',
      'GPT',
      'Gemini',
    ])
    assert.deepEqual(
      await desktop.evaluate(async () => {
        const { identity } = await import('/games/junqi/cast.js')
        return [
          'gateway|openai:gpt-6-luna',
          'google|gemini-3.5-flash-lite',
          'other|grok-4',
          'proxy|deepseek-v4',
          'test|no-match',
        ].map((k) => identity('A', k))
      }),
      ['openai', 'gemini', 'grok', 'deepseek', ''],
    )
    await desktop.click('#cast-btn')
    assert.equal(await desktop.locator('#cast-list button').count(), 18)
    await shot(desktop, 'characters')
    await desktop.click('[data-choose=claude]')
    await desktop.reload()
    await desktop.waitForSelector('#start:visible')
    assert.equal(await desktop.textContent('.player[data-side="A"] strong'), 'Claude')
    assert.equal(await desktop.textContent('#lead-name'), 'Claude')
    assert.equal(await desktop.getAttribute('#lead-art', 'data-id'), 'claude')
    await desktop.click('.player[data-side="A"] button')
    await desktop.click('[data-choose=deepseek]')
    await desktop.click('[data-rank="旗"]')
    assert.equal(await desktop.getAttribute('.cell.selected', 'data-piece'), 'A旗')
    assert.equal(await desktop.locator('.cell.blocked').count(), 23)
    await desktop.click('[data-rank="地雷"]')
    const firstMine = await desktop.getAttribute('.cell.selected', 'data-index')
    await desktop.click('[data-rank="地雷"]')
    assert.notEqual(await desktop.getAttribute('.cell.selected', 'data-index'), firstMine)
    assert.equal(await desktop.getAttribute('.cell.selected', 'data-piece'), 'A地雷')
    await desktop.click('[data-rank="炸弹"]')
    assert.equal(await desktop.getAttribute('.cell.selected', 'data-piece'), 'A炸弹')
    await desktop.keyboard.press('Escape')
    assert.equal(await desktop.locator('.cell.blocked').count(), 0)
    await desktop.click('#save')
    const before = await desktop.locator('[data-index="0"]').getAttribute('data-piece')
    await desktop.click('[data-index="0"]')
    await desktop.click('[data-index="1"]')
    assert.equal(await desktop.locator('[data-index="1"]').getAttribute('data-piece'), before)
    await desktop.click('#restore')
    await desktop.click('#start')
    await desktop.waitForSelector('#play:visible')
    assert.equal(await desktop.getAttribute('#lead-art', 'data-pose'), 'think')
    for (const speed of ['2×', '4×', '1×']) {
      await desktop.click('#fast')
      assert.equal(await desktop.textContent('#fast'), speed)
    }
    await desktop.click('.cell.possible')
    await desktop.waitForSelector('.move')
    await desktop.hover('.move')
    await desktop.waitForSelector('#trail path', { state: 'attached' })
    await shot(desktop, 'selected')
    await desktop.click('.move')
    await desktop.waitForFunction(() => document.querySelector('#counter').textContent.startsWith('4 /'))
    await desktop.click('#log [data-turn="2"]')
    await desktop.waitForSelector('#log .traced')
    await desktop.reload()
    await desktop.waitForFunction(() => document.querySelector('#counter').textContent.startsWith('4 /'))
    await shot(desktop, 'play')
    await phone.goto(url + '/games/junqi')
    await phone.waitForSelector('#start')
    await shot(phone, 'mobile')
    assert.ok(await phone.locator('#start').evaluate((b) => b.getBoundingClientRect().bottom <= innerHeight))
    await phone.tap('.player[data-side="D"] button')
    await phone.tap('[data-choose=kimi]')
    assert.equal(await phone.textContent('.player[data-side="D"] strong'), 'Kimi')
    await phone.tap('#zoom')
    assert.ok(await phone.evaluate(() => document.querySelector('#viewport').scrollTop > 0))
    await phone.tap('[data-index="0"]')
    await phone.waitForSelector('.cell.selected')
    await phone.tap('#zoom')
    assert.equal(await phone.getAttribute('#zoom', 'aria-pressed'), 'false')
    await phone.tap('[data-index="0"]')
    await phone.tap('#start')
    await phone.waitForSelector('#play:visible')
    await phone.tap('.cell.possible')
    await phone.tap('.move')
    await phone.waitForFunction(() => document.querySelector('#counter').textContent.startsWith('4 /'))
    await phone.tap('#last')
    await phone.waitForFunction(() => document.querySelector('#phase').textContent === '本轮回看')
    await phone.waitForFunction(() => document.querySelector('#counter').textContent.startsWith('4 /'))
    assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth), 390)
    assert.equal((await get('status')).matches[0].latest, 0)
    await desktop.goto(url)
    await require('./owner.cjs')(desktop, key)
    await desktop.goto(url + '/games/junqi')
    await desktop.click('#btn-new')
    await shot(desktop, 'create')
    await desktop.fill('#seed', '176')
    await desktop.selectOption('#limit', '100')
    await desktop.click('#launch')
    await desktop.waitForSelector('#playback:visible')
    await desktop.click('#speed')
    await desktop.waitForTimeout(300)
    await desktop.click('#speed')
    await desktop.waitForFunction(() => +document.querySelector('#scrub').max > 3)
    const toggleY = (await desktop.locator('#toggle').boundingBox()).y
    await desktop.click('#toggle')
    await desktop.waitForFunction(() => document.querySelector('#toggle').textContent === '继续')
    assert.equal((await desktop.locator('#toggle').boundingBox()).y, toggleY)
    await desktop.click('.player[data-side="C"] button')
    assert.equal(await desktop.inputValue('#perspective'), 'C')
    await desktop.click('.player[data-side="C"] button')
    assert.equal(await desktop.inputValue('#perspective'), '')
    await desktop.selectOption('#perspective', 'C')
    assert.ok((await desktop.locator('.concealed').count()) > 50)
    await shot(desktop, 'arena')
    const status = await get('status')
    assert.equal(status.running, false)
    assert.equal(status.id, 2)
    assert.ok(status.matches[0].usage.count > 0)
    await desktop.click('#usage')
    await desktop.waitForSelector('.ar-modal:not([hidden])')
    await desktop.goto(url + '/games/junqi')
    await desktop.click('#btn-matches')
    await desktop.waitForSelector('#matches-body .mh-match')
    assert.equal(await desktop.locator('.mh-match.is-current .mh-player').count(), 4)
    assert.match(await desktop.textContent('#matches-body'), /余子/)
    await phone.goto(url + '/games/junqi?match=2&replay')
    await phone.waitForSelector('#playback:visible')
    await phone.click('#latest')
    await phone.waitForFunction(() => document.querySelector('#scrub').value === document.querySelector('#scrub').max)
    await phone.click('#prev')
    await phone.waitForFunction(
      () => +document.querySelector('#scrub').value === +document.querySelector('#scrub').max - 1,
    )
    await phone.click('#human')
    await phone.waitForSelector('#play:visible')
    assert.equal((await get('status')).matches[0].latest, status.matches[0].latest)
    const control = async (body) =>
      desktop.evaluate(
        async (data) =>
          (
            await fetch('/api/games/junqi/control', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(data),
            })
          ).status,
        body,
      )
    assert.equal(await control({ action: 'new', models: { A: 'local', B: 'local' } }), 400)
    assert.equal(await control({ action: 'speed', speed: 4 }), 200)
    assert.equal(await control({ action: 'new', seed: 71, max_turns: 20 }), 200)
    for (let i = 0; i < 80 && !(await get('status')).matches[0].result; i++) await desktop.waitForTimeout(150)
    const completed = (await get('status')).matches[0]
    assert.equal(completed.latest, 20)
    assert.match(completed.result, /和棋/)
    const hub = await (await fetch(url + '/api/hub/summary')).json()
    assert.equal(hub.recent[0].game, 'junqi')
    assert.equal(hub.leaderboard.find((row) => row.model_key === 'local').matches_breakdown.junqi, 4)
    await phone.goto(url)
    await phone.click('a.match[href*="junqi"]')
    await phone.waitForSelector('#playback:visible')
    assert.equal(await phone.locator('#btn-new:visible').count(), 0)
    await phone.click('#toggle')
    await phone.waitForFunction(() => +document.querySelector('#scrub').value > 0)
    await desktop.emulateMedia({ reducedMotion: 'no-preference' })
    await desktop.goto(url + '/games/junqi?match=' + completed.id + '&replay')
    await desktop.waitForFunction(() => {
      if (!document.querySelector('.flight')) return false
      document.querySelector('#toggle').click()
      return true
    })
    await desktop.waitForSelector('.flight', { state: 'detached' })
    assert.equal(await desktop.textContent('#toggle'), '播放')
    await desktop.waitForTimeout(900)
    assert.equal(await desktop.inputValue('#scrub'), '1')
    await desktop.locator('#scrub').press('End')
    await desktop.waitForFunction(() => document.querySelector('#headline').textContent === '和棋')
    assert.deepEqual(errors, [])
    console.log('Junqi E2E passed')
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
