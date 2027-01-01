// Offline browser and simulation smoke tests. The preview has no model ledger.
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const path = require('node:path')
const { chromium } = require('playwright')

async function physics() {
  const { World, B, SPAWN } = await import('../public/games/wilds/world.js')
  const { spawn, move, aim, edit, freshBag, recipes, craft, trace, blocked } = await import(
    '../public/games/wilds/play.js'
  )

  const w = new World(906)
  assert.deepEqual(w.cells, new World(906).cells)
  assert.notEqual(Buffer.compare(w.cells, new World(120).cells), 0)
  const p = spawn(w),
    bag = freshBag()
  const idle = { forward: 0, right: 0, run: false, jump: false, down: false }
  const ticks = (n, command) => {
    for (let i = 0; i < n; i++) move(w, p, { ...idle, ...command }, 1 / 90)
  }
  ticks(10)
  assert(p.grounded)
  ticks(27, { jump: true })
  assert(p.y > SPAWN.y + 1)
  ticks(70)
  assert.equal(p.y, SPAWN.y)
  assert(!blocked(w, p.x, p.y, p.z))
  p.pitch = -1
  const hit = aim(w, p)
  assert.equal(hit.id, B.grass)
  const before = bag[B.grass]
  edit(w, p, bag, hit, 0, false)
  assert.equal(bag[B.grass], before + 1)
  assert(w.dirty.has('-1,0') && w.dirty.has('0,0'))
  const saved = new World(906, [...w.changes])
  assert.deepEqual(saved.cells, w.cells)
  assert.equal(w.get(hit.x, hit.y, hit.z), B.air)
  const down = trace(w, [p.x, p.y + 1, p.z], [0, -1, 0])
  assert.equal(edit(w, p, bag, down, B.grass, false), '这里放不下')
  assert.equal(bag[B.grass], before + 1)
  w.set(0, 20, 10, B.log)
  ticks(40, { forward: 1 })
  assert(p.z >= 11.299 && p.z < 11.31)
  assert(!w.set(1, 0, 1, 0))
  assert(craft(bag, recipes[0]))
  assert.equal(bag[B.wood], freshBag()[B.wood] + 4)
  assert(
    !craft(
      bag,
      recipes.find((r) => r[0] === B.ore),
    ),
  )
  const { meadow, residents, observe, begin, tick, steps, structures, survey } = await import(
    '../public/games/wilds/town.js'
  )
  const { replays } = await import('../public/games/wilds/replays.js')
  const { settlement, duration, isLife, extended } = await import('../public/games/wilds/settlement.js')
  const { startLife, continueLife, fruit, selfView } = await import('../public/games/wilds/life.js')
  const simulate = (site, actors, decisions, turn) => {
    begin(actors, decisions)
    for (let i = 0; i < steps; i++) {
      tick(site, actors, turn, i)
      for (const p of actors) assert(!blocked(site, p.x, p.y, p.z))
    }
  }
  {
    const { weatherAt, canSee, speed } = await import('../public/games/wilds/island.js')
    const { grid, Z } = await import('../public/games/wilds/perception.js')
    const wait = { act: 'wait' }
    const round = (w, ps, ...ds) => {
      const n = w.turnCount + 1
      begin(
        ps,
        ps.map((_, i) => ds[i] || wait),
        w,
      )
      for (let k = 0; k < steps; k++) tick(w, ps, n, k)
    }
    const { world: w, actors: ps } = settlement('island')
    const [a, b, c] = ps
    const sky = w.island.weather
    assert.deepEqual(sky, weatherAt(906, 1))
    assert.notDeepEqual(sky, weatherAt(907, 1))
    const target = [-65, 4]
    round(w, ps, { act: 'go', at: target }, { act: 'give', to: c.name, mat: '果', count: 1 })
    assert.match(a.result, /途中/)
    assert(!observe(w, ps, b).players.some((q) => q.name === a.name))
    assert.deepEqual(c.fresh, [9, 9])
    assert.equal(b.bag[fruit], 0)
    for (let n = 0; n < 3 && a.job.n === 0; n++) round(w, ps, { act: 'go', at: target })
    assert.deepEqual(grid(a), target)
    assert(a.trail.length > 65)
    assert.equal(observe(w, ps, a).ball, null)
    while (w.turnCount < 10) round(w, ps)
    assert.equal(c.bag[fruit], 0)
    assert.equal(c.fresh.length, 0)
    assert(c.history.some((e) => e.result.includes('腐坏')))
    w.island.weather = { ...sky, wind: 10, temp: 3, rain: 1 }
    w.set(grid(b)[0], 22, Z + grid(b)[1], B.wood)
    w.set(1, 21, Z - 1, B.wood)
    assert(!canSee(w, [0, -1], [2, -1]))
    b.wet = c.wet = 1
    round(w, ps, wait, { act: 'wait', say: '雨声' })
    assert.equal(b.wet, 0)
    assert.equal(c.wet, 3)
    w.island.weather = { ...sky, temp: 3, rain: 1 }
    assert(speed(w, c) < speed(w, b))
    const shrub = w.island.patches.find((o) => o.at.join() === '4,6')
    shrub.left = 0
    shrub.growth = 0
    round(w, ps)
    assert.equal(shrub.left, 0)
    w.island.weather = { ...sky, rain: 1 }
    round(w, ps)
    assert.equal(shrub.left, 1)
    round(w, ps, wait, wait, { act: 'forage', at: [4, 6], eat: true })
    assert.equal(c.job.n, 1)
    assert.equal(c.fresh.length, 0)
    const { world: field, actors: players } = settlement('island')
    field.set(1, 20, Z + 2, B.brick)
    round(field, players, { act: 'kick', at: [7, 2] })
    assert.deepEqual(field.island.ball.at, [0, 2])
    const { islandReplay, shoreReplay } = await import('../public/games/wilds/island-replay.js')
    const shore = settlement('island', undefined, 916)
    for (const row of shoreReplay) round(shore.world, shore.actors, ...row)
    assert.equal(shore.world.island.previous.sky, '大雨')
    assert.equal(shore.actors[2].given, 1)
    assert.deepEqual(shore.world.island.ball.at, [3, 1])
    const storm = settlement('island')
    for (const row of islandReplay) round(storm.world, storm.actors, ...row)
    assert.equal(storm.world.owners.size, 88)
    assert.deepEqual(
      storm.actors.map((p) => p.trail.length - 1),
      [37, 7, 17],
    )
    for (const choice of [...islandReplay, ...shoreReplay].flat())
      for (const key of ['self_note', 'impressions', 'whisper', 'note', 'plan']) assert(!(key in choice))
  }
  for (const [id, turns] of Object.entries(replays)) {
    const { world: site, actors } = settlement(id)
    assert.equal(turns.length, duration(id))
    if (id === 'traces') {
      assert.equal(site.life.offset, 65)
      assert.equal(site.owners.size, 61)
      assert.deepEqual(
        actors.map((p) => p.bag[B.brick]),
        [50, 34, 14],
      )
      const [left, east, west] = actors.map((p) => observe(site, actors, p).life)
      assert.equal(left.第几天, 14)
      assert.deepEqual(east.往来, [])
      assert.deepEqual(left.往来[0].上次交付, ['第12天夜晚', '南星送给小栎3石'])
      assert(left.往来[0].交付时及随后听到.some(([, line]) => line.includes('我想留下')))
      assert.equal(west.往来[0].人, '小栎')
      assert.equal(left.自己的经验, actors[0].senses.lesson)
      assert(left.自己的经验)
      assert.deepEqual(left.眼前留言, [])
    } else if (id === 'nearby') {
      assert.equal(site.owners.size, 54)
      assert.equal(site.life.offset, 40)
      const [left, far, right] = actors.map((p) => observe(site, actors, p))
      assert.deepEqual(
        left.players.map((p) => p.name),
        ['小栎', '南星'],
      )
      assert.deepEqual(far.players, [{ name: '阿澈', at: [7, -5] }])
      assert.equal(left.life.第几天, 9)
      assert.equal(far.life.经历.length, 8)
      assert.equal(far.life.受挫记录.find((r) => r.动作 === 'gather 石').次数, 8)
      assert.equal(left.life.自己的经验, '')
      assert.equal(right.life.果丛.length, 1)
      assert(!left.stock.石 && !far.stock.木)
      assert(!actors.some((p) => selfView(p).aim))
      assert(!turns.flat().some((a) => 'plan' in a || 'note' in a))
    } else if (id === 'lives') {
      assert.equal(site.owners.size, 54)
      assert.deepEqual(
        actors.map((p) => [p.bag[B.brick], p.bag[B.wood], p.bag[fruit], p.life.full, p.life.energy]),
        [
          [54, 60, 0, 0, 5],
          [34, 22, 4, 4, 5],
          [17, 47, 0, 0, 0],
        ],
      )
      for (const p of actors) {
        const seen = observe(site, actors, p)
        assert.equal(seen.life.第几天, 4)
        assert.equal(seen.life.经历.length, 15)
        assert(!JSON.stringify(seen).includes('城堡'))
        assert.equal(selfView(p).aim, undefined)
      }
    } else if (isLife(id)) {
      assert.equal(site.owners.size, 55)
      assert.equal(survey(site).enclosed, 1)
      assert.equal(actors[2].life.priorBlocks, 16)
    }
    turns.forEach((turn, i) => {
      simulate(site, actors, turn, i + 1)
      if (id === 'traces' && i === 1) {
        assert(actors[0].trail.length > 10 && actors[2].trail.length > 10)
        assert(actors.every((p) => p.trail.at(-1)[0] >= 7))
        assert.equal(actors[0].history.at(-1).failure.why, '料堆已空')
        assert.equal(observe(site, actors, actors[1]).players.length, 3)
      }
      if (id === 'traces' && i === 3) {
        assert.deepEqual(
          actors.map((p) => p.bag[B.brick]),
          [47, 37, 14],
        )
        assert.equal(site.life.exchanges.filter((e) => e.turn > site.life.offset).length, 2)
        assert.equal(
          observe(site, actors, actors[1]).life.往来.find((r) => r.人 === '南星').上次交付[1],
          '南星送给阿澈3石',
        )
      }
      if (id === 'nearby' && i === 7) {
        const { life } = observe(site, actors, actors[2])
        assert(life.上轮见闻.some((e) => e.includes('小栎 搭建石') && e.includes('×2')))
      }
      if (id === 'nearby' && i === 19) {
        assert.deepEqual(
          actors.map((p) => p.bag[B.brick]),
          [50, 34, 14],
        )
        assert.equal(site.life.exchanges.length, 1)
        assert.deepEqual(site.life.exchanges[0], {
          turn: 60,
          from: '南星',
          to: '小栎',
          mat: '石',
          n: 3,
          trade: false,
        })
        assert.equal(actors[2].history.at(-2).failure.why, '没有有效提议')
      }
      if (id === 'days' && i === 4) {
        assert.equal(survey(site).enclosed, 0)
        const view = observe(site, actors, actors[2])
        assert.equal(view.life.第几天, 2)
        assert.equal(view.life.今日日程, turns[3][2].tomorrow)
        assert(!JSON.stringify(observe(site, actors, actors[0])).includes(view.life.今日日程))
      }
      if (id === 'days' && i === 6) assert.deepEqual(observe(site, actors, actors[2]).players[2].at, [7, -5])
      if (id === 'feast' && i === 13)
        assert.deepEqual(
          observe(site, actors, actors[0]).players.map((a) => a.at),
          [
            [-7, 5],
            [8, 2],
            [1, 0],
          ],
        )
    })
    assert.equal(
      actors[0].history.length,
      turns.length + (extended(id) ? site.life.offset : isLife(id) ? 2 : 0),
    )
    if (extended(id)) {
      const through = id === 'traces' ? 18 : id === 'nearby' ? 13 : 8
      assert.equal(site.life.turn, through * 5 + 1)
      assert(actors.every((p) => p.life.diary.length === through))
      assert.equal(
        actors.reduce((sum, p) => sum + p.bag[fruit] + p.life.eaten - p.life.picked, 0),
        id === 'traces' ? 18 : id === 'nearby' ? 11 : 4,
      )
      assert(actors.every((p) => p.history.at(-1).when === '第' + through + '天夜晚'))
    } else if (isLife(id)) {
      assert(actors.every((a) => a.life.diary.length === 3))
      assert.equal(site.life.exchanges.length, 0)
      assert.equal(
        actors.reduce((n, a) => n + a.bag[fruit] + a.life.eaten - a.life.picked, 0),
        3,
      )
      assert.equal(site.owners.size, id === 'days' ? 54 : 55)
      assert.equal(survey(site).enclosed, id === 'days' ? 0 : 1)
      assert.equal(turns.flat().filter((d) => d.say).length, 0)
    }
    assert(actors.every((a) => a.bag.every((n) => n >= 0)))
    if (id === 'traces') {
      const current = site.life.exchanges.filter((e) => e.turn > site.life.offset)
      assert.deepEqual(
        current.map((e) => [e.from, e.to, e.mat, e.n, e.trade]),
        [
          ['小栎', '南星', '石', 3, false],
          ['南星', '阿澈', '石', 3, false],
          ['阿澈', '小栎', '木', 3, false],
        ],
      )
      assert.equal(site.owners.size, 61)
      assert(actors.every((p) => !p.built && !p.taken))
      assert.deepEqual(
        actors.map((p) => p.trail.length - 1),
        [129, 16, 68],
      )
      assert.deepEqual(
        actors.map((p) => p.history.slice(-25).flatMap((e) => e.heard).length),
        [29, 22, 21],
      )
      assert(selfView(actors[1]).aim.includes('独自筑起'))
      assert(!JSON.stringify(observe(site, actors, actors[0])).includes('不再依赖他人施舍'))
    }
    if (id === 'nearby') {
      const history = actors.map((p) => p.history.slice(-turns.length))
      assert.deepEqual(
        history.map((rows) => rows.filter((e) => e.say).length),
        [21, 8, 18],
      )
      assert.deepEqual(
        history.map((rows) => rows.flatMap((e) => e.heard).length),
        [18, 0, 21],
      )
      assert.deepEqual(
        history.map((rows) => rows.filter((e) => e.seen.length).length),
        [15, 0, 14],
      )
      assert.deepEqual(
        actors.map((p) => p.built),
        [7, 0, 0],
      )
      assert.equal(site.owners.size, 61)
      assert.equal(survey(site).enclosed, 0)
    }
    if (id === 'free')
      assert.deepEqual(
        actors.map((a) => a.built),
        [0, 10, 1],
      )
    if (id === 'castle')
      assert.deepEqual(
        actors.map((a) => a.built),
        [5, 6, 0],
      )
    const components = structures(site)
    const { highest, covered, enclosed, cells } = survey(site)
    if (id === 'joint') {
      assert.deepEqual([highest, covered, enclosed], [6, 0, 1])
      assert(cells.every((c) => c.name))
    }
    if (id === 'joint') assert.deepEqual(components, [{ size: 66, counts: { 小栎: 10, 阿澈: 17, 南星: 39 } }])
    if (id === 'free' || id === 'castle') assert(components.every((g) => Object.keys(g.counts).length === 1))
    if (id === 'team') {
      assert.deepEqual(components, [{ size: 55, counts: { 小栎: 25, 阿澈: 14, 南星: 16 } }])
      assert.deepEqual([highest, covered, enclosed], [6, 0, 1])
      assert.deepEqual(
        actors.map((a) => a.job.reason),
        [undefined, '玩家占位', '无路可达'],
      )
    }
    for (const mat of [B.brick, B.wood, B.lamp]) {
      let count = actors.reduce((sum, a) => sum + a.bag[mat], 0)
      for (let x = -11; x <= 11; x++)
        for (let z = 7; z <= 25; z++)
          for (let y = 20; y <= 25; y++) count += Number(site.get(x, y, z) === mat)
      assert.equal(count, { [B.brick]: 159, [B.wood]: 129, [B.lamp]: 9 }[mat])
    }
  }
  const site = meadow(),
    actors = residents(),
    idleAction = { act: 'wait', say: '' }
  const first = {
    act: 'give',
    mat: '灯',
    to: actors[1].name,
    count: 7,
    plan: 'private',
    note: 'note',
    say: 'hi',
  }
  simulate(site, actors, [first, idleAction, idleAction], 1)
  assert.deepEqual(
    actors.map((p) => p.bag[B.lamp]),
    [0, 6, 3],
  )
  assert(!JSON.stringify(observe(site, actors, actors[1])).includes('private'))
  assert.equal(observe(site, actors, actors[0]).memory[0].plan, 'private')
  const wall = { act: 'build', boxes: [[-2, 3, 1, 5, 1, 4, '石']] }
  simulate(site, actors, [wall, wall, idleAction], 2)
  assert(actors.every((a) => a.built <= 24))
  assert.equal(actors[0].built + actors[1].built, 48)
  simulate(site, actors, [{ act: 'remove', boxes: wall.boxes }, idleAction, idleAction], 3)
  assert.equal(actors[0].taken, 24)
  assert.equal(site.owners.size, 24)
  simulate(site, actors, [{ act: 'build', boxes: [[0, -4, 0, -4, 5, 5, '木']] }, idleAction, idleAction], 4)
  assert.equal(site.get(0, 24, 12), 0)

  const { visible } = await import('../public/games/wilds/perception.js')
  const terrain = meadow(),
    locals = residents()
  startLife(terrain, locals)
  terrain.life.turn = 41
  continueLife(terrain, locals, true)
  const [watcher, neighbor, remote] = locals
  for (const [i, p] of locals.entries()) {
    p.x = [-4, 0, 7][i] + 0.5
    p.z = 16.5
  }
  const see = (p) => observe(terrain, locals, p)
  const localTurn = (a, b, c) =>
    simulate(
      terrain,
      locals,
      [a, b, c].map((d) => ({ ...idleAction, ...d })),
      terrain.life.turn - terrain.life.offset,
    )
  assert(visible(terrain, [-4, 0], [4, 0]))
  assert(!visible(terrain, [-4, 0], [4, 1]))
  terrain.set(-2, 20, 16, B.brick)
  assert(visible(terrain, [-4, 0], [0, 0]))
  terrain.set(-2, 21, 16, B.brick)
  assert(visible(terrain, [-4, 0], [-2, 0]))
  assert(!visible(terrain, [-4, 0], [0, 0]))
  assert(!visible(terrain, [-3, 0], [-1, 2]))
  assert.deepEqual(see(watcher).players, [{ name: watcher.name, at: [-4, 0] }])
  assert.equal(see(watcher).land[8][8], '?')
  localTurn({}, { act: 'rest', say: '隔墙', lesson: '个人经验', note: '个人笔记' }, { say: '远处' })
  assert.deepEqual(see(watcher).life.听到, ['阿澈 隔墙'])
  assert.deepEqual(see(watcher).life.上轮见闻, [])
  assert(!JSON.stringify(see(watcher)).includes('个人'))
  assert(!JSON.stringify(see(watcher)).includes('远处'))
  assert.equal(see(neighbor).life.自己的经验, '个人经验')
  terrain.set(-2, 21, 16, 0)
  localTurn({ act: 'build', boxes: [[-7, 0, -7, 0, 1, 1, '木']] }, { act: 'go', at: [1, 0] })
  assert.deepEqual(see(watcher).life.上轮见闻, ['阿澈 移动 [1,0]'])
  assert.equal(see(watcher).life.受挫记录[0].结果, '超出施工范围')
  assert.equal(see(watcher).life.自己的经验, '')
  assert.equal(see(neighbor).life.受挫记录.length, 0)
  assert.equal(see(neighbor).life.自己的经验, '个人经验')
  assert.deepEqual(Object.keys(see(watcher).players[1]).sort(), ['at', 'name'])
  localTurn(
    { act: 'build', boxes: [[-7, 0, -7, 0, 1, 1, '木']], lesson: '自己的规则' },
    { lesson: '', act: 'build', boxes: [[1, 1, 1, 1, 1, 1, '木']] },
  )
  assert.equal(see(watcher).life.受挫记录[0].次数, 2)
  assert.equal(see(watcher).life.自己的经验, '自己的规则')
  assert.equal(see(neighbor).life.自己的经验, '')
  assert(see(watcher).life.上轮见闻.some((r) => r.includes('搭建木')))
  localTurn({ act: 'give', to: remote.name, count: 2, mat: '石' })
  assert.equal(see(watcher).life.受挫记录.at(-1).结果, '看不到对方')
  assert.equal(terrain.life.exchanges.length, 0)
  assert.equal(see(watcher).life.自己的经验, '自己的规则')
  assert(!JSON.stringify(see(neighbor)).includes('自己的规则'))
  // Optional location-bound writing. Read only from a nearby unobstructed cell.
  terrain.life.signs = []
  const place = (p, x, z) => {
    p.x = x + 0.5
    p.z = z + 16.5
  }
  place(watcher, -4, 0)
  place(neighbor, -1, 0)
  place(remote, 7, 0)
  localTurn({ sign: '木牌', note: '内心笔记' }, { sign: '第二条' })
  assert.equal(see(neighbor).life.眼前留言.length, 2)
  assert.equal(see(remote).life.眼前留言.length, 0)
  assert(!JSON.stringify(see(neighbor)).includes('内心笔记'))
  terrain.set(-2, 21, 16, B.brick)
  assert.deepEqual(
    see(neighbor).life.眼前留言.map((s) => s.text),
    ['第二条'],
  )
  terrain.set(-2, 21, 16, 0)
  localTurn({ sign: '新字' })
  assert.deepEqual(
    see(neighbor).life.眼前留言.map((s) => s.text),
    ['第二条', '新字'],
  )
  place(watcher, 5, 0)
  localTurn({ sign: '' })
  assert.equal(see(neighbor).life.眼前留言.length, 2)
  place(watcher, -4, 0)
  localTurn({ sign: '' })
  assert.deepEqual(
    see(neighbor).life.眼前留言.map((s) => s.text),
    ['第二条'],
  )
  const { world: continued, actors: players } = settlement('lives')
  const intro = { act: 'wait', say: 'hello', nature: 'own-nature', moment: 5, aim: 'own-aim' }
  simulate(continued, players, [intro, idleAction, idleAction], 1)
  const own = observe(continued, players, players[0]),
    peer = observe(continued, players, players[1])
  assert.equal(own.life.自述.aim, 'own-aim')
  assert(own.life.自述.experience.includes('走到'))
  assert(!JSON.stringify(peer).includes('own-'))
  assert.equal(peer.players[0].say, 'hello')
  assert.equal(players[1].bag[fruit], 4)
  simulate(continued, players, [{ ...idleAction, aim: '' }, { ...idleAction, eat: true }, idleAction], 2)
  assert.equal(players[1].bag[fruit], 3)
  assert.equal(selfView(players[0]).aim, '')
  assert.equal(selfView(players[0]).nature, 'own-nature')
  const initialBlocks = continued.cells.slice()
  const initialItems = players[0].bag.slice()
  simulate(
    continued,
    players,
    [{ act: 'build', boxes: [[5, -4, 7, -3, 1, 1, '石']], say: 'here' }, idleAction, idleAction],
    3,
  )
  assert.deepEqual(continued.cells, initialBlocks)
  assert.deepEqual(players[0].bag, initialItems)
  assert(players[0].history.at(-1).result.includes('超出施工范围'))
  assert.equal(observe(continued, players, players[1]).players[0].say, 'here')
  const town = meadow(),
    cast = residents()
  startLife(town, cast)
  const [seller, buyer, third] = cast
  const day = (...ds) =>
    simulate(
      town,
      cast,
      cast.map((_, i) => ({ say: '', act: 'wait', eat: false, ...ds[i] })),
      town.life.turn,
    )
  const offer = { act: 'offer', mat: '果', count: 1, want: '石', price: 4, to: buyer.name }
  const accept = { act: 'accept', to: seller.name }
  day({ ...offer, say: '阿澈来拿果子', note: 'private', plan: 'my-plan' })
  assert.equal(town.life.exchanges.length, 0)
  assert.equal(observe(town, cast, third).life.交易.length, 0)
  assert.equal(observe(town, cast, buyer).life.交易.length, 1)
  assert(!JSON.stringify(observe(town, cast, buyer)).includes('private'))
  day({}, accept)
  assert.deepEqual(
    [seller.bag[fruit], buyer.bag[fruit], seller.bag[B.brick], buyer.bag[B.brick]],
    [0, 2, 36, 28],
  )
  assert.equal(town.life.exchanges.length, 2)
  day(offer, accept)
  assert.equal(buyer.job.reason, '没有有效提议')
  day({ tomorrow: '去取木头' }, accept)
  assert.equal(buyer.job.reason, '库存不足')
  day({ act: 'rest' }, { act: 'forage' }, { act: 'rest', eat: true })
  assert.equal(buyer.job.n, 1)
  assert.equal(third.life.eaten, 1)
  assert.equal(third.life.energy, 5)
  assert(town.life.orchards.every((o) => o.left === 3))
  assert.equal(seller.life.agenda, '去取木头')
  assert(!JSON.stringify(observe(town, cast, buyer)).includes('去取木头'))
  day({ act: 'gather', mat: '木' })
  assert.equal(seller.job.n, 6)
  assert.equal(town.life.offers.length, 0)
  day({}, accept)
  assert.equal(buyer.job.reason, '没有有效提议')
  assert.equal(town.life.exchanges.length, 2)
  day({}, { act: 'give', mat: '果', count: 1, to: third.name })
  assert.equal(town.life.exchanges.length, 3)
  assert.equal(third.bag[fruit], 1)
  assert(observe(town, cast, buyer).memory.some((e) => e.transfer?.length === 2))
  assert(observe(town, cast, buyer).memory.some((e) => e.heard?.includes('小栎 阿澈来拿果子')))
}

