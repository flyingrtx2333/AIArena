// End-to-end coverage with a disposable owner, isolated database and offline model transport.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { gunzipSync } from 'node:zlib'
import { readFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright'
import { BRAND_SVGS } from '../public/logos.js'
import signIn from './owner.cjs'

let host, browser, url, dir, session
const output = process.env.ARENA_SCREENSHOTS
const base = '/games/moto'
const audioAsset = /\/moto\/audio\/[^/?]+\.mp3(?:\?.*)?$/
const errors = []
before(async () => {
  mkdirSync('.worktrees', { recursive: true })
  dir = mkdtempSync(resolve('.worktrees/moto-browser-'))
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  await new Promise((done) => socket.close(done))
  const env = {
    PATH: process.env.PATH,
    HOME: dir,
    ORBIT_PORT: String(port),
    ORBIT_PROFILES: dir + '/profiles.json',
    ORBIT_OWNER_FILE: dir + '/owner',
    ORBIT_DB: dir + '/arena.sqlite',
    ORBIT_PACK: process.env.TEST_PACK || '0',
    ORBIT_MODEL_PATH: dir + '/models',
  }
  host = spawn(
    process.env.PYTHON || 'python3',
    [
      '-c',
      `
from aiarena.models import connections
connections.profiles['openai']={'token':'','models':['offline-1','offline-2',
    'offline-deepseek','offline-gpt-6',
    'offline-rewrite-alpha','offline-rewrite-beta','offline-rewrite-gamma']}
connections.token_for=lambda *_:''
def offline(provider,token,payload,*_):
    import time
    if payload['model'].startswith('offline-rewrite-') and not payload.get('max_completion_tokens'):
        return {'choices':[{'finish_reason':'length','message':{'content':''}}],
                'usage':{'prompt_tokens':30,'completion_tokens':512}}
    time.sleep(2.4)
    assert provider=='openai' and payload['model'].startswith('offline-')
    code='function decide(g) { return {x:0,gas:1,boost:g.me.nitro>12} }'
    if len(payload['messages']) > 1:
        code=code.replace('>12','>8')
    return {'choices':[{'finish_reason':'stop','message':{'content':code}}],
            'usage':{'prompt_tokens':30,'completion_tokens':20}}
connections.call=offline
from aiarena.main import main
main()`,
    ],
    { env, stdio: ['ignore', 'pipe', 'inherit'] },
  )
  url = 'http://127.0.0.1:' + port
  const lines = createInterface({ input: host.stdout })
  await Promise.race([
    new Promise((ok) =>
      lines.on('line', (line) => {
        if (line === url) ok()
      }),
    ),
    once(host, 'exit').then(() => {
      throw Error('Server stopped')
    }),
  ])
  browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
  const p = await browser.newPage()
  await p.goto(url)
  await p.waitForSelector('#all-games [data-game=moto][href="/games/moto"]')
  assert.equal((await p.request.get(url + '/api/games/moto/strategies?id=1')).status(), 403)
  assert.equal((await p.request.get(url + '/api/games/moto/cups')).status(), 403)
  const unauthorized = await p.request.post(url + '/api/games/moto/control', {
    headers: { Origin: url }, data: { action: 'duel_list' },
  })
  assert.equal(unauthorized.status(), 403)
  await signIn(p, env.ORBIT_OWNER_FILE)
  await p.waitForSelector('#all-games [data-game=moto][href="/games/moto"]')
  session = await p.context().storageState()
  await p.close()
})
after(async () => {
  await browser?.close()
  if (host && host.exitCode === null && !host.signalCode) {
    const stopped = once(host, 'exit')
    host.kill()
    await stopped
  }
  if (dir) rmSync(dir, { recursive: true, force: true })
  assert.deepEqual(errors, [])
})

async function game(t, route) {
  const p = await browser.newPage({ storageState: session, viewport: { width: 1440, height: 900 } })
  p.setDefaultTimeout(15000)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error' && /WebGL|THREE|shader/i.test(m.text())) errors.push(m.text().slice(0, 150))
  })
  t.after(async () => {
    if (output && !t.passed) await p.screenshot({ path: output + '/failure.png' })
    await p.close()
  })
  await p.goto(url + route)
  await p.waitForSelector('#order .rank')
  if (process.env.TEST_PACK === '1') assert.ok(await p.locator('script[src^="/_assets/"]').count())
  return p
}

async function seek(p, at) {
  await p.locator('#seek').evaluate((el, t) => {
    el.value = t === 'end' ? el.max : t
    el.dispatchEvent(new Event('input'))
  }, at)
}
async function snap(p, name) {
  await p.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))))
  if (output) await p.screenshot({ path: output + '/' + name + '.png' })
}

// A working HUD can mask an empty framebuffer. Read the same frame in
// both rendering paths before the browser clears the drawing buffer.
async function checkTrack(p) {
  const pixels = await p.evaluate(() => {
    const gl = document.querySelector('#race').getContext('webgl2')
    document.querySelector('#seek').dispatchEvent(new Event('input'))
    const sample = new Uint8Array(4)
    const colors = new Set()
    for (let i = 1; i < 10; i++) {
      gl.readPixels(
        gl.drawingBufferWidth / 2,
        (gl.drawingBufferHeight * i) / 10,
        1,
        1,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        sample,
      )
      colors.add(sample.slice(0, 3).join(','))
    }
    return [gl.getError(), colors.size]
  })
  assert.equal(pixels[0], 0)
  assert.ok(pixels[1] >= 4, 'The track canvas is blank')
}

async function holdRequest(p, pattern) {
  let release
  const gate = new Promise((resolve) => { release = resolve })
  await p.route(pattern, async (route) => {
    await gate
    await route.continue()
  })
  return release
}

