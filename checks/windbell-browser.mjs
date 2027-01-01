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

let host, browser, url, dir, session
const card = '#all-games a[data-game="windbell"]'
const launch = card + '[href="/games/windbell"]'

before(async () => {
  mkdirSync('.worktrees', { recursive: true })
  dir = mkdtempSync(resolve('.worktrees/windbell-browser-'))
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
    ORBIT_PACK: process.env.TEST_PACK || '0',
  }
  host = spawn(
    process.env.PYTHON || 'python3',
    [
      '-c',
      `
import json
from aiarena.models import connections
connections.profiles["flyingrtx"] = {"token":"","models":["workbuddy_4080:kimi-k3.2-flash", "deepseek-chat"]}
connections.token_for = lambda *_: ""
def offline(provider, token, payload, *args):
    name = payload["messages"][1]["content"].split("，")[0]
    reply = {"say":"明天来旅舍参加晚会" if name=="云姐" else "", "place":"广场", "plan":"看海","reflection":"", "importance":5}
    if "answer" in payload["messages"][0]["content"]:
        reply = {"answer":"A"}
    return {"choices":[{"finish_reason":"stop","message":{"content":json.dumps(reply)}}],"usage":{"prompt_tokens":21,"completion_tokens":9}}
connections.call = offline
from aiarena.main import main
main()
`,
    ],
    { env, stdio: ['ignore', 'pipe', 'inherit'] }
  )
  const lines = createInterface({ input: host.stdout })
  url = 'http://127.0.0.1:' + port
  await Promise.race([
    new Promise((done) =>
      lines.on('line', (line) => {
        if (line === url) done()
      })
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
test('owner experiment, real HTTP with isolated mock model transport', async () => {
  const p = await browser.newPage({ storageState: session, viewport: { width: 1280, height: 800 } })
  p.setDefaultTimeout(9000)
  const errors = []
  p.on('console', (m) => {
    if (m.type() === 'error' && /WebGL|THREE|shader/i.test(m.text())) errors.push(m.text().slice(0, 300))
  })
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.stack)
  })
  p.on('response', (r) => {
    if (r.status() >= 400 && r.url().includes('windbell')) errors.push(r.url())
  })
  const info = () => p.evaluate(async () => (await fetch('/api/games/windbell/status')).json())
  const shot = async (name) => {
    if (process.env.SNAPSHOT) await p.screenshot({ path: '.worktrees/windbell/' + name + '.png' })
  }
  try {
    await p.goto(url)
    await p.click(launch)
    await p.waitForSelector('#game[data-rendered]')
    await p.waitForSelector('#list button')
    assert.equal(await p.locator('#list button').count(), 25)
    const start = await p.textContent('#clock')
    assert.equal(await p.textContent('#title'), '银杏音乐会')
    const portraitAsset = p.waitForResponse((r) => r.url().endsWith('/windbell/student-1.json'))
    await p.locator('#list button').filter({ hasText: '云姐' }).click()
    await p.selectOption('#vantage', 'portrait')
    await p.waitForFunction(() => [...document.querySelectorAll('#labels button')].every((el) => el.hidden))
    assert.ok((await portraitAsset).ok())
    assert.equal(await p.inputValue('#vantage'), 'portrait')
    assert.ok(await p.locator('#person').isHidden())
    await shot('portrait')
    await p.selectOption('#vantage', 'porch')
    await p.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
    assert.equal(await p.inputValue('#vantage'), 'porch')
    await shot('porch')
    await p.selectOption('#vantage', 'ginkgo')
    await p.selectOption('#sunlight', '20')
    await p.click('#cinema')
    assert.ok(await p.locator('#labels').isHidden())
    await p.keyboard.press('Escape')
    assert.ok(await p.locator('#lens').isVisible())
    assert.equal(await p.textContent('#clock'), start)
    assert.equal((await info()).matches[0].usage.count, 0)
    await p.click('#new')
    assert.equal(await p.inputValue('#scenario'), 'campus')
    await p.selectOption('#scenario', 'harbor')
    await p.selectOption('#count', '3')
    await p.selectOption('#model-count', '2')
    assert.match(await p.textContent('#estimate'), /2 个模型.*84 次/)
    await p.selectOption('#model-count', '1')
    assert.match(await p.textContent('#estimate'), /1 个模型.*84 次/)
    await p.locator('#residents').getByRole('button', { name: '小禾', exact: true }).click()
    await p.locator('#residents').getByRole('button', { name: '春雨', exact: true }).click()
    await p.click('[data-pick-seat="春雨"]')
    await p.locator('.mp-m-btn').filter({ hasText: 'deepseek-chat' }).click()
    await p.waitForSelector('#shared-model-picker', { state: 'hidden' })
    assert.match(await p.textContent('#estimate'), /2 个模型.*84 次/)
    await shot('chosen')
    await p.click('#launch')
    await p.waitForFunction(() => document.querySelectorAll('#list button').length === 3)
    const draft = await info()
    assert.equal(draft.running, false)
    assert.equal(draft.matches[0].usage.count, 0)
    assert.equal(draft.matches[0].config.models['春雨'], 'flyingrtx|deepseek-chat')
    assert.deepEqual(draft.matches[0].config.seats, ['云姐', '阿岚', '春雨'])
    await p.click('#step')
    await p.click('[data-accept]')
    await p.waitForFunction(() => document.querySelector('#clock').textContent.includes('8:00'))
    const settled = await info()
    assert.equal(settled.matches[0].usage.count, 3)
    const audit = await p.evaluate(async () => (await fetch('/api/hub/usage')).json())
    const rows = audit.rows.filter((row) => row[0] === 'windbell')
    assert.equal(rows.length, 3)
    assert.ok(rows.every((row) => row[audit.fields.indexOf('debug')] === 1))
    assert.equal(
      rows.reduce((sum, row) => sum + row[7] + row[8], 0),
      90
    )
    assert.doesNotMatch(JSON.stringify(rows), /旅舍|晚会/)
    const guest = await browser.newPage()
    try {
      for (const path of ['status', 'frame?id=2&turn=1', 'calls?id=2']) {
        const r = await guest.request.get(url + '/api/games/windbell/' + path)
        assert.equal(r.status(), 403)
      }
    } finally {
      await guest.close()
    }
    await p.reload()
    await p.waitForSelector('#status')
    assert.match(await p.textContent('#status'), /3 \/ 84/)
    await p.click('#usageBtn')
    await p.click('[data-um=tab-calls]')
    assert.equal(await p.locator('.um-item').count(), 3)
    await p.click('[data-um=row-0]')
    await p.waitForSelector('.um-exchange')
    await shot('usage-real')
    await p.click('[data-um=close]')
    await p.click('#book')
    assert.match(await p.textContent('#events'), /春雨/)
    await p.click('#replay')
    await p.waitForSelector('#timeline')
    await p.selectOption('#vantage', 'square')
    await p.selectOption('#sunlight', '7')
    await p.click('#book')
    assert.match(await p.textContent('#events'), /还没有/)
    await p.click('#next')
    assert.match(await p.textContent('#events'), /晚会/)
    await p.click('#previous')
    assert.match(await p.textContent('#events'), /还没有/)
    await p.click('#playback')
    await p.waitForFunction(() => document.querySelector('#offset').textContent === '1 / 1')
    assert.equal((await info()).matches[0].usage.count, 3)
    await p.click('#back')
    await p.click('#finish')
    await p.click('[data-accept]')
    await p.waitForFunction(() => document.querySelector('#progress').textContent.includes('手动结束'))
    await p.click('#matchesBtn')
    await p.waitForSelector('[data-replay="2"]')
    await p.click('#matches-modal .ar-modal-close')
    await p.setViewportSize({ width: 390, height: 844 })
    await p.click('#new')
    await p.click('[data-pick-seat="云姐"]')
    await p.click('[data-mp="applyAll"]')
    await p.waitForSelector('.lineup-undo')
    await p.click('.lineup-undo button')
    await shot('mobile-new')
    await p.selectOption('#model-count', '0')
    assert.match(await p.textContent('#estimate'), /0 个模型.* 0 次/)
    await p.click('#cancel')
    await p.click('#mode')
    await p.click('#r0')
    await p.click('#drive')
    await p.waitForFunction(() => document.querySelector('#r0').textContent.includes('你在控制'))
    await p.click('#r0')
    await p.click('#actions button')
    await p.waitForFunction(() => !document.querySelector('#replay').disabled)
    await p.click('#replay')
    await p.waitForSelector('#timeline')
    await p.click('#back')
    await p.waitForSelector('#r1')
    await p.click('#r1')
    await p.click('#brain')
    await p.locator('.mp-m-btn').filter({ hasText: 'deepseek-chat' }).click()
    const reply = p.waitForResponse((r) => r.url().endsWith('/windbell/plan'))
    await p.click('[data-accept]')
    assert.deepEqual(await (await reply).json(), { answer: 'A' })
    await p.click('#pause')
    await p.click('#usageBtn')
    await p.click('[data-um=tab-calls]')
    await p.waitForSelector('.um-item')
    assert.match(await p.locator('.um-item').first().innerText(), /阿岚/)
    await p.click('[data-um=close]')
    await p.click('#new')
    await p.waitForSelector('#scenario')
    assert.equal(await p.inputValue('#scenario'), 'campus')
    await p.selectOption('#model-count', '0')
    await p.click('#launch')
    await p.waitForFunction(() => document.querySelector('#title').textContent === '银杏音乐会')
    await p.waitForSelector('#game[data-rendered]')
    assert.equal((await info()).matches[0].config.scene, 'campus')
    await p.click('#step')
    await p.waitForFunction(() => document.querySelector('#clock').textContent.includes('8:00'))
    await p.click('#replay')
    await p.waitForSelector('#timeline')
    await p.waitForSelector('#game[data-rendered]')
    assert.equal(await p.textContent('.clock strong'), '清水河')
    await p.click('#next')
    assert.match(await p.textContent('#clock'), /8:00/)
    assert.equal((await info()).matches[0].usage.count, 0)
    await p.click('#mode')
    await p.waitForSelector('#game[data-rendered]')
    await p.click('#r0')
    assert.match(await p.textContent('#inventory'), /笔记.*照片.*素材/)
    assert.match(await p.textContent('#places'), /图书馆.*银杏大道.*东湖/)
    assert.deepEqual(errors, [])
  } catch (e) {
    console.error((await p.innerText('body')).slice(0, 400), errors)
    await shot('failure')
    throw e
  } finally {
    await p.close()
  }
})