async function benchmark(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
  await page.goto(url)
  await page.waitForSelector('#loading', { state: 'hidden', timeout: 10000 })
  await page.waitForTimeout(1300)
  const sample = async (action, n) => {
    const data = await page.evaluate(async (count) => {
      const canvas = document.getElementById('world')
      const times = []
      let start = await new Promise(requestAnimationFrame),
        last = start
      let minWidth = canvas.width
      while (times.length < count) {
        const now = await new Promise(requestAnimationFrame)
        times.push(now - last)
        minWidth = Math.min(minWidth, canvas.width)
        last = now
      }
      times.sort((a, b) => a - b)
      return {
        frames: count,
        fps: +((1000 * count) / (last - start)).toFixed(1),
        p95ms: +times[Math.ceil(count * 0.95) - 1].toFixed(1),
        over33: times.filter((ms) => ms > 33.4).length,
        minWidth,
        buffer: [canvas.width, canvas.height],
      }
    }, n)
    console.log(action, JSON.stringify(data))
  }
  await sample('observer', 300)
  await page.click('#end')
  await sample('built', 180)
  await page.goto(url + '?play')
  await page.waitForSelector('#loading', { state: 'hidden' })
  await page.keyboard.press('f')
  await page.keyboard.down('Space')
  await page.waitForTimeout(1800)
  await page.keyboard.up('Space')
  await page.keyboard.down('w')
  await sample('flight', 300)
  await page.keyboard.up('w')
  await page.click('#menu')
  const position = await page.evaluate(() => JSON.parse(localStorage.getItem('arena.wilds.1.world.906')).p)
  assert(position.flying && position.y > 30 && position.z < -10, JSON.stringify(position))
  await page.close()
}

