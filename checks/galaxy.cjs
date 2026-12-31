const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')

const root = path.resolve(__dirname, '..')
const assets = path.join(root, 'public')
const origin = 'http://arena.test'
const game = '/games/starorbit'

// Real opening position, no live database, saved credentials or inference.
function opening(dir, civil = false, large = false) {
  return JSON.parse(execFileSync(process.env.PYTHON || 'python3', ['-B', '-c', `
import json
from aiarena.models import connections
from games.starorbit.archive import Archive

archive = Archive()
mid = archive.create(65532, dict(models=dict.fromkeys("${large ? "ABCDEFGHIJKL" : "ABCDEF"}", "local"), ${large ? 'width=21,size=257,shape="双旋臂",mode="eternal",' : "width=8,"} limit=72, style="quality", civilizations=${civil ? "True" : "False"}))
frame = archive.frame(mid, 0)
status = dict(id=mid, ruleset=frame["state"]["ruleset"], matches=archive.listing(),
              models={"local": "Qwen3 1.7B"}, profiles=connections.public(), streams={},
              running=False, busy=False, speed=1, spectator=False, error="")
print(json.dumps(dict(status=status, frame=frame, calls=dict(rows=archive.calls(mid)))))
`], {
    cwd: root,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: dir, ORBIT_DB: ':memory:', ORBIT_PROFILES: path.join(dir, 'profiles.json') },
  }))
}

