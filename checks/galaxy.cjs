const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')

const root = path.resolve(__dirname, '..')
const assets = path.join(root, 'public')
const origin = 'http://arena.test'
const game = '/games/starorbit'

// Real opening position, no live database, saved credentials or inference.
function opening(dir) {
  return JSON.parse(execFileSync(process.env.PYTHON || 'python3', ['-B', '-c', `
import json
from aiarena.models import connections
from games.starorbit.archive import Archive

archive = Archive()
mid = archive.create(65532, dict(models=dict.fromkeys("ABCDEF", "local"), width=8, limit=72, style="quality"))
frame = archive.frame(mid, 0)
status = dict(id=mid, ruleset=frame["state"]["ruleset"], matches=archive.listing(),
              models={"local": "Qwen3 1.7B"}, profiles=connections.public(), streams={},
              running=False, busy=False, speed=1, spectator=False, error="")
print(json.dumps(dict(status=status, frame=frame, calls=dict(rows=archive.calls(mid)))))
`], {
    cwd: root,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: dir, ORBIT_DB: ':memory:', ORBIT_PROFILES: path.join(dir, 'profiles.json') },
  }))
}

test('StarOrbit opening, rules, identity, landmarks, provider settings and mobile', async (t) => {
  const previews = path.join(root, '.worktrees')
  fs.mkdirSync(previews, { recursive: true })
  const dir = fs.mkdtempSync(path.join(previews, 'galaxy-check-'))
  const screenshots = process.env.ORBIT_SCREENSHOTS === '1'
  if (!screenshots) t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const data = opening(dir)
  const b = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader', '--no-proxy-server'],
  })
  try {
    const p = await b.newPage({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' })
    p.setDefaultTimeout(9000)
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('console', (e) => {
      if (e.type() === 'error') errors.push(e.text().slice(0, 500))
    })
    await p.route('**/*', async (route) => {
      const req = route.request()
      const url = new URL(req.url())
      if (req.method() === 'GET' && url.origin === origin) {
        const endpoint = url.pathname.match(/^\/api\/games\/starorbit\/(status|frame|calls)$/)
        if (endpoint) return route.fulfill({ json: data[endpoint[1]] })
        const file = path.join(assets, url.pathname === game ? game + '/index.html' : decodeURIComponent(url.pathname))
        if (file.startsWith(assets + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile())
          return route.fulfill({ path: file })
      }
      errors.push(req.method() + ' ' + url)
      return route.abort()
    })
    const shot = async (n, ms = 850) => {
      if (!screenshots) return
      await p.waitForTimeout(ms)
      await p.screenshot({ path: path.join(dir, n + '.png') })
    }
    const goto = async (extra = '') => {
      await p.goto(origin + game + '?match=' + data.status.id + extra)
      await p.waitForSelector('.country', { state: 'attached' })
    }
    const click = async (s) => await p.locator(s).first().click()
    await goto()
    assert.equal(await p.locator('.country').count(), 6)
    assert.equal(await p.locator('.tag').count(), 49)
    assert.equal(await p.locator('.country .identityName strong').first().textContent(), '第1帝国')
    assert.equal(await p.locator('.country .identityName small').first().textContent(), 'Qwen3 1.7B')
    const faces = await p.locator('.country img.leader-face').evaluateAll((imgs) => imgs.map((img) => img.src))
    assert.equal(new Set(faces).size, 6)
    await shot('galaxy')
    await click('.country')
    await p.waitForSelector('#drawer .ruler')
    assert.equal(await p.locator('#drawer .seat-model-name').textContent(), 'Qwen3 1.7B')
    assert.match(await p.locator('#vision').getAttribute('aria-label'), /第1帝国视角.*战争迷雾/)
    await shot('identity')
    await click('.ruler [data-act="fog"][data-key=""]')
    await click('[data-open="mail"]')
    assert.equal(await p.locator('#pair option').count(), 16)
    await click('#close')
    await click('#fresh')
    await p.selectOption('#width', '16')
    for (const seats of [8, 2]) {
      await p.selectOption('#count', String(seats))
      assert.equal(await p.locator('#drawer .player .model-trigger:enabled').count(), seats)
      assert.equal(await p.locator('#width option:checked').textContent(), (seats * 16 + 1) + ' 星系')
      const goal = await p.locator('#goal').innerText()
      assert.match(goal, /军事统一.*唯一幸存国/)
      assert.match(goal, /科技胜利.*满 6 项.*连续 3 天领先至少 2 项/)
      assert.match(goal, /对手达 5 项后.*连续 3 天连通银心.*至少 2 处晶脉运转/)
      if (seats === 8) await shot('configuration')
    }
    await click('#close')
    await click('header [data-open="rules"]')
    assert.match(await p.locator('#body').innerText(), /银心阵列.*满科技.*0 号星系.*联邦成员.*重新计时/)
    await click('#close')
    await click('[data-open="atlas"]')
    assert.equal(await p.locator('.atlas').count(), 49)
    await shot('catalog')
    await click('[data-key="白矮星"]')
    assert.equal(await p.locator('.atlas').count(), 6)
    await click('[data-key="黑洞"]')
    assert.equal(await p.locator('.atlas').count(), 1)
    await click('.atlas')
    assert.match(await p.locator('#local-kind').innerText(), /黑洞/)
    assert.equal(await p.locator('#local-name').innerText(), '人马座中心黑洞')
    await shot('singularity', 1600)
    await goto('&star=太阳系')
    await p.waitForSelector('#drawer')
    assert.match(await p.locator('#body').innerText(), /海王星/)
    await shot('sol', 1700)
    await goto('&providers=flyingrtx')
    assert.equal(await p.locator('#providers-modal .pm-vendor.active').getAttribute('data-key'), 'flyingrtx')
    assert.equal(await p.locator('#providers-modal .pm-url').innerText(), 'https://api.flyingrtx.com/v1')
    await shot('flying')
    await p.setViewportSize({ width: 390, height: 844 })
    await goto()
    await shot('phone')
    await click('#fresh')
    assert.match(await p.locator('#goal').innerText(), /连续 3 天连通银心/)
    await shot('phone-new')
    await click('#close')
    await click('#rail-tab')
    await click('.country[data-key="F"]')
    await p.waitForSelector('#drawer .ruler')
    assert.match(await p.locator('#vision').getAttribute('aria-label'), /第6帝国视角.*战争迷雾/)
    await shot('phone-nation')
    assert.deepEqual(errors, [])
  } finally {
    await b.close()
  }
})
