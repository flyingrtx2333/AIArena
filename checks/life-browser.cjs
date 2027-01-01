// Use a fresh disposable owner file and local server, just like strike-browser.cjs.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const base = process.argv[2]
const file = process.env.ORBIT_OWNER_FILE

// Decode the files served by the game and move both skeletons through
// standing, walking, contact and release. No live decisions are needed.
async function exerciseRigs(page) {
  const result = await page.evaluate(async () => {
    const T = await import('/three.module.min.js')
    const { actor } = await import('/games/life/actors.js')
    const { loadResidents } = await import('/games/life/rig.js')
    const { actions, start } = await import('/games/life/simulation.js')
    const models = await loadResidents()
    return models.map((model, id) => {
      const scene = new T.Scene(),
        character = actor(scene, id, model)
      const root = scene.getObjectByName(model.info.source)
      const face = root.getObjectByName('face'),
        dress = root.getObjectByName('dress')
      const sample = start().people[id]
      const skeleton = face.skeleton
      const meshes = root.children.filter((x) => x.isSkinnedMesh)
      for (const { geometry } of meshes) {
        const { position, skinWeight, skinIndex } = geometry.attributes
        for (let i = 0; i < position.count; i++) {
          if (Math.abs(new T.Vector4().fromBufferAttribute(skinWeight, i).manhattanLength() - 1) > 0.001)
            throw Error('invalid weights')
          if (Math.max(...new T.Vector4().fromBufferAttribute(skinIndex, i).toArray()) >= skeleton.bones.length)
            throw Error('invalid joints')
        }
        if (geometry.index.array.some((i) => i >= position.count)) throw Error('invalid index')
      }
      for (const [key, action] of Object.entries(actions)) {
        for (const left of [action.time, action.time - 1, action.time / 2, 0.5, 0]) {
          sample.job = { key, left, route: left === action.time ? [[0, 0]] : [] }
          sample.stride += 0.52
          character.pose(sample, left, 0.1, !!action.bond)
          scene.updateMatrixWorld()
          skeleton.update()
          if (!skeleton.boneMatrices.every(Number.isFinite) || !character.headPoint.toArray().every(Number.isFinite))
            throw Error(key)
          if (left === action.time / 2) {
            if ((dress.morphTargetInfluences[0] === 1) !== ['nap', 'read', 'work'].includes(key))
              throw Error('skirt ' + key)
            if (key === 'sleep' && face.morphTargetInfluences[face.morphTargetDictionary.blink] !== 1)
              throw Error('eyes')
            if (action.bond && face.morphTargetInfluences[face.morphTargetDictionary.smile] === 0) throw Error('smile')
          }
        }
      }
      return [model.info.source, skeleton.bones.length, meshes.length]
    })
  })
  assert.deepEqual(result, [
    ['DeepSeek · Tide VI', 112, 4],
    ['Claude · Iris 23', 85, 4],
  ])
}

async function exercise(browser) {
  if (
    !base ||
    new URL(base).hostname !== '127.0.0.1' ||
    new URL(base).port === '8770' ||
    !file ||
    !fs.existsSync(file + '.initial')
  )
    throw Error('Use an isolated test server with a new ORBIT_OWNER_FILE')
  const errors = []
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(16000)
  const click = (q) => page.locator(q).first().click()
  await page.goto(base)
  await require('./owner.cjs')(page, file)
  await click('a[data-game="life"][href="/games/life"]')
  await page.waitForURL(base + '/games/life')
  await page.waitForSelector('#loading[hidden]', { state: 'attached' })
  await click('[data-speed="0"]')
  assert.match(await page.locator('#active').getAttribute('style'), /shared\/actors\/faces\/deepseek\.webp/)
  await exerciseRigs(page)
  await click('#active')
  await click('[data-cam=home]')
  await page.mouse.click(710, 411)
  await click('[data-act=read]')
  await click('[data-speed="10"]')
  await page.waitForFunction(() => document.querySelector('#task').textContent.startsWith('看书'))
  await click('[data-speed="0"]')
  await click('[data-panel=decor]')
  await click('[data-buy="1"]')
  await click('#other')
  await page.reload()
  await page.waitForSelector('#loading[hidden]', { state: 'attached' })
  assert.equal(await page.textContent('#cash'), '1,040')
  assert.equal(await page.textContent('#name'), 'Claude')

  // No live providers. Intercept every decision including errors and retries.
  let calls = 0,
    fail = false
  await page.route('**/api/hub/navigation', (route) =>
    route.fulfill({ json: { models: { 'example|fixture': 'Fixture' } } }),
  )
  await page.route('**/api/games/life/plan', (route) => {
    calls++
    const body = route.request().postDataJSON()
    assert.equal(body.model, 'example|fixture')
    assert.equal(body.actor, 'claude')
    if (fail) return route.fulfill({ status: 400, json: { error: '测试失败' } })
    const action = body.choices.includes('snack') ? 'snack' : 'water'
    return route.fulfill({ json: { action, say: '<i>苹果</i>' } })
  })
  const request = async () => {
    await click('[data-panel=model]')
    await click('[data-request="5"]')
    await page.locator('#waiting').waitFor({ state: 'hidden' })
  }
  await click('[data-speed="10"]')
  await request()
  await page.waitForFunction(() => document.querySelector('[data-panel=model]').textContent === 'AI · 4')
  assert.equal(await page.locator('#tags span i').count(), 0)
  await page.waitForFunction(() => document.querySelector('[data-panel=model]').textContent === 'AI')
  assert.equal(calls, 5)
  fail = true
  await request()
  assert.equal(await page.textContent('#toast'), '测试失败')
  assert.equal(calls, 6)
  fail = false
  await request()
  await page.reload()
  await click('[data-speed="10"]')
  await page.waitForFunction(() => document.querySelector('#task').textContent.includes('水果') === false)
  assert.equal(calls, 7)

  const phone = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    storageState: await page.context().storageState(),
  })
  phone.on('pageerror', (e) => errors.push(e.message))
  await phone.goto(base + '/games/life')
  await phone.tap('[data-panel=actions]')
  await phone.tap('[data-act=sleep]')
  await phone.tap('#active')
  await phone.tap('[data-cam=home]')
  assert.match(await phone.textContent('#task'), /睡觉/)
  await phone.route('**/games/life/iris-23.rig', (route) => route.abort())
  await phone.reload()
  await phone.getByText('人物模型加载失败，请刷新重试').waitFor()
  assert.deepEqual(errors, [])
}
;(async () => {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
  try {
    await exercise(browser)
  } finally {
    await browser.close()
  }
})()
