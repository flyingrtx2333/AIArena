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
import json, runpy, threading, time
from aiarena.models import connections
barrier = threading.Barrier(4, timeout=5)
complete = set()
rejected = {}
samples = {
    "gpt-6-luna": ("我先抢铁路口，", "逼B回防。C就能从另一侧包抄，但我的侧翼会露出空当。"),
    "gemini-3.5-flash-lite": ("A在试探我。", "我得先封住中线，给D留一条支援通道。"),
    "hy4-flash": ("B已经向前压。", "趁对手来不及回防，沿铁路绕到侧翼。"),
    "deepseek-v4.1-flash-1214": ("先别急着换子。", "C还藏着一手，我要留住退路。"),
}
def fake_call(provider, token, payload, publish):
    assert provider == "flyingrtx" and payload["stream"]
    opening = "同时秘密布阵" in payload["messages"][0]["content"]
    model = payload["model"]
    retry_game = opening and model in complete
    if opening and not retry_game:
        barrier.wait()
    elif not opening:
        assert len(complete) == 4, "move before deployment"
    def chunks():
        if retry_game:
            rejected[model] = rejected.get(model, 0) + 1
            answer = "阵号 4" if rejected[model] > 2 else "1 1-27"
            yield b"data: " + json.dumps({"choices":[{"delta":{"content":answer},"finish_reason":"stop"}]}).encode()
            return
        if opening:
            i = list(samples).index(model)
            for part in ("正在布阵，", ("两翼先探路。", "先抢中线。", "准备纵深防守。", "选择侧翼突破。")[i]):
                yield b"data: " + json.dumps({"choices":[{"delta":{"reasoning_content":part}}]}).encode()
                time.sleep(.74 + .24 * i)
            complete.add(model)
            plans = ("我想逼对方绕到右路。|我让军长先探路，司令在后面接应。",
                     "我在左路留雷，防止对手绕后。|我要用司令抢下中路。",
                     "我想守住旗前，给回援争取时间。|我把大子留在中路，等对手深入。",
                     "我得防着敌军沿铁路直扑大本营。|我准备用军长和师长从左路突破。")
            yield b"data: " + json.dumps({"choices":[{"delta":{"content":f"{i+1}|{plans[i]}"},"finish_reason":"stop"}]}).encode()
            return
        if "speech" in payload["messages"][0]["content"]:
            reaction = json.loads(payload["messages"][-1]["content"])
            assert "本步结果" in reaction or "刚刚" in reaction
            assert model.startswith(("deepseek", "gpt"))
            # Both parties to the first trade are invited. One stays silent.
            command = (dict(expression="sweat", intensity=0.76, speech="C，给条活路呗！")
                       if model.startswith("deepseek") else dict(expression="neutral", speech=""))
            yield b"data: " + json.dumps({"choices":[{"delta":{"content":json.dumps(command)},"finish_reason":"stop"}]}).encode()
            return
        for part in samples[payload["model"]]:
            yield b"data: " + json.dumps({"choices":[{"delta":{"reasoning_content":part}}]}).encode()
            time.sleep(.8)
        enemy = dict(zip(samples, "BADC"))[payload["model"]]
        command = {"move": 1, "tactic": f"沿铁路试探，防止{enemy}反扑。", "reason":"师长守住71格"}
        if model.startswith("gpt"):
            command["mind"] = ["标 119 军长/司令"]
        assert "listen" not in payload["messages"][0]["content"]
        yield b"data: " + json.dumps({"choices":[{"delta":{"content":json.dumps(command)},"finish_reason":"stop"}]}).encode()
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
    const deadline = Date.now() + 20000
    while (!await get('status').catch(() => null)) {
      if (server.exitCode !== null || Date.now() > deadline) throw Error(errors.join('\n') || 'Junqi server unavailable')
      await desktop.waitForTimeout(100)
    }
    await desktop.goto(url + '/#game=junqi')
    await desktop.waitForSelector('.dock-card.active[data-game=junqi]')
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
    const actorImages = /\/shared\/actors\/(?:compact\/)?[\w-]+\.webp$/
    await desktop.route(actorImages, async (r) => {
      await images
      await r.continue()
    })
    await desktop.click('#btn-launch')
    await desktop.waitForSelector('#playback:visible')
    await desktop.waitForSelector('#rail-list article:visible')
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
    await desktop.unroute(actorImages)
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
    // The four faces must read as part of their own arm of the board.
    const checkPositions = (wide) => {
      const box = document.querySelector('#board').getBoundingClientRect()
      const faces = [...document.querySelectorAll('#roster .portrait')].map((node) => {
        const r = node.getBoundingClientRect()
        return [(r.left + r.width / 2 - box.x) / box.width, (r.top + r.height / 2 - box.y) / box.height]
      })
      const [south, west, north, east] = faces
      return (
        south[0] > 0.66 && south[1] > 0.66 &&
        north[0] < 0.34 && north[1] < 0.34 &&
        (wide
          ? west[0] < 0 && east[0] > 1 && [west, east].every(([, y]) => Math.abs(y - 0.5) < 0.1)
          : west[0] < 0.34 && west[1] > 0.66 && east[0] > 0.66 && east[1] < 0.34)
      )
    }
    assert.ok(await desktop.evaluate(checkPositions, true))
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
          'openrouter|xiaomi/mimo-v2.6-flash:free',
          'openrouter|meta/muse-ember-1.1',
          'openrouter|upstage/solar-mini-4-5',
          'openrouter|thinkingmachines/inkling-2-mini',
          'test|no-match',
        ].map((k) => identity('A', k))
      }),
      ['openai', 'gemini', 'grok', 'deepseek', 'mimo', 'meta', 'solar', 'inkling', ''],
    )
    await desktop.click('#cast-btn')
    assert.equal(await desktop.locator('#cast-list button').count(), 21)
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
    const flagSlot = await desktop.getAttribute('.cell.selected', 'data-index')
    await desktop.click('.cell[data-index="0"]')
    const swapAlert = desktop.getByRole('alertdialog', { name: '无法交换棋子' })
    await swapAlert.waitFor()
    assert.equal(await swapAlert.locator('p').textContent(), '军旗只能放在大本营')
    assert.equal(await desktop.locator('#notice').isVisible(), false)
    await swapAlert.getByRole('button', { name: '知道了' }).click()
    assert.equal(await desktop.getAttribute('.cell.selected', 'data-index'), flagSlot)
    assert.equal(await desktop.getAttribute('.cell.selected', 'data-piece'), 'A旗')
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
    await desktop.fill('#formation-name', '试验阵型')
    await desktop.click('#formation-new button')
    await desktop.waitForSelector('#formation-library', { state: 'hidden' })
    const before = await desktop.locator('[data-index="0"]').getAttribute('data-piece')
    await desktop.click('[data-index="0"]')
    await desktop.click('[data-index="1"]')
    assert.equal(await desktop.locator('[data-index="1"]').getAttribute('data-piece'), before)
    await desktop.click('#restore')
    await desktop.locator('#formation-list div').filter({ hasText: '试验阵型' }).locator('button').first().click()
    assert.equal(await desktop.getAttribute('[data-index="0"]', 'data-piece'), before)
    await desktop.click('#start')
    await desktop.waitForSelector('#play:visible')
    assert.equal(await desktop.getAttribute('#lead-art', 'data-pose'), 'think')
    for (const speed of [1.5, 4, 1]) {
      await desktop.click('#fast')
      await desktop.click(`.ar-speed-menu [data-rate="${speed}"]`)
      assert.equal(await desktop.textContent('#fast'), speed + '×')
    }
    assert.equal(await desktop.locator('[data-camp]').count(), 20)
    await desktop.click('.cell.possible[data-index="0"]')
    const camp = desktop.locator('[data-camp][data-index="6"]')
    await camp.hover()
    assert.equal(await camp.getAttribute('aria-label'), '行营 · 可到达')
    await desktop.waitForSelector('#trail path', { state: 'attached' })
    await shot(desktop, 'selected')
    // Keep the move request pending until the preview reaches the camp.
    // Neither the result nor a second move should be committed locally.
    let releaseMove
    const gate = new Promise(resolve => { releaseMove = resolve })
    let sent = 0
    const holdMove = async route => {
      if (route.request().postDataJSON()?.action === 'move') {
        sent++
        await gate
      }
      await route.continue()
    }
    await desktop.route('**/junqi/practice', holdMove, { times: 1 })
    try {
      await camp.click()
      await desktop.waitForFunction(() => {
        const piece = document.querySelector('.flight')?.getBoundingClientRect()
        const target = document.querySelector('.cell[data-index="6"]').getBoundingClientRect()
        return piece && Math.hypot(piece.x - target.x, piece.y - target.y) < 1
      })
      assert.match(await desktop.innerText('#counter'), /^0 /)
      assert.equal(await desktop.locator('.cell.move, .cell.selected').count(), 0)
      assert.equal(sent, 1)
    } finally {
      releaseMove()
    }
    await desktop.waitForFunction(() => document.querySelector('#counter').textContent.startsWith('4 /'))
    assert.equal(await desktop.locator('.player .quip:visible').count(), 0)
    assert.ok(await desktop.isHidden('#room-history'))
    assert.equal(await desktop.locator('#log .chat-entry').count(), 0)
    assert.match(await camp.getAttribute('aria-label'), /行营内，受保护/)
    assert.equal(await camp.evaluate((el) => getComputedStyle(el, '::before').content), '"营"')
    await desktop.click('#log [data-turn="2"]')
    await desktop.waitForSelector('#log .traced')
    await desktop.reload()
    await desktop.waitForFunction(() => document.querySelector('#counter').textContent.startsWith('4 /'))
    assert.ok(await desktop.isHidden('#room-history'))
    assert.equal(await desktop.locator('#log [data-turn]').count(), 4)
    assert.equal(await desktop.locator('.player .quip:visible').count(), 0)
    await shot(desktop, 'play')
    await phone.goto(url + '/games/junqi')
    await phone.waitForFunction(() =>
      [...document.querySelectorAll('#roster canvas')].every((c) => c.toDataURL().length > 12000),
    )
    assert.equal(
      await phone.evaluate(() =>
        performance
          .getEntriesByType('resource')
          .some((e) => /\/shared\/actors\/(?:compact\/)?[\w-]+\.webp$/.test(e.name)),
      ),
      false,
    )
    await phone.tap('#btn-login')
    await phone.waitForSelector('#login-name:visible')
    await phone.goto(url + '/games/junqi?play')
    await phone.waitForSelector('#start')
    assert.ok(await phone.evaluate(checkPositions, false))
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
    const turnFace = phone.locator('#network .turn-face')
    assert.equal(await turnFace.evaluate(el => getComputedStyle(el).opacity), '1')
    await phone.tap('.cell[data-index="34"]')
    await phone.tap('[data-guess="军长"]')
    await shot(phone, 'mobile-mark')
    await phone.tap('#mark-save')
    await phone.waitForSelector('.cell.suspected[data-index="34"]')
    await phone.reload()
    await phone.waitForSelector('.cell.suspected[data-index="34"]')
    assert.equal(await phone.locator('.cell.suspected').innerText(), '军长')
    await phone.tap('.cell.possible')
    await phone.tap('.move')
    await phone.waitForFunction(() => document.querySelector('#counter').textContent.startsWith('4 /'))
    await phone.tap('#last')
    await phone.waitForFunction(() => document.querySelector('#phase').textContent === '本轮回看')
    assert.equal(await turnFace.evaluate(el => getComputedStyle(el).opacity), '0')
    await phone.waitForFunction(() => document.querySelector('#counter').textContent.startsWith('4 /'))
    assert.equal(await turnFace.evaluate(el => getComputedStyle(el).opacity), '1')
    assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth), 390)
    assert.equal((await get('status')).matches[0].latest, 0)
    await phone.tap('#surrender')
    await phone.tap('dialog.ar-decision [data-cancel]')
    assert.ok(await phone.isVisible('#surrender'))
    await phone.tap('#surrender')
    await phone.tap('dialog.ar-decision [data-accept]')
    await phone.waitForSelector('#headline:text("东西联军胜")')
    assert.ok(await phone.isHidden('#surrender'))
    await phone.reload()
    await phone.waitForSelector('#hint:text("南军投降")')
    await phone.tap('#last')
    assert.equal(await phone.locator('#trail path').count(), 0)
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
    await desktop.click('[data-mp="pick"][data-key="flyingrtx|gpt-6-luna"]')
    await desktop.waitForFunction(
      () => document.querySelector('#rail-list [data-side="C"] strong').textContent === 'gpt-6-luna',
    )
    await desktop.click('#rail-list [data-side="C"] .swap')
    await desktop.click('[data-mp="pick"][data-key="local"]')
    await desktop.waitForFunction(
      () => document.querySelector('#rail-list [data-side="C"] strong').textContent === 'GPT',
    )
    await desktop.click('#btn-new')
    assert.equal(await desktop.inputValue('#limit'), '400')
    await shot(desktop, 'create')
    await desktop.fill('#seed', '176')
    await desktop.selectOption('#limit', '100')
    await desktop.click('#launch')
    await desktop.waitForSelector('#playback:visible')
    await desktop.click('#speed')
    await desktop.click('.ar-speed-menu [data-rate="4"]')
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
    const control = async (body, expected = 200) =>
      desktop.evaluate(async ({ data, expected }) => {
        const response = await fetch('/api/games/junqi/control', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        })
        if (response.status !== expected) {
          const { error } = await response.json()
          throw Error(`${data.action} expected HTTP ${expected}, got ${response.status} ${error || ''}`)
        }
      }, { data: body, expected })
    await control({ action: 'new', models: { A: 'local', B: 'local' } }, 400)
    await control({ action: 'speed', speed: 4 })
    await control({ action: 'new', seed: 72, max_turns: 20 })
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
    await phone.waitForSelector('#field[data-topic=mines]')
    await phone.selectOption('#perspective', 'B')
    assert.equal(await phone.locator('.marked').count(), 4)
    assert.equal(await phone.locator('.concealed.marked').count(), 0)
    assert.equal(await phone.locator('.plan:disabled').count(), 3)
    await phone.click('#leave-plan')
    await phone.waitForFunction(() => +document.querySelector('#scrub').value > 0)
    // Only visible casualties and public reveals may change the audio.
    const cues = await desktop.evaluate(async () => {
      const { combatCue } = await import('/games/junqi/sound.js')
      const battle = (a, d, outcome, viewer = '', reveal = []) => {
        const event = { path: [0, 1], outcome, reveal }
        const { impact, officer } = combatCue(event, ['A' + a, 'B' + d], viewer)
        return [impact, officer]
      }
      return [
        battle('军长', '师长', '攻克'),
        battle('师长', '军长', '失利'),
        battle('军长', '司令', '失利'),
        battle('司令', '军长', '攻克'),
        battle('连长', '连长', '同归于尽'),
        battle('炸弹', '司令', '同归于尽', '', ['B']),
        battle('军长', '地雷', '失利'),
        battle('工兵', '地雷', '攻克'),
        battle('炸弹', '军长', '同归于尽', 'C'),
        battle('连长', '地雷', '失利', 'A'),
        battle('炸弹', '司令', '同归于尽', 'C', ['B']),
      ]
    })
    assert.deepEqual(cues, [
      ['capture', ''], ['rebuff', ''], ['rebuff', '军长'], ['capture', '军长'], ['clash', ''],
      ['blast', '司令'], ['mine', '军长'], ['defuse', ''], ['clash', ''], ['rebuff', ''], ['clash', '司令'],
    ])
    // Exercise the real decoder, mixer settings and paused replay in isolation.
    await desktop.addInitScript(() => {
      window.audioStarts = []
      window.scores = []
      const start = AudioBufferSourceNode.prototype.start
      AudioBufferSourceNode.prototype.start = function (...args) {
        window.audioStarts.push(this.loop ? 'music' : 'effect')
        if (this.loop) window.scores.push(this.buffer.duration)
        return start.apply(this, args)
      }
    })
    await desktop.goto(url + '/games/junqi?match=' + completed.id + '&replay&paused=1')
    await desktop.click('#speed')
    const speeds = desktop.locator('.ar-speed-menu')
    assert.equal(await speeds.locator('[role=menuitemradio]').count(), 12)
    assert.equal(await speeds.locator('[aria-checked=true]').innerText(), '1×')
    await speeds.locator('[data-rate="1.75"]').click()
    assert.equal(await desktop.textContent('#speed'), '1.75×')
    assert.equal(await speeds.count(), 0)
    await desktop.click('#speed')
    await desktop.keyboard.press('ArrowRight')
    await desktop.keyboard.press('Escape')
    assert.equal(await speeds.count(), 0)
    assert.equal(await desktop.textContent('#speed'), '1.75×')
    assert.equal(await desktop.inputValue('#scrub'), '0')
    assert.equal(await desktop.getAttribute('#scrub', 'data-playing'), 'false')
    assert.equal((await get('status')).speed, 4)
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
    await desktop.waitForSelector('#orders[data-phase=deploy]:visible')
    assert.equal(await desktop.locator('.concealed').count(), 100)
    await desktop.waitForSelector('#field[data-topic=mines]')
    assert.equal(await desktop.locator('.cell.marked').count(), 16)
    assert.equal(await desktop.locator('.plan q:visible').count(), 0)
    await desktop.click('#toggle')
    await desktop.click('[data-layer=force]')
    assert.equal(await desktop.locator('.cell.marked').count(), 16)
    await desktop.click('#leave-plan')
    await desktop.click('#toggle')
    await desktop.waitForSelector('#orders[data-phase=deploy]:visible')
    await desktop.waitForSelector('#plan-key:visible')
    await desktop.click('#leave-plan')
    await desktop.waitForSelector('#orders[data-phase=start]:visible')
    assert.equal(await desktop.locator('.concealed').count(), 0)
    await desktop.waitForFunction(() => new Set(window.scores).size === 2)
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
        .then((a) => a.map((s) => (s.startsWith('布阵') ? 0 : parseInt(s.split(' ')[1])))),
      [13, 9, 5, 1, 0],
    )
    await desktop.click('#notes-close')
    await desktop.click('#first')
    await desktop.waitForFunction(() => document.querySelector('#counter').textContent.startsWith('0 /'))
    for (const summary of await desktop.locator('#rail-list .read p').allTextContents()) {
      assert.match(summary, /营.*(雷|封旗)/)
    }
    await desktop.locator('#scrub').press('End')
    await desktop.waitForFunction(() => document.querySelector('#headline').textContent === '和棋')
    await desktop.goto(url + '/games/junqi')
    await desktop.click('#btn-new')
    for (const [i, side] of [...'ABCD'].entries()) {
      await desktop.click('[data-pick=' + side + ']')
      await desktop.click('[data-mp="pick"][data-key="flyingrtx|' + models[i] + '"]')
    }
    await control({ action: 'speed', speed: 1 })
    await desktop.fill('#seed', '176')
    await shot(desktop, 'model-picks')
    await desktop.click('#launch')
    await desktop.waitForSelector('#orders[data-phase=deploy]:visible')
    assert.equal(await desktop.locator('.concealed').count(), 100)
    await shot(desktop, 'deployment')
    await desktop.waitForFunction(() => document.querySelectorAll('#rail-list .receiving').length === 4)
    await desktop.waitForSelector('#roster .deploy-state[data-phase=busy] time[data-start]')
    await desktop.waitForFunction(() => document.querySelectorAll('#rail-list .deployed').length >= 1)
    const arranging = await get('status')
    assert.equal(arranging.matches[0].latest, 0)
    assert.deepEqual(arranging.streams, {})
    assert.ok(Object.keys(arranging.deployment.seconds).length >= 1)
    assert.doesNotMatch(JSON.stringify(arranging.deployment), /thought|response|pieces|plan/)
    const masked = (await get('frame?id=' + arranging.id + '&turn=0')).state
    assert.equal(masked.active, '')
    assert.equal(masked.pending, undefined)
    assert.equal(masked.board.filter((p) => p.endsWith('?')).length, 100)
    await shot(desktop, 'ready-progress')
    await desktop.waitForSelector('#field[data-topic=mines]')
    assert.equal(await desktop.locator('.cell.marked.flag').count(), 4)
    assert.equal(await desktop.locator('.cell.marked:not(.flag)').count(), 12)
    assert.equal(await desktop.locator('.plan q:visible').count(), 4)
    assert.match(await desktop.textContent('.plan b'), /左营.*双雷护旗/)
    await shot(desktop, 'mine-analysis')
    await desktop.waitForSelector('#field[data-topic=force]')
    const reviewing = await get('status')
    assert.equal(reviewing.matches[0].latest, 0)
    assert.equal(reviewing.matches[0].usage.count, 4)
    assert.deepEqual(reviewing.streams, {})
    assert.match(await desktop.textContent('.plan b'), /右翼.*3 枚强子/)
    assert.equal(await desktop.locator('.cell.marked').count(), 16)
    await desktop.click('[data-index="9"][data-piece="A司令"]')
    assert.equal(await desktop.locator('.marked:not(.subdued)').count(), 4)
    await shot(desktop, 'army-analysis')
    await desktop.waitForSelector('#orders[data-phase=start]:visible')
    await shot(desktop, 'start')
    const initial = (await get('frame?id=' + arranging.id + '&turn=0')).state
    assert.equal(initial.active, 'A')
    assert.equal(initial.phase, 'play')
    assert.match(initial.plans.A.mines, /绕到右路/)
    assert.doesNotMatch(JSON.stringify(initial), /正在布阵|两翼先探路/)
    assert.deepEqual(
      [0, 30, 60, 90].map((i) => initial.board[i].slice(1)),
      ['师长', '旅长', '工兵', '军长'],
    )
    const south = '#rail-list [data-side="A"] .read p'
    await desktop.waitForFunction((q) => document.querySelector(q).textContent === '我先抢铁路口，', south)
    assert.deepEqual(await desktop.locator('#rail-list strong').allTextContents(), models)
    assert.deepEqual(await desktop.locator('.seat-meta span').allTextContents(), models.map(() => '思考 · 平台默认'))
    assert.deepEqual((await get('status')).streams, {})
    await desktop.waitForFunction(
      (q) => document.querySelector(q).textContent.includes('我先抢铁路口，逼Gemini回防。混元四就能'),
      south,
    )
    await desktop.waitForSelector('#orders[data-phase=turn]:visible')
    await desktop.waitForFunction(
      () =>
        document.querySelector('#rail-list [data-side="A"].receiving') && +document.querySelector('#scrub').max === 4,
    )
    await desktop.waitForFunction((q) => document.querySelector(q).textContent.endsWith('空当。'), south)
    await desktop.waitForFunction(() =>
      /^思考中 · [1-9]\d*秒$/.test(document.querySelector('#rail-list [data-side="A"] .seat-meta time').textContent),
    )
    await shot(desktop, 'stream')
    await control({ action: 'pause' })
    await desktop.waitForFunction(() => document.querySelector('#toggle').textContent === '继续')
    const result = await get('status')
    const id = result.id
    const frame = await get('frame?id=' + id + '&turn=4')
    // D's untouched first-row attacker traded with A's own 军长. A can rule
    // out its lone 军长 at 119, but the remaining 司令 guess is still private.
    assert.deepEqual(frame.marks.A[118].ranks, ['司令'])
    assert.equal(frame.marks.A[118].inferred, undefined)
    assert.equal(frame.state._books, undefined)
    assert.equal(frame.state._marks, undefined)
    assert.equal(frame.state.plans, undefined)
    assert.equal(frame.state.players.A.report.effort, 'auto')
    assert.equal(frame.state.players.A.report.source, 'model')
    assert.equal(frame.state.players.A.report.text, '沿铁路试探，防止Gemini反扑。')
    assert.equal(frame.state.players.D.report.text, '沿铁路试探，防止混元四反扑。')
    assert.equal(frame.state.players.D.report.expression, 'sweat')
    assert.equal(frame.state.players.D.report.intensity, 0.76)
    assert.equal(frame.state.players.D.report.quip, '混元四，给条活路呗！')
    assert.equal(await desktop.locator('.player[data-side="D"] .quip:visible').innerText(), '混元四，给条活路呗！')
    assert.doesNotMatch(JSON.stringify(frame), /我先抢铁路口|师长守住71格|_tracks|_plans|_orders|_campaign/)
    assert.equal((await get('calls?id=' + id)).rows[0].thought, undefined)
    for (const page of [desktop, phone]) {
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.goto(url + '/games/junqi?match=' + id + '&replay')
      await page.waitForSelector('#playback:visible')
      await page.click('#latest')
      await page.waitForFunction((q) => document.querySelector(q).textContent.includes('铁路'), south)
      await page.waitForSelector('.player[data-side="D"] .quip:visible')
      assert.equal(await page.locator('.quip:visible').count(), 1)
      assert.ok(await page.locator('.quip').evaluateAll((bubbles) => {
        const keepClear = [...document.querySelectorAll('.cell, .nameplate')].map((el) => el.getBoundingClientRect())
        return bubbles.every((el) => {
          const { hidden, textContent } = el
          el.hidden = false
          el.textContent = '混元四，这条路我包了，有本事再来呀！'
          const r = el.getBoundingClientRect()
          el.textContent = textContent
          el.hidden = hidden
          return r.left >= 0 && r.right <= innerWidth && !keepClear.some(
            (c) => r.right > c.left && c.right > r.left && r.bottom > c.top && c.bottom > r.top,
          )
        })
      }))
      await shot(page, page === desktop ? 'quip' : 'quip-mobile')
      await page.selectOption('#perspective', 'A')
      const guess = page.locator('.cell[data-index="118"]')
      assert.equal(await guess.innerText(), '司令')
      assert.equal(await guess.getAttribute('data-piece'), 'D?')
      await page.selectOption('#perspective', 'C')
      assert.equal(await guess.getAttribute('data-guess'), null)
      await page.selectOption('#perspective', '')
      assert.equal(await page.locator('.cell.suspected').count(), 0)
      await page.click('#chat')
      const spoken = page.locator('#table-chat button[data-turn="4"]')
      assert.equal(await spoken.locator('span').innerText(), '混元四，给条活路呗！')
      assert.equal(await page.locator('#table-chat button').count(), 1)
      // Pausing lets an in-flight fifth move land. Seek the actual utterance first.
      await spoken.click()
      await page.waitForSelector('#table-chat button[data-turn="4"][aria-current="true"]')
      await page.click('#prev')
      await page.waitForSelector('#table-chat button', { state: 'detached' })
      await page.click('#next')
      await spoken.waitFor()
      await page.click('#insights')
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
    // A pause can leave the last streamed response in flight until its frame is saved.
    await desktop.waitForFunction(async () => !(await (await fetch('/api/games/junqi/status')).json()).busy)
    // An illegal flag swap and a failed correction must not discard other seats.
    await desktop.goto(url + '/games/junqi')
    await desktop.waitForSelector('#playback:visible')
    await control({
      action: 'new',
      seed: 176,
      models: { A: 'local', B: 'local', C: 'local', D: 'flyingrtx|' + models[3] },
    })
    await desktop.waitForFunction(() => document.querySelector('#toggle').textContent === '重试布阵')
    const stalled = await get('status')
    assert.equal(stalled.matches[0].config.max_turns, 400)
    assert.deepEqual(stalled.deployment.ready, ['A', 'B', 'C'])
    assert.deepEqual(stalled.deployment.failed, ['D'])
    await desktop.waitForSelector('#roster [data-side=D] .deploy-state[data-phase=failed]')
    await desktop.locator('#rail-list [data-side=D] .read').filter({ hasText: '阵型或换位不合法' }).waitFor()
    for (const width of [1212, 390, 320, 1440]) {
      await desktop.setViewportSize({ width, height: width > 1300 ? 900 : 760 })
      assert.equal(await desktop.textContent('#rail-list [data-side=D] strong'), models[3])
      assert.ok(await desktop.evaluate(() => {
        const header = document.querySelector('header')
        const labels = document.querySelectorAll('#rail-list .seat-name strong, #roster .nameplate strong')
        return header.scrollWidth <= header.clientWidth + 1 && [...labels].every(
          (el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1,
        )
      }), 'clipped deployment controls at ' + width)
    }
    assert.equal(stalled.matches[0].latest, 0)
    assert.equal(stalled.running, false)
    const waiting = (await get('frame?id=' + stalled.id + '&turn=0')).state
    assert.equal(waiting.pending, undefined)
    assert.equal(waiting.board.filter((p) => p.endsWith('?')).length, 100)
    await desktop.click('#toggle')
    await desktop.waitForSelector('#field[data-topic=mines]')
    await desktop.click('#toggle')
    await desktop.waitForFunction(() => document.querySelector('#toggle').textContent === '继续')
    assert.equal((await get('status')).matches[0].latest, 0)
    await desktop.waitForSelector('#field[data-topic=mines]')
    const retried = (await get('calls?id=' + stalled.id)).rows.filter((r) => !r.turn)
    assert.deepEqual(
      retried.map((r) => r.seat),
      ['D', 'A', 'B', 'C', 'D', 'D'],
    )
    assert.equal(retried.filter((r) => r.failed).length, 2)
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
