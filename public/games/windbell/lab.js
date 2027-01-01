import { confirmAction } from '/shared/dialog.js'
import { createMatchHistory } from '/shared/match-history.js'
import { replayId, replayLink, replayTurn } from '/shared/replay.js'
import * as harbor from './world.js'
import * as school from './campus-plan.js'
import { timeAt, positions, rounds, report, rebuild } from './experiment.js'
import { api, colors, caption, openNew, pickOne, guard, timeline, usage } from './controls.js'

const legacyKey = 'windbell-party-v1'
const legacy = new URLSearchParams(location.search).has('legacy')
const replay = legacy || replayId !== null
const home = () => location.assign(location.pathname)

export async function setup($, choose, show, follow, overview) {
  let status = await api('status')
  const id = replayId ?? status.id
  const find = () => status.matches.find((m) => m.id === id)
  let match = find()
  if (!match) throw Error('对局不存在或已删除')
  const old = legacy ? JSON.parse(localStorage.getItem(legacyKey)) : null
  if (legacy && !old) throw Error('没有旧版实验存档')
  const campus = !legacy && match.config.scene === 'campus'
  const { clear, path, sites } = campus ? school : harbor
  const snapshot = (names, rows, turn) => rebuild(names, rows, turn, campus ? 'campus' : 'harbor')
  async function read(turn) {
    return (await api('frame?id=' + id + '&turn=' + turn)).state.history
  }
  let history = old ? old.history.map((row) => row.actions) : await read(match.latest)
  const seats = old ? old.people.map((a) => a.name) : match.config.seats
  let data = snapshot(seats, history, replay ? replayTurn(history.length) : history.length)
  const coords = positions(data.people, clear, sites)
  const people = data.people.map((a, i) => ({ ...a, pos: coords[i], yaw: 0, route: [] }))
  const runtime = { paused: true, speed: 1, driver: null }
  const state = {
    get hour() {
      return data.turn === rounds ? 20 : 7 + (data.turn % 14)
    },
    built: 4,
  }
  const clock = () => (data.turn === rounds ? '两日结束' : timeAt(data.turn))
  const model = (i) =>
    old
      ? 'Kimi K3.2 Flash'
      : replay && history.length
        ? history[Math.max(0, data.turn - 1)][i].model || 'local'
        : match.config.models[seats[i]]
  const busy = () => status.running || status.busy
  let error = '',
    sending = false,
    playing,
    shown = '',
    usageVisible = false,
    usageVersion = -1
  const ready = () => new Set(status.pending || [])
  $('roster').hidden = $('hint').hidden = true
  $('progress').hidden = false
  $('speed').textContent = '居民'
  $('speed').onclick = $('progress').onclick = () => show($('config').hidden ? 'config' : null)
  $('book').textContent = '发言'
  $('labels').replaceChildren()
  $('legacy').hidden = legacy || !localStorage.getItem(legacyKey)
  $('legacy').onclick = () => location.assign('?legacy')
  $('usageBtn').hidden = legacy
  const host = seats.includes('云姐')
  $('goal').hidden = !host
  $('title').textContent = host ? (campus ? '银杏音乐会' : '风铃晚会') : '自由生活'
  if (campus) $('goal').textContent = '云姐计划第二天 18:00 在时间广场举办银杏音乐会。只有她知道这个打算。'
  if (replay) {
    for (const id of ['new', 'pause', 'replay', 'finish', 'step', 'run', 'change']) $(id).hidden = true
    $('step').parentElement.hidden = true
  }
  const buttons = people.map((a, i) => {
    const el = document.createElement('button')
    el.id = 'tag' + i
    el.className = 'tag'
    el.style.setProperty('--hat', ['#186753', '#b05322', '#415d96', '#9b3b48'][i % 4])
    $('labels').append(el)
    const b = document.createElement('button')
    b.append(a.name, document.createElement('small'))
    b.onclick = () => choose(a)
    $('list').append(b)
    return b
  })

  function render(turn, animate = false) {
    data = snapshot(seats, history, turn)
    $('clock').textContent = clock()
    const points = positions(data.people, clear, sites)
    people.forEach((a, i) => {
      a.place = data.people[i].place
      const neighbors = points.filter((_, j) => j !== i && data.people[j].place === a.place)
      const near = neighbors.sort(
        (a, b) =>
          Math.hypot(a[0] - points[i][0], a[1] - points[i][1]) -
          Math.hypot(b[0] - points[i][0], b[1] - points[i][1])
      )[0]
      a.facing = near ? Math.atan2(near[0] - points[i][0], near[1] - points[i][1]) : Math.sin(i * 3.7) * 0.9
      a.route = animate ? path(a.pos, points[i]) : []
      // Campus crossings can be several hundred metres. At hourly resolution show
      // the last few metres of the actual walk, so a new turn never starts mid-lake.
      if (campus && a.route.length) {
        let remaining = replay ? 3.2 : 6.4
        for (let j = a.route.length - 1; j >= 0; j--) {
          const from = a.route[j - 1] || a.pos,
            to = a.route[j]
          const length = Math.hypot(to[0] - from[0], to[1] - from[1])
          if (length > remaining) {
            a.pos = to.map((v, k) => v + ((from[k] - v) * remaining) / length)
            a.route = a.route.slice(j)
            break
          }
          remaining -= length
        }
      }
      if (!a.route.length) {
        a.pos = points[i]
        a.yaw = a.facing
      }
    })
    const { heard, present, lines } = report(data)
    $('results').textContent = host
      ? (campus ? '听到音乐会关键词 ' : '听到聚会关键词 ') +
        heard.length +
        (campus ? ' 人 · 第二天 18:00 时间广场在场 ' : ' 人 · 第二天 18:00 旅舍在场 ') +
        (present ? present.length + ' 人（' + present.join('、') + '）' : '待统计')
      : '公开发言 ' + lines.length + ' 次'
    $('events').replaceChildren()
    if (!lines.length) $('events').textContent = '还没有公开发言'
    for (const a of lines.reverse()) {
      const p = document.createElement('p'),
        s = document.createElement('small')
      s.textContent = timeAt(a.turn) + ' · ' + a.from + ' · ' + (a.heardBy.join('、') || '无听众')
      p.append(s, a.name + '：' + a.say)
      if (a.mentions) p.className = 'mention'
      $('events').append(p)
    }
    $('feed').textContent = lines[0]?.turn === turn - 1 ? lines[0].name + '：' + lines[0].say : ''
    shown = ''
  }
  function update(selected, tracked) {
    const pending = replay ? new Set() : ready()
    const thinking = !replay && Object.keys(status.streams || {})[0]
    const done = !!match.result
    const tag = legacy ? '旧版回放' : (replay ? '回放 ' : '') + '#' + id
    $('clock').textContent = clock()
    $('summary').textContent =
      tag +
      ' · ' +
      seats.length +
      ' 位居民 · ' +
      new Set(seats.map((s, i) => model(i)).filter((k) => k !== 'local')).size +
      ' 个模型'
    $('progress').textContent =
      tag +
      ' · ' +
      data.turn +
      '/' +
      rounds +
      ' 时段 · ' +
      (thinking ? thinking + ' 决策中' : match.result || (busy() ? '运行中' : '已暂停'))
    $('status').textContent =
      '已完成 ' + (data.turn * people.length + pending.size) + ' / ' + people.length * rounds + ' 次决定'
    $('pause').textContent = status.running ? '暂停' : '运行'
    $('step').disabled =
      $('run').disabled =
      $('pause').disabled =
        done || sending || (status.busy && !status.running)
    $('step').disabled ||= busy()
    $('new').disabled = sending || busy()
    $('finish').disabled = busy() || done || sending
    $('run').textContent = status.running ? '暂停' : '连续运行'
    $('replay').disabled = !history.length
    $('error').textContent = error || (!replay && status.error) || ''
    $('error').hidden = !$('error').textContent
    buttons.forEach((b, i) => {
      const name = seats[i],
        label = caption(model(i))
      if (b.lastChild.textContent !== label) b.lastChild.textContent = label
      b.title = name + ' · ' + model(i)
      b.classList.toggle('deciding', name === thinking)
      b.classList.toggle('ready', pending.has(name))
    })
    if (!selected) return
    $('track').textContent = tracked === selected ? '退出跟随' : '跟随'
    $('track').onclick = () => {
      if (tracked === selected) overview()
      else follow(selected)
      show(null)
    }
    const i = people.indexOf(selected),
      a = data.people[i]
    $('change').disabled = done || busy() || sending || pending.has(a.name)
    $('change').textContent = '更换模型'
    $('change').onclick = () =>
      pickOne(status, a.name, model(i), (key) => command('seat_model', { seat: a.name, model: key }))
    if (shown === a.name) return
    shown = a.name
    $('name').textContent = a.name + ' · ' + a.place
    $('bio').textContent = a.style + ' · ' + caption(model(i))
    $('plan').textContent = a.plan || '尚未安排'
    $('recall').textContent =
      a.memory
        .slice()
        .reverse()
        .map((m) => timeAt(m.turn) + ' ' + m.text)
        .join('\n') || '还没有记录'
  }

  async function usageData() {
    const { rows } = await api('calls?id=' + id)
    const attempts = new Map()
    const calls = rows.map((c) => {
      const key = c.turn + ':' + c.seat
      const attempt = (attempts.get(key) || 0) + 1
      attempts.set(key, attempt)
      return {
        ...c,
        attempt,
        day: Math.floor((c.turn - 1) / 14) + 1,
        phase: timeAt(c.turn - 1).split(' ')[1],
      }
    })
    return {
      match: { ...match, names: {} },
      diagnostics: true,
      matches: status.matches,
      models: status.models,
      calls,
      refresh: usageData,
      onClose: () => {
        usageVisible = false
      },
      loadDetail: async (seq) => {
        const c = calls.find((c) => c.seq === seq)
        const action = !c.failed && history[c.turn - 1]?.[seats.indexOf(c.seat)]
        return { record: { ...c, thought: action?.plan, action: action || c.failed || '本时段尚未结算' } }
      },
    }
  }
  $('usageBtn').onclick = guard(async () => {
    const context = await usageData()
    usageVisible = true
    usageVersion = context.calls.length
    usage.open(context)
  })

  let polling
  async function sync() {
    if (polling) return polling
    polling = (async () => {
      status = await api('status')
      if (replay) return
      if (status.id !== id) {
        home()
        return
      }
      const next = find()
      if (next.latest !== history.length) {
        const previous = history.length
        history = await read(next.latest)
        render(history.length, history.length === previous + 1)
      }
      if (seats.some((s) => match.config.models[s] !== next.config.models)) shown = ''
      match = next
      error = ''
      if (usageVisible && usageVersion !== match.usage.count) {
        const context = await usageData()
        if (usageVisible) usage.update(context)
        usageVersion = context.calls.length
      }
    })()
    try {
      await polling
    } finally {
      polling = null
    }
  }
  async function command(action, extra = {}) {
    if (sending) return
    sending = true
    try {
      await api('control', { action, id, ...extra })
      if (
        action === 'new' ||
        action === 'select' ||
        action === 'resume' ||
        (action === 'delete' && extra.target === id)
      ) {
        home()
        return
      }
      await polling
      await sync()
    } finally {
      sending = false
    }
  }
  async function launch(single) {
    if (status.running) return command('pause')
    if (busy() || match.result || sending) return
    const remote = seats.filter((name) => match.config.models[name] !== 'local')
    const count =
      (single ? 1 : rounds - match.latest) * remote.length - remote.filter((s) => ready().has(s)).length
    const expected = { models: match.config.models, latest: match.latest }
    if (document.body.dataset.preview && count) throw Error('本机预览仅运行本地散步，请在站长大厅启动模型')
    if (
      count &&
      !(await confirmAction({
        title: '启动风铃镇实验？',
        message: '向所选模型发送个人经历，预计 ' + count + ' 次请求，可能产生费用。关闭页面后仍会继续运行。',
        action: '开始',
        danger: false,
      }))
    )
      return
    await command(single ? 'step' : 'play', expected)
  }
  function pause() {
    if (replay) return playing()
    return guard(launch)(false)
  }
  const openHistory = createMatchHistory({
    game: 'windbell',
    colors,
    status: () => (replay ? { ...status, spectator: true } : status),
    act: async (action, target) => {
      // Selecting an unfinished archive never restarts paid requests.
      await command(action === 'resume' ? 'select' : action, { target })
    },
  })
  $('matchesBtn').onclick = guard(async () => {
    await sync()
    openHistory()
  })
  $('new').onclick = guard(async () => {
    await sync()
    openNew(status, match, (options) => command('new', options))
  })
  $('step').onclick = guard(() => launch(true))
  $('run').onclick = pause
  $('finish').onclick = guard(async () => {
    if (
      await confirmAction({
        title: '结束本局？',
        message: '保留已结算时段供回放。本局将无法继续。',
        action: '结束本局',
      })
    )
      await command('finish')
  })
  $('replay').onclick = () => location.assign(replayLink('windbell', id))
  $('export').onclick = () => {
    const a = document.createElement('a')
    a.download = 'windbell-' + (legacy ? 'legacy' : id) + '.json'
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(old || { ...snapshot(seats, history), config: match.config })], {
        type: 'application/json',
      })
    )
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }

  if (replay) {
    playing = timeline(history.length, data.turn, (turn) => render(turn, turn === data.turn + 1), home)
  } else {
    render(history.length)
    async function poll() {
      if (!document.hidden)
        try {
          await sync()
        } catch {
          error = '连接中断，正在重试'
        }
      setTimeout(poll, busy() ? 1000 : 5000)
    }
    setTimeout(poll, busy() ? 1000 : 5000)
  }
  const params = new URLSearchParams(location.search)
  if (params.has('matches')) openHistory()
  else if (params.has('new') && !replay) $('new').click()
  function tick(dt) {
    const step = dt * (campus ? (replay ? 2.2 : 1.72) : 6)
    for (const a of people) {
      const p = a.route[0]
      if (!p) continue
      const d = Math.hypot(p[0] - a.pos[0], p[1] - a.pos[1])
      a.yaw = Math.atan2(p[0] - a.pos[0], p[1] - a.pos[1])
      if (d <= step) {
        a.pos = a.route.shift()
        if (!a.route.length) a.yaw = a.facing
      } else a.pos = a.pos.map((v, i) => v + ((p[i] - v) * step) / d)
    }
  }
  const label = (i, selected, tracked) =>
    people[i] === (selected || tracked) ||
    (!tracked && people.findIndex((a) => a.place === people[i].place) === i)
  return { campus, people, state, runtime, tick, clock, pause, update, label, replay }
}
