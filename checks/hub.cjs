const { chromium } = require('playwright'),
  assert = require('node:assert/strict'),
  fs = require('fs'),
  os = require('os'),
  path = require('path'),
  cp = require('child_process')

async function waitForServer(url, timeoutMs = 8000) {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    try {
      const res = await fetch(url)
      if (res.ok) return
    } catch {}
    await new Promise((r) => setTimeout(r, 150))
  }
  throw new Error(`Server did not start at ${url}`)
}

// New matches start running. Pause and let the actual turn settle before
// stepping, even if rendering the previous replay kept the browser busy.
async function stepTurns(page, game) {
  const api = new URL('/api/games/' + game, page.url())
  const paused = await page.request.post(api.href + '/control', {
    headers: { Origin: api.origin }, data: { action: 'pause' },
  })
  assert(paused.ok())
  let previousTurn = -1
  for (let i = 0; i <= 3; i++) {
    // Poll the owner API directly. A promise returned from a browser-side
    // wait predicate can resolve to false while the previous turn is still busy.
    const deadline = Date.now() + 15000
    let match
    while (!match && Date.now() < deadline) {
      const response = await page.request.get(api.href + '/status')
      assert.ok(response.ok())
      const status = await response.json()
      if (!status.busy && !status.running)
        match = status.matches.find(m => m.id === status.id && m.latest > previousTurn)
      if (!match) await page.waitForTimeout(150)
    }
    assert.ok(match, game + ' did not settle after turn ' + previousTurn)
    previousTurn = match.latest
    if (i === 3 || match.result) break
    const done = page.waitForResponse(r => r.url() === api.href + '/control')
    await page.click('#btn-step')
    const response = await done
    if (!response.ok()) assert.fail(game + ' step ' + i + ': HTTP ' + response.status() + ' ' + (await response.text()).slice(0, 140))
  }
  await page.waitForFunction(() => /回合 [1-9]/.test(document.querySelector('#turn-label').textContent))
}

async function checkGalleryAlignment(page) {
  const edges = await page.evaluate(() => {
    const box = id => document.getElementById(id).getBoundingClientRect()
    return ['recent', 'episodes'].map(id => {
      const { top, bottom } = box(id)
      return [top, bottom, box(id + '-pages').bottom].map(Math.round)
    })
  })
  assert.deepEqual(edges[0], edges[1], 'replays and highlights must align from heading to pager')
}

// Use the shared navigation on /history, where the board is loaded on demand.
// The public API may omit empty breakdowns and private model keys.
async function checkLeaderboard(browser, origin) {
  const page = await browser.newPage({ viewport: { width: 1150, height: 720 } })
  page.setDefaultTimeout(7000)
  const leaderboard = [
    { label: 'gpt-6-luna', wins: 3, matches: 6, tokens: 3000, games_breakdown: { tank: 3 },
      matches_breakdown: { tank: 4, mafia: 2 }, tokens_breakdown: { tank: 2400, mafia: 600 } },
    { label: 'gemini-3.5-flash-lite', wins: 2, matches: 2, tokens: 4200, games_breakdown: { mafia: 1, tank: 1 },
      matches_breakdown: { mafia: 1, tank: 1 }, tokens_breakdown: { mafia: 3200, tank: 1000 } },
  ]
  try {
    let requests = 0
    await page.route('**/api/hub/leaderboard', async route => {
      requests++
      const response = await route.fetch()
      return route.fulfill({ json: { ...await response.json(), leaderboard } })
    })
    await page.goto(origin + '/history')
    await page.click('#btn-leaderboard')
    await page.waitForSelector('.lb-row')
    const gameIds = await page.locator('[data-lb-tab]:not([data-lb-tab="all"])').evaluateAll(
      tabs => tabs.map(tab => tab.querySelector('svg > *') && tab.dataset.lbTab))
    const filters = await page.locator('[data-filter]:not([data-filter=""])').evaluateAll(
      links => links.map(a => a.dataset.filter))
    assert.deepEqual(gameIds.sort(), filters.sort())
    const names = page.locator('.lb-row .lb-name bdi')
    assert.equal(await page.getAttribute('th.lb-rate', 'aria-sort'), 'descending')
    assert.equal(await names.first().textContent(), leaderboard[1].label)
    const ranks = page.locator('td.lb-rank')
    assert.deepEqual(await ranks.allTextContents(), ['1', '2'])
    assert.equal(await ranks.first().getAttribute('data-rank'), '1')
    await page.fill('#lb-search', 'GPT 6')
    assert.equal(await ranks.textContent(), '2')
    await page.fill('#lb-search', '')
    await page.click('[data-sort="rate"]')
    assert.equal(await names.first().textContent(), leaderboard[0].label)
    await page.click('[data-sort="wins"]')
    assert.equal(await names.first().textContent(), leaderboard[0].label)
    await page.click('[data-sort="rank"]')
    assert.equal(await names.first().textContent(), leaderboard[1].label)
    assert.equal(await page.getAttribute('th.lb-rate', 'aria-sort'), 'descending')
    await page.click('td.lb-top [data-game="tank"]')
    assert.equal(await page.getAttribute('th.lb-rate', 'aria-sort'), 'descending')
    assert.deepEqual(await names.allTextContents(), [leaderboard[1].label, leaderboard[0].label])
    assert.equal(await page.locator('td.lb-tokens').last().textContent(), '2.4K')
    await page.click('[data-lb-tab="all"]')
    await page.fill('#lb-search', 'GPT 6')
    assert.equal(await names.count(), 1)
    await page.click('.lb-row .lb-wins')
    assert.equal(await page.locator('.lb-detail [data-game]').count(), 2)
    await page.setViewportSize({ width: 360, height: 780 })
    await page.waitForFunction(() => document.querySelector('.lb-detail td').colSpan === 6)
    assert.ok(await page.locator('.lb-row').evaluate(row =>
      row.lastElementChild.getBoundingClientRect().right >= row.getBoundingClientRect().right - 1))
    await page.click('.lb-detail [data-game="mafia"]')
    assert.equal(await page.textContent('td.lb-wins'), '0')
    await page.keyboard.press('Enter')
    assert.equal(await page.getAttribute('.lb-detail a', 'href'), '/history?q=gpt-6-luna&game=mafia')
    await page.fill('#lb-search', '')
    await page.click('[data-lb-tab="junqi"]')
    await page.waitForSelector('.lb-empty')
    let valueRequests = 0
    await page.route('**/api/hub/model-value', route => {
      if (++valueRequests === 1) return route.fulfill({ status: 503 })
      const rows = ['openai|gpt-6-luna', 'openai|gpt-6.1-terra'].map((model, i) => ({
        game: 'junqi', model, matches: 3, calls: 100, timed: 90, seconds: 45 + 90 * i, ok: 97 + i, metered: 100, meteredOk: 97 + i,
        input: 30000, output: 10000, cached: 0, reasoning: 0,
      }))
      return route.fulfill({ json: { asOf: 1798392000, rows } })
    })
    await page.click('.lb-mode [data-mode="value"]')
    await page.click('#lb-panel .lb-retry')
    await page.waitForSelector('.lv-ranked')
    assert.equal(await page.locator('.lv-ranked bdi').textContent(), 'gpt-6.1-terra')
    await page.selectOption('.lv-info select', '95')
    assert.equal(await page.locator('.lv-ranked bdi').first().textContent(), 'gpt-6-luna')
    assert.ok(await page.locator('#lb-panel').evaluate(el => el.scrollWidth <= el.clientWidth))
    await page.click('[data-order="latency"]')
    assert.deepEqual(await page.locator('td.lv-latency').allTextContents(), ['500 ms', '1.50 s'])
    await page.click('[data-order="latency"]')
    assert.deepEqual(await page.locator('td.lv-latency').allTextContents(), ['1.50 s', '500 ms'])
    await page.fill('#lb-search', 'terra')
    assert.equal(await page.locator('.lv-row').count(), 1)
    await page.fill('#lb-search', '')
    await page.click('[data-lb-tab="mafia"]')
    await page.waitForSelector('.lb-empty')
    await page.click('.lb-mode [data-mode="wins"]')
    await page.waitForSelector('.lb-row')
    assert.equal(valueRequests, 2)
    await page.keyboard.press('Escape')
    assert.equal(await page.isVisible('#lb-modal'), false)
    assert.equal(requests, 1)
  } finally {
    await page.close()
  }
}