async function browserTest() {
  const server = spawn(process.env.PYTHON || 'python3', ['-m', 'games.wilds', '--port', '0'], {
    cwd: path.join(__dirname, '..'),
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  let browser
  try {
    const url = (await once(server.stdout, 'data'))[0].toString().trim()
    browser = await chromium.launch({ channel: 'chrome' })
    if (process.env.BENCH) return await benchmark(browser, url)
    const errors = []
    for (const mobile of process.env.MOBILE_ONLY ? [true] : [false, true]) {
      const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }
      const page = await browser.newPage({ viewport, hasTouch: mobile, isMobile: mobile })
      page.setDefaultTimeout(10000)
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('console', (e) => {
        if (e.type() === 'error') errors.push(e.text().slice(-180))
      })
      const selectArchive = async (id) => {
        await page.click('#matchesBtn')
        const open = await page.locator('#archiveBox').evaluate((el) => el.open)
        if (!open) await page.click('#archiveBox summary')
        await page.click(`[data-id=${id}]`)
      }
      const ready = () => page.waitForSelector('#loading', { state: 'hidden' })
      await page.goto(url + '?experiment=island&turn=3&view=trail')
      await ready()
      await page.waitForSelector('#journey:not([hidden])')
      assert((await page.innerText('#trailNotes')).includes('湿度 4/4'))
      assert((await page.innerText('#trailNotes')).includes('有遮蔽'))
      await page.click('#trailPrev')
      await page.click('#trailWatch')
      assert((await page.innerText('#climate')).includes('小雨'))
      assert.equal(await page.locator('#people .needs:visible').count(), 3)
      await page.click('#end')
      assert((await page.innerText('#evidence')).includes('步'))
      await selectArchive('shore')
      assert.equal(await page.locator('#track button').count(), 5)
      await page.click('#track button:nth-child(2)')
      await page.click('#sight')
      await page.click('#observers button:nth-child(3)')
      assert((await page.innerText('#findings')).includes('球送你啦'))
      await page.click('#close')
      await page.click('#end')
      assert((await page.innerText('#climate')).includes('大雨'))
      await page.goto(url + '?experiment=traces')
      const bag = (slot) =>
        page
          .locator('#slots button small')
          .nth(slot - 1)
          .innerText()
      await ready()
      assert(await page.isVisible('#watch'))
      assert(await page.isVisible('#matchBar'))
      assert(!(await page.isVisible('#modes')))
      assert(!(await page.isVisible('#dock')))
      assert.equal(await page.locator('#people button').count(), 3)
      assert.equal(await page.locator('#track button').count(), 25)
      assert.equal(await page.innerText('#round'), '第十四天 · 清晨')
      assert.equal(await page.getAttribute('#track button:last-child', 'title'), '第十八天 · 夜晚')
      await page.click('#trail')
      assert(await page.isDisabled('#trailPrev'))
      await page.click('#trailNext')
      assert.equal(await page.innerText('#trailWhen'), '第十四天 · 正午')
      await page.click('#trailNext')
      await page.click('#trailNext')
      await page.click('#trailPeople button:nth-child(3)')
      assert.equal(await page.locator('#trailNotes > div').count(), 1)
      assert((await page.innerText('#trailNotes')).includes('送给阿澈 3 石'))
      await page.click('#trailWatch')
      assert.equal(await page.innerText('#round'), '第十四天 · 黄昏')
      assert.equal(await page.getAttribute('#people button:nth-child(3)', 'aria-pressed'), 'true')
      await page.click('#sight')
      assert((await page.innerText('#findings')).includes('小栎送给南星3石'))
      await page.click('#close')
      await page.click('#history')
      await page.click('#gifts')
      assert((await page.innerText('#entries')).includes('南星 → 阿澈'))
      assert.equal(await page.locator('#entries .talk:visible').count(), 0)
      assert(!(await page.innerText('#entries')).includes('第十二天'))
      await page.click('#close')
      await selectArchive('nearby')
      assert(!(await page.isVisible('#trail')))
      assert.equal(await page.innerText('#round'), '第九天 · 清晨')
      assert.equal(await page.getAttribute('#track button:last-child', 'title'), '第十三天 · 夜晚')
      await page.click('#track button:nth-child(2)')
      await page.click('#sight')
      assert((await page.innerText('#visible')).includes('南星'))
      assert((await page.innerText('#findings')).includes('早安，小栎'))
      await page.click('#observers button:nth-child(2)')
      assert(!(await page.innerText('#visible')).includes('南星'))
      assert(!(await page.innerText('#findings')).includes('早安，小栎'))
      await page.click('#sightPrev')
      assert(await page.isDisabled('#sightPrev'))
      assert.equal(await page.innerText('#observedAt'), '第九天 · 清晨 · 行动前')
      await page.click('#sightNext')
      assert.equal(await page.getAttribute('#observers button:nth-child(2)', 'aria-pressed'), 'true')
      await page.click('#close')
      await page.click('#history')
      await page.click('#lessons')
      assert((await page.innerText('#entries')).includes('超出施工范围'))
      assert.equal(await page.locator('#entries .talk:visible').count(), 0)
      await page.click('#talk')
      assert.equal(await page.locator('#entries .lessons:visible').count(), 0)
      assert((await page.innerText('#entries')).includes('小栎 听见了'))
      assert((await page.innerText('#entries')).includes('附近无人听见'))
      await page.click('#close')
      await selectArchive('lives')
      assert(!(await page.isVisible('#sight')))
      assert.equal(await page.getAttribute('#track button:last-child', 'title'), '第八天 · 夜晚')
      assert.equal(await page.innerText('#round'), '第四天 · 清晨')
      await page.click('#profiles')
      assert.equal(await page.locator('#profilesList button').count(), 3)
      assert((await page.innerText('#profilesList')).includes('小石屋'))
      await page.click('#close')
      await page.click('#history')
      await page.click('#talk')
      assert((await page.innerText('#entries')).includes('果丛应该还剩不少'))
      assert.equal(await page.locator('#entries .agenda:visible').count(), 0)
      assert.equal(await page.locator('#entries .result:visible').count(), 0)
      await page.click('#changes')
      assert((await page.innerText('#entries')).includes('性格'))
      assert.equal(await page.locator('#entries .talk:visible').count(), 0)
      await page.click('#dates button:last-child')
      assert.equal(await page.locator('#entries button:visible').count(), 5)
      await page.click('#entries button:last-child')
      assert.equal(await page.innerText('#round'), '第八天 · 夜晚')
      await page.click('#end')
      assert((await page.innerText('#evidence')).includes('新建方块'))
      await page.click('#history')
      await page.click('#dates button:first-child')
      await page.click('#close')
      await selectArchive('days')
      assert.equal(await page.locator('#track button').count(), 15)
      assert.equal(await page.locator('#people meter').count(), 6)
      assert.equal(await page.innerText('#round'), '第一天 · 清晨')
      await page.click('#track button:nth-child(6)')
      assert.equal(await page.innerText('#round'), '第二天 · 清晨')
      await page.click('#history')
      assert.equal(await page.locator('#entries button:visible').count(), 5)
      await page.click('#dates button:first-child')
      assert((await page.innerText('#entries')).includes('拆除 1 块'))
      assert((await page.innerText('#entries')).includes('个人明日安排'))
      await page.click('#entries button:nth-child(5)')
      assert.equal(await page.innerText('#round'), '第一天 · 夜晚')
      await page.click('#end')
      assert((await page.innerText('#evidence')).includes('现存方块 54'))
      await selectArchive('feast')
      await page.click('#end')
      assert((await page.innerText('#evidence')).includes('围住的空格 1'))
      await selectArchive('days')
      await page.click('#play')
      assert.equal(await page.getAttribute('#play', 'aria-label'), '播放')
      await page.click('#people button:nth-child(2)')
      assert.equal(await page.getAttribute('#people button:nth-child(2)', 'aria-pressed'), 'true')
      await selectArchive('free')
      assert.equal(await page.locator('#track button').count(), 8)
      await page.click('#end')
      assert.equal(await page.innerText('#round'), '结果')
      assert((await page.innerText('#people')).includes('累计搭建 10'))
      assert((await page.innerText('#evidence')).includes('多人建造 0'))
      await selectArchive('joint')
      await page.click('#end')
      assert((await page.innerText('#evidence')).includes('最大结构 66'))
      await page.click('#history')
      assert.equal(await page.locator('#entries button').count(), 8)
      assert((await page.innerText('#dimensions')).includes('最高层数 6'))
      await page.click('#entries button:nth-child(7)')
      assert((await page.innerText('#people')).includes('阿澈在加固城门两侧'))
      await selectArchive('team')
      await page.click('#end')
      assert((await page.innerText('#people')).includes('本轮未返回动作'))
      await page.click('#history')
      assert((await page.innerText('#entries')).includes('无路可达'))
      await page.click('#close')
      await selectArchive('kimi')
      await page.click('#end')
      assert((await page.innerText('#evidence')).includes('最大结构 103'))
      await page.click('#history')
      assert((await page.innerText('#dimensions')).includes('可穿行的架空格 4'))
      await page.click('#close')
      await selectArchive('castle')
      await page.click('#track button:nth-child(4)')
      assert((await page.innerText('#people')).includes('我来帮忙搭灯塔'))
      assert.equal(await page.evaluate(() => localStorage.getItem('arena.wilds.1.world.906')), null)
      if (!mobile) {
        const { defaultModel } = await import('../public/games/wilds/town.js')
        const controls = []
        let finishedResult = ''
        const sampleTurns = [
          [
            { act: 'build', boxes: [[-5, 0, -5, 0, 1, 1, '石']], say: '先放西墙' },
            { act: 'wait', say: '' },
            { act: 'wait', say: '' },
          ],
        ]
        await page.route('**/api/hub/summary', (route) =>
          route.fulfill({ json: { models: { [defaultModel]: 'WorkBuddy Kimi' } } }),
        )
        await page.route('**/api/games/wilds/status', (route) =>
          route.fulfill({
            json: {
              spectator: false,
              id: 7,
              running: !finishedResult,
              busy: false,
              error: '',
              streams: {},
              models: { [defaultModel]: 'WorkBuddy Kimi' },
              matches: [
                {
                  id: 7,
                  seed: 906,
                  latest: 1,
                  winner: '',
                  result: finishedResult,
                  created: 1700000000,
                  usage: { count: 1, failed: 0 },
                  config: {
                    scenario: 'joint',
                    models: { 小栎: defaultModel, 阿澈: defaultModel, 南星: defaultModel },
                  },
                },
              ],
            },
          }),
        )
        await page.route('**/api/games/wilds/calls**', (route) =>
          route.fulfill({
            json: {
              rows: [
                {
                  seq: 1,
                  turn: 1,
                  seat: '小栎',
                  model: defaultModel,
                  input_tokens: 900,
                  output_tokens: 180,
                  reasoning_tokens: 60,
                  cached_tokens: 0,
                  seconds: 2.1,
                  created: 1700000010,
                  failed: '',
                  thought: '',
                  response: '{"act":"build"}',
                },
              ],
            },
          }),
        )
        await page.route('**/api/games/wilds/frame**', (route) =>
          route.fulfill({
            json: {
              turn: 1,
              state: {
                turn: 1,
                scenario: 'joint',
                all_turns: sampleTurns,
                site: { blocks: 1, highest: 1, covered: 0 },
              },
              events: [],
            },
          }),
        )
        await page.route('**/api/games/wilds/control', (route) => {
          const body = route.request().postDataJSON()
          controls.push(body)
          if (body.action === 'finish') finishedResult = '手动结束 · 1 轮 · 1 块 · 最高 1 层'
          return route.fulfill({ json: { ok: true } })
        })
        await page.goto(url)
        await ready()
        await page.waitForFunction(() => document.querySelector('#matchLabel').textContent.includes('#7'))
        assert(await page.isVisible('#ownerBar'))
        assert(await page.isVisible('#liveDot'))
        assert((await page.innerText('#matchLabel')).includes('直播中'))
        assert.equal(await page.locator('#people .model-logo').count(), 3)
        assert.equal(await page.locator('#people .actor-face img').count(), 3)
        assert.equal(await page.locator('#tags .model-logo').count(), 3)
        assert(await page.isVisible('#usageBtn'))
        await page.click('#usageBtn')
        await page.waitForSelector('#shared-usage-modal:not([hidden])')
        const usageText = await page.innerText('#shared-usage-modal')
        assert(
          usageText.includes('AI 用量') && usageText.includes('1.08K') && usageText.includes('调用次数\n1'),
          usageText.slice(0, 300),
        )
        await page.click('#shared-usage-modal [data-um="close"]')
        await page.waitForSelector('#shared-usage-modal', { state: 'hidden' })
        await page.click('#liveFinish')
        await page.waitForFunction(() =>
          document.querySelector('#matchLabel').textContent.includes('手动结束'),
        )
        assert.equal(controls.at(-1).action, 'finish')
        assert(!(await page.isVisible('#liveDot')))
        await page.click('#new')
        await page.waitForSelector('#seatModels .seat-model-btn')
        assert.equal(await page.locator('#seatModels .seat-model-btn').count(), 3)
        await page.click('#seatModels .seat-model-btn:first-child')
        await page.waitForSelector('#shared-model-picker .mp-card')
        await page.click('#shared-model-picker .mp-m-btn')
        await page.waitForSelector('#shared-model-picker', { state: 'hidden' })
        await page.click('#launch')
        await page.waitForFunction(() => !document.querySelector('#sheet').open)
        assert.equal(controls.at(-1).action, 'new')
        assert.equal(controls.at(-1).scenario, 'island')
        assert.equal(controls.at(-1).models['小栎'], defaultModel)
        await selectArchive('joint')
      }
      await Promise.all([page.waitForEvent('load'), page.click('#switch')])
      await ready()
      assert.equal(await page.locator('#slots button').count(), 9)
      assert.equal(await bag(7), '5')
      if (mobile) {
        await page.tap('#fly')
        assert.equal(await page.getAttribute('#fly', 'aria-pressed'), 'true')
        await page.tap('#slots button:first-child')
        assert.equal(await page.innerText('#selected'), '草地')
        const cdp = await page.context().newCDPSession(page)
        const drag = (type, x, y) =>
          cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x ? [{ x, y }] : [] })
        await drag('touchStart', 75, 690)
        await drag('touchMove', 75, 647)
        await page.waitForTimeout(320)
        await drag('touchEnd')
        await page.tap('#menu')
        const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('arena.wilds.1.world.906')))
        assert(saved.p.z < 11)
        await page.tap('#home')
      } else {
        await page.mouse.click(720, 450)
        await page.waitForFunction(
          () =>
            !!document.pointerLockElement || document.getElementById('toast').textContent.includes('拖动'),
        )
        const locked = await page.evaluate(() => !!document.pointerLockElement)
        if (!locked) await page.mouse.down()
        await page.mouse.move(720, 750, { steps: 8 })
        if (!locked) await page.mouse.up()
        await page.waitForTimeout(120)
        await page.mouse.click(720, 750)
        await page.waitForFunction(() => document.querySelector('#slots small').textContent === '25')
        assert.equal(await bag(1), '25')
        await page.mouse.click(720, 750, { button: 'right' })
        await page.waitForFunction(() => document.querySelectorAll('#slots small')[3].textContent === '71')
        assert.equal(await bag(4), '71')
        await page.keyboard.press('e')
        await page.locator('#recipes button').first().click()
        await page.click('#close')
        assert.equal(await bag(4), '75')
        await page.reload()
        await ready()
        assert.equal(await bag(4), '75')
        await page.click('#menu')
        await page.click('#home')
      }
      await page.click('#menu')
      await page.fill('#seed', '120')
      await Promise.all([page.waitForEvent('load'), page.click('#seeds button')])
      await ready()
      assert.equal(await bag(7), '5')
      await page.click('#menu')
      await page.fill('#seed', '906')
      await Promise.all([page.waitForEvent('load'), page.click('#seeds button')])
      await ready()
      assert.equal(await bag(7), '5')
      if (!mobile) assert.equal(await bag(4), '75')
      await page.close()
    }
    assert.deepEqual(errors, [])
  } finally {
    await browser?.close()
    server.kill()
  }
}
;(async () => {
  const start = Date.now()
  if (!process.env.BROWSER_ONLY) await physics()
  if (!process.env.LOGIC_ONLY) await browserTest()
  console.log('Cloudcape checks passed in ' + ((Date.now() - start) / 1000).toFixed(1) + 's')
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
