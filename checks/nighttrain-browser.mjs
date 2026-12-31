// Offline interaction checks. Serve the actual browser-only game without opening the arena's databases.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const root = 'http://127.0.0.1:18639'
const errors = []
const pages = JSON.parse(execFileSync(process.env.PYTHON || '.venv/bin/python', ['-c', `
from aiarena.lobby import pages
import json
print(json.dumps({prefix:pages.render(lang, '/games/nighttrain','',None,spectator=False).decode()
                  for lang,prefix in pages.LANGUAGES.items()}))
`], {encoding:'utf8'}))

const browser = await chromium.launch({
  channel: 'chrome', headless: true, args: ['--enable-unsafe-swiftshader'],
})
async function open(prefix = '', flat = false) {
  const page = await browser.newPage({viewport:{width:1440, height:900}})
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.route('**/*', route => {
    const { origin, pathname } = new URL(route.request().url())
    if (origin === root && pathname === prefix + '/games/nighttrain') {
      return route.fulfill({contentType: 'text/html', body: pages[prefix]})
    }
    if (origin === root && /^\/(games\/nighttrain\/[\w.]+|shared\/(locale\.(js|css)|en\.json|zh-hant\.json)|three\.(core|module)\.min\.js|mark\.svg)$/.test(pathname)) {
      return route.fulfill({path: fileURLToPath(new URL('../public' + pathname, import.meta.url))})
    }
    errors.push(pathname)
    return route.abort()
  })
  if (flat) await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function(type, ...args) {
      if (type === 'webgl2') return null
      return original.call(this, type, ...args)
    }
  })
  await page.goto(root + prefix + '/games/nighttrain')
  await page.waitForFunction(() => document.querySelector('#turn').textContent)
  assert.equal(await page.isVisible('#table'), !flat)
  return page
}
async function checkLayout(p, width, height) {
  await p.setViewportSize({width,height})
  await p.waitForTimeout(100)
  const rects = await p.locator('header button:visible, #actions button, #readout').evaluateAll(nodes =>
    nodes.map(n => {const r = n.getBoundingClientRect();return [n.id,r.left,r.top,r.right,r.bottom]}))
  for (const [id, l, t, r, b] of rects) {
    assert(l >= -1 && t >= -1 && r <= width + 1 && b <= height + 1, [width,height,id,l,t,r,b].join(' '))
  }
}
async function checkDirection(page) {
  await page.evaluate(async () => {
    const loaded = performance.getEntriesByType('resource').map(e => e.name)
    if (loaded.some(url=>url.endsWith('.webp'))) throw Error('unexpected static backdrop')
    for (const file of ['carriage','glove','conductor','direction']) {
      if (!loaded.some(url=>url.endsWith('/'+file+'.js'))) throw Error('missing scene asset '+file)
    }
    const T = await import('/three.module.min.js')
    const { direct, handleGun, FIRE } = await import('/games/nighttrain/direction.js')
    const { createGlove } = await import('/games/nighttrain/glove.js')
    const { createPistol, MUZZLE_X } = await import('/games/nighttrain/pistol.js')
    const gun = createPistol(), {wrist} = createGlove()
    const pointer = new T.Vector2()
    for (const actor of [0,1]) for (const target of [0,1]) {
      const ev = {actor,target,round:'live'}
      for (const t of [.23,.34,FIRE-.04,FIRE,.67,.78]) {
        const shot = handleGun(gun,wrist,ev,t,t<FIRE ? actor : 1-actor)
        const anchor = gun.localToWorld(wrist.clone())
        if (shot.curl !== 1 || !(anchor.distanceTo(shot.hand)<1e-6)) throw Error('loose grip at '+t)
        if (t === FIRE && (shot.trigger !== 1 || gun.userData.hammer.rotation.z !== 0)) throw Error('trigger timing')
        if (t !== FIRE-.04) continue
        for (const aspect of [390/626,1440/900]) {
          const camera = new T.PerspectiveCamera(51,aspect,.045,14)
          direct(camera,0,null,0,pointer,false)
          const origin = camera.position.clone()
          const lens = direct(camera,0,ev,t,pointer,false)
          if (actor === 1 && target === 0) {
            const after = direct(camera,0,ev,.64,pointer,false)
            if (!(lens.focus < 1.2 && after.focus > 1.8)) throw Error('focus did not return to mask')
            direct(camera,0,ev,t,pointer,false)
          }
          const muzzle = gun.localToWorld(new T.Vector3(MUZZLE_X,0,0)).project(camera)
          if (!(origin.distanceTo(camera.position)>.2 && Math.max(...muzzle.toArray().map(Math.abs))<1)) {
            throw Error('framing '+[actor,target,aspect,...muzzle.toArray()].join(' '))
          }
        }
      }
      handleGun(gun,wrist,ev,1,1-actor)
      const position = gun.position.clone(), rotation = gun.quaternion.clone()
      handleGun(gun,wrist,null,0,1-actor)
      if (position.distanceTo(gun.position)>1e-6 || rotation.angleTo(gun.quaternion)>1e-6) throw Error('handover snap')
    }
  })
}
try {
  const page = await open()
  await checkDirection(page)
  for (const size of [[1440,900],[1024,768],[820,1180],[844,390],[320,568],[390,844]]) {
    await checkLayout(page,...size)
  }
  await page.click('#rules')
  assert(await page.isVisible('#manual'))
  await page.keyboard.press('Escape')
  await page.click('#sound')
  assert.equal(await page.getAttribute('#sound','aria-pressed'),'false')
  await page.click('#sound')
  assert.equal(await page.textContent('#live'),'2 实弹')
  assert.equal(await page.textContent('#blank'),'3 空弹')
  await page.click('#peek')
  await page.waitForSelector('#reflection.inspecting:visible')
  assert.match(await page.textContent('#reflection'), /下一发 · [空实]弹/)
  await page.click('#ring')
  await page.waitForSelector('#other:enabled')
  assert(await page.isDisabled('#peek'))
  assert(await page.isDisabled('#ring'))
  assert(await page.isHidden('#reflection'))
  await page.click('#other')
  assert(await page.isDisabled('#self'))
  await page.waitForSelector('#host.active')
  let moves = 1
  for (;;) {
    await page.waitForSelector('#other:enabled, #again:visible')
    if (await page.isVisible('#again')) break
    assert(++moves <= 24)
    const next = await page.isVisible('#reflection') ? await page.textContent('#reflection') : ''
    await page.click(next.includes('空弹') ? '#self' : '#other')
  }
  assert.equal(await page.locator('.seat:has(.lost:nth-child(1))').count(), 1)
  await page.click('#history')
  assert((await page.locator('#log .stop').count()) > 1)
  assert(!(await page.textContent('#log')).includes('列车长查看了倒影 · '))
  await page.click('dialog button')
  await page.click('#again')
  assert.equal(await page.locator('.lost').count(), 0)
  assert.equal(await page.textContent('#station'),'第 1 站')
  assert(await page.isEnabled('#peek') && await page.isEnabled('#ring'))
  await page.close()
  for (const prefix of ['/en','/zh-hant']) {
    const p = await open(prefix, true)
    await checkLayout(p,375,667)
    await checkLayout(p,740,360)
    assert.equal(await p.textContent('#turn'),prefix === '/en' ? 'Your turn' : '輪到你了')
    await p.click('#peek')
    await p.waitForSelector('#reflection:visible')
    await p.close()
  }
  assert.deepEqual(errors, [])
  console.log('Nighttrain browser checks passed: 3D grip, camera, full duel, restart, tools, controls, six viewports, localized fallbacks')
} finally {
  await browser.close()
}