async function checkLobbyPreview(browser, origin) {
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  const summary = await (await page.request.get(origin + '/api/hub/summary')).json()
  // Participants still hydrate their personal history via a separate request.
  await page.context().addCookies([{ name: 'arena_' + new URL(origin).port + '_room_test', value: '1', url: origin }])
  const match = { game: 'tank', created: 1700000000, turns: 12, players: ['local', 'local'] }
  summary.recent = [
    { ...match, id: -42, game: 'junqi', players: ['private-player', 'local'] },
    ...Array.from({length: 7}, (_, i) => ({ ...match, id: 8 - i })),
    { ...match, id: 1, game: 'starorbit' },
  ]
  summary.leaderboard = [
    { wins: 9, label: 'overall', model_key: 'private-key',
      games_breakdown: { mafia: 7, tank: 2 }, matches_breakdown: { mafia: 9, tank: 4, junqi: 1 } },
    { wins: 2, label: 'tank-first', games_breakdown: { tank: 2 }, matches_breakdown: { tank: 3 } },
    { wins: 1, label: 'test-leader', games_breakdown: { tetris: 1 }, matches_breakdown: { tetris: 3 } },
  ]
  summary.live.tetris.matches = 7
  let release
  const pending = new Promise(resolve => { release = resolve })
  let requests = 0
  await page.route('**/api/hub/summary', async route => {
    if (++requests > 1) await pending
    await route.fulfill({ json: summary })
  })
  try {
    await page.goto(origin)
    await page.waitForSelector('#btn-hero-lb:enabled')
    const cache = await page.evaluate(() => localStorage.getItem('arena.hub.public.v1'))
    assert.doesNotMatch(cache, /private-player|private-key|"account"|"profiles"|"running"/)
    assert.ok(JSON.parse(cache).recent.every(m => m.id > 0))
    assert.equal(JSON.parse(cache).recent.length, 8)
    assert.deepEqual(JSON.parse(cache).leaders, { mafia: 'overall', tank: 'tank-first', tetris: 'test-leader' })
    assert.equal(await page.textContent('#game-grid [data-game=tank] .game-leader bdi'), 'tank-first')
    assert.equal(await page.locator('#game-grid [data-game=junqi] .game-leader').count(), 0)
    summary.recent.shift()
    summary.live.tetris.matches = 9
    summary.leaderboard = []
    await page.reload({waitUntil: 'domcontentloaded'})
    await page.waitForSelector('#recent .match')
    assert.equal(await page.textContent('#tele-matches'), '7 场')
    assert.equal(await page.textContent('#tele-leader'), 'test-leader')
    assert.equal(await page.locator('#recent .match').count(), 5)
    assert.ok(await page.isDisabled('#btn-hero-lb'))
    assert.equal(await page.locator('#episodes a').count(), 2)
    await checkGalleryAlignment(page)
    const games = () => page.locator('#game-grid a:visible').evaluateAll(links => links.map(a => a.dataset.game).sort())
    const search = page.locator('#game-search')
    const category = key => page.locator(`#game-categories [value="${key}"]`)
    const directory = await page.locator('#all-games').boundingBox()
    const recent = await page.locator('#recent-title').boundingBox()
    assert.ok(directory.width <= page.viewportSize().width / 2 && directory.x + directory.width <= recent.x)
    // The server preview already supports filtering, even while summary is pending.
    await category('rooms').click()
    assert.deepEqual(await games(), [...summary.roomGames].sort())
    await search.fill('军棋')
    await search.press('ArrowRight')
    assert.equal(await page.getAttribute('.dock-card.active', 'data-game'), 'tetris')
    assert.deepEqual(await games(), ['junqi'])
    await page.click('#episodes-pages button:last-child')
    const film = await page.getAttribute('#episodes a', 'href')
    assert.equal(film, '/watch/' + summary.films[2].id)
    await page.selectOption('#game-filter', 'tank')
    await page.click('#recent-pages button:last-child')
    await checkGalleryAlignment(page)
    await page.click('.dock-card[data-game="tank"]')
    assert.equal(await page.textContent('#tele-players'), '2/4 AI')
    assert.equal(await page.textContent('#tele-mode'), '仅 AI 对战')
    assert.equal(await page.textContent('#tele-leader'), 'tank-first')
    release()
    await page.waitForSelector('#btn-hero-lb:enabled')
    assert.equal(await category('rooms').getAttribute('aria-pressed'), 'true')
    assert.equal(await search.inputValue(), '军棋')
    assert.deepEqual(await games(), ['junqi'])
    await search.fill('tank')
    assert.deepEqual(await games(), [])
    await page.click('#game-empty button')
    assert.equal(await search.inputValue(), '')
    assert.equal((await games()).length, summary.catalog.length)
    await category('action').click()
    await search.fill('  TaNk Arena ')
    assert.deepEqual(await games(), ['tank'])
    assert.equal(await page.getAttribute('#game-grid a:visible', 'href'), '/games/tank')
    await search.fill('')
    await category('deduction').click()
    assert.ok((await games()).includes('mafia'))
    await category('strategy').click()
    assert.ok((await games()).includes('starorbit'))
    await category('casual').click()
    assert.ok((await games()).includes('tetris'))
    await category('').click()
    assert.equal(await page.inputValue('#game-filter'), 'tank')
    assert.equal(await page.locator('#game-filter option[value=tank]').count(), 1)
    assert.equal(await page.locator('#recent .match').count(), 2)
    assert.equal(await page.textContent('#recent-pages span'), '2 / 2')
    assert.ok(await page.isDisabled('#recent-pages button:last-child'))
    assert.equal(await page.getAttribute('#episodes a', 'href'), film)
    await page.click('#recent-pages button:first-child')
    assert.equal(await page.locator('#recent .match').count(), 5)
    assert.ok(await page.isHidden('#tele-leader-wrap'))
    assert.equal(await page.locator('#game-grid .game-leader').count(), 0)
    assert.equal(await page.getAttribute('.dock-card.active', 'data-game'), 'tank')
    await page.click('.dock-card[data-game="mafia"]')
    assert.equal(await page.textContent('#tele-mode'), '支持真人参与')
    assert.equal(await page.getAttribute('#game-grid [data-game=bubble] .game-players', 'title'), '2 / 4 AI · 支持单机试玩')
    await page.click('.dock-card[data-game="tetris"]')
    assert.equal(await page.textContent('#tele-matches'), '9 场')
    await page.selectOption('#game-filter', 'starorbit')
    assert.equal(await page.locator('#recent .match').count(), 1)
    assert.match(await page.getAttribute('#recent .match', 'href'), /games\/starorbit\?match=1&replay/)
    assert.ok(await page.isHidden('#recent-pages button'))
    await checkGalleryAlignment(page)
    await page.selectOption('#game-filter', '')
    assert.equal(await page.textContent('#recent-pages span'), '1 / 2')
    assert.equal(await page.getAttribute('#episodes a', 'href'), film)
    assert.equal(await page.getAttribute('.dock-card.active', 'data-game'), 'tetris')
    assert.equal(requests, 2)
  } finally {
    release()
    await page.close()
  }
}

