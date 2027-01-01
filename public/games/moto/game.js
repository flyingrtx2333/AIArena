import { replayId, replayPaused, replayTurn } from '/shared/replay.js'
import { localPath } from '/shared/locale.js'
import { openCups } from './cups.js'
import { venue } from './scene.js'
import { suitLogos } from './leathers.js'
import { $, tr, api, panels } from './panels.js'
import { hud } from './hud.js'
import { motor } from './sound.js'
import { duelMenu, duelDriver } from './duel.js'
import { challenge } from './ghost.js'
import { direct } from './director.js'

const app = {
  status: null,
  match: null,
  frame: null,
  follow: 0,
  load,
  active,
  render,
  restart,
  followRider,
  highlight,
  drive,
}
const speeds = [0.5, 1, 2, 4]
const cameras = tr(['追车', '车阵', '迎面', '航拍'], ['Chase', 'Pack', 'Front', 'Aerial'])
let playback,
  driver,
  stage,
  menu,
  display,
  sound,
  playing = false,
  rate = 1,
  camera = 0,
  stamp = 0,
  t = 0
let version = 0,
  changing = false,
  polling = false,
  pinned = replayId
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches
let automatic = !reduceMotion,
  clip = null

function followRider(i) {
  automatic = false
  clip = null
  app.follow = i
  controls()
  render()
}

function highlight(index, queue = []) {
  if (index === 'reel') {
    const [first, ...rest] = app.director.clips.map((_, i) => i)
    if (first != null) highlight(first, rest)
    return
  }
  const cut =
    index === 'phone' ? app.life.phone : index === 'after' ? app.director.after : app.director.clips[index]
  if (!cut) return
  clip = { ...cut, queue, returnTo: clip?.returnTo ?? t, follow: clip?.follow ?? app.follow }
  sound.pause()
  t = clip.start
  stamp = performance.now()
  playing = true
  controls()
  render()
}

function notice(text = '', retry = false) {
  $('feedback').hidden = !text
  $('feedback').firstElementChild.textContent = text
  $('retry').hidden = !retry
  $('retry').textContent = tr('继续比赛', 'Resume')
}

function error(e) {
  $('loading').hidden = true
  notice(e.message || tr('加载比赛失败', 'Could not open race'))
}

function controls() {
  $('play').innerHTML = playing
    ? '<svg viewBox="0 0 24 24"><path d="M7 5v14M17 5v14" stroke-width="4"/></svg>'
    : '<svg viewBox="0 0 24 24"><path d="M6 4l13 8-13 8z" fill="currentColor"/></svg>'
  $('play').setAttribute('aria-label', playing ? tr('暂停', 'Pause') : tr('播放', 'Play'))
  $('camera').querySelector('span').textContent = cameras[clip ? 0 : camera]
  $('director').textContent = clip ? tr('回放', 'Clip') : tr('导播', 'Auto')
  $('director').setAttribute('aria-pressed', String(automatic || !!clip))
  $('director').disabled = !display
  $('rate').textContent = speeds[rate] + '×'
  $('play').disabled = $('seek').disabled = !display
  $('btn-new').disabled = app.status.busy || app.status.running
}

