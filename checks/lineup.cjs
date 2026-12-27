// Exercise the real game drafts with isolated, non-billable profiles.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const { createServer } = require('node:net')
const path = require('node:path')
const { chromium } = require('playwright')

async function check(page, game) {
  const mafia = game === 'mafia'
  const seats = page.locator(game === 'junqi' ? '#picks [data-pick]' : '#new-body [data-pick-seat]')
  const first = seats.first()
  const lineup = () => seats.evaluateAll(nodes => nodes.map(node => node.title))
  const picker = page.locator('#shared-model-picker')
  const search = picker.locator('.mp-search')
  const apply = picker.locator('[data-mp=applyAll]')
  await page.goto('/games/' + game + '/')
  await page.click('#btn-new')
  if (mafia) {
    await page.click('[data-count="12"]')
    await page.click('[data-preset=local]')
  } else if (game !== 'junqi') {
    await page.selectOption('#nm-count', '4')
  }
  const count = mafia ? 12 : 4
  await first.waitFor()
  assert.equal(await seats.count(), count)
  await first.click()
  await search.fill('inkling')
  await search.press('Enter')
  await picker.waitFor({state:'hidden'})
  assert.equal(await first.getAttribute('title'), 'openrouter|thinkingmachines/inkling-2-mini')
  assert.match(await first.innerText(), /inkling-2-mini/)
  assert.doesNotMatch(await first.innerText(), /thinkingmachines|OpenRouter/)
  assert(await first.evaluate(node => node === document.activeElement))

  const before = await lineup()
  for (const [width, height] of [[1440, 900], [390, 844], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await first.click()
    await page.waitForFunction(() => {
      const el = document.querySelector('.mp-m-btn.active [data-model-price]')
      return el && !el.textContent.includes('加载')
    })
    assert(await picker.evaluate(root => {
      const active = root.querySelector('.mp-m-btn.active').getBoundingClientRect()
      const list = root.querySelector('.mp-list')
      const box = list.getBoundingClientRect()
      return root.matches(':modal') && active.top >= box.top - 1 && active.bottom <= box.bottom + 1 &&
        list.scrollWidth <= list.clientWidth && root.scrollWidth <= root.clientWidth
    }), game + ' selected row at ' + width)
    await search.focus()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Shift+Tab')
    assert(await picker.evaluate(root => root.contains(document.activeElement)))
    await page.locator('#btn-start-match, #launch').evaluate(button => button.focus())
    assert(await picker.evaluate(root => root.contains(document.activeElement)), game + ' background must stay inert')
    await page.keyboard.press('Escape')
    assert(await first.evaluate(node => node === document.activeElement))
  }

  await first.click()
  await search.fill('no-such-model')
  assert(await apply.isDisabled())
  await search.fill('solar')
  assert((await apply.innerText()).includes(count + ' 席改用'))
  assert((await apply.innerText()).includes('solar-mini-4-5'))
  // Previously this key sequence submitted the match behind the picker.
  await search.press('Shift+Tab')
  await page.keyboard.press('Shift+Tab')
  assert(await apply.evaluate(button => button === document.activeElement))
  await page.keyboard.press('Enter')
  assert.deepEqual(await lineup(), Array(count).fill('openrouter|upstage/solar-mini-4-5'))
  await page.click('.lineup-undo button')
  assert.deepEqual(await lineup(), before)
  assert(await first.evaluate(node => node === document.activeElement))
  if (['tank', 'tetris'].includes(game)) {
    await page.selectOption('#nm-count', '2')
    await first.click()
    await search.fill('solar')
    assert.match(await apply.innerText(), /2 席改用/)
    await apply.click()
    await page.selectOption('#nm-count', '4')
    assert.deepEqual((await lineup()).slice(2), before.slice(2))
    assert.equal(await page.locator('.lineup-undo').count(), 0)
  }
  console.log('PASS', game)
}

async function run() {
  const listener = createServer().listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const port = listener.address().port
  listener.close()
  const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'arena-lineup-'))
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('ORBIT_')))
  Object.assign(env, {
    ORBIT_PACK: process.argv.includes('--pack') ? '1' : '0',
    ORBIT_PORT: String(port), ORBIT_DB: path.join(tmp, 'main.db'),
    ORBIT_PROFILES: path.join(tmp, 'profiles'), ORBIT_OWNER_FILE: path.join(tmp, 'owner'),
  })
  fs.writeFileSync(env.ORBIT_PROFILES, JSON.stringify({openrouter: {token:'fixture', models:[
    'deepseek/deepseek-v4.1-flash-1214', 'openai/gpt-6-luna', 'google/gemini-3.5-flash-lite',
    'xiaomi/mimo-v2.6-pro', 'meta/muse-ember-1.1', 'upstage/solar-mini-4-5', 'thinkingmachines/inkling-2-mini',
  ]}}))
  const server = spawn(env.PYTHON || 'python3', ['server.py'], {env, stdio:['ignore','ignore','inherit']})
  let browser
  try {
    const baseURL = 'http://127.0.0.1:' + port
    browser = await chromium.launch({channel:'chrome', args:['--enable-unsafe-swiftshader', '--mute-audio']})
    const page = await browser.newPage({baseURL, locale:'zh-CN'})
    page.setDefaultTimeout(12000)
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await page.route('**/api/games/*/control*', route => {
      errors.push('Unexpected game action')
      return route.abort()
    })
    for (let i = 0; i < 100; i++) {
      if (await fetch(baseURL).then(r => r.ok, () => false)) break
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    await page.goto('/')
    if (env.ORBIT_PACK === '1') await page.waitForSelector('script[src^="/_assets/"]', {state:'attached'})
    await require('./owner.cjs')(page, env.ORBIT_OWNER_FILE)
    for (const game of ['tetris', 'tank', 'mafia', 'junqi']) {
      await page.setViewportSize({width:1440, height:900})
      await check(page, game)
    }
    assert.deepEqual(errors, [])
  } finally {
    server.kill()
    await browser?.close()
    fs.rmSync(tmp, {recursive:true, force:true})
  }
}
run().catch(e => { console.error(e); process.exitCode = 1 })
