// Isolated accounts, no provider keys and no shared games.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { spawn } = require('node:child_process')
const path = require('node:path')
const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'rooms-'))
const env = {
  ...process.env,
  ORBIT_PORT: '19562',
  ORBIT_SHARE: '0',
  ORBIT_OWNER_FILE: path.join(tmp, 'owner'),
  ORBIT_DB: path.join(tmp, 'arena.db'),
  ORBIT_MODEL_PATH: path.join(tmp, 'empty'),
  ORBIT_PROFILES: path.join(tmp, 'profiles'),
}
for (const k of Object.keys(env)) {
  if (/^ORBIT_.+_DB$|^ORBIT_(EDGE_PORT|PUBLIC_HOST)$/.test(k)) delete env[k]
}
// Mafia replies are intercepted by checks.mafia_fixtures. Other games use offline seats.
fs.writeFileSync(
  env.ORBIT_PROFILES,
  JSON.stringify({
    flyingrtx: {
      token: 'fixture',
      models: ['dashscope:qwen3-35b-a3b', 'other:qwen3-35b-a3b', 'deepseek-v4.1-flash', 'hy4-flash', 'glm-5.4'],
    },
    openai: { token: 'fixture', models: ['gpt-6-luna'] },
    gemini: { token: 'fixture', models: ['gemini-3.5-flash-lite'] },
  }),
)
const base = 'http://127.0.0.1:' + env.ORBIT_PORT
const proof = process.env.ROOMS_PROOF || 'evidence/rooms'
fs.mkdirSync(proof, { recursive: true })
const shot = (p, name) => p.screenshot({ path: path.join(proof, name + '.jpg'), quality: 90 })
const api = (p, data, url = '/api/rooms') => p.request.post(base + url, { data, headers: { Origin: base } })

async function pick(p, seat, provider, model) {
  await p.click(`#room-panel [data-model="${seat}"]`)
  await p.click(`[data-mp="pick"][data-key="${provider}|${model}"]`)
  await p
    .locator(`#room-panel [data-model="${seat}"]`)
    .filter({ hasText: model.split(':').pop() })
    .waitFor()
}

async function localOnly(p, id) {
  await p.click('#room-panel button[data-model=C]')
  await p.click('[data-mp=pick][data-key=local]')
  await p.locator('#room-panel button[data-model=C]').filter({ hasText: '本地模拟' }).waitFor()
  await p.click('#room-panel button[data-model=C]')
  await p.click('[data-mp=applyAll]')
  await p
    .locator('#room-panel button[data-model]')
    .filter({ hasNotText: '本地模拟' })
    .first()
    .waitFor({ state: 'detached' })
  const r = await (await api(p, { id, action: 'read' })).json()
  assert.ok(Object.values(r.models).every((m) => m === 'local'))
}

async function noSeatCodes(p) {
  assert.doesNotMatch(
    await p.locator('body').innerText(),
    /(?<![a-zA-Z0-9_])(?!(?:AI|ID)(?![a-zA-Z0-9_]))[A-L]+(?![a-zA-Z0-9_])/,
  )
}

async function widths(p, game, stage) {
  for (const width of [320, 390, 768, 1024, 1440]) {
    await p.setViewportSize({ width, height: width <= 390 ? 844 : 900 })
    const overflow = await p.evaluate(() => {
      const nodes = [document.querySelector('nav'), document.querySelector('#room-panel')]
      return Math.max(
        document.body.scrollWidth - innerWidth,
        ...nodes
          .filter(Boolean)
          .map((n) => Math.max(n.scrollWidth - n.clientWidth, n.getBoundingClientRect().right - innerWidth)),
      )
    })
    assert.ok(overflow <= 2, game + ' ' + stage + ' overflow ' + width + ' by ' + overflow)
    if (game === 'mafia' && stage === 'entry')
      assert.ok(await p.isVisible('#btn-rooms span'), 'entry label ' + width)
    if (stage === 'owner') {
      const button = await p.locator('#room-go').boundingBox()
      assert.ok(
        button.y + button.height <= p.viewportSize().height,
        game + ' ' + width + ' mobile button out of view',
      )
    }
    if (width === 390) {
      await p.waitForTimeout(500)
      await shot(p, game + '-' + stage + '-phone')
    }
  }
}

function waitForTurnColor(page, mine) {
  return page.waitForFunction(expected =>
    getComputedStyle(document.querySelector('#network .turn-face')).opacity === expected, mine ? '1' : '0')
}

async function rejectedJunqiMove(page) {
  // Hold a poll and an action independently. Neither may block selection
  // or starting the flight, and no unconfirmed capture can enter the log.
  await page.evaluate(() => {
    const fetch = window.fetch
    const probe = window.moveProbe = { fetch }
    window.fetch = async (url, options) => {
      if (url === '/api/rooms') {
        const { action } = JSON.parse(options.body)
        if (action === 'read' && !probe.read) {
          await new Promise(resolve => { probe.read = resolve })
          return Response.json({ unchanged: true })
        }
        if (action === 'act') {
          await new Promise(resolve => { probe.move = resolve })
          return Response.json({ error: '退回测试' }, { status: 400 })
        }
      }
      return fetch(url, options)
    }
  })
  try {
    await page.waitForFunction(() => !!window.moveProbe.read)
    await page.locator('.cell.possible').first().click()
    const destination = await page.locator('.cell.move').first().getAttribute('data-index')
    await page.locator('.cell.move').first().click({ timeout: 2500 })
    await page.waitForFunction(() => !!window.moveProbe.move)
    await waitForTurnColor(page, false)
    await page.waitForFunction(i => {
      const piece = document.querySelector('.flight')?.getBoundingClientRect()
      const cell = document.querySelector(`.cell[data-index="${i}"]`).getBoundingClientRect()
      return piece && Math.hypot(piece.x - cell.x, piece.y - cell.y) < 1
    }, destination)
    assert.equal(await page.locator('.cell.move, .cell.selected').count(), 0)
    assert.match(await page.innerText('#counter'), /^0 /)
    await page.evaluate(() => window.moveProbe.move())
    await page.locator('#notice').filter({ hasText: '退回测试' }).waitFor()
    await waitForTurnColor(page, true)
    assert.equal(await page.locator('.flight').count(), 0)
    assert.equal(await page.locator('.selected.cell').count(), 1)
    assert.match(await page.innerText('#counter'), /^0 /)
    await page.locator('.selected.cell').click()
  } finally {
    await page.evaluate(() => {
      window.fetch = window.moveProbe.fetch
      window.moveProbe.read?.()
      window.moveProbe.move?.()
      delete window.moveProbe
    })
  }
}

async function checkRandomLayout(page, seat) {
  const own = page.locator('.cell.occupied:not(.concealed)')
  const read = () => own.evaluateAll(els => els.map(el => el.dataset.piece))
  let previous = await read()
  for (let i = 0; i < 2; i++) {
    await page.click('#random-layout')
    const ranks = await read()
    assert.notDeepEqual(ranks, previous)
    assert.deepEqual([...ranks].sort(), [...previous].sort())
    assert.equal(await page.locator('.concealed').count(), 75)
    const squares = await own.evaluateAll(els => els.map(el => Number(el.dataset.index) % 30))
    assert.equal(ranks.length, 25)
    ranks.forEach((piece, j) => {
      assert.equal(piece[0], seat)
      if (piece.endsWith('旗')) assert.ok([26, 28].includes(squares[j]))
      if (piece.endsWith('地雷')) assert.ok(squares[j] >= 20)
      if (piece.endsWith('炸弹')) assert.ok(squares[j] >= 5)
    })
    previous = ranks
  }
}