function drive() {
  if (driver || !display || changing) return
  pause()
  const previous = clip
  clip = null
  driver = challenge(app.frame, $('shell'), tr, () => {
    driver.dispose()
    driver = null
    clip = previous
    pause()
  }, app.path)
  stamp = performance.now()
  render()
}
function duel(options) {
  if (driver || changing) return
  pause()
  const previous = clip
  clip = null
  $('shell').classList.remove('phone', 'podium', 'refocus')
  driver = duelDriver(options, stage, sound, () => {
    driver.dispose()
    driver = null
    clip = previous
    $('map-wrap').hidden = !display
    if (display && playback) {
      const { life } = stage.load(...playback)
      app.life = life
      sound.load(app.frame, playback[1], life)
    }
    pause()
    stamp = performance.now()
  })
  stamp = performance.now()
}
function render(seek = false) {
  if (driver?.live) return driver.draw()
  if (!display) return
  if (driver) {
    const sample = driver.sample()
    const ghosts = stage.draw(driver.time, 0, 0, -1, null, null, sample)
    driver.show(ghosts)
    if (driver.done) sound.pause()
    else sound.play({ t: driver.time, rider: sample, riders: ghosts, seat: -1, driver: true })
    return
  }
  const cut = (automatic || clip) && app.director.at(t, clip)
  const phone = clip?.kind === 'phone' ? clip : null
  const after = cut && !phone && app.life.after(t)
  if (cut) app.follow = after ? after.focus : cut.follow
  $('shell').classList.toggle('phone', !!phone)
  $('shell').classList.toggle('podium', !!after)
  $('shell').classList.toggle('refocus', !!phone && !reduceMotion && Math.abs(t - phone.t - 0.07) < 0.14)
  if (phone) $('recording').textContent = 'REC  ' + (t - phone.start).toFixed(1) + ' s'
  const slow = playing && cut?.slow && !reduceMotion && speeds[rate] === 1
  const speed = slow ? '0.4×' : speeds[rate] + '×'
  if ($('rate').textContent !== speed) $('rate').textContent = speed
  const riders = stage.draw(t, app.follow, cut ? 0 : camera, cut?.partner, phone, after)
  display(riders, t, !cut)
  if (!playing || seek === true) sound.pause()
  else
    sound.play({
      t,
      rider: riders[app.follow],
      riders,
      seat: app.follow,
      phone,
      after,
      outro: app.duration > app.raceTime && t >= app.raceTime ? t - app.raceTime : null,
      slow,
      aerial: !cut && camera === 3,
      front: !cut && camera === 2,
    })
}

function pause() {
  playing = false
  controls()
  render()
}

function restart(auto = true) {
  sound.pause()
  clip = null
  t = 0
  playing = auto
  stamp = performance.now()
  controls()
  render()
}

function updateStatus() {
  const { status, match } = app
  if (pinned || match.result) return notice()
  if (status.running || status.busy) {
    if (display) return notice()
    const count = new Set(Object.values(match.config.models).filter((k) => k !== 'local')).size
    notice(
      count > match.usage.count
        ? tr('AI 正在编写策略', 'Writing strategies')
        : tr('正在模拟本站', 'Simulating stage'),
    )
  } else {
    notice(status.error || tr('赛事已暂停', 'Event paused'), !status.spectator)
  }
}

function setChanging(value) {
  changing = value
  $('btn-duel').disabled = value
}

function setLoading(text) {
  const el = $('loading')
  if (!el) return
  el.textContent = text
  el.hidden = !text
}

function setStreamBadge(done, total) {
  const el = $('stream-status')
  if (!el) return
  if (!total || done >= total) {
    el.hidden = true
    return
  }
  el.textContent = tr(`高清场景贴图加载中 ${done}/${total}`, `Streaming HD textures ${done}/${total}`)
  el.hidden = false
}

async function load(turn, auto = true) {
  const token = ++version,
    id = app.match.id
  setChanging(true)
  if (playing) pause()
  if (!display) setLoading(tr('正在载入赛事数据…', 'Loading stage data…'))
  try {
    const [{ state, events }, logos] = await Promise.all([
      api(`frame?id=${id}&turn=${turn}`),
      suitLogos(app.match.config.models),
    ])
    if (token !== version) return
    if (!state.samples?.length) throw Error(tr('本站暂无回放', 'No stage replay yet'))
    const art = await stage.environment(state.course)
    if (token !== version) return
    $('position').hidden = $('timing').hidden = $('meters').hidden = $('map-wrap').hidden = false
    $('score').disabled = false
    app.frame = state
    app.director = direct(state, events)
    playback = [state, events, logos, art]
    const { path, life } = stage.load(...playback)
    app.path = path
    app.life = life
    sound.load(state, events, life)
    app.director.phone = life.phone
    app.raceTime = (state.samples.length - 1) * state.dt
    const first = state.scores.at(-1)[0]
    app.duration = app.raceTime + (first?.time ? 10 : 0)
    if (first?.time)
      app.director.after = {
        kind: 'after',
        start: app.raceTime,
        t: app.raceTime,
        end: app.duration,
        a: first.seat,
      }
    $('seek').max = app.duration
    setLoading('')
    display = hud(app, events, path)
    updateStatus()
    restart(auto)
  } finally {
    if (token === version) setChanging(false)
  }
}