test('ignition animates through track and replay loading, then yields to the first frame', async (t) => {
  const p = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  t.after(() => p.close())
  p.on('pageerror', (e) => errors.push(e.message))
  const start = await holdRequest(p, '**/three.module.min.js')
  const asphalt = await holdRequest(p, '**/moto/asphalt.webp')
  const frame = await holdRequest(p, '**/api/games/moto/frame?*')
  const detail = await holdRequest(p, '**/moto/asphalt_04_arm.webp')
  await p.goto(url + base + '?match=1&replay&paused=1', { waitUntil: 'commit' })
  await p.waitForSelector('#loading-label:text("正在载入赛道")')
  const needle = p.locator('#loading .needle')
  const angle = await needle.evaluate((el) => getComputedStyle(el).transform)
  await p.waitForFunction((start) => getComputedStyle(document.querySelector('.needle')).transform !== start, angle)
  start()
  await p.waitForSelector('#loading-label:text("1/2")')
  assert.ok(await p.locator('#meters').isHidden())
  assert.ok(await p.locator('footer').isHidden())
  asphalt()
  await p.waitForSelector('#loading-label:text("正在载入赛事数据")')
  assert.ok(await needle.isVisible())
  await snap(p, 'loading')
  for (const [width, height] of [[390, 844], [844, 390], [320, 568]]) {
    await p.setViewportSize({ width, height })
    const dial = await p.locator('.tach').boundingBox()
    const label = await p.locator('#loading-label').boundingBox()
    assert.ok(dial.x > 0 && dial.x + dial.width < width && dial.y > 0)
    assert.ok(dial.y + dial.height < label.y && label.y + label.height < height)
    await snap(p, 'loading-' + width)
  }
  await p.emulateMedia({ reducedMotion: 'reduce' })
  assert.equal(await p.locator('#loading').evaluate((el) => el.getAnimations({ subtree: true }).length), 0)
  frame()
  await p.waitForSelector('#order .rank')
  assert.ok(await p.locator('#loading').isHidden())
  assert.ok(await p.locator('#meters').isVisible())
  assert.ok(await p.locator('#stream-status').isVisible())
  await checkTrack(p)
  detail()
  await p.waitForSelector('#stream-status', { state: 'hidden' })
  await checkTrack(p)
})

test('a late core texture cannot cover a track error with the ignition screen', async (t) => {
  const p = await browser.newPage()
  t.after(() => p.close())
  p.on('pageerror', (e) => errors.push(e.message))
  const late = await holdRequest(p, '**/moto/sierra.webp')
  await p.route('**/moto/asphalt.webp', (route) => route.abort())
  await p.goto(url + '/en' + base, { waitUntil: 'domcontentloaded' })
  await p.waitForSelector('#feedback span:text("Check WebGL")')
  late()
  await p.waitForLoadState('networkidle')
  assert.ok(await p.locator('#feedback').isVisible())
  assert.ok(await p.locator('#loading').isHidden())
})

test('exhibition, replay, controls and mobile layout', async (t) => {
  const p = await game(t, base + '?match=1&replay&paused=1')
  assert.equal(await p.getAttribute('#director', 'aria-pressed'), 'true')
  await seek(p, 0.7)
  assert.equal(await p.innerText('#clock'), '00:00.700')
  assert.equal(await p.locator('.rank').count(), 4)
  await checkTrack(p)
  await snap(p, 'race')
  await seek(p, 1.2)
  await snap(p, 'exchange')
  const replay = await p.request.get(url + '/api/games/moto/frame?id=1&turn=1')
  const { state, events } = await replay.json()
  const crash = events.find((e) => e.cause === 'traffic')
  assert.ok(crash && state.collisions && state.ragdoll)
  assert.equal(state.course.length, 3200)
  assert.equal(state.course.timeLimit, 120)
  const vehicle = events.find(
    (e) => e.kind === 'traffic' && e.seat === crash.seat && e.contact === crash.contact,
  )
  assert.ok(state.soft && state.deformation.cars[vehicle.car].cells === 990)
  assert.ok(state.deformation.bikes[crash.seat].keys.length > 1)
  assert.equal(state.handling, 1)
  assert.ok(state.course.contacts.some(([t, seat]) => seat === crash.seat && t === crash.contact))
  const rider = p.locator('.rank').nth(state.seats.indexOf(crash.seat))
  for (const [time, status, file] of [
    [crash.contact + 0.11, '腾空', 'impact'],
    [crash.contact + crash.land / 2, '腾空', 'airborne'],
    [crash.contact + crash.land + 0.38, '滑行', 'ground'],
    [crash.contact + crash.run - 0.5, '起身', 'rise'],
    [crash.contact + (crash.run + crash.lift) / 2, '回追', 'run'],
    [crash.contact + crash.lift + 0.78, '扶车', 'pickup'],
    [crash.contact + crash.mount + 0.45, '上车', 'remount'],
  ]) {
    await seek(p, time)
    assert.equal(await rider.getAttribute('aria-pressed'), 'true')
    assert.equal(await rider.locator('small').textContent(), status)
    await snap(p, file)
  }
  await seek(p, crash.end + 0.35)
  assert.ok(Number(await p.innerText('#velocity')) > 0)
  await seek(p, crash.contact + 0.16)
  assert.equal(await rider.locator('small').textContent(), '腾空')
  await checkTrack(p)
  const photo = state.scores[0][0].time.toFixed(2)
  await seek(p, photo)
  await snap(p, 'photo')
  await p.click('#score')
  assert.equal(await p.locator('[data-clip]').count(), 3)
  await p.click('.duels summary')
  const pairs = await p
    .locator('.duels tbody tr')
    .evaluateAll((rows) =>
      rows.map(({ cells }) => [cells[0].innerText.split(' / ').map((label) => label[0]), cells[1].innerText]),
    )
  assert.ok(pairs.length)
  for (const [[a, b], hits] of pairs) {
    const n = (from, to) =>
      events.filter((e) => e.kind === 'kick' && e.seat === from && e.other === to).length
    assert.equal(hits, n(a, b) + ' ∶ ' + n(b, a))
  }
  assert.match(await p.innerText('.moments'), /迎面撞飞/)
  await snap(p, 'highlights')
  await p.setViewportSize({ width: 320, height: 660 })
  assert.ok(
    await p.evaluate(
      () =>
        document.getElementById('archive').scrollWidth <= document.getElementById('archive').clientWidth + 1,
    ),
  )
  await snap(p, 'highlights-mobile')
  await p.setViewportSize({ width: 1440, height: 900 })
  await p.click('[data-clip="2"]')
  await p.waitForFunction(() => document.getElementById('rate').textContent === '0.4×')
  await p.waitForSelector('#matches-modal:visible')
  assert.equal(await p.inputValue('#seek'), photo)
  await p.keyboard.press('Escape')
  assert.ok(state.course.traffic.length && state.course.traffic.every((car) => car.x < 0 && car.v < 0))
  assert.equal(state.course.barriers, undefined)
  await seek(p, 1.43)
  await checkTrack(p)
  await snap(p, 'oncoming')
  await seek(p, 3.3)
  await snap(p, 'station')
  await seek(p, 0.7)
  await p.click('#play')
  await p.waitForFunction(() => Number(document.querySelector('#seek').value) > 1)
  await p.click('#play')
  await p.click('#rate')
  assert.equal(await p.innerText('#rate'), '2×')
  await p.locator('.rank').nth(2).click()
  assert.equal(await p.getAttribute('#director', 'aria-pressed'), 'false')
  assert.equal(await p.locator('.rank').nth(2).getAttribute('aria-pressed'), 'true')
  for (const mode of ['车阵', '迎面', '航拍', '追车']) {
    await p.click('#camera')
    assert.equal(await p.innerText('#camera'), mode)
  }
  await p.click('#director')
  assert.equal(await p.getAttribute('#director', 'aria-pressed'), 'true')
  await p.click('#sound')
  assert.equal(await p.getAttribute('#sound', 'aria-pressed'), 'true')
  await p.click('#sound')
  await p.click('#btn-rules')
  assert.match(await p.innerText('#rules'), /g\.me/)
  assert.match(await p.innerText('#rules'), /g\.rails/)
  assert.match(await p.innerText('#rules'), /120 秒/)
  await p.keyboard.press('Escape')
  await p.click('#strategy')
  await p.waitForSelector('#thought-modal:visible')
  assert.match(await p.innerText('#code'), /function decide\(g\)/)
  await p.keyboard.press('Escape')
  await seek(p, 2.1)
  await snap(p, 'corner')
  for (const [width, height] of [
    [390, 844],
    [320, 640],
    [844, 390],
  ]) {
    await p.setViewportSize({ width, height })
    await p.waitForFunction(() => document.querySelector('#race').clientWidth === innerWidth)
    await snap(p, 'screen-' + width)
    assert.ok(
      await p.evaluate(() =>
        ['header', '#cup', '#position', '#meters', 'footer'].every((sel) => {
          const r = document.querySelector(sel).getBoundingClientRect()
          return r.x >= 0 && r.y >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1
        }),
      ),
    )
    await p.click('#btn-new')
    assert.equal(await p.inputValue('#stages'), '1')
    await p.selectOption('#tour-mode', 'team')
    assert.equal(await p.locator('#count option').count(), 3)
    await p.selectOption('#count', '2')
    assert.deepEqual(await p.locator('#choices button > b').allTextContents(), ['A·B', 'C·D'])
    await snap(p, 'pairs-sprint-' + width)
    await p.keyboard.press('Escape')
  }
  // Mobile lighting is selected on startup. Resizing the desktop scene alone won't cover it.
  await p.setViewportSize({ width: 390, height: 844 })
  await p.goto(url + '/en' + base + '?match=1&replay&paused=1')
  await p.waitForSelector('.rank')
  await seek(p, 0.7)
  await checkTrack(p)
  await snap(p, 'lightweight')
  await seek(p, crash.contact + 0.68)
  await checkTrack(p)
  await snap(p, 'mobile-throw')
  await seek(p, crash.contact + (crash.run + crash.lift) / 2)
  await snap(p, 'mobile-run')
  assert.match(await p.innerText('h1'), /Sierra Run/i)
  await p.click('#btn-rules')
  assert.match(await p.innerText('#rules'), /Slipstream/)
})