async function junqiGuest(guest) {
  await guest.goto(base + '/games/junqi?play')
  await guest.waitForSelector('#practice-name:visible')
  await guest.fill('#practice-name', '上次的昵称')
  await guest.locator('#practice-name').blur()
  await checkRandomLayout(guest, 'A')
  const ranks = () => guest.locator('.cell.occupied:not(.concealed)').evaluateAll(els =>
    els.map(el => el.dataset.piece.slice(1)))
  const original = await ranks()
  assert.equal(original.length, 25)
  await guest.selectOption('#practice-seat', 'D')
  await guest.waitForSelector('.player[data-side=D][data-corner=A]')
  assert.deepEqual(await ranks(), original)
  assert.equal(await guest.innerText('#lead-name'), '上次的昵称')
  await guest.reload()
  await guest.waitForSelector('.player[data-side=D][data-corner=A]')
  assert.equal(await guest.inputValue('#practice-name'), '上次的昵称')
  assert.equal(await guest.inputValue('#practice-seat'), 'D')
  assert.deepEqual(await ranks(), original)
  await shot(guest, 'junqi-practice')
  for (const [width, height] of [[320, 568], [844, 390], [390, 844]]) {
    await guest.setViewportSize({ width, height })
    await guest.evaluate(() => scrollTo(0, 0))
    const start = await guest.locator('#start').boundingBox()
    assert.ok(start.y >= 0 && start.y + start.height <= height, JSON.stringify({width, height, start}))
    const random = await guest.locator('#random-layout').boundingBox()
    assert.ok(random.width >= 44 && random.y >= 0 && random.y + random.height <= height)
    assert.ok(await guest.locator('#setup').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  }
  await guest.click('#start')
  await guest.waitForSelector('.cell.possible[data-side=D]')
  await guest.goto(base)
}

async function junqi(host, guest, browser, errors) {
  await junqiGuest(guest)
  await host.goto(base + '/games/junqi')
  await host.waitForSelector('#human:visible')
  assert.equal(await host.locator('#btn-rooms').count(), 0)
  assert.equal(await host.locator('#human').getAttribute('aria-label'), '真人 VS AI')
  for (const width of [320, 390, 768, 1024, 1152, 1280, 1440]) {
    await host.setViewportSize({ width, height: 900 })
    const overflow = await host.evaluate(() => document.querySelector('header').scrollWidth - innerWidth)
    assert.ok(overflow <= 1, 'junqi header ' + width + ' overflows ' + overflow)
  }
  await host.waitForTimeout(500)
  await shot(host, 'junqi-entry')
  const nativeBoard = await host.locator('#board').elementHandle()
  await host.click('#human')
  await host.waitForSelector('#room-panel:visible')
  assert.ok(await nativeBoard.evaluate((b) => b === document.querySelector('#board')))
  assert.equal(new URL(host.url()).pathname, '/games/junqi')
  const id = new URL(host.url()).searchParams.get('room')
  const read = async (p) => (await api(p, { id, action: 'read' })).json()
  const switchTo = async (p, side) => {
    await p.click('[aria-controls=seat-choices]')
    await p.click('[data-swap=' + side + ']')
  }
  const atSeat = (p, side) => p.waitForSelector('#room-panel .chair[data-side=' + side + '] [data-room=rename]')
  for (const side of ['B', 'A']) {
    await switchTo(host, side)
    await atSeat(host, side)
    assert.equal((await read(host)).me, side)
  }
  await host.click('[data-room=rename]')
  await host.fill('#rename-seat input', '南风')
  await host.click('#rename-seat button:first-of-type')
  await host.getByText('南风', { exact: true }).first().waitFor()
  await host.click('#roster [data-side=B] button')
  await host.waitForSelector('#shared-model-picker:visible')
  assert.equal(await host.locator('[data-mp=provider]').count(), 0)
  assert.equal(await host.locator('[data-mp=pick][data-key="gemini|gemini-3.5-flash-lite"]').count(), 1)
  assert.equal(await host.locator('[data-mp=pick][data-key="openai|gpt-6-luna"]').count(), 1)
  await shot(host, 'junqi-picker')
  await host.click('[data-mp=pick][data-key="flyingrtx|dashscope:qwen3-35b-a3b"]')
  await host.waitForSelector('#room-panel [data-model=B] i[style*=qwen]')
  await host.click('#room-panel [data-model=D]')
  await host.click('[data-mp=pick][data-key="gemini|gemini-3.5-flash-lite"]')
  await host.waitForSelector('#room-panel [data-model=D] i[style*=gemini]')
  await shot(host, 'junqi-create')
  const west = await browser.newPage(),
    east = await browser.newPage()
  const players = [host, west, guest, east]
  for (const p of [west, east]) {
    p.setDefaultTimeout(9000)
    p.on('pageerror', (e) => errors.push(e.message))
  }
  for (const [p, side, name] of [
    [guest, 'C', '七七'],
    [east, 'D', '东海'],
    [west, 'B', '白露'],
  ]) {
    const chair = '#room-panel [data-side=' + side + '] '
    if (p === guest) {
      await host.click(chair + '[data-model]')
      await host.click('[data-mp=seat][data-index="1"]')
    } else await host.click(chair + '[data-room=reserve]')
    await host.waitForSelector(chair + '[data-room=copy]')
    assert.ok(await host.isDisabled('#room-go'))
    if (p === guest) {
      await host.waitForTimeout(550)
      await shot(host, 'junqi-reserved')
      await host.setViewportSize({ width: 390, height: 844 })
      await shot(host, 'junqi-small')
      await host.click('#room-panel [data-model=B]')
      await host.waitForSelector('[data-mp=seat]')
      await shot(host, 'junqi-picker-small')
      await host.keyboard.press('Escape')
      await host.setViewportSize({ width: 1440, height: 900 })
    }
    await host.click(chair + '[data-room=copy]')
    const invite = await host.evaluate(() => window.copied)
    assert.ok(invite.startsWith(base + '/games/junqi?room=' + id + '#invite='))
    await p.goto(invite)
    if (p === guest) {
      assert.equal(await p.inputValue('#take-seat input'), '上次的昵称')
    }
    await p.fill('#take-seat [name=name]', name)
    assert.equal(await p.locator('#take-seat h2').innerText(), '加入' + { B: '西', C: '北', D: '东' }[side] + '军')
    if (p === guest) {
      await p.waitForTimeout(850)
      await shot(p, 'junqi-invite')
    }
    await p.click('#room-go')
    await p.waitForSelector('[data-room=ready]')
    assert.ok(!p.url().includes('#invite'))
    await host.waitForSelector(chair + '[data-room=remove]')
    assert.equal((await read(p)).me, side)
    if (p === guest) {
      assert.equal(await p.evaluate(() => localStorage.getItem('arena.guestNickname')), name)
      await p.click('[data-room=rename]')
      await p.fill('#rename-seat input', '七七同学')
      await p.click('#rename-seat button:first-of-type')
      await p.waitForSelector('#room-panel [data-side=C] .seat-choice:has-text("七七同学")')
      assert.equal(await p.evaluate(() => localStorage.getItem('arena.guestNickname')), '七七同学')
      for (const [width, height] of [[320, 568], [844, 390], [390, 844]]) {
        await p.setViewportSize({ width, height })
        await p.evaluate(() => scrollTo(0, 0))
        const go = await p.locator('#room-go').boundingBox()
        assert.ok(go.y >= 0 && go.y + go.height <= height, 'Ready offscreen ' + JSON.stringify({width, height, go}))
      }
      await switchTo(guest, 'A')
      await p.waitForSelector('[data-swap-reply=cancel]')
      await shot(p, 'junqi-swap')
      await host.click('[data-swap-reply=accept]')
      await atSeat(host, 'C')
      await atSeat(guest, 'A')
      await switchTo(host, 'A')
      await guest.click('[data-swap-reply=accept]')
      await atSeat(guest, 'C')
      await atSeat(host, 'A')
      assert.equal((await read(guest)).seats.C.name, '七七同学')
      await noSeatCodes(host)
      await noSeatCodes(guest)
      assert.equal(await host.locator('#room-panel select:not(#room-count)').count(), 0)
      assert.equal(await host.locator('#room-panel .model-logo').count(), 2)
      assert.equal(await guest.locator('[data-model]').count(), 0)
      await host.waitForSelector('#notice', { state: 'hidden' })
      const piece = await host.locator('.concealed .piece').first().boundingBox()
      assert.ok(piece.width > piece.height, 'room buttons must not squeeze pieces')
      await shot(host, 'junqi-lobby')
      await shot(guest, 'junqi-mobile-lobby')
    }
  }
  assert.deepEqual((await read(host)).models, {})
  for (const p of [host, guest]) {
    await p.goto(base + '/games/junqi')
    await p.click('#human')
    await p.waitForSelector('#room-panel:visible')
    assert.equal(new URL(p.url()).searchParams.get('room'), id)
  }
  await host.waitForSelector('[data-first=random][aria-pressed=true]')
  await host.click('[data-first=A]')
  await host.waitForSelector('[data-first=A][aria-pressed=true]')
  for (const p of players.slice(1)) {
    await p.reload()
    await p.waitForSelector('[data-first=A][aria-pressed=true]:disabled')
    await p.click('[data-room=ready]')
    await p.getByText('取消准备', { exact: true }).waitFor()
  }
  await host.click('[data-room=start]:enabled')
  for (const [j, p] of players.entries()) {
    await p.waitForSelector('#start')
    await waitForTurnColor(p, false)
    assert.equal(await p.locator('.occupied:not(.concealed)').count(), 25)
    assert.equal(await p.locator('.concealed').count(), 75)
    const origin = 30 * j
    const tile = (i) => p.locator('.cell[data-index="' + (origin + i) + '"]')
    assert.ok((await tile(26).boundingBox()).y > (await tile(0).boundingBox()).y, 'own HQ at bottom ' + j)
    await checkRandomLayout(p, 'ABCD'[j])
    await p.click('#shuffle')
    await p.waitForSelector('#orders', { state: 'hidden' })
    assert.equal(await tile(0).getAttribute('data-piece'), 'ABCD'[j] + '师长')
    if (p === guest) {
      await shot(p, 'junqi-deploy')
      await p.click('#zoom')
      await shot(p, 'junqi-zoom')
      await p.click('#zoom')
    }
    await tile(0).click()
    await tile(0).and(p.locator('.selected')).waitFor()
    await tile(4).click()
    assert.match(await tile(0).getAttribute('data-piece'), /军长$/)
    if (p === guest) {
      assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem('junqi.guestLayout')).length), 25)
      await p.reload()
      await p.waitForSelector('#start:visible')
      assert.equal(await tile(0).getAttribute('data-piece'), 'C军长')
    }
    await p.click('#start')
    await p.waitForSelector('#start', { state: 'hidden' })
    if (!j) {
      assert.equal(await p.evaluate(() => localStorage.getItem('junqi.guestLayout')), null)
      await host.reload()
      await host.getByText('布阵已锁定', { exact: true }).waitFor()
      assert.equal(await tile(0).getAttribute('data-piece'), 'A军长')
      await host.waitForSelector('#roster [data-side=A] .deploy-state[data-phase=ready]')
      await host.click('#room-reset')
      await host.waitForSelector('dialog.ar-decision [data-cancel]:focus')
      await host.keyboard.press('Escape')
      await host.waitForSelector('dialog.ar-decision', { state: 'detached' })
      assert.equal(await host.evaluate(() => document.activeElement.id), 'room-reset')
      assert.equal((await read(host)).state.phase, 'deploy')
    }
  }
  await host.getByText('轮到你行军', { exact: true }).waitFor()
  const hidden = '.cell[data-index="118"]'
  await host.waitForSelector('#orders', { state: 'hidden' })
  const before = await read(host)
  await host.click(hidden)
  await host.click('[data-guess="军长"]')
  await host.click('[data-guess="司令"]')
  await shot(host, 'junqi-mark')
  await host.click('#mark-save')
  await host.waitForSelector(hidden + '.suspected')
  assert.equal((await read(host)).prompt.ticket, before.prompt.ticket)
  assert.deepEqual((await read(guest)).state.marks, {})
  await host.reload()
  await host.waitForSelector(hidden + '.suspected')
  assert.match(await host.getAttribute(hidden, 'title'), /军长 \/ 司令/)
  await guest.click(hidden, { button: 'right' })
  await guest.click('[data-guess="地雷"]')
  await guest.click('#mark-save')
  await guest.waitForSelector(hidden + '.suspected')
  assert.equal(await guest.innerText(hidden), '地雷')
  assert.equal(await host.innerText(hidden), '军司')
  await guest.click(hidden)
  await guest.click('#mark-clear')
  await guest.waitForSelector(hidden + ':not(.suspected)')
  await rejectedJunqiMove(host)
  for (const [j, p] of players.entries()) {
    await p.getByText('轮到你行军', { exact: true }).waitFor()
    const turn = p.locator('#roster .player[aria-current=true]')
    assert.equal(await turn.count(), 1)
    assert.equal(await turn.getAttribute('data-side'), 'ABCD'[j])
    assert.equal(await turn.locator('.turn-mark').innerText(), '你的回合')
    await p.waitForSelector('#spotlight.my-turn')
    await waitForTurnColor(p, true)
    await p.locator('.cell.possible').first().click()
    await p.waitForSelector('.cell.move')
    await p.waitForSelector('#orders', { state: 'hidden' })
    if (p === host) {
      await p.fill('#note-text', '@')
      await p.click('#note-people button[value="B"]')
      await p.fill('#note-text', '这你敢吃吗？')
      await shot(host, 'junqi-table')
    }
    if (p === guest) await shot(guest, 'junqi-mobile')
    await noSeatCodes(p)
    const acted = p.waitForResponse(res => res.url() === base + '/api/rooms' &&
      res.request().postDataJSON()?.action === 'act')
    await p.locator('.cell.move').first().click()
    const headers = (await acted).headers()
    assert.equal(headers['content-encoding'], 'gzip')
    assert.equal(headers['cache-control'], 'no-store')
    assert.match(headers['server-timing'], /room;dur=\d+/)
    await p.waitForFunction(n => document.querySelector('#counter').textContent.startsWith(n + ' /'), j + 1)
    await waitForTurnColor(p, false)
    assert.equal((await read(p)).state.turn, j + 1)
    if (j === 0) {
      const snapshot = () => p.locator('#cells button').evaluateAll(cells => cells.map(c => c.dataset.piece))
      const after = await snapshot()
      const { path } = (await read(p)).state.log[0]
      await p.click('#last')
      await p.waitForSelector('.flight')
      assert.equal((await snapshot())[path[0]], after[path.at(-1)])
      await p.waitForSelector('.flight', { state: 'detached' })
      await p.waitForSelector('.arrived[data-index="' + path.at(-1) + '"]')
      assert.deepEqual(await snapshot(), after)
      assert.equal((await read(p)).state.turn, 1)
    }
  }
  await host.getByText('轮到你行军', { exact: true }).waitFor()
  await host.waitForTimeout(400)
  assert.equal(await host.inputValue('#note-text'), '')
  assert.equal(await host.getAttribute('#room-chat', 'aria-pressed'), 'true')
  await host.waitForSelector('#log .chat-entry[data-side="A"] .chat-avatar')
  await shot(host, 'junqi-chat')
  const shortLog = await host.addStyleTag({ content: '#log { max-height: 48px !important }' })
  // A guest may respond while the host owns the move, without changing tickets.
  const pending = (await read(host)).prompt.ticket
  await guest.locator('#log .chat-entry[data-side="A"] .table-line').first().click()
  await guest.waitForSelector('#note-ref')
  await guest.fill('#note-text', '你猜我敢不敢')
  await guest.press('#note-text', 'Enter')
  await host.getByText('你猜我敢不敢', {exact: true}).first().waitFor()
  await guest.waitForSelector('#log .chat-entry[data-side="C"]')
  const atBottom = el => el.scrollHeight - el.scrollTop - el.clientHeight < 2
  assert.ok(await host.locator('#log').evaluate(atBottom))
  assert.deepEqual(await host.locator('#log .chat-entry').evaluateAll(rows => rows.map(r => r.dataset.turn)), ['1', '4'])
  await host.locator('#log').evaluate(el => { el.scrollTop = 0 })
  const guestLog = await guest.addStyleTag({ content: '#log { max-height: 48px !important }' })
  await guest.locator('#log').evaluate(el => { el.scrollTop = 0 })
  await host.click('#note-face')
  await host.click('#note-faces button[title="得意"]')
  await guest.waitForSelector('#log .chat-entry[data-side="A"] em')
  await host.waitForSelector('#log .chat-entry[data-side="A"] em')
  assert.ok(await host.locator('#log').evaluate(atBottom))
  assert.equal(await guest.locator('#log').evaluate(el => el.scrollTop), 0)
  assert.deepEqual(await host.locator('#log .chat-entry').evaluateAll(rows => rows.map(r => r.dataset.side)), ['A', 'C', 'A'])
  await host.click('#room-moves')
  await host.click('#room-chat')
  assert.ok(await host.locator('#log').evaluate(atBottom))
  await shortLog.evaluate(el => el.remove())
  await guestLog.evaluate(el => el.remove())
  assert.equal((await read(host)).prompt.ticket, pending)
  assert.equal((await read(host)).state.turn, 4)
  await shot(host, 'junqi-direct')
  await shot(guest, 'junqi-reply')
  assert.equal(await host.locator('#log').getByText('这你敢吃吗？', { exact: true }).count(), 1)
  assert.equal((await read(guest)).state.chat[0].to, 'B')
  await host.click('#room-moves')
  await shot(host, 'junqi-moves')
  await noSeatCodes(host)
  assert.ok(await guest.isHidden('#surrender'))
  await host.click('#surrender')
  await host.getByText('确认投降？').waitFor()
  await host.keyboard.press('Escape')
  await host.waitForSelector('dialog.ar-decision', { state: 'detached' })
  assert.equal((await read(host)).prompt.ticket, pending)
  await host.click('#surrender')
  await host.click('dialog.ar-decision [data-accept]')
  await host.getByText('你已投降，正在观战').waitFor()
  const resigned = await read(host)
  assert.equal(resigned.state.active, 'B')
  assert.equal(resigned.state.players.C.alive, true)
  assert.equal(resigned.state.players.A.count, 0)
  assert.ok(!resigned.canChat && !resigned.surrender && !resigned.prompt)
  await west.waitForSelector('#surrender:visible')
  await host.click('#restart')
  await host.click('dialog.ar-decision [data-accept]')
  await host.click('[data-room=close]')
  await host.click('dialog.ar-decision [data-accept]')
  await host.waitForSelector('#human:visible')
  await west.close()
  await east.close()
  await guest.goto(base)
  // Fresh table with a west-side host, controlled by the usual model picker.
  await host.click('#human')
  await host.click('#room-panel [data-model=B]')
  await host.click('[data-mp=seat][data-index="0"]')
  await host.waitForSelector('#room-panel [data-model=A]')
  const changed = new URL(host.url()).searchParams.get('room')
  const swapped = await (await api(host, { action: 'read', id: changed })).json()
  assert.ok(swapped.owner && swapped.me === 'B' && swapped.seats.B.host)
  assert.deepEqual(swapped.models, { A: 'local', C: 'local', D: 'local' })
  await host.click('#room-panel [data-side=C] [data-room=reserve-code]')
  await host.waitForSelector('#room-panel [data-side=C] [data-room=cancel_invite]')
  await guest.goto(base + '/rooms')
  await guest.click('#join-room')
  await guest.fill('#join-key', swapped.code)
  await guest.click('#join-form button')
  await guest.waitForSelector('#join-seat')
  assert.equal(await guest.inputValue('#join-name'), '七七同学')
  await guest.keyboard.press('Escape')
  await host.click('#room-panel [data-side=C] [data-room=cancel_invite]')
  await host.waitForSelector('#room-panel [data-model=C]')
  // Save a game profile after creating the room. Keep the current seats and
  // use the uploaded photo instead of an unrelated animated character.
  const account = await api(host, {
    name: '一帆', avatar: 'custom', pixels: Buffer.alloc(160 * 160 * 4, 255).toString('base64'),
  }, '/api/member/owner-profile')
  assert.ok(account.ok())
  await host.waitForSelector('#roster [data-side=B] .profile-photo')
  assert.equal(await host.innerText('#roster [data-side=B] .nameplate strong'), '一帆')
  // This check counts exactly one move before the west-side host acts.
  await host.click('[data-first=A]')
  await host.waitForSelector('[data-first=A][aria-pressed=true]')
  await host.click('[data-room=start]')
  await host.waitForSelector('#start:visible')
  await host.click('#start')
  await host.getByText('轮到你行军', { exact: true }).waitFor()
  await host.waitForSelector('#roster [data-side=B][aria-current=true] .profile-photo')
  await host.waitForSelector('#spotlight.my-turn #lead-art .profile-photo')
  assert.equal(await host.innerText('#lead-name'), '一帆')
  await host.locator('.cell.possible[data-side=B]').first().click()
  await host.locator('.cell.move').first().click()
  const solo = await (await api(host, { action: 'read', id: changed })).json()
  await host.waitForFunction(limit => document.querySelector('#counter').textContent === `5 / ${limit} 步`, solo.state.max_turns)
  await host.getByText('轮到你行军', { exact: true }).waitFor()
  await host.waitForTimeout(850)
  await shot(host, 'junqi-solo')
  await host.click('#surrender')
  await host.getByText('确认认负？').waitFor()
  await host.locator('dialog.ar-decision').evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))
  await shot(host, 'junqi-surrender')
  await host.click('dialog.ar-decision [data-accept]')
  await host.getByText('南北联军胜').first().waitFor()
  const ended = await (await api(host, { action: 'read', id: changed })).json()
  assert.equal(ended.phase, 'finished')
  assert.equal(ended.state.winner, 'A,C')
  assert.ok(ended.replay_id < 0)
  await host.click('#last')
  await host.waitForSelector('#playback:visible')
  await host.click('#room-moves')
  await host.waitForSelector('#log .surrender-result')
  assert.ok(await host.isHidden('#surrender'))
  await host.goto(base + '/games/junqi?room=' + changed)
  await host.click('#restart')
  await host.waitForSelector('[data-room=close]')
  await host.click('[data-room=close]')
  await host.click('dialog.ar-decision [data-accept]')
  await host.waitForSelector('#human:visible')
  await host.goto(base)
  await host.click('[data-game=mafia]')
  await host.waitForSelector('#btn-rooms:visible')
  assert.deepEqual(errors, [])
  console.log('Junqi 4 players passed')
}

