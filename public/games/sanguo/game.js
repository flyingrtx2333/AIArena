import { english, localPath, t } from '/shared/locale.js'
import { createModelPicker, createProvidersModal, describeModel, escHtml as esc } from '/shared/providers-modal.js'
import { activityLog, matchPoll, gameFailed, gameReady, waitForFrame } from '/shared/game-loading.js'
import { bindScrub, createReplayTimer, replayId, replayPaused, replayWindow, replayTurn, viewing } from '/shared/replay.js'
import { createMatchHistory } from '/shared/match-history.js'
import { createUsageModal } from '/shared/usage-modal.js'
import { mountRoom } from '/shared/room-table.js'
import { chooseHero, howTo, render, report, sheet } from './board.js'

const $ = id => document.getElementById(id)
const home = localPath('/games/sanguo')
const colors = { A:'#99ccf6', B:'#f88166', C:'#92dec2', D:'#eabc70', E:'#cfb9f0' }
const picker = createModelPicker()
const timer = createReplayTimer()
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const key = 'sanguo.identity.practice'
const usage = createUsageModal({ game:'sanguo', seatColors:colors })
const providers = createProvidersModal({
  onUpdate(models, profiles) {
    Object.assign(status, { models, profiles })
    if (room.active) return room.refresh()
    picks()
  },
})
let rules, status, game, st, mode, modelChoices, token, timeout
let rate = 1, epoch = 0, playing = false, busy = false, calls = []
const usageData = () => ({ match:game, matches:status.matches, models:status.models, calls })
const refreshCalls = activityLog('sanguo', () => usage.update(usageData()))

const replayFrames = replayWindow((id, turn) => api('frame?id=' + id + '&turn=' + turn), {
  game: 'sanguo', speed: () => rate,
})
async function api(path, body) {
  const res = await fetch('/api/games/sanguo/' + path, {
    cache:path.startsWith('frame?') ? 'default' : 'no-store', signal:AbortSignal.timeout(15000),
    ...(body ? { method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(body) } : {}),
  })
  const data = await res.json()
  if (!res.ok) throw Error(data.error || '无法读取对局')
  return data
}
function notice(text) {
  $('notice').textContent = t(text)
  $('notice').hidden = false
  clearTimeout(timeout)
  timeout = setTimeout(() => { $('notice').hidden = true }, 4200)
}
const guard = fn => async (...args) => {
  try { await fn(...args) } catch (e) { notice(e.message) }
}
function toolbar() {
  const watching = mode === 'live' || mode === 'replay'
  $('journal').disabled = !st
  $('solo').hidden = $('btn-rooms').hidden = $('btn-matches').hidden = room.active
  $('btn-new').hidden = room.active || status.spectator
  $('btn-new').disabled = status.running || status.busy || busy
  $('solo').textContent = t(mode === 'solo' ? '换将开局' : '单机试玩')
  $('btn-rooms').textContent = t(status.joinedRoom ? '返回对局' : '真人 VS AI')
  $('mode').textContent = t({solo:'单机试玩', room:'好友房间', live:'AI 对战', replay:'回放'}[mode]) + (watching ? ' #' + game.id : '')
  if (!watching || !st) return
  const controlLive = mode === 'live' && !status.spectator && !game.result
  $('scrub').max = game.latest
  $('scrub').value = st.turn
  $('scrub').dataset.playing = String(playing)
  $('counter').textContent = st.turn + ' / ' + game.latest
  $('prev').disabled = !st.turn
  $('next').disabled = st.turn >= game.latest && (!controlLive || status.running || status.busy)
  $('play').textContent = t(controlLive ? (status.running ? '暂停' : '继续') : (playing ? '暂停' : '播放'))
  $('play').disabled = !controlLive && !game.latest
  $('rate').textContent = (controlLive ? status.speed : rate) + '×'
  $('latest').disabled = mode === 'live' || (replayId !== null && st.turn === game.latest)
}
function draw(state, me, moves, labels = {}, paused = false) {
  st = state
  render(st, { me, labels, rules, moves, paused, onPlay:playMove,
    onAgain:mode === 'solo' ? selectHero : null })
  toolbar()
  gameReady()
}
const room = mountRoom({
  game:'sanguo', picker, notice, manage:() => providers.open(status.profiles),
  exit:() => location.replace(localPath('/rooms#create=sanguo')),
  update(next, old, table) {
    mode = 'room'
    $('board').hidden = !next.state
    if (!next.state) {
      st = null
      return toolbar()
    }
    const labels = Object.fromEntries(Object.entries(table.people).map(([s,p]) => [s, p.name]))
    draw(next.state, next.me, next.prompt?.moves, labels, next.paused)
  },
})
function remember(data) {
  token = data.token
  try { sessionStorage.setItem(key, token) } catch {}
}
async function practice(hero, role) {
  if (busy) return
  busy = true
  try {
    let data
    if (!hero && token) {
      try {
        data = await api('practice', { action:'resume', token })
      } catch (e) {
        if (!e.message.includes('过期')) throw e
        notice(e.message)
      }
    }
    data ||= await api('practice', { action:'new', hero, role })
    stop()
    mode = 'solo'
    remember(data)
    draw(data.frames[0], 'A', data.moves)
  } finally {
    busy = false
    if (st) toolbar()
  }
}
const selectHero = () => chooseHero(rules, guard(practice))
const playMove = guard(async choice => {
  if (busy) return
  busy = true
  $('board').inert = true
  $('commit').disabled = true
  try {
    if (mode === 'room') return await room.act(choice)
    const data = await api('practice', { action:'move', token, turn:st.turn, choice })
    for (const frame of data.frames) {
      const last = frame === data.frames.at(-1)
      draw(frame, 'A', last ? data.moves : null)
      if (!last && !reduced.matches) await new Promise(resolve => setTimeout(resolve, 540))
    }
  } finally {
    busy = false
    $('board').inert = false
    if ($('commit').onclick) $('commit').disabled = false
    toolbar()
  }
})
$('solo').onclick = guard(() => {
  if (busy) return
  if (mode === 'solo') return selectHero()
  if (replayId !== null) return location.assign(home + '?demo=1')
  return practice()
})
$('btn-rooms').onclick = () => {
  if (busy) return
  location.assign(!status.spectator || status.canCreateRooms || status.joinedRoom ? home + '?play' : localPath('/rooms#create=sanguo'))
}
$('rules').onclick = () => rules && howTo(rules)
$('journal').onclick = () => {
  if (!st) return
  if (playing) {
    stop()
    toolbar()
  }
  const rows = st.log.map(row => `<div class="entry"><b>${row.round} · ${row.turn}</b>${report(row.text)}</div>`)
  sheet('战报', rows.join('') || `<p>${t('尚无行动')}</p>`)
}
$('close').onclick = () => $('sheet').close()
$('sheet').onclick = e => { if (e.target === $('sheet')) $('sheet').close() }

