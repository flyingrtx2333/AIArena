import { t } from '/shared/locale.js'
import { matchModelBrand, brandSvg } from '/logos.js'
import { createModelPicker, shortModelName } from '/shared/providers-modal.js'
import { createUsageModal } from '/shared/usage-modal.js'
import { B, R, H, CHUNK, clamp, mix } from './world.js'
import {
  steps,
  meadow,
  begin,
  tick,
  observe,
  decide,
  report,
  free,
  defaultModel,
  verbs,
  structures,
  survey,
  people,
} from './town.js'
import { dayOf, phaseOf, phases, daylight, fruit, selfView } from './life.js'
import { settlement, duration, isLife, extended, local } from './settlement.js'
import { atlas } from './atlas.js'
import { replays as archives } from './replays.js'
import { islandReplay, shoreReplay } from './island-replay.js'
import { weatherAt } from './island.js'
const replays = { ...archives, island: islandReplay, shore: shoreReplay }
const islandSeeds = { island: 906, shore: 916 }

const $ = (id) => document.getElementById(id)
const descriptions = {
  shore: '晴天开局，三人在入夜前遇到大雨。',
  island: '天气影响视野、体力和果丛生长。三人自由行动。',
  traces: '第 14 至 18 天。三人记得彼此的往来，也可以在路上留下文字。',
  nearby: '第 9 至 13 天。三人带着过去的记忆，依据各自的见闻自由行动。',
  lives: '接续海湾三日，观察第 4 至 8 天。三人自己选择经历、描述性格、决定去向。',
  days: '接着合建后的现场生活三天，三人都没有指定任务。',
  feast: '同一个起点。只有小栎想在第三天黄昏请大家吃果子，另外两人事先不知情。',
  free: '没有预设任务，各自决定想做什么。',
  castle: '只有小栎想建城堡，另外两人事先不知情。',
  joint: '三人已约好合建城堡，自行分工。',
  team: '三人已约好合建城堡，自行分工。使用模型中心的推理设置。',
  kimi: '三人已约好合建城堡，由 WorkBuddy Kimi 决策，附带俯视高度图。',
}
function control(container, html, fn) {
  const el = document.createElement('button')
  el.innerHTML = html
  el.onclick = fn
  $(container).append(el)
  return el
}
function actionDescription(p) {
  const { d, n, skipped, reason, ate } = p.job
  const parts = [t(p.result)]
  if (reason && !p.result.includes(reason)) parts.push(t(reason))
  if (p.life) {
    if (d.boxes?.length === 1) {
      const [x, z, x2, z2, h, h2, mat] = d.boxes[0]
      if (x === x2 && z === z2 && h === h2) parts.push(t(mat) + ' (' + [x, z, h].join(',') + ')')
    }
    if (!n && skipped) parts.push(t(skipped))
    if (!n && d.act === 'gather' && !reason) parts.push(t('料堆已空'))
    if (ate) parts.push(t(p.life.self ? '吃果' : '自动吃果') + ' 1')
    if (d.eat && !ate) parts.push(t('没有果子可吃'))
    if (d.act !== 'go') parts.push('[' + [Math.floor(p.x), Math.floor(p.z) - 16].join(',') + ']')
  }
  return parts.join(' · ')
}
function floorPlan({ cells, highest, covered, enclosed }) {
  const canvas = $('site'),
    ctx = canvas.getContext('2d')
  const colors = [...$('people').children].map((row) => getComputedStyle(row).getPropertyValue('--mark'))
  const size = canvas.width / 13
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = '#ffffff0e'
  for (let x = 0; x < 13; x++)
    for (let z = 0; z < 13; z++) ctx.fillRect(x * size, z * size, size - 3, size - 3)
  ctx.font = 'bold 26px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  for (const { x, z, height, name, canStand } of cells) {
    const left = (x + 6) * size,
      top = (z + 6) * size
    ctx.fillStyle = colors[people.indexOf(name)]
    ctx.fillRect(left, top, size - 3, size - 3)
    ctx.fillStyle = '#10252d'
    ctx.fillText(String(height), left + size * 0.46, top + size * 0.5)
    if (canStand) ctx.fillRect(left + 10, top + size - 9, size - 23, 6)
  }
  $('legend').replaceChildren(
    ...people.map((name, i) => {
      const text = document.createElement('b')
      text.style.color = colors[i]
      text.textContent = '■ ' + t(name)
      return text
    }),
  )
  $('dimensions').textContent = [
    t('最高层数') + ' ' + highest,
    t('围住的空格') + ' ' + enclosed,
    t('可穿行的架空格') + ' ' + covered,
  ].join(' · ')
}
function drawSight(view, colors, actors) {
  const { players, land, life, stock } = view
  const ctx = $('area').getContext('2d')
  const center = (v) => (v + 8) * 20 + 10
  const dot = ([x, z], r, color) => {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(center(x), center(z), r, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.fillStyle = '#10202a'
  ctx.fillRect(0, 0, 340, 340)
  if (view.weather) {
    const [px, pz] = view.here.at
    const plot = ([x, z], size, color) => dot([((x - px) * 340) / 360, ((z - pz) * 340) / 360], size, color)
    const cell = 340 / 9
    view.nearby_terrain.slice(1).forEach((row, j) => {
      const terrain = row.slice(-9)
      for (let i = 0; i < 9; i++) {
        ctx.fillStyle =
          { '~': '#224c65', '^': '#b3aa94', '+': '#457963', '-': '#2c5855' }[terrain[i]] || '#356960'
        ctx.fillRect(i * cell, j * cell, cell - 1, cell - 1)
      }
    })
    for (const [x, z, h] of view.land) if (h === 1 || h === 2) plot([x, z], 6, '#c6bfa6')
    for (const shrub of view.shrubs) plot(shrub.at, 6, shrub.果 ? '#ff756c' : '#152a30')
    if (view.ball) plot(view.ball, 7, '#ffcc73')
    for (const q of players) plot(q.at, 10, colors[actors.findIndex((p) => p.name === q.name)])
    $('visible').replaceChildren()
    $('findings').replaceChildren()
    const { weather, body } = view
    detail($('visible'), view.name + ' [' + view.here.at + ']', [
      [t(weather.天), weather.气温 + '°C', t(weather.头顶遮蔽 ? '有遮蔽' : '露天')].join(' · '),
      t('视距') + ' ' + weather.视距 + ' · ' + t('湿度') + ' ' + body.湿度 + '/4',
      t('体力') + ' ' + body.体力 + '/6 · ' + t('果') + ' ' + view.bag.果,
      ...players.filter((q) => q.name !== view.name).map((q) => t(q.name) + ' [' + q.at + '] ' + q.mood),
      view.ball && t('球') + ' [' + view.ball + ']',
    ])
    detail(
      $('visible'),
      '果丛',
      view.shrubs.map((o) => '[' + o.at + '] × ' + o.果),
    )
    detail(
      $('findings'),
      '上轮看见',
      view.witnessed.map((q) => t(q.name) + ' · ' + t(verbs[q.act]) + ' [' + q.at + ']'),
    )
    detail(
      $('findings'),
      '上轮听到',
      view.heard
        .filter((m) => m.turn === view.turn - 1 && m.by !== view.name && m.kind !== 'whisper')
        .map((m) => t(m.by) + ' · ' + m.text),
    )
    detail(
      $('findings'),
      '行动结果',
      view.memory.slice(-2).map((m) => m.result),
    )
    detail(
      $('findings'),
      '眼前留言',
      view.signs_nearby.map((m) => t(m.by) + ' · ' + m.text),
    )
    return
  }
  land.forEach((line, z) =>
    [...line].forEach((cell, x) => {
      ctx.fillStyle = { '?': '#172934', '#': '#c6bfa6', '.': '#356960' }[cell]
      ctx.fillRect(x * 20, z * 20, 18, 18)
    }),
  )
  $('visible').replaceChildren()
  for (const s of life.眼前留言 || []) {
    ctx.fillStyle = '#ffda77'
    ctx.fillRect(center(s.at[0]) - 10, center(s.at[1]) - 10, 9, 7)
  }
  for (const o of life.果丛) dot(o.at, 6, o.果 ? '#ff756c' : '#152a30')
  for (const { name, at } of players) {
    const color = colors[actors.findIndex((p) => p.name === name)]
    dot(at, 10, '#10202a')
    dot(at, 8, color)
    const el = document.createElement('b')
    el.style.color = color
    el.textContent = t(name) + '  [' + at + ']'
    $('visible').append(el)
  }
  const findings = $('findings')
  findings.replaceChildren()
  function detail(parent, label, lines) {
    const el = document.createElement('div')
    const key = document.createElement('span')
    key.textContent = t(label)
    el.append(key, lines.filter(Boolean).join('\n') || '—')
    parent.append(el)
  }
  detail(
    $('visible'),
    '果丛',
    life.果丛.map((o) => '[' + o.at + '] × ' + o.果),
  )
  detail(
    $('visible'),
    '料堆',
    Object.entries(stock).map(([m, s]) => t(m) + ' × ' + s.看见),
  )
  detail(findings, '上轮看见', life.上轮见闻)
  detail(findings, '上轮听到', life.听到)
  const f = life.受挫记录.at(-1)
  detail(findings, '最近受挫', [f && f.最近 + ' · ' + f.结果 + ' × ' + f.次数])
  detail(findings, '自己的经验', [life.自己的经验])
  if (life.往来) {
    detail(
      findings,
      '眼前留言',
      life.眼前留言.map((s) => t(s.name) + ' [' + s.at + '] ' + s.text),
    )
    for (const record of life.往来) {
      const lines = []
      for (const key of ['最近听到', '从前听到', '最近看见', '上次交付']) {
        const item = record[key]
        if (item) lines.push(t(key) + ' · ' + item.join(' '))
      }
      for (const line of record.交付时及随后听到 || []) lines.push(line[0] + ' “' + line[1] + '”')
      detail(findings, t(record.人) + ' · ' + t('往来'), lines)
    }
  }
}
export function spectate(world, scene, game) {
  const canvas = $('world'),
    view = game.player
  const query = new URLSearchParams(location.search)
  let mode = Object.hasOwn(replays, query.get('experiment')) ? query.get('experiment') : 'island'
  let islandSeed = islandSeeds[mode] ?? 906
  if (islandSeeds[mode]) {
    world = meadow(true)
    scene.reset(world)
  }
  let actors = settlement(islandSeeds[mode] ? 'island' : mode, world, islandSeed).actors,
    figures = actors.map((p) => ({ ...p })),
    turn = 1,
    step = 0,
    time = -1.8,
    speed = 1,
    running = true
  let focus = -1,
    drag,
    yaw = world.life ? 0.1 : 0,
    angle = world.life ? 0.28 : 0.19,
    zoom = 1,
    ready = false,
    ended = false,
    requesting = false,
    serial = 0,
    live = false,
    decisions = []
  let turns = replays[mode]
  let serverMode = false,
    serverStatus = null,
    activeMatch = null,
    targetId = null,
    pollTimer = 0,
    isOwner = false
  const modeNames = {
    island: '风雨海岛',
    shore: '晴转大雨',
    kimi: '合建 · Kimi',
    team: '合建 · 推理',
    joint: '约好合建',
    castle: '一人想建城堡',
    free: '自由生活',
    traces: '海湾足迹',
    nearby: '身边见闻',
    lives: '自由探索',
    days: '海湾三日',
    feast: '乔迁宴',
  }
  function restart() {
    return islandSeeds[mode]
      ? settlement('island', undefined, islandSeed)
      : settlement(serverMode ? 'free' : mode, serverMode ? meadow(true) : undefined)
  }
  const totalTurns = () => (serverMode || islandSeeds[mode] ? turns.length : duration(mode))
  // Keep each life experiment in its own tab. Save accepted decisions, even
  // when a peer hasn't responded. Reloading never makes a model call.
  const slot = (id) => 'arena.wilds.life.v1.' + id
  function checkpoint() {
    if (!isLife(mode)) return
    try {
      sessionStorage.setItem(slot(mode), JSON.stringify([...turns, decisions]))
    } catch {
      game.notify('无法保存，请检查浏览器存储空间')
    }
  }
  function savedRun(id) {
    if (!isLife(id)) return
    try {
      const rows = JSON.parse(sessionStorage.getItem(slot(id)))
      if (!Array.isArray(rows) || !rows.length || rows.length > duration(id)) return
      const last = rows.pop()
      if (!Array.isArray(last) || last.length > actors.length) return
      if (actors.every((_, i) => last[i])) rows.push(last)
      if (
        !rows.every((row) => Array.isArray(row) && row.length === actors.length && row.every((d) => d?.act))
      )
        return
      return { rows, partial: rows.at(-1) === last ? [] : last }
    } catch {
      return
    }
  }
  const picker = createModelPicker()
  const usage = createUsageModal({
    game: 'wilds',
    seatColors: { 小栎: '#e36a30', 阿澈: '#167f96', 南星: '#9453ab' },
  })
  const usageData = () => ({
    match: activeMatch,
    matches: serverStatus?.matches || [],
    models: serverStatus?.models || modelLabels,
    calls: matchCalls,
  })
  const modes = [...$('modes').children]
  const rows = actors.map((p, i) => {
    const row = control(
      'people',
      '<span class="row-head"><span class="actor-face"><img alt=""></span><span class="model-slot"></span><b></b><em></em><small></small></span><span class="row-model"></span><span class="needs"><label></label><meter min="0" max="5"></meter><label></label><meter min="0" max="5"></meter><strong></strong></span><span class="speech"></span>',
      () => follow(i),
    )
    row.querySelector('b').textContent = t(p.name)
    for (const [k, title] of ['饱食', '体力'].entries()) {
      row.querySelectorAll('label')[k].textContent = t(title)
      row.querySelectorAll('meter')[k].setAttribute('aria-label', t(title))
    }
    row.querySelector('.actor-face img').onerror = function () {
      this.parentElement.hidden = true
    }
    const tag = control(
      'tags',
      '<i></i><span class="model-slot"></span><b></b><em class="think-pill" hidden></em><span hidden></span>',
      () => follow(i),
    )
    tag.className = 'tag'
    tag.querySelector('b').textContent = t(p.name)
    tag.querySelector('.think-pill').textContent = t('思考中')
    return row
  })
  const track = []
  const dayLabel = (n) =>
    t(
      [
        '第一天',
        '第二天',
        '第三天',
        '第四天',
        '第五天',
        '第六天',
        '第七天',
        '第八天',
        '第九天',
        '第十天',
        '第十一天',
        '第十二天',
        '第十三天',
        '第十四天',
        '第十五天',
        '第十六天',
        '第十七天',
        '第十八天',
      ][n - 1 + (world.life?.offset || 0) / phases.length],
    )
  function stamp(n) {
    if (world.island) return 'D' + dayOf(n) + ' · ' + t(phaseOf(n)) + ' · ' + t(weatherAt(islandSeed, n).sky)
    return world.life ? dayLabel(dayOf(n)) + ' · ' + t(phaseOf(n)) : t('回合') + ' ' + n
  }
  const trails = atlas(game, rows, stamp, (n, selected) => {
    seek(n)
    if (selected !== focus) follow(selected)
  })
  $('trail').onclick = () =>
    trails.open(live ? turns.slice(0, turn - 1) : turns, turn, live, focus, world.island?.seed)
  function updateTrack() {
    const key = serverMode ? 'match-' + targetId + '-' + turns.length : mode
    if ($('track').dataset.mode === key) return
    $('track').dataset.mode = key
    $('track').replaceChildren()
    track.length = 0
    const count = totalTurns()
    for (let n = 1; n <= count; n++) {
      const el = control('track', '<i></i>', () => seek(n))
      el.title = stamp(n)
      el.setAttribute('aria-label', el.title)
      if (!serverMode && world.life && n > 1 && phaseOf(n) === phases[0]) el.className = 'dawn'
      track.push(el)
    }
  }
  function follow(index) {
    focus = focus === index ? -1 : index
    zoom = 1
    yaw = isLife(mode) ? (focus < 0 ? 0.1 : Math.atan2(actors[focus].x, 10)) : 0
    angle = focus < 0 ? (isLife(mode) ? 0.28 : 0.42) : 0.18
    rows.forEach((el, i) => el.setAttribute('aria-pressed', focus === i))
    $('wide').setAttribute('aria-pressed', focus < 0)
  }
  let selectedModel = free,
    modelLabels = {},
    serverProfiles = {}
  let draftModels = Object.fromEntries(actors.map((p) => [p.name, free]))
  function seatModelKey(index) {
    if (serverMode) return activeMatch?.config?.models?.[actors[index].name] || defaultModel
    if (live) return draftModels[actors[index].name] || selectedModel
    return mode === 'kimi' ? defaultModel : free
  }
  function updateIdentity(row, tag, modelKey, isThinking) {
    const brand = matchModelBrand(modelKey)
    const faceImg = row.querySelector('.actor-face img')
    const faceSrc = '/shared/actors/faces/' + brand + '.webp'
    if (faceImg.dataset.brand !== brand) {
      faceImg.dataset.brand = brand
      faceImg.parentElement.hidden = false
      faceImg.src = faceSrc
    }
    const logoHtml = brandSvg(brand, 'model-logo')
    const rSlot = row.querySelector('.model-slot')
    const tSlot = tag.querySelector('.model-slot')
    if (rSlot.dataset.brand !== brand) {
      rSlot.dataset.brand = brand
      rSlot.innerHTML = logoHtml
    }
    if (tSlot.dataset.brand !== brand) {
      tSlot.dataset.brand = brand
      tSlot.innerHTML = logoHtml
    }
    const shortName = shortModelName(modelKey)
    const labelBox = row.querySelector('.row-model')
    const editable =
      isOwner &&
      serverMode &&
      targetId === serverStatus?.id &&
      !activeMatch?.result &&
      !serverStatus?.running &&
      !serverStatus?.busy
    const chipKey = shortName + '|' + editable
    if (labelBox.dataset.key !== chipKey) {
      labelBox.dataset.key = chipKey
      labelBox.replaceChildren()
      const pill = document.createElement('span')
      pill.className = 'model-tag' + (editable ? ' editable' : '')
      pill.textContent = shortName
      if (editable) {
        pill.title = t('点击切换模型')
        pill.onclick = (e) => {
          e.stopPropagation()
          const seatName = actors[rows.indexOf(row)].name
          const assignments = actors.map((p, k) => ({
            key: activeMatch?.config?.models?.[p.name] || '',
            position: p.name,
            name: '',
            current: k === rows.indexOf(row),
          }))
          picker.open({
            title: t('选择模型') + ' · ' + t(seatName),
            models: serverStatus?.models || modelLabels,
            profiles: serverProfiles,
            current: modelKey,
            localName: null,
            assignments,
            owner: true,
            pick: async (key) => {
              try {
                await serverControl({ action: 'seat_model', seat: seatName, model: key })
                await loadServerMatch(targetId, true)
              } catch (err) {
                game.notify(err.message)
              }
            },
          })
        }
      }
      labelBox.append(pill)
    }
    const thinkPill = tag.querySelector('.think-pill')
    if (thinkPill) thinkPill.hidden = !isThinking
  }
  function updateMatchBar() {
    const dot = $('liveDot'),
      label = $('matchLabel'),
      ownerBar = $('ownerBar')
    ownerBar.hidden = !isOwner
    if (serverMode && activeMatch) {
      const scenarioLabel = t(modeNames[activeMatch.config?.scenario] || modeNames.joint)
      const liveNow = targetId === serverStatus?.id && !activeMatch.result
      const busy = !!(liveNow && serverStatus?.busy)
      const activeRun = !!(liveNow && serverStatus?.running)
      dot.hidden = !(activeRun || busy)
      const stateText = activeMatch.result
        ? activeMatch.result
        : busy || activeRun
          ? t('直播中') + ' · ' + (turns.length ? t('回合') + ' ' + turns.length : t('思考中'))
          : turns.length
            ? t('已暂停') + ' · ' + t('回合') + ' ' + turns.length
            : t('待开始')
      label.textContent = '#' + activeMatch.id + ' · ' + scenarioLabel + ' · ' + stateText
      $('usageBtn').hidden = false
      $('liveToggle').textContent = t(activeRun ? '暂停' : '开始')
      $('liveToggle').disabled = !liveNow || (!activeRun && busy)
      $('liveStep').disabled = !liveNow || busy || activeRun
      $('liveFinish').disabled = !liveNow
    } else {
      dot.hidden = true
      $('usageBtn').hidden = true
      label.textContent = t(modeNames[mode] || mode)
      $('liveToggle').disabled = true
      $('liveStep').disabled = true
      $('liveFinish').disabled = true
    }
  }
  function caption() {
    $('play').textContent = ended ? '↻' : running ? 'Ⅱ' : '▶'
    $('play').setAttribute('aria-label', t(ended ? '重播' : running ? '暂停' : '播放'))
    updateTrack()
    const count = totalTurns()
    $('round').textContent = ended
      ? t('结果')
      : serverMode
        ? count
          ? turn + ' / ' + count + ' · ' + t(phaseOf(turn))
          : t('待开始')
        : world.life
          ? stamp(turn)
          : turn + ' / ' + count
    const climate = $('climate')
    climate.hidden = !world.island
    if (world.island) {
      const c = step === steps ? world.island.previous : world.island.weather
      climate.textContent = [
        'D' + dayOf(c.turn),
        t(phaseOf(c.turn)),
        t(c.sky),
        c.temp + '°C',
        c.wind + ' m/s',
      ].join(' · ')
      world.island.display = c
    }
    $('sight').hidden = !turns.length || (!world.island && (serverMode || !local(mode)))
    $('profiles').hidden = serverMode || !extended(mode)
    if (serverMode) {
      const mKey = activeMatch?.config?.models?.[actors[0]?.name] || selectedModel
      const mLabel = shortModelName(mKey)
      const stateTag =
        targetId === serverStatus?.id && !activeMatch?.result && (serverStatus?.running || serverStatus?.busy)
          ? '实时'
          : '对局'
      $('source').textContent = mLabel + ' · ' + t(stateTag)
    } else {
      $('source').textContent = live
        ? (modelLabels[selectedModel] || selectedModel) + ' · ' + t('实时')
        : (mode === 'kimi' ? 'Kimi K3.2 · ' : 'Nemotron 3.5 · ') + t('实录')
    }
    $('end').disabled = (live && !ended) || !turns.length
    updateMatchBar()
    modes.forEach((el) => {
      el.setAttribute('aria-pressed', el.dataset.id === mode)
      el.title = t(descriptions[el.dataset.id])
    })
    track.forEach((el, i) => {
      el.disabled = (live && !ended) || !turns[i]
      el.firstChild.style.width = (i < turn - 1 ? 100 : i === turn - 1 ? (step / steps) * 100 : 0) + '%'
    })
  }
  function refresh() {
    trails.update(world, actors, turn, live)
    $('evidence').hidden = !ended || $('people').hidden
    if (ended && world.island) {
      $('evidence').textContent = actors
        .map((p) => t(p.name) + ' ' + (p.trail.length - 1) + ' ' + t('步'))
        .join(' · ')
    } else if (ended && world.life) {
      const exchanges = world.life.exchanges.filter((e) => e.turn > (world.life.offset || 0))
      const sum = (fn) => actors.reduce((n, p) => n + fn(p), 0)
      $('evidence').textContent = [
        t('发言') +
          ' ' +
          sum((p) => p.history.filter((e) => e.turn > (world.life.offset || 0) && e.say).length),
        t('赠送') + ' ' + exchanges.filter((e) => !e.trade).length,
        t('成交') + ' ' + exchanges.filter((e) => e.trade).length / 2,
        t('新建方块') + ' ' + sum((p) => p.built),
      ].join(' · ')
      const details = document.createElement('div')
      details.textContent = [
        t('现存方块') + ' ' + world.owners.size,
        t('围住的空格') + ' ' + survey(world).enclosed,
      ].join(' · ')
      $('evidence').append(details)
    } else if (ended) {
      const groups = structures(world)
      const joint = groups.filter((g) => Object.keys(g.counts).length > 1)
      const largest = groups[0]
      const lines = [
        t('现存方块') + ' ' + world.owners.size,
        t('独立结构') + ' ' + groups.length,
        t('多人建造') + ' ' + joint.length,
      ]
      $('evidence').textContent = lines.join(' · ')
      if (largest) {
        const details = document.createElement('div')
        details.textContent =
          t('最大结构') +
          ' ' +
          largest.size +
          '  ·  ' +
          Object.entries(largest.counts)
            .map(([name, n]) => t(name) + ' ' + n)
            .join('  ')
        $('evidence').append(details)
      }
    }
    const receipts =
      ready && world.life && !ended
        ? world.life.exchanges.filter((e) => e.turn === (world.life.offset || 0) + turn)
        : []
    actors.forEach((p, i) => {
      const tag = $('tags').children[i]
      const badge = tag.querySelector(':scope > span:last-child')
      const credit = receipts.filter((e) => e.to === p.name)
      const received = world.island
        ? actors
            .filter((q) => q.job?.d.act === 'give' && q.job.d.to === p.name && q.job.n)
            .map((q) => t(q.name) + ' → +' + q.job.n + ' ' + t(q.job.d.mat))
        : []
      const label =
        received.join(' · ') || credit.map((e) => t(e.from) + ' → +' + e.n + ' ' + t(e.mat)).join(' · ')
      badge.hidden = !label
      if (badge.textContent !== label) badge.textContent = label
      const row = rows[i],
        d = p.job?.d
      const stream =
        serverMode && targetId === serverStatus?.id && serverStatus?.busy
          ? serverStatus.streams?.[p.name]
          : null
      const isThinking = Boolean((stream && !stream.done) || (live && !serverMode && !ready && !decisions[i]))
      updateIdentity(row, tag, seatModelKey(i), isThinking)
      const status = stream
        ? t(stream.done ? '已决定' : '思考中')
        : ready
          ? ended
            ? world.island
              ? t(verbs[d?.act] || '停留')
              : p.life
                ? t('摘果') + ' ' + p.life.picked + ' · ' + t('休息') + ' ' + p.life.rests
                : t('累计搭建') + ' ' + p.built
            : !d || d.act === 'missing'
              ? t('未返回动作')
              : t(verbs[d.act]) +
                (d.mat ? t(d.mat) : '') +
                (!['go', 'wait', 'rest', 'offer', 'accept', 'approach', 'kick'].includes(d.act)
                  ? ' +' + p.job.n
                  : '')
          : serverMode && !turns.length
            ? t('待开始')
            : decisions[i]
              ? t('已决定')
              : t('思考中')
      const issue = ready && !ended && p.job && (p.job.reason || (!p.job.n && p.job.skipped))
      const moodSuffix = p.mood ? ' · ' + p.mood : ''
      row.querySelector('em').textContent = (issue ? t(issue) : status) + moodSuffix
      const needs = row.querySelector('.needs')
      needs.hidden = !p.life && !world.island
      if (p.life || world.island) {
        needs.querySelector('strong').textContent = t('果') + ' ' + p.bag[fruit]
        const values = world.island ? [p.stamina, p.wet] : [p.life.full, p.life.energy]
        const labels = world.island ? ['体力', '湿度'] : ['饱食', '体力']
        needs.querySelectorAll('meter').forEach((meter, k) => {
          meter.max = world.island ? (k === 0 ? 6 : 4) : 5
          meter.setAttribute('aria-label', t(labels[k]))
          needs.querySelectorAll('label')[k].textContent = t(labels[k])
          meter.value = values[k]
          meter.title = meter.getAttribute('aria-label') + ' ' + values[k] + ' / ' + meter.max
        })
      }
      row.querySelector('small').textContent = world.island
        ? '[' + [Math.floor(p.x), Math.floor(p.z) - 16] + ']'
        : t('石') + p.bag[B.brick] + '  ' + t('木') + p.bag[B.wood] + '  ' + t('灯') + p.bag[B.lamp]
      const speechParts = []
      if (ready) {
        if (d?.act === 'missing' && ended) speechParts.push(t('本轮未返回动作'))
        else {
          if (p.say) speechParts.push(p.say)
          if (p.shout) speechParts.push('📢 ' + p.shout)
          if (p.whisper && !world.island)
            speechParts.push('🔒 ' + (p.whisperTo ? p.whisperTo + '：' : '') + p.whisper)
        }
      }
      row.querySelector('.speech').textContent = speechParts.join(' · ')
      row.title = ready ? (step === steps ? p.result : report(p)) : ''
    })
    caption()
  }
  // Keep the decision-time view frozen while this turn's moves play out.
  let views
  function snapshot() {
    views = actors.map((p) => {
      const view = observe(world, actors, p)
      return world.island ? { ...view, turn: world.turnCount + 1 } : view
    })
    return views
  }
  function setTurn() {
    if (world.island || (!serverMode && local(mode) && !live)) snapshot()
    ready = true
    begin(actors, turns[turn - 1], world)
    refresh()
  }
  async function request(retry = false) {
    if (requesting || !live || ready) return
    requesting = true
    $('problem').hidden = true
    const id = serial
    const snapshots = snapshot()
    refresh()
    await Promise.allSettled(
      snapshots.map(async (s, i) => {
        if (decisions[i]) return
        const d = await decide(s, mode, turn, fetch, retry, selectedModel)
        if (id !== serial) return
        decisions[i] = d
        checkpoint()
        refresh()
      }),
    )
    if (id !== serial) return
    requesting = false
    const missing = actors.filter((p, i) => !decisions[i])
    if (missing.length) {
      running = false
      $('problem').textContent =
        missing.map((p) => t(p.name)).join(' · ') + ' · ' + t('决定无效或请求失败，点击重试')
      $('problem').hidden = false
      refresh()
      return
    }
    turns.push(decisions)
    setTurn()
  }
  $('sight').onclick = () => {
    let selected = Math.max(0, focus)
    function show() {
      $('observedAt').textContent = stamp(turn) + ' · ' + t(ended ? '结果' : '行动前')
      $('sightPrev').disabled = live || (turn === 1 && !ended)
      $('sightNext').disabled = live || ended
      buttons[selected].click()
    }
    $('sightPrev').onclick = () => {
      seek(ended ? turn : turn - 1)
      show()
    }
    $('sightNext').onclick = () => {
      if (turn === turns.length) seek(turn, true)
      else seek(turn + 1)
      show()
    }
    $('key').hidden = !!world.island
    $('observers').replaceChildren()
    const colors = rows.map((row) => getComputedStyle(row).getPropertyValue('--mark').trim())
    const buttons = views.map(({ name }, i) => {
      const el = control('observers', '', () => {
        selected = i
        buttons.forEach((b, j) => b.setAttribute('aria-pressed', i === j))
        drawSight(views[i], colors, actors)
      })
      el.style.setProperty('--mark', colors[i])
      el.textContent = t(name)
      return el
    })
    show()
    game.open('perception')
    $('sheet').scrollTop = 0
  }
  $('profiles').onclick = () => {
    $('asOf').textContent = stamp(turn)
    const list = $('profilesList')
    list.replaceChildren()
    for (const [i, p] of actors.entries()) {
      const profile = selfView(p)
      const card = control('profilesList', '', () => {
        $('sheet').close()
        if (focus !== i) follow(i)
      })
      const name = document.createElement('b')
      name.textContent = t(p.name)
      card.append(name)
      for (const [label, value] of [
        ['性格', profile.nature],
        ['记住的经历', profile.experience],
        ['愿望', profile.aim],
      ]) {
        const line = document.createElement('div')
        const key = document.createElement('span')
        key.textContent = t(label)
        line.append(key, value || '—')
        card.append(line)
      }
    }
    game.open('portraits')
    $('sheet').scrollTop = 0
  }
  $('history').onclick = () => {
    const entries = $('entries')
    entries.replaceChildren()
    $('premise').textContent = t(descriptions[mode])
    const { world: replay, actors: cast } = restart()
    const dates = $('dates')
    dates.replaceChildren()
    dates.hidden = !world.life
    const plans = []
    const filters = $('filters')
    $('gifts').hidden = !local(mode)
    $('lessons').hidden = !local(mode)
    filters.hidden = !extended(mode)
    // Keep unspoken profiles out of the public transcript, even if the same
    // player also updated their goal in that round.
    let selectedDay = dayOf(Math.min(turn, turns.length || 1))
    function filter(topic, day = selectedDay) {
      selectedDay = day
      const all = topic === 'allEvents'
      entries.dataset.topic = topic
      for (const button of filters.children) button.setAttribute('aria-pressed', button.id === topic)
      for (const tab of dates.children)
        tab.setAttribute('aria-pressed', all && tab.dataset.day === String(day))
      let found = false
      for (const line of entries.children) {
        const n = Number(line.dataset.turn)
        line.hidden = all ? line.dataset.day !== String(day) : !line.querySelector('.' + topic)
        if (line.hidden) continue
        found = true
        line.querySelector('b').textContent = all ? t(phaseOf(n)) : stamp(n)
      }
      $('empty').hidden = found || !turns.length
      $('plan').hidden = !all
      if (all && plans[day]) floorPlan(plans[day])
    }
    for (const button of filters.children) button.onclick = () => filter(button.id)
    $('empty').hidden = true
    $('plan').hidden = !!world.island
    entries.dataset.topic = 'allEvents'
    turns.forEach((actions, i) => {
      const previous = extended(mode) ? cast.map(selfView) : null
      const lessons = cast.map((p) => p.senses?.lesson)
      begin(cast, actions, replay)
      for (let k = 0; k < steps; k++) tick(replay, cast, i + 1, k)
      const n = i + 1,
        day = dayOf(n)
      if (world.life && (phaseOf(n) === phases.at(-1) || n === turns.length)) {
        plans[day] = survey(live && n === turn ? world : replay)
      }
      if (world.life && phaseOf(n) === phases[0]) {
        const tab = control('dates', '', () => filter('allEvents', day))
        tab.textContent = dayLabel(day)
        tab.dataset.day = day
      }
      const line = control('entries', '', () => {
        $('sheet').close()
        seek(n)
      })
      line.disabled = live
      line.dataset.day = day
      line.dataset.turn = n
      line.setAttribute('aria-current', n === turn)
      const b = document.createElement('b')
      b.textContent = world.life ? t(phaseOf(n)) : stamp(n)
      line.append(b)
      for (const [index, p] of cast.entries()) {
        const group = document.createElement('div')
        group.dataset.actor = index
        line.append(group)
        const text = document.createElement('span')
        text.className = 'result'
        if (['build', 'remove'].includes(p.job.d.act)) text.classList.add('edits')
        const current = live && n === turn
        text.textContent = t(p.name) + ' · ' + (current ? t('进行中') : actionDescription(p))
        group.append(text)
        if (p.say) {
          const words = document.createElement('div')
          words.className = 'talk'
          const speaker = document.createElement('strong')
          speaker.textContent = t(p.name)
          words.append(speaker, p.say)
          if (p.senses) {
            const listeners = cast.filter((q) => q.senses.heard.includes(p.name + ' ' + p.say))
            const audience = document.createElement('small')
            audience.textContent = listeners.length
              ? listeners.map((q) => t(q.name)).join(' · ') + ' ' + t('听见了')
              : t('附近无人听见')
            words.append(audience)
          }
          group.append(words)
        }
        if (p.senses && !current) {
          const { failure, inscription } = p.history.at(-1)
          for (const gift of replay.life.exchanges.filter(
            (e) => e.turn === replay.life.offset + n && e.from === p.name,
          )) {
            const event = document.createElement('div')
            event.className = 'gifts'
            const name = document.createElement('strong')
            name.textContent = t(p.name) + ' → ' + t(gift.to)
            event.append(name, t(gift.trade ? '交换' : '赠送') + ' · ' + gift.n + ' ' + t(gift.mat))
            if (p.say) {
              const words = document.createElement('small')
              words.textContent = '“' + p.say + '”'
              event.append(words)
            }
            group.append(event)
          }
          if (inscription) {
            const mark = document.createElement('div')
            mark.className = 'signText'
            mark.textContent =
              t(inscription.text ? '留字' : '擦除留言') + ' [' + inscription.at + '] ' + inscription.text
            group.append(mark)
          }
          const changed = p.senses.lesson !== lessons[index]
          // The notebook is written at decision time, before this action can fail.
          for (const [label, value] of [
            ['经验', changed && (p.senses.lesson || '—')],
            [
              '受挫',
              failure && t(verbs[p.job.d.act]) + (p.job.d.mat ? t(p.job.d.mat) : '') + ' · ' + t(failure.why),
            ],
          ]) {
            if (!value) continue
            const detail = document.createElement('div')
            detail.className = 'lessons'
            const who = document.createElement('strong')
            who.textContent = t(p.name)
            detail.append(who, t(label) + ' · ' + value)
            group.append(detail)
          }
        }
        if (previous) {
          const now = selfView(p)
          for (const [key, label] of [
            ['nature', '性格'],
            ['experience', '记住的经历'],
            ['aim', '愿望'],
          ]) {
            if (now[key] === previous[index][key] || (!now[key] && !previous[index][key])) continue
            const detail = document.createElement('div')
            detail.className = 'agenda changes'
            const who = document.createElement('strong')
            who.textContent = t(p.name)
            detail.append(who, t(label) + ' · ' + (now[key] || '—'))
            group.append(detail)
          }
        }
        if (p.life && p.job.d.tomorrow) {
          const next = document.createElement('div')
          next.className = 'agenda'
          next.textContent = t('个人明日安排') + ' · ' + p.job.d.tomorrow
          group.append(next)
        }
      }
    })
    if (world.life) filter('allEvents')
    if (!world.island && (!world.life || !turns.length)) floorPlan(survey(live ? world : replay))
    if (!turns.length) entries.textContent = t('思考中')
    game.open('journal')
    $('sheet').scrollTop = 0
  }
  function seek(target, finish = false, partial = []) {
    serial++
    requesting = false
    $('problem').hidden = true
    ;({ actors, world } = restart())
    scene.reset(world)
    // Mark the central four chunks plus any chunks touched by open-world edits.
    for (const x of [-1, 0]) for (const z of [0, 1]) world.dirty.add(x + ',' + z)
    if (!turns.length) {
      turn = 0
      step = 0
      time = 0
      ended = false
      running = false
      ready = false
      decisions = []
      figures = actors.map((p) => ({ ...p }))
      refresh()
      return
    }
    turn = clamp(target, 1, turns.length)
    step = 0
    time = world.life && !live ? -1.35 : 0
    ended = finish
    running = !finish
    decisions = partial
    for (let i = 1; i < turn + (finish ? 1 : 0); i++) {
      begin(actors, turns[i - 1], world)
      for (let k = 0; k < steps; k++) tick(world, actors, i, k)
    }
    if (world.open) {
      const W = R * 2
      for (const id of world.owners.keys()) {
        const y = id % H
        const col = (id - y) / H
        const zz = (col % W) - R
        const x = Math.floor(col / W) - R
        world.dirty.add(Math.floor(x / CHUNK) + ',' + Math.floor(zz / CHUNK))
      }
    }
    if (finish) {
      if (world.island || (!serverMode && local(mode))) snapshot()
      step = steps
      ready = true
      follow(-1)
      refresh()
    } else if (turns[turn - 1]) setTurn()
    else {
      ready = false
      refresh()
      if (!serverMode) request(partial.some(Boolean))
    }
    figures = actors.map((p) => ({ ...p }))
  }
  function toggle() {
    if (ended) {
      live = false
      seek(1)
      return
    }
    running = !running
    if (running && !ready) request(true)
    caption()
  }
  $('problem').onclick = async () => {
    if (serverMode && isOwner) {
      try {
        await serverControl({ action: 'play' })
        await loadServerMatch(targetId, true)
      } catch (err) {
        game.notify(err.message)
      }
      return
    }
    toggle()
  }
  $('play').onclick = toggle
  $('speed').onclick = () => {
    speed = speed === 4 ? 1 : speed * 2
    $('speed').textContent = speed + '×'
  }
  $('wide').onclick = () => follow(-1)
  $('end').onclick = () => seek(turns.length, true)
  $('collapse').onclick = () => {
    const closed = ($('people').hidden = !$('people').hidden)
    $('evidence').hidden = closed || !ended
    $('collapse').textContent = closed ? '+' : '−'
    $('collapse').setAttribute('aria-label', t(closed ? '展开动态' : '收起动态'))
  }
  async function serverControl(payload) {
    const res = await fetch('/api/games/wilds/control', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.error || '操作失败')
    return data
  }
  let matchCalls = [],
    callsPromise = null
  async function syncCalls(force = false) {
    if (!serverMode || !activeMatch) return
    const expected = activeMatch.usage?.count || 0
    if (!force && expected <= matchCalls.length) return
    if (callsPromise) return callsPromise
    const id = activeMatch.id
    const after = matchCalls.at(-1)?.seq || 0
    callsPromise = (async () => {
      try {
        const res = await fetch('/api/games/wilds/calls?id=' + id + '&after=' + after, {
          cache: 'no-store',
        })
        if (!res.ok || activeMatch?.id !== id) return
        const data = await res.json()
        if (Array.isArray(data.rows) && data.rows.length) {
          const seen = new Set(matchCalls.map((r) => r.seq))
          for (const row of data.rows) {
            if (!seen.has(row.seq)) {
              seen.add(row.seq)
              matchCalls.push(row)
            }
          }
        }
        usage.update(usageData())
      } finally {
        callsPromise = null
      }
    })()
    return callsPromise
  }
  async function loadServerMatch(wantedId = null, silent = false) {
    const res = await fetch('/api/games/wilds/status', { cache: 'no-store' })
    if (!res.ok) throw new Error('status')
    const data = await res.json()
    serverStatus = data
    isOwner = !data.spectator
    modelLabels = data.models || modelLabels
    const pickId = wantedId || data.id
    const match = (data.matches || []).find((m) => m.id === pickId) || (data.matches || [])[0]
    if (!match) {
      updateMatchBar()
      if (!serverMode && !ready && turns.length) setTurn()
      return
    }
    const switchedMatch = !serverMode || targetId !== match.id
    if (switchedMatch) matchCalls = []
    const frameChanged = switchedMatch || match.latest !== turns.length
    serverMode = true
    live = false
    targetId = match.id
    activeMatch = match
    mode = match.config?.scenario || 'joint'
    if (frameChanged) {
      const fRes = await fetch('/api/games/wilds/frame?id=' + match.id + '&turn=' + match.latest, {
        cache: 'no-store',
      })
      if (!fRes.ok) throw new Error('frame')
      const frame = await fRes.json()
      islandSeed = frame.state?.seed ?? match.seed ?? 906
      turns = frame.state?.all_turns || []
      if (!silent || switchedMatch) {
        follow(-1)
        if (match.result && turns.length) seek(turns.length, true)
        else seek(turns.length || 1)
      } else if (turns.length) {
        // Never teleport mid-animation during live watching. Append turns and
        // let frame() advance seamlessly once the current round finishes.
        if (turn === 0) {
          seek(1)
        } else if (ended || step >= steps) {
          ended = false
          turn = Math.min(turn + 1, turns.length)
          step = 0
          running = true
          setTurn()
        } else {
          caption()
        }
      }
    } else {
      refresh()
    }
    syncCalls(false).catch(() => {})
    usage.update(usageData())
    if (data.error && targetId === data.id && !match.result) {
      $('problem').textContent = data.error
      $('problem').hidden = false
    } else {
      $('problem').hidden = true
    }
    schedulePoll()
  }
  $('usageBtn').onclick = async () => {
    await syncCalls(true).catch(() => {})
    usage.open(usageData())
  }
  function schedulePoll() {
    clearTimeout(pollTimer)
    if (!serverMode || !activeMatch) return
    const liveNow = targetId === serverStatus?.id && !activeMatch.result
    if (!liveNow) return
    const delay = serverStatus?.running || serverStatus?.busy ? 1200 : 3000
    pollTimer = setTimeout(() => {
      if (serverMode && targetId === serverStatus?.id && !activeMatch?.result) {
        loadServerMatch(targetId, true).catch(() => {})
      }
    }, delay)
  }
  function renderMatchList() {
    const list = $('matchList')
    list.replaceChildren()
    const matches = serverStatus?.matches || []
    if (!matches.length) {
      const p = document.createElement('p')
      p.textContent = t('暂无对局')
      list.append(p)
      return
    }
    for (const m of matches) {
      const row = document.createElement('div')
      row.className = 'match-row'
      row.setAttribute('aria-current', serverMode && m.id === targetId)
      const info = document.createElement('button')
      info.className = 'match-row-info'
      const title = document.createElement('strong')
      const scenarioLabel = t(modeNames[m.config?.scenario] || modeNames.joint)
      const mKey = m.config?.models?.[guideName()] || ''
      const mName = serverStatus?.models?.[mKey] || mKey.split('|').pop()
      title.textContent = '#' + m.id + ' · ' + scenarioLabel + (mName ? ' · ' + mName : '')
      const sub = document.createElement('small')
      const stateLabel =
        m.result || (m.id === serverStatus?.id && serverStatus?.running ? t('直播中') : t('已暂停'))
      sub.textContent = t('回合') + ' ' + m.latest + ' · ' + stateLabel
      info.append(title, sub)
      info.onclick = async () => {
        $('sheet').close()
        try {
          await loadServerMatch(m.id, false)
        } catch (err) {
          game.notify(err.message)
        }
      }
      row.append(info)
      if (isOwner) {
        const del = document.createElement('button')
        del.className = 'match-row-del'
        del.textContent = t('删除')
        del.onclick = async () => {
          try {
            await serverControl({ action: 'delete', target: m.id })
            await loadServerMatch(null, false)
            renderMatchList()
          } catch (err) {
            game.notify(err.message)
          }
        }
        row.append(del)
      }
      list.append(row)
    }
  }
  const guideName = () => actors[0]?.name || '小栎'
  $('matchesBtn').onclick = async () => {
    if (serverStatus) {
      try {
        const res = await fetch('/api/games/wilds/status', { cache: 'no-store' })
        if (res.ok) {
          serverStatus = await res.json()
          isOwner = !serverStatus.spectator
        }
      } catch {
        /* keep cached status */
      }
    }
    renderMatchList()
    game.open('matchesPanel')
  }
  $('liveToggle').onclick = async () => {
    if (!serverMode || !isOwner) return
    try {
      await serverControl({ action: serverStatus?.running ? 'pause' : 'play' })
      await loadServerMatch(targetId, true)
    } catch (err) {
      game.notify(err.message)
    }
  }
  $('liveStep').onclick = async () => {
    if (!serverMode || !isOwner) return
    try {
      await serverControl({ action: 'step' })
      await loadServerMatch(targetId, true)
    } catch (err) {
      game.notify(err.message)
    }
  }
  $('liveFinish').onclick = async () => {
    if (!serverMode || !isOwner) return
    try {
      await serverControl({ action: 'finish' })
      await loadServerMatch(targetId, false)
      game.notify(t('手动结束'))
    } catch (err) {
      game.notify(err.message)
    }
  }
  modes.forEach(
    (el) =>
      (el.onclick = () => {
        clearTimeout(pollTimer)
        serverMode = false
        targetId = null
        activeMatch = null
        mode = el.dataset.id
        islandSeed = islandSeeds[mode] ?? 906
        turns = replays[mode]
        live = false
        if ($('sheet').open) $('sheet').close()
        follow(-1)
        seek(1)
      }),
  )
  $('condition').onchange = () => {
    const id = $('condition').value
    $('rule').textContent = t(descriptions[id] || '')
    $('requests').textContent = t('每轮 3 次模型请求，持续进行直到站长手动结束。')
    $('continue').hidden = true
  }
  function renderSeatModels() {
    const box = $('seatModels')
    box.replaceChildren()
    const labels = Object.keys(modelLabels).length ? modelLabels : serverStatus?.models || {}
    actors.forEach((p, i) => {
      const key = draftModels[p.name] || selectedModel
      const brand = matchModelBrand(key)
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'seat-model-btn'
      btn.dataset.seat = p.name
      const face = document.createElement('span')
      face.className = 'actor-face'
      const img = document.createElement('img')
      img.alt = ''
      img.src = '/shared/actors/faces/' + brand + '.webp'
      img.onerror = () => {
        face.hidden = true
      }
      face.append(img)
      const logo = document.createElement('span')
      logo.className = 'model-slot'
      logo.innerHTML = brandSvg(brand, 'model-logo')
      const who = document.createElement('b')
      who.textContent = t(p.name)
      const name = document.createElement('span')
      name.className = 'seat-model-name'
      name.textContent = labels[key] || shortModelName(key)
      const caret = document.createElement('em')
      caret.textContent = '▾'
      btn.append(face, logo, who, name, caret)
      btn.onclick = () => {
        if (!Object.keys(labels).length) return
        const assignments = actors.map((q, k) => ({
          key: draftModels[q.name] || key,
          position: q.name,
          name: '',
          current: k === i,
        }))
        picker.open({
          title: t('选择模型') + ' · ' + t(p.name),
          models: labels,
          profiles: serverProfiles,
          current: key,
          localName: null,
          assignments,
          owner: true,
          pick: (chosen) => {
            draftModels[p.name] = chosen
            selectedModel = chosen
            renderSeatModels()
          },
          pickAll: (chosen) => {
            for (const q of actors) draftModels[q.name] = chosen
            selectedModel = chosen
            renderSeatModels()
          },
        })
      }
      box.append(btn)
    })
  }
  $('new').onclick = async () => {
    game.open('experiment')
    $('condition').value = 'island'
    $('launch').disabled = true
    $('condition').onchange()
    $('unavailable').hidden = true
    try {
      const data = await fetch('/api/hub/summary').then((r) => r.json())
      modelLabels = data.models || {}
      serverProfiles = data.profiles || {}
      const keys = Object.keys(modelLabels)
      if (keys.length) {
        const fallback = Object.hasOwn(modelLabels, defaultModel)
          ? defaultModel
          : Object.hasOwn(modelLabels, free)
            ? free
            : keys[0]
        selectedModel = Object.hasOwn(modelLabels, selectedModel) ? selectedModel : fallback
        for (const p of actors) {
          if (!Object.hasOwn(modelLabels, draftModels[p.name])) draftModels[p.name] = selectedModel
        }
        $('launch').disabled = false
      } else {
        $('launch').disabled = true
      }
    } catch {
      $('launch').disabled = true
    }
    renderSeatModels()
    $('unavailable').hidden = !$('launch').disabled
    $('condition').onchange()
  }
  $('continue').onclick = () => {}
  $('launch').onclick = async () => {
    const scenario = $('condition').value
    const models = Object.fromEntries(actors.map((p) => [p.name, draftModels[p.name] || selectedModel]))
    if (isOwner) {
      $('launch').disabled = true
      try {
        await serverControl({ action: 'new', scenario, models })
        $('sheet').close()
        await loadServerMatch(null, false)
      } catch (err) {
        game.notify(err.message)
      } finally {
        $('launch').disabled = false
      }
      return
    }
    clearTimeout(pollTimer)
    serverMode = false
    mode = scenario
    live = true
    turns = []
    $('sheet').close()
    follow(-1)
    seek(1)
  }
  canvas.addEventListener('pointerdown', (e) => {
    game.audio()
    canvas.setPointerCapture(e.pointerId)
    drag = e
  })
  canvas.addEventListener('pointermove', (e) => {
    if (!drag || drag.pointerId !== e.pointerId) return
    yaw -= (e.clientX - drag.clientX) * 0.007
    angle = clamp(angle + (e.clientY - drag.clientY) * 0.006, 0.085, 1.45)
    drag = e
  })
  canvas.addEventListener('lostpointercapture', () => (drag = null))
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      zoom = clamp(zoom * Math.exp(e.deltaY * 0.0012), 0.38, 2.4)
    },
    { passive: false },
  )
  window.addEventListener('keydown', (e) => {
    if ($('sheet').open || e.repeat || e.isComposing) return
    if (e.code === 'Space') {
      e.preventDefault()
      toggle()
    }
    if (e.code === 'Escape') follow(-1)
    if (['Digit1', 'Digit2', 'Digit3'].includes(e.code)) follow(Number(e.code.at(-1)) - 1)
  })
  function camera(dt) {
    const k = 1 - Math.exp(-dt * 14)
    for (const [i, p] of actors.entries()) {
      const fig = figures[i],
        x = fig.x,
        z = fig.z
      Object.assign(fig, p)
      const same = actors.filter((q) => Math.hypot(q.x - p.x, q.z - p.z) < 0.32)
      const offset = (same.indexOf(p) - (same.length - 1) * 0.5) * 0.76
      fig.x = mix(x, p.x + offset, k)
      fig.z = mix(z, p.z, k)
      const stream =
        serverMode && targetId === serverStatus?.id && serverStatus?.busy
          ? serverStatus.streams?.[p.name]
          : null
      fig.thinking = Boolean((stream && !stream.done) || (live && !serverMode && !ready && !decisions[i]))
    }
    const subject = figures[focus]
    const aspect = canvas.clientWidth / canvas.clientHeight
    const portrait = aspect < 0.85
    const center = (axis, base) =>
      world.island ? figures.reduce((sum, p) => sum + p[axis], 0) / figures.length : base
    const cx = center('x', 0.5),
      cz = center('z', 16.5)
    const bearing = subject ? yaw : yaw - (portrait ? 0.31 : 0)
    let distance = subject
      ? 4.9
      : Math.max(
          ended ? 15 : world.life ? 13 : 9.3,
          ...figures.map((p) => Math.hypot(p.x - cx, p.z - cz) * 1.6 + 3),
        )
    if (!subject && world.life) {
      // Keep the nearest resident clear of the playback controls even at the
      // corners of the meadow. Yaw changes which resident is nearest.
      const near = Math.max(
        ...figures.map((p) => (p.x - 0.5) * Math.sin(bearing) + (p.z - 16.5) * Math.cos(bearing)),
      )
      distance = Math.max(distance, 2.24 * near + 1.6)
    }
    const radius = distance * zoom * Math.max(1, 0.764 / aspect)
    const height = subject ? 1.15 : ended ? 1.9 : 1.27
    const targetX = subject?.x ?? cx,
      targetZ = subject?.z ?? cz
    const shift = subject || portrait || $('people').hidden ? 0 : Math.min(0.18, 200 / canvas.clientWidth)
    view.frameLift = mix(
      view.frameLift || 0,
      world.island && portrait && !$('people').hidden ? 0.15 : 0,
      1 - Math.exp(-dt * 6),
    )
    view.frameShift = mix(view.frameShift || 0, shift, 1 - Math.exp(-dt * 6))
    let a = angle + (subject ? 0 : clamp((radius - 15) * 0.013, 0, 0.22) + (portrait ? 0.18 : 0.069))
    // Raise the follow camera above intervening walls. Sample columns up to the
    // horizontal projection of the orbit, starting just outside the player.
    if (subject) {
      for (let r = 0.36; r < radius * Math.cos(a); r += 0.14) {
        const x = Math.floor(targetX + Math.sin(bearing) * r),
          z = Math.floor(targetZ + Math.cos(bearing) * r)
        const top = world.top(x, z) - subject.y
        if (top > height) a = Math.max(a, Math.atan2(top - height + 0.23, r))
      }
    }
    if (world.island && !subject) a = Math.max(a, Math.min(1.1, 0.39 + radius * 0.009))
    const factor = 1 - Math.exp(-dt * 6)
    view.pitch = mix(view.pitch, -a, factor)
    view.yaw += Math.atan2(Math.sin(bearing - view.yaw), Math.cos(bearing - view.yaw)) * factor
    view.x = mix(view.x, targetX + Math.sin(bearing) * Math.cos(a) * radius, factor)
    view.z = mix(view.z, targetZ + Math.cos(bearing) * Math.cos(a) * radius, factor)
    view.y = mix(view.y, (subject?.y ?? center('y', 20)) + height + Math.sin(a) * radius - 1.62, factor)
  }
  let skyTime
  function frame(dt) {
    if (running && ready) {
      const behind = serverMode ? Math.max(0, turns.length - turn) : 0
      const effectiveSpeed = behind >= 3 ? Math.max(speed, 4) : behind >= 1 ? Math.max(speed, 2) : speed
      time += dt * effectiveSpeed * (world.island?.ball.flight ? 0.55 : 1)
      while (time >= 0.05 && step < steps) {
        time -= 0.05
        tick(world, actors, turn, step++, ({ x, y, z, id }) => game.burst(x, y, z, id))
        if (step % 4 === 0) refresh()
        // Once all three queues are empty, skip just the idle tail of the round.
        if (step === 145 && !world.island?.ball.flight && actors.every((p) => !p.job.queue.length)) {
          while (step < steps) tick(world, actors, turn, step++)
        }
      }
      if (step === steps) {
        if (turn === totalTurns()) {
          running = false
          ended = !serverMode || Boolean(activeMatch?.result)
          if (world.island || (!serverMode && local(mode))) snapshot()
          live = false
          if (focus < 0) follow(-1)
          refresh()
        } else {
          turn++
          step = 0
          if (live && !serverMode) {
            decisions = []
            ready = false
            request()
          } else setTurn()
        }
      }
    }
    game.rain(world.island?.display?.rain || 0)
    const target = world.life || world.open ? daylight[(Math.max(1, turn) - 1) % phases.length] : null
    if (target === null || skyTime == null || time < 0 || ended) skyTime = target
    else {
      const delta = ((target - skyTime + 36) % 24) - 12
      skyTime = Math.abs(delta) < 0.015 ? target : (skyTime + delta * (1 - Math.exp(-dt * 5)) + 24) % 24
    }
    camera(dt)
  }
  $('watch').hidden = false
  $('wide').setAttribute('aria-pressed', 'true')
  if (query.has('experiment')) {
    if (query.has('end')) seek(turns.length, true)
    else if (query.has('turn')) seek(clamp(parseInt(query.get('turn'), 10) || 1, 1, turns.length))
    else setTurn()
  } else {
    loadServerMatch(Number(query.get('match')) || null, false).catch(() => {
      if (query.has('end')) seek(turns.length, true)
      else if (query.has('turn')) seek(clamp(parseInt(query.get('turn'), 10) || 1, 1, turns.length))
      else setTurn()
    })
  }
  const initial = Number(query.get('follow')) - 1
  if (actors[initial]) follow(initial)
  camera(1)
  return {
    frame,
    openRecord() {
      if (query.has('matches')) return $('matchesBtn').click()
      if (world.island) {
        if (query.get('view') === 'trail') $('trail').click()
        if (query.get('view') === 'sight' && views) $('sight').click()
        return
      }
      if (!extended(mode) || live) return
      const topic = query.get('view')
      if (topic === 'trail' && mode === 'traces') $('trail').click()
      else if (topic === 'sight' && local(mode)) $('sight').click()
      else if (topic === 'profiles') $('profiles').click()
      else if (
        ['talk', 'edits', 'changes'].includes(topic) ||
        (local(mode) && ['lessons', 'gifts'].includes(topic))
      ) {
        $('history').click()
        $(topic).click()
      }
    },
    get hour() {
      return skyTime
    },
    get figures() {
      return figures
    },
    reset() {
      drag = null
    },
  }
}