async function checkDuel(page) {
  // Exercise the same modules the stage uses, without advancing another game.
  const duel = await page.evaluate(async () => {
    const { duelCast, prepareDuel, drawDuelist } = await import('/games/tetris/duel.js')
    const { perform, dialogue, say } = await import('/shared/actors/performance.js')
    const { layoutBoards } = await import('/games/tetris/stage.js')
    const player = { board: [[0]], alive: true }
    const state = { seats: ['A', 'B'], turn: 1, players: {
      A: { ...player, taunt: '接招！' }, B: { ...player, taunt: '你认真的？' },
    } }
    const frame = { state, events: [
      { type: 'clear', seat: 'A', lines: 3, garbage: 2, target: 'B' },
      { type: 'garbage_in', seat: 'B', count: 2 },
    ] }
    const models = { A: 'openai|gpt-6.1-terra', B: 'proxy|tencent_tokenhub:hy4-flash' }
    const options = { id: 9, animation: { start: 0, dur: 1000, seats: {} }, replay: true }
    const pair = duelCast(frame, models, {}, [], options)
    const same = duelCast(frame, models, {}, pair, { id: 9 })
    const seek = duelCast(frame, models, {}, [], { id: 9 })
    const act = t => perform(pair[1].cue, t, 0, 1, 1, 1)
    const ctx = document.createElement('canvas').getContext('2d')
    const boards = layoutBoards(300, 402, 2, true)
    const visible = () => pair.every((a, i) => drawDuelist(ctx, a, boards[i].portrait))
    prepareDuel(pair, 500, 160, null, () => {})
    const before = pair[0].text
    for (let i = 0; i < 100 && !visible(); i++) {
      await new Promise(resolve => setTimeout(resolve, 30))
      prepareDuel(pair, 900, 160, null, () => {})
    }
    prepareDuel(pair, 900, 160, null, () => {})
    const rendered = visible()
    const fallback = pair.some(a => a.fallback)
    duelCast({ state: { seats: ['A','B','C','D'] } }, {}, {}, [], {})
    return {
      names: pair.map(a => a.name), effects: pair.map(a => a.cue.effect), tones: pair.map(a => a.cue.line.tone),
      before, spoken: pair[0].text, once: same[0] === pair[0], seek: seek[0].cue.start,
      impact: act(780).eye[3] === 0 && act(960).eye[3] > .95,
      mouth: act(887).lip[0] > 0 && act(3200).lip[0] === 0 && say(dialogue('哈，哈'), .24)[0] === 0,
      stacked: boards[0].portrait.compact,
      rendered, supported: !document.createElement('canvas').getContext('webgl2') || !fallback,
    }
  })
  assert.deepEqual(duel, {
    names: ['openai', 'hunyuan'], effects: ['attack', 'hit'], tones: ['challenge', 'question'],
    before: '', spoken: '接招！', once: true, seek: null, impact: true, mouth: true,
    stacked: true, rendered: true, supported: true,
  })
}

