// No provider credentials or network. Exercise the action engine including
// interactions that may never arise in the recorded free-play experiment.
const assert = require('node:assert/strict')
const test = require('node:test')
const engine = import('../public/games/wilds/origins.js')
const idle = { act: 'wait' }
function step(sim, ...actions) {
  const { world: w, actors } = sim
  return engine.then(({ enact }) =>
    enact(
      w,
      actors,
      actors.map((_, i) => actions[i] || idle),
      w.turnCount + 1,
    ),
  )
}
test('local observations, memories and speech are personal', async () => {
  const { origins, dailyView, names } = await engine
  const sim = origins(),
    { world: w, actors } = sim
  assert.equal(new Set(names).size, 6)
  assert.equal(w.owners.size, 0)
  for (const p of actors) {
    const before = dailyView(w, actors, p)
    assert.deepEqual(before.记忆, [])
    assert.deepEqual(before.昨日行动, [])
    assert.deepEqual(before.亲历, [])
    assert.equal(before.天气预报.length, 5)
    assert(!JSON.stringify(before).includes('木堆'))
  }
  const [a, b, c] = actors
  c.x = 60.5
  b.x = a.x + 1
  b.z = a.z
  await step(sim, {
    act: 'wait',
    whisper: '私聊内容',
    whisper_to: b.name,
    say: '近处的话',
    self_note: '自己记得',
    sign: '树下',
  })
  assert.match(JSON.stringify(dailyView(w, actors, b)), /私聊内容/)
  assert.doesNotMatch(JSON.stringify(dailyView(w, actors, b)), /自己记得/)
  assert.doesNotMatch(JSON.stringify(dailyView(w, actors, c)), /私聊内容|近处的话|树下|自己记得/)
  await step(sim, { act: 'gather', mat: '木', at: [100, 80] })
  assert.equal(dailyView(w, actors, a).失败.at(-1).act, 'gather')
  assert.equal(dailyView(w, actors, b).失败.length, 0)
})
test('gifts and dropped goods conserve inventory, music travels locally', async () => {
  const { origins } = await engine
  const { B } = await import('../public/games/wilds/world.js')
  const sim = origins(),
    [a, b, c] = sim.actors
  b.x = a.x + 1
  b.z = a.z
  c.x = 70.5
  await step(sim, { act: 'give', mat: '木', count: 2, to: b.name })
  assert.deepEqual([a.bag[B.wood], b.bag[B.wood], a.given], [2, 6, 2])
  await step(sim, { act: 'drop', mat: '木', count: 2 })
  await step(sim, { act: 'play', tune: '123' }, { act: 'take', mat: '木', count: 2 })
  assert.deepEqual([a.bag[B.wood], b.bag[B.wood], sim.world.eco.drops.length], [0, 8, 0])
  assert.equal(b.heard.at(-1).text, '♪123')
  assert.equal(c.heard.length, 0)
  await step(sim, idle, { act: 'craft', mat: '瓦' })
  assert.deepEqual([b.bag[B.tile], b.bag[B.brick], b.bag[B.wood]], [2, 2, 7])
})
test('throwing transfers one object, with collision, rebound and pickup', async () => {
  const { origins } = await engine
  const { B } = await import('../public/games/wilds/world.js')
  const { Z } = await import('../public/games/wilds/perception.js')
  const sim = origins(),
    [p, q] = sim.actors,
    e = sim.world.eco
  await step(sim, { act: 'throw', mat: '石', at: [10, 0], lift: 1 })
  assert.equal(p.bag[B.brick], 3)
  assert.equal(e.flying.length, 0)
  assert.deepEqual(e.drops[0].at, [9, 0])
  q.x = 9.5
  q.z = Z + 0.5
  await step(sim, { act: 'idle' }, { act: 'take', mat: '石', count: 1 })
  assert.equal(e.drops.length, 0)
  assert.equal(q.bag[B.brick], 5)
  assert.equal(p.history.at(-1).failure, undefined)
  const ocean = origins(),
    a = ocean.actors[0]
  Object.assign(a, { x: -103.5, z: Z - 117.5, y: 14 })
  await step(ocean, { act: 'throw', mat: '石', at: [-73, -118], lift: 0 })
  assert.match(a.result, /触水反弹/)
  assert.equal(ocean.world.eco.drops.length, 1)
  assert.equal(a.bag[B.brick], 3)
})
test('weather and resources evolve independently over 500 phases', async () => {
  const { origins, climate } = await engine
  const sim = origins(),
    { world: w, actors } = sim
  const patches = w.island.patches.length
  const seasons = new Set(),
    levels = new Set()
  let snow = false
  await step(sim, { act: 'plant' }, { act: 'light' })
  assert.equal(w.island.patches.length, patches + 1)
  assert.equal(actors[0].fresh.length, 0)
  assert.equal(actors[1].job.n, 1)
  for (let n = 2; n <= 500; n++) {
    const weather = climate(w.seed, n)
    assert.deepEqual(weather, w.island.weather)
    seasons.add(weather.season)
    levels.add(w.eco.water)
    snow ||= w.eco.snow > 0
    await step(sim)
  }
  assert.equal(seasons.size, 4)
  assert(levels.size > 1 && snow && w.eco.births && w.eco.deaths && w.eco.animalsFed)
  assert.equal(w.eco.fires.length, 0)
  assert.equal(w.chat.length, 0)
  assert.equal(w.owners.size, 0)
  assert(actors.every((p) => p.fresh.length === 0 && p.discovered.size === 1))
})
test('relative senses contain only local samples, including movement and occlusion', async () => {
  const { origins } = await engine
  const { sense } = await import('../public/games/wilds/senses.js')
  const { Z, grid } = await import('../public/games/wilds/perception.js')
  const { B, skyLight } = await import('../public/games/wilds/world.js')
  const sim = origins(),
    { world: w, actors } = sim,
    [p, q] = actors
  const first = sense(w, actors, p)
  assert.equal(first.直射光.length, 4)
  assert.notDeepEqual(skyLight(8).direction, skyLight(17).direction)
  assert(!('pose' in first || '第几天' in first || '季节' in first || '结果' in first))
  assert.deepEqual(first.人[0], [q.name, -2, 3])
  const y = w.base(3, Z + 1)
  const wall = [y + 1, y + 2].map((h) => [h, w.get(3, h, Z + 1)])
  for (const [h] of wall) w.set(3, h, Z + 1, B.wood)
  assert(!sense(w, actors, p).人?.some(([name]) => name === q.name))
  for (const [h, material] of wall) w.set(3, h, Z + 1, material)
  assert.deepEqual(sense(w, actors, p).人, first.人)
  await step(
    sim,
    { act: 'throw', mat: '木', at: [14, 0], lift: 2 },
    { act: 'wait', whisper: '只有两人', whisper_to: p.name },
  )
  assert(sense(w, actors, p).物体经过.length > 1)
  assert.doesNotMatch(JSON.stringify(sense(w, actors, p)), /只有两人/)
  Object.assign(p, { x: 106.5, z: Z - 117.5, y: 14 })
  await step(sim, { act: 'stride', at: [90, 0] })
  assert.deepEqual(grid(p), [107, -118])
  await step(sim, { act: 'stride', at: [90, 0] })
  assert.deepEqual(grid(p), [107, -118])
  assert.equal(sense(w, actors, p).人, undefined)
  await step(sim, { act: 'stride', at: [-7, 0] })
  assert.deepEqual(grid(p), [101, -118])
  assert(!JSON.stringify(sense(w, actors, p)).includes('107,-118'))
  await step(sim, { act: 'stride', at: [0, -15] })
  assert.deepEqual(grid(p), [101, -120])
  assert(!sense(w, actors, p).四周.some(([, dz]) => dz < 0))
})
test('public replay requires six actions per phase and excludes private material', async () => {
  const { origins, names, originSeed, enact } = await engine
  const { default: r } = await import('../public/games/wilds/origins-record.js')
  assert.deepEqual(r.names, names)
  assert.equal(r.seed, originSeed)
  assert.equal(r.days, 100)
  assert.equal(r.turns.length, r.days * 5)
  const { world: w, actors } = origins()
  for (const [i, row] of r.turns.entries()) {
    assert.equal(row.length, names.length)
    for (const d of row) {
      assert(d.act && d.act !== 'missing')
      for (const key of ['impressions', 'memory', 'self_note', 'whisper', 'whisper_to', 'note', 'plan'])
        assert(!(key in d))
    }
    enact(w, actors, row, i + 1)
  }
  for (const p of actors) {
    assert(Number.isFinite(p.x + p.y + p.z))
    assert.equal(p.history.length, r.turns.length)
    assert.equal(
      p.history.reduce((n, h) => n + h.distance, 0),
      p.trail.length - 1,
    )
    assert(p.bag.every((n) => Number.isInteger(n) && n >= 0))
  }
})
test('agent continuation uses the original physical world and public actions only', async () => {
  const { origins, names, enact } = await engine
  const { default: base } = await import('../public/games/wilds/origins-record.js')
  const { default: branch } = await import('../public/games/wilds/agents-record.js')
  assert.deepEqual(branch.names, names)
  assert.equal(branch.start, base.turns.length)
  assert.equal(branch.seed, base.seed)
  assert(branch.turns.length >= 15)
  assert.equal(branch.turns.length, branch.decisions.length)
  const { world: w, actors } = origins()
  for (const row of [...base.turns, ...branch.turns]) {
    assert.equal(row.length, 6)
    for (const d of row)
      for (const key of [
        'goal',
        'interests',
        'remember',
        'whisper',
        'whisper_to',
        'impressions',
        'self_note',
      ])
        assert(!(key in d))
    enact(w, actors, row, w.turnCount + 1)
    if (w.turnCount === 501)
      assert(actors[5].heard.some((m) => m.turn === 501 && m.by === names[0] && m.text.includes('雪太大')))
    if (w.turnCount === 515)
      assert.deepEqual(
        actors.map((p) => p.trail.length - 1),
        [289, 184, 42, 368, 133, 212],
      )
  }
  assert(branch.decisions.every((row) => row.length === 6 && row.every((b) => typeof b === 'boolean')))
  assert.deepEqual(branch.decisions[1], [true, false, false, true, true, true])
})
test('mutual hearing needs a fresh decision, a real audience and public messages', async () => {
  const { origins } = await engine
  const { exchanges, decisionInbox } = await import('../public/games/wilds/chronicle.js')
  const sim = origins(),
    [a, b] = sim.actors
  const decisions = Array.from({ length: 5 }, (_, i) => sim.actors.map(() => i === 0 || i === 3))
  await step(sim, { act: 'play', tune: '31' })
  await step(sim, idle, { act: 'play', tune: '42' })
  await step(sim, { act: 'wait', whisper_to: b.name, whisper: '秘密' })
  assert.deepEqual(exchanges(sim.actors, decisions), [])
  assert.deepEqual(
    decisionInbox(b, 4, decisions).map((m) => m.text),
    ['♪31'],
  )
  await step(sim, idle, { act: 'play', tune: '42' })
  assert.deepEqual(
    exchanges(sim.actors, decisions).map((row) => row.map((m) => m.turn)),
    [[1, 4]],
  )
  a.x = 78.5
  await step(sim, idle, { act: 'play', tune: '46' })
  assert.equal(exchanges(sim.actors, decisions).length, 1)
})
test('retry index excludes preplanned repetitions and distinguishes people and verbs', async () => {
  const { retryHistory } = await import('../public/games/wilds/chronicle.js')
  const rows = ['plant', 'plant', 'take', 'plant', 'plant', 'plant'].map((act) => [{ act }, idle])
  const history = rows.map((_, i) => ({ failure: i === 3 ? undefined : {} }))
  const decisions = rows.map((_, i) => [i !== 1, true])
  assert.deepEqual(retryHistory(history, rows, decisions, 0), [null, null, null, 1, null, 4])
})
test('six distinct models have private lives and one decision each per day', async () => {
  const { default: r } = await import('../public/games/wilds/genesis-record.js')
  const { origins, enact } = await engine
  const { world, actors } = origins()
  assert.equal(new Set(r.models).size, 6)
  assert(r.models.every((m) => m.startsWith('mlx|') || m.endsWith(':free')))
  assert.equal(r.start, 0)
  assert.equal(r.turns.length, 500)
  for (const [k, row] of r.turns.entries()) {
    assert.equal(row.length, 6)
    assert.equal(r.decisions[k].length, 6)
    if (k % 5 === 0)
      for (let i = 0; i < 6; i++)
        assert.equal(r.decisions.slice(k, k + 5).filter((flags) => flags[i]).length, 1)
    for (const d of row)
      assert(
        Object.keys(d).every((key) =>
          [
            'act',
            'at',
            'count',
            'to',
            'boxes',
            'lift',
            'tune',
            'say',
            'shout',
            'sign',
            'eat',
            'mat',
          ].includes(key),
        ),
      )
    enact(world, actors, row, k + 1)
  }
  assert(actors.every((p) => p.history.length === 500 && p.bag.every((n) => Number.isInteger(n) && n >= 0)))
})
test('pickups track the original pile across partial takes and throwing', async () => {
  const { publicHistory } = await import('../public/games/wilds/chronicle.js')
  const { default: r } = await import('../public/games/wilds/genesis-record.js')
  const { pickups: pairs, readings } = publicHistory(r.turns.slice(0, 285), r)
  assert(readings.some(([a, b]) => a.turn === 134 && b.seen === 139 && b.turn === 248))
  assert.equal(new Set(readings.map(([, b]) => [b.by, b.text].join('/'))).size, readings.length)
  assert(readings.every(([a, b]) => a.by !== b.by && a.turn < b.seen && b.seen <= b.turn))
  assert.deepEqual(
    pairs.filter(([a]) => a.turn === 1).map(([, b]) => b.turn),
    [104, 100, 94],
  )
  const [thrown, taken] = pairs.find(([, b]) => b.turn === 109)
  assert.equal(thrown.turn, 107)
  assert.match(thrown.text, /抛出/)
  assert.equal(taken.by, '阿澈')
  assert.deepEqual(
    pairs[0].map((m) => m.turn),
    [126, 284],
  )
  assert(pairs.every(([a, b]) => a.by !== b.by))
})
test('live deliveries pair real transfers only with earlier audible public words', async () => {
  const { publicHistory } = await import('../public/games/wilds/chronicle.js')
  const { names } = await engine
  const give = { act: 'give', mat: '木', count: 1, to: names[1] }
  const turns = [
    [idle, { ...idle, shout: '先前' }],
    [idle, { ...idle, whisper: '不公开', whisper_to: names[0] }],
    [give, { ...idle, shout: '同时' }],
    [{ ...give, mat: '瓦' }, idle],
  ].map((row) => names.map((_, i) => row[i] || idle))
  const agents = { version: 'wilds-continuity-4216-v1', decisions: turns.map(() => names.map(() => true)) }
  const { deliveries } = publicHistory(turns, agents)
  assert.equal(deliveries.length, 1)
  const [[heard, gift]] = deliveries
  assert.equal(heard.text, '先前')
  assert.equal(gift.turn, 3)
  assert.equal(gift.by, names[0])
  assert.equal(gift.text, '送给' + names[1] + ' 1 份木')
  agents.decisions[2][0] = false
  assert.deepEqual(publicHistory(turns, agents).deliveries, [])
})
test('every resident decides for themselves before each sensory step', async () => {
  const { default: r } = await import('../public/games/wilds/senses-record.js')
  assert.equal(new Set(r.models).size, 6)
  assert(r.models.every((m) => m.startsWith('mlx|')))
  assert.equal(r.start, 0)
  assert(r.turns.length >= 25 && r.turns.length % 5 === 0)
  assert.equal(r.decisions.length, r.turns.length)
  for (const [k, row] of r.turns.entries()) {
    assert.equal(row.length, 6)
    assert.deepEqual(r.decisions[k], Array(6).fill(true))
    assert.doesNotMatch(JSON.stringify(row), /"sinbox"|"whisper(_to)?"|"pose"|"珍藏"|"记"|"回想"/)
    assert(row.every((a) => !['go', 'reach'].includes(a.act)))
  }
})
test('WorkBuddy recording has six independent seats and observable world conditions', async () => {
  const { default: record } = await import('../public/games/wilds/senses-kimi-record.js')
  const { analyse } = await import('../games/wilds/observations.mjs')
  assert.deepEqual(record.models, Array(6).fill('flyingrtx|workbuddy_4080:kimi-k3.2-flash'))
  assert.equal(new Set(record.names).size, 6)
  assert.equal(record.start, 0)
  assert(record.turns.length >= 25)
  assert.equal(record.decisions.length, record.turns.length)
  for (const [k, row] of record.turns.entries()) {
    assert.equal(row.length, 6)
    assert.deepEqual(record.decisions[k], Array(6).fill(true))
    assert.doesNotMatch(JSON.stringify(row), /"whisper(_to)?"|"pose"|"珍藏"|"记"|"回想"|"未执行"/)
  }
  const { totals, conditions, pickups } = analyse({
    ...record,
    turns: record.turns.slice(0, 25),
    decisions: record.decisions.slice(0, 25),
  })
  assert.equal(totals.decisions, 150)
  assert.equal(conditions[2].firesBefore, 3)
  assert.equal(conditions[2].firesAfter, 0)
  assert.equal(conditions[3].firesBefore, 0)
  assert(conditions[3].speech.some((s) => s.by === '阿澈' && s.text.includes('火还在')))
  assert.equal(conditions[13].firesAfter, 1)
  assert.equal(pickups.length, 5)
})
if (!process.env.LOGIC_ONLY)
  test('desktop and mobile six-player replay, independent of model endpoints', async () => {
    const { spawn } = require('node:child_process')
    const { once } = require('node:events')
    const { chromium } = require('playwright')
    const { default: record } = await import('../public/games/wilds/origins-record.js')
    const server = spawn(process.env.PYTHON || 'python3', ['-m', 'games.wilds', '--port', '0'], {
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    let browser
    try {
      const url = (await once(server.stdout, 'data'))[0].toString().trim()
      browser = await chromium.launch({ channel: 'chrome' })
      for (const mobile of [false, true]) {
        const page = await browser.newPage({
          viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
          isMobile: mobile,
          hasTouch: mobile,
        })
        const errors = []
        page.setDefaultTimeout(11000)
        page.on('pageerror', (e) => errors.push(e.message))
        page.on('console', (m) => {
          if (m.type() === 'error') errors.push(m.text().slice(-200))
        })
        page.on('request', (r) => {
          if (r.method() === 'POST') errors.push('unexpected POST')
        })
        await page.goto(url + '?experiment=origins&day=35&phase=3&follow=2')
        await page.waitForSelector('#loading', { state: 'hidden' })
        assert.equal(await page.locator('#seats button').count(), 6)
        assert.equal(await page.locator('#tags button').count(), 6)
        assert.match(await page.innerText('#excerpt'), /南星，你还好吗.*南星、石青听见了/)
        assert(await page.locator('.reel').evaluate((el) => el.scrollWidth <= el.clientWidth))
        await page.click('#annals')
        await page.selectOption('#book select:first-child', '留字')
        assert.match(await page.locator('#book .events button').first().innerText(), /安静处.*D3 南星/s)
        await page.selectOption('#book select:first-child', '点名或走近')
        await page.locator('#book .events button').filter({ hasText: '小心别着凉' }).first().click()
        assert.equal(await page.inputValue('#seek'), '40')
        assert.match(await page.innerText('#excerpt'), /岚舟听见了/)
        await page.click('#seats button:last-child')
        assert.match(await page.innerText('#excerpt'), /^石青/)
        await page.click('#nextEvent')
        assert(+(await page.inputValue('#seek')) > 40)
        await page.focus('#seek')
        await page.keyboard.press('End')
        assert.equal(+(await page.inputValue('#seek')), record.turns.length)
        await page.click('#fieldMap')
        for (const title of ['足迹', '人物', '往来', '四季']) {
          await page.locator('#book .sections button').filter({ hasText: title }).click()
          assert(await page.locator('#sheet').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
        }
        assert.equal(await page.locator('#book table tr').count(), 1 + Math.ceil(record.days / 25))
        await page.click('#close')
        await page.click('#rate')
        await page.click('#roll')
        await page.waitForFunction(() => Number(document.getElementById('seek').value) === 2)
        await page.click('#roll')
        assert.equal(await page.innerText('#roll'), '播放')
        await page.goto(url + '?experiment=agents&view=agents&day=101&phase=2')
        await page.waitForSelector('#book .decisions')
        assert.equal(await page.locator('#book .decisions [data-choice=now]').count(), 28)
        assert.equal(await page.locator('#book .decisions [data-choice=prior]').count(), 2)
        assert(await page.locator('#sheet').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
        await page.click('[aria-label="下一天记录"]')
        assert.match(await page.innerText('.dayPicker'), /102/)
        await page.click('[aria-label="上一天记录"]')
        await page.locator('#book .decisions tr:last-child button').nth(1).click()
        assert.match(await page.innerText('#incoming'), /小栎.*雪太大/)
        assert.match(await page.innerText('#excerpt'), /石青.*暂且歇息/)
        assert(await page.locator('.reel').evaluate((el) => el.scrollWidth <= el.clientWidth))
        await page.click('#incoming')
        assert.equal(await page.inputValue('#seek'), '501')
        assert.match(await page.innerText('#excerpt'), /小栎.*雪太大/)
        await page.click('#annals')
        await page.locator('#book .sections button').filter({ hasText: '人物' }).click()
        assert.match(await page.innerText('#book .bio'), /本时段决定/)
        await page.goto(url + '?experiment=genesis&day=2&view=agents')
        await page.waitForSelector('#book .decisions')
        assert.equal(await page.locator('#book .decisions [data-choice=now]').count(), 6)
        await page.locator('#book .sections button').filter({ hasText: '人物' }).click()
        assert.match(await page.innerText('#book .bio'), /模型/)
        await page.locator('#book .sections button').filter({ hasText: '往来' }).click()
        assert.match(await page.innerText('.exchangeRows'), /雨渐渐大了/)
        assert(await page.locator('#sheet').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
        await page.locator('.exchangeRows button').last().click()
        assert.equal(await page.inputValue('#seek'), '10')
        assert.match(await page.innerText('#excerpt'), /阿澈.*雨渐渐大了/)
        await page.goto(url + '?experiment=genesis&day=27&view=walk&follow=3')
        await page.waitForSelector('#book .events')
        assert.match(await page.innerText('#book .events'), /前行.*?\[2,52\] → \[2,52\]　0 步/s)
        await page.goto(url + '?experiment=genesis&view=throws&follow=1')
        await page.waitForSelector('#book .events')
        assert.match(await page.innerText('#book .events'), /上抛/)
        await page.selectOption('#book select:first-child', '未完成后再试')
        await page.selectOption('#book select:nth-child(2)', '-1')
        assert.match(await page.innerText('#book .events'), /上次.*本次/s)
        await page.goto(url + '?experiment=genesis&view=links&day=57')
        await page.waitForSelector('#book .exchangeRows')
        const exchange = page.locator('#book .exchangeRows').first()
        assert.match(await exchange.innerText(), /D26.*放下4.*D57.*拾起3/s)
        await exchange.locator('button').nth(1).click()
        assert.equal(await page.inputValue('#seek'), '284')
        assert.match(await page.innerText('#excerpt'), /石青.*拾取小栎留下的3木/)
        await page.goto(url + '?experiment=genesis&view=words&q=雨声的余温会延伸到明天吗')
        await page.waitForSelector('#book .events button:visible')
        assert.match(await page.innerText('#book .events'), /D45.*小栎.*D47.*阿澈.*D66.*岚舟.*D66.*小栎/s)
        await page.getByRole('searchbox').fill('记录我‘昨日’的‘我’')
        await page.locator('#book .events button:visible').first().click()
        assert.equal(await page.inputValue('#seek'), '196')
        await page.goto(url + '?experiment=senses&day=1&view=people&follow=1')
        await page.getByRole('button', { name: '行动前后的感官' }).click()
        const samples = await page.innerText('#book .readings')
        assert.match(samples, /行动前.*行动后/)
        assert.match(samples, /直射光/)
        assert.doesNotMatch(samples, /耳语|珍藏|pose/)
        assert(await page.locator('#sheet').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
        await page.goto(url + '?experiment=senses&view=senses&day=3&phase=3&follow=4')
        await page.waitForSelector('#book .readings')
        assert.match(await page.innerText('#book .readings caption'), /D3 下午.*岚舟/)
        const header = await page.locator('#sheet header').boundingBox()
        const caption = await page.locator('#book .readings caption').boundingBox()
        assert(caption.y >= header.y + header.height)
        assert.match(await page.innerText('#book .readings'), /初禾.*珍惜与家人/)
        assert(await page.locator('#sheet').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
        await page.goto(url + '?experiment=senses-kimi&view=senses&day=1&phase=4&follow=2')
        await page.waitForSelector('#book .readings')
        assert.match(await page.innerText('#sheet header'), /初见原野 · Kimi/)
        assert.match(await page.innerText('#book .bio'), /WorkBuddy · Kimi K3.2 Flash/)
        assert.match(await page.innerText('#book .readings caption'), /阿澈.*火还在.*火源 0 → 0/s)
        assert.match(await page.innerText('#book .readings'), /火\s+未见/)
        assert.doesNotMatch(await page.innerText('#book footer'), /六个免费模型/)
        assert(await page.locator('#sheet').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
        await page.locator('#book .sections button').filter({ hasText: '决策' }).click()
        assert.equal(await page.locator('#book .decisions [data-choice=now]').count(), 30)
        assert.deepEqual(errors, [])
        await page.close()
      }
    } finally {
      await browser?.close()
      server.kill()
    }
  })

if (!process.env.LOGIC_ONLY)
  test('live stream follows settled actions, pauses independently and rejoins', async () => {
    const { spawn } = require('node:child_process')
    const { once } = require('node:events')
    const { chromium } = require('playwright')
    const { default: record } = await import('../public/games/wilds/senses-kimi-record.js')
    const server = spawn(process.env.PYTHON || 'python3', ['-m', 'games.wilds', '--port', '0'], {
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    let browser
    try {
      const url = (await once(server.stdout, 'data'))[0].toString().trim()
      browser = await chromium.launch({ channel: 'chrome' })
      const page = await browser.newPage()
      page.setDefaultTimeout(12000)
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('request', (request) => {
        if (request.method() !== 'GET') errors.push(request.method())
      })
      let total = 4
      const cursors = []
      await page.route('**/api/games/wilds/continuity?*', (route) => {
        const after = Number(new URL(route.request().url()).searchParams.get('after'))
        cursors.push(after)
        const { seed, names, models, start, turns } = record
        const rows = structuredClone(turns.slice(after, total))
        if (after < 6 && total >= 6) rows[5 - after][1] = { act: 'idle' }
        return route.fulfill({
          json: {
            seed,
            names,
            models,
            start,
            total,
            turns: rows,
            rejected: after < 6 && total >= 6 ? [[6, 1]] : [],
            version: 'wilds-continuity-4216-v1',
            status: 'running',
          },
        })
      })
      await page.goto(url + '?experiment=live')
      await page.waitForSelector('#loading', { state: 'hidden' })
      await page.waitForSelector('#broadcast')
      const turn = () => page.locator('#seek').evaluate((input) => +input.value)
      assert.equal(await turn(), 4)
      total = 5
      await page.waitForFunction(() => document.querySelector('#seek').value === '5')
      await page.click('#roll')
      total = 7
      await page.waitForFunction(() => document.querySelector('#seek').max === '7')
      assert.equal(await turn(), 5)
      assert.equal(await page.innerText('#broadcast'), '回到直播')
      await page.click('#broadcast')
      assert.equal(await turn(), 7)
      assert.equal(await page.innerText('#broadcast'), '直播中')
      assert.deepEqual([...new Set(cursors)].slice(0, 3), [0, 4, 5])
      await page.click('#annals')
      await page.waitForSelector('#book .decisions')
      assert.match(await page.innerText('#book .decisions'), /指令无效/)
      await page.goto(url + '?experiment=live&view=senses&day=2&phase=1&follow=2')
      await page.waitForSelector('#book .readings')
      assert.match(await page.innerText('#book .readings'), /热感/)
      assert.match(await page.innerText('#book .readings caption'), /指令无效/)
      assert.equal(await turn(), 6)
      assert.deepEqual(errors, [])
    } finally {
      await browser?.close()
      server.kill()
    }
  })

test('heat, consumption, rain and satiety remain local to the living world', async () => {
  const { origins } = await engine
  const { sense } = await import('../public/games/wilds/senses.js')
  const { grid } = await import('../public/games/wilds/perception.js')
  const { warmth, thermalStep } = await import('../public/games/wilds/thermal.js')
  const sim = origins(4216, true),
    { world: w, actors: p } = sim,
    e = w.eco,
    at = grid(p[0])
  await step(sim, { act: 'light' })
  assert(warmth(w, at) > warmth(w, grid(p[2])))
  const left = e.fires[0].life
  await step(sim, { act: 'drop', mat: '木', count: 1 })
  assert(e.fires[0].life > left)
  assert.equal(e.drops.length, 0)
  assert.equal(e.burnt, 1)
  assert.equal(p[0].bag[4], 2)
  assert(sense(w, p, p[0]).饱足 < 85)
  await step(sim, { act: 'wait', eat: true })
  assert(sense(w, p, p[0]).饱足 > 85)
  thermalStep(w, p, { rain: 1, temp: 5, wind: 7 })
  assert.equal(warmth(w, at), 0)
  const legacy = origins()
  assert.equal(sense(legacy.world, legacy.actors, legacy.actors[0]).火, undefined)
})