test('wild sprint renders new props and rewinds the same host line', async (t) => {
  const p = await game(t, base + '?match=1&replay&paused=1')
  await p.click('#btn-new')
  await p.selectOption('#tour-mode', 'wild')
  await p.selectOption('#tour-world', 'coast')
  await p.selectOption('#count', '8')
  await p.fill('#nm-seed', '43')
  assert.match(await p.innerText('#tour-hint'), /弹簧拳套/)
  const replay = p.waitForResponse((r) => r.url().includes('/moto/frame?') && !r.url().includes('id=1&'), { timeout: 60000 })
  await p.click('#launch')
  const { state, events } = await (await replay).json()
  assert.equal(state.series.arsenal, 2)
  assert.equal(state.series.freight, 1)
  await p.waitForSelector('#tour-status', { timeout: 30000 })
  if (await p.getAttribute('#play', 'aria-label') === '暂停') await p.click('#play')
  const captures = [
    ['windup', .46, /蓄力/],
    ['tow', .13, /牵引/],
    ['steal', .12, /夺械/],
    ['spin', .34, /打滑/],
  ]
  for (const [kind, offset, status] of captures) {
    const cue = events.find(e => e.kind === kind && e.end - e.contact > offset)
    assert.ok(cue, kind)
    await p.locator('.rank[title*=" ' + cue.seat + ' ·"]').click()
    await seek(p, cue.contact + offset)
    await checkTrack(p)
    assert.match(await p.innerText('#tour-status'), status)
    await snap(p, 'sprint-' + kind)
  }
  const theft = events.find(e => e.kind === 'steal' && events.some(h => h.kind === 'kick' &&
    h.move === e.move && h.seat === e.seat && h.other === e.other && Math.abs(h.t-state.dt-e.end)<.001))
  assert.ok(theft)
  await p.locator('.rank[title*=" ' + theft.seat + ' ·"]').click()
  await seek(p, theft.end + .01)
  const line = await p.innerText('#radio-line')
  assert.match(line, /反手/)
  await seek(p, 0)
  assert.doesNotMatch(await p.innerText('#tour-status'), /夺械/)
  await seek(p, theft.end + .01)
  assert.equal(await p.innerText('#radio-line'), line)

  assert.ok(state.course.traffic.some(c => c.cargo === 'fruit'))
  assert.equal(state.course.traffic.some(c => c.passing != null), false)
})

test('wild sprint replays a real truck impact and rewinds a coil retirement', async (t) => {
  const p = await game(t, base + '?match=1&replay&paused=1')
  const [state, events] = JSON.parse(execFileSync(process.env.PYTHON || 'python3', ['-c',
    'import json; from checks.test_moto_cargo import rollover_stage; print(json.dumps(rollover_stage()))',
  ], { maxBuffer: 8 * 1024 * 1024 }))
  await p.route('**/api/games/moto/frame?*', route => route.fulfill({ json: { state, events, turn: 1 } }))
  await p.reload()
  await p.waitForSelector('#order .rank')
  assert.ok(events.some(e => e.kind === 'spill' && e.seat === 'D'))
  const out = events.find(e => e.kind === 'out' && e.cause === 'coil')
  const tip = events.find(e => e.kind === 'tip' && e.car === state.course.loads[out.item].car)
  assert.ok(events.some(e => e.kind === 'traffic' && e.car === tip.car && e.contact === tip.contact))
  const row = state.scores.at(-1).find(r => r.seat === out.seat)
  assert.deepEqual([row.cause, row.time, row.points], ['coil', null, 0])
  await p.locator('.rank[title*=" ' + out.seat + ' ·"]').click()
  await seek(p, out.contact + 1.25)
  await checkTrack(p)
  assert.match(await p.innerText('#tour-status'), /二维化退赛/)
  await snap(p, 'sprint-coil')
  await seek(p, out.contact - .2)
  assert.doesNotMatch(await p.innerText('#tour-status'), /二维化退赛/)
})

