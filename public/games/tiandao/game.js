import { openingGet, demoSeed } from '/shared/opening.js'
import { gameReady, gameFailed, waitForFrame, matchPoll, activityLog } from '/shared/game-loading.js'
import { localPath } from '/shared/locale.js'
import { createProvidersModal, createModelPicker, describeModel, escHtml as esc } from '/shared/providers-modal.js'
import { createMatchHistory } from '/shared/match-history.js'
import { createUsageModal } from '/shared/usage-modal.js'
import { bindScrub, readStatus, viewing, replayId, replayPaused, replayWindow, replayTurn } from '/shared/replay.js'
import { bindSpeedMenu, liveRates, replayRates } from '/shared/speed-menu.js'
import { colors, identity, portrait, textFor, wardrobe } from './cast.js'
import { arena, highlight, character, draw, panel, reduced, resizeMap } from './world.js'
import { encounter, matchesFilm, projection } from './encounter.js'
import { chapter, renderBook } from './chronicle.js'

const $ = (id) => document.getElementById(id)
const seats = [...'ABCD']
const randomSeed = () => Math.floor(Math.random() * 999999999)
const requested = new URLSearchParams(location.search).get('demo')
const startAt = Number(new URLSearchParams(location.search).get('turn'))
const picker = createModelPicker()
const usage = createUsageModal({ game: 'tiandao', seatColors: colors })
const providers = createProvidersModal({
  gameLimit: 256,
  onUpdate(models, profiles) {
    Object.assign(status, { models, profiles })
    picks()
  },
})
let status = { spectator: true, matches: [], models: {}, profiles: {} }
let current,
  frame,
  team,
  choices,
  demo,
  calls = [],
  frames = new Map()
let speed = 1,
  timer,
  playing = false,
  follow = true,
  version = 0,
  loading = false
const film = projection()
let sceneEnd = 0,
  remainingMs = 0
let cinemaTimer,
  errorTimer,
  drama = !reduced.matches
const latest = () => (demo ? demo.length - 1 : current.latest)
const live = () => !demo && replayId === null && follow && !current.result
const owner = () => live() && !status.spectator
const usageData = () => ({ match: current, matches: status.matches, models: status.models, calls })
const refreshLog = activityLog('tiandao', () => usage.update(usageData()))
// Keep failure markers visible on the board without opening the usage panel.
const deferLog = () => replayId > 0 && !current.usage.failed
async function ensureLog() {
  if (deferLog() && current.usage.count > calls.length)
    await waitForFrame(refreshLog(current.id, calls, current.usage.count))
}
new ResizeObserver(() => resizeMap(frame, team)).observe($('map'))

