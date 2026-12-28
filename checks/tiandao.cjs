// Isolated guest and owner flows. No saved keys, production data or paid calls.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const net = require('node:net')
const { chromium } = require('playwright')

async function run() {
  const listener = net.createServer()
  await new Promise((resolve) => listener.listen(0, '127.0.0.1', resolve))
  const { port } = listener.address()
  await new Promise((resolve) => listener.close(resolve))
  const root = 'http://127.0.0.1:' + port
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arena-tiandao-'))
  const key = path.join(tmp, 'owner')
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('ORBIT_')))
  const server = spawn(process.env.PYTHON || 'python3', ['-B', 'server.py'], {
    env: {
      ...env,
      ORBIT_DB: path.join(tmp, 'main.db'),
      ORBIT_PORT: String(port),
      ORBIT_OWNER_FILE: key,
      ORBIT_PROFILES: path.join(tmp, 'empty'),
    },
  })
  let browser
  const errors = []
  const get = (route) => fetch(root + route).then((r) => r.json())
  const status = () => get('/api/games/tiandao/status')
  const shot = async (page, name) => {
    if (process.env.TIANDAO_SHOTS)
      await page.screenshot({ path: path.join(process.env.TIANDAO_SHOTS, name + '.png'), fullPage: true })
  }
  server.stderr.on('data', (data) => errors.push(data.toString()))
  try {
    browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
    const deadline = Date.now() + 20000
    while (!(await status().catch(() => null))) {
      if (server.exitCode !== null || Date.now() >= deadline) {
        throw Error('Tiandao test server failed to start. ' + errors.join(''))
      }
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    const desktop = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    const phone = await browser.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      reducedMotion: 'reduce',
    })
    const owner = await browser.newPage({ viewport: { width: 1280, height: 780 } })
    for (const p of [desktop, phone, owner]) {
      p.on('pageerror', (e) => errors.push(e.message))
      p.setDefaultTimeout(10000)
    }
    const writes = []
    for (const p of [desktop, phone])
      p.on('request', (r) => {
        if (r.method() === 'POST') writes.push(r.url())
      })
    await desktop.goto(root)
    const tiandao = desktop.locator('a[data-game=tiandao]')
    assert.equal(await tiandao.innerText(), '天道争锋')
    await tiandao.click()
    await desktop.waitForSelector('.rank')
    assert.equal(await desktop.innerText('#mode'), '本地演示')
    await desktop.click('#featured')
    await desktop.waitForSelector('#map[data-shot="film"]')
    assert.equal(await desktop.innerText('#turn'), '第 10 回合')
    await desktop.click('#cinema')
    await desktop.goto(root + '/games/tiandao?demo=1')
    await desktop.waitForSelector('.rank')
    assert.equal(await desktop.locator('.rank').count(), 4)
    assert.ok(await desktop.isHidden('#btn-new'))
    await desktop.waitForSelector('#duel[data-renderer="3d"]')
    assert.match(await desktop.innerText('#goal'), /72.*化神.*渡劫/)
    if ((await desktop.getAttribute('#play', 'aria-label')) === '暂停') await desktop.click('#play')
    const marker = desktop.locator('#tokens [data-seat=A]')
    const initial = await marker.boundingBox()
    const scene = desktop.locator('#duel')
    assert.ok((await scene.boundingBox()).width > 900)
    await desktop.mouse.move(472, 407)
    await desktop.mouse.down()
    await desktop.mouse.move(518, 438, { steps: 8 })
    await desktop.mouse.up()
    await desktop.waitForSelector('#duel[data-view=manual]')
    await desktop.waitForTimeout(150)
    const rotated = await marker.boundingBox()
    assert.ok(rotated && Math.hypot(initial.x - rotated.x, initial.y - rotated.y) > 10)
    await desktop.click('#home')
    await desktop.click('#overhead')
    await desktop.waitForTimeout(300)
    await shot(desktop, 'elevated')
    await desktop.click('#home')
    await desktop.click('#tokens [data-seat=A]')
    assert.match(await desktop.locator('.person .portrait').evaluate(el => el.style.backgroundImage), /image-set/)
    await desktop.click('#skin')
    assert.equal(await desktop.locator('#wardrobe [data-choose]').count(), 18)
    await desktop.waitForFunction(async () => {
      const ids = await import('/games/tiandao/cast.js')
      return (
        ids.identity('A', 'proxy|provider:glm-5.4', { models: {} }).id === 'zhipu' &&
        ids.identity('A', 'proxy|tencent:hy4-flash', { models: {} }).id === 'hunyuan' &&
        ids.identity('A', 'gateway|gpt-5', { models: {} }).id === 'openai' &&
        ids.identity('A', 'gateway|claude-opus', { models: {} }).id === 'claude'
      )
    })
    await desktop.waitForTimeout(300)
    await shot(desktop, 'cast')
    await desktop.click('[data-choose=zhipu]')
    await desktop.waitForSelector('#tokens [data-seat=A] [data-art=zhipu]')
    await desktop.reload()
    await desktop.click('#featured')
    await desktop.waitForSelector('#map[data-shot="summit"]')
    assert.ok(await desktop.isHidden('#film-view'))
    assert.equal(await desktop.locator('#betrayal').evaluate((el) => el.currentSrc), '')
    await desktop.click('#cinema')
    await desktop.click('.rank[data-seat=A] [data-art=zhipu]')
    await desktop.click('#skin')
    await desktop.click('[data-choose=deepseek]')
    await desktop.click('.rank[data-seat=B]')
    await desktop.click('#focus')
    await desktop.waitForSelector('#duel[data-view=B]')
    await desktop.click('#wide')
    await desktop.waitForSelector('#scroll.immersive')
    await desktop.waitForTimeout(300)
    await shot(desktop, 'follow')
    await desktop.click('#reverse')
    await desktop.click('#near')
    await desktop.click('#far')
    await desktop.click('#wide')
    await desktop.click('#home')
    await desktop.waitForSelector('#duel[data-view=wide]')
    await desktop.click('[data-site=藏剑峰]')
    assert.match(await desktop.innerText('#detail'), /太虚经/)
    await desktop.click('#close')
    const seek = async (p, n) => {
      await p.locator('#seek').evaluate((el, v) => {
        el.value = v
        el.dispatchEvent(new Event('input'))
      }, n)
      await p.waitForFunction((v) => document.getElementById('turn').textContent === '第 ' + v + ' 回合', n)
    }
    await seek(desktop, 4)
    await desktop.waitForTimeout(950)
    await shot(desktop, 'desktop')
    await seek(desktop, 9)
    await desktop.click('#next')
    await desktop.waitForSelector('#map[data-shot="film"]')
    assert.match(await desktop.innerText('#cinema'), /Claude.*背盟.*DeepSeek.*Gemini.*打断 GPT/)
    const movie = desktop.locator('#betrayal')
    assert.equal(await movie.evaluate((el) => el.muted), true)
    await desktop.click('#film-sound')
    assert.equal(await movie.evaluate((el) => el.muted), false)
    await desktop.waitForFunction(() => document.querySelector('#betrayal').currentTime > 1.75)
    await desktop.click('#freeze')
    assert.ok(await movie.evaluate((el) => el.paused))
    await shot(desktop, 'betrayal')
    await desktop.click('#freeze')
    assert.ok(await movie.evaluate((el) => !el.paused))
    await desktop.click('#film-view')
    await desktop.waitForSelector('#map[data-shot="summit"] #duel[data-renderer="3d"]')
    assert.ok(await desktop.isHidden('#tokens'))
    assert.ok(await movie.evaluate((el) => el.paused))
    await desktop.waitForTimeout(2150)
    await desktop.click('#freeze')
    // The button changes color for 200 ms even when the WebGL scene is frozen.
    await desktop.locator('#freeze').evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))
    await shot(desktop, 'summit')
    const paused = await desktop.screenshot()
    await desktop.waitForTimeout(120)
    assert.ok(paused.equals(await desktop.screenshot()), 'frozen encounter moved')
    await desktop.mouse.move(710, 490)
    await desktop.mouse.down()
    await desktop.mouse.move(542, 535, { steps: 6 })
    await desktop.mouse.up()
    await desktop.waitForTimeout(180)
    assert.ok(!paused.equals(await desktop.screenshot()), 'summit orbit unavailable')
    await desktop.click('#freeze')
    await desktop.click('#cinema')
    await desktop.click('#reprise')
    await desktop.click('#film-view')
    await desktop.waitForSelector('#map[data-shot="film"]')
    await desktop.click('#cinema')
    assert.ok(await movie.evaluate((el) => el.paused))
    assert.equal(await desktop.getAttribute('#map', 'data-shot'), null)
    await desktop.waitForSelector('#tokens [data-seat=A]')
    await desktop.click('#history')
    assert.equal(await desktop.locator('.chapter').count(), 10)
    assert.match(await desktop.innerText('.chapter[data-turn="10"]'), /Claude.*GPT.*中断/)
    const saved = desktop.waitForEvent('download')
    await desktop.click('#save-book')
    const book = fs.readFileSync(await (await saved).path(), 'utf8')
    assert.match(book, /盟书成灰/)
    assert.doesNotMatch(book, /第 11 回合/)
    await desktop.click('.chapter[data-turn="4"]')
    await desktop.click('#prev')
    assert.equal(await desktop.innerText('#turn'), '第 3 回合')
    await desktop.click('#speed')
    await desktop.click('.ar-speed-menu [data-rate="4"]')
    await desktop.click('#play')
    await desktop.waitForFunction(() => document.getElementById('turn').textContent.includes('4 回合'))
    await desktop.click('#play')
    await seek(desktop, 13)
    await desktop.click('#next')
    await desktop.waitForSelector('#map[data-shot="summit"] #cinema:not([hidden])')
    assert.match(await desktop.innerText('#cinema'), /渡劫飞升/)
    assert.ok(await desktop.isHidden('#film-view'))
    await desktop.waitForSelector('#cinema[hidden]', { state: 'attached' })
    assert.match(await desktop.innerText('#verdict'), /蓝色大肥鱼飞升/)
    await desktop.click('#change')
    await desktop.waitForFunction(() => document.getElementById('turn').textContent === '序章')
    assert.equal((await status()).matches[0].latest, 0)
    await phone.goto(root + '/games/tiandao?demo=1')
    await phone.waitForSelector('.rank')
    assert.equal(await phone.getAttribute('#play', 'aria-label'), '播放')
    assert.equal(await phone.getAttribute('#duel', 'data-renderer'), '3d')
    await seek(phone, 4)
    await shot(phone, 'phone')
    await seek(phone, 10)
    assert.ok(await phone.isHidden('#cinema'))
    await phone.click('#reprise')
    await phone.waitForSelector('#map[data-shot="film"]')
    await phone.click('#film-view')
    await phone.waitForSelector('#map[data-shot="summit"]')
    await phone.click('#cinema')
    for (const [width, height] of [
      [320, 568],
      [375, 667],
      [390, 844],
      [820, 1024],
      [1024, 768],
      [1440, 900],
    ]) {
      await phone.setViewportSize({ width, height })
      await seek(phone, 10)
      // Seeking the same turn does not guarantee a render at the new viewport.
      // Wait for Three.js to resize the drawing buffer and project the labels.
      await phone.waitForFunction(() => {
        const canvas = document.querySelector('#duel')
        const { clientWidth: w, clientHeight: h } = canvas
        const scale = Math.min(1.75, devicePixelRatio, Math.sqrt(1900000 / (w * h)))
        return w && h && Math.abs(canvas.width - w * scale) < 1 && Math.abs(canvas.height - h * scale) < 1
      })
      const issues = await phone.evaluate(() => {
        const result = []
        if (document.documentElement.scrollWidth > innerWidth) result.push('body')
        for (const k of ['#tokens button', '#sites button', '#controls button', '.rank']) {
          for (const el of document.querySelectorAll(k + ':not([hidden])')) {
            const r = el.getBoundingClientRect()
            if (r.left < 0 || r.right > innerWidth + 1 || !r.width) result.push(el.outerHTML.slice(0, 80))
          }
        }
        return result
      })
      assert.deepEqual(issues, [])
    }
    await owner.goto(root)
    await require('./owner.cjs')(owner, key)
    await owner.goto(root + '/games/tiandao')
    await owner.click('#btn-new')
    await owner.fill('#seed', '1')
    assert.equal(await owner.locator('#picks [data-pick]').count(), 4)
    await owner.click('#start')
    await owner.waitForSelector('#play[aria-label="暂停"]')
    await owner.click('#play')
    await owner.waitForSelector('#play[aria-label="开战"]')
    await owner.click('#next')
    await owner.waitForFunction(() => document.getElementById('turn').textContent.includes('回合'))
    await owner.click('#speed')
    await owner.click('.ar-speed-menu [data-rate="4"]')
    await owner.click('#play')
    await owner.waitForSelector('#ending:not([hidden])', { timeout: 19000 })
    const archived = (await status()).matches[0]
    assert.equal(archived.winner, 'A')
    assert.equal(archived.latest, 14)
    assert.equal(archived.usage.count, 56)
    await owner.click('#btn-usage')
    await owner.waitForFunction(() => document.querySelector('[data-um="tab-calls"] span')?.textContent === '56')
    await owner.click('[data-um="tab-calls"]')
    await owner.waitForSelector('[data-row="0"]')
    await owner.keyboard.press('Escape')
    const summary = await get('/api/hub/summary')
    assert.equal(summary.recent.find((m) => m.game === 'tiandao').id, archived.id)
    assert.equal(summary.leaderboard.find((m) => m.model_key === 'local').games_breakdown.tiandao, 1)
    await phone.goto(root + '/games/tiandao?match=' + archived.id + '&replay')
    await phone.waitForSelector('.rank')
    await phone.click('#latest')
    await phone.waitForSelector('#ending:not([hidden])')
    await phone.click('#btn-matches')
    assert.match(await phone.innerText('#matches-body'), /境界|化神/)
    assert.ok(await phone.isHidden('#btn-new'))
    const compat = await browser.newPage({ viewport: { width: 900, height: 640 }, reducedMotion: 'reduce' })
    await compat.addInitScript(() => {
      const get = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        return type === 'webgl2' ? null : get.call(this, type, ...args)
      }
    })
    await compat.goto(root + '/games/tiandao?demo=1')
    await compat.waitForSelector('#map.flat .portrait')
    assert.ok(await compat.isVisible('#compat'))
    await compat.click('#next')
    assert.equal(await compat.innerText('#turn'), '第 1 回合')
    await seek(compat, 10)
    await compat.click('#reprise')
    await compat.waitForSelector('#map[data-shot="film"]')
    assert.ok(await compat.isHidden('#film-view'))
    await compat.click('#cinema')
    assert.ok(await compat.isVisible('#compat'))
    await compat.close()
    assert.deepEqual(writes, [])
    assert.deepEqual(errors, [])
    console.log('TIANDAO E2E PASS', archived.latest, archived.winner, archived.usage.count)
  } finally {
    await browser?.close()
    server.kill()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