test('legacy pileup and recovery can still be played and rewound', async (t) => {
  const p = await game(t, base + '?match=1&replay&paused=1')
  const file = new URL('./fixtures/moto-pre-handling.json.gz', import.meta.url)
  const [state, events] = JSON.parse(gunzipSync(readFileSync(file)))
  await p.route('**/api/games/moto/frame?*', (route) => route.fulfill({ json: { state, events, turn: 1 } }))
  await p.reload()
  await p.waitForSelector('#order .rank')
  const chain = events.find((e) => e.cause === 'pileup')
  assert.ok(chain && chain.rest && chain.frames[0].length === 56)
  await seek(p, chain.contact + 0.15)
  await checkTrack(p)
  await snap(p, 'pileup')
  await seek(p, chain.contact + chain.rise + 0.35)
  await snap(p, 'pileup-recovery')
  await p.click('#score')
  assert.match(await p.innerText('.moments'), /连环摔车/)
})

test('rider materials survive probe updates, rewinding and a missing grain map on mobile', async (t) => {
  const p = await game(t, base + '?match=1&replay&paused=1')
  const grain = '**/games/moto/leather_red_02_nor_gl.webp'
  assert.ok(
    await p.evaluate(() =>
      performance
        .getEntriesByType('resource')
        .some((r) => r.name.endsWith('/leather_red_02_nor_gl.webp') && r.decodedBodySize > 0),
    ),
  )
  // Exercise the moving probe, then jump back over a crash to a different view.
  for (const time of [52.8, 52.86, 52.92, 52.98, 53.04, 53.1, 53.16, 3.14]) {
    await seek(p, time)
    await checkTrack(p)
  }
  let missing = 0
  await p.route(grain, (route) => {
    missing++
    return route.abort()
  })
  await p.setViewportSize({ width: 390, height: 844 })
  await p.reload()
  await p.waitForSelector('#order .rank')
  await seek(p, 52.8)
  assert.equal(missing, 1)
  assert.equal(await p.locator('.rank').count(), 4)
  await checkTrack(p)
})

test('asphalt stays lit and textured across dry, wet and snowy courses', async (t) => {
  const p = await game(t, base + '?match=1&replay&paused=1')
  const replay = await (await p.request.get(url + '/api/games/moto/frame?id=1&turn=1')).json()
  await p.route('**/api/games/moto/frame?*', (route) => route.fulfill({ json: replay }))
  const results = []
  // Sample the sunlit straight at 4 s, before the first crash changes the pack.
  // At 52.8 s the new exhibition has already entered the shade. A working
  // sky, rider and HUD can mask a black pavement shader.
  for (const world of ['demo', 'city', 'snow']) {
    if (world !== 'demo') {
      Object.assign(replay.state.course, { world, phase: 0.24 })
      await p.reload()
      await p.waitForSelector('#order .rank', { timeout: 30000 })
    }
    await seek(p, 4)
    const patch = await p.evaluate(() => {
      const gl = document.querySelector('#race').getContext('webgl2')
      document.querySelector('#seek').dispatchEvent(new Event('input'))
      const w = gl.drawingBufferWidth,
        h = gl.drawingBufferHeight
      const data = new Uint8Array(96 * 64 * 4)
      gl.readPixels(Math.floor(w * 0.31), Math.floor(h * 0.19), 96, 64, gl.RGBA, gl.UNSIGNED_BYTE, data)
      const luma = []
      for (let i = 0; i < data.length; i += 4) luma.push((data[i] + 2 * data[i + 1] + data[i + 2]) / 4)
      luma.sort((a, b) => a - b)
      const at = (q) => luma[Math.floor(luma.length * q)]
      return { error: gl.getError(), median: at(0.5), contrast: at(0.95) - at(0.05) }
    })
    assert.equal(patch.error, 0)
    assert.ok(
      patch.median > (world === 'city' ? 7 : 23) && patch.contrast >= 3,
      world + ' asphalt ' + JSON.stringify(patch),
    )
    results.push(patch)
  }
  assert.ok(results[1].median < results[0].median, 'Rainy night should be darker than dry daylight')
})

test('roadside camera, restart, cooldown gestures and rewind keep the recorded stage intact', async (t) => {
  const p = await game(t, base + '?match=1&replay&paused=1')
  const { state, events } = await (await p.request.get(url + '/api/games/moto/frame?id=1&turn=1')).json()
  const fall = events.find((e) => e.cause === 'traffic' && e.ignition?.length === 2)
  const phone = events.filter((e) => e.kind === 'fall').sort((a, b) => b.strength - a.strength)[0]
  assert.ok(fall && state.reactions)
  const end = (state.samples.length - 1) * state.dt
  const seat = p.locator('.rank').nth(state.seats.indexOf(fall.seat))
  await seek(p, fall.ignition[0] + 0.06)
  assert.equal(await seat.locator('small').textContent(), '点火')
  await snap(p, 'ignition')
  await p.click('#sound')
  await p.click('#score')
  await p.click('[data-phone]')
  await p.waitForSelector('.phone #recording')
  await p.waitForFunction((t) => Number(document.querySelector('#seek').value) > t, phone.contact + 0.35)
  await p.click('#play')
  assert.match(await p.innerText('#recording'), /^REC/)
  await checkTrack(p)
  await seek(p, phone.contact + 0.49)
  assert.equal(await p.locator('#shell.phone').count(), 1)
  await snap(p, 'phone')
  await p.click('#play')
  await p.waitForSelector('#matches-modal:visible', { timeout: 30000 })
  assert.equal(await p.inputValue('#seek'), (fall.ignition[0] + 0.06).toFixed(2))
  await p.click('[data-after]')
  await p.waitForSelector('#shell.podium')
  await p.click('#play')
  await p.click('#sound')
  let time
  for (const [offset, name] of [
    [0.85, 'arrival'],
    [3.3, 'champion'],
    [5.9, 'tank'],
    [8.2, 'rivals'],
  ]) {
    await seek(p, end + offset)
    const clock = await p.innerText('#clock')
    if (time) assert.equal(clock, time)
    time = clock
    await checkTrack(p)
    await snap(p, name)
  }
  await seek(p, 0.7)
  assert.equal(await p.locator('#shell.phone,#shell.podium').count(), 0)
  assert.equal(await p.innerText('#clock'), '00:00.700')
  await p.click('#btn-rules')
  assert.match(await p.innerText('#rules'), /推车冲线/)
})