async function select(status, id) {
  const match = status.matches.find((m) => m.id === id)
  if (!match) throw Error(tr('找不到赛事', 'Event not found'))
  version++
  setChanging(false)
  app.status = status
  app.match = match
  $('strategy').hidden = status.spectator || !!match.config.archive_only
  $('usage').hidden = !!match.config.archive_only
  const cup = match.config.max_turns > 1 && !status.spectator
  $('home').href = cup ? '?cup=' + match.id : localPath('/')
  $('home').setAttribute(
    'aria-label',
    cup ? tr('返回锦标赛', 'Back to championship') : tr('返回大厅', 'Back to lobby'),
  )
  app.frame = null
  app.follow = Math.min(1, match.config.seats.length - 1)
  sound.pause()
  playing = false
  display = null
  $('score').disabled = true
  $('loading').hidden = true
  controls()
  if (!match.latest) {
    $('order').replaceChildren()
    $('labels').replaceChildren()
    $('events').replaceChildren()
    $('position').hidden = $('timing').hidden = $('meters').hidden = $('map-wrap').hidden = true
    updateStatus()
    return
  }
  const first = pinned ? Math.max(1, replayTurn(match.latest)) : 1
  await load(first, !replayPaused && !reduceMotion)
}
async function active() {
  const status = await api('status')
  pinned = null
  history.replaceState(null, '', localPath('/games/moto'))
  await select(status, status.id)
}

async function poll() {
  if (driver || polling || changing || document.hidden || !app.match || $('duel-picker')?.open) return
  polling = true
  const token = version
  try {
    const status = await api('status')
    if (driver || token !== version || $('duel-picker')?.open) return
    if (!pinned && status.id !== app.match.id) return await select(status, status.id)
    app.status = status
    app.match = status.matches.find((m) => m.id === app.match.id) || app.match
    if (app.match.latest && !display) {
      await load(1, true)
    } else {
      updateStatus()
      controls()
    }
  } catch (e) {
    error(e)
  } finally {
    polling = false
  }
}

function animate(now) {
  requestAnimationFrame(animate)
  const elapsed = Math.min(0.05, Math.max(0, now - stamp) / 1000)
  stamp = now
  if (driver) {
    if (!driver.done && !document.hidden) {
      driver.advance(elapsed)
      render()
    }
    return
  }
  if (!display || !playing || document.hidden) return
  if (document.querySelector('.ar-modal:not([hidden])')) {
    sound.pause()
    return
  }
  const slow = !reduceMotion && speeds[rate] === 1 && (automatic || clip) && app.director.at(t, clip).slow
  t = Math.min(clip?.end ?? app.duration, t + elapsed * (slow ? 0.4 : speeds[rate]))
  render()
  if (clip && t >= clip.end) {
    if (clip.queue.length) return highlight(clip.queue[0], clip.queue.slice(1))
    t = clip.returnTo
    app.follow = clip.follow
    clip = null
    pause()
    menu.results()
    return
  }
  if (t < app.duration) return
  const { match, frame } = app
  if (frame.turn < match.latest) load(frame.turn + 1).catch(error)
  else if (match.config.demo && !pinned) t = 0
  else {
    pause()
    menu.results()
  }
}