// Public playback and live spectating share the renderer. A replay link is
// always read-only and a slow frame cannot replace a later manual seek.
function stop() {
  epoch++
  timer.cancel()
  playing = false
}
async function seek(turn) {
  const id = ++epoch
  const frame = await waitForFrame(replayFrames.read(game.id, turn))
  if (id !== epoch) return
  const labels = Object.fromEntries(Object.entries(game.config.models).map(([s,k]) =>
    [s, k === 'local' ? t('本地策略') : describeModel(k, status.models, status.profiles).model]))
  draw(frame.state, null, null, labels)
}
async function manual(turn, latest = false) {
  stop()
  mode = latest && replayId === null ? 'live' : 'replay'
  await seek(Math.max(0, Math.min(game.latest, turn)))
}
function play() {
  mode = 'replay'
  playing = true
  replayFrames.warm(game.id, st.turn + 1, game.latest)
  toolbar()
  const tick = guard(async () => {
    if (!playing) return
    try {
      if (st.turn < game.latest) await seek(st.turn + 1)
      if (st.turn >= game.latest) stop()
      if (playing) replayFrames.warm(game.id, st.turn + 1, game.latest)
      if (playing) timer.schedule(tick, 1250 / rate)
    } catch (e) {
      stop()
      throw e
    } finally { toolbar() }
  })
  timer.schedule(tick, 1100 / rate)
}
async function sync(enter = false, initial = null) {
  const id = epoch
  const data = initial || viewing(await api('status'))
  if (epoch !== id) return
  status = data
  providers.setProfiles(status.profiles)
  if (status.error) notice(status.error)
  if (!enter && (mode === 'solo' || mode === 'replay')) return toolbar()
  const changed = game?.id !== status.id
  game = status.matches.find(m => m.id === status.id)
  if (changed) calls = []
  if (enter || changed) {
    stop()
    mode = replayId === null ? 'live' : 'replay'
    await seek(replayId === null ? game.latest : replayTurn(game.latest))
    if (replayId !== null && !replayPaused && !reduced.matches && st.turn < game.latest) play()
  } else if (st.turn !== game.latest) await seek(game.latest)
  else toolbar()
  if (replayId === null && calls.length < game.usage.count) refreshCalls(game.id, calls)
}
async function control(action, fields = {}) {
  if (status.spectator || busy) return
  busy = true
  stop()
  try {
    await api('control', { action, ...fields })
    await sync(action !== 'delete' || mode !== 'solo')
  } finally {
    busy = false
    toolbar()
  }
}
$('prev').onclick = guard(() => manual(st.turn - 1))
$('next').onclick = guard(() => st.turn < game.latest ? manual(st.turn + 1) : control('step'))
$('latest').onclick = guard(() => manual(game.latest, true))
bindScrub($('scrub'), guard(turn => manual(turn)), stop)
$('play').onclick = guard(async () => {
  if (mode === 'live' && !status.spectator && !game.result) return control(status.running ? 'pause' : 'play')
  if (playing) { stop(); return toolbar() }
  if (st.turn === game.latest) await manual(0)
  play()
})
$('rate').onclick = guard(() => {
  const next = n => n >= 4 ? .5 : n * 2
  if (mode === 'live' && !status.spectator && !game.result) return control('speed', { speed:next(status.speed) })
  timer.rescale(rate, next(rate))
  rate = next(rate)
  toolbar()
})
$('usage').onclick = async () => {
  if (replayId !== null && calls.length < game.usage.count)
    await waitForFrame(refreshCalls(game.id, calls, game.usage.count))
  usage.open(usageData())
}
$('btn-matches').onclick = createMatchHistory({
  game:'sanguo', colors, status:() => status,
  act:(action, target) => control(action, { target }),
})