test('championship roster filters, caps at eight and reindexes riders', async (t) => {
  const p = await browser.newPage({ storageState: session, viewport: { width: 1440, height: 900 } })
  t.after(() => p.close())
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => errors.push(e.message))
  // Display-only fixtures. No provider is contacted or added to the server.
  await p.route('**/api/games/moto/status', async (route) => {
    const response = await route.fetch()
    const data = await response.json()
    const keys = [
      'openrouter|nvidia/nemotron-3.5-super-120b-a12b:free',
      'openrouter|bytedance-seed/seed-2.0-mini',
      'openrouter|bytedance-seed/seed-2.0-lite',
      'openrouter|qwen/qwen4-35b-a3b',
      'openrouter|tencent/hy4.1-flash',
      'openrouter|moonshotai/kimi-k3.2-flash',
      'openai|gpt-6-luna',
      'openai|gpt-6-mini',
      'openrouter|xiaomi/mimo-v2.6-flash',
      'openrouter|deepseek/deepseek-v4-pro',
      'openrouter|z-ai/glm-5.4',
      'openrouter|google/gemini-3-flash-preview',
    ]
    data.models = Object.fromEntries(keys.map((k) => [k, k]))
    await route.fulfill({ response, json: data })
  })
  await p.goto(url + base + '?cup=new')
  await p.waitForSelector('#cup-all')
  await p.click('[data-rules]')
  assert.match(await p.innerText('#rules'), /guardCooldown/)
  await p.keyboard.press('Escape')
  await p.fill('#cup-name', '锦标赛第一期')
  await p.fill('#nm-seed', '815304')
  await p.check('[data-model*="kimi-k3"]')
  await p.check('[data-model*="gpt-6-luna"]')
  await p.locator('#mc h1').click()
  await snap(p, 'roster')
  for (const width of [1024, 905, 390, 320]) {
    await p.setViewportSize({ width, height: 844 })
    await snap(p, 'roster-' + width)
    assert.ok(
      await p.evaluate(() =>
        ['#mc', '#mc-models'].every((s) => {
          const el = document.querySelector(s)
          return el.scrollWidth <= el.clientWidth + 1
        }),
      ),
    )
  }
  await p.click('[data-rules]')
  await p.waitForSelector('#rules-modal:visible')
  await p.keyboard.press('Escape')
  await p.click('#cup-all')
  assert.equal(await p.locator('#mc-lineup li').count(), 8)
  assert.ok(await p.isDisabled('#mc-local'))
  await p.click('[data-remove="0"]')
  assert.match(await p.innerText('#mc-lineup li:first-child'), /^A\s*gpt-6-luna/)
  await p.click('#cup-clear')
  assert.ok(await p.isDisabled('#launch'))
  await p.click('#mc-local')
  await p.click('#mc-local')
  assert.match(await p.innerText('#estimate'), /0 次模型调用/)
  assert.ok(await p.isEnabled('#launch'))
  await p.fill('#nm-seed', '1.5')
  assert.ok(await p.isDisabled('#launch'))
  await p.click('#mc-roll')
  assert.ok(await p.isEnabled('#launch'))
})

test('two offline model submissions, three stages, standings, history and usage', async (t) => {
  const p = await game(t, base)
  await p.click('#cup')
  await p.waitForURL(/\?cup$/)
  await p.waitForSelector('#cup-new')
  await snap(p, 'lobby')
  await p.click('#cup-new')
  await p.fill('#cup-name', '峡谷挑战赛')
  assert.equal(await p.locator('#count').count(), 0)
  assert.ok(await p.isDisabled('#launch'))
  assert.equal(await p.inputValue('#stages'), '3')
  await p.selectOption('#stages', '6')
  assert.equal(await p.locator('#mc-preview .mc-leg').count(), 6)
  const lengths = ['3,200 m', '3,600 m', '4,000 m']
  assert.deepEqual(await p.locator('#mc-preview .mc-leg span small').allTextContents(), [
    ...lengths,
    ...lengths,
  ])
  await p.fill('#cup-search', 'offline-1')
  await p.click('#cup-all')
  assert.equal(await p.locator('#mc-lineup li').count(), 1)
  assert.ok(await p.isDisabled('#launch'))
  await p.fill('#cup-search', 'offline-2')
  await p.check('[data-model="openai|offline-2"]')
  await p.fill('#cup-search', '')
  assert.ok(await p.isEnabled('#launch'))
  await p.click('[data-copy="0"]')
  await p.click('#mc-local')
  assert.equal(await p.locator('#mc-lineup li').count(), 4)
  await p.setViewportSize({ width: 390, height: 844 })
  await snap(p, 'create-mobile')
  await p.setViewportSize({ width: 1440, height: 900 })
  await p.selectOption('#stages', '3')
  await p.fill('#nm-seed', '6314')
  assert.match(await p.innerText('#estimate'), /2 个模型各写 1 次/)
  await snap(p, 'grid')
  await p.click('#launch')
  await p.waitForURL(/\?cup=\d+$/)
  await p.waitForSelector('.mc-meter [data-state=writing]')
  await snap(p, 'writing')
  await p.waitForSelector('[data-do=start]')
  await p.click('[data-source="0"]')
  await p.waitForSelector('#thought-modal:visible')
  assert.match(await p.innerText('#code'), /g\.me\.nitro/)
  await p.keyboard.press('Escape')
  await p.click('[data-usage]')
  await p.waitForSelector('#shared-usage-modal:visible')
  await p.click('[data-um="tab-calls"]')
  assert.equal(await p.locator('#shared-usage-modal .um-item').count(), 2)
  await p.keyboard.press('Escape')
  await p.click('[data-do=trial]')
  await p.waitForFunction(() => document.querySelectorAll('.mc-table').length === 2)
  await snap(p, 'trial')
  assert.equal(await p.locator('[data-do=revise]').count(), 2)
  p.once('dialog', (d) => d.accept())
  await p.click('[data-rider="A"]')
  await p.waitForSelector('.mc-meter [data-state=revising]')
  await p.waitForSelector('[data-do=start]')
  assert.match(await p.innerText('#mc-content'), /已复测/)
  await p.click('[data-source="2"]')
  await p.waitForSelector('#thought-modal:visible')
  assert.match(await p.innerText('#code'), /g\.me\.nitro>8/)
  await p.keyboard.press('Escape')
  p.once('dialog', (d) => d.accept())
  await p.click('[data-do=start]')
  await p.waitForSelector('.mc-meter [data-state=finished]')
  await snap(p, 'finished')
  for (const stage of ['', '2']) {
    await p.selectOption('[data-stage-export]', stage)
    const download = p.waitForEvent('download')
    await p.click('[data-export="zip"]')
    const file = await download
    const bytes = readFileSync(await file.path())
    assert.equal(bytes.readUInt32LE(0), 0x04034b50)
    assert.equal(bytes.readUInt16LE(bytes.length - 12), stage ? 1 : 3)
    assert.ok(bytes.includes(Buffer.from('-stage-2.json')))
  }
  assert.equal(await p.locator('a.mc-leg').count(), 3)
  assert.deepEqual(await p.locator('a.mc-leg > span:first-of-type small').allTextContents(), lengths)
  await p.setViewportSize({ width: 390, height: 844 })
  await snap(p, 'cup-mobile')
  assert.ok(await p.evaluate(() => document.querySelector('#mc').scrollWidth <= innerWidth))
  assert.ok(
    await p.evaluate(() =>
      Array.from(document.querySelectorAll('.mc-table')).every((el) => el.scrollWidth <= el.clientWidth),
    ),
  )
  await p.click('.mc-top a[aria-current]')
  await p.waitForSelector('.mc-entry')
  await snap(p, 'archive')
  await p.click('.mc-entry')
  await p.setViewportSize({ width: 1440, height: 900 })
  await p.click('a.mc-leg')
  await p.waitForSelector('.rank')
  assert.match(await p.innerText('#stage'), /1 \/ 3/)
  const status = await (await p.request.get(url + '/api/games/moto/status')).json()
  const m = status.matches.find((m) => m.id === status.id)
  assert.ok(m.result)
  assert.equal(m.latest, 3)
  assert.equal(m.usage.count, 3)
  assert.equal(m.usage.tokens, 150)
  const guest = await browser.newPage()
  t.after(() => guest.close())
  await guest.goto(url + base + '?cup=' + m.id)
  await guest.waitForSelector('#order .rank')
  assert.match(await guest.innerText('#stage'), /1 \/ 3/)
  for (const id of ['strategy', 'btn-new', 'btn-duel', 'cup']) assert.ok(await guest.isHidden('#' + id))
  await guest.click('#score')
  await guest.click('[data-turn="2"]')
  await guest.waitForSelector('[data-turn="2"].active')
  assert.equal(await guest.locator('[data-drive]').count(), 0)
  await guest.click('#list-tab')
  await guest.waitForSelector('[data-watch="' + m.id + '"]')
  assert.match(await guest.innerText('#archive'), /峡谷挑战赛/)
  const hub = await (await guest.request.get(url + '/api/hub/summary')).json()
  assert.equal(hub.recent.find(r => r.game === 'moto' && r.id === m.id)?.cupName, '峡谷挑战赛')
  assert.equal(await guest.locator('[data-cup],[data-resume],[data-pause]').count(), 0)
  await p.click('#strategy')
  await p.click('[data-seat=A]')
  assert.match(await p.innerText('#code'), /g\.me\.nitro/)
  await p.keyboard.press('Escape')
  await p.click('#usage')
  await p.waitForSelector('#shared-usage-modal:visible')
  await p.click('[data-um="tab-calls"]')
  assert.equal(await p.locator('#shared-usage-modal .um-item').count(), 3)
  await p.click('[data-um="row-0"]')
  await p.waitForSelector('.um-exchange pre')
  await p.locator('.um-exchange').getByText('回复', { exact: true }).click()
  assert.match(await p.innerText('.um-exchange pre'), /function decide/)
  await p.keyboard.press('Escape')
  await p.click('#score')
  await p.click('[data-turn="3"]')
  await p.waitForSelector('[data-turn="3"].active')
  assert.equal(await p.locator('#archive > table:last-of-type tbody tr').count(), 4)
  await snap(p, 'standings')
  await p.click('[data-replay]')
  await p.waitForSelector('#play[aria-label="暂停"]')
  await seek(p, 'end')
  await p.waitForSelector('#matches-modal:visible')
  await p.click('#list-tab')
  await p.click('[data-watch="' + m.id + '"]')
  await p.waitForURL(/match=\d+&replay/)
  await p.goto(url + base + '?match=' + m.id + '&replay&turn=2&paused=1')
  await p.waitForSelector('.rank')
  assert.match(await p.innerText('#stage'), /2 \/ 3/)
  assert.equal(await p.inputValue('#seek'), '0')
  await p.goto(url + '/history?game=moto&category=action')
  await p.waitForSelector(`a.record[href*="/games/moto?match=${m.id}"]`)
})