async function checkRoomCode(host, guest) {
  const room = await (await api(host, {action:'create', game:'mafia', size:6, name:'南风'})).json()
  await host.goto(base + '/games/mafia?room=' + room.id)
  const chair = (s, action) => `#room-panel [data-side=${s}] [data-room=${action}]`
  for (const s of ['B','C','D']) {
    await host.click(chair(s, s === 'C' ? 'reserve' : 'reserve-code'))
    await host.waitForSelector(chair(s, 'copy'))
  }
  await host.click(chair('B','copy'))
  assert.equal(await host.evaluate(() => window.copied), room.code)
  assert.equal(await host.innerText('.room-top h2 small'), '#' + room.code)
  await shot(host, 'invite-code')
  await guest.goto(base + '/rooms')
  await guest.click('#join-room')
  await guest.fill('#join-key', '#'+room.code)
  await guest.click('#join-form button')
  await guest.waitForSelector('#join-seat')
  assert.deepEqual(await guest.locator('#join-seat option').allTextContents(), ['2 号','4 号'])
  await guest.selectOption('#join-seat', 'D')
  await guest.fill('#join-name','小舟')
  await guest.locator('#join-name').blur()
  await shot(guest, 'join-code')
  await guest.click('#join-form button')
  await guest.waitForSelector('[data-room=ready]')
  assert.equal(new URL(guest.url()).search, '?room=' + room.id)
  assert.equal(new URL(guest.url()).hash, '')
  await host.waitForSelector(chair('D','remove'))
  assert.equal(await host.innerText('#room-panel [data-side=D] .seat-choice b'), '小舟')
  await guest.goto(base + '/en/rooms')
  await guest.click('#join-room')
  await guest.fill('#join-key', room.code)
  await guest.click('#join-form button')
  await guest.waitForSelector('[data-room=ready]')
  assert.equal(new URL(guest.url()).pathname, '/en/games/mafia')
  assert.equal(new URL(guest.url()).searchParams.get('room'), room.id)
  await guest.click('[data-room=ready]')
  await host.waitForSelector('[data-side=D] .seat-choice:has-text("已准备")')
  await host.selectOption('#room-count', '2')
  await host.waitForSelector('[data-side=D] .seat-choice:has-text("已准备")')
  await host.click('[data-side=D] [data-room=transfer]')
  await host.click('dialog.ar-decision [data-accept]')
  await guest.waitForSelector('[data-room=close]')
  await guest.click('[data-side=A] [data-room=transfer]')
  await guest.click('dialog.ar-decision [data-accept]')
  await host.waitForSelector('[data-room=close]')
  await guest.goto(base + '/rooms')
  await host.goto(base + '/rooms')
  assert.ok((await api(host, {action:'close', id:room.id, closeVersion:await currentVersion(host,room.id)})).ok())
}