test('StarOrbit opening, rules, identity, landmarks, provider settings and mobile', async (t) => {
  const previews = path.join(root, '.worktrees')
  fs.mkdirSync(previews, { recursive: true })
  const dir = fs.mkdtempSync(path.join(previews, 'galaxy-check-'))
  const screenshots = process.env.ORBIT_SCREENSHOTS === '1'
  if (!screenshots) t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const data = opening(dir)
  const b = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader', '--no-proxy-server'],
  })
  try {
    const p = await b.newPage({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' })
    p.setDefaultTimeout(9000)
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('console', (e) => {
      if (e.type() === 'error') errors.push(e.text().slice(0, 500))
    })
    await p.route('**/*', async (route) => {
      const req = route.request()
      const url = new URL(req.url())
      if (req.method() === 'GET' && url.origin === origin) {
        const endpoint = url.pathname.match(/^\/api\/games\/starorbit\/(status|frame|calls)$/)
        if (endpoint) return route.fulfill({ json: data[endpoint[1]] })
        const file = path.join(assets, url.pathname === game ? game + '/index.html' : decodeURIComponent(url.pathname))
        if (file.startsWith(assets + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile())
          return route.fulfill({ path: file })
      }
      errors.push(req.method() + ' ' + url)
      return route.abort()
    })
    const shot = async (n, ms = 850) => {
      if (!screenshots) return
      await p.waitForTimeout(ms)
      await p.screenshot({ path: path.join(dir, n + '.png') })
    }
    const goto = async (extra = '') => {
      await p.goto(origin + game + '?match=' + data.status.id + extra)
      await p.waitForSelector('.country', { state: 'attached' })
    }
    const click = async (s) => await p.locator(s).first().click()
    await goto()
    assert.equal(await p.locator('.country').count(), 6)
    assert.equal(await p.locator('.tag').count(), 49)
    assert.equal(await p.locator('.country .identityName strong').first().textContent(), '第1帝国')
    assert.equal(await p.locator('.country .identityName small').first().textContent(), 'Qwen3 1.7B')
    const logos = p.locator('.country .standard svg.mark-qwen')
    assert.equal(await logos.count(), 6)
    assert.equal(await p.locator('.realm svg.mark-qwen').count(), 6)
    assert.equal(new Set(await logos.evaluateAll(nodes => nodes.map(n => getComputedStyle(n).fill))).size, 6)
    assert.equal(await p.locator('.country img').count(), 0)
    assert.ok(await p.locator('#tech-tab').isHidden())
    await shot('galaxy')
    await click('.country')
    await p.waitForSelector('#drawer .ruler')
    assert.equal(await p.locator('#drawer .seat-model-name').textContent(), 'Qwen3 1.7B')
    assert.match(await p.locator('#vision').getAttribute('aria-label'), /第1帝国视角.*战争迷雾/)
    assert.equal(await p.locator('.country.unknown .seal').count(), 0)
    assert.ok(await p.locator('.country.unknown').count() > 0)
    await shot('identity')
    await click('.ruler [data-act="fog"][data-key=""]')
    await click('[data-open="mail"]')
    assert.equal(await p.locator('#pair option').count(), 16)
    await click('#close')
    await click('#fresh')
    await p.selectOption('#width', '16')
    for (const seats of [8, 2]) {
      await p.selectOption('#count', String(seats))
      assert.equal(await p.locator('#drawer .player .model-trigger:enabled').count(), seats)
      assert.equal(await p.locator('#width option:checked').textContent(), (seats * 16 + 1) + ' 星系')
      const goal = await p.locator('#goal').innerText()
      assert.match(goal, /军事统一.*唯一幸存国/)
      assert.match(goal, /科技胜利.*满 6 项.*连续 3 天领先至少 2 项/)
      assert.match(goal, /对手达 5 项后.*连续 3 天连通银心.*至少 2 处晶脉运转/)
      if (seats === 8) await shot('configuration')
    }
    await click('#close')
    await click('header [data-open="rules"]')
    assert.match(await p.locator('#body').innerText(), /银心阵列.*满科技.*0 号星系.*联邦成员.*重新计时/)
    await click('#close')
    await click('[data-open="atlas"]')
    assert.equal(await p.locator('.atlas').count(), 49)
    await shot('catalog')
    await click('[data-key="白矮星"]')
    assert.equal(await p.locator('.atlas').count(), 6)
    await click('[data-key="黑洞"]')
    assert.equal(await p.locator('.atlas').count(), 1)
    await click('.atlas')
    assert.match(await p.locator('#local-kind').innerText(), /黑洞/)
    assert.equal(await p.locator('#local-name').innerText(), '人马座中心黑洞')
    await shot('singularity', 1600)
    await click('.marker.primary-star')
    assert.ok(await p.locator('#local-reset').isEnabled())
    await shot('accretion', 1500)
    await goto('&star=太阳系')
    await p.waitForSelector('#drawer')
    assert.match(await p.locator('#body').innerText(), /海王星/)
    await shot('sol', 1700)
    const earth = p.locator('#drawer .body-grid button').filter({ hasText: '地球' })
    await earth.click()
    assert.equal(await earth.getAttribute('aria-pressed'), 'true')
    await shot('earth', 1600)
    await click('#local-reset')
    assert.equal(await earth.getAttribute('aria-pressed'), 'false')
    await goto('&providers=flyingrtx')
    assert.equal(await p.locator('#providers-modal .pm-vendor.active').getAttribute('data-key'), 'flyingrtx')
    assert.equal(await p.locator('#providers-modal .pm-url').innerText(), 'https://api.flyingrtx.com/v1')
    await shot('flying')
    await p.setViewportSize({ width: 390, height: 844 })
    await goto()
    await shot('phone')
    await click('#fresh')
    assert.match(await p.locator('#goal').innerText(), /连续 3 天连通银心/)
    await shot('phone-new')
    await click('#close')
    await click('#rail-tab')
    await click('.country[data-key="F"]')
    await p.waitForSelector('#drawer .ruler')
    assert.match(await p.locator('#vision').getAttribute('aria-label'), /第6帝国视角.*战争迷雾/)
    await shot('phone-nation')
    await click('#close')
    await click('header .sound-toggle')
    await p.locator('#sound-panel input[name="music"]').press('Home')
    await click('#sound-mute')
    assert.equal(await p.locator('#sound-mute').getAttribute('aria-pressed'), 'true')

    // Identical models must not substitute player nicknames into diplomatic text.
    for (const seat of ['A', 'B', 'C']) data.status.matches[0].config.models[seat] = 'moonshot|kimi-k3.2-flash'
    data.frame.state.nations.A.nick = '沧澜'
    data.frame.state.nations.B.nick = '铁壁'
    data.frame.state.nations.C.nick = '玄枢'
    data.frame.state.events.push({
      kind: 'mail', c: 'A', to: 'BC', private: 'ABC', at: null,
      text: 'A → BC　B，请与C会合于天狼星A。AI',
    })
    await goto()
    assert.equal(await p.locator('.country svg.mark-kimi').count(), 3)
    assert.equal(await p.locator('.realm svg.mark-kimi').count(), 3)
    await click('header .sound-toggle')
    assert.equal(await p.locator('#sound-panel input[name="music"]').inputValue(), '0')
    assert.equal(await p.locator('#sound-mute').getAttribute('aria-pressed'), 'true')
    await p.keyboard.press('Escape')
    await click('header [data-open="mail"]')
    const mail = await p.locator('#body .entry').first().textContent()
    assert.match(mail, /沧澜 → 铁壁、玄枢　铁壁，请与玄枢会合于天狼主星。AI/)
    assert.doesNotMatch(mail, /kimi/i)

    Object.assign(data, opening(dir, true))
    const age = data.frame.state.age
    data.frame.state.ruleset = 37
    age.reputation = { A: 19, B: -7 }
    age.assurances = { BA: 9 }
    age.demands = { FC: 14 }
    age.offensives = { CD: { target: 'A', until: 20 } }
    data.frame.state.nations.A.agent.politics = {
      trait: '守信', goal: '保障通航', memory: [{ day: 0, peer: 'B', text: '背盟' }],
    }
    data.frame.state.nations.B.agent.politics = { trait: '善谋', goal: '封锁北线', memory: [] }
    age.fronts = {
      AB: { since: 0, last: 0, loss: { A: 8, B: 27 }, fatigue: { A: 8, B: 16 } },
      DF: { since: 0, last: 0, loss: { D: 34, F: 0 }, fatigue: { D: 17, F: 0 } },
    }
    data.frame.state.contracts = { CE: { start: 0, term: 12, goods: { C: '晶3', E: '能8' } } }
    const research = data.frame.state.nations.F.research
    research.tree.舰工 = [...age.tree.舰工.slice(0, 5), '蜂群船坞']
    research.count = 6
    research.perks = ['蜂群船坞']
    // A later shift in national policy must not redirect prerequisites to the rejected doctrine.
    Object.assign(data.frame.shipyard.yards.F, {
      available: ['护卫舰', '驱逐舰', '巡洋舰', '战列舰', '航母', '蜂巢母舰'],
      fork: '甲', next: '火控',
    })
    age.crisis = { name: '裂隙入侵', start: 27, end: 36, need: 36, aid: { A: 4, C: 6 }, pledges: { A: 12, C: 16 } }
    age.treaties = { A: { op: '通', to: 'B', until: 12 }, C: { op: '密', to: 'D', until: 10 } }
    age.crisis.sector = '矿'
    Object.assign(data.frame.state.nations.A.economy, { processed:2, jointLabs:true, recoveryUntil:6 })
    age.crisis.appeals = { A:'B', C:'D' }
    age.crisis.standby = { A:4, C:18 }
    age.crisis.topped = { A:2 }
    age.treaties.E = { op:'贸', to:'F', goods:{ E:'矿8', F:'晶3' }, until:9 }
    age.embargo = { CD:11 }
    data.frame.state.events.push({
      kind: 'trade', c: 'C', other: 'E', private: 'CE', at: null,
      installment: 5, term: 12, offer: '合同', text: 'C 交付 晶3，E 交付 矿8',
    })
    data.frame.state.events.push(
      {kind:'mail', c:'A', to:'B', private:'AB', at:null, body:'守住北境 <北门>', text:'A → B　守住北境 <北门>', terms:'12日合约 · 每日我付矿8，收晶3'},
      {kind:'mail', c:'B', to:'A', private:'BA', at:null, body:'主力正在赶来', text:'B → A　主力正在赶来'},
      {kind:'support', c:'B', other:'A', private:'AB', at:1, relation:'增援', units:[12,14], energy:10, text:'B 联防增援'},
      {kind:'mail', c:'D', to:'F', private:'DF', at:null, body:'绕道西翼', text:'D → F　绕道西翼'},
      {kind:'politics', tag:'bluff', c:'B', other:'A', private:'B', at:null, text:'虚构舰队规模'},
      {kind:'politics', tag:'intel', c:'B', other:'A', private:'A', at:null, text:'收到北线战报'},
      {kind:'politics', tag:'plot', c:'D', other:'F', private:'D', at:null, text:'秘邀夹击'},
      {kind:'pact', c:'D', other:'F', relation:'毁约', private:'', at:null, text:'D 毁约 · 与 F 的联邦终止'}
    )
    await goto()
    await click('#tech-tab')
    await p.waitForSelector('.rd-hangar canvas')
    assert.equal(await p.locator('.rd-node').count(), 10)
    assert.equal(await p.locator('.rd-top select option').count(), 6)
    assert.match(await p.locator('.rd-details').innerText(), /焚天光矛/)
    assert.match(await p.locator('.rd-details').innerText(), /22 项/)
    assert.equal(await p.locator('.rd-node.lit').count(), 1)
    assert.ok(await p.locator('dialog.research-viewer').evaluate(el => el.scrollWidth <= el.clientWidth))
    await click('.rd-details [data-hull="天启"]')
    assert.match(await p.locator('.rd-details').innerText(), /天启脉冲炮/)
    await click('.rd-details [data-topic="火控-3"]')
    assert.equal(await p.locator('.rd-track button').count(), 70)
    assert.match(await p.locator('.rd-details').innerText(), /热沉网络/)
    assert.ok(await p.locator('.rd-matrix').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    await click('.rd-details [data-hull="天启"]')
    await shot('mobile-tech')
    await p.keyboard.press('Escape')
    await click('#fresh')
    assert.equal(await p.locator('#era').inputValue(), 'civil')
    assert.equal(await p.locator('#targetTokens').inputValue(), '100000')
    assert.match(await p.locator('#goal').innerText(), /第 120 日文明分/)
    await p.selectOption('#era', 'classic')
    assert.match(await p.locator('#goal').innerText(), /领先至少 2 项/)
    await click('#close')
    await click('#rail-tab')
    await click('.country[data-key="A"]')
    await p.waitForSelector('#drawer .national-policy')
    const economy = await p.locator('#drawer .civilization').innerText()
    assert.match(economy, /政治人格[\s\S]*守信[\s\S]*国际声誉[\s\S]*\+19[\s\S]*秘密目标[\s\S]*保障通航/)
    await click('.political-record summary')
    assert.match(await p.locator('.political-record').innerText(), /背盟/)
    for (const detail of ['产业分工', '进口加工', '2 批', '今日科研 +2', '重建回收']) assert.ok(economy.includes(detail), detail)
    assert.equal(await p.locator('.research-path span').count(), 70)
    await click('.civilization [data-act="research"]')
    assert.equal(await p.locator('.rd-top select option').count(), 1)
    assert.equal(await p.locator('.rd-top select').inputValue(), 'A')
    await click('.rd-top [data-dismiss]')
    assert.match(await p.locator('.relief-report').innerText(), /已交 4 . 认缴 12/)
    assert.equal(await p.locator('.relief-meter progress').getAttribute('value'), '10')
    assert.ok(await p.locator('.civilization').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    await click('#close')
    await click('.rail-close')
    await click('header [data-open="mail"]')
    await click('.front-report summary')
    const own = await p.locator('#body').innerText()
    assert.match(own, /损失 8 艘 · 厌战 8 · 矿能 −10%/)
    assert.doesNotMatch(own, /损失 27 艘|损失 34 艘|长期商路/)
    assert.match(own, /矿产供应/)
    assert.equal(await p.locator('.industry-list .row').count(), 1)
    assert.match(own, /军事通行/)
    assert.match(own, /缺 26 合金/)
    assert.match(own, /备付 4/)
    assert.match(own, /含补缴 2/)
    assert.equal(own.match(/募捐/g)?.length, 1)
    assert.doesNotMatch(own, /秘密同盟|认缴 16|备付 18|矿8换晶3|暂停商约/)
    await shot('private-relief')
    assert.doesNotMatch(own, /绕道西翼/)
    await click('[data-act="filter"][data-key="politics"]')
    const report = await p.locator('#body').innerText()
    assert.match(report, /待核情报[\s\S]*收到北线战报/)
    assert.match(report, /毁约/)
    assert.match(report, /承诺不攻 · 至第 9 天/)
    assert.doesNotMatch(report, /虚构舰队规模|欺骗|秘邀夹击|封锁北线|索贡|密约进攻/)
    assert.equal(await p.locator('.reputation-board button').count(), 1)
    assert.ok(await p.locator('#body').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    await click('[data-act="filter"][data-key="mail"]')
    assert.equal(await p.locator('.talk-preview').count(), 1)
    await click('.talk-preview')
    assert.equal(await p.locator('.talk-line').count(), 2)
    assert.match(await p.locator('.talk-terms').innerText(), /每日我付矿8，收晶3/)
    assert.match(await p.locator('.talk-outcome[data-key$=":1:support"]').innerText(), /增援.*2 艘抵达.*消耗 10 能/)
    assert.match(await p.locator('.talk-log').innerText(), /守住北境 <北门>[\s\S]*主力正在赶来/)
    assert.match(await p.locator('.talk-log').innerText(), /待核情报/)
    assert.doesNotMatch(await p.locator('.talk-log').innerText(), /欺骗|虚构舰队规模/)
    assert.ok(await p.locator('#body').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    await click('.talk-heading button')
    assert.equal(await p.locator('.talk-preview').count(), 1)
    await goto()
    await click('header [data-open="mail"]')
    await click('.front-report summary')
    const all = await p.locator('#body').innerText()
    assert.match(all, /损失 34 艘 · 厌战 17 · 矿能 −20%/)
    assert.match(all, /长期商路余 11 天/)
    assert.match(all, /会谈 2/)
    assert.match(all, /商约 5\/12/)
    assert.equal(await p.locator('.industry-list .row').count(), 6)
    assert.match(all, /互补/)
    assert.match(all, /秘密同盟/)
    assert.match(all, /认缴 16/)
    assert.match(all, /三日商约 · 每日矿8换晶3/)
    assert.match(all, /暂停商约至第 11 日/)
    assert.equal(all.match(/募捐/g)?.length, 2)
    await click('[data-act="filter"][data-key="politics"]')
    assert.equal(await p.locator('.reputation-board button').count(), 6)
    assert.match(await p.locator('#body').innerText(), /索贡 · 至第 14 天[\s\S]*密约进攻/)
    assert.match(await p.locator('#body').innerText(), /战略欺骗[\s\S]*虚构舰队规模/)
    await click('.reputation-board [data-key="B"]')
    assert.match(await p.locator('.political-record').innerText(), /善谋[\s\S]*-7[\s\S]*封锁北线/)
    await click('#close')
    await p.setViewportSize({ width: 1440, height: 900 })
    await click('#tech-tab')
    await p.selectOption('.rd-top select', 'D')
    await click('.rd-node[data-hull="泰坦"]')
    await click('[data-magnify="1"]')
    await click('[data-reset]')
    await p.locator('.rd-hangar canvas').press('ArrowRight')
    assert.equal(await p.locator('[data-spin]').getAttribute('aria-pressed'), 'false')
    await click('.rd-details [data-topic="舰工-5"]')
    assert.match(await p.locator('.rd-details').innerText(), /泰坦工程/)
    await click('.rd-matrix [data-topic="舰工-6"]')
    await click('.rd-details [data-hull="蜂巢母舰"]')
    assert.match(await p.locator('.rd-details').innerText(), /蜂群机翼/)
    await shot('desktop-tech')
    await p.selectOption('.rd-top select', 'F')
    await click('.rd-node[data-hull="焚天神兵"]')
    await click('.rd-details [data-topic="舰工-6"]')
    assert.match(await p.locator('.rd-details').innerText(), /蜂群船坞[\s\S]*已掌握/)
    await p.keyboard.press('Escape')
    await p.waitForSelector('.research-viewer', {state: 'hidden'})
    Object.assign(data, opening(dir, true, true))
    await goto()
    assert.equal(await p.locator('.country').count(), 12)
    await shot('large')
    await click('[data-open="log"]')
    assert.match(await p.locator('.era-history').innerText(), /双旋臂.*257 星系/)
    await click('#close')
    await click('#fresh')
    await p.selectOption('#era', 'eternal')
    await p.selectOption('#count', '12')
    await p.selectOption('#width', '257')
    await p.selectOption('#shape', '双旋臂')
    assert.equal(await p.locator('#drawer .player .model-trigger:enabled').count(), 12)
    assert.match(await p.locator('#goal').innerText(), /复国/)
    await shot('campaign')
    await p.setViewportSize({ width: 390, height: 844 })
    await shot('campaign-mobile')
    assert.ok(await p.locator('#drawer').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    assert.deepEqual(errors, [])
  } finally {
    await b.close()
  }
})

const soundRoot = path.resolve(__dirname, '../public/games/starorbit')
const moduleText = fs.readFileSync(path.join(soundRoot, 'soundtrack.js')).toString('base64')
const music = import('data:text/javascript;base64,' + moduleText)

test('public signals, diplomatic tags and finales have a single defined priority', async () => {
  const {snapshot} = await music
  const pact = relation => ({kind:'pact', relation})
  const battle = {kind:'battle'}
  assert.deepEqual(snapshot(null, []), {theme:'atlas', cue:undefined})
  assert.deepEqual(snapshot(null, [battle,pact('毁约')]), {theme:'eclipse',cue:'betrayal'})
  assert.deepEqual(snapshot(null, [pact('结盟')]), {theme:'council',cue:'alliance'})
  assert.deepEqual(snapshot(null, [{kind:'politics',tag:'plot_invite'}]), {theme:'council',cue:'secret'})
  assert.deepEqual(snapshot(null, [{kind:'mail'},battle]), {theme:'armada',cue:'battle'})
  assert.deepEqual(snapshot(null, [], true), {theme:'eclipse',cue:undefined})
  assert.deepEqual(snapshot(null, [{kind:'crisis'}],false,true), {theme:'atlas',cue:'relief'})
  assert.deepEqual(snapshot({winners:''}, [battle]), {theme:'coda',cue:'draw'})
  assert.deepEqual(snapshot({winners:'AC'}, [battle]), {theme:'coda',cue:'victory'})
})

test('salvos prioritise heavy weapons and coalesce shield hits with losses', async () => {
  const {salvo} = await music
  const tracks = [{id:1, weapon:'焚天光矛'}, {id:2, plating:'力场',death:5}, {id:3, weapon:'鱼雷'}]
  const ticks = salvo({tracks, shots:[[1,3,1,2,8],[1,3,3,2,2],[3,5,3,2,5],[4,6,1,2,0]]})
  assert.equal(ticks.get(1).launch.kind,'lance')
  assert.equal(ticks.get(3).launch.kind,'torpedo')
  assert.equal(ticks.get(3).impact.kind,'shield')
  assert.equal(ticks.get(5).impact.kind,'death')
  assert.equal(ticks.has(6),false)
})

test('field sounds require real interventions and prioritise a destroyed station', async () => {
  const {salvo} = await music
  const action = {tracks:[{id:0, death:8},{id:2, exit:6}], shots:[]}
  const hits = [{tick:4, src:0, dst:2, delta:-1}, {tick:8, src:0, dst:2, delta:-1}]
  const ticks = salvo({...action,field:{key:'rescue',hits}})
  assert.equal(ticks.get(4).impact.kind,'rescue')
  assert.equal(ticks.get(6).impact.kind,'retreat')
  assert.equal(ticks.get(8).impact.kind,'collapse')
  assert.equal(salvo({...action,field:{key:'cover',hits}}).get(4).impact.kind,'cover')
  assert.equal(salvo({...action,field:{key:'echo',hits:[{tick:3,src:2,dst:0,delta:1}]}}).get(3).impact.id,2)
  assert.equal(salvo({...action,field:{key:'rescue'}}).has(4),false)
})

test('Chrome decodes the score, honours user choices and keeps silent during seeks', async () => {
  const b = await chromium.launch({channel:'chrome',headless:true,args:['--no-proxy-server']})
  try {
    const page = await b.newPage({viewport:{width:360,height:700}})
    page.setDefaultTimeout(6500)
    const errors = [], loads = []
    let release
    const first = new Promise(resolve => { release = resolve })
    page.on('pageerror', e => errors.push(e.message))
    const origin = 'https://arena.test/games/starorbit/'
    const html = fs.readFileSync(path.join(soundRoot,'index.html'),'utf8')
    const panel = html.match(/<div id="sound-panel"[\s\S]*?<\/div>/)[0]
    await page.route('**/*', async route => {
      const url = route.request().url()
      if (!url.startsWith(origin)) return route.abort()
      const file = url.slice(origin.length)
      if (!file) return route.fulfill({contentType:'text/html',body:
        '<meta charset="UTF-8"><button class="sound-toggle">音</button><span id="local-tags"></span>'+panel})
      if (file.endsWith('.mp3')) {
        loads.push(file)
        if (loads.length === 1) await first
      }
      if (!/^(?:audio\/[a-z]+\.mp3|[a-z]+\.js)$/.test(file)) return route.abort()
      return route.fulfill({path:path.join(soundRoot,file)})
    })
    await page.goto(origin)
    await page.evaluate(async () => {
      window.audioModule = await import('./audio.js')
      window.starts = []
      const start = OscillatorNode.prototype.start
      OscillatorNode.prototype.start = function (...params) {
        starts.push(this.type)
        return start.apply(this,params)
      }
      audioModule.bindSound()
    })
    assert.equal(loads.length,0)
    await page.locator('.sound-toggle').first().click()
    const {songs} = await music
    const waitFor = title => page.waitForFunction(t => document.querySelector('#sound-now').textContent===t,title)
    await waitFor('载入 ' + songs.atlas)
    await page.evaluate(() => {
      audioModule.soundDay(8,{turn:1},[],false,'A')
      audioModule.soundDay(8,{turn:2},[{kind:'battle'}],true,'A')
      audioModule.soundDay(8,{turn:3},[{kind:'mail'}],true,'A')
      audioModule.soundDay(8,{turn:4},[],true,'A')
    })
    release()
    await waitFor(songs.atlas)
    assert.deepEqual(loads,['audio/atlas.mp3'])
    const counts = await page.evaluate(() => {
      starts.length = 0
      return ['orbit','orbit','hole','fleet','lane',''].map(s => {
        audioModule.soundSpace(s)
        return starts.length
      })
    })
    assert.ok(counts[0]>0 && counts[1]===counts[0] && counts[4]>counts[3] && counts[5]===counts[4])
    await page.locator('[name=ambient]').press('Home')
    assert.equal(await page.evaluate(() => JSON.parse(localStorage['starorbit.audio']).ambient),0)
    for (const name of ['armada','council','eclipse','coda']) {
      await page.selectOption('#sound-track',name)
      await waitFor(songs[name])
    }
    assert.equal(loads.length,5)
    assert.equal(await page.evaluate(() => JSON.parse(localStorage['starorbit.audio']).track),'coda')
    await page.selectOption('#sound-track','auto')
    await waitFor(songs.atlas)
    await page.evaluate(() => audioModule.soundView('mail',false))
    await waitFor(songs.council)
    await page.evaluate(() => audioModule.soundView('',false))
    const measured = await page.evaluate(() => {
      const {soundDay,combatSound} = audioModule
      const state = {turn:1, events:[{kind:'politics',tag:'broken'}]}
      const result = []
      starts.length = 0
      soundDay(12,state,[],true,'A')
      soundDay(12,{turn:2},[],true,'A')
      soundDay(12,{turn:3},[{kind:'mail'}],true,'B')
      soundDay(12,{turn:4},[{kind:'mail'}],false,'B')
      result.push(starts.length)
      soundDay(12,{turn:5},[{kind:'mail'}],true,'B')
      result.push(starts.length)
      soundDay(12,{turn:5},[{kind:'mail'}],true,'B')
      const show = combatSound({tracks:[{id:1,weapon:'天启脉冲炮'},{id:2,death:2}],shots:[[1,2,1,2,1]]},()=>-.7)
      show(2,false)
      show(0,true)
      result.push(starts.length)
      show(1,true)
      result.push(starts.length)
      return result
    })
    assert.equal(measured[0],0)
    assert.ok(measured[1]>0 && measured[1]===measured[2] && measured[3]>measured[2])
    await page.click('#sound-mute')
    assert.equal(await page.evaluate(() => {
      starts.length = 0
      audioModule.soundDay(12,{turn:6,result:{winners:'A'}},[],true,'B')
      audioModule.soundSpace('fleet')
      return starts.length
    }),0)
    await page.keyboard.press('Escape')
    assert.equal(await page.locator('#sound-panel').isVisible(),false)
    assert.deepEqual(errors,[])
  } finally {await b.close()}
})