test('rewrite a failed author and batch the rest without changing successful submissions', async (t) => {
  const p = await browser.newPage({ storageState: session, viewport: { width: 1440, height: 900 } })
  t.after(() => p.close())
  p.setDefaultTimeout(10000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(url + base + '?cup')
  const models = {
    A: 'openai|offline-rewrite-alpha',
    B: 'openai|offline-rewrite-beta',
    C: 'openai|offline-rewrite-alpha',
    D: 'openai|offline-2',
    E: 'local',
    F: 'openai|offline-rewrite-gamma',
  }
  const created = await p.request.post(url + '/api/games/moto/control', {
    headers: { Origin: url },
    data: { action: 'cup_new', models, stages: 3, name: '山谷杯' },
  })
  assert.ok(created.ok(), await created.text())
  const { cup } = await created.json()
  await p.goto(url + base + '?cup=' + cup)
  await p.waitForSelector('.mc-meter [data-state=failed]')
  const row = 'td [data-do=retry]'
  const all = '.mc-actions [data-do=retry]'
  assert.equal(await p.locator(row).count(), 3)
  assert.match(await p.innerText(all), /3/)
  assert.equal(await p.locator('[data-rider=C]').count(), 0)
  await snap(p, 'failed')
  await p.click(row + '[data-rider=A]')
  assert.equal(await p.locator('#mc-rewrite .mc-player').count(), 1)
  await p.click('#mc-rewrite [value=cancel]')
  await p.setViewportSize({ width: 390, height: 844 })
  await snap(p, 'failed-mobile')
  await p.click(row + '[data-rider=A]')
  await p.selectOption('#mc-rewrite select', '32768')
  await snap(p, 'confirm-mobile')
  await p.click('#mc-rewrite [value=retry]')
  await p.waitForSelector('.mc-meter [data-state=writing]')
  await p.waitForSelector('[data-source="0"]')
  assert.equal(await p.locator(row).count(), 2)
  await p.reload()
  await p.waitForSelector('[data-source="2"]')
  await p.click(all)
  assert.equal(await p.locator('#mc-rewrite .mc-player').count(), 2)
  assert.equal(await p.inputValue('#mc-rewrite select'), '16384')
  await p.click('#mc-rewrite [value=retry]')
  await p.waitForSelector('[data-do=start]')
  const detail = await (await p.request.get(url + '/api/games/moto/cups?id=' + cup)).json()
  assert.deepEqual(
    detail.players.map((r) => r.attempts),
    [2, 2, 2, 1, 0, 2],
  )
  assert.equal(detail.players[0].tokens, 592)
  assert.equal(detail.latest, 0)
  assert.equal(await p.locator('[data-do=retry]').count(), 0)
})

test('compact eight-rider grid skips failures and replays the retained seat numbers', async (t) => {
  const p = await browser.newPage({ storageState: session, viewport: { width: 1366, height: 768 } })
  t.after(() => p.close())
  p.setDefaultTimeout(15000)
  p.on('pageerror', (e) => errors.push(e.message))
  const models = {
    A: 'openai|offline-deepseek',
    B: 'openai|offline-rewrite-beta',
    C: 'local',
    D: 'openai|offline-gpt-6',
    E: 'local',
    F: 'openai|offline-rewrite-gamma',
    G: 'local',
    H: 'local',
  }
  const created = await p.request.post(url + '/api/games/moto/control', {
    headers: { Origin: url },
    data: { action: 'cup_new', name: '赤岩峡谷公开赛', models, seed: 723493, stages: 3 },
  })
  assert.ok(created.ok(), await created.text())
  const { cup } = await created.json()
  await p.goto(url + base + '?cup=' + cup)
  const start = '[data-do=skip]'
  await p.waitForSelector(start)
  const fits = () =>
    p.evaluate(() =>
      ['#mc', '.mc-table'].every(
        (s) => document.querySelector(s).scrollWidth <= document.querySelector(s).clientWidth + 1,
      ),
    )
  assert.ok(await fits())
  assert.ok(
    await p.evaluate(
      () => document.querySelector('.mc-table tr:last-child').getBoundingClientRect().bottom < innerHeight,
    ),
  )
  await snap(p, 'desk')
  await p.click(start)
  assert.deepEqual(await p.locator('#mc-rewrite .mc-player b').allTextContents(), ['B', 'F'])
  assert.match(await p.innerText('#mc-rewrite'), /6 名车手/)
  await snap(p, 'skip')
  await p.click('#mc-rewrite [value=cancel]')
  for (const width of [1024, 390, 320]) {
    await p.setViewportSize({ width, height: 844 })
    await snap(p, 'desk-' + width)
    assert.ok(await fits(), 'overflow at ' + width)
  }
  await p.click(start)
  await p.click('#mc-rewrite [value=skip]')
  await p.waitForSelector('.mc-meter [data-state=finished]')
  await p.setViewportSize({ width: 1366, height: 768 })
  await snap(p, 'after-skip')
  assert.equal(await p.locator('.mc-table [data-state=skipped]').count(), 2)
  assert.equal(await p.locator('.mc-ranking tbody tr').count(), 6)
  assert.equal(await p.locator('[data-do=retry]').count(), 0)
  await p.click('[data-source="2"]')
  await p.waitForSelector('#thought-modal:visible')
  assert.equal(await p.getAttribute('#authors [aria-selected=true]', 'data-seat'), 'D')
  await p.keyboard.press('Escape')
  await p.click('[data-usage]')
  await p.waitForSelector('#shared-usage-modal:visible')
  await p.click('[data-um="tab-calls"]')
  assert.equal(await p.locator('#shared-usage-modal .um-item').count(), 4)
  await p.keyboard.press('Escape')
  // Inspect the actual prints before the suit canvases are uploaded to WebGL.
  await p.addInitScript(() => {
    const ctx = CanvasRenderingContext2D.prototype
    const { drawImage, fillText, putImageData } = ctx
    const printed = new WeakMap()
    window.suitPrints = {}
    window.printMasks = []
    ctx.putImageData = function (pixels, ...args) {
      if (printed.has(this) && pixels.width === 1024) {
        // Preserve both the transfer and the surrounding perforated leather
        // when the per-rider colour atlas is uploaded.
        const counts = [0, 0]
        for (let y = 110; y < 212; y++) {
          for (let x = 384; x < 640; x++) {
            const coverage = pixels.data[(y * pixels.width + x) * 4 + 3]
            if (coverage < 132) counts[0]++
            if (coverage > 249) counts[1]++
          }
        }
        window.printMasks.push(counts)
      }
      return putImageData.call(this, pixels, ...args)
    }
    ctx.drawImage = function (img, ...args) {
      drawImage.call(this, img, ...args)
      if (img.src?.startsWith('data:image/svg+xml,')) printed.set(this, decodeURIComponent(img.src))
    }
    ctx.fillText = function (text, ...args) {
      fillText.call(this, text, ...args)
      if (printed.has(this) && /^\d{2}$/.test(text)) window.suitPrints[text] = printed.get(this)
    }
  })
  await p.click('a.mc-leg')
  await p.waitForSelector('.rank')
  await seek(p, 0.7)
  await checkTrack(p)
  const prints = await p.evaluate(() => window.suitPrints)
  assert.deepEqual(Object.keys(prints).sort(), ['01', '04'])
  assert.ok(prints['01'].includes(BRAND_SVGS.deepseek.body))
  assert.ok(prints['04'].includes(BRAND_SVGS.openai.body))
  const masks = await p.evaluate(() => window.printMasks)
  assert.ok(masks.length >= 2 && masks.every(([base, ink]) => base > 500 && ink > 500))
  assert.equal(await p.locator('.rank').count(), 6)
  assert.deepEqual(
    await p.locator('.rank').evaluateAll((rows) => rows.map((r) => r.style.getPropertyValue('--bike'))),
    ['#ff321a', '#ffbf00', '#b44bff', '#38e381', '#e6f1ff', '#1760ff'],
  )
  await snap(p, 'replay-skip')
})

test('team grid, shared scripts, rematch and local ghost challenge', async (t) => {
  const p = await browser.newPage({ storageState: session, viewport: { width: 1440, height: 900 } })
  t.after(async () => {
    if (output && !t.passed) await p.screenshot({ path: output + '/team-failure.png' })
    await p.close()
  })
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error' && /WebGL|THREE|shader/i.test(m.text())) errors.push(m.text().slice(0, 180))
  })
  p.setDefaultTimeout(15000)
  await p.goto(url + base + '?cup=new')
  await p.fill('#nm-seed', '6727')
  await p.selectOption('#tour-mode', 'endurance')
  assert.match(await p.innerText('#mc-preview'), /10,000 m/)
  await p.selectOption('#tour-mode', 'team')
  await p.click('#mc-local')
  assert.ok(await p.isDisabled('#launch'))
  await p.click('#mc-local')
  await p.selectOption('[data-bike="1"]', 'light')
  await p.selectOption('#tour-world', 'city')
  await snap(p, 'team-grid')
  await p.setViewportSize({ width: 390, height: 844 })
  await snap(p, 'team-grid-phone')
  assert.ok(await p.evaluate(() => document.querySelector('#mc').scrollWidth <= innerWidth))
  await p.click('#launch')
  await p.waitForSelector('[data-do=start]')
  const cup = p.url()
  p.once('dialog', (d) => d.accept())
  await p.click('[data-do=start]')
  await p.waitForSelector('.mc-meter [data-state=finished]', { timeout: 60000 })
  assert.equal(await p.locator('.squad-results > div').count(), 2)
  await snap(p, 'team-desk-phone')
  await p.click('a.mc-leg')
  await p.waitForSelector('#tour-status')
  await seek(p, 5)
  await checkTrack(p)
  await snap(p, 'team-phone')
  await p.click('#score')
  await p.click('[data-reel]')
  await p.waitForSelector('#play[aria-label="暂停"]')
  await p.click('#score')
  await p.click('[data-drive]')
  await p.waitForSelector('.ghost output')
  await p.locator('[data-hold=left]').hover()
  await p.mouse.down()
  await p.waitForTimeout(300)
  await p.mouse.up()
  await snap(p, 'team-drive-phone')
  await p.keyboard.press('Escape')
  assert.equal(await p.locator('.ghost').count(), 0)
  await p.goto(cup)
  await p.click('[data-do=rematch]')
  await p.waitForSelector('[data-do=start]')
  assert.notEqual(p.url(), cup)
  assert.equal(await p.locator('a.mc-leg').count(), 0)
})