async function currentVersion(host, id) {
  return (await (await api(host, {action: 'read', id})).json()).closeVersion
}

async function checkParallelRooms(host) {
  const initial = host.viewportSize()
  const card = '#room-games [data-game=mafia]'
  const codes = new Map()
  const create = async () => {
    await host.goto(base + '/rooms')
    await host.waitForSelector(card)
    assert.match(await host.innerText(card), /新建房间/)
    await host.click(card)
    await host.waitForSelector('#room-panel [data-model=B]')
    const id = new URL(host.url()).searchParams.get('room')
    codes.set(id, await host.innerText('.room-top h2 small'))
    assert.match(codes.get(id), /^#\d{6}$/)
    return id
  }
  const first = await create()
  const second = await create()
  assert.notEqual(first, second)
  await host.goto(base + '/games/mafia?play')
  await host.waitForSelector('.hall-row:nth-child(2)')
  assert.equal(new URL(host.url()).searchParams.get('choose'), 'mafia')
  await host.click('.hall-row a[href$="' + second + '"]')
  await host.reload()
  await host.waitForSelector('#room-panel [data-model=B]')
  await host.goto(base + '/rooms')
  await host.waitForSelector('.hall-row:nth-child(2)')
  assert.equal(await host.locator('.hall-row').count(), 2)
  const row = id => host.locator('.hall-row').filter({has:host.locator('a[href$="' + id + '"]')})
  for (const id of [first, second]) {
    assert.equal(await row(id).locator('code').innerText(), codes.get(id))
    assert.match(await row(id).locator('.room-host').innerText(), /房主/)
    assert.equal(await row(id).locator('.room-dates time').count(), 1)
    assert.match(await row(id).locator('.room-dates').innerText(), /上局结束 —/)
  }
  for (const width of [1440, 320, 390]) {
    await host.setViewportSize({width,height:width === 320 ? 568 : 844})
    await host.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.ok(await row(first).evaluate(el => {
      const close = el.querySelector('button').getBoundingClientRect()
      const back = el.querySelector('.room-action').getBoundingClientRect()
      const phase = el.querySelector('.room-phase').getBoundingClientRect()
      return close.right <= innerWidth && close.left >= phase.right &&
        (back.right <= close.left || back.bottom <= close.top) && document.documentElement.scrollWidth <= innerWidth
    }), 'overlapping controls at ' + width)
    if (width !== 320) await shot(host, 'lobby-parallel-' + width)
  }
  await row(first).locator('button').click()
  assert.ok((await host.innerText('#ar-decision-title')).includes(codes.get(first)))
  await host.click('dialog.ar-decision [data-cancel]')
  assert.equal(await host.locator('.hall-row').count(), 2)
  await row(first).locator('button').click()
  await host.click('dialog.ar-decision [data-accept]')
  await row(first).waitFor({state:'detached'})
  assert.equal((await api(host, {action:'read', id:first})).status(), 403)
  await row(second).locator('a').click()
  await host.waitForSelector('#room-panel [data-model=B]')
  assert.equal(new URL(host.url()).searchParams.get('room'), second)
  await host.goto(base + '/en/rooms')
  await host.click('.hall-close')
  assert.match(await host.innerText('#ar-decision-title'), /^Close /)
  await host.click('dialog.ar-decision [data-accept]')
  await host.waitForSelector('#hall-mine', {state:'hidden'})
  assert.ok(await host.isVisible(card))
  await host.setViewportSize(initial)
}

async function checkNavigation(host, guest) {
  const layout = async p => p.evaluate(() => {
    const items = document.querySelectorAll('.hub-home,.hub-nav > a,.hub-nav > button')
    return [...items].map(el => {
      const { x, y, width, height } = el.getBoundingClientRect()
      return [x, y, width, height]
    })
  })
  for (const p of [host, guest]) {
    await p.goto(base)
    await p.waitForSelector('#account:visible')
    const original = await layout(p)
    await p.click('.history-link')
    await p.waitForSelector('#account:visible')
    // History has its own compact 50px header. Keep every control visible,
    // centred and ordered, with the same outer margins as the lobby.
    const compact = await layout(p)
    assert.deepEqual(compact.map(r => r[3]), original.map(r => r[3]))
    assert.equal(compact[0][0], original[0][0])
    const right = row => row[0] + row[2]
    assert.equal(right(compact.at(-1)), right(original.at(-1)))
    compact.forEach(([x, y, width, height], i) => {
      assert.ok(width > 0 && y >= 0 && y + height / 2 === 25)
      if (i) assert.ok(x >= right(compact[i - 1]))
    })
    await p.fill('#search', 'hello')
    await p.waitForURL('**/history?q=hello')
    await p.click('[data-filter=junqi]')
    await p.waitForSelector('#account:visible')
    assert.equal(await p.inputValue('#search'), 'hello')
    await p.click('#btn-leaderboard')
    await p.waitForSelector('#lb-modal:not([hidden])')
    await p.keyboard.press('Escape')
    await p.click('#btn-rooms')
    await p.waitForSelector('#room-games > *')
    assert.deepEqual(await layout(p), original)
    assert.deepEqual(await p.locator('#room-games > *').evaluateAll(nodes => nodes.map(n => n.dataset.game).sort()),
      p === host ? ['junqi', 'mafia', 'mystery', 'tycoon', 'wallstreet'] : ['junqi', 'mafia'])
    await shot(p, p === host ? 'lobby-desktop' : 'lobby-guest')
  }
  await guest.click('#room-games [data-game=mafia]')
  await guest.waitForSelector('#login-name')
  await guest.click('#login .dismiss')
  await guest.click('#join-room')
  await guest.fill('#join-form input', 'https://example.test/games/mafia?room=external#invite=external')
  await guest.click('#join-form button')
  await guest.waitForSelector('#join-form [role=alert]:visible')
  await guest.keyboard.press('Escape')
  await guest.goto(base + '/en/rooms')
  await guest.waitForSelector('#room-games > button')
  assert.equal(await guest.textContent('h1'), 'Room lobby')
  assert.ok((await guest.innerText('#room-games')).includes('Sign in to create'))
  await host.goto(base + '/en/rooms')
  await host.click('#account')
  await host.waitForSelector('.oc-game')
  assert.match(await host.getAttribute('.oc-game', 'href'), /^\/en\/games\//)
  assert.doesNotMatch(await host.innerText('.oc-side nav'), /[一-鿿]/)
  await host.click('.oc-side [data-page=rooms]')
  await host.waitForSelector('.oc-create a')
  assert.ok(await host.locator('.oc-create a').evaluateAll(links => links.every(a => a.pathname.startsWith('/en/games/'))))
  await host.click('#login .dismiss')
  // A nickname can also be a UI label. Translate the controls, never the person.
  const trial = await (await api(host, { action: 'create', name: '准备', game: 'tycoon', size: 2 })).json()
  const reserved = await (await api(host, { action: 'reserve', id: trial.id, ticket: trial.ticket, seat: 'B' })).json()
  await guest.goto(base + '/en/games/tycoon?room=' + trial.id + '#invite=' + reserved.invites.B)
  await guest.waitForSelector('#take-seat')
  assert.equal(await guest.innerText('#take-seat h2'), 'Join #2')
  assert.equal(await guest.innerText('#take-seat p'), '准备 invites you to play Tycoon Bay')
  await guest.fill('#take-seat input', '对手')
  await guest.click('#room-go')
  await guest.waitForSelector('[data-room=ready]')
  assert.equal(await guest.innerText('[data-room=ready]'), 'Ready')
  assert.equal(await guest.innerText('#room-panel [data-side=B] .seat-choice b'), '对手')
  assert.equal(await guest.innerText('#room-panel [data-side=A] .seat-choice b'), '准备')
  await guest.goto(base + '/en/rooms')
  await guest.waitForSelector('#room-list a')
  assert.equal(await guest.locator('.hall-close').count(), 0)
  assert.ok((await api(host, { action: 'close', id: trial.id, closeVersion: await currentVersion(host,trial.id) })).ok())
  await checkParallelRooms(host)
  await checkRoomCode(host, guest)
  // With two active private matches the lobby offers a choice. No other
  // visitor sees the host's rooms. Only local players are used.
  const started = []
  for (const game of ['tycoon','junqi']) {
    const room = await (await api(host, { action: 'create', name: '南风', game, size: 4 })).json()
    const result = await api(host, { action: 'start', id: room.id, ticket: room.ticket })
    assert.equal(result.status(), 200)
    started.push(room)
    if (started.length === 1) {
      await host.goto(base + '/rooms')
      await host.waitForSelector('#room-list a[data-phase=playing]')
      await host.click('.hall-close')
      assert.match(await host.innerText('#ar-decision-message'), /本局进度将丢失/)
      await host.click('dialog.ar-decision [data-cancel]')
      assert.ok(await host.isVisible('#room-games [data-game=tycoon]'))
    }
  }
  await host.goto(base + '/rooms')
  await host.waitForSelector('#room-list .hall-row:nth-child(2) a')
  // Two existing rooms must still leave all game actions above the fold.
  const previousSize = host.viewportSize()
  for (const [width, height] of [[320, 568], [390, 844], [768, 640], [1429, 660]]) {
    await host.setViewportSize({ width, height })
    const fits = await host.evaluate(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const actions = [...document.querySelectorAll('.room-hall .room-action')]
      return (
        document.documentElement.scrollWidth <= innerWidth &&
        actions.length === 7 &&
        actions.every((button) => {
          const rect = button.getBoundingClientRect()
          return rect.height > 0 && rect.bottom <= innerHeight && rect.right <= innerWidth
        })
      )
    })
    assert.ok(fits, 'room lobby actions out of view at ' + width)
    if (width === 390) await shot(host, 'lobby-two-phone')
  }
  await host.setViewportSize(previousSize)
  await shot(host, 'lobby-two')
  await guest.goto(base + '/rooms')
  await guest.waitForSelector('#room-games > *')
  assert.equal(await guest.locator('#room-list a').count(), 0)
  for (const {id} of started) {
    const reset = await (await api(host, { action: 'reset', id, closeVersion: await currentVersion(host,id) })).json()
    assert.equal((await api(host, { action: 'close', id, closeVersion: reset.closeVersion })).status(), 200)
  }
  await host.goto(base + '/#game=mafia')
  await host.waitForSelector('.dock-card.active[data-game=mafia]')
  console.log('Shared navigation, search, guest limits and multiple rooms passed')
}

async function run() {
  const server = spawn(process.env.PYTHON || 'python3', ['-u', '-m', 'checks.mafia_fixtures'], {
    env,
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  let browser, host, guest
  try {
    await new Promise((ok, fail) => {
      server.stdout.on('data', (b) => {
        if (b.toString().includes(base)) ok()
      })
      server.on('exit', () => fail(Error('server stopped')))
      server.on('error', fail)
    })
    browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] })
    host = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await host.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text) => {
            window.copied = text
          },
        },
      })
    })
    guest = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    const outsider = await browser.newPage()
    const errors = []
    for (const p of [host, guest]) {
      p.setDefaultTimeout(9000)
      p.on('pageerror', (e) => {
        console.log(e.message)
        errors.push(e.message)
      })
      p.on('dialog', (dialog) => { errors.push('Unexpected browser dialog'); dialog.dismiss() })
    }
    await host.goto(base)
    await require('./owner.cjs')(host, env.ORBIT_OWNER_FILE)
    await host.click('[data-game=mafia]')
    await host.waitForSelector('#btn-rooms:visible')
    await host.waitForSelector('#account:visible')
    for (const width of [320, 390, 768, 1024, 1440]) {
      await host.setViewportSize({ width, height: 900 })
      assert.ok(await host.evaluate(() => document.body.scrollWidth <= innerWidth), 'hub ' + width)
    }
    await shot(host, 'hub')
    await checkNavigation(host, guest)
    if (!process.env.ROOMS_FAST) await junqi(host, guest, browser, errors)
    if (process.env.ROOMS_JUNQI_ONLY) return
    await host.click('[data-game=tank]')
    assert.ok(await host.isVisible('#btn-rooms span'))
    await host.route('**/api/voice?game=mafia', route => route.fulfill({ json: {enabled:true, online:true} }))
    await host.click('[data-game=mafia]')
    await host.click('#btn-launch')
    await host.waitForSelector('#btn-rooms')
    await host.waitForSelector('footer #btn-voice')
    await widths(host, 'mafia', 'entry')
    const board = await host.locator('#council-table').elementHandle()
    const profile = await api(host, {
      name: '一帆', avatar: 'custom', pixels: Buffer.alloc(160 * 160 * 4, 255).toString('base64'),
    }, '/api/member/owner-profile')
    assert.ok(profile.ok())
    const photo = '/api/avatars/' + (await profile.json()).avatar + '.png'
    await host.click('#btn-rooms')
    await host.waitForSelector('#room-panel [data-model=B]')
    await host.waitForSelector('nav #btn-voice')
    assert.equal(await host.locator('#btn-voice').count(), 1)
    const id = new URL(host.url()).searchParams.get('room')
    assert.ok(id)
    assert.equal(new URL(host.url()).pathname, '/games/mafia')
    await host.click('#edit-lineup')
    assert.ok(await host.isDisabled('[data-more=wolves]'))
    await host.click('[data-more=villagers]')
    assert.ok(await host.isDisabled('[data-more=villagers]'))
    assert.match(await host.innerText('.lineup-rule'), /标准暗牌/)
    await host.click('#lineup-apply')
    // The old and new lineups share the same win rule. Wait for the room
    // response to update the actual seat counts before inspecting the card.
    await host.waitForSelector('#core-potions:text("3 村民")')
    await host.waitForSelector('#phase-pill:text("屠边")')
    await host.hover('#core-stats')
    await host.waitForSelector('#table-lineup:visible')
    assert.match(await host.innerText('#table-lineup'),/6 人自定义局/)
    assert.deepEqual(await host.locator('#table-lineup .deck-counts b').allTextContents(), ['2','3','1'])
    assert.equal(await host.locator('#table-lineup .deck-roles').count(), 1)
    await host.keyboard.press('Escape')
    await host.click('#rules')
    await host.waitForSelector('#thought-body:has-text("3 村民")')
    assert.match(await host.innerText('#thought-body'), /出局不翻牌/)
    await host.click('[data-close=thought-modal]')
    for (const n of [8, 12, 6]) {
      await host.click('.room-sizes [data-size="' + n + '"]')
      await host.waitForFunction((n) => document.querySelectorAll('#table-seats .seat-art :is(canvas,.profile-photo)').length === n, n)
      if (n === 8) {
        await host.click('#edit-lineup')
        await host.click('[data-more=wolves]')
        assert.ok(await host.isDisabled('[data-more=wolves]'))
        await host.click('#lineup-reset')
        assert.equal(await host.innerText('#count-wolves'), '2')
        await host.click('[data-more=wolves]')
        await shot(host, 'mafia-lineup')
        await host.setViewportSize({ width: 390, height: 844 })
        await host.waitForTimeout(450)
        await shot(host, 'mafia-lineup-mobile')
        await host.click('#lineup-apply')
        await host.waitForSelector('#core-potions:text("3 狼人")')
        await host.setViewportSize({ width: 1440, height: 900 })
        await host.waitForTimeout(650)
        await shot(host, 'mafia-lineup-lobby')
      }
      if (n === 12) {
        await shot(host, 'mafia-twelve')
        await pick(host, 'C', 'flyingrtx', 'dashscope:qwen3-35b-a3b')
        await pick(host, 'L', 'flyingrtx', 'dashscope:qwen3-35b-a3b')
        const { seats } = await (await api(host, { action: 'read', id })).json()
        await host.click('#room-panel [data-model=L]')
        await host.fill('.mp-search', 'qwen')
        // Two enabled routes for the same version use one button with both seats.
        assert.equal(await host.locator('.mp-m-btn').count(), 1)
        assert.equal(await host.locator('.mp-m-btn.in-use').count(), 1)
        const badges = host.locator('.mp-m-btn.active .mp-seat')
        assert.deepEqual(await badges.evaluateAll(els => els.map(el => el.textContent.replace('✓', '').trim())),
          ['C', 'L'].map(s => seats[s].position + ' ' + seats[s].name))
        assert.equal(await host.innerText('.mp-seat[aria-current] b'), '12 号')
        await host.fill('.mp-search', '')
        assert.equal(await host.locator('[data-mp=pick][data-key=local]').count(), 0)
        await host.click('[data-mp=close]')
      }
    }
    assert.ok(await board.evaluate((b) => b === document.querySelector('#council-table')))
    await host.click('#table-seats [data-seat=C]')
    await host.waitForSelector('#shared-model-picker:visible')
    assert.equal(await host.locator('.mp-m-btn.active .mp-seat').count(), 1)
    await shot(host, 'mafia-picker')
    await host.click('[data-mp=pick][data-key="openai|gpt-6-luna"]')
    await host.waitForSelector('#room-panel [data-model=C] i[style*=openai]')
    await pick(host, 'D', 'gemini', 'gemini-3.5-flash-lite')
    await pick(host, 'E', 'flyingrtx', 'hy4-flash')
    await pick(host, 'F', 'flyingrtx', 'glm-5.4')
    await host.click('[data-room=rename]')
    await host.fill('#rename-seat input', '南风')
    await host.click('#rename-seat button:first-of-type')
    await host.getByText('南风', { exact: true }).first().waitFor()
    await host.click('[data-side=B] [data-room=reserve]')
    await host.waitForSelector('[data-side=B] [data-room=copy]')
    await host.click('#room-panel [data-model=D]')
    assert.equal(await host.locator('[data-mp=pick][data-key=local] .mp-seat').count(), 0)
    await host.click('[data-mp=close]')
    assert.ok(await host.isDisabled('#room-go'))
    await host.waitForTimeout(900)
    await shot(host, 'mafia-reserved')
    await widths(host, 'mafia', 'owner')
    await host.click('[data-side=B] [data-room=copy]')
    const invitation = await host.evaluate(() => window.copied)
    assert.ok(invitation.startsWith(base + '/games/mafia?room=' + id + '#invite='))
    await guest.goto(invitation.replace('/games/mafia?room=', '/rooms?id='))
    await guest.waitForSelector('#take-seat input')
    await guest.goto(base + '/rooms')
    await guest.click('#join-room')
    await guest.fill('#join-form input', invitation)
    await guest.click('#join-form button')
    await guest.fill('#take-seat input', '七七')
    await guest.waitForTimeout(750)
    await shot(guest, 'mafia-invite')
    await guest.click('#room-go')
    await guest.waitForSelector('[data-room=ready]')
    assert.equal(new URL(guest.url()).pathname, '/games/mafia')
    assert.ok(!guest.url().includes('#invite'))
    await host.waitForSelector('[data-side=B] [data-room=remove]')
    assert.equal(await guest.locator('#room-panel [data-model]').count(), 0)
    assert.equal(await guest.locator('#edit-lineup').count(), 0)
    await guest.click('[data-room=ready]')
    await host.waitForSelector('[data-room=start]:enabled')
    await host.click('#edit-lineup')
    await host.click('[data-special=witch]')
    await host.click('[data-special=hunter]')
    await host.click('#lineup-apply')
    await host.waitForSelector('[data-room=start]:disabled')
    await guest.waitForSelector('#core-potions:text("猎人")')
    await guest.tap('#core-stats')
    await guest.waitForSelector('#table-lineup:visible')
    assert.equal(await guest.innerText('#table-lineup .deck-roles'), '预言家 · 猎人')
    await guest.tap('#core-stats')
    assert.ok(await guest.isHidden('#table-lineup'))
    await guest.click('[data-room=ready]')
    await host.waitForSelector('[data-room=start]:enabled')
    for (const p of [host, guest]) {
      await noSeatCodes(p)
      assert.equal(await p.getAttribute('#table-seats [data-seat=A] .profile-photo', 'src'), photo)
      assert.equal(await p.locator('#room-panel select:not(#room-count)').count(), 0)
      assert.equal(await p.locator('#room-count').count(), p === host ? 1 : 0)
      assert.equal(await p.locator('#room-panel .model-logo').count(), 4)
    }
    await host.waitForSelector('#toast', { state: 'hidden' })
    await shot(host, 'mafia-lobby')
    await shot(guest, 'mafia-mobile')
    await pick(host, 'C', 'flyingrtx', 'dashscope:qwen3-35b-a3b')
    await guest.getByText('准备', { exact: true }).waitFor()
    await guest.goto(base + '/games/mafia')
    await guest.getByTitle('返回对局').click()
    await guest.waitForSelector('[data-room=ready]')
    assert.equal(new URL(guest.url()).searchParams.get('room'), id)
    await guest.click('[data-room=ready]')
    for (const action of ['start', 'model', 'reset', 'remove', 'size', 'swap', 'lineup']) {
      assert.equal((await api(guest, { action, id })).status(), 403)
    }
    assert.equal((await api(guest, { action: 'play' }, '/api/games/mafia/control')).status(), 403)
    await outsider.goto(base + '/rooms#lobby')
    await outsider.click('#join-room')
    await outsider.fill('#join-key', await host.innerText('.room-top h2 small'))
    await outsider.click('#watch-apply')
    await outsider.fill('#watch-form input','观战好友')
    await outsider.click('#watch-form button')
    await host.click('[data-room=members]')
    await host.click('[data-decision=allow]')
    await outsider.waitForSelector('#watch-room p:text("等待开局")')
    await shot(host, 'audience')
    await host.click('.room-members header button')
    await host.click('[data-room=start]:enabled')
    await host.waitForSelector('#council-table[data-action=dusk]')
    assert.equal(await host.textContent('#twilight span'), '天黑请闭眼')
    assert.ok(await host.isVisible('#btn-sound') && await host.isVisible('#btn-director'))
    await guest.waitForSelector('body[data-room=playing]')
    assert.equal(
      (await api(outsider, { id, action: 'join', invite: invitation.split('#invite=')[1], name: 'late' })).status(),
      403,
    )
    await guest.reload()
    await guest.waitForSelector('body[data-room=playing]')
    await outsider.waitForSelector('#watch-room li')
    await host.click('#room-members')
    await host.click('[data-decision=remove]')
    await host.click('.room-members header button')
    await outsider.waitForSelector('#watch-room p:text("观战未获准或已结束")')
    await host.waitForTimeout(400)
    assert.ok(await board.evaluate((b) => b === document.querySelector('#council-table')))
    await shot(host, 'mafia-playing')
    await shot(guest, 'mafia-mobile-playing')
    await host.waitForSelector('#council-table:not([data-action])')
    await host.click('#table-seats [data-seat=C]')
    await host.waitForSelector('.seat-journal:visible')
    await host.click('.lens-actions button:first-child')
    await host.fill('#my-notes [data-player=C] input', '留意今天的发言')
    await host.selectOption('#my-notes [data-player=C] select', '可疑')
    await host.click('#my-notes header button')
    await host.reload()
    await host.click('.my-role button')
    assert.equal(await host.textContent('[data-mark-seat=C]'), '疑')
    assert.equal(await guest.textContent('[data-mark-seat=C]'), '?')
    assert.equal(await host.inputValue('#my-notes [data-player=C] input'), '留意今天的发言')
    assert.equal(await host.inputValue('#my-notes [data-player=C] select'), '可疑')
    await host.click('#my-notes header button')
    const actions = { A: 0, B: 0 }
    let speech = false
    for (let i = 0; i < 420; ++i) {
      if (await host.locator('body[data-room=finished]').count()) break
      for (const [p, seat] of [
        [host, 'A'],
        [guest, 'B'],
      ]) {
        if (!(await p.locator('#move').count())) continue
        const view = await (await api(p, { action: 'read', id })).json()
        assert.equal(view.me, seat)
        assert.ok(!('seed' in view.state) && !view.answers && !view.options && !view.invite)
        if (!view.prompt) continue
        // A ballot animation can still be showing the previous form while the
        // server is already asking this player to defend a tie.
        await p.waitForFunction(ticket => document.querySelector('#room-actions:not([inert]) #move')?.dataset.ticket === ticket, view.prompt.ticket)
        assert.equal(await p.innerText('.seat-node.mine #seat-turn'), '轮到你')
        const choice = Object.keys(view.prompt.choices)[0] || ''
        const text = view.state.phase === 'day_speech' && view.prompt.text ? '我先听听后面的发言，\n今天别急着跟票。' : ''
        if (text) {
          await p.fill('#move [name=text]', text)
          if (!speech) {
            await p.reload()
            await p.waitForSelector('#move [name=text]')
            assert.equal(await p.inputValue('#move [name=text]'), text)
            await p.click('#table-seats [data-seat=C]')
            await p.click('.lens-actions button:last-child')
            assert.match(await p.inputValue('#move [name=text]'), /@/)
            await shot(p, 'speech')
          }
          speech = true
        }
        await noSeatCodes(p)
        const automatic = p.locator('#move input[type=hidden][name=choice]')
        if (await automatic.count()) {
          assert.equal(await automatic.inputValue(), choice)
        } else if (choice) {
          await p.locator('#move label').first().click()
          if (view.state.phase === 'day_vote') await shot(p, 'vote-' + seat)
        }
        const acted = p.waitForResponse(res => res.url() === base + '/api/rooms' &&
          res.request().postDataJSON().action === 'act' && res.request().postDataJSON().ticket === view.prompt.ticket)
        await p.click('#move .gold')
        assert.ok((await acted).ok())
        const duplicate = await api(p, { id, action: 'act', ticket: view.prompt.ticket, choice, text })
        assert.equal(duplicate.status(), 400)
        actions[seat]++
      }
      await host.waitForTimeout(260)
    }
    await guest.waitForSelector('body[data-room=finished]')
    for (const p of [host, guest]) {
      await p.waitForSelector('#report[open]')
      assert.equal(await p.locator('.report-player').count(), 6)
      assert.ok((await p.getAttribute('.report-player:has-text("南风") .report-face', 'style')).includes(photo))
      assert.ok(await p.isVisible('#report-replay'))
      assert.ok(await p.isVisible('#report-again'))
      assert.ok(await p.isVisible('#report-chat'))
      await p.click('#report-back')
      assert.ok(await p.isVisible('#room-replay'))
      assert.ok(await p.isVisible('#room-again'))
      assert.ok(await p.isVisible('#room-discuss'))
    }
    await noSeatCodes(host)
    await noSeatCodes(guest)
    await shot(host, 'finished')
    console.log('mafia complete', actions)
    // HTTP over LAN lacks randomUUID, unlike the localhost test origin.
    await host.evaluate(() => Object.defineProperty(crypto, 'randomUUID', {value: undefined, configurable: true}))
    await host.click('#room-discuss')
    assert.ok(await host.isDisabled('#council-chat form button'))
    await host.selectOption('#council-chat select','C')
    await host.fill('#council-chat input', '第一天你投了谁？')
    const question = host.waitForRequest(req => req.url() === base + '/api/rooms' && req.postDataJSON().action === 'discuss')
    await host.click('#council-chat form button')
    assert.match((await question).postDataJSON().request_id, /^[a-zA-Z0-9_-]{8,64}$/)
    await host.evaluate(() => { delete crypto.randomUUID })
    await host.waitForSelector('#council-chat li:has-text("fixture")')
    await guest.waitForSelector('#room-discuss.unread')
    await guest.click('#room-discuss')
    await guest.waitForSelector('#council-chat li:has-text("第一天你投了谁")')
    await guest.fill('#council-chat input', '我也想复盘这一票。')
    await guest.click('#council-chat form button')
    await host.waitForSelector('#council-chat li:has-text("我也想复盘")')
    await host.click('#council-chat .chat-mention[data-chat-target=B]')
    assert.equal(await host.inputValue('#council-chat select'), 'B')
    assert.match(await host.innerText('#council-chat .chat-budget'), /11/)
    for (const p of [host, guest]) {
      const chat = p.locator('#council-chat')
      assert.equal(await chat.locator('.chat-role').count(), 4)
      assert.ok(await chat.evaluate(d => {
        const form = d.querySelector('form')
        return d.scrollWidth === d.clientWidth && form.scrollWidth === form.clientWidth &&
          form.getBoundingClientRect().bottom <= innerHeight
      }))
    }
    await shot(guest, 'discussion-phone')
    await shot(host, 'discussion')
    for (const p of [host,guest]) await p.click('#council-chat header button')
    await guest.click('#room-again')
    await host.waitForSelector('#room-again:enabled')
    await guest.click('#room-replay')
    await guest.waitForSelector('#exit-replay:visible')
    const replay = new URL(guest.url()).searchParams.get('match')
    assert.ok(Number(replay) < 0)
    assert.equal((await outsider.request.get(base + '/api/games/mafia/frame?id=' + replay + '&turn=0')).status(), 404)
    await host.click('#btn-matches')
    await host.waitForSelector('#matches-body [data-replay="' + replay + '"]')
    await host.click('#matches-modal .ar-modal-close')
    const matchBefore = (await (await api(host, { action: 'read', id })).json()).match
    await host.click('#room-again')
    await host.waitForSelector('body[data-room=playing]')
    const restarted = await (await api(host, { action: 'read', id })).json()
    assert.notEqual(restarted.match, matchBefore)
    assert.equal(restarted.seats.B.name, '七七')
    await host.click('#room-reset')
    await host.click('dialog.ar-decision [data-accept]')
    await host.click('[data-room=close]')
    await host.click('dialog.ar-decision [data-accept]')
    await host.waitForSelector('#btn-rooms:visible')
    await guest.reload()
    await guest.waitForSelector('#exit-replay:visible')
    await guest.click('#btn-live')
    await guest.waitForSelector('#report[open]')
    assert.equal(await guest.locator('.report-player').count(), 6)
    assert.equal(await guest.isVisible('#report-again'), false)
    await guest.click('#report-chat')
    await guest.waitForSelector('#council-chat li:has-text("我也想复盘")')
    assert.equal(await guest.locator('#council-chat input').count(), 0)
    assert.equal(await guest.locator('#council-chat .chat-mention').count(), 0)
    assert.equal(await guest.locator('#council-chat .chat-message > .portrait').count(), 4)
    await guest.goto(base)
    await host.goto(base + '/games/tycoon')
    await host.waitForSelector('#roll')
    await widths(host, 'tycoon', 'entry')
    const canvas = await host.locator('#world').elementHandle()
    await host.click('#practice')
    await host.waitForSelector('#room-panel [data-model=B]')
    assert.ok(await canvas.evaluate((c) => c === document.querySelector('#world')))
    const bay = new URL(host.url()).searchParams.get('room')
    assert.equal(new URL(host.url()).pathname, '/games/tycoon')
    await host.click('.room-sizes [data-size="3"]')
    await host.waitForFunction(() => document.querySelectorAll('#room-panel .chair').length === 3)
    await host.click('.room-sizes [data-size="4"]')
    await host.waitForFunction(() => document.querySelectorAll('#room-panel .chair').length === 4)
    await host.click('#room-panel [data-model=B]')
    await host.click('[data-mp=seat][data-index="0"]')
    await host.waitForSelector('#room-panel [data-model=A]')
    await pick(host, 'C', 'openai', 'gpt-6-luna')
    await pick(host, 'D', 'gemini', 'gemini-3.5-flash-lite')
    await host.click('[data-side=A] [data-room=reserve]')
    await host.waitForSelector('[data-side=A] [data-room=copy]')
    await host.waitForTimeout(750)
    await shot(host, 'tycoon-lobby')
    await widths(host, 'tycoon', 'owner')
    await host.click('[data-side=A] [data-room=copy]')
    const link = await host.evaluate(() => window.copied)
    assert.ok(link.startsWith(base + '/games/tycoon?room=' + bay + '#invite='))
    await guest.goto(link)
    await guest.fill('#take-seat input', '阿七')
    await guest.click('#room-go')
    await guest.waitForSelector('#room-panel [data-room=ready]')
    await guest.click('#room-exit')
    await guest.getByText('返回对局', { exact: true }).click()
    await guest.waitForSelector('#room-panel [data-room=ready]')
    await host.waitForSelector('[data-side=A] [data-room=remove]')
    await localOnly(host, bay)
    await host.click('.room-sizes [data-size="2"]')
    await guest.waitForFunction(() => document.querySelectorAll('#room-panel .chair').length === 2)
    await guest.click('[data-room=ready]')
    await host.click('[data-room=start]:enabled')
    await guest.waitForSelector('#roll')
    assert.ok(await canvas.evaluate((c) => c === document.querySelector('#world')))
    await guest.click('#roll')
    await guest.waitForSelector('#deal [data-key]')
    await shot(guest, 'tycoon-mobile')
    await guest.locator('#deal [data-key]').first().click()
    await host.click('#roll')
    await host.waitForSelector('#deal [data-key]')
    await shot(host, 'tycoon-deal')
    await host.locator('#deal [data-key]').last().click()
    await guest.waitForSelector('#roll')
    await host.waitForSelector('#deal', { state: 'hidden' })
    await host.waitForTimeout(1000)
    await shot(host, 'tycoon-playing')
    await noSeatCodes(host)
    await noSeatCodes(guest)
    await guest.click('a[href="/rooms#lobby"]')
    await guest.waitForSelector('#room-list .hall-room')
    await shot(guest, 'lobby-rejoin')
    await guest.goto(base + '/history')
    await guest.waitForSelector('#account:visible')
    await guest.click('#btn-rooms')
    await guest.waitForSelector('#roll')
    assert.equal(new URL(guest.url()).searchParams.get('room'), bay)
    await host.click('#room-reset')
    await host.click('dialog.ar-decision [data-accept]')
    await host.click('[data-room=close]')
    await host.click('dialog.ar-decision [data-accept]')
    await host.waitForSelector('#practice:visible')
    await host.goto(base + '/#game=mafia')
    await host.waitForSelector('.dock-card.active[data-game=mafia]')
    await host.click('#btn-rooms')
    await host.click('#room-games [data-game=tycoon]')
    await host.waitForSelector('#room-panel [data-model=B]')
    assert.equal(new URL(host.url()).pathname, '/games/tycoon')
    await host.click('.room-sizes [data-size="2"]')
    await host.waitForFunction(() => document.querySelectorAll('#room-panel .chair').length === 2)
    await host.click('[data-room=start]')
    await host.click('#roll')
    await host.locator('#deal [data-key]').first().click()
    await host.waitForSelector('#roll')
    await host.waitForFunction(() => document.querySelectorAll('#log .entry').length === 2)
    await host.waitForSelector('#roll')
    await noSeatCodes(host)
    await host.click('#room-reset')
    await host.click('dialog.ar-decision [data-accept]')
    await host.click('[data-room=close]')
    await host.click('dialog.ar-decision [data-accept]')
    await host.goto(base + '/rooms#lobby')
    await host.click('#room-last')
    await host.click('[data-quick=tycoon]')
    await host.waitForSelector('body[data-room=playing]')
    const quick = new URL(host.url()).searchParams.get('room')
    const previous = await (await api(host, {action:'read',id:quick})).json()
    assert.equal(Object.keys(previous.seats).length, 2)
    assert.deepEqual(errors, [])
    console.log('room checks passed')
  } catch (e) {
    console.log(e.message)
    if (host) await shot(host, 'error')
    if (guest) await shot(guest, 'error-guest')
    throw e
  } finally {
    server.kill()
    try {
      await browser?.close()
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
