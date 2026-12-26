// Isolated server, local seats and a simulated streaming transport only.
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
  // Keep the real parser, ledger, owner permissions, polling, and replay in the loop.
  const models = ['gpt-6-luna', 'gemini-3.5-flash-lite', 'hy4-flash', 'deepseek-v4.1-flash-1214']
  const fixtures = {
    models,
    options: Object.fromEntries(
      models.map((m, i) => [m, { mode: 'on', effort: ['high', 'medium', 'low', 'max'][i], budget: 1024 }]),
    ),
    token: 'mock-stream-only',
  }
  fs.writeFileSync(path.join(tmp, 'profiles'), JSON.stringify({ flyingrtx: fixtures }))
  const isolated = `
import connections, json, runpy, time
samples = {
    "gpt-6-luna": ("我先抢铁路口，", "逼B回防。C就能从另一侧包抄，但我的侧翼会露出空当。"),
    "gemini-3.5-flash-lite": ("A在试探我。", "我得先封住中线，给D留一条支援通道。"),
    "hy4-flash": ("B已经向前压。", "趁对手来不及回防，沿铁路绕到侧翼。"),
    "deepseek-v4.1-flash-1214": ("先别急着换子。", "C还藏着一手，我要留住退路。"),
}
def fake_call(provider, token, payload, publish):
    assert provider == "flyingrtx" and payload["stream"]
    def chunks():
        for part in samples[payload["model"]]:
            yield b"data: " + json.dumps({"choices":[{"delta":{"reasoning_content":part}}]}).encode()
            time.sleep(.8)
        enemy = dict(zip(samples, "BADC"))[payload["model"]]
        yield b"data: " + json.dumps({"choices":[{"delta":{"content":f"1|沿铁路试探，防止{enemy}反扑。"},"finish_reason":"stop"}]}).encode()
    return connections.read_stream(chunks(),token,publish)
connections.call = fake_call
runpy.run_path('server.py',run_name='__main__')
`
  const server = cp.spawn(process.env.PYTHON || 'python3', ['-c', isolated], {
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
    let practice = 0
    desktop.on('request', (r) => {
      if (r.url().endsWith('/junqi/practice')) practice++
    })
    let release
    const images = new Promise((resolve) => {
      release = resolve
    })
    await desktop.route('**/tetris/actors/*.webp', async (r) => {
      await images
      await r.continue()
    })
    await desktop.click('#btn-launch')
    await desktop.waitForSelector('#playback:visible')
    assert.equal(practice, 0)
    assert.equal(await desktop.locator('#start:visible').count(), 0)
    assert.equal(await desktop.locator('#rail-list article:visible').count(), 4)
    assert.equal(await desktop.locator('#rail-list .seat-brand').count(), 4)
    assert.equal(await desktop.locator('#rail-list .seat-face[data-id]').count(), 4)
    const painted = () =>
      [...document.querySelectorAll('#roster canvas')].filter((c) =>
        c
          .getContext('2d')
          .getImageData(0, 0, c.width, c.height)
          .data.some((x) => x),
      ).length
    assert.equal(await desktop.evaluate(painted), 0)
    release()
    await desktop.waitForFunction(painted)
    await desktop.unroute('**/tetris/actors/*.webp')
    const frames = () =>
      desktop.evaluate(() =>
        [...document.querySelectorAll('#roster canvas, #rail-list canvas')].map((canvas) => canvas.toDataURL()),
      )
    await desktop.waitForFunction(() =>
      [...document.querySelectorAll('#roster canvas')].every((c) => c.toDataURL().length > 12000),
    )
    const first = await frames()
    assert.equal(first.length, 8)
    assert.deepEqual(first.slice(0, 4), first.slice(4))
    await desktop.waitForTimeout(480)
    const following = await frames()
    for (let i = 0; i < 4; i++) assert.ok(first[i] !== following[i], 'seat ' + i + ' should keep moving while idle')
    assert.deepEqual(following.slice(0, 4), following.slice(4))
    assert.equal(
      await desktop.evaluate(() =>
        performance.getEntriesByType('resource').some((e) => e.name.includes('/games/bubble/')),
      ),
      false,
    )
    await shot(desktop, 'guest')
    await desktop.click('#human')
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
    await desktop.waitForFunction(() =>
      [...document.querySelectorAll('#cast-list canvas')].every((c) => c.toDataURL().length > 5000),
    )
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
    await phone.waitForFunction(() =>
      [...document.querySelectorAll('#roster canvas')].every((c) => c.toDataURL().length > 12000),
    )
    assert.equal(
      await phone.evaluate(() =>
        performance
          .getEntriesByType('resource')
          .some((e) => e.name.includes('/games/tetris/actors/') && e.name.endsWith('.webp')),
      ),
      false,
    )
    await phone.tap('#btn-login')
    await phone.waitForSelector('#login-name:visible')
    await phone.goto(url + '/games/junqi?play')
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
    await desktop.waitForSelector('#playback:visible')
    assert.equal(await desktop.textContent('#toggle'), '开始对局')
    assert.equal(await desktop.locator('.swap:visible').count(), 4)
    await shot(desktop, 'ready')
    await desktop.setViewportSize({ width: 390, height: 844 })
    await shot(desktop, 'ready-phone')
    assert.equal(await desktop.evaluate(() => document.documentElement.scrollWidth), 390)
    await desktop.setViewportSize({ width: 1440, height: 900 })
    await desktop.click('#rail-list [data-side="C"] .swap')
    await desktop.click('[data-mp="provider"][data-id="flyingrtx"]')
    await desktop.click('[data-mp="pick"][data-key="flyingrtx|gpt-6-luna"]')
    await desktop.waitForFunction(
      () => document.querySelector('#rail-list [data-side="C"] strong').textContent === 'gpt-6-luna',
    )
    await desktop.click('#rail-list [data-side="C"] .swap')
    await desktop.click('[data-mp="provider"][data-id="local"]')
    await desktop.click('[data-mp="pick"][data-key="local"]')
    await desktop.waitForFunction(
      () => document.querySelector('#rail-list [data-side="C"] strong').textContent === 'GPT',
    )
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
    await desktop.click('#moves')
    await desktop.waitForSelector('#log [data-turn]')
    await desktop.click('#insights')
    await desktop.click('#rail-list article[data-side="B"] .read')
    await desktop.waitForSelector('#notes-list section')
    await desktop.click('#notes-close')
    await desktop.click('#rail-list article[data-side="B"] .swap')
    await desktop.waitForSelector('#shared-model-picker:visible')
    await desktop.keyboard.press('Escape')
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
    assert.equal(await control({ action: 'new', seed: 72, max_turns: 20 }), 200)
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
    // Exercise the real decoder, mixer settings and paused replay in isolation.
    await desktop.addInitScript(() => {
      window.audioStarts = []
      const start = AudioBufferSourceNode.prototype.start
      AudioBufferSourceNode.prototype.start = function (...args) {
        window.audioStarts.push(this.loop ? 'music' : 'effect')
        return start.apply(this, args)
      }
    })
    await desktop.goto(url + '/games/junqi?match=' + completed.id + '&replay&paused=1')
    await desktop.click('#btn-sound')
    await desktop.locator('#music').fill('32')
    await desktop.waitForFunction(() => window.audioStarts.includes('music'))
    await desktop.locator('#effects').fill('61')
    await desktop.waitForFunction(() => window.audioStarts.includes('effect'))
    await desktop.click('#mute')
    await desktop.reload()
    await desktop.waitForSelector('#playback:visible')
    assert.equal(await desktop.inputValue('#music'), '32')
    assert.equal(await desktop.inputValue('#effects'), '61')
    assert.equal(await desktop.getAttribute('#mute', 'aria-pressed'), 'true')
    await desktop.click('#next')
    await desktop.waitForFunction(() => document.querySelector('#scrub').value === '1')
    assert.deepEqual(await desktop.evaluate(() => window.audioStarts), [])
    await desktop.click('#btn-sound')
    await desktop.click('#mute')
    await desktop.keyboard.press('Escape')
    await desktop.waitForSelector('#sound-panel', { state: 'hidden' })
    await desktop.waitForFunction(() => window.audioStarts.includes('effect'))
    await desktop.click('#toggle')
    await desktop.waitForFunction(() => window.audioStarts.includes('music'))
    await desktop.click('#toggle')
    assert.equal(await desktop.locator('#sound-error:visible').count(), 0)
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
    await desktop.locator('#scrub').evaluate((slider) => {
      slider.value = 16
      slider.dispatchEvent(new Event('change'))
    })
    await desktop.waitForFunction(() => document.querySelector('#counter').textContent.startsWith('16 /'))
    await shot(desktop, 'watch')
    await desktop.click('#rail-list [data-side="A"] .read')
    assert.deepEqual(
      await desktop
        .locator('#notes-list b')
        .allTextContents()
        .then((a) => a.map((s) => parseInt(s.split(' ')[1]))),
      [13, 9, 5, 1],
    )
    await desktop.click('#notes-close')
    await desktop.click('#first')
    await desktop.waitForFunction(() => document.querySelector('#counter').textContent.startsWith('0 /'))
    assert.deepEqual(await desktop.locator('#rail-list .read p').allTextContents(), Array(4).fill('尚未行动'))
    await desktop.locator('#scrub').press('End')
    await desktop.waitForFunction(() => document.querySelector('#headline').textContent === '和棋')
    await desktop.goto(url + '/games/junqi')
    await desktop.click('#btn-new')
    for (const [i, side] of [...'ABCD'].entries()) {
      await desktop.click('[data-pick=' + side + ']')
      await desktop.click('[data-mp="provider"][data-id="flyingrtx"]')
      await desktop.click('[data-mp="pick"][data-key="flyingrtx|' + models[i] + '"]')
    }
    await desktop.fill('#seed', '176')
    await shot(desktop, 'model-picks')
    await desktop.click('#launch')
    const south = '#rail-list [data-side="A"] .read p'
    await desktop.waitForFunction((q) => document.querySelector(q).textContent === '我先抢铁路口，', south)
    assert.deepEqual(await desktop.locator('#rail-list strong').allTextContents(), models)
    assert.deepEqual(await desktop.locator('.seat-meta span').allTextContents(), [
      '思考 · 高',
      '思考 · 中',
      '思考 · 低',
      '思考 · 极高',
    ])
    assert.deepEqual((await get('status')).streams, {})
    await desktop.waitForFunction(
      (q) => document.querySelector(q).textContent.includes('我先抢铁路口，逼Gemini回防。混元四就能'),
      south,
    )
    await desktop.waitForFunction(
      () =>
        document.querySelector('#rail-list [data-side="A"].receiving') && +document.querySelector('#scrub').max === 4,
    )
    await desktop.waitForFunction((q) => document.querySelector(q).textContent.endsWith('空当。'), south)
    await shot(desktop, 'stream')
    await control({ action: 'pause' })
    await desktop.waitForFunction(() => document.querySelector('#toggle').textContent === '继续')
    const result = await get('status')
    const id = result.id
    const frame = await get('frame?id=' + id + '&turn=4')
    assert.equal(frame.state.players.A.report.effort, 'high')
    assert.equal(frame.state.players.A.report.source, 'model')
    assert.equal(frame.state.players.A.report.text, '沿铁路试探，防止Gemini反扑。')
    assert.equal(frame.state.players.D.report.text, '沿铁路试探，防止混元四反扑。')
    assert.doesNotMatch(JSON.stringify(frame), /我先抢铁路口/)
    assert.equal((await get('calls?id=' + id)).rows[0].thought, undefined)
    for (const page of [desktop, phone]) {
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.goto(url + '/games/junqi?match=' + id + '&replay')
      await page.waitForSelector('#playback:visible')
      await page.click('#latest')
      await page.waitForFunction((q) => document.querySelector(q).textContent.includes('铁路'), south)
      assert.equal(await page.locator('.swap:visible').count(), 0)
      const body = await page.textContent(south)
      if (page === desktop) {
        assert.match(body, /我先抢铁路口，逼Gemini回防/)
        await page.click('#rail-list [data-side="B"] .read')
        assert.match(await page.textContent('#notes-list'), /GPT在试探我。.*给蓝色大肥鱼留/)
        await page.click('#notes-close')
      } else {
        assert.equal(body, '沿铁路试探，防止Gemini反扑。')
        assert.ok(
          await page
            .locator('#rail-list')
            .evaluate(
              (e) =>
                e.getBoundingClientRect().bottom <= document.querySelector('#playback').getBoundingClientRect().top + 1,
            ),
        )
        await shot(page, 'stream-mobile')
      }
    }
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