test('mixer loads on demand, retries just the missing stem and keeps levels across reload', async (t) => {
  const p = await game(t, base + '?match=1&replay&paused=1')
  assert.equal(await p.getAttribute('#sound', 'aria-pressed'), 'false')
  assert.equal(
    await p.evaluate(() =>
      performance.getEntriesByType('resource').some((r) => r.name.includes('/moto/audio/')),
    ),
    false,
  )
  const requests = []
  await p.route(audioAsset, (route) => {
    const name = route.request().url().split('/').pop()
    const missing = name === 'overdrive.mp3' && !requests.includes(name)
    requests.push(name)
    return missing ? route.fulfill({ status: 503 }) : route.continue()
  })
  await p.click('#sound')
  await p.waitForSelector('#mix-status:visible')
  assert.equal(requests.length, 4)
  await p.locator('#mix-music').fill('0')
  await p.locator('#mix-engine').fill('67')
  await p.keyboard.press('Escape')
  assert.equal(await p.getAttribute('#mix-button', 'aria-expanded'), 'false')
  await p.click('#sound')
  await p.click('#sound')
  await p.waitForFunction(
    () =>
      performance.getEntriesByType('resource').filter((r) => r.name.endsWith('/overdrive.mp3')).length === 2,
  )
  assert.deepEqual(requests.slice(4), ['overdrive.mp3'])
  await p.click('#play')
  await p.waitForFunction(() => +document.querySelector('#seek').value > 0.5)
  assert.ok(await p.locator('#mix-status').isHidden())
  await p.reload()
  await p.waitForSelector('#order .rank')
  assert.equal(await p.getAttribute('#sound', 'aria-pressed'), 'false')
  assert.equal(await p.inputValue('#mix-music'), '0')
  assert.equal(await p.inputValue('#mix-engine'), '67')
})