const replayFrames = replayWindow((id, turn) => api('frame?id=' + id + '&turn=' + turn), {
  game: 'tiandao', speed: () => speed,
})
async function api(path, body) {
  const res = await (body ? fetch : openingGet)(
    '/api/games/tiandao/' + path,
    body
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      : { cache: path.startsWith('frame?') ? 'default' : 'no-store' },
  )
  if (!res.ok) throw Error((await res.json()).error || '无法读取对局 · ' + res.status)
  return res.json()
}
function notice(err) {
  $('notice').textContent = err.message || err
  $('notice').hidden = false
  clearTimeout(errorTimer)
  errorTimer = setTimeout(() => {
    $('notice').hidden = true
  }, 5500)
}
function guard(fn) {
  return async (...args) => {
    try {
      await fn(...args)
    } catch (e) {
      stop()
      notice(e)
    }
  }
}
function toolbar() {
  if (!frame) return
  const { turn } = frame.state
  const end = turn >= latest()
  const running = owner() ? status.running : playing
  $('mode').textContent = demo
    ? '本地演示'
    : (live() ? (status.busy ? '决策中' : status.running ? '实况' : '待机') : '回放') + ' #' + current.id
  $('change').hidden = !demo
  $('featured').hidden = !demo || (frame.state.seed === 1 && turn === 10)
  $('btn-usage').hidden = !!demo
  $('btn-new').disabled = status.running || status.busy
  $('live').hidden = replayId !== null || (demo ? !current.latest && !status.running : follow)
  $('live').textContent = demo ? '正式局' : '实况'
  $('prev').disabled = !turn
  $('next').disabled = owner() ? status.busy || status.running : end
  $('seek').dataset.playing = String(!!running)
  $('seek').max = latest()
  $('seek').value = turn
  $('seek').disabled = !latest()
  $('latest').hidden = end || (replayId === null && !demo)
  $('latest').textContent = demo || current.result ? '终局' : '最新'
  $('play').disabled = !owner() && !latest()
  const title = running ? '暂停' : owner() ? '开战' : end ? '重播' : '播放'
  const path = running ? 'M7 5v14M17 5v14' : 'M6 4l13 8-13 8z'
  if ($('play').textContent !== title)
    $('play').innerHTML = `<svg viewBox="0 0 24 24"><path d="${path}"/></svg><b>${title}</b>`
  $('play').setAttribute('aria-label', title)
  $('speed').textContent = (owner() ? status.speed : speed) + '×'
  $('drama').setAttribute('aria-pressed', String(drama))
}
function hideCinema() {
  clearTimeout(cinemaTimer)
  const scheduleNext = remainingMs && playing
  remainingMs = 0
  sceneEnd = 0
  film.stop()
  $('freeze').hidden = true
  $('freeze').textContent = '定格'
  $('freeze').setAttribute('aria-pressed', 'false')
  $('cinema').hidden = true
  arena?.skip()
  if (scheduleNext) schedule()
}
function setSceneEnd(ms) {
  clearTimeout(cinemaTimer)
  sceneEnd = performance.now() + ms
  cinemaTimer = setTimeout(hideCinema, ms)
}
function describeEncounter(story) {
  if (!story.interrupted) return textFor(story.event.text, team)
  const name = (s) => (team[s].local ? team[s].name : textFor(team[s].alias, team))
  const [first, ...others] = story.attackers.map(name)
  const join = others.length ? '联手 ' + others.join('、') + ' ' : ''
  return first + (story.traitor ? ' 背盟' : ' 出手') + '，' + join + '打断 ' + name(story.defender) + ' 渡劫'
}
function scene(animate, replay = false) {
  const event = highlight(frame.events)
  const names = {
    fight: '剑气纵横',
    betray: '临阵倒戈',
    thunder: '天劫未渡',
    ascend: '渡劫飞升',
    interrupt: '天劫中断',
  }
  const story = encounter(frame)
  const show = replay || (animate && !reduced.matches)
  const direct = show && (replay || drama) && !!(names[event?.type] || story)
  const available = film.supported && !live() && matchesFilm(story, team)
  const summit = (arena || available) && direct && story
  const rate = live() ? status.speed : speed
  const duration = show ? (live() ? 1500 : summit ? 5270 : 3130) / rate : 0
  $('reprise').hidden = !(arena || available) || !story || live()
  if (summit) {
    $('freeze').hidden = live()
    film.play({
      available,
      rate,
      hasStage: !!arena,
      replay: replayScene,
      onStart(remaining) {
        if (!Number.isFinite(remaining)) return
        setSceneEnd(remaining + 100 / rate)
        if (playing) schedule()
      },
      onError: hideCinema,
    })
  }
  arena?.update(frame, team, duration, direct, !playing && !live(), summit)
  if (!direct) return
  const el = $('cinema')
  el.hidden = false
  el.dataset.turn = '第 ' + frame.state.turn + ' 回合'
  el.querySelector('b').textContent = story?.winner
    ? names.ascend
    : story?.traitor
      ? '天门背盟'
      : story?.interrupted
        ? '截断天劫'
        : names[story?.event.type || event?.type] || '九霄雷劫'
  el.querySelector('span').textContent = story ? describeEncounter(story) : textFor(event.text, team)
  setSceneEnd(duration)
}
function replayScene() {
  if (!frame || live()) return
  stop()
  hideCinema()
  scene(true, true)
}
$('reprise').onclick = replayScene
$('freeze').onclick = () => {
  const pause = !remainingMs
  if (pause) {
    remainingMs = Math.max(1, sceneEnd - performance.now())
    clearTimeout(timer)
    clearTimeout(cinemaTimer)
  } else {
    setSceneEnd(remainingMs)
    remainingMs = 0
    if (playing) schedule()
  }
  film.freeze(pause)
  arena?.freeze(pause)
  $('freeze').setAttribute('aria-pressed', String(pause))
  $('freeze').textContent = pause ? '继续' : '定格'
}
$('featured').href = localPath('/games/tiandao?demo=1&turn=10')
reduced.addEventListener('change', () => {
  if (reduced.matches) {
    stop()
    hideCinema()
  }
})
$('cinema').onclick = hideCinema
$('drama').onclick = () => {
  drama = !drama
  hideCinema()
  toolbar()
  if (drama && frame) scene(true)
}