;(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arena-hub-'))
  // Link only the released media. All test views, likes and comments stay in the sandbox.
  const media = path.join(tmp, 'preview')
  fs.mkdirSync(media)
  const source = process.env.ORBIT_HIGHLIGHTS_DIR || 'runs/highlights/preview'
  for (const film of JSON.parse(fs.readFileSync('public/highlights/catalog.json', 'utf8'))) {
    if (film.hidden) continue
    for (const file of [film.cover, film.src]) {
      assert.match(file, /^[a-f0-9]{20}\.(webp|mp4)$/)
      fs.symlinkSync(path.resolve(source, file), path.join(media, file))
    }
    const thumbnail = film.cover.replace(/\.webp$/, '.thumb.webp')
    if (fs.existsSync(path.resolve(source, thumbnail))) {
      fs.symlinkSync(path.resolve(source, thumbnail), path.join(media, thumbnail))
    }
  }
  const proc = cp.spawn(process.env.PYTHON || 'python3', ['server.py'], {
    env: {
      ...process.env,
      ORBIT_OWNER_FILE: path.join(tmp, 'owner.key'),
      ORBIT_DB: path.join(tmp, 'orbit.db'),
      ORBIT_HIGHLIGHTS_DIR: media,
      ORBIT_PROFILES: path.join(tmp, 'private', 'profiles.json'),
      ORBIT_PORT: '8776',
    },
  })
  const b = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    await waitForServer('http://127.0.0.1:8776/api/hub/summary')
    const context = await b.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()
    const origin = 'http://127.0.0.1:8776'
    await page.goto(origin)
    await require('./owner.cjs')(page, path.join(tmp, 'owner.key'))
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('dialog', dialog => { errors.push('Unexpected browser dialog'); dialog.dismiss() })
    page.setDefaultTimeout(6000)

    // The live four-seat stage and the module probe must not replace each
    // other's WebGL atlas on alternating animation frames.
    await checkDuel(page)
    if (process.argv.includes('--duel')) {
      await page.goto('http://127.0.0.1:8776/games/tetris/')
      await page.waitForSelector('.lane')
      for (const [width, height] of [[1440, 900], [390, 844], [320, 568]]) {
        await page.setViewportSize({ width, height })
        await page.waitForFunction(() => {
          const faces = [...document.querySelectorAll('.lane .seat-face')]
          const field = document.querySelector('#tetris-canvas').getBoundingClientRect()
          return faces.length === 4 && faces.every(face => {
            const r = face.getBoundingClientRect()
            const lane = face.closest('.lane')
            const score = lane.querySelector('strong').getBoundingClientRect()
            return r.top >= field.top && r.left >= field.left && r.width > 18 && r.right < score.left &&
              lane.querySelector('.stats').getBoundingClientRect().bottom <= field.bottom + 1 &&
              face.getContext('2d').getImageData(90, 90, 1, 1).data[3] > 0
          })
        })
      }
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.click('#btn-new')
      await page.selectOption('#nm-count', '2')
      await page.fill('#nm-seed', '971588')
      await page.click('#btn-start-match')
      await page.waitForFunction(() => document.querySelectorAll('.lane').length === 2)
      await page.waitForFunction(() => /^回合 [1-9]/.test(document.querySelector('#turn-label').textContent))
      for (const [width, height] of [[1440, 900], [375, 667]]) {
        await page.setViewportSize({ width, height })
        await page.waitForFunction(async () => {
          const { layoutBoards } = await import('/games/tetris/stage.js')
          const canvas = document.querySelector('#tetris-canvas')
          const field = canvas.getBoundingClientRect()
          const boards = layoutBoards(canvas.clientWidth, canvas.clientHeight, 2, true)
          const center = rect => rect.left + rect.width / 2 - field.left
          const lanes = document.querySelectorAll('.lane.has-portrait')
          return lanes.length === 2 && boards.every(({ bx, by, bw, portrait }, i) => {
            const score = lanes[i].querySelector('strong').getBoundingClientRect()
            const label = lanes[i].querySelector('.lane-identity').getBoundingClientRect()
            return Math.abs(center(score) - bx - bw / 2) < 1 && score.bottom <= field.top + by &&
              Math.abs(center(label) - portrait.cx) < 1 && label.top >= field.top + portrait.top + portrait.h - 1 &&
              label.bottom <= field.bottom && (!portrait.compact || label.bottom <= score.top)
          })
        })
      }
      assert.deepEqual(errors, [])
      console.log('DUEL E2E PASS')
      return
    }

    // 1. Hub landing page
    await checkLobbyPreview(b, origin)
    await checkLeaderboard(b, origin)
    await require('./loading.cjs')(b, origin)
    await require('./loading.cjs').games(context, origin)
    await page.goto('http://127.0.0.1:8776/')
    await page.waitForSelector('#btn-hero-lb:enabled')
    assert.deepEqual(await page.locator('.dock-card').allTextContents(),
      ['俄罗斯方块', '坦克大战', '狼人杀', '四国军棋'])
    assert.equal(await page.textContent('#hero-title'), '俄罗斯方块')
    const catalog = (await (await page.request.get(origin + '/api/hub/summary')).json()).catalog
    const cards = page.locator('#all-games a')
    assert.equal(await cards.count(), catalog.length)
    for (const { id, route, status } of catalog) {
      const card = page.locator('#all-games [data-game="' + id + '"]')
      assert.equal(await card.getAttribute('href'), status === 'live' ? route : null)
      await card.locator('img').evaluate(img => img.decode())
    }
    // Both the backward wrap and a click must stay within the curated games.
    await page.keyboard.press('ArrowLeft')
    assert.equal(await page.textContent('#hero-title'), '四国军棋')
    // Switch via dock click
    await page.click('.dock-card[data-game="tetris"]')
    await page.waitForTimeout(250)
    assert.equal(await page.textContent('#hero-title'), '俄罗斯方块')

    // Switch via keyboard arrow
    await page.keyboard.press('ArrowRight')
    await page.waitForTimeout(250)
    assert.equal(await page.textContent('#hero-title'), '坦克大战')

    // Check the pixels, not just the selected tab. Two samples must differ
    // after the handoff, while reduced motion must settle to a single frame.
    const preview = () => page.evaluate(() => {
      const sample = document.createElement('canvas')
      sample.width = 120
      sample.height = 64
      const ctx = sample.getContext('2d')
      ctx.drawImage(document.getElementById('hero-canvas'), 0, 0, 120, 64)
      const pixels = ctx.getImageData(0, 0, 120, 64).data
      return Array.from(pixels.filter((_, i) => i % 4 === 1))
    })
    let previous
    for (const name of ['mafia', 'junqi', 'tetris', 'tank']) {
      await page.keyboard.press('ArrowRight')
      assert.equal(await page.getAttribute('.dock-card.active', 'data-game'), name)
      assert.ok(await page.isEnabled('#btn-launch'))
      await page.waitForTimeout(750)
      const sample = await preview()
      assert.ok(Math.max(...sample) > 40, name + ' missing scene')
      if (previous) assert.ok(sample.filter((v,i) => Math.abs(v - previous[i]) > 10).length > 120, name)
      await page.waitForTimeout(300)
      assert.notDeepEqual(await preview(), sample, name + ' frozen')
      previous = sample
    }
    const fight = await page.context().newPage()
    fight.on('pageerror', (e) => errors.push(e.message))
    await fight.goto('http://127.0.0.1:8776/games/strike')
    await fight.waitForSelector('#start:enabled')
    assert.equal(await fight.textContent('h1'), '巅峰格斗')
    await fight.close()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await page.waitForTimeout(160)
    const still = await preview()
    await page.waitForTimeout(200)
    assert.deepEqual(await preview(), still)
    assert.equal(await page.textContent('#hero-title'), '俄罗斯方块')
    await page.emulateMedia({ reducedMotion: 'no-preference' })

    // Open Leaderboard modal
    await page.click('#btn-leaderboard')
    await page.waitForSelector('#lb-modal:not([hidden])')
    await page.click('#lb-modal [data-lb="close"]')
    await page.waitForSelector('#lb-modal', { state: 'hidden' })

    // Settings live inside the owner center. Keep the full catalog searchable
    // but don't mount hundreds of selects for rows outside the current page.
    assert.equal(await page.locator('.hub-nav #btn-providers, .hub-nav #btn-audit').count(), 0)
    await page.click('#account')
    await page.click('.oc-side [data-page=models]')
    await page.waitForSelector('#login[open] .pm-embedded')
    // A catalog row without a saved option must use the same budget for display, test and save.
    const payloads = []
    const stored = await (await page.request.get(origin + '/api/status')).json()
    // The game's enabled order can differ from the owner provider tabs.
    const work = 'workbuddy_4080:deepseek-v4.1-flash'
    const ark = 'volcengine_ark:deepseek-v4-1-flash-261214'
    Object.assign(stored.profiles.flyingrtx, {
      models: [work, ark, 'openai_official:gpt-6-luna'], options: { [work]: {}, [ark]: {} },
    })
    const updated = () => ({
      profiles: stored.profiles,
      models: Object.fromEntries(['openai', 'flyingrtx', 'openrouter'].flatMap(provider =>
        stored.profiles[provider].models.map(id => [provider + '|' + id, id]))),
    })
    const saved = () => page.waitForFunction(() => document.querySelector('.pm-message')?.textContent === '已保存')
    let routerTest, failSave = false, voice = { enabled: false, games: ['tetris', 'tank'] }
    await page.route('**/api/providers', async (route) => {
      const body = route.request().postDataJSON()
      if (body.action === 'characters') return route.continue()
      if (body.platform === 'qwen-tts') {
        if (body.action === 'save') voice = { enabled: body.enabled, games: body.games }
        return route.fulfill({ json: { ...voice, model: 'demo', node: 'mock' } })
      }
      if (body.action === 'set-priority') {
        payloads.push(body)
        if (failSave) {
          failSave = false
          return route.fulfill({ status:400, json:{error:'写入失败'} })
        }
        const {profiles, models} = updated()
        const next = body.ordered.values()
        const ordered = Object.keys(models).map(k => body.before.includes(k) ? next.next().value : k)
        return route.fulfill({ json: {profiles, models:Object.fromEntries(ordered.map(k => [k, models[k]]))} })
      }
      if (body.action === 'test' && body.model === work) {
        payloads.push(body)
        return route.fulfill({ status:400, json:{error:'HTTP 429'} })
      }
      if (body.action === 'set-enabled') {
        payloads.push(body)
        if (failSave) {
          failSave = false
          return route.fulfill({ status:400, json:{error:'写入失败'} })
        }
        const profile = stored.profiles[body.platform]
        profile.models = profile.models.filter(id => id !== body.model)
        if (body.enabled) profile.models.push(body.model)
        return route.fulfill({ json: updated() })
      }
      if (body.action === 'save') {
        if (failSave) {
          failSave = false
          return route.fulfill({ status: 400, json: { error: '写入失败' } })
        }
        payloads.push(body)
        const { models, options, routing } = body
        Object.assign(stored.profiles[body.platform], { models, options, routing, hint: '••••test' })
        return route.fulfill({ json: updated() })
      }
      if (body.platform === 'openrouter') {
        if (body.action === 'endpoints') {
          assert.equal(body.model, 'demo/model-21')
          return route.fulfill({ json: { endpoints: [
            { name: 'First', tag: 'first', input: 0.05, output: 0.25 },
            { name: 'Second', tag: 'second/fp8', quantization: 'fp8', uptime: 99, latency: 731 },
            { name: 'Third', tag: 'third' },
          ] } })
        }
        if (body.action === 'prices')
          return route.fulfill({ json: { prices: {} } })
        if (body.action === 'catalog')
          return route.fulfill({ json: { items: Array.from({ length: 426 }, (_, i) => 'demo/model-' + i) } })
        if (body.action === 'test') {
          routerTest = body
          return route.fulfill({ status: 429, json: { error: 'HTTP 429' } })
        }
      }
      payloads.push(body)
      await route.fulfill({ json: { ok: true } })
    })
    await page.click('[data-pm="vendor"][data-key="openai"]')
    assert.equal(await page.locator('[data-router-strategy], [data-router-limit]').count(), 0)
    assert.equal(await page.locator('[data-pm=save]').count(), 0)
    const mimo = 'workbuddy_4080:mimo-v2.6-pro'
    await page.fill('#sp-new', mimo + ' test-custom gpt-6-luna')
    await page.click('[data-pm=add]')
    await saved()
    assert(await page.isVisible('.pm-model-logo .mark-mimo path'))
    assert.equal(await page.inputValue(`[data-pm-budget="${mimo}"]`), '0')
    failSave = true
    await page.selectOption('[data-pm-budget="test-custom"]', '8192')
    await page.waitForSelector('[data-pm=retry]:visible')
    assert.match(await page.textContent('.pm-message'), /未保存.*写入失败/)
    await page.click('[data-pm=retry]')
    await saved()
    const persisted = payloads.at(-1)
    assert.equal(persisted.options[mimo].budget, 0)
    assert.equal(persisted.options['test-custom'].budget, 8192)
    await page.click(`[data-pm="test"][data-model="${mimo}"]`)
    await page.waitForFunction(() => document.querySelector('.pm-message')?.textContent.includes('连通正常'))
    assert.equal(payloads.at(-1).action, 'test')
    assert.equal(payloads.at(-1).options[mimo].budget, 0)
    const start = payloads.length
    await page.fill('#sp-filter', 'luna')
    await page.click('[data-pm=test-enabled]')
    await page.waitForFunction(() => document.querySelector('.pm-message')?.textContent.includes('已测 3/3 · 成功 3'))
    assert.deepEqual(payloads.slice(start).map(p => p.model).sort(), [mimo, 'test-custom', 'gpt-6-luna'].sort())
    assert.ok(payloads.slice(start).every(p => p.platform === 'openai' && p.options[p.model].budget === (p.model === 'test-custom' ? 8192 : 0)))
    await page.fill('#sp-filter', '')
    await page.click('.oc-head [data-page=cast]')
    await page.waitForSelector('.mc-grid [data-actor=mimo]')
    assert.equal(await page.locator('.mc-grid button > img').count(), 21)
    assert.equal(await page.locator('.mc-grid [data-actor=openai] .mc-provider').innerText(), 'OpenAI')
    assert.equal(await page.locator('.mc-grid [data-actor=openai] .mc-model').textContent(), 'gpt-6-luna')
    const deep = page.locator('.mc-grid [data-actor=deepseek]')
    await deep.click()
    assert.match(await deep.innerText(), /WorkBuddy 4080.*FlyingRTX/s)
    assert.equal(await deep.locator('.mc-model').textContent(), 'deepseek-v4.1-flash')
    assert.equal(await deep.locator('img[src="/logos/workbuddy.svg"]').count(), 1)
    await page.fill('.mc-tools input', '261214')
    assert.equal(await page.textContent('.mc-models code'), ark)
    assert.equal(await deep.locator('.mc-model').textContent(), 'deepseek-v4.1-flash')
    await page.fill('.mc-tools input', '')
    const workSwitch = page.locator(`[data-route="flyingrtx|${work}"]`)
    await workSwitch.click()
    await page.waitForSelector(`[data-route="flyingrtx|${work}"][aria-checked=false]:enabled`)
    assert.match(await deep.innerText(), /火山方舟.*FlyingRTX/s)
    assert.equal(await deep.locator('.mc-model').textContent(), 'deepseek-v4-1-flash-261214')
    assert.equal(await page.locator('.mc-grip').count(), 0)
    await page.click(`[data-test-model="flyingrtx|${work}"]`)
    await page.waitForSelector('.mc-rate .mc-failed')
    assert.match(await page.textContent('.mc-rate .mc-failed'), /429/)
    assert.deepEqual(payloads.at(-1), {action:'test', platform:'flyingrtx', model:work})
    assert.equal(await workSwitch.getAttribute('aria-checked'), 'false')
    // The list follows the enabled order returned by the server.
    await workSwitch.click()
    await page.waitForSelector(`[data-route="flyingrtx|${work}"][aria-checked=true]:enabled`)
    assert.equal(await page.locator('.mc-models code').first().textContent(), ark)
    assert.equal(await deep.locator('.mc-model').textContent(), 'deepseek-v4-1-flash-261214')
    assert.match(await page.textContent(`[data-model-price="flyingrtx|${ark}"]`), /输入 ¥[12]\.00 · 输出 ¥[48]\.00 \/ 1M Token/)
    await page.click(`[data-test-model="flyingrtx|${ark}"]`)
    await page.waitForSelector('.mc-rate output:not(.mc-failed):not(:empty)')
    assert.deepEqual(payloads.at(-1), {action:'test', platform:'flyingrtx', model:ark})
    const grip = id => page.locator(`[data-grip="flyingrtx|${id}"]`)
    failSave = true
    await grip(work).press('ArrowUp')
    await page.waitForSelector('.mc-route [role=alert]:not(:empty)')
    assert.equal(await page.locator('.mc-models code').first().textContent(), ark)
    await grip(work).dragTo(grip(ark))
    await page.waitForFunction(id => document.querySelector('.mc-route code')?.textContent === id, work)
    assert.deepEqual(payloads.at(-1), {action:'set-priority',
      before:['flyingrtx|' + ark, 'flyingrtx|' + work], ordered:['flyingrtx|' + work, 'flyingrtx|' + ark]})
    assert.match(await deep.innerText(), /WorkBuddy 4080/)
    await grip(work).press('ArrowDown')
    await page.waitForFunction(id => document.querySelector('.mc-route code')?.textContent === id, ark)
    assert.equal(await page.locator('.mc-grid [data-actor=solar] .mc-inactive').textContent(), '未配置')
    await page.fill('.mc-tools input', '小米')
    assert.equal(await page.locator('.mc-grid button').count(), 1)
    assert.equal(await page.textContent('.mc-models code'), mimo)
    assert.match(await page.textContent('.mc-sample'), /Mimo/)
    const toggle = page.locator('.mc-models [role=switch]')
    assert.equal(await toggle.getAttribute('aria-checked'), 'true')
    failSave = true
    await toggle.click()
    await page.waitForSelector('.mc-models [role=alert]:not(:empty)')
    assert.equal(await toggle.getAttribute('aria-checked'), 'true')
    assert.equal(await page.textContent('.mc-grid .mc-model'), mimo)
    await toggle.click()
    await page.waitForSelector('.mc-models [aria-checked=false]:enabled')
    assert.deepEqual(payloads.at(-1), {action:'set-enabled', platform:'openai', model:mimo, enabled:false})
    assert.match(await page.textContent('.mc-subhead'), /0 \/ 1/)
    assert.equal(await page.textContent('.mc-grid .mc-inactive'), '未启用')
    await page.fill('.mc-tools input', 'test-custom')
    assert.equal(await page.locator('.mc-sample').count(), 0)
    assert.equal(await page.textContent('.mc-models code'), 'test-custom')
    await page.fill('.mc-tools input', 'mimo')
    await page.click('.mc-models [data-page=models]')
    assert.equal(await page.inputValue('#sp-filter'), mimo)
    assert.equal(await page.locator('.pm-toggle.off').count(), 1)
    assert.equal(await page.inputValue(`[data-pm-budget="${mimo}"]`), '0')
    assert.equal(await page.getAttribute('.pm-vendor-btn.active', 'data-key'), 'openai')
    await page.click('[data-key=openrouter]')
    if (!await page.isVisible('[data-router-strategy]')) await page.click('.pm-connection summary')
    assert.equal(await page.inputValue('[data-router-strategy]'), 'price')
    await page.selectOption('[data-router-strategy]', 'latency')
    await page.click('[data-pm=catalog]')
    await page.waitForSelector('[data-pm=next]:enabled')
    assert.equal(await page.locator('#sp-tbody tr').count(), 20)
    await page.click('[data-pm=next]')
    await page.selectOption('[data-pm-budget="demo/model-21"]', '2048')
    await page.click('[data-pm=toggle][data-model="demo/model-21"]')
    await page.click('[data-router-limit="demo/model-21"]')
    await page.fill('.or-limits [name=prompt]', '0.05')
    await page.fill('.or-limits [name=completion]', '0.25')
    await page.click('.or-limits [type=submit]')
    await page.click('[data-router-provider="demo/model-21"]')
    await page.click('tr[data-tag=first] [data-pick=order]')
    await page.fill('.or-search input', 'FP8')
    assert.equal(await page.locator('.or-results tbody tr').count(), 1)
    await page.click('tr[data-tag="second/fp8"] [data-pick=order]')
    await page.click('.or-chip [data-up]')
    await page.fill('.or-search input', '')
    await page.click('tr[data-tag=third] [data-pick=ignore]')
    await page.uncheck('.or-providers [name=fallback]')
    await page.click('.or-providers [type=submit]')
    await page.click('[data-router-provider="demo/model-21"]')
    await page.click('.or-providers [name=inherit]')
    await page.click('.or-providers [name=cancel]')
    await page.selectOption('.pm-page', '22')
    assert.equal(await page.locator('#sp-tbody tr').count(), 6)
    await page.click('[data-pm=toggle][data-model="demo/model-425"]')
    await page.fill('#sp-filter', 'MODEL-21')
    assert.equal(await page.inputValue('[data-pm-budget="demo/model-21"]'), '2048')
    await page.fill('#sp-filter', '')
    await page.click('[data-pm=enabled]')
    assert.equal(await page.locator('#sp-tbody tr').count(), 2)
    const row = await page.locator('#sp-tbody tr').first().elementHandle()
    await page.click('[data-pm=test][data-model="demo/model-21"]')
    await page.waitForSelector('.pm-message.error')
    assert.equal(routerTest.routing, 'latency')
    assert.deepEqual(routerTest.options['demo/model-21'].provider,
      { order: ['second/fp8', 'first'], ignore: ['third'], allow_fallbacks: false })
    assert.deepEqual(routerTest.options['demo/model-21'].max_price, { prompt: 0.05, completion: 0.25 })
    assert.match(await page.textContent('.pm-message'), /429/)
    assert(await row.evaluate(el => el.isConnected))
    await page.click('.oc-side [data-page=users]')
    await page.click('.oc-side [data-page=models]')
    const routerSave = payloads.filter(b => b.platform === 'openrouter' && b.action === 'save').at(-1)
    assert.deepEqual(routerSave.models, ['demo/model-21', 'demo/model-425'])
    assert.equal(routerSave.options['demo/model-21'].budget, 2048)
    assert.equal(routerSave.routing, 'latency')
    assert.deepEqual(routerSave.options['demo/model-21'].provider, routerTest.options['demo/model-21'].provider)
    assert.deepEqual(routerSave.options['demo/model-425'].provider, {})
    assert.deepEqual(routerSave.options['demo/model-21'].max_price, routerTest.options['demo/model-21'].max_price)
    assert.deepEqual(routerSave.options['demo/model-425'].max_price, {})
    await page.click('[data-pm=vendor][data-key=qwen-tts]')
    assert.equal(await page.locator('.oc-voice [data-save]').count(), 0)
    await page.check('.oc-voice [name=enable]')
    await page.uncheck('.oc-voice [value=tank]')
    await page.waitForFunction(() => document.querySelector('.oc-voice [role=status]')?.textContent === '已保存')
    assert.deepEqual(voice, { enabled: true, games: ['tetris'] })
    await page.unroute('**/api/providers')
    await page.click('#login .dismiss')
    await page.waitForSelector('.pm-embedded', { state: 'detached' })

    // 2. Navigate to StarOrbit and verify back-to-hub link
    await page.goto('http://127.0.0.1:8776/games/starorbit')
    await page.waitForSelector('#hub-back')
    assert.equal(await page.getAttribute('#hub-back', 'href'), '/')

    // 3. Tetris Arena: create match, step 3 turns
    await page.goto('http://127.0.0.1:8776/games/tetris')
    await page.waitForSelector('#tetris-canvas')
    await page.click('#btn-new')
    await page.waitForSelector('#new-modal:not([hidden])')
    await page.click('#btn-start-match')
    await page.waitForSelector('#new-modal', { state: 'hidden' })
    await stepTurns(page, 'tetris')
    const teTurn = await page.textContent('#turn-label')
    assert.match(teTurn, /回合 [1-9]/)
    assert.equal(await page.locator('#rail-list .seat-card').count(), 4)
    assert.equal(await page.locator('#next-pieces .shape').count(), 3)

    // All four boards and the transport must fit after a resize, including
    // the transition from a docked decision panel to the mobile drawer.
    for (const [width, height, rows] of [[1280, 720, 1], [390, 844, 2], [320, 568, 2]]) {
      await page.setViewportSize({ width, height })
      await page.waitForFunction((rows) => {
        const field = document.querySelector('#field').getBoundingClientRect()
        const lanes = [...document.querySelectorAll('.lane')].map(el => el.getBoundingClientRect())
        return lanes.length === 4 && new Set(lanes.map(lane => lane.top)).size === rows &&
          lanes.every(lane => lane.width > 0 && lane.left >= field.left && lane.right <= field.right &&
            lane.top >= field.top && lane.bottom <= field.bottom)
      }, rows)
      for (const selector of ['#btn-new', '#btn-play', '#btn-speed']) {
        const box = await page.locator(selector).boundingBox()
        assert.ok(box && box.x >= 0 && box.x + box.width <= width, selector)
      }
    }
    await page.click('#btn-rail')
    await page.click('[data-act="history"][data-seat="A"]')
    await page.waitForSelector('#thought-modal .thought-log-item')
    await page.keyboard.press('Escape')
    await page.click('#btn-rail-close')
    await page.click('#btn-first')
    await page.waitForFunction(() => document.querySelector('#turn-label').textContent.startsWith('回合 0 /'))
    await page.click('#btn-live')
    await page.waitForFunction(() => document.querySelector('#btn-live').disabled)
    // The history dialog snapshots the browser's last poll, which may still
    // show the match as busy after stepTurns saw it settle on the server.
    await page.waitForSelector('#state-label:text-is("已暂停")')
    await page.setViewportSize({ width: 1440, height: 900 })

    await page.click('#btn-matches')
    await page.click('[data-filter="live"]')
    await page.fill('.mh-search input', '#2')
    assert.equal(await page.locator('.mh-match').count(), 1)
    await page.click('.mh-expand')
    await page.waitForSelector('.mh-detail:not([hidden])')
    await page.setViewportSize({ width: 320, height: 568 })
    assert.ok(await page.locator('.mh-list').evaluate(el => el.scrollWidth <= el.clientWidth))
    await page.click('[data-del="2"]')
    await page.waitForSelector('dialog.ar-decision [data-cancel]:focus')
    await page.keyboard.press('Enter')
    await page.waitForSelector('dialog.ar-decision', { state: 'detached' })
    await page.click('[data-del="2"]')
    await page.route('**/api/games/tetris/control', route =>
      route.fulfill({ status: 409, json: { error: '对局已变化' } }), { times: 1 })
    await page.click('dialog.ar-decision [data-accept]')
    await page.getByRole('alertdialog').filter({ hasText: '对局已变化' }).waitFor()
    assert.equal(await page.locator('dialog.ar-decision button:visible').count(), 1)
    await page.click('dialog.ar-decision [data-accept]')
    await page.click('[data-replay="2"]')
    await page.waitForURL('**/games/tetris?match=2&replay')
    await page.waitForSelector('#matches-modal', { state: 'hidden' })
    await page.waitForFunction(() => document.querySelector('#turn-label').textContent.startsWith('回合 0 /'))
    await page.setViewportSize({ width: 1440, height: 900 })

    await require('./loading.cjs').replay(b, page.url())

    // A fresh visitor can watch a replay even when it is not the selected match.
    const selected = await page.request.post(origin + '/api/games/tetris/control', {
      headers: { Origin: origin }, data: { action: 'select', target: 1 },
    })
    assert(selected.ok())
    const guest = await b.newPage({ viewport: { width: 390, height: 844 } })
    guest.on('pageerror', e => errors.push(e.message))
    const summaries = []
    guest.on('request', req => { if (req.url().endsWith('/api/hub/summary')) summaries.push(req.url()) })
    const writes = []
    guest.on('request', req => { if (req.method() === 'POST') writes.push(req.url()) })
    await guest.goto(origin)
    await guest.waitForSelector('#account')
    assert.equal(await guest.locator('.oc-side,.pm-embedded').count(), 0)
    await guest.waitForSelector('#gallery')
    await guest.waitForSelector('#btn-hero-lb:enabled')
    assert.deepEqual(summaries, [], 'anonymous home should render without a second summary request')
    assert.equal(await guest.locator('#all-games [data-game=strike]').getAttribute('href'), null)
    assert.equal(await guest.locator('#all-games [data-game=chess]').getAttribute('href'), null)
    assert.ok(await guest.locator('.game-grid').evaluate(grid => grid.scrollWidth <= grid.clientWidth))
    assert.ok(await guest.locator('#hub-dock').evaluate(dock => dock.scrollWidth <= dock.clientWidth))
    const releases = (await (await guest.request.get(origin + '/api/hub/summary')).json()).films
    const episodes = guest.locator('#episodes a')
    assert.equal(await episodes.count(), Math.min(2, releases.length))
    for (const [index, film] of releases.entries()) {
      const { src, cover, chapters, title } = film
      for (let i = 0; i < Math.floor(index / 2); i++) await guest.click('#episodes-pages button:last-child')
      const episode = episodes.nth(index % 2)
      assert.equal(await episode.getAttribute('href'), '/watch/' + film.id)
      assert.equal(await episode.locator('img').getAttribute('src'), film.thumbnail || cover)
      await episode.click()
      await guest.waitForURL(origin + '/watch/' + film.id)
      await guest.waitForFunction(() => document.querySelector('video').currentTime > 0)
      assert.equal(await guest.getAttribute('#film', 'src'), film.revision ? src + '?v=' + film.revision : src)
      assert.equal(await guest.locator('#recommendations a').count(), Math.min(5, releases.length - 1))
      assert.equal(await guest.locator('#recommendations a[href="/watch/' + film.id + '"]').count(), 0)
      assert.equal(await guest.locator('#chapters button').count(), chapters.length)
      assert.equal(await guest.textContent('#film-title'), title)
      await guest.click('#chapter-menu summary')
      await guest.click('#chapters button:last-child')
      await guest.waitForFunction(t => document.querySelector('video').currentTime > t, chapters.at(-1)[0])
      await guest.click('#share')
      await guest.check('#sharing input[type=checkbox]')
      assert.match(await guest.inputValue('#sharing [readonly]'), new RegExp('/watch/' + film.id + '\\?t=\\d+$'))
      await guest.keyboard.press('Escape')
      if (!index) {
        await guest.click('#like')
        await guest.waitForSelector('#like[aria-pressed=true]')
        await guest.fill('#composer textarea', '好险！<em>测试</em>')
        await guest.click('#composer button')
        await guest.waitForSelector('#comments article')
        assert.equal(await guest.textContent('#comments article p'), '好险！<em>测试</em>')
        assert.equal(await guest.locator('#comments em').count(), 0)
      }
      await guest.goto(origin)
      await guest.waitForSelector('#episodes a')
    }
    await guest.goto(page.url())
    await guest.waitForFunction(() => document.querySelector('#scrub').valueAsNumber > 0)
    await guest.click('#btn-play')
    assert(await guest.isHidden('#btn-new'))
    await guest.click('#btn-matches')
    assert.equal(await guest.locator('[data-resume],[data-select],[data-del]').count(), 0)
    const expected = releases.map(() => origin + '/api/films/play')
    if (releases.length) expected.splice(1, 0, ...Array(2).fill(origin + '/api/films/discussion'))
    const guestStatus = await (await guest.request.get(origin + '/api/games/tetris/status')).json()
    // Servers without an explicit guest opt-out require one read-only lookup
    // of the signed-in player. A guest must never send a library sync or game command.
    if (guestStatus.cloudReplay !== false) expected.push(origin + '/api/member/me')
    assert.deepEqual(writes, expected)
    assert.equal(guestStatus.id, 1)
    await guest.close()

    // 4. Tank Arena: create match, step 3 turns
    await page.goto('http://127.0.0.1:8776/games/tank')
    await page.waitForSelector('#tank-canvas')
    await page.click('#btn-new')
    await page.waitForSelector('#new-modal:not([hidden])')
    await page.click('#btn-start-match')
    await page.waitForSelector('#new-modal', { state: 'hidden' })
    await stepTurns(page, 'tank')
    const tkTurn = await page.textContent('#turn-label')
    assert.match(tkTurn, /回合 [1-9]/)
    assert.equal(await page.locator('#rail-list .seat-card').count(), 4)

    await page.click('#btn-matches')
    await page.waitForSelector('.mh-match.is-current')
    assert.equal(await page.locator('.mh-match.is-current .mh-player').count(), 4)
    await page.click('[data-filter="rank"]')
    // A tank match can finish during the first four turns.
    assert.equal(await page.getAttribute('[data-filter="rank"]', 'aria-pressed'), 'true')
    await page.fill('.mh-search input', 'model-not-in-this-test')
    await page.waitForSelector('.mh-empty')
    await page.keyboard.press('Escape')
    await page.waitForSelector('#matches-modal', { state: 'hidden' })

    assert.deepEqual(errors, [])
    console.log('HUB E2E PASS:', { teTurn, tkTurn })
  } finally {
    await b.close()
    proc.kill('SIGTERM')
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
