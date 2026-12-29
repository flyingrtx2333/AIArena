// Hold requests until we have inspected the actual in-flight UI. No credentials or writes.
const assert = require('node:assert/strict')

function hold() {
  let release
  const wait = new Promise(resolve => { release = resolve })
  return { wait, release }
}

// Playwright disables the back/forward cache by default. Drive its two
// persisted events explicitly, including the interval before revalidation.
async function restore(page, selector) {
  return page.evaluate(selector => {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }))
    const visibility = getComputedStyle(document.querySelector(selector)).visibility
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    return visibility
  }, selector)
}

async function checkPublicPages(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'no-preference' })
  page.setDefaultTimeout(6000)
  const script = hold(), document = hold(), search = hold(), cover = hold(), scene = hold(), hall = hold()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  try {
    // Hold the entry in both source mode and the production build.
    await page.route(/\/(?:hub|_assets\/app-[A-Z0-9]+)\.js$/, async r => {
      await script.wait
      await r.continue()
    })
    await page.goto(origin + '/#game=tetris', { waitUntil: 'commit' })
    await page.waitForSelector('#scene-loading')
    assert.equal(await page.getAttribute('#all-games [data-game=tank]', 'href'), '/games/tank')
    await page.waitForFunction(() => getComputedStyle(document.querySelector('#scene-loading'), '::after').animationName !== 'none')
    const title = page.locator('#hero-title')
    const initial = await title.boundingBox()
    assert.ok(initial.height < 36)
    // The public catalog includes real links even before the app has loaded.
    const film = page.locator('#episodes a.episode').first()
    await film.waitFor()
    assert.match(await film.getAttribute('href'), /^\/watch\/[a-z0-9-]+$/)
    assert.ok(await film.locator('b').textContent())
    script.release()
    await page.waitForSelector('#visual:not([aria-busy])')
    await page.waitForSelector('#btn-leaderboard:enabled')
    assert.ok(await page.isHidden('#scene-loading'))
    assert.equal((await title.boundingBox()).height, initial.height)
    await page.route('**/hub-boards.js', async r => { await scene.wait; await r.continue() })
    await page.click('[data-game=junqi].dock-card')
    await page.waitForSelector('#scene-loading')
    await page.click('[data-game=tetris].dock-card')
    await page.waitForSelector('#scene-loading', { state: 'hidden' })
    scene.release()
    await page.route('**/history', async r => { await document.wait; await r.continue() })
    // Playwright's locators wait for a pending navigation to finish. Inspect
    // the outgoing document from its own task before releasing the response.
    const progress = await page.evaluate(async () => {
      document.querySelector('.history-link').click()
      await new Promise(resolve => setTimeout(resolve, 350))
      return getComputedStyle(document.documentElement, '::after').animationName
    })
    assert.equal(progress, 'arena-route')
    document.release()
    await page.waitForURL('**/history')
    assert.equal(await page.locator('html[data-route-pending]').count(), 0)
    await page.route('**/history?q=slow', async r => { await search.wait; await r.continue().catch(() => {}) })
    await page.fill('#search', 'slow')
    await page.waitForSelector('#results.search-pending[aria-busy]')
    await page.fill('#search', 'latest')
    await page.waitForURL('**/history?q=latest')
    search.release()
    assert.equal(await page.locator('.search-pending, #results[aria-busy], .hub-search [aria-busy]').count(), 0)
    assert.equal(await page.inputValue('#search'), 'latest')
    // Filters and the existing search share one URL, including after fragment swaps.
    for (const [key, value] of [['status', 'paused'], ['category', 'action']]) {
      await page.click(`[data-key=${key}] summary`)
      await page.click(`button[name=${key}][value=${value}]`)
      await page.waitForURL(url => url.searchParams.get(key) === value)
    }
    assert.equal(await page.locator('[data-filter="mafia"]').count(), 0)
    await page.click('[data-filter="tank"]')
    await page.waitForURL(url => url.searchParams.get('game') === 'tank')
    assert.deepEqual(Object.fromEntries(new URL(page.url()).searchParams),
      { q: 'latest', status: 'paused', category: 'action', game: 'tank' })
    const filtered = page.url()
    await page.waitForSelector('#btn-leaderboard:enabled')
    const restored = page.waitForResponse(r => r.url() === filtered && r.request().headers()['x-arena-fragment'] === 'restore')
    assert.equal(await restore(page, '#results'), 'visible')
    await restored
    assert.equal(page.url(), filtered)
    assert.equal(await page.inputValue('#search'), 'latest')
    await page.click('.refine .reset')
    await page.waitForURL('**/history')
    assert.equal(await page.inputValue('#search'), '')
    assert.equal(await page.locator('.refine .selected').count(), 0)
    await page.mouse.move(0, 0) // Keep the pointer off the next page's animated covers.
    await page.route('**/shared/**/room-mafia-240.webp', async r => { await cover.wait; await r.continue() })
    await page.route('**/shared/**/room-junqi-240.webp', r => r.fulfill({ status: 404 }))
    await page.route(/\/(?:shared\/rooms|_assets\/app-[A-Z0-9]+)\.js$/, async r => {
      await hall.wait
      await r.continue()
    })
    await page.goto(origin + '/rooms#lobby', { waitUntil: 'commit' })
    const card = page.locator('#room-games [data-game=mafia]')
    await card.waitFor()
    assert.ok(await card.isDisabled())
    assert.ok(await page.isHidden('.room-loading'))
    const img = card.locator('img')
    const original = await img.elementHandle()
    hall.release()
    await page.waitForSelector('#hall-create:not([aria-busy])')
    assert.ok(await original.evaluate(el => el.isConnected))
    await page.waitForSelector('#room-games .cover-pending')
    await page.waitForSelector('#room-games .cover-missing')
    await page.waitForFunction(() => document.querySelector('#room-games .cover-missing')?.naturalWidth > 0)
    const before = await img.boundingBox()
    cover.release()
    await page.waitForSelector('#room-games .cover-pending', { state: 'detached' })
    assert.match(await img.evaluate(el => el.currentSrc), /\/compact\/room-mafia-240\.webp$/)
    assert.deepEqual(await img.boundingBox(), before)
    // Without a server preview, a failed catalog request must leave a usable retry.
    await page.route(origin + '/', async route => {
      const response = await route.fetch()
      await route.fulfill({ response, body: (await response.text()).replace('id="arena-public"', 'id="no-preview"') })
    })
    await page.route('**/api/hub/summary', route => route.fulfill({ status: 503 }), { times: 1 })
    await page.goto(origin + '/')
    await page.waitForSelector('#btn-launch:enabled')
    assert.ok(await page.isHidden('#scene-loading'))
    assert.ok(await page.isHidden('#hub-dock'))
    assert.ok(await page.isHidden('.film-skeleton'))
    await page.click('#btn-launch')
    await page.waitForSelector('#hub-dock .active')
    await page.waitForSelector('#visual:not([aria-busy])')
    assert.deepEqual(errors, [])
  } finally {
    for (const gate of [script, document, search, cover, scene, hall]) gate.release()
    await page.close()
  }
}