function paint(data, animate = false) {
  hideCinema()
  frame = data
  team = Object.fromEntries(seats.map((s) => [s, identity(s, demo ? null : current.config.models[s], status)]))
  draw(frame, team)
  toolbar()
  scene(animate)
  gameReady()
}
async function read(turn) {
  if (demo) return demo[turn]
  if (frames.has(turn)) return frames.get(turn)
  const cache = frames
  const data = await waitForFrame(replayFrames.read(current.id, turn))
  cache.set(turn, data)
  return data
}
async function seek(turn, animate = false) {
  const v = ++version
  const data = await read(Math.max(0, Math.min(latest(), turn)))
  if (v === version) paint(data, animate)
}
function stop() {
  playing = false
  clearTimeout(timer)
  toolbar()
}
function schedule() {
  clearTimeout(timer)
  if (remainingMs) return
  if (!playing || frame.state.turn >= latest()) return stop()
  if (!demo && !frames.has(frame.state.turn + 1)) replayFrames.warm(current.id, frame.state.turn + 1, latest())
  timer = setTimeout(
    guard(async () => {
      if (document.hidden || $('sheet').open || document.querySelector('.ar-modal:not([hidden])'))
        return schedule()
      await seek(frame.state.turn + 1, true)
      schedule()
    }),
    Math.max(3500 / speed, sceneEnd - performance.now() + 360 / speed),
  )
}
function browse(turn, animate = false) {
  stop()
  follow = false
  return seek(turn, animate)
}
async function exhibition(seed, turn = 0) {
  stop()
  const v = ++version
  const data = await api('demo?seed=' + seed)
  if (v !== version) return
  demo = data
  follow = false
  if (turn > 0 && demo[turn] && !reduced.matches) {
    paint(demo[turn - 1])
    paint(demo[turn], true)
  } else paint(demo[turn] || demo[0])
  if (!turn) {
    history.replaceState(null, '', localPath('/games/tiandao?demo=') + seed)
    if (!reduced.matches) {
      playing = true
      toolbar()
      schedule()
    }
  }
}

async function sync(enter = false) {
  const v = version
  const data = await readStatus(() => api('status'))
  if (v !== version) return
  status = viewing(data)
  providers.setProfiles(status.profiles)
  const changed = current?.id !== status.id
  current = status.matches.find((m) => m.id === status.id)
  if (changed) {
    calls = []
    frames = new Map()
  }
  if (status.error) notice(status.error)
  if (
    !frame &&
    replayId === null &&
    (requested !== null || (status.spectator && !status.running && !current.latest))
  ) {
    return exhibition(demoSeed, startAt)
  }
  if (demo && !enter) return toolbar()
  if (enter || changed || !frame) {
    stop()
    if (demo) history.replaceState(null, '', localPath('/games/tiandao'))
    demo = null
    follow = replayId === null
    await seek(follow ? current.latest : replayTurn(current.latest))
    if (!follow && !reduced.matches && !replayPaused && replayTurn(current.latest) < current.latest) {
      playing = true
      toolbar()
      schedule()
    }
  } else if (follow && frame.state.turn !== current.latest) {
    await seek(current.latest, true)
  } else toolbar()
  if (!deferLog() && current.usage.count > calls.length) {
    const id = current.id
    const delta = await api(`calls?id=${id}&after=${calls.at(-1)?.seq || 0}`)
    if (id !== current.id || demo) return
    calls.push(...delta.rows)
  }
  usage.update(usageData())
}
const poll = matchPoll(async () => {
  if (!loading && !document.hidden && (!frame || replayId === null)) {
    try {
      await sync()
    } catch (e) {
      gameFailed()
      notice(e)
    }
  }
}, () => {
  if (frame && replayId !== null) return 0
  if (demo) return 10000
  return status.running || status.busy ? 220 : current?.result ? 10000 : 1700
})
async function control(action, args = {}) {
  if (loading || status.spectator) throw Error('当前无法操作对局')
  loading = true
  ++version
  try {
    await api('control', { action, ...args })
    await sync(true)
  } finally {
    loading = false
  }
}
$('play').onclick = guard(async () => {
  if (owner()) return control(status.running ? 'pause' : 'play')
  if (playing) return stop()
  follow = false
  if (frame.state.turn >= latest()) await seek(0)
  playing = true
  toolbar()
  schedule()
})
$('prev').onclick = guard(() => browse(frame.state.turn - 1))
$('next').onclick = guard(() => (owner() ? control('step') : browse(frame.state.turn + 1, true)))
bindScrub($('seek'), guard(turn => browse(turn)), stop)
$('latest').onclick = guard(() => browse(latest()))
$('live').onclick = guard(() => sync(true))
bindSpeedMenu($('speed'), () => owner() ? status.speed : speed, guard((next) => {
  if (owner()) return control('speed', { speed: next })
  speed = next
  toolbar()
  schedule()
}), () => owner() ? liveRates : replayRates)
$('change').onclick = guard(() => exhibition(randomSeed()))
$('players').onclick = $('tokens').onclick = async (e) => {
  const s = e.target.closest('[data-seat]')?.dataset.seat
  if (!s) return
  if (!demo) await ensureLog()
  const call = calls.find((r) => r.seat === s && r.turn === frame.state.turn)
  character(frame.state, team, s, demo ? () => wardrobe(s, panel, () => paint(frame)) : null, call)
}