async function start() {
  setLoading(tr('正在载入核心赛道…', 'Loading core track…'))
  const cup = new URLSearchParams(location.search).get('cup')
  // Fetch status and initialize the minimal 3D core textures in parallel.
  const statusPromise = api('status')
  const stagePromise =
    cup !== null
      ? null
      : venue($('race'), {
          onProgress: (done, total) => setLoading(tr(`正在载入核心赛道 (${done}/${total})…`, `Loading core track (${done}/${total})…`)),
          onTexture: () => {
            if ((display || driver) && !playing) render()
          },
          onBatch: setStreamBadge,
        })
  const status = await statusPromise
  app.status = status
  if (cup !== null) {
    if (!status.spectator) return openCups(app, cup)
    // Shared championship links open the replay, never the management desk.
    const match = status.matches.find((m) => m.latest && m.config.max_turns > 1 && (!cup || m.id === Number(cup)))
    if (match) pinned = match.id
  }
  menu = panels(app)
  sound = motor(render, $, tr)
  try {
    stage = await (
      stagePromise ||
      venue($('race'), {
        onProgress: (done, total) => setLoading(tr(`正在载入核心赛道 (${done}/${total})…`, `Loading core track (${done}/${total})…`)),
        onTexture: () => {
          if ((display || driver) && !playing) render()
        },
        onBatch: setStreamBadge,
      })
    )
  } catch (e) {
    console.error(e)
    throw Error(
      tr('无法载入 3D 赛道，请检查 WebGL 2 和网络后刷新', 'Check WebGL 2 and your connection, then reload'),
    )
  }
  $('play').onclick = () => {
    if (t >= app.duration) t = 0
    playing = !playing
    controls()
    render()
  }
  $('director').title = tr('自动跟拍交锋与冲线', 'Follow duels and close finishes')
  $('director').onclick = () => {
    automatic = !(automatic || clip)
    clip = null
    camera = 0
    controls()
    render()
  }
  $('camera').onclick = () => {
    automatic = false
    clip = null
    camera = (camera + 1) % cameras.length
    controls()
    render()
  }
  $('rate').onclick = () => {
    rate = (rate + 1) % speeds.length
    controls()
  }
  $('seek').oninput = () => {
    t = +$('seek').value
    if (clip && (clip.kind !== 'phone' || t < clip.start || t >= clip.end)) {
      clip = null
      controls()
    }
    render(true)
  }
  if (!document.fullscreenEnabled) $('fullscreen').hidden = true
  $('fullscreen').onclick = () =>
    (document.fullscreenElement
      ? document.exitFullscreen()
      : document.documentElement.requestFullscreen()
    ).catch(error)
  window.addEventListener('resize', () => render())
  document.addEventListener('visibilitychange', () => {
    stamp = performance.now()
    render()
  })
  window.addEventListener('keydown', (e) => {
    if (
      driver ||
      !display ||
      e.target.closest('input,select,button,.ar-modal') ||
      document.querySelector('.ar-modal:not([hidden])')
    )
      return
    if (e.code === 'Space') {
      e.preventDefault()
      $('play').click()
    }
    if (e.code === 'KeyC') $('camera').click()
    if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
      followRider(
        (app.follow + (e.code === 'ArrowLeft' ? -1 : 1) + app.frame.seats.length) % app.frame.seats.length,
      )
    }
  })
  // Keep an unfinished championship on its own desk, out of the sprint viewer.
  const current = status.matches.find((m) => m.id === status.id)
  if (!pinned && current?.result && !current.config.traffic) {
    pinned = status.matches.find((m) => m.config.demo)?.id
  }
  if (!status.spectator && !pinned && current?.config.max_turns > 1) {
    pinned = status.matches.find((m) => m.config.max_turns === 1 && m.latest)?.id
    if (!pinned) return location.replace('?cup=' + status.id)
  }
  await select(status, pinned ?? status.id)
  if (!status.spectator) duelMenu(duel, pause)
  requestAnimationFrame(animate)
  // Follow incomplete events without repeatedly pulling the whole archive during replay.
  setInterval(() => {
    if (app.status.busy || app.status.running || !app.match?.result) poll()
  }, 1000)
}
start().catch(error)