module.exports = async function checkLoading(browser, origin) {
  await checkPublicPages(browser, origin)
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  const dialog = page.locator('#login')
  const box = () => dialog.boundingBox()
  // Exercise the signed-in path even though the account APIs are mocked.
  await page.context().addCookies([{url: origin, name: 'arena_' + new URL(origin).port, value: 'fixture'}])
  const owner = { name: '夜航员', username: 'demo', avatar: 'gemini', member: false }
  const summary = {
    can_login: true, spectator: false, account: owner, models: {}, profiles: {},
    roomGames: ['mafia'], live: { mafia: { matches: 2 } }, catalog: [{ id: 'mafia', title: '狼人杀', route: '/games/mafia' }],
  }
  const shell = hold(), users = hold(), usage = hold(), mail = hold(), navigation = hold(), rooms = hold()
  const films = hold(), cover = hold()
  const delayed = [shell, users, usage, mail, navigation, rooms, films, cover]
  try {
    await page.route(/\/api\/hub\/(summary|navigation|overview)$/, async route => {
      if (page.url().includes('/rooms')) await navigation.wait
      await route.fulfill({json: summary})
    })
    await page.route('**/shared/owner-center.css', async route => {
      await shell.wait
      await route.continue()
    })
    await page.route('**/api/member/users', async route => {
      await users.wait
      await route.fulfill({json: { total: 5, signedIn: 1, sessions: 1, suspended: 0 }})
    })
    await page.route('**/api/member/smtp', async route => {
      await mail.wait
      await route.fulfill({status: 500, json: {error: '服务不可用'}})
    })
    const usageTags = []
    let continuations = 0
    await page.route('**/api/hub/usage*', async route => {
      const tag = await route.request().headerValue('if-none-match')
      if (new URL(route.request().url()).searchParams.get('cursor') === 'mafia:1') {
        assert.equal(tag, null)
        continuations++
        return route.fulfill({
          json: { fields: ['game', 'seq', 'model', 'input', 'output'], rows: [['mafia', 1, 'foo|bar', 10, 2]] },
        })
      }
      usageTags.push(tag)
      await usage.wait
      if (usageTags.length === 2) return route.fulfill({ status: 304 })
      if (usageTags.length === 3) return route.fulfill({ status: 403 })
      await route.fulfill({
        headers: { ETag: 'W/"audit-1"' },
        json: { fields: ['game', 'seq', 'model', 'input', 'output'], rows: [['mafia', 2, 'foo|bar', 11, 2]], next: 'mafia:1' },
      })
    })
    const film = { id: 'sample', title: '最后一瓶毒', game: '狼人杀', episode: '第四期',
      cover: '1234567890abcdef0123.webp', plays: 100, day: 5 }
    await page.route('**/api/films/manage', async route => {
      await films.wait
      await route.fulfill({ json: { films: [film, { ...film, id: 'hidden', hidden: true }], available: [] } })
    })
    const image = { path: require('node:path').join(__dirname, '../public/highlights/tetris-01-05.webp') }
    await page.route('**/highlights/sample.webp?v=1234567890abcdef0123', async route => {
      await cover.wait
      await route.fulfill(image)
    })
    await page.route('**/api/films/covers/' + film.cover, route => route.fulfill(image))
    const roomRequests = []
    await page.route(/\/api\/rooms(?:\/index(?:\?navigation=1)?)?$/, async route => {
      const url = new URL(route.request().url())
      roomRequests.push(url.pathname + url.search)
      if (summary.account.member) await rooms.wait
      const room = { game: 'mafia', title: '狼人杀', phase: 'lobby', host: true }
      await route.fulfill({json: {rooms: [1,2,3].map(id => ({...room, id})), games: {mafia: {title: room.title, sizes: [6,8]}},
        navigation: url.search ? summary : undefined}})
    })

    await page.goto(origin + '/history')
    await page.click('#account')
    await page.waitForSelector('.oc-boot .ar-skeleton')
    const first = await box()
    assert.ok(first.width > 900)
    await page.click('#login .dismiss')
    await page.click('#account')
    shell.release()
    await page.waitForSelector('.oc-side + .oc-pane .oc-body[aria-busy] .ar-rows')
    assert.deepEqual(await box(), first)
    users.release()
    await page.waitForSelector('.oc-widget .oc-game')
    assert.deepEqual(await box(), first)
    await page.click('.oc-side [data-page=smtp]')
    await page.waitForSelector('.smtp-grid .ar-skeleton')
    await page.click('.oc-side [data-page=usage]')
    await page.waitForSelector('#usage-audit [aria-busy] .ar-rows')
    mail.release()
    usage.release()
    await page.waitForSelector('#usage-audit .au-metrics b')
    assert.equal(await page.locator('#login [aria-busy=true]').count(), 0)
    const tokens = page.locator('.au-metrics b').first()
    assert.equal(await tokens.textContent(), '25')
    await page.click('#usage-audit [data-tab=calls]')
    await page.fill('#usage-audit [name=query]', 'bar')
    await page.click('.oc-side [data-page=usage]')
    await page.waitForSelector('#usage-audit [data-tab=calls][aria-pressed=true]')
    assert.equal(await page.inputValue('#usage-audit [name=query]'), 'bar')
    assert.ok(await page.isHidden('#au-charts'))
    await page.fill('#usage-audit [name=query]', '')
    assert.equal(await tokens.textContent(), '25')
    await page.click('#usage-audit [data-act=refresh]')
    await page.waitForSelector('#usage-audit .au-list:has-text("登录已过期")')
    assert.equal(await tokens.count(), 0)
    await page.click('#usage-audit [data-act=refresh]')
    assert.equal(await tokens.textContent(), '25')
    assert.equal(continuations, 2)
    assert.deepEqual(usageTags, [null, 'W/"audit-1"', 'W/"audit-1"', null])
    await page.click('.oc-side [data-page=smtp]')
    await page.getByText('服务不可用', {exact: false}).last().waitFor()
    assert.equal(await page.locator('#login .ar-skeleton,#login [aria-busy=true]').count(), 0)
    await page.click('.oc-side [data-page=owner]')
    await page.waitForSelector('#owner-profile')
    assert.deepEqual(await box(), first)
    await page.click('.oc-side [data-page=films]')
    await page.waitForSelector('[data-view=films][aria-busy] .ar-rows')
    films.release()
    const thumb = page.locator('[data-film=sample] img')
    await page.waitForSelector('[data-film=sample] .cover-pending')
    const pendingCover = await thumb.boundingBox()
    cover.release()
    await thumb.evaluate(img => img.decode())
    assert.deepEqual(await thumb.boundingBox(), pendingCover)
    assert.ok(await page.locator('[data-film=sample]').evaluate(row => row.offsetHeight <= 76))
    assert.deepEqual(await box(), first)
    await page.selectOption('.of-tools select', 'hide')
    await page.click('[data-film=hidden] [data-op=edit]')
    await page.locator('.of-editor img').evaluate(img => img.decode())
    assert.equal(await page.locator('.of-editor img').getAttribute('src'), '/api/films/covers/' + film.cover)
    await page.setViewportSize({ width: 320, height: 640 })
    assert.ok(await page.isHidden('.oc-side'))
    await page.click('[data-menu-open]')
    await page.waitForSelector('.oc-side [aria-current=page][data-page=films]')
    await page.keyboard.press('Escape')
    await page.waitForSelector('#login[open] .oc-pane:not([inert])')
    assert.ok(await page.locator('.oc-body').evaluate(el => el.scrollWidth <= el.clientWidth))
    await page.click('#login .dismiss')

    await page.setViewportSize({ width: 390, height: 844 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    summary.account = { ...owner, member: true, created: 1700000000, devices: 1, email: 'test@example.test' }
    summary.spectator = true
    roomRequests.length = 0
    page.on('request', req => {
      if (new URL(req.url()).pathname === '/api/hub/navigation') roomRequests.push('/api/hub/navigation')
    })
    await page.goto(origin + '/rooms#lobby')
    await page.waitForSelector('.room-loading .ar-skeleton')
    await page.click('#join-room')
    await page.click('#join-dialog .dismiss')
    rooms.release()
    await page.waitForSelector('#room-list a')
    await page.waitForSelector('#account:visible')
    assert.deepEqual(roomRequests, ['/api/rooms/index?navigation=1'])
    navigation.release()
    assert.equal(await restore(page, '#hall-mine'), 'hidden')
    await page.waitForSelector('#room-list a')
    assert.deepEqual(roomRequests, Array(2).fill('/api/rooms/index?navigation=1'))
    assert.equal(await page.evaluate(() => document.body.inert), false)
    const waiting = hold()
    delayed.push(waiting)
    await page.route('**/api/rooms', async route => { await waiting.wait; await route.fallback() })
    await page.click('#account')
    await page.waitForSelector('#my-rooms .ar-rows')
    assert.equal(await page.locator('#my-rooms .ar-rows').evaluate(n => getComputedStyle(n).animationName), 'none')
    const member = await box()
    waiting.release()
    await page.waitForSelector('#my-rooms a')
    assert.deepEqual(await box(), member)
    assert.equal(await page.locator('#my-rooms a').count(), 3)
    assert.deepEqual(errors, [])
  } finally {
    for (const gate of delayed) gate.release()
    await page.close()
  }
}

// Run inside the hub suite's disposable owner session, with a fresh tab per game.
module.exports.games = async function checkGames(context, origin) {
  const summary = await (await context.request.get(origin + '/api/hub/summary')).json()
  const games = summary.catalog.filter(g => g.route && g.status === 'live')
  assert.ok(games.length)
  for (const { id } of games) {
    const page = await context.newPage()
    const gate = hold(), records = hold()
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    page.setDefaultTimeout(10000)
    try {
      // Some games run entirely on the client, before any status API.
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      const initial = id === 'strike' ? /\/games\/strike\/game\.js/ : /\/api\/.*\bstatus\b/
      await page.route(initial, async route => { await gate.wait; await route.continue() })
      await page.route(/\/api\/.*\/calls\?/, async route => { await records.wait; await route.continue() })
      const entered = page.waitForRequest(initial)
      await page.goto(origin + '/games/' + id, { waitUntil: 'commit' })
      await entered
      const stage = page.locator('#game-loading')
      await stage.waitFor({ state: 'visible' })
      await page.waitForFunction(() => getComputedStyle(document.querySelector('#game-loading'), '::after').animationName !== 'none')
      const spinner = () => stage.evaluate(n => getComputedStyle(n, '::after').animationName)
      assert.equal(await spinner(), 'game-rotate', id)
      await page.emulateMedia({ reducedMotion: 'reduce' })
      assert.equal(await spinner(), 'none', id)
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      for (const [width, height] of [[1280, 800], [390, 844]]) {
        await page.setViewportSize({ width, height })
        const rect = await stage.boundingBox()
        assert.ok(rect && rect.height <= 48 && rect.x >= 0 && rect.x + rect.width <= width &&
          rect.y >= 0 && rect.y + rect.height <= height, id + ' ' + JSON.stringify(rect))
      }
      await page.setViewportSize({ width: 1280, height: 800 })
      gate.release()
      // A slow AI usage log must not block the first board.
      await stage.waitFor({ state: 'detached' })
      records.release()
      await page.waitForLoadState('domcontentloaded')
      assert.deepEqual(errors, [], id)
    } finally {
      gate.release()
      records.release()
      await page.close()
    }
  }
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  try {
    await page.route('**/api/games/junqi/map', route => route.fulfill({ status: 503, json: {} }), { times: 1 })
    await page.goto(origin + '/games/junqi')
    await page.click('#game-loading.failed a')
    await page.waitForSelector('#game-loading', { state: 'detached' })
    await page.waitForSelector('#playback')
    await page.goto(origin + '/games/tank')
    await page.waitForSelector('#game-loading', { state: 'detached' })
    await page.click('#btn-new')
    const post = hold()
    try {
      await page.route('**/api/games/tank/control', async route => {
        await post.wait
        await route.fulfill({ status: 409, json: { error: '测试错误' } })
      })
      await page.click('#btn-start-match')
      await page.waitForSelector('#btn-start-match[aria-busy=true]:disabled')
      post.release()
      await page.waitForSelector('#btn-start-match:enabled:not([aria-busy])')
      assert.equal(await page.textContent('#setup-error'), '测试错误')
    } finally { post.release() }
  } finally { await page.close() }
  console.log(games.length + ' game loading states, recovery and busy actions passed')
}

module.exports.replay = async function checkReplay(browser, url) {
  const page = await browser.newPage({ reducedMotion: 'reduce' })
  const frame = hold()
  page.setDefaultTimeout(8000)
  try {
    await page.route(/\/api\/games\/tetris\/frame\?.*turn=1\b/, async route => {
      await frame.wait
      await route.continue()
    })
    await page.goto(url + '&paused=1')
    await page.waitForSelector('.seat-card')
    const before = await page.textContent('#turn-label')
    await page.click('#btn-step')
    await page.waitForSelector('#game-buffering')
    assert.equal(await page.textContent('#turn-label'), before)
    assert.equal(await page.locator('#game-loading').count(), 0)
    frame.release()
    await page.waitForSelector('#game-buffering', { state: 'detached' })
    await page.waitForFunction(() => document.querySelector('#turn-label').textContent.startsWith('回合 1 /'))
  } finally {
    frame.release()
    await page.close()
  }
}