test('cold start stays audible before any MP3 arrives and switches to the full soundtrack', async (t) => {
  const p = await game(t, base + '?match=1&replay&paused=1')
  const pending = []
  await p.route(audioAsset, (route) => pending.push(route))
  await p.evaluate(() => {
    const compressor = AudioContext.prototype.createDynamicsCompressor
    const start = AudioBufferSourceNode.prototype.start
    window.started = []
    AudioBufferSourceNode.prototype.start = function (...args) {
      window.started.push(this.buffer.duration)
      return start.apply(this, args)
    }
    AudioContext.prototype.createDynamicsCompressor = function () {
      const node = compressor.call(this)
      const scope = this.createAnalyser()
      const pcm = new Float32Array(scope.fftSize)
      node.connect(scope)
      window.audible = () => {
        scope.getFloatTimeDomainData(pcm)
        return pcm.some((x) => Math.abs(x) > 0.01)
      }
      return node
    }
  })
  await p.click('#sound')
  await p.click('#play')
  await p.waitForFunction(() => window.audible() && window.started.includes(7.5))
  assert.equal(pending.length, 4)
  await Promise.all(pending.map((route) => route.continue()))
  await p.waitForFunction(() => window.started.filter((duration) => duration >= 59).length >= 2)
  await p.waitForFunction(() => window.audible())
  await p.click('#play')
  await p.waitForFunction(() => !window.audible())
})

test('human duel runs a saved strategy against live inputs and restores the replay', async (t) => {
  const p = await game(t, base + '?match=1&replay&paused=1')
  const created = await p.request.post(url + '/api/games/moto/control', {
    headers: { Origin: url },
    data: { action: 'new', seed: 6727, models: { A: 'openai|offline-1', B: 'openai|offline-2' } },
  })
  assert.ok(created.ok(), await created.text())
  for (let i = 0; ; i++) {
    const status = await (await p.request.get(url + '/api/games/moto/status')).json()
    const current = status.matches.find((m) => m.id === status.id)
    if (current.result && current.config.models.B === 'openai|offline-2') break
    assert.ok(i < 60, status.error || 'Offline race did not finish')
    await p.waitForTimeout(250)
  }
  await seek(p, 5)
  await p.click('#btn-duel')
  await p.locator('#duel-options label', { hasText: 'offline-2' }).click()
  await p.selectOption('#duel-picker select', 'city')
  await p.fill('#duel-picker [name=seed]', '934379')
  await snap(p, 'duel')
  await p.setViewportSize({ width: 390, height: 844 })
  await snap(p, 'duel-phone')
  assert.ok(await p.locator('#duel-picker').evaluate((d) => d.scrollWidth <= d.clientWidth))
  const first = p.waitForResponse((r) => r.url().endsWith('/moto/control') &&
    r.request().postDataJSON()?.action === 'duel_step', { timeout: 30000 })
  await p.click('#duel-picker [type=submit]')
  await p.keyboard.down('a')
  await p.keyboard.press('e')
  const response = await first
  assert.ok(response.ok(), await response.text())
  const packet = await response.json()
  assert.equal(packet.sample[0][6], 1)
  assert.equal(response.request().postDataJSON().steer, -1)
  await p.keyboard.up('a')
  assert.match(await p.innerText('.duel-live div b'), /offline-2/)
  await p.waitForSelector('.duel-gap:not(:empty)')
  await checkTrack(p)
  await snap(p, 'duel-live')
  const press = p.waitForRequest((r) => r.url().endsWith('/moto/control') && r.postDataJSON()?.guard === true)
  await p.click('.duel-live [data-hold=guard]')
  await press
  await p.setViewportSize({ width: 1280, height: 720 })
  await snap(p, 'duel-drive')
  await p.click('.duel-live [data-exit]')
  await p.waitForSelector('#order .rank')
  assert.equal(await p.innerText('#clock'), '00:05.000')
  await checkTrack(p)
})