function picks() {
  $('picks').innerHTML = Object.entries(modelChoices).map(([s,k], i) =>
    `<button class="ar-btn" data-pick="${s}"><b>${english ? '#' + (i+1) : (i+1) + ' 号'}</b>
    <span>${esc(k === 'local' ? t('本地策略') : describeModel(k, status.models, status.profiles).model)}</span>⌄</button>`).join('')
}
$('btn-new').onclick = () => {
  modelChoices = Object.fromEntries(Object.keys(colors).map(s => [s,'local']))
  $('seed').value = Math.floor(Math.random() * 1000000)
  $('new-error').textContent = ''
  picks()
  $('new-modal').hidden = false
  $('seed').focus()
}
$('btn-providers').onclick = () => providers.open(status.profiles)
$('picks').onclick = e => {
  const seat = e.target.closest('[data-pick]')?.dataset.pick
  if (!seat) return
  picker.open({
    title:t('选择模型'), models:status.models, profiles:status.profiles, current:modelChoices[seat],
    owner:!status.spectator,
    onManage:() => providers.open(status.profiles),
    pick(k) { modelChoices[seat] = k; picks() },
    pickAll(k) { for (const s in modelChoices) modelChoices[s] = k; picks() },
    applyAllLabel:'应用到全部选手',
  })
}
$('btn-start-match').onclick = async () => {
  const button = $('btn-start-match')
  if (!$('seed').reportValidity() || busy) return
  button.disabled = true
  button.setAttribute('aria-busy', 'true')
  try {
    await control('new', { models:modelChoices, seed:+$('seed').value })
    $('new-modal').hidden = true
  } catch (e) { $('new-error').textContent = e.message }
  finally {
    button.disabled = false
    button.removeAttribute('aria-busy')
  }
}
for (const id of ['new-modal','matches-modal']) {
  const modal = $(id)
  const close = modal.querySelector('.ar-modal-close')
  close.onclick = () => { modal.hidden = true }
  modal.onclick = e => { if (e.target === modal) close.click() }
  modal.onkeydown = e => { if (e.key === 'Escape') close.click() }
}

const poll = matchPoll(async () => {
  if (!busy && !room.active && !document.hidden) await guard(sync)()
}, () => {
  if (room.active || replayId !== null) return 0
  if (mode === 'live' && (status.running || status.busy)) return 400
  return mode === 'solo' || game?.result ? 10000 : 3500
})
async function init() {
  try { token = sessionStorage.getItem(key) } catch {}
  const [book, initial] = await Promise.all([api('rules'), api('status')])
  rules = book
  status = viewing(initial)
  providers.setProfiles(status.profiles)
  if (room.requested) return room.open()
  const demo = new URLSearchParams(location.search).has('demo')
  if (replayId === null && (demo || (!status.running && !status.busy))) await practice()
  else await sync(true, status)
  if (replayId === null) setTimeout(poll, 450)
}
init().catch(e => { gameFailed(); notice(e.message) })