$('history').onclick = $('book').onclick = guard(async () => {
  const detail = panel('山河纪事 · 种子 ' + frame.state.seed, '正在展卷…')
  const until = frame.state.turn
  const cache = frames,
    local = demo
  if (!until) {
    detail.textContent = '四修入世，天门只留一席。'
    return
  }
  const chapters = [],
    previous = []
  const introduction =
    seats.map((s) => team[s].alias + ' · ' + team[s].name).join('　') +
    (demo ? '（本地演示）' : '（正式局 #' + current.id + '）')
  for (let turn = 1; turn <= until && $('sheet').open; turn++) {
    const data = await read(turn)
    if (cache !== frames || local !== demo) return
    chapters.push(chapter(data, previous, team))
    previous.push(data)
  }
  renderBook(
    detail,
    chapters,
    introduction,
    frame.state.seed,
    guard((turn) => {
      $('sheet').close()
      return browse(turn, true)
    }),
  )
})
$('btn-usage').onclick = async () => {
  await ensureLog()
  usage.open(usageData())
}
$('btn-matches').onclick = createMatchHistory({
  game: 'tiandao',
  colors,
  status: () => status,
  act: (action, target) => control(action, { target }),
})
function picks() {
  $('picks').innerHTML = seats
    .map((s) => {
      const actor = identity(s, choices[s], status)
      const name = describeModel(choices[s], status.models, status.profiles).model
      return `<button class="ar-btn" data-pick="${s}">${portrait(actor.id)}<strong>${s} · ${actor.alias}</strong><span>${esc(name)}</span></button>`
    })
    .join('')
}
$('btn-new').onclick = () => {
  choices = Object.fromEntries(seats.map((s) => [s, 'local']))
  $('seed').value = randomSeed()
  $('new-error').textContent = ''
  picks()
  $('new-modal').hidden = false
}
$('btn-providers').onclick = () => providers.open(status.profiles)
$('picks').onclick = (e) => {
  const s = e.target.closest('[data-pick]')?.dataset.pick
  if (s)
    picker.open({
      title: '为 ' + s + ' 席选择模型',
      current: choices[s],
      models: status.models,
      profiles: status.profiles,
      owner: !status.spectator,
      onManage: () => providers.open(status.profiles),
      pick(key) {
        choices[s] = key
        picks()
      },
      pickAll(key) {
        for (const t of seats) choices[t] = key
        picks()
      },
      applyAllLabel: '应用到全部修士',
    })
}
$('start').onclick = async () => {
  if (!$('seed').reportValidity()) return
  $('start').disabled = true
  $('start').setAttribute('aria-busy', 'true')
  try {
    await control('new', { seed: +$('seed').value, models: choices, max_turns: +$('limit').value })
    $('new-modal').hidden = true
  } catch (e) {
    $('new-error').textContent = e.message
  } finally {
    $('start').disabled = false
    $('start').removeAttribute('aria-busy')
  }
}
for (const id of ['new-modal', 'matches-modal']) {
  const modal = $(id)
  const close = modal.querySelector('.ar-modal-close')
  close.onclick = () => {
    modal.hidden = true
  }
  modal.onclick = (e) => {
    if (e.target === modal) close.click()
  }
}
document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || $('sheet').open) return
  const modal = [...document.querySelectorAll('.ar-modal:not([hidden])')].at(-1)
  if (modal) {
    if (e.key === 'Escape') modal.querySelector('.ar-modal-close')?.click()
    return
  }
  if (e.key === 'Escape' && $('scroll').classList.contains('immersive')) {
    $('wide').click()
    return
  }
  if (!frame || e.target.matches('input,select,button,a')) return
  const id = { ' ': 'play', ArrowLeft: 'prev', ArrowRight: 'next', Escape: 'cinema' }[e.key]
  if (id) {
    e.preventDefault()
    $(id).click()
  }
})
poll()
